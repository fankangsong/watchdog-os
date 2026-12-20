/**
 * Converter API（HEIC / HEIF → JPEG，服务端调用系统 ffmpeg，零 npm 依赖）：
 *   POST /api/converter/convert  { path, quality: 'high'|'medium'|'low', overwrite }
 *
 * 输入输出路径都受 /api/fs 的 apps.files.fsRoots 白名单约束；结果写回原文件同目录的
 * 同名 .jpg（先写同目录临时文件，成功后 rename，失败清理）。错误文案与
 * /api/fs 上传一致：同名且未确认覆盖时返回 409 { error: 'File already exists' }。
 */
'use strict';

import * as crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promises as fsp } from 'node:fs';
import * as path from 'node:path';
import { cfg } from '../config';
import { readBody, send } from '../lib/http';
import { fsAllowed, fsResolveRaw } from './fs';
import type { Req, Res } from '../types';

/** 质量档位 → ffmpeg mjpeg q:v（2 最佳 ~ 31 最差） */
const QUALITY_Q: Record<string, number> = { high: 2, medium: 5, low: 9 };
const HEIC_EXT = ['.heic', '.heif'];
const BODY_LIMIT = 64 * 1024;

class ConverterError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function isHeicName(name: string): boolean {
  return HEIC_EXT.includes(path.extname(name).toLowerCase());
}

function jpgNameFor(name: string): string {
  const i = name.lastIndexOf('.');
  return (i > 0 ? name.slice(0, i) : name) + '.jpg';
}

/** 调用 ffmpeg 把 src 转成单张 JPEG 写到 tmpAbs；支持超时与客户端取消 */
function runFfmpeg(
  src: string,
  tmpAbs: string,
  qv: number,
  timeoutMs: number,
  signal: AbortSignal
): Promise<void> {
  return new Promise((resolve, reject) => {
    const bin = (cfg.converter && cfg.converter.bin) || 'ffmpeg';
    const args = [
      '-hide_banner',
      '-loglevel', 'error',
      '-y',
      '-i', src,
      '-map', '0:v:0',
      '-frames:v', '1',
      // 奇数尺寸用 mjpeg(yuvj420p) 会编码失败：向下取偶（偶数图片为 no-op）
      '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2',
      '-q:v', String(qv),
      '-f', 'image2',
      '-update', '1',
      tmpAbs,
    ];
    execFile(
      bin,
      args,
      { timeout: timeoutMs, windowsHide: true, maxBuffer: 2 * 1024 * 1024, signal },
      (err, _stdout, stderr) => {
        if (!err) return resolve();
        const e = err as NodeJS.ErrnoException & { killed?: boolean };
        if (e.name === 'AbortError' || e.code === 'ABORT_ERR') {
          return reject(new ConverterError(499, 'Conversion canceled'));
        }
        if (e.code === 'ENOENT' || e.code === 'EACCES' || e.code === 'EPERM') {
          return reject(
            new ConverterError(
              503,
              `FFmpeg is not available on the server. Install ffmpeg or set CONVERTER_BIN (${bin}).`
            )
          );
        }
        if (e.killed) return reject(new ConverterError(504, 'Conversion timed out.'));
        const detail =
          String(stderr || '')
            .trim()
            .split(/\r?\n/)
            .filter(Boolean)
            .pop() ||
          e.message ||
          'Conversion failed';
        return reject(new ConverterError(500, detail));
      }
    );
  });
}

export async function converterRoute(req: Req, res: Res, p: string, _url: URL): Promise<void> {
  try {
    const method = req.method || 'GET';
    if (p !== '/api/converter/convert' || method !== 'POST') {
      return send(res, 404, { error: 'not found' });
    }

    let body: Record<string, unknown>;
    try {
      body = JSON.parse((await readBody(req, BODY_LIMIT)) || '{}') as Record<string, unknown>;
    } catch {
      throw new ConverterError(400, 'Invalid request body');
    }

    const src = fsResolveRaw(typeof body.path === 'string' ? body.path : '');
    if (!src || !fsAllowed(src)) throw new ConverterError(403, 'Path is outside the allowed roots');
    const srcName = path.basename(src);
    if (!isHeicName(srcName)) throw new ConverterError(415, 'Converter supports .heic / .heif pictures');

    const st = await fsp.stat(src).catch(() => null);
    if (!st || !st.isFile()) throw new ConverterError(404, 'File does not exist');

    const quality = typeof body.quality === 'string' ? body.quality : 'high';
    const qv = QUALITY_Q[quality];
    if (qv == null) throw new ConverterError(400, 'Invalid quality');

    const overwrite = body.overwrite === true;
    const dir = path.dirname(src);
    const outName = jpgNameFor(srcName);
    const dest = path.join(dir, outName);
    if (!fsAllowed(dest)) throw new ConverterError(403, 'Path is outside the allowed roots');

    const existing = await fsp.stat(dest).catch(() => null);
    if (existing && !existing.isFile()) {
      throw new ConverterError(400, 'An existing item with that name is not a file');
    }
    if (existing && !overwrite) throw new ConverterError(409, 'File already exists');

    // 同目录临时文件：成功后原子 rename 到目标；ffmpeg 需要 .jpg 后缀识别 image2
    const tmp = path.join(
      dir,
      `.watchdog-convert-${process.pid}-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.jpg`
    );
    const ac = new AbortController();
    const onClose = (): void => {
      // 客户端取消（fetch abort / 关页）：杀掉 ffmpeg，避免继续占用 CPU 与残留文件
      if (!res.writableEnded) ac.abort();
    };
    res.on('close', onClose);
    try {
      await runFfmpeg(src, tmp, qv, cfg.converter.timeoutMs, ac.signal);
      await fsp.rename(tmp, dest);
      const outStat = await fsp.stat(dest);
      return send(res, 200, { ok: true, path: dest, name: outName, size: outStat.size });
    } catch (e) {
      if (ac.signal.aborted) return; // 客户端已断开，无需再写响应
      throw e;
    } finally {
      res.off('close', onClose);
      await fsp.unlink(tmp).catch(() => {});
    }
  } catch (e) {
    if (e instanceof ConverterError) return send(res, e.status, { error: e.message });
    return send(res, 500, { error: (e as Error | undefined)?.message || 'Conversion failed' });
  }
}
