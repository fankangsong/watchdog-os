import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent, MouseEvent as ReactMouseEvent } from 'react';
import './styles.css';
import {
  ClassicyAlert,
  ClassicyApp,
  ClassicyWindow,
  useAppManagerDispatch,
  useClassicyAboutMenu,
  useClassicyContextualMenu,
  useClassicyEditMenu,
} from '@classicy/classicy';
import type { ClassicyMenuItem } from '@classicy/classicy';
import { AArrowDown, AArrowUp } from 'pixelarticons/react';
import { PixelArtIcon } from '../../ui/icons/pixelart';
import {
  deleteChatSession,
  fetchChatModelOptions,
  fetchChatSessionMessages,
  fetchChatSessions,
  fetchChatSkills,
  fetchChatStatus,
  fetchBigmodelUsage,
  fetchDeepseekUsage,
  fetchUsageStatus,
  HERMES_REASONING_EFFORTS,
  streamChat,
  Unauthorized,
  type BigmodelBalance,
  type ChatMessage,
  type ChatUsage,
  type DeepseekBalance,
  type HermesModelOptions,
  type HermesSession,
  type HermesSkill,
} from '../../api';
import {
  APP_ID,
  APP_NAME,
  ICON,
  type ChatBubble,
  type ChatAlert,
  type ToolStep,
  type ChatRun,
  type UsageCard,
  uid,
  toolName,
  toolLabel,
  stringifyClip,
  pickStr,
  stepStatus,
  upsertStep,
  closeRunning,
  fmtChatTime,
  truncateSessionLabel,
  filterSlashSkills,
  reconcileRun,
} from './lib';
import { ToolTimeline } from './components/ToolTimeline';
import { useAppOpen } from '../../common/hooks/useAppOpen';
import { UsageDeepseekCard, UsageBigmodelCard } from './components/UsageCards';
import { ChatSettingsWindow } from './components/ChatSettingsWindow';
import { ChatOnboardingWindow } from './components/ChatOnboardingWindow';
import { UsageSetupPanel } from './components/UsageSetupPanel';

/* marked+DOMPurify 只在渲染 AI 回复时下载，不压进桌面首屏入口 chunk。 */
const MarkdownPreview = lazy(() =>
  import('../../ui/MarkdownPreview').then((m) => ({ default: m.MarkdownPreview }))
);

/** 16×16 像素画：语义调色板 + 逐行字符画（'.' = 透明）。配色取自应用图标 chat.svg 的品牌色。 */
type PixelArt = { palette: Record<string, string>; rows: string[] };

/** 用户头像：暖棕发 + 皮肤 + 靛蓝上衣的半身像，光源来自左上。 */
const USER_AVATAR: PixelArt = {
  palette: {
    h: '#6e543c', // 发丝高光
    H: '#4a3828', // 头发
    S: '#e8b088', // 皮肤
    s: '#c89068', // 皮肤阴影
    E: '#262626', // 眼睛
    M: '#a05a50', // 嘴
    b: '#6666cc', // 衣服高光
    B: '#444488', // 衣服
    d: '#333366', // 衣服阴影
  },
  rows: [
    '................',
    '.....hhhhhh.....',
    '....hHHHHHHH....',
    '....HHHHHHHH....',
    '....HSSSSSSH....',
    '....HSESSESH....',
    '....HSSSSssH....',
    '.....SSMMss.....',
    '......ssss......',
    '.......ss.......',
    '....bBBBBBBd....',
    '...bBBBBBBBBd...',
    '..bBBBBBBBBBBd..',
    '.bBBBBBBBBBBBBd.',
    '.bBBBBBBBBBBBBd.',
    '.bBBBBBBBBBBBBd.',
  ],
};

/** Hermes 头像：靛蓝壳体机器人 + 淡紫屏幕脸（顶部白色玻璃高光）+ 天线与侧耳。 */
const HERMES_AVATAR: PixelArt = {
  palette: {
    O: '#262626', // 描边
    E: '#262626', // 眼睛
    C: '#6666cc', // 壳体
    c: '#ccccff', // 屏幕底 / 天线光点 / 壳体高光
    F: '#ffffff', // 屏幕顶部高光
    f: '#aaaadd', // 屏幕底部暗部
    D: '#444488', // 天线杆 / 侧耳 / 右缘暗部
    M: '#444488', // 嘴
  },
  rows: [
    '................',
    '................',
    '.......cc.......',
    '.......DD.......',
    '....OOOOOOOO....',
    '...OcCCCCCCDO...',
    '...OCFFFFFFDO...',
    '.DDOCEEccEEDODD.',
    '.DDOCEEccEEDODD.',
    '.DDOCccMMccDODD.',
    '...OCffffffDO...',
    '...OcCCCCCCDO...',
    '...OCCCCCCCDO...',
    '....OOOOOOOO....',
    '................',
    '................',
  ],
};

/** 把字符画按颜色聚合为 1px 矩形 path（每色一条），模块级预计算避免每帧重算。 */
function pixelArtPaths(art: PixelArt): Array<{ fill: string; d: string }> {
  const byColor = new Map<string, string[]>();
  art.rows.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) {
      const fill = art.palette[row[x]];
      if (!fill) continue;
      const ds = byColor.get(fill) ?? [];
      ds.push(`M${x} ${y}h1v1h-1z`);
      byColor.set(fill, ds);
    }
  });
  return Array.from(byColor, ([fill, ds]) => ({ fill, d: ds.join('') }));
}

const USER_AVATAR_PATHS = pixelArtPaths(USER_AVATAR);
const HERMES_AVATAR_PATHS = pixelArtPaths(HERMES_AVATAR);

function AvatarPixelSvg({ paths }: { paths: Array<{ fill: string; d: string }> }) {
  return (
    <svg viewBox="0 0 16 16" width="32" height="32" shapeRendering="crispEdges" aria-hidden="true">
      {paths.map((p) => (
        <path key={p.fill} fill={p.fill} d={p.d} />
      ))}
    </svg>
  );
}

/** 消息头像：用户为人像半身像素画，Hermes 为品牌色机器人。 */
function ChatAvatar({ role }: { role: ChatBubble['role'] }) {
  return (
    <div className="wd-chat-avatar" aria-hidden="true">
      <AvatarPixelSvg paths={role === 'user' ? USER_AVATAR_PATHS : HERMES_AVATAR_PATHS} />
    </div>
  );
}

/**
 * 聊天应用：经后端 /api/chat/* 代理调用 Hermes。UI 结构为原生按钮/列表/折叠区/输入域
 * + 项目自有 wd-* 样式，主题色字号全部走 Classicy token；
 * 顶部只保留桌面系统菜单栏，窗口内不再绘制应用菜单条。
 * 发送走 OpenAI 兼容 /api/chat/completions（无状态协议，前端全量重传 messages）；
 * 会话列表/历史以 hermes 服务端 Sessions API 为准，本地不做持久化。
 */
export function ChatApp({ onLogout }: { onLogout?: () => void }) {
  // 仅在本应用启动期间检查配置/拉取数据：未启动时不请求、不弹引导窗口
  const open = useAppOpen(APP_ID);
  const dispatch = useAppManagerDispatch();
  const [state, setState] = useState<'loading' | 'setup' | 'ready' | 'unavailable'>('loading');
  const [detail, setDetail] = useState('');
  // 服务端会话（列表窗口数据源）与加载态
  const [serverSessions, setServerSessions] = useState<HermesSession[]>([]);
  const [sessionsLoading, setSessionsLoading] = useState(false);
  const [sessionsError, setSessionsError] = useState<string | null>(null);
  // 当前会话：null = 未关联服务端的新会话（首次发送后从响应头 X-Hermes-Session-Id 关联）
  const [currentId, setCurrentId] = useState<string | null>(null);
  // 当前会话的消息视图（发送后流式更新；切换会话时从服务端拉取整体替换）
  const [messages, setMessages] = useState<ChatBubble[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [alert, setAlert] = useState<ChatAlert | null>(null);
  const [input, setInput] = useState('');
  // 会话侧栏显隐：持久化到 localStorage，重启应用后保持用户上次的选择。
  const [sidebarOpen, setSidebarOpen] = useState(() => {
    try {
      return localStorage.getItem('watchdog-chat-sidebar') !== 'hidden';
    } catch {
      return true;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem('watchdog-chat-sidebar', sidebarOpen ? 'open' : 'hidden');
    } catch {
      // localStorage 不可用时（如隐私模式）忽略，仅影响持久化，不影响本次会话
    }
  }, [sidebarOpen]);
  const toggleSidebar = useCallback(() => setSidebarOpen((v) => !v), []);
  // 各会话最近一轮 SSE usage（promptTokens ≈ 当前上下文大小）。仅本次应用运行内有效。
  const usageBySessionRef = useRef(new Map<string, ChatUsage>());
  const [usageVersion, setUsageVersion] = useState(0);
  const bumpUsage = useCallback(() => setUsageVersion((v) => v + 1), []);
  // `/` 命令补全：skills 来自 Hermes 自动生成的快照；仅在输入以 `/` 开头且无空格时展示。
  // skillsLoadedAtRef 做 5 分钟 TTL，避免每次敲 `/` 都读盘/发请求。
  const [skills, setSkills] = useState<HermesSkill[]>([]);
  const [slashOpen, setSlashOpen] = useState(false);
  const [slashQuery, setSlashQuery] = useState('');
  const [slashIndex, setSlashIndex] = useState(0);
  const skillsLoadedAtRef = useRef(0);
  // 模型 / 思考级别选择：默认跟随服务端当前配置；空字符串表示「不覆盖，沿用服务端配置」
  const [modelOptions, setModelOptions] = useState<HermesModelOptions>({ model: '', provider: '', providers: [] });
  const [selectedModel, setSelectedModel] = useState<{ model: string; provider: string } | null>(null);
  const [reasoningEffort, setReasoningEffort] = useState('');
  // 后台流式运行注册表：key 为 sessionId（新会话未关联前为 `tmp:<bubbleId>` 临时键）。
  // 流式增量永远写入 run 快照；仅当该会话正被查看时才同步写 messages 视图——
  // 切换会话因此不中断流（不再 abort），切回时由 reconcileRun 合并恢复。
  const runsRef = useRef(new Map<string, ChatRun>());
  const [runsVersion, setRunsVersion] = useState(0);
  const bumpRuns = useCallback(() => setRunsVersion((v) => v + 1), []);
  // currentId 镜像：流式回调据此判断「run 所属会话是否正被查看」（避免闭包读到旧 state）
  const currentIdRef = useRef<string | null>(null);
  const applyCurrentId = useCallback((id: string | null) => {
    currentIdRef.current = id;
    setCurrentId(id);
  }, []);
  // 新会话（currentId=null）视图跟随的临时 run key（send 时设置；切换/认领时更新或清空）
  const [viewRunKey, setViewRunKey] = useState<string | null>(null);
  const viewRunKeyRef = useRef<string | null>(null);
  const applyViewRunKey = useCallback((key: string | null) => {
    viewRunKeyRef.current = key;
    setViewRunKey(key);
  }, []);
  // 历史加载竞态序号：快速连续切换会话时丢弃过期响应
  const loadSeqRef = useRef(0);
  // 等待态秒表显示值（等待起点存于 run.thinkStart，这里只存每秒 tick）
  const [thinkSec, setThinkSec] = useState(0);
  // 用量 Dashboard：窗口条件渲染 + 各卡片各自三态（互不影响）
  const [usageOpen, setUsageOpen] = useState(false);
  const [usagePanelOpen, setUsagePanelOpen] = useState(false);
  // Chat Settings 窗口：仅由应用菜单打开，首次打开应用不自动弹出
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [dsUsage, setDsUsage] = useState<UsageCard<DeepseekBalance>>({ status: 'loading' });
  const [bmUsage, setBmUsage] = useState<UsageCard<BigmodelBalance>>({ status: 'loading' });
  const [usageAt, setUsageAt] = useState(0);

  // 当前查看会话对应的运行记录（currentId 优先，未关联会话回退临时键）
  const currentRun = useMemo(() => {
    void runsVersion; // run 注册/结束/删除时 bump，驱动此处重算
    const key = currentId ?? viewRunKey;
    return key ? (runsRef.current.get(key) ?? null) : null;
  }, [currentId, viewRunKey, runsVersion]);

  // 视图实时状态全部派生自 currentRun：切走会话天然复位，切回运行中会话天然恢复
  const streaming = currentRun?.running ?? false;
  const activeAiId = currentRun?.aiBubble.id ?? null;
  const thinkStart = currentRun?.thinkStart ?? null;
  const thinkTool = currentRun?.thinkTool ?? '';

  const { aboutMenuItem, aboutWindow } = useClassicyAboutMenu(APP_ID, APP_NAME, ICON);
  // 消息输入为标准 textarea，编辑命令由 classicy 作用于最后聚焦的文本框
  const editMenuItem = useClassicyEditMenu('chat');
  const { showContextMenu } = useClassicyContextualMenu();

  // 自动滚动：用户上滚（离底超过阈值）时暂停拉底，回到底部附近自动恢复
  const listRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const modelBtnRef = useRef<HTMLButtonElement | null>(null);
  const effortBtnRef = useRef<HTMLButtonElement | null>(null);
  const stickRef = useRef(true);

  // 聊天内容支持选中复制（classicy 桌面容器全局 user-select:none，消息区经 wd-selectable 放开）：
  /** 取消息区内的文本选区（无选区或选区不全在消息区时返回 null） */
  const chatSelectionText = useCallback((): string | null => {
    const sel = window.getSelection();
    const el = listRef.current;
    const inList = (n: Node | null) => !!n && !!el && el.contains(n);
    if (!sel || sel.isCollapsed || !inList(sel.anchorNode) || !inList(sel.focusNode)) return null;
    return sel.toString();
  }, []);

  const editMenu = useMemo(() => {
    const children = (editMenuItem.menuChildren ?? []).map((m) => {
      if (m.id !== 'chat_copy') return m;
      const fallback = m.onClickFunc; // classicy 默认：聚焦最后聚焦的文本框后 execCommand('copy')
      return {
        ...m,
        onClickFunc: () => {
          const text = chatSelectionText();
          if (text === null) {
            fallback?.();
            return;
          }
          // 剪贴板 API 失败时选区仍在，execCommand 可兜底
          if (navigator.clipboard?.writeText) {
            void navigator.clipboard.writeText(text).catch(() => document.execCommand('copy'));
          } else {
            document.execCommand('copy');
          }
        },
      };
    });
    return { ...editMenuItem, menuChildren: children };
  }, [editMenuItem, chatSelectionText]);

  // 消息区右键 Copy：classicy 窗口 onContextMenu 会 preventDefault 吞掉浏览器原生菜单，
  // 且本窗口未传 contextMenu（窗口级菜单为空）——自建单项菜单补上复制入口。
  const listContextMenu = useMemo<ClassicyMenuItem[]>(
    () => [
      {
        id: 'chat-cm-copy',
        title: 'Copy',
        keyboardShortcut: '⌘C',
        onClickFunc: () => {
          const text = chatSelectionText();
          if (text === null) return;
          if (navigator.clipboard?.writeText) {
            void navigator.clipboard.writeText(text).catch(() => document.execCommand('copy'));
          } else {
            document.execCommand('copy');
          }
        },
      },
    ],
    [chatSelectionText]
  );

  const onListContextMenu = useCallback(
    (e: ReactMouseEvent<HTMLDivElement>) => {
      e.preventDefault();
      if (!chatSelectionText()) return; // 无选区不弹菜单（对齐 Finder 收藏夹模式）
      showContextMenu(listContextMenu, [e.clientX, e.clientY]);
    },
    [chatSelectionText, listContextMenu, showContextMenu]
  );

  const handleLogout = useCallback(() => onLogout?.(), [onLogout]);

  const loadStatus = useCallback(async () => {
    setState('loading');
    try {
      const s = await fetchChatStatus();
      if (s.needsSetup) {
        setState('setup');
        setDetail('');
      } else if (s.enabled) {
        setState('ready');
        setDetail('');
      } else {
        setState('unavailable');
        setDetail('Hermes Chat Proxy Is Not Enabled On The Server');
      }
    } catch (e) {
      if (e instanceof Unauthorized) {
        handleLogout();
        return;
      }
      setState('unavailable');
      setDetail(e instanceof Error ? e.message : String(e));
    }
  }, [handleLogout]);

  // 应用启动（open=true）时才检查 Hermes 配置并在缺失时弹出引导；退出应用后复位状态
  useEffect(() => {
    if (!open) {
      setState('loading');
      setDetail('');
      setSettingsOpen(false);
      setUsageOpen(false);
      setUsagePanelOpen(false);
      return;
    }
    void loadStatus();
  }, [open, loadStatus]);

  // 旧版本地会话存储（单会话 key / 多会话索引与消息体）已废弃，挂载时一次性清理
  useEffect(() => {
    try {
      localStorage.removeItem('watchdog-chat-history');
      localStorage.removeItem('watchdog-chat-sessions');
      const kill: string[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k?.startsWith('watchdog-chat-session:')) kill.push(k);
      }
      kill.forEach((k) => localStorage.removeItem(k));
    } catch {
      // 隐私模式等场景忽略
    }
  }, []);

  // 新气泡出现 / 流式增量时，若用户仍贴底则自动滚到底
  useEffect(() => {
    const el = listRef.current;
    if (el && stickRef.current) el.scrollTop = el.scrollHeight;
  }, [messages]);

  // 自增高输入域：按内容长高，超过 120px 后自身滚动（border-box 补 2px）
  // 窗口缩放会改变换行数，因此监听 resize 重新量一次。
  useEffect(() => {
    const ta = inputRef.current;
    if (!ta) return;
    const fit = () => {
      ta.style.height = 'auto';
      ta.style.height = `${Math.min(ta.scrollHeight + 2, 120)}px`;
    };
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, [input, state]);

  // 等待态秒表：每秒刷新「已用 Ns」；等待态结束或组件卸载时清理定时器
  useEffect(() => {
    if (thinkStart === null) return;
    const tick = () => setThinkSec(Math.floor((Date.now() - thinkStart) / 1000));
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, [thinkStart]);

  const onListScroll = useCallback(() => {
    const el = listRef.current;
    if (!el) return;
    stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
  }, []);

  /** 拉取服务端会话列表（打开窗口 / Refresh / 新会话首次发送后静默刷新共用）；silent 时不闪 Loading */
  const loadSessions = useCallback(async (silent = false) => {
    if (!silent) setSessionsLoading(true);
    setSessionsError(null);
    try {
      setServerSessions(await fetchChatSessions(50));
    } catch (e) {
      if (e instanceof Unauthorized) {
        handleLogout();
        return;
      }
      setSessionsError(e instanceof Error ? e.message : String(e));
    } finally {
      setSessionsLoading(false);
    }
  }, [handleLogout]);

  // 就绪后自动拉取一次会话列表（仅应用启动期间）
  useEffect(() => {
    if (open && state === 'ready') void loadSessions();
  }, [open, state, loadSessions]);

  // `/` 命令：当前过滤结果（服务端已按 category/name 排序）
  const slashMatches = useMemo(
    () => (slashOpen ? filterSlashSkills(skills, slashQuery) : []),
    [slashOpen, skills, slashQuery]
  );
  // 过滤词变化后选中项回到第一条
  useEffect(() => {
    setSlashIndex(0);
  }, [slashQuery, slashOpen]);

  const loadSkills = useCallback(async (force = false) => {
    const now = Date.now();
    if (!force && skillsLoadedAtRef.current && now - skillsLoadedAtRef.current < 5 * 60 * 1000) return;
    skillsLoadedAtRef.current = now;
    try {
      setSkills(await fetchChatSkills());
    } catch {
      // 快照缺失/接口异常：保持空列表，面板显示「No Skills Available」，不影响普通输入
      setSkills([]);
    }
  }, []);

  // 模型目录：就绪后拉一次；默认选中服务端当前模型（用户改过则不覆盖）
  const loadModelOptions = useCallback(async () => {
    try {
      const opts = await fetchChatModelOptions();
      setModelOptions(opts);
      setSelectedModel((prev) =>
        prev ?? (opts.model ? { model: opts.model, provider: opts.provider } : null)
      );
    } catch {
      // 目录不可用时按钮仍可点开（显示空态），不影响发送
    }
  }, []);

  useEffect(() => {
    if (open && state === 'ready') void loadModelOptions();
  }, [open, state, loadModelOptions]);

  const send = useCallback(async () => {
    const text = input.trim();
    // 仅「当前查看会话已有运行中的流」时禁止重复发送；其他会话的后台流不受影响（并行收发）
    const viewKey = currentId ?? viewRunKey;
    if (!text || historyLoading || state !== 'ready') return;
    if (viewKey && runsRef.current.get(viewKey)?.running) return;

    // 组装 API 消息：错误气泡与空回复不进入上下文
    const apiMessages: ChatMessage[] = [
      ...messages
        .filter((b) => !b.error && b.content)
        .map((b) => ({ role: b.role, content: b.content }) as ChatMessage),
      { role: 'user', content: text },
    ];
    const now = Date.now();
    const userBubble: ChatBubble = { id: uid(), role: 'user', content: text, at: now };
    const aiBubble: ChatBubble = { id: uid(), role: 'assistant', content: '', at: now };

    stickRef.current = true;
    setMessages((prev) => [...prev, userBubble, aiBubble]);
    setInput('');
    setSlashOpen(false);
    setSlashQuery('');

    // 注册后台运行：新会话（未关联）用临时键，onSessionId 到达后重映射到真实 sessionId
    const ac = new AbortController();
    const isTemp = currentId === null;
    const key = isTemp ? `tmp:${aiBubble.id}` : currentId;
    const run: ChatRun = {
      key,
      sessionId: isTemp ? null : currentId,
      userBubble,
      aiBubble,
      controller: ac,
      running: true,
      // 进入等待态：显示「思考中 · 已用 Ns」直到首条正文到达
      thinkStart: Date.now(),
      thinkTool: '',
    };
    runsRef.current.set(key, run);
    if (isTemp) applyViewRunKey(key);
    bumpRuns();

    // 双写：增量永远累积进 run 快照；仅当该会话正被查看时才同步进 messages 视图
    const aiId = aiBubble.id;
    const isLive = () => (currentIdRef.current ?? viewRunKeyRef.current) === run.key;
    const commit = (patch: Partial<ChatBubble>) => {
      run.aiBubble = { ...run.aiBubble, ...patch };
      if (isLive()) setMessages((prev) => prev.map((b) => (b.id === aiId ? { ...b, ...patch } : b)));
    };

    // 本轮工具时间线（闭包累积，经 commit 写回气泡与 run 快照）
    let tools: ToolStep[] = [];

    await streamChat({
      messages: apiMessages,
      signal: ac.signal,
      // 已关联服务端会话则带上会话头，让 hermes 记入同一 transcript
      sessionId: run.sessionId ?? undefined,
      // 模型/思考级别：与 provider 同时传才会覆盖服务端默认路由；空值表示沿用服务端配置
      model: selectedModel?.model || undefined,
      provider: selectedModel?.provider || undefined,
      reasoningEffort: reasoningEffort || undefined,
      // 首次发送：从响应头关联服务端会话；重映射注册表键。用户仍停留在发起视图
      // 时才认领 currentId 并刷新列表，否则只静默重映射（不劫持已切换的会话）
      onSessionId: (sid) => {
        if (run.sessionId === sid) return;
        const followed = viewRunKeyRef.current === run.key;
        runsRef.current.delete(run.key);
        run.key = sid;
        run.sessionId = sid;
        runsRef.current.set(sid, run);
        if (followed) {
          applyViewRunKey(sid);
          applyCurrentId(sid);
          void loadSessions(true);
        }
        bumpRuns();
      },
      onDelta: (t) => {
        // 首条正文到达即结束等待态，后续 tool.progress 回退到气泡内小状态行
        if (run.thinkStart !== null) {
          run.thinkStart = null;
          run.thinkTool = '';
        }
        commit({ content: run.aiBubble.content + t });
      },
      onReasoning: (t) => commit({ reasoning: (run.aiBubble.reasoning ?? '') + t }),
      onToolProgress: (d) => {
        const label = toolLabel(d);
        // 等待期（尚无正文）的工具进度提升到「思考中」块内展示
        if (run.thinkStart !== null) run.thinkTool = label;
        // 并入时间线：真实协议经 SSE event: 行传输，data 含 toolCallId（同一调用的 running/completed 帧靠它合并）
        const status = stepStatus(d);
        const id = typeof d.toolCallId === 'string' && d.toolCallId ? d.toolCallId : undefined;
        const name = toolName(d);
        tools = upsertStep(tools, {
          key: `tool:${id ?? name}`,
          kind: 'tool',
          name,
          status,
          startedAt: Date.now(),
          endedAt: status !== 'running' ? Date.now() : undefined,
          args: stringifyClip(pickStr(d, ['args', 'arguments', 'input', 'params'])),
          result: stringifyClip(pickStr(d, ['result', 'output', 'response', 'message'])),
        });
        commit({ tool: label, tools: [...tools] });
      },
      onToolCall: (calls) => {
        const now = Date.now();
        for (const c of calls) {
          tools = upsertStep(tools, {
            key: `call:${c.index}`,
            kind: 'call',
            name: c.name ?? c.id ?? `Call #${c.index}`,
            status: 'running',
            startedAt: now,
            args: c.arguments || undefined,
          });
        }
        commit({ tools: [...tools] });
      },
      onEvent: (d, evName) => {
        // 未知自定义事件兜底进时间线：类型优先取 data.type，回退到 SSE event: 行声明的 evName；
        // 标准 OpenAI chunk 两者皆无，天然过滤
        const t = typeof d.type === 'string' ? d.type : evName;
        if (typeof t !== 'string' || t === 'hermes.tool.progress') return;
        const status = stepStatus(d);
        tools = upsertStep(tools, {
          key: `event:${t}`,
          kind: 'event',
          name: t,
          status,
          startedAt: Date.now(),
          endedAt: status !== 'running' ? Date.now() : undefined,
          args: stringifyClip(pickStr(d, ['args', 'arguments', 'input', 'params'])),
          result: stringifyClip(pickStr(d, ['result', 'output', 'response', 'message'])),
          detail: stringifyClip(d),
        });
        commit({ tools: [...tools] });
      },
      onUsage: (u) => {
        // 会话关联头在流开始前到达，onSessionId 已回填 run.sessionId；新会话临时态回退到注册表键
        usageBySessionRef.current.set(run.sessionId ?? run.key, u);
        bumpUsage();
      },
      onDone: () => {
        tools = closeRunning(tools, 'done');
        commit({ tool: undefined, tools: [...tools] });
        run.running = false;
        // 查看中：视图已是最终态，直接消费 run；后台结束的 run 保留，待切回时 reconcileRun 对齐服务端
        if (isLive()) runsRef.current.delete(run.key);
        bumpRuns();
        void loadSessions(true); // 静默刷新列表的 updatedAt / messageCount
      },
      onError: (e) => {
        tools = closeRunning(tools, 'error');
        commit({ tool: undefined, error: e.message, tools: [...tools] });
        run.running = false;
        if (isLive()) runsRef.current.delete(run.key);
        bumpRuns();
        void loadSessions(true);
      },
    });
  }, [input, messages, historyLoading, currentId, viewRunKey, state, loadSessions, applyCurrentId, applyViewRunKey, bumpRuns, bumpUsage, selectedModel, reasoningEffort]);

  /** 停止按钮：只中止当前查看会话的运行；其他会话的后台流不受影响 */
  const stop = useCallback(() => {
    const k = currentIdRef.current ?? viewRunKeyRef.current;
    const r = k ? runsRef.current.get(k) : undefined;
    if (r?.running) r.controller.abort(); // AbortError 由 api 层转为 onDone 正常收尾
  }, []);

  /**
   * 切换会话：不中断后台流（运行中的 run 继续接收 SSE，hermes transcript 完整）；
   * 拉取服务端历史替换视图，有 run 记录时经 reconcileRun 合并（服务端为准 + 本地实时气泡）。
   */
  const switchSession = useCallback(
    async (id: string) => {
      if (id === currentIdRef.current) return;
      applyViewRunKey(null); // 未关联会话的临时视图跟随结束（后台 run 不受影响）
      const seq = ++loadSeqRef.current;
      applyCurrentId(id);
      setMessages([]);
      setHistoryLoading(true);
      setInput('');
      setSlashOpen(false);
      setSlashQuery('');
      stickRef.current = true;
      const run = runsRef.current.get(id) ?? null;
      try {
        const bubbles = (await fetchChatSessionMessages(id)).map<ChatBubble>((b) => ({ ...b, id: uid() }));
        if (loadSeqRef.current !== seq) return; // 已被更新的切换覆盖
        setMessages(reconcileRun(bubbles, run, id, runsRef.current, bumpRuns));
      } catch (e) {
        if (loadSeqRef.current !== seq) return;
        if (e instanceof Unauthorized) {
          handleLogout();
          return;
        }
        setAlert({
          alertType: 'stop',
          label: 'Load failed',
          message: e instanceof Error ? e.message : String(e),
          buttons: [{ id: 'ok', label: 'OK', role: 'default' }],
        });
        applyCurrentId(null); // 会话可能已被删除等 → 回到空会话
      } finally {
        if (loadSeqRef.current === seq) setHistoryLoading(false);
      }
    },
    [applyCurrentId, applyViewRunKey, bumpRuns, handleLogout]
  );

  /** 新会话：只切换视图，不中断后台运行（原会话的流继续接收，完成后可从列表切回） */
  const newSession = useCallback(() => {
    applyCurrentId(null);
    applyViewRunKey(null);
    setMessages([]);
    setInput('');
    setSlashOpen(false);
    setSlashQuery('');
    stickRef.current = true;
    requestAnimationFrame(() => inputRef.current?.focus());
  }, [applyCurrentId, applyViewRunKey]);

  /** 用量 Dashboard：并发拉取各家平台，卡片互不影响；Unauthorized 冒泡走统一登出 */
  const loadUsage = useCallback(async () => {
    setUsageAt(Date.now());
    setDsUsage((prev) => ({ ...prev, status: 'loading' }));
    setBmUsage((prev) => ({ ...prev, status: 'loading' }));
    try {
      const [ds, bm] = await Promise.all([fetchDeepseekUsage(), fetchBigmodelUsage()]);
      setDsUsage(ds.ok ? { status: 'ok', data: ds.data } : { status: 'error', error: ds.error, disabled: ds.disabled });
      setBmUsage(bm.ok ? { status: 'ok', data: bm.data } : { status: 'error', error: bm.error, disabled: bm.disabled });
    } catch (e) {
      if (e instanceof Unauthorized) {
        handleLogout();
        return;
      }
      const msg = e instanceof Error ? e.message : String(e);
      setDsUsage({ status: 'error', error: msg });
      setBmUsage({ status: 'error', error: msg });
    }
  }, [handleLogout]);

  /** 打开 Dashboard 时才检查 Usage 配置：未启用或无可用 key 时显示内联配置面板，否则拉取余额 */
  const prepareUsage = useCallback(async () => {
    try {
      const st = await fetchUsageStatus();
      const anyConfigured = st.providers.deepseek.configured || st.providers.bigmodel.configured;
      if (!st.enabled || !anyConfigured) {
        setUsagePanelOpen(true);
        return;
      }
      setUsagePanelOpen(false);
      await loadUsage();
    } catch (e) {
      if (e instanceof Unauthorized) {
        handleLogout();
        return;
      }
      setUsagePanelOpen(false);
      const msg = e instanceof Error ? e.message : String(e);
      setDsUsage({ status: 'error', error: msg });
      setBmUsage({ status: 'error', error: msg });
    }
  }, [loadUsage, handleLogout]);

  /** 菜单入口：打开 Usage 窗口（条件渲染窗口挂载即自动注册聚焦） */
  const openUsage = useCallback(() => {
    setUsageOpen(true);
    setUsagePanelOpen(false);
    void prepareUsage();
  }, [prepareUsage]);

  const handleUsageSaved = useCallback(() => {
    setUsagePanelOpen(false);
    void prepareUsage();
  }, [prepareUsage]);

  const cancelUsageSetup = useCallback(() => {
    setUsagePanelOpen(false);
    void loadUsage();
  }, [loadUsage]);

  /** 菜单入口：打开 Chat Settings 窗口 */
  const openSettings = useCallback(() => setSettingsOpen(true), []);

  /** 关闭 Chat Setup 引导 = 未完成配置退出应用：派发 ClassicyAppClose 移除全部窗口，桌面解除模态阻塞 */
  const quitOnboarding = useCallback(() => {
    dispatch({ type: 'ClassicyAppClose', app: { id: APP_ID } });
  }, [dispatch]);

  /** 确认后删除服务端会话；该会话有运行中的流则一并中止；删除当前会话时回到空会话 */
  const doDelete = useCallback(
    async (s: HermesSession) => {
      try {
        await deleteChatSession(s.id);
        setServerSessions((prev) => prev.filter((x) => x.id !== s.id));
        const run = runsRef.current.get(s.id);
        if (run) {
          if (run.running) run.controller.abort();
          runsRef.current.delete(s.id);
          bumpRuns();
        }
        if (s.id === currentIdRef.current) {
          applyCurrentId(null);
          setMessages([]);
        }
      } catch (e) {
        if (e instanceof Unauthorized) {
          handleLogout();
          return;
        }
        setAlert({
          alertType: 'stop',
          label: 'Delete failed',
          message: e instanceof Error ? e.message : String(e),
          buttons: [{ id: 'ok', label: 'OK', role: 'default' }],
        });
      }
    },
    [applyCurrentId, bumpRuns, handleLogout]
  );

  /** 删除图标：弹确认框（确认后 doDelete） */
  const requestDelete = useCallback(
    (s: HermesSession) => {
      setAlert({
        alertType: 'caution',
        label: `Delete “${s.title}”?`,
        message: 'The Conversation History On The Server Will Be Permanently Deleted. This Cannot Be Undone.',
        defaultButtonId: 'cancel',
        buttons: [
          { id: 'cancel', label: 'Cancel', role: 'cancel' },
          { id: 'ok', label: 'Delete', role: 'normal', onClick: () => void doDelete(s) },
        ],
      });
    },
    [doDelete]
  );

  // 输入变化：以 `/` 开头且无空格时打开补全（IME 组合中不拦截，仅记录文本）
  const onInputChange = (v: string) => {
    setInput(v);
    const m = /^\/(\S*)$/.exec(v);
    if (m) {
      setSlashOpen(true);
      setSlashQuery(m[1]);
      void loadSkills();
    } else {
      setSlashOpen(false);
      setSlashQuery('');
    }
  };

  // 采纳补全：把 `/name ` 填入输入框（留空格便于继续写参数），不自动发送
  const acceptSkill = (skill: HermesSkill) => {
    setInput(`/${skill.name} `);
    setSlashOpen(false);
    setSlashQuery('');
    setSlashIndex(0);
    // 点击列表项后把焦点还给输入框，便于继续输入参数
    requestAnimationFrame(() => inputRef.current?.focus());
  };

  const onKeyDown = (e: ReactKeyboardEvent<HTMLElement>) => {
    if ((e.target as HTMLElement).tagName !== 'TEXTAREA') return;
    // 补全面板打开时：↑↓ 选中，Enter/Tab 采纳（不发送），Esc 关闭
    if (slashOpen) {
      if (e.key === 'Escape') {
        e.preventDefault();
        setSlashOpen(false);
        return;
      }
      if (slashMatches.length > 0) {
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          setSlashIndex((i) => (i + 1) % slashMatches.length);
          return;
        }
        if (e.key === 'ArrowUp') {
          e.preventDefault();
          setSlashIndex((i) => (i - 1 + slashMatches.length) % slashMatches.length);
          return;
        }
        if ((e.key === 'Enter' || e.key === 'Tab') && !e.nativeEvent.isComposing) {
          const pick = slashMatches[slashIndex] ?? slashMatches[0];
          if (pick) {
            e.preventDefault();
            acceptSkill(pick);
            return;
          }
        }
      }
    }
    // Enter 发送、Shift+Enter 换行；IME 组合中的 Enter（候选确认）不触发发送
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void send();
    }
  };

  // 有流式运行中的会话集合（驱动列表「运行中」图标；runsVersion 变化时重算）
  const runningIds = useMemo(() => {
    const s = new Set<string>();
    runsRef.current.forEach((r) => {
      if (r.running && r.sessionId) s.add(r.sessionId);
    });
    return s;
  }, [runsVersion]);

  const selectedSession = useMemo(
    () => serverSessions.find((s) => s.id === currentId) ?? null,
    [serverSessions, currentId]
  );

  const appMenu = useMemo(
    () => [
      {
        id: 'chat-menu',
        title: APP_NAME,
        menuChildren: [
          aboutMenuItem,
          { id: 'spacer' },
          { id: 'chat-m-settings', title: 'Settings…', keyboardShortcut: '⌘,', onClickFunc: openSettings },
        ],
      },
      {
        id: 'chat-file',
        title: 'File',
        menuChildren: [
          { id: 'chat-m-new', title: 'New Session', keyboardShortcut: '⌘N', onClickFunc: newSession },
        ],
      },
      editMenu,
      {
        id: 'chat-view',
        title: 'View',
        menuChildren: [
          { id: 'chat-m-usage', title: 'Dashboard…', keyboardShortcut: '⌘D', onClickFunc: openUsage },
        ],
      },
    ],
    [aboutMenuItem, editMenu, newSession, openUsage, openSettings]
  );

  const sessionOptions = useMemo(
    () =>
      serverSessions.map((s) => {
        const title = s.title || s.id;
        return {
          value: s.id,
          label: truncateSessionLabel(runningIds.has(s.id) ? `● ${title}` : title),
        };
      }),
    [serverSessions, runningIds]
  );

  // 工具条右侧统计：当前会话累计 token（服务端会话接口） + 最近一轮上下文大小（SSE usage）
  const currentSession = useMemo(
    () => serverSessions.find((s) => s.id === currentId) ?? null,
    [serverSessions, currentId]
  );
  const contextTokens = useMemo(
    () => (currentId ? usageBySessionRef.current.get(currentId)?.promptTokens : undefined),
    // usageVersion 变化触发重算（Map 是 ref，状态不变时不会自动重渲染）
    [currentId, usageVersion]
  );
  const tokenStats: Array<{ label: string; value?: number; title: string; icon?: 'in' | 'out' }> = [
    { label: 'INPUT', value: currentSession?.inputTokens, title: 'Server session — cumulative input tokens', icon: 'in' },
    { label: 'OUTPUT', value: currentSession?.outputTokens, title: 'Server session — cumulative output tokens', icon: 'out' },
    { label: 'TOTAL', value: contextTokens, title: 'Latest turn — prompt tokens (current context size)' },
  ];

  const modelMenuItems = useMemo<ClassicyMenuItem[]>(() => {
    const currentModel = selectedModel?.model || modelOptions.model;
    const currentProvider = selectedModel?.provider || modelOptions.provider;
    if (modelOptions.providers.length === 0) {
      return [{ id: 'chat-m-model-empty', title: 'No Models Available', checked: false, disabled: true }];
    }
    const items: ClassicyMenuItem[] = [];
    for (const p of modelOptions.providers) {
      for (const m of p.models) {
        items.push({
          id: `chat-m-model-${p.slug}-${m}`,
          title: `${p.name} · ${m}${p.capabilities?.[m]?.reasoning ? ' (R)' : ''}`,
          checked: currentModel === m && currentProvider === p.slug,
          onClickFunc: () => setSelectedModel({ model: m, provider: p.slug }),
        });
      }
    }
    return items;
  }, [modelOptions, selectedModel]);

  const effortMenuItems = useMemo<ClassicyMenuItem[]>(
    () =>
      ['', ...HERMES_REASONING_EFFORTS].map((v) => ({
        id: `chat-m-effort-${v || 'default'}`,
        title: v || 'Default (Server)',
        checked: reasoningEffort === v,
        onClickFunc: () => setReasoningEffort(v),
      })),
    [reasoningEffort]
  );

  const openPopup = useCallback(
    (items: ClassicyMenuItem[], btn: HTMLButtonElement | null) => {
      const r = btn?.getBoundingClientRect();
      showContextMenu(items, [r?.left ?? 0, r ? r.bottom + 2 : 0]);
    },
    [showContextMenu]
  );

  // 除正在查看的会话外，还有后台流在跑 → 工具条右端呼吸点
  const backgroundRunning = useMemo(
    () => [...runsRef.current.values()].some((r) => r.running && r.sessionId !== currentId),
    // runsVersion 变化驱动重算
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [runsVersion, currentId]
  );

  return (
    <ClassicyApp id={APP_ID} name={APP_NAME} icon={ICON} defaultWindow="chat-main">
      <ClassicyWindow
        id="chat-main"
        title={APP_NAME}
        icon={ICON}
        appId={APP_ID}
        scrollable={false}
        resizable
        zoomable
        collapsable
        closable
        initialSize={[880, 520]}
        initialPosition={['center', 'center']}
        minimumSize={[600, 380]}
        appMenu={appMenu}
      >
        <div className="wd-chat-ui">
          {state !== 'ready' ? (
            // 未启用 / 不可达：窗口内提示，不渲染会话与输入区
            <div className="chat-disabled">
              <svg className="chat-big-ico" width="32" height="32" viewBox="0 0 32 32" shapeRendering="crispEdges" aria-hidden="true">
                <path fill="#000" d="M3 4h26v19H14l-6 5v-5H3z" />
                <path fill="#fff" d="M4 5h24v17H13l-5 4v-4H4z" />
                <path fill="#ccf" d="M5 6h22v15H12l-4 3v-3H5z" />
                <path fill="#333399" d="M8 10h16v2H8zM8 14h13v2H8z" />
              </svg>
              <div className="chat-disabled-lead">
                {state === 'loading'
                  ? 'Connecting To Hermes…'
                  : state === 'setup'
                    ? 'Finish Hermes Proxy Setup'
                    : 'Hermes Is Disabled Or Unreachable'}
              </div>
              {state === 'setup' && (
                <div className="chat-disabled-tip">Complete The Hermes Proxy Setup To Start Chatting.</div>
              )}
              {state === 'unavailable' && (
                <>
                  <div className="chat-disabled-tip">
                    {detail}
                    <br />
                    Enable Chat Proxy In Chat Settings… (Hermes Proxy), Then Retry.
                  </div>
                  <button className="ghost" type="button" onClick={() => void loadStatus()}>Retry</button>
                </>
              )}
            </div>
          ) : (
            <div className="wd-chat">
              {/* Platinum 会话列（160px）：列表 + 列表下方 New/Delete 按钮行；显隐由对话区工具条图标切换。 */}
              {sidebarOpen && (
                <aside className="wd-chat-side" id="chat-side">
                  <div className="wd-chat-side-header">
                    <span className="wd-chat-side-title">Sessions</span>
                    {!sessionsLoading && !sessionsError && serverSessions.length > 0 && (
                      <span className="wd-chat-side-count">{serverSessions.length}</span>
                    )}
                  </div>
                  <div
                    className="wd-chat-sessions"
                    onKeyDown={(e) => {
                      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
                      e.preventDefault();
                      const ids = sessionOptions.map((o) => o.value);
                      const i = ids.indexOf(currentId ?? '');
                      const next = ids[i + (e.key === 'ArrowDown' ? 1 : -1)];
                      if (next) void switchSession(next);
                    }}
                  >
                    {sessionsLoading ? (
                      <div className="wd-chat-sess-empty">Loading…</div>
                    ) : sessionsError ? (
                      <div className="wd-chat-sess-empty">
                        {sessionsError}
                        <br />
                        <button className="ghost" type="button" onClick={() => void loadSessions()}>Retry</button>
                      </div>
                    ) : serverSessions.length === 0 ? (
                      <div className="wd-chat-sess-empty">No Sessions Yet.</div>
                    ) : (
                      <div className="listbox wd-chat-session-list" role="listbox" aria-label="Sessions" tabIndex={0}>
                        {serverSessions.map((s) => (
                          <div
                            key={s.id}
                            className={`sitem${currentId === s.id ? ' sel' : ''}`}
                            role="option"
                            aria-selected={currentId === s.id}
                            title={s.title || s.id}
                            onClick={() => void switchSession(s.id)}
                          >
                            {truncateSessionLabel(runningIds.has(s.id) ? `● ${s.title || s.id}` : s.title || s.id)}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                  <div className="wd-chat-side-buttons">
                    <button className="ghost" type="button" onClick={newSession}>New</button>
                    <button
                      className="ghost"
                      type="button"
                      disabled={!selectedSession}
                      title={selectedSession ? `Delete “${selectedSession.title || selectedSession.id}”` : 'Select A Session To Delete'}
                      onClick={() => { if (selectedSession) requestDelete(selectedSession); }}
                    >
                      Delete
                    </button>
                  </div>
                </aside>
              )}
              <div className="wd-chat-body">
                {/* Platinum 工具条：侧栏开关 + New 图标按钮（侧栏隐藏时）+ Model/Thinking 弹出按钮 + 后台运行灯。 */}
                <div className="wd-chat-toolbar">
                  <button
                    className={`chat-icon-btn${sidebarOpen ? '' : ' open'}`}
                    type="button"
                    aria-label={sidebarOpen ? 'Hide Sessions Sidebar' : 'Show Sessions Sidebar'}
                    title={sidebarOpen ? 'Hide Sessions Sidebar' : 'Show Sessions Sidebar'}
                    onClick={toggleSidebar}
                  >
                    <svg viewBox="0 0 12 12" shapeRendering="crispEdges" aria-hidden="true">
                      <path fill="currentColor" d="M1 1h10v1H1zM1 2h1v8H1zM3 2h1v8H3zM10 2h1v8h-1zM1 10h10v1H1z" />
                      <path fill="currentColor" d="M5 4h5v1H5zM5 6h5v1H5z" />
                    </svg>
                  </button>
                  {!sidebarOpen && (
                    <span className="wd-chat-toolbar-newdel">
                      <button className="chat-icon-btn" type="button" title="New Chat" aria-label="New Chat" onClick={newSession}>
                        <svg viewBox="0 0 12 12" shapeRendering="crispEdges" aria-hidden="true">
                          <path fill="currentColor" d="M1 1h10v1H1zM1 2h1v6H1zM10 2h1v6h-1zM1 8h10v1H1zM2 9h2v2H2z" />
                          <path fill="currentColor" d="M5 3h2v4H5zM3 4h6v2H3z" />
                        </svg>
                      </button>
                    </span>
                  )}
                  <span className="wd-chat-toolbar-sep" aria-hidden="true" />
                  <button
                    className="ghost chat-popup-btn"
                    type="button"
                    ref={modelBtnRef}
                    aria-haspopup="menu"
                    onClick={() => openPopup(modelMenuItems, modelBtnRef.current)}
                  >
                    Model: {selectedModel?.model || modelOptions.model || '—'}
                    <i className="pop-tri" aria-hidden="true" />
                  </button>
                  <button
                    className="ghost chat-popup-btn"
                    type="button"
                    ref={effortBtnRef}
                    aria-haspopup="menu"
                    onClick={() => openPopup(effortMenuItems, effortBtnRef.current)}
                  >
                    Thinking: {reasoningEffort || 'Default'}
                    <i className="pop-tri" aria-hidden="true" />
                  </button>
                  <span className="sp" />
                  {backgroundRunning && (
                    <span className="wd-chat-run-dot" title="A conversation is running in the background" aria-label="Background run" />
                  )}
                </div>

                {/* 消息。只有这一块允许选中文本，复制不会抢走输入框焦点。 */}
                <div className="wd-chat-list-wrap wd-selectable" onContextMenu={onListContextMenu}>
                  <div className="wd-chat-scroll" ref={listRef} tabIndex={0} onScroll={onListScroll}>
                    <div className="wd-chat-list">
                      {historyLoading ? (
                        <div className="wd-chat-empty">Loading Conversation…</div>
                      ) : (
                        messages.length === 0 && <div className="wd-chat-empty">Start A Conversation With Hermes.</div>
                      )}
                      {messages.map((b) => (
                        <div key={b.id} className={`wd-chat-row ${b.role}`}>
                          <ChatAvatar role={b.role} />
                          {b.at ? <div className="wd-chat-time">{fmtChatTime(b.at)}</div> : null}
                          <div className={`wd-chat-bubble ${b.error ? 'assistant' : b.role}`}>
                            {b.tool && <div className="wd-chat-tool">{b.tool}</div>}
                            {b.reasoning && (
                              <details className="wd-chat-disclosure wd-chat-reasoning">
                                <summary>Reasoning</summary>
                                <div className="wd-chat-reasoning-body">{b.reasoning}</div>
                              </details>
                            )}
                            {b.tools && b.tools.length > 0 && (
                              <ToolTimeline steps={b.tools} live={streaming && b.id === activeAiId} />
                            )}
                            {b.error ? (
                              <div className="wd-chat-err">Failed To Send: {b.error}</div>
                            ) : b.role === 'user' ? (
                              b.content
                            ) : b.content ? (
                              <Suspense fallback={<div className="wd-chat-empty">Loading…</div>}>
                                <MarkdownPreview source={b.content} />
                              </Suspense>
                            ) : b.id === activeAiId && thinkStart !== null ? (
                              // 等待状态块：请求已发出但尚无可见正文（理发店条纹 + 秒表 + 工具进度）
                              <div className="wd-chat-thinking">
                                <div className="wd-chat-barber" />
                                <div className="wd-chat-thinking-line">
                                  <span className="wd-chat-live-dot" />
                                  <span className="wd-chat-thinking-title">Thinking · {thinkSec}s Elapsed</span>
                                  <span className="wd-chat-cursor" />
                                </div>
                                {thinkTool && <div className="wd-chat-thinking-tool">{thinkTool}</div>}
                              </div>
                            ) : (
                              // 流式光标仅属于当前运行中的 AI 消息：历史中断轮次留下的空消息不显示
                              streaming && b.id === activeAiId && <span className="wd-chat-cursor" />
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="wd-chat-input">
                  <div className="wd-chat-composer" onKeyDown={onKeyDown}>
                    {slashOpen && (
                      <div className="wd-chat-slash">
                        {slashMatches.length === 0 ? (
                          <div className="listbox wd-chat-slash-list" role="listbox">
                            <div className="sitem wd-chat-slash-empty">No Skills Available</div>
                          </div>
                        ) : (
                          <div className="listbox wd-chat-slash-list" role="listbox" tabIndex={-1}>
                            {slashMatches.map((s, i) => (
                              <div
                                key={s.name}
                                className={`sitem${i === slashIndex ? ' sel' : ''}`}
                                role="option"
                                aria-selected={i === slashIndex}
                                onMouseDown={(e) => e.preventDefault()}
                                onClick={() => acceptSkill(s)}
                              >
                                <span className="cat">{s.category}</span>
                                <span className="name">/{s.name}</span>
                                <span className="desc">{s.description}</span>
                              </div>
                            ))}
                          </div>
                        )}
                        <div className="wd-chat-slash-hint">↑↓ Select · Enter Insert · Esc Close</div>
                      </div>
                    )}
                    <div className="wd-chat-editor-wrap">
                      <textarea
                        id="chat-composer-input"
                        ref={inputRef}
                        className="wd-chat-editor"
                        rows={1}
                        value={input}
                        disabled={streaming || historyLoading || state !== 'ready'}
                        onChange={(e) => onInputChange(e.target.value)}
                        aria-label="Message Hermes"
                        spellCheck={false}
                        autoComplete="off"
                      />
                      {!input && (
                        <div className="wd-chat-placeholder" aria-hidden="true">
                          {streaming
                            ? 'Replying…'
                            : 'Message Hermes… Enter to send · Shift+Enter newline · / for skills'}
                        </div>
                      )}
                    </div>
                    {streaming ? (
                      <button className="ghost" type="button" onClick={stop}>Stop</button>
                    ) : (
                      <button
                        className="ghost"
                        type="button"
                        disabled={!input.trim() || historyLoading}
                        onClick={() => void send()}
                      >
                        Send
                      </button>
                    )}
                  </div>
                </div>

                {/* Platinum 状态栏：15px、纯文本、只显示有值的 token 统计；input/output 仅用图标 + 颜色区分。 */}
                <div className="statusbar" id="chat-status">
                  {tokenStats
                    .filter((s): s is { label: string; value: number; title: string; icon?: 'in' | 'out' } => s.value !== undefined)
                    .map((s) => (
                      <span
                        key={s.label}
                        className={`wd-chat-status-stat${s.icon ? ` ${s.icon}` : ''}`}
                        title={s.title}
                        aria-label={s.icon ? `${s.label} tokens` : undefined}
                      >
                        {s.icon && (
                          // pixelarticons：in = a-arrow-up（输入），out = a-arrow-down（输出）
                          <PixelArtIcon
                            icon={s.icon === 'in' ? AArrowUp : AArrowDown}
                            size={12}
                            className="wd-chat-status-icon"
                          />
                        )}
                        {!s.icon && <span className="wd-chat-status-label">{s.label}</span>}
                        <span className="wd-chat-status-value">{s.value}</span>
                      </span>
                    ))}
                  <span className="sp" />
                </div>
              </div>
            </div>
          )}
        </div>
      </ClassicyWindow>
      {state === 'setup' && (
        <ChatOnboardingWindow
          onConnected={() => void loadStatus()}
          onLogout={handleLogout}
          onClose={quitOnboarding}
        />
      )}
      {settingsOpen && (
        <ChatSettingsWindow appMenu={appMenu} onClose={() => setSettingsOpen(false)} onLogout={handleLogout} />
      )}
      {usageOpen && (
        // 用量 Dashboard：条件渲染（挂载自动注册并聚焦）
        <ClassicyWindow
          id="chat-usage"
          title="Usage"
          icon={ICON}
          appId={APP_ID}
          scrollable={false}
          resizable
          closable
          initialSize={[420, 560]}
          initialPosition={['center', 'center']}
          minimumSize={[320, 320]}
          appMenu={appMenu}
          onCloseFunc={() => setUsageOpen(false)}
        >
          {usagePanelOpen ? (
            <UsageSetupPanel
              onSaved={handleUsageSaved}
              onCancel={cancelUsageSetup}
              onLogout={handleLogout}
            />
          ) : (
          <div className="wd-chat-ui wd-usage-ui">
            <div className="wd-usage-toolbar">
              <button className="ghost" type="button" onClick={() => void loadUsage()}>Refresh</button>
              <button className="ghost" type="button" onClick={() => setUsagePanelOpen(true)}>Configure…</button>
              <span className="sp" />
              <span className="wd-usage-updated">{usageAt > 0 ? `Updated ${new Date(usageAt).toLocaleTimeString()}` : ''}</span>
            </div>
            <div className="wd-usage-scroll" tabIndex={0}>
              <div className="wd-usage">
                <div className="wd-usage-card">
                  <div className="wd-usage-provider">DeepSeek</div>
                  <UsageDeepseekCard state={dsUsage} />
                </div>
                <div className="wd-usage-card">
                  <div className="wd-usage-provider">BigModel</div>
                  <UsageBigmodelCard state={bmUsage} />
                </div>
              </div>
            </div>
            <div className="statusbar">
              <span>Balances from the server's usage APIs</span>
              <span className="sp" />
              <span>View → Dashboard…</span>
            </div>
          </div>
          )}
        </ClassicyWindow>
      )}
      {alert && (
        <ClassicyAlert
          appId={APP_ID}
          alertType={alert.alertType}
          label={alert.label}
          message={alert.message}
          defaultButtonId={alert.defaultButtonId}
          buttons={alert.buttons}
          onClose={() => setAlert(null)}
        />
      )}
      {aboutWindow}
    </ClassicyApp>
  );
}
