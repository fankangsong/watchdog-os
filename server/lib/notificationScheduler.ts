/**
 * 到点提醒调度器（服务端 7×24 运行，与浏览器是否打开无关）。
 *
 * - 纯计划函数 planReminderTick 负责判定到期/宽限内补触发/超宽限过期推进，便于无 IO 单测；
 * - 运行时通过 applyReminderBatch 在一次 mutation + 一次落盘内原子推进提醒状态并写入通知；
 * - setTimeout 指向最近 nextFireAt，上限 5s 周期校准（防系统休眠漂移，并保证 API 新建提醒准点感知）；
 * - 策略参数每次从 getNotificationPolicy() 实时读取，支持 config.yaml 热更新。
 */
'use strict';

import { nextCronOccurrence } from './reminderSchedule';
import {
  applyReminderBatch,
  createNotification,
  getNotificationPolicy,
  listReminders,
  type CreateNotificationInput,
} from './notificationStore';
import type { NotificationRecord, ReminderRecord } from './notificationTypes';

/** 正常定时器抖动容忍：30s 内的延迟视为准点触发，不标 missed（与 missedGraceMinutes=0 兼容） */
export const NORMAL_TICK_LATE_MS = 30_000;
/** 调度器最长校准间隔（ms）：保证新建/修改提醒即使未显式 kick 也能在 5s 内被调度 */
export const MAX_SCHEDULER_INTERVAL_MS = 5_000;

export interface ReminderTickPlan {
  /** 需要写回 store 的提醒最新状态（按 id 唯一） */
  updates: ReminderRecord[];
  /** 需要随本次变更原子写入的通知 */
  notifications: CreateNotificationInput[];
  /** 实际产生通知的触发次数 */
  firedCount: number;
}

/** 构造提醒到点通知内容（dedupeKey 包含原计划触发时刻，天然防止同一时刻重复落盘） */
export function buildReminderNotification(
  reminder: ReminderRecord,
  scheduledAt: number,
  missed: boolean
): CreateNotificationInput {
  const input: CreateNotificationInput = {
    source: 'reminder',
    level: 'info',
    title: reminder.title,
    body: reminder.note && reminder.note.trim() ? reminder.note : 'Scheduled reminder',
    dedupeKey: `reminder:${reminder.id}:${scheduledAt}`,
    reminderId: reminder.id,
    silent: !reminder.sound,
    action: { kind: 'open-app', appId: 'srv-notifications.app' },
  };
  if (missed) input.missed = true;
  return input;
}

/** 构造「测试提醒」通知（手动触发测试接口用：不改动原提醒排期，source 标记为 test） */
export function buildReminderTestNotification(reminder: ReminderRecord): CreateNotificationInput {
  return {
    source: 'test',
    level: 'info',
    title: reminder.title || 'Reminder Test',
    body: reminder.note && reminder.note.trim() ? reminder.note : 'This is a test notification for your reminder.',
    dedupeKey: `reminder-test:${reminder.id}`,
    reminderId: reminder.id,
    silent: !reminder.sound,
    action: { kind: 'open-app', appId: 'srv-notifications.app' },
  };
}

/**
 * 计算一轮提醒触发计划（纯函数，不读写磁盘）：
 * - 正常到点（lateMs <= 30s）：触发且不标 missed；
 * - 延迟超过 30s 但在 missedGraceMinutes 宽限内（如服务重启恢复、休眠唤醒）：补触发一次并标 missed=true；
 *   cron 类型若积压了多个周期，合并补最近一次，下一次排期从 now 之后计算避免连续追赶刷屏；
 * - 超出宽限期：once 标记完成（enabled=false / completedAt），cron 直接推进到未来下一次，均不补发通知；
 * - 防重：nextFireAt <= lastFiredAt 的条目视为已触发过，不重复触发。
 */
export function planReminderTick(
  reminders: ReminderRecord[],
  now: number,
  graceMinutes: number
): ReminderTickPlan {
  const updates: ReminderRecord[] = [];
  const notifications: CreateNotificationInput[] = [];
  let firedCount = 0;
  const graceMs = Math.max(0, graceMinutes) * 60_000;
  const catchUpWindowMs = Math.max(NORMAL_TICK_LATE_MS, graceMs);

  for (const r of reminders) {
    if (!r.enabled || typeof r.nextFireAt !== 'number' || !Number.isFinite(r.nextFireAt)) continue;
    const scheduledAt = r.nextFireAt;
    if (scheduledAt > now) continue;
    // 防重复触发：同一计划时刻已经触发过
    if (typeof r.lastFiredAt === 'number' && r.lastFiredAt >= scheduledAt) continue;

    const lateMs = Math.max(0, now - scheduledAt);

    if (lateMs <= catchUpWindowMs) {
      // 触发（正常或宽限内补触发）
      const isCatchUp = lateMs > NORMAL_TICK_LATE_MS;
      const next: ReminderRecord = {
        ...r,
        lastFiredAt: now,
        updatedAt: now,
      };
      if (r.kind === 'once') {
        next.enabled = false;
        delete next.nextFireAt;
        next.completedAt = now;
      } else {
        const cron = r.cron || '';
        // 正常准点触发：从原触发点 scheduledAt 算下一次，避免每次延迟造成漂移；
        // 积压补触发（>60s）：从 now 之后算下一次，跳过中间积压的多个周期，只补一张提醒
        const fromMs = isCatchUp && lateMs > 60_000 ? now : scheduledAt;
        const nextRun = nextCronOccurrence(cron, r.timeZone, fromMs);
        if (nextRun && nextRun > now) {
          next.nextFireAt = nextRun;
        } else {
          // 表达式失效时安全停用，避免死循环
          next.enabled = false;
          delete next.nextFireAt;
        }
      }
      updates.push(next);
      notifications.push(buildReminderNotification(r, scheduledAt, isCatchUp));
      firedCount++;
      continue;
    }

    // 超出宽限期：不补通知，只推进/完成状态
    if (r.kind === 'once') {
      const next: ReminderRecord = { ...r, enabled: false, updatedAt: now, completedAt: now };
      delete next.nextFireAt;
      updates.push(next);
    } else {
      const nextRun = nextCronOccurrence(r.cron || '', r.timeZone, now);
      const next: ReminderRecord = { ...r, updatedAt: now };
      if (nextRun && nextRun > now) {
        next.nextFireAt = nextRun;
      } else {
        next.enabled = false;
        delete next.nextFireAt;
      }
      updates.push(next);
    }
  }

  return { updates, notifications, firedCount };
}

/** 从当前提醒列表计算下一次定时器唤醒延迟（ms），夹在 [250, maxIntervalMs] */
export function nextSchedulerDelayMs(
  reminders: ReminderRecord[],
  now: number,
  maxIntervalMs = MAX_SCHEDULER_INTERVAL_MS
): number {
  let minNext: number | null = null;
  for (const r of reminders) {
    if (!r.enabled || typeof r.nextFireAt !== 'number' || !Number.isFinite(r.nextFireAt)) continue;
    if (minNext === null || r.nextFireAt < minNext) minNext = r.nextFireAt;
  }
  if (minNext === null) return maxIntervalMs;
  const until = minNext - now;
  if (until <= 0) return 250;
  return Math.min(maxIntervalMs, Math.max(250, until));
}

let running = false;
let timer: ReturnType<typeof setTimeout> | null = null;
let inflight: Promise<void> | null = null;
let rerunRequested = false;

function scheduleNext(delayMs: number): void {
  if (!running) return;
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    timer = null;
    void runTick();
  }, Math.max(50, delayMs));
  if (typeof timer.unref === 'function') timer.unref();
}

async function runTick(): Promise<void> {
  if (!running) return;
  if (inflight) {
    rerunRequested = true;
    return inflight;
  }
  inflight = (async () => {
    try {
      do {
        rerunRequested = false;
        const policy = getNotificationPolicy();
        const reminders = await listReminders();
        if (!running) return;
        const remindersEnabled = policy.enabled && policy.sources.reminders.enabled;
        if (remindersEnabled) {
          const now = Date.now();
          const plan = planReminderTick(reminders, now, policy.missedGraceMinutes);
          if (plan.updates.length > 0) {
            await applyReminderBatch(plan.updates, plan.notifications);
          }
          if (!running) return;
          const updateMap = new Map(plan.updates.map((u) => [u.id, u]));
          const merged = reminders.map((r) => updateMap.get(r.id) || r);
          scheduleNext(nextSchedulerDelayMs(merged, Date.now()));
        } else {
          // 暂停期间不推进 nextFireAt：恢复开启时按 missedGraceMinutes 宽限规则处理错过的提醒
          scheduleNext(MAX_SCHEDULER_INTERVAL_MS);
        }
      } while (rerunRequested && running);
    } catch (e) {
      console.warn('[notifications] 提醒调度轮次失败:', (e as Error).message);
      scheduleNext(MAX_SCHEDULER_INTERVAL_MS);
    } finally {
      inflight = null;
    }
  })();
  return inflight;
}

/** 启动提醒调度器（幂等；首次立即异步对齐一次排期） */
export function startReminderScheduler(): void {
  if (running) return;
  running = true;
  scheduleNext(50);
}

/** 停止提醒调度器并清理定时器 */
export function stopReminderScheduler(): void {
  running = false;
  rerunRequested = false;
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
}

/** CRUD 后主动唤醒一次调度器（合并并发触发；未启动时为 no-op） */
export function kickReminderScheduler(): void {
  if (!running) return;
  void runTick();
}

/** 手动触发单条提醒测试通知落盘（不修改原排期，返回写入的通知记录） */
export async function fireReminderTestNow(reminder: ReminderRecord): Promise<NotificationRecord> {
  return createNotification(buildReminderTestNotification(reminder));
}
