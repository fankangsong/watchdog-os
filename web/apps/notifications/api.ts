/** 桌面通知与提醒 REST 封装（全部相对路径，兼容任意 basePath；401 统一走 unauthorized） */
import { notifyUnauthorized } from '../../common/session';
import type { NotificationRecord, ReminderKind, ReminderRecord } from './types';

export class NotificationApiError extends Error {
  status: number;
  field?: string;
  constructor(message: string, status: number, field?: string) {
    super(message);
    this.name = 'NotificationApiError';
    this.status = status;
    this.field = field;
  }
}

export class NotificationUnauthorizedError extends Error {
  constructor() {
    super('Unauthorized');
    this.name = 'NotificationUnauthorizedError';
  }
}

async function ntfRequest<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, init);
  if (r.status === 401) {
    notifyUnauthorized();
    throw new NotificationUnauthorizedError();
  }
  const data = (await r.json().catch(() => null)) as (T & { error?: string; field?: string }) | null;
  if (!r.ok) {
    throw new NotificationApiError(data?.error || `HTTP ${r.status}`, r.status, data?.field);
  }
  return data as T;
}

export function fetchNotificationsPage(params: { limit?: number; beforeSeq?: number; unreadOnly?: boolean } = {}) {
  const q = new URLSearchParams();
  if (params.limit !== undefined) q.set('limit', String(params.limit));
  if (params.beforeSeq !== undefined) q.set('beforeSeq', String(params.beforeSeq));
  if (params.unreadOnly) q.set('unread', '1');
  const qs = q.toString();
  return ntfRequest<{ items: NotificationRecord[]; unreadCount: number; latestSeq: number }>(
    `./api/notifications${qs ? `?${qs}` : ''}`
  );
}

export function fetchAllUnreadNotifications() {
  return ntfRequest<{ items: NotificationRecord[]; unreadCount: number; latestSeq: number }>(
    './api/notifications?unread=1&limit=500'
  );
}

export function markNotificationRead(id: string) {
  return ntfRequest<{ ok: true }>(`./api/notifications/${encodeURIComponent(id)}/read`, { method: 'POST' });
}

export function markNotificationsReadBatch(ids: string[]) {
  return ntfRequest<{ ok: true }>('./api/notifications/read', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ids }),
  });
}

export function markAllNotificationsRead() {
  return ntfRequest<{ ok: true }>('./api/notifications/read-all', { method: 'POST' });
}

export function dismissNotificationById(id: string) {
  return ntfRequest<{ ok: true }>(`./api/notifications/${encodeURIComponent(id)}/dismiss`, { method: 'POST' });
}

export function fetchReminders() {
  return ntfRequest<{ items: ReminderRecord[] }>('./api/reminders');
}

export interface ReminderCreatePayload {
  kind: ReminderKind;
  title: string;
  note?: string;
  dueAt?: number;
  cron?: string;
  timeZone: string;
  enabled?: boolean;
  sound?: boolean;
}

export type ReminderPatchPayload = Partial<Omit<ReminderCreatePayload, 'note'>> & { note?: string | null };

export function createReminderApi(body: ReminderCreatePayload) {
  return ntfRequest<{ item: ReminderRecord }>('./api/reminders', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }).then((r) => r.item);
}

export function updateReminderApi(id: string, body: ReminderPatchPayload) {
  return ntfRequest<{ item: ReminderRecord }>(`./api/reminders/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }).then((r) => r.item);
}

export function deleteReminderApi(id: string) {
  return ntfRequest<{ ok: true }>(`./api/reminders/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export function testReminderApi(id: string) {
  return ntfRequest<{ ok: true; item: NotificationRecord }>(
    `./api/reminders/${encodeURIComponent(id)}/test`,
    { method: 'POST' }
  );
}

export function snoozeReminderApi(body: { title: string; note?: string; delayMinutes?: number }) {
  return ntfRequest<{ item: ReminderRecord }>('./api/reminders/snooze', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }).then((r) => r.item);
}

export function sendTestGmailApi() {
  return ntfRequest<{ ok: true }>('./api/notifications/email/test', { method: 'POST' });
}

export function previewCronApi(cron: string, timeZone: string) {
  return ntfRequest<{ runs: string[] }>('./api/reminders/preview', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ cron, timeZone }),
  }).then((r) => r.runs);
}
