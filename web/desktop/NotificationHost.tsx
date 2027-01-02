/**
 * 桌面通知宿主（Desktop 与 Mobile 两个壳都挂载在 ClassicyDesktop 内）：
 * - extension 后台宿主（notify-host.app）：挂载即 open、不出现在 Applications/桌面图标，
 *   resetRestoredDesktopApps() 跳过 extension，不违反「进桌面不自动启动应用」；
 * - 菜单栏铃铛 ClassicyMenuBarExtension：传 menuItems（不传打开窗口的 onClick），
 *   点击在铃铛下方下拉原生通知清单；
 * - 底部 Control Strip 铃铛模块（registerClassicyControlStripModule）：点击在 Control Strip 上方
 *   弹出同一份通知清单；
 * - 右上角非模态 Toast 层（portal 到 #classicyDesktop，最多 3 条 + 溢出计数）；
 * - 到点提醒 ClassicyAlert 串行队列（一次一个，Snooze 10 Minutes / Open / Dismiss）。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ClassicyAlert,
  ClassicyApp,
  ClassicyButton,
  ClassicyMenuBarExtension,
  registerClassicyControlStripModule,
  useClassicyAlertSound,
  type ClassicyMenuItem,
} from '@classicy/classicy';
import { Bell, BellOff } from 'pixelarticons/react';
import { PixelArtIcon } from '../ui/icons/pixelart';
import bell16Icon from '../assets/icons/bell16.svg?no-inline';
import bellUnread16Icon from '../assets/icons/bell-unread16.svg?no-inline';
import {
  getNotificationCenterSnapshot,
  dismissOneNotification,
  markManyRead,
  markAllRead,
  markOneRead,
  registerNotificationSoundHandler,
  removeAlertCardByKey,
  removeToastByItemId,
  requestOpenNotificationCenter,
  requestOpenNotificationSettings,
  requestOpenNewReminder,
  snoozeItem,
  toggleDoNotDisturb,
  useNotificationCenter,
} from '../common/notificationCenter';
import type { AlertCard, SummaryAlertCard } from '../common/notificationDelivery';
import type { NotificationRecord } from '../apps/notifications/types';
import { APP_ID as CENTER_APP_ID, ICON as CENTER_ICON, openTargetApp } from '../apps/notifications/lib';
import { buildNotificationMenuItems } from '../apps/notifications/notificationMenuModel';
import './notificationHost.css';

const HOST_APP_ID = 'notify-host.app';
const TOAST_VISIBLE_MAX = 3;

function playSafe(playAlertSound: () => void): void {
  try {
    playAlertSound();
  } catch {
    /* 浏览器尚未解锁 WebAudio 时静默兜底，视觉提醒照常 */
  }
}

function formatTime(ts: number): string {
  const d = new Date(ts);
  if (!Number.isFinite(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** 打开通知/提醒关联目标：指向通知中心自身的走统一打开事件（切 tab + 聚焦窗口），其余打开对应应用 */
function openItemTarget(item: NotificationRecord | undefined, fallbackTab: 'notifications' | 'reminders'): void {
  if (item?.action && item.action.appId !== CENTER_APP_ID && openTargetApp(item.action)) return;
  if (item?.reminderId) {
    requestOpenNotificationCenter('reminders', item.reminderId);
    return;
  }
  requestOpenNotificationCenter(item?.source === 'reminder' ? 'reminders' : fallbackTab);
}

/**
 * 菜单栏铃铛与底部 Control Strip 铃铛共用的下拉通知清单 hook。
 * Control Strip 的 menuItems 函数形式由 Classicy 作为 hook 调用，因此本 hook 内 hooks 调用全部无条件。
 */
function useBellNotificationMenuItems(): ClassicyMenuItem[] {
  const { items, unreadCount, loading, dndActive, config } = useNotificationCenter();
  const dndEnabled = config?.dndEnabled ?? false;

  return useMemo(
    () =>
      buildNotificationMenuItems(
        { items, unreadCount, loading, dndEnabled, dndActive },
        {
          onOpenItem: (id) => {
            const item = getNotificationCenterSnapshot().items.find((n) => n.id === id);
            if (!item) {
              requestOpenNotificationCenter('notifications');
              return;
            }
            void markOneRead(item.id).catch(() => {});
            if (item.action && item.action.appId !== CENTER_APP_ID && openTargetApp(item.action)) return;
            if (item.reminderId) requestOpenNotificationCenter('reminders', item.reminderId);
            else requestOpenNotificationCenter(item.source === 'reminder' ? 'reminders' : 'notifications');
          },
          onOpenCenter: () => requestOpenNotificationCenter('notifications'),
          onMarkAllRead: () => {
            void markAllRead().catch(() => {});
          },
          onToggleDnd: () => {
            void toggleDoNotDisturb().catch(() => {});
          },
          onOpenSettings: () => requestOpenNotificationSettings(),
          onNewReminder: () => requestOpenNewReminder(),
        }
      ),
    [items, unreadCount, loading, dndEnabled, dndActive]
  );
}

function notificationStripIcon(): string {
  const { unreadCount } = useNotificationCenter();
  return unreadCount > 0 ? bellUnread16Icon : bell16Icon;
}

function notificationStripTrayLabel(): string {
  const { unreadCount } = useNotificationCenter();
  return unreadCount > 0 ? `Notifications (${unreadCount} unread)` : 'Notifications';
}

// 模块顶层注册一次（与 monitor 的 Control Strip 模块同一模式）；appId 绑定常驻 extension 宿主 notify-host.app。
// icon / menuItems 用 hook 函数形式，状态变化时模块内实时更新，不会因反复 register 而强制重挂载关掉已打开菜单。
registerClassicyControlStripModule({
  id: 'wd-notifications-bell',
  appId: HOST_APP_ID,
  label: 'Notifications',
  icon: notificationStripIcon,
  fileIcon: CENTER_ICON,
  order: 40,
  menuItems: useBellNotificationMenuItems,
  trayLabel: notificationStripTrayLabel,
});

function ReminderAlertItem({
  card,
  onDone,
}: {
  card: Extract<AlertCard, { kind: 'reminder' }>;
  onDone: (action: 'snooze' | 'open' | 'dismiss') => void;
}) {
  const outcomeRef = useRef<'snooze' | 'open' | 'dismiss'>('dismiss');
  const { item } = card;
  return (
    <ClassicyAlert
      id="ntf-reminder-alert"
      appId={HOST_APP_ID}
      alertType={item.level === 'critical' ? 'stop' : item.level === 'warning' ? 'caution' : 'note'}
      label={item.title}
      message={
        <div className="pt-ntf-alert-body">
          <div className="pt-ntf-alert-note">{item.body || 'Reminder is due now.'}</div>
          <div className="pt-ntf-toast-meta">
            Reminder · {formatTime(item.createdAt)}
            {item.missed ? ' (missed earlier)' : ''}
          </div>
        </div>
      }
      playSound={false}
      defaultButtonId="ntf-rem-dismiss"
      buttons={[
        {
          id: 'ntf-rem-snooze',
          label: 'Snooze 10 Minutes',
          role: 'normal',
          onClick: () => {
            outcomeRef.current = 'snooze';
          },
        },
        {
          id: 'ntf-rem-open',
          label: 'Open',
          role: 'normal',
          onClick: () => {
            outcomeRef.current = 'open';
          },
        },
        {
          id: 'ntf-rem-dismiss',
          label: 'Dismiss',
          role: 'cancel',
          onClick: () => {
            outcomeRef.current = 'dismiss';
          },
        },
      ]}
      onClose={() => onDone(outcomeRef.current)}
    />
  );
}

function SummaryAlertItem({
  card,
  onDismissAll,
  onOpenItem,
}: {
  card: SummaryAlertCard;
  onDismissAll: () => void;
  onOpenItem: (item: NotificationRecord) => void;
}) {
  const outcomeRef = useRef<{ kind: 'dismiss' } | { kind: 'open'; item: NotificationRecord }>({ kind: 'dismiss' });
  const title =
    card.summaryKind === 'missed'
      ? `Missed Reminders (${card.items.length})`
      : card.summaryKind === 'background'
        ? `While You Were Away (${card.items.length})`
        : `Notifications Summary (${card.items.length})`;
  const preview = card.items.slice(0, 6);
  const first = card.items[0];
  const canOpenFirst = Boolean(first);
  return (
    <ClassicyAlert
      id={`ntf-summary-alert-${card.key}`}
      appId={HOST_APP_ID}
      alertType="note"
      label={title}
      message={
        <div className="pt-ntf-alert-body">
          {card.summaryKind === 'missed' && (
            <div className="pt-ntf-alert-note">These reminders fired while WatchDog OS was closed or unreachable:</div>
          )}
          {card.summaryKind === 'background' && (
            <div className="pt-ntf-alert-note">While this tab was in the background:</div>
          )}
          <ul className="pt-ntf-alert-list">
            {preview.map((n) => (
              <li key={n.id} className="pt-ntf-alert-item">
                {n.title}
              </li>
            ))}
            {card.items.length > preview.length && (
              <li className="pt-ntf-alert-item">…and {card.items.length - preview.length} more</li>
            )}
          </ul>
        </div>
      }
      playSound={false}
      defaultButtonId="ntf-sum-dismiss"
      buttons={[
        {
          id: 'ntf-sum-open',
          label: canOpenFirst ? 'Open Latest' : 'Open Center',
          role: 'normal',
          onClick: () => {
            outcomeRef.current = { kind: 'open', item: first };
          },
        },
        {
          id: 'ntf-sum-dismiss',
          label: 'Dismiss',
          role: 'cancel',
          onClick: () => {
            outcomeRef.current = { kind: 'dismiss' };
          },
        },
      ]}
      onClose={() => {
        const outcome = outcomeRef.current;
        if (outcome.kind === 'open' && outcome.item) {
          onOpenItem(outcome.item);
        } else {
          onDismissAll();
        }
      }}
    />
  );
}

export function NotificationHost() {
  const { unreadCount, toasts, alerts, dndActive } = useNotificationCenter();
  const bellMenuItems = useBellNotificationMenuItems();
  const playAlertSound = useClassicyAlertSound();
  const playRef = useRef(playAlertSound);
  playRef.current = playAlertSound;

  // 向共享 store 注册提示音函数：统一由 delivery reducer 决定何时播放（非 DND、可见、sound=true）
  useEffect(() => {
    registerNotificationSoundHandler(() => playSafe(playRef.current));
    return () => registerNotificationSoundHandler(null);
  }, []);

  const [portalTarget, setPortalTarget] = useState<HTMLElement | null>(null);
  useEffect(() => {
    setPortalTarget(document.getElementById('classicyDesktop') ?? document.body);
  }, []);

  const visibleToasts = toasts.slice(0, TOAST_VISIBLE_MAX);
  const hiddenToastCount = Math.max(0, toasts.length - TOAST_VISIBLE_MAX);
  const activeAlerts = useMemo(() => alerts.slice(0, 1), [alerts]);
  const currentAlert = activeAlerts[0] ?? null;

  const openCenter = useCallback(() => {
    requestOpenNotificationCenter('notifications');
  }, []);

  const handleAlertDone = useCallback(
    (card: AlertCard, action: 'snooze' | 'open' | 'dismiss') => {
      removeAlertCardByKey(card.key);
      if (card.kind === 'reminder') {
        const item = card.item;
        void markOneRead(item.id).catch(() => {});
        if (action === 'snooze') {
          void snoozeItem(item.title, item.body, 10).catch(() => {});
        } else if (action === 'open') {
          openItemTarget(item, 'reminders');
        }
      }
    },
    [openCenter]
  );

  const handleDismissSummary = useCallback((card: SummaryAlertCard) => {
    removeAlertCardByKey(card.key);
    const ids = card.items.filter((n) => !n.readAt && !n.dismissedAt).map((n) => n.id);
    if (ids.length > 0) void markManyRead(ids).catch(() => {});
  }, []);

  const handleSummaryOpen = useCallback((card: SummaryAlertCard, item: NotificationRecord) => {
    removeAlertCardByKey(card.key);
    void markOneRead(item.id).catch(() => {});
    openItemTarget(item, item.source === 'reminder' ? 'reminders' : 'notifications');
  }, []);

  const handleToastSnooze = useCallback((item: NotificationRecord) => {
    removeToastByItemId(item.id);
    void markOneRead(item.id).catch(() => {});
    void snoozeItem(item.title, item.body, 10).catch(() => {});
  }, []);

  const handleToastOpen = useCallback((item: NotificationRecord) => {
    removeToastByItemId(item.id);
    void markOneRead(item.id).catch(() => {});
    openItemTarget(item, item.source === 'reminder' ? 'reminders' : 'notifications');
  }, []);

  const handleToastClose = useCallback((item: NotificationRecord) => {
    removeToastByItemId(item.id);
    void dismissOneNotification(item.id).catch(() => {
      void markOneRead(item.id).catch(() => {});
    });
  }, []);

  const bellTitle = `${unreadCount > 0 ? `${unreadCount} Unread · ` : ''}Notifications${dndActive ? ' (Do Not Disturb)' : ''}`;

  return (
    <>
      <ClassicyApp
        id={HOST_APP_ID}
        name="Notification Host"
        icon={CENTER_ICON}
        extension
        bootIcon={false}
        showDesktopIcon={false}
        showInApplicationsFolder={false}
        addSystemMenu={false}
      >
        <ClassicyMenuBarExtension
          id="wd-notifications-bell"
          order={10}
          icon={CENTER_ICON}
          title={bellTitle}
          menuItems={bellMenuItems}
        >
          <span className="pt-ntf-bell-content" title={bellTitle}>
            <PixelArtIcon icon={dndActive ? BellOff : Bell} size={12} aria-hidden="true" />
            {unreadCount > 0 && (
              <span className="pt-ntf-bell-badge" aria-hidden="true">
                {unreadCount > 99 ? '99+' : unreadCount}
              </span>
            )}
          </span>
        </ClassicyMenuBarExtension>

        {currentAlert?.kind === 'reminder' && (
          <ReminderAlertItem
            key={currentAlert.key}
            card={currentAlert}
            onDone={(action) => handleAlertDone(currentAlert, action)}
          />
        )}
        {currentAlert?.kind === 'summary' && (
          <SummaryAlertItem
            key={currentAlert.key}
            card={currentAlert}
            onDismissAll={() => handleDismissSummary(currentAlert)}
            onOpenItem={(item) => handleSummaryOpen(currentAlert, item)}
          />
        )}
      </ClassicyApp>

      {portalTarget &&
        visibleToasts.length > 0 &&
        createPortal(
          <div className="pt-ntf-toast-layer" aria-live="polite" aria-label="Desktop notifications">
            {visibleToasts.map(({ item }) => (
              <div
                key={item.id}
                className={`pt-ntf-toast pt-ntf-toast-${item.level}`}
                role={item.level === 'critical' ? 'alert' : 'status'}
              >
                <div className="pt-ntf-toast-head">
                  <div className="pt-ntf-toast-title">{item.title}</div>
                  <button
                    type="button"
                    className="pt-ntf-toast-close"
                    aria-label="Close notification"
                    title="Close"
                    onClick={() => handleToastClose(item)}
                  >
                    ×
                  </button>
                </div>
                {item.body && <div className="pt-ntf-toast-body">{item.body}</div>}
                <div className="pt-ntf-toast-meta">
                  {item.source === 'monitor'
                    ? 'System Monitor'
                    : item.source === 'certs'
                      ? 'Certificates'
                      : item.source === 'reminder'
                        ? 'Reminder'
                        : item.source === 'schedule'
                          ? 'Schedule Task'
                          : item.source === 'shortcuts'
                            ? 'Shortcuts'
                            : item.source === 'test'
                              ? 'Test Reminder'
                              : 'System'}{' '}
                  · {formatTime(item.createdAt)}
                </div>
                <div className="pt-ntf-toast-actions">
                  {item.source !== 'reminder' && (
                    <ClassicyButton margin="sm" padding="sm" onClickFunc={() => handleToastSnooze(item)}>
                      Snooze 10m
                    </ClassicyButton>
                  )}
                  {(item.action || item.source === 'reminder' || item.source === 'test') && (
                    <ClassicyButton margin="sm" padding="sm" onClickFunc={() => handleToastOpen(item)}>
                      Open
                    </ClassicyButton>
                  )}
                </div>
              </div>
            ))}
            {hiddenToastCount > 0 && (
              <div className="pt-ntf-toast pt-ntf-toast-info" role="status">
                <div className="pt-ntf-toast-head">
                  <div className="pt-ntf-toast-title">+{hiddenToastCount} More Notifications</div>
                  <button
                    type="button"
                    className="pt-ntf-toast-close"
                    aria-label="Open notification center"
                    title="Open Notification Center"
                    onClick={openCenter}
                  >
                    →
                  </button>
                </div>
                <div className="pt-ntf-toast-meta">Click to view all in Notification Center</div>
              </div>
            )}
          </div>,
          portalTarget
        )}
    </>
  );
}
