#!/usr/bin/env node
/* 桌面通知与提醒 API + SSE 集成冒烟（零依赖，自起临时 WATCHDOG_HOME 隔离服务）。
   覆盖：Setup Mode 503、未登录 401、同源/Content-Type/body 上限校验、提醒 CRUD、
   cron 时区预览、Snooze、到点调度落盘与 SSE 推送、已读/批量已读/全部已读/关闭幂等、
   /test 不改排期、SSE lastSeq 重放与 lastSeq=0 不重放、basePath=/tkp 子路径、0600 权限。 */
'use strict';

const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {
  createTestConfig,
  serverEnv,
  DEFAULT_PASSWORD,
  DEFAULT_JWT_SECRET,
} = require('./helpers/test-config');

const ROOT = path.join(__dirname, '..');
const PORT_MAIN = 3241;
const PORT_BASE = 3242;
const PORT_SETUP = 3243;

let passed = 0;
let failed = 0;
const children = [];
const cleanups = [];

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

function spawnServer(homeDir, port, basePath = '/') {
  const c = spawn(
    process.execPath,
    ['--import', 'tsx', path.join(ROOT, 'server', 'index.ts')],
    {
      cwd: ROOT,
      env: serverEnv({ dir: homeDir }, { PORT: String(port), BASE_PATH: basePath === '/' ? '' : basePath }),
      stdio: ['ignore', 'pipe', 'pipe'],
    }
  );
  let out = '';
  c.stdout.on('data', (d) => { out += d.toString(); });
  c.stderr.on('data', (d) => { out += d.toString(); });
  c.__out = () => out;
  c.__stopping = false;
  c.on('exit', (code) => {
    if (!c.__stopping && code !== 0 && code !== null) {
      console.error(`[server exit ${code}]`, out.slice(-1500));
    }
  });
  children.push(c);
  return c;
}

async function stopServer(c, port) {
  if (!c) return;
  c.__stopping = true;
  if (c.exitCode === null && c.signalCode === null) {
    if (process.platform === 'win32') {
      try { spawn('taskkill', ['/PID', String(c.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }); } catch { /* ignore */ }
    } else {
      try { c.kill('SIGTERM'); } catch { /* ignore */ }
    }
  }
  for (let i = 0; i < 60; i++) {
    if (c.exitCode !== null || c.signalCode) {
      try {
        await fetch(`http://127.0.0.1:${port}/api/health`);
      } catch {
        return;
      }
    }
    await sleep(100);
  }
}

async function waitHealth(port, basePath = '/') {
  const prefix = basePath === '/' ? '' : basePath;
  for (let i = 0; i < 120; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}${prefix}/api/health`);
      if (r.ok) return true;
    } catch { /* retry */ }
    await sleep(150);
  }
  return false;
}

async function login(port, basePath = '/') {
  const prefix = basePath === '/' ? '' : basePath;
  const r = await fetch(`http://127.0.0.1:${port}${prefix}/api/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: DEFAULT_PASSWORD }),
  });
  if (!r.ok) throw new Error(`login failed: ${r.status}`);
  return (r.headers.get('set-cookie') || '').split(';')[0];
}

async function reqJson(base, cookie, method, apiPath, body, extraHeaders = {}) {
  const headers = { ...(cookie ? { Cookie: cookie } : {}), ...extraHeaders };
  let payload;
  if (body !== undefined) {
    if (!headers['Content-Type'] && !headers['content-type']) headers['Content-Type'] = 'application/json';
    payload = typeof body === 'string' ? body : JSON.stringify(body);
  }
  const r = await fetch(base + apiPath, { method, headers, body: payload });
  const text = await r.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* non-json */ }
  return { status: r.status, json, text, headers: r.headers };
}

/**
 * 建立一条 SSE 订阅并收集帧。
 * predicate(frames) 满足或超时后 resolve(frames)（超时不 reject，便于断言 FAIL 并继续收尾）。
 */
function openSseStream(url, cookie, predicate, timeoutMs = 8000) {
  const ctrl = new AbortController();
  const frames = [];
  let settled = false;

  const donePromise = new Promise((resolve) => {
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        ctrl.abort();
        resolve(frames);
      }
    }, timeoutMs);

    const finishIfReady = () => {
      if (!settled && predicate(frames)) {
        settled = true;
        clearTimeout(timer);
        setTimeout(() => {
          ctrl.abort();
          resolve(frames);
        }, 20);
      }
    };

    (async () => {
      try {
        const r = await fetch(url, {
          headers: { ...(cookie ? { Cookie: cookie } : {}), Accept: 'text/event-stream' },
          signal: ctrl.signal,
        });
        if (!r.ok || !r.body) {
          frames.push({ status: r.status, event: 'http-error' });
          if (!settled) { settled = true; clearTimeout(timer); resolve(frames); }
          return;
        }
        const reader = r.body.getReader();
        const decoder = new TextDecoder('utf-8');
        let buf = '';
        try {
          while (!settled) {
            const { value, done } = await reader.read();
            if (done) break;
            buf += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');
            let idx = buf.indexOf('\n\n');
            while (idx >= 0) {
              const raw = buf.slice(0, idx);
              buf = buf.slice(idx + 2);
              const f = { id: null, event: 'message', data: '' };
              const dataLines = [];
              for (const line of raw.split('\n')) {
                if (!line || line.startsWith(':')) continue;
                if (line.startsWith('id:')) f.id = Number(line.slice(3).trim());
                else if (line.startsWith('event:')) f.event = line.slice(6).trim();
                else if (line.startsWith('data:')) dataLines.push(line.slice(5).trimStart());
              }
              if (dataLines.length) f.data = dataLines.join('\n');
              if (f.event || f.id !== null) {
                try { f.json = f.data ? JSON.parse(f.data) : null; } catch { f.json = null; }
                frames.push(f);
              }
              idx = buf.indexOf('\n\n');
            }
            finishIfReady();
          }
        } finally {
          try { reader.releaseLock(); } catch { /* ignore */ }
        }
      } catch {
        // abort 预期内
      }
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolve(frames);
      }
    })();
  });

  return { frames, done: donePromise };
}

async function main() {
  try {
    // 1. Setup Mode 503
    const setupDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wd-ntf-setup-'));
    cleanups.push(() => fs.rmSync(setupDir, { recursive: true, force: true }));
    const setupChild = spawnServer(setupDir, PORT_SETUP);
    try {
      ok('Setup Mode 服务启动', await waitHealth(PORT_SETUP));
      const sList = await reqJson(`http://127.0.0.1:${PORT_SETUP}`, '', 'GET', '/api/notifications');
      const sRem = await reqJson(`http://127.0.0.1:${PORT_SETUP}`, '', 'GET', '/api/reminders');
      const sSse = await reqJson(`http://127.0.0.1:${PORT_SETUP}`, '', 'GET', '/api/notifications/stream');
      ok('Setup Mode /api/notifications 503', sList.status === 503, `status=${sList.status}`);
      ok('Setup Mode /api/reminders 503', sRem.status === 503, `status=${sRem.status}`);
      ok('Setup Mode SSE 503', sSse.status === 503, `status=${sSse.status}`);
    } finally {
      await stopServer(setupChild, PORT_SETUP);
    }

    // 2. 主测试服务
    const tc = createTestConfig({
      system: {
        server: { port: PORT_MAIN, host: '127.0.0.1', basePath: '/' },
        auth: { password: DEFAULT_PASSWORD, username: '', jwtSecret: DEFAULT_JWT_SECRET },
      },
      apps: {
        printer: { enabled: false },
        terminal: { enabled: false },
        certs: { enabled: false },
        notifications: {
          sources: {
            monitor: { enabled: false },
            certs: { enabled: false },
            reminders: { enabled: true },
          },
        },
      },
    });
    cleanups.push(tc.cleanup);
    const mainChild = spawnServer(tc.dir, PORT_MAIN);
    const base = `http://127.0.0.1:${PORT_MAIN}`;

    try {
      ok('主测试服务启动', await waitHealth(PORT_MAIN));
      if (!await waitHealth(PORT_MAIN)) throw new Error('main server failed to start: ' + mainChild.__out());

      for (const [m, p] of [
        ['GET', '/api/notifications'],
        ['GET', '/api/notifications/stream'],
        ['POST', '/api/notifications/read-all'],
        ['GET', '/api/reminders'],
        ['POST', '/api/reminders'],
        ['PATCH', '/api/reminders/abc'],
        ['DELETE', '/api/reminders/abc'],
      ]) {
        const r = await reqJson(base, '', m, p, m === 'POST' && p === '/api/reminders' ? {} : undefined);
        ok(`未登录 ${m} ${p} 401`, r.status === 401, `status=${r.status}`);
      }

      const cookie = await login(PORT_MAIN);
      ok('登录获得 Cookie', cookie.startsWith('sp_token='));

      const initN = await reqJson(base, cookie, 'GET', '/api/notifications');
      ok('初始通知 200 且未读为 0', initN.status === 200 && Array.isArray(initN.json?.items) && initN.json.unreadCount === 0 && typeof initN.json.latestSeq === 'number');
      const initR = await reqJson(base, cookie, 'GET', '/api/reminders');
      ok('初始提醒为空数组', initR.status === 200 && Array.isArray(initR.json?.items) && initR.json.items.length === 0);

      const csrf = await reqJson(base, cookie, 'POST', '/api/reminders', { kind: 'once', title: 'x', dueAt: Date.now() + 60000 }, { Origin: 'https://evil.example.com' });
      ok('跨站 Origin 写拒绝 403', csrf.status === 403 && csrf.json?.error === 'Origin not allowed', `status=${csrf.status}`);
      const badCt = await reqJson(base, cookie, 'POST', '/api/reminders', 'plain text', { 'Content-Type': 'text/plain' });
      ok('非 application/json 返回 415', badCt.status === 415, `status=${badCt.status}`);
      const badJson = await reqJson(base, cookie, 'POST', '/api/reminders', '{broken', { 'Content-Type': 'application/json' });
      ok('坏 JSON 返回 400', badJson.status === 400, `status=${badJson.status}`);
      const tooBig = await reqJson(base, cookie, 'POST', '/api/reminders', { title: 'a'.repeat(70 * 1024), kind: 'once', dueAt: Date.now() + 60000 });
      ok('超大 body 返回 413', tooBig.status === 413, `status=${tooBig.status}`);

      const badCases = [
        [{ kind: 'once', dueAt: Date.now() + 60000 }, 'title'],
        [{ kind: 'weekly', title: 'x', dueAt: Date.now() + 60000 }, 'kind'],
        [{ kind: 'once', title: 'x', dueAt: Date.now() - 10000 }, 'dueAt'],
        [{ kind: 'cron', title: 'x', cron: '99 99 * * *' }, 'cron'],
        [{ kind: 'cron', title: 'x', cron: '@reboot' }, 'cron'],
        [{ kind: 'cron', title: 'x', cron: '0 9 * * *', timeZone: 'Mars/Olympus' }, 'timeZone'],
      ];
      for (const [payload, expectedField] of badCases) {
        const r = await reqJson(base, cookie, 'POST', '/api/reminders', payload);
        ok(`创建非法提醒 400 field=${expectedField}`, r.status === 400 && r.json?.field === expectedField, `got=${r.status}/${r.json?.field} ${r.json?.error || ''}`);
      }

      const preview = await reqJson(base, cookie, 'POST', '/api/reminders/preview', { cron: '0 9 * * *', timeZone: 'Asia/Shanghai' });
      ok('cron preview 返回 3 次且按 Asia/Shanghai 换算', preview.status === 200 && Array.isArray(preview.json?.runs) && preview.json.runs.length === 3 && preview.json.runs.every((s) => new Date(s).getUTCHours() === 1), JSON.stringify(preview.json));
      const previewTz = await reqJson(base, cookie, 'POST', '/api/reminders/preview', { cron: '0 9 * * *', timeZone: 'America/New_York' });
      ok('cron preview 纽约时区为 13/14 UTC', previewTz.status === 200 && previewTz.json.runs.every((s) => [13, 14].includes(new Date(s).getUTCHours())));

      const snooze = await reqJson(base, cookie, 'POST', '/api/reminders/snooze', { title: 'Stretch', delayMinutes: 10 });
      ok('Snooze 创建 10 分钟后 once 提醒', snooze.status === 201 && snooze.json?.item?.kind === 'once' && Math.abs(snooze.json.item.dueAt - (Date.now() + 600000)) < 15000 && typeof snooze.json.item.nextFireAt === 'number' && snooze.json.item.enabled === true);
      const badSnooze = await reqJson(base, cookie, 'POST', '/api/reminders/snooze', { title: 'x', delayMinutes: 0 });
      ok('Snooze delayMinutes=0 400 field=delayMinutes', badSnooze.status === 400 && badSnooze.json?.field === 'delayMinutes');

      const sseCursor = initN.json.latestSeq;
      const sseHolder = openSseStream(
        `${base}/api/notifications/stream?lastSeq=${sseCursor}`,
        cookie,
        (frames) => frames.some((f) => f.event === 'message' && f.json?.type === 'upsert' && f.json.item?.source === 'reminder' && f.json.item?.title === 'API Due Reminder'),
        15000
      );
      await sleep(300);
      const dueAt = Date.now() + 2200;
      const createdDue = await reqJson(base, cookie, 'POST', '/api/reminders', {
        kind: 'once',
        title: 'API Due Reminder',
        note: 'Triggered by scheduler integration test.',
        dueAt,
        timeZone: 'UTC',
        sound: true,
      });
      ok('创建 2.2s 后到期的提醒 201', createdDue.status === 201 && typeof createdDue.json?.item?.nextFireAt === 'number');
      const dueId = createdDue.json?.item?.id;

      const cronRem = await reqJson(base, cookie, 'POST', '/api/reminders', {
        kind: 'cron',
        title: 'Daily Standup',
        cron: '30 9 * * 1-5',
        timeZone: 'Asia/Shanghai',
        enabled: true,
        sound: false,
      });
      ok('创建工作日 cron 提醒 201 且 nextFireAt 在未来', cronRem.status === 201 && cronRem.json?.item?.nextFireAt > Date.now());
      const cronId = cronRem.json?.item?.id;
      const cronNextBefore = cronRem.json?.item?.nextFireAt;

      const dueSseFrames = await sseHolder.done;
      const matchedUpsert = dueSseFrames.find((f) => f.event === 'message' && f.json?.type === 'upsert' && f.json.item?.title === 'API Due Reminder');
      ok('到点后 SSE 收到 reminder upsert', !!matchedUpsert && matchedUpsert.json.item.reminderId === dueId && matchedUpsert.json.item.source === 'reminder');

      let dueAfter = null;
      for (let i = 0; i < 40; i++) {
        const listR = await reqJson(base, cookie, 'GET', '/api/reminders');
        dueAfter = listR.json?.items?.find((r) => r.id === dueId) || null;
        if (dueAfter && dueAfter.enabled === false && dueAfter.completedAt) break;
        await sleep(300);
      }
      ok('once 触发后 enabled=false 且记 completedAt/lastFiredAt', !!dueAfter && dueAfter.enabled === false && typeof dueAfter.completedAt === 'number' && typeof dueAfter.lastFiredAt === 'number');
      ok('once 触发后 nextFireAt 清除', dueAfter && dueAfter.nextFireAt === undefined);

      const afterDueList = await reqJson(base, cookie, 'GET', '/api/notifications');
      const dueNotif = afterDueList.json?.items?.find((n) => n.reminderId === dueId);
      ok('到点通知已持久化且计入未读', !!dueNotif && afterDueList.json.unreadCount >= 1);

      const readOne = await reqJson(base, cookie, 'POST', `/api/notifications/${dueNotif.id}/read`);
      const readOneAgain = await reqJson(base, cookie, 'POST', `/api/notifications/${dueNotif.id}/read`);
      ok('单条标已读幂等 200', readOne.status === 200 && readOneAgain.status === 200);
      const afterReadOne = await reqJson(base, cookie, 'GET', '/api/notifications');
      ok('单条标已读后 readAt 存在且未读数减少', afterReadOne.json.items.find((n) => n.id === dueNotif.id)?.readAt > 0 && afterReadOne.json.unreadCount === afterDueList.json.unreadCount - 1);

      const batchRead = await reqJson(base, cookie, 'POST', '/api/notifications/read', { ids: [dueNotif.id, 'nonexistent_valid_id'] });
      const badBatch = await reqJson(base, cookie, 'POST', '/api/notifications/read', { ids: ['bad id with spaces'] });
      ok('批量标已读合法 200 / 非法 id 400 field=ids', batchRead.status === 200 && badBatch.status === 400 && badBatch.json?.field === 'ids');

      const readAll = await reqJson(base, cookie, 'POST', '/api/notifications/read-all');
      const afterReadAll = await reqJson(base, cookie, 'GET', '/api/notifications');
      ok('全部标已读后 unreadCount=0', readAll.status === 200 && afterReadAll.json.unreadCount === 0);

      const testFire1 = await reqJson(base, cookie, 'POST', `/api/reminders/${cronId}/test`);
      ok('/test 立即产生 source=test 通知且不改 nextFireAt', testFire1.status === 200 && testFire1.json?.item?.source === 'test');
      const cronAfterTest = await reqJson(base, cookie, 'GET', '/api/reminders');
      const cronFound = cronAfterTest.json.items.find((r) => r.id === cronId);
      ok('/test 后 cron nextFireAt 保持不变', cronFound?.nextFireAt === cronNextBefore);

      const dismiss1 = await reqJson(base, cookie, 'POST', `/api/notifications/${testFire1.json.item.id}/dismiss`);
      const dismiss2 = await reqJson(base, cookie, 'POST', `/api/notifications/${testFire1.json.item.id}/dismiss`);
      const afterDismiss = await reqJson(base, cookie, 'GET', '/api/notifications?unread=1');
      ok('dismiss 幂等且从 unread=1 列表排除', dismiss1.status === 200 && dismiss2.status === 200 && !afterDismiss.json.items.some((n) => n.id === testFire1.json.item.id));

      const beforeSeqFilter = await reqJson(base, cookie, 'GET', `/api/notifications?beforeSeq=${afterDueList.json.latestSeq}`);
      ok('beforeSeq 分页过滤生效', beforeSeqFilter.status === 200 && beforeSeqFilter.json.items.every((n) => n.seq < afterDueList.json.latestSeq));

      const patched = await reqJson(base, cookie, 'PATCH', `/api/reminders/${cronId}`, { title: 'Weekly Planning', cron: '0 10 * * 1' });
      ok('PATCH 更新 cron 提醒并保留 nextFireAt', patched.status === 200 && patched.json?.item?.title === 'Weekly Planning' && patched.json.item.cron === '0 10 * * 1' && patched.json.item.nextFireAt > Date.now());
      const patch404 = await reqJson(base, cookie, 'PATCH', '/api/reminders/missing_id_123', { title: 'x' });
      ok('PATCH 不存在提醒 404', patch404.status === 404);

      const beforeBurst = await reqJson(base, cookie, 'GET', '/api/notifications?limit=1');
      const oldSeq = beforeBurst.json.latestSeq;
      const tA = await reqJson(base, cookie, 'POST', `/api/reminders/${cronId}/test`);
      const tB = await reqJson(base, cookie, 'POST', `/api/reminders/${cronId}/test`);
      const replay = openSseStream(
        `${base}/api/notifications/stream?lastSeq=${oldSeq}`,
        cookie,
        (frames) => {
          const ids = frames.filter((f) => f.event === 'message' && f.json?.type === 'upsert').map((f) => f.json.item.id);
          return ids.includes(tA.json.item.id) && ids.includes(tB.json.item.id);
        },
        6000
      );
      const replayFrames = await replay.done;
      const replayIds = replayFrames.filter((f) => f.event === 'message' && f.json?.type === 'upsert').map((f) => f.json.item.id);
      ok('lastSeq 重连重放断线期间 upsert 事件', replayIds.includes(tA.json.item.id) && replayIds.includes(tB.json.item.id), `count=${replayIds.length}`);
      const msgIds = replayFrames.filter((f) => f.event === 'message' && f.id !== null).map((f) => f.id);
      ok('SSE 帧 id 严格递增', msgIds.every((id, i) => i === 0 || id > msgIds[i - 1]));

      const noLast = openSseStream(
        `${base}/api/notifications/stream`,
        cookie,
        (frames) => frames.some((f) => f.event === 'hello'),
        2000
      );
      const noLastFrames = await noLast.done;
      ok('不带 lastSeq 连接只发 hello 不重放历史 upsert', noLastFrames.some((f) => f.event === 'hello') && !noLastFrames.some((f) => f.event === 'message' && f.json?.type === 'upsert'));

      const lastZero = openSseStream(
        `${base}/api/notifications/stream?lastSeq=0`,
        cookie,
        (frames) => frames.some((f) => f.event === 'hello'),
        2000
      );
      const lastZeroFrames = await lastZero.done;
      ok('lastSeq=0 连接不重放历史 upsert', lastZeroFrames.some((f) => f.event === 'hello') && !lastZeroFrames.some((f) => f.event === 'message' && f.json?.type === 'upsert'));

      const del1 = await reqJson(base, cookie, 'DELETE', `/api/reminders/${cronId}`);
      const del2 = await reqJson(base, cookie, 'DELETE', `/api/reminders/${cronId}`);
      const afterDel = await reqJson(base, cookie, 'GET', '/api/reminders');
      ok('DELETE 提醒幂等 200 且列表移除', del1.status === 200 && del1.json?.ok === true && del2.status === 200 && !afterDel.json.items.some((r) => r.id === cronId));

      const nFile = path.join(tc.dir, 'notifications.json');
      if (process.platform !== 'win32') {
        const mode = fs.existsSync(nFile) ? fs.statSync(nFile).mode & 0o777 : -1;
        ok('notifications.json 权限 0600', mode === 0o600, `mode=${mode.toString(8)}`);
      }
    } finally {
      await stopServer(mainChild, PORT_MAIN);
    }

    // 3. basePath=/tkp 子路径测试
    const tcBase = createTestConfig({
      system: {
        server: { port: PORT_BASE, host: '127.0.0.1', basePath: '/tkp' },
        auth: { password: DEFAULT_PASSWORD, username: '', jwtSecret: DEFAULT_JWT_SECRET },
      },
      apps: {
        printer: { enabled: false },
        terminal: { enabled: false },
        certs: { enabled: false },
        notifications: {
          sources: { monitor: { enabled: false }, certs: { enabled: false }, reminders: { enabled: true } },
        },
      },
    });
    cleanups.push(tcBase.cleanup);
    const baseChild = spawnServer(tcBase.dir, PORT_BASE, '/tkp');
    try {
      ok('basePath=/tkp 服务启动', await waitHealth(PORT_BASE, '/tkp'));
      const bRoot = `http://127.0.0.1:${PORT_BASE}/tkp`;
      const bCookie = await login(PORT_BASE, '/tkp');
      const noPrefix = await reqJson(`http://127.0.0.1:${PORT_BASE}`, '', 'GET', '/api/notifications');
      ok('basePath 下不带 /tkp 访问 /api/notifications 返回 404', noPrefix.status === 404, `status=${noPrefix.status}`);
      const bInit = await reqJson(bRoot, bCookie, 'GET', '/api/notifications');
      ok('basePath 下 GET /api/notifications 200', bInit.status === 200 && Array.isArray(bInit.json.items));
      const bRem = await reqJson(bRoot, bCookie, 'POST', '/api/reminders', { kind: 'once', title: 'BasePath Reminder', dueAt: Date.now() + 60_000, timeZone: 'UTC' });
      ok('basePath 下 POST /api/reminders 201', bRem.status === 201 && bRem.json?.item?.title === 'BasePath Reminder');
      await reqJson(bRoot, bCookie, 'PATCH', `/api/reminders/${bRem.json.item.id}`, { title: 'BasePath /test' });
      const bSseHolder = openSseStream(
        `${bRoot}/api/notifications/stream?lastSeq=0`,
        bCookie,
        (frames) => frames.some((f) => f.json?.type === 'upsert' && f.json.item?.title === 'BasePath /test' && f.json.item?.source === 'test'),
        8000
      );
      await sleep(250);
      const bTest = await reqJson(bRoot, bCookie, 'POST', `/api/reminders/${bRem.json.item.id}/test`);
      const bSseFrames = await bSseHolder.done;
      ok('basePath 下 SSE 收到测试通知 upsert', bTest.status === 200 && bSseFrames.some((f) => f.json?.type === 'upsert' && f.json.item?.title === 'BasePath /test' && f.json.item?.source === 'test'));
    } finally {
      await stopServer(baseChild, PORT_BASE);
    }
  } catch (e) {
    failed++;
    console.error('FATAL 测试异常:', (e && e.stack) || e);
  } finally {
    for (const c of children) {
      if (c.exitCode === null) {
        c.__stopping = true;
        try {
          if (process.platform === 'win32') spawn('taskkill', ['/PID', String(c.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
          else c.kill('SIGKILL');
        } catch { /* ignore */ }
      }
    }
    await sleep(300);
    for (const fn of cleanups.reverse()) {
      try { fn(); } catch { /* ignore */ }
    }
  }

  console.log(`\nSummary: ${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
}

main();
