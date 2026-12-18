import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import './styles.css';
import {
  ClassicyApp,
  ClassicyButton,
  ClassicyWindow,
  useClassicyAboutMenu,
  useClassicyEditMenu,
  type ClassicyMenuItem,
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
import { TerminalScreen, type TerminalScreenHandle } from './components/TerminalScreen';
import { TerminalStatusBar } from './components/TerminalStatusBar';
import { FIND_WINDOW_WIDTH, TerminalFindWindow } from './components/TerminalFindBar';
import { TerminalSettingsWindow } from './components/TerminalSettingsWindow';

/**
 * Terminal：真实终端窗口（xterm.js ↔ ttyd / native ConPTY）+ 状态栏 + 屏幕内查找 + 外观设置。
 * 后端状态与设置均经 /api 读取；设置由 Save 一次性写入 ~/.watchdog-os/data.json。
 */
export function TerminalApp() {
  const appOpen = useAppOpen(APP_ID);
  const [settings, setSettings] = useState<TerminalSettings>(DEFAULT_SETTINGS);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [findOpen, setFindOpen] = useState(false);
  const [findPosition, setFindPosition] = useState<[number, number] | null>(null);
  const [query, setQuery] = useState('');
  const [currentMatch, setCurrentMatch] = useState(0);
  const [totalMatches, setTotalMatches] = useState(0);
  const [link, setLink] = useState<TerminalLink>({ state: 'idle', message: '' });
  const [shell, setShell] = useState('');
  const [cols, setCols] = useState(80);
  const [rows, setRows] = useState(24);
  const [title, setTitle] = useState(APP_NAME);
  const [backendReady, setBackendReady] = useState(false);
  const screenRef = useRef<TerminalScreenHandle>(null);
  const findInputRef = useRef<HTMLInputElement>(null);

  /* ---------- 后端状态（区分未启用 / 未就绪 / 可用） ---------- */
  const refreshStatus = useCallback(async () => {
    try {
      const s = await fetchTerminalStatus();
      setShell([s.shell, ...s.shellArgs].filter(Boolean).join(' '));
      if (!s.enabled) {
        setBackendReady(false);
        setLink({ state: 'error', message: 'Terminal is disabled (TERMINAL_ENABLED=false)', permanent: true });
      } else if (!s.ready) {
        setBackendReady(false);
        setLink({ state: 'error', message: s.error || 'Terminal backend is starting', permanent: false });
      } else {
        setBackendReady(true);
      }
    } catch (e) {
      if (e instanceof Unauthorized) return; // 401 已由 api 层统一通知并登出
      setBackendReady(false);
      setLink({ state: 'error', message: e instanceof Error ? e.message : String(e), permanent: false });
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

  // ttyd 启动失败会退避重试：未就绪期间周期性重探，一旦就绪自动连接（不必手动 Retry）
  useEffect(() => {
    if (!appOpen || backendReady || link.permanent) return;
    const timer = window.setInterval(() => void refreshStatus(), 5000);
    return () => window.clearInterval(timer);
  }, [appOpen, backendReady, link.permanent, refreshStatus]);

  const onSize = useCallback((c: number, r: number) => {
    setCols(c);
    setRows(r);
  }, []);
  const onResults = useCallback((index: number, total: number) => {
    setCurrentMatch(index);
    setTotalMatches(total);
  }, []);
  const retry = useCallback(() => {
    void refreshStatus();
    screenRef.current?.retry();
  }, [refreshStatus]);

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

  /* ---------- 窗口内查找 ---------- */
  const openFind = useCallback(() => {
    // 默认贴主窗口右上角：窗口坐标相对桌面，rect 是视口坐标，故先减去桌面原点。
    // 320 内容宽再加窗框两侧余量，让查找窗右缘与主窗口右缘对齐。
    const main = document.getElementById(`${APP_ID}_term-main`);
    const desktop = main?.closest('.classicyDesktop');
    if (main && desktop) {
      const mr = main.getBoundingClientRect();
      const dr = desktop.getBoundingClientRect();
      setFindPosition([
        Math.round(mr.right - dr.left - FIND_WINDOW_WIDTH - 6),
        Math.round(mr.top - dr.top),
      ]);
    }
    setFindOpen(true);
    setCurrentMatch(1);
    requestAnimationFrame(() => findInputRef.current?.focus());
  }, []);
  const closeFind = useCallback(() => {
    setFindOpen(false);
    setQuery('');
    setCurrentMatch(0);
    setTotalMatches(0);
  }, []);
  const toggleFind = useCallback(() => {
    if (findOpen) closeFind();
    else openFind();
  }, [findOpen, closeFind, openFind]);
  const onQuery = useCallback((next: string) => {
    setQuery(next);
    setCurrentMatch(1);
  }, []);
  const nextMatch = useCallback(() => screenRef.current?.findNext(), []);
  const prevMatch = useCallback(() => screenRef.current?.findPrevious(), []);

  // ⌘F / ⌘G / ⇧⌘G 与 Escape；keyboardShortcut 只负责展示，绑定在这里。
  useEffect(() => {
    if (!appOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && findOpen) {
        e.preventDefault();
        closeFind();
        return;
      }
      if (!e.metaKey && !e.ctrlKey) return;
      const key = e.key.toLowerCase();
      if (key === 'f') {
        e.preventDefault();
        toggleFind();
      } else if (key === 'g') {
        e.preventDefault();
        if (e.shiftKey) prevMatch();
        else nextMatch();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [appOpen, findOpen, closeFind, toggleFind, prevMatch, nextMatch]);

  const { aboutMenuItem, aboutWindow } = useClassicyAboutMenu(APP_ID, APP_NAME, ICON);
  const editMenuItem = useClassicyEditMenu('tm');
  const settingsItem = useMemo<ClassicyMenuItem>(
    () => ({ id: 'tm-m-settings', title: 'Settings…', onClickFunc: openSettings }),
    [openSettings]
  );
  const appMenu = useMemo<ClassicyMenuItem[]>(
    () => [
      {
        id: 'tm-app',
        title: APP_NAME,
        menuChildren: [aboutMenuItem, { id: 'spacer' }, settingsItem, { id: 'spacer' }, quitMenuItem(APP_ID, APP_NAME, ICON)],
      },
      editMenuItem,
      {
        id: 'tm-view',
        title: 'View',
        menuChildren: [
          { id: 'tm-m-find', title: 'Find…', keyboardShortcut: '⌘F', onClickFunc: toggleFind },
          { id: 'tm-m-find-next', title: 'Find Next', keyboardShortcut: '⌘G', disabled: !query, onClickFunc: nextMatch },
          { id: 'tm-m-find-prev', title: 'Find Previous', keyboardShortcut: '⇧⌘G', disabled: !query, onClickFunc: prevMatch },
        ],
      },
    ],
    [aboutMenuItem, settingsItem, editMenuItem, toggleFind, nextMatch, prevMatch, query]
  );

  return (
    <ClassicyApp id={APP_ID} name={APP_NAME} icon={ICON} defaultWindow="term-main">
      <ClassicyWindow
        id="term-main"
        appId={APP_ID}
        title={title || APP_NAME}
        icon={ICON}
        scrollable={false}
        resizable
        zoomable
        collapsable
        closable
        initialSize={[900, 520]}
        initialPosition={['center', 'center']}
        minimumSize={[560, 360]}
        appMenu={appMenu}
      >
        <div className="wd-term-ui">
          <div className="wd-term-main">
            <TerminalScreen
              ref={screenRef}
              settings={settings}
              query={query}
              enabled={appOpen && backendReady}
              onLink={setLink}
              onResults={onResults}
              onTitle={setTitle}
              onSize={onSize}
            />
            {link.state !== 'idle' && link.state !== 'connected' && (
              <div className="wd-term-overlay">
                <div className="wd-term-overlay-msg">
                  {link.state === 'connecting' ? 'Connecting to terminal…' : link.message || 'Terminal unavailable'}
                </div>
                {link.state === 'error' && !link.permanent && (
                  <ClassicyButton id="term-retry" onClickFunc={retry}>
                    Retry
                  </ClassicyButton>
                )}
              </div>
            )}
          </div>
          <TerminalStatusBar link={link} cols={cols} rows={rows} shell={shell} />
        </div>
      </ClassicyWindow>
      {findOpen && (
        <TerminalFindWindow
          query={query}
          total={totalMatches}
          current={currentMatch}
          position={findPosition ?? undefined}
          inputRef={findInputRef}
          onQuery={onQuery}
          onFind={nextMatch}
          onPrev={prevMatch}
          onNext={nextMatch}
          onClose={closeFind}
        />
      )}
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
