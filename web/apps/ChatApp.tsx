import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent, MouseEvent as ReactMouseEvent } from 'react';
import {
  ClassicyAlert,
  ClassicyApp,
  ClassicyWindow,
  useClassicyAboutMenu,
  useClassicyContextualMenu,
  useClassicyEditMenu,
} from '@classicy/classicy';
import type { ClassicyMenuItem } from '@classicy/classicy';
import {
  deleteChatSession,
  fetchChatModelOptions,
  fetchChatSessionMessages,
  fetchChatSessions,
  fetchChatSkills,
  fetchChatStatus,
  fetchBigmodelUsage,
  fetchDeepseekUsage,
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
} from '../api';
import { MarkdownPreview } from '../ui/MarkdownPreview';
// ⚠️ 必须用 ?no-inline（仅 ?url 不够）让 Vite 输出独立文件 URL。
// 原因同 TerminalApp：classicy 桌面图标把图标地址写进 CSS 的
// --classicy-icon-mask: url(...)，而 Vite 内联 SVG 时会把双引号换成单引号，
// 导致 CSS 无引号 url() 非法、自定义属性被浏览器丢弃，遮罩失效。
import chatIcon from '../assets/icons/chat.svg?no-inline';

const APP_ID = 'srv-chat.app';
const APP_NAME = 'Chat';
/** 应用图标：自绘 SVG（Mac OS 9 层叠对话气泡），见 web/assets/icons/chat.svg */
const ICON = chatIcon;

/** 会话流中的一个气泡（UI 状态模型，发送时才映射回 OpenAI ChatMessage） */
interface ChatBubble {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  /** 消息时间（ms；本地发送取当下，历史来自服务端字段容错提取，缺省不显示） */
  at?: number;
  /** 推理内容（reasoning_content 增量累积），折叠展示 */
  reasoning?: string;
  /** 工具执行进度状态行（流式期间展示，结束清除） */
  tool?: string;
  /** 错误气泡：红字显示 error 信息，不参与下一轮上下文 */
  error?: string;
  /** 本轮工具/中间步骤时间线（按发生顺序），折叠展示 */
  tools?: ToolStep[];
}

type ToolStepStatus = 'running' | 'done' | 'error';

/** 删除确认 / 错误提示弹窗（对齐 FinderApp 的 FmAlert 结构） */
interface ChatAlert {
  alertType: 'caution' | 'stop';
  label: string;
  message?: string;
  defaultButtonId?: string | null;
  buttons: Array<{ id: string; label: string; role?: 'default' | 'cancel' | 'normal'; onClick?: () => void }>;
}

/** 时间线中的一步：hermes 工具进度（tool）/ OpenAI 标准调用（call）/ 未知事件（event） */
interface ToolStep {
  /** 合并键：'tool:<name>' | 'call:<index>' | 'event:<type>' */
  key: string;
  kind: 'tool' | 'call' | 'event';
  name: string;
  status: ToolStepStatus;
  /** 首次出现时间 */
  startedAt: number;
  /** 离开 running 的时间；running 中不显示耗时 */
  endedAt?: number;
  /** 入参 JSON（截断至 2000 字符，容错序列化） */
  args?: string;
  /** 返回结果（hermes 事件里有就存，截断同上） */
  result?: string;
  /** kind='event' 时原始 JSON 兜底展示 */
  detail?: string;
}

function uid(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

/** hermes.tool.progress 事件的工具名容错提取（含 emoji 前缀与 label 命令，如「💻 terminal · date」） */
function toolName(d: Record<string, unknown>): string {
  const tool = [d.tool, d.name, d.tool_name, d.id].find(
    (v) => typeof v === 'string' && v
  ) as string | undefined;
  const emoji = typeof d.emoji === 'string' && d.emoji ? d.emoji : undefined;
  const label = typeof d.label === 'string' && d.label ? `· ${d.label}` : undefined;
  return [emoji, tool ?? 'Tool', label].filter(Boolean).join(' ');
}

/** hermes.tool.progress 自定义事件的字段容错提取，拼成状态行文案 */
function toolLabel(d: Record<string, unknown>): string {
  const n = toolName(d);
  return n === 'Tool' ? 'Running Tool…' : `Running Tool: ${n}…`;
}

/** 详情文本截断上限（防止巨型入参/结果撑爆 localStorage 与渲染） */
const STEP_CLIP = 2000;

function clip(s: string): string {
  return s.length > STEP_CLIP ? s.slice(0, STEP_CLIP) + '…' : s;
}

/** 任意值转可读文本：string 直接用，其余 JSON 序列化（失败兜底 String），统一截断 */
function stringifyClip(v: unknown): string | undefined {
  if (v === undefined || v === null) return undefined;
  let s: string;
  if (typeof v === 'string') s = v;
  else {
    try {
      s = JSON.stringify(v);
    } catch {
      s = String(v);
    }
  }
  return s ? clip(s) : undefined;
}

/** 从事件对象按候选键列表容错提取第一个非空值 */
function pickStr(d: Record<string, unknown>, keys: string[]): unknown {
  for (const k of keys) {
    const v = d[k];
    if (typeof v === 'string' && v) return v;
    if (v !== undefined && v !== null && typeof v !== 'string') return v;
  }
  return undefined;
}

/** hermes.tool.progress 状态字段容错判定：error|fail → error；done 类 → done；否则 running */
function stepStatus(d: Record<string, unknown>): ToolStepStatus {
  const raw = [d.status, d.state, d.phase].find((v) => typeof v === 'string') as string | undefined;
  if (!raw) return 'running';
  const s = raw.toLowerCase();
  if (/error|fail/.test(s)) return 'error';
  if (/done|complete|finish|success|ok|end/.test(s)) return 'done';
  return 'running';
}

/**
 * 工具时间线合并：与最后一步 key 相同则原位合并（hermes.tool.progress 无调用 id、
 * 无明确 start/end 事件），否则追加；追加前把仍 running 的末步收口为 done。
 * 只比较数组末尾，保证时间有序且同名连续进度视为同一步骤。
 */
function upsertStep(steps: ToolStep[], incoming: ToolStep): ToolStep[] {
  const last = steps[steps.length - 1];
  if (last && last.key === incoming.key) {
    const merged: ToolStep = { ...last };
    if (incoming.status !== 'running') {
      merged.status = incoming.status;
      merged.endedAt = incoming.endedAt ?? Date.now();
    }
    if (incoming.args !== undefined) merged.args = incoming.args;
    if (incoming.result !== undefined) merged.result = incoming.result;
    if (incoming.detail !== undefined) merged.detail = incoming.detail;
    return [...steps.slice(0, -1), merged];
  }
  const closed =
    last && last.status === 'running'
      ? [...steps.slice(0, -1), { ...last, status: 'done' as const, endedAt: Date.now() }]
      : steps;
  return [...closed, incoming];
}

/** 把 running 中的步骤统一收口（流结束时 done / 出错时 error） */
function closeRunning(steps: ToolStep[], status: 'done' | 'error'): ToolStep[] {
  const now = Date.now();
  return steps.map((s) =>
    s.status === 'running' ? { ...s, status, endedAt: s.endedAt ?? now } : s
  );
}

/** 消息时间显示：当天只显时分，跨天带日期（YYYY-MM-DD HH:mm） */
function fmtChatTime(at: number): string {
  const d = new Date(at);
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  if (d.toDateString() === new Date().toDateString()) return hm;
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${hm}`;
}

/** 会话标题显示宽度估算：CJK/全角字符占 2 单元，其它占 1 单元 */
function sessionLabelUnits(label: string): number {
  let units = 0;
  for (const ch of label) units += (ch.codePointAt(0) ?? 0) >= 0x2e80 ? 2 : 1;
  return units;
}

/** 过长会话标题按显示宽度截断并追加省略号，避免会话列出现横向滚动条 */
function truncateSessionLabel(label: string, maxUnits = 30): string {
  if (sessionLabelUnits(label) <= maxUnits) return label;
  let units = 0;
  let out = '';
  for (const ch of label) {
    const w = (ch.codePointAt(0) ?? 0) >= 0x2e80 ? 2 : 1;
    if (units + w > maxUnits - 2) break;
    units += w;
    out += ch;
  }
  return `${out.trimEnd()}…`;
}

/** `/` 补全过滤：按 name / description 匹配（大小写不敏感），返回全部匹配项不截断 */
function filterSlashSkills(skills: HermesSkill[], query: string): HermesSkill[] {
  const q = query.trim().toLowerCase();
  return q
    ? skills.filter((s) => s.name.toLowerCase().includes(q) || s.description.toLowerCase().includes(q))
    : skills;
}

/** 一次后台流式运行的完整记录（runsRef 注册表的一项） */
interface ChatRun {
  /** 注册表键：sessionId；新会话未关联服务端前为 `tmp:<bubbleId>` 临时键 */
  key: string;
  /** 服务端会话 ID，onSessionId 到达后回填并重映射 key */
  sessionId: string | null;
  userBubble: ChatBubble;
  /** 流式期间持续累积的 AI 气泡快照（content/reasoning/tools/tool/error） */
  aiBubble: ChatBubble;
  controller: AbortController;
  running: boolean;
  /** 等待态起点时间戳（null=正文已到，非等待态） */
  thinkStart: number | null;
  thinkTool: string;
}

/**
 * 切回会话时合并 run 记录与服务端历史：
 * - 运行中：追加本地气泡并保留 run（流式回调继续定点 patch 视图）
 * - 已完成且服务端已含该轮：服务端版本为准，丢弃 run
 * - 已完成但 transcript 写入延迟：先展示本地完整轮次并消费 run，下次切换 refetch 自然对齐
 */
function reconcileRun(
  bubbles: ChatBubble[],
  run: ChatRun | null,
  sessionId: string,
  registry: Map<string, ChatRun>,
  bump: () => void
): ChatBubble[] {
  if (!run) return bubbles;
  const userIdx = bubbles.findIndex(
    (b) => b.role === 'user' && b.content.trim() === run.userBubble.content.trim()
  );
  if (run.running) {
    // user 气泡已被 hermes 写入 transcript 时只追加 AI 气泡，避免重复
    return userIdx >= 0 ? [...bubbles, run.aiBubble] : [...bubbles, run.userBubble, run.aiBubble];
  }
  registry.delete(sessionId);
  bump();
  return userIdx >= 0 ? bubbles : [...bubbles, run.userBubble, run.aiBubble];
}

/** 工具调用时间线：Platinum 凹陷白格；每步 12px 状态灯 + 名称 + 状态/耗时，详情可展开 */
function ToolTimeline({ steps, live }: { steps: ToolStep[]; live: boolean }) {
  const running = steps.some((s) => s.status === 'running');
  return (
    <details className="wd-chat-disclosure wd-chat-tools-block">
      <summary>Tool Calls · {steps.length}{running && live ? ' · Running' : ''}</summary>
      <div className="wd-chat-tools">
        <div className="wd-chat-tools-list">
          {steps.map((s, i) => {
            const dur =
              s.status !== 'running' && s.endedAt
                ? `${Math.max(1, Math.round((s.endedAt - s.startedAt) / 100) / 10)}s`
                : undefined;
            return (
              <div key={`${s.key}-${i}`} className={`wd-chat-tools-step ${s.status}${i === steps.length - 1 ? ' last' : ''}`}>
                <span className="wd-chat-tools-mark" aria-hidden="true" />
                <span className="wd-chat-tools-step-name">{s.name}</span>
                <span className="wd-chat-tools-step-state">
                  {s.status === 'running' ? 'Running…' : s.status === 'error' ? 'Error' : dur ?? 'Done'}
                </span>
              </div>
            );
          })}
          {steps.map((s, i) =>
            s.args || s.result || s.detail ? (
              <details key={`${s.key}-${i}-details`} className="wd-chat-disclosure wd-chat-tools-detail">
                <summary>Details</summary>
                {s.args && (
                  <>
                    <div className="wd-chat-tools-detail-label">Arguments</div>
                    <pre>{s.args}</pre>
                  </>
                )}
                {s.result && (
                  <>
                    <div className="wd-chat-tools-detail-label">Result</div>
                    <pre>{s.result}</pre>
                  </>
                )}
                {s.detail && (
                  <>
                    <div className="wd-chat-tools-detail-label">Event</div>
                    <pre>{s.detail}</pre>
                  </>
                )}
              </details>
            ) : null
          )}
        </div>
      </div>
    </details>
  );
}

/** 用量卡片三态：loading / error（含未配置降级）/ ok */
interface UsageCard<T> {
  status: 'loading' | 'ok' | 'error';
  data?: T;
  error?: string;
  disabled?: boolean;
}

/** 用量卡片通用状态行（loading / error 态；ok 态返回 null 由各卡片自渲染） */
function UsageState({ state }: { state: UsageCard<unknown> }) {
  if (state.status === 'loading') return <div className="wd-usage-state">Loading…</div>;
  if (state.status === 'error') {
    return <div className="wd-usage-state err">{state.disabled ? 'Not configured' : state.error}</div>;
  }
  return null;
}

/** DeepSeek 余额卡片内容（ok 态）：状态灯 + 多币种余额（总/赠金/充值） */
function UsageDeepseekCard({ state }: { state: UsageCard<DeepseekBalance> }) {
  // 非 ok 态交给 UsageState 渲染（loading / error / 未配置）；ok 态才渲染余额
  if (state.status !== 'ok') return <UsageState state={state} />;
  const d = state.data;
  if (!d) return null;
  return (
    <>
      <div className={`wd-usage-avail ${d.is_available ? 'ok' : 'bad'}`}>
        {d.is_available ? 'Available' : 'Insufficient balance'}
      </div>
      {(d.balance_infos ?? []).map((b) => (
        <div key={b.currency} className="wd-usage-balance">
          <div className="wd-usage-balance-line">
            <span className="wd-usage-currency">{b.currency}</span>
            <span className="wd-usage-total">{b.total_balance}</span>
          </div>
          <div className="wd-usage-sub">
            Granted {b.granted_balance} · Topped up {b.topped_up_balance}
          </div>
        </div>
      ))}
    </>
  );
}

/** BigModel 余额卡片内容（ok 态）：可用余额大字 + 余额/充赠/累计消费明细 */
function UsageBigmodelCard({ state }: { state: UsageCard<BigmodelBalance> }) {
  if (state.status !== 'ok') return <UsageState state={state} />;
  const b = state.data;
  if (b && b.success === false) return <div className="wd-usage-state err">{b.msg || 'Upstream error'}</div>;
  const a = b?.data;
  if (!a) return <div className="wd-usage-state">No balance data</div>;
  const fmt = (n?: number | null) => (typeof n === 'number' ? n.toFixed(2) : '—');
  return (
    <>
      <div className="wd-usage-balance">
        <div className="wd-usage-balance-line">
          <span className="wd-usage-currency">CNY</span>
          <span className="wd-usage-total">{fmt(a.availableBalance ?? a.balance)}</span>
        </div>
        <div className="wd-usage-sub">Available · Balance {fmt(a.balance)}</div>
      </div>
      <div className="wd-usage-sub">
        Recharged {fmt(a.rechargeAmount)} · Granted {fmt(a.giveAmount)} · Spent {fmt(a.totalSpendAmount)}
      </div>
      {typeof a.frozenBalance === 'number' && a.frozenBalance > 0 && (
        <div className="wd-usage-sub">Frozen {fmt(a.frozenBalance)}</div>
      )}
    </>
  );
}

/**
 * 聊天应用：经后端 /api/chat/* 代理调用 Hermes。UI 结构 1:1 移植 demo/platinum-ui/chat.html
 * （原生按钮/列表/折叠区/输入域 + 项目自有 wd-* 样式，主题色字号全部走 Classicy token）；
 * 顶部只保留桌面系统菜单栏，窗口内不再绘制应用菜单条。
 * 发送走 OpenAI 兼容 /api/chat/completions（无状态协议，前端全量重传 messages）；
 * 会话列表/历史以 hermes 服务端 Sessions API 为准，本地不做持久化。
 */
export function ChatApp({ onLogout }: { onLogout?: () => void }) {
  const [state, setState] = useState<'loading' | 'ready' | 'unavailable'>('loading');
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
      if (s.enabled) {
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

  useEffect(() => {
    loadStatus();
  }, [loadStatus]);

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

  // 自增高输入域：跟 demo 一样按内容长高，超过 120px 后自身滚动（border-box 补 2px）
  useEffect(() => {
    const ta = inputRef.current;
    if (!ta) return;
    ta.style.height = 'auto';
    ta.style.height = `${Math.min(ta.scrollHeight + 2, 120)}px`;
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

  // 就绪后自动拉取一次会话列表
  useEffect(() => {
    if (state === 'ready') void loadSessions();
  }, [state, loadSessions]);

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
    if (state === 'ready') void loadModelOptions();
  }, [state, loadModelOptions]);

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

  /** 菜单入口：打开 Usage 窗口并刷新（条件渲染窗口挂载即自动注册聚焦） */
  const openUsage = useCallback(() => {
    setUsageOpen(true);
    void loadUsage();
  }, [loadUsage]);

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
        menuChildren: [aboutMenuItem],
      },
      editMenu,
      {
        id: 'chat-view',
        title: 'View',
        menuChildren: [{ id: 'chat-m-usage', title: 'Dashboard…', onClickFunc: openUsage }],
      },
    ],
    [aboutMenuItem, editMenu, openUsage]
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
  const tokenStats: Array<{ label: string; value?: number; title: string }> = [
    { label: 'input_tokens', value: currentSession?.inputTokens, title: 'Hermes /api/sessions — cumulative input tokens' },
    { label: 'output_tokens', value: currentSession?.outputTokens, title: 'Hermes /api/sessions — cumulative output tokens' },
    { label: 'prompt_tokens', value: contextTokens, title: 'SSE usage of the latest turn — prompt tokens (current context size)' },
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
                {state === 'loading' ? 'Connecting To Hermes…' : 'Hermes Is Disabled Or Unreachable'}
              </div>
              {state === 'unavailable' && (
                <>
                  <div className="chat-disabled-tip">
                    {detail}
                    <br />
                    Make Sure The Server .env Enables The Chat Proxy (HERMES_ENABLED=true), Then Retry.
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
                {/* Platinum 工具条：侧栏开关 + New/Delete（侧栏隐藏时）+ Model/Thinking 弹出按钮 + 后台运行灯。 */}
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
                      <button className="ghost" type="button" title="New Chat" onClick={newSession}>New</button>
                      <button
                        className="ghost"
                        type="button"
                        disabled={!selectedSession}
                        title={selectedSession ? `Delete “${selectedSession.title || selectedSession.id}”` : 'Select A Session To Delete'}
                        onClick={() => { if (selectedSession) requestDelete(selectedSession); }}
                      >
                        Delete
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
                          {b.at ? <div className="wd-chat-time">{fmtChatTime(b.at)}</div> : null}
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
                            <div className="wd-chat-user-text">{b.content}</div>
                          ) : b.content ? (
                            <MarkdownPreview source={b.content} />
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
                          <>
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
                            <div className="wd-chat-slash-hint">↑↓ Select · Enter Insert · Esc Close</div>
                          </>
                        )}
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
                        className="ghost default"
                        type="button"
                        disabled={!input.trim() || historyLoading}
                        onClick={() => void send()}
                      >
                        Send
                      </button>
                    )}
                  </div>
                </div>

                {/* Platinum 状态栏：15px、纯文本、只显示有值的 token 统计。 */}
                <div className="statusbar" id="chat-status">
                  {tokenStats
                    .filter((s): s is { label: string; value: number; title: string } => s.value !== undefined)
                    .map((s) => (
                      <span key={s.label} className="wd-chat-status-stat" title={s.title}>
                        <span className="wd-chat-status-label">{s.label}</span>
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
          initialSize={[360, 360]}
          initialPosition={['center', 'center']}
          minimumSize={[260, 220]}
          appMenu={appMenu}
          onCloseFunc={() => setUsageOpen(false)}
        >
          <div className="wd-chat-ui wd-usage-ui">
            <div className="wd-usage-toolbar">
              <button className="ghost" type="button" onClick={() => void loadUsage()}>Refresh</button>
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
