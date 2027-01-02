#!/usr/bin/env node
/* 通知与提醒持久化存储回归（隔离 WATCHDOG_HOME，验证跨进程重启 seq 延续、原子写与权限）。
 * 运行：node --import tsx test/test-notification-store.mjs */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createTestConfig, serverEnv } = require('./helpers/test-config.js');

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const tc = createTestConfig();
process.env.WATCHDOG_HOME = tc.dir;
process.env.WATCHDOG_ENV_FILE = path.join(tc.dir, '__no_env__');
process.env.HOST = '';
process.env.PORT = '';
process.env.BASE_PATH = '';

let passed = 0;
let failed = 0;
async function check(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`PASS ${name}`);
  } catch (e) {
    failed++;
    console.error(`FAIL ${name}: ${e && e.stack ? e.stack : e}`);
  }
}

// 必须在动态 import store 之前完成 WATCHDOG_HOME 设置
const store = await import(pathToFileURL(path.join(ROOT, 'server', 'lib', 'notificationStore.ts')).href);
const { cfg } = await import(pathToFileURL(path.join(ROOT, 'server', 'config.ts')).href);
const { NotificationFieldError } = await import(
  pathToFileURL(path.join(ROOT, 'server', 'lib', 'notificationTypes.ts')).href
);

function runChild(script) {
  const r = spawnSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', script], {
    cwd: ROOT,
    env: serverEnv(tc),
    encoding: 'utf8',
    timeout: 20_000,
  });
  if (r.status !== 0) {
    throw new Error(`child exited ${r.status}: ${r.stderr}\n${r.stdout}`);
  }
  return r.stdout.trim();
}

await check('store: 提醒 CRUD 与 nextFireAt 计算，落盘文件可解析', async () => {
  const dueAt = Date.now() + 60_000;
  const input = store.validateReminderCreateInput({
    kind: 'once',
    title: '  Drink water  ',
    note: 'One glass',
    dueAt,
    timeZone: 'Asia/Shanghai',
  });
  assert.equal(input.title, 'Drink water');
  const created = await store.createReminderRecord(input);
  assert.ok(created.id.startsWith('rem_'));
  assert.equal(created.nextFireAt, dueAt);
  assert.equal(created.enabled, true);

  const cronRem = await store.createReminderRecord(
    store.validateReminderCreateInput({
      kind: 'cron',
      title: 'Daily standup',
      cron: '0 9 * * 1-5',
      timeZone: 'Asia/Shanghai',
    })
  );
  assert.ok(typeof cronRem.nextFireAt === 'number');

  const updated = await store.updateReminderRecord(created.id, { title: 'Hydrate', enabled: false });
  assert.equal(updated.title, 'Hydrate');
  assert.equal(updated.enabled, false);
  assert.equal(updated.nextFireAt, undefined);

  const list = await store.listReminders();
  assert.equal(list.length, 2);
  assert.equal(await store.getReminderById('rem_missing'), null);
  assert.equal(await store.updateReminderRecord('rem_missing', { title: 'x' }), null);

  assert.equal(await store.deleteReminderRecord(created.id), true);
  assert.equal(await store.deleteReminderRecord(created.id), false); // 幂等
  await store.deleteReminderRecord(cronRem.id);
  assert.deepEqual(await store.listReminders(), []);

  const raw = JSON.parse(fs.readFileSync(path.join(tc.dir, 'notifications.json'), 'utf8'));
  assert.equal(raw.version, 1);
  assert.ok(Array.isArray(raw.reminders) && raw.reminders.length === 0);
});

await check('store: 非法提醒字段抛 NotificationFieldError 且带 field', async () => {
  const cases = [
    [{ kind: 'cron', title: 't', cron: '61 * * * *', timeZone: 'UTC' }, 'cron'],
    [{ kind: 'cron', title: 't', cron: '@reboot', timeZone: 'UTC' }, 'cron'],
    [{ kind: 'cron', title: 't', cron: '* * * * *', timeZone: 'Mars/Phobos' }, 'timeZone'],
    [{ kind: 'once', title: 't', dueAt: Date.now() - 1000, timeZone: 'UTC' }, 'dueAt'],
    [{ kind: 'once', title: '   ', dueAt: Date.now() + 5000, timeZone: 'UTC' }, 'title'],
    [{ kind: 'once', title: 'ok', dueAt: Date.now() + 5000, timeZone: 'Bad/Zone' }, 'timeZone'],
  ];
  for (const [payload, field] of cases) {
    let err = null;
    try {
      store.validateReminderCreateInput(payload);
    } catch (e) {
      err = e;
    }
    assert.ok(err instanceof NotificationFieldError, `expected NotificationFieldError for ${field}`);
    assert.equal(err.field, field);
  }
  assert.ok((await store.listReminders()).length === 0, 'invalid payloads must not be persisted');
});

await check('store: 通知已读 / dismiss 幂等与 unreadCount，SSE 订阅事件顺序一致', async () => {
  const events = [];
  const unsub = store.subscribeNotificationStream((ev) => events.push(ev));
  try {
    const a = await store.createNotification({ source: 'monitor', level: 'warning', title: 'CPU High', body: '95%', dedupeKey: 'monitor:cpu' });
    const b = await store.createNotification({ source: 'certs', level: 'critical', title: 'Cert Expired', body: '0 days', dedupeKey: 'cert:a' });
    assert.ok(b.seq > a.seq);
    let page = await store.listNotifications();
    assert.equal(page.unreadCount, 2);

    const r1 = await store.markNotificationsRead([a.id]);
    assert.deepEqual(r1.ids, [a.id]);
    assert.equal(r1.unreadCount, 1);
    const r2 = await store.markNotificationsRead([a.id]);
    assert.deepEqual(r2.ids, []); // 已读幂等：不重复分配 seq / 广播
    assert.equal(r2.unreadCount, 1);

    const d1 = await store.dismissNotifications([b.id]);
    assert.deepEqual(d1.ids, [b.id]);
    assert.equal(d1.unreadCount, 0);
    const d2 = await store.dismissNotifications([b.id]);
    assert.deepEqual(d2.ids, []);
    const d3 = await store.dismissNotifications(['nonexistent']);
    assert.deepEqual(d3.ids, []);

    page = await store.listNotifications({ unreadOnly: true });
    assert.equal(page.items.length, 0);
    assert.equal(page.unreadCount, 0);

    // 验证事件类型序列：upsert, upsert, read（无第二次 read）, dismiss
    const types = events.map((e) => e.envelope.type);
    assert.deepEqual(types, ['upsert', 'upsert', 'read', 'dismiss']);
  } finally {
    unsub();
  }
});

await check('store: 历史保留截断优先保留未读项，超 retentionDays 的已读项被清理', async () => {
  await store.dismissNotifications([]);
  await store.markNotificationsRead('all');
  const origLimit = cfg.notifications.historyLimit;
  const origDays = cfg.notifications.retentionDays;
  try {
    cfg.notifications.historyLimit = 50; // 允许的最小值
    cfg.notifications.retentionDays = 30;
    // 先造 45 条已读历史
    for (let i = 0; i < 45; i++) {
      await store.createNotification({ source: 'system', level: 'info', title: `Old ${i}`, body: '' });
    }
    await store.markNotificationsRead('all');
    // 再造 10 条未读：总数 55 > 50，截断后 10 条未读必须全部保留，已读只剩 40 条
    for (let i = 0; i < 10; i++) {
      await store.createNotification({ source: 'monitor', level: 'warning', title: `Unread ${i}`, body: '' });
    }
    const page = await store.listNotifications({ limit: 100 });
    assert.equal(page.items.length, 50);
    assert.equal(page.unreadCount, 10);

    // retentionDays 清理：直接改磁盘上一个 60 天前的已读项，重启子进程加载应被清理
    await store.markNotificationsRead('all');
    const file = path.join(tc.dir, 'notifications.json');
    const disk = JSON.parse(fs.readFileSync(file, 'utf8'));
    disk.notifications[0].createdAt = Date.now() - 60 * 86_400_000;
    fs.writeFileSync(file, JSON.stringify(disk), 'utf8');
    runChild(`
      const s = await import('./server/lib/notificationStore.ts');
      const p = await s.listNotifications({ limit: 200 });
      if (p.items.length !== 49) throw new Error('expected 49 after retention cleanup, got ' + p.items.length);
      console.log('retention-ok');
    `);
  } finally {
    cfg.notifications.historyLimit = origLimit;
    cfg.notifications.retentionDays = origDays;
  }
});

await check('store: 跨进程重启后 nextSeq 不归零、SSE ring buffer 缺口判定正确', () => {
  const out = runChild(`
    const s = await import('./server/lib/notificationStore.ts');
    const before = await s.listNotifications({ limit: 1 });
    const prevMaxSeq = before.latestSeq;
    // 新进程事件缓冲为空：lastSeq 等于 prevMaxSeq（无未读缺口）时 complete=true
    const st0 = await s.getStreamStatus(prevMaxSeq);
    if (!st0.complete || st0.latestSeq !== prevMaxSeq) throw new Error('unexpected empty buffer status: ' + JSON.stringify(st0));
    const n1 = await s.createNotification({ source: 'system', level: 'info', title: 'After restart 1', body: '' });
    const n2 = await s.createNotification({ source: 'system', level: 'info', title: 'After restart 2', body: '' });
    if (n1.seq <= prevMaxSeq || n2.seq <= n1.seq) throw new Error('seq did not advance: prev=' + prevMaxSeq + ' n1=' + n1.seq + ' n2=' + n2.seq);
    const st1 = await s.getStreamStatus(n1.seq);
    if (!st1.complete || st1.events.length !== 1 || st1.events[0].seq !== n2.seq) throw new Error('stream status mismatch: ' + JSON.stringify(st1));
    const stMissing = await s.getStreamStatus(undefined);
    if (stMissing.complete) throw new Error('missing lastSeq must not be complete');
    console.log(JSON.stringify({ prevMaxSeq, n2Seq: n2.seq }));
  `);
  const parsed = JSON.parse(out.split('\n').pop());
  assert.ok(parsed.n2Seq > parsed.prevMaxSeq);
});

await check('store: applyReminderBatch 并发写入原子落盘且文件不损坏', async () => {
  const now = Date.now();
  const created = await Promise.all(
    Array.from({ length: 10 }, (_, i) =>
      store.createReminderRecord(
        store.validateReminderCreateInput({
          kind: 'once',
          title: `Batch ${i}`,
          dueAt: now + 60_000,
          timeZone: 'UTC',
        })
      )
    )
  );
  const concurrent = [];
  for (let i = 0; i < 10; i++) {
    const target = { ...created[i], enabled: false, completedAt: Date.now(), lastFiredAt: Date.now(), updatedAt: Date.now() };
    delete target.nextFireAt;
    concurrent.push(
      store.applyReminderBatch([target], [
        { source: 'reminder', level: 'info', title: target.title, body: 'batch', reminderId: target.id, dedupeKey: `batch:${target.id}` },
      ])
    );
    concurrent.push(store.createNotification({ source: 'test', level: 'info', title: `Side ${i}`, body: '' }));
  }
  await Promise.all(concurrent);
  const disk = JSON.parse(fs.readFileSync(path.join(tc.dir, 'notifications.json'), 'utf8'));
  assert.equal(disk.reminders.length, 10);
  assert.ok(disk.reminders.every((r) => r.enabled === false && r.completedAt != null));
  const seqs = disk.notifications.map((n) => n.seq);
  assert.equal(new Set(seqs).size, seqs.length, 'notification seq must be unique');
  for (const r of created) await store.deleteReminderRecord(r.id);
});

await check('store: notifications.json 与所在目录权限 0600 / 0700（非 Windows）', () => {
  const file = path.join(tc.dir, 'notifications.json');
  assert.ok(fs.existsSync(file));
  if (process.platform !== 'win32') {
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    assert.equal(fs.statSync(tc.dir).mode & 0o777, 0o700);
  }
});

await check('store: 损坏 JSON 自动改名 .corrupt-* 备份并从空恢复', () => {
  const file = path.join(tc.dir, 'notifications.json');
  fs.writeFileSync(file, '{ broken json !!!', 'utf8');
  const out = runChild(`
    const s = await import('./server/lib/notificationStore.ts');
    const p = await s.listNotifications();
    if (p.items.length !== 0 || p.latestSeq !== 0) throw new Error('expected empty recovery: ' + JSON.stringify(p));
    const r = await s.createReminderRecord(s.validateReminderCreateInput({ kind: 'once', title: 'After corrupt', dueAt: Date.now() + 60000, timeZone: 'UTC' }));
    if (!r.id) throw new Error('could not write after recovery');
    console.log('corrupt-ok');
  `);
  assert.ok(out.includes('corrupt-ok'));
  const files = fs.readdirSync(tc.dir);
  assert.ok(files.some((f) => f.startsWith('notifications.json.corrupt-')), 'corrupt backup file must exist');
});

tc.cleanup();
console.log(`\nSummary: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
