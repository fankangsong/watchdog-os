/**
 * 快捷指令运行守护进程（脱离面板进程执行，零依赖）。
 *
 * 由 shortcutsRunner 以 detached 子进程启动：面板退出 / 重启都不影响它继续执行脚本。
 * 职责只有一个：按 spec.json 拉起真实解释器，把 stdout/stderr 合并写入本次运行日志，
 * 并在退出时原子写回 exit.json（退出码 / 信号 / 结束时间 / 是否截断）。
 *
 * 它不是面板的一部分，因此不 import 配置 / 路由 / 鉴权，避免把服务端状态带进子进程。
 */
'use strict';

import { spawn } from 'node:child_process';
import { openSync, closeSync, writeSync, readFileSync, writeFileSync, renameSync, mkdirSync } from 'node:fs';
import * as path from 'node:path';

interface RunSpec {
  runId: string;
  command: string;
  args: string[];
  cwd: string;
  logPath: string;
  logLimitBytes: number;
  env?: Record<string, string>;
}

interface ExitInfo {
  status: 'succeeded' | 'failed';
  exitCode: number | null;
  signal: string | null;
  endedAt: number;
  truncated: boolean;
}

const specPath = process.argv[2] || '';
if (!specPath) {
  console.error('[shortcut-supervisor] missing spec path');
  process.exit(2);
}

function readSpec(): RunSpec {
  const raw = readFileSync(specPath, 'utf8');
  const spec = JSON.parse(raw) as RunSpec;
  if (!spec || typeof spec !== 'object' || !spec.logPath || !Array.isArray(spec.args)) {
    throw new Error('invalid run spec');
  }
  return spec;
}

function writeExit(file: string, info: ExitInfo): void {
  mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(info, null, 2) + '\n', 'utf8');
  renameSync(tmp, file);
}

async function main(): Promise<void> {
  const spec = readSpec();
  mkdirSync(path.dirname(spec.logPath), { recursive: true });
  const fd = openSync(spec.logPath, 'a');
  let written = 0;
  let truncated = false;

  const write = (chunk: string | Buffer): void => {
    if (truncated) return;
    const buf = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk;
    if (written >= spec.logLimitBytes) {
      truncated = true;
      const note = '\n[shortcuts] log limit reached; later output was discarded\n';
      writeSync(fd, note);
      return;
    }
    const remaining = spec.logLimitBytes - written;
    const slice = buf.length > remaining ? buf.subarray(0, remaining) : buf;
    if (slice.length > 0) {
      writeSync(fd, slice);
      written += slice.length;
    }
    if (buf.length > remaining) truncated = true;
  };

  write(`[shortcuts] run ${spec.runId} started\n`);

  const child = spawn(spec.command, spec.args, {
    cwd: spec.cwd,
    env: { ...process.env, ...(spec.env || {}) },
    stdio: ['ignore', 'pipe', 'pipe'],
    shell: false,
    windowsHide: true,
  });

  let exited = false;
  const finish = (code: number | null, signal: NodeJS.Signals | null) => {
    if (exited) return;
    exited = true;
    const info: ExitInfo = {
      status: code === 0 ? 'succeeded' : 'failed',
      exitCode: code,
      signal: signal ?? null,
      endedAt: Date.now(),
      truncated,
    };
    try {
      write(`\n[shortcuts] run ${spec.runId} exited with ${code ?? signal ?? 'unknown'}\n`);
    } catch { /* 日志失败不影响退出码落盘 */ }
    try {
      closeSync(fd);
    } catch { /* 已关闭 */ }
    try {
      writeExit(path.join(path.dirname(spec.logPath), 'exit.json'), info);
    } catch (e) {
      console.error('[shortcut-supervisor] failed to write exit.json:', e);
    }
    process.exit(code === 0 ? 0 : 1);
  };

  child.stdout?.on('data', (chunk: Buffer | string) => write(chunk));
  child.stderr?.on('data', (chunk: Buffer | string) => write(chunk));
  child.on('error', (err) => {
    write(`[shortcuts] failed to start script: ${err.message}\n`);
    finish(127, null);
  });
  child.on('close', (code, signal) => finish(code, signal));

  // 兜底：如果守护进程本身收到终止信号，尽量把子进程带走，避免孤儿进程
  for (const sig of ['SIGTERM', 'SIGINT'] as const) {
    process.on(sig, () => {
      try {
        child.kill(sig);
      } catch { /* 已退出 */ }
      setTimeout(() => process.exit(1), 250).unref();
    });
  }
}

void main().catch((err) => {
  console.error('[shortcut-supervisor] fatal:', err);
  process.exit(2);
});
