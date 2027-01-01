import type { HermesSkill } from '../../api';
// ⚠️ 必须用 ?no-inline（仅 ?url 不够）让 Vite 输出独立文件 URL。
// 原因：classicy 桌面图标把图标地址写进 CSS 的
// --classicy-icon-mask: url(...)，而 Vite 内联 SVG 时会把双引号换成单引号，
// 导致 CSS 无引号 url() 非法、自定义属性被浏览器丢弃，遮罩失效。
import chatIcon from '../../assets/icons/chat.svg?no-inline';

export const APP_ID = 'srv-chat.app';
export const APP_NAME = 'Chat';
/** 应用图标：Platinum 规范自绘（蓝紫 + 白双对话气泡，纯黑描边），见 web/assets/icons/chat.svg */
export const ICON = chatIcon;

/** 会话流中的一个气泡（UI 状态模型，发送时才映射回 OpenAI ChatMessage） */
export interface ChatBubble {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  /** 消息时间（ms；本地发送取当下，历史来自服务端字段容错提取，缺省不显示） */
  at?: number;
  /** 推理内容（reasoning_content 增量累积），折叠展示 */
  reasoning?: string;
  /** 本轮推理耗时（ms；仅本地运行可得：首条正文到达时刻距等待起点） */
  reasonMs?: number;
  /** 工具执行进度状态行（流式期间展示，结束清除） */
  tool?: string;
  /** 错误气泡：红字显示 error 信息，不参与下一轮上下文 */
  error?: string;
  /** 本轮工具/中间步骤时间线（按发生顺序），折叠展示 */
  tools?: ToolStep[];
}

export type ToolStepStatus = 'running' | 'done' | 'error';

/** 删除确认 / 错误提示弹窗（对齐 FinderApp 的 FmAlert 结构） */
export interface ChatAlert {
  alertType: 'caution' | 'stop';
  label: string;
  message?: string;
  defaultButtonId?: string | null;
  buttons: Array<{ id: string; label: string; role?: 'default' | 'cancel' | 'normal'; onClick?: () => void }>;
}

/** 时间线中的一步：hermes 工具进度（tool）/ OpenAI 标准调用（call）/ 未知事件（event） */
export interface ToolStep {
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

export function uid(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

/** hermes.tool.progress 事件的工具名容错提取（含 emoji 前缀与 label 命令，如「💻 terminal · date」） */
export function toolName(d: Record<string, unknown>): string {
  const tool = [d.tool, d.name, d.tool_name, d.id].find(
    (v) => typeof v === 'string' && v
  ) as string | undefined;
  const emoji = typeof d.emoji === 'string' && d.emoji ? d.emoji : undefined;
  const label = typeof d.label === 'string' && d.label ? `· ${d.label}` : undefined;
  return [emoji, tool ?? 'Tool', label].filter(Boolean).join(' ');
}

/** hermes.tool.progress 自定义事件的字段容错提取，拼成状态行文案 */
export function toolLabel(d: Record<string, unknown>): string {
  const n = toolName(d);
  return n === 'Tool' ? 'Running Tool…' : `Running Tool: ${n}…`;
}

/** 详情文本截断上限（防止巨型入参/结果撑爆 localStorage 与渲染） */
export const STEP_CLIP = 2000;

export function clip(s: string): string {
  return s.length > STEP_CLIP ? s.slice(0, STEP_CLIP) + '…' : s;
}

/** 任意值转可读文本：string 直接用，其余 JSON 序列化（失败兜底 String），统一截断 */
export function stringifyClip(v: unknown): string | undefined {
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
export function pickStr(d: Record<string, unknown>, keys: string[]): unknown {
  for (const k of keys) {
    const v = d[k];
    if (typeof v === 'string' && v) return v;
    if (v !== undefined && v !== null && typeof v !== 'string') return v;
  }
  return undefined;
}

/** hermes.tool.progress 状态字段容错判定：error|fail → error；done 类 → done；否则 running */
export function stepStatus(d: Record<string, unknown>): ToolStepStatus {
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
export function upsertStep(steps: ToolStep[], incoming: ToolStep): ToolStep[] {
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
export function closeRunning(steps: ToolStep[], status: 'done' | 'error'): ToolStep[] {
  const now = Date.now();
  return steps.map((s) =>
    s.status === 'running' ? { ...s, status, endedAt: s.endedAt ?? now } : s
  );
}

/** 消息时间显示：当天只显时分，跨天带日期（YYYY-MM-DD HH:mm） */
export function fmtChatTime(at: number): string {
  const d = new Date(at);
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  if (d.toDateString() === new Date().toDateString()) return hm;
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${hm}`;
}

/** 取文本第一个非空行（trim 后返回），无内容返回空串；用于 reasoning 折叠态预览 */
export function firstLine(s: string): string {
  for (const line of s.split('\n')) {
    const t = line.trim();
    if (t) return t;
  }
  return '';
}

/** 会话标题显示宽度估算：CJK/全角字符占 2 单元，其它占 1 单元 */
export function sessionLabelUnits(label: string): number {
  let units = 0;
  for (const ch of label) units += (ch.codePointAt(0) ?? 0) >= 0x2e80 ? 2 : 1;
  return units;
}

/** 过长会话标题按显示宽度截断并追加省略号，避免会话列出现横向滚动条 */
export function truncateSessionLabel(label: string, maxUnits = 30): string {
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

/** Hermes Session Authority 允许经 API 直写的会话来源（对齐 session_api_turn.py 白名单） */
const API_WRITABLE_SOURCES = new Set(['api_server', 'bot_room']);

/** 外部平台会话（telegram 等）：历史只读，Hermes 拒绝 API 直写，需 Fork 成 api_server 副本后续聊 */
export function isForeignSourceSession(s: { source?: string } | null | undefined): boolean {
  return !!s?.source && !API_WRITABLE_SOURCES.has(s.source);
}

/** 外部来源展示名（只读提示与确认框文案）；可直写会话返回空串 */
export function sessionSourceLabel(source?: string): string {
  if (!source || API_WRITABLE_SOURCES.has(source)) return '';
  if (source === 'telegram') return 'Telegram';
  return source.charAt(0).toUpperCase() + source.slice(1);
}

/** `/` 补全过滤：按 name / description 匹配（大小写不敏感），返回全部匹配项不截断 */
export function filterSlashSkills(skills: HermesSkill[], query: string): HermesSkill[] {
  const q = query.trim().toLowerCase();
  return q
    ? skills.filter((s) => s.name.toLowerCase().includes(q) || s.description.toLowerCase().includes(q))
    : skills;
}

/** 一次后台流式运行的完整记录（runsRef 注册表的一项） */
export interface ChatRun {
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
}

/**
 * 切回会话时合并 run 记录与服务端历史：
 * - 运行中：追加本地气泡并保留 run（流式回调继续定点 patch 视图）
 * - 已完成且服务端已含该轮：服务端版本为准，丢弃 run
 * - 已完成但 transcript 写入延迟：先展示本地完整轮次并消费 run，下次切换 refetch 自然对齐
 */
export function reconcileRun(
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
