import shortcutsIcon from '../../assets/icons/shortcuts.svg?no-inline';

/** 应用 id / 名称 / 图标：入口、窗口与 About 菜单共用，避免多处重复声明漂移 */
export const APP_ID = 'shortcuts';
export const APP_NAME = 'Shortcuts';
/** 应用图标：Platinum 规范自绘（白卡 + 绿色命令提示符 + 绿色运行三角），见 web/assets/icons/shortcuts.svg */
export const ICON = shortcutsIcon;

/* ---------- 数据模型：阶段 1 使用本地 mock；阶段 3 改为 API 返回的形状 ---------- */

export type ShortcutMode = 'foreground' | 'background';
export type InterpreterId = 'bash' | 'python' | 'node' | 'powershell';
export type RunStatus = 'running' | 'succeeded' | 'failed' | 'stopped' | 'interrupted' | 'lost';
export type FilterKey = 'all' | 'running' | 'failed' | 'background' | 'foreground';
export type SortKey = 'recent' | 'name' | 'newest';
export type ShortcutViewMode = 'cards' | 'list';

export interface Shortcut {
  id: string;
  name: string;
  scriptPath: string;
  background: boolean;
  /** 解释器展示名（Bash / Python 3 / Node.js / PowerShell） */
  interpreter: string;
  createdAt: number;
  updatedAt: number;
}

export interface RunRecord {
  id: string;
  shortcutId: string;
  mode: ShortcutMode;
  status: RunStatus;
  exitCode: number | null;
  startedAt: number;
  endedAt: number | null;
  /** 输出超过单次日志上限时为 true；UI 显示截断提示 */
  truncated?: boolean;
}

/** 卡片 / 日志面板使用的视图模型：runs 按开始时间新到旧排序 */
export interface ShortcutView extends Shortcut {
  runs: RunRecord[];
  activeRun: RunRecord | null;
  latestRun: RunRecord | null;
  lastActivityAt: number;
}

/* ---------- 常量与展示文案 ---------- */

export const MAX_NAME_LENGTH = 64;
export const MAX_PATH_LENGTH = 1024;
export const SIDE_WIDTH = { min: 140, max: 280, initial: 184 } as const;
export const LOG_HEIGHT = { min: 140, max: 420, initial: 260 } as const;

export const INTERPRETER_LABEL: Record<InterpreterId, string> = {
  bash: 'Bash',
  python: 'Python 3',
  node: 'Node.js',
  powershell: 'PowerShell',
};

export const RUN_STATUS_LABEL: Record<RunStatus, string> = {
  running: 'Running',
  succeeded: 'Succeeded',
  failed: 'Failed',
  stopped: 'Stopped',
  interrupted: 'Interrupted',
  lost: 'Lost',
};

export const FILTER_LABEL: Record<FilterKey, string> = {
  all: 'All Shortcuts',
  running: 'Running',
  failed: 'Failed',
  background: 'Background',
  foreground: 'Foreground',
};

export const SORT_LABEL: Record<SortKey, string> = {
  recent: 'Recently Used',
  name: 'Name A–Z',
  newest: 'Newest First',
};

export const SORT_HINT: Record<SortKey, string> = {
  recent: 'Recently used first',
  name: 'Sorted by name',
  newest: 'Newest first',
};

export type StatusTone = 'ok' | 'bad' | 'warn' | 'muted' | 'active';

export function statusTone(status: RunStatus): StatusTone {
  switch (status) {
    case 'running':
      return 'active';
    case 'succeeded':
      return 'ok';
    case 'failed':
    case 'lost':
      return 'bad';
    case 'interrupted':
      return 'warn';
    default:
      return 'muted';
  }
}

/* ---------- 路径 / 解释器辅助（阶段 3 会由服务端权威校验） ---------- */

const EXT_INTERPRETER: Array<[string, InterpreterId]> = [
  ['.sh', 'bash'],
  ['.bash', 'bash'],
  ['.py', 'python'],
  ['.js', 'node'],
  ['.mjs', 'node'],
  ['.cjs', 'node'],
  ['.ps1', 'powershell'],
];

export function detectInterpreter(scriptPath: string): InterpreterId | null {
  const lower = scriptPath.trim().toLowerCase();
  return EXT_INTERPRETER.find(([ext]) => lower.endsWith(ext))?.[1] ?? null;
}

/** 静态 demo 使用 POSIX 风格路径；真实路径解析以后端为准 */
export function basename(scriptPath: string): string {
  const parts = scriptPath.replace(/\/+$/, '').split('/');
  return parts[parts.length - 1] || scriptPath;
}

export function dirname(scriptPath: string): string | null {
  const trimmed = scriptPath.replace(/\/+$/, '');
  const idx = trimmed.lastIndexOf('/');
  if (idx <= 0) return idx === 0 ? '/' : null;
  return trimmed.slice(0, idx);
}

/* ---------- 时间 / 运行展示 ---------- */

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/** 只到分钟的时钟，如 14:02 */
export function formatClock(ms: number): string {
  const d = new Date(ms);
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

/** 历史行 / 详情用，如 Dec 19 · 14:02 */
export function formatStamp(ms: number): string {
  const d = new Date(ms);
  return `${MONTHS[d.getMonth()]} ${d.getDate()} · ${formatClock(ms)}`;
}

export function formatDuration(startedAt: number, endedAt: number | null): string {
  if (endedAt == null || endedAt < startedAt) return '—';
  const total = Math.max(0, Math.round((endedAt - startedAt) / 1000));
  if (total < 60) return `${total}s`;
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}m ${pad2(s)}s`;
}

/** 卡片状态行：空闲、运行中、成功/失败加时间，避免把整句日志塞进卡片 */
export function runStatusText(run: RunRecord | null): string {
  if (!run) return 'Idle';
  if (run.status === 'running') return RUN_STATUS_LABEL.running;
  const time = run.endedAt != null ? formatClock(run.endedAt) : '';
  const suffix = run.exitCode != null && run.status === 'failed' ? ` (exit ${run.exitCode})` : '';
  return `${RUN_STATUS_LABEL[run.status]}${suffix}${time ? ` ${time}` : ''}`;
}
