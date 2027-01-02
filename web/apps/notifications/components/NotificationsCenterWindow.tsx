import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ClassicyAlert,
  ClassicyButton,
  ClassicyPopUpMenu,
  ClassicyScrollArea,
  ClassicyToggleButton,
  ClassicyWindow,
  dispatch,
  useAppManager,
  type ClassicyMenuItem,
} from '@classicy/classicy';
import { testReminderApi } from '../api';
import {
  dismissOneNotification,
  markAllRead,
  markOneRead,
  removeReminderItem,
  snoozeItem,
  updateReminderItem,
  useNotificationCenter,
} from '../../../common/notificationCenter';
import { useLayoutMode } from '../../../utils/responsive';
import {
  APP_ID,
  APP_NAME,
  ICON,
  LEVEL_LABEL,
  MAIN_WIN_ID,
  SOURCE_LABEL,
  canOpenTarget,
  describeReminderSchedule,
  formatNotificationTime,
  openTargetApp,
  reminderStatusLabel,
  type CenterTab,
  type NotificationFilter,
  type NotificationRecord,
  type ReminderRecord,
} from '../lib';

export interface NotificationsCenterWindowProps {
  appMenu: ClassicyMenuItem[];
  tab: CenterTab;
  onTabChange: (tab: CenterTab) => void;
  highlightReminderId: string | null;
  onHighlightReminder: (id: string | null) => void;
  onOpenNewReminder: () => void;
  onEditReminder: (reminder: ReminderRecord) => void;
  onOpenSettings: () => void;
  onClose: () => void;
  notice: string;
  onNotice: (text: string) => void;
}

const FILTER_OPTIONS: Array<{ value: NotificationFilter; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'unread', label: 'Unread' },
  { value: 'alerts', label: 'Alerts' },
];

function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function sortReminders(list: ReminderRecord[]): ReminderRecord[] {
  return [...list].sort((a, b) => {
    if (a.enabled !== b.enabled) return a.enabled ? -1 : 1;
    const an = a.nextFireAt ?? Number.POSITIVE_INFINITY;
    const bn = b.nextFireAt ?? Number.POSITIVE_INFINITY;
    if (an !== bn) return an - bn;
    return b.updatedAt - a.updatedAt;
  });
}

export function NotificationsCenterWindow({
  appMenu,
  tab,
  onTabChange,
  highlightReminderId,
  onHighlightReminder,
  onOpenNewReminder,
  onEditReminder,
  onOpenSettings,
  onClose,
  notice,
  onNotice,
}: NotificationsCenterWindowProps) {
  const layout = useLayoutMode();
  const mobile = layout === 'mobile';
  const { items, reminders, unreadCount, connected, loading, error, dndActive } = useNotificationCenter();

  const [filter, setFilter] = useState<NotificationFilter>('all');
  const [pendingDelete, setPendingDelete] = useState<ReminderRecord | null>(null);
  const [busyIds, setBusyIds] = useState<ReadonlySet<string>>(new Set());
  const deleteOutcomeRef = useRef<'cancel' | 'confirm'>('cancel');

  useEffect(() => {
    const storeWindow = useAppManager.getState().System.Manager.Applications.apps[APP_ID]?.windows?.[MAIN_WIN_ID];
    dispatch({
      type: 'ClassicyWindowOpen',
      app: { id: APP_ID },
      window: { id: MAIN_WIN_ID, ...(storeWindow ? { closed: false } : {}) },
    });
    dispatch({
      type: 'ClassicyWindowFocus',
      app: { id: APP_ID },
      window: { id: MAIN_WIN_ID },
    });
  }, []);

  const setBusy = useCallback((key: string, busy: boolean) => {
    setBusyIds((prev) => {
      if (prev.has(key) === busy) return prev;
      const next = new Set(prev);
      if (busy) next.add(key);
      else next.delete(key);
      return next;
    });
  }, []);

  const runAction = useCallback(
    (key: string, action: () => Promise<unknown>, successText?: string) => {
      if (busyIds.has(key)) return;
      setBusy(key, true);
      void action()
        .then(() => {
          if (successText) onNotice(successText);
        })
        .catch((e: unknown) => {
          onNotice(errorText(e));
        })
        .finally(() => {
          setBusy(key, false);
        });
    },
    [busyIds, onNotice, setBusy]
  );

  const visibleNotifications = useMemo(() => {
    return items.filter((n) => {
      if (filter === 'unread') return !n.readAt && !n.dismissedAt;
      if (filter === 'alerts') return !n.dismissedAt && (n.level === 'warning' || n.level === 'critical');
      return !n.dismissedAt;
    });
  }, [items, filter]);

  const sortedReminders = useMemo(() => sortReminders(reminders), [reminders]);
  const activeReminderCount = useMemo(() => reminders.filter((r) => r.enabled).length, [reminders]);

  const handleMarkAllRead = useCallback(() => {
    runAction('__all-read__', () => markAllRead(), 'Marked all notifications as read');
  }, [runAction]);

  const handleOpenNotification = useCallback(
    (item: NotificationRecord) => {
      void markOneRead(item.id).catch((e: unknown) => onNotice(errorText(e)));
      if (item.action && item.action.appId !== APP_ID) {
        if (!openTargetApp(item.action)) {
          onNotice('Target app is not available in this window');
        }
        return;
      }
      if (item.reminderId) {
        onHighlightReminder(item.reminderId);
        onTabChange('reminders');
        return;
      }
      if (item.source === 'reminder') {
        onTabChange('reminders');
        return;
      }
      onNotice('This notification has no linked window');
    },
    [onHighlightReminder, onNotice, onTabChange]
  );

  const canOpenNotification = (item: NotificationRecord): boolean => {
    if (item.action && item.action.appId !== APP_ID) return canOpenTarget(item.action);
    if (item.reminderId && reminders.some((r) => r.id === item.reminderId)) return true;
    return item.source === 'reminder';
  };

  const handleSnoozeNotification = (item: NotificationRecord) => {
    runAction(
      `snooze-${item.id}`,
      async () => {
        await snoozeItem(item.title, item.body || undefined, 10);
        await markOneRead(item.id);
      },
      'Snoozed for 10 minutes'
    );
  };

  const handleToggleReminder = (r: ReminderRecord, next: boolean) => {
    runAction(
      `toggle-${r.id}`,
      () => updateReminderItem(r.id, { enabled: next }),
      next ? `Enabled “${r.title}”` : `Disabled “${r.title}”`
    );
  };

  const handleDeleteConfirm = useCallback((target: ReminderRecord) => {
    runAction(
      `delete-${target.id}`,
      () => removeReminderItem(target.id),
      `Deleted reminder “${target.title}”`
    );
  }, [runAction]);

  const statusTone = error ? 'bad' : notice || connected ? 'ok' : 'warn';
  const statusText = error
    ? error
    : notice
      ? notice
      : loading
        ? 'Loading Notifications…'
        : connected
          ? dndActive
            ? 'Connected · Do Not Disturb Active'
            : 'Connected'
          : 'Reconnecting…';

  return (
    <>
      <ClassicyWindow
        id={MAIN_WIN_ID}
        appId={APP_ID}
        title={APP_NAME}
        icon={ICON}
        scrollable={false}
        growable
        resizable
        zoomable
        collapsable
        closable
        initialSize={mobile ? ['94%', 440] : [720, 520]}
        minimumSize={mobile ? [280, 280] : [680, 360]}
        initialPosition={['center', 'center']}
        appMenu={appMenu}
        onCloseFunc={onClose}
      >
        <div className="pt-ntf pt-ntf-root">
          <div className="pt-ntf-toolbar" role="toolbar" aria-label="Notifications toolbar">
            <div className="pt-ntf-toolbar-group" role="group" aria-label="Sections">
              <ClassicyToggleButton
                margin="sm"
                padding="sm"
                pressed={tab === 'notifications'}
                onChangeFunc={() => onTabChange('notifications')}
              >
                Notifications
              </ClassicyToggleButton>
              <ClassicyToggleButton
                margin="sm"
                padding="sm"
                pressed={tab === 'reminders'}
                onChangeFunc={() => onTabChange('reminders')}
              >
                Reminders
              </ClassicyToggleButton>
            </div>

            {tab === 'notifications' ? (
              <div className="pt-ntf-toolbar-group" role="group" aria-label="Notification actions">
                <ClassicyButton
                  margin="sm"
                  padding="sm"
                  disabled={unreadCount === 0 || busyIds.has('__all-read__')}
                  onClickFunc={handleMarkAllRead}
                >
                  Mark All Read
                </ClassicyButton>
                <span className="pt-ntf-field pt-ntf-field-filter">
                  <ClassicyPopUpMenu
                    id="ntf-filter"
                    label="Filter"
                    labelPosition="left"
                    options={FILTER_OPTIONS}
                    selected={filter}
                    size="medium"
                    onChangeFunc={(e) => setFilter(e.target.value as NotificationFilter)}
                  />
                </span>
              </div>
            ) : (
              <div className="pt-ntf-toolbar-group" role="group" aria-label="Reminder actions">
                <ClassicyButton margin="sm" padding="sm" onClickFunc={onOpenNewReminder}>
                  New Reminder
                </ClassicyButton>
              </div>
            )}

            <span className="pt-ntf-spacer" aria-hidden="true" />

            <div className="pt-ntf-toolbar-group" role="group" aria-label="Settings">
              <ClassicyButton margin="sm" padding="sm" onClickFunc={onOpenSettings}>
                Settings…
              </ClassicyButton>
            </div>
          </div>

          <ClassicyScrollArea
            className="pt-ntf-list-scroll"
            vertical="auto"
            horizontal="never"
            viewportProps={{ 'aria-label': tab === 'notifications' ? 'Notification list' : 'Reminder list' }}
          >
            {tab === 'notifications' ? (
              visibleNotifications.length === 0 ? (
                <div className="pt-ntf-empty">
                  <b>{loading ? 'Loading Notifications…' : 'No Notifications'}</b>
                  <span>
                    {items.length === 0
                      ? 'System alerts and reminders will appear here when they arrive.'
                      : filter !== 'all'
                        ? 'No notifications match the current filter.'
                        : 'New notifications will appear here.'}
                  </span>
                  {filter !== 'all' && items.length > 0 && (
                    <ClassicyButton margin="sm" padding="sm" onClickFunc={() => setFilter('all')}>
                      Show All Notifications
                    </ClassicyButton>
                  )}
                </div>
              ) : (
                <ul className="pt-ntf-list" aria-label="Notifications">
                  {visibleNotifications.map((item) => {
                    const isUnread = !item.readAt && !item.dismissedAt;
                    const openable = canOpenNotification(item);
                    return (
                      <li
                        key={item.id}
                        className={`pt-ntf-row pt-ntf-level-${item.level}${isUnread ? ' pt-ntf-row-unread' : ''}`}
                      >
                        <div className="pt-ntf-row-head">
                          <span
                            className={`pt-ntf-unread-dot${isUnread ? '' : ' pt-ntf-unread-dot-hidden'}`}
                            aria-label={isUnread ? 'Unread' : undefined}
                            aria-hidden={isUnread ? undefined : true}
                          />
                          <span className="pt-ntf-item-title">{item.title}</span>
                          <span className="pt-ntf-item-time" title={new Date(item.createdAt).toLocaleString()}>
                            {formatNotificationTime(item.createdAt)}
                          </span>
                        </div>
                        <div className="pt-ntf-row-meta">
                          <span>{SOURCE_LABEL[item.source] || item.source}</span>
                          <span aria-hidden="true">·</span>
                          <span>{LEVEL_LABEL[item.level] || item.level}</span>
                          {isUnread && <span className="pt-ntf-tag">New</span>}
                          {item.missed && <span className="pt-ntf-tag">Missed</span>}
                          {item.silent && <span className="pt-ntf-tag">Silent</span>}
                        </div>
                        {item.body && <div className="pt-ntf-row-body">{item.body}</div>}
                        <div className="pt-ntf-row-actions" role="group" aria-label={`Actions for ${item.title}`}>
                          <ClassicyButton
                            margin="sm"
                            padding="sm"
                            disabled={!openable}
                            title={
                              !openable && item.action
                                ? 'Target app is not available in this window'
                                : 'Open the linked app or reminder'
                            }
                            onClickFunc={() => handleOpenNotification(item)}
                          >
                            Open
                          </ClassicyButton>
                          <ClassicyButton
                            margin="sm"
                            padding="sm"
                            disabled={!isUnread}
                            onClickFunc={() => runAction(`read-${item.id}`, () => markOneRead(item.id))}
                          >
                            Mark Read
                          </ClassicyButton>
                          <ClassicyButton
                            margin="sm"
                            padding="sm"
                            disabled={busyIds.has(`snooze-${item.id}`)}
                            title="Create a one-time reminder 10 minutes from now"
                            onClickFunc={() => handleSnoozeNotification(item)}
                          >
                            Snooze 10m
                          </ClassicyButton>
                          <ClassicyButton
                            margin="sm"
                            padding="sm"
                            onClickFunc={() =>
                              runAction(
                                `dismiss-${item.id}`,
                                async () => {
                                  try {
                                    await dismissOneNotification(item.id);
                                  } catch (e) {
                                    await markOneRead(item.id).catch(() => {});
                                    throw e;
                                  }
                                }
                              )
                            }
                          >
                            Dismiss
                          </ClassicyButton>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )
            ) : sortedReminders.length === 0 ? (
              <div className="pt-ntf-empty">
                <b>{loading ? 'Loading Reminders…' : 'No Reminders'}</b>
                <span>Create a one-time or repeating reminder. Reminders fire on the server even when this window is closed.</span>
                <ClassicyButton isDefault margin="sm" padding="sm" onClickFunc={onOpenNewReminder}>
                  New Reminder
                </ClassicyButton>
              </div>
            ) : (
              <ul className="pt-ntf-list" aria-label="Reminders">
                {sortedReminders.map((r) => {
                  const highlighted = highlightReminderId === r.id;
                  return (
                    <li
                      key={r.id}
                      className={`pt-ntf-row pt-ntf-reminder-row${highlighted ? ' pt-ntf-row-highlight' : ''}`}
                    >
                      <div className="pt-ntf-row-head">
                        <span className="pt-ntf-item-title">{r.title}</span>
                        <span className={`pt-ntf-state${r.enabled ? ' pt-ntf-state-on' : ''}`}>
                          {reminderStatusLabel(r)}
                        </span>
                      </div>
                      <div className="pt-ntf-row-meta">
                        <span className="pt-ntf-cron-text">{describeReminderSchedule(r)}</span>
                        {r.kind === 'cron' && <span className="pt-ntf-tz">{r.timeZone}</span>}
                        {r.sound ? <span>Sound On</span> : <span>Silent</span>}
                      </div>
                      {r.note && <div className="pt-ntf-row-body">{r.note}</div>}
                      <div className="pt-ntf-row-actions" role="group" aria-label={`Actions for ${r.title}`}>
                        <ClassicyButton margin="sm" padding="sm" onClickFunc={() => onEditReminder(r)}>
                          Edit
                        </ClassicyButton>
                        <ClassicyToggleButton
                          margin="sm"
                          padding="sm"
                          pressed={r.enabled}
                          disabled={
                            busyIds.has(`toggle-${r.id}`) ||
                            (!r.enabled && r.kind === 'once' && (!r.dueAt || r.dueAt <= Date.now()))
                          }
                          title={
                            !r.enabled && r.kind === 'once' && (!r.dueAt || r.dueAt <= Date.now())
                              ? 'This one-time reminder time has passed. Use Edit to pick a new time.'
                              : 'Enable or disable this reminder'
                          }
                          onChangeFunc={(next) => handleToggleReminder(r, next)}
                        >
                          {r.enabled ? 'Enabled' : 'Enable'}
                        </ClassicyToggleButton>
                        <ClassicyButton
                          margin="sm"
                          padding="sm"
                          disabled={busyIds.has(`rsnooze-${r.id}`)}
                          onClickFunc={() =>
                            runAction(`rsnooze-${r.id}`, () => snoozeItem(r.title, r.note, 10), 'Snoozed for 10 minutes')
                          }
                        >
                          Snooze 10m
                        </ClassicyButton>
                        <ClassicyButton
                          margin="sm"
                          padding="sm"
                          disabled={busyIds.has(`test-${r.id}`)}
                          onClickFunc={() =>
                            runAction(`test-${r.id}`, () => testReminderApi(r.id), 'Test notification sent')
                          }
                        >
                          Test
                        </ClassicyButton>
                        <ClassicyButton
                          margin="sm"
                          padding="sm"
                          disabled={busyIds.has(`delete-${r.id}`)}
                          onClickFunc={() => {
                            deleteOutcomeRef.current = 'cancel';
                            setPendingDelete(r);
                          }}
                        >
                          Delete…
                        </ClassicyButton>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </ClassicyScrollArea>

          <div className="pt-ntf-statusbar" role="status" aria-live="polite">
            <span className={`pt-ntf-dot pt-ntf-dot-${statusTone}`} aria-hidden="true" />
            <span className={`pt-ntf-status-msg${error ? ' pt-ntf-status-error' : ''}`}>{statusText}</span>
            <span className="pt-ntf-spacer" aria-hidden="true" />
            <span className="pt-ntf-status-stat">
              {tab === 'notifications'
                ? `${unreadCount} Unread · ${visibleNotifications.length} Shown`
                : `${activeReminderCount} Active · ${reminders.length} Total`}
            </span>
          </div>
        </div>
      </ClassicyWindow>

      {pendingDelete && (
        <ClassicyAlert
          id="ntf-delete-reminder-alert"
          appId={APP_ID}
          alertType="caution"
          label={`Delete Reminder “${pendingDelete.title}”?`}
          message="This permanently removes the reminder schedule. Past notification history is kept."
          defaultButtonId="ntf-delete-cancel"
          buttons={[
            {
              id: 'ntf-delete-cancel',
              label: 'Cancel',
              role: 'cancel',
              onClick: () => {
                deleteOutcomeRef.current = 'cancel';
              },
            },
            {
              id: 'ntf-delete-confirm',
              label: 'Delete',
              role: 'default',
              onClick: () => {
                deleteOutcomeRef.current = 'confirm';
              },
            },
          ]}
          onClose={() => {
            const target = pendingDelete;
            const shouldDelete = deleteOutcomeRef.current === 'confirm';
            deleteOutcomeRef.current = 'cancel';
            setPendingDelete(null);
            if (shouldDelete && target) handleDeleteConfirm(target);
          }}
        />
      )}
    </>
  );
}
