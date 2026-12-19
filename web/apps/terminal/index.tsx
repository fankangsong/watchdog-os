import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import './styles.css';
import {
  ClassicyApp,
  useAppManager,
  useAppManagerDispatch,
  useClassicyAboutMenu,
  useClassicyEditMenu,
  type ClassicyMenuItem,
  type ClassicyWindowPositionX,
  type ClassicyWindowPositionY,
} from '@classicy/classicy';
import { quitMenuItem } from '../../utils/quitMenuItem';
import { useAppOpen } from '../../common/hooks/useAppOpen';
import { fetchTerminalStatus, prefsGetTerminal, prefsSetTerminal, Unauthorized } from '../../api';
import {
  APP_ID,
  APP_NAME,
  DEFAULT_SETTINGS,
  ICON,
  mergeServerSettings,
  type TerminalLink,
  type TerminalSettings,
} from './lib';
import { TerminalSettingsWindow } from './components/TerminalSettingsWindow';

/* xterm（含 addon-fit / addon-search）只在打开终端窗口时下载，不压进桌面首屏入口 chunk。 */
const TerminalWindow = lazy(() =>
  import('./components/TerminalWindow').then((m) => ({ default: m.TerminalWindow }))
);

const MAIN_WINDOW_ID = 'term-main';

interface TerminalWindowEntry {
  id: string;
  position: [ClassicyWindowPositionX, ClassicyWindowPositionY];
}

const createMainWindow = (): TerminalWindowEntry => ({
  id: MAIN_WINDOW_ID,
  position: ['center', 'center'],
});

/**
 * Terminal：可同时打开多个终端窗口，每个窗口挂载自己的 xterm + WebSocket 会话
 *（后端每条 WS 连接各自拉起一个 PTY / ttyd 会话），并拥有独立的查找窗与状态栏。
 * 外观设置与后端状态在应用级共享；设置由 Save 一次性写入 ~/.watchdog-os/data.json。
 */
export function TerminalApp() {
  const appOpen = useAppOpen(APP_ID);
  const dispatch = useAppManagerDispatch();
  const [windows, setWindows] = useState<TerminalWindowEntry[]>(() => [createMainWindow()]);
  const windowsRef = useRef(windows);
  windowsRef.current = windows;
  const nextWindowSeqRef = useRef(2);
  const prevOpenRef = useRef(appOpen);

  const [settings, setSettings] = useState<TerminalSettings>(DEFAULT_SETTINGS);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [backendReady, setBackendReady] = useState(false);
  const [backendLink, setBackendLink] = useState<TerminalLink | null>(null);
  const [shell, setShell] = useState('');

  /* ---------- 后端状态（区分未启用 / 未就绪 / 可用） ---------- */
  const refreshStatus = useCallback(async () => {
    try {
      const s = await fetchTerminalStatus();
      setShell([s.shell, ...s.shellArgs].filter(Boolean).join(' '));
      if (!s.enabled) {
        setBackendReady(false);
        setBackendLink({ state: 'error', message: 'Terminal is disabled (TERMINAL_ENABLED=false)', permanent: true });
      } else if (!s.ready) {
        setBackendReady(false);
        setBackendLink({ state: 'error', message: s.error || 'Terminal backend is starting', permanent: false });
      } else {
        setBackendReady(true);
        setBackendLink(null);
      }
    } catch (e) {
      if (e instanceof Unauthorized) return; // 401 已由 api 层统一通知并登出
      setBackendReady(false);
      setBackendLink({ state: 'error', message: e instanceof Error ? e.message : String(e), permanent: false });
    }
  }, []);

  useEffect(() => {
    if (!appOpen) return;
    let cancelled = false;
    void refreshStatus();
    // 偏好只读一次：服务端不可用时保留默认外观，不阻塞终端连接
    const hydrate = async () => {
      try {
        const r = await prefsGetTerminal();
        if (!cancelled) setSettings(mergeServerSettings(DEFAULT_SETTINGS, (r.terminal || {}) as Record<string, unknown>));
      } catch (e) {
        if (cancelled || e instanceof Unauthorized) return;
      }
    };
    void hydrate();
    return () => {
      cancelled = true;
    };
  }, [appOpen, refreshStatus]);

  // ttyd 启动失败会退避重试：未就绪期间周期性重探，一旦就绪所有窗口自动连接（不必手动 Retry）
  useEffect(() => {
    if (!appOpen || backendReady || backendLink?.permanent) return;
    const timer = window.setInterval(() => void refreshStatus(), 5000);
    return () => window.clearInterval(timer);
  }, [appOpen, backendReady, backendLink?.permanent, refreshStatus]);

  // 退出应用时所有终端窗口随 ClassicyApp 子组件卸载而断开；重开时回到单个主窗口。
  useEffect(() => {
    if (prevOpenRef.current && !appOpen) {
      setWindows([createMainWindow()]);
      setSettingsOpen(false);
      setSaveError('');
    }
    prevOpenRef.current = appOpen;
  }, [appOpen]);

  // 清理上一次会话遗留的终端/查找/设置窗口记录（如页面刷新时多窗口或查找窗仍处于打开态），
  // 否则未挂载但 closed=false 的记录会干扰 Classicy 的重开与聚焦判断。
  useEffect(() => {
    if (!appOpen) return;
    const app = useAppManager.getState().System.Manager.Applications.apps[APP_ID];
    const records = app?.windows ? Object.values(app.windows) : [];
    if (records.length === 0) return;
    const active = new Set(windowsRef.current.map((w) => w.id));
    for (const record of records) {
      const id = record?.id;
      if (!id) continue;
      const managed =
        id === MAIN_WINDOW_ID ||
        id.startsWith('term-win-') ||
        id === 'term-find' ||
        id.startsWith('term-find-') ||
        id === 'term-settings';
      if (managed && !active.has(id)) {
        dispatch({ type: 'ClassicyWindowDestroy', app: { id: APP_ID }, window: { id } });
      }
    }
    // 只在应用进入打开态时执行一次；读取最新窗口列表用 ref，避免随窗口增删误删已打开的工具窗。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [appOpen, dispatch]);

  /* ---------- 多窗口：每个窗口独立会话，外观设置共享 ---------- */
  const openNewWindow = useCallback(() => {
    setWindows((prev) => {
      // 没有窗口时恢复默认主窗口（保持 ClassicyApp defaultWindow 与几何记录语义）
      if (prev.length === 0) return [createMainWindow()];
      const seq = nextWindowSeqRef.current++;
      const offset = prev.length * 24;
      return [...prev, { id: `term-win-${seq}`, position: [110 + offset, 64 + offset] }];
    });
  }, []);

  const closeWindow = useCallback(
    (windowId: string) => {
      setWindows((prev) => prev.filter((w) => w.id !== windowId));
      // 立即移除主窗与专属查找窗的 Classicy 窗口记录，避免残留记录阻挡重开/聚焦。
      dispatch({ type: 'ClassicyWindowDestroy', app: { id: APP_ID }, window: { id: windowId } });
      dispatch({ type: 'ClassicyWindowDestroy', app: { id: APP_ID }, window: { id: `term-find-${windowId}` } });
    },
    [dispatch]
  );

  // ⌘N 新开窗口：菜单声明由 Classicy 分发器处理；这里在捕获阶段先一步接管，
  // 仅在 Terminal 位于前台时响应，对任意终端/查找/设置窗生效。
  const appFocused = useAppManager((s) => {
    const apps = s.System.Manager.Applications;
    return apps.focusedAppId === APP_ID || Boolean(apps.apps[APP_ID]?.focused);
  });
  useEffect(() => {
    if (!appOpen || !appFocused) return;
    const onKey = (e: KeyboardEvent) => {
      if (!e.metaKey && !e.ctrlKey) return;
      if (e.key.toLowerCase() !== 'n') return;
      e.preventDefault();
      e.stopPropagation();
      openNewWindow();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [appOpen, appFocused, openNewWindow]);

  /* ---------- 设置：Save 才落盘 ---------- */
  const openSettings = useCallback(() => {
    setSaveError('');
    setSettingsOpen(true);
  }, []);
  const closeSettings = useCallback(() => {
    setSettingsOpen(false);
    setSaveError('');
  }, []);
  const saveSettings = useCallback(async (next: TerminalSettings) => {
    setSaving(true);
    setSaveError('');
    try {
      await prefsSetTerminal(next);
      setSettings(next);
      setSettingsOpen(false);
    } catch (e) {
      if (e instanceof Unauthorized) return;
      setSaveError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  }, []);

  const { aboutMenuItem, aboutWindow } = useClassicyAboutMenu(APP_ID, APP_NAME, ICON);
  const editMenuItem = useClassicyEditMenu('tm');
  const settingsItem = useMemo<ClassicyMenuItem>(
    () => ({ id: 'tm-m-settings', title: 'Settings…', keyboardShortcut: '⌘,', onClickFunc: openSettings }),
    [openSettings]
  );
  const newWindowItem = useMemo<ClassicyMenuItem>(
    () => ({ id: 'tm-m-new-window', title: 'New Window', keyboardShortcut: '⌘N', onClickFunc: openNewWindow }),
    [openNewWindow]
  );
  const appMenuChildren = useMemo(
    () => [aboutMenuItem, { id: 'spacer' }, settingsItem, { id: 'spacer' }, quitMenuItem(APP_ID, APP_NAME, ICON)],
    [aboutMenuItem, settingsItem]
  );
  // 无窗口时（应用仍在运行）保留菜单栏：New Window 重新打开窗口，与桌面图标重开一致。
  const windowlessMenu = useMemo<ClassicyMenuItem[]>(
    () => [
      { id: 'tm-app', title: APP_NAME, menuChildren: appMenuChildren },
      { id: 'tm-file', title: 'File', menuChildren: [newWindowItem] },
      editMenuItem,
    ],
    [appMenuChildren, newWindowItem, editMenuItem]
  );

  return (
    <ClassicyApp
      id={APP_ID}
      name={APP_NAME}
      icon={ICON}
      defaultWindow={MAIN_WINDOW_ID}
      windowlessMenu={windowlessMenu}
      onReopen={openNewWindow}
    >
      {windows.map((win) => (
        <Suspense key={win.id} fallback={<div className="wd-empty">Loading…</div>}>
          <TerminalWindow
            windowId={win.id}
            position={win.position}
            settings={settings}
            backendReady={backendReady}
            backendLink={backendLink}
            shell={shell}
            aboutMenuItem={aboutMenuItem}
            editMenuItem={editMenuItem}
            settingsItem={settingsItem}
            newWindowItem={newWindowItem}
            onRefreshStatus={refreshStatus}
            onCloseWindow={closeWindow}
          />
        </Suspense>
      ))}
      {settingsOpen && (
        <TerminalSettingsWindow
          settings={settings}
          saving={saving}
          error={saveError}
          onSave={saveSettings}
          onClose={closeSettings}
        />
      )}
      {aboutWindow}
    </ClassicyApp>
  );
}
