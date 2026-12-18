#!/usr/bin/env node
/*
 * 登录审计写盘冒烟测试：零依赖。
 * spawn server/index.ts 子进程（LOGIN_LOG_DIR 指向临时目录），验证
 * 埋点（登录成功/失败/坏 body/登出/401）、脱敏、401 去重与保留期清理，
 * 最后重启一次确认日志落盘后自清理。前端审计查看应用与读取接口已移除。
 */
'use strict';
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const PORT = 3220;
const BASE = `http://127.0.0.1:${PORT}`;
const TMP = path.join(os.tmpdir(), 'wd-audit-test-' + Date.now());
const LOG_DIR = path.join(TMP, 'login-log');
const ROOT = path.join(__dirname, '..');
const PASSWORD = process.env.PASSWORD || 'test123';
const JWT_SECRET = process.env.JWT_SECRET || 'test-only-jwt-secret-0123456789abcdef0123456789';
/* 去重窗口压到 1s：测试里快速连发 401 后等 1.3s 即可看到合并结果 */
const DEDUPE_SEC = 1;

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
      LOGIN_USERNAME: '', // 不继承部署 .env 的用户名要求，本测试只用 password 登录
      BASE_PATH: '/',
      LOGIN_LOG_ENABLED: 'true',
      LOGIN_LOG_DIR: LOG_DIR,
      LOGIN_LOG_RETENTION_DAYS: '3',
      LOGIN_LOG_401_DEDUPE_SEC: String(DEDUPE_SEC),
      LOGIN_LOG_BRUTE_WINDOW_MIN: '10',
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

/** 读当日全部日志行（JSONL → 对象数组，坏行忽略） */
function readLogLines() {
  if (!fs.existsSync(LOG_DIR)) return [];
  const out = [];
  for (const name of fs.readdirSync(LOG_DIR)) {
    if (!/^\d{4}-\d{2}-\d{2}\.jsonl$/.test(name)) continue;
    for (const line of fs.readFileSync(path.join(LOG_DIR, name), 'utf8').split('\n')) {
      if (!line.trim()) continue;
      try {
        out.push(JSON.parse(line));
      } catch {
        /* 半行（正在写入）忽略 */
      }
    }
  }
  return out;
}

async function postLogin(password, rawBody) {
  return fetch(`${BASE}/api/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: rawBody != null ? rawBody : JSON.stringify({ password }),
  });
}

(async () => {
  // 保留期清理的前置条件：目录里先放一个「过期」日文件（今天之前很久），启动时应被删除
  fs.mkdirSync(LOG_DIR, { recursive: true });
  const staleFile = path.join(LOG_DIR, '2000-01-01.jsonl');
  fs.writeFileSync(staleFile, '{"t":1,"type":"login","ok":true}\n');

  let child = startServer();
  let exited = null;
  child.on('exit', (code) => {
    if (exited === null) exited = code;
  });
  try {
    ok('server health', await waitHealth());
    // 自起服务的护栏：端口上可能是别的实例（例如上次残留的 server），此时 health 也会 200。
    if (exited !== null) {
      throw new Error(
        `端口 ${PORT} 上的服务不是本次启动的实例（child exit=${exited}）` +
          `，请先释放端口：Get-NetTCPConnection -LocalPort ${PORT} | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force }`
      );
    }

    /* ---- 1. 登录失败：401 + 落盘（原因、耗时、无凭据） ---- */
    const bad = await postLogin('wrong-password');
    ok('wrong password 401', bad.status === 401, `status=${bad.status}`);
    await sleep(300);
    const badRec = readLogLines().find((e) => e.type === 'login' && e.ok === false && e.reason === 'bad-password');
    ok(
      'failed login logged',
      !!badRec && badRec.status === 401 && badRec.durationMs >= 600 && !!badRec.ip,
      badRec && `ip=${badRec.ip} durationMs=${badRec.durationMs}`
    );

    /* ---- 2. 坏 body：400 + reason=bad-body ---- */
    const broken = await postLogin('', '{not-json');
    ok('bad body 400', broken.status === 400, `status=${broken.status}`);
    await sleep(200);
    ok('bad body logged', readLogLines().some((e) => e.type === 'login' && e.reason === 'bad-body'));

    /* ---- 3. 登录成功：落盘 ok=true 并拿到 Cookie ---- */
    const good = await postLogin(PASSWORD);
    const cookie = (good.headers.get('set-cookie') || '').split(';')[0];
    const H = { Cookie: cookie };
    ok('login 200 + cookie', good.status === 200 && !!cookie, `status=${good.status}`);
    await sleep(200);
    ok(
      'successful login logged',
      readLogLines().some((e) => e.type === 'login' && e.ok === true && e.status === 200)
    );

    /* ---- 4. 脱敏：日志文件里不得出现密码 / Cookie 名 / 令牌 ---- */
    const allText = fs
      .readdirSync(LOG_DIR)
      .filter((n) => n.endsWith('.jsonl'))
      .map((n) => fs.readFileSync(path.join(LOG_DIR, n), 'utf8'))
      .join('');
    ok(
      'no credentials in log',
      !allText.includes(PASSWORD) && !allText.includes('sp_token') && !allText.toLowerCase().includes('authorization'),
      `bytes=${allText.length}`
    );

    /* ---- 5. 未授权访问 ×3：同 IP + 同路径合并为一条 count=3 ---- */
    for (let i = 0; i < 3; i++) await fetch(`${BASE}/api/metrics`);
    await sleep(DEDUPE_SEC * 1000 + 400);
    const unauthRecs = readLogLines().filter((e) => e.type === 'unauthorized' && e.path === '/api/metrics');
    const unauthTotal = unauthRecs.reduce((n, e) => n + (e.count || 1), 0);
    ok(
      '401 deduped into one record',
      unauthRecs.length === 1 && unauthTotal === 3,
      `records=${unauthRecs.length} count=${unauthTotal}`
    );

    /* ---- 5b. 会话探测接口：恒 200、不产生 401 审计（登录页访客不得污染撞库信号）---- */
    let probeStatus = 0;
    let probeBody = null;
    for (let i = 0; i < 3; i++) {
      const pr = await fetch(`${BASE}/api/auth/check`);
      probeStatus = pr.status;
      probeBody = await pr.json();
    }
    ok(
      'auth probe 200 + authenticated=false',
      probeStatus === 200 && probeBody.authenticated === false,
      `status=${probeStatus} body=${JSON.stringify(probeBody)}`
    );
    await sleep(DEDUPE_SEC * 1000 + 400);
    const probeRecs = readLogLines().filter((e) => e.type === 'unauthorized' && e.path === '/api/auth/check');
    ok('auth probe 不写 401 审计', probeRecs.length === 0, `records=${probeRecs.length}`);

    /* ---- 6. 登出落盘 ---- */
    await fetch(`${BASE}/api/logout`, { method: 'POST', headers: H });
    await sleep(300);
    ok('logout logged', readLogLines().some((e) => e.type === 'logout' && e.ok === true));

    /* ---- 7. 登出幂等：无会话也 200 且必须清 Cookie ---- */
    const anonLogout = await fetch(`${BASE}/api/logout`, { method: 'POST' });
    const anonClear = anonLogout.headers.get('set-cookie') || '';
    ok(
      'logout without session 200 + clears cookie',
      anonLogout.status === 200 && /sp_token=;/.test(anonClear) && /Max-Age=0/.test(anonClear),
      `status=${anonLogout.status} cookie=${anonClear}`
    );
    await sleep(200);
    ok(
      'anonymous logout not audited',
      !readLogLines().some((e) => e.type === 'logout' && e.ok !== true)
    );

    /* ---- 8. 保留期清理：启动时删掉过期日文件 ---- */
    ok('stale file cleaned', !fs.existsSync(staleFile), staleFile);

    /* ---- 9. 重启后日志仍可读（跨进程持久化，直接读 JSONL） ---- */
    child.kill('SIGTERM');
    await sleep(800);
    child = startServer();
    ok('server restarted', await waitHealth());
    const relogin = await postLogin(PASSWORD);
    ok('log survives restart', readLogLines().some((e) => e.type === 'login' && e.ok === true), `status=${relogin.status}`);
  } finally {
    try {
      child.kill('SIGTERM');
    } catch {
      /* 已退出 */
    }
    await sleep(300);
    fs.rmSync(TMP, { recursive: true, force: true });
  }
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.error('测试执行失败:', e);
  process.exit(1);
});
