import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { Terminal, type ITheme } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { SearchAddon, type ISearchOptions } from '@xterm/addon-search';
import '@xterm/xterm/css/xterm.css';
import { getTerminalToken, Unauthorized } from '../../../api';
import { copyText, readClipboardText } from '../../../utils/clipboard';
import { fontStack, type TerminalLink, type TerminalSettings } from '../lib';

export interface TerminalScreenHandle {
  findNext: () => void;
  findPrevious: () => void;
  focus: () => void;
  retry: () => void;
  /** 直发终端输入（移动键条：Esc / Tab / 方向键等转义序列走 xterm 的 input()） */
  sendKey: (data: string) => void;
  /** 粘贴到终端：空文本视为剪贴板不可用，走既有 paste-hint 提示 */
  paste: (text: string) => void;
}

interface TerminalScreenProps {
  settings: TerminalSettings;
  query: string;
  /** 后端已启用且 ttyd / native PTY 就绪；false 时不建立连接 */
  enabled: boolean;
  onLink: (link: TerminalLink) => void;
  onResults: (index: number, total: number) => void;
  onTitle: (title: string) => void;
  onSize: (cols: number, rows: number) => void;
}

const enc = new TextEncoder();
const dec = new TextDecoder();

/** 主题色只从 CSS token 读（.wd-term-canvas[data-theme]），组件不写死颜色。 */
function cssColor(host: HTMLElement, name: string, fallback: string): string {
  const raw = getComputedStyle(host).getPropertyValue(name).trim();
  if (/^#[0-9a-f]{6}$/i.test(raw)) return raw;
  // xterm 的 search decorations 要求 #RRGGBB，把 #fff 这类缩写补齐
  if (/^#[0-9a-f]{3}$/i.test(raw)) return '#' + [...raw.slice(1)].map((c) => c + c).join('');
  return fallback;
}

function themeFromCss(host: HTMLElement): ITheme {
  const bg = cssColor(host, '--wd-term-screen-bg', '#000000');
  const fg = cssColor(host, '--wd-term-screen-fg', '#ffffff');
  const dim = cssColor(host, '--wd-term-screen-dim', fg);
  const prompt = cssColor(host, '--wd-term-screen-prompt', fg);
  const dir = cssColor(host, '--wd-term-screen-dir', fg);
  const error = cssColor(host, '--wd-term-screen-error', fg);
  const hit = cssColor(host, '--wd-term-screen-hit', fg);
  return {
    background: bg,
    foreground: fg,
    cursor: fg,
    cursorAccent: bg,
    selectionBackground: hit,
    selectionForeground: cssColor(host, '--wd-term-screen-hit-ink', bg),
    black: bg,
    red: error,
    green: prompt,
    yellow: hit,
    blue: dir,
    magenta: dir,
    cyan: dir,
    white: fg,
    brightBlack: dim,
    brightRed: error,
    brightGreen: prompt,
    brightYellow: hit,
    brightBlue: dir,
    brightMagenta: dir,
    brightCyan: dir,
    brightWhite: fg,
  };
}

function searchOptions(host: HTMLElement): ISearchOptions {
  const match = cssColor(host, '--wd-term-screen-hit', '#ffcc00');
  const active = cssColor(host, '--wd-term-screen-hit-cur', '#ff6600');
  return {
    decorations: {
      matchBackground: match,
      matchBorder: match,
      matchOverviewRuler: match,
      activeMatchBackground: active,
      activeMatchBorder: active,
      activeMatchColorOverviewRuler: active,
    },
  };
}

/**
 * 终端画面：xterm.js + ttyd 协议客户端。
 *
 * 后端两种实现共用一套协议（server/api/terminal.ts 透明代理）：
 *   GET /api/terminal/token → { token }
 *   WS  /api/terminal/ws（子协议 tty）首帧为 text JSON { AuthToken, columns, rows }
 *   服务端二进制帧首字节 '0'=输出、'1'=窗口标题；客户端 '0'+输入、'1'+JSON resize。
 * Windows 走 native-terminal.ts（ConPTY），Linux 走 ttyd，前端无需分支。
 */
export const TerminalScreen = forwardRef<TerminalScreenHandle, TerminalScreenProps>(function TerminalScreen(
  { settings, query, enabled, onLink, onResults, onTitle, onSize },
  ref
) {
  const hostRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<Terminal | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const searchRef = useRef<SearchAddon | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const retryTimerRef = useRef<number | null>(null);
  const attemptsRef = useRef(0);
  const pasteHintTimerRef = useRef<number | null>(null);
  const [retry, setRetry] = useState(0);
  const [pasteHint, setPasteHint] = useState('');

  // 回调放 ref：连接/渲染 effect 不因父组件重渲染而重启
  const onLinkRef = useRef(onLink);
  const onResultsRef = useRef(onResults);
  const onTitleRef = useRef(onTitle);
  const onSizeRef = useRef(onSize);
  const settingsRef = useRef(settings);
  const enabledRef = useRef(enabled);
  onLinkRef.current = onLink;
  onResultsRef.current = onResults;
  onTitleRef.current = onTitle;
  onSizeRef.current = onSize;
  settingsRef.current = settings;
  enabledRef.current = enabled;

  const sendFrame = useCallback((op: '0' | '1', payload: string) => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    const body = enc.encode(payload);
    const frame = new Uint8Array(body.length + 1);
    frame[0] = op.charCodeAt(0);
    frame.set(body, 1);
    ws.send(frame);
  }, []);

  const scheduleRetry = useCallback((delay: number) => {
    if (retryTimerRef.current != null) return;
    retryTimerRef.current = window.setTimeout(() => {
      retryTimerRef.current = null;
      if (enabledRef.current) setRetry((n) => n + 1);
    }, delay);
  }, []);

  // 剪贴板不可用（HTTP 内网无 Clipboard API）时的显式提示，2.6s 自动消失；
  // 右键粘贴与移动键条的 Paste 按钮共用
  const showPasteHint = useCallback((message: string) => {
    setPasteHint(message);
    if (pasteHintTimerRef.current != null) window.clearTimeout(pasteHintTimerRef.current);
    pasteHintTimerRef.current = window.setTimeout(() => {
      pasteHintTimerRef.current = null;
      setPasteHint('');
    }, 2600);
  }, []);

  const openSocket = useCallback(
    (token: string) => {
      if (!hostRef.current) return;
      // document.baseURI 使 / 与 /tkp/ 等任意 basePath 入口都能解析到同一后端路径
      const url = new URL('./api/terminal/ws', document.baseURI);
      url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(url.href, 'tty');
      ws.binaryType = 'arraybuffer';
      wsRef.current = ws;
      ws.onopen = () => {
        if (wsRef.current !== ws) return;
        attemptsRef.current = 0;
        onLinkRef.current({ state: 'connected', message: '' });
        const term = termRef.current;
        ws.send(JSON.stringify({ AuthToken: token, columns: term?.cols || 80, rows: term?.rows || 24 }));
        term?.focus();
      };
      ws.onmessage = (ev) => {
        if (wsRef.current !== ws || !(ev.data instanceof ArrayBuffer)) return;
        const bytes = new Uint8Array(ev.data);
        if (!bytes.length) return;
        const op = String.fromCharCode(bytes[0]);
        const payload = bytes.subarray(1);
        if (op === '0') termRef.current?.write(payload);
        else if (op === '1') onTitleRef.current(dec.decode(payload).trim());
      };
      // 错误细节由 onclose 与后端状态接口给出，避免重复弹提示
      ws.onerror = () => undefined;
      ws.onclose = () => {
        if (wsRef.current !== ws) return; // 清理 / 主动重连时忽略
        wsRef.current = null;
        onLinkRef.current({ state: 'error', message: 'Connection closed' });
        termRef.current?.write('\r\n\x1b[90m[disconnected]\r\n\x1b[0m');
        attemptsRef.current += 1;
        if (attemptsRef.current <= 5) scheduleRetry(3000);
      };
    },
    [scheduleRetry]
  );

  /* ---------- xterm 生命周期（只建一次） ---------- */
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const term = new Terminal({
      allowProposedApi: true,
      cursorBlink: true,
      cursorStyle: 'block',
      fontFamily: fontStack(settingsRef.current.fontFamily),
      fontSize: settingsRef.current.fontSize,
      lineHeight: 1.25,
      scrollback: 5000,
      theme: themeFromCss(host),
      rightClickSelectsWord: true,
    });
    termRef.current = term;
    const fit = new FitAddon();
    const search = new SearchAddon();
    term.loadAddon(fit);
    term.loadAddon(search);
    fitRef.current = fit;
    searchRef.current = search;
    term.open(host);

    const subData = term.onData((data) => sendFrame('0', data));
    const subBinary = term.onBinary((data) => sendFrame('0', data));
    const subSelect = term.onSelectionChange(() => {
      if (!settingsRef.current.copyOnSelect) return;
      const text = term.getSelection();
      // copyText 在 HTTP 内网地址下回落到 execCommand，避免 clipboard API 缺失时静默失效
      if (text) void copyText(text);
    });
    const subTitle = term.onTitleChange((title) => onTitleRef.current(title));
    const subResults = search.onDidChangeResults((e) => onResultsRef.current(e.resultIndex + 1, e.resultCount));

    // 右键粘贴：在捕获阶段拦掉 Classicy 窗口与 xterm 自己的 contextmenu（后者默认选词），
    // 关闭开关时不拦截，保持原有的 rightClickSelectsWord 行为。
    const onContextMenu = (ev: MouseEvent) => {
      if (!settingsRef.current.pasteOnRightClick) return;
      ev.preventDefault();
      ev.stopPropagation();
      void (async () => {
        const text = await readClipboardText();
        if (!text) {
          // HTTP 内网地址没有 Clipboard API：明确告知，而不是静默无反应
          showPasteHint('Clipboard unavailable — paste with ⌘V / Shift+Insert');
          term.focus(); // 兜底 textarea 被移除后焦点回到终端，⌘V / Shift+Insert 仍可用
          return;
        }
        // term.paste 负责方括号粘贴模式与换行转换，最终走 onData 发给 PTY
        term.paste(text);
        term.focus();
      })();
    };
    host.addEventListener('contextmenu', onContextMenu, true);

    // 窗口缩放 / 主题改字号后重排，并把新尺寸同步给 PTY（否则屏幕行列与 shell 不一致）
    let raf = 0;
    const ro = new ResizeObserver(() => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        if (!host.isConnected) return;
        try {
          fit.fit();
        } catch {
          return; // 容器尚未布局（宽度 0）时忽略
        }
        onSizeRef.current(term.cols, term.rows);
        sendFrame('1', JSON.stringify({ columns: term.cols, rows: term.rows }));
      });
    });
    ro.observe(host);
    return () => {
      ro.disconnect();
      cancelAnimationFrame(raf);
      if (pasteHintTimerRef.current != null) window.clearTimeout(pasteHintTimerRef.current);
      host.removeEventListener('contextmenu', onContextMenu, true);
      subData.dispose();
      subBinary.dispose();
      subSelect.dispose();
      subTitle.dispose();
      subResults.dispose();
      term.dispose();
      termRef.current = null;
      fitRef.current = null;
      searchRef.current = null;
    };
  }, [sendFrame, showPasteHint]);

  /* ---------- 外观设置实时生效 ---------- */
  useEffect(() => {
    const term = termRef.current;
    const host = hostRef.current;
    if (!term || !host) return;
    term.options.fontFamily = fontStack(settings.fontFamily);
    term.options.fontSize = settings.fontSize;
    term.options.theme = themeFromCss(host); // data-theme 已由本次渲染更新
    const raf = requestAnimationFrame(() => {
      try {
        fitRef.current?.fit();
      } catch {
        return;
      }
      onSizeRef.current(term.cols, term.rows);
      sendFrame('1', JSON.stringify({ columns: term.cols, rows: term.rows }));
    });
    return () => cancelAnimationFrame(raf);
  }, [settings.fontFamily, settings.fontSize, settings.theme, sendFrame]);

  /* ---------- 连接：每次 retry / 可用性变更重连 ---------- */
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    const connect = async () => {
      onLinkRef.current({ state: 'connecting', message: '' });
      try {
        const token = await getTerminalToken();
        if (cancelled) return;
        openSocket(token);
      } catch (e) {
        if (cancelled) return;
        if (e instanceof Unauthorized) {
          onLinkRef.current({ state: 'error', message: 'Session expired', permanent: true });
          return;
        }
        const message = e instanceof Error ? e.message : String(e);
        const permanent = message === 'Terminal disabled';
        onLinkRef.current({ state: 'error', message, permanent });
        if (!permanent) scheduleRetry(5000); // ttyd 可能正在退避重试，稍后自动再试
      }
    };
    void connect();
    return () => {
      cancelled = true;
      if (retryTimerRef.current != null) {
        clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }
      const ws = wsRef.current;
      wsRef.current = null;
      if (ws) {
        ws.onclose = null;
        ws.close();
      }
    };
  }, [enabled, retry, openSocket, scheduleRetry]);

  /* ---------- 查找：变更查询即重算命中，SearchAddon 负责高亮 ---------- */
  useEffect(() => {
    const search = searchRef.current;
    const host = hostRef.current;
    if (!search || !host) return;
    if (!query) {
      search.clearDecorations();
      onResultsRef.current(0, 0);
      return;
    }
    search.findNext(query, searchOptions(host));
  }, [query]);

  useImperativeHandle(
    ref,
    () => ({
      findNext: () => {
        const host = hostRef.current;
        if (query && host) searchRef.current?.findNext(query, searchOptions(host));
      },
      findPrevious: () => {
        const host = hostRef.current;
        if (query && host) searchRef.current?.findPrevious(query, searchOptions(host));
      },
      focus: () => termRef.current?.focus(),
      retry: () => {
        attemptsRef.current = 0;
        setRetry((n) => n + 1);
      },
      sendKey: (data: string) => {
        // 走 input() 而非 onData：转义序列原样交给 PTY，不经过本地按键解析
        termRef.current?.input(data);
        termRef.current?.focus();
      },
      paste: (text: string) => {
        const term = termRef.current;
        if (!term) return;
        if (!text) {
          showPasteHint('Clipboard unavailable — paste with ⌘V / Shift+Insert');
          return;
        }
        term.paste(text);
        term.focus();
      },
    }),
    [query, showPasteHint]
  );

  return (
    <>
      <div className="wd-term-canvas" data-theme={settings.theme} ref={hostRef} role="log" aria-label="Terminal screen" />
      {pasteHint && (
        <div className="wd-term-paste-hint" role="status">
          {pasteHint}
        </div>
      )}
    </>
  );
});
