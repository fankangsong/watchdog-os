#!/usr/bin/env node
/* Schedule API 冒烟测试：鉴权 / 平台与禁用状态 / 快照 / CRUD / 导入 / 冲突 / 脚本校验。
   通用部分（Windows 也执行）：401、非 Linux 503、预览；POSIX 平台额外用临时假 crontab 脚本验证完整读写，
   不触碰本机真实 crontab；Windows 该部分打印 SKIP。 */
'use strict';
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createTestConfig, serverEnv, DEFAULT_PASSWORD, DEFAULT_JWT_SECRET } = require('./helpers/test-config');

const PORT = 3239;
const BASE = `http://127.0.0.1:${PORT}`;
const ROOT = path.join(__dirname, '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'srv-schedule-test-'));
const IS_POSIX = process.platform !== 'win32';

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

async function req(method, url, body, headers = {}) {
  const init = { method, headers: { ...headers } };
  if (body !== undefined) {
    init.headers['content-type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  const r = await fetch(url, init);
  const text = await r.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* non-json */ }
  return { status: r.status, json, text };
}

function quote(p) {
  return `'${String(p).replace(/'/g, `'\\''`)}'`;
}

function makeFakeCrontab(storeFile) {
  const dir = path.join(TMP, 'bin');
  fs.mkdirSync(dir, { recursive: true });
  const bin = path.join(dir, 'crontab');
  const script = [
    '#!/bin/sh',
    `STORE=${JSON.stringify(storeFile)}`,
    'if [ "$1" = "-l" ]; then',
    '  if [ -f "$STORE" ]; then cat "$STORE"; exit 0; fi',
    '  echo "no crontab for testuser" >&2',
    '  exit 1',
    'fi',
    'if [ "$1" = "-" ]; then',
    '  tmp="$STORE.tmp.$$"',
    '  cat > "$tmp" || exit 2',
    '  mv "$tmp" "$STORE" || exit 2',
    '  exit 0',
    'fi',
    'echo "unexpected crontab args: $*" >&2',
    'exit 2',
    '',
  ].join('\n');
  fs.writeFileSync(bin, script, { mode: 0o755 });
  fs.chmodSync(bin, 0o755);
  return bin;
}

(async () => {
  let child = null;
  try {
    const storeFile = path.join(TMP, 'crontab.txt');
    const fakeCrontab = IS_POSIX ? makeFakeCrontab(storeFile) : 'crontab';
    const seed = [
      '# manual comment',
      'SHELL=/bin/bash',
      'PATH=/usr/bin:/bin',
      '5 4 * * * /opt/clean.sh',
      '0 9 * * 1-5 cd /srv && ./run.sh',
      '',
    ].join('\n');
    if (IS_POSIX) fs.writeFileSync(storeFile, seed, 'utf8');

    const tc = createTestConfig({
      system: {
        server: { port: PORT, host: '127.0.0.1', basePath: '/' },
        auth: { password: DEFAULT_PASSWORD, username: '', jwtSecret: DEFAULT_JWT_SECRET },
      },
      apps: { schedule: { enabled: true, crontabPath: fakeCrontab } },
    });
    child = spawn(process.execPath, ['--import', 'tsx', path.join(ROOT, 'server', 'index.ts')], {
      cwd: ROOT,
      env: serverEnv(tc),
      stdio: ['ignore', 'ignore', 'inherit'],
    });
    ok('server health', await waitHealth());
    if (!await waitHealth()) throw new Error('server not ready');

    // 401 优先
    let r = await req('GET', `${BASE}/api/schedule`);
    ok('unauth GET 401', r.status === 401, `status=${r.status}`);
    r = await req('POST', `${BASE}/api/schedule/preview`, { expression: '* * * * *' });
    ok('unauth preview 401', r.status === 401, `status=${r.status}`);
    r = await req('POST', `${BASE}/api/schedule/tasks`, { revision: 'x' });
    ok('unauth create 401', r.status === 401, `status=${r.status}`);

    const login = await fetch(BASE + '/api/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ password: DEFAULT_PASSWORD }),
    });
    const cookie = (login.headers.get('set-cookie') || '').split(';')[0];
    const H = { Cookie: cookie };
    ok('login cookie', login.status === 200 && !!cookie);

    // 预览（跨平台）
    r = await req('POST', `${BASE}/api/schedule/preview`, { expression: '*/15 9-17 * * 1-5' }, H);
    ok('preview valid', r.status === 200 && r.json.valid === true && Array.isArray(r.json.nextRuns), JSON.stringify(r.json));
    r = await req('POST', `${BASE}/api/schedule/preview`, { expression: '60 * * * *' }, H);
    ok('preview invalid', r.status === 200 && r.json.valid === false && r.json.field === 'minute', JSON.stringify(r.json));
    r = await req('POST', `${BASE}/api/schedule/preview`, { expression: '@reboot' }, H);
    ok('preview reboot', r.status === 200 && r.json.valid === true && r.json.nextRuns.length === 0, JSON.stringify(r.json));

    if (!IS_POSIX) {
      console.log('SKIP POSIX 假 crontab 读写部分（当前平台非 POSIX）');
      r = await req('GET', `${BASE}/api/schedule`, undefined, H);
      ok('non-linux GET supported false', r.status === 200 && r.json.supported === false && /linux/i.test(r.json.reason || ''), JSON.stringify(r.json));
      r = await req('POST', `${BASE}/api/schedule/tasks`, { revision: '0'.repeat(64), name: 'x', expression: '* * * * *', mode: 'command', command: 'echo hi' }, H);
      ok('non-linux mutation 503', r.status === 503 && r.json.error === 'unsupported', JSON.stringify(r.json));
    } else {
      r = await req('GET', `${BASE}/api/schedule`, undefined, H);
      ok('GET snapshot', r.status === 200 && r.json.enabled === true && r.json.supported === true && r.json.platform === 'linux', JSON.stringify({ status: r.status, ...r.json }).slice(0, 300));
      ok('snapshot metadata', typeof r.json.user === 'string' && r.json.user.length > 0 && typeof r.json.timezone === 'string' && r.json.timezone.length > 0 && /^[0-9a-f]{64}$/.test(r.json.revision));
      ok('unmanaged entries parsed', r.json.tasks.length === 0 && r.json.unmanaged.length === 2 && r.json.warnings.length === 0, JSON.stringify(r.json.unmanaged));

      let state = r.json;
      const rev0 = state.revision;

      // 缺少 revision / 非法字段
      r = await req('POST', `${BASE}/api/schedule/tasks`, { name: 'A', expression: '* * * * *', mode: 'command', command: 'echo a', enabled: true }, H);
      ok('missing revision 400', r.status === 400 && r.json.field === 'revision', JSON.stringify(r.json));
      r = await req('POST', `${BASE}/api/schedule/tasks`, { revision: rev0, name: 'A', expression: '60 * * * *', mode: 'command', command: 'echo a', enabled: true }, H);
      ok('invalid expression 400', r.status === 400 && r.json.field === 'minute', JSON.stringify(r.json));
      r = await req('POST', `${BASE}/api/schedule/tasks`, { revision: rev0, name: '  ', expression: '* * * * *', mode: 'command', command: 'echo a', enabled: true }, H);
      ok('invalid name 400', r.status === 400 && r.json.field === 'name', JSON.stringify(r.json));
      r = await req('POST', `${BASE}/api/schedule/tasks`, { revision: rev0, name: 'A', expression: '* * * * *', mode: 'command', command: 'echo a\nrm -rf /', enabled: true }, H);
      ok('invalid command 400', r.status === 400 && r.json.field === 'command', JSON.stringify(r.json));

      // 创建 command 任务
      r = await req('POST', `${BASE}/api/schedule/tasks`, {
        revision: rev0,
        name: 'Nightly Backup',
        expression: '0 2 * * *',
        mode: 'command',
        command: "'/home/test/backup.sh' --full",
        enabled: true,
      }, H);
      ok('create task 200', r.status === 200 && r.json.tasks.length === 1 && r.json.tasks[0].name === 'Nightly Backup', JSON.stringify(r.json).slice(0, 300));
      ok('task has nextRuns', r.json.tasks[0].nextRuns.length === 3, JSON.stringify(r.json.tasks[0].nextRuns));
      state = r.json;
      let store = fs.readFileSync(storeFile, 'utf8');
      ok('crontab preserves seed', store.startsWith(seed), JSON.stringify(store.slice(0, 80)));
      ok('crontab block appended', store.includes('# >>> watchdog-os:task ') && store.includes('0 2 * * * \'/home/test/backup.sh\' --full'));
      const taskId = state.tasks[0].id;

      // 脚本模式：不存在 / 不可执行 / 成功
      r = await req('POST', `${BASE}/api/schedule/tasks`, {
        revision: state.revision, name: 'Bad Script', expression: '* * * * *', mode: 'script', scriptPath: path.join(TMP, 'nope.sh'), enabled: true,
      }, H);
      ok('script not found 400', r.status === 400 && r.json.field === 'scriptPath', JSON.stringify(r.json));
      const plainScript = path.join(TMP, 'plain.sh');
      fs.writeFileSync(plainScript, '#!/bin/sh\necho hi\n', { mode: 0o644 });
      fs.chmodSync(plainScript, 0o644);
      r = await req('POST', `${BASE}/api/schedule/tasks`, {
        revision: state.revision, name: 'Plain', expression: '* * * * *', mode: 'script', scriptPath: plainScript, enabled: true,
      }, H);
      ok('script not executable 400', r.status === 400 && r.json.field === 'scriptPath', JSON.stringify(r.json));
      const realScript = path.join(TMP, 'hello.sh');
      fs.writeFileSync(realScript, '#!/bin/sh\necho hi\n', { mode: 0o755 });
      fs.chmodSync(realScript, 0o755);
      r = await req('POST', `${BASE}/api/schedule/tasks`, {
        revision: state.revision, name: 'Hello Script', expression: '*/10 * * * *', mode: 'script', scriptPath: realScript, scriptArgs: '--full', enabled: false,
      }, H);
      const resolvedScript = fs.realpathSync(realScript);
      ok('script create 200', r.status === 200 && r.json.tasks.length === 2, JSON.stringify(r.json).slice(0, 300));
      ok('script command quoted and disabled', r.json.tasks[1].command === `${quote(resolvedScript)} --full` && r.json.tasks[1].enabled === false, r.json.tasks[1].command);
      state = r.json;

      // 更新：启用 + 改表达式
      r = await req('PUT', `${BASE}/api/schedule/tasks/${encodeURIComponent(taskId)}`, {
        revision: state.revision, name: 'Nightly Backup 2', expression: '30 3 * * 1', mode: 'command', command: '/opt/backup2.sh', enabled: true,
      }, H);
      ok('update 200', r.status === 200 && r.json.tasks[0].name === 'Nightly Backup 2' && r.json.tasks[0].expression === '30 3 * * 1', JSON.stringify(r.json).slice(0, 300));
      state = r.json;
      r = await req('PUT', `${BASE}/api/schedule/tasks/${encodeURIComponent(taskId)}`, {
        revision: state.revision, name: 'Nightly Backup 2', expression: '30 3 * * 1', mode: 'command', command: '/opt/backup2.sh', enabled: false,
      }, H);
      state = r.json;
      ok('disable task', r.status === 200 && state.tasks[0].enabled === false);
      store = fs.readFileSync(storeFile, 'utf8');
      ok('disabled line commented', store.includes('\n# 30 3 * * 1 /opt/backup2.sh\n'));

      // 外部修改 → 409 冲突，不覆盖外部内容
      const externalLine = '10 1 * * * /bin/echo external';
      fs.appendFileSync(storeFile, `${externalLine}\n`, 'utf8');
      const staleRev = state.revision;
      r = await req('PUT', `${BASE}/api/schedule/tasks/${encodeURIComponent(taskId)}`, {
        revision: staleRev, name: 'Should Fail', expression: '30 3 * * 1', mode: 'command', command: '/opt/nope.sh', enabled: true,
      }, H);
      ok('conflict 409 with state', r.status === 409 && r.json.error === 'conflict' && r.json.state && r.json.state.unmanaged.length === 3, JSON.stringify(r.json).slice(0, 300));
      store = fs.readFileSync(storeFile, 'utf8');
      ok('conflict does not overwrite external edit', store.includes(externalLine) && store.includes('Nightly Backup 2') && !store.includes('Should Fail'));
      state = r.json.state;
      const externalKey = state.unmanaged.find((u) => u.command === '/bin/echo external').key;

      // 导入未托管条目（原地）
      r = await req('POST', `${BASE}/api/schedule/import`, {
        revision: state.revision, entries: [{ key: externalKey, name: 'Imported External' }],
      }, H);
      ok('import 200', r.status === 200 && r.json.tasks.length === 3 && r.json.unmanaged.length === 2, JSON.stringify(r.json).slice(0, 300));
      state = r.json;
      ok('imported task fields', state.tasks.some((t) => t.name === 'Imported External' && t.command === '/bin/echo external'));
      store = fs.readFileSync(storeFile, 'utf8');
      ok('import preserves seed order', store.startsWith(seed));
      ok('import bad key 400', (await req('POST', `${BASE}/api/schedule/import`, { revision: state.revision, entries: [{ key: 'L1:bad', name: 'X' }] }, H)).status === 400);

      // 并发写：同一 revision 两个创建，一个成功一个 409
      const concurrentBody = (name) => ({
        revision: state.revision, name, expression: '0 5 * * *', mode: 'command', command: `echo ${name}`, enabled: true,
      });
      const [r1, r2] = await Promise.all([
        req('POST', `${BASE}/api/schedule/tasks`, concurrentBody('Concurrent A'), H),
        req('POST', `${BASE}/api/schedule/tasks`, concurrentBody('Concurrent B'), H),
      ]);
      const statuses = [r1.status, r2.status].sort();
      ok('concurrent create serialized', statuses[0] === 200 && statuses[1] === 409, statuses.join(','));
      const winner = r1.status === 200 ? r1.json : r2.json;
      const loser = r1.status === 409 ? r1.json : r2.json;
      ok('loser gets latest state', !!loser.state && loser.state.tasks.length === 4, JSON.stringify(loser).slice(0, 200));
      state = winner;

      // 删除任务（保留脚本文件）
      const delBody = { revision: state.revision };
      r = await req('DELETE', `${BASE}/api/schedule/tasks/${encodeURIComponent(taskId)}`, delBody, H);
      ok('delete 200', r.status === 200 && !r.json.tasks.some((t) => t.id === taskId), JSON.stringify(r.json).slice(0, 300));
      state = r.json;
      ok('delete keeps script file', fs.existsSync(realScript));
      ok('delete missing 404', (await req('DELETE', `${BASE}/api/schedule/tasks/cron_missing`, { revision: state.revision }, H)).status === 404);

      // 配置热更新：enabled=false
      r = await req('PUT', `${BASE}/api/config/apps/schedule`, { enabled: false }, H);
      ok('config disable schedule', r.status === 200 && r.json.config.enabled === false, JSON.stringify(r.json).slice(0, 200));
      r = await req('GET', `${BASE}/api/schedule`, undefined, H);
      ok('disabled GET state', r.status === 200 && r.json.enabled === false && r.json.tasks.length === 0, JSON.stringify(r.json).slice(0, 200));
      r = await req('POST', `${BASE}/api/schedule/tasks`, { revision: state.revision, name: 'X', expression: '* * * * *', mode: 'command', command: 'echo x', enabled: true }, H);
      ok('disabled mutation 503', r.status === 503 && r.json.error === 'disabled', JSON.stringify(r.json));
      r = await req('POST', `${BASE}/api/schedule/preview`, { expression: '* * * * *' }, H);
      ok('disabled preview 503', r.status === 503 && r.json.error === 'disabled', JSON.stringify(r.json));
      r = await req('PUT', `${BASE}/api/config/apps/schedule`, { enabled: true, crontabPath: path.join(TMP, 'missing-crontab') }, H);
      r = await req('GET', `${BASE}/api/schedule`, undefined, H);
      ok('missing crontab supported false', r.status === 200 && r.json.supported === false && r.json.reason === 'crontab command not found', JSON.stringify(r.json).slice(0, 200));
      r = await req('POST', `${BASE}/api/schedule/tasks`, { revision: state.revision, name: 'X', expression: '* * * * *', mode: 'command', command: 'echo x', enabled: true }, H);
      ok('missing crontab mutation 503', r.status === 503 && r.json.error === 'unsupported', JSON.stringify(r.json));
    }
  } catch (e) {
    failed++;
    console.error('FATAL', e && e.stack ? e.stack : e);
  } finally {
    await stopServer(child);
    try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* ignore */ }
  }
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
})();
