import scheduleIcon from '../../assets/icons/schedule.svg?no-inline';
import { withCjkFallback } from '../../utils/fontStacks';

/** 等宽字体栈：主窗口与表单对话框共用（优先系统等宽，主题 --mono-font 兜底，并补中文回落） */
export const MONO_FONT_STACK = withCjkFallback('Consolas, var(--pt-mono-font)');

/** 应用 id / 名称 / 图标：入口、窗口与 About 菜单共用 */
export const APP_ID = 'schedule';
export const APP_NAME = 'Schedule Task';
export const MAIN_WIN_ID = 'schedule-main';
export const ICON = scheduleIcon;

export type FilterKey = 'all' | 'enabled' | 'disabled';

export const FILTER_LABEL: Record<FilterKey, string> = {
  all: 'All',
  enabled: 'Enabled',
  disabled: 'Disabled',
};

export type SchedulePresetId =
  | 'every-minute'
  | 'every-n-minutes'
  | 'hourly'
  | 'daily'
  | 'weekly'
  | 'monthly'
  | 'custom';

export const PRESET_LABEL: Record<SchedulePresetId, string> = {
  'every-minute': 'Every Minute',
  'every-n-minutes': 'Every N Minutes',
  hourly: 'Hourly',
  daily: 'Daily',
  weekly: 'Weekly',
  monthly: 'Monthly',
  custom: 'Custom',
};

export const PRESET_ORDER: SchedulePresetId[] = [
  'every-minute',
  'every-n-minutes',
  'hourly',
  'daily',
  'weekly',
  'monthly',
  'custom',
];

export interface PresetFields {
  minute: number;
  hour: number;
  step: number;
  dayOfMonth: number;
  dayOfWeek: number;
}

export const DEFAULT_PRESET_FIELDS: PresetFields = {
  minute: 0,
  hour: 2,
  step: 15,
  dayOfMonth: 1,
  dayOfWeek: 1,
};

export const WEEKDAY_OPTIONS: Array<{ value: number; label: string }> = [
  { value: 0, label: 'Sunday' },
  { value: 1, label: 'Monday' },
  { value: 2, label: 'Tuesday' },
  { value: 3, label: 'Wednesday' },
  { value: 4, label: 'Thursday' },
  { value: 5, label: 'Friday' },
  { value: 6, label: 'Saturday' },
];

function clampInt(value: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.round(value)));
}

export function clampPresetFields(fields: PresetFields): PresetFields {
  return {
    minute: clampInt(fields.minute, 0, 59, DEFAULT_PRESET_FIELDS.minute),
    hour: clampInt(fields.hour, 0, 23, DEFAULT_PRESET_FIELDS.hour),
    step: clampInt(fields.step, 1, 59, DEFAULT_PRESET_FIELDS.step),
    dayOfMonth: clampInt(fields.dayOfMonth, 1, 31, DEFAULT_PRESET_FIELDS.dayOfMonth),
    dayOfWeek: clampInt(fields.dayOfWeek, 0, 6, DEFAULT_PRESET_FIELDS.dayOfWeek),
  };
}

export function buildPresetExpression(preset: SchedulePresetId, rawFields: PresetFields): string {
  const f = clampPresetFields(rawFields);
  switch (preset) {
    case 'every-minute':
      return '* * * * *';
    case 'every-n-minutes':
      return `*/${f.step} * * * *`;
    case 'hourly':
      return `${f.minute} * * * *`;
    case 'daily':
      return `${f.minute} ${f.hour} * * *`;
    case 'weekly':
      return `${f.minute} ${f.hour} * * ${f.dayOfWeek}`;
    case 'monthly':
      return `${f.minute} ${f.hour} ${f.dayOfMonth} * *`;
    case 'custom':
    default:
      return '';
  }
}

function intToken(token: string | undefined): number | null {
  if (token === undefined || !/^\d+$/.test(token)) return null;
  const n = Number(token);
  return Number.isSafeInteger(n) ? n : null;
}

/** 从表达式识别常用预设；识别不了返回 custom（并保留原表达式） */
export function detectPreset(expression: string): { preset: SchedulePresetId; fields: PresetFields } {
  const fields: PresetFields = { ...DEFAULT_PRESET_FIELDS };
  const source = expression.trim();
  const tokens = source.split(/\s+/);
  if (tokens.length !== 5) return { preset: 'custom', fields };
  const [mi, ho, dom, mon, dow] = tokens;

  if (mi === '*' && ho === '*' && dom === '*' && mon === '*' && dow === '*') {
    return { preset: 'every-minute', fields };
  }
  const stepMatch = /^\*\/(\d+)$/.exec(mi);
  if (stepMatch && ho === '*' && dom === '*' && mon === '*' && dow === '*') {
    const step = Number(stepMatch[1]);
    if (step >= 1 && step <= 59) return { preset: 'every-n-minutes', fields: { ...fields, step } };
  }
  const m = intToken(mi);
  if (m !== null && m <= 59 && ho === '*' && dom === '*' && mon === '*' && dow === '*') {
    return { preset: 'hourly', fields: { ...fields, minute: m } };
  }
  const h = intToken(ho);
  if (m !== null && m <= 59 && h !== null && h <= 23 && dom === '*' && mon === '*' && dow === '*') {
    return { preset: 'daily', fields: { ...fields, minute: m, hour: h } };
  }
  const w = intToken(dow);
  if (m !== null && m <= 59 && h !== null && h <= 23 && dom === '*' && mon === '*' && w !== null && w <= 7) {
    return { preset: 'weekly', fields: { ...fields, minute: m, hour: h, dayOfWeek: w === 7 ? 0 : w } };
  }
  const d = intToken(dom);
  if (m !== null && m <= 59 && h !== null && h <= 23 && d !== null && d >= 1 && d <= 31 && mon === '*' && dow === '*') {
    return { preset: 'monthly', fields: { ...fields, minute: m, hour: h, dayOfMonth: d } };
  }
  return { preset: 'custom', fields };
}

/** 与服务端 buildScriptCommand 同样的预览规则（最终以服务端结果为准） */
export function posixQuote(value: string): string {
  return `'${String(value).replace(/'/g, `'\\''`)}'`;
}

export function buildScriptPreview(scriptPath: string, scriptArgs: string): string {
  const p = scriptPath.trim();
  if (!p) return '';
  const args = scriptArgs.trim();
  return args ? `${posixQuote(p)} ${args}` : posixQuote(p);
}

function isScriptPath(path: string): boolean {
  return path.startsWith('/') || path === '~' || path.startsWith('~/');
}

/** 解析单引号 POSIX 路径（与服务端 buildScriptCommand 生成格式对应） */
function parseSingleQuotedPath(input: string): { path: string; rest: string } | null {
  if (!input.startsWith("'")) return null;
  let out = '';
  let i = 1;
  while (i < input.length) {
    if (input[i] === "'") {
      if (input.startsWith("'\\''", i)) {
        out += "'";
        i += 4;
        continue;
      }
      return { path: out, rest: input.slice(i + 1).trim() };
    }
    out += input[i];
    i += 1;
  }
  return null;
}

/**
 * 从已有 crontab 命令中还原 Script 模式字段：
 * 支持服务端生成的单引号路径 + 参数，以及未加引号的绝对路径 / ~/ 路径；
 * 其他 shell 命令返回 null（编辑时默认仍选中 Script，并提示可切换到 Command）。
 */
export function extractScriptCommand(
  command?: string
): { scriptPath: string; scriptArgs: string } | null {
  const trimmed = (command || '').trim();
  if (!trimmed) return null;
  const quoted = parseSingleQuotedPath(trimmed);
  if (quoted) {
    return isScriptPath(quoted.path) ? { scriptPath: quoted.path, scriptArgs: quoted.rest } : null;
  }
  const m = /^(\S+)(?:\s+(.*))?$/.exec(trimmed);
  if (!m) return null;
  return isScriptPath(m[1]) ? { scriptPath: m[1], scriptArgs: (m[2] || '').trim() } : null;
}

export function formatScheduleTime(iso: string, timeZone: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const opts: Intl.DateTimeFormatOptions = {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  };
  try {
    return new Intl.DateTimeFormat('en-US', { ...opts, timeZone }).format(d);
  } catch {
    try {
      return new Intl.DateTimeFormat('en-US', opts).format(d);
    } catch {
      return iso;
    }
  }
}

export function isRebootExpression(expression: string): boolean {
  return expression.trim().toLowerCase() === '@reboot';
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function singleInt(token: string, min: number, max: number): number | null {
  if (!/^\d+$/.test(token)) return null;
  const n = Number(token);
  return n >= min && n <= max ? n : null;
}

const CRON_DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** 常见 cron 表达式的人类可读描述（英文，与 UI 语言一致）；复杂表达式返回 null 不展示 */
export function describeCronExpression(expression: string): string | null {
  const source = expression.trim();
  if (!source) return null;
  const lower = source.toLowerCase();
  const macros: Record<string, string> = {
    '@reboot': 'At system reboot',
    '@yearly': 'Yearly on Jan 1 at 00:00',
    '@annually': 'Yearly on Jan 1 at 00:00',
    '@monthly': 'Monthly on day 1 at 00:00',
    '@weekly': 'Weekly on Sunday at 00:00',
    '@daily': 'Daily at 00:00',
    '@midnight': 'Daily at 00:00',
    '@hourly': 'Every hour at :00',
  };
  if (macros[lower]) return macros[lower];

  const tokens = source.split(/\s+/);
  if (tokens.length !== 5) return null;
  const [mi, ho, dom, mon, dow] = tokens;
  const m = singleInt(mi, 0, 59);

  if (mi === '*' && ho === '*' && dom === '*' && mon === '*' && dow === '*') return 'Every minute';
  const step = /^\*\/(\d+)$/.exec(mi);
  if (step && ho === '*' && dom === '*' && mon === '*' && dow === '*') {
    return `Every ${step[1]} minutes`;
  }
  if (m !== null && ho === '*' && dom === '*' && mon === '*' && dow === '*') {
    return `Every hour at :${pad2(m)}`;
  }

  const h = singleInt(ho, 0, 23);
  if (m === null || h === null) return null;
  const time = `${pad2(h)}:${pad2(m)}`;

  if (dom === '*' && mon === '*' && dow === '*') return `Daily at ${time}`;
  if (dom === '*' && mon === '*' && dow === '1-5') return `Weekdays at ${time}`;
  if (dom === '*' && mon === '*' && dow === '0,6') return `Weekends at ${time}`;
  const w = singleInt(dow, 0, 7);
  if (dom === '*' && mon === '*' && w !== null) {
    return `${CRON_DAY_NAMES[w === 7 ? 0 : w]}s at ${time}`;
  }
  const d = singleInt(dom, 1, 31);
  if (mon === '*' && dow === '*' && d !== null) {
    return `Monthly on day ${d} at ${time}`;
  }
  return null;
}

export function nextRunText(task: { expression: string; nextRuns: string[] }, timeZone: string): string {
  if (isRebootExpression(task.expression)) return 'At reboot';
  if (!task.nextRuns || task.nextRuns.length === 0) return 'No upcoming run';
  return formatScheduleTime(task.nextRuns[0], timeZone);
}

export function upcomingRunsText(nextRuns: string[], timeZone: string): string[] {
  return nextRuns.map((iso) => formatScheduleTime(iso, timeZone));
}

const SCRIPT_EXT_RE = /\.(sh|bash|zsh|py|pl|rb|php|js|mjs|ts|node)$/i;
const WRAPPER_CMDS = new Set(['cd', 'sudo', 'exec', 'nice', 'time', 'env', 'nohup', 'sh', 'bash', 'echo', 'true', 'false']);

function basenameOfPath(token: string): string {
  const clean = token.replace(/^['"]+|['"]+$/g, '');
  const parts = clean.split('/').filter(Boolean);
  return parts[parts.length - 1] || '';
}

/**
 * 从命令推断导入默认名：优先取真正执行的脚本（处理 `cd X && Y`、`sudo Y`、
 * 前导环境变量赋值），其次取含路径分隔符或脚本扩展名的 token，最后回退序号名。
 */
export function suggestImportName(command: string, index: number): string {
  const fallback = `Imported task ${index + 1}`;
  const trimmed = (command || '').trim();
  if (!trimmed) return fallback;

  const tokens = trimmed.split(/\s+/);
  const firstTok = (tokens[0] || '').replace(/^['"]+|['"]+$/g, '');
  if (WRAPPER_CMDS.has(firstTok)) {
    const chained = /&&\s*(.+)$/.exec(trimmed);
    if (chained) return suggestImportName(chained[1], index);
  }

  const rest = tokens.slice();
  while (rest.length > 1 && /^[A-Za-z_][A-Za-z0-9_]*=/.test(rest[0])) rest.shift();

  for (const tok of rest) {
    const base = basenameOfPath(tok);
    if (base && !WRAPPER_CMDS.has(base.toLowerCase()) && (tok.includes('/') || SCRIPT_EXT_RE.test(base))) {
      return base.slice(0, 64);
    }
  }
  for (const tok of rest) {
    const base = basenameOfPath(tok);
    if (base && !WRAPPER_CMDS.has(base.toLowerCase())) return base.slice(0, 64);
  }
  const first = rest.length ? basenameOfPath(rest[0]) : '';
  return (first || fallback).slice(0, 64);
}

export type FormFieldKey = 'name' | 'expression' | 'command' | 'scriptPath' | 'scriptArgs';

export interface ScheduleFormError {
  message: string;
  field?: string;
  code?: string;
}

/** 服务端错误字段 → 表单字段（cron 子字段统一归到 schedule/expression） */
export function mapScheduleField(field?: string): FormFieldKey | 'general' {
  switch (field) {
    case 'name':
      return 'name';
    case 'expression':
    case 'minute':
    case 'hour':
    case 'dayOfMonth':
    case 'month':
    case 'dayOfWeek':
      return 'expression';
    case 'command':
    case 'mode':
      return 'command';
    case 'scriptPath':
      return 'scriptPath';
    case 'scriptArgs':
      return 'scriptArgs';
    default:
      return 'general';
  }
}
