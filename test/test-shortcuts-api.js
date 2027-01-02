#!/usr/bin/env node
/**
 * 快捷指令 API 冒烟测试（零依赖）。
 * 覆盖：鉴权 / 禁用与无根目录 / CRUD / 路径校验 / 前台运行 / 后台运行跨服务重启 /
 *       日志增量读取 / 停止 / 删除。全程使用临时 apps.shortcuts.dir 与临时脚本目录。
 */
'use strict';

const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createTestConfig, serverEnv, DEFAULT_PASSWORD, DEFAULT_JWT_SECRET } = require('./helpers/test-config');

const PORT = 3228;
const BASE = `http://127.0.0.1:${PORT}`;
const ROOT = path.join(__dirname, '..');
const TMP = path.join(os.tmpdir(), 'srv-shortcuts-test-' + Date.now());
const SCRIPT_ROOT = path.join(TMP, 'scripts');
const STORE_DIR = path.join(TMP, 'store');
const OUTSIDE_FILE = path.join(TMP, 'outside.js');
const PASSWORD = DEFAULT_PASSWORD;
/* 每次启动都新建隔离配置目录；服务退出后统一清理 */
const tcs = [];

let passed = 0;
let failed = 0;
function ok(name, cond, extra = '') {
  if (cond) {
    passed += 1;
    console.log(`PASS ${name}${extra ? ' — ' + extra : ''}`);
  } else {
    failed += 1;
    console.log(`FAIL ${name}${extra ? ' — ' + extra : ''}`);
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function startServer(shortcuts = {}) {
  const tc = createTestConfig({
    system: {
      server: { port: PORT, host: '127.0.0.1', basePath: '/' },
      auth: { password: PASSWORD, username: '', jwtSecret: DEFAULT_JWT_SECRET },
    },
    apps: {
      shortcuts: { dir: STORE_DIR, ...shortcuts },
      editor: { drafts: { dir: path.join(TMP, 'drafts') } },
      terminal: { enabled: false },
    },
  });
  tcs.push(tc);
  return spawn(process.execPath, ['--import', 'tsx', path.join(ROOT, 'server', 'index.ts')], {
    cwd: ROOT,
    env: serverEnv(tc),
    stdio: ['ignore', 'ignore', 'inherit'],
  });
}

async function stopServer(child) {
  child.kill('SIGTERM');
  for (let i = 0; i < 50; i++) {
    if (child.exitCode !== null || child.signalCode) break;
    await sleep(100);
  }
  for (let i = 0; i < 100; i++) {
    try { await fetch(`${BASE}/api/health`); } catch { return; }
    await sleep(100);
  }
}

async function waitHealth() {
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch(`${BASE}/api/health`);
      if (r.ok) return true;
    } catch { /* 未就绪继续等 */ }
    await sleep(200);
  }
  return false;
}

async function login() {
  const r = await fetch(`${BASE}/api/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ password: PASSWORD }),
  });
  const cookie = (r.headers.get('set-cookie') || '').split(';')[0];
  return { status: r.status, headers: { Cookie: cookie } };
}

async function json(url, init = {}) {
  const r = await fetch(BASE + url, init);
  const body = await r.json().catch(() => ({}));
  return { status: r.status, body };
}

async function postJson(url, body, headers = {}) {
  return json(url, {
    method: 'POST',
    headers: { ...headers, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

function makeScript(name, code) {
  const file = path.join(SCRIPT_ROOT, name);
  fs.writeFileSync(file, code, 'utf8');
  return file;
}

async function waitForRunStatus(id, runId, statuses, headers = {}, timeoutMs = 8000) {
  const started = Date.now();
  for (;;) {
    const r = await json(`/api/shortcuts/${id}/runs?limit=5`, { headers });
    const run = r.body.runs?.find((x) => x.id === runId);
    if (run && statuses.includes(run.status)) return run;
    if (Date.now() - started > timeoutMs) return run;
    await sleep(100);
  }
}

async function waitForNotification(predicate, headers, timeoutMs = 8000) {
  const started = Date.now();
  for (;;) {
    const r = await json('/api/notifications?limit=50', { headers });
    const hit = (r.body.items || []).find(predicate);
    if (hit) return hit;
    if (Date.now() - started > timeoutMs) return null;
    await sleep(200);
  }
}

(async () => {
  fs.mkdirSync(TMP, { recursive: true });
  fs.mkdirSync(SCRIPT_ROOT, { recursive: true });
  fs.writeFileSync(OUTSIDE_FILE, "console.log('outside');\n", 'utf8');

  let child = startServer({});
  try {
    ok('default server health', await waitHealth());
    const lg0 = await login();
    const H0 = lg0.headers;
    const fallback = await json('/api/shortcuts', { headers: H0 });
    ok('empty roots fallback enabled', fallback.status === 200 && fallback.body.enabled === true &&
      Array.isArray(fallback.body.roots) && fallback.body.roots.length > 0, JSON.stringify(fallback.body.roots));
    await stopServer(child);
  } finally {
    if (child.exitCode === null) await stopServer(child);
  }

  child = startServer({
    roots: [SCRIPT_ROOT],
    historyLimit: 5,
    logMaxBytes: 65536,
    maxActive: 4,
    stopGraceMs: 0,
  });
  try {
    ok('enabled server health', await waitHealth());

    const unauth = await json('/api/shortcuts');
    ok('unauth list 401', unauth.status === 401, `status=${unauth.status}`);
    const lg = await login();
    const H = lg.headers;
    ok('login cookie', lg.status === 200 && !!H.Cookie, `status=${lg.status}`);

    const state = await json('/api/shortcuts', { headers: H });
    ok('enabled list returns roots', state.status === 200 && state.body.enabled === true &&
      Array.isArray(state.body.roots) && state.body.roots.length === 1, JSON.stringify(state.body.roots));

    /* 文件浏览只返回目录与受支持脚本 */
    fs.mkdirSync(path.join(SCRIPT_ROOT, 'nested'), { recursive: true });
    fs.writeFileSync(path.join(SCRIPT_ROOT, 'hello.js'), "console.log('hello');\n", 'utf8');
    fs.writeFileSync(path.join(SCRIPT_ROOT, 'notes.txt'), 'not a script', 'utf8');
    const files = await json('/api/shortcuts/files?path=' + encodeURIComponent(SCRIPT_ROOT), { headers: H });
    ok('files endpoint lists dirs + scripts only',
      files.status === 200 && files.body.entries.some((e) => e.type === 'dir') &&
      files.body.entries.every((e) => e.type === 'dir' || path.extname(e.path) !== '.txt'),
      JSON.stringify(files.body.entries?.length));

    /* 路径校验 */
    const outside = await postJson('/api/shortcuts', { name: 'bad', scriptPath: OUTSIDE_FILE }, H);
    ok('outside root 403', outside.status === 403, `status=${outside.status} ${JSON.stringify(outside.body)}`);
    const missing = await postJson('/api/shortcuts', { name: 'bad', scriptPath: path.join(SCRIPT_ROOT, 'missing.js') }, H);
    ok('missing script 404', missing.status === 404, `status=${missing.status} ${JSON.stringify(missing.body)}`);

    /* 创建脚本卡片 */
    const okScript = makeScript('hello.js', "console.log('hello shortcuts');\n");
    const created = await postJson('/api/shortcuts', { name: 'Hello', scriptPath: okScript, background: false }, H);
    ok('create card', created.status === 200 && created.body.id, JSON.stringify(created.body).slice(0, 160));
    const id = created.body.id;

    const listed = await json('/api/shortcuts', { headers: H });
    ok('list has card', listed.body.shortcuts.some((s) => s.id === id), `count=${listed.body.shortcuts.length}`);

    const ran = await postJson(`/api/shortcuts/${id}/run`, {}, H);
    ok('run accepted', ran.status === 200 && ran.body.run?.status === 'running', `status=${ran.status}`);
    const runId = ran.body.run.id;
    const finished = await waitForRunStatus(id, runId, ['succeeded', 'failed'], H);
    ok('foreground run finished', finished?.status === 'succeeded', JSON.stringify(finished));

    const log1 = await json(`/api/shortcuts/runs/${runId}/log?offset=0`, { headers: H });
    ok('log has content', log1.status === 200 && log1.body.text.includes('hello shortcuts'), `bytes=${log1.body.size}`);
    const log2 = await json(`/api/shortcuts/runs/${runId}/log?offset=${log1.body.nextOffset}`, { headers: H });
    ok('log offset can be advanced', log2.status === 200 && log2.body.text.length >= 0, `nextOffset=${log2.body.nextOffset}`);

    /* 运行完成通知：快捷指令运行结束后生成 source=shortcuts 通知（含执行记录与日志尾部） */
    const helloNote = await waitForNotification(
      (n) => n.source === 'shortcuts' && n.title === 'Shortcut Succeeded: Hello',
      H
    );
    ok(
      'shortcut run notification delivered',
      !!helloNote && helloNote.level === 'success' &&
        helloNote.body.includes('Result: Succeeded') &&
        helloNote.body.includes('Exit Code: 0') &&
        helloNote.body.includes('hello shortcuts'),
      JSON.stringify(helloNote).slice(0, 300)
    );

    /* 失败脚本 */
    const failScript = makeScript('fail.js', "console.error('boom');\nprocess.exit(1);\n");
    const failCard = await postJson('/api/shortcuts', { name: 'Fail', scriptPath: failScript, background: false }, H);
    ok('create failing card', failCard.status === 200, `status=${failCard.status}`);
    const failRun = await postJson(`/api/shortcuts/${failCard.body.id}/run`, {}, H);
    const failInfo = await waitForRunStatus(failCard.body.id, failRun.body.run.id, ['failed', 'succeeded'], H);
    ok('failing run marked failed', failInfo?.status === 'failed', JSON.stringify(failInfo));

    /* 后台脚本：跨服务重启仍继续运行 */
    const bgScript = makeScript('slow.js', [
      "console.log('bg start');",
      "await new Promise((r) => setTimeout(r, 3000));",
      "console.log('bg end');",
    ].join('\n'));
    const bgCard = await postJson('/api/shortcuts', { name: 'Slow', scriptPath: bgScript, background: true }, H);
    ok('create background card', bgCard.status === 200, `status=${bgCard.status}`);
    const bgRun = await postJson(`/api/shortcuts/${bgCard.body.id}/run`, {}, H);
    ok('background run accepted', bgRun.status === 200 && bgRun.body.run.mode === 'background', `status=${bgRun.status}`);

    await stopServer(child);
    child = startServer({
      roots: [SCRIPT_ROOT],
      dir: STORE_DIR,
      maxActive: 4,
      stopGraceMs: 0,
    });
    ok('restarted server health', await waitHealth());
    const afterRestart = await json('/api/shortcuts', { headers: H });
    const bgShortcut = afterRestart.body.shortcuts.find((s) => s.id === bgCard.body.id);
    const bgRunAfter = bgShortcut?.runs.find((r) => r.id === bgRun.body.run.id);
    ok('background run survives restart', bgRunAfter?.status === 'running', JSON.stringify(bgRunAfter && bgRunAfter.status));
    const bgStopped = await postJson(`/api/shortcuts/${bgCard.body.id}/stop`, {}, H);
    ok('background stop returns stopped', bgStopped.status === 200 && bgStopped.body.run.status === 'stopped', JSON.stringify(bgStopped.body.run?.status));

    /* 删除 */
    const del = await fetch(`${BASE}/api/shortcuts/${bgCard.body.id}`, { method: 'DELETE', headers: H });
    ok('delete card', del.status === 200, `status=${del.status}`);
    const afterDelete = await json('/api/shortcuts', { headers: H });
    ok('card removed from list', !afterDelete.body.shortcuts.some((s) => s.id === bgCard.body.id), `count=${afterDelete.body.shortcuts.length}`);
  } finally {
    if (child && child.exitCode === null) await stopServer(child);
    fs.rmSync(TMP, { recursive: true, force: true });
    for (const tc of tcs) tc.cleanup();
  }
})().catch((e) => {
  console.error('test failed:', e);
  failed += 1;
  process.exitCode = 1;
});
