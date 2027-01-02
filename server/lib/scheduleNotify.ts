/**
 * Schedule 定时任务执行通知（Linux cron 钩子 + spool 扫描）。
 *
 * 托管任务统一通过 hook 记录执行结果（无需逐任务开关）：crontab 行被包装为调用本模块生成的 POSIX hook 脚本：
 *   hook <spoolDir> <taskId> <taskName> <command>
 * hook 运行原始命令（/bin/sh -c），把 stdout/stderr 写入 .out、退出码与起止时间写入 .ready；
 * 服务端定时扫描 spool 目录，全局通知开启且 `sources.schedule.enabled` 为 true 时把每条执行记录转成
 * 桌面通知（source=schedule），无论是否发送通知都会清理 spool 文件。
 *
 * 不依赖 cron 守护进程的日志能力，也不需要面板在线；崩溃重启后未处理的 .ready 仍会被消费。
 */
'use strict';

import { promises as fsp } from 'node:fs';
import * as path from 'node:path';
import { CONFIG_DIR } from '../config';
import { createNotification, getNotificationPolicy } from './notificationStore';
import type { CreateNotificationInput } from './notificationStore';

export const SCHEDULE_HOOK_PATH = path.join(CONFIG_DIR, 'schedule-hook.sh');
export const SCHEDULE_SPOOL_DIR = path.join(CONFIG_DIR, 'schedule-runs');
export const SCHEDULE_HOOK_SCRIPT = `#!/bin/sh
# Watchdog OS Schedule Task execution hook (auto-generated).
spool="$1"
task_id="$2"
task_name="$3"
cmd="$4"
[ -d "$spool" ] || mkdir -p "$spool" 2>/dev/null || exit 1
started=$(date +%s)
stamp=$(date +%s%N 2>/dev/null)
[ -n "$stamp" ] || stamp=$(date +%s)
stem="$spool/$task_id.$$.$stamp"
/bin/sh -c "$cmd" >"$stem.out" 2>&1
code=$?
ended=$(date +%s)
printf '%s\\n%s\\n%s\\n%s\\n%s\\n' "$task_id" "$task_name" "$code" "$started" "$ended" >"$stem.tmp"
mv "$stem.tmp" "$stem.ready"
`;

const SCAN_INTERVAL_MS = 2000;
const MAX_READY_PER_SCAN = 20;
const OUTPUT_TAIL_BYTES = 1400;
const MAX_BODY_CHARS = 4000;

export function scheduleRenderOptions(): { hookPath: string; spoolDir: string } {
  return { hookPath: SCHEDULE_HOOK_PATH, spoolDir: SCHEDULE_SPOOL_DIR };
}

/** 写入/刷新 hook 脚本（0700）并确保 spool 目录存在（0700） */
export async function ensureScheduleHook(): Promise<void> {
  await fsp.mkdir(path.dirname(SCHEDULE_HOOK_PATH), { recursive: true, mode: 0o700 }).catch(() => {});
  await fsp.writeFile(SCHEDULE_HOOK_PATH, SCHEDULE_HOOK_SCRIPT, { encoding: 'utf8', mode: 0o700 });
  await fsp.chmod(SCHEDULE_HOOK_PATH, 0o700).catch(() => {});
  await fsp.mkdir(SCHEDULE_SPOOL_DIR, { recursive: true, mode: 0o700 }).catch(() => {});
  await fsp.chmod(SCHEDULE_SPOOL_DIR, 0o700).catch(() => {});
}

function formatStamp(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return 'unknown';
  return new Date(ms).toISOString().replace('T', ' ').replace(/\.\d{3}Z$/, ' UTC');
}

function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return 'unknown';
  if (ms < 1000) return `${ms}ms`;
  return `${(ms / 1000).toFixed(ms < 60_000 ? 1 : 0)}s`;
}

async function readTail(file: string, maxBytes: number): Promise<string> {
  try {
    const st = await fsp.stat(file);
    const size = st.size;
    if (size <= 0) return '';
    const start = Math.max(0, size - maxBytes);
    const len = size - start;
    const fh = await fsp.open(file, 'r');
    try {
      const buf = Buffer.alloc(len);
      const { bytesRead } = await fh.read(buf, 0, len, start);
      return buf.subarray(0, bytesRead).toString('utf8');
    } finally {
      await fh.close();
    }
  } catch {
    return '';
  }
}

export interface ScheduleRunRecord {
  taskId: string;
  taskName: string;
  exitCode: number | null;
  startedAt: number;
  endedAt: number;
  output: string;
}

export function buildScheduleRunNotification(record: ScheduleRunRecord): CreateNotificationInput {
  const ok = record.exitCode === 0;
  const durationMs = record.endedAt - record.startedAt;
  const lines = [
    `Task: ${record.taskName}`,
    `Task ID: ${record.taskId}`,
    `Result: ${ok ? 'Succeeded' : 'Failed'}`,
    `Exit Code: ${record.exitCode === null ? 'unknown' : record.exitCode}`,
    `Started: ${formatStamp(record.startedAt)}`,
    `Finished: ${formatStamp(record.endedAt)}`,
    `Duration: ${formatDuration(durationMs)}`,
  ];
  const output = record.output.trim();
  if (output) lines.push('', 'Output (tail):', output);
  return {
    source: 'schedule',
    level: ok ? 'success' : 'warning',
    title: ok
      ? `Schedule Task Succeeded: ${record.taskName}`
      : `Schedule Task Failed: ${record.taskName}`,
    body: lines.join('\n').slice(0, MAX_BODY_CHARS),
    dedupeKey: `schedule:${record.taskId}`,
  };
}

async function processReadyFile(file: string): Promise<void> {
  try {
    const raw = await fsp.readFile(file, 'utf8');
    const lines = raw.split(/\r?\n/);
    const startedSec = Number(lines[3]);
    const endedSec = Number(lines[4]);
    const record: ScheduleRunRecord = {
      taskId: (lines[0] || '').trim() || 'unknown',
      taskName: (lines[1] || '').trim() || (lines[0] || '').trim() || 'Schedule Task',
      exitCode: lines[2] !== undefined && /^-?\d+$/.test(lines[2].trim()) ? Number(lines[2].trim()) : null,
      startedAt: Number.isFinite(startedSec) && startedSec > 0 ? startedSec * 1000 : Date.now(),
      endedAt: Number.isFinite(endedSec) && endedSec > 0 ? endedSec * 1000 : Date.now(),
      output: await readTail(file.replace(/\.ready$/, '.out'), OUTPUT_TAIL_BYTES),
    };
    const policy = getNotificationPolicy();
    if (policy.enabled && policy.sources.schedule.enabled) {
      await createNotification(buildScheduleRunNotification(record));
    }
  } catch (e) {
    console.warn('[schedule] 处理任务执行记录失败:', (e as Error).message);
  } finally {
    await fsp.rm(file, { force: true }).catch(() => {});
    await fsp.rm(file.replace(/\.ready$/, '.out'), { force: true }).catch(() => {});
  }
}

/** 扫描一次 spool 目录并把完成记录转为通知（最多处理 20 条，返回处理条数） */
export async function scanScheduleSpool(): Promise<number> {
  let names: string[];
  try {
    names = await fsp.readdir(SCHEDULE_SPOOL_DIR);
  } catch {
    return 0;
  }
  const ready = names
    .filter((n) => n.endsWith('.ready'))
    .sort()
    .slice(0, MAX_READY_PER_SCAN);
  for (const name of ready) {
    await processReadyFile(path.join(SCHEDULE_SPOOL_DIR, name));
  }
  return ready.length;
}

let timer: ReturnType<typeof setInterval> | null = null;
let scanning = false;

async function tick(): Promise<void> {
  if (scanning || !timer) return;
  scanning = true;
  try {
    await scanScheduleSpool();
  } catch (e) {
    console.warn('[schedule] 扫描执行记录失败:', (e as Error).message);
  } finally {
    scanning = false;
  }
}

/** 启动 spool 扫描器（幂等） */
export function startScheduleNotifier(): void {
  if (timer) return;
  timer = setInterval(() => {
    void tick();
  }, SCAN_INTERVAL_MS);
  timer.unref?.();
}

/** 停止 spool 扫描器并清理定时器 */
export function stopScheduleNotifier(): void {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
}
