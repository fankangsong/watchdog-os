/**
 * 计划任务 API（Schedule，仅 Linux：可视化管理当前服务进程用户的 crontab，零第三方依赖）。
 *
 *   GET    /api/schedule                     快照
 *   POST   /api/schedule/preview             校验表达式并返回接下来 3 次执行时间
 *   POST   /api/schedule/tasks               新建托管任务
 *   PUT    /api/schedule/tasks/:id           更新托管任务
 *   DELETE /api/schedule/tasks/:id           删除托管任务（请求体含 revision）
 *   POST   /api/schedule/import              导入未托管 cron 条目
 *
 * 所有接口由 router 先做 checkAuth（401 优先于 503）。写操作通过进程内互斥串行化，
 * 写入前比对 revision（crontab 原文 SHA-256），写入后重新读取 crontab 生成快照。
 */
'use strict';

import { spawn } from 'node:child_process';
import * as fs from 'node:fs';
import { promises as fsp } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { cfg } from '../config';
import { readBody, send } from '../lib/http';
import { validateCronExpression, nextRuns } from '../lib/scheduleCron';
import { ensureScheduleHook, scheduleRenderOptions } from '../lib/scheduleNotify';
import {
  MAX_CRONTAB_BYTES,
  MAX_TASKS,
  TASK_ID_RE,
  appendTask,
  buildScriptCommand,
  createTaskId,
  crontabRevision,
  deleteTask,
  importUnmanaged,
  parseCrontab,
  renderTasksWithHooks,
  updateTask,
  validateScriptArgs,
  validateTaskCommand,
  validateTaskExpression,
  validateTaskName,
  type ImportRequestEntry,
  type ScheduleTask,
  type ScheduleWarning,
  type UnmanagedEntry,
} from '../lib/scheduleCrontab';
import type { Req, Res, JsonObject } from '../types';

const CRONTAB_TIMEOUT_MS = 10000;
const CRONTAB_MAX_BUFFER = 1024 * 1024;
const CRONTAB_STDERR_LIMIT = 8192;
const REVISION_RE = /^[0-9a-f]{64}$/;

export interface ScheduleTaskView extends ScheduleTask {
  nextRuns: string[];
}

export interface ScheduleState {
  enabled: boolean;
  supported: boolean;
  reason: string | null;
  platform: string;
  user: string;
  timezone: string;
  serverTime: string;
  revision: string;
  tasks: ScheduleTaskView[];
  unmanaged: UnmanagedEntry[];
  warnings: ScheduleWarning[];
}

class ScheduleApiError extends Error {
  status: number;
  code: string;
  field?: string;
  state?: ScheduleState;
  constructor(status: number, code: string, message: string, opts: { field?: string; state?: ScheduleState } = {}) {
    super(message);
    this.name = 'ScheduleApiError';
    this.status = status;
    this.code = code;
    this.field = opts.field;
    this.state = opts.state;
  }
}

/* ---------- 基础环境 / 配置读取 ---------- */

function scheduleEnabled(): boolean {
  return cfg.schedule.enabled !== false;
}

function crontabBin(): string {
  return String(cfg.schedule.crontabPath || '').trim() || 'crontab';
}

function currentUser(): string {
  try {
    return os.userInfo().username;
  } catch {
    return String(process.env.USER || process.env.LOGNAME || '');
  }
}

function currentTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

function ensureEnabled(): void {
  if (!scheduleEnabled()) throw new ScheduleApiError(503, 'disabled', 'Schedule is disabled');
}

function ensureLinux(): void {
  if (process.platform !== 'linux') {
    throw new ScheduleApiError(503, 'unsupported', 'Schedule is only supported on Linux servers');
  }
}

function emptyState(overrides: Partial<ScheduleState> = {}): ScheduleState {
  return {
    enabled: scheduleEnabled(),
    supported: false,
    reason: null,
    platform: process.platform,
    user: currentUser(),
    timezone: currentTimezone(),
    serverTime: new Date().toISOString(),
    revision: '',
    tasks: [],
    unmanaged: [],
    warnings: [],
    ...overrides,
  };
}

function buildStateFromText(text: string): ScheduleState {
  const nowMs = Date.now();
  const parsed = parseCrontab(text);
  const tasks: ScheduleTaskView[] = parsed.tasks.map((task) => ({
    ...task,
    nextRuns: nextRuns(task.expression, nowMs, 3),
  }));
  return {
    enabled: true,
    supported: true,
    reason: null,
    platform: process.platform,
    user: currentUser(),
    timezone: currentTimezone(),
    serverTime: new Date(nowMs).toISOString(),
    revision: crontabRevision(text),
    tasks,
    unmanaged: parsed.unmanaged,
    warnings: parsed.warnings,
  };
}

/* ---------- crontab CLI（无 shell，固定参数） ---------- */

interface RunResult {
  code: number | null;
  signal: string | null;
  stdout: string;
  stderr: string;
  errorCode?: string;
  errorMessage?: string;
  timedOut: boolean;
  overflow: boolean;
}

function runCrontab(bin: string, args: string[], input?: string): Promise<RunResult> {
  return new Promise<RunResult>((resolve) => {
    let settled = false;
    const finish = (r: RunResult): void => {
      if (settled) return;
      settled = true;
      resolve(r);
    };

    let child;
    try {
      child = spawn(bin, args, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    } catch (e) {
      const err = e as NodeJS.ErrnoException;
      finish({
        code: null,
        signal: null,
        stdout: '',
        stderr: '',
        errorCode: err.code,
        errorMessage: err.message,
        timedOut: false,
        overflow: false,
      });
      return;
    }

    const outChunks: Buffer[] = [];
    const errChunks: Buffer[] = [];
    let outBytes = 0;
    let errBytes = 0;
    let timedOut = false;
    let overflow = false;

    const timer = setTimeout(() => {
      timedOut = true;
      try {
        child.kill('SIGKILL');
      } catch {
        /* 进程可能已退出 */
      }
    }, CRONTAB_TIMEOUT_MS);

    child.on('error', (err: NodeJS.ErrnoException) => {
      clearTimeout(timer);
      finish({
        code: null,
        signal: null,
        stdout: '',
        stderr: '',
        errorCode: err.code,
        errorMessage: err.message,
        timedOut,
        overflow,
      });
    });

    child.stdout.on('data', (chunk: Buffer) => {
      if (outBytes + chunk.length > CRONTAB_MAX_BUFFER) {
        const room = Math.max(0, CRONTAB_MAX_BUFFER - outBytes);
        if (room > 0) {
          outChunks.push(chunk.subarray(0, room));
          outBytes += room;
        }
        overflow = true;
        try {
          child.kill('SIGKILL');
        } catch {
          /* ignore */
        }
        return;
      }
      outChunks.push(chunk);
      outBytes += chunk.length;
    });

    child.stderr.on('data', (chunk: Buffer) => {
      if (errBytes >= CRONTAB_STDERR_LIMIT) return;
      const room = CRONTAB_STDERR_LIMIT - errBytes;
      const part = chunk.length > room ? chunk.subarray(0, room) : chunk;
      errChunks.push(part);
      errBytes += part.length;
    });

    child.on('close', (code, signal) => {
      clearTimeout(timer);
      finish({
        code,
        signal,
        stdout: Buffer.concat(outChunks).toString('utf8'),
        stderr: Buffer.concat(errChunks).toString('utf8'),
        timedOut,
        overflow,
      });
    });

    child.stdin.on('error', () => {
      /* 子进程提前退出时的 EPIPE 忽略，错误由 close/error 流程处理 */
    });
    try {
      if (input !== undefined) child.stdin.end(input, 'utf8');
      else child.stdin.end();
    } catch {
      /* ignore */
    }
  });
}

function cleanDetail(raw: string): string {
  return String(raw || '').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, ' ').trim().slice(0, 500);
}

interface ReadFailure {
  ok: false;
  missing: boolean;
  detail: string;
}
type ReadResult = { ok: true; text: string } | ReadFailure;

async function readCrontab(bin: string): Promise<ReadResult> {
  const r = await runCrontab(bin, ['-l']);
  if (r.errorCode === 'ENOENT') return { ok: false, missing: true, detail: 'crontab command not found' };
  if (r.errorCode) {
    return { ok: false, missing: false, detail: cleanDetail(r.errorMessage || `Failed to run crontab: ${r.errorCode}`) };
  }
  if (r.timedOut) return { ok: false, missing: false, detail: 'crontab -l timed out' };
  if (r.overflow) return { ok: false, missing: false, detail: 'crontab output is too large' };
  if (r.code === 0) return { ok: true, text: r.stdout };
  const err = cleanDetail(r.stderr);
  if (/no crontab for/i.test(err) || /^no crontab\b/i.test(err)) return { ok: true, text: '' };
  return {
    ok: false,
    missing: false,
    detail: err || `crontab -l exited with code ${r.code === null ? `signal ${r.signal || 'unknown'}` : r.code}`,
  };
}

interface WriteFailure {
  ok: false;
  missing: boolean;
  detail: string;
}

async function writeCrontab(bin: string, text: string): Promise<{ ok: true } | WriteFailure> {
  const r = await runCrontab(bin, ['-'], text);
  if (r.errorCode === 'ENOENT') return { ok: false, missing: true, detail: 'crontab command not found' };
  if (r.errorCode) {
    return { ok: false, missing: false, detail: cleanDetail(r.errorMessage || `Failed to run crontab: ${r.errorCode}`) };
  }
  if (r.timedOut) return { ok: false, missing: false, detail: 'crontab - timed out' };
  if (r.code === 0) return { ok: true };
  const err = cleanDetail(r.stderr);
  return {
    ok: false,
    missing: false,
    detail: err || `crontab - exited with code ${r.code === null ? `signal ${r.signal || 'unknown'}` : r.code}`,
  };
}

/* ---------- 写操作串行化 ---------- */

let writeTail: Promise<unknown> = Promise.resolve();

function enqueueWrite<T>(fn: () => Promise<T>): Promise<T> {
  const run = writeTail.then(fn, fn);
  writeTail = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

/**
 * 写操作统一流程：互斥 → 读取并校验 revision → 文本变换 → 体积校验 → 写入 → 重读生成快照。
 * revision 不匹配时返回 409 并附带最新快照，不执行写入。
 */
async function mutateCrontab(
  revision: string,
  transform: (text: string) => string | Promise<string>
): Promise<ScheduleState> {
  const bin = crontabBin();
  return enqueueWrite(async () => {
    const read = await readCrontab(bin);
    if (!read.ok) {
      if (read.missing) throw new ScheduleApiError(503, 'unsupported', 'crontab command not found');
      throw new ScheduleApiError(502, 'crontab-failed', read.detail);
    }
    if (crontabRevision(read.text) !== revision) {
      throw new ScheduleApiError(409, 'conflict', 'The system crontab was modified outside Schedule', {
        state: buildStateFromText(read.text),
      });
    }
    const nextText = await transform(read.text);
    if (Buffer.byteLength(nextText, 'utf8') > MAX_CRONTAB_BYTES) {
      throw new ScheduleApiError(413, 'crontab-too-large', `Crontab must be at most ${MAX_CRONTAB_BYTES} bytes`);
    }
    const wrote = await writeCrontab(bin, nextText);
    if (!wrote.ok) {
      if (wrote.missing) throw new ScheduleApiError(503, 'unsupported', 'crontab command not found');
      throw new ScheduleApiError(502, 'crontab-failed', wrote.detail);
    }
    const after = await readCrontab(bin);
    if (!after.ok) {
      if (after.missing) throw new ScheduleApiError(502, 'crontab-failed', 'crontab disappeared after write');
      throw new ScheduleApiError(502, 'crontab-failed', after.detail);
    }
    return buildStateFromText(after.text);
  });
}

/* ---------- 请求体解析与字段校验 ---------- */

async function readJsonBody(req: Req): Promise<JsonObject> {
  let raw: string;
  try {
    raw = await readBody(req, 64 * 1024);
  } catch {
    throw new ScheduleApiError(400, 'bad-body', 'Invalid request body');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw || '{}');
  } catch {
    throw new ScheduleApiError(400, 'bad-body', 'Invalid request body');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new ScheduleApiError(400, 'bad-body', 'Invalid request body');
  }
  return parsed as JsonObject;
}

function requireRevision(body: JsonObject): string {
  const rev = body.revision;
  if (typeof rev !== 'string' || !REVISION_RE.test(rev)) {
    throw new ScheduleApiError(400, 'invalid-revision', 'A valid revision is required', { field: 'revision' });
  }
  return rev;
}

function parseEnabled(raw: unknown): boolean | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== 'boolean') {
    throw new ScheduleApiError(400, 'invalid-enabled', 'Enabled must be a boolean', { field: 'enabled' });
  }
  return raw;
}

function expandHome(raw: string): string {
  if (raw === '~') return os.homedir();
  if (raw.startsWith('~/')) return path.join(os.homedir(), raw.slice(2));
  return raw;
}

async function validateScriptPath(rawPath: unknown): Promise<string> {
  if (typeof rawPath !== 'string') {
    throw new ScheduleApiError(400, 'invalid-script', 'Script path is required', { field: 'scriptPath' });
  }
  const trimmed = rawPath.trim();
  if (!trimmed) {
    throw new ScheduleApiError(400, 'invalid-script', 'Script path is required', { field: 'scriptPath' });
  }
  if (trimmed.length > 1024) {
    throw new ScheduleApiError(400, 'invalid-script', 'Script path is too long', { field: 'scriptPath' });
  }
  if (/[\x00-\x1f\x7f]/.test(trimmed)) {
    throw new ScheduleApiError(400, 'invalid-script', 'Script path contains control characters', { field: 'scriptPath' });
  }
  const expanded = expandHome(trimmed);
  if (!path.isAbsolute(expanded)) {
    throw new ScheduleApiError(400, 'invalid-script', 'Script path must be absolute or start with ~/', {
      field: 'scriptPath',
    });
  }
  let real: string;
  try {
    real = await fsp.realpath(expanded);
  } catch {
    throw new ScheduleApiError(400, 'invalid-script', 'Script not found', { field: 'scriptPath' });
  }
  if (/[\x00-\x1f\x7f]/.test(real)) {
    throw new ScheduleApiError(400, 'invalid-script', 'Resolved script path contains control characters', {
      field: 'scriptPath',
    });
  }
  try {
    const st = await fsp.stat(real);
    if (!st.isFile()) {
      throw new ScheduleApiError(400, 'invalid-script', 'Script must be a regular file', { field: 'scriptPath' });
    }
    await fsp.access(real, fs.constants.X_OK);
  } catch (e) {
    if (e instanceof ScheduleApiError) throw e;
    throw new ScheduleApiError(400, 'invalid-script', 'Script is not executable', { field: 'scriptPath' });
  }
  return real;
}

async function parseTaskPayload(body: JsonObject): Promise<{
  name: string;
  expression: string;
  command: string;
  enabled: boolean | undefined;
}> {
  const name = validateTaskName(body.name);
  if (!name.ok) throw new ScheduleApiError(400, 'invalid-name', name.error, { field: 'name' });

  const expression = validateTaskExpression(body.expression);
  if (!expression.ok) {
    throw new ScheduleApiError(400, 'invalid-expression', expression.error, {
      field: expression.field || 'expression',
    });
  }

  const enabled = parseEnabled(body.enabled);

  const mode = body.mode;
  if (mode !== 'command' && mode !== 'script') {
    throw new ScheduleApiError(400, 'invalid-mode', 'Mode must be "command" or "script"', { field: 'mode' });
  }

  let command = '';
  if (mode === 'command') {
    const checked = validateTaskCommand(body.command);
    if (!checked.ok) throw new ScheduleApiError(400, 'invalid-command', checked.error, { field: 'command' });
    command = checked.value;
  } else {
    const realPath = await validateScriptPath(body.scriptPath);
    const args = validateScriptArgs(body.scriptArgs);
    if (!args.ok) throw new ScheduleApiError(400, 'invalid-script', args.error, { field: 'scriptArgs' });
    const built = buildScriptCommand(realPath, args.value);
    const checked = validateTaskCommand(built);
    if (!checked.ok) throw new ScheduleApiError(400, 'invalid-command', checked.error, { field: 'command' });
    command = checked.value;
  }

  return { name: name.value, expression: expression.value, command, enabled };
}

/* ---------- 业务处理 ---------- */

async function handleGet(res: Res): Promise<void> {
  if (!scheduleEnabled()) {
    return send(res, 200, emptyState({ enabled: false, reason: 'Schedule disabled' }));
  }
  if (process.platform !== 'linux') {
    return send(res, 200, emptyState({ enabled: true, reason: 'Linux only' }));
  }
  const read = await readCrontab(crontabBin());
  if (!read.ok) {
    if (read.missing) {
      return send(res, 200, emptyState({ enabled: true, reason: 'crontab command not found' }));
    }
    throw new ScheduleApiError(502, 'crontab-failed', read.detail);
  }
  return send(res, 200, buildStateFromText(read.text));
}

async function handlePreview(req: Req, res: Res): Promise<void> {
  ensureEnabled();
  const body = await readJsonBody(req);
  const raw = typeof body.expression === 'string' ? body.expression : '';
  const checked = validateCronExpression(raw);
  if (!checked.valid) {
    return send(res, 200, { valid: false, error: checked.error, field: checked.field || 'expression', nextRuns: [] });
  }
  return send(res, 200, { valid: true, nextRuns: nextRuns(raw.trim(), Date.now(), 3) });
}

async function handleCreate(req: Req, res: Res): Promise<void> {
  ensureEnabled();
  ensureLinux();
  const body = await readJsonBody(req);
  const revision = requireRevision(body);
  const fields = await parseTaskPayload(body);
  await ensureScheduleHook();
  const state = await mutateCrontab(revision, (text) => {
    const parsed = parseCrontab(text);
    if (parsed.tasks.length >= MAX_TASKS) {
      throw new ScheduleApiError(400, 'too-many-tasks', `At most ${MAX_TASKS} managed tasks are allowed`);
    }
    const id = createTaskId(new Set(parsed.tasks.map((t) => t.id)));
    return appendTask(
      text,
      {
        id,
        name: fields.name,
        expression: fields.expression,
        command: fields.command,
        enabled: fields.enabled ?? true,
      },
      scheduleRenderOptions()
    );
  });
  return send(res, 200, state);
}

async function handleUpdate(req: Req, res: Res, id: string): Promise<void> {
  ensureEnabled();
  ensureLinux();
  const body = await readJsonBody(req);
  const revision = requireRevision(body);
  const fields = await parseTaskPayload(body);
  await ensureScheduleHook();
  const state = await mutateCrontab(revision, (text) => {
    const parsed = parseCrontab(text);
    const existing = parsed.tasks.find((t) => t.id === id);
    if (!existing) throw new ScheduleApiError(404, 'not-found', 'Task not found');
    const r = updateTask(
      text,
      id,
      {
        name: fields.name,
        expression: fields.expression,
        command: fields.command,
        enabled: fields.enabled ?? existing.enabled,
      },
      scheduleRenderOptions()
    );
    if (!r.ok) throw new ScheduleApiError(404, 'not-found', 'Task not found');
    return r.text;
  });
  return send(res, 200, state);
}

async function handleDelete(req: Req, res: Res, id: string): Promise<void> {
  ensureEnabled();
  ensureLinux();
  const body = await readJsonBody(req);
  const revision = requireRevision(body);
  await ensureScheduleHook();
  const state = await mutateCrontab(revision, (text) => {
    const r = deleteTask(text, id, scheduleRenderOptions());
    if (!r.ok) throw new ScheduleApiError(404, 'not-found', 'Task not found');
    return r.text;
  });
  return send(res, 200, state);
}

async function handleImport(req: Req, res: Res): Promise<void> {
  ensureEnabled();
  ensureLinux();
  const body = await readJsonBody(req);
  const revision = requireRevision(body);
  if (!Array.isArray(body.entries)) {
    throw new ScheduleApiError(400, 'invalid-import', 'Entries must be an array', { field: 'entries' });
  }
  const entries = body.entries as ImportRequestEntry[];
  await ensureScheduleHook();
  const state = await mutateCrontab(revision, (text) => {
    const r = importUnmanaged(text, entries, scheduleRenderOptions());
    if (!r.ok) throw new ScheduleApiError(400, r.code, r.detail, { field: 'entries' });
    return r.text;
  });
  return send(res, 200, state);
}

/** 启动迁移：把旧版本没有执行 hook 的托管任务重渲染为带 hook 的包装形式（非 Linux/禁用时跳过） */
export async function migrateScheduleTaskHooks(): Promise<void> {
  if (!scheduleEnabled() || process.platform !== 'linux') return;
  await enqueueWrite(async () => {
    const bin = crontabBin();
    const read = await readCrontab(bin);
    if (!read.ok) return;
    const parsed = parseCrontab(read.text);
    if (parsed.tasks.length === 0) return;
    const nextText = renderTasksWithHooks(read.text, scheduleRenderOptions());
    if (nextText === read.text) return;
    if (Buffer.byteLength(nextText, 'utf8') > MAX_CRONTAB_BYTES) return;
    await ensureScheduleHook();
    const wrote = await writeCrontab(bin, nextText);
    if (!wrote.ok) console.warn('[schedule] 迁移任务执行钩子失败:', wrote.detail);
  });
}

export async function scheduleRoute(req: Req, res: Res, p: string, _url: URL): Promise<void> {
  const method = req.method || 'GET';
  try {
    if (p === '/api/schedule') {
      if (method !== 'GET') return send(res, 404, { error: 'not found' });
      return await handleGet(res);
    }
    if (p === '/api/schedule/preview') {
      if (method !== 'POST') return send(res, 404, { error: 'not found' });
      return await handlePreview(req, res);
    }
    if (p === '/api/schedule/import') {
      if (method !== 'POST') return send(res, 404, { error: 'not found' });
      return await handleImport(req, res);
    }
    if (p === '/api/schedule/tasks') {
      if (method !== 'POST') return send(res, 404, { error: 'not found' });
      return await handleCreate(req, res);
    }
    const m = /^\/api\/schedule\/tasks\/([^/]+)$/.exec(p);
    if (m) {
      let id = '';
      try {
        id = decodeURIComponent(m[1]);
      } catch {
        throw new ScheduleApiError(400, 'invalid-id', 'Invalid task id', { field: 'id' });
      }
      if (!TASK_ID_RE.test(id)) {
        throw new ScheduleApiError(400, 'invalid-id', 'Invalid task id', { field: 'id' });
      }
      if (method === 'PUT') return await handleUpdate(req, res, id);
      if (method === 'DELETE') return await handleDelete(req, res, id);
      return send(res, 404, { error: 'not found' });
    }
    return send(res, 404, { error: 'not found' });
  } catch (e) {
    if (e instanceof ScheduleApiError) {
      const out: Record<string, unknown> = { error: e.code, detail: e.message };
      if (e.field) out.field = e.field;
      if (e.state) out.state = e.state;
      return send(res, e.status, out);
    }
    console.error('[schedule] unexpected error:', e);
    return send(res, 500, { error: 'internal-error', detail: 'Schedule request failed' });
  }
}
