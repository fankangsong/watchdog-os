/**
 * 快捷指令运行器（零依赖）：负责把卡片变成一次真实脚本运行。
 *
 * 设计要点：
 *  - 脚本路径只来自服务端配置的白名单，且每次运行前重新 realpath 校验；
 *    解释器只由扩展名映射，不接受客户端传入的命令或参数。
 *  - 前台与后台运行都由独立的 shortcutSupervisor.ts 进程执行：
 *      · 后台运行 detached + unref，面板退出 / 重启不影响；
 *      · 前台运行在服务正常退出时被进程树终止，重启后被标记 interrupted。
 *  - 运行状态与日志都落在磁盘，服务重启后能从 run.json + exit.json 还原真实状态。
 */
'use strict';

import { spawn, spawnSync } from 'node:child_process';
import { promises as fsp } from 'node:fs';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { cfg, SHORTCUTS_DIR, SHORTCUTS_ROOTS, ROOT_DIR } from '../config';
import {
  ensureDirs,
  listRuns,
  newRunId,
  readExit,
  readRun,
  readShortcut,
  runsRoot,
  runDir,
  writeExit,
  writeRun,
  type RunStatus,
  type RunSummary,
  type ShortcutRecord,
} from './shortcutsStore';

export interface Interpreter {
  command: string;
  args: string[];
  label: string;
}

/** 保存 / 运行前对路径做一次解析；返回绝对真实路径或抛出带用户可读信息的 Error */
export function resolveScriptPath(raw: unknown): string {
  const rawPath = String(raw ?? '').trim();
  if (!rawPath) throw new ShortcutError('bad-path', 'Choose a script file.');
  const expanded = rawPath === '~' || rawPath.startsWith('~/') || rawPath.startsWith('~\\')
    ? path.join(os.homedir(), rawPath.slice(rawPath.startsWith('~\\') ? 2 : 2))
    : rawPath;
  if (!path.isAbsolute(expanded)) throw new ShortcutError('bad-path', 'Use an absolute script path.');
  if (Buffer.byteLength(expanded, 'utf8') > 1024) throw new ShortcutError('bad-path', 'The script path is too long.');

  let real: string;
  try {
    real = fs.realpathSync(expanded);
  } catch {
    throw new ShortcutError('script-not-found', 'Script file not found.');
  }
  let st: fs.Stats;
  try {
    st = fs.statSync(real);
  } catch {
    throw new ShortcutError('script-not-found', 'Script file not found.');
  }
  if (!st.isFile()) throw new ShortcutError('bad-path', 'Choose a file, not a folder.');
  try {
    fs.accessSync(real, fs.constants.R_OK);
  } catch {
    throw new ShortcutError('not-readable', 'Script file is not readable.');
  }

  const allowedRoots = SHORTCUTS_ROOTS.map((root) => {
    try {
      return fs.realpathSync(root);
    } catch {
      return null;
    }
  }).filter((root): root is string => !!root);
  if (allowedRoots.length === 0) throw new ShortcutError('no-roots', 'No allowed script roots are configured.');

  const scriptKey = normalizePath(real);
  const inside = allowedRoots.some((root) => {
    const rootKey = normalizePath(root);
    // 根目录本身已带分隔符（/ 或 C:\）时不能再拼一个，否则其下所有路径都会被误判越界
    const prefix = rootKey.endsWith(path.sep) ? rootKey : rootKey + path.sep;
    return scriptKey === rootKey || scriptKey.startsWith(prefix);
  });
  if (!inside) throw new ShortcutError('outside-roots', 'Script is outside the allowed roots.');
  return real;
}

export function interpreterFor(scriptPath: string): Interpreter {
  const ext = path.extname(scriptPath).toLowerCase();
  switch (ext) {
    case '.sh':
    case '.bash':
      return { command: 'bash', args: [scriptPath], label: 'Bash' };
    case '.py':
      return {
        command: process.platform === 'win32' ? 'python' : 'python3',
        args: [scriptPath],
        label: 'Python 3',
      };
    case '.js':
    case '.mjs':
    case '.cjs':
      return { command: process.execPath, args: [scriptPath], label: 'Node.js' };
    case '.ps1':
      return {
        command: process.platform === 'win32' ? 'powershell.exe' : 'pwsh',
        args: [scriptPath],
        label: 'PowerShell',
      };
    default:
      throw new ShortcutError('unsupported-script', 'Unsupported script type.');
  }
}

/** 保存时校验解释器是否可用；Node 自身始终可用，其他命令走 PATH 查找 */
export function assertInterpreterAvailable(scriptPath: string): Interpreter {
  const interpreter = interpreterFor(scriptPath);
  if (interpreter.command === process.execPath) return interpreter;
  try {
    const cmd = process.platform === 'win32' ? 'where' : 'which';
    const result = spawnSync(cmd, [interpreter.command], { stdio: 'pipe', windowsHide: true });
    if (result.status !== 0) throw new ShortcutError('interpreter-unavailable', `Interpreter not found: ${interpreter.command}`);
  } catch (e) {
    if (e instanceof ShortcutError) throw e;
    throw new ShortcutError('interpreter-unavailable', `Interpreter not found: ${interpreter.command}`);
  }
  return interpreter;
}

/** 当前是否启用：默认关闭；启用时必须显式配置至少一个有效根目录 */
export function shortcutsEnabled(): boolean {
  return cfg.shortcuts.enabled && SHORTCUTS_ROOTS.length > 0;
}

export function disabledReason(): string | null {
  if (!cfg.shortcuts.enabled) return 'disabled';
  if (SHORTCUTS_ROOTS.length === 0) return 'no-roots';
  return null;
}

/** 全局并行运行上限：按 run.json 中仍为 running 的记录统计 */
export async function activeRunCount(): Promise<number> {
  const runs = await listRuns();
  return runs.filter((run) => run.status === 'running').length;
}

/** 注入 Git safe.directory：仅作用于本次快捷指令进程，避免 Linux 仓库属主不一致导致 git 退出 128。 */
function gitSafeEnv(): Record<string, string> {
  const value = cfg.shortcuts.gitSafeDirectory.trim();
  if (!value) return {};
  const parsed = Number.parseInt(process.env.GIT_CONFIG_COUNT ?? '0', 10);
  const index = Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
  return {
    GIT_CONFIG_COUNT: String(index + 1),
    [`GIT_CONFIG_KEY_${index}`]: 'safe.directory',
    [`GIT_CONFIG_VALUE_${index}`]: value,
  };
}

/** 启动一次运行；返回刚创建的运行摘要 */
export async function startRun(shortcut: ShortcutRecord): Promise<RunSummary> {
  await ensureDirs();
  const active = await activeRunCount();
  if (active >= cfg.shortcuts.maxActive) {
    throw new ShortcutError('too-many-active', 'Too many shortcuts are running.');
  }

  const scriptPath = resolveScriptPath(shortcut.scriptPath);
  const interpreter = assertInterpreterAvailable(scriptPath);
  const runId = newRunId();
  const dir = runDir(runId);
  await fsp.mkdir(dir, { recursive: true });
  const logPath = path.join(dir, 'log.txt');
  const startedAt = Date.now();

  const run: RunSummary = {
    id: runId,
    shortcutId: shortcut.id,
    mode: shortcut.background ? 'background' : 'foreground',
    status: 'running',
    exitCode: null,
    signal: null,
    startedAt,
    endedAt: null,
    durationMs: null,
    truncated: false,
  };
  await writeRun(run);

  const spec = {
    runId,
    command: interpreter.command,
    args: interpreter.args,
    cwd: path.dirname(scriptPath),
    logPath,
    logLimitBytes: cfg.shortcuts.logMaxBytes,
    env: {
      WATCHDOG_SHORTCUT_ID: shortcut.id,
      WATCHDOG_RUN_ID: runId,
      WATCHDOG_SCRIPT_PATH: scriptPath,
      WATCHDOG_LOG_PATH: logPath,
      ...gitSafeEnv(),
    },
  };
  await fsp.writeFile(path.join(dir, 'spec.json'), JSON.stringify(spec, null, 2) + '\n', 'utf8');

  const supervisorPath = path.join(__dirname, 'shortcutSupervisor' + path.extname(__filename));
  const useTsx = __filename.endsWith('.ts');
  const args = useTsx ? ['--import', 'tsx', supervisorPath, path.join(dir, 'spec.json')] : [supervisorPath, path.join(dir, 'spec.json')];
  const child = spawn(process.execPath, args, {
    cwd: ROOT_DIR,
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
  });
  const pid = typeof child.pid === 'number' ? child.pid : null;
  if (pid == null) {
    await writeExit(runId, {
      status: 'failed',
      exitCode: null,
      signal: null,
      endedAt: Date.now(),
      truncated: false,
    });
    throw new ShortcutError('spawn-failed', 'Failed to start script runner.');
  }
  await fsp.writeFile(path.join(dir, 'pid'), String(pid), 'utf8');
  child.unref();
  if (run.mode === 'foreground') foregroundRuns.set(runId, pid);
  return run;
}

/** 停止一次运行；已结束的运行幂等返回当前状态 */
export async function stopRun(run: RunSummary): Promise<RunSummary> {
  if (run.status !== 'running') return run;
  const pid = await readPid(run.id);
  if (pid) await killTreeAsync(pid, cfg.shortcuts.stopGraceMs);
  const existing = await readExit(run.id);
  if (!existing) {
    await writeExit(run.id, {
      status: 'stopped',
      exitCode: null,
      signal: process.platform === 'win32' ? null : 'SIGTERM',
      endedAt: Date.now(),
      truncated: false,
    });
  }
  foregroundRuns.delete(run.id);
  return (await readRun(run.id)) ?? run;
}

/** 启动时恢复状态：前台遗留任务清掉，后台任务继续跑 */
export async function recoverRuns(): Promise<void> {
  await ensureDirs();
  const runs = await listRuns();
  for (const run of runs) {
    if (run.status !== 'running') continue;
    const exit = await readExit(run.id);
    if (exit) continue;
    const pid = await readPid(run.id);
    const alive = pid != null && isPidAlive(pid);
    if (!alive) {
      await writeExit(run.id, {
        status: 'lost',
        exitCode: null,
        signal: null,
        endedAt: Date.now(),
        truncated: false,
      });
      continue;
    }
    if (run.mode === 'foreground') {
      killTreeSync(pid!);
      await writeExit(run.id, {
        status: 'interrupted',
        exitCode: null,
        signal: process.platform === 'win32' ? null : 'SIGKILL',
        endedAt: Date.now(),
        truncated: false,
      });
      foregroundRuns.delete(run.id);
    }
  }
}

/** 服务正常退出时清理前台任务；后台任务按设计继续运行 */
export function stopForegroundShortcutsSync(): void {
  for (const pid of foregroundRuns.values()) killTreeSync(pid);
  foregroundRuns.clear();
}

/* ---------- 内部工具 ---------- */

class ShortcutError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

const foregroundRuns = new Map<string, number>();

function normalizePath(p: string): string {
  return process.platform === 'win32' ? p.toLowerCase() : p;
}

async function readPid(runId: string): Promise<number | null> {
  try {
    const raw = await fsp.readFile(path.join(runDir(runId), 'pid'), 'utf8');
    const pid = parseInt(raw.trim(), 10);
    return Number.isFinite(pid) && pid > 0 ? pid : null;
  } catch {
    return null;
  }
}

function isPidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function killTreeSync(pid: number): void {
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    return;
  }
  try {
    process.kill(-pid, 'SIGKILL');
  } catch {
    try {
      process.kill(pid, 'SIGKILL');
    } catch { /* 已退出 */ }
  }
}

async function killTreeAsync(pid: number, graceMs: number): Promise<void> {
  if (process.platform === 'win32') {
    killTreeSync(pid);
    return;
  }
  try {
    process.kill(-pid, 'SIGTERM');
  } catch {
    try {
      process.kill(pid, 'SIGTERM');
    } catch { /* 已退出 */ }
  }
  if (graceMs > 0) await new Promise((r) => setTimeout(r, graceMs));
  if (isPidAlive(pid)) killTreeSync(pid);
}

export { ShortcutError };
