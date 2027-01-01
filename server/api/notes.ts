/**
 * 桌面便签 API（零第三方依赖，进入本模块前 router 已完成 checkAuth）：
 *   GET    /api/notes        全部便签（updatedAt 降序）
 *   POST   /api/notes        新建便签
 *   PATCH  /api/notes/:id    部分更新
 *   DELETE /api/notes/:id    删除（幂等）
 */
'use strict';

import type { Req, Res } from '../types';
import { readBody, send } from '../lib/http';
import {
  NoteFieldError,
  createNote,
  deleteNote,
  listNotes,
  updateNote,
  validateCreateInput,
  validatePatchInput,
} from '../lib/notesStore';

const MAX_BODY_BYTES = 256 * 1024;
const ITEM_RE = /^\/api\/notes\/([A-Za-z0-9_-]{1,64})$/;

async function parseJsonBody(req: Req): Promise<unknown> {
  const text = await readBody(req, MAX_BODY_BYTES + 1);
  if (Buffer.byteLength(text, 'utf8') > MAX_BODY_BYTES) {
    const err = new Error('Payload too large') as Error & { code?: string };
    err.code = 'BODY_TOO_LARGE';
    throw err;
  }
  return JSON.parse(text || '{}');
}

export async function notesRoute(req: Req, res: Res, p: string): Promise<void> {
  const method = req.method || 'GET';

  try {
    if (p === '/api/notes') {
      if (method === 'GET') {
        return send(res, 200, { notes: await listNotes() });
      }
      if (method === 'POST') {
        const input = validateCreateInput(await parseJsonBody(req));
        const note = await createNote(input);
        return send(res, 201, { note });
      }
      return send(res, 404, { error: 'not found' });
    }

    const m = ITEM_RE.exec(p);
    if (!m) return send(res, 404, { error: 'not found' });
    const id = m[1];

    if (method === 'PATCH') {
      const patch = validatePatchInput(await parseJsonBody(req));
      const note = await updateNote(id, patch);
      if (!note) return send(res, 404, { error: 'Note not found' });
      return send(res, 200, { note });
    }
    if (method === 'DELETE') {
      await deleteNote(id);
      return send(res, 200, { ok: true });
    }
    return send(res, 404, { error: 'not found' });
  } catch (e) {
    const err = e as Error & { code?: string };
    if (err.code === 'BODY_TOO_LARGE') {
      return send(res, 413, { error: 'Request body exceeds 256 KB limit' });
    }
    if (e instanceof NoteFieldError) {
      return send(res, 400, { error: err.message, field: e.field });
    }
    if (err instanceof SyntaxError) {
      return send(res, 400, { error: 'Invalid JSON body' });
    }
    if (err.message === 'body too large') {
      return send(res, 413, { error: 'Request body exceeds 256 KB limit' });
    }
    console.warn('[notes] 请求处理失败:', err.message);
    return send(res, 500, { error: 'Internal server error' });
  }
}
