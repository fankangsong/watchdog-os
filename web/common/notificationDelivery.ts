/**
 * 桌面通知呈现决策（纯函数，不依赖 DOM / React / Classicy，便于 Node 单测）。
 *
 * 三条硬规则：
 *  1. 首拉历史绝不重播历史 Toast / 提示音，只对宽限期内 missed 未读提醒合并出一张汇总卡；
 *  2. 页面切后台（hidden=true）只累计，切回前台合并为一张汇总卡；
 *  3. 免打扰（DND，浏览器本地时间，支持跨夜）不响铃、不弹普通 Toast 与提醒卡（critical 例外）。
 */

import type { NotificationLevel, NotificationRecord } from '../apps/notifications/types';

export interface DeliveryConfig {
  enabled: boolean;
  sound: boolean;
  toastEnabled: boolean;
  toastDurationMs: number;
  dndEnabled: boolean;
  dndStart: string;
  dndEnd: string;
  missedGraceMinutes: number;
}

export const DEFAULT_DELIVERY_CONFIG: DeliveryConfig = {
  enabled: true,
  sound: true,
  toastEnabled: true,
  toastDurationMs: 7000,
  dndEnabled: false,
  dndStart: '',
  dndEnd: '',
  missedGraceMinutes: 10,
};

function parseClockMinutes(s: string): number | null {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(s || '');
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

/** 判断免打扰是否生效：手动开关开启，或本地时间落在免打扰时段内（任一端为空或相等则时段未启用） */
export function isDndActive(
  cfg: Pick<DeliveryConfig, 'dndEnabled' | 'dndStart' | 'dndEnd'>,
  now: Date
): boolean {
  if (cfg.dndEnabled) return true;
  const start = parseClockMinutes(cfg.dndStart);
  const end = parseClockMinutes(cfg.dndEnd);
  if (start === null || end === null || start === end) return false;
  const cur = now.getHours() * 60 + now.getMinutes();
  if (start < end) return cur >= start && cur < end;
  return cur >= start || cur < end;
}

export interface ToastEntry {
  item: NotificationRecord;
  addedAt: number;
  expiresAt: number | null; // critical 为 null（不自动消失）
}

export type AlertCardKind = 'reminder' | 'summary';
export type SummaryKind = 'missed' | 'background' | 'dnd';

export interface ReminderAlertCard {
  key: string;
  kind: 'reminder';
  item: NotificationRecord;
  playSound: boolean;
}

export interface SummaryAlertCard {
  key: string;
  kind: 'summary';
  summaryKind: SummaryKind;
  items: NotificationRecord[];
  playSound: boolean;
}

export type AlertCard = ReminderAlertCard | SummaryAlertCard;

export interface DeliveryEventInput {
  kind: 'baseline' | 'live' | 'foreground' | 'dnd-ended' | 'catchup' | 'tick';
  now: number;
  nowDate: Date;
  hidden: boolean;
  baselineUnread?: NotificationRecord[];
  liveItem?: NotificationRecord;
  catchUpItems?: NotificationRecord[];
}

export interface DeliveryState {
  toasts: ToastEntry[];
  alerts: AlertCard[];
  /** 后台期间暂存的未读通知 */
  pendingBackground: NotificationRecord[];
  /** DND 期间暂存的普通通知/提醒 */
  pendingDnd: NotificationRecord[];
  presentedIds: string[];
}

export interface DeliveryResult {
  state: DeliveryState;
  /** 本次需要播放提示音（调用方仍需结合页面可见性与用户交互解锁情况） */
  playSound: boolean;
  /** 本次产生或追加到的提醒/汇总卡 */
  cardsChanged: boolean;
}

export function createInitialDeliveryState(): DeliveryState {
  return { toasts: [], alerts: [], pendingBackground: [], pendingDnd: [], presentedIds: [] };
}

function rememberPresented(list: string[], id: string): string[] {
  if (list.includes(id)) return list;
  const next = [...list, id];
  return next.length > 1000 ? next.slice(next.length - 1000) : next;
}

function mergeSummaryCard(
  alerts: AlertCard[],
  summaryKind: SummaryKind,
  incoming: NotificationRecord[],
  playSound: boolean,
  dedupeKey: string
): { alerts: AlertCard[]; changed: boolean } {
  const fresh = incoming.filter((n) => !n.readAt && !n.dismissedAt);
  if (fresh.length === 0) return { alerts, changed: false };
  const idx = alerts.findIndex((a) => a.kind === 'summary' && a.summaryKind === summaryKind);
  if (idx >= 0) {
    const prev = alerts[idx] as SummaryAlertCard;
    const byId = new Map<string, NotificationRecord>();
    for (const it of [...prev.items, ...fresh]) byId.set(it.id, it);
    const merged: SummaryAlertCard = {
      ...prev,
      items: [...byId.values()].sort((a, b) => b.seq - a.seq).slice(0, 50),
      playSound: prev.playSound || playSound,
    };
    const next = [...alerts];
    next[idx] = merged;
    return { alerts: next, changed: true };
  }
  const card: SummaryAlertCard = {
    key: `summary-${summaryKind}-${dedupeKey}-${fresh[0].id}`,
    kind: 'summary',
    summaryKind,
    items: fresh.sort((a, b) => b.seq - a.seq).slice(0, 50),
    playSound,
  };
  return { alerts: [...alerts, card], changed: true };
}

function addToast(toasts: ToastEntry[], item: NotificationRecord, now: number, durationMs: number): ToastEntry[] {
  if (toasts.some((t) => t.item.id === item.id)) return toasts;
  const critical = item.level === 'critical';
  const entry: ToastEntry = {
    item,
    addedAt: now,
    expiresAt: critical ? null : now + Math.max(3000, durationMs),
  };
  // 新的在前；只保留最近 20 条，渲染层再截最多 3 槽位
  return [entry, ...toasts].slice(0, 20);
}

function presentSingleLive(
  state: DeliveryState,
  cfg: DeliveryConfig,
  item: NotificationRecord,
  input: DeliveryEventInput
): { state: DeliveryState; playSound: boolean } {
  if (!cfg.enabled || item.readAt || item.dismissedAt) return { state, playSound: false };
  if (state.presentedIds.includes(item.id)) return { state, playSound: false };
  const base = { ...state, presentedIds: rememberPresented(state.presentedIds, item.id) };
  if (item.dismissedAt) return { state: base, playSound: false };

  // 服务端重启后补触发的 missed 提醒：不单独弹提醒卡，归入宽限/后台汇总逻辑
  if (item.missed) {
    const graceMs = Math.max(0, cfg.missedGraceMinutes) * 60_000;
    if (input.hidden) {
      return { state: { ...base, pendingBackground: [...base.pendingBackground, item].slice(-100) }, playSound: false };
    }
    if (isDndActive(cfg, input.nowDate) && item.level !== 'critical') {
      return { state: { ...base, pendingDnd: [...base.pendingDnd, item].slice(-100) }, playSound: false };
    }
    if (item.source === 'reminder' && input.now - item.createdAt <= graceMs) {
      const merged = mergeSummaryCard(base.alerts, 'missed', [item], cfg.sound && !item.silent, String(input.now));
      return { state: { ...base, alerts: merged.alerts }, playSound: merged.changed && cfg.sound && !item.silent };
    }
    return { state: base, playSound: false };
  }

  const dnd = isDndActive(cfg, input.nowDate);
  const exemptFromDnd = item.level === 'critical';
  if (input.hidden) {
    return { state: { ...base, pendingBackground: [...base.pendingBackground, item].slice(-100) }, playSound: false };
  }
  if (dnd && !exemptFromDnd) {
    return { state: { ...base, pendingDnd: [...base.pendingDnd, item].slice(-100) }, playSound: false };
  }

  const canSound = cfg.sound && !item.silent;
  if (item.source === 'reminder' && !item.dismissedAt) {
    const card: ReminderAlertCard = {
      key: `reminder-${item.id}`,
      kind: 'reminder',
      item,
      playSound: canSound,
    };
    return { state: { ...base, alerts: [...base.alerts, card] }, playSound: canSound };
  }

  // 非 reminder 来源：走 Toast；toastEnabled=false 时仅 critical 仍弹
  if (cfg.toastEnabled || exemptFromDnd || item.level === ('critical' as NotificationLevel)) {
    const toasts = addToast(base.toasts, item, input.now, cfg.toastDurationMs);
    const soundThis = canSound && item.level !== 'success';
    return { state: { ...base, toasts }, playSound: soundThis };
  }
  return { state: base, playSound: false };
}

function flushPending(
  state: DeliveryState,
  cfg: DeliveryConfig,
  input: DeliveryEventInput,
  bucket: 'background' | 'dnd'
): DeliveryResult {
  const list = bucket === 'background' ? state.pendingBackground : state.pendingDnd;
  const rest = {
    ...state,
    pendingBackground: bucket === 'background' ? [] : state.pendingBackground,
    pendingDnd: bucket === 'dnd' ? [] : state.pendingDnd,
  };
  if (list.length === 0 || input.hidden) return { state: rest, playSound: false, cardsChanged: false };
  const kind: SummaryKind = bucket === 'background' ? 'background' : 'dnd';
  const merged = mergeSummaryCard(rest.alerts, kind, list, false, `flush-${input.now}`);
  const hasSoundCandidate = list.some((n) => cfg.sound && !n.silent);
  return {
    state: { ...rest, alerts: merged.alerts },
    playSound: merged.changed && hasSoundCandidate,
    cardsChanged: merged.changed,
  };
}

export function reduceDelivery(prev: DeliveryState, cfg: DeliveryConfig, input: DeliveryEventInput): DeliveryResult {
  if (input.kind === 'tick') {
    const toasts = prev.toasts.filter((t) => t.expiresAt === null || t.expiresAt > input.now);
    let next = { ...prev, toasts };
    let playSound = false;
    let cardsChanged = false;
    // 若之前因 DND 积压而当前已不在 DND 且页面可见，自动补呈现
    if (!input.hidden && prev.pendingDnd.length > 0 && !isDndActive(cfg, input.nowDate)) {
      const r = flushPending(next, cfg, input, 'dnd');
      next = r.state;
      playSound = playSound || r.playSound;
      cardsChanged = cardsChanged || r.cardsChanged;
    }
    return { state: next, playSound, cardsChanged };
  }

  if (input.kind === 'baseline') {
    const freshState = createInitialDeliveryState();
    if (!cfg.enabled) return { state: freshState, playSound: false, cardsChanged: false };
    const unread = (input.baselineUnread || []).filter((n) => !n.readAt && !n.dismissedAt);
    let presentedIds: string[] = [];
    const missed: NotificationRecord[] = [];
    const graceMs = Math.max(0, cfg.missedGraceMinutes) * 60_000;
    for (const n of unread) {
      presentedIds = rememberPresented(presentedIds, n.id);
      // 只对宽限期内的 missed 提醒补汇总卡；普通历史告警绝不重播
      if (n.missed && n.source === 'reminder' && input.now - n.createdAt <= graceMs) {
        missed.push(n);
      }
    }
    let alerts: AlertCard[] = [];
    let playSound = false;
    if (missed.length > 0 && !input.hidden && !isDndActive(cfg, input.nowDate)) {
      const merged = mergeSummaryCard(alerts, 'missed', missed, cfg.sound, `base-${input.now}`);
      alerts = merged.alerts;
      playSound = missed.length > 0 && cfg.sound && !missed.every((m) => m.silent);
    } else if (missed.length > 0) {
      // 当前隐藏或处于 DND：不弹卡，仅在角标/通知中心呈现
    }
    return { state: { ...freshState, presentedIds, alerts }, playSound, cardsChanged: alerts.length > 0 };
  }

  if (input.kind === 'foreground' || input.kind === 'dnd-ended') {
    if (!cfg.enabled) return { state: { ...prev, pendingBackground: [], pendingDnd: [] }, playSound: false, cardsChanged: false };
    if (input.kind === 'foreground' && prev.pendingBackground.length > 0 && !input.hidden && !isDndActive(cfg, input.nowDate)) {
      return flushPending(prev, cfg, input, 'background');
    }
    if (input.kind === 'dnd-ended' && prev.pendingDnd.length > 0 && !isDndActive(cfg, input.nowDate) && !input.hidden) {
      return flushPending(prev, cfg, input, 'dnd');
    }
    return { state: prev, playSound: false, cardsChanged: false };
  }

  // 断线重连 / SSE 建连窗口内追赶到的积压通知：合并为一张后台汇总卡，不逐条重播 Toast / 提醒卡
  if (input.kind === 'catchup') {
    if (!cfg.enabled) return { state: prev, playSound: false, cardsChanged: false };
    const fresh = (input.catchUpItems || []).filter(
      (n) => !n.readAt && !n.dismissedAt && !prev.presentedIds.includes(n.id)
    );
    if (fresh.length === 0) return { state: prev, playSound: false, cardsChanged: false };
    let presentedIds = prev.presentedIds;
    for (const n of fresh) presentedIds = rememberPresented(presentedIds, n.id);
    const base = { ...prev, presentedIds };
    if (input.hidden) {
      const seen = new Set(base.pendingBackground.map((n) => n.id));
      const extra = fresh.filter((n) => !seen.has(n.id));
      return { state: { ...base, pendingBackground: [...base.pendingBackground, ...extra].slice(-100) }, playSound: false, cardsChanged: false };
    }
    if (isDndActive(cfg, input.nowDate)) {
      const normal = fresh.filter((n) => n.level !== 'critical');
      const critical = fresh.filter((n) => n.level === 'critical');
      const seen = new Set(base.pendingDnd.map((n) => n.id));
      const extra = normal.filter((n) => !seen.has(n.id));
      let toasts = base.toasts;
      for (const c of critical) toasts = addToast(toasts, c, input.now, cfg.toastDurationMs);
      return {
        state: {
          ...base,
          toasts,
          pendingDnd: [...base.pendingDnd, ...extra].slice(-100),
        },
        playSound: false,
        cardsChanged: false,
      };
    }
    const merged = mergeSummaryCard(base.alerts, 'background', fresh, false, `catchup-${input.now}`);
    return { state: { ...base, alerts: merged.alerts }, playSound: false, cardsChanged: merged.changed };
  }

  // live
  if (!input.liveItem || !cfg.enabled) return { state: prev, playSound: false, cardsChanged: false };
  const r = presentSingleLive(prev, cfg, input.liveItem, input);
  return { state: r.state, playSound: r.playSound, cardsChanged: r.state.alerts !== prev.alerts };
}
