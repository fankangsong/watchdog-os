/**
 * 桌面通知与提醒共享类型（前后端镜像：前端在 web/apps/notifications/types.ts 引用结构）。
 * 全部字段可 JSON 序列化；本文件零运行时依赖（除常量/纯函数）。
 */
'use strict';

export type NotificationSource = 'monitor' | 'certs' | 'reminder' | 'schedule' | 'shortcuts' | 'system' | 'test';
export type NotificationLevel = 'info' | 'success' | 'warning' | 'critical';

/** 允许前端编程打开的 Classicy 应用白名单（后端写入 action 时也按此收敛） */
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
  /** 事件序列号（来自持久化 nextSeq，跨重启单调递增、不重用） */
  seq: number;
  source: NotificationSource;
  level: NotificationLevel;
  title: string;
  body: string;
  /** 同一来源/对象的聚合去重键（如 monitor:cpu、reminder:<id>） */
  dedupeKey: string;
  createdAt: number;
  readAt?: number;
  dismissedAt?: number;
  /** 关浏览器/断线期间错过、在宽限期内补记的通知（仅用于补汇总卡，不单独刷屏） */
  missed?: boolean;
  /** 触发源标记为静音（如单条提醒 sound=false）：前端仍可显示 Toast，但不播放提示音 */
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
  /** kind === 'once' 时的触发 epoch ms */
  dueAt?: number;
  /** kind === 'cron' 时的 5 段 cron 表达式 */
  cron?: string;
  /** IANA 时区名（如 Asia/Shanghai），once 也记录用于界面展示 */
  timeZone: string;
  enabled: boolean;
  /** 触发时是否播放提示音（同时受全局 sound 与免打扰约束） */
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

export interface StoredStreamEvent {
  seq: number;
  envelope: NotificationStreamEnvelope;
}

export class NotificationFieldError extends Error {
  field: string;
  constructor(field: string, message: string) {
    super(message);
    this.name = 'NotificationFieldError';
    this.field = field;
  }
}

export const MAX_NOTIFICATIONS_LIST_LIMIT = 500;
export const MAX_REMINDERS = 200;
export const MAX_NOTIFICATION_TITLE = 200;
export const MAX_NOTIFICATION_BODY = 4000;
export const MAX_REMINDER_TITLE = 200;
export const MAX_REMINDER_NOTE = 4000;
