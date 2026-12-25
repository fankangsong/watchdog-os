import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ClassicyButton,
  ClassicyWindow,
  useAppManager,
  type ClassicyMenuItem,
  type ClassicyWindowPositionX,
  type ClassicyWindowPositionY,
} from '@classicy/classicy';
import { useViewport } from '../../../utils/responsive';
import { quitMenuItem } from '../../../utils/quitMenuItem';
import {
  APP_ID,
  APP_NAME,
  ICON,
  MAX_FONT_SIZE,
  MIN_FONT_SIZE,
  type TerminalLink,
  type TerminalSettings,
} from '../lib';
import { TerminalScreen, type TerminalScreenHandle } from './TerminalScreen';
import { TerminalKeyRow } from './TerminalKeyRow';
import { TerminalStatusBar } from './TerminalStatusBar';
import { FIND_WINDOW_WIDTH, TerminalFindWindow } from './TerminalFindBar';

export interface TerminalWindowProps {
  windowId: string;
  position: [ClassicyWindowPositionX, ClassicyWindowPositionY];
  settings: TerminalSettings;
  /** 后端已启用且就绪；每个窗口各自维护自己的连接状态 */
  backendReady: boolean;
  /** 应用级后端错误（未启用 / 正在启动 / 状态接口失败）；非空时覆盖窗口连接状态 */
  backendLink: TerminalLink | null;
  shell: string;
  aboutMenuItem: ClassicyMenuItem;
  editMenuItem: ClassicyMenuItem;
  settingsItem: ClassicyMenuItem;
  newWindowItem: ClassicyMenuItem;
  /** 移动键条 A±：会话级调整字号（持久化仍走 Settings 窗 Save） */
  onFontSizeDelta: (delta: number) => void;
  onRefreshStatus: () => void;
  onCloseWindow: (windowId: string) => void;
}

/**
 * 单个终端窗口：自己的 ClassicyWindow、xterm 实例、WebSocket 会话、状态栏与查找窗。
 * 多个 TerminalWindow 同时挂载时，后端每个 WS 连接各起一个 PTY / ttyd 会话。
 */
export function TerminalWindow({
  windowId,
  position,
  settings,
  backendReady,
  backendLink,
  shell,
  aboutMenuItem,
  editMenuItem,
  settingsItem,
  newWindowItem,
  onFontSizeDelta,
  onRefreshStatus,
  onCloseWindow,
}: TerminalWindowProps) {
  // 移动档：窗口全屏（100%×100% + resizable=false 忽略持久化尺寸）、单会话、无查找浮窗、键条替代物理键盘
  const { layout } = useViewport();
  const mobile = layout === 'mobile';
  const [findOpen, setFindOpen] = useState(false);
  const [findPosition, setFindPosition] = useState<[number, number] | null>(null);
  const [query, setQuery] = useState('');
  const [currentMatch, setCurrentMatch] = useState(0);
  const [totalMatches, setTotalMatches] = useState(0);
  const [link, setLink] = useState<TerminalLink>({ state: 'idle', message: '' });
  const [cols, setCols] = useState(80);
  const [rows, setRows] = useState(24);
  const [title, setTitle] = useState(APP_NAME);
  const screenRef = useRef<TerminalScreenHandle>(null);
  const findInputRef = useRef<HTMLInputElement>(null);
  const findWindowId = `term-find-${windowId}`;

  // 只让当前聚焦的终端窗口（或其查找窗）响应快捷键，避免多窗口同时抢键。
  const focusedWindowId = useAppManager((s) => {
    const app = s.System.Manager.Applications.apps[APP_ID];
    if (!app?.focused) return '';
    for (const w of Object.values(app.windows || {})) {
      if (w?.focused && !w.closed) return w.id;
    }
    return '';
  });
  const active = focusedWindowId === windowId || (findOpen && focusedWindowId === findWindowId);

  const onSize = useCallback((c: number, r: number) => {
    setCols(c);
    setRows(r);
  }, []);
  const onResults = useCallback((index: number, total: number) => {
    setCurrentMatch(index);
    setTotalMatches(total);
  }, []);
  const retry = useCallback(() => {
    onRefreshStatus();
    screenRef.current?.retry();
  }, [onRefreshStatus]);

  /* ---------- 窗口内查找（每个终端窗口各自独立） ---------- */
  const openFind = useCallback(() => {
    // 默认贴当前终端窗口右上角：窗口坐标相对桌面，rect 是视口坐标，故先减去桌面原点。
    const main = document.getElementById(`${APP_ID}_${windowId}`);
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
  }, [windowId]);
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

  // ⌘F / ⌘G / ⇧⌘G 与 Escape；菜单项由 Classicy 分发器处理，这里在捕获阶段先一步接管，
  // 保证只作用于当前聚焦的终端窗口。
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && findOpen) {
        e.preventDefault();
        e.stopPropagation();
        closeFind();
        return;
      }
      if (!e.metaKey && !e.ctrlKey) return;
      const key = e.key.toLowerCase();
      if (key === 'f') {
        e.preventDefault();
        e.stopPropagation();
        toggleFind();
      } else if (key === 'g') {
        e.preventDefault();
        e.stopPropagation();
        if (e.shiftKey) prevMatch();
        else nextMatch();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [active, findOpen, closeFind, toggleFind, prevMatch, nextMatch]);

  const closeWindowItem = useMemo<ClassicyMenuItem>(
    () => ({ id: 'tm-m-close-window', title: 'Close Window', keyboardShortcut: '⌘W', onClickFunc: () => onCloseWindow(windowId) }),
    [onCloseWindow, windowId]
  );

  const appMenu = useMemo<ClassicyMenuItem[]>(
    () => [
      {
        id: 'tm-menu',
        title: APP_NAME,
        menuChildren: [aboutMenuItem, { id: 'spacer' }, settingsItem, { id: 'spacer' }, quitMenuItem(APP_ID, APP_NAME, ICON)],
      },
      {
        id: 'tm-file',
        title: 'File',
        // 移动档单会话：不提供 New Window
        menuChildren: mobile ? [closeWindowItem] : [newWindowItem, closeWindowItem],
      },
      {
        // 标准 Edit 六项之外追加查找组（§8.4）：xterm 自管查找，非标准文本框能力；
        // 移动档不渲染查找浮窗，隐藏查找组
        ...editMenuItem,
        menuChildren: [
          ...(editMenuItem.menuChildren ?? []),
          ...(mobile
            ? []
            : [
                { id: 'spacer' },
                { id: 'tm-m-find', title: 'Find…', keyboardShortcut: '⌘F', onClickFunc: toggleFind },
                { id: 'tm-m-find-next', title: 'Find Next', keyboardShortcut: '⌘G', disabled: !query, onClickFunc: nextMatch },
                { id: 'tm-m-find-prev', title: 'Find Previous', keyboardShortcut: '⇧⌘G', disabled: !query, onClickFunc: prevMatch },
              ]),
        ],
      },
    ],
    [aboutMenuItem, settingsItem, newWindowItem, closeWindowItem, editMenuItem, mobile, toggleFind, nextMatch, prevMatch, query]
  );

  const shownLink = backendLink ?? link;

  return (
    <>
      <ClassicyWindow
        id={windowId}
        appId={APP_ID}
        title={title || APP_NAME}
        icon={ICON}
        scrollable={false}
        // 移动档全屏：100%×100%（高度按菜单栏以下桌面计）且 resizable=false 令持久化尺寸失效；
        // 旧 position 由 Classicy 的 clampWindowPositionToViewport 钳回可视区
        initialSize={mobile ? ['100%', '100%'] : [900, 520]}
        initialPosition={mobile ? ['left', 'top'] : position}
        minimumSize={mobile ? [0, 0] : [560, 360]}
        resizable={!mobile}
        zoomable={!mobile}
        collapsable={!mobile}
        closable
        appMenu={appMenu}
        onCloseFunc={() => onCloseWindow(windowId)}
      >
        <div className="wd-term-ui">
          <div className="wd-term-main">
            <TerminalScreen
              ref={screenRef}
              settings={settings}
              query={query}
              enabled={backendReady}
              onLink={setLink}
              onResults={onResults}
              onTitle={setTitle}
              onSize={onSize}
            />
            {shownLink.state !== 'idle' && shownLink.state !== 'connected' && (
              <div className="wd-term-overlay">
                <div className="wd-term-overlay-msg">
                  {shownLink.state === 'connecting' ? 'Connecting to terminal…' : shownLink.message || 'Terminal unavailable'}
                </div>
                {shownLink.state === 'error' && !shownLink.permanent && (
                  <ClassicyButton id={`term-retry-${windowId}`} onClickFunc={retry}>
                    Retry
                  </ClassicyButton>
                )}
              </div>
            )}
          </div>
          {mobile && (
            <TerminalKeyRow
              screenRef={screenRef}
              fontSize={settings.fontSize}
              minFontSize={MIN_FONT_SIZE}
              maxFontSize={MAX_FONT_SIZE}
              onFontSizeDelta={onFontSizeDelta}
            />
          )}
          <TerminalStatusBar link={shownLink} cols={cols} rows={rows} shell={shell} />
        </div>
      </ClassicyWindow>
      {findOpen && !mobile && (
        <TerminalFindWindow
          id={findWindowId}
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
    </>
  );
}
