/**
 * 通知中心应用（srv-notifications.app）：
 * - 常驻挂载于 Desktop / Mobile 的 ClassicyDesktop 内，负责 Applications 入口、appMenu、Help 菜单
 *   以及 OPEN_NOTIFICATION_CENTER_EVENT / OPEN_NOTIFICATION_SETTINGS_EVENT（铃铛 / Toast / 提醒 Open 统一入口）；
 * - 进入桌面 mainOpen=false，绝不自动打开主窗口（resetRestoredDesktopApps 也会关闭持久化恢复的 open）；
 * - 主窗口只含 Notifications / Reminders 两个视图（工具栏 ToggleButton 切换）；
 * - 设置窗、提醒编辑窗都是独立 ClassicyWindow 且全部条件渲染（遵守「次窗显隐一律条件渲染」约束）；
 *   Settings… 在应用首菜单（About 与 Quit 之间，⌘,），也可由主窗口工具栏 Settings… 或铃铛下拉打开；
 *   只打开设置窗时会打开宿主 app 但不置 mainOpen，因此不会在主窗口里切换出 Settings 视图。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ClassicyApp,
  ClassicyButton,
  ClassicyWindow,
  dispatch,
  useAppManager,
  useClassicyAboutMenu,
  useClassicyHelpMenu,
  type ClassicyMenuItem,
} from '@classicy/classicy';
import {
  OPEN_NEW_REMINDER_EVENT,
  OPEN_NOTIFICATION_CENTER_EVENT,
  OPEN_NOTIFICATION_SETTINGS_EVENT,
  markAllRead,
  refreshNotificationsCenter,
  toggleDoNotDisturb,
  useNotificationCenter,
} from '../../common/notificationCenter';
import { quitMenuItem } from '../../utils/quitMenuItem';
import {
  APP_ID,
  APP_NAME,
  HELP_WIN_ID,
  ICON,
  MAIN_WIN_ID,
  SETTINGS_WIN_ID,
  type CenterTab,
  type ReminderRecord,
} from './lib';
import { NotificationsCenterWindow } from './components/NotificationsCenterWindow';
import { ReminderFormWindow } from './components/ReminderFormWindow';
import { NotificationSettingsWindow } from './components/NotificationSettingsWindow';
import './styles.css';

interface OpenCenterDetail {
  tab?: CenterTab;
  reminderId?: string;
}

export function NotificationsApp(_props: { onLogout?: () => void }) {
  const [mainOpen, setMainOpen] = useState(false);
  const [tab, setTab] = useState<CenterTab>('notifications');
  const [highlightReminderId, setHighlightReminderId] = useState<string | null>(null);
  const [formTarget, setFormTarget] = useState<ReminderRecord | null | undefined>(undefined); // undefined=关闭，null=新建
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [notice, setNotice] = useState('');
  const noticeTimerRef = useRef<number | null>(null);
  const formNonceRef = useRef(0);
  const [formNonce, setFormNonce] = useState(0);

  // ClassicyApp 挂载后初始 open=false（resetRestoredDesktopApps 已关恢复项）；双击 Applications 图标会令 hostOpen false→true
  const hostOpen = useAppManager((s) => Boolean(s.System.Manager.Applications.apps[APP_ID]?.open));
  const prevHostOpenRef = useRef(hostOpen);
  const internalAppOpenRef = useRef(false);

  const ntfCenter = useNotificationCenter();
  const dndManualEnabled = ntfCenter.config?.dndEnabled ?? false;

  const showNotice = useCallback((text: string) => {
    setNotice(text);
    if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = window.setTimeout(() => {
      noticeTimerRef.current = null;
      setNotice('');
    }, 6000);
  }, []);

  useEffect(() => {
    return () => {
      if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current);
    };
  }, []);

  /** 打开宿主 ClassicyApp（children 只有在 host open=true 时才渲染），但不强开主窗口 */
  const ensureHostOpen = useCallback(() => {
    const apps = useAppManager.getState().System.Manager.Applications.apps;
    const app = apps[APP_ID];
    if (!app) return;
    if (!app.open) {
      internalAppOpenRef.current = true;
      dispatch({ type: 'ClassicyAppOpen', app: { id: APP_ID, name: APP_NAME, icon: ICON } });
    } else {
      dispatch({ type: 'ClassicyAppActivate', app: { id: APP_ID } });
    }
  }, []);

  const openCenter = useCallback(
    (nextTab?: CenterTab, reminderId?: string) => {
      if (nextTab) setTab(nextTab);
      if (reminderId !== undefined) setHighlightReminderId(reminderId || null);
      ensureHostOpen();
      setMainOpen(true);
    },
    [ensureHostOpen]
  );

  const closeMainWindow = useCallback(() => {
    setMainOpen(false);
    dispatch({ type: 'ClassicyWindowClose', app: { id: APP_ID }, window: { id: MAIN_WIN_ID } });
  }, []);

  const closeSettingsWindow = useCallback(() => {
    setSettingsOpen(false);
    // 同步把 store 里旧设置窗记录标记 closed，防止下次打开时因位置/状态残留或 focus 竞争闪动
    dispatch({ type: 'ClassicyWindowClose', app: { id: APP_ID }, window: { id: SETTINGS_WIN_ID } });
  }, []);

  const closeAllWindows = useCallback(() => {
    setMainOpen(false);
    setSettingsOpen(false);
    setFormTarget(undefined);
    setHelpOpen(false);
  }, []);

  const handleQuit = useCallback(() => {
    closeAllWindows();
    dispatch({ type: 'ClassicyAppClose', app: { id: APP_ID } });
  }, [closeAllWindows]);

  const openNewReminder = useCallback(() => {
    ensureHostOpen();
    formNonceRef.current += 1;
    setFormNonce(formNonceRef.current);
    setFormTarget(null);
  }, [ensureHostOpen]);

  const openEditReminder = useCallback(
    (r: ReminderRecord) => {
      ensureHostOpen();
      formNonceRef.current += 1;
      setFormNonce(formNonceRef.current);
      setFormTarget(r);
    },
    [ensureHostOpen]
  );

  const openSettings = useCallback(() => {
    ensureHostOpen();
    setSettingsOpen(true);
  }, [ensureHostOpen]);

  // 外部双击 Applications / 移动启动面板 dispatch ClassicyAppOpen：同步打开主窗口
  useEffect(() => {
    const wasOpen = prevHostOpenRef.current;
    prevHostOpenRef.current = hostOpen;
    if (hostOpen && !wasOpen) {
      if (internalAppOpenRef.current) {
        internalAppOpenRef.current = false;
      } else {
        setMainOpen(true);
      }
    } else if (!hostOpen && wasOpen) {
      internalAppOpenRef.current = false;
      setMainOpen(false);
      setSettingsOpen(false);
      setFormTarget(undefined);
      setHelpOpen(false);
    }
  }, [hostOpen]);

  // 铃铛 / Toast / 提醒卡 Open 统一事件；独立设置窗打开请求
  useEffect(() => {
    const onOpenEvent = (e: Event) => {
      const detail = (e as CustomEvent<OpenCenterDetail>).detail;
      openCenter(detail?.tab, detail?.reminderId);
    };
    window.addEventListener(OPEN_NOTIFICATION_CENTER_EVENT, onOpenEvent);
    window.addEventListener(OPEN_NOTIFICATION_SETTINGS_EVENT, openSettings);
    window.addEventListener(OPEN_NEW_REMINDER_EVENT, openNewReminder);
    return () => {
      window.removeEventListener(OPEN_NOTIFICATION_CENTER_EVENT, onOpenEvent);
      window.removeEventListener(OPEN_NOTIFICATION_SETTINGS_EVENT, openSettings);
      window.removeEventListener(OPEN_NEW_REMINDER_EVENT, openNewReminder);
    };
  }, [openCenter, openNewReminder, openSettings]);

  const handleToggleDnd = useCallback(() => {
    void toggleDoNotDisturb().catch((e: unknown) => {
      showNotice(e instanceof Error ? e.message : String(e));
    });
  }, [showNotice]);

  const handleMarkAllReadMenu = useCallback(() => {
    void markAllRead()
      .then(() => showNotice('Marked all notifications as read'))
      .catch((e: unknown) => showNotice(e instanceof Error ? e.message : String(e)));
  }, [showNotice]);

  const handleRefresh = useCallback(() => {
    refreshNotificationsCenter();
    showNotice('Refreshed notifications and reminders');
  }, [showNotice]);

  const handleNewReminderMenu = useCallback(() => {
    openNewReminder();
  }, [openNewReminder]);

  const handleSelectNotificationsTab = useCallback(() => {
    if (!mainOpen) openCenter('notifications');
    else setTab('notifications');
  }, [mainOpen, openCenter]);

  const handleSelectRemindersTab = useCallback(() => {
    if (!mainOpen) openCenter('reminders');
    else setTab('reminders');
  }, [mainOpen, openCenter]);

  // File → Close Window：按 store 中当前聚焦窗口关闭（不依赖打开先后顺序）
  const handleCloseWindow = useCallback(() => {
    const wins = useAppManager.getState().System.Manager.Applications.apps[APP_ID]?.windows ?? {};
    const focusedWin = Object.values(wins).find((w) => w.focused && !w.closed);
    if (focusedWin?.id === SETTINGS_WIN_ID) closeSettingsWindow();
    else if (focusedWin?.id === HELP_WIN_ID) setHelpOpen(false);
    else if (focusedWin?.id && focusedWin.id === 'srv-notifications-reminder-form') setFormTarget(undefined);
    else closeMainWindow();
  }, [closeMainWindow, closeSettingsWindow]);

  const { aboutMenuItem, aboutWindow } = useClassicyAboutMenu(APP_ID, APP_NAME, ICON);
  const quitItem = useMemo<ClassicyMenuItem>(() => {
    const item = quitMenuItem(APP_ID, APP_NAME, ICON);
    return {
      ...item,
      checked: false,
      onClickFunc: handleQuit,
    };
  }, [handleQuit]);

  const appMenu = useMemo<ClassicyMenuItem[]>(
    () => [
      {
        id: 'ntf-menu',
        title: APP_NAME,
        menuChildren: [
          { ...aboutMenuItem, checked: false },
          { id: 'spacer' },
          {
            id: 'ntf-m-settings',
            title: 'Settings…',
            keyboardShortcut: '⌘,',
            checked: false,
            onClickFunc: openSettings,
          },
          { id: 'spacer' },
          quitItem,
        ],
      },
      {
        id: 'ntf-file',
        title: 'File',
        menuChildren: [
          {
            id: 'ntf-m-new-reminder',
            title: 'New Reminder…',
            keyboardShortcut: '⌘N',
            checked: false,
            onClickFunc: handleNewReminderMenu,
          },
          { id: 'spacer' },
          {
            id: 'ntf-m-close',
            title: 'Close Window',
            keyboardShortcut: '⌘W',
            checked: false,
            onClickFunc: handleCloseWindow,
          },
        ],
      },
      {
        id: 'ntf-view',
        title: 'View',
        menuChildren: [
          {
            id: 'ntf-m-tab-notifications',
            title: 'Notifications',
            checked: mainOpen && tab === 'notifications',
            onClickFunc: handleSelectNotificationsTab,
          },
          {
            id: 'ntf-m-tab-reminders',
            title: 'Reminders',
            checked: mainOpen && tab === 'reminders',
            onClickFunc: handleSelectRemindersTab,
          },
          { id: 'spacer' },
          {
            id: 'ntf-m-refresh',
            title: 'Refresh',
            keyboardShortcut: '⌘R',
            checked: false,
            onClickFunc: handleRefresh,
          },
        ],
      },
      {
        id: 'ntf-actions',
        title: 'Actions',
        menuChildren: [
          {
            id: 'ntf-m-dnd',
            title: 'Do Not Disturb',
            checked: dndManualEnabled,
            onClickFunc: handleToggleDnd,
          },
          { id: 'spacer' },
          {
            id: 'ntf-m-mark-all-read',
            title: 'Mark All Read',
            checked: false,
            disabled: ntfCenter.unreadCount === 0,
            onClickFunc: handleMarkAllReadMenu,
          },
        ],
      },
    ],
    [
      aboutMenuItem,
      dndManualEnabled,
      handleCloseWindow,
      handleMarkAllReadMenu,
      handleNewReminderMenu,
      handleRefresh,
      handleSelectNotificationsTab,
      handleSelectRemindersTab,
      handleToggleDnd,
      mainOpen,
      ntfCenter.unreadCount,
      openSettings,
      quitItem,
      tab,
    ]
  );

  const helpItems = useMemo<ClassicyMenuItem[]>(
    () => [
      {
        id: 'ntf-m-help-guide',
        title: 'Notifications & Reminders Help',
        checked: false,
        onClickFunc: () => setHelpOpen(true),
      },
    ],
    []
  );
  useClassicyHelpMenu(APP_ID, helpItems);

  return (
    <>
      <ClassicyApp
        id={APP_ID}
        name={APP_NAME}
        icon={ICON}
        defaultWindow={MAIN_WIN_ID}
        showDesktopIcon={false}
        showInApplicationsFolder={true}
        windowlessMenu={appMenu}
        onReopen={() => openCenter()}
        quitMenuItem={false}
      >
        {mainOpen && (
          <NotificationsCenterWindow
            appMenu={appMenu}
            tab={tab}
            onTabChange={setTab}
            highlightReminderId={highlightReminderId}
            onHighlightReminder={setHighlightReminderId}
            onOpenNewReminder={openNewReminder}
            onEditReminder={openEditReminder}
            onOpenSettings={openSettings}
            onClose={closeMainWindow}
            notice={notice}
            onNotice={showNotice}
          />
        )}
        {formTarget !== undefined && (
          <ReminderFormWindow
            key={formTarget ? `${formTarget.id}-${formNonce}` : `new-${formNonce}`}
            initial={formTarget}
            onClose={() => setFormTarget(undefined)}
            onSaved={(r) => showNotice(`Saved reminder “${r.title}”`)}
          />
        )}
        {settingsOpen && <NotificationSettingsWindow onClose={closeSettingsWindow} appMenu={appMenu} />}
        {helpOpen && <NotificationsHelpWindow onClose={() => setHelpOpen(false)} />}
      </ClassicyApp>
      {aboutWindow}
    </>
  );
}

function NotificationsHelpWindow({ onClose }: { onClose: () => void }) {
  return (
    <ClassicyWindow
      id={HELP_WIN_ID}
      appId={APP_ID}
      title="Notifications Help"
      icon={ICON}
      closable
      resizable={false}
      zoomable={false}
      collapsable={false}
      scrollable="whenCapped"
      initialSize={[500, 0]}
      initialPosition={['center', 'center']}
      onCloseFunc={onClose}
    >
      <div className="pt-ntf pt-ntf-help">
        <h2>Notifications &amp; Reminders</h2>
        <ul>
          <li>Click the menu bar bell or the bell module on the Control Strip to drop down the notification list. Choose a notification to mark it read and open its target, or choose Open Notification Center.</li>
          <li>The main window has two views: Notifications and Reminders. Choose Settings… from the application menu (⌘,) or the toolbar to open the separate Settings window.</li>
          <li>System Monitor alerts fire after CPU, memory or disk stay above threshold for consecutive samples, and send a recovery notice when metrics return below threshold minus hysteresis.</li>
          <li>Certificate alerts come from the Certificates monitor; scheduled reminders and snoozed items are delivered by the reminder scheduler.</li>
          <li>Reminders run on the server: they are stored and scheduled on the server, and missed reminders within the grace window are grouped into one summary card when you return. This desktop app does not send system push notifications after the browser is closed.</li>
          <li>Do Not Disturb silences sounds, normal toasts and reminder cards, while unread badges and critical alerts still show.</li>
        </ul>
        <div className="pt-ntf-help-actions">
          <ClassicyButton isDefault onClickFunc={onClose}>
            OK
          </ClassicyButton>
        </div>
      </div>
    </ClassicyWindow>
  );
}
