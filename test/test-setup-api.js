/* 首次安装 Setup Mode / Setup API / 启动期监听参数 / 应用配置默认值回归测试（零依赖）。
 * 监听参数来自启动期 HOST / PORT / BASE_PATH（环境变量或 .env）；Setup 只写认证与 apps 默认值，
 * 提交后热切换登录，不再有 restartRequired。测试使用独立端口，不依赖 3000 空闲。 */
'use strict';
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const TEST_PORT = 3311;
const DOTENV_PORT = 3312;
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const SETUP_PASSWORD = 'setup-pass-123';
const SETUP_JWT = 'setup-jwt-secret-0123456789abcdef0123456789abcdef';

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

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function startServer(homeDir, extraEnv = {}) {
  return spawn(process.execPath, ['--import', 'tsx', path.join(ROOT, 'server', 'index.ts')], {
    cwd: ROOT,
    env: {
      ...process.env,
      WATCHDOG_HOME: homeDir,
      // 默认隔离项目根 .env；需要测试 .env 的用例显式覆盖
      WATCHDOG_ENV_FILE: path.join(homeDir, '__no_env__'),
      ...extraEnv,
    },
    stdio: ['ignore', 'ignore', 'pipe'],
  });
}

async function waitHealth(base = BASE) {
  for (let i = 0; i < 80; i++) {
    try {
      const r = await fetch(base + '/api/health');
      if (r.ok) return true;
    } catch { /* retry */ }
    await sleep(150);
  }
  return false;
}

async function waitExit(child, ms = 5000) {
  if (child.exitCode !== null) return child.exitCode;
  return Promise.race([
    new Promise((resolve) => child.once('exit', (code) => resolve(code))),
    sleep(ms).then(() => 'timeout'),
  ]);
}

function stopServer(child) {
  return new Promise((resolve) => {
    if (!child || child.exitCode !== null) return resolve();
    child.once('exit', () => resolve());
    try { child.kill(); } catch { resolve(); }
    setTimeout(() => {
      try { child.kill('SIGKILL'); } catch { /* ignore */ }
      resolve();
    }, 2500);
  });
}

async function postJson(url, body, headers = {}) {
  const r = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
  const text = await r.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* non-json */ }
  return { status: r.status, json, text, headers: r.headers };
}

(async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'srv-setup-home-'));
  const configPath = path.join(home, 'config.yaml');
  let child = null;
  try {
    // 启动期监听来自环境变量 PORT / HOST；其余旧业务 env（PASSWORD/JWT_SECRET/FS_ROOTS）仍被忽略
    child = startServer(home, {
      PORT: String(TEST_PORT),
      HOST: '127.0.0.1',
      PASSWORD: 'old-env-password',
      JWT_SECRET: 'short',
      FS_ROOTS: '/tmp',
    });
    let stderr = '';
    child.stderr.on('data', (c) => { stderr += c.toString(); });

    const healthy = await waitHealth();
    ok('setup server health on env PORT/HOST', healthy, stderr.slice(-200));
    if (!healthy) throw new Error('server not ready: ' + stderr.slice(-400));

    let r = await fetch(BASE + '/api/setup/status');
    let j = await r.json();
    ok('status 200 initialized=false, no restartRequired', r.status === 200 && j.initialized === false && !('restartRequired' in j), JSON.stringify(j));
    ok(
      'status listen reflects startup env HOST/PORT/BASE_PATH',
      j.listen && j.listen.port === TEST_PORT && j.listen.host === '127.0.0.1' && j.listen.basePath === '/' && j.listen.source === 'env',
      JSON.stringify(j.listen)
    );
    ok('status defaults only session defaults', j.defaults && j.defaults.jwtExpiresIn === 86400 && j.defaults.port === undefined && j.defaults.host === undefined && j.defaults.basePath === undefined, JSON.stringify(j.defaults));
    ok('status leaks no secrets', !JSON.stringify(j).includes('password') && !JSON.stringify(j).includes('jwtSecret'));

    let m = await fetch(BASE + '/api/metrics');
    ok('protected API 503 in setup mode', m.status === 503, `status=${m.status}`);
    let login = await postJson(BASE + '/api/login', { password: SETUP_PASSWORD });
    ok('login 503 in setup mode', login.status === 503 && login.json.error === 'Setup required', JSON.stringify(login.json));
    let chk = await (await fetch(BASE + '/api/auth/check')).json();
    ok('auth/check 200 false in setup mode', chk.authenticated === false);
    let page = await fetch(BASE + '/');
    ok('SPA static served in setup mode', page.status === 200 || page.status === 503, `status=${page.status}`);

    const validBody = {
      password: SETUP_PASSWORD,
      username: 'ops',
      jwtSecret: SETUP_JWT,
      jwtExpiresIn: 86400,
      rememberExpiresIn: 604800,
      cookieSecure: 'auto',
      publicOrigin: [],
    };

    let bad = await postJson(BASE + '/api/setup/complete', validBody, { Origin: 'http://evil.example' });
    ok('cross-origin complete 403', bad.status === 403, `status=${bad.status}`);
    bad = await postJson(BASE + '/api/setup/complete', validBody, {
      Origin: 'http://evil.example',
      'Sec-Fetch-Site': 'cross-site',
    });
    ok('cross-site fetch 403', bad.status === 403, `status=${bad.status}`);

    // 反向代理场景：Host 被改写为上游地址，但浏览器同源或 X-Forwarded-Host 指向外部地址
    bad = await postJson(
      BASE + '/api/setup/complete',
      { ...validBody, jwtSecret: 'short' },
      {
        Origin: 'https://nas.example.com:19841',
        'X-Forwarded-Host': 'nas.example.com:19841',
        'X-Forwarded-Proto': 'https',
      }
    );
    ok('reverse-proxy forwarded host accepted (reaches validation)', bad.status === 400 && bad.json.field === 'jwtSecret', JSON.stringify(bad.json));
    bad = await postJson(
      BASE + '/api/setup/complete',
      { ...validBody, jwtSecret: 'short' },
      {
        Origin: 'https://nas.example.com:19841',
        'Sec-Fetch-Site': 'same-origin',
      }
    );
    ok('reverse-proxy same-origin fetch accepted', bad.status === 400 && bad.json.field === 'jwtSecret', JSON.stringify(bad.json));

    bad = await postJson(BASE + '/api/setup/complete', { ...validBody, jwtSecret: 'short' });
    ok('short jwt 400 with field', bad.status === 400 && bad.json.field === 'jwtSecret', JSON.stringify(bad.json));
    ok('invalid submit writes nothing', !fs.existsSync(configPath));

    // 旧客户端若仍提交 port/host/basePath，一律忽略：监听参数只认启动期配置，且无需重启
    const good = await postJson(BASE + '/api/setup/complete', { ...validBody, port: 3998, host: '0.0.0.0', basePath: '/wrong' });
    ok('complete succeeds with no restartRequired', good.status === 200 && good.json.ok === true && !('restartRequired' in good.json), JSON.stringify(good.json));
    ok('config.yaml written', fs.existsSync(configPath));
    if (process.platform !== 'win32') {
      const mode = fs.statSync(configPath).mode & 0o777;
      ok('config mode 0600', mode === 0o600, mode.toString(8));
    }
    const cfgText = fs.readFileSync(configPath, 'utf8');
    ok('config includes system + apps defaults', cfgText.includes('system:') && cfgText.includes('apps:') && cfgText.includes('monitor:') && cfgText.includes('chat:'));
    ok('config schemaVersion=2 and terminal enabled by default', cfgText.includes('schemaVersion: 2') && /terminal:\n\s+enabled: true/.test(cfgText), cfgText.slice(0, 260));
    ok('submitted listener fields ignored in config', cfgText.includes(`port: ${TEST_PORT}`) && cfgText.includes('host: 127.0.0.1') && cfgText.includes('basePath: /') && !cfgText.includes('3998') && !cfgText.includes('/wrong'), cfgText.slice(0, 220));
    ok('config does not leak test password in logs', !stderr.includes(SETUP_PASSWORD));

    r = await fetch(BASE + '/api/setup/status');
    j = await r.json();
    ok('status initialized=true after complete, no restartRequired', j.initialized === true && !('restartRequired' in j), JSON.stringify(j));

    const again = await postJson(BASE + '/api/setup/complete', validBody);
    ok('repeat complete 409', again.status === 409, `status=${again.status}`);

    m = await fetch(BASE + '/api/metrics');
    ok('protected API returns 401 after hot-switch (same listener, no restart)', m.status === 401, `status=${m.status}`);

    login = await postJson(BASE + '/api/login', { username: 'ops', password: SETUP_PASSWORD });
    const cookie = (login.headers.get('set-cookie') || '').split(';')[0];
    ok('login works after hot-switch', login.status === 200 && !!cookie, `status=${login.status}`);
    const H = { Cookie: cookie };

    const monUnauth = await fetch(BASE + '/api/config/apps/monitor');
    ok('app config API requires auth', monUnauth.status === 401, `status=${monUnauth.status}`);
    const monRes = await fetch(BASE + '/api/config/apps/monitor', { headers: H });
    const mon = await monRes.json();
    ok('app config defaults ready after setup', monRes.status === 200 && mon.config.processTopN === 50 && mon.config.diskMounts.length === 0, JSON.stringify(mon));
    const termDefaultRes = await fetch(BASE + '/api/config/apps/terminal', { headers: H });
    const termDefault = await termDefaultRes.json();
    ok('terminal default enabled after setup', termDefaultRes.status === 200 && termDefault.config.enabled === true, JSON.stringify(termDefault.config));
    const unknown = await fetch(BASE + '/api/config/apps/nope', { headers: H });
    ok('unknown app 404', unknown.status === 404, `status=${unknown.status}`);

    const convRes = await fetch(BASE + '/api/config/apps/converter', {
      method: 'PUT',
      headers: { ...H, 'content-type': 'application/json' },
      body: JSON.stringify({ bin: '/opt/ffmpeg', timeoutMs: 60000 }),
    });
    const conv = await convRes.json();
    ok('converter PUT live', convRes.status === 200 && conv.restartRequired === false && conv.config.bin === '/opt/ffmpeg', JSON.stringify(conv));

    const termRes = await fetch(BASE + '/api/config/apps/terminal', {
      method: 'PUT',
      headers: { ...H, 'content-type': 'application/json' },
      body: JSON.stringify({ enabled: false, ttydPort: 7682 }),
    });
    const term = await termRes.json();
    ok('terminal PUT restartRequired', termRes.status === 200 && term.restartRequired === true && term.restartFields.includes('enabled') && term.restartFields.includes('ttydPort'), JSON.stringify(term));

    const badPut = await fetch(BASE + '/api/config/apps/monitor', {
      method: 'PUT',
      headers: { ...H, 'content-type': 'application/json' },
      body: JSON.stringify({ processTopN: 0, unknownField: 1 }),
    });
    const badPutJson = await badPut.json();
    ok('invalid PUT 400', badPut.status === 400 && !!badPutJson.field, JSON.stringify(badPutJson));

    // 字段校验：密码缺失的配置文件应 fail-fast，而不是进入 Setup Mode
    const badHome = fs.mkdtempSync(path.join(os.tmpdir(), 'srv-badset-home-'));
    fs.writeFileSync(path.join(badHome, 'config.yaml'), 'system:\n  auth:\n    password: ""\n    jwtSecret: "x"\n', 'utf8');
    const badChild = startServer(badHome, {});
    let badErr = '';
    badChild.stderr.on('data', (c) => { badErr += c.toString(); });
    const code = await waitExit(badChild, 8000);
    ok('invalid existing config exits non-zero', code !== 0 && /fatal/.test(badErr), `code=${code} err=${badErr.slice(0, 200)}`);
    try { await stopServer(badChild); } catch { /* ignore */ }
    fs.rmSync(badHome, { recursive: true, force: true });

    await stopServer(child);
    child = null;

    // .env 启动期配置：HOST / PORT / BASE_PATH；setup 在 basePath 下完成并热切换登录，无需重启
    const home2 = fs.mkdtempSync(path.join(os.tmpdir(), 'srv-setup2-home-'));
    const envPath = path.join(home2, '.env');
    fs.writeFileSync(envPath, `HOST=127.0.0.1\nPORT=${DOTENV_PORT}\nBASE_PATH=/tkp\nPASSWORD=ignored-env-password\n`, 'utf8');
    let child2 = startServer(home2, { WATCHDOG_ENV_FILE: envPath });
    let envErr = '';
    child2.stderr.on('data', (c) => { envErr += c.toString(); });
    try {
      const base2 = `http://127.0.0.1:${DOTENV_PORT}/tkp`;
      ok('.env server ready on BASE_PATH=/tkp', await waitHealth(base2), envErr.slice(-200));
      ok('.env extra keys warn ignored', /仅读取 HOST \/ PORT \/ BASE_PATH/.test(envErr), envErr.slice(-240));
      const rootRedirect = await fetch(`http://127.0.0.1:${DOTENV_PORT}/`, { redirect: 'manual' });
      ok('root redirects to basePath', rootRedirect.status === 302 && rootRedirect.headers.get('location') === '/tkp/', `status=${rootRedirect.status} loc=${rootRedirect.headers.get('location')}`);
      const st2 = await (await fetch(`${base2}/api/setup/status`)).json();
      ok('.env listen reported', st2.initialized === false && st2.listen && st2.listen.port === DOTENV_PORT && st2.listen.basePath === '/tkp' && st2.listen.source === 'dotenv', JSON.stringify(st2.listen));
      const done = await postJson(`${base2}/api/setup/complete`, validBody);
      ok('.env basePath setup completes without restart', done.status === 200 && done.json.ok === true && !('restartRequired' in done.json), JSON.stringify(done.json));
      const login2 = await postJson(`${base2}/api/login`, { username: 'ops', password: SETUP_PASSWORD });
      const c2 = (login2.headers.get('set-cookie') || '').split(';')[0];
      ok('login works under basePath after hot-switch', login2.status === 200 && !!c2 && /Path=\/tkp/.test(login2.headers.get('set-cookie') || ''), `status=${login2.status}`);
      const cfg2Res = await fetch(`${base2}/api/config/apps/monitor`, { headers: { Cookie: c2 } });
      ok('protected API works under basePath after setup', cfg2Res.status === 200, `status=${cfg2Res.status}`);
      const envCfg = fs.readFileSync(path.join(home2, 'config.yaml'), 'utf8');
      ok('.env-derived listener written to config', envCfg.includes(`port: ${DOTENV_PORT}`) && envCfg.includes('basePath: /tkp') && envCfg.includes('host: 127.0.0.1'), envCfg.slice(0, 220));
    } finally {
      await stopServer(child2);
      fs.rmSync(home2, { recursive: true, force: true });
    }
  } catch (e) {
    failed++;
    console.error('FATAL', e && e.message ? e.message : e);
  } finally {
    await stopServer(child);
    fs.rmSync(home, { recursive: true, force: true });
  }
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
