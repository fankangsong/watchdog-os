import { lazy, memo, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent, MouseEvent as ReactMouseEvent } from 'react';
import './styles.css';
import {
  ClassicyAlert,
  ClassicyApp,
  ClassicyButton,
  ClassicyWindow,
  useAppManagerDispatch,
  useClassicyAboutMenu,
  useClassicyContextualMenu,
  useClassicyEditMenu,
} from '@classicy/classicy';
import type { ClassicyMenuItem } from '@classicy/classicy';
import { AArrowDown, AArrowUp, Check, Copy, Database, Folder, GitBranch, Loader, Lock, Plus, Trash, Zap } from 'pixelarticons/react';
import { PixelArtIcon } from '../../ui/icons/pixelart';
import {
  deleteChatSession,
  fetchChatModelOptions,
  fetchChatSessionMessages,
  fetchChatSessions,
  fetchChatSkills,
  forkChatSession,
  fetchChatStatus,
  HERMES_REASONING_EFFORTS,
  streamChat,
  Unauthorized,
  type ChatMessage,
  type ChatUsage,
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
  firstLine,
  filterSlashSkills,
  reconcileRun,
  isForeignSourceSession,
  sessionSourceLabel,
} from './lib';
import { quitMenuItem } from '../../utils/quitMenuItem';
import { copyText } from '../../utils/clipboard';
import { ToolTimeline } from './components/ToolTimeline';
import { createPortal } from 'react-dom';
import { useAppOpen } from '../../common/hooks/useAppOpen';
import { useViewport } from '../../utils/responsive';
import { ChatSettingsWindow } from './components/ChatSettingsWindow';
import { ChatOnboardingWindow } from './components/ChatOnboardingWindow';
import { FsPickerDialog } from '../../ui/FsPickerDialog';
import { ModelPickerPopover } from './components/ModelPickerPopover';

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

/** 12×12 像素纸飞机（Telegram 来源标记）：每行合并为整数宽矩形路径，1:1 硬边渲染 */
const TELEGRAM_PLANE_D =
  'M11 0h1v1h-1zM9 1h2v1h-2zM7 2h4v1h-4zM5 3h5v1h-5zM3 4h6v1h-6zM1 5h8v1h-8zM1 6h7v1h-7zM4 7h4v1h-4zM4 8h3v1h-3zM4 9h2v1h-2zM5 10h1v1h-1z';

/** 12×12 双色像素芯片（Token 计量图标）：外壳与引脚 + 4×4 内芯分层着色 */
const TOKEN_CHIP_FRAME_D =
  'M4 0h1v1h-1zM7 0h1v1h-1zM4 1h1v1h-1zM7 1h1v1h-1zM3 2h6v1h-6zM2 3h1v1h-1zM9 3h1v1h-1zM0 4h3v1h-3zM9 4h3v1h-3zM2 5h1v1h-1zM9 5h1v1h-1zM2 6h1v1h-1zM9 6h1v1h-1zM0 7h3v1h-3zM9 7h3v1h-3zM2 8h1v1h-1zM9 8h1v1h-1zM3 9h6v1h-6zM4 10h1v1h-1zM7 10h1v1h-1zM4 11h1v1h-1zM7 11h1v1h-1z';
const TOKEN_CHIP_CORE_D = 'M4 4h4v4h-4z';

/** token 千分位格式化；缺失显示占位横线 */
function fmtTokenNum(n?: number): string {
  return typeof n === 'number' && Number.isFinite(n) ? n.toLocaleString('en-US') : '—';
}

/** 外部只读会话来源图标：Telegram 为 12×12 纸飞机，其余外部来源为 12px 小锁；颜色随 currentColor 适配选中反色 */
function SessionSourceIcon({ source }: { source?: string }) {
  return (
    <span className="wd-chat-src-ico" aria-hidden="true">
      {source === 'telegram' ? (
        <svg viewBox="0 0 12 12" width="12" height="12" shapeRendering="crispEdges">
          <path fill="currentColor" d={TELEGRAM_PLANE_D} />
        </svg>
      ) : (
        <PixelArtIcon icon={Lock} size={12} />
      )}
    </span>
  );
}

/** 会话列表分页：默认渲染条数，Show More 一次性展开剩余 */
const SESSIONS_PAGE = 20;

/** 消息视图分片：默认只渲染最后 40 条，Load Earlier 每次向前扩展一批（视图分片，数据层全量） */
const MESSAGES_TAIL = 40;

/* ---------- 会话工作文件夹 ----------
   hermes API server 无会话级目录参数（model_options 仅 reasoning/service_tier，
   workspace 为 CLI --in 特性）；watchdog 本地维护 sessionId → 目录映射，
   每轮随无状态 messages 注入 system 指令，agent 的文件/终端工具在该目录下工作。 */

const FOLDERS_KEY = 'watchdog-chat-folders';

function loadFolders(): Map<string, string> {
  try {
    const raw = localStorage.getItem(FOLDERS_KEY);
    if (!raw) return new Map();
    const obj = JSON.parse(raw) as Record<string, unknown>;
    const m = new Map<string, string>();
    for (const [k, v] of Object.entries(obj)) {
      if (typeof v === 'string' && v) m.set(k, v);
    }
    return m;
  } catch {
    return new Map();
  }
}

function saveFolders(m: Map<string, string>): void {
  try {
    localStorage.setItem(FOLDERS_KEY, JSON.stringify(Object.fromEntries(m)));
  } catch {
    // localStorage 不可用时（如隐私模式）忽略，仅影响持久化
  }
}

/** 文件夹工作指令：注入到本轮 messages 首部（system），告知 agent 本会话的工作目录 */
function folderSystemMessage(folder: string): ChatMessage {
  return {
    role: 'system',
    content: `This session is scoped to the working folder: ${folder}. Treat it as the current directory for all file and terminal operations in this conversation.`,
  };
}

/** 路径末段（兼容 / 与 \），用于状态栏与工具条的紧凑显示 */
function folderBaseName(p: string): string {
  const s = p.replace(/[\\/]+$/, '');
  const i = Math.max(s.lastIndexOf('/'), s.lastIndexOf('\\'));
  return i >= 0 ? s.slice(i + 1) || s : s;
}

function AvatarPixelSvg({ paths }: { paths: Array<{ fill: string; d: string }> }) {
  return (
    <svg viewBox="0 0 16 16" width="24" height="24" shapeRendering="crispEdges" aria-hidden="true">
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

/** 等待状态块：Codex 风格轻量文字扫光（无条纹进度条与边框盒）。
    秒表下沉到此组件内部：每秒 tick 只重渲染这一小块，不牵动整个消息列表。 */
function ThinkingIndicator({ thinkStart }: { thinkStart: number }) {
  const [sec, setSec] = useState(0);
  useEffect(() => {
    const tick = () => setSec(Math.floor((Date.now() - thinkStart) / 1000));
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, [thinkStart]);
  return (
    <div className="wd-chat-thinking">
      <div className="wd-chat-thinking-title">{sec > 0 ? `Thinking · ${sec}s` : 'Thinking…'}</div>
    </div>
  );
}

/**
 * 单条消息行（memo）：props 中除 b 外全为标量，copied 由调用方折算为 boolean——
 * 非活跃气泡 b 引用稳定，流式增量 / 输入打字 / 秒表 tick 都不会触发历史行 reconcile。
 */
const MessageRow = memo(function MessageRow({
  b,
  copied,
  showReasoning,
  showToolCalls,
  showEvents,
  live,
  thinkStart,
  onCopy,
}: {
  b: ChatBubble;
  copied: boolean;
  /** 全局 Show Reasoning 开关；关闭时历史与流式气泡均隐藏推理明细（仅保留顶部 Thinking 状态行） */
  showReasoning: boolean;
  /** 是否显示工具调用步骤；与 Show Events 独立控制时间线中的不同 kind */
  showToolCalls: boolean;
  /** 是否显示非工具自定义/系统事件步骤（kind='event'） */
  showEvents: boolean;
  /** 该行是否为当前运行中的 AI 气泡（流式光标/思考块/reasoning 自动展开均以此判定） */
  live: boolean;
  thinkStart: number | null;
  onCopy: (b: ChatBubble) => void;
}) {
  // reasoning 折叠态预告：首个非空行按显示宽度截断（CJK 兼容），随内容变化缓存
  const preview = useMemo(
    () => (b.reasoning ? truncateSessionLabel(firstLine(b.reasoning), 60) : ''),
    [b.reasoning]
  );
  // reasoning 自动展开跟随流式：等待/推理阶段展开，正文到达或流结束收起；
  // open 状态在行内（放 ChatApp 会击穿 memo），用户手动开合后以手动为准
  const hasContent = b.content.length > 0;
  const [reasonOpen, setReasonOpen] = useState(false);
  const reasonTouched = useRef(false);
  useEffect(() => {
    if (reasonTouched.current) return;
    setReasonOpen(live && !hasContent && !!b.reasoning);
  }, [live, hasContent, b.reasoning]);
  // 时间线内按 kind 分流：工具步骤（tool/call）与系统/自定义事件（event）由各自开关控制
  const visibleSteps = useMemo(
    () => (b.tools ? b.tools.filter((s) => (s.kind === 'event' ? showEvents : showToolCalls)) : undefined),
    [b.tools, showToolCalls, showEvents]
  );

  return (
    <div className={`wd-chat-row ${b.role}`}>
      <ChatAvatar role={b.role} />
      {(b.at || b.content || b.error) && (
        <div className="wd-chat-meta">
          {b.at ? <span className="wd-chat-time">{fmtChatTime(b.at)}</span> : null}
          {(b.content || b.error) && (
            <button
              className={`wd-chat-copy${copied ? ' copied' : ''}`}
              type="button"
              aria-label={copied ? 'Copied' : 'Copy Message'}
              title={copied ? 'Copied' : 'Copy Message'}
              onClick={() => onCopy(b)}
            >
              <PixelArtIcon icon={copied ? Check : Copy} size={12} aria-hidden="true" />
            </button>
          )}
        </div>
      )}
      <div className={`wd-chat-bubble ${b.error ? 'assistant' : b.role}`}>
        {/* 阶段一（未出正文）：单行主状态 Thinking 置顶，过程明细（Reasoning / Tool Calls）折叠在下，不重复显示工具状态行。 */}
        {b.role !== 'user' && !b.error && live && thinkStart !== null && !b.content && (
          <ThinkingIndicator thinkStart={thinkStart} />
        )}
        {b.reasoning && showReasoning && (
          <details
            className="wd-chat-disclosure wd-chat-reasoning"
            open={reasonOpen}
            onToggle={(e) => {
              const now = (e.target as HTMLDetailsElement).open;
              if (now !== reasonOpen) {
                reasonTouched.current = true;
                setReasonOpen(now);
              }
            }}
          >
            <summary>
              {`Reasoning${b.reasonMs ? ` · ${Math.max(1, Math.round(b.reasonMs / 1000))}s` : ''}`}
              {preview && <span className="wd-chat-reasoning-preview">{preview}</span>}
            </summary>
            <div className="wd-chat-reasoning-body">{b.reasoning}</div>
          </details>
        )}
        {visibleSteps && visibleSteps.length > 0 && (
          <ToolTimeline steps={visibleSteps} live={live} label={showToolCalls ? 'Tool Calls' : 'Events'} />
        )}
        {b.error ? (
          <div className="wd-chat-err">Failed To Send: {b.error}</div>
        ) : b.role === 'user' ? (
          b.content
        ) : b.content ? (
          <Suspense fallback={<div className="wd-chat-empty">Loading…</div>}>
            <MarkdownPreview source={b.content} plain />
          </Suspense>
        ) : null}
        {b.role !== 'user' && !b.error && live && thinkStart === null && !b.content && (
          <span className="wd-chat-cursor" />
        )}
        {/* 阶段二（已开始输出或正文后调用工具）：当前工具动作作为底部实时状态行 */}
        {b.role !== 'user' && !b.error && live && thinkStart === null && b.tool && (
          <div className="wd-chat-tool">{b.tool}</div>
        )}
      </div>
    </div>
  );
});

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
  // 会话列表分页：默认只渲染前 20 条，Show More 展开剩余
  const [visibleCount, setVisibleCount] = useState(SESSIONS_PAGE);
  // 会话多选集（Ctrl 切换 / Shift 区间）与 Shift 区间锚点；普通点击清空并切换会话
  const [pickedIds, setPickedIds] = useState<Set<string>>(new Set());
  const anchorRef = useRef<string | null>(null);
  // 删除事务：pending=已提交但 DELETE 未返回；failed=删除失败待重试；
  // done=本批已成功删除（防止过期 GET 响应复活）；total=本批总数。
  // 与 pickedIds 解耦，使删除期间切换会话不丢失待删状态；ref 同步供异步回调读取。
  const [deleteTx, setDeleteTx] = useState<{
    pending: Set<string>;
    failed: Set<string>;
    done: Set<string>;
    total: number;
  }>({ pending: new Set(), failed: new Set(), done: new Set(), total: 0 });
  const deleteTxRef = useRef(deleteTx);
  const commitDeleteTx = useCallback(
    (fn: (prev: typeof deleteTx) => typeof deleteTx) => {
      const next = fn(deleteTxRef.current);
      deleteTxRef.current = next;
      setDeleteTx(next);
    },
    []
  );
  // 消息一键复制：成功后短暂显示 Copied 状态的气泡 id 集
  const [copiedIds, setCopiedIds] = useState<Set<string>>(new Set());
  // 会话工作文件夹：sessionId → 目录（本地映射持久化）；folderVersion 驱动派生重算
  const foldersRef = useRef<Map<string, string>>(loadFolders());
  const [folderVersion, setFolderVersion] = useState(0);
  // 新会话（未关联 sessionId）暂选的工作文件夹；首条响应认领会话后落盘绑定
  const [pendingFolder, setPendingFolder] = useState<string | null>(null);
  const [folderOpen, setFolderOpen] = useState(false);
  // 当前会话：null = 未关联服务端的新会话（首次发送后从响应头 X-Hermes-Session-Id 关联）
  const [currentId, setCurrentId] = useState<string | null>(null);
  // 当前会话的消息视图（发送后流式更新；切换会话时从服务端拉取整体替换）
  const [messages, setMessages] = useState<ChatBubble[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  // Fork 请求进行中：禁用 Fork 按钮与重复发送
  const [forking, setForking] = useState(false);
  // 消息视图分片：数据层保留完整 messages（send 组装上下文用全量），视图只渲染
  // headCount 之后的部分（切换会话时取尾部 MESSAGES_TAIL 条）；状态式而非派生式，
  // 流式追加时 headCount 不变、窗口底部自然增长，避免滑窗导致的滚动跳变。
  const [headCount, setHeadCount] = useState(0);
  const [alert, setAlert] = useState<ChatAlert | null>(null);
  const [input, setInput] = useState('');
  // 会话侧栏显隐：持久化到 localStorage，重启应用后保持用户上次的选择。
  const { layout } = useViewport();
  const mobile = layout === 'mobile';
  const [sidebarOpen, setSidebarOpen] = useState(() => {
    if (layout === 'mobile') return false;
    try {
      return localStorage.getItem('watchdog-chat-sidebar') !== 'hidden';
    } catch {
      return true;
    }
  });
  useEffect(() => {
    // 移动档会话抽屉为覆盖层：不持久化，避免污染桌面侧栏偏好
    if (mobile) return;
    try {
      localStorage.setItem('watchdog-chat-sidebar', sidebarOpen ? 'open' : 'hidden');
    } catch {
      // localStorage 不可用时（如隐私模式）忽略，仅影响持久化，不影响本次会话
    }
  }, [sidebarOpen, mobile]);
  const toggleSidebar = useCallback(() => setSidebarOpen((v) => !v), []);
  // Reasoning 折叠区显隐：持久化到 localStorage（对齐侧栏开关模式），默认显示；
  // 关闭后历史与流式气泡均不渲染 reasoning 折叠区（仅保留顶部 Thinking 状态行）
  const [showReasoning, setShowReasoning] = useState(() => {
    try {
      return localStorage.getItem('watchdog-chat-reasoning') !== 'hidden';
    } catch {
      return true;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem('watchdog-chat-reasoning', showReasoning ? 'open' : 'hidden');
    } catch {
      // localStorage 不可用时（如隐私模式）忽略，仅影响持久化
    }
  }, [showReasoning]);
  const toggleReasoning = useCallback(() => setShowReasoning((v) => !v), []);
  // Tool Calls 与 Events（流式非工具事件）显隐：同款持久化与切换模式
  const [showToolCalls, setShowToolCalls] = useState(() => {
    try {
      return localStorage.getItem('watchdog-chat-toolcalls') !== 'hidden';
    } catch {
      return true;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem('watchdog-chat-toolcalls', showToolCalls ? 'open' : 'hidden');
    } catch {
      // localStorage 不可用时忽略
    }
  }, [showToolCalls]);
  const toggleToolCalls = useCallback(() => setShowToolCalls((v) => !v), []);
  const [showEvents, setShowEvents] = useState(() => {
    try {
      return localStorage.getItem('watchdog-chat-events') !== 'hidden';
    } catch {
      return true;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem('watchdog-chat-events', showEvents ? 'open' : 'hidden');
    } catch {
      // localStorage 不可用时忽略
    }
  }, [showEvents]);
  const toggleEvents = useCallback(() => setShowEvents((v) => !v), []);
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
  // Chat Settings 窗口：仅由应用菜单打开，首次打开应用不自动弹出
  const [settingsOpen, setSettingsOpen] = useState(false);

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

  // 当前会话与外部来源只读态（telegram 等非 api_server/bot_room 来源被 Hermes Authority 拒绝 API 直写）
  const currentSession = useMemo(
    () => serverSessions.find((s) => s.id === currentId) ?? null,
    [serverSessions, currentId]
  );
  const isForeignSession = isForeignSourceSession(currentSession);
  const currentSourceLabel = currentSession ? sessionSourceLabel(currentSession.source) : '';

  const { aboutMenuItem, aboutWindow } = useClassicyAboutMenu(APP_ID, APP_NAME, ICON);
  // 消息输入为标准 textarea，编辑命令由 classicy 作用于最后聚焦的文本框
  const editMenuItem = useClassicyEditMenu('chat');
  const { showContextMenu } = useClassicyContextualMenu();

  // 自动滚动：用户上滚（离底超过阈值）时暂停拉底，回到底部附近自动恢复
  const listRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const modelBtnRef = useRef<HTMLButtonElement | null>(null);
  const effortBtnRef = useRef<HTMLButtonElement | null>(null);
  // 模型选择面板：footer 有 overflow: clip，面板挂 composer 层向上弹出（wd-chat-slash 同范式）
  const [modelPopOpen, setModelPopOpen] = useState(false);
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

  /** 消息一键复制：复制气泡正文（失败轮次复制错误信息），成功后图标短暂变为已复制态 */
  const copyBubble = useCallback((b: ChatBubble) => {
    const text = b.content || b.error || '';
    if (!text) return;
    const id = b.id;
    void copyText(text).then((ok) => {
      if (!ok) return;
      setCopiedIds((prev) => {
        if (prev.has(id)) return prev;
        const next = new Set(prev);
        next.add(id);
        return next;
      });
      window.setTimeout(() => {
        setCopiedIds((prev) => {
          if (!prev.has(id)) return prev;
          const next = new Set(prev);
          next.delete(id);
          return next;
        });
      }, 1500);
    });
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

  /** 当前会话的工作文件夹：已关联取映射；新会话取暂选值 */
  const currentFolder = useMemo(
    () => (currentId ? (foldersRef.current.get(currentId) ?? null) : pendingFolder),
    // folderVersion 变化驱动重算（Map 是 ref，状态不变时不会自动重渲染）
    [currentId, pendingFolder, folderVersion]
  );

  /** 工具条 Folder 入口：打开文件夹选择窗口 */
  const openFolderWindow = useCallback(() => setFolderOpen(true), []);

  /** 文件夹确认：已关联会话写入映射；新会话写暂选值（首条响应认领后落盘） */
  const handleFolderPick = useCallback((path: string | null) => {
    setFolderOpen(false);
    const id = currentIdRef.current;
    if (id) {
      if (path) foldersRef.current.set(id, path);
      else foldersRef.current.delete(id);
      saveFolders(foldersRef.current);
      setFolderVersion((v) => v + 1);
    } else {
      setPendingFolder(path);
    }
  }, []);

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

  const onListScroll = useCallback(() => {
    const el = listRef.current;
    if (!el) return;
    stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
  }, []);

  /** Load Earlier：向前扩展一批更早的消息；记录展开前几何，渲染后补偿滚动位置防跳变 */
  const expandAnchorRef = useRef<{ h: number; top: number } | null>(null);
  const loadEarlier = useCallback(() => {
    const el = listRef.current;
    expandAnchorRef.current = el ? { h: el.scrollHeight, top: el.scrollTop } : null;
    setHeadCount((h) => Math.max(0, h - MESSAGES_TAIL));
  }, []);

  // Load Earlier 渲染完成后恢复滚动锚点（用户在顶部，stickRef=false，不会触发贴底拉底）
  useLayoutEffect(() => {
    const a = expandAnchorRef.current;
    if (!a) return;
    expandAnchorRef.current = null;
    const el = listRef.current;
    if (el) el.scrollTop = a.top + (el.scrollHeight - a.h);
  }, [headCount, messages.length]);

  /** 拉取服务端会话列表（打开窗口 / Refresh / 新会话首次发送后静默刷新共用）；silent 时不闪 Loading */
  const loadSessions = useCallback(async (silent = false) => {
    // 删除事务进行中跳过对账：避免 SSE 结束的静默刷新覆盖逐条删除进度；事务结束后统一对账
    if (deleteTxRef.current.pending.size > 0) return;
    if (!silent) setSessionsLoading(true);
    setSessionsError(null);
    try {
      const sessions = await fetchChatSessions(50);
      // 排除本批已成功删除的会话，防止事务前发出的过期 GET 响应把它们复活
      const done = deleteTxRef.current.done;
      const visible = done.size > 0 ? sessions.filter((s) => !done.has(s.id)) : sessions;
      setServerSessions(visible);
      const alive = new Set(visible.map((s) => s.id));
      // 多选集修剪：只保留仍存在的会话，避免删除/刷新后残留无效选择
      setPickedIds((prev) => {
        if (prev.size === 0) return prev;
        const next = new Set([...prev].filter((id) => alive.has(id)));
        return next.size === prev.size ? prev : next;
      });
      // 权威列表到手：修剪服务端已不存在的失败项，并清空 done 防复活屏障
      commitDeleteTx((prev) => {
        if (prev.failed.size === 0 && prev.done.size === 0) return prev;
        const nextFailed = new Set([...prev.failed].filter((id) => alive.has(id)));
        return { ...prev, failed: nextFailed, done: new Set() };
      });
    } catch (e) {
      if (e instanceof Unauthorized) {
        handleLogout();
        return;
      }
      setSessionsError(e instanceof Error ? e.message : String(e));
    } finally {
      setSessionsLoading(false);
    }
  }, [commitDeleteTx, handleLogout]);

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
    if (!text || historyLoading || forking || isForeignSession || state !== 'ready') return;
    if (viewKey && runsRef.current.get(viewKey)?.running) return;

    // 组装 API 消息：工作文件夹指令 + 正文（错误气泡与空回复不进入上下文）。
    // 文件夹在发送时快照：新会话取暂选值，已关联取映射，随响应认领落盘。
    const sendFolder = currentId ? (foldersRef.current.get(currentId) ?? null) : pendingFolder;
    const apiMessages: ChatMessage[] = [
      ...(sendFolder ? [folderSystemMessage(sendFolder)] : []),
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
    };
    runsRef.current.set(key, run);
    if (isTemp) applyViewRunKey(key);
    bumpRuns();

    // 双写：增量永远累积进 run 快照；仅当该会话正被查看时才同步进 messages 视图。
    // SSE 事件可能每秒几十条，逐条 setMessages 会把每次增量放大为全组件重渲染；
    // 这里按帧合并：commit 只写快照，每帧最多刷一次视图，多次增量合并为一次应用。
    const aiId = aiBubble.id;
    const isLive = () => (currentIdRef.current ?? viewRunKeyRef.current) === run.key;
    let flushScheduled = false;
    let flushHandle = 0;
    const flush = () => {
      flushScheduled = false;
      if (!isLive()) return;
      setMessages((prev) => prev.map((b) => (b.id === aiId ? { ...run.aiBubble } : b)));
    };
    const commit = (patch: Partial<ChatBubble>) => {
      run.aiBubble = { ...run.aiBubble, ...patch };
      if (!isLive() || flushScheduled) return;
      flushScheduled = true;
      flushHandle = requestAnimationFrame(flush);
    };
    // 终态收尾：取消未决 rAF 并同步落盘最后一帧，保证 done/error 当帧可见
    const flushNow = () => {
      if (flushScheduled) {
        cancelAnimationFrame(flushHandle);
        flushScheduled = false;
      }
      flush();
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
        // 新会话认领：发送时快照的工作文件夹落盘绑定到真实 sessionId
        // （已关联会话不会走到这里：服务端对同一会话回传相同 sid，被上方守卫拦截）
        if (sendFolder) {
          foldersRef.current.set(sid, sendFolder);
          saveFolders(foldersRef.current);
          setFolderVersion((v) => v + 1);
        }
        if (followed) {
          applyViewRunKey(sid);
          applyCurrentId(sid);
          void loadSessions(true);
        }
        bumpRuns();
      },
      onDelta: (t) => {
        // 首条正文到达即结束等待态（顺带记录推理耗时），后续 tool.progress 回退到气泡内小状态行
        if (run.thinkStart !== null) {
          const reasonMs = Date.now() - run.thinkStart;
          run.thinkStart = null;
          commit({ content: run.aiBubble.content + t, reasonMs });
        } else {
          commit({ content: run.aiBubble.content + t });
        }
      },
      onReasoning: (t) => commit({ reasoning: (run.aiBubble.reasoning ?? '') + t }),
      onToolProgress: (d) => {
        const label = toolLabel(d);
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
        flushNow();
        run.running = false;
        // 查看中：视图已是最终态，直接消费 run；后台结束的 run 保留，待切回时 reconcileRun 对齐服务端
        if (isLive()) runsRef.current.delete(run.key);
        bumpRuns();
        void loadSessions(true); // 静默刷新列表的 updatedAt / messageCount
      },
      onError: (e) => {
        tools = closeRunning(tools, 'error');
        commit({ tool: undefined, error: e.message, tools: [...tools] });
        flushNow();
        run.running = false;
        if (isLive()) runsRef.current.delete(run.key);
        bumpRuns();
        void loadSessions(true);
      },
    });
  }, [input, messages, historyLoading, forking, isForeignSession, currentId, viewRunKey, state, pendingFolder, loadSessions, applyCurrentId, applyViewRunKey, bumpRuns, bumpUsage, selectedModel, reasoningEffort]);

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
        const merged = reconcileRun(bubbles, run, id, runsRef.current, bumpRuns);
        setMessages(merged);
        // 视图默认只渲染尾部一批，更早的消息由 Load Earlier 按需展开
        setHeadCount(Math.max(0, merged.length - MESSAGES_TAIL));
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

  // 移动档会话抽屉：点抽屉外区域关闭（打开抽屉时挂载捕获监听，避免吞掉首个工具栏点击）
  useEffect(() => {
    if (!mobile || !sidebarOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      const t = e.target instanceof Element ? e.target : null;
      if (!t) return;
      if (t.closest('.wd-chat-side')) return;
      if (t.closest('.chat-side-toggle')) return;
      setSidebarOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => document.removeEventListener('pointerdown', onPointerDown, true);
  }, [mobile, sidebarOpen]);

  /** 新会话：只切换视图，不中断后台运行（原会话的流继续接收，完成后可从列表切回） */
  const newSession = useCallback(() => {
    applyCurrentId(null);
    applyViewRunKey(null);
    setMessages([]);
    setHeadCount(0);
    setInput('');
    setSlashOpen(false);
    setSlashQuery('');
    if (mobile) setSidebarOpen(false);
    stickRef.current = true;
    requestAnimationFrame(() => inputRef.current?.focus());
  }, [applyCurrentId, applyViewRunKey, mobile]);

  /** 菜单入口：打开 Chat Settings 窗口 */
  const openSettings = useCallback(() => setSettingsOpen(true), []);

  /** 关闭 Chat Setup 引导 = 未完成配置退出应用：派发 ClassicyAppClose 移除全部窗口，桌面解除模态阻塞 */
  const quitOnboarding = useCallback(() => {
    dispatch({ type: 'ClassicyAppClose', app: { id: APP_ID } });
  }, [dispatch]);

  /** 清理被删会话的运行中流与工作文件夹映射；删到当前会话时立即回到空会话 */
  const cleanupDeletedSessions = useCallback(
    (ids: string[]) => {
      const idSet = new Set(ids);
      for (const id of idSet) {
        const run = runsRef.current.get(id);
        if (run) {
          if (run.running) run.controller.abort();
          runsRef.current.delete(id);
        }
        if (foldersRef.current.delete(id)) setFolderVersion((v) => v + 1);
      }
      saveFolders(foldersRef.current);
      bumpRuns();
      if (currentIdRef.current && idSet.has(currentIdRef.current)) {
        applyCurrentId(null);
        setMessages([]);
        setHeadCount(0);
      }
    },
    [applyCurrentId, bumpRuns]
  );

  const clearDeleteFailed = useCallback(() => {
    commitDeleteTx((prev) => ({ ...prev, failed: new Set() }));
  }, [commitDeleteTx]);

  const doDeleteRef = useRef<(ids: string[]) => Promise<void>>(async () => {});
  /** 重试全部失败项：复用同一删除事务（清空 failed 标记、重新进入 pending） */
  const retryFailedDelete = useCallback(() => {
    const ids = [...deleteTxRef.current.failed];
    if (ids.length > 0) void doDeleteRef.current(ids);
  }, []);

  /**
   * 确认后批量删除服务端会话（单个/多个共用）：
   * 提交即进入 pending 中间态（与 pickedIds 解耦，切换会话不丢失），逐条收口：
   * 成功立刻从列表移除并中止运行流；失败留在原位标红可重试；整批结束后与服务端对账一次。
   */
  const doDelete = useCallback(
    async (ids: string[]) => {
      if (ids.length === 0 || deleteTxRef.current.pending.size > 0) return;
      const idSet = new Set(ids);
      commitDeleteTx((prev) => ({
        pending: new Set(ids),
        failed: new Set([...prev.failed].filter((id) => !idSet.has(id))),
        done: new Set([...prev.done].filter((id) => !idSet.has(id))),
        total: ids.length,
      }));
      setPickedIds((prev) => {
        if (prev.size === 0) return prev;
        const next = new Set(prev);
        ids.forEach((id) => next.delete(id));
        return next;
      });
      if (anchorRef.current && idSet.has(anchorRef.current)) anchorRef.current = null;
      // 运行中流与当前视图立即收口，不等最慢的 DELETE
      cleanupDeletedSessions(ids);

      let unauthorized = false;
      await Promise.all(
        ids.map(async (id) => {
          try {
            await deleteChatSession(id);
            commitDeleteTx((prev) => {
              const nextPending = new Set(prev.pending);
              nextPending.delete(id);
              return { ...prev, pending: nextPending, done: new Set([...prev.done, id]) };
            });
            setServerSessions((prev) => prev.filter((s) => s.id !== id));
          } catch (e) {
            if (e instanceof Unauthorized) {
              unauthorized = true;
              return;
            }
            commitDeleteTx((prev) => {
              const nextPending = new Set(prev.pending);
              nextPending.delete(id);
              return { ...prev, pending: nextPending, failed: new Set([...prev.failed, id]) };
            });
          }
        })
      );
      commitDeleteTx((prev) => ({ ...prev, pending: new Set(), total: 0 }));
      if (unauthorized) {
        handleLogout();
        return;
      }
      if (deleteTxRef.current.failed.size > 0) {
        setAlert({
          alertType: 'stop',
          label: `${deleteTxRef.current.failed.size} Session${deleteTxRef.current.failed.size > 1 ? 's' : ''} Could Not Be Deleted`,
          message: 'Failed Sessions Are Marked In The Sessions List. Click One To Retry, Or Retry All.',
          defaultButtonId: 'dismiss',
          buttons: [
            { id: 'dismiss', label: 'Dismiss', role: 'cancel', onClick: clearDeleteFailed },
            { id: 'retry', label: 'Retry Failed', role: 'normal', onClick: retryFailedDelete },
          ],
        });
      }
      void loadSessions(true);
    },
    [cleanupDeletedSessions, clearDeleteFailed, commitDeleteTx, handleLogout, loadSessions, retryFailedDelete]
  );
  doDeleteRef.current = doDelete;

  /** 删除入口：弹确认框（单个显示标题，多个显示数量），确认后批量删除 */
  const requestDelete = useCallback(
    (list: HermesSession[]) => {
      if (list.length === 0 || deleteTxRef.current.pending.size > 0) return;
      setAlert({
        alertType: 'caution',
        label: list.length === 1 ? `Delete “${list[0].title || list[0].id}”?` : `Delete ${list.length} Sessions?`,
        message: 'The Conversation History On The Server Will Be Permanently Deleted. This Cannot Be Undone.',
        defaultButtonId: 'cancel',
        buttons: [
          { id: 'cancel', label: 'Cancel', role: 'cancel' },
          { id: 'ok', label: 'Delete', role: 'normal', onClick: () => void doDelete(list.map((s) => s.id)) },
        ],
      });
    },
    [doDelete]
  );

  /** 执行 Fork：调 Hermes 原生 fork 复制完整历史生成 api_server 副本，刷新列表并切入副本 */
  const doFork = useCallback(
    async (src: HermesSession) => {
      setForking(true);
      try {
        const forked = await forkChatSession(src.id);
        await loadSessions(true);
        await switchSession(forked.id);
      } catch (e) {
        if (e instanceof Unauthorized) {
          handleLogout();
          return;
        }
        setAlert({
          alertType: 'stop',
          label: 'Fork failed',
          message: e instanceof Error ? e.message : String(e),
          buttons: [{ id: 'ok', label: 'OK', role: 'default' }],
        });
      } finally {
        setForking(false);
      }
    },
    [handleLogout, loadSessions, switchSession]
  );

  /** Fork 入口：确认框说明 Hermes /branch 语义对原外部会话的影响及 /resume 恢复方法 */
  const requestFork = useCallback(() => {
    const src = currentSession;
    if (!src || forking || !isForeignSourceSession(src)) return;
    const label = sessionSourceLabel(src.source) || 'External';
    setAlert({
      alertType: 'caution',
      label: `Fork This ${label} Session?`,
      message:
        'Creates a new Chat session with the full copied history. ' +
        `Note: Hermes marks the original ${label} session as branched — after forking, sending a normal message in that ${label} chat starts a new conversation there (the original history is kept). ` +
        `To switch ${label} back to the original session, send "/resume ${src.id}" in ${label}.`,
      defaultButtonId: 'cancel',
      buttons: [
        { id: 'cancel', label: 'Cancel', role: 'cancel' },
        { id: 'ok', label: 'Fork', role: 'default', onClick: () => void doFork(src) },
      ],
    });
  }, [currentSession, forking, doFork]);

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

  // 分页视图：默认前 20 条；Show More 后 expandedCount 覆盖全部已拉取会话
  const visibleSessions = useMemo(
    () => serverSessions.slice(0, visibleCount),
    [serverSessions, visibleCount]
  );
  const hiddenSessionCount = serverSessions.length - visibleSessions.length;

  // 消息尾部分片视图：headCount 之前的消息不渲染，由顶部 Load Earlier 按需展开
  const viewMessages = useMemo(() => messages.slice(headCount), [messages, headCount]);

  /** Show More：展开剩余全部会话 */
  const showAllSessions = useCallback(() => {
    setVisibleCount((v) => Math.max(v, serverSessions.length));
  }, [serverSessions.length]);

  /** 会话项点击：删除中忽略；失败项点击重试；其余 Shift 区间 / Ctrl·⌘ 多选 / 普通点击切换会话 */
  const onSessionClick = useCallback(
    (e: ReactMouseEvent<HTMLDivElement>, s: HermesSession) => {
      if (deleteTx.pending.has(s.id)) return;
      if (deleteTx.failed.has(s.id)) {
        void doDelete([s.id]);
        return;
      }
      const ids = visibleSessions.map((x) => x.id);
      if (e.shiftKey) {
        const anchor = anchorRef.current ?? currentIdRef.current;
        const ai = anchor ? ids.indexOf(anchor) : -1;
        const bi = ids.indexOf(s.id);
        if (bi < 0) return;
        const lo = ai >= 0 ? Math.min(ai, bi) : bi;
        const hi = ai >= 0 ? Math.max(ai, bi) : bi;
        setPickedIds((prev) => {
          const next = new Set(prev);
          for (let i = lo; i <= hi; i++) next.add(ids[i]);
          return next;
        });
        anchorRef.current = s.id;
        return;
      }
      if (e.ctrlKey || e.metaKey) {
        setPickedIds((prev) => {
          const next = new Set(prev);
          if (next.has(s.id)) next.delete(s.id);
          else next.add(s.id);
          return next;
        });
        anchorRef.current = s.id;
        return;
      }
      // 普通点击：视为放弃多选，恢复单选浏览
      if (pickedIds.size > 0) setPickedIds(new Set());
      anchorRef.current = s.id;
      if (mobile) setSidebarOpen(false);
      void switchSession(s.id);
    },
    [visibleSessions, pickedIds, switchSession, deleteTx.pending, deleteTx.failed, doDelete, mobile]
  );

  // Delete 按钮目标：有多选时批量删除选中项，否则删除当前会话；排除删除中的会话
  const deleteTargets = useMemo(() => {
    if (pickedIds.size > 0) {
      return serverSessions.filter((s) => pickedIds.has(s.id) && !deleteTx.pending.has(s.id));
    }
    return currentSession && !deleteTx.pending.has(currentSession.id) ? [currentSession] : [];
  }, [pickedIds, serverSessions, currentSession, deleteTx.pending]);

  const appMenu = useMemo(
    () => [
      {
        id: 'chat-menu',
        title: APP_NAME,
        menuChildren: [
          aboutMenuItem,
          { id: 'spacer' },
          { id: 'chat-m-settings', title: 'Settings…', keyboardShortcut: '⌘,', onClickFunc: openSettings },
          { id: 'spacer' },
          quitMenuItem(APP_ID, APP_NAME, ICON),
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
          { id: 'chat-m-reasoning', title: 'Show Reasoning', checked: showReasoning, onClickFunc: toggleReasoning },
          { id: 'chat-m-toolcalls', title: 'Show Tool Calls', checked: showToolCalls, onClickFunc: toggleToolCalls },
          { id: 'chat-m-events', title: 'Show Events', checked: showEvents, onClickFunc: toggleEvents },
        ],
      },
    ],
    [aboutMenuItem, editMenu, newSession, openSettings, showReasoning, toggleReasoning, showToolCalls, toggleToolCalls, showEvents, toggleEvents]
  );

  // ↑↓ 键盘导航只走当前可见的分页会话
  const sessionOptions = useMemo(
    () =>
      visibleSessions.map((s) => {
        const title = s.title || s.id;
        return {
          value: s.id,
          label: truncateSessionLabel(runningIds.has(s.id) ? `● ${title}` : title, mobile ? 48 : 30),
        };
      }),
    [visibleSessions, runningIds, mobile]
  );

  // 工具条右侧统计：当前会话累计 token（服务端会话接口） + 最近一轮上下文大小（SSE usage）
  const contextTokens = useMemo(
    () => (currentId ? usageBySessionRef.current.get(currentId)?.promptTokens : undefined),
    // usageVersion 变化触发重算（Map 是 ref，状态不变时不会自动重渲染）
    [currentId, usageVersion]
  );
  // Token 计量徽章：默认单枚图标；hover 弹出图标+配色结构化的用量浮层（portal 到桌面防裁剪，只读 pointer-events:none）
  const tokenBtnRef = useRef<HTMLButtonElement | null>(null);
  const [tokenPopOpen, setTokenPopOpen] = useState(false);
  const [tokenPopPos, setTokenPopPos] = useState<{ top: number; right: number } | null>(null);
  const tokenPopTimerRef = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (tokenPopTimerRef.current !== null) window.clearTimeout(tokenPopTimerRef.current);
    },
    []
  );
  const tokenHoverHandlers = {
    onMouseEnter: () => {
      if (tokenPopTimerRef.current !== null) window.clearTimeout(tokenPopTimerRef.current);
      tokenPopTimerRef.current = window.setTimeout(() => {
        tokenPopTimerRef.current = null;
        const el = tokenBtnRef.current;
        if (!el) return;
        const r = el.getBoundingClientRect();
        setTokenPopPos({ top: Math.round(r.bottom + 6), right: Math.max(8, Math.round(window.innerWidth - r.right)) });
        setTokenPopOpen(true);
      }, 120);
    },
    onMouseLeave: () => {
      if (mobile) return;
      if (tokenPopTimerRef.current !== null) {
        window.clearTimeout(tokenPopTimerRef.current);
        tokenPopTimerRef.current = null;
      }
      setTokenPopOpen(false);
    },
    onClick: () => {
      if (tokenPopTimerRef.current !== null) {
        window.clearTimeout(tokenPopTimerRef.current);
        tokenPopTimerRef.current = null;
      }
      setTokenPopOpen((open) => {
        const next = !open;
        if (next) {
          const r = tokenBtnRef.current?.getBoundingClientRect();
          if (r) {
            setTokenPopPos({
              top: Math.round(r.bottom + 6),
              right: Math.max(8, Math.round(window.innerWidth - r.right)),
            });
          }
        }
        return next;
      });
    },
  };

  // Token 卡片点击打开后：点卡片外任意位置关闭（触屏无 mouseleave）
  useEffect(() => {
    if (!tokenPopOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      const t = e.target instanceof Element ? e.target : null;
      if (t?.closest('.wd-chat-token-btn, .wd-chat-token-pop')) return;
      setTokenPopOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => document.removeEventListener('pointerdown', onPointerDown, true);
  }, [tokenPopOpen]);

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
        resizable={!mobile}
        zoomable={!mobile}
        collapsable={!mobile}
        closable
        initialSize={mobile ? ['100%', '100%'] : [880, 520]}
        initialPosition={mobile ? ['left', 'top'] : ['center', 'center']}
        minimumSize={mobile ? [0, 0] : [600, 380]}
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
              {/* Platinum 会话列（160px）：列表 + 列表下方 New/Delete 按钮行；显隐由对话区工具条图标切换。
                  移动档改为覆盖层抽屉（wd-chat-side-overlay），选中会话或点外部即收起。 */}
              {sidebarOpen && (
                <aside className={`wd-chat-side${mobile ? ' wd-chat-side-overlay' : ''}`} id="chat-side">
                  <div className="wd-chat-side-header">
                    <span className="wd-chat-side-title">Sessions</span>
                    {deleteTx.pending.size > 0 ? (
                      <span className="wd-chat-side-count deleting">
                        Deleting {deleteTx.total - deleteTx.pending.size}/{deleteTx.total}
                      </span>
                    ) : !sessionsLoading && !sessionsError && serverSessions.length > 0 ? (
                      <span className="wd-chat-side-count">
                        {serverSessions.length}{deleteTx.failed.size > 0 ? ` · ${deleteTx.failed.size} Failed` : ''}
                      </span>
                    ) : null}
                  </div>
                  <div
                    className="wd-chat-sessions"
                    onKeyDown={(e) => {
                      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
                      e.preventDefault();
                      const ids = sessionOptions.map((o) => o.value).filter((id) => !deleteTx.pending.has(id));
                      const i = ids.indexOf(currentId ?? '');
                      const next = ids[i < 0 ? 0 : i + (e.key === 'ArrowDown' ? 1 : -1)];
                      if (!next) return;
                      if (pickedIds.size > 0) setPickedIds(new Set());
                      void switchSession(next);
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
                      /* 滚动容器：Show More 按钮作为内容最后一项放在容器内，随会话列表滚动；
                         role="listbox" 收进内层语义容器，按钮不属于选项集。 */
                      <div className="listbox wd-chat-session-list">
                        <div role="listbox" aria-label="Sessions" aria-multiselectable="true" tabIndex={0}>
                          {visibleSessions.map((s) => {
                            const deleting = deleteTx.pending.has(s.id);
                            const picked = !deleting && pickedIds.has(s.id);
                            const failed = deleteTx.failed.has(s.id);
                            const foreign = !deleting && isForeignSourceSession(s);
                            const label = failed ? `${s.title || s.id} (Failed)` : s.title || s.id;
                            return (
                              <div
                                key={s.id}
                                className={`sitem${currentId === s.id && !deleting ? ' sel' : ''}${picked ? ' picked' : ''}${deleting ? ' deleting' : ''}${failed ? ' failed' : ''}`}
                                role="option"
                                aria-selected={!deleting && (currentId === s.id || picked)}
                                aria-busy={deleting || undefined}
                                aria-disabled={deleting || undefined}
                                title={
                                  deleting
                                    ? `${s.title || s.id} — Deleting…`
                                    : failed
                                      ? `${s.title || s.id} — Delete Failed. Click To Retry.`
                                      : foreign
                                        ? `${s.title || s.id} — ${sessionSourceLabel(s.source)} Session (Read-only, Fork To Continue)`
                                        : s.title || s.id
                                }
                                onClick={(e) => onSessionClick(e, s)}
                              >
                                {deleting && (
                                  <span className="wd-chat-sess-ico spinning" aria-hidden="true">
                                    <PixelArtIcon icon={Loader} size={12} />
                                  </span>
                                )}
                                {foreign && <SessionSourceIcon source={s.source} />}
                                <span className="wd-chat-sitem-label">
                                  {runningIds.has(s.id) && !deleting ? '● ' : ''}
                                  {truncateSessionLabel(label, mobile ? 48 : 30)}
                                </span>
                              </div>
                            );
                          })}
                        </div>
                        {hiddenSessionCount > 0 && (
                          <button
                            className="wd-chat-session-more"
                            type="button"
                            onClick={showAllSessions}
                            title={`Show ${hiddenSessionCount} More Session${hiddenSessionCount > 1 ? 's' : ''}`}
                          >
                            Show More ({hiddenSessionCount})
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                  <div className="wd-chat-side-buttons">
                    <button className="ghost chat-popup-btn" type="button" onClick={newSession}>
                      <PixelArtIcon icon={Plus} size={12} aria-hidden="true" />
                      New
                    </button>
                    <button
                      className="ghost chat-popup-btn"
                      type="button"
                      disabled={deleteTargets.length === 0 || deleteTx.pending.size > 0}
                      title={
                        deleteTx.pending.size > 0
                          ? `Deleting ${deleteTx.pending.size} Session${deleteTx.pending.size > 1 ? 's' : ''}…`
                          : deleteTargets.length === 0
                            ? 'Select A Session To Delete'
                            : deleteTargets.length === 1
                              ? `Delete “${deleteTargets[0].title || deleteTargets[0].id}”`
                              : `Delete ${deleteTargets.length} Selected Sessions`
                      }
                      onClick={() => requestDelete(deleteTargets)}
                    >
                      <PixelArtIcon icon={Trash} size={12} aria-hidden="true" />
                      Delete
                    </button>
                  </div>
                </aside>
              )}
              <div className="wd-chat-body">
                {/* Platinum 工具条：间隔线左侧为侧栏开关；右侧依次为 Fork（外部只读会话时）与 New Session 图标按钮。 */}
                <div className="wd-chat-toolbar">
                  <button
                    className={`chat-icon-btn chat-side-toggle${sidebarOpen ? '' : ' open'}`}
                    type="button"
                    aria-label={sidebarOpen ? 'Hide Sessions Sidebar' : 'Show Sessions Sidebar'}
                    aria-expanded={sidebarOpen}
                    aria-controls="chat-side"
                    title={sidebarOpen ? 'Hide Sessions Sidebar' : 'Show Sessions Sidebar'}
                    onClick={toggleSidebar}
                  >
                    <svg viewBox="0 0 12 12" shapeRendering="crispEdges" aria-hidden="true">
                      <path fill="currentColor" d="M1 1h10v1H1zM1 2h1v8H1zM3 2h1v8H3zM10 2h1v8h-1zM1 10h10v1H1z" />
                      <path fill="currentColor" d="M5 4h5v1H5zM5 6h5v1H5z" />
                    </svg>
                  </button>
                  <span className="wd-chat-toolbar-sep" aria-hidden="true" />
                  {isForeignSession && currentSession && (
                    <button
                      className={`chat-icon-btn${forking ? ' open' : ''}`}
                      type="button"
                      disabled={forking || historyLoading || state !== 'ready'}
                      aria-label={`Fork ${currentSourceLabel} Session`}
                      title={
                        forking
                          ? `Forking ${currentSourceLabel} session…`
                          : `Read-only ${currentSourceLabel} session — Fork to continue. ` +
                            `Fork copies the full history into a new editable Chat session. ` +
                            `Note: Hermes marks the original ${currentSourceLabel} session as branched (normal messages in that ${currentSourceLabel} chat will then start a new conversation; send "/resume ${currentSession.id}" in ${currentSourceLabel} to switch it back).`
                      }
                      onClick={requestFork}
                    >
                      <PixelArtIcon icon={GitBranch} size={12} aria-hidden="true" />
                    </button>
                  )}
                  <button
                    className="chat-icon-btn"
                    type="button"
                    title="New Session"
                    aria-label="New Session"
                    onClick={newSession}
                  >
                    <svg viewBox="0 0 12 12" shapeRendering="crispEdges" aria-hidden="true">
                      <path fill="currentColor" d="M1 1h10v1H1zM1 2h1v6H1zM10 2h1v6h-1zM1 8h10v1H1zM2 9h2v2H2z" />
                      <path fill="currentColor" d="M5 3h2v4H5zM3 4h6v2H3z" />
                    </svg>
                  </button>
                  <span className="sp" />
                  {/* token 计量徽章（居右）：默认单枚像素芯片图标，hover 弹出结构化用量明细卡 */}
                  <button
                    ref={tokenBtnRef}
                    className={`wd-chat-token-btn${tokenPopOpen ? ' open' : ''}`}
                    type="button"
                    aria-label="Token Usage"
                    aria-expanded={tokenPopOpen}
                    {...tokenHoverHandlers}
                  >
                    <svg viewBox="0 0 12 12" width="12" height="12" shapeRendering="crispEdges" aria-hidden="true">
                      <path className="wd-chat-token-chip-frame" d={TOKEN_CHIP_FRAME_D} />
                      <path className="wd-chat-token-chip-core" d={TOKEN_CHIP_CORE_D} />
                    </svg>
                  </button>
                  {tokenPopOpen &&
                    tokenPopPos &&
                    createPortal(
                      <div
                        className="wd-chat-ui wd-chat-token-pop"
                        style={{ top: tokenPopPos.top, right: tokenPopPos.right }}
                        role="tooltip"
                      >
                        <div className="wd-chat-token-pop-head">
                          <svg viewBox="0 0 12 12" width="12" height="12" shapeRendering="crispEdges" aria-hidden="true">
                            <path className="wd-chat-token-chip-frame" d={TOKEN_CHIP_FRAME_D} />
                            <path className="wd-chat-token-chip-core" d={TOKEN_CHIP_CORE_D} />
                          </svg>
                          <span>Token Usage</span>
                        </div>
                        <div className="wd-chat-token-pop-row">
                          <span className="wd-chat-token-ico in"><PixelArtIcon icon={AArrowUp} size={12} aria-hidden="true" /></span>
                          <span className="wd-chat-token-label">Input <span className="wd-chat-token-sub">(total)</span></span>
                          <span className="wd-chat-token-val">{fmtTokenNum(currentSession?.inputTokens)}</span>
                        </div>
                        <div className="wd-chat-token-pop-row">
                          <span className="wd-chat-token-ico out"><PixelArtIcon icon={AArrowDown} size={12} aria-hidden="true" /></span>
                          <span className="wd-chat-token-label">Output <span className="wd-chat-token-sub">(total)</span></span>
                          <span className="wd-chat-token-val">{fmtTokenNum(currentSession?.outputTokens)}</span>
                        </div>
                        <div className="wd-chat-token-pop-row">
                          <span className="wd-chat-token-ico ctx"><PixelArtIcon icon={Database} size={12} aria-hidden="true" /></span>
                          <span className="wd-chat-token-label">Context <span className="wd-chat-token-sub">(now)</span></span>
                          <span className="wd-chat-token-val">{fmtTokenNum(contextTokens)}</span>
                        </div>
                        <div className="wd-chat-token-pop-foot">
                          <span className="wd-chat-token-foot-item">
                            <span className="wd-chat-token-ico cache"><PixelArtIcon icon={Zap} size={12} aria-hidden="true" /></span>
                            Cache {fmtTokenNum(currentSession?.cacheReadTokens)}
                          </span>
                          <span className="wd-chat-token-foot-item">API {currentSession?.apiCallCount ?? '—'}</span>
                        </div>
                      </div>,
                      document.getElementById('classicyDesktop') ?? document.body
                    )}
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
                      {headCount > 0 && (
                        <button
                          className="wd-chat-earlier"
                          type="button"
                          onClick={loadEarlier}
                          title={`Show ${headCount} Earlier Message${headCount > 1 ? 's' : ''}`}
                        >
                          Load Earlier Messages ({headCount})
                        </button>
                      )}
                      {viewMessages.map((b) => {
                        const live = streaming && b.id === activeAiId;
                        return (
                          <MessageRow
                            key={b.id}
                            b={b}
                            copied={copiedIds.has(b.id)}
                            showReasoning={showReasoning}
                            showToolCalls={showToolCalls}
                            showEvents={showEvents}
                            live={live}
                            thinkStart={live ? thinkStart : null}
                            onCopy={copyBubble}
                          />
                        );
                      })}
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
                        readOnly={isForeignSession}
                        aria-readonly={isForeignSession}
                        disabled={streaming || historyLoading || forking || state !== 'ready'}
                        onChange={(e) => onInputChange(e.target.value)}
                        aria-label="Message Hermes"
                        spellCheck={false}
                        autoComplete="off"
                        enterKeyHint="send"
                      />
                      {!input && (
                        <div className="wd-chat-placeholder" aria-hidden="true">
                          {isForeignSession
                            ? `${currentSourceLabel} session is read-only — Fork in toolbar to continue`
                            : streaming
                              ? 'Replying…'
                              : 'Message Hermes… Enter to send · Shift+Enter newline · / for skills'}
                        </div>
                      )}
                    </div>
                    {/* 模型选择面板：按提供商分组折叠，向上弹出（footer overflow: clip 不能承载） */}
                    {modelPopOpen && (
                      <ModelPickerPopover
                        providers={modelOptions.providers}
                        currentModel={selectedModel?.model || modelOptions.model}
                        currentProvider={selectedModel?.provider || modelOptions.provider}
                        anchorRef={modelBtnRef}
                        onSelect={(model, provider) => setSelectedModel({ model, provider })}
                        onClose={() => setModelPopOpen(false)}
                      />
                    )}
                    {streaming ? (
                      <ClassicyButton
                        padding="sm"
                        style={{ margin: 0, flex: 'none' }}
                        onClickFunc={stop}
                      >
                        Stop
                      </ClassicyButton>
                    ) : (
                      <ClassicyButton
                        isDefault
                        padding="sm"
                        style={{ margin: 0, flex: 'none' }}
                        disabled={isForeignSession || forking || !input.trim() || historyLoading}
                        onClickFunc={() => void send()}
                      >
                        Send
                      </ClassicyButton>
                    )}
                  </div>
                </div>

                {/* Platinum 底部工具栏（§5：6px 面 + 20px 控件 + 1px 黑线）：Model/Thinking 弹出与 Folder 选择入口。
                    按钮文案：未显式选择时只显示 label（跟随服务端默认），选择后只显示所选值。 */}
                <div className="wd-chat-footer" id="chat-footer">
                  <button
                    className={`ghost chat-popup-btn${modelPopOpen ? ' open' : ''}`}
                    type="button"
                    ref={modelBtnRef}
                    aria-haspopup="listbox"
                    aria-expanded={modelPopOpen}
                    onClick={() => setModelPopOpen((v) => !v)}
                  >
                    {selectedModel ? selectedModel.model : 'Model'}
                    <i className="pop-tri" aria-hidden="true" />
                  </button>
                  <button
                    className="ghost chat-popup-btn"
                    type="button"
                    ref={effortBtnRef}
                    aria-haspopup="menu"
                    onClick={() => openPopup(effortMenuItems, effortBtnRef.current)}
                  >
                    {reasoningEffort || 'Thinking'}
                    <i className="pop-tri" aria-hidden="true" />
                  </button>
                  <button
                    className="ghost chat-popup-btn"
                    type="button"
                    title="Choose The Working Folder Of This Session"
                    onClick={openFolderWindow}
                  >
                    <PixelArtIcon icon={Folder} size={12} aria-hidden="true" />
                    {currentFolder ? folderBaseName(currentFolder) : 'Folder'}
                  </button>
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
      {folderOpen && (
        <FsPickerDialog
          id="chat-folder"
          appId={APP_ID}
          title="Choose Session Folder"
          icon={ICON}
          pickDirectories
          initialSize={mobile ? ['94%', '80%'] : [480, 360]}
          initialPath={currentFolder ?? ''}
          emptyText="No Folders Here"
          hint={(sel) =>
            sel
              ? `Use “${sel.name}” As The Working Folder Of This Session.`
              : 'Select A Folder To Scope This Session To. Double-Click To Enter.'
          }
          extraAction={{
            label: 'Clear',
            disabled: !currentFolder,
            onAction: () => handleFolderPick(null),
          }}
          onChoose={(entry) => handleFolderPick(entry.path)}
          onClose={() => setFolderOpen(false)}
        />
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
