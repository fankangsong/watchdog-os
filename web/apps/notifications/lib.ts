/** 通知中心应用常量与纯展示辅助 */
import { dispatch, useAppManager } from '@classicy/classicy';
import bellIcon from '../../assets/icons/bell.svg?no-inline';
import type { NotificationAction, NotificationLevel, NotificationSource, ReminderRecord } from './types';

export type { NotificationAction, NotificationLevel, NotificationRecord, NotificationSource, ReminderRecord } from './types';

export const APP_ID = 'srv-notifications.app';
export const APP_NAME = 'Notifications';
export const ICON = bellIcon;
export const MAIN_WIN_ID = 'srv-notifications-main';
export const REMINDER_FORM_WIN_ID = 'srv-notifications-reminder-form';
export const SETTINGS_WIN_ID = 'srv-notifications-settings';
export const HELP_WIN_ID = 'srv-notifications-help';

export type CenterTab = 'notifications' | 'reminders';
export type NotificationFilter = 'all' | 'unread' | 'alerts';

export const LEVEL_LABEL: Record<NotificationLevel, string> = {
  info: 'Info',
  success: 'Recovered',
  warning: 'Warning',
  critical: 'Critical',
};

export const SOURCE_LABEL: Record<NotificationSource, string> = {
  monitor: 'System Monitor',
  certs: 'Certificates',
  reminder: 'Reminder',
  schedule: 'Schedule Task',
  shortcuts: 'Shortcuts',
  system: 'System',
  test: 'Test',
};

const pad2 = (n: number) => String(n).padStart(2, '0');

/** 今天显示 HH:mm，非今天显示 MM/DD HH:mm */
export function formatNotificationTime(ts: number): string {
  const d = new Date(ts);
  if (!Number.isFinite(d.getTime())) return '';
  const now = new Date();
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  const hm = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  return sameDay ? hm : `${pad2(d.getMonth() + 1)}/${pad2(d.getDate())} ${hm}`;
}

/** 完整本地日期时间（用于提醒排期与预览） */
export function formatFullDateTime(ts: number): string {
  const d = new Date(ts);
  if (!Number.isFinite(d.getTime())) return '';
  return `${pad2(d.getMonth() + 1)}/${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

/** 目标应用是否在当前壳中挂载（未挂载时不允许跳转） */
export function canOpenTarget(action: NotificationAction | undefined): boolean {
  if (!action || action.kind !== 'open-app') return false;
  return Boolean(useAppManager.getState().System.Manager.Applications.apps[action.appId]);
}

/**
 * 编程打开目标应用（并尽力聚焦目标窗口）。
 * 目标应用未在当前壳挂载时返回 false，绝不创建空壳假记录。
 */
export function openTargetApp(action: NotificationAction | undefined): boolean {
  if (!action || action.kind !== 'open-app') return false;
  const apps = useAppManager.getState().System.Manager.Applications.apps;
  const rec = apps[action.appId];
  if (!rec) return false;
  dispatch({ type: 'ClassicyAppOpen', app: { id: rec.id, name: rec.name || rec.id, icon: rec.icon || ICON } });
  if (action.windowId && rec.windows?.[action.windowId]) {
    dispatch({ type: 'ClassicyWindowOpen', app: { id: rec.id }, window: { id: action.windowId, closed: false } });
    dispatch({ type: 'ClassicyWindowFocus', app: { id: rec.id }, window: { id: action.windowId } });
  }
  return true;
}

/** 提醒排期的人类可读摘要 */
export function describeReminderSchedule(r: ReminderRecord): string {
  if (r.kind === 'cron') {
    return `Cron ${r.cron || ''} (${r.timeZone})`;
  }
  return `Once · ${r.dueAt ? formatFullDateTime(r.dueAt) : 'Not set'}`;
}

/** 提醒当前状态标签 */
export function reminderStatusLabel(r: ReminderRecord): string {
  if (r.completedAt && !r.enabled) return 'Completed';
  if (!r.enabled) return 'Disabled';
  if (r.nextFireAt) return `Next: ${formatFullDateTime(r.nextFireAt)}`;
  return 'Scheduled';
}
