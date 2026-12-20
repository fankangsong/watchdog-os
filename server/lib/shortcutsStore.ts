/**
 * 快捷指令存储（~/.watchdog-os/shortcuts，零依赖）。
 *
 * 目录结构：
 *   shortcuts.json              卡片元数据（原子写，保留其它键不涉及）
 *   runs/<runId>/run.json       运行摘要 + 所属快捷指令快照
 *   runs/<runId>/exit.json      退出码 / 信号 / 结束时间（守护进程或 stop 写入）
 *   runs/<runId>/spec.json      守护进程启动规格
 *   runs/<runId>/pid            守护进程 PID
 *   runs/<runId>/log.txt        stdout + stderr 合并日志
 *
 * 读端合并 run.json 与 exit.json，因此服务重启后也能还原真实状态；
 * 写 JSON 一律走「临时文件 + rename」并串行化，避免并发写撕裂。
 */
'use strict';

import { promises as fsp } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { SHORTCUTS_DIR } from '../config';

export type ShortcutMode = 'foreground' | 'background';
export type RunStatus = 'running' | 'succeeded' | 'failed' | 'stopped' | 'interrupted' | 'lost';

export interface ShortcutRecord {
  id: string;
  name: string;
  scriptPath: string;
  background: boolean;
  interpreter: string;
  createdAt: number;
  updatedAt: number;
}

export interface RunSummary {
  id: string;
  shortcutId: string;
  mode: ShortcutMode;
  status: RunStatus;
  exitCode: number | null;
  signal: string | null;
  startedAt: number;
  endedAt: number | null;
  durationMs: number | null;
  truncated: boolean;
}

export interface RunExitInfo {
  status?: RunStatus;
  exitCode?: number | null;
  signal?: string | null;
  endedAt?: number;
  truncated?: boolean;
}

const ID_RE = /^[A-Za-z0-9_-]{1,80}$/;
const MAX_SHORTCUTS = 100;

let writeChain: Promise<unknown> = Promise.resolve();
let tmpSeq = 0;

/** 串行化所有 JSON 元数据写入，避免并发 rename 交叉 */
function enqueueWrite<T>(fn: () => Promise<T>): Promise<T> {
  const run = writeChain.then(fn);
  writeChain = run.then(() => {}, () => {});
  return run;
}

function shortcutsFile(): string {
  return path.join(SHORTCUTS_DIR, 'shortcuts.json');
}

export function runsRoot(): string {
  return path.join(SHORTCUTS_DIR, 'runs');
}

export function runDir(runId: string): string {
  return path.join(runsRoot(), runId);
}

export function isRunId(id: unknown): boolean {
  return typeof id === 'string' && ID_RE.test(id);
}

export function newShortcutId(): string {
  return `sc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function newRunId(): string {
  return `run_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

async function writeJsonAtomic(file: string, data: unknown): Promise<void> {
  const dir = path.dirname(file);
  await fsp.mkdir(dir, { recursive: true });
  const tmp = `${file}.${process.pid}.${++tmpSeq}.tmp`;
  await fsp.writeFile(tmp, JSON.stringify(data, null, 2) + '\n', 'utf8');
  await fsp.rename(tmp, file);
}

async function readJson<T>(file: string): Promise<T | null> {
  try {
    const raw = await fsp.readFile(file, 'utf8');
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

/** 合并运行记录；exit.json 存在时覆盖状态与结束信息 */
function mergeRun(run: RunSummary, exit: RunExitInfo | null): RunSummary {
  if (!exit) return run;
  const endedAt = exit.endedAt ?? run.endedAt;
  return {
    ...run,
    status: exit.status ?? (run.status === 'running' ? 'interrupted' : run.status),
    exitCode: exit.exitCode ?? run.exitCode,
    signal: exit.signal ?? run.signal,
    endedAt,
    durationMs: endedAt != null ? Math.max(0, endedAt - run.startedAt) : null,
    truncated: exit.truncated ?? run.truncated,
  };
}

export async function ensureDirs(): Promise<void> {
  await fsp.mkdir(SHORTCUTS_DIR, { recursive: true });
  await fsp.mkdir(runsRoot(), { recursive: true });
}

export async function readShortcuts(): Promise<ShortcutRecord[]> {
  const data = await readJson<{ shortcuts?: ShortcutRecord[] }>(shortcutsFile());
  const list = data?.shortcuts;
  if (!Array.isArray(list)) return [];
  return list.filter(
    (item): item is ShortcutRecord =>
      !!item && typeof item === 'object' && typeof item.id === 'string' && ID_RE.test(item.id)
  );
}

export async function writeShortcuts(list: ShortcutRecord[]): Promise<void> {
  await enqueueWrite(() => writeJsonAtomic(shortcutsFile(), { version: 1, shortcuts: list }));
}

export async function readShortcut(id: string): Promise<ShortcutRecord | null> {
  const list = await readShortcuts();
  return list.find((item) => item.id === id) ?? null;
}

export async function saveShortcut(shortcut: ShortcutRecord): Promise<void> {
  const list = await readShortcuts();
  const next = list.filter((item) => item.id !== shortcut.id);
  next.push(shortcut);
  await writeShortcuts(next);
}

export async function deleteShortcut(id: string): Promise<boolean> {
  const list = await readShortcuts();
  const next = list.filter((item) => item.id !== id);
  await writeShortcuts(next);
  return next.length !== list.length;
}

export async function writeRun(run: RunSummary): Promise<void> {
  await enqueueWrite(() => writeJsonAtomic(path.join(runDir(run.id), 'run.json'), run));
}

export async function writeExit(runId: string, exit: RunExitInfo): Promise<void> {
  await enqueueWrite(() => writeJsonAtomic(path.join(runDir(runId), 'exit.json'), exit));
}

export async function readRun(runId: string): Promise<RunSummary | null> {
  const run = await readJson<RunSummary>(path.join(runDir(runId), 'run.json'));
  if (!run) return null;
  const exit = await readJson<RunExitInfo>(path.join(runDir(runId), 'exit.json'));
  return mergeRun(run, exit);
}

export async function readExit(runId: string): Promise<RunExitInfo | null> {
  return readJson<RunExitInfo>(path.join(runDir(runId), 'exit.json'));
}

/** 列出某快捷指令 / 全部运行记录，按开始时间新到旧 */
export async function listRuns(shortcutId?: string): Promise<RunSummary[]> {
  let names: string[] = [];
  try {
    names = await fsp.readdir(runsRoot(), { withFileTypes: true }).then((entries) =>
      entries.filter((e) => e.isDirectory() && ID_RE.test(e.name)).map((e) => e.name)
    );
  } catch {
    return [];
  }

  const out: RunSummary[] = [];
  for (const name of names) {
    const run = await readRun(name);
    if (run && (!shortcutId || run.shortcutId === shortcutId)) out.push(run);
  }
  return out.sort((a, b) => b.startedAt - a.startedAt);
}

export async function deleteRunDir(runId: string): Promise<void> {
  await fsp.rm(runDir(runId), { recursive: true, force: true });
}

export async function deleteRunsForShortcut(shortcutId: string): Promise<number> {
  const runs = await listRuns(shortcutId);
  for (const run of runs) await deleteRunDir(run.id);
  return runs.length;
}

export { MAX_SHORTCUTS };
