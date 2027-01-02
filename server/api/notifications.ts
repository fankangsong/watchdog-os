/**
 * 桌面通知与提醒 API（进入前 router 已完成 Setup 503 与 checkAuth 401）：
 *
 *   GET    /api/notifications                      通知分页（?limit=&beforeSeq=&unread=1）
 *   GET    /api/notifications/stream               SSE 实时事件流（?lastSeq= 续传）
 *   POST   /api/notifications/read-all              全部标已读（幂等）
 *   POST   /api/notifications/read                  批量标已读 { ids }
 *   POST   /api/notifications/:id/read               单条标已读（幂等）
 *   POST   /api/notifications/:id/dismiss            单条关闭（幂等）
 *   POST   /api/notifications/email/test             用已保存的 Gmail 配置发送测试邮件
 *   GET    /api/reminders                           提醒列表
 *   POST   /api/reminders                           新建提醒（once / cron）
 *   POST   /api/reminders/preview                    预览 cron 接下来 N 次触发时间
 *   POST   /api/reminders/snooze                     创建延后提醒（默认 10 分钟）
 *   PATCH  /api/reminders/:id                        部分更新提醒
 *   DELETE /api/reminders/:id                        删除提醒（幂等）
 *   POST   /api/reminders/:id/test                   立即触发一条测试通知（不改排期）
 */
'use strict';

import { send, readBody } from '../lib/http';
import { setupSameOrigin } from './setup';
import { parseCron } from '../lib/scheduleCron';
import { isValidTimeZone, nextCronOccurrences } from '../lib/reminderSchedule';
import {
  NOTIFICATION_ID_RE,
  createReminderRecord,
  defaultTimeZone,
  deleteReminderRecord,
  dismissNotifications,
  getReminderById,
  getStreamStatus,
  listNotifications,
  listReminders,
  markNotificationsRead,
  subscribeNotificationStream,
  updateReminderRecord,
  validateReminderCreateInput,
  type ReminderPatchInput,
} from '../lib/notificationStore';
import { fireReminderTestNow, kickReminderScheduler } from '../lib/notificationScheduler';
import { EmailConfigError, EmailSendError, sendGmailTestEmail } from '../lib/emailChannel';
import {
  NotificationFieldError,
  type StoredStreamEvent,
} from '../lib/notificationTypes';
import type { Req, Res } from '../types';

const MAX_BODY_BYTES = 64 * 1024;
const MAX_SSE_CLIENTS = 32;
const HEARTBEAT_MS = 20_000;

let activeSseClients = 0;

class ApiHttpError extends Error {
  status: number;
  field?: string;
  constructor(status: number, message: string, field?: string) {
    super(message);
    this.name = 'ApiHttpError';
    this.status = status;
    if (field) this.field = field;
  }
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function firstHeader(v: unknown): string {
  const s = Array.isArray(v) ? v[0] : v;
  return String(s || '').toLowerCase();
}

function requestHasBody(req: Req): boolean {
  const len = Number(req.headers['content-length']);
  if (Number.isFinite(len) && len > 0) return true;
  if (req.headers['transfer-encoding']) return true;
  return false;
}

function assertJsonContentType(req: Req, requireBody: boolean): void {
  if (requireBody || requestHasBody(req)) {
    const ct = firstHeader(req.headers['content-type']).split(';')[0].trim();
    if (ct !== 'application/json') {
      throw new ApiHttpError(415, 'Content-Type must be application/json');
    }
  }
}

async function parseJsonBody(req: Req): Promise<Record<string, unknown>> {
  let text: string;
  try {
    text = await readBody(req, MAX_BODY_BYTES + 1);
  } catch (e) {
    if ((e as Error).message === 'body too large') {
      throw new ApiHttpError(413, 'Request body exceeds 64 KB limit');
    }
    throw e;
  }
  if (Buffer.byteLength(text, 'utf8') > MAX_BODY_BYTES) {
    throw new ApiHttpError(413, 'Request body exceeds 64 KB limit');
  }
  if (!text.trim()) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new ApiHttpError(400, 'Invalid JSON body');
  }
  if (!isPlainObject(parsed)) {
    throw new ApiHttpError(400, 'Request body must be a JSON object');
  }
  return parsed;
}

function parseNonNegativeInt(raw: string | null): number | undefined {
  if (raw === null || !/^\d+$/.test(raw)) return undefined;
  const n = Number(raw);
  if (!Number.isSafeInteger(n) || n < 0) return undefined;
  return n;
}

function sseWriteEvent(res: Res, id: number | null, event: string, data: unknown): boolean {
  if (res.writableEnded || res.destroyed) return false;
  const idLine = id !== null ? `id: ${id}\n` : '';
  const chunk = `${idLine}event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  try {
    return res.write(chunk);
  } catch {
    return false;
  }
}

/**
 * SSE 连接：先订阅实时事件到本地缓冲队列，再读取 ring buffer 重放历史，最后按 seq 去重排空队列，
 * 消除「读取历史」与「注册订阅」两个异步步骤之间的丢帧窗口。
 */
async function handleNotificationStream(req: Req, res: Res, url: URL): Promise<void> {
  if (activeSseClients >= MAX_SSE_CLIENTS) {
    send(res, 503, { error: 'Too many notification streams' });
    return;
  }
  activeSseClients++;

  const rawLastSeq = url.searchParams.get('lastSeq');
  const lastSeqParam = parseNonNegativeInt(rawLastSeq);

  let closed = false;
  let replaying = true;
  let lastSentSeq = lastSeqParam && lastSeqParam > 0 ? lastSeqParam : 0;
  const pendingLive: StoredStreamEvent[] = [];

  const writeLive = (ev: StoredStreamEvent) => {
    if (closed) return;
    if (ev.seq <= lastSentSeq) return;
    lastSentSeq = ev.seq;
    sseWriteEvent(res, ev.seq, 'message', ev.envelope);
  };

  const unsubscribe = subscribeNotificationStream((ev) => {
    if (closed) return;
    if (replaying) {
      pendingLive.push(ev);
    } else {
      writeLive(ev);
    }
  });

  const cleanup = () => {
    if (closed) return;
    closed = true;
    activeSseClients = Math.max(0, activeSseClients - 1);
    clearInterval(heartbeat);
    unsubscribe();
  };

  const heartbeat = setInterval(() => {
    if (closed || res.writableEnded || res.destroyed) {
      cleanup();
      return;
    }
    try {
      res.write(': ping\n\n');
    } catch {
      cleanup();
    }
  }, HEARTBEAT_MS);
  heartbeat.unref?.();

  req.on('close', cleanup);
  res.on('close', cleanup);
  res.on('error', cleanup);

  try {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.flushHeaders();
    res.write('retry: 5000\n\n');

    let status = await getStreamStatus(lastSeqParam);
    if (closed || res.writableEnded) {
      cleanup();
      return;
    }
    // 只有显式传入 lastSeq > 0 且 ring buffer 连续覆盖时才重放；lastSeq=0 或不完整时仅发 hello，由客户端 REST 对齐
    if (lastSeqParam !== undefined && lastSeqParam > 0 && status.complete) {
      for (const ev of status.events) {
        if (ev.seq <= lastSentSeq) continue;
        lastSentSeq = ev.seq;
        sseWriteEvent(res, ev.seq, 'message', ev.envelope);
      }
    } else {
      // 重新读取最新状态供 hello 使用（重放期间可能又有新写入，不影响 lastSentSeq）
      status = await getStreamStatus();
    }

    replaying = false;
    // 排空订阅缓冲队列（writeLive 内部按 lastSentSeq 去重）
    for (const ev of pendingLive.splice(0)) writeLive(ev);

    sseWriteEvent(res, null, 'hello', {
      latestSeq: status.latestSeq,
      serverTime: Date.now(),
    });
  } catch (e) {
    console.warn('[notifications] SSE 初始化失败:', (e as Error).message);
    cleanup();
    if (!res.writableEnded) {
      try { res.end(); } catch { /* ignore */ }
    }
  }
}

function validateIdsBody(body: Record<string, unknown>): string[] {
  const ids = body.ids;
  if (!Array.isArray(ids) || ids.length > 1000) {
    throw new NotificationFieldError('ids', 'ids must be an array of up to 1000 notification ids');
  }
  for (const id of ids) {
    if (typeof id !== 'string' || !NOTIFICATION_ID_RE.test(id)) {
      throw new NotificationFieldError('ids', 'ids must contain valid notification id strings');
    }
  }
  return ids as string[];
}

export async function notificationsRoute(req: Req, res: Res, p: string, url: URL): Promise<void> {
  const method = req.method || 'GET';

  try {
    if (method !== 'GET' && method !== 'HEAD') {
      if (!setupSameOrigin(req)) {
        send(res, 403, { error: 'Origin not allowed' });
        return;
      }
    }

    /* ---- 通知查询与 SSE ---- */
    if (p === '/api/notifications') {
      if (method !== 'GET') return send(res, 404, { error: 'not found' });
      const rawLimit = url.searchParams.get('limit');
      let limit = 100;
      if (rawLimit !== null) {
        if (!/^\d+$/.test(rawLimit)) return send(res, 400, { error: 'limit must be an integer', field: 'limit' });
        limit = Math.min(500, Math.max(1, Number(rawLimit)));
      }
      const beforeSeq = parseNonNegativeInt(url.searchParams.get('beforeSeq'));
      const unreadOnly = url.searchParams.get('unread') === '1';
      const result = await listNotifications({ limit, beforeSeq, unreadOnly });
      return send(res, 200, result);
    }

    if (p === '/api/notifications/stream') {
      if (method !== 'GET') return send(res, 404, { error: 'not found' });
      return await handleNotificationStream(req, res, url);
    }

    if (p === '/api/notifications/email/test') {
      if (method !== 'POST') return send(res, 404, { error: 'not found' });
      assertJsonContentType(req, false);
      await sendGmailTestEmail();
      return send(res, 200, { ok: true });
    }

    if (p === '/api/notifications/read-all') {
      if (method !== 'POST') return send(res, 404, { error: 'not found' });
      assertJsonContentType(req, false);
      const r = await markNotificationsRead('all');
      return send(res, 200, { ok: true, ids: r.ids, readAt: r.readAt, unreadCount: r.unreadCount });
    }

    if (p === '/api/notifications/read') {
      if (method !== 'POST') return send(res, 404, { error: 'not found' });
      assertJsonContentType(req, true);
      const body = await parseJsonBody(req);
      const ids = validateIdsBody(body);
      if (ids.length === 0) {
        const cur = await listNotifications({ limit: 1 });
        return send(res, 200, { ok: true, unreadCount: cur.unreadCount });
      }
      const r = await markNotificationsRead(ids);
      return send(res, 200, { ok: true, unreadCount: r.unreadCount });
    }

    const ntfActionMatch = /^\/api\/notifications\/([^/]+)\/(read|dismiss)$/.exec(p);
    if (ntfActionMatch) {
      if (method !== 'POST') return send(res, 404, { error: 'not found' });
      assertJsonContentType(req, false);
      const id = decodeURIComponent(ntfActionMatch[1]);
      if (!NOTIFICATION_ID_RE.test(id)) return send(res, 404, { error: 'not found' });
      if (ntfActionMatch[2] === 'read') {
        await markNotificationsRead([id]);
        return send(res, 200, { ok: true });
      }
      const r = await dismissNotifications([id]);
      return send(res, 200, { ok: true, unreadCount: r.unreadCount });
    }

    /* ---- 提醒固定路径（必须在 :id 参数路径之前匹配） ---- */
    if (p === '/api/reminders') {
      if (method === 'GET') {
        return send(res, 200, { items: await listReminders() });
      }
      if (method === 'POST') {
        assertJsonContentType(req, true);
        const body = await parseJsonBody(req);
        const input = validateReminderCreateInput(body);
        const item = await createReminderRecord(input);
        kickReminderScheduler();
        return send(res, 201, { item });
      }
      return send(res, 404, { error: 'not found' });
    }

    if (p === '/api/reminders/preview') {
      if (method !== 'POST') return send(res, 404, { error: 'not found' });
      assertJsonContentType(req, true);
      const body = await parseJsonBody(req);
      if (typeof body.cron !== 'string') {
        throw new NotificationFieldError('cron', 'cron must be a string');
      }
      const cron = body.cron.trim();
      const parsed = parseCron(cron);
      if (!parsed.ok) throw new NotificationFieldError('cron', parsed.error);
      if (parsed.parsed.isReboot) throw new NotificationFieldError('cron', '@reboot is not supported for reminders');
      const timeZone = body.timeZone === undefined ? defaultTimeZone() : body.timeZone;
      if (!isValidTimeZone(timeZone)) {
        throw new NotificationFieldError('timeZone', 'timeZone must be a valid IANA time zone');
      }
      let count = 3;
      if (body.count !== undefined) {
        if (typeof body.count !== 'number' || !Number.isInteger(body.count) || body.count < 1 || body.count > 10) {
          throw new NotificationFieldError('count', 'count must be an integer from 1 to 10');
        }
        count = body.count;
      }
      const timestamps = nextCronOccurrences(cron, timeZone, Date.now(), count);
      return send(res, 200, { runs: timestamps.map((ts) => new Date(ts).toISOString()), timestamps });
    }

    if (p === '/api/reminders/snooze') {
      if (method !== 'POST') return send(res, 404, { error: 'not found' });
      assertJsonContentType(req, true);
      const body = await parseJsonBody(req);
      if (typeof body.title !== 'string' || !body.title.trim() || body.title.trim().length > 200) {
        throw new NotificationFieldError('title', 'title must be a non-empty string up to 200 characters');
      }
      if (body.note !== undefined && (typeof body.note !== 'string' || body.note.length > 4000)) {
        throw new NotificationFieldError('note', 'note must be a string up to 4000 characters');
      }
      let delayMinutes = 10;
      if (body.delayMinutes !== undefined) {
        if (typeof body.delayMinutes !== 'number' || !Number.isInteger(body.delayMinutes) || body.delayMinutes < 1 || body.delayMinutes > 1440) {
          throw new NotificationFieldError('delayMinutes', 'delayMinutes must be an integer from 1 to 1440');
        }
        delayMinutes = body.delayMinutes;
      }
      const now = Date.now();
      const input = validateReminderCreateInput({
        kind: 'once',
        title: body.title.trim(),
        ...(typeof body.note === 'string' && body.note.trim() ? { note: body.note.trim() } : {}),
        dueAt: now + delayMinutes * 60_000,
        timeZone: defaultTimeZone(),
        enabled: true,
        sound: true,
      }, now);
      const item = await createReminderRecord(input);
      kickReminderScheduler();
      return send(res, 201, { item });
    }

    /* ---- 提醒单条路径 ---- */
    const reminderItemMatch = /^\/api\/reminders\/([^/]+)(\/test)?$/.exec(p);
    if (reminderItemMatch) {
      const id = decodeURIComponent(reminderItemMatch[1]);
      if (!NOTIFICATION_ID_RE.test(id)) return send(res, 404, { error: 'not found' });
      const isTest = reminderItemMatch[2] === '/test';

      if (isTest) {
        if (method !== 'POST') return send(res, 404, { error: 'not found' });
        assertJsonContentType(req, false);
        const current = await getReminderById(id);
        if (!current) return send(res, 404, { error: 'Reminder not found' });
        const notification = await fireReminderTestNow(current);
        return send(res, 200, { ok: true, item: notification });
      }

      if (method === 'PATCH') {
        assertJsonContentType(req, true);
        const body = await parseJsonBody(req);
        const updated = await updateReminderRecord(id, body as ReminderPatchInput);
        if (!updated) return send(res, 404, { error: 'Reminder not found' });
        kickReminderScheduler();
        return send(res, 200, { item: updated });
      }
      if (method === 'DELETE') {
        assertJsonContentType(req, false);
        await deleteReminderRecord(id);
        kickReminderScheduler();
        return send(res, 200, { ok: true });
      }
      return send(res, 404, { error: 'not found' });
    }

    return send(res, 404, { error: 'not found' });
  } catch (e) {
    const err = e as Error & { code?: string };
    if (e instanceof ApiHttpError) {
      return send(res, e.status, e.field ? { error: e.message, field: e.field } : { error: e.message });
    }
    if (e instanceof NotificationFieldError) {
      return send(res, 400, { error: e.message, field: e.field });
    }
    if (e instanceof EmailConfigError) {
      return send(res, 400, { error: e.message, field: e.field });
    }
    if (e instanceof EmailSendError) {
      return send(res, 502, { error: e.message });
    }
    if (err instanceof SyntaxError) {
      return send(res, 400, { error: 'Invalid JSON body' });
    }
    if (err.code === 'BODY_TOO_LARGE' || err.message === 'body too large') {
      return send(res, 413, { error: 'Request body exceeds 64 KB limit' });
    }
    if (res.writableEnded || res.destroyed) return;
    console.warn('[notifications] 请求处理失败:', err.message);
    return send(res, 500, { error: 'Internal server error' });
  }
}
