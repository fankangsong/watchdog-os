/**
 * 铃铛下拉通知清单（纯函数模型，供菜单栏 ClassicyMenuBarExtension 与 Control Strip 模块共用）。
 *
 * - 不使用 checked：未读通知用 Classicy 原生 Notification Manager ◆ 标记
 *   （ClassicyMenuItem.mark = "diamond" + description），与开关项（Do Not Disturb）互不干扰，
 *   未读项也不会被渲染成可勾选框；
 * - 未读项置顶、其余按 seq 倒序，取前 MAX_DROPDOWN_ITEMS 条；空列表给一条 disabled 占位项。
 */
import type { ClassicyMenuItem } from '@classicy/classicy';

export const MAX_DROPDOWN_ITEMS = 8;
const MAX_MENU_TITLE_CHARS = 48;

export interface NotificationMenuModelInput {
  items: Array<{
    id: string;
    seq: number;
    title: string;
    source: string;
    createdAt: number;
    readAt?: number;
    dismissedAt?: number;
  }>;
  unreadCount: number;
  loading: boolean;
  dndEnabled: boolean;
  dndActive: boolean;
}

export interface NotificationMenuModelHandlers {
  onOpenItem: (id: string) => void;
  onOpenCenter: () => void;
  onMarkAllRead: () => void;
  onToggleDnd: () => void;
  onOpenSettings: () => void;
  onNewReminder: () => void;
}

function formatMenuTime(ts: number): string {
  const d = new Date(ts);
  if (!Number.isFinite(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function truncateNotificationTitle(title: string, max = MAX_MENU_TITLE_CHARS): string {
  const clean = title.replace(/\s+/g, ' ').trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

export function buildNotificationMenuItems(
  input: NotificationMenuModelInput,
  handlers: NotificationMenuModelHandlers
): ClassicyMenuItem[] {
  const unread: typeof input.items = [];
  const read: typeof input.items = [];
  for (const item of input.items) {
    if (item.dismissedAt) continue;
    if (!item.readAt) unread.push(item);
    else read.push(item);
  }
  const bySeqDesc = (a: { seq: number; createdAt: number }, b: { seq: number; createdAt: number }) =>
    b.seq - a.seq || b.createdAt - a.createdAt;
  unread.sort(bySeqDesc);
  read.sort(bySeqDesc);

  const activeTotal = unread.length + read.length;
  const preview = [...unread, ...read].slice(0, MAX_DROPDOWN_ITEMS);
  const extraCount = Math.max(0, activeTotal - preview.length);

  const rows: ClassicyMenuItem[] = [];
  if (preview.length === 0) {
    rows.push({
      id: 'wd-ntf-menu-empty',
      title: input.loading ? 'Loading Notifications…' : 'No Notifications',
      disabled: true,
    });
  } else {
    for (const item of preview) {
      const isUnread = !item.readAt;
      const title = truncateNotificationTitle(item.title);
      rows.push({
        id: `wd-ntf-menu-item-${item.id}`,
        title: `${title}  (${formatMenuTime(item.createdAt)})`,
        mark: isUnread ? 'diamond' : undefined,
        description: isUnread ? 'Unread notification' : undefined,
        onClickFunc: () => handlers.onOpenItem(item.id),
      });
    }
    if (extraCount > 0) {
      rows.push({
        id: 'wd-ntf-menu-more',
        title: `And ${extraCount} More Notification${extraCount === 1 ? '' : 's'}…`,
        onClickFunc: handlers.onOpenCenter,
      });
    }
  }

  return [
    {
      id: 'wd-ntf-menu-status',
      title:
        input.unreadCount > 0
          ? `${input.unreadCount} Unread Notification${input.unreadCount === 1 ? '' : 's'}`
          : 'No Unread Notifications',
      disabled: true,
    },
    ...(input.dndActive
      ? [
          {
            id: 'wd-ntf-menu-dnd-status',
            title: 'Do Not Disturb Active',
            disabled: true,
          },
        ]
      : []),
    { id: 'spacer' },
    ...rows,
    { id: 'spacer' },
    {
      id: 'wd-ntf-menu-open-center',
      title: 'Open Notification Center',
      isDefault: true,
      onClickFunc: handlers.onOpenCenter,
    },
    {
      id: 'wd-ntf-menu-new-reminder',
      title: 'New Reminder…',
      onClickFunc: handlers.onNewReminder,
    },
    { id: 'spacer' },
    {
      id: 'wd-ntf-menu-mark-all-read',
      title: 'Mark All Read',
      disabled: input.unreadCount === 0,
      onClickFunc: handlers.onMarkAllRead,
    },
    {
      id: 'wd-ntf-menu-dnd',
      title: 'Do Not Disturb',
      checked: input.dndEnabled,
      onClickFunc: handlers.onToggleDnd,
    },
    {
      id: 'wd-ntf-menu-settings',
      title: 'Settings…',
      onClickFunc: handlers.onOpenSettings,
    },
  ];
}
