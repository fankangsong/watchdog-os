/** 桌面通知与提醒前端类型（与 server/lib/notificationTypes.ts 保持镜像） */

export type NotificationSource = 'monitor' | 'certs' | 'reminder' | 'schedule' | 'shortcuts' | 'system' | 'test';
export type NotificationLevel = 'info' | 'success' | 'warning' | 'critical';

export const NOTIFICATION_ACTION_APP_IDS = [
  'srv-monitor.app',
  'srv-certs.app',
  'srv-printer.app',
  'srv-notifications.app',
  'srv-finder.app',
  'stickies.app',
] as const;

export type NotificationActionAppId = (typeof NOTIFICATION_ACTION_APP_IDS)[number];

export interface NotificationAction {
  kind: 'open-app';
  appId: NotificationActionAppId;
  windowId?: string;
}

export interface NotificationRecord {
  id: string;
  seq: number;
  source: NotificationSource;
  level: NotificationLevel;
  title: string;
  body: string;
  dedupeKey: string;
  createdAt: number;
  readAt?: number;
  dismissedAt?: number;
  missed?: boolean;
  silent?: boolean;
  reminderId?: string;
  action?: NotificationAction;
}

export type ReminderKind = 'once' | 'cron';

export interface ReminderRecord {
  id: string;
  title: string;
  note?: string;
  kind: ReminderKind;
  dueAt?: number;
  cron?: string;
  timeZone: string;
  enabled: boolean;
  sound: boolean;
  createdAt: number;
  updatedAt: number;
  nextFireAt?: number;
  lastFiredAt?: number;
  completedAt?: number;
}

export type NotificationStreamEnvelope =
  | { type: 'upsert'; item: NotificationRecord }
  | { type: 'read'; ids: string[]; readAt: number }
  | { type: 'dismiss'; ids: string[] }
  | { type: 'reminder-upsert'; reminder: ReminderRecord }
  | { type: 'reminder-delete'; id: string };

export interface NotificationCenterState {
  items: NotificationRecord[];
  reminders: ReminderRecord[];
  unreadCount: number;
  latestSeq: number;
  connected: boolean;
  loading: boolean;
  error: string | null;
}
