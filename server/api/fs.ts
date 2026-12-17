/**
 * 文件管理模块（FinderApp / EditorApp 数据源，零依赖 fs API）：
 * 目录浏览 / 文本读写 / 原始流下载 / 流式上传 / mkdir / delete / rename / 递归复制 / 收藏夹。
 * 从 server.js 原样搬移（原 1218-1606 行），函数体不变；
 * 收藏夹持久化在用户目录（~/.watchdog-os/data.json，经 lib/userdata 合并写保留其它键），与项目目录无关。
 */
'use strict';

import fs from 'node:fs';
import { promises as fsp } from 'node:fs';
import type { Stats } from 'node:fs';
import path from 'node:path';
import { readBody, send } from '../lib/http';
import { loadUserData, saveUserData } from '../lib/userdata';
import { MOUNTS_DIR } from '../config';
import { mountedSet } from './mounts';
import type { Req, Res, JsonObject } from '../types';

/** 前端预览能力标记：image 内联图 / markdown 渲染 / text 编辑器 / pdf 内建 viewer / docx 前端渲染 / none 仅下载 */
export type FsPreviewKind = 'none' | 'image' | 'pdf' | 'docx' | 'markdown' | 'text';

/** 目录/文件条目 */
export interface FsEntry {
  name: string;
  path: string;
  type: 'dir' | 'file';
  size: number;
  mtime: number;
  mode: string;
  previewable: FsPreviewKind;
  network?: string;
}

/** GET /api/fs/list 响应数据形状 */
export interface FsListResult {
  path: string;
  roots: string[];
  entries: FsEntry[];
}

/** 文本文件读取结果：正常内容 / 超限 tooLarge / 二进制 binary 三选一 */
export interface FsRouteResult {
  size: number;
  mtime: number;
  tooLarge?: boolean;
  binary?: boolean;
  content?: string;
}

/* 允许浏览的根目录：默认 Windows 列出项目所在盘符与 C 盘，POSIX 为根目录；
   可用环境变量 FS_ROOTS 覆盖（按 path.delimiter 分隔，如 "C:\;D:\" 或 "/data:/home"）。 */
const FS_ROOTS: string[] = (() => {
  const raw = process.env.FS_ROOTS;
  const list = (raw
    ? raw.split(path.delimiter)
    : process.platform === 'win32'
      ? [process.cwd().slice(0, 3), 'C:\\']
      : ['/']
  )
    .map((s) => s.trim())
    .filter(Boolean)
    .map((r) => path.resolve(r));
  const out: string[] = [];
  const seen = new Set<string>();
  for (const r of list) {
    const key = process.platform === 'win32' ? r.toLowerCase() : r;
    if (!seen.has(key)) {
      seen.add(key);
      out.push(r);
    }
  }
  // 网络挂载父目录并入白名单：远程共享经 mount 挂到 MOUNTS_DIR/<id> 后即为普通本地目录，
  // Files 用同一套 node:fs 操作它。挂载点本身由 mounts.js 严格限制为 MOUNTS_DIR 的直接子目录。
  if (process.platform !== 'win32' && !out.some((r) => r === MOUNTS_DIR || r.startsWith(MOUNTS_DIR + path.sep) || MOUNTS_DIR.startsWith(r + path.sep))) {
    out.push(MOUNTS_DIR);
  }
  return out;
})();

const FS_MAX_TEXT = 2 * 1024 * 1024;    // 文本读取/保存上限 2MB
const FS_MAX_UPLOAD = 50 * 1024 * 1024; // 上传单文件上限 50MB
const FS_FAV_MAX = 100;                 // 收藏夹条目上限

/* 图片扩展名：raw 接口唯一允许内联输出的类型（其余一律 attachment 下载，防止内联 HTML/XSS） */
const FS_IMAGE_EXT = ['.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.ico', '.avif', '.svg'];
/* 视为文本的扩展名（决定前端“可预览/可编辑”提示；read 接口对任何文件都会再做二进制嗅探兜底） */
const FS_TEXT_EXT = new Set([
  '.txt', '.log', '.md', '.markdown', '.json', '.yaml', '.yml', '.toml', '.ini', '.cfg', '.conf',
  '.xml', '.html', '.htm', '.css', '.scss', '.less', '.js', '.mjs', '.cjs', '.jsx', '.ts', '.tsx',
  '.py', '.rb', '.go', '.rs', '.java', '.kt', '.c', '.h', '.cpp', '.hpp', '.cs', '.php', '.sh',
  '.bash', '.zsh', '.fish', '.ps1', '.psm1', '.sql', '.properties', '.gradle', '.cmake',
  '.vue', '.svelte', '.astro', '.graphql', '.proto', '.patch', '.diff', '.csv', '.service',
]);
const FS_RAW_MIME: Record<string, string> = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.webp': 'image/webp', '.svg': 'image/svg+xml', '.bmp': 'image/bmp', '.ico': 'image/x-icon',
  '.avif': 'image/avif', '.pdf': 'application/pdf',
};

/** 解析用户传入路径为绝对路径（统一 resolve 规范化防穿越），非法返回 null */
function fsResolve(raw: unknown): string | null {
  if (raw == null) return null;
  let p: string;
  try {
    p = decodeURIComponent(String(raw));
  } catch {
    return null;
  }
  p = p.trim().replace(/\u0000/g, '');
  if (!p) return null;
  return path.resolve(p);
}

/**
 * 解析 JSON body 里的路径：与 fsResolve 相同的规范化，但**不做 URL 解码**。
 * JSON body 是结构化数据，文件名里的 `%` 是字面量（`50% off.zip`）；
 * 对它 decodeURIComponent 会解码成 `  off.zip`，孤立的 `%` 直接抛错导致 403。
 */
function fsResolveRaw(raw: unknown): string | null {
  if (raw == null) return null;
  const p = String(raw).trim().replace(/\u0000/g, '');
  if (!p) return null;
  return path.resolve(p);
}

/** 校验绝对路径位于允许的根之内（Windows 根比较不区分大小写） */
function fsAllowed(abs: string): boolean {
  const norm = process.platform === 'win32' ? abs.toLowerCase() : abs;
  return FS_ROOTS.some((root) => {
    const r = process.platform === 'win32' ? root.toLowerCase() : root;
    if (r === '/' || r === path.sep) return norm.startsWith('/');
    const rr = r.endsWith(path.sep) ? r : r + path.sep;
    return norm === r || norm.startsWith(rr);
  });
}

/** 判断路径是否为允许根目录本身（根目录不可删除/重命名） */
function fsIsRoot(abs: string): boolean {
  const norm = process.platform === 'win32' ? abs.toLowerCase() : abs;
  return FS_ROOTS.some((root) => (process.platform === 'win32' ? root.toLowerCase() : root) === norm);
}

/** Unix 风格权限串，如 rwxr-xr-x */
function fsModeString(mode: number): string {
  const s = 'rwxrwxrwx';
  let out = '';
  for (let i = 0; i < 9; i++) out += (mode >> (8 - i)) & 1 ? s[i] : '-';
  return out;
}

/** 前端预览能力标记：image 内联图 / markdown 渲染 / text 编辑器 / pdf 内建 viewer / docx 前端渲染 / none 仅下载 */
function fsPreviewKind(name: string, isDir: boolean): FsPreviewKind {
  if (isDir) return 'none';
  const base = path.basename(name);
  const ext = path.extname(base).toLowerCase();
  if (FS_IMAGE_EXT.includes(ext)) return 'image';
  if (ext === '.pdf') return 'pdf';
  if (ext === '.docx') return 'docx';
  if (ext === '.md' || ext === '.markdown') return 'markdown';
  if (FS_TEXT_EXT.has(ext)) return 'text';
  // 无扩展名（Makefile/LICENSE）与点文件（.env/.gitignore）多为文本，read 接口有二进制嗅探兜底
  if (!ext || base.startsWith('.')) return 'text';
  return 'none';
}

function fsEntryFromStat(baseDir: string, name: string, st: Stats): FsEntry {
  const isDir = st.isDirectory();
  return {
    name,
    path: path.join(baseDir, name),
    type: isDir ? 'dir' : 'file',
    size: isDir ? 0 : st.size,
    mtime: Math.floor(st.mtimeMs),
    mode: fsModeString(st.mode),
    previewable: fsPreviewKind(name, isDir),
  };
}

/** 目录在前、名称自然排序（数字感知，config10 排在 config2 之后） */
function fsSortEntries(list: FsEntry[]): void {
  list.sort((a, b) =>
    a.type !== b.type
      ? a.type === 'dir' ? -1 : 1
      : a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' })
  );
}

/** 清洗文件/目录名：仅取 basename，剔除分隔符与控制字符；非法返回 null */
function fsSafeName(raw: unknown): string | null {
  const base = path
    .basename(String(raw == null ? '' : raw))
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '')
    .trim();
  if (!base || base === '.' || base === '..') return null;
  return base;
}

/** 读取小体积 JSON body；解析失败返回 null */
async function fsJson(req: Req): Promise<JsonObject | null> {
  try {
    return JSON.parse((await readBody(req, 64 * 1024)) || '{}') as JsonObject;
  } catch {
    return null;
  }
}

/** 流式接收请求 body 写入目标文件（限 maxBytes），返回写入字节数；中途失败清理半截文件 */
function fsReceiveFile(req: Req, destAbs: string, maxBytes: number): Promise<number> {
  return new Promise((resolve, reject) => {
    let size = 0;
    let settled = false;
    const out = fs.createWriteStream(destAbs, { flags: 'w' });
    const fail = (err: Error): void => {
      if (settled) return;
      settled = true;
      out.destroy();
      fsp.unlink(destAbs).catch(() => {});
      req.resume();
      reject(err);
    };
    req.on('data', (c: Buffer) => {
      if (settled) return;
      size += c.length;
      if (size > maxBytes) return fail(new Error('上传超过大小限制'));
      if (!out.write(c)) {
        req.pause();
        out.once('drain', () => req.resume());
      }
    });
    req.on('end', () => {
      out.end(() => {
        if (settled) return;
        settled = true;
        resolve(size);
      });
    });
    req.on('error', fail);
    out.on('error', fail);
  });
}

/** 读取文本文件：超限（tooLarge）或二进制（含 NUL 字节，binary）时返回标记而不返回内容 */
async function fsReadText(abs: string): Promise<FsRouteResult> {
  const st = await fsp.stat(abs);
  if (!st.isFile()) throw Object.assign(new Error('Not a regular file'), { code: 'EISDIR' });
  const meta = { size: st.size, mtime: Math.floor(st.mtimeMs) };
  if (st.size > FS_MAX_TEXT) return { ...meta, tooLarge: true };
  const buf = await fsp.readFile(abs);
  if (buf.subarray(0, 8192).includes(0)) return { ...meta, binary: true };
  return { ...meta, content: buf.toString('utf8') };
}

/** 目标已存在时按 Finder 惯例追加编号：name 2 / name 3 …（后缀插在扩展名前，不覆盖既有文件）；超限返回 null。
 *  与 fsFreeDest 的区别：浏览器下载/复制用 " copy"，解压出的文件夹用 " 2"（对齐 macOS 归档工具习惯）。 */
async function fsFreeNumbered(dir: string, name: string): Promise<string | null> {
  if (!(await fsp.stat(path.join(dir, name)).catch(() => null))) return path.join(dir, name);
  const ext = path.extname(name);
  const stem = ext ? name.slice(0, -ext.length) : name;
  for (let i = 2; i <= 1000; i++) {
    const dest = path.join(dir, `${stem} ${i}${ext}`);
    if (!(await fsp.stat(dest).catch(() => null))) return dest;
  }
  return null;
}

/** 递归复制文件/目录（顺序执行，避免大目录一次性阻塞事件循环）。
 *  符号链接按链接本身复制（防环）；Windows 无符号链接权限（EPERM）时回退为复制目标内容。 */
async function fsCopyTree(src: string, dest: string): Promise<void> {
  let st = await fsp.lstat(src);
  if (st.isSymbolicLink()) {
    try {
      await fsp.symlink(await fsp.readlink(src), dest);
      return;
    } catch (e) {
      if (!e || ((e as NodeJS.ErrnoException).code !== 'EPERM' && (e as NodeJS.ErrnoException).code !== 'EACCES')) throw e;
      st = await fsp.stat(src); // 回退：按链接目标内容复制
    }
  }
  if (st.isDirectory()) {
    await fsp.mkdir(dest, { recursive: true });
    for (const n of await fsp.readdir(src)) {
      await fsCopyTree(path.join(src, n), path.join(dest, n));
    }
    return;
  }
  if (st.isFile()) {
    await fsp.copyFile(src, dest);
    return;
  }
  throw Object.assign(new Error('Unsupported file type'), { code: 'ENOTSUP' });
}

/** 目标已存在时按 Finder 惯例取不冲突名：name copy / name copy 2 …（后缀插在扩展名之前）；超限返回 null */
async function fsFreeDest(dir: string, name: string): Promise<string | null> {
  if (!(await fsp.stat(path.join(dir, name)).catch(() => null))) return path.join(dir, name);
  const ext = path.extname(name);
  const stem = ext ? name.slice(0, -ext.length) : name;
  for (let i = 1; i <= 1000; i++) {
    const dest = path.join(dir, `${stem} copy${i > 1 ? ` ${i}` : ''}${ext}`);
    if (!(await fsp.stat(dest).catch(() => null))) return dest;
  }
  return null;
}

/* 收藏夹：持久化到用户目录 ~/.watchdog-os/data.json 的 favorites 键（惰性加载；
   写经 lib/userdata 合并落盘，保留文件内其它模块的键） */
async function fsLoadFavorites(): Promise<string[]> {
  const data = await loadUserData() as unknown as JsonObject;
  return Array.isArray(data.favorites) ? data.favorites.filter((x: unknown): x is string => typeof x === 'string') : [];
}

async function fsSaveFavorites(list: string[]): Promise<void> {
  await saveUserData({ favorites: list });
}

/** 文件管理 API 分发（进入前已完成 checkAuth，路径均已剥离 BASE 前缀） */
async function fsRoute(req: Req, res: Res, p: string, url: URL): Promise<void> {
  try {
    const q = url.searchParams;
    const method = req.method || 'GET';

    /* GET /api/fs/list：列目录；不传 path 时返回允许的根列表（供目录树初始化） */
    if (p === '/api/fs/list' && method === 'GET') {
      const raw = q.get('path');
      if (!raw || !raw.trim()) {
        // MOUNTS_DIR 仍留在 FS_ROOTS 供路径校验（watchdog 自带挂载能力保留），
        // 但不再作为与根目录平级的 "Network" 磁盘条目展示：远程目录已改由系统
        // fstab automount 挂在 /mnt 下，沿正常目录树进入即可。
        const entries: FsEntry[] = FS_ROOTS.filter((r) => r !== MOUNTS_DIR).map((r) => ({
          name: process.platform === 'win32' ? r : '根目录',
          path: r,
          type: 'dir',
          size: 0,
          mtime: 0,
          mode: '',
          previewable: 'none',
        }));
        // 已挂载的网络连接以其配置名作为磁盘条目直接列在根视图（点击即进入远程目录）。
        // 读取失败静默降级——网络挂载状态不该影响根目录浏览。
        try {
          const data = await loadUserData() as unknown as JsonObject;
          const conns: unknown[] = Array.isArray(data.mounts) ? data.mounts : [];
          const mounted = await mountedSet();
          for (const c of conns) {
            const conn = c as JsonObject;
            const mp = path.join(MOUNTS_DIR, String(conn.id || ''));
            if (!mounted.has(mp)) continue;
            entries.push({
              name: String(conn.name || conn.protocol || 'Network'),
              path: mp,
              type: 'dir',
              size: 0,
              mtime: 0,
              mode: '',
              previewable: 'none',
              network: conn.protocol as string, // 前端据此显示网络磁盘图标
            });
          }
        } catch { /* 挂载状态读取失败不影响根列表 */ }
        return send(res, 200, { path: '', roots: FS_ROOTS, entries });
      }
      const abs = fsResolve(raw);
      if (!abs || !fsAllowed(abs)) return send(res, 403, { error: 'Path is outside the allowed roots' });
      const st = await fsp.stat(abs).catch(() => null);
      if (!st) return send(res, 404, { error: 'Folder does not exist' });
      if (!st.isDirectory()) return send(res, 400, { error: 'Not a folder' });
      const items = await fsp.readdir(abs, { withFileTypes: true }).catch(() => null);
      if (!items) return send(res, 403, { error: 'Folder is not readable (permission denied)' });
      const entries: FsEntry[] = [];
      for (const it of items) {
        // stat 失败（悬空软链 / 无权限）的条目直接跳过
        const st2 = await fsp.stat(path.join(abs, it.name)).catch(() => null);
        if (st2) entries.push(fsEntryFromStat(abs, it.name, st2));
      }
      fsSortEntries(entries);
      return send(res, 200, { path: abs, roots: FS_ROOTS, entries });
    }

    /* GET /api/fs/read：读文本（2MB 上限 + NUL 二进制嗅探） */
    if (p === '/api/fs/read' && method === 'GET') {
      const abs = fsResolve(q.get('path'));
      if (!abs || !fsAllowed(abs)) return send(res, 403, { error: 'Path is outside the allowed roots' });
      const st = await fsp.stat(abs).catch(() => null);
      if (!st) return send(res, 404, { error: 'File does not exist' });
      if (!st.isFile()) return send(res, 400, { error: 'Not a regular file' });
      const info = await fsReadText(abs);
      return send(res, 200, { path: abs, name: path.basename(abs), ...info });
    }

    /* GET /api/fs/raw：原始文件流。图片与 .pdf 允许内联（<img> 预览 / 浏览器内建 PDF viewer），
       其余一律 attachment 下载（防内联 HTML/XSS；docx 无需 inline，前端 fetch 读 body 不受 attachment 影响）。
       注意：不设 Content-Length —— ReFS/Dev Drive 上刚写入文件的 stat.size 可能是
       预分配值（元数据延迟），按实际流读取到 EOF 输出（chunked）才不会截断或虚报。 */
    if (p === '/api/fs/raw' && method === 'GET') {
      const abs = fsResolve(q.get('path'));
      if (!abs || !fsAllowed(abs)) return send(res, 403, { error: 'Path is outside the allowed roots' });
      const st = await fsp.stat(abs).catch(() => null);
      if (!st || !st.isFile()) return send(res, 404, { error: 'File does not exist' });
      const ext = path.extname(abs).toLowerCase();
      const inline = (FS_IMAGE_EXT.includes(ext) || ext === '.pdf') && q.get('download') !== '1';
      res.writeHead(200, {
        'Content-Type': inline ? FS_RAW_MIME[ext] || 'application/octet-stream' : 'application/octet-stream',
        'Cache-Control': 'no-store',
        'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(path.basename(abs))}`,
      });
      const stream = fs.createReadStream(abs);
      stream.on('error', () => res.destroy());
      // 客户端中途断开（关预览/取消请求）时销毁读流并释放 fd：
      // 否则反复"图片没传完就关窗"会累积未关闭的文件句柄，触及上限后连列目录都会失败。
      res.on('close', () => stream.destroy());
      stream.pipe(res);
      return;
    }

    /* PUT /api/fs/write：保存文本内容（body 为 UTF-8 原文）。
       ?create=1 为「新建文件」语义：目标已存在时返回 409，避免误覆盖已有内容。 */
    if (p === '/api/fs/write' && method === 'PUT') {
      const abs = fsResolve(q.get('path'));
      if (!abs || !fsAllowed(abs)) return send(res, 403, { error: 'Path is outside the allowed roots' });
      if (q.get('create') === '1') {
        const exists = await fsp.stat(abs).catch(() => null);
        if (exists) return send(res, 409, { error: 'File already exists' });
      }
      let body: string;
      try {
        body = await readBody(req, FS_MAX_TEXT + 1);
      } catch {
        return send(res, 413, { error: 'Content exceeds the size limit' });
      }
      if (Buffer.byteLength(body, 'utf8') > FS_MAX_TEXT) return send(res, 413, { error: 'Content exceeds the size limit' });
      await fsp.writeFile(abs, body, 'utf8');
      const st = await fsp.stat(abs);
      return send(res, 200, { ok: true, path: abs, size: st.size, mtime: Math.floor(st.mtimeMs) });
    }

    /* POST /api/fs/upload：raw body 流式上传到 path 目录下（?name= 文件名，?overwrite=1 覆盖） */
    if (p === '/api/fs/upload' && method === 'POST') {
      const abs = fsResolve(q.get('path'));
      if (!abs || !fsAllowed(abs)) return send(res, 403, { error: 'Path is outside the allowed roots' });
      const name = fsSafeName(q.get('name') || '');
      if (!name) return send(res, 400, { error: 'Invalid file name' });
      const dest = path.join(abs, name);
      const st = await fsp.stat(dest).catch(() => null);
      if (st && q.get('overwrite') !== '1') return send(res, 409, { error: 'File already exists' });
      if (st && !st.isFile()) return send(res, 400, { error: 'An existing item with that name is not a file' });
      const size = await fsReceiveFile(req, dest, FS_MAX_UPLOAD).catch((e: unknown) => {
        send(res, 400, { error: (e as Error | undefined)?.message || 'Upload failed' });
        return null;
      });
      if (size == null) return;
      return send(res, 200, { ok: true, path: dest, name, size });
    }

    /* POST /api/fs/mkdir：递归创建目录 */
    if (p === '/api/fs/mkdir' && method === 'POST') {
      const body = await fsJson(req);
      if (!body) return send(res, 400, { error: 'Invalid request body' });
      const abs = fsResolve(body.path);
      if (!abs || !fsAllowed(abs)) return send(res, 403, { error: 'Path is outside the allowed roots' });
      await fsp.mkdir(abs, { recursive: true });
      return send(res, 200, { ok: true, path: abs });
    }

    /* POST /api/fs/delete：删除文件/目录（递归；根目录禁止删除） */
    if (p === '/api/fs/delete' && method === 'POST') {
      const body = await fsJson(req);
      if (!body) return send(res, 400, { error: 'Invalid request body' });
      const abs = fsResolve(body.path);
      if (!abs || !fsAllowed(abs)) return send(res, 403, { error: 'Path is outside the allowed roots' });
      if (fsIsRoot(abs)) return send(res, 403, { error: 'Cannot delete a root' });
      await fsp.rm(abs, { recursive: true, force: false });
      return send(res, 200, { ok: true });
    }

    /* POST /api/fs/rename：重命名（仅目录内改名，不做移动） */
    if (p === '/api/fs/rename' && method === 'POST') {
      const body = await fsJson(req);
      if (!body) return send(res, 400, { error: 'Invalid request body' });
      const abs = fsResolve(body.path);
      if (!abs || !fsAllowed(abs)) return send(res, 403, { error: 'Path is outside the allowed roots' });
      if (fsIsRoot(abs)) return send(res, 403, { error: 'Cannot rename a root' });
      const name = fsSafeName(body.name);
      if (!name) return send(res, 400, { error: 'Invalid file name' });
      const dest = path.join(path.dirname(abs), name);
      const exists = await fsp.stat(dest).catch(() => null);
      if (exists) return send(res, 409, { error: 'An item with that name already exists' });
      await fsp.rename(abs, dest);
      return send(res, 200, { ok: true, path: dest });
    }

    /* POST /api/fs/copy：复制文件/目录到指定目录（body: { path, dir }，递归）。
       同名不覆盖：按 Finder 惯例自动追加 " copy" / " copy 2" 后缀；失败时清理半截副本。 */
    if (p === '/api/fs/copy' && method === 'POST') {
      const body = await fsJson(req);
      if (!body) return send(res, 400, { error: 'Invalid request body' });
      const abs = fsResolve(body.path);
      const dir = fsResolve(body.dir);
      if (!abs || !dir || !fsAllowed(abs) || !fsAllowed(dir)) {
        return send(res, 403, { error: 'Path is outside the allowed roots' });
      }
      if (fsIsRoot(abs)) return send(res, 403, { error: 'Cannot copy a root' });
      const st = await fsp.stat(abs).catch(() => null);
      if (!st) return send(res, 404, { error: 'File or folder does not exist' });
      const dst = await fsp.stat(dir).catch(() => null);
      if (!dst || !dst.isDirectory()) return send(res, 400, { error: 'Destination is not a folder' });
      // 目标目录不能位于源目录内部（含自身），否则副本会进入源目录形成递归；
      // 复制到父目录（同目录复制）是安全的：自动后缀保证目标名与源不同且互为兄弟
      if (st.isDirectory() && (dir === abs || dir.startsWith(abs + path.sep))) {
        return send(res, 400, { error: 'Cannot copy a folder into itself' });
      }
      const dest = await fsFreeDest(dir, path.basename(abs));
      if (!dest) return send(res, 409, { error: 'Too many items with the same name' });
      try {
        await fsCopyTree(abs, dest);
      } catch (e) {
        await fsp.rm(dest, { recursive: true, force: true }).catch(() => {});
        throw e;
      }
      return send(res, 200, { ok: true, path: dest, name: path.basename(dest) });
    }

    /* GET/PUT /api/fs/favorites：收藏目录列表（服务端持久化，跨浏览器生效） */
    if (p === '/api/fs/favorites' && method === 'GET') {
      return send(res, 200, { favorites: await fsLoadFavorites() });
    }
    if (p === '/api/fs/favorites' && method === 'PUT') {
      const body = await fsJson(req);
      if (!body) return send(res, 400, { error: 'Invalid request body' });
      const list: unknown[] = Array.isArray(body.favorites) ? body.favorites : [];
      const out: string[] = [];
      const seen = new Set<string>();
      for (const item of list.slice(0, FS_FAV_MAX)) {
        const abs = fsResolve(item);
        if (!abs || !fsAllowed(abs)) continue;
        const key = process.platform === 'win32' ? abs.toLowerCase() : abs;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push(abs);
      }
      await fsSaveFavorites(out);
      return send(res, 200, { ok: true, favorites: out });
    }

    return send(res, 404, { error: 'not found' });
  } catch (e) {
    const code = ((e as NodeJS.ErrnoException | null)?.code) || '';
    if (code === 'ENOENT') return send(res, 404, { error: 'File or folder does not exist' });
    if (code === 'EACCES' || code === 'EPERM') return send(res, 403, { error: 'Permission denied' });
    if (code === 'EISDIR') return send(res, 400, { error: 'Is a folder, not a file' });
    if (code === 'ENOTDIR') return send(res, 400, { error: 'Not a folder' });
    if (code === 'EEXIST') return send(res, 409, { error: 'An item with the same name already exists' });
    if (code === 'ENOSPC') return send(res, 507, { error: 'Disk is full' });
    if (code === 'EBUSY' || code === 'EBUSY resource busy or locked') return send(res, 409, { error: 'File is in use' });
    return send(res, 500, { error: (e as Error | null)?.message || String(e) });
  }
}

// fsResolve / fsAllowed 同时供打印接口使用：文件打印与文件浏览必须是同一套
// 路径解析 + FS_ROOTS 白名单，避免在打印链路上出现第二条可绕过校验的路径。
// 归档接口（archive.js）复用同一套校验与命名工具，不再复制第二份白名单逻辑。
export { fsRoute, FS_ROOTS, fsResolve, fsResolveRaw, fsAllowed, fsIsRoot, fsSafeName, fsFreeNumbered };
