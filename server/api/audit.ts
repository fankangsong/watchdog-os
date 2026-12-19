/**
 * 登录审计日志：记录与登录相关的操作（登录成功 / 失败、登出、
 * 受保护接口 401 未授权访问），按本地日期分文件落盘为 JSONL。
 *
 * 设计要点（为什么这么写）：
 *  - 写入与认证解耦：所有 log* 调用都是 fire-and-forget，落盘失败只 [warn] 一次，
 *    绝不能因为「日志写不了」把登录流程搞挂（与 ttyd 后台模块同一条原则）。
 *  - 401 去重：前端页面级共享轮询（monitorPoll / printerPoll）在会话失效后
 *    会每 5s 持续 401，逐条落盘会瞬间打爆磁盘、淹没真实撞库信号。策略：同 IP + 同路径
 *    在 LOGIN_LOG_401_DEDUPE_SEC 窗口内合并为一条（count 记次数），窗口结束 /
 *    进程退出前落盘。登录失败**不合并**——每次尝试都是独立事实。
 *  - 脱敏：只记录请求元信息，绝不记录密码、Cookie、Authorization 等凭据。
 */
'use strict';

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { cfg } from '../config';
import { DATA_DIR } from '../lib/userdata';
import type { Req } from '../types';

/** 事件类型 */
export type AuditEventType = 'login' | 'logout' | 'unauthorized';

/** 落盘的单条审计事件 */
export interface AuditEntry {
  t: number;
  type: AuditEventType;
  ok: boolean;
  reason: string;
  ip: string;
  remoteIp: string;
  xff?: string;
  ua: string;
  path: string;
  status: number;
  durationMs?: number;
  count?: number;
  lastSeen?: number;
}

/** logLogin 入参：登录事件元信息（绝不含凭据） */
export interface LoginAuditInput {
  ok?: boolean;
  reason?: string;
  status?: number;
  durationMs?: number;
}

/** 401 合并槽 */
interface Pending401 {
  entry: AuditEntry;
  count: number;
  lastSeen: number;
  timer: NodeJS.Timeout | null;
}

const FILE_RE = /^(\d{4}-\d{2}-\d{2})\.jsonl$/;

/* ---------------- 路径与日期 ---------------- */

let cachedDir: string | null = null;
/** 审计目录：LOGIN_LOG_DIR（支持 ~ 前缀）优先，留空则与 data.json 同级的 login-log/ */
function auditDir(): string {
  if (cachedDir) return cachedDir;
  const raw = String(cfg.audit.dir || '').trim();
  if (!raw) cachedDir = path.join(DATA_DIR, 'login-log');
  else if (raw === '~') cachedDir = path.join(os.homedir(), 'login-log');
  else if (raw.startsWith('~/')) cachedDir = path.join(os.homedir(), raw.slice(2));
  else cachedDir = path.resolve(raw);
  return cachedDir;
}

/** 本地日期键 YYYY-MM-DD（按用户本地日期分文件；不能用 toISOString 的 UTC 日期） */
function dayKey(ms: number): string {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** 相对今天偏移 days 天的日期键（用 Date 而非纯毫秒差，规避夏令时导致的日期漂移） */
function shiftDay(offset: number): string {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + offset);
  return dayKey(d.getTime());
}

/* ---------------- 写入 ---------------- */

let writeChain: Promise<unknown> = Promise.resolve(); // 串行队列：并发 append 不交叉
let writeWarned = false; // 只在首次失败时打印，避免刷屏
let lastCleanupDay = ''; // 每天最多清理一次过期文件

/** 记录写入失败：不抛错（调用方是鉴权路径，绝不能因此中断登录） */
function warnWrite(err: unknown): void {
  if (writeWarned) return;
  writeWarned = true;
  console.warn(
    '[warn] 登录审计日志写入失败（不影响登录流程）:',
    String((err as Error | null)?.message || err || 'unknown'),
    `dir=${auditDir()}`
  );
}

/** 删除超过保留期的日文件；任何失败都只影响清理本身 */
function cleanupRetention(): void {
  const dir = auditDir();
  try {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  } catch (e) {
    warnWrite(e);
    return;
  }
  const cutoff = shiftDay(-(cfg.audit.retentionDays - 1));
  let names: string[] = [];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return;
  }
  for (const name of names) {
    const m = FILE_RE.exec(name);
    if (!m || m[1] >= cutoff) continue;
    try {
      fs.unlinkSync(path.join(dir, name));
    } catch {
      /* 删除失败（被占用等）不影响新日志写入 */
    }
  }
}

/** 跨天 / 启动时各触发一次清理，避免每次 append 都 readdir */
function maybeCleanup(today: string): void {
  if (lastCleanupDay === today) return;
  lastCleanupDay = today;
  cleanupRetention();
}

/** 异步追加一条记录（串行队列 + 单文件当日 JSONL） */
function append(entry: AuditEntry): Promise<unknown> {
  const file = path.join(auditDir(), dayKey(entry.t) + '.jsonl');
  const line = JSON.stringify(entry) + '\n';
  writeChain = writeChain
    .then(() => fs.promises.appendFile(file, line, { mode: 0o600 }))
    .catch(warnWrite);
  maybeCleanup(dayKey(Date.now()));
  return writeChain;
}

/** 同步追加（仅进程退出时用：异步写来不及落盘） */
function appendSync(entry: AuditEntry): void {
  const file = path.join(auditDir(), dayKey(entry.t) + '.jsonl');
  try {
    fs.appendFileSync(file, JSON.stringify(entry) + '\n', { mode: 0o600 });
  } catch (e) {
    warnWrite(e);
  }
}

/* ---------------- 记录构造 ---------------- */

/** 清洗字符串：剥控制字符（换行会把一条记录劈成两行，破坏 JSONL）并截断 */
function cleanText(v: unknown, max: number): string {
  return String(v == null ? '' : v)
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .slice(0, max);
}

/** 去掉 IPv4-mapped IPv6 前缀，排障时同一客户端记为同一来源 */
function normalizeIp(v: unknown): string {
  const s = String(v || '').trim();
  return s.startsWith('::ffff:') ? s.slice(7) : s;
}

/**
 * 客户端来源：反代部署下真实客户端在 X-Forwarded-For 首段，直连地址另存 remoteIp。
 * 两条都保留，以 ip（首段优先）为客户端地址，排障时可回溯。
 */
function clientInfo(req: Req): { ip: string; remoteIp: string; xff: string } {
  const rawXff = req.headers && req.headers['x-forwarded-for'];
  const xff = cleanText(Array.isArray(rawXff) ? rawXff.join(',') : rawXff || '', 200);
  const remoteIp = normalizeIp(req.socket && req.socket.remoteAddress);
  const ip = normalizeIp(xff.split(',')[0]) || remoteIp;
  return { ip, remoteIp, xff };
}

function baseEntry(req: Req, extra: Partial<AuditEntry>): AuditEntry {
  const c = clientInfo(req);
  return Object.assign(
    {
      t: Date.now(),
      type: 'login' as AuditEventType,
      ok: false,
      reason: '',
      ip: c.ip,
      remoteIp: c.remoteIp,
      xff: c.xff,
      ua: cleanText(req.headers && req.headers['user-agent'], 256),
      path: cleanText(String(req.url || '').split('?')[0], 200),
      status: 0,
    },
    extra || {}
  ) as AuditEntry;
}

/* ---------------- 对外记录接口 ---------------- */

/** 登录事件：ok=true 成功，ok=false 失败（reason: bad-password / bad-body…，绝不含凭据） */
function logLogin(req: Req, { ok, reason, status, durationMs }: LoginAuditInput): void {
  if (!cfg.audit.enabled) return;
  append(
    baseEntry(req, {
      type: 'login',
      ok: !!ok,
      reason: cleanText(reason || (ok ? 'ok' : 'failed'), 60),
      status,
      durationMs,
    })
  );
}

/** 登出事件（仅在 checkAuth 通过后记录，避免未授权请求伪造登出日志） */
function logLogout(req: Req): void {
  if (!cfg.audit.enabled) return;
  append(baseEntry(req, { type: 'logout', ok: true, reason: 'logout', status: 200 }));
}

/** 待合并的 401：key(ip|path) → { entry, count, lastSeen, timer } */
const pending401 = new Map<string, Pending401>();

/** 落盘并移除一个合并槽 */
function flushKey(key: string, sync: boolean): void {
  const rec = pending401.get(key);
  if (!rec) return;
  pending401.delete(key);
  if (rec.timer) clearTimeout(rec.timer);
  const entry = Object.assign({}, rec.entry, { count: rec.count, lastSeen: rec.lastSeen });
  if (sync) appendSync(entry);
  else append(entry);
}

/**
 * 未授权访问（受保护接口 401 / WS 升级被拒）。
 * 同 IP + 同路径在去重窗口内只落一条，count 记累计次数——既防日志风暴，又保留「被持续探测」的量级信号。
 */
function logUnauthorized(req: Req): void {
  if (!cfg.audit.enabled) return;
  const winMs = cfg.audit.dedupeSec * 1000;
  const entry = baseEntry(req, { type: 'unauthorized', ok: false, reason: 'unauthorized', status: 401 });
  if (winMs <= 0) {
    append(entry);
    return;
  }
  const key = `${entry.ip}|${entry.path}`;
  const cur = pending401.get(key);
  if (cur) {
    cur.count += 1;
    cur.lastSeen = entry.t;
    return;
  }
  const rec: Pending401 = { entry, count: 1, lastSeen: entry.t, timer: null };
  rec.timer = setTimeout(() => flushKey(key, false), winMs);
  // 定时器不得拖住进程退出（退出路径由 flushPending(true) 显式同步落盘）
  if (typeof rec.timer.unref === 'function') rec.timer.unref();
  pending401.set(key, rec);
}

/**
 * 落盘所有待合并的 401 计数。
 * sync=true 用于进程退出（异步队列来不及跑完）。
 */
function flushPending(sync?: boolean): void {
  for (const key of [...pending401.keys()]) flushKey(key, !!sync);
}

/** 启动：建目录 + 清理过期文件 + 打一行启用日志（失败不影响主服务） */
function startAudit(): void {
  if (!cfg.audit.enabled) return;
  try {
    fs.mkdirSync(auditDir(), { recursive: true, mode: 0o700 });
  } catch (e) {
    warnWrite(e);
    return;
  }
  cleanupRetention();
  console.log(`[audit] 登录审计日志已启用：${auditDir()}（保留 ${cfg.audit.retentionDays} 天）`);
}

export { startAudit, flushPending, logLogin, logLogout, logUnauthorized, auditDir };
