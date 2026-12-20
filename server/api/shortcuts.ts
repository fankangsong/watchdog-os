/**
 * 快捷指令 API（零依赖，统一 JWT 鉴权）。
 *
 *   GET    /api/shortcuts                         列表 + 启用状态 + 脚本根
 *   POST   /api/shortcuts                         新建卡片
 *   PUT    /api/shortcuts/:id                     编辑卡片
 *   DELETE /api/shortcuts/:id                     删除卡片与运行历史
 *   POST   /api/shortcuts/:id/run                 运行一次
 *   POST   /api/shortcuts/:id/stop                停止当前运行
 *   GET    /api/shortcuts/:id/runs                最近运行列表
 *   GET    /api/shortcuts/runs/:runId/log         按字节偏移增量读取日志
 *   GET    /api/shortcuts/files?path=             白名单目录浏览（仅目录 + 受支持脚本）
 *
 * 错误统一返回 { error: <机器码>, detail?: string }，前端映射成英文文案。
 */
'use strict';

import { promises as fsp } from 'node:fs';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { cfg, SHORTCUTS_ROOTS } from '../config';
import { readBody, send } from '../lib/http';
import type { Req, Res, JsonObject } from '../types';
import {
  MAX_SHORTCUTS,
  deleteRunsForShortcut,
  deleteShortcut,
  listRuns,
  readRun,
  readShortcut,
  readShortcuts,
  runDir,
  saveShortcut,
  type ShortcutRecord,
} from '../lib/shortcutsStore';
import {
  assertInterpreterAvailable,
  disabledReason,
  recoverRuns,
  resolveScriptPath,
  shortcutsEnabled,
  startRun,
  stopRun,
} from '../lib/shortcutsRunner';

const ID_RE = /^[A-Za-z0-9_-]{1,80}$/;
const SUPPORTED_EXTENSIONS = ['.sh', '.bash', '.py', '.js', '.mjs', '.cjs', '.ps1'];
const INTERPRETER_BY_EXT: Record<string, string> = {
  '.sh': 'Bash',
  '.bash': 'Bash',
  '.py': 'Python 3',
  '.js': 'Node.js',
  '.mjs': 'Node.js',
  '.cjs': 'Node.js',
  '.ps1': 'PowerShell',
};

interface PublicShortcut extends ShortcutRecord {
  runs: Awaited<ReturnType<typeof listRuns>>;
  activeRun: Awaited<ReturnType<typeof listRuns>>[number] | null;
  latestRun: Awaited<ReturnType<typeof listRuns>>[number] | null;
}

class ShortcutApiError extends Error {
  status: number;
  code: string;
  detail?: string;
  constructor(status: number, code: string, message: string, detail?: string) {
    super(message);
    this.status = status;
    this.code = code;
    this.detail = detail;
  }
}

function normalizePath(p: string): string {
  return process.platform === 'win32' ? p.toLowerCase() : p;
}

function allowedRoots(): string[] {
  return SHORTCUTS_ROOTS.map((root) => {
    try {
      return fs.realpathSync(root);
    } catch {
      return null;
    }
  }).filter((root): root is string => !!root);
}

function assertInsideRoot(realPath: string): void {
  const key = normalizePath(realPath);
  const inside = allowedRoots().some((root) => {
    const rootKey = normalizePath(root);
    // 根目录本身已带分隔符（/ 或 C:\）时不能再拼一个，否则其下所有路径都会被误判越界
    const prefix = rootKey.endsWith(path.sep) ? rootKey : rootKey + path.sep;
    return key === rootKey || key.startsWith(prefix);
  });
  if (!inside) throw new ShortcutApiError(403, 'outside-roots', 'Path is outside the allowed roots.');
}

async function readJsonBody(req: Req): Promise<JsonObject> {
  const raw = await readBody(req, 64 * 1024);
  try {
    return JSON.parse(raw || '{}') as JsonObject;
  } catch {
    throw new ShortcutApiError(400, 'bad-body', 'Invalid request body');
  }
}

function toShortcut(body: JsonObject, existing: ShortcutRecord | null): ShortcutRecord {
  const name = String(body.name ?? existing?.name ?? '').trim();
  if (!name) throw new ShortcutApiError(400, 'invalid-name', 'Enter a shortcut name.');
  if (name.length > 64) throw new ShortcutApiError(400, 'invalid-name', 'Use at most 64 characters.');

  const scriptPath = resolveScriptPath(body.scriptPath ?? existing?.scriptPath ?? '');
  assertInterpreterAvailable(scriptPath);
  const background = body.background != null ? !!body.background : !!existing?.background;

  return {
    id: existing?.id ?? '',
    name,
    scriptPath,
    background,
    interpreter: INTERPRETER_BY_EXT[path.extname(scriptPath).toLowerCase()] ?? '',
    createdAt: existing?.createdAt ?? Date.now(),
    updatedAt: Date.now(),
  };
}

async function listShortcutViews(): Promise<PublicShortcut[]> {
  const shortcuts = await readShortcuts();
  const out: PublicShortcut[] = [];
  for (const shortcut of shortcuts) {
    const runs = await listRuns(shortcut.id);
    out.push({
      ...shortcut,
      runs,
      activeRun: runs.find((run) => run.status === 'running') ?? null,
      latestRun: runs[0] ?? null,
    });
  }
  return out.sort((a, b) => b.updatedAt - a.updatedAt);
}

async function handleList(res: Res): Promise<void> {
  const enabled = shortcutsEnabled();
  const shortcuts = enabled ? await listShortcutViews() : [];
  return send(res, 200, {
    enabled,
    reason: enabled ? null : disabledReason(),
    platform: process.platform,
    roots: SHORTCUTS_ROOTS,
    shortcuts,
  });
}

async function handleCreate(req: Req, res: Res): Promise<void> {
  const body = await readJsonBody(req);
  const shortcut = toShortcut(body, null);
  const existing = await readShortcuts();
  if (existing.length >= MAX_SHORTCUTS) {
    throw new ShortcutApiError(409, 'too-many-shortcuts', 'Too many shortcuts.');
  }
  shortcut.id = `sc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  await saveShortcut(shortcut);
  return send(res, 200, shortcut);
}

async function handleUpdate(req: Req, res: Res, id: string): Promise<void> {
  const existing = await readShortcut(id);
  if (!existing) throw new ShortcutApiError(404, 'not-found', 'Shortcut not found.');
  const runs = await listRuns(existing.id);
  if (runs.some((run) => run.status === 'running')) {
    throw new ShortcutApiError(409, 'already-running', 'Stop the running shortcut before editing.');
  }
  const body = await readJsonBody(req);
  const shortcut = toShortcut(body, existing);
  await saveShortcut(shortcut);
  return send(res, 200, shortcut);
}

async function handleDelete(res: Res, id: string): Promise<void> {
  const existing = await readShortcut(id);
  if (!existing) throw new ShortcutApiError(404, 'not-found', 'Shortcut not found.');
  const runs = await listRuns(existing.id);
  if (runs.some((run) => run.status === 'running')) {
    throw new ShortcutApiError(409, 'already-running', 'Stop the running shortcut before deleting.');
  }
  await deleteShortcut(id);
  await deleteRunsForShortcut(id);
  return send(res, 200, { ok: true });
}

async function handleRun(res: Res, id: string): Promise<void> {
  const shortcut = await readShortcut(id);
  if (!shortcut) throw new ShortcutApiError(404, 'not-found', 'Shortcut not found.');
  const runs = await listRuns(shortcut.id);
  if (runs.some((run) => run.status === 'running')) {
    throw new ShortcutApiError(409, 'already-running', 'Shortcut is already running.');
  }
  const run = await startRun(shortcut);
  return send(res, 200, { run });
}

async function handleStop(res: Res, id: string): Promise<void> {
  const runs = await listRuns(id);
  const active = runs.find((run) => run.status === 'running');
  if (!active) {
    const latest = runs[0];
    if (!latest) throw new ShortcutApiError(404, 'not-found', 'No runs yet.');
    return send(res, 200, { run: latest });
  }
  return send(res, 200, { run: await stopRun(active) });
}

async function handleRuns(res: Res, id: string, url: URL): Promise<void> {
  const limit = Math.min(Math.max(Number(url.searchParams.get('limit') ?? 20) || 20, 1), cfg.shortcuts.historyLimit);
  const runs = await listRuns(id);
  return send(res, 200, { runs: runs.slice(0, limit) });
}

async function handleLog(res: Res, runId: string, url: URL): Promise<void> {
  const run = await readRun(runId);
  if (!run) throw new ShortcutApiError(404, 'not-found', 'Run not found.');
  const file = path.join(runDir(runId), 'log.txt');
  let buf = Buffer.alloc(0);
  try {
    buf = await fsp.readFile(file);
  } catch { /* 还没有输出 */ }

  const requestedOffset = Number(url.searchParams.get('offset') ?? 0) || 0;
  const offset = Math.min(Math.max(Math.floor(requestedOffset), 0), buf.length);
  const limit = Math.min(Math.max(Number(url.searchParams.get('limit') ?? 65536) || 65536, 1), 262144);
  const decoder = new StringDecoder('utf8');
  const text = decoder.write(buf.subarray(offset, offset + limit));
  const consumed = Buffer.byteLength(text, 'utf8');
  return send(res, 200, {
    text,
    nextOffset: offset + consumed,
    size: buf.length,
    truncated: run.truncated,
    running: run.status === 'running',
  });
}

async function handleFiles(res: Res, url: URL): Promise<void> {
  const roots = allowedRoots();
  if (roots.length === 0) throw new ShortcutApiError(503, 'no-roots', 'No allowed script roots are configured.');
  const raw = String(url.searchParams.get('path') ?? '').trim();
  const expanded = raw
    ? (raw === '~' || raw.startsWith('~/') || raw.startsWith('~\\')
        ? path.join(os.homedir(), raw.slice(2))
        : raw)
    : roots[0];
  let real: string;
  try {
    real = fs.realpathSync(expanded);
  } catch {
    throw new ShortcutApiError(400, 'bad-path', 'Folder not found.');
  }
  const st = fs.statSync(real);
  if (!st.isDirectory()) real = path.dirname(real);
  assertInsideRoot(real);

  const entries: Array<{
    name: string;
    path: string;
    type: 'dir' | 'file';
    selectable: boolean;
    interpreter?: string;
  }> = [];
  const dirents = await fsp.readdir(real, { withFileTypes: true });
  for (const dirent of dirents) {
    const full = path.join(real, dirent.name);
    if (dirent.isDirectory()) {
      entries.push({ name: dirent.name, path: full, type: 'dir', selectable: false });
      continue;
    }
    const ext = path.extname(dirent.name).toLowerCase();
    if (SUPPORTED_EXTENSIONS.includes(ext)) {
      entries.push({
        name: dirent.name,
        path: full,
        type: 'file',
        selectable: true,
        interpreter: INTERPRETER_BY_EXT[ext],
      });
    }
  }
  entries.sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name) : a.type === 'dir' ? -1 : 1));

  const parentPath = path.dirname(real);
  const parentInside = allowedRoots().some((root) => {
    const key = normalizePath(parentPath);
    const rootKey = normalizePath(root);
    const prefix = rootKey.endsWith(path.sep) ? rootKey : rootKey + path.sep;
    return key === rootKey || key.startsWith(prefix);
  });
  return send(res, 200, {
    path: real,
    parent: parentInside ? parentPath : null,
    entries,
  });
}

export async function shortcutsRoute(req: Req, res: Res, p: string, url: URL): Promise<void> {
  const method = req.method || 'GET';
  try {
    if (!shortcutsEnabled()) {
      if (p === '/api/shortcuts' && method === 'GET') return handleList(res);
      return send(res, 503, { error: 'Shortcuts disabled' });
    }

    if (p === '/api/shortcuts') {
      if (method === 'GET') return await handleList(res);
      if (method === 'POST') return await handleCreate(req, res);
      return send(res, 404, { error: 'not found' });
    }

    if (p === '/api/shortcuts/files' && method === 'GET') return await handleFiles(res, url);

    const runLogMatch = /^\/api\/shortcuts\/runs\/([^/]+)\/log$/.exec(p);
    if (runLogMatch && method === 'GET') return await handleLog(res, decodeURIComponent(runLogMatch[1]), url);

    const idMatch = /^\/api\/shortcuts\/([^/]+)(\/runs|\/run|\/stop)?$/.exec(p);
    if (idMatch) {
      const id = decodeURIComponent(idMatch[1]);
      if (!ID_RE.test(id)) throw new ShortcutApiError(400, 'bad-id', 'Invalid shortcut id.');
      if (method === 'PUT') return await handleUpdate(req, res, id);
      if (method === 'DELETE') return await handleDelete(res, id);
      if (method === 'POST' && idMatch[2] === '/run') return await handleRun(res, id);
      if (method === 'POST' && idMatch[2] === '/stop') return await handleStop(res, id);
      if (method === 'GET' && idMatch[2] === '/runs') return await handleRuns(res, id, url);
      return send(res, 404, { error: 'not found' });
    }

    return send(res, 404, { error: 'not found' });
  } catch (e) {
    const code = (e as { code?: unknown } | null)?.code;
    if (typeof code === 'string') {
      const status = code === 'outside-roots' || code === 'not-readable' ? 403
        : code === 'too-many-active' || code === 'already-running' || code === 'too-many-shortcuts' ? 409
          : code === 'script-not-found' ? 404
            : 400;
      return send(res, status, { error: code, detail: (e as Error).message });
    }
    return send(res, 500, { error: 'Shortcuts request failed' });
  }
}
