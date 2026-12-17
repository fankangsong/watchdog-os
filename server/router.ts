/**
 * 路由模块：HTTP 请求分发（公开接口 / 鉴权接口 / 各 app API / 静态页面回退）
 * 与 WebSocket 升级处理（终端代理）。
 * 从 server.js 原样搬移（原 1608-1797 行），分发顺序、鉴权次序（401 优先于 503）
 * 与 basePath 剥离语义均保持不变。
 */
'use strict';

import * as crypto from 'crypto';
import * as os from 'os';
import type { Duplex } from 'stream';
import type { Socket } from 'net';
import {
  cfg, BASE, COOKIE_NAME, DEVICE_COOKIE_NAME, JWT_SECRET,
  JWT_EXPIRES, REMEMBER_EXPIRES, COOKIE_SECURE_MODE, ORIGIN_ALLOW_LIST,
} from './config';
import { send, redirect, safeEqual, readBody, parseCookies } from './lib/http';
import { signJwt, checkAuth, deviceDigest } from './lib/auth';
import { state } from './api/metrics';
import { printTestPage, printFile, resumePrinter, controlPrinterJob, getPrinterHistory } from './api/printer';
import { serveFile, serveIndex, servePwaFile } from './static';
import { ttydReady, ttydError, proxyTerminalToken, proxyTerminalWs } from './api/terminal';
import { runnerStatusPayload, startRunnerJob, stopRunnerJob, currentJob } from './api/runner';
import blog = require('./api/blog');
import { proxyHermesChat, proxyHermesSessions, getChatSkills, getChatModelOptions } from './api/chat';
import { getDeepseekUsage, getBigmodelUsage } from './api/usage';
import { getTimeSnapshot } from './api/time';
import { fsRoute } from './api/fs';
import { mountsRoute } from './api/mounts';
import { archiveRoute } from './api/archive';
import { prefsRoute } from './api/prefs';
import { draftsRoute } from './api/drafts';
import { logUnauthorized, logLogin, logLogout, auditRoute } from './api/audit';
import type { Req, Res, JwtPayload } from './types';
import type { PrintRequest, PrinterOpError, PrinterOpSuccess } from './api/printer';
import type { RunnerJob } from './api/runner';

/** 登录请求体（宽松解析，鉴权时逐项校验；字段类型刻意放宽以承接 JSON.parse 的任意输入） */
export interface LoginBody {
  username?: unknown;
  password?: unknown;
  remember?: unknown;
}

/** printer 写接口返回形状（成功 { ok } 或失败 { error, detail }，供路由统一判定状态码） */
export type PrinterOpOutcome = PrinterOpSuccess | PrinterOpError;

/** printer 模块返回的 error → HTTP 状态码映射（所有 printer 写接口共用；未列出的按 500） */
export interface PrinterErrorStatus {
  [error: string]: number;
}

/** runner / blog 任务启动返回（成功带 job，失败带 error/detail；兼容两分支的可选字段） */
export interface JobStartOutcome {
  error?: string;
  detail?: string;
  job?: RunnerJob | null;
}

/**
 * 本次登录响应是否为会话 Cookie 附加 Secure 属性（COOKIE_SECURE 三态：auto / always / never）。
 * auto：仅当请求本身走 HTTPS 时附加——覆盖 Nginx 等反代终结 TLS（X-Forwarded-Proto / X-Forwarded-Ssl），
 * 同时避免内网纯 HTTP 部署因 Secure Cookie 被浏览器直接丢弃而出现「登录成功但后续全部 401」。
 */
function cookieSecureFor(req: Req): boolean {
  if (COOKIE_SECURE_MODE === 'always') return true;
  if (COOKIE_SECURE_MODE === 'never') return false;
  if (req.socket && (req.socket as { encrypted?: boolean }).encrypted) return true;
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  if (proto === 'https') return true;
  return String(req.headers['x-forwarded-ssl'] || '').trim().toLowerCase() === 'on';
}

/**
 * 终端 WS 升级的 Origin 白名单（依赖 cookie 的 WS 需防跨站劫持，SameSite=Lax 只是浏览器侧的隐式防线）。
 * 规则：缺失 Origin 放行（curl、测试脚本等非浏览器客户端必须可用）→ 命中 PUBLIC_ORIGIN 放行
 * → 否则按同源推导（http://<Host> 或 https://<Host>，兼容反代终结 TLS）。
 */
function originAllowed(req: Req): boolean {
  const origin = req.headers.origin;
  if (!origin) return true;
  const norm = (s: unknown): string => String(s || '').trim().replace(/\/+$/, '').toLowerCase();
  const o = norm(origin);
  if (ORIGIN_ALLOW_LIST.includes(o)) return true;
  const host = String(req.headers.host || '').toLowerCase();
  if (!host) return false;
  return o === `http://${host}` || o === `https://${host}`;
}

/** printer 模块返回的 error → HTTP 状态码（所有 printer 写接口共用；未列出的按 500） */
const PRINTER_ERROR_STATUS: PrinterErrorStatus = {
  'Bad printer name': 400,
  'Bad paper size': 400,
  'Bad color mode': 400,
  'Bad page range': 400,
  'Bad job id': 400,
  'Bad job action': 400,
  'Not a regular file': 400,
  'File too large to print': 400,
  'File not readable': 400,
  'Unsupported file type': 400,
  'Invalid request body': 400,
  'Path is outside the allowed roots': 403,
  'File not found': 404,
  'Printer not found': 404,
  'CUPS unavailable': 503,
};

/** Printer API 路径白名单（统一 JWT 鉴权；GET 状态 / 历史 / POST 各写接口） */
const PRINTER_PATHS = [
  '/api/printer',
  '/api/printer/history',
  '/api/printer/test-page',
  '/api/printer/print',
  '/api/printer/resume',
  '/api/printer/job',
];

/**
 * 统一 401 出口：先落审计日志再回响应。
 * 响应体与 WWW-Authenticate 头保持原样（既有测试与前端依赖此契约）；
 * 日志写入是 fire-and-forget，任何失败都不可能改变 401 的结果。
 */
function unauthorized(req: Req, res: Res): void {
  logUnauthorized(req);
  return send(res, 401, { error: 'Unauthorized' }, { 'WWW-Authenticate': 'Bearer' });
}

async function route(req: Req, res: Res, url: URL): Promise<void> {
  let p = url.pathname;
  // 剥离 basePath 前缀
  if (BASE !== '/') {
    // 根路径 / 或 BASE 无斜杠 → 302 到 BASE/，保证相对路径资源（css/js/api）可解析
    if (p === '/' || p === BASE) return redirect(res, BASE + '/');
    if (p.startsWith(BASE + '/')) p = p.slice(BASE.length);
    else return send(res, 404, { error: 'not found' });
  }

  /* ---- 公开接口 ---- */
  if (p === '/api/health') return send(res, 200, { ok: true, basePath: BASE });
  // 权威时间：非敏感信息，公开可取（登录页/未登录也能用，便于排查客户端时钟漂移）。
  // 只返回时间戳与校时元数据，不写审计、不触发前端全局登出。
  if (p === '/api/time') return send(res, 200, getTimeSnapshot());

  /* ---- 会话探测（公开接口，恒 200，刻意不返回 401）----
     登录页需要知道「当前浏览器是否持有有效会话」，但前端读不到 HttpOnly Cookie，
     只能问服务端。用受保护接口探测有两个副作用：① 访客每次打开登录页都会走 unauthorized()
     写一条 401 审计，把「自己人刷新页面」混进撞库信号；② 已登录时白拉整份 metrics
     （含 history / processes / docker / printer，几十 KB）。
     这里恒返回 200 + 布尔：响应只有几十字节，不写审计、不触发前端全局登出，
     也不返回主机名等任何信息（等价于「你自己带来的 Cookie 是否有效」，匿名面不扩大）。 */
  if (p === '/api/auth/check') return send(res, 200, { authenticated: checkAuth(req) });

  if (p === '/api/login' && req.method === 'POST') {
    const startedAt = Date.now();
    // 注意：失败分支含 600ms 防爆破延迟，durationMs 会偏大——这是刻意保留的人工耗时，便于识别撞库节奏
    const elapsed = () => Date.now() - startedAt;
    let body: LoginBody;
    try {
      body = JSON.parse((await readBody(req)) || '{}') as LoginBody;
    } catch {
      logLogin(req, { ok: false, reason: 'bad-body', status: 400, durationMs: elapsed() });
      return send(res, 400, { error: 'Invalid request body' });
    }
    // 用户名：安全约束完全由部署者决定——LOGIN_USERNAME 未配置时不启用用户名校验（兼容只传 password 的老客户端），
    // 配置了才要求提交值精确匹配。代码里没有任何内置默认用户名，避免把账号名写死成凭据的一部分。
    const usernameRequired = !!cfg.username;
    const rawUser = String(body.username == null || body.username === '' ? '' : body.username);
    if (usernameRequired) {
      if (!/^[A-Za-z0-9_.-]{1,64}$/.test(rawUser)) {
        logLogin(req, { ok: false, reason: 'bad-username', status: 400, durationMs: elapsed() });
        return send(res, 400, { error: 'Invalid username' });
      }
    }
    const userOk = !usernameRequired || safeEqual(rawUser, cfg.username);
    const pass = String(body.password || '');
    const passOk = safeEqual(
      crypto.createHash('sha256').update(pass).digest('hex'),
      crypto.createHash('sha256').update(cfg.password).digest('hex')
    );
    if (!userOk || !passOk) {
      await new Promise<void>((r) => setTimeout(r, 600)); // 简单防爆破，用户名/密码失败统一延迟避免区分
      logLogin(req, {
        ok: false,
        reason: passOk ? 'bad-username' : 'bad-password',
        status: 401,
        durationMs: elapsed(),
      });
      return send(res, 401, { error: 'Incorrect username or password' });
    }
    const remember = body.remember === true;
    const did = parseCookies(req)[DEVICE_COOKIE_NAME] || '';
    if (remember && !did) {
      // 记住密码必须绑定设备：无设备 ID 时拒绝签发，避免 token 脱离设备被复用
      logLogin(req, { ok: false, reason: 'missing-device', status: 400, durationMs: elapsed() });
      return send(res, 400, { error: 'Device identifier required' });
    }
    const iat = Math.floor(Date.now() / 1000);
    const ttl = remember ? REMEMBER_EXPIRES : JWT_EXPIRES;
    // 未配置用户名时 sent sub 保持原有系统标识，不凭空制造一个内置账号名
    const payload: JwtPayload = { sub: rawUser || cfg.username || 'sysprobe', iat, exp: iat + ttl };
    if (remember) {
      const dfp = deviceDigest(req);
      // pwd 仅为因子声明（证明会话经由密码校验签发）；绝不存明文，也不参与 checkAuth 校验
      payload.dfp = dfp;
      payload.pwd = crypto.createHmac('sha256', JWT_SECRET)
        .update(cfg.password + '|' + dfp)
        .digest('hex');
      payload.rmb = true;
    }
    const jwt = signJwt(payload);
    const attrs = [
      `${COOKIE_NAME}=${jwt}`,
      `Path=${BASE}`,
      'HttpOnly',
      'SameSite=Lax',
      `Max-Age=${ttl}`,
    ];
    // Secure 让会话 Cookie 只走 HTTPS；auto 模式下仅 HTTPS 请求附加（见 cookieSecureFor）
    if (cookieSecureFor(req)) attrs.push('Secure');
    const cookie = attrs.join('; ');
    logLogin(req, { ok: true, reason: 'ok', status: 200, durationMs: elapsed() });
    // 不回传 token：会话凭据只存在于 HttpOnly Cookie，避免落入响应体 / 代理日志
    return send(res, 200, { ok: true, expiresIn: ttl }, { 'Set-Cookie': cookie });
  }

  /* ---- Printer API（GET 状态 / POST 测试页 / POST 打印文件 / POST 恢复打印机 / POST 任务控制，统一 JWT 鉴权）---- */
  if (PRINTER_PATHS.includes(p)) {
    if (!checkAuth(req)) {
      return unauthorized(req, res);
    }
    // 未启用时 503；已启用但 CUPS 不可用时仍返回 200 + available=false（与 docker 一致）
    if (p === '/api/printer') {
      if (!cfg.printer.enabled) return send(res, 503, { error: 'Printer disabled' });
      return send(res, 200, state.printer);
    }
    // 历史独立接口：由后台 60s 采集一次并缓存，GET 直接回缓存（不阻塞在 CUPS 查询上）
    if (p === '/api/printer/history') {
      if (!cfg.printer.enabled) return send(res, 503, { error: 'Printer disabled' });
      return send(res, 200, getPrinterHistory());
    }
    // 以下均为 POST 写接口：
    //  test-page：{ printer }                             提交 CUPS 测试页
    //  print：    { path, printer, paperSize, colorMode, pageRange } 打印指定文件
    //  resume：   { printer }                             解除「已停止 / 拒收新任务」
    //  job：      { printer, jobId, action }              队列任务暂停/恢复/取消/删除
    if (req.method !== 'POST') return send(res, 404, { error: 'not found' });
    if (!cfg.printer.enabled) return send(res, 503, { error: 'Printer disabled' });
    let body: PrintRequest;
    try {
      body = JSON.parse((await readBody(req)) || '{}') as PrintRequest;
    } catch {
      return send(res, 400, { error: 'Invalid request body' });
    }
    let r: PrinterOpOutcome;
    if (p === '/api/printer/test-page') r = await printTestPage(body.printer as string);
    else if (p === '/api/printer/print') r = await printFile(body);
    else if (p === '/api/printer/resume') r = await resumePrinter(body.printer as string);
    else r = await controlPrinterJob(body);
    const opErr = r as PrinterOpError;
    const status = PRINTER_ERROR_STATUS[opErr.error] || 500;
    if (opErr.error) return send(res, status, { error: opErr.error, detail: opErr.detail || '' });
    return send(res, 200, r);
  }

  /* ---- 登出（幂等，刻意不要求有效会话）----
     过期 / 伪造 / 缺失的会话也返回 200 并清 Cookie：否则浏览器会一直带着失效 Cookie，
     前端每次轮询都 401、用户只能在「登录页 ↔ 401」之间打转（退出登录必须能兜住这种状态）。
     审计只在会话有效时记录——未授权的登出请求可能只是撞库噪声，不该污染登录审计。 */
  if (p === '/api/logout') {
    if (checkAuth(req)) logLogout(req);
    const attrs = [`${COOKIE_NAME}=`, `Path=${BASE}`, 'HttpOnly', 'SameSite=Lax', 'Max-Age=0'];
    if (cookieSecureFor(req)) attrs.push('Secure');
    return send(res, 200, { ok: true }, { 'Set-Cookie': attrs.join('; ') });
  }

  /* ---- 需要鉴权的接口 ---- */
  if (p === '/api/metrics' || p === '/api/docker' || p === '/api/processes') {
    if (!checkAuth(req)) {
      return unauthorized(req, res);
    }
    if (p === '/api/metrics') {
      state.host.uptime = os.uptime();
      return send(res, 200, state);
    }
    if (p === '/api/docker') return send(res, 200, state.docker);
    if (p === '/api/processes') return send(res, 200, state.processes);
  }

  /* ---- 终端代理（ttyd，复用 JWT 鉴权）---- */
  if (p.startsWith('/api/terminal/')) {
    if (!checkAuth(req)) {
      return unauthorized(req, res);
    }
    if (!cfg.terminal.enabled) return send(res, 503, { error: 'Terminal disabled' });
    // 终端已启用但 ttyd 尚未就绪（未安装 / 端口被占用 / 正在重试）：明确区分于“未启用”
    if (!ttydReady()) {
      return send(res, 503, { error: 'Terminal unavailable', detail: ttydError() || 'ttyd 正在启动' });
    }
    if (p === '/api/terminal/token') return proxyTerminalToken(req, res);
    return send(res, 404, { error: 'not found' });
  }

  /* ---- 归档 API（解压 / 压缩，单请求 NDJSON 进度流）----
     必须排在下面的 /api/fs/ 之前：后者是前缀匹配，会把 /api/fs/archive/* 一并吃掉。 */
  if (p.startsWith('/api/fs/archive/')) {
    if (!checkAuth(req)) {
      return unauthorized(req, res);
    }
    return archiveRoute(req, res, p, url);
  }

  /* ---- 文件管理 API（零依赖 fs 操作，统一 JWT 鉴权）---- */
  if (p.startsWith('/api/fs/')) {
    if (!checkAuth(req)) {
      return unauthorized(req, res);
    }
    return fsRoute(req, res, p, url);
  }

  /* ---- 网络挂载 API（Files 的 SMB / WebDAV 远程目录，统一 JWT 鉴权）----
     mount/unmount 经 sudo -n mount-helper.sh 提权；配置与状态接口无需 sudo。 */
  if (p === '/api/mounts' || p.startsWith('/api/mounts/')) {
    if (!checkAuth(req)) {
      return unauthorized(req, res);
    }
    return mountsRoute(req, res, p, url);
  }

  /* ---- 用户偏好 API（Editor 视图选项，落盘 ~/.watchdog-os/data.json，统一 JWT 鉴权）---- */
  if (p.startsWith('/api/prefs/')) {
    if (!checkAuth(req)) {
      return unauthorized(req, res);
    }
    return prefsRoute(req, res, p);
  }

  /* ---- 编辑器草稿 API（未保存内容自动缓存，落盘 ~/.watchdog-os/drafts，统一 JWT 鉴权）---- */
  if (p === '/api/drafts' || p.startsWith('/api/drafts/')) {
    if (!checkAuth(req)) {
      return unauthorized(req, res);
    }
    return draftsRoute(req, res, p, url);
  }

  /* ---- 登录审计日志 API（审查 + 统计 + CSV 导出，统一 JWT 鉴权）---- */
  if (p.startsWith('/api/audit/')) {
    if (!checkAuth(req)) {
      return unauthorized(req, res);
    }
    return auditRoute(req, res, p, url);
  }

  /* ---- Runner API（脚本任务触发，统一 JWT 鉴权）---- */
  if (p.startsWith('/api/runner/')) {
    if (!checkAuth(req)) {
      return unauthorized(req, res);
    }
    // status 是信息性接口：未启用时也返回 200 + enabled=false，便于前端区分"未配置"与"服务异常"
    if (p === '/api/runner/status' && req.method === 'GET') {
      const q = url.searchParams;
      let lines = parseInt(q.get('lines') || '300', 10);
      if (!Number.isFinite(lines) || lines < 1) lines = 300;
      lines = Math.min(lines, 2000);
      return send(res, 200, runnerStatusPayload(lines));
    }
    if (!cfg.runner.enabled || !cfg.runner.scriptPath) {
      return send(res, 503, { error: 'Runner disabled' });
    }
    if (p === '/api/runner/start' && req.method === 'POST') {
      const r: JobStartOutcome = startRunnerJob();
      if (r.error === 'Job already running') return send(res, 409, { error: r.error, job: r.job });
      if (r.error === 'Script not found') return send(res, 400, { error: r.error });
      if (r.error) return send(res, 500, { error: r.error, detail: r.detail || '' });
      return send(res, 200, { ok: true, jobId: r.job!.id, startedAt: r.job!.startedAt, script: r.job!.script });
    }
    if (p === '/api/runner/stop' && req.method === 'POST') {
      if (!stopRunnerJob()) return send(res, 409, { error: 'No job running' });
      return send(res, 200, { ok: true, job: currentJob() });
    }
    return send(res, 404, { error: 'not found' });
  }

  /* ---- Blog API（static-gallary-generator 构建触发，统一 JWT 鉴权，与 Runner 同构）---- */
  if (p.startsWith('/api/blog/')) {
    if (!checkAuth(req)) {
      return unauthorized(req, res);
    }
    // status 是信息性接口：未启用时也返回 200 + enabled=false，便于前端区分"未配置"与"服务异常"
    if (p === '/api/blog/status' && req.method === 'GET') {
      const q = url.searchParams;
      let lines = parseInt(q.get('lines') || '300', 10);
      if (!Number.isFinite(lines) || lines < 1) lines = 300;
      lines = Math.min(lines, 2000);
      return send(res, 200, blog.statusPayload(lines));
    }
    if (!cfg.blog.enabled || !cfg.blog.scriptPath) {
      return send(res, 503, { error: 'Blog disabled' });
    }
    if (p === '/api/blog/start' && req.method === 'POST') {
      const r: JobStartOutcome = blog.startJob();
      if (r.error === 'Job already running') return send(res, 409, { error: r.error, job: r.job });
      if (r.error === 'Script not found') return send(res, 400, { error: r.error });
      if (r.error) return send(res, 500, { error: r.error, detail: r.detail || '' });
      return send(res, 200, { ok: true, jobId: r.job!.id, startedAt: r.job!.startedAt, script: r.job!.script });
    }
    if (p === '/api/blog/stop' && req.method === 'POST') {
      if (!blog.stopJob()) return send(res, 409, { error: 'No job running' });
      return send(res, 200, { ok: true, job: blog.currentJob() });
    }
    return send(res, 404, { error: 'not found' });
  }

  /* ---- Hermes 聊天代理（OpenAI 兼容 API + Sessions 转发，统一 JWT 鉴权）---- */
  if (
    p === '/api/chat/status' ||
    p === '/api/chat/skills' ||
    p === '/api/chat/model-options' ||
    p === '/api/chat/completions' ||
    p.startsWith('/api/chat/sessions')
  ) {
    if (!checkAuth(req)) {
      return unauthorized(req, res);
    }
    // status 是信息性接口：未启用时也返回 200 + enabled=false，便于前端区分"未配置"与"服务异常"（不含 apiKey）
    if (p === '/api/chat/status' && req.method === 'GET') {
      return send(res, 200, { enabled: !!cfg.hermes.enabled, baseUrl: cfg.hermes.baseUrl });
    }
    if (!cfg.hermes.enabled) return send(res, 503, { error: 'Hermes chat disabled' });
    if (p === '/api/chat/skills' && req.method === 'GET') {
      return getChatSkills(req, res);
    }
    if (p === '/api/chat/model-options' && req.method === 'GET') {
      return getChatModelOptions(req, res);
    }
    if (p === '/api/chat/completions' && req.method === 'POST') {
      let body: string;
      try {
        body = await readBody(req, 8 * 1024 * 1024); // 聊天消息（可能含图片 base64）允许较大 body
      } catch {
        return send(res, 413, { error: 'body too large' });
      }
      return proxyHermesChat(req, res, Buffer.from(body, 'utf8'));
    }
    // Sessions API 子路由：白名单解析（单段 id，天然拒绝 '..' 与多级路径），id decode 后再校验字符集
    if (p.startsWith('/api/chat/sessions')) {
      const sub = p.slice('/api/chat/sessions'.length); // '' | '/{id}' | '/{id}/messages'
      if (sub === '' && req.method === 'GET') {
        return proxyHermesSessions(req, res, 'list', null, url.search);
      }
      const m = sub.match(/^\/([^/]+)(\/messages)?$/);
      if (m) {
        let id = '';
        try {
          id = decodeURIComponent(m[1]);
        } catch {
          return send(res, 400, { error: 'bad session id' });
        }
        if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(id)) {
          return send(res, 400, { error: 'bad session id' });
        }
        if (req.method === 'GET') {
          return proxyHermesSessions(req, res, m[2] ? 'messages' : 'meta', id, url.search);
        }
        if (req.method === 'DELETE') {
          return proxyHermesSessions(req, res, 'delete', id, '');
        }
      }
      return send(res, 404, { error: 'not found' });
    }
    return send(res, 404, { error: 'not found' });
  }

  /* ---- 大模型用量 Dashboard 代理（余额/配额，统一 JWT 鉴权）---- */
  if (p === '/api/usage/deepseek' || p === '/api/usage/bigmodel') {
    if (!checkAuth(req)) {
      return unauthorized(req, res);
    }
    if (!cfg.usage.enabled) return send(res, 503, { error: 'Usage dashboard disabled' });
    if (req.method !== 'GET') return send(res, 404, { error: 'not found' });
    return p === '/api/usage/deepseek' ? getDeepseekUsage(req, res) : getBigmodelUsage(req, res);
  }

  /* ---- 财务账本 API（CSV 增量导入 / 多维查询 / 报表 / SQLite 备份恢复，统一 JWT 鉴权）----
     刻意块内惰性 require：顶部 require 会牵连 node:sqlite，导致 Node<22.5 的环境启动即崩，
     而账本只是可选功能。401 优先于 503：未登录者不能据此探测功能开关。 */
  if (p === '/api/ledger' || p.startsWith('/api/ledger/')) {
    if (!checkAuth(req)) {
      return unauthorized(req, res);
    }
    const { ledgerRoute } = (await import('./api/ledger')) as unknown as {
      ledgerRoute: (req: Req, res: Res, p: string, url: URL) => void | Promise<void>;
    };
    return ledgerRoute(req, res, p, url);
  }

  /* ---- 静态页面 ---- */
  // SPA：所有页面路径统一返回 index.html，登录 / 仪表盘由前端按鉴权态切换
  if (p === '/' || p === '/index.html' || p === '/login') {
    return serveIndex(res);
  }

  // PWA 文件：manifest / Service Worker / 图标（basePath 根下的固定路径，无鉴权）
  if (p === '/manifest.webmanifest' || p === '/sw.js' || p.startsWith('/icons/')) {
    return servePwaFile(res, p.slice(1));
  }

  // 静态资源：仅构建产物 assets/（带内容 hash），其余路径一律 404
  if (p.startsWith('/assets/')) {
    return serveFile(res, p.slice(1));
  }

  return send(res, 404, { error: 'not found' });
}

/**
 * 拒绝 WS 升级：先回一句 HTTP 错误再断开。
 * 静默 destroy 会被反向代理翻成 502 Bad Gateway，把「Origin 不匹配 / 未登录」等
 * 真实原因掩盖掉（浏览器只报 WebSocket connection failed）；明确的状态码可在
 * 浏览器 Network 面板与外代日志里直接看到，是排障第一手线索。
 */
function rejectUpgrade(socket: Duplex, status: number, reason: string): void {
  try {
    socket.end(`HTTP/1.1 ${status} ${reason}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
  } catch {
    /* socket 已损坏时放弃写响应，直接断开 */
    socket.destroy();
  }
}

/** WebSocket 升级：仅放行鉴权后的终端代理路径（与 route() 相同的 BASE 前缀剥离逻辑）。
 *  401 优先于 503/403（与 HTTP 路由一致：未通过鉴权者无法据此探测终端配置）。 */
function handleUpgrade(req: Req, socket: Duplex): void {
  try {
    const url = new URL(req.url!, 'http://localhost');
    let p = url.pathname;
    if (BASE !== '/') {
      if (p === BASE || p === BASE + '/') p = '/';
      else if (p.startsWith(BASE + '/')) p = p.slice(BASE.length);
      else return rejectUpgrade(socket, 404, 'Not Found');
    }
    if (p !== '/api/terminal/ws') return rejectUpgrade(socket, 404, 'Not Found');
    // 鉴权在前、来源校验在后：未通过鉴权者无法据此探测 Origin 配置
    if (!checkAuth(req)) {
      logUnauthorized(req);
      return rejectUpgrade(socket, 401, 'Unauthorized');
    }
    if (!cfg.terminal.enabled) return rejectUpgrade(socket, 503, 'Terminal disabled');
    if (!ttydReady()) return rejectUpgrade(socket, 503, 'Terminal unavailable');
    if (!originAllowed(req)) return rejectUpgrade(socket, 403, 'Origin not allowed');
    proxyTerminalWs(req, socket as Socket, url.search);
  } catch {
    socket.destroy();
  }
}

export { route, handleUpgrade };
