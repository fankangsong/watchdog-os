/**
 * 编辑器草稿 API（文本编辑器未保存内容的自动缓存，零依赖）：
 *
 *   GET    /api/drafts                  列表（不含正文，附源文件 disk 状态）
 *   GET    /api/drafts/:id              单条（含正文）
 *   PUT    /api/drafts?path=&baseMtime= 写入（body 为 UTF-8 正文原文）
 *   DELETE /api/drafts?path=            按路径删除（幂等）
 *   DELETE /api/drafts/:id              按 id 删除（幂等）
 *   DELETE /api/drafts                  全部丢弃
 *
 * 写 / 删按 path 寻址（编辑器手里只有 path），读取按 id（恢复对话框用列表返回的 id）。
 * 存储格式与原子性见 lib/drafts.js；进入本模块前 router 已完成 checkAuth。
 */
import type { Req, Res } from '../types';
import { readBody, send } from '../lib/http';
import { cfg } from '../config';
import * as store from '../lib/drafts';

/** 源文件当前状态（lib/drafts 的 diskState 返回值） */
export interface DraftDiskState {
  exists: boolean;
  mtime: number | null;
}

/** 草稿头部元数据（不含正文） */
export interface DraftMeta {
  path: string;
  name: string;
  size: number;
  updatedAt: number;
  baseMtime: number | null;
}

/** 草稿条目（列表 / 写入返回） */
export interface DraftEntry extends DraftMeta {
  id: string;
}

/** 列表条目：附源文件 disk 状态，不含正文 */
export interface DraftWithDisk extends DraftEntry {
  disk: DraftDiskState;
}

/** 单条草稿：含正文原文 */
export interface DraftDetail extends DraftEntry {
  content: string;
}

export interface DraftLimits {
  maxBytes: number;
  maxEntries: number;
  retentionDays: number;
}

export interface DraftWriteInput {
  path: string;
  content: string;
  baseMtime: number | null;
}

/** store.draftKey 的归一化结果：path 用于展示，id 为 sha1 键 */
export interface DraftKey {
  path: string;
  id: string;
}

const ID_PATH_RE: RegExp = /^\/api\/drafts\/([0-9a-f]{40})$/;

/** 初始化（建目录 + 清理残留 / 过期 / 超条数）；失败只 warn，不影响编辑器保存 */
export async function startDrafts(): Promise<void> {
  await store.startDrafts();
}

export async function draftsRoute(req: Req, res: Res, p: string, url: URL): Promise<void> {
  const method = req.method || 'GET';
  const q = url.searchParams;

  /* ---- 集合级：列表 / 写入 / 按路径删除 / 全部丢弃 ---- */
  if (p === '/api/drafts') {
    if (method === 'GET') {
      const drafts: DraftWithDisk[] = await store.listDrafts();
      return send(res, 200, {
        drafts,
        limits: {
          maxBytes: store.MAX_TEXT,
          maxEntries: cfg.drafts.maxEntries,
          retentionDays: cfg.drafts.retentionDays,
        },
        dir: store.draftDir(),
      });
    }

    if (method === 'PUT') {
      const key: DraftKey | null = store.draftKey(q.get('path'));
      if (!key) return send(res, 400, { error: 'Invalid path' });
      let body = '';
      try {
        body = await readBody(req, store.MAX_TEXT + 1);
      } catch {
        return send(res, 413, { error: 'Content exceeds the size limit' });
      }
      if (Buffer.byteLength(body, 'utf8') > store.MAX_TEXT) {
        return send(res, 413, { error: 'Content exceeds the size limit' });
      }
      const raw = q.get('baseMtime');
      const baseMtime = raw == null || raw.trim() === '' ? null : parseInt(raw, 10);
      const meta: DraftEntry | null = await store.writeDraft({
        path: key.path,
        content: body,
        baseMtime: Number.isFinite(baseMtime) ? baseMtime : null,
      }).catch((e: unknown) => {
        const err = e as { code?: unknown };
        if (err && err.code === 'EBADPATH') return null;
        throw e;
      });
      if (!meta) return send(res, 400, { error: 'Invalid path' });
      return send(res, 200, { ok: true, ...meta });
    }

    if (method === 'DELETE') {
      const rawPath = q.get('path');
      if (rawPath == null) return send(res, 200, { ok: true, deleted: await store.deleteAllDrafts() });
      const key: DraftKey | null = store.draftKey(rawPath);
      if (!key) return send(res, 400, { error: 'Invalid path' });
      return send(res, 200, { ok: true, deleted: await store.deleteDraftByPath(key.path) });
    }

    return send(res, 404, { error: 'not found' });
  }

  /* ---- 单条：读取 / 删除 ---- */
  const m = ID_PATH_RE.exec(p);
  if (m) {
    const id = m[1];
    if (method === 'GET') {
      const draft: DraftDetail | null = await store.readDraft(id);
      if (!draft) return send(res, 404, { error: 'Draft not found' });
      const disk: DraftDiskState = await store.diskState(draft.path);
      return send(res, 200, { ...draft, disk });
    }
    if (method === 'DELETE') {
      return send(res, 200, { ok: true, deleted: await store.deleteDraftById(id) });
    }
    return send(res, 404, { error: 'not found' });
  }

  return send(res, 404, { error: 'not found' });
}
