#!/usr/bin/env node
/* 桌面便签 API 冒烟测试（/api/notes）：零依赖。
   使用 createTestConfig 生成临时 WATCHDOG_HOME，全程不碰真实用户目录。 */
'use strict';
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const { createTestConfig, serverEnv, DEFAULT_PASSWORD, DEFAULT_JWT_SECRET } = require('./helpers/test-config');

const PORT = 3229;
const ORIGIN = `http://127.0.0.1:${PORT}`;
const ROOT = path.join(__dirname, '..');
const tcs = [];
let child = null;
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

function spawnOnDir(dir) {
  const c = spawn(
    process.execPath,
    ['--import', 'tsx', path.join(ROOT, 'server', 'index.ts')],
    { cwd: ROOT, env: serverEnv({ dir }), stdio: ['ignore', 'pipe', 'pipe'] }
  );
  let out = '';
  c.stdout.on('data', (d) => { out += d.toString(); });
  c.stderr.on('data', (d) => { out += d.toString(); });
  let stopping = false;
  c.on('exit', (code) => {
    if (!stopping && code !== null && code !== 0) console.error(`[child exit ${code}]`, out.slice(-1200));
  });
  c.__markStopping = () => { stopping = true; };
  return c;
}

function makeServer(overrides = {}) {
  const tc = createTestConfig({
    system: {
      server: { port: PORT, host: '127.0.0.1', basePath: overrides.basePath || '/' },
      auth: { password: DEFAULT_PASSWORD, username: '', jwtSecret: DEFAULT_JWT_SECRET },
    },
  });
  tcs.push(tc);
  return { tc, child: spawnOnDir(tc.dir) };
}

async function waitReady(port, basePath = '/') {
  for (let i = 0; i < 150; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}${basePath}api/health`);
      if (r.ok) return true;
    } catch { /* retry */ }
    await sleep(200);
  }
  return false;
}

async function stopChild(c) {
  if (!c || c.exitCode !== null) return;
  if (typeof c.__markStopping === 'function') c.__markStopping();
  // Windows 下 --import tsx 会派生孙进程：必须杀整棵进程树，否则端口与文件句柄残留
  if (process.platform === 'win32') {
    spawn('taskkill', ['/PID', String(c.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
  } else {
    c.kill('SIGTERM');
  }
  for (let i = 0; i < 100; i++) {
    let portFree = false;
    try {
      await fetch(`http://127.0.0.1:${PORT}/api/health`);
    } catch {
      portFree = true;
    }
    if ((c.exitCode !== null || c.signalCode) && portFree) break;
    await sleep(100);
  }
  await sleep(300);
}

async function login(port) {
  const r = await fetch(`http://127.0.0.1:${port}/api/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ password: DEFAULT_PASSWORD }),
  });
  if (!r.ok) throw new Error(`login failed: ${r.status}`);
  const setCookie = r.headers.getSetCookie ? r.headers.getSetCookie() : [r.headers.get('set-cookie')];
  return (setCookie.find(Boolean) || '').split(';')[0];
}

(async () => {
  const s1 = makeServer();
  child = s1.child;
  const homeDir = s1.tc.dir;
  try {
    ok('服务启动', await waitReady(PORT));
    const base = `${ORIGIN}/api/notes`;
    const anon = await fetch(base);
    ok('未登录返回 401', anon.status === 401, `status=${anon.status}`);

    const cookie = await login(PORT);
    const H = { Cookie: cookie, 'content-type': 'application/json' };

    const initial = await (await fetch(base, { headers: H })).json();
    ok('初始列表为空', Array.isArray(initial.notes) && initial.notes.length === 0);

    const c1 = await fetch(base, {
      method: 'POST',
      headers: H,
      body: JSON.stringify({ content: '第一条便签\n第二行', color: 'blue', pinned: true }),
    });
    const c1Data = await c1.json();
    const note1 = c1Data.note;
    ok('POST 201 返回完整字段', c1.status === 201 && !!note1 && note1.color === 'blue' && note1.pinned === true);
    ok('新建默认字段补齐', Array.isArray(note1.position) && Array.isArray(note1.size) && note1.alwaysOnTop === false);

    const listAfterCreate = await (await fetch(base, { headers: H })).json();
    ok('GET 返回已创建便签', listAfterCreate.notes.length === 1 && listAfterCreate.notes[0].id === note1.id);

    await sleep(15);
    const p1 = await fetch(`${base}/${note1.id}`, {
      method: 'PATCH',
      headers: H,
      body: JSON.stringify({ position: [320, 240], size: [300, 220], alwaysOnTop: true }),
    });
    const p1Data = await p1.json();
    ok(
      'PATCH 纯位置/尺寸/置顶不刷新 updatedAt 且保留其它字段',
      p1.status === 200 &&
        p1Data.note.updatedAt === note1.updatedAt &&
        p1Data.note.content === note1.content &&
        p1Data.note.color === 'blue' &&
        p1Data.note.position[0] === 320 &&
        p1Data.note.alwaysOnTop === true
    );

    await sleep(15);
    const p2 = await fetch(`${base}/${note1.id}`, {
      method: 'PATCH',
      headers: H,
      body: JSON.stringify({ content: '更新后的正文' }),
    });
    const p2Data = await p2.json();
    ok('PATCH content 更新正文与 updatedAt', p2Data.note.content === '更新后的正文' && p2Data.note.updatedAt > note1.updatedAt);

    const badCases = [
      ['未知颜色 400', { color: 'purple' }],
      ['超长正文 400', { content: 'x'.repeat(20001) }],
      ['负数坐标 400', { position: [-10, 20] }],
      ['过小尺寸 400', { size: [100, 100] }],
      ['空 PATCH 400', {}],
    ];
    for (const [label, body] of badCases) {
      const r = await fetch(`${base}/${note1.id}`, { method: 'PATCH', headers: H, body: JSON.stringify(body) });
      const j = await r.json();
      ok(label, r.status === 400 && typeof j.field === 'string', `status=${r.status}`);
    }

    const badJson = await fetch(base, { method: 'POST', headers: H, body: '{bad' });
    ok('非法 JSON 返回 400', badJson.status === 400);

    const tooBig = await fetch(base, {
      method: 'POST',
      headers: H,
      body: JSON.stringify({ content: 'a'.repeat(300 * 1024) }),
    });
    ok('超过 256 KB body 返回 413', tooBig.status === 413, `status=${tooBig.status}`);

    const missingPatch = await fetch(`${base}/no_such_id`, {
      method: 'PATCH',
      headers: H,
      body: JSON.stringify({ pinned: false }),
    });
    ok('PATCH 不存在 id 返回 404', missingPatch.status === 404);

    const badId = await fetch(`${base}/bad/id`, { method: 'PATCH', headers: H, body: JSON.stringify({ pinned: false }) });
    ok('非法 id 路径返回 404', badId.status === 404);

    const del1 = await fetch(`${base}/${note1.id}`, { method: 'DELETE', headers: H });
    const del2 = await fetch(`${base}/${note1.id}`, { method: 'DELETE', headers: H });
    ok('DELETE 幂等返回 200', del1.status === 200 && del2.status === 200);

    const now = Date.now();
    const seeded = {
      version: 1,
      notes: Array.from({ length: 200 }, (_, i) => ({
        id: `seed_${i}`,
        content: `note ${i}`,
        color: 'yellow',
        pinned: i < 3,
        alwaysOnTop: false,
        position: [100 + i, 100 + i],
        size: [260, 200],
        createdAt: now - i,
        updatedAt: now - i,
      })),
    };
    fs.writeFileSync(path.join(homeDir, 'notes.json'), JSON.stringify(seeded), 'utf8');
    await stopChild(child);
    child = spawnOnDir(homeDir);
    ok('重启后服务就绪（同一 WATCHDOG_HOME）', await waitReady(PORT));
    const H2 = { Cookie: await login(PORT), 'content-type': 'application/json' };

    const afterRestart = await (await fetch(base, { headers: H2 })).json();
    ok('重启后 200 条数据完整加载', afterRestart.notes.length === 200);

    const overLimit = await fetch(base, { method: 'POST', headers: H2, body: JSON.stringify({ content: 'overflow' }) });
    ok('超过 200 条上限返回 400', overLimit.status === 400, `status=${overLimit.status}`);

    const fileContent = JSON.parse(fs.readFileSync(path.join(homeDir, 'notes.json'), 'utf8'));
    ok('落盘格式 { version: 1, notes }', fileContent.version === 1 && Array.isArray(fileContent.notes) && fileContent.notes.length === 200);

    await stopChild(child);
    child = null;
    await sleep(500);
    const sBase = makeServer({ basePath: '/tkp/' });
    child = sBase.child;
    ok('basePath=/tkp/ 服务启动', await waitReady(PORT, '/tkp/'));
    const rPrefixed = await fetch(`http://127.0.0.1:${PORT}/tkp/api/notes`, { headers: H });
    ok('BASE 前缀下 /api/notes 可达且已鉴权通过', rPrefixed.status === 200, `status=${rPrefixed.status}`);
    await stopChild(child);
    child = null;

    fs.writeFileSync(path.join(sBase.tc.dir, 'notes.json'), '{corrupt json!!!', 'utf8');
    await sleep(500);
    child = spawnOnDir(sBase.tc.dir);
    ok('损坏 JSON 后服务仍能启动', await waitReady(PORT, '/tkp/'));
    const rCorrupt = await fetch(`http://127.0.0.1:${PORT}/tkp/api/notes`, { headers: H });
    const jCorrupt = await rCorrupt.json();
    const backups = fs.readdirSync(sBase.tc.dir).filter((n) => n.startsWith('notes.json.corrupt-'));
    ok('损坏 JSON 返回空列表并生成备份文件', rCorrupt.status === 200 && jCorrupt.notes.length === 0 && backups.length === 1);
  } finally {
    await stopChild(child);
    for (const tc of tcs) tc.cleanup();
  }
  console.log(`\nNotes API: ${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
