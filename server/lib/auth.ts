/**
 * JWT 鉴权（HS256，零依赖）：签名、校验与统一鉴权入口。
 * 从 server.js 原样搬移（原 199-243 行），函数体不变。
 */
'use strict';

import * as crypto from 'crypto';
import { COOKIE_NAME, DEVICE_COOKIE_NAME, getJwtSecret } from '../config';
import { parseCookies, safeEqual } from './http';
import type { Req, JwtPayload } from '../types';

function b64url(s: string): string {
  return Buffer.from(s).toString('base64url');
}

function signJwt(payload: JwtPayload): string {
  const header = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = b64url(JSON.stringify(payload));
  const sig = crypto
    .createHmac('sha256', getJwtSecret())
    .update(header + '.' + body)
    .digest('base64url');
  return `${header}.${body}.${sig}`;
}

/** 校验 JWT：签名正确且未过期 → 返回 payload，否则 null */
function verifyJwt(token: string): JwtPayload | null {
  try {
    const parts = String(token).split('.');
    if (parts.length !== 3) return null;
    const [header, body, sig] = parts;
    // 固定用 HS256 重算，不读取 header.alg：`alg:none` 与 RS256→HS256 混淆攻击均不成立
    const expect = crypto
      .createHmac('sha256', getJwtSecret())
      .update(header + '.' + body)
      .digest('base64url');
    if (sig.length !== expect.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expect))) {
      return null;
    }
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as JwtPayload;
    // exp 必须是有限数字：非数字（含字符串 'abc'）比较会得到 NaN 而被判为「未过期」，须显式拦掉
    if (typeof payload.exp !== 'number' || !Number.isFinite(payload.exp)) return null;
    if (payload.exp <= Math.floor(Date.now() / 1000)) return null;
    return payload;
  } catch {
    return null;
  }
}

/**
 * 设备指纹摘要：由设备 ID Cookie 经 HMAC-SHA256(JWT_SECRET) 派生。
 * 登录签发与 checkAuth 重算必须共用本函数，保证输入/顺序/编码字节级一致。
 * 仅用 sp_did（随机 UUID），不掺 UA / 语言 —— 浏览器升级或改语言不应导致 7 天内意外登出。
 * 空 ID 也产出稳定摘要；「缺失设备」由调用方单独拦截（避免空值签发绕开设备绑定）。
 */
function deviceDigest(req: Req): string {
  const did = parseCookies(req)[DEVICE_COOKIE_NAME] || '';
  return crypto.createHmac('sha256', getJwtSecret()).update('wd-dfp|' + did).digest('hex');
}

/**
 * 从 Cookie 取 JWT 校验。
 * 安全约定：只认 HttpOnly Cookie，不再接受 x-auth-token / Authorization: Bearer ——
 * 令牌不应脱离浏览器使用（可被脚本/curl 直接复用），也是将来引入 CORS 时的隐患。
 * 解析异常视为未通过（parseCookies 已保证不抛异常）。
 * 设备绑定：仅当 token 带 dfp（记住密码会话）时才要求 sp_did 一致；普通 token 无 dfp，跳过校验。
 * 不校验 pwd：pwd 仅为「token 体现密码因子」的声明，实际绑定由 dfp + JWT 签名提供，
 * 保持既有「改密码不影响已签发 token」语义。
 */
function checkAuth(req: Req): boolean {
  const cookies = parseCookies(req);
  const payload = verifyJwt(cookies[COOKIE_NAME] || '');
  if (!payload) return false;
  if (payload.dfp) {
    if (!cookies[DEVICE_COOKIE_NAME]) return false;
    if (!safeEqual(String(payload.dfp), deviceDigest(req))) return false;
  }
  return true;
}

export { b64url, signJwt, verifyJwt, checkAuth, deviceDigest };
