#!/usr/bin/env node
/*
 * 记住密码（设备指纹绑定）登录 API 冒烟测试：零依赖，自起自停 server 子进程。
 * 覆盖：用户名校验、remember token 7 天有效期、JWT 三因子（无明文密码）、
 *       设备绑定（匹配/不匹配/缺失）、向后兼容、审计脱敏、不回传 token。
 */
'use strict';
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const PORT = 3227;
const BASE = `http://127.0.0.1:${PORT}`;
const ROOT = path.join(__dirname, '..');
const TMP = path.join(os.tmpdir(), 'wd-remember-test-' + Date.now());
const LOG_DIR = path.join(TMP, 'login-log');
const PASSWORD = process.env.PASSWORD || 'test123';
const JWT_SECRET = process.env.JWT_SECRET || 'test-only-jwt-secret-0123456789abcdef0123456789';
// 用户名完全由部署配置决定：测试用自定义值，证明代码里没有内置默认账号名
const USERNAME = 'ops-user-01';
const DEVICE_ID = 'device-alpha-0001';

let passed = 0;
let failed = 0;
function ok(name, cond, extra = '') {
  if (cond) {
    passed++;
    console.log(`PASS ${name}${extra ? ' — ' + extra : ''}`);
  } else {
    failed++;
    console.log(`FAIL ${name}${extra ? ' — ' + extra : ''}`);
  }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function startServer() {
  return spawn(process.execPath, ['--import', 'tsx', path.join(ROOT, 'server', 'index.ts')], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: String(PORT),
      PASSWORD,
      JWT_SECRET,
      LOGIN_USERNAME: USERNAME,
      BASE_PATH: '/',
      LOGIN_LOG_ENABLED: 'true',
      LOGIN_LOG_DIR: LOG_DIR,
      LOGIN_LOG_401_DEDUPE_SEC: '0',
      LOGIN_LOG_BRUTE_THRESHOLD: '100',
    },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
}

async function waitHealth() {
  for (let i = 0; i < 50; i++) {
    try {
      const r = await fetch(`${BASE}/api/health`);
      if (r.ok) return true;
    } catch {
      /* 未就绪继续等 */
    }
    await sleep(200);
  }
  return false;
}

async function req(p, opts = {}, cookies = '') {
  const headers = Object.assign({}, opts.headers || {});
  if (cookies) headers.Cookie = cookies;
  const r = await fetch(BASE + p, Object.assign({}, opts, { headers, redirect: 'manual' }));
  return { status: r.status, body: await r.text(), setCookie: r.headers.get('set-cookie') || '' };
}

async function login(body, headers = {}, cookies = '') {
  return req('/api/login', {
    method: 'POST',
    headers: Object.assign({ 'content-type': 'application/json' }, headers),
    body: JSON.stringify(body),
  }, cookies);
}

/** 解 JWT payload（只用于测试断言，不验签） */
function payload(token) {
  return JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'));
}
function tokenOf(setCookie) {
  return (setCookie.split(';')[0].match(/^sp_token=(.+)$/) || [])[1] || '';
}
function readLogLines() {
  if (!fs.existsSync(LOG_DIR)) return [];
  const out = [];
  for (const name of fs.readdirSync(LOG_DIR)) {
    if (!/^\d{4}-\d{2}-\d{2}\.jsonl$/.test(name)) continue;
    for (const line of fs.readFileSync(path.join(LOG_DIR, name), 'utf8').split('\n')) {
      if (!line.trim()) continue;
      try { out.push(JSON.parse(line)); } catch { /* 忽略半行 */ }
    }
  }
  return out;
}

(async () => {
  let child = startServer();
  let exited = null;
  child.on('exit', (code) => { if (exited === null) exited = code; });
  try {
    ok('server health', await waitHealth());
    const probe = await fetch(`${BASE}/api/audit/login-log`);
    if (exited !== null || probe.status !== 401) {
      throw new Error(`端口 ${PORT} 上的服务不是本次实例（child exit=${exited}, probe=${probe.status}）`);
    }

    /* --- 0. 源码无内置默认用户名 --- */
    const configSrc = fs.readFileSync(path.join(ROOT, 'server', 'config.ts'), 'utf8');
    ok('#0 config.ts 未写死 admin 作为默认用户名',
      !/LOGIN_USERNAME['"]\s*,\s*['"]admin['"]/.test(configSrc) && !/username:\s*['"]admin['"]/.test(configSrc),
      (configSrc.match(/username:.*LOGIN_USERNAME.*/) || [''])[0]);

    /* --- 1. 已配置用户名时，缺用户名不得登录 --- */
    let r = await login({ password: PASSWORD });
    ok('#1 配置了用户名后缺用户名 401', r.status === 401, `status=${r.status}`);
    r = await login({ username: USERNAME, password: PASSWORD });
    ok('#1 正确用户名+密码 200', r.status === 200, `status=${r.status}`);
    let loginBody = JSON.parse(r.body || '{}');
    ok('#1 expiresIn=86400', loginBody.expiresIn === 86400, JSON.stringify(loginBody));
    const oldToken = tokenOf(r.setCookie);
    const oldPayload = payload(oldToken);
    ok('#1 普通 token 无 dfp', !('dfp' in oldPayload), JSON.stringify(Object.keys(oldPayload)));
    ok('#1 普通 token sub=配置的用户名', oldPayload.sub === USERNAME, oldPayload.sub);
    let guarded = await req('/api/metrics', {}, `sp_token=${oldToken}`);
    ok('#1 普通 token 无设备 cookie 仍 200', guarded.status === 200, `status=${guarded.status}`);
    guarded = await req('/api/metrics', {}, `sp_token=${oldToken}; sp_did=random-other`);
    ok('#1 普通 token 任意设备 cookie 仍 200', guarded.status === 200, `status=${guarded.status}`);

    /* --- 2~5. 用户名校验 --- */
    r = await login({ username: USERNAME, password: PASSWORD });
    ok('#2 正确用户名 200', r.status === 200, `status=${r.status}`);
    r = await login({ username: 'root', password: PASSWORD });
    ok('#3 错误用户名 401', r.status === 401, `status=${r.status}`);
    r = await login({ username: USERNAME, password: 'wrong-pass' });
    ok('#4 错误密码 401', r.status === 401, `status=${r.status}`);
    r = await login({ username: '../x', password: PASSWORD });
    ok('#5 非法用户名 400', r.status === 400, `status=${r.status}`);

    /* --- 6. remember + 设备 ID：三因子 --- */
    r = await login({ username: USERNAME, password: PASSWORD, remember: true }, {}, `sp_did=${DEVICE_ID}`);
    ok('#6 remember 登录 200', r.status === 200, `status=${r.status}`);
    loginBody = JSON.parse(r.body || '{}');
    ok('#6 expiresIn=604800', loginBody.expiresIn === 604800, JSON.stringify(loginBody));
    ok('#6 Max-Age=604800', /;\s*Max-Age=604800(?:;|$)/i.test(r.setCookie), r.setCookie);
    const rememberToken = tokenOf(r.setCookie);
    const rememberPayload = payload(rememberToken);
    ok('#6 payload 含 rmb:true', rememberPayload.rmb === true, JSON.stringify(rememberPayload));
    ok('#6 payload 含 sub=admin', rememberPayload.sub === USERNAME, rememberPayload.sub);
    ok('#6 payload 含 dfp（hex）', /^[0-9a-f]{64}$/.test(rememberPayload.dfp || ''), rememberPayload.dfp);
    ok('#6 payload 含 pwd 摘要（hex）', /^[0-9a-f]{64}$/.test(rememberPayload.pwd || ''), rememberPayload.pwd);
    ok('#6 payload 无明文密码', !JSON.stringify(rememberPayload).includes(PASSWORD), JSON.stringify(rememberPayload));
    ok('#15 响应体不回传 token/dfp/pwd',
      !('token' in loginBody) && !('dfp' in loginBody) && !('pwd' in loginBody), JSON.stringify(loginBody));
    ok('#6 Cookie 仍 HttpOnly', /;\s*HttpOnly/i.test(r.setCookie), r.setCookie);
    ok('#6 Cookie 仍 SameSite=Lax', /;\s*SameSite=Lax/i.test(r.setCookie), r.setCookie);

    /* --- 7. remember 无设备 ID → 400 --- */
    r = await login({ username: USERNAME, password: PASSWORD, remember: true });
    ok('#7 remember 无设备 ID 400', r.status === 400, `status=${r.status}`);

    /* --- 8~11. 设备绑定 --- */
    const rc = `sp_token=${rememberToken}; sp_did=${DEVICE_ID}`;
    guarded = await req('/api/metrics', {}, rc);
    ok('#8 设备匹配 → 200', guarded.status === 200, `status=${guarded.status}`);
    guarded = await req('/api/metrics', {}, `sp_token=${rememberToken}; sp_did=device-beta-0002`);
    ok('#9 设备不匹配 → 401', guarded.status === 401, `status=${guarded.status}`);
    guarded = await req('/api/metrics', {}, `sp_token=${rememberToken}`);
    ok('#10 缺设备 cookie → 401', guarded.status === 401, `status=${guarded.status}`);
    guarded = await req('/api/auth/check', {}, `sp_token=${rememberToken}; sp_did=device-beta-0002`);
    const probeBody = JSON.parse(guarded.body || '{}');
    ok('#11 auth/check 设备不匹配 → 200 + false',
      guarded.status === 200 && probeBody.authenticated === false, `status=${guarded.status} body=${guarded.body}`);

    /* --- 13. Secure 属性 --- */
    r = await login(
      { username: USERNAME, password: PASSWORD, remember: true },
      { 'X-Forwarded-Proto': 'https' },
      `sp_did=${DEVICE_ID}`
    );
    ok('#13 X-Forwarded-Proto=https → Secure', /;\s*Secure/i.test(r.setCookie), r.setCookie);

    /* --- 16. UA 不参与指纹 --- */
    r = await login(
      { username: USERNAME, password: PASSWORD, remember: true },
      { 'User-Agent': 'Totally-Different-Browser/99.0' },
      `sp_did=${DEVICE_ID}`
    );
    const uaToken = tokenOf(r.setCookie);
    ok('#16 UA 不参与 dfp', payload(uaToken).dfp === rememberPayload.dfp, 'dfp 应相同');
    guarded = await req('/api/metrics', {}, `sp_token=${uaToken}; sp_did=${DEVICE_ID}`);
    ok('#16 换 UA 仍 200', guarded.status === 200, `status=${guarded.status}`);

    /* --- 14. 审计脱敏与 reason --- */
    const lines = readLogLines();
    const reasons = lines.map((l) => l.reason);
    ok('#14 审计 reason=bad-username', reasons.includes('bad-username'), reasons.join(','));
    ok('#14 审计 reason=missing-device', reasons.includes('missing-device'), reasons.join(','));
    const dump = JSON.stringify(lines);
    ok('#14 审计不含密码/sp_token/pwd/dfp',
      !dump.includes(PASSWORD) && !dump.includes('sp_token') && !dump.includes('"pwd"') && !dump.includes('"dfp"'),
      dump.slice(0, 200));

    console.log(`\n结果: ${passed} 通过, ${failed} 失败`);
  } finally {
    if (child && exited === null) {
      child.kill('SIGTERM');
      await sleep(300);
      if (exited === null) child.kill('SIGKILL');
    }
    try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* 清理失败忽略 */ }
  }
  process.exit(failed ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
