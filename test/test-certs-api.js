#!/usr/bin/env node
/* Certificates（SSL 证书监控）API 冒烟：鉴权 / 快照形状与探活错误路径 /
 * 日志解析（续期/NPM/DSM）进入 history / renewal-run 状态机 /
 * apps.certs 配置 API（校验、域名格式过滤、npm.password 脱敏）/ disabled 503。 */
'use strict';
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createTestConfig, serverEnv, DEFAULT_PASSWORD, DEFAULT_JWT_SECRET } = require('./helpers/test-config');

const ROOT = path.join(__dirname, '..');
const PORT = 3229;
const PORT_DISABLED = 3230;
const BASE = `http://127.0.0.1:${PORT}`;
const BASE_DISABLED = `http://127.0.0.1:${PORT_DISABLED}`;
const TMP_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'srv-certs-'));
/** renew-ssl 工作目录夹具：合成三份日志（renew / npm-sync / syno-sync） */
const WORKSPACE = path.join(TMP_ROOT, 'renew-ssl');
const ACME_HOME = path.join(TMP_ROOT, 'acme');

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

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

function writeFixtureLogs() {
  fs.mkdirSync(WORKSPACE, { recursive: true });
  fs.writeFileSync(
    path.join(WORKSPACE, 'renew.log'),
    [
      '[2026-12-20 04:20:02] ===== 续期检查开始 =====',
      '[2026-12-20 04:20:02] memos.imcolin.fan 未到续期时间，跳过（正常）',
      '[2026-12-20 04:20:02] 无证书更新，跳过 NPM 同步',
      '[2026-12-20 04:20:03] ===== 续期检查结束 =====',
      '[2026-12-21 04:20:01] ===== 续期检查开始 =====',
      '[2026-12-21 04:20:02] nas.imcolin.fan 证书已续期',
      '[2026-12-21 04:20:02] 检测到证书更新，调用 npm-sync.mjs 同步到 NPM',
      '[2026-12-21 04:20:05] npm-sync.mjs 同步完成',
      '[2026-12-21 04:20:06] ===== 续期检查结束 =====',
      '[2026-12-22 04:20:01] ===== 续期检查开始 =====',
      '[2026-12-22 04:20:02] memos.imcolin.fan 续期失败，退出码 1，详见上方 acme.sh 日志',
      '[2026-12-22 04:20:03] ===== 续期检查结束 =====',
      '',
    ].join('\n'),
    'utf8'
  );
  fs.writeFileSync(
    path.join(WORKSPACE, 'npm-sync.log'),
    [
      '[2026-12-21T04:20:03.000Z] 已登录 NPM: http://127.0.0.1:81',
      '[2026-12-21T04:20:04.000Z] [nas.imcolin.fan] 哈希一致，无需更新',
      '[2026-12-21T04:20:05.000Z] [nas.imcolin.fan] 上传成功: expires_on=2027-02-18，证书 ID=5 未变',
      '[2026-12-21T04:20:06.000Z] 已重载 NPM nginx，新证书生效',
      '',
    ].join('\n'),
    'utf8'
  );
  fs.writeFileSync(
    path.join(WORKSPACE, 'syno-sync.log'),
    [
      '[2026-12-21 10:00:00] 本机证书 CN=127.0.0.2 notAfter=Feb 18 23:59:59 2027 GMT',
      '[2026-12-21 10:00:10] 部署成功: 127.0.0.2 已导入 DSM 证书 3',
      '',
    ].join('\n'),
    'utf8'
  );
}

async function waitHealth(base) {
  for (let i = 0; i < 80; i++) {
    try {
      const r = await fetch(base + '/api/health');
      if (r.ok) return true;
    } catch { /* retry */ }
    await sleep(150);
  }
  return false;
}

function stopServer(child) {
  return new Promise((resolve) => {
    if (!child || child.exitCode !== null) return resolve();
    child.once('exit', () => resolve());
    try { child.kill(); } catch { resolve(); }
    setTimeout(() => { try { child.kill('SIGKILL'); } catch { /* ignore */ } resolve(); }, 2500);
  });
}

async function getJson(url, headers = {}) {
  const r = await fetch(url, { headers });
  const text = await r.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* non-json */ }
  return { status: r.status, json, text };
}

async function postJson(url, body, headers = {}) {
  const r = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await r.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* non-json */ }
  return { status: r.status, json, text };
}

async function putJson(url, body, headers = {}) {
  const r = await fetch(url, {
    method: 'PUT',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
  const text = await r.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* non-json */ }
  return { status: r.status, json, text };
}

async function login(base) {
  const r = await fetch(base + '/api/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ password: DEFAULT_PASSWORD }),
  });
  return (r.headers.get('set-cookie') || '').split(';')[0];
}

function certsOverrides(workspaceDir) {
  return {
    certs: {
      enabled: true,
      acmeHome: ACME_HOME,
      workspaceDir,
      // 端口 1 探活必然快速失败（连接拒绝），覆盖 error 路径且不依赖 DNS / 外网；
      // 127.0.0.2 用于覆盖 DSM 日志按域名关联与仅探活域名（无本机证书）路径
      domains: ['127.0.0.1:1', '127.0.0.2:1'],
      warnDays: 30,
      criticalDays: 14,
      intervalMs: 60000,
      probeTimeoutMs: 1000,
      historyLimit: 300,
      renewTimeoutMs: 60000,
      npm: { enabled: false, url: '', user: '', password: '', timeoutMs: 10000 },
    },
  };
}

(async () => {
  writeFixtureLogs();
  const tc = createTestConfig({
    system: {
      server: { port: PORT, host: '127.0.0.1', basePath: '/' },
      auth: { password: DEFAULT_PASSWORD, username: '', jwtSecret: DEFAULT_JWT_SECRET },
    },
    apps: certsOverrides(WORKSPACE),
  });
  let child = null;
  try {
    child = spawn(process.execPath, ['--import', 'tsx', path.join(ROOT, 'server', 'index.ts')], {
      cwd: ROOT,
      env: serverEnv(tc),
      stdio: ['ignore', 'ignore', 'inherit'],
    });
    ok('server health', await waitHealth(BASE));
    if (!await waitHealth(BASE)) throw new Error('server not ready');

    const cookie = await login(BASE);
    const H = { Cookie: cookie };
    ok('login cookie', !!cookie);

    /* ---- 鉴权 ---- */
    const noAuth = await getJson(BASE + '/api/certs');
    ok('unauth GET /api/certs 401', noAuth.status === 401, `status=${noAuth.status}`);
    const noAuthRun = await postJson(BASE + '/api/certs/renewal-run');
    ok('unauth POST renewal-run 401', noAuthRun.status === 401, `status=${noAuthRun.status}`);

    /* ---- 快照形状与日志解析 ---- */
    let r = await getJson(BASE + '/api/certs', H);
    const snap = r.json;
    ok('GET /api/certs 200', r.status === 200 && !!snap, `status=${r.status}`);
    ok('snapshot available', snap.available === true && Array.isArray(snap.domains), JSON.stringify(snap && snap.summary));
    ok('snapshot thresholds', snap.thresholds && snap.thresholds.warnDays === 30 && snap.thresholds.criticalDays === 14);
    ok('snapshot collectedAt', typeof snap.collectedAt === 'number' && snap.collectedAt > 0);

    const d = snap.domains && snap.domains[0];
    ok('two domains configured', snap.domains && snap.domains.length === 2, `count=${snap.domains && snap.domains.length}`);
    ok('first domain with probe port', d && d.domain === '127.0.0.1' && d.probePort === 1, JSON.stringify(d && d.probePort));
    ok('local cert null (no acme dir)', d && d.local === null);
    ok('probe error path no crash', d && d.probe && d.probe.status === 'error' && typeof d.probe.durationMs === 'number', JSON.stringify(d && d.probe.status));
    ok('npm stage not applicable', d && d.npm && d.npm.applicable === false);
    ok('dsm stage not applicable for first domain', d && d.dsm && d.dsm.applicable === false);
    ok('domain status error', d && d.status === 'error', `status=${d && d.status}`);

    // 第二个域名（仅探活 + DSM 日志覆盖）
    const d2 = snap.domains && snap.domains[1];
    ok('second domain parsed port default', d2 && d2.domain === '127.0.0.2' && d2.probePort === 1, JSON.stringify(d2 && d2.probePort));
    ok('dsm stage applicable with log coverage', d2 && d2.dsm && d2.dsm.applicable === true && d2.dsm.lastResult === 'ok', JSON.stringify(d2 && d2.dsm));

    const hist = snap.history || [];
    const bySource = (src) => hist.filter((e) => e.source === src);
    ok('history has renew entries', bySource('renew').length >= 8, `renew=${bySource('renew').length}`);
    ok('renew skip entry parsed', bySource('renew').some((e) => e.level === 'info' && e.message.includes('未到续期时间') && e.domain === 'memos.imcolin.fan'));
    ok('renew success entry parsed', bySource('renew').some((e) => e.level === 'success' && e.message.includes('证书已续期') && e.domain === 'nas.imcolin.fan'));
    ok('renew failure entry parsed', bySource('renew').some((e) => e.level === 'error' && e.message.includes('续期失败') && e.domain === 'memos.imcolin.fan'));
    ok('npm upload success parsed', bySource('npm').some((e) => e.level === 'success' && e.message.includes('上传成功') && e.domain === 'nas.imcolin.fan'));
    ok('npm hash-match parsed as info', bySource('npm').some((e) => e.level === 'info' && e.message.includes('哈希一致')));
    ok('dsm deploy success parsed with domain', bySource('dsm').some((e) => e.level === 'success' && e.domain === '127.0.0.2'));
    ok('history sorted desc', hist.every((e, i) => i === 0 || hist[i - 1].at >= e.at));

    ok('summary lastCheckAt from renew.log', snap.summary.lastCheckAt != null, `lastCheckAt=${snap.summary.lastCheckAt}`);
    ok('summary lastCheckOk false (failure after last start)', snap.summary.lastCheckOk === false);
    ok('summary alertCount counts error domains', snap.summary.alertCount === 2, `alertCount=${snap.summary.alertCount}`);
    ok('renewalRun idle initial', snap.renewalRun && snap.renewalRun.running === false && snap.renewalRun.finishedAt === null);

    /* ---- renewal-run 状态机 ---- */
    r = await postJson(BASE + '/api/certs/renewal-run', undefined, H);
    ok('renewal-run without script 400', r.status === 400 && /Renew script/.test(r.json.error || ''), JSON.stringify(r.json));
    fs.writeFileSync(path.join(WORKSPACE, 'renew.sh'), '#!/bin/sh\nsleep 0.3\necho renew-test-ok\n', 'utf8');
    r = await postJson(BASE + '/api/certs/renewal-run', undefined, H);
    ok('renewal-run started 200', r.status === 200 && r.json.ok === true && r.json.run.running === true, JSON.stringify(r.json));
    // GET 快照必须即时反映运行状态（live 合并）：脚本仍在跑 → running=true；
    // Windows 无 /bin/sh → ENOENT 已结束（finishedAt 非空）。旧的「空闲」快照即回归
    r = await getJson(BASE + '/api/certs', H);
    ok(
      'snapshot reflects live renewalRun',
      r.json.renewalRun && (r.json.renewalRun.running === true || r.json.renewalRun.finishedAt != null),
      JSON.stringify(r.json.renewalRun)
    );
    const dup = await postJson(BASE + '/api/certs/renewal-run', undefined, H);
    // 运行中的重复触发返回 409（短脚本可能已完成，两种结果都合法）
    ok('renewal-run duplicate 409 or finished', dup.status === 409 || dup.status === 200, `status=${dup.status}`);
    let finished = null;
    for (let i = 0; i < 60; i++) {
      const s = await getJson(BASE + '/api/certs', H);
      if (s.json && s.json.renewalRun && s.json.renewalRun.finishedAt != null) {
        finished = s.json.renewalRun;
        break;
      }
      await sleep(150);
    }
    ok('renewal-run finishes', !!finished, JSON.stringify(finished));
    ok('renewal-run output captured', finished && (finished.outputTail || '').includes('renew-test-ok') || /bin\/sh/.test((finished && finished.error) || ''), JSON.stringify(finished && finished.outputTail));

    /* ---- 配置 API ---- */
    r = await getJson(BASE + '/api/config/apps/certs', H);
    ok('config GET 200 with restartFields empty', r.status === 200 && Array.isArray(r.json.restartFields) && r.json.restartFields.length === 0, JSON.stringify(r.json.restartFields));
    ok('config GET domains passthrough', Array.isArray(r.json.config.domains) && r.json.config.domains.length === 2, JSON.stringify(r.json.config.domains));
    ok('config GET npm.password absent + secrets false', r.json.config.npm.password === undefined && r.json.secrets['npm.password'] === false);

    const SECRET = 'npm-live-secret-xyz';
    r = await putJson(BASE + '/api/config/apps/certs', { npm: { password: SECRET } }, H);
    ok('config PUT sets npm.password without echo', r.status === 200 && !r.text.includes(SECRET) && r.json.secrets['npm.password'] === true, r.text.slice(0, 160));
    r = await getJson(BASE + '/api/config/apps/certs', H);
    ok('config GET keeps npm.password redacted', !r.text.includes(SECRET) && r.json.secrets['npm.password'] === true);

    r = await putJson(BASE + '/api/config/apps/certs', { warnDays: 0 }, H);
    ok('config PUT invalid warnDays 400', r.status === 400 && r.json.field === 'warnDays', JSON.stringify(r.json));
    // criticalDays > warnDays 由 normalize 收敛为 warnDays（提交 200，落盘值已收敛）
    r = await putJson(BASE + '/api/config/apps/certs', { criticalDays: 100, warnDays: 30 }, H);
    ok('config PUT criticalDays clamped to warnDays', r.status === 200 && r.json.config.criticalDays === 30, JSON.stringify(r.json.config && r.json.config.criticalDays));
    r = await putJson(BASE + '/api/config/apps/certs', { domains: ['test.example.com:8443', 'nodots'] }, H);
    ok('config PUT domains filtered by format', r.status === 200 && r.json.config.domains.length === 1 && r.json.config.domains[0] === 'test.example.com:8443', JSON.stringify(r.json.config && r.json.config.domains));
    const yamlAfter = fs.readFileSync(tc.configPath, 'utf8');
    ok('config PUT wrote apps.certs section', yamlAfter.includes('certs:'), '');
    r = await putJson(BASE + '/api/config/apps/certs', { domains: ['127.0.0.1:1', '127.0.0.2:1'] }, H);
    ok('config PUT domains restored for snapshot tests', r.status === 200 && r.json.config.domains.length === 2, JSON.stringify(r.json.config && r.json.config.domains));

    /* ---- disabled → 503 ---- */
    const tc2 = createTestConfig({
      system: {
        server: { port: PORT_DISABLED, host: '127.0.0.1', basePath: '/' },
        auth: { password: DEFAULT_PASSWORD, username: '', jwtSecret: DEFAULT_JWT_SECRET },
      },
      apps: { certs: { ...certsOverrides(WORKSPACE).certs, enabled: false } },
    });
    let child2 = null;
    try {
      child2 = spawn(process.execPath, ['--import', 'tsx', path.join(ROOT, 'server', 'index.ts')], {
        cwd: ROOT,
        env: serverEnv(tc2),
        stdio: ['ignore', 'ignore', 'inherit'],
      });
      ok('second server health', await waitHealth(BASE_DISABLED));
      const cookie2 = await login(BASE_DISABLED);
      const H2 = { Cookie: cookie2 };
      r = await getJson(BASE_DISABLED + '/api/certs', H2);
      ok('disabled GET 503', r.status === 503 && r.json.error === 'Certificates disabled', `status=${r.status}`);
      r = await postJson(BASE_DISABLED + '/api/certs/refresh', undefined, H2);
      ok('disabled refresh 503', r.status === 503, `status=${r.status}`);
      r = await postJson(BASE_DISABLED + '/api/certs/renewal-run', undefined, H2);
      ok('disabled renewal-run 503', r.status === 503, `status=${r.status}`);
    } finally {
      await stopServer(child2);
      tc2.cleanup();
    }
  } catch (e) {
    failed++;
    console.log('FAIL unexpected —', e && e.stack ? e.stack : e);
  } finally {
    await stopServer(child);
    tc.cleanup();
    try { fs.rmSync(TMP_ROOT, { recursive: true, force: true }); } catch { /* ignore */ }
  }

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed === 0 ? 0 : 1);
})();
