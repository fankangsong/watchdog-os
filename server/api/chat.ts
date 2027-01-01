/**
 * Hermes 聊天代理模块（ChatApp 数据源）：OpenAI 兼容 API 转发（/api/chat/*）。
 * 从 server.js 原样搬移（原 1126-1216 行），函数体不变。
 */
'use strict';

import * as http from 'http';
import * as https from 'https';
import * as fs from 'fs';
import type { IncomingMessage } from 'http';
import { cfg, getHermesSkillsSnapshotPath } from '../config';
import { send } from '../lib/http';
import type { Req, Res, JsonObject } from '../types';

/* ---------- 数据形状 ---------- */

/** 聊天补全请求体（仅关心 model 注入；其余字段原样透传上游） */
export interface ChatProxyRequest extends JsonObject {
  model?: string;
}

/** Hermes 上游返回体（2xx JSON 收集后重序列化透传，字段由上游决定） */
export interface HermesResult extends JsonObject {}

/** Sessions API 子操作，由 router 的路径白名单解析后传入 */
export type SessionKind = 'list' | 'meta' | 'messages' | 'delete' | 'fork';

/** 会话 ID 白名单：仅字母数字开头的 id/uuid 形态，拒绝路径注入 */
const SESSION_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
/** Sessions API 转发超时（历史/删除均为快操作，不沿用 chat 的 300s） */
const SESSIONS_TIMEOUT_MS = 15000;
/** 会话列表首次拉取可能触发上游冷启动/扫描，放宽到 60s */
const SESSIONS_LIST_TIMEOUT_MS = 60000;

/** 上游 Bearer 允许的字符：仅可见 ASCII（空白/控制字符/中文会让 http.request 同步抛 ERR_INVALID_CHAR） */
const HEADER_TOKEN_RE = /^[\x21-\x7e]+$/;

function isHeaderToken(raw: unknown): boolean {
  const s = String(raw ?? '').trim();
  // 仅接受可见 ASCII，且排除误填成 http(s) URL 的情况（如把接口地址粘进 API Key）
  return !!s && HEADER_TOKEN_RE.test(s) && !/^https?:\/\//i.test(s);
}

/**
 * Sessions API 上游 Bearer：优先专用 apiServerKey（API_SERVER_KEY），为空回退 chat apiKey。
 * invalid=true 表示配置了密钥但含非法头字符/是 URL，需拒绝请求并提示重新填写。
 */
function hermesAuthKey(): { key: string; invalid: boolean } {
  const raw = String(cfg.hermes.apiServerKey || '').trim() || String(cfg.hermes.apiKey || '').trim();
  if (!raw) return { key: '', invalid: false };
  if (!isHeaderToken(raw)) return { key: '', invalid: true };
  return { key: raw, invalid: false };
}

/** 统一返回密钥非法错误（502：配置问题，绝不返回 401 触发前端登出） */
function sendInvalidAuthKey(res: Res): void {
  send(res, 502, {
    error: 'Hermes auth key invalid',
    detail: 'hermes.apiKey / apiServerKey 只能包含可见 ASCII 字符（不能有空格、中文或控制字符），请在 Chat Setup 或 Chat Settings 中重新填写',
  });
}

/** 解析 hermes.baseUrl；仅接受 http(s)，失败返回 null */
function parseHermesBaseUrl(baseUrl: string): URL | null {
  try {
    const u = new URL(baseUrl);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u : null;
  } catch {
    return null;
  }
}

/**
 * 转发聊天补全请求到 hermes 上游（POST {baseUrl}/v1/chat/completions）。
 *  - 请求体原样透传（客户端可带 stream:true）；未传 model 时注入 config 的 model
 *  - 非流式：整体收集上游响应后回传（透传状态码与 Content-Type）
 *  - 流式：SSE 逐块 pipe 透传
 *  - 客户端提前断开 → destroy 上游请求，避免 agent 继续空跑
 *  - 超时 → 504；连接类错误（ECONNREFUSED 等）→ 503；上游 4xx/5xx → 原样透传
 *  - apiKey 仅用于构造上游 Authorization 头，不写入任何响应
 */
function proxyHermesChat(req: Req, res: Res, bodyBuf: Buffer): void {
  const h = cfg.hermes;
  const base = parseHermesBaseUrl(h.baseUrl);
  if (!base) {
    return send(res, 503, { error: 'Hermes unavailable', detail: 'hermes.baseUrl 配置非法' });
  }
  let upstreamUrl: URL;
  try {
    upstreamUrl = new URL('/v1/chat/completions', base);
  } catch {
    return send(res, 503, { error: 'Hermes unavailable', detail: 'hermes.baseUrl 配置非法' });
  }
  const isHttps = upstreamUrl.protocol === 'https:';
  const lib = isHttps ? https : http;

  const auth = hermesAuthKey();
  if (auth.invalid) return sendInvalidAuthKey(res);

  // model 处理：客户端未传时注入 config.model，传了则以客户端为准
  let payload = bodyBuf;
  try {
    const j = JSON.parse(bodyBuf.toString('utf8') || '{}') as ChatProxyRequest;
    if (j && typeof j === 'object' && !j.model) {
      j.model = h.model;
      payload = Buffer.from(JSON.stringify(j), 'utf8');
    }
  } catch { /* 非 JSON 请求体原样透传，由上游报错并透传 */ }

  const headers: Record<string, string | number> = {
    'Content-Type': 'application/json',
    'Content-Length': payload.length,
  };
  if (auth.key) headers.Authorization = `Bearer ${auth.key}`;
  // 客户端带来的会话关联头：白名单校验后透传上游（让 hermes 把本轮记入同一 transcript）
  const sidIn = req.headers['x-hermes-session-id'];
  if (typeof sidIn === 'string' && SESSION_ID_RE.test(sidIn)) {
    headers['X-Hermes-Session-Id'] = sidIn;
  }

  let upReq: http.ClientRequest;
  try {
    upReq = lib.request(
      {
        protocol: upstreamUrl.protocol,
        hostname: upstreamUrl.hostname,
        port: upstreamUrl.port || (isHttps ? 443 : 80),
        path: upstreamUrl.pathname + upstreamUrl.search,
        method: 'POST',
        headers,
        timeout: h.timeoutMs,
      },
      (upRes: IncomingMessage) => {
        const status = upRes.statusCode || 502;
        // 上游 4xx/5xx：整体收集后原样透传状态码与 body
        if (status >= 400) {
          const chunks: Buffer[] = [];
          upRes.on('data', (c: Buffer) => chunks.push(c));
          upRes.on('end', () => {
            send(res, status, Buffer.concat(chunks), {
              'Content-Type': upRes.headers['content-type'] || 'application/json; charset=utf-8',
            });
          });
          upRes.on('error', () => res.destroy());
          return;
        }
        // 2xx：流式/非流式统一逐块 pipe（SSE 透传），透传上游 Content-Type 与会话 ID
        const respHeaders: Record<string, string> = {
          'Content-Type': upRes.headers['content-type'] || 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
        };
        const sidOut = upRes.headers['x-hermes-session-id'];
        if (sidOut) respHeaders['X-Hermes-Session-Id'] = String(sidOut);
        res.writeHead(status, respHeaders);
        upRes.on('error', () => res.destroy());
        upRes.pipe(res);
      }
    );
  } catch (e) {
    // 同步异常（如非法请求头字符 / 非法协议）归一为 502，避免 router 兜底成 500
    return send(res, 502, { error: 'Hermes unavailable', detail: (e as Error).message });
  }
  // 客户端提前断开 → 中断上游，避免 hermes 继续空跑
  res.on('close', () => {
    if (!res.writableEnded) upReq.destroy();
  });
  // 上游超时 → 504（流式已开始输出时只能直接断开）
  upReq.on('timeout', () => {
    upReq.destroy();
    if (!res.headersSent) send(res, 504, { error: 'Hermes timeout' });
    else res.destroy();
  });
  // 连接类错误（ECONNREFUSED / EHOSTUNREACH / ETIMEDOUT 等）→ 503
  upReq.on('error', (e: Error) => {
    if (res.headersSent || res.writableEnded) {
      res.destroy();
      return;
    }
    send(res, 503, { error: 'Hermes unavailable', detail: e.message });
  });
  upReq.end(payload);
}

/**
 * 转发 hermes Sessions API（/api/sessions*）：会话列表 / 元数据 / 历史消息 / 删除 / 分叉。
 *  - kind 由 router 完成路径白名单解析后传入：'list' | 'meta' | 'messages' | 'delete' | 'fork'
 *  - id 会话 ID（router 已 decode + 白名单校验；list 时为 null）
 *  - search 原样转发的查询串（limit/offset/inline_images 等）
 *  - 上游 401/403 映射 502：前端 request() 把 watchdog 自身 401 当登出信号，
 *    而 Sessions API 的 401 表示服务端 apiServerKey/apiKey 配错，与用户登录态无关，绝不能透传
 *  - 上游 204/空 body → 规整 200 {ok:true}；2xx JSON 收集-重序列化透传；4xx/5xx 原样透传
 *  - 超时 → 504；连接类错误 → 503
 */
function proxyHermesSessions(req: Req, res: Res, kind: SessionKind, id: string | null, search: string): void {
  const h = cfg.hermes;
  const method = kind === 'delete' ? 'DELETE' : kind === 'fork' ? 'POST' : 'GET';
  const base = parseHermesBaseUrl(h.baseUrl);
  if (!base) {
    return send(res, 503, { error: 'Hermes unavailable', detail: 'hermes.baseUrl 配置非法' });
  }
  let upstreamUrl: URL;
  try {
    let path = '/api/sessions';
    if (id) path += `/${encodeURIComponent(id)}`;
    if (kind === 'messages') path += '/messages';
    else if (kind === 'fork') path += '/fork';
    upstreamUrl = new URL(path + (search || ''), base);
  } catch {
    return send(res, 503, { error: 'Hermes unavailable', detail: 'hermes.baseUrl 配置非法' });
  }
  const isHttps = upstreamUrl.protocol === 'https:';
  const lib = isHttps ? https : http;
  const headers: Record<string, string> = {};
  const auth = hermesAuthKey();
  if (auth.invalid) return sendInvalidAuthKey(res);
  if (auth.key) headers.Authorization = `Bearer ${auth.key}`; // 仅构造上游头，不回写任何响应
  // fork 上游需解析 JSON body：固定发空对象 {}，避免空 body 被上游判 400
  const bodyPayload = kind === 'fork' ? Buffer.from('{}', 'utf8') : null;
  if (bodyPayload) {
    headers['Content-Type'] = 'application/json';
    headers['Content-Length'] = String(bodyPayload.length);
  }

  let upReq: http.ClientRequest;
  try {
    upReq = lib.request(
      {
        protocol: upstreamUrl.protocol,
        hostname: upstreamUrl.hostname,
        port: upstreamUrl.port || (isHttps ? 443 : 80),
        path: upstreamUrl.pathname + upstreamUrl.search,
        method,
        headers,
        timeout: kind === 'list' ? SESSIONS_LIST_TIMEOUT_MS : SESSIONS_TIMEOUT_MS,
      },
      (upRes: IncomingMessage) => {
        const status = upRes.statusCode || 502;
        const chunks: Buffer[] = [];
        upRes.on('data', (c: Buffer) => chunks.push(c));
        upRes.on('end', () => {
          const body = Buffer.concat(chunks);
          // 上游鉴权失败 → 502（绝不透传 401，防误登出）
          if (status === 401 || status === 403) {
            return send(res, 502, {
              error: 'Hermes auth failed',
              detail: '请检查服务端 hermes.apiServerKey / apiKey 配置',
            });
          }
          if (status >= 400) {
            return send(res, status, body, {
              'Content-Type': upRes.headers['content-type'] || 'application/json; charset=utf-8',
            });
          }
          // DELETE 常见 204 / 空 body → 规整为 200 + JSON，前端无需特判
          if (status === 204 || body.length === 0) return send(res, 200, { ok: true });
          // 2xx：JSON 重序列化透传（非法 JSON 原文透传，由前端适配器容错）
          let out = body.toString('utf8');
          try {
            out = JSON.stringify(JSON.parse(out) as HermesResult);
          } catch {
            /* 保留原文 */
          }
          send(res, status, out, {
            'Content-Type': upRes.headers['content-type'] || 'application/json; charset=utf-8',
          });
        });
        upRes.on('error', () => res.destroy());
      }
    );
  } catch (e) {
    return send(res, 502, { error: 'Hermes unavailable', detail: (e as Error).message });
  }
  // 上游超时 → 504
  upReq.on('timeout', () => {
    upReq.destroy();
    if (!res.headersSent) send(res, 504, { error: 'Hermes timeout' });
    else res.destroy();
  });
  // 连接类错误（ECONNREFUSED / EHOSTUNREACH / ETIMEDOUT 等）→ 503
  upReq.on('error', (e: Error) => {
    if (res.headersSent || res.writableEnded) {
      res.destroy();
      return;
    }
    send(res, 503, { error: 'Hermes unavailable', detail: e.message });
  });
  upReq.end(bodyPayload ?? undefined);
}

/**
 * Chat 输入框 `/` 命令的数据源：读取 Hermes 自动生成的 skills 快照（只读）。
 * 文件缺失/损坏 → 200 + 空列表，前端显示「无可用 skills」。
 */
function getChatSkills(_req: Req, res: Res): void {
  let snapshot: unknown;
  try {
    snapshot = JSON.parse(fs.readFileSync(getHermesSkillsSnapshotPath(), 'utf8'));
  } catch {
    send(res, 200, { object: 'list', data: [], warning: 'skills snapshot unavailable' });
    return;
  }
  const skillsField = snapshot && typeof snapshot === 'object' ? (snapshot as { skills?: unknown }).skills : undefined;
  const rows: unknown[] = Array.isArray(skillsField) ? skillsField : [];
  const data: Array<{ name: string; description: string; category: string }> = [];
  const seen = new Set<string>();
  for (const raw of rows) {
    if (!raw || typeof raw !== 'object') continue;
    const s = raw as Record<string, unknown>;
    const name =
      typeof s.frontmatter_name === 'string' && s.frontmatter_name
        ? s.frontmatter_name
        : typeof s.skill_name === 'string'
          ? s.skill_name
          : '';
    if (!name || seen.has(name)) continue;
    const platforms = Array.isArray(s.platforms)
      ? s.platforms.filter((p): p is string => typeof p === 'string' && p.length > 0)
      : [];
    if (platforms.length && !platforms.includes('linux')) continue;
    seen.add(name);
    data.push({
      name,
      description: typeof s.description === 'string' ? s.description : '',
      category: typeof s.category === 'string' && s.category ? s.category : 'general',
    });
  }
  data.sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name));
  send(res, 200, { object: 'list', data });
}

/**
 * Chat 模型选择器的数据源：转发 Hermes GET /api/model/options。
 * 上游 401/403 → 502（绝不透传 401，防前端误登出）。
 */
function getChatModelOptions(_req: Req, res: Res): void {
  const h = cfg.hermes;
  const base = parseHermesBaseUrl(h.baseUrl);
  if (!base) {
    return send(res, 503, { error: 'Hermes unavailable', detail: 'hermes.baseUrl 配置非法' });
  }
  let upstreamUrl: URL;
  try {
    upstreamUrl = new URL('/api/model/options', base);
  } catch {
    return send(res, 503, { error: 'Hermes unavailable', detail: 'hermes.baseUrl 配置非法' });
  }
  const isHttps = upstreamUrl.protocol === 'https:';
  const lib = isHttps ? https : http;
  const headers: Record<string, string> = {};
  const auth = hermesAuthKey();
  if (auth.invalid) return sendInvalidAuthKey(res);
  if (auth.key) headers.Authorization = `Bearer ${auth.key}`;

  let upReq: http.ClientRequest;
  try {
    upReq = lib.request(
      {
        protocol: upstreamUrl.protocol,
        hostname: upstreamUrl.hostname,
        port: upstreamUrl.port || (isHttps ? 443 : 80),
        path: upstreamUrl.pathname + upstreamUrl.search,
        method: 'GET',
        headers,
        timeout: SESSIONS_TIMEOUT_MS,
      },
      (upRes: IncomingMessage) => {
        const status = upRes.statusCode || 502;
        const chunks: Buffer[] = [];
        upRes.on('data', (c: Buffer) => chunks.push(c));
        upRes.on('end', () => {
          const body = Buffer.concat(chunks);
          if (status === 401 || status === 403) {
            return send(res, 502, {
              error: 'Hermes auth failed',
              detail: '请检查服务端 hermes.apiServerKey / apiKey 配置',
            });
          }
          if (status >= 400) {
            return send(res, status, body, {
              'Content-Type': upRes.headers['content-type'] || 'application/json; charset=utf-8',
            });
          }
          let raw: { model?: unknown; provider?: unknown; providers?: unknown };
          try {
            raw = JSON.parse(body.toString('utf8')) as typeof raw;
          } catch {
            return send(res, 502, { error: 'Hermes model options invalid' });
          }
          const providers = Array.isArray(raw?.providers)
            ? (raw.providers as unknown[])
                .filter(
                  (p): p is Record<string, unknown> =>
                    !!p && typeof p === 'object' && Array.isArray((p as Record<string, unknown>).models) && ((p as Record<string, unknown>).models as unknown[]).length > 0
                )
                .map((p) => ({
                  slug: typeof p.slug === 'string' ? p.slug : '',
                  name: typeof p.name === 'string' && p.name ? p.name : String(p.slug || ''),
                  isCurrent: p.is_current === true,
                  models: (p.models as unknown[]).map((m) => String(m)).filter(Boolean),
                  capabilities: p.capabilities && typeof p.capabilities === 'object' ? p.capabilities : {},
                }))
            : [];
          return send(res, 200, {
            object: 'list',
            model: typeof raw.model === 'string' ? raw.model : '',
            provider: typeof raw.provider === 'string' ? raw.provider : '',
            providers,
          });
        });
        upRes.on('error', () => res.destroy());
      }
    );
  } catch (e) {
    return send(res, 502, { error: 'Hermes unavailable', detail: (e as Error).message });
  }
  upReq.on('timeout', () => {
    upReq.destroy();
    if (!res.headersSent) send(res, 504, { error: 'Hermes timeout' });
    else res.destroy();
  });
  upReq.on('error', (e: Error) => {
    if (res.headersSent || res.writableEnded) {
      res.destroy();
      return;
    }
    send(res, 503, { error: 'Hermes unavailable', detail: e.message });
  });
  upReq.end();
}

export interface ChatSetupStatus {
  enabled: boolean;
  baseUrl: string;
  needsSetup: boolean;
  missing: string[];
}

/**
 * Chat 启动引导检查：Base URL / API Key / Model 为必需项（API Key 不参与返回值）。
 * missing 使用配置字段路径，便于前端映射到引导窗口对应字段。
 */
function chatSetupStatus(): ChatSetupStatus {
  const h = cfg.hermes;
  const missing: string[] = [];
  if (!h.enabled) missing.push('hermes.enabled');
  const baseUrlOk = parseHermesBaseUrl(String(h.baseUrl || '').trim()) !== null;
  if (!baseUrlOk) missing.push('hermes.baseUrl');
  if (!isHeaderToken(h.apiKey)) missing.push('hermes.apiKey');
  if (String(h.apiServerKey || '').trim() && !isHeaderToken(h.apiServerKey)) {
    missing.push('hermes.apiServerKey');
  }
  if (!String(h.model || '').trim()) missing.push('hermes.model');
  return {
    enabled: !!h.enabled,
    baseUrl: h.baseUrl,
    needsSetup: missing.length > 0,
    missing,
  };
}

export { proxyHermesChat, proxyHermesSessions, getChatSkills, getChatModelOptions, chatSetupStatus };
