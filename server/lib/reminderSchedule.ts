/**
 * 提醒排期的纯函数计算：时区感知的 cron 下一次触发时间与 IANA 时区校验。
 * 复用 scheduleCron 的 parseCron（不调用其 computeNextRuns，因为后者固定用服务器本地时区）。
 */
'use strict';

import { parseCron, type ParsedCron } from './scheduleCron';

const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
const SEARCH_LIMIT_MS = 5 * 366 * DAY_MS;

const dtfCache = new Map<string, Intl.DateTimeFormat>();

export function isValidTimeZone(timeZone: unknown): timeZone is string {
  if (typeof timeZone !== 'string' || !timeZone.trim() || timeZone.length > 128) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone });
    return true;
  } catch {
    return false;
  }
}

function getFormatter(timeZone: string): Intl.DateTimeFormat {
  let dtf = dtfCache.get(timeZone);
  if (!dtf) {
    dtf = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      hourCycle: 'h23',
    });
    dtfCache.set(timeZone, dtf);
  }
  return dtf;
}

interface WallParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
}

function wallPartsAt(timeZone: string, ms: number): WallParts {
  const parts = getFormatter(timeZone).formatToParts(new Date(ms));
  const out: Record<string, number> = {};
  for (const p of parts) {
    if (p.type === 'year' || p.type === 'month' || p.type === 'day' || p.type === 'hour' || p.type === 'minute') {
      out[p.type] = Number(p.value);
    }
  }
  return { year: out.year, month: out.month, day: out.day, hour: out.hour, minute: out.minute };
}

/** 目标时区在 epoch ms 处相对 UTC 的偏移（ms） */
function tzOffsetMs(timeZone: string, ms: number): number {
  const w = wallPartsAt(timeZone, ms);
  return Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, 0) - Math.floor(ms / 1000) * 1000;
}

/**
 * 把目标时区的墙钟时间（年-月-日 时:分）换算为 epoch ms。
 * 遇到 DST 不存在的时间（春季跳变）返回该时刻之后第一个真实存在的整分钟（自动顺延），
 * 遇到 DST 重复的墙钟时间取第一次出现。
 */
export function zonedWallTimeToUtc(
  timeZone: string,
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number
): number {
  const guessUtc = Date.UTC(year, month - 1, day, hour, minute, 0);
  let candidate = guessUtc - tzOffsetMs(timeZone, guessUtc);
  const off2 = tzOffsetMs(timeZone, candidate);
  const candidate2 = guessUtc - off2;
  const matches = (ms: number): boolean => {
    const w = wallPartsAt(timeZone, ms);
    return (
      w.year === year && w.month === month && w.day === day &&
      w.hour === hour && w.minute === minute
    );
  };
  if (matches(candidate)) return candidate;
  if (matches(candidate2)) return Math.min(candidate, candidate2);
  // DST 春季跳变：目标墙钟不存在，从 candidate2 所在整分钟向后找首个有效墙钟分钟
  let cursor = (Math.floor(Math.min(candidate, candidate2) / MINUTE_MS)) * MINUTE_MS;
  for (let i = 0; i < 240; i++) {
    const w = wallPartsAt(timeZone, cursor);
    // 若回拨到目标日期之前，继续向前
    if (
      w.year < year ||
      (w.year === year && (w.month < month || (w.month === month && w.day < day))) ||
      (w.year === year && w.month === month && w.day === day && (w.hour < hour || (w.hour === hour && w.minute < minute)))
    ) {
      cursor += MINUTE_MS;
      continue;
    }
    return cursor;
  }
  return candidate2;
}

function dayMatches(p: ParsedCron, dom: number, dow: number): boolean {
  const dOk = p.dayOfMonth.has(dom);
  const wOk = p.dayOfWeek.has(dow);
  return p.domStar || p.dowStar ? dOk && wOk : dOk || wOk;
}

const DOW_INDEX: Record<string, number> = {
  Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6,
};

const dowDtfCache = new Map<string, Intl.DateTimeFormat>();
function dowAt(timeZone: string, ms: number): number {
  let dtf = dowDtfCache.get(timeZone);
  if (!dtf) {
    dtf = new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'short' });
    dowDtfCache.set(timeZone, dtf);
  }
  const label = dtf.format(new Date(ms));
  return DOW_INDEX[label] ?? 0;
}

/**
 * 从 fromMs 之后计算 count 个 cron 触发时间（epoch ms，严格大于 fromMs，按指定 IANA 时区解释墙钟）。
 * @reboot、非法表达式、非法时区、count <= 0 均返回 []。
 */
export function nextCronOccurrences(
  expression: string,
  timeZone: string,
  fromMs: number,
  count = 1
): number[] {
  if (!Number.isFinite(fromMs) || !Number.isInteger(count) || count <= 0) return [];
  if (!isValidTimeZone(timeZone)) return [];
  const r = parseCron(expression);
  if (!r.ok || r.parsed.isReboot) return [];
  const p = r.parsed;
  const limitMs = fromMs + SEARCH_LIMIT_MS;
  const out: number[] = [];
  let t = (Math.floor(fromMs / MINUTE_MS) + 1) * MINUTE_MS;
  let guard = 0;
  // 记录上一个已发出的墙钟分钟序号：防止 DST 秋季回拨时同一本地时间（如 01:30）触发两次
  let lastWallMinuteKey = -1;
  const wallKey = (w: WallParts) =>
    (((w.year * 13 + w.month) * 32 + w.day) * 24 + w.hour) * 60 + w.minute;
  while (t <= limitMs && out.length < count && guard < 2_000_000) {
    guard++;
    const w = wallPartsAt(timeZone, t);
    const key = wallKey(w);
    if (!p.month.has(w.month) || !dayMatches(p, w.day, dowAt(timeZone, t))) {
      const nextDay = zonedWallTimeToUtc(timeZone, w.year, w.month, w.day + 1, 0, 0);
      t = nextDay > t ? nextDay : t + DAY_MS;
      continue;
    }
    if (!p.hour.has(w.hour)) {
      // 跳到下一个「本地整点」（不能用 UTC 整点：UTC+5:30 / +5:45 时区会落到 xx:30 永远错过整点）
      const nextHour = zonedWallTimeToUtc(timeZone, w.year, w.month, w.day, w.hour + 1, 0);
      t = nextHour > t ? nextHour : t + MINUTE_MS;
      continue;
    }
    if (!p.minute.has(w.minute)) {
      t += MINUTE_MS;
      continue;
    }
    if (key <= lastWallMinuteKey) {
      t += MINUTE_MS;
      continue;
    }
    lastWallMinuteKey = key;
    out.push(t);
    t += MINUTE_MS;
  }
  return out;
}

/** 单次：返回下一次触发 epoch ms；不存在返回 null */
export function nextCronOccurrence(
  expression: string,
  timeZone: string,
  fromMs: number
): number | null {
  return nextCronOccurrences(expression, timeZone, fromMs, 1)[0] ?? null;
}
