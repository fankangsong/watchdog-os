/**
 * 桌面通知中心客户端单例（纯 TS store + useSyncExternalStore）。
 *
 * - 跟随桌面宿主（NotificationHost）挂载订阅，不按 useAppOpen 门控；
 * - SSE 用 fetch 流读取（Cookie 自动携带），支持 basePath（相对 URL './api/...'）；
 * - 401 只调 notifyUnauthorized()（endSession 整页重载），绝不发 /api/logout；
 * - 首拉 REST 建立基线（不重播历史 Toast），SSE 断线重连先 REST 对齐再续流；
 * - 对窗口外组件暴露稳定的命令函数（openNotificationCenter / openTargetApp 等）。
 */
import { useSyncExternalStore } from 'react';
import { saveAppConfig, fetchAppConfig, type NotificationsAppConfig } from '../api';
import { notifyUnauthorized } from './session';
import {
  DEFAULT_DELIVERY_CONFIG,
  createInitialDeliveryState,
  isDndActive,
  reduceDelivery,
  type DeliveryConfig,
  type DeliveryState,
} from './notificationDelivery';
import {
  createReminderApi,
  deleteReminderApi,
  dismissNotificationById,
  fetchAllUnreadNotifications,
  fetchNotificationsPage,
  fetchReminders,
  markAllNotificationsRead,
  markNotificationRead,
  markNotificationsReadBatch,
  snoozeReminderApi,
  updateReminderApi,
  type ReminderCreatePayload,
  type ReminderPatchPayload,
} from '../apps/notifications/api';
import type { NotificationRecord, NotificationStreamEnvelope, ReminderRecord } from '../apps/notifications/types';

export interface NotificationCenterStoreState {
  items: NotificationRecord[];
  reminders: ReminderRecord[];
  unreadCount: number;
  latestSeq: number;
  connected: boolean;
  loading: boolean;
  error: string | null;
  config: NotificationsAppConfig | null;
  configLoaded: boolean;
  dndActive: boolean;
  toasts: DeliveryState['toasts'];
  alerts: DeliveryState['alerts'];
}

type Listener = () => void;

const INITIAL_STATE: NotificationCenterStoreState = {
  items: [],
  reminders: [],
  unreadCount: 0,
  latestSeq: 0,
  connected: false,
  loading: true,
  error: null,
  config: null,
  configLoaded: false,
  dndActive: false,
  toasts: [],
  alerts: [],
};

const MAX_ITEMS_CACHE = 1000;

function toDeliveryConfig(c: NotificationsAppConfig | null): DeliveryConfig {
  if (!c) return DEFAULT_DELIVERY_CONFIG;
  return {
    enabled: c.enabled,
    sound: c.sound,
    toastEnabled: c.toastEnabled,
    toastDurationMs: c.toastDurationMs,
    dndEnabled: c.dndEnabled,
    dndStart: c.dndStart,
    dndEnd: c.dndEnd,
    missedGraceMinutes: c.missedGraceMinutes,
  };
}

let state: NotificationCenterStoreState = INITIAL_STATE;
let delivery: DeliveryState = createInitialDeliveryState();
const listeners = new Set<Listener>();
const centerOpenListeners = new Set<() => void>();

let subscriberCount = 0;
let started = false;
let stoppedByAuth = false;
let abortCtrl: AbortController | null = null;
let loopRunning = false;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let tickTimer: ReturnType<typeof setInterval> | null = null;
let configRefreshTimer: ReturnType<typeof setInterval> | null = null;
let reconciling: Promise<void> | null = null;
let reconcileAgain = false;
let soundHandler: (() => void) | null = null;
let streamCursorSeq = 0;
/** 本次 SSE 连接发起时间：早于此时间 2s 以上产生的事件视为断线追赶积压，不逐条弹 Toast/提醒卡 */
let sseConnectedAt = Date.now();
let catchUpBuffer: NotificationRecord[] = [];
const seenCatchUpIds = new Set<string>();

function emit(partial: Partial<NotificationCenterStoreState>): void {
  // 浅比较所有字段：全部未变时保持 state 引用不变且不通知订阅者（避免每秒 tick 无意义重渲染列表）
  let changed = false;
  for (const k of Object.keys(partial) as Array<keyof NotificationCenterStoreState>) {
    if (!Object.is(state[k], partial[k])) {
      changed = true;
      break;
    }
  }
  if (!changed) return;
  const next = { ...state, ...partial };
  state = next;
  for (const fn of [...listeners]) fn();
}

function applyDeliveryInput(input: Parameters<typeof reduceDelivery>[2]): void {
  const res = reduceDelivery(delivery, toDeliveryConfig(state.config), input);
  delivery = res.state;
  const dnd = isDndActive(toDeliveryConfig(state.config), input.nowDate);
  emit({
    toasts: res.state.toasts,
    alerts: res.state.alerts,
    dndActive: dnd,
  });
  if (res.playSound && state.config?.sound !== false) {
    // 统一在此触发一次提示音：ClassicyAlert 自身传 playSound={false}，避免双重播放
    if (typeof document === 'undefined' || !document.hidden) {
      if (res.playSound) soundHandler?.();
    }
  }
}

/** 按 id 集合从当前 Toast / 提醒弹窗 / 汇总卡中移除（已读或关闭时同步收起） */
function pruneDeliveryByIds(ids: Set<string>, includeRead: boolean): void {
  const toasts = delivery.toasts.filter((t) => !ids.has(t.item.id));
  const alerts = delivery.alerts
    .map((a) => {
      if (a.kind === 'reminder') return ids.has(a.item.id) ? null : a;
      const restItems = a.items.filter((it) => !ids.has(it.id));
      if (restItems.length === 0) return null;
      return restItems.length === a.items.length ? a : { ...a, items: restItems };
    })
    .filter((a): a is NonNullable<typeof a> => a !== null);
  if (includeRead) {
    delivery = { ...delivery, toasts, alerts };
  } else {
    delivery = { ...delivery, alerts };
  }
}

function upsertLocalItem(item: NotificationRecord): void {
  const idx = state.items.findIndex((n) => n.id === item.id);
  let next: NotificationRecord[];
  if (idx >= 0) {
    next = [...state.items];
    next[idx] = item;
  } else {
    next = [item, ...state.items];
  }
  next.sort((a, b) => b.seq - a.seq || b.createdAt - a.createdAt);
  const capped = next.slice(0, MAX_ITEMS_CACHE);
  // 已存在同 id 项且内容等价时跳过重排，避免 SSE 重发触发无意义重渲染/Toast
  if (idx >= 0 && JSON.stringify(state.items[idx]) === JSON.stringify(item)) return;
  // 未读数以服务端返回或本地全量缓存推算：用最新 upsert 时增量修正，再由 REST 对齐校准
  let delta = 0;
  if (idx >= 0) {
    const prev = state.items[idx];
    const wasUnread = !prev.readAt && !prev.dismissedAt;
    const isUnread = !item.readAt && !item.dismissedAt;
    if (wasUnread && !isUnread) delta = -1;
    else if (!wasUnread && isUnread) delta = 1;
  } else if (!item.readAt && !item.dismissedAt) {
    delta = 1;
  }
  const latestSeq = Math.max(state.latestSeq, item.seq);
  emit({ items: capped, unreadCount: Math.max(0, state.unreadCount + delta), latestSeq });
}

function upsertLocalReminder(reminder: ReminderRecord): void {
  const idx = state.reminders.findIndex((r) => r.id === reminder.id);
  const next = idx >= 0 ? state.reminders.map((r) => (r.id === reminder.id ? reminder : r)) : [...state.reminders, reminder];
  emit({ reminders: next });
}

function mergeFetchedWithLocal(fetched: NotificationRecord[]): { items: NotificationRecord[]; unreadCount: number } {
  const byId = new Map<string, NotificationRecord>();
  for (const n of fetched) byId.set(n.id, n);
  // 保护 REST 请求往返期间到达的 SSE 实时新项与本地刚标记的已读状态不被旧快照回滚
  for (const local of state.items) {
    const fetchedItem = byId.get(local.id);
    if (!fetchedItem) {
      if (local.seq > streamCursorSeq) byId.set(local.id, local);
      continue;
    }
    const localRead = local.readAt ?? 0;
    const fetchedRead = fetchedItem.readAt ?? 0;
    if (localRead > fetchedRead || (!fetchedItem.dismissedAt && local.dismissedAt)) {
      const merged: NotificationRecord = { ...fetchedItem, readAt: Math.max(localRead, fetchedRead) || undefined };
      if (local.dismissedAt || fetchedItem.dismissedAt) merged.dismissedAt = local.dismissedAt || fetchedItem.dismissedAt;
      byId.set(local.id, merged);
    }
  }
  const items = [...byId.values()].sort((a, b) => b.seq - a.seq).slice(0, MAX_ITEMS_CACHE);
  let unreadCount = 0;
  for (const n of items) {
    if (!n.readAt && !n.dismissedAt) unreadCount++;
  }
  return { items, unreadCount };
}

/**
 * 以服务端 unreadCount 为权威基准，扣除「本地已标已读但本次服务端快照尚未反映」的项，
 * 避免本地缓存截断（MAX_ITEMS_CACHE）或请求竞态导致角标偏差。
 */
function authoritativeUnreadCount(serverUnread: number, fetched: NotificationRecord[]): number {
  const fetchedById = new Map(fetched.map((n) => [n.id, n]));
  let adjust = 0;
  for (const local of state.items) {
    if (!local.readAt && !local.dismissedAt) continue;
    const f = fetchedById.get(local.id);
    if (f && !f.readAt && !f.dismissedAt && (local.readAt ?? 0) > 0) adjust++;
  }
  return Math.max(0, serverUnread - adjust);
}

function applyEnvelope(ev: NotificationStreamEnvelope): void {
  if (ev.type === 'upsert') {
    upsertLocalItem(ev.item);
    if (ev.item.createdAt < sseConnectedAt - 2000) {
      if (!seenCatchUpIds.has(ev.item.id)) {
        seenCatchUpIds.add(ev.item.id);
        if (seenCatchUpIds.size > 2000) {
          const first = seenCatchUpIds.values().next().value;
          if (first) seenCatchUpIds.delete(first);
        }
        catchUpBuffer.push(ev.item);
      }
    } else {
      applyDeliveryInput({ kind: 'live', now: Date.now(), nowDate: new Date(), hidden: typeof document !== 'undefined' && document.hidden, liveItem: ev.item });
    }
  } else if (ev.type === 'read') {
    const idSet = new Set(ev.ids);
    let unreadCount = state.unreadCount;
    const items = state.items.map((n) => {
      if (!idSet.has(n.id)) return n;
      if (!n.readAt && !n.dismissedAt) unreadCount = Math.max(0, unreadCount - 1);
      return { ...n, readAt: n.readAt || ev.readAt };
    });
    pruneDeliveryByIds(idSet, true);
    emit({ items, unreadCount, toasts: delivery.toasts, alerts: delivery.alerts });
  } else if (ev.type === 'dismiss') {
    const idSet = new Set(ev.ids);
    let unreadCount = state.unreadCount;
    const items = state.items.map((n) => {
      if (!idSet.has(n.id)) return n;
      if (!n.readAt && !n.dismissedAt) unreadCount = Math.max(0, unreadCount - 1);
      return { ...n, dismissedAt: n.dismissedAt || Date.now(), readAt: n.readAt || Date.now() };
    });
    pruneDeliveryByIds(idSet, true);
    emit({ items, unreadCount, toasts: delivery.toasts, alerts: delivery.alerts });
  } else if (ev.type === 'reminder-upsert') {
    upsertLocalReminder(ev.reminder);
  } else if (ev.type === 'reminder-delete') {
    emit({ reminders: state.reminders.filter((r) => r.id !== ev.id) });
  }
}

function flushCatchUp(): void {
  if (catchUpBuffer.length === 0) return;
  const items = catchUpBuffer;
  catchUpBuffer = [];
  applyDeliveryInput({
    kind: 'catchup',
    now: Date.now(),
    nowDate: new Date(),
    hidden: typeof document !== 'undefined' && document.hidden,
    catchUpItems: items,
  });
}

function handleStreamMessage(seq: number, event: string, data: string): void {
  if (seq > 0) {
    if (seq <= streamCursorSeq) return;
    // seq 有缺口（ring buffer 溢出或跳号）：REST 对齐兜底，同时继续应用当前帧
    if (streamCursorSeq > 0 && seq > streamCursorSeq + 1) {
      void reconcileRest();
    }
    streamCursorSeq = Math.max(streamCursorSeq, seq);
  }
  if (event === 'hello') {
    flushCatchUp();
    try {
      const parsed = JSON.parse(data) as { latestSeq?: number };
      if (typeof parsed.latestSeq === 'number' && parsed.latestSeq > state.latestSeq) {
        // hello 之后立即用 REST 把 [state.latestSeq, latestSeq] 补齐
        void reconcileRest();
      }
    } catch {
      /* 忽略非法 hello */
    }
    return;
  }
  try {
    const env = JSON.parse(data) as NotificationStreamEnvelope;
    applyEnvelope(env);
    if (seq > 0) emit({ latestSeq: Math.max(state.latestSeq, seq) });
  } catch {
    /* 忽略坏帧 */
  }
}

async function loadConfigOnce(): Promise<void> {
  try {
    const res = await fetchAppConfig('notifications');
    emit({ config: res.config, configLoaded: true });
  } catch (e) {
    // 401 已由 fetchAppConfig 内 notifyUnauthorized 处理
    if (e instanceof Error && e.name === 'Unauthorized') {
      stoppedByAuth = true;
      throw e;
    }
  }
}

async function reconcileRest(): Promise<void> {
  if (reconciling) {
    reconcileAgain = true;
    return reconciling;
  }
  reconciling = (async () => {
    do {
      reconcileAgain = false;
      try {
        const [page, allUnread, rem] = await Promise.all([
          fetchNotificationsPage({ limit: 200 }),
          fetchAllUnreadNotifications(),
          fetchReminders(),
        ]);
        const { items: merged } = mergeFetchedWithLocal([...page.items, ...allUnread.items]);
        emit({
          items: merged,
          reminders: rem.items,
          unreadCount: authoritativeUnreadCount(page.unreadCount, [...page.items, ...allUnread.items]),
          latestSeq: Math.max(state.latestSeq, page.latestSeq, allUnread.latestSeq),
          error: null,
        });
        // 注意：这里绝不推进 streamCursorSeq！SSE 连接已按连接时的 lastSeq 重放，
        // 若被 REST 快照推进游标，会把已到达但尚未读出的实时帧误判为重复而吞掉 Toast。
      } catch (e) {
        if (e instanceof Error && (e.name === 'Unauthorized' || e.name === 'NotificationUnauthorizedError')) {
          stoppedByAuth = true;
          return;
        }
        emit({ error: e instanceof Error ? e.message : String(e) });
      }
    } while (reconcileAgain && !stoppedByAuth && started);
    reconciling = null;
  })();
  return reconciling;
}

async function fetchBaseline(): Promise<boolean> {
  try {
    const [page, allUnread, rem] = await Promise.all([
      fetchNotificationsPage({ limit: 200 }),
      fetchAllUnreadNotifications(),
      fetchReminders(),
    ]);
    if (!started || stoppedByAuth) return false;
    const { items: merged } = mergeFetchedWithLocal([...page.items, ...allUnread.items]);
    emit({
      items: merged,
      reminders: rem.items,
      unreadCount: authoritativeUnreadCount(page.unreadCount, [...page.items, ...allUnread.items]),
      latestSeq: Math.max(state.latestSeq, page.latestSeq, allUnread.latestSeq),
      loading: false,
      error: null,
    });
    streamCursorSeq = Math.max(streamCursorSeq, page.latestSeq, allUnread.latestSeq);
    applyDeliveryInput({
      kind: 'baseline',
      now: Date.now(),
      nowDate: new Date(),
      hidden: typeof document !== 'undefined' && document.hidden,
      baselineUnread: allUnread.items,
    });
    return true;
  } catch (e) {
    if (e instanceof Error && (e.name === 'Unauthorized' || e.name === 'NotificationUnauthorizedError')) {
      stoppedByAuth = true;
      return false;
    }
    emit({ error: e instanceof Error ? e.message : String(e), loading: false });
    return false;
  }
}

async function runStreamLoop(): Promise<void> {
  if (loopRunning) return;
  loopRunning = true;
  let attempt = 0;
  let baselined = false;
  while (started && !stoppedByAuth) {
    try {
      await loadConfigOnce();
      if (!baselined) {
        const ok = await fetchBaseline();
        if (!ok) throw new Error('baseline fetch failed');
        baselined = true;
      } else {
        await reconcileRest();
      }

      attempt = 0;
      while (started && !stoppedByAuth) {
        const lastSeq = streamCursorSeq;
        sseConnectedAt = Date.now();
        catchUpBuffer = [];
        abortCtrl = new AbortController();
        const res = await fetch(`./api/notifications/stream?lastSeq=${encodeURIComponent(String(lastSeq))}`, {
          method: 'GET',
          credentials: 'same-origin',
          headers: { Accept: 'text/event-stream' },
          signal: abortCtrl.signal,
        });
        if (res.status === 401) {
          notifyUnauthorized();
          stoppedByAuth = true;
          break;
        }
        if (!res.ok || !res.body) {
          throw new Error(`SSE HTTP ${res.status}`);
        }
        emit({ connected: true });
        // 连接建立后先 REST 对齐一次，覆盖「REST 基线 → SSE 订阅」之间窗口内的事件
        await reconcileRest();
        if (!started || stoppedByAuth) {
          abortCtrl.abort();
          break;
        }
        const reader = res.body.getReader();
        const decoder = new TextDecoder('utf-8');
        let buf = '';
        try {
          for (;;) {
            const { value, done } = await reader.read();
            if (done) break;
            if (value) buf += decoder.decode(value, { stream: true });
            if (buf.length > 1024 * 1024) buf = buf.slice(-65536);
            // 兼容 LF 与 CRLF 分帧
            buf = buf.replace(/\r\n/g, '\n');
            let idx = buf.indexOf('\n\n');
            while (idx >= 0) {
              const frame = buf.slice(0, idx);
              buf = buf.slice(idx + 2);
              let id = 0;
              let event = 'message';
              const dataLines: string[] = [];
              for (const line of frame.split('\n')) {
                if (!line || line.startsWith(':')) continue;
                if (line.startsWith('id:')) id = Number(line.slice(3).trim()) || 0;
                else if (line.startsWith('event:')) event = line.slice(6).trim();
                else if (line.startsWith('data:')) dataLines.push(line.slice(5).trimStart());
              }
              if (dataLines.length > 0) handleStreamMessage(id, event, dataLines.join('\n'));
              idx = buf.indexOf('\n\n');
            }
          }
        } finally {
          reader.releaseLock();
        }
        emit({ connected: false });
        if (!started || stoppedByAuth) break;
        throw new Error('SSE stream ended');
      }
    } catch (e) {
      if (stoppedByAuth || !started) break;
      if (e instanceof DOMException && e.name === 'AbortError') break;
      emit({ connected: false });
      const delay = Math.min(30_000, 1000 * Math.pow(2, Math.min(attempt, 5))) * (0.85 + Math.random() * 0.3);
      attempt++;
      await new Promise<void>((resolve) => {
        reconnectTimer = setTimeout(() => {
          reconnectTimer = null;
          resolve();
        }, delay);
      });
    }
  }
  loopRunning = false;
}

function onVisibilityChange(): void {
  const hidden = document.hidden;
  if (!hidden) {
    applyDeliveryInput({ kind: 'foreground', now: Date.now(), nowDate: new Date(), hidden: false });
    // 回前台同时轻量拉一次 REST 对齐角标与提醒列表
    if (started && !stoppedByAuth) void reconcileRest();
  }
}

function startInternal(): void {
  if (started) return;
  started = true;
  stoppedByAuth = false;
  streamCursorSeq = 0;
  delivery = createInitialDeliveryState();
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onVisibilityChange);
  }
  tickTimer = setInterval(() => {
    applyDeliveryInput({ kind: 'tick', now: Date.now(), nowDate: new Date(), hidden: typeof document !== 'undefined' && document.hidden });
  }, 1000);
  configRefreshTimer = setInterval(() => {
    if (started && !stoppedByAuth) void loadConfigOnce().catch(() => {});
  }, 30_000);
  void runStreamLoop();
}

function stopInternal(): void {
  started = false;
  if (abortCtrl) {
    abortCtrl.abort();
    abortCtrl = null;
  }
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  if (tickTimer) {
    clearInterval(tickTimer);
    tickTimer = null;
  }
  if (configRefreshTimer) {
    clearInterval(configRefreshTimer);
    configRefreshTimer = null;
  }
  if (typeof document !== 'undefined') {
    document.removeEventListener('visibilitychange', onVisibilityChange);
  }
}

function subscribe(listener: Listener): () => void {
  listeners.add(listener);
  subscriberCount++;
  if (subscriberCount === 1) startInternal();
  return () => {
    listeners.delete(listener);
    subscriberCount = Math.max(0, subscriberCount - 1);
    if (subscriberCount === 0) stopInternal();
  };
}

function getSnapshot(): NotificationCenterStoreState {
  return state;
}

export function useNotificationCenter(): NotificationCenterStoreState {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

/** 非 hook 场景（菜单回调等）读取当前快照；不要在组件渲染中替代 useNotificationCenter() */
export function getNotificationCenterSnapshot(): NotificationCenterStoreState {
  return state;
}

/** 桌面跨组件命令：请求打开通知中心主窗口或独立设置窗（Desktop / Mobile 的通知中心 App 监听） */
export const OPEN_NOTIFICATION_CENTER_EVENT = 'wd-open-notifications';
export const OPEN_NOTIFICATION_SETTINGS_EVENT = 'wd-open-notification-settings';
export const OPEN_NEW_REMINDER_EVENT = 'wd-open-new-reminder';

export function requestOpenNotificationCenter(tab?: 'notifications' | 'reminders', reminderId?: string): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(OPEN_NOTIFICATION_CENTER_EVENT, { detail: { tab, reminderId } }));
  }
  for (const fn of [...centerOpenListeners]) fn();
}

export function requestOpenNotificationSettings(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(OPEN_NOTIFICATION_SETTINGS_EVENT));
  }
}

export function requestOpenNewReminder(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(OPEN_NEW_REMINDER_EVENT));
  }
}

export function subscribeCenterOpenRequests(fn: () => void): () => void {
  centerOpenListeners.add(fn);
  return () => centerOpenListeners.delete(fn);
}

/** NotificationHost 挂载时注入提示音函数（useClassicyAlertSound） */
export function registerNotificationSoundHandler(fn: (() => void) | null): void {
  soundHandler = fn;
}

/* ---------------- 动作函数（窗口 / Toast / 提醒弹窗共用） ---------------- */

function removeToastsByIds(ids: string[]): void {
  const set = new Set(ids);
  delivery = { ...delivery, toasts: delivery.toasts.filter((t) => !set.has(t.item.id)) };
  emit({ toasts: delivery.toasts });
}

function removeAlertsByKey(key: string): void {
  delivery = { ...delivery, alerts: delivery.alerts.filter((a) => a.key !== key) };
  emit({ alerts: delivery.alerts });
}

export function removeToastByItemId(itemId: string): void {
  removeToastsByIds([itemId]);
}

export function removeAlertCardByKey(key: string): void {
  removeAlertsByKey(key);
}

export function dismissAlertCard(cardKey: string, markIdsRead: string[]): void {
  removeAlertsByKey(cardKey);
  if (markIdsRead.length > 0) {
    void markNotificationsReadBatch(markIdsRead).catch(() => {});
  }
}

export async function markOneRead(id: string): Promise<void> {
  await markNotificationRead(id);
  applyLocalRead([id]);
}

function applyLocalRead(ids: string[]): void {
  if (ids.length === 0) return;
  const idSet = new Set(ids);
  let unreadCount = state.unreadCount;
  const items = state.items.map((n) => {
    if (!idSet.has(n.id)) return n;
    if (!n.readAt && !n.dismissedAt) unreadCount = Math.max(0, unreadCount - 1);
    return { ...n, readAt: n.readAt || Date.now() };
  });
  pruneDeliveryByIds(idSet, true);
  emit({ items, unreadCount, toasts: delivery.toasts, alerts: delivery.alerts });
}

export async function markManyRead(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  await markNotificationsReadBatch(ids);
  applyLocalRead(ids);
}

export async function markAllRead(): Promise<void> {
  await markAllNotificationsRead();
  const now = Date.now();
  const items = state.items.map((n) => ({ ...n, readAt: n.readAt || now }));
  delivery = { ...delivery, toasts: [], alerts: [] };
  emit({ items, unreadCount: 0, toasts: [], alerts: [] });
}

export async function dismissOneNotification(id: string): Promise<void> {
  await dismissNotificationById(id);
  const idSet = new Set([id]);
  let unreadCount = state.unreadCount;
  const now = Date.now();
  const items = state.items.map((n) => {
    if (n.id !== id) return n;
    if (!n.readAt && !n.dismissedAt) unreadCount = Math.max(0, unreadCount - 1);
    return { ...n, dismissedAt: n.dismissedAt || now, readAt: n.readAt || now };
  });
  pruneDeliveryByIds(idSet, true);
  emit({ items, unreadCount, toasts: delivery.toasts, alerts: delivery.alerts });
}

export async function createReminderItem(payload: ReminderCreatePayload): Promise<ReminderRecord> {
  const item = await createReminderApi(payload);
  upsertLocalReminder(item);
  return item;
}

export async function updateReminderItem(id: string, patch: ReminderPatchPayload): Promise<ReminderRecord> {
  const item = await updateReminderApi(id, patch);
  upsertLocalReminder(item);
  return item;
}

export async function removeReminderItem(id: string): Promise<void> {
  await deleteReminderApi(id);
  emit({ reminders: state.reminders.filter((r) => r.id !== id) });
}

export async function snoozeItem(title: string, note?: string, delayMinutes = 10): Promise<ReminderRecord> {
  const item = await snoozeReminderApi({ title, note, delayMinutes });
  upsertLocalReminder(item);
  return item;
}

export async function toggleDoNotDisturb(): Promise<void> {
  const cur = state.config?.dndEnabled ?? false;
  const res = await saveAppConfig('notifications', { dndEnabled: !cur });
  emit({ config: res.config, configLoaded: true, dndActive: isDndActive(toDeliveryConfig(res.config), new Date()) });
}

export async function saveNotificationSettings(
  patch: Record<string, unknown>
): Promise<NotificationsAppConfig> {
  const res = await saveAppConfig('notifications', patch);
  emit({ config: res.config, configLoaded: true, dndActive: isDndActive(toDeliveryConfig(res.config), new Date()) });
  return res.config;
}

export function refreshNotificationsCenter(): void {
  void reconcileRest();
  void loadConfigOnce().catch(() => {});
}
