/**
 * 首次安装引导 API（公开接口，仅在 Setup Mode 可提交）：
 *   GET  /api/setup/status   → { initialized, listen, defaults? }
 *   POST /api/setup/complete → 校验并写入认证配置 + apps 默认值
 *
 * 监听 host / port / basePath 属于启动期配置（HOST / PORT / BASE_PATH，环境变量或 .env），
 * Setup 不接收也不修改它们，因此提交后热切换登录，不要求重启。
 */
'use strict';

import {
  AlreadyInitializedError,
  completeInitialSetup,
  defaultRawConfig,
  getListenerInfo,
  getSetupDefaults,
  isSetupMode,
  type CookieSecureMode,
  type RawConfig,
} from '../config';
import { readBody, send } from '../lib/http';
import { startBackgroundServices } from '../runtime';
import type { Req, Res } from '../types';

interface SetupBody {
  password?: unknown;
  username?: unknown;
  jwtSecret?: unknown;
  // 兼容旧客户端字段：监听参数不再由 Setup 修改，收到时忽略（始终使用启动期配置）
  port?: unknown;
  host?: unknown;
  basePath?: unknown;
  jwtExpiresIn?: unknown;
  rememberExpiresIn?: unknown;
  cookieSecure?: unknown;
  publicOrigin?: unknown;
}

interface SetupFieldError {
  error: string;
  field?: string;
}

function firstHeader(v: unknown): string {
  const s = Array.isArray(v) ? v[0] : v;
  return String(s || '').split(',')[0].trim().toLowerCase();
}

/**
 * 首次引导提交的同源校验（防跨站直接初始化未配置实例）。
 * 反向代理常改写 Host，因此同时接受 X-Forwarded-Host / X-Original-Host / Forwarded，
 * 以及浏览器提供的 Sec-Fetch-Site: same-origin（跨站请求会被明确拒绝）。
 */
export interface SetupOriginRequest {
  headers: Record<string, unknown>;
}

export function setupSameOrigin(req: SetupOriginRequest): boolean {
  const fetchSite = firstHeader(req.headers['sec-fetch-site']);
  if (fetchSite === 'same-origin' || fetchSite === 'none') return true;
  if (fetchSite && fetchSite !== 'same-origin') return false;

  const origin = req.headers.origin;
  if (!origin) return true;
  let originUrl: URL;
  try {
    originUrl = new URL(String(origin));
  } catch {
    return false;
  }
  if (originUrl.protocol !== 'http:' && originUrl.protocol !== 'https:') return false;

  const hostCandidates = new Set<string>();
  const addHost = (raw: unknown): void => {
    const h = firstHeader(raw).replace(/\/+$/, '');
    if (h) hostCandidates.add(h);
  };
  addHost(req.headers.host);
  addHost(req.headers['x-forwarded-host']);
  addHost(req.headers['x-original-host']);
  const forwarded = firstHeader(req.headers.forwarded);
  if (forwarded) {
    const hm = /\bhost=("?)([^";,]+)\1/i.exec(forwarded);
    if (hm) addHost(hm[2]);
  }
  if (hostCandidates.size === 0) return false;

  const originHost = originUrl.host.toLowerCase();
  const originHostname = originUrl.hostname.toLowerCase();
  for (const h of hostCandidates) {
    if (h === originHost) return true;
    // 代理可能省略默认/非默认端口：候选无端口时比较主机名
    if (!/:\d+$/.test(h) && h.replace(/^\[|\]$/g, '') === originHostname) return true;
  }
  return false;
}

function asStrictInt(v: unknown, def: number, min: number, max: number, field: string): number | SetupFieldError {
  if (v === undefined || v === null) return def;
  if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max) {
    return { error: `${field} must be an integer from ${min} to ${max}`, field };
  }
  return v;
}

function asStrictStr(v: unknown, def: string, field: string, opts: { trim?: boolean; max?: number } = {}): string | SetupFieldError {
  if (v === undefined || v === null) return def;
  if (typeof v !== 'string') return { error: `${field} must be a string`, field };
  const s = opts.trim === false ? v : v.trim();
  if (opts.max && s.length > opts.max) return { error: `${field} is too long`, field };
  return s;
}

function validateBody(body: SetupBody): RawConfig | SetupFieldError {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { error: 'Invalid request body' };
  }
  const password = asStrictStr(body.password, '', 'password', { trim: false, max: 1024 });
  if (typeof password !== 'string') return password;
  if (!password) return { error: 'password is required', field: 'password' };

  const username = asStrictStr(body.username, '', 'username', { max: 64 });
  if (typeof username !== 'string') return username;
  if (username && !/^[A-Za-z0-9_.-]{1,64}$/.test(username)) {
    return { error: 'Invalid username', field: 'username' };
  }

  const jwtSecret = asStrictStr(body.jwtSecret, '', 'jwtSecret', { trim: false, max: 4096 });
  if (typeof jwtSecret !== 'string') return jwtSecret;
  if (Buffer.byteLength(jwtSecret, 'utf8') < 32) {
    return { error: 'jwtSecret must be at least 32 bytes', field: 'jwtSecret' };
  }

  const jwtExpiresIn = asStrictInt(body.jwtExpiresIn, 86400, 300, 2592000, 'jwtExpiresIn');
  if (typeof jwtExpiresIn !== 'number') return jwtExpiresIn;
  const rememberExpiresIn = asStrictInt(body.rememberExpiresIn, 604800, 300, 2592000, 'rememberExpiresIn');
  if (typeof rememberExpiresIn !== 'number') return rememberExpiresIn;

  const cookieRaw = body.cookieSecure === undefined || body.cookieSecure === null ? 'auto' : body.cookieSecure;
  if (typeof cookieRaw !== 'string' || !['auto', 'always', 'never'].includes(cookieRaw)) {
    return { error: 'cookieSecure must be auto / always / never', field: 'cookieSecure' };
  }
  const cookieSecure = cookieRaw as CookieSecureMode;

  const publicOrigin: string[] = [];
  if (body.publicOrigin !== undefined && body.publicOrigin !== null) {
    if (!Array.isArray(body.publicOrigin)) {
      return { error: 'publicOrigin must be an array of origins', field: 'publicOrigin' };
    }
    for (const item of body.publicOrigin) {
      if (typeof item !== 'string') return { error: 'publicOrigin entries must be strings', field: 'publicOrigin' };
      const s = item.trim().replace(/\/+$/, '').toLowerCase();
      try {
        const u = new URL(s);
        if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('bad protocol');
        if (u.pathname !== '/' && u.pathname !== '') throw new Error('origin must not contain path');
        publicOrigin.push(s);
      } catch {
        return { error: `Invalid origin: ${item}`, field: 'publicOrigin' };
      }
    }
  }

  const raw = defaultRawConfig();
  const listen = getListenerInfo();
  raw.system.server = { port: listen.port, host: listen.host, basePath: listen.basePath };
  raw.system.auth = {
    password,
    username,
    jwtSecret,
    jwtExpiresIn,
    rememberExpiresIn,
    cookieSecure,
    publicOrigin: [...new Set(publicOrigin)],
  };
  return raw;
}

/** 处理 /api/setup/*；返回 true 表示已响应。 */
export async function setupRoute(req: Req, res: Res, p: string): Promise<boolean> {
  if (p === '/api/setup/status') {
    if ((req.method || 'GET') !== 'GET') {
      send(res, 404, { error: 'not found' });
      return true;
    }
    const initialized = !isSetupMode();
    const body: Record<string, unknown> = {
      initialized,
      listen: getListenerInfo(),
    };
    if (!initialized) body.defaults = getSetupDefaults();
    send(res, 200, body);
    return true;
  }

  if (p === '/api/setup/complete') {
    if ((req.method || 'GET') !== 'POST') {
      send(res, 404, { error: 'not found' });
      return true;
    }
    if (!setupSameOrigin(req)) {
      send(res, 403, { error: 'Origin not allowed' });
      return true;
    }
    if (!isSetupMode()) {
      send(res, 409, { error: 'Already initialized' });
      return true;
    }
    let body: SetupBody;
    try {
      body = JSON.parse((await readBody(req, 64 * 1024)) || '{}') as SetupBody;
    } catch {
      send(res, 400, { error: 'Invalid request body' });
      return true;
    }
    const parsed = validateBody(body);
    if ('error' in parsed) {
      send(res, 400, parsed);
      return true;
    }
    try {
      await completeInitialSetup(parsed);
      startBackgroundServices();
      send(res, 200, { ok: true });
    } catch (e) {
      if (e instanceof AlreadyInitializedError) {
        send(res, 409, { error: 'Already initialized' });
      } else {
        send(res, 500, { error: (e as Error)?.message || 'Could not write configuration' });
      }
    }
    return true;
  }

  return false;
}
