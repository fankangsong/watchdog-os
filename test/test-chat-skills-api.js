#!/usr/bin/env node
/* Chat `/` 命令源 API 冒烟测试：零依赖。
 * 不启 mock hermes：(/api/chat/skills 只读 Hermes 生成的 skills 快照文件。
 * spawn server/index.js 子进程，验证：
 *   鉴权 401 / 字段映射与排序 / 平台过滤 / 去重 / 缺文件降级为空列表 /
 *   损坏 JSON 降级为空列表 / Hermes 未启用时 503 */
'use strict';
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const W_PORT = 3231;
const W_BASE = `http://127.0.0.1:${W_PORT}`;
const ROOT = path.join(__dirname, '..');
const PASSWORD = process.env.PASSWORD || 'test123';
const JWT_SECRET = process.env.JWT_SECRET || 'test-only-jwt-secret-0123456789abcdef0123456789';
const TMP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'wd-skills-'));
const SNAPSHOT = path.join(TMP_DIR, '.skills_prompt_snapshot.json');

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

function writeSnapshot(obj) {
  fs.writeFileSync(SNAPSHOT, JSON.stringify(obj));
}

function startServer(extraEnv) {
  return spawn(process.execPath, [path.join(ROOT, 'server', 'index.js')], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: String(W_PORT),
      PASSWORD,
      JWT_SECRET,
      BASE_PATH: '/',
      // 显式清空：否则 config.js 会从项目 .env 读入生产 LOGIN_USERNAME，导致测试登录 400
      LOGIN_USERNAME: '',
      TERMINAL_ENABLED: 'false',
      HERMES_ENABLED: '1',
      HERMES_SKILLS_SNAPSHOT: SNAPSHOT,
      ...extraEnv,
    },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
}

async function waitHealth() {
  for (let i = 0; i < 50; i++) {
    try {
      const r = await fetch(`${W_BASE}/api/health`);
      if (r.ok) return true;
    } catch { /* 未就绪继续等 */ }
    await sleep(200);
  }
  return false;
}

async function stopServer(child) {
  child.kill('SIGTERM');
  for (let i = 0; i < 100; i++) {
    try {
      await fetch(`${W_BASE}/api/health`);
    } catch {
      return;
    }
    await sleep(100);
  }
}

async function login() {
  const r = await fetch(`${W_BASE}/api/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ password: PASSWORD }),
  });
  return { Cookie: (r.headers.get('set-cookie') || '').split(';')[0] };
}

(async () => {
  writeSnapshot({
    version: 5,
    skills: [
      { skill_name: 'beta', frontmatter_name: 'beta-skill', description: 'Second', category: 'zeta', platforms: [] },
      { skill_name: 'alpha', frontmatter_name: 'alpha-skill', description: 'First', category: 'alpha', platforms: ['linux'] },
      { skill_name: 'mac-only', frontmatter_name: 'mac-only', description: 'Mac', category: 'alpha', platforms: ['macos'] },
      { skill_name: 'nocat', frontmatter_name: '', description: 'No category', category: '', platforms: [] },
      { skill_name: 'beta', frontmatter_name: 'beta-skill', description: 'Duplicate', category: 'zeta', platforms: [] },
      { skill_name: '', frontmatter_name: '', description: 'No name', category: 'general', platforms: [] },
    ],
  });

  const server = startServer();
  ok('server up', await waitHealth());
  const auth = await login();

  // 1. 无鉴权 → 401
  let r = await fetch(`${W_BASE}/api/chat/skills`);
  ok('no auth -> 401', r.status === 401, `status=${r.status}`);

  // 2. 字段映射 / 排序 / 平台过滤 / 去重 / 空名丢弃 / category 回退 general
  r = await fetch(`${W_BASE}/api/chat/skills`, { headers: auth });
  let body = await r.json();
  ok('skills -> 200', r.status === 200, `status=${r.status}`);
  ok('object=list', body.object === 'list');
  const names = (body.data || []).map((s) => s.name);
  // 服务端按 category 再按 name 排序：alpha(general->nocat) 在 zeta(beta-skill) 前
  ok('mapped & sorted', JSON.stringify(names) === JSON.stringify(['alpha-skill', 'nocat', 'beta-skill']), names.join(','));
  ok('platform filtered', !names.includes('mac-only'));
  ok('deduped', names.filter((n) => n === 'beta-skill').length === 1);
  ok('empty name dropped', !names.includes('bad'));
  ok('category fallback', (body.data || []).find((s) => s.name === 'nocat')?.category === 'general');
  ok('description passthrough', (body.data || []).find((s) => s.name === 'alpha-skill')?.description === 'First');

  // 3. 缺文件 → 200 + 空列表 + warning
  fs.unlinkSync(SNAPSHOT);
  r = await fetch(`${W_BASE}/api/chat/skills`, { headers: auth });
  body = await r.json();
  ok('missing snapshot -> 200 empty', r.status === 200 && body.data?.length === 0, `status=${r.status}`);
  ok('missing snapshot -> warning', typeof body.warning === 'string');

  // 4. 损坏 JSON → 200 + 空列表
  fs.writeFileSync(SNAPSHOT, '{not json');
  r = await fetch(`${W_BASE}/api/chat/skills`, { headers: auth });
  body = await r.json();
  ok('corrupt snapshot -> 200 empty', r.status === 200 && body.data?.length === 0, `status=${r.status}`);

  await stopServer(server);

  // 5. Hermes 未启用 → 503（与其余 chat 接口一致）
  const server2 = startServer({ HERMES_ENABLED: '0' });
  ok('server2 up', await waitHealth());
  const auth2 = await login();
  r = await fetch(`${W_BASE}/api/chat/skills`, { headers: auth2 });
  ok('hermes disabled -> 503', r.status === 503, `status=${r.status}`);
  await stopServer(server2);

  fs.rmSync(TMP_DIR, { recursive: true, force: true });
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.error('FATAL', e);
  process.exit(1);
});
