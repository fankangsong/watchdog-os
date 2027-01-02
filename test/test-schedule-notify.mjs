#!/usr/bin/env node
/* Schedule 定时任务执行通知纯逻辑 + spool 扫描回归（隔离 WATCHDOG_HOME，无需 crontab/网络）：
 *   node --import tsx test/test-schedule-notify.mjs */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createTestConfig } = require('./helpers/test-config.js');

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

const configUrl = pathToFileURL(path.join(ROOT, 'server', 'config.ts')).href;
const storeUrl = pathToFileURL(path.join(ROOT, 'server', 'lib', 'notificationStore.ts')).href;
const notifyUrl = pathToFileURL(path.join(ROOT, 'server', 'lib', 'scheduleNotify.ts')).href;
const { cfg } = await import(configUrl);
const store = await import(storeUrl);
const sched = await import(notifyUrl);

function writeRun(taskId, taskName, exitCode, output, started = 1700000000, ended = 1700000005) {
  fs.mkdirSync(sched.SCHEDULE_SPOOL_DIR, { recursive: true });
  const stem = path.join(sched.SCHEDULE_SPOOL_DIR, `${taskId}.123.${Date.now()}${Math.random().toString(36).slice(2, 6)}`);
  fs.writeFileSync(`${stem}.out`, output, 'utf8');
  fs.writeFileSync(`${stem}.ready`, `${taskId}\n${taskName}\n${exitCode}\n${started}\n${ended}\n`, 'utf8');
  return stem;
}

await check('hook script: ensureScheduleHook 写入可执行 hook 与 spool 目录', async () => {
  await sched.ensureScheduleHook();
  const script = fs.readFileSync(sched.SCHEDULE_HOOK_PATH, 'utf8');
  assert.ok(script.startsWith('#!/bin/sh'));
  assert.ok(script.includes('/bin/sh -c "$cmd"'));
  assert.ok(script.includes('$stem.ready'));
  assert.equal(fs.existsSync(sched.SCHEDULE_SPOOL_DIR), true);
  if (process.platform !== 'win32') {
    assert.equal(fs.statSync(sched.SCHEDULE_HOOK_PATH).mode & 0o777, 0o700);
    assert.equal(fs.statSync(sched.SCHEDULE_SPOOL_DIR).mode & 0o777, 0o700);
  }
});

await check('notification content: 成功/失败标题、级别、执行记录与输出尾部', () => {
  const okInput = sched.buildScheduleRunNotification({
    taskId: 'cron_x',
    taskName: 'Nightly Backup',
    exitCode: 0,
    startedAt: 1700000000_000,
    endedAt: 1700000005_000,
    output: 'backup complete\n',
  });
  assert.equal(okInput.source, 'schedule');
  assert.equal(okInput.level, 'success');
  assert.equal(okInput.title, 'Schedule Task Succeeded: Nightly Backup');
  assert.ok(okInput.body.includes('Result: Succeeded'));
  assert.ok(okInput.body.includes('Exit Code: 0'));
  assert.ok(okInput.body.includes('Duration: 5.0s'));
  assert.ok(okInput.body.includes('backup complete'));

  const failInput = sched.buildScheduleRunNotification({
    taskId: 'cron_x',
    taskName: 'Nightly Backup',
    exitCode: 2,
    startedAt: 1700000000_000,
    endedAt: 1700000001_500,
    output: 'disk full\n',
  });
  assert.equal(failInput.level, 'warning');
  assert.equal(failInput.title, 'Schedule Task Failed: Nightly Backup');
  assert.ok(failInput.body.includes('Result: Failed'));
  assert.ok(failInput.body.includes('Exit Code: 2'));
  assert.ok(failInput.body.includes('Duration: 1.5s'));
  assert.ok(failInput.body.length <= 4000);
});

await check('spool 扫描：成功/失败均生成通知、只消费一次、清理 ready/out 文件', async () => {
  const stem1 = writeRun('cron_ok', 'Backup OK', 0, 'first run output\n');
  const n1 = await sched.scanScheduleSpool();
  assert.equal(n1, 1);
  assert.equal(fs.existsSync(`${stem1}.ready`), false);
  assert.equal(fs.existsSync(`${stem1}.out`), false);

  const stem2 = writeRun('cron_bad', 'Backup Bad', 3, 'boom stderr\n');
  const n2 = await sched.scanScheduleSpool();
  assert.equal(n2, 1);
  assert.equal(fs.existsSync(`${stem2}.ready`), false);

  const { items } = await store.listNotifications({ limit: 20 });
  const okItem = items.find((n) => n.title === 'Schedule Task Succeeded: Backup OK');
  const badItem = items.find((n) => n.title === 'Schedule Task Failed: Backup Bad');
  assert.ok(okItem && badItem);
  assert.equal(okItem.source, 'schedule');
  assert.equal(okItem.level, 'success');
  assert.ok(okItem.body.includes('first run output'));
  assert.equal(badItem.level, 'warning');
  assert.ok(badItem.body.includes('Exit Code: 3'));
  assert.ok(badItem.body.includes('boom stderr'));

  // 再扫一次不重复、不新增
  assert.equal(await sched.scanScheduleSpool(), 0);
  const after = await store.listNotifications({ limit: 20 });
  assert.equal(after.items.length, items.length);
});

await check('spool 扫描：大输出只取尾部且通知正文不超过上限', async () => {
  const big = 'A'.repeat(3000) + 'TAIL_MARKER\n';
  writeRun('cron_big', 'Large Output', 0, big);
  assert.equal(await sched.scanScheduleSpool(), 1);
  const { items } = await store.listNotifications({ limit: 20 });
  const item = items.find((n) => n.title === 'Schedule Task Succeeded: Large Output');
  assert.ok(item);
  assert.ok(item.body.length <= 4000);
  assert.ok(item.body.includes('TAIL_MARKER'));
  assert.ok(!item.body.includes('A'.repeat(2000)));
});

await check('全局通知关闭时不生成任务通知但仍消费 spool 文件', async () => {
  const prev = cfg.notifications.enabled;
  cfg.notifications.enabled = false;
  try {
    const stem = writeRun('cron_muted', 'Muted Task', 0, 'muted output\n');
    const before = (await store.listNotifications({ limit: 100 })).items.length;
    assert.equal(await sched.scanScheduleSpool(), 1);
    const after = await store.listNotifications({ limit: 100 });
    assert.equal(after.items.length, before);
    assert.equal(fs.existsSync(`${stem}.ready`), false);
    assert.equal(fs.existsSync(`${stem}.out`), false);
  } finally {
    cfg.notifications.enabled = prev;
  }
});

await check('Schedule Task 来源关闭时不生成通知但仍消费 spool 文件', async () => {
  const prev = cfg.notifications.sources.schedule.enabled;
  cfg.notifications.sources.schedule.enabled = false;
  try {
    const stem = writeRun('cron_src_off', 'Source Off Task', 0, 'ignored output\n');
    const before = (await store.listNotifications({ limit: 100 })).items.length;
    assert.equal(await sched.scanScheduleSpool(), 1);
    const after = await store.listNotifications({ limit: 100 });
    assert.equal(after.items.length, before);
    assert.equal(fs.existsSync(`${stem}.ready`), false);
  } finally {
    cfg.notifications.sources.schedule.enabled = prev;
  }
});

tc.cleanup();
console.log(`\nschedule notify tests: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
