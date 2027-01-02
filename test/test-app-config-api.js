#!/usr/bin/env node
/* 应用级配置 API 回归：鉴权 / 校验 / 局部合并 / 敏感字段脱敏与保持清空 /
 * system 与其他 app 不变 / files.fsRoots 即时生效 / printer URL/User 变更清空 CUPS 密码。 */
'use strict';
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createTestConfig, serverEnv, DEFAULT_PASSWORD, DEFAULT_JWT_SECRET } = require('./helpers/test-config');

const ROOT = path.join(__dirname, '..');
const PORT = 3228;
const BASE = `http://127.0.0.1:${PORT}`;
const TMP_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'srv-cfgapi-files-'));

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

async function waitHealth() {
  for (let i = 0; i < 80; i++) {
    try {
      const r = await fetch(BASE + '/api/health');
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

(async () => {
  const tc = createTestConfig({
    system: {
      server: { port: PORT, host: '127.0.0.1', basePath: '/' },
      auth: { password: DEFAULT_PASSWORD, username: '', jwtSecret: DEFAULT_JWT_SECRET },
    },
    apps: { files: { fsRoots: [TMP_ROOT] } },
  });
  let child = null;
  try {
    child = spawn(process.execPath, ['--import', 'tsx', path.join(ROOT, 'server', 'index.ts')], {
      cwd: ROOT,
      env: serverEnv(tc),
      stdio: ['ignore', 'ignore', 'inherit'],
    });
    ok('server health', await waitHealth());
    if (!await waitHealth()) throw new Error('server not ready');

    const noAuth = await getJson(BASE + '/api/config/apps/monitor');
    ok('unauth GET 401', noAuth.status === 401, `status=${noAuth.status}`);
    const noAuthPut = await putJson(BASE + '/api/config/apps/monitor', { processTopN: 60 });
    ok('unauth PUT 401', noAuthPut.status === 401, `status=${noAuthPut.status}`);

    const login = await fetch(BASE + '/api/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ password: DEFAULT_PASSWORD }),
    });
    const cookie = (login.headers.get('set-cookie') || '').split(';')[0];
    const H = { Cookie: cookie };
    ok('login cookie', login.status === 200 && !!cookie);

    const unknown = await getJson(BASE + '/api/config/apps/unknown', H);
    ok('unknown app 404', unknown.status === 404, `status=${unknown.status}`);
    const badMethod = await fetch(BASE + '/api/config/apps/monitor', { method: 'POST', headers: H });
    ok('unsupported method 404', badMethod.status === 404, `status=${badMethod.status}`);

    const configBefore = fs.readFileSync(tc.configPath, 'utf8');
    const systemPart = configBefore.slice(0, configBefore.indexOf('apps:'));

    // 局部合并（嵌套 archive 保留未传字段）
    let r = await putJson(BASE + '/api/config/apps/files', { archive: { tarPath: '/opt/tar' } }, H);
    ok('nested partial merge', r.status === 200 && r.json.config.archive.tarPath === '/opt/tar' && r.json.config.archive.unzipPath === '', JSON.stringify(r.json));

    // 校验失败：未知字段 / 类型 / 越界
    r = await putJson(BASE + '/api/config/apps/monitor', { processTopN: 0, nope: 1 }, H);
    ok('invalid field 400 with field', r.status === 400 && typeof r.json.field === 'string', JSON.stringify(r.json));
    r = await putJson(BASE + '/api/config/apps/monitor', { processTopN: 'abc' }, H);
    ok('wrong type 400', r.status === 400, JSON.stringify(r.json));
    r = await putJson(BASE + '/api/config/apps/monitor', [1, 2], H);
    ok('non-object body 400', r.status === 400, JSON.stringify(r.json));

    // 即时生效：files.fsRoots
    const fsList = await getJson(BASE + '/api/fs/list', H);
    const resolvedTmp = path.resolve(TMP_ROOT);
    ok(
      'files.fsRoots applies live to /api/fs/list',
      fsList.status === 200 && Array.isArray(fsList.json.roots) && fsList.json.roots.length === 1 &&
        fsList.json.roots[0].toLowerCase() === resolvedTmp.toLowerCase(),
      JSON.stringify(fsList.json && fsList.json.roots)
    );

    // 敏感字段：GET 不返回明文；PUT 设置/保持/清空
    r = await getJson(BASE + '/api/config/apps/chat', H);
    ok(
      'chat GET omits secrets and reports false',
      r.status === 200 && r.json.config.hermes.apiKey === undefined && r.json.secrets['hermes.apiKey'] === false &&
        r.json.secrets['hermes.apiServerKey'] === false,
      JSON.stringify(r.json)
    );
    const SECRET_KEY = 'super-secret-hermes-key-xyz';
    const SECRET_SERVER_KEY = 'super-secret-hermes-srv-key-abc';
    r = await putJson(BASE + '/api/config/apps/chat', { hermes: { apiKey: SECRET_KEY, apiServerKey: SECRET_SERVER_KEY, model: 'm1' } }, H);
    ok('chat PUT sets secrets without echoing', r.status === 200 && !r.text.includes(SECRET_KEY) && !r.text.includes(SECRET_SERVER_KEY) &&
      r.json.secrets['hermes.apiKey'] === true && r.json.secrets['hermes.apiServerKey'] === true && r.json.config.hermes.apiKey === undefined, r.text.slice(0, 200));

    r = await getJson(BASE + '/api/config/apps/chat', H);
    ok('chat GET still redacts stored secrets', r.status === 200 && !r.text.includes(SECRET_KEY) && r.json.secrets['hermes.apiKey'] === true && r.json.secrets['hermes.apiServerKey'] === true);
    const fileAfterSecret = fs.readFileSync(tc.configPath, 'utf8');
    ok('config.yaml stores secret server-side', fileAfterSecret.includes(SECRET_KEY) && fileAfterSecret.includes(SECRET_SERVER_KEY));

    // 省略密钥字段 → 保持原值
    r = await putJson(BASE + '/api/config/apps/chat', { hermes: { model: 'm2' } }, H);
    const fileAfterKeep = fs.readFileSync(tc.configPath, 'utf8');
    ok('omitted secret keeps stored value', r.status === 200 && r.json.config.hermes.model === 'm2' && fileAfterKeep.includes(SECRET_KEY));

    // 空串 → 清空
    r = await putJson(BASE + '/api/config/apps/chat', { hermes: { apiKey: '' } }, H);
    const fileAfterClear = fs.readFileSync(tc.configPath, 'utf8');
    ok('empty string clears secret', r.status === 200 && r.json.secrets['hermes.apiKey'] === false && !fileAfterClear.includes(SECRET_KEY) && fileAfterClear.includes(SECRET_SERVER_KEY));

    // 密钥字段：仅允许可见 ASCII（拒绝中文/空白/控制字符），保存时自动 trim
    r = await putJson(BASE + '/api/config/apps/chat', { hermes: { apiKey: '监听 密钥' } }, H);
    ok('chat token rejects non-ASCII/space', r.status === 400 && r.json.field === 'hermes.apiKey', JSON.stringify(r.json));
    r = await putJson(BASE + '/api/config/apps/chat', { hermes: { apiKey: 'http://localhost:5173/api/chat/sessions?limit=50' } }, H);
    ok('chat token rejects URL-like key', r.status === 400 && r.json.field === 'hermes.apiKey', JSON.stringify(r.json));
    r = await putJson(BASE + '/api/config/apps/chat', { hermes: { apiKey: '  sk-trim-me  ' } }, H);
    const fileTrim = fs.readFileSync(tc.configPath, 'utf8');
    ok(
      'chat token trims whitespace',
      r.status === 200 && r.json.secrets['hermes.apiKey'] === true && fileTrim.includes('sk-trim-me') && !fileTrim.includes('  sk-trim-me  '),
      r.text.slice(0, 200)
    );
    r = await putJson(BASE + '/api/config/apps/chat', { hermes: { apiKey: '' } }, H);
    ok('chat token cleared after trim test', r.status === 200 && r.json.secrets['hermes.apiKey'] === false);

    // schedule 配置（enabled / crontabPath，热更新无需重启）
    r = await getJson(BASE + '/api/config/apps/schedule', H);
    ok('schedule defaults', r.status === 200 && r.json.config.enabled === true && r.json.config.crontabPath === 'crontab', JSON.stringify(r.json));
    r = await putJson(BASE + '/api/config/apps/schedule', { enabled: false, crontabPath: '/usr/bin/crontab' }, H);
    ok(
      'schedule config updates live without restart',
      r.status === 200 && r.json.config.enabled === false && r.json.config.crontabPath === '/usr/bin/crontab' &&
        r.json.restartRequired === false && r.json.restartFields.length === 0,
      JSON.stringify(r.json).slice(0, 300)
    );
    r = await putJson(BASE + '/api/config/apps/schedule', { crontabPath: 123 }, H);
    ok('schedule wrong crontabPath 400', r.status === 400 && r.json.field === 'crontabPath', JSON.stringify(r.json));

    // notifications 配置（通知/提醒策略，局部合并 + HH:mm 校验 + 范围校验，全部热更新无需重启）
    r = await getJson(BASE + '/api/config/apps/notifications', H);
    ok(
      'notifications defaults',
      r.status === 200 && r.json.config.enabled === true && r.json.config.toastDurationMs === 7000 &&
        r.json.config.dndEnabled === false && r.json.config.sources.monitor.cpuPct === 90 &&
        r.json.config.sources.schedule.enabled === true && r.json.config.sources.shortcuts.enabled === true,
      JSON.stringify(r.json.config)
    );
    r = await putJson(BASE + '/api/config/apps/notifications', { dndEnabled: true, dndStart: '22:00', dndEnd: '07:00', sources: { monitor: { cpuPct: 85 } } }, H);
    ok(
      'notifications partial merge live',
      r.status === 200 && r.json.restartRequired === false && r.json.restartFields.length === 0 &&
        r.json.config.dndEnabled === true && r.json.config.dndStart === '22:00' &&
        r.json.config.sources.monitor.cpuPct === 85 && r.json.config.sources.monitor.memPct === 90 &&
        r.json.config.toastDurationMs === 7000,
      JSON.stringify(r.json.config)
    );
    r = await putJson(BASE + '/api/config/apps/notifications', { dndStart: '25:10' }, H);
    ok('notifications invalid HH:mm 400 with field', r.status === 400 && r.json.field === 'dndStart', JSON.stringify(r.json));
    r = await putJson(BASE + '/api/config/apps/notifications', { sources: { monitor: { cpuPct: 120 } } }, H);
    ok('notifications threshold out of range 400 with field', r.status === 400 && r.json.field === 'sources.monitor.cpuPct', JSON.stringify(r.json));
    r = await putJson(BASE + '/api/config/apps/notifications', { unknownField: true }, H);
    ok('notifications unknown field 400', r.status === 400 && r.json.field === 'unknownField', JSON.stringify(r.json));
    r = await putJson(BASE + '/api/config/apps/notifications', { sources: { schedule: { enabled: false } } }, H);
    ok(
      'notifications schedule/shortcuts source merge',
      r.status === 200 && r.json.config.sources.schedule.enabled === false && r.json.config.sources.shortcuts.enabled === true,
      JSON.stringify(r.json.config.sources)
    );
    r = await putJson(BASE + '/api/config/apps/notifications', { sources: { shortcuts: { enabled: 'no' } } }, H);
    ok(
      'notifications invalid shortcuts source 400 with field',
      r.status === 400 && r.json.field === 'sources.shortcuts.enabled',
      JSON.stringify(r.json)
    );

    // notifications gmail 配置（个人 Gmail 应用专用密码，局部合并 + 严格校验 + 密码脱敏/保持/清空）
    r = await getJson(BASE + '/api/config/apps/notifications', H);
    ok(
      'notifications gmail defaults and secret masked',
      r.status === 200 && r.json.config.gmail && r.json.config.gmail.enabled === false &&
        r.json.config.gmail.address === '' && r.json.config.gmail.to === '' &&
        r.json.config.gmail.minLevel === 'warning' && r.json.config.gmail.appPassword === undefined &&
        r.json.config.gmail.sources.monitor === true && r.json.config.gmail.sources.certs === true &&
        r.json.config.gmail.sources.reminders === true && r.json.config.gmail.sources.schedule === true &&
        r.json.config.gmail.sources.shortcuts === true &&
        r.json.secrets['gmail.appPassword'] === false,
      JSON.stringify(r.json)
    );
    r = await putJson(BASE + '/api/config/apps/notifications', {
      gmail: {
        enabled: true,
        address: 'tester@gmail.com',
        appPassword: 'abcd efgh ijkl mnop',
        to: 'alerts@example.com',
        minLevel: 'critical',
      },
    }, H);
    ok(
      'notifications gmail valid save strips spaces and masks app password',
      r.status === 200 && r.json.restartRequired === false &&
        r.json.config.gmail.enabled === true && r.json.config.gmail.address === 'tester@gmail.com' &&
        r.json.config.gmail.to === 'alerts@example.com' && r.json.config.gmail.minLevel === 'critical' &&
        r.json.config.gmail.appPassword === undefined && r.json.secrets['gmail.appPassword'] === true &&
        !r.text.includes('abcdefghijklmnop') && !r.text.includes('abcd efgh'),
      r.text.slice(0, 400)
    );
    r = await putJson(BASE + '/api/config/apps/notifications', { gmail: { address: 'not-an-email' } }, H);
    ok('notifications gmail invalid address 400 with field', r.status === 400 && r.json.field === 'gmail.address', JSON.stringify(r.json));
    r = await putJson(BASE + '/api/config/apps/notifications', { gmail: { appPassword: 'short' } }, H);
    ok('notifications gmail invalid app password 400 with field', r.status === 400 && r.json.field === 'gmail.appPassword', JSON.stringify(r.json));
    r = await putJson(BASE + '/api/config/apps/notifications', { gmail: { to: 'bad@@example' } }, H);
    ok('notifications gmail invalid to 400 with field', r.status === 400 && r.json.field === 'gmail.to', JSON.stringify(r.json));
    r = await putJson(BASE + '/api/config/apps/notifications', { gmail: { minLevel: 'debug' } }, H);
    ok('notifications gmail invalid minLevel 400 with field', r.status === 400 && r.json.field === 'gmail.minLevel', JSON.stringify(r.json));
    r = await putJson(BASE + '/api/config/apps/notifications', { gmail: { sources: { monitor: false } } }, H);
    ok(
      'notifications gmail per-source switch partial merge',
      r.status === 200 && r.json.config.gmail.sources.monitor === false &&
        r.json.config.gmail.sources.certs === true && r.json.config.gmail.sources.reminders === true &&
        r.json.config.gmail.sources.schedule === true && r.json.config.gmail.sources.shortcuts === true &&
        r.json.secrets['gmail.appPassword'] === true,
      JSON.stringify(r.json)
    );
    r = await putJson(BASE + '/api/config/apps/notifications', { gmail: { sources: { schedule: false } } }, H);
    ok(
      'notifications gmail schedule source switch merge',
      r.status === 200 && r.json.config.gmail.sources.monitor === false && r.json.config.gmail.sources.schedule === false &&
        r.json.config.gmail.sources.shortcuts === true,
      JSON.stringify(r.json)
    );
    r = await putJson(BASE + '/api/config/apps/notifications', { gmail: { sources: { certs: 'yes' } } }, H);
    ok(
      'notifications gmail invalid source switch 400 with field',
      r.status === 400 && r.json.field === 'gmail.sources.certs',
      JSON.stringify(r.json)
    );
    r = await putJson(BASE + '/api/config/apps/notifications', { gmail: { to: '' } }, H);
    ok(
      'notifications gmail partial update keeps stored app password',
      r.status === 200 && r.json.config.gmail.to === '' && r.json.config.gmail.address === 'tester@gmail.com' &&
        r.json.config.gmail.minLevel === 'critical' && r.json.config.gmail.sources.monitor === false &&
        r.json.config.gmail.sources.schedule === false &&
        r.json.secrets['gmail.appPassword'] === true,
      JSON.stringify(r.json)
    );
    r = await putJson(BASE + '/api/config/apps/notifications', { gmail: { appPassword: '' } }, H);
    ok(
      'notifications gmail clear app password',
      r.status === 200 && r.json.secrets['gmail.appPassword'] === false && r.json.config.gmail.appPassword === undefined,
      JSON.stringify(r.json)
    );
    const gmailTestNoPw = await fetch(BASE + '/api/notifications/email/test', { method: 'POST', headers: H });
    const gmailTestNoPwJson = await gmailTestNoPw.json().catch(() => null);
    ok(
      'notifications gmail test endpoint rejects missing credentials 400 with field',
      gmailTestNoPw.status === 400 && gmailTestNoPwJson && gmailTestNoPwJson.field === 'gmail.appPassword',
      JSON.stringify(gmailTestNoPwJson)
    );

    // 重启字段与即时字段标记
    r = await putJson(BASE + '/api/config/apps/editor', { drafts: { maxEntries: 60 } }, H);
    ok('editor non-restart field live', r.status === 200 && r.json.restartRequired === false && r.json.restartFields.length === 0);
    r = await putJson(BASE + '/api/config/apps/editor', { drafts: { dir: '/tmp/drafts-x' } }, H);
    ok('editor drafts.dir marks restart', r.status === 200 && r.json.restartRequired === true && r.json.restartFields.includes('drafts.dir'));

    // printer：CUPS 密码持久化在 config.yaml，API 脱敏；修改 URL/User 保留密码
    const CUPS_PW = 'cups-secret-persisted';
    r = await putJson(BASE + '/api/config/apps/printer', { cupsPassword: CUPS_PW, cupsUser: 'alice' }, H);
    ok(
      'printer password stored as secret',
      r.status === 200 && r.json.secrets.cupsPassword === true && r.json.config.cupsPassword === undefined && !r.text.includes(CUPS_PW),
      r.text.slice(0, 220)
    );
    const conn = await getJson(BASE + '/api/printer/connection', H);
    ok('connection reports stored CUPS password without leaking it', conn.status === 200 && conn.json.user === 'alice' && conn.json.hasPassword === true && !conn.text.includes(CUPS_PW), JSON.stringify(conn.json));
    r = await putJson(BASE + '/api/config/apps/printer', { cupsUser: 'bob' }, H);
    const conn2 = await getJson(BASE + '/api/printer/connection', H);
    ok('changing CUPS user keeps stored password', r.status === 200 && conn2.json.user === 'bob' && conn2.json.hasPassword === true, JSON.stringify(conn2.json));
    const cfgFilePrinter = fs.readFileSync(tc.configPath, 'utf8');
    ok('config.yaml persists CUPS password', cfgFilePrinter.includes(CUPS_PW));
    const pwRefresh = await fetch(BASE + '/api/printer/refresh', { method: 'POST', headers: H });
    ok('printer refresh endpoint responds', pwRefresh.status === 200, `status=${pwRefresh.status}`);
    r = await putJson(BASE + '/api/config/apps/printer', { cupsPassword: '' }, H);
    const conn3 = await getJson(BASE + '/api/printer/connection', H);
    ok('empty cupsPassword clears stored secret', r.status === 200 && r.json.secrets.cupsPassword === false && conn3.json.hasPassword === false && !fs.readFileSync(tc.configPath, 'utf8').includes(CUPS_PW));

    r = await putJson(BASE + '/api/config/apps/printer', { intervalMs: 20000 }, H);
    ok('printer interval marks restart', r.status === 200 && r.json.restartRequired === true && r.json.restartFields.includes('intervalMs'));

    // printer：managed printers 列表（null=全部；数组=仅列出的；删除打印机只更新该列表）
    const pr0 = await getJson(BASE + '/api/config/apps/printer', H);
    ok('printer printers defaults to null (manage all)', pr0.status === 200 && pr0.json.config.printers === null, JSON.stringify(pr0.json.config.printers));
    r = await putJson(BASE + '/api/config/apps/printer', { printers: ['P1', 'P2', 'P1', '  P3  '] }, H);
    ok(
      'printer printers list saved trimmed and deduped',
      r.status === 200 && JSON.stringify(r.json.config.printers) === JSON.stringify(['P1', 'P2', 'P3']),
      JSON.stringify(r.json.config && r.json.config.printers)
    );
    r = await putJson(BASE + '/api/config/apps/printer', { printers: [] }, H);
    ok('printer printers accepts explicit empty array', r.status === 200 && Array.isArray(r.json.config.printers) && r.json.config.printers.length === 0);
    r = await putJson(BASE + '/api/config/apps/printer', { printers: null }, H);
    ok('printer printers null resets manage all', r.status === 200 && r.json.config.printers === null);
    r = await putJson(BASE + '/api/config/apps/printer', { printers: 'bad' }, H);
    ok('printer printers wrong type 400', r.status === 400 && r.json.field === 'printers', JSON.stringify(r.json));

    // printer：仅 CUPS URL 必填，用户/密码可选；清空 URL = 移除 CUPS 服务器（configured=false）
    r = await putJson(BASE + '/api/config/apps/printer', { cupsUrl: '', cupsUser: '', cupsPassword: '' }, H);
    const connEmpty = await getJson(BASE + '/api/printer/connection', H);
    ok(
      'empty cupsUrl = no CUPS server configured',
      r.status === 200 && connEmpty.status === 200 && connEmpty.json.configured === false && connEmpty.json.url === '' && connEmpty.json.user === '',
      JSON.stringify(connEmpty.json)
    );
    r = await putJson(BASE + '/api/config/apps/printer', { cupsUrl: 'http://127.0.0.1:631' }, H);
    const connBack = await getJson(BASE + '/api/printer/connection', H);
    ok(
      'cupsUrl alone configures CUPS server (no user/password needed)',
      r.status === 200 && connBack.json.configured === true && connBack.json.url === 'http://127.0.0.1:631' && connBack.json.hasPassword === false && connBack.json.user === '',
      JSON.stringify(connBack.json)
    );
    r = await putJson(BASE + '/api/config/apps/printer', { cupsUrl: 'not-a-url' }, H);
    ok('invalid cupsUrl 400', r.status === 400 && r.json.field === 'cupsUrl', JSON.stringify(r.json));

    // system 段与其他 app 未被破坏
    const configFinal = fs.readFileSync(tc.configPath, 'utf8');
    ok(
      'system section unchanged',
      configFinal.includes('port: ' + PORT) &&
        configFinal.includes('password: ' + DEFAULT_PASSWORD) &&
        configFinal.includes('jwtSecret: ' + DEFAULT_JWT_SECRET),
      configFinal.slice(0, 220)
    );
    ok('other app config persisted', configFinal.includes('tarPath: "/opt/tar"') || configFinal.includes('tarPath: /opt/tar'));
    ok('files roots persisted', configFinal.includes(JSON.stringify(TMP_ROOT).slice(1, -1)) || configFinal.includes(TMP_ROOT));

    // 读取路径回传
    r = await getJson(BASE + '/api/config/apps/chat', H);
    ok('GET returns configPath and restartFields', r.status === 200 && r.json.configPath === tc.configPath && Array.isArray(r.json.restartFields));
  } catch (e) {
    failed++;
    console.error('FATAL', e && e.message ? e.message : e);
  } finally {
    await stopServer(child);
    tc.cleanup();
    fs.rmSync(TMP_ROOT, { recursive: true, force: true });
  }
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
