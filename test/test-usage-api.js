#!/usr/bin/env node
/* 用量 Dashboard 代理冒烟测试（/api/usage/*）：零依赖。spawn server/index.js 子进程 +
   自起 mock 上游（DeepSeek /user/balance、ZAI quota/limit、恒 401 上游），验证：
   401（未登录）/ 503（未启用）/ 503（本地与 hermes 配置均无 key）/ 200 转发透传 /
   上游 401→502 / key 留空时经 apps.chat.usage.envFile 读取 hermes 配置并作为上游 key / ZAI 配额端点已下线。 */
'use strict';
const { spawn } = require('child_process');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');

const PORT = 3218;
const MOCK_GOOD = 3219;
const MOCK_401 = 3220;
const BASE = `http://127.0.0.1:${PORT}`;
const ROOT = path.join(__dirname, '..');
const { DEFAULT_PASSWORD, DEFAULT_JWT_SECRET, createTestConfig, serverEnv } = require('./helpers/test-config');
const PASSWORD = DEFAULT_PASSWORD;
/* mock 的 hermes .env：模拟本机 /root/.hermes/.env 的键名形状 */
const MOCK_HERMES_ENV = path.join(os.tmpdir(), 'srv-usage-hermes-env-' + Date.now());
/* 确定不存在的配置路径：验证「无 key → 503」 */
const MISSING_ENV = path.join(os.tmpdir(), 'srv-usage-missing-env-' + Date.now());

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

/** mock 上游：/user/balance 与 quota/limit 返回 200 并 echo Authorization（断言实际使用的 key）；401 模式恒 401 */
function startMock(port, mode) {
  const srv = http.createServer((req, res) => {
    const auth = req.headers.authorization || '';
    if (mode === '401') {
      res.writeHead(401, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'unauthorized' }));
      return;
    }
    if (req.url === '/api/config/providers') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ providers: {} }));
      return;
    }
    if (req.url === '/user/balance') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          is_available: true,
          auth,
          balance_infos: [{ currency: 'CNY', total_balance: '110.00', granted_balance: '10.00', topped_up_balance: '100.00' }],
        })
      );
      return;
    }
    if (req.url === '/api/biz/account/query-customer-account-report') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          code: 200,
          msg: '操作成功',
          success: true,
          auth,
          data: {
            balance: 21.25,
            rechargeAmount: 40,
            giveAmount: 0,
            totalSpendAmount: 18.75,
            frozenBalance: 0,
            availableBalance: 21.25,
          },
        })
      );
      return;
    }
    res.writeHead(404, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: 'not found' }));
  });
  return new Promise((resolve) => srv.listen(port, '127.0.0.1', () => resolve(srv)));
}

async function startServer(usageOverrides = {}) {
  const tc = createTestConfig({
    system: {
      server: { port: PORT, host: '127.0.0.1', basePath: '/' },
      auth: { password: PASSWORD, username: '', jwtSecret: DEFAULT_JWT_SECRET },
    },
    apps: { chat: { usage: usageOverrides } },
  });
  const child = spawn(process.execPath, ['--import', 'tsx', path.join(ROOT, 'server', 'index.ts')], {
    cwd: ROOT,
    env: serverEnv(tc),
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  for (let i = 0; i < 50; i++) {
    try {
      const r = await fetch(`${BASE}/api/health`);
      if (r.ok) return { child, tc };
    } catch { /* 未就绪继续等 */ }
    await new Promise((r) => setTimeout(r, 200));
  }
  child.kill();
  tc.cleanup();
  throw new Error('server failed to start');
}

async function login() {
  const r = await fetch(`${BASE}/api/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ password: PASSWORD }),
  });
  return (r.headers.get('set-cookie') || '').split(';')[0];
}

(async () => {
  const mocks = await Promise.all([startMock(MOCK_GOOD, 'good'), startMock(MOCK_401, '401')]);
  const GOOD = `http://127.0.0.1:${MOCK_GOOD}`;

  /* 阶段 1：apps.chat.usage.enabled=false → 503（未登录 401 优先）；status 仍 200 供 Dashboard 判断 */
  let { child, tc } = await startServer({ enabled: false, envFile: MISSING_ENV });
  try {
    const unauth = await fetch(`${BASE}/api/usage/deepseek`);
    ok('unauth 401', unauth.status === 401, `status=${unauth.status}`);
    const unauthStatus = await fetch(`${BASE}/api/usage/status`);
    ok('unauth status 401', unauthStatus.status === 401, `status=${unauthStatus.status}`);
    const cookie = await login();
    const H = { Cookie: cookie };
    const r1 = await fetch(`${BASE}/api/usage/deepseek`, { headers: H });
    ok('disabled 503', r1.status === 503, `status=${r1.status}`);
    const st1Res = await fetch(`${BASE}/api/usage/status`, { headers: H });
    const st1 = await st1Res.json();
    ok(
      'usage status 200 when disabled and unconfigured',
      st1Res.status === 200 && st1.enabled === false && st1.providers.deepseek.configured === false && st1.providers.deepseek.source === 'none' && st1.providers.bigmodel.configured === false,
      JSON.stringify(st1)
    );
    const r2 = await fetch(`${BASE}/api/usage/zai`, { headers: H });
    ok('zai endpoint removed 404', r2.status === 404, `status=${r2.status}`);
  } finally {
    child.kill();
    await new Promise((r) => setTimeout(r, 300));
    tc.cleanup();
  }

  /* 阶段 2：启用但本地无 key、hermes 配置读不到 → 503 not configured */
  ({ child, tc } = await startServer({ enabled: true, envFile: MISSING_ENV }));
  try {
    const cookie = await login();
    const r = await fetch(`${BASE}/api/usage/deepseek`, { headers: { Cookie: cookie } });
    const body = await r.json();
    ok('no key 503', r.status === 503 && /not configured/.test(body.error || ''), `status=${r.status} body=${JSON.stringify(body)}`);
  } finally {
    child.kill();
    await new Promise((r) => setTimeout(r, 300));
    tc.cleanup();
  }

  /* 阶段 3：本地 key 优先（不读 hermes 配置）→ deepseek 200（auth echo = 本地 key）、bigmodel 上游 401 → 502 */
  ({ child, tc } = await startServer({
    enabled: true,
    deepseekKey: 'ds-test-key',
    deepseekBaseUrl: GOOD,
    zaiKey: 'zai-test-key',
    zaiBaseUrl: `http://127.0.0.1:${MOCK_401}`,
    envFile: MISSING_ENV,
  }));
  try {
    const cookie = await login();
    const H = { Cookie: cookie };
    const rds = await fetch(`${BASE}/api/usage/deepseek`, { headers: H });
    const ds = await rds.json();
    ok(
      'deepseek 200 passthrough',
      rds.status === 200 && ds.is_available === true && Array.isArray(ds.balance_infos) && ds.balance_infos[0].total_balance === '110.00',
      `status=${rds.status}`
    );
    ok('deepseek local key used', ds.auth === 'Bearer ds-test-key', `auth=${ds.auth}`);
    // auth echo 是 mock 自带的测试字段，其余 body 不得出现 key 明文
    ok('deepseek key not leaked', !JSON.stringify({ ...ds, auth: undefined }).includes('ds-test-key'));
    const st3Res = await fetch(`${BASE}/api/usage/status`, { headers: H });
    const st3 = await st3Res.json();
    ok(
      'usage status reports local config keys without leaking',
      st3Res.status === 200 && st3.enabled === true && st3.providers.deepseek.configured === true && st3.providers.deepseek.source === 'config' && st3.providers.bigmodel.configured === true && st3.providers.bigmodel.source === 'config' && !JSON.stringify(st3).includes('ds-test-key') && !JSON.stringify(st3).includes('zai-test-key'),
      JSON.stringify(st3)
    );
    const rbm401 = await fetch(`${BASE}/api/usage/bigmodel`, { headers: H });
    ok('bigmodel upstream 401 -> 502', rbm401.status === 502, `status=${rbm401.status}`);
    const r404 = await fetch(`${BASE}/api/usage/deepseek`, { method: 'POST', headers: H });
    ok('POST 404', r404.status === 404, `status=${r404.status}`);
  } finally {
    child.kill();
    await new Promise((r) => setTimeout(r, 300));
    tc.cleanup();
  }

  /* 阶段 4：本地 key 留空 → apps.chat.usage.envFile 读取 mock 的 hermes .env，key 与 DEEPSEEK_BASE_URL 均生效 */
  fs.writeFileSync(
    MOCK_HERMES_ENV,
    ['TERMINAL_TIMEOUT=60', 'DEEPSEEK_API_KEY=ds-hermes-key', `DEEPSEEK_BASE_URL=${GOOD}`, 'GLM_API_KEY=zai-hermes-key', '', ''].join('\n')
  );
  ({ child, tc } = await startServer({
    enabled: true,
    zaiBaseUrl: GOOD,
    envFile: MOCK_HERMES_ENV,
  }));
  try {
    const cookie = await login();
    const H = { Cookie: cookie };
    const rds = await fetch(`${BASE}/api/usage/deepseek`, { headers: H });
    const ds = await rds.json();
    ok('hermes env key deepseek 200', rds.status === 200 && ds.auth === 'Bearer ds-hermes-key', `status=${rds.status} auth=${ds.auth}`);
    const rbm = await fetch(`${BASE}/api/usage/bigmodel`, { headers: H });
    const bm = await rbm.json();
    ok('hermes env key bigmodel 200', rbm.status === 200 && bm.auth === 'zai-hermes-key', `status=${rbm.status} auth=${bm.auth}`);
    const st4Res = await fetch(`${BASE}/api/usage/status`, { headers: H });
    const st4 = await st4Res.json();
    ok(
      'usage status reports hermes-env source',
      st4Res.status === 200 && st4.providers.deepseek.configured === true && st4.providers.deepseek.source === 'hermes-env' && st4.providers.bigmodel.configured === true && st4.providers.bigmodel.source === 'hermes-env',
      JSON.stringify(st4)
    );
  } finally {
    child.kill();
    await new Promise((r) => setTimeout(r, 300));
    try { fs.unlinkSync(MOCK_HERMES_ENV); } catch { /* 清理失败不影响结论 */ }
    tc.cleanup();
  }

  /* 阶段 5：BigModel 账户余额 → 国内站用原始 API Key（无 Bearer 前缀）转发 */
  ({ child, tc } = await startServer({
    enabled: true,
    zaiKey: 'zai-test-key',
    zaiBaseUrl: GOOD,
    envFile: MISSING_ENV,
  }));
  try {
    const cookie = await login();
    const rbm = await fetch(`${BASE}/api/usage/bigmodel`, { headers: { Cookie: cookie } });
    const bm = await rbm.json();
    ok(
      'bigmodel 200 passthrough',
      rbm.status === 200 && bm.success === true && bm.data.availableBalance === 21.25,
      `status=${rbm.status}`
    );
    ok('bigmodel raw key auth', bm.auth === 'zai-test-key', `auth=${bm.auth}`);
  } finally {
    child.kill();
    await new Promise((r) => setTimeout(r, 300));
    tc.cleanup();
  }

  mocks.forEach((m) => m.close());
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.error('FATAL', e);
  process.exit(1);
});
