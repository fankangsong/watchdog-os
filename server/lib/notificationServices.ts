/**
 * 通知与提醒后台服务聚合入口（薄编排层）。
 * 由 server/runtime.ts 的 startBackgroundServices() 启动，
 * 由 server/index.ts 的 shutdown() 停止；本身不持有定时器状态。
 */
'use strict';

import { startReminderScheduler, stopReminderScheduler } from './notificationScheduler';
import { startNotificationRules, stopNotificationRules } from './notificationRules';
import { startEmailChannel, stopEmailChannel } from './emailChannel';
import { startScheduleNotifier, stopScheduleNotifier } from './scheduleNotify';
import { startShortcutNotifier, stopShortcutNotifier } from './shortcutNotify';

/** 启动提醒调度器、监控/证书规则引擎与 Gmail 邮件渠道（内部均幂等） */
export function startNotificationServices(): void {
  try {
    startReminderScheduler();
  } catch (e) {
    console.warn('[notifications] 提醒调度器启动失败:', (e as Error).message);
  }
  try {
    startNotificationRules();
  } catch (e) {
    console.warn('[notifications] 通知规则引擎启动失败:', (e as Error).message);
  }
  try {
    startEmailChannel();
  } catch (e) {
    console.warn('[notifications] Gmail 邮件渠道启动失败:', (e as Error).message);
  }
  try {
    startScheduleNotifier();
  } catch (e) {
    console.warn('[notifications] 定时任务通知扫描器启动失败:', (e as Error).message);
  }
  try {
    startShortcutNotifier();
  } catch (e) {
    console.warn('[notifications] 快捷指令通知扫描器启动失败:', (e as Error).message);
  }
}

/** 停止提醒调度器、规则引擎与 Gmail 渠道并清理定时器 */
export function stopNotificationServices(): void {
  try {
    stopReminderScheduler();
  } catch {
    /* 停机清理忽略异常 */
  }
  try {
    stopNotificationRules();
  } catch {
    /* 停机清理忽略异常 */
  }
  try {
    stopEmailChannel();
  } catch {
    /* 停机清理忽略异常 */
  }
  try {
    stopScheduleNotifier();
  } catch {
    /* 停机清理忽略异常 */
  }
  try {
    stopShortcutNotifier();
  } catch {
    /* 停机清理忽略异常 */
  }
}
