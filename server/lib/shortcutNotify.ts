/**
 * Shortcuts 运行完成通知：轮询运行记录，每次运行结束后按全局通知来源开关发一条通知。
 *
 * - 只读 shortcutsStore 的磁盘记录（run.json + exit.json 合并后的状态），后台运行/服务重启后仍可捕获完成；
 * - 启动后首次扫描把当时已结束的历史运行记为基线（不补发历史通知），之后新完成的每次运行恰好通知一次；
 * - 扫描所有快捷指令；仅当全局通知与 `sources.shortcuts.enabled` 同时开启时创建通知，
 *   关闭期间完成的运行只记为已见，重新开启后不会补发历史（source=shortcuts）；
 * - 通知包含执行记录（状态 / 退出码 / 耗时 / 模式 / 脚本路径）与日志末尾片段。
 */
'use strict';

import { promises as fsp } from 'node:fs';
import * as path from 'node:path';
import { createNotification, getNotificationPolicy } from './notificationStore';
import type { CreateNotificationInput } from './notificationStore';
import {
  listRuns,
  readShortcuts,
  runDir,
  type RunStatus,
  type RunSummary,
  type ShortcutRecord,
} from './shortcutsStore';

const SCAN_INTERVAL_MS = 2000;
const OUTPUT_TAIL_BYTES = 1400;
const MAX_BODY_CHARS = 4000;

const STATUS_LABEL: Record<RunStatus, string> = {
  running: 'Running',
  succeeded: 'Succeeded',
  failed: 'Failed',
  stopped: 'Stopped',
  interrupted: 'Interrupted',
  lost: 'Lost',
};

function formatStamp(ms: number | null): string {
  if (ms == null || !Number.isFinite(ms) || ms <= 0) return 'unknown';
  return new Date(ms).toISOString().replace('T', ' ').replace(/\.\d{3}Z$/, ' UTC');
}

function formatDuration(ms: number | null): string {
  if (ms == null || !Number.isFinite(ms) || ms < 0) return 'unknown';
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

export function buildShortcutRunNotification(
  shortcut: Pick<ShortcutRecord, 'id' | 'name' | 'scriptPath'>,
  run: RunSummary,
  outputTail = ''
): CreateNotificationInput {
  const ok = run.status === 'succeeded';
  const label = STATUS_LABEL[run.status] || run.status;
  const lines = [
    `Shortcut: ${shortcut.name}`,
    `Run ID: ${run.id}`,
    `Mode: ${run.mode === 'background' ? 'Background' : 'Foreground'}`,
    `Result: ${label}`,
    `Exit Code: ${run.exitCode == null ? '—' : String(run.exitCode)}`,
    `Signal: ${run.signal || '—'}`,
    `Started: ${formatStamp(run.startedAt)}`,
    `Finished: ${formatStamp(run.endedAt)}`,
    `Duration: ${formatDuration(run.durationMs)}`,
    `Script: ${shortcut.scriptPath}`,
  ];
  if (run.truncated) lines.push('Output truncated: yes');
  const output = outputTail.trim();
  if (output) lines.push('', 'Output (tail):', output);
  return {
    source: 'shortcuts',
    level: ok ? 'success' : 'warning',
    title: ok ? `Shortcut Succeeded: ${shortcut.name}` : `Shortcut ${label}: ${shortcut.name}`,
    body: lines.join('\n').slice(0, MAX_BODY_CHARS),
    dedupeKey: `shortcut:${shortcut.id}:run:${run.id}`,
  };
}

let timer: ReturnType<typeof setInterval> | null = null;
let scanning = false;
let baselined = false;
let watcherStartedAt = 0;
const seenRuns = new Set<string>();

/** 扫描一次所有快捷指令运行记录，返回本轮新增通知条数（供后台定时器与测试调用） */
export async function scanShortcutRunsOnce(): Promise<number> {
  const shortcuts = await readShortcuts();
  if (!baselined) {
    baselined = true;
    for (const shortcut of shortcuts) {
      const runs = await listRuns(shortcut.id);
      for (const run of runs) {
        if (run.status !== 'running' && (watcherStartedAt === 0 || run.startedAt < watcherStartedAt)) {
          seenRuns.add(run.id);
        }
      }
    }
  }
  const policy = getNotificationPolicy();
  const emitEnabled = policy.enabled && policy.sources.shortcuts.enabled;
  let notified = 0;
  for (const shortcut of shortcuts) {
    const runs = await listRuns(shortcut.id);
    for (const run of [...runs].reverse()) {
      if (run.status === 'running' || seenRuns.has(run.id)) continue;
      seenRuns.add(run.id);
      if (!emitEnabled) continue;
      const outputTail = await readTail(path.join(runDir(run.id), 'log.txt'), OUTPUT_TAIL_BYTES);
      try {
        await createNotification(buildShortcutRunNotification(shortcut, run, outputTail));
        notified++;
      } catch (e) {
        console.warn('[shortcuts] 发送运行通知失败:', (e as Error).message);
      }
    }
  }
  return notified;
}

async function tick(): Promise<void> {
  if (scanning || !timer) return;
  scanning = true;
  try {
    await scanShortcutRunsOnce();
  } catch (e) {
    console.warn('[shortcuts] 扫描运行记录失败:', (e as Error).message);
  } finally {
    scanning = false;
  }
}

/** 启动快捷指令通知扫描器（幂等） */
export function startShortcutNotifier(): void {
  if (timer) return;
  baselined = false;
  seenRuns.clear();
  watcherStartedAt = Date.now();
  timer = setInterval(() => {
    void tick();
  }, SCAN_INTERVAL_MS);
  timer.unref?.();
  void tick();
}

/** 停止扫描器并清空基线缓存 */
export function stopShortcutNotifier(): void {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
  baselined = false;
  watcherStartedAt = 0;
  seenRuns.clear();
}
