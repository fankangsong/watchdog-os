/**
 * 零依赖 cron 表达式解析与 next-run 计算（Schedule 应用）。
 * 支持 5 段用户 crontab 表达式与常用 @ 宏；日/周字段遵循 Vixie cron 语义。
 */
'use strict';

export type CronFieldName = 'expression' | 'minute' | 'hour' | 'dayOfMonth' | 'month' | 'dayOfWeek';

export interface ParsedCron {
  /** 原始（trim 后）表达式 */
  source: string;
  isReboot: boolean;
  minute: Set<number>;
  hour: Set<number>;
  dayOfMonth: Set<number>;
  month: Set<number>;
  dayOfWeek: Set<number>;
  /** 日/周字段是否以 `*` 开头（Vixie: 任一为 * 则两者 AND，否则 OR） */
  domStar: boolean;
  dowStar: boolean;
}

export type CronParseResult =
  | { ok: true; parsed: ParsedCron }
  | { ok: false; field: CronFieldName; error: string };

export interface CronValidation {
  valid: boolean;
  error?: string;
  field?: CronFieldName;
}

const MONTH_NAMES: Record<string, number> = {
  JAN: 1, FEB: 2, MAR: 3, APR: 4, MAY: 5, JUN: 6,
  JUL: 7, AUG: 8, SEP: 9, OCT: 10, NOV: 11, DEC: 12,
};

const DOW_NAMES: Record<string, number> = {
  SUN: 0, MON: 1, TUE: 2, WED: 3, THU: 4, FRI: 5, SAT: 6,
};

const MACROS: Record<string, string> = {
  '@yearly': '0 0 1 1 *',
  '@annually': '0 0 1 1 *',
  '@monthly': '0 0 1 * *',
  '@weekly': '0 0 * * 0',
  '@daily': '0 0 * * *',
  '@midnight': '0 0 * * *',
  '@hourly': '0 * * * *',
};

interface FieldSpec {
  name: CronFieldName;
  label: string;
  min: number;
  max: number;
  names?: Record<string, number>;
  /** 解析结果统一映射（如 DOW 7 -> 0）；在写入集合前调用 */
  map?: (n: number) => number;
}

function fail(field: CronFieldName, error: string): CronParseResult {
  return { ok: false, field, error };
}

function parseValue(spec: FieldSpec, raw: string): number | null {
  const s = raw.trim();
  if (!s) return null;
  if (/^\d+$/.test(s)) {
    const n = Number(s);
    if (!Number.isSafeInteger(n)) return null;
    return n;
  }
  if (spec.names) {
    const key = s.toUpperCase();
    if (Object.prototype.hasOwnProperty.call(spec.names, key)) return spec.names[key];
  }
  return null;
}

function parseField(raw: string, spec: FieldSpec): { values: Set<number> } | { error: string } {
  const field = raw.trim();
  if (!field) return { error: `${spec.label} field is empty` };
  const values = new Set<number>();
  const items = field.split(',');
  for (const item of items) {
    if (!item) return { error: `${spec.label} contains an empty list item` };
    const slash = item.indexOf('/');
    if (slash !== -1 && item.indexOf('/', slash + 1) !== -1) {
      return { error: `${spec.label} has more than one step separator` };
    }
    const base = slash === -1 ? item : item.slice(0, slash);
    let step = 1;
    if (slash !== -1) {
      const stepRaw = item.slice(slash + 1).trim();
      if (!/^\d+$/.test(stepRaw)) return { error: `${spec.label} step must be a positive integer` };
      step = Number(stepRaw);
      if (!Number.isSafeInteger(step) || step < 1) {
        return { error: `${spec.label} step must be a positive integer` };
      }
    }
    let from: number;
    let to: number;
    if (base === '*') {
      from = spec.min;
      to = spec.max;
    } else {
      const dash = base.indexOf('-');
      if (dash !== -1) {
        if (base.indexOf('-', dash + 1) !== -1) return { error: `${spec.label} range is invalid` };
        const a = parseValue(spec, base.slice(0, dash));
        const b = parseValue(spec, base.slice(dash + 1));
        if (a === null || b === null) return { error: `${spec.label} value is invalid` };
        if (a < spec.min || a > spec.max || b < spec.min || b > spec.max) {
          return { error: `${spec.label} must be ${spec.min}-${spec.max}` };
        }
        if (a > b) return { error: `${spec.label} range start must not exceed end` };
        from = a;
        to = b;
      } else {
        const v = parseValue(spec, base);
        if (v === null) return { error: `${spec.label} value is invalid` };
        if (v < spec.min || v > spec.max) {
          return { error: `${spec.label} must be ${spec.min}-${spec.max}` };
        }
        if (slash !== -1) {
          // 单值 + step（如 5/15）不是标准写法，明确拒绝以免语义含糊
          if (raw.includes('/')) {
            return { error: `${spec.label} step requires * or a range` };
          }
        }
        from = v;
        to = v;
      }
    }
    for (let v = from; v <= to; v += step) {
      values.add(spec.map ? spec.map(v) : v);
    }
  }
  if (values.size === 0) return { error: `${spec.label} has no valid values` };
  return { values };
}

function fieldSpecs(): FieldSpec[] {
  return [
    { name: 'minute', label: 'Minute', min: 0, max: 59 },
    { name: 'hour', label: 'Hour', min: 0, max: 23 },
    { name: 'dayOfMonth', label: 'Day of month', min: 1, max: 31 },
    { name: 'month', label: 'Month', min: 1, max: 12, names: MONTH_NAMES },
    { name: 'dayOfWeek', label: 'Day of week', min: 0, max: 7, names: DOW_NAMES, map: (n) => (n === 7 ? 0 : n) },
  ];
}

/** 解析表达式；失败返回出错字段与英文原因（前端直接展示） */
export function parseCron(expression: string): CronParseResult {
  if (typeof expression !== 'string') return fail('expression', 'Expression must be a string');
  const source = expression.trim();
  if (!source) return fail('expression', 'Expression is required');
  if (source.length > 256) return fail('expression', 'Expression is too long');
  if (/[\x00-\x1f\x7f]/.test(source)) return fail('expression', 'Expression contains control characters');

  let expanded = source;
  let isReboot = false;
  if (source.startsWith('@')) {
    const key = source.toLowerCase();
    if (key === '@reboot') {
      isReboot = true;
    } else if (Object.prototype.hasOwnProperty.call(MACROS, key)) {
      expanded = MACROS[key];
    } else {
      return fail('expression', `Unsupported macro: ${source}`);
    }
  }

  if (isReboot) {
    return {
      ok: true,
      parsed: {
        source,
        isReboot: true,
        minute: new Set(),
        hour: new Set(),
        dayOfMonth: new Set(),
        month: new Set(),
        dayOfWeek: new Set(),
        domStar: true,
        dowStar: true,
      },
    };
  }

  const tokens = expanded.split(/\s+/).filter(Boolean);
  if (tokens.length !== 5) {
    return fail('expression', tokens.length < 5 ? 'Expression must have 5 fields' : 'Expression must have 5 fields (seconds are not supported)');
  }
  const specs = fieldSpecs();
  const sets: Set<number>[] = [];
  for (let i = 0; i < 5; i++) {
    const r = parseField(tokens[i], specs[i]);
    if ('error' in r) return fail(specs[i].name, r.error);
    sets.push(r.values);
  }
  return {
    ok: true,
    parsed: {
      source,
      isReboot: false,
      minute: sets[0],
      hour: sets[1],
      dayOfMonth: sets[2],
      month: sets[3],
      dayOfWeek: sets[4],
      domStar: tokens[2].startsWith('*'),
      dowStar: tokens[4].startsWith('*'),
    },
  };
}

/** 仅校验并返回可读结果（不抛异常） */
export function validateCronExpression(expression: string): CronValidation {
  const r = parseCron(expression);
  if (r.ok) return { valid: true };
  return { valid: false, error: r.error, field: r.field };
}

function dayMatches(p: ParsedCron, dom: number, dow: number): boolean {
  const dOk = p.dayOfMonth.has(dom);
  const wOk = p.dayOfWeek.has(dow);
  return p.domStar || p.dowStar ? dOk && wOk : dOk || wOk;
}

function startOfNextMinute(fromMs: number): Date {
  const d = new Date(fromMs);
  d.setSeconds(0, 0);
  d.setMinutes(d.getMinutes() + 1);
  return d;
}

/** 从给定时刻之后计算最多 count 次执行时间（ISO 字符串，服务器本地时区语义） */
export function computeNextRuns(parsed: ParsedCron, fromMs: number, count = 3): string[] {
  if (parsed.isReboot || count <= 0) return [];
  const out: string[] = [];
  const limitMs = fromMs + 5 * 366 * 24 * 60 * 60 * 1000;
  let d = startOfNextMinute(fromMs);
  // 防止极端表达式在本地时间反复回拨时无法收敛
  let guard = 0;
  while (d.getTime() <= limitMs && out.length < count && guard < 8_000_000) {
    guard++;
    const now = d.getTime();
    const month = d.getMonth() + 1;
    if (!parsed.month.has(month)) {
      let next = new Date(d.getFullYear(), d.getMonth() + 1, 1, 0, 0, 0, 0).getTime();
      if (next <= now) next = now + 24 * 60 * 60 * 1000;
      d = new Date(next);
      continue;
    }
    if (!dayMatches(parsed, d.getDate(), d.getDay())) {
      let next = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, 0, 0, 0, 0).getTime();
      if (next <= now) next = now + 60 * 60 * 1000;
      d = new Date(next);
      continue;
    }
    if (!parsed.hour.has(d.getHours())) {
      let next = new Date(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours() + 1, 0, 0, 0).getTime();
      if (next <= now) next = now + 60_000;
      d = new Date(next);
      continue;
    }
    if (!parsed.minute.has(d.getMinutes())) {
      d = new Date(now + 60_000);
      continue;
    }
    out.push(d.toISOString());
    d = new Date(now + 60_000);
  }
  return out;
}

/** 解析并计算接下来 count 次执行时间；表达式非法或 @reboot 返回空数组 */
export function nextRuns(expression: string, fromMs = Date.now(), count = 3): string[] {
  const r = parseCron(expression);
  if (!r.ok) return [];
  return computeNextRuns(r.parsed, fromMs, count);
}
