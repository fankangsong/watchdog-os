/**
 * HTTP 基础工具：响应发送、重定向、Cookie 解析、常数时间比较、body 读取、命令执行。
 * 从 server.js 原样搬移（原 166-265 行），函数体不变。
 */
'use strict';

import * as crypto from 'crypto';
import { execFile } from 'child_process';
import type { Req, Res, Cookies, ResponseBody } from '../types';

function send(res: Res, status: number, body: ResponseBody, headers?: Record<string, string>): void {
  const h: Record<string, string> = Object.assign({ 'Cache-Control': 'no-store' }, headers || {});
  if (typeof body === 'object' && !(body instanceof Buffer)) {
    h['Content-Type'] = 'application/json; charset=utf-8';
    body = JSON.stringify(body);
  }
  res.writeHead(status, h);
  res.end(body);
}

function redirect(res: Res, location: string): void {
  res.writeHead(302, { Location: location, 'Cache-Control': 'no-store' });
  res.end();
}

/** 解析 Cookie 为对象：单pair 的百分号解码失败时保留原始值，本函数保证不抛异常 */
function parseCookies(req: Req): Cookies {
  const out: Cookies = {};
  const raw = req.headers.cookie;
  if (!raw) return out;
  for (const pair of raw.split(';')) {
    const i = pair.indexOf('=');
    if (i <= 0) continue;
    const name = pair.slice(0, i).trim();
    const value = pair.slice(i + 1).trim();
    try {
      out[name] = decodeURIComponent(value);
    } catch {
      // 畸形编码（如 sp_token=%）：原样保留，交给上层校验器判定失败 → 401 而非 500
      out[name] = value;
    }
  }
  return out;
}

function safeEqual(a: unknown, b: unknown): boolean {
  const ba = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

function readBody(req: Req, limit = 4096): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > limit) return reject(new Error('body too large'));
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function runCmd(cmd: string, args: string[], timeout = 8000): Promise<string | null> {
  return new Promise<string | null>((resolve) => {
    execFile(cmd, args, { timeout, windowsHide: true }, (err, stdout) => {
      resolve(err ? null : stdout);
    });
  });
}

export { send, redirect, parseCookies, safeEqual, readBody, runCmd };
