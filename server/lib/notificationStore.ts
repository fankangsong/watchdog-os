/**
 * 通知与提醒持久化存储（<CONFIG_DIR>/notifications.json，默认 ~/.watchdog-os/notifications.json）。
 *
 * - 目录跟随 CONFIG_DIR（支持 WATCHDOG_HOME 测试隔离）；
 * - mutateChain 串行变更 + writeChain 原子写（临时文件 rename）+ 目录 0700 / 文件 0600；
 * - 损坏 JSON 备份为 .corrupt-<ts> 后从空恢复；
 * - nextSeq 持久化，重启不归零；内存维护最近 500 条 SSE 事件供断线续传，缺口过大时由客户端 REST 对齐；
 * - 策略参数每次从 cfg.notifications 实时读取（配置热更新不缓存启动期值）。
 */
'use strict';

import { promises as fsp } from 'node:fs';
import * as path from 'node:path';
import { CONFIG_DIR, cfg } from '../config';
import { parseCron } from './scheduleCron';
import { isValidTimeZone, nextCronOccurrence } from './reminderSchedule';
import {
  MAX_NOTIFICATIONS_LIST_LIMIT,
  MAX_NOTIFICATION_BODY,
  MAX_NOTIFICATION_TITLE,
  MAX_REMINDERS,
  MAX_REMINDER_NOTE,
  MAX_REMINDER_TITLE,
  NOTIFICATION_ACTION_APP_IDS,
  NotificationFieldError,
  type NotificationAction,
  type NotificationLevel,
  type NotificationRecord,
  type NotificationSource,
  type NotificationStreamEnvelope,
  type ReminderKind,
  type ReminderRecord,
  type StoredStreamEvent,
} from './notificationTypes';

interface NotificationsFileShape {
  version: 1;
  nextSeq: number;
  notifications: NotificationRecord[];
  reminders: ReminderRecord[];
}

interface NotificationState {
  nextSeq: number;
  notifications: NotificationRecord[];
  reminders: ReminderRecord[];
}

export const NOTIFICATION_ID_RE = /^[A-Za-z0-9_-]{1,80}$/;
export const STREAM_BUFFER_SIZE = 500;

const SOURCES: readonly NotificationSource[] = ['monitor', 'certs', 'reminder', 'schedule', 'shortcuts', 'system', 'test'];
const LEVELS: readonly NotificationLevel[] = ['info', 'success', 'warning', 'critical'];

let stateCache: NotificationState | null = null;
let loadPromise: Promise<NotificationState> | null = null;
let mutateChain: Promise<unknown> = Promise.resolve();
let writeChain: Promise<void> = Promise.resolve();
const eventBuffer: StoredStreamEvent[] = [];
const streamListeners = new Set<(ev: StoredStreamEvent) => void>();

export function notificationFile(): string {
  return path.join(CONFIG_DIR, 'notifications.json');
}

export function getNotificationPolicy() {
  return cfg.notifications;
}

function enqueueMutation<T>(fn: () => Promise<T>): Promise<T> {
  const run = mutateChain.then(fn, fn);
  mutateChain = run.then(
    () => {},
    () => {}
  );
  return run;
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function isSource(v: unknown): v is NotificationSource {
  return typeof v === 'string' && (SOURCES as readonly string[]).includes(v);
}

function isLevel(v: unknown): v is NotificationLevel {
  return typeof v === 'string' && (LEVELS as readonly string[]).includes(v);
}

function finiteOr(v: unknown, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

function sanitizeAction(raw: unknown): NotificationAction | undefined {
  if (!isPlainObject(raw)) return undefined;
  if (raw.kind !== 'open-app' || typeof raw.appId !== 'string') return undefined;
  if (!(NOTIFICATION_ACTION_APP_IDS as readonly string[]).includes(raw.appId)) return undefined;
  const action: NotificationAction = { kind: 'open-app', appId: raw.appId as NotificationAction['appId'] };
  if (typeof raw.windowId === 'string' && /^[A-Za-z0-9_.:-]{1,80}$/.test(raw.windowId)) {
    action.windowId = raw.windowId;
  }
  return action;
}

function sanitizeStoredNotification(raw: unknown): NotificationRecord | null {
  if (!isPlainObject(raw)) return null;
  if (typeof raw.id !== 'string' || !NOTIFICATION_ID_RE.test(raw.id)) return null;
  const now = Date.now();
  const createdAt = finiteOr(raw.createdAt, now);
  const rec: NotificationRecord = {
    id: raw.id,
    seq: Math.max(1, Math.floor(finiteOr(raw.seq, 1))),
    source: isSource(raw.source) ? raw.source : 'system',
    level: isLevel(raw.level) ? raw.level : 'info',
    title: typeof raw.title === 'string' ? raw.title.slice(0, MAX_NOTIFICATION_TITLE) : '',
    body: typeof raw.body === 'string' ? raw.body.slice(0, MAX_NOTIFICATION_BODY) : '',
    dedupeKey: typeof raw.dedupeKey === 'string' ? raw.dedupeKey.slice(0, 200) : '',
    createdAt,
  };
  if (typeof raw.readAt === 'number' && Number.isFinite(raw.readAt)) rec.readAt = raw.readAt;
  if (typeof raw.dismissedAt === 'number' && Number.isFinite(raw.dismissedAt)) rec.dismissedAt = raw.dismissedAt;
  if (raw.missed === true) rec.missed = true;
  if (raw.silent === true) rec.silent = true;
  if (typeof raw.reminderId === 'string' && NOTIFICATION_ID_RE.test(raw.reminderId)) rec.reminderId = raw.reminderId;
  const action = sanitizeAction(raw.action);
  if (action) rec.action = action;
  return rec;
}

export function defaultTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

export function computeReminderNextFire(reminder: Pick<ReminderRecord, 'kind' | 'dueAt' | 'cron' | 'timeZone' | 'enabled'>, fromMs: number): number | undefined {
  if (!reminder.enabled) return undefined;
  if (reminder.kind === 'once') {
    return typeof reminder.dueAt === 'number' && Number.isFinite(reminder.dueAt) ? reminder.dueAt : undefined;
  }
  if (!reminder.cron || !isValidTimeZone(reminder.timeZone)) return undefined;
  return nextCronOccurrence(reminder.cron, reminder.timeZone, fromMs) ?? undefined;
}

function sanitizeStoredReminder(raw: unknown): ReminderRecord | null {
  if (!isPlainObject(raw)) return null;
  if (typeof raw.id !== 'string' || !NOTIFICATION_ID_RE.test(raw.id)) return null;
  if (typeof raw.title !== 'string' || !raw.title.trim()) return null;
  const kind: ReminderKind = raw.kind === 'cron' ? 'cron' : 'once';
  const now = Date.now();
  const timeZone = isValidTimeZone(raw.timeZone) ? raw.timeZone : defaultTimeZone();
  const rec: ReminderRecord = {
    id: raw.id,
    title: raw.title.slice(0, MAX_REMINDER_TITLE),
    kind,
    timeZone,
    enabled: typeof raw.enabled === 'boolean' ? raw.enabled : true,
    sound: typeof raw.sound === 'boolean' ? raw.sound : true,
    createdAt: finiteOr(raw.createdAt, now),
    updatedAt: finiteOr(raw.updatedAt, now),
  };
  if (typeof raw.note === 'string' && raw.note) rec.note = raw.note.slice(0, MAX_REMINDER_NOTE);
  if (typeof raw.dueAt === 'number' && Number.isFinite(raw.dueAt)) rec.dueAt = raw.dueAt;
  if (typeof raw.cron === 'string' && raw.cron) rec.cron = raw.cron;
  if (typeof raw.nextFireAt === 'number' && Number.isFinite(raw.nextFireAt)) rec.nextFireAt = raw.nextFireAt;
  if (typeof raw.lastFiredAt === 'number' && Number.isFinite(raw.lastFiredAt)) rec.lastFiredAt = raw.lastFiredAt;
  if (typeof raw.completedAt === 'number' && Number.isFinite(raw.completedAt)) rec.completedAt = raw.completedAt;
  return rec;
}

function sortNotifications(list: NotificationRecord[]): NotificationRecord[] {
  return [...list].sort((a, b) => b.seq - a.seq || b.createdAt - a.createdAt);
}

export function countUnread(list: NotificationRecord[]): number {
  let n = 0;
  for (const item of list) {
    if (!item.readAt && !item.dismissedAt) n++;
  }
  return n;
}

/** 保留策略：清理超 retentionDays 的已读/已关闭项；超 historyLimit 时优先保留未读未关闭，再按 seq 取最新 */
function applyRetention(list: NotificationRecord[], now = Date.now()): NotificationRecord[] {
  const policy = getNotificationPolicy();
  const retentionMs = Math.max(1, policy.retentionDays) * 86_400_000;
  const limit = Math.max(50, policy.historyLimit);
  const filtered = list.filter((n) => {
    if (!n.readAt && !n.dismissedAt) return true;
    return now - n.createdAt <= retentionMs;
  });
  if (filtered.length <= limit) return sortNotifications(filtered);
  const active = filtered.filter((n) => !n.readAt && !n.dismissedAt).sort((a, b) => b.seq - a.seq);
  const archived = filtered.filter((n) => n.readAt || n.dismissedAt).sort((a, b) => b.seq - a.seq);
  const kept = active.slice(0, limit);
  if (kept.length < limit) kept.push(...archived.slice(0, limit - kept.length));
  return sortNotifications(kept);
}

function sortReminders(list: ReminderRecord[]): ReminderRecord[] {
  return [...list].sort((a, b) => {
    if (a.enabled !== b.enabled) return a.enabled ? -1 : 1;
    const na = a.nextFireAt ?? Number.MAX_SAFE_INTEGER;
    const nb = b.nextFireAt ?? Number.MAX_SAFE_INTEGER;
    return na - nb || a.createdAt - b.createdAt;
  });
}

async function readFromDisk(): Promise<NotificationState> {
  try {
    const text = await fsp.readFile(notificationFile(), 'utf8');
    const parsed: unknown = JSON.parse(text);
    const root = isPlainObject(parsed) ? parsed : {};
    const rawNotifications = Array.isArray(root.notifications) ? root.notifications : [];
    const rawReminders = Array.isArray(root.reminders) ? root.reminders : [];
    const seenN = new Set<string>();
    const notifications: NotificationRecord[] = [];
    for (const item of rawNotifications) {
      const n = sanitizeStoredNotification(item);
      if (!n || seenN.has(n.id)) continue;
      seenN.add(n.id);
      notifications.push(n);
    }
    const seenR = new Set<string>();
    const reminders: ReminderRecord[] = [];
    for (const item of rawReminders) {
      const r = sanitizeStoredReminder(item);
      if (!r || seenR.has(r.id) || reminders.length >= MAX_REMINDERS) continue;
      seenR.add(r.id);
      reminders.push(r);
    }
    let maxSeq = 0;
    for (const n of notifications) maxSeq = Math.max(maxSeq, n.seq);
    const nextSeq = Math.max(Math.floor(finiteOr(root.nextSeq, 1)), maxSeq + 1, 1);
    const cleanNotifications = applyRetention(notifications);
    // 若截断丢弃了部分条目则立即落盘一次收敛
    const initial: NotificationState = { nextSeq, notifications: cleanNotifications, reminders: sortReminders(reminders) };
    if (cleanNotifications.length !== notifications.length) {
      await writeSnapshot(initial);
    }
    return initial;
  } catch (e) {
    const code = (e as { code?: unknown }).code;
    if (code !== 'ENOENT') {
      const corruptPath = `${notificationFile()}.corrupt-${Date.now()}`;
      console.warn(`[notifications] notifications.json 读取/解析失败，备份为 ${corruptPath} 后从空恢复:`, (e as Error).message);
      await fsp.rename(notificationFile(), corruptPath).catch(() => {});
    }
    return { nextSeq: 1, notifications: [], reminders: [] };
  }
}

async function ensureLoaded(): Promise<NotificationState> {
  if (stateCache) return stateCache;
  if (!loadPromise) {
    loadPromise = readFromDisk().then(
      (s) => {
        if (!stateCache) stateCache = s;
        return stateCache;
      },
      (e) => {
        loadPromise = null;
        throw e;
      }
    );
  }
  return loadPromise;
}

function writeSnapshot(s: NotificationState): Promise<void> {
  const payload: NotificationsFileShape = {
    version: 1,
    nextSeq: s.nextSeq,
    notifications: s.notifications.map((n) => ({ ...n, ...(n.action ? { action: { ...n.action } } : {}) })),
    reminders: s.reminders.map((r) => ({ ...r })),
  };
  const text = JSON.stringify(payload, null, 2) + '\n';
  const target = notificationFile();
  const dir = path.dirname(target);
  const run = writeChain.then(async () => {
    await fsp.mkdir(dir, { recursive: true, mode: 0o700 });
    await fsp.chmod(dir, 0o700).catch(() => {});
    const tmp = `${target}.${process.pid}.${Date.now()}.tmp`;
    await fsp.writeFile(tmp, text, { encoding: 'utf8', mode: 0o600 });
    await fsp.rename(tmp, target);
    await fsp.chmod(target, 0o600).catch(() => {});
  });
  writeChain = run.then(
    () => {},
    () => {}
  );
  return run;
}

function emitEnvelope(seq: number, envelope: NotificationStreamEnvelope): void {
  const ev: StoredStreamEvent = { seq, envelope };
  eventBuffer.push(ev);
  if (eventBuffer.length > STREAM_BUFFER_SIZE) {
    eventBuffer.splice(0, eventBuffer.length - STREAM_BUFFER_SIZE);
  }
  for (const fn of [...streamListeners]) {
    try {
      fn(ev);
    } catch (e) {
      console.warn('[notifications] SSE 监听器异常:', (e as Error).message);
    }
  }
}

function newId(prefix: string, existing: Set<string>): string {
  for (let i = 0; i < 10; i++) {
    const id = `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
    if (!existing.has(id)) return id;
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

export interface CreateNotificationInput {
  source: NotificationSource;
  level: NotificationLevel;
  title: string;
  body: string;
  dedupeKey?: string;
  missed?: boolean;
  silent?: boolean;
  reminderId?: string;
  action?: NotificationAction;
}

export function subscribeNotificationStream(listener: (ev: StoredStreamEvent) => void): () => void {
  streamListeners.add(listener);
  return () => {
    streamListeners.delete(listener);
  };
}

export async function getStreamStatus(afterSeq?: number): Promise<{
  latestSeq: number;
  oldestBufferedSeq: number;
  complete: boolean;
  events: StoredStreamEvent[];
}> {
  await ensureLoaded();
  const latestSeq = stateCache!.nextSeq - 1;
  if (typeof afterSeq !== 'number' || !Number.isInteger(afterSeq) || afterSeq < 0) {
    return { latestSeq, oldestBufferedSeq: eventBuffer[0]?.seq ?? latestSeq + 1, complete: false, events: [] };
  }
  if (eventBuffer.length === 0) {
    return {
      latestSeq,
      oldestBufferedSeq: latestSeq + 1,
      complete: afterSeq === latestSeq,
      events: [],
    };
  }
  const oldest = eventBuffer[0].seq;
  const complete = afterSeq <= latestSeq && afterSeq >= oldest - 1;
  const events = complete ? eventBuffer.filter((e) => e.seq > afterSeq) : [];
  return { latestSeq, oldestBufferedSeq: oldest, complete, events };
}

export async function listNotifications(opts: { limit?: number; beforeSeq?: number; unreadOnly?: boolean } = {}): Promise<{
  items: NotificationRecord[];
  unreadCount: number;
  latestSeq: number;
}> {
  await mutateChain;
  await ensureLoaded();
  const { notifications, nextSeq } = stateCache!;
  const limit = Math.min(
    MAX_NOTIFICATIONS_LIST_LIMIT,
    Math.max(1, Math.floor(opts.limit && Number.isFinite(opts.limit) ? opts.limit : 100))
  );
  const sorted = sortNotifications(notifications);
  const items = sorted
    .filter((n) => {
      if (opts.unreadOnly && (n.readAt || n.dismissedAt)) return false;
      if (typeof opts.beforeSeq === 'number' && Number.isFinite(opts.beforeSeq) && n.seq >= opts.beforeSeq) return false;
      return true;
    })
    .slice(0, limit)
    .map((n) => ({ ...n }));
  return { items, unreadCount: countUnread(notifications), latestSeq: nextSeq - 1 };
}

export async function createNotification(input: CreateNotificationInput): Promise<NotificationRecord> {
  return enqueueMutation(async () => {
    await ensureLoaded();
    const nextList = [...stateCache!.notifications];
    const pendingEvents: Array<{ seq: number; envelope: NotificationStreamEnvelope }> = [];
    const rec = pushNotificationSilent(nextList, stateCache!, input, pendingEvents);
    stateCache = { ...stateCache!, nextSeq: stateCache!.nextSeq, notifications: applyRetention(nextList) };
    await writeSnapshot(stateCache);
    for (const ev of pendingEvents) emitEnvelope(ev.seq, ev.envelope);
    return rec;
  });
}

export async function markNotificationsRead(
  target: string[] | 'all',
  readAt = Date.now()
): Promise<{ ids: string[]; readAt: number; unreadCount: number }> {
  return enqueueMutation(async () => {
    await ensureLoaded();
    const next = stateCache!.notifications.map((n) => ({ ...n }));
    const idSet = target === 'all' ? null : new Set(target);
    const changed: string[] = [];
    for (const n of next) {
      if (idSet && !idSet.has(n.id)) continue;
      if (!n.readAt) {
        n.readAt = readAt;
        changed.push(n.id);
      }
    }
    if (changed.length > 0) {
      const seq = stateCache!.nextSeq++;
      stateCache = { ...stateCache!, notifications: sortNotifications(next) };
      await writeSnapshot(stateCache);
      emitEnvelope(seq, { type: 'read', ids: changed, readAt });
    }
    return { ids: changed, readAt, unreadCount: countUnread(stateCache!.notifications) };
  });
}

export async function dismissNotifications(ids: string[]): Promise<{ ids: string[]; unreadCount: number }> {
  return enqueueMutation(async () => {
    await ensureLoaded();
    const next = stateCache!.notifications.map((n) => ({ ...n }));
    const idSet = new Set(ids);
    const changed: string[] = [];
    const now = Date.now();
    for (const n of next) {
      if (!idSet.has(n.id) || n.dismissedAt) continue;
      n.dismissedAt = now;
      if (!n.readAt) n.readAt = now;
      changed.push(n.id);
    }
    if (changed.length > 0) {
      const seq = stateCache!.nextSeq++;
      stateCache = { ...stateCache!, notifications: sortNotifications(next) };
      await writeSnapshot(stateCache);
      emitEnvelope(seq, { type: 'dismiss', ids: changed });
    }
    return { ids: changed, unreadCount: countUnread(stateCache!.notifications) };
  });
}

/* ---------------- 提醒 CRUD 与校验 ---------------- */

export interface ReminderCreateInput {
  kind: ReminderKind;
  title: string;
  note?: string;
  dueAt?: number;
  cron?: string;
  timeZone: string;
  enabled: boolean;
  sound: boolean;
}

export interface ReminderPatchInput {
  kind?: ReminderKind;
  title?: string;
  note?: string | null;
  dueAt?: number;
  cron?: string;
  timeZone?: string;
  enabled?: boolean;
  sound?: boolean;
}

function validateTitle(raw: unknown, required: boolean): string | undefined {
  if (raw === undefined && !required) return undefined;
  if (typeof raw !== 'string') throw new NotificationFieldError('title', 'title must be a string');
  const s = raw.trim();
  if (!s) throw new NotificationFieldError('title', 'title is required');
  if (s.length > MAX_REMINDER_TITLE) {
    throw new NotificationFieldError('title', `title must be at most ${MAX_REMINDER_TITLE} characters`);
  }
  return s;
}

function validateNote(raw: unknown): string | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== 'string') throw new NotificationFieldError('note', 'note must be a string');
  if (raw.length > MAX_REMINDER_NOTE) {
    throw new NotificationFieldError('note', `note must be at most ${MAX_REMINDER_NOTE} characters`);
  }
  return raw.trim() ? raw.trim() : undefined;
}

function validateCronFields(cronRaw: unknown, tzRaw: unknown, defaultTz: string): { cron: string; timeZone: string } {
  const cron = typeof cronRaw === 'string' ? cronRaw.trim() : '';
  if (!cron) throw new NotificationFieldError('cron', 'cron expression is required');
  const parsed = parseCron(cron);
  if (!parsed.ok) throw new NotificationFieldError('cron', parsed.error);
  if (parsed.parsed.isReboot) throw new NotificationFieldError('cron', '@reboot is not supported for reminders');
  const timeZone = tzRaw === undefined ? defaultTz : typeof tzRaw === 'string' ? tzRaw.trim() : '';
  if (!isValidTimeZone(timeZone)) {
    throw new NotificationFieldError('timeZone', 'timeZone must be a valid IANA time zone (e.g. Asia/Shanghai)');
  }
  return { cron, timeZone };
}

function validateDueAt(raw: unknown, now: number): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw) || !Number.isInteger(raw)) {
    throw new NotificationFieldError('dueAt', 'dueAt must be an integer epoch timestamp in milliseconds');
  }
  if (raw <= now) throw new NotificationFieldError('dueAt', 'dueAt must be in the future');
  return raw;
}

export function validateReminderCreateInput(raw: unknown, now = Date.now()): ReminderCreateInput {
  const body = isPlainObject(raw) ? raw : {};
  const kindRaw = body.kind === undefined ? 'once' : body.kind;
  if (kindRaw !== 'once' && kindRaw !== 'cron') {
    throw new NotificationFieldError('kind', 'kind must be once or cron');
  }
  const title = validateTitle(body.title, true)!;
  const note = validateNote(body.note);
  const enabled = body.enabled === undefined ? true : body.enabled;
  const sound = body.sound === undefined ? true : body.sound;
  if (typeof enabled !== 'boolean') throw new NotificationFieldError('enabled', 'enabled must be a boolean');
  if (typeof sound !== 'boolean') throw new NotificationFieldError('sound', 'sound must be a boolean');
  const timeZoneInput = body.timeZone === undefined ? defaultTimeZone() : body.timeZone;
  if (!isValidTimeZone(timeZoneInput)) {
    throw new NotificationFieldError('timeZone', 'timeZone must be a valid IANA time zone (e.g. Asia/Shanghai)');
  }
  const base: ReminderCreateInput = { kind: kindRaw, title, timeZone: timeZoneInput, enabled, sound };
  if (note !== undefined) base.note = note;
  if (kindRaw === 'once') {
    base.dueAt = validateDueAt(body.dueAt, now);
  } else {
    const { cron, timeZone } = validateCronFields(body.cron, body.timeZone, defaultTimeZone());
    base.cron = cron;
    base.timeZone = timeZone;
  }
  return base;
}

export function validateReminderPatchInput(raw: unknown, current: ReminderRecord, now = Date.now()): ReminderRecord {
  const body = isPlainObject(raw) ? raw : {};
  const next: ReminderRecord = { ...current, updatedAt: now };
  if ('kind' in body) {
    if (body.kind !== 'once' && body.kind !== 'cron') {
      throw new NotificationFieldError('kind', 'kind must be once or cron');
    }
    next.kind = body.kind;
  }
  if ('title' in body) next.title = validateTitle(body.title, true)!;
  if ('note' in body) {
    const note = validateNote(body.note);
    if (note === undefined) delete next.note;
    else next.note = note;
  }
  if ('enabled' in body) {
    if (typeof body.enabled !== 'boolean') throw new NotificationFieldError('enabled', 'enabled must be a boolean');
    next.enabled = body.enabled;
  }
  if ('sound' in body) {
    if (typeof body.sound !== 'boolean') throw new NotificationFieldError('sound', 'sound must be a boolean');
    next.sound = body.sound;
  }
  const becameEnabled = next.enabled && !current.enabled;
  if (next.kind === 'once') {
    if ('dueAt' in body || 'kind' in body) {
      next.dueAt = validateDueAt('dueAt' in body ? body.dueAt : current.dueAt, now);
    } else if (becameEnabled && (!next.dueAt || next.dueAt <= now)) {
      throw new NotificationFieldError('dueAt', 'dueAt must be in the future to enable this reminder');
    }
    delete next.cron;
    if ('timeZone' in body) {
      if (!isValidTimeZone(body.timeZone)) {
        throw new NotificationFieldError('timeZone', 'timeZone must be a valid IANA time zone');
      }
      next.timeZone = body.timeZone.trim();
    }
  } else {
    if ('cron' in body || 'timeZone' in body || 'kind' in body || !next.cron) {
      const tzRaw = 'timeZone' in body ? body.timeZone : next.timeZone;
      const { cron, timeZone } = validateCronFields('cron' in body ? body.cron : next.cron, tzRaw, defaultTimeZone());
      next.cron = cron;
      next.timeZone = timeZone;
    }
    delete next.dueAt;
  }
  if (next.enabled) {
    next.nextFireAt = computeReminderNextFire(next, now);
    if (!next.nextFireAt && next.kind === 'once') {
      next.enabled = false;
      delete next.nextFireAt;
    }
    if (!next.nextFireAt) {
      throw new NotificationFieldError('cron', 'No upcoming occurrence found for this expression');
    }
  } else {
    delete next.nextFireAt;
  }
  return next;
}

export async function listReminders(): Promise<ReminderRecord[]> {
  await mutateChain;
  await ensureLoaded();
  return sortReminders(stateCache!.reminders).map((r) => ({ ...r }));
}

export async function getReminderById(id: string): Promise<ReminderRecord | null> {
  await mutateChain;
  await ensureLoaded();
  const found = stateCache!.reminders.find((r) => r.id === id);
  return found ? { ...found } : null;
}

export async function createReminderRecord(input: ReminderCreateInput): Promise<ReminderRecord> {
  return enqueueMutation(async () => {
    await ensureLoaded();
    const current = stateCache!.reminders;
    if (current.length >= MAX_REMINDERS) {
      throw new NotificationFieldError('limit', `At most ${MAX_REMINDERS} reminders are allowed`);
    }
    const now = Date.now();
    const rec: ReminderRecord = {
      ...input,
      id: newId('rem', new Set(current.map((r) => r.id))),
      createdAt: now,
      updatedAt: now,
    };
    rec.nextFireAt = computeReminderNextFire(rec, now);
    const list = sortReminders([...current, rec]);
    const seq = stateCache!.nextSeq++;
    stateCache = { ...stateCache!, nextSeq: stateCache!.nextSeq, reminders: list };
    await writeSnapshot(stateCache);
    emitEnvelope(seq, { type: 'reminder-upsert', reminder: { ...rec } });
    return { ...rec };
  });
}

export async function updateReminderRecord(id: string, patch: ReminderPatchInput): Promise<ReminderRecord | null> {
  return enqueueMutation(async () => {
    await ensureLoaded();
    const idx = stateCache!.reminders.findIndex((r) => r.id === id);
    if (idx < 0) return null;
    const now = Date.now();
    const next = validateReminderPatchInput(patch, stateCache!.reminders[idx], now);
    next.id = id;
    const list = [...stateCache!.reminders];
    list[idx] = next;
    const seq = stateCache!.nextSeq++;
    stateCache = { ...stateCache!, nextSeq: stateCache!.nextSeq, reminders: sortReminders(list) };
    await writeSnapshot(stateCache);
    emitEnvelope(seq, { type: 'reminder-upsert', reminder: { ...next } });
    return { ...next };
  });
}

export async function deleteReminderRecord(id: string): Promise<boolean> {
  return enqueueMutation(async () => {
    await ensureLoaded();
    const list = stateCache!.reminders;
    if (!list.some((r) => r.id === id)) return false;
    const seq = stateCache!.nextSeq++;
    stateCache = { ...stateCache!, nextSeq: stateCache!.nextSeq, reminders: list.filter((r) => r.id !== id) };
    await writeSnapshot(stateCache);
    emitEnvelope(seq, { type: 'reminder-delete', id });
    return true;
  });
}

/**
 * 调度器原子推进：在一次 mutation + 一次落盘内更新多条提醒状态并写入对应触发通知。
 * 保证「提醒 nextFireAt/lastFiredAt 推进」与「NotificationRecord 落盘」不会出现只成功一半的状态。
 */
export async function applyReminderBatch(
  reminders: ReminderRecord[],
  notifications: CreateNotificationInput[]
): Promise<{ reminders: ReminderRecord[]; items: NotificationRecord[] }> {
  return enqueueMutation(async () => {
    await ensureLoaded();
    const byId = new Map(stateCache!.reminders.map((r) => [r.id, { ...r }]));
    for (const r of reminders) byId.set(r.id, { ...r });
    const nextReminders = sortReminders([...byId.values()]);
    const nextNotifications = [...stateCache!.notifications];
    // 先暂存事件，落盘成功后再广播与入 ring buffer，避免「内存广播了但磁盘写失败」
    const pendingEvents: Array<{ seq: number; envelope: NotificationStreamEnvelope }> = [];
    const items: NotificationRecord[] = [];
    for (const n of notifications) {
      const saved = pushNotificationSilent(nextNotifications, stateCache!, n, pendingEvents);
      items.push(saved);
    }
    for (const r of reminders) {
      const seq = stateCache!.nextSeq++;
      pendingEvents.push({ seq, envelope: { type: 'reminder-upsert', reminder: { ...r } } });
    }
    stateCache = {
      ...stateCache!,
      nextSeq: stateCache!.nextSeq,
      reminders: nextReminders,
      notifications: applyRetention(nextNotifications),
    };
    await writeSnapshot(stateCache);
    for (const ev of pendingEvents) emitEnvelope(ev.seq, ev.envelope);
    return { reminders: reminders.map((r) => ({ ...r })), items };
  });
}

function pushNotificationSilent(
  list: NotificationRecord[],
  state: NotificationState,
  input: CreateNotificationInput,
  pendingEvents: Array<{ seq: number; envelope: NotificationStreamEnvelope }>
): NotificationRecord {
  const rec: NotificationRecord = {
    id: newId('ntf', new Set(list.map((n) => n.id))),
    seq: state.nextSeq++,
    source: isSource(input.source) ? input.source : 'system',
    level: isLevel(input.level) ? input.level : 'info',
    title: ((input.title || '').trim() || 'Notification').slice(0, MAX_NOTIFICATION_TITLE),
    body: (input.body || '').slice(0, MAX_NOTIFICATION_BODY),
    dedupeKey: (input.dedupeKey || '').slice(0, 200),
    createdAt: Date.now(),
  };
  if (input.missed) rec.missed = true;
  if (input.silent) rec.silent = true;
  if (input.reminderId && NOTIFICATION_ID_RE.test(input.reminderId)) rec.reminderId = input.reminderId;
  const action = sanitizeAction(input.action);
  if (action) rec.action = action;
  list.push(rec);
  pendingEvents.push({ seq: rec.seq, envelope: { type: 'upsert', item: { ...rec } } });
  return rec;
}
