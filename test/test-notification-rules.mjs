#!/usr/bin/env node
/* 通知规则引擎、cron 时区计算与提醒调度纯逻辑回归（零第三方依赖，通过 tsx 加载 TS）。
 * 运行：node --import tsx test/test-notification-rules.mjs */
import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createTestConfig } = require('./helpers/test-config.js');

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
// 规则引擎顶层 import 了 config/store，必须先设置隔离的 WATCHDOG_HOME
const tc = createTestConfig();
process.env.WATCHDOG_HOME = tc.dir;
process.env.WATCHDOG_ENV_FILE = path.join(tc.dir, '__no_env__');
process.env.HOST = '';
process.env.PORT = '';
process.env.BASE_PATH = '';

let passed = 0;
let failed = 0;
const asyncChecks = [];
function check(name, fn) {
  if (fn.constructor.name === 'AsyncFunction') {
    asyncChecks.push([name, fn]);
    return;
  }
  try {
    fn();
    passed++;
    console.log(`PASS ${name}`);
  } catch (e) {
    failed++;
    console.error(`FAIL ${name}: ${e && e.stack ? e.stack : e}`);
  }
}

const cron = await import(pathToFileURL(path.join(ROOT, 'server', 'lib', 'reminderSchedule.ts')).href);
const scheduler = await import(pathToFileURL(path.join(ROOT, 'server', 'lib', 'notificationScheduler.ts')).href);
const rulesMod = await import(pathToFileURL(path.join(ROOT, 'server', 'lib', 'notificationRules.ts')).href);
const { defaultRawConfig } = await import(pathToFileURL(path.join(ROOT, 'server', 'config.ts')).href);

function baseConfig() {
  return structuredClone(defaultRawConfig().apps.notifications);
}

function onceReminder(overrides = {}) {
  return {
    id: 'rem_once',
    title: 'Stand up',
    kind: 'once',
    dueAt: 1_000_000,
    nextFireAt: 1_000_000,
    timeZone: 'UTC',
    enabled: true,
    sound: true,
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  };
}

/* ---------------- cron 时区与 DST ---------------- */

check('cron: Asia/Shanghai 每天 09:30 换算为 UTC 01:30', () => {
  const from = Date.UTC(2026, 0, 10, 0, 0, 0);
  const next = cron.nextCronOccurrence('30 9 * * *', 'Asia/Shanghai', from);
  assert.equal(next, Date.UTC(2026, 0, 10, 1, 30, 0));
});

check('cron: America/New_York 夏令时切换前后偏移自动从 -5 变为 -4', () => {
  // 2026-03-08 是纽约春季 DST 切换日（02:00 跳到 03:00）
  const fromBefore = Date.UTC(2026, 2, 7, 12, 0, 0); // 纽约 3/7 07:00 EST
  const runs = cron.nextCronOccurrences('0 9 * * *', 'America/New_York', fromBefore, 3);
  assert.equal(runs.length, 3);
  // 3/7 09:00 EST = 14:00 UTC；3/8 09:00 EDT = 13:00 UTC；3/9 09:00 EDT = 13:00 UTC
  assert.deepEqual(runs, [
    Date.UTC(2026, 2, 7, 14, 0, 0),
    Date.UTC(2026, 2, 8, 13, 0, 0),
    Date.UTC(2026, 2, 9, 13, 0, 0),
  ]);
  for (let i = 1; i < runs.length; i++) assert.ok(runs[i] > runs[i - 1]);
});

check('cron: 春季跳变不存在的 02:30 按 Vixie cron 语义跳过当日、次日准时且不卡死', () => {
  // 纽约 2026-03-08 02:30 不存在
  const from = Date.UTC(2026, 2, 8, 5, 0, 0); // 3/8 00:00 EST
  const next = cron.nextCronOccurrence('30 2 * * *', 'America/New_York', from);
  assert.ok(typeof next === 'number' && next > from);
  // 次日 3/9 02:30 EDT = 06:30 UTC
  assert.equal(next, Date.UTC(2026, 2, 9, 6, 30, 0));
});

check('cron: 半小时偏移时区 Asia/Kolkata (UTC+5:30) 每天 09:00 不丢触发', () => {
  const from = Date.UTC(2026, 0, 10, 0, 0, 0);
  const runs = cron.nextCronOccurrences('0 9 * * *', 'Asia/Kolkata', from, 2);
  assert.deepEqual(runs, [
    Date.UTC(2026, 0, 10, 3, 30, 0), // 09:00 IST
    Date.UTC(2026, 0, 11, 3, 30, 0),
  ]);
});

check('cron: 每周一与每月 1 号（Vixie DOM/DOW 语义）与严格大于 fromMs', () => {
  const from = Date.UTC(2026, 0, 5, 9, 0, 0); // 2026-01-05 周一 09:00 UTC
  const nextWeekly = cron.nextCronOccurrence('0 9 * * MON', 'UTC', from);
  assert.equal(nextWeekly, Date.UTC(2026, 0, 12, 9, 0, 0));
  const nextMonthly = cron.nextCronOccurrence('0 9 1 * *', 'UTC', from);
  assert.equal(nextMonthly, Date.UTC(2026, 1, 1, 9, 0, 0));
  assert.equal(cron.nextCronOccurrence('@reboot', 'UTC', from), null);
  assert.equal(cron.nextCronOccurrence('bad expr', 'UTC', from), null);
  assert.equal(cron.nextCronOccurrence('0 9 * * *', 'Invalid/Zone', from), null);
});

/* ---------------- 提醒调度纯计划函数 ---------------- */

check('scheduler: 正常准点触发 once 后禁用并写 completedAt，且不标 missed', () => {
  const now = 1_000_010_000;
  const plan = scheduler.planReminderTick([onceReminder({ nextFireAt: now - 5000 })], now, 10);
  assert.equal(plan.firedCount, 1);
  assert.equal(plan.notifications.length, 1);
  assert.equal(plan.notifications[0].missed, undefined);
  assert.equal(plan.notifications[0].source, 'reminder');
  const upd = plan.updates[0];
  assert.equal(upd.enabled, false);
  assert.equal(upd.nextFireAt, undefined);
  assert.equal(upd.completedAt, now);
  // 已触发过的再次 tick 不重复触发
  const again = scheduler.planReminderTick(plan.updates, now + 1000, 10);
  assert.equal(again.firedCount, 0);
});

check('scheduler: cron 准点触发从原触发点推进防漂移；补触发标记 missed=true', () => {
  const base = Date.UTC(2026, 0, 1, 0, 0, 0);
  const cronRem = {
    id: 'rem_cron',
    title: 'Daily check',
    kind: 'cron',
    cron: '0 * * * *',
    nextFireAt: base,
    timeZone: 'UTC',
    enabled: true,
    sound: false,
    createdAt: base - 1000,
    updatedAt: base - 1000,
  };
  const p1 = scheduler.planReminderTick([cronRem], base + 12_000, 10);
  assert.equal(p1.firedCount, 1);
  assert.equal(p1.notifications[0].missed, undefined);
  assert.equal(p1.notifications[0].silent, true);
  assert.equal(p1.updates[0].nextFireAt, base + 3_600_000); // 从原 00:00 推到 01:00，而非 now+1h
  assert.equal(p1.updates[0].enabled, true);

  // 宽限内延迟 2 分钟：补触发一次，标 missed=true
  const p2 = scheduler.planReminderTick([cronRem], base + 2 * 60_000, 10);
  assert.equal(p2.firedCount, 1);
  assert.equal(p2.notifications[0].missed, true);
  assert.equal(p2.notifications[0].dedupeKey, `reminder:rem_cron:${base}`);
});

check('scheduler: 超出宽限期不补通知，once 标完成、cron 推进到未来', () => {
  const now = Date.now();
  const past = now - 3 * 3_600_000; // 3 小时前，宽限 10 分钟已过
  const plan = scheduler.planReminderTick(
    [
      onceReminder({ id: 'o1', nextFireAt: past, dueAt: past }),
      {
        id: 'c1',
        title: 'Hourly',
        kind: 'cron',
        cron: '0 * * * *',
        nextFireAt: past,
        timeZone: 'UTC',
        enabled: true,
        sound: true,
        createdAt: past - 1000,
        updatedAt: past - 1000,
      },
    ],
    now,
    10
  );
  assert.equal(plan.firedCount, 0);
  assert.equal(plan.notifications.length, 0);
  assert.equal(plan.updates.length, 2);
  const uo = plan.updates.find((u) => u.id === 'o1');
  assert.equal(uo.enabled, false);
  assert.ok(typeof uo.completedAt === 'number');
  const uc = plan.updates.find((u) => u.id === 'c1');
  assert.equal(uc.enabled, true);
  assert.ok(uc.nextFireAt > now);
});

check('scheduler: missedGraceMinutes=0 时正常轮询秒级延迟仍触发，不当作过期丢弃', () => {
  const now = 1_700_000_000_000;
  const plan = scheduler.planReminderTick([onceReminder({ nextFireAt: now - 5000 })], now, 0);
  assert.equal(plan.firedCount, 1);
  assert.equal(plan.notifications[0].missed, undefined);
});

check('scheduler: nextSchedulerDelayMs 取最早 nextFireAt 并夹在合理范围', () => {
  const now = 10_000_000;
  assert.equal(scheduler.nextSchedulerDelayMs([], now, 5000), 5000);
  assert.equal(
    scheduler.nextSchedulerDelayMs([onceReminder({ nextFireAt: now + 1200 }), onceReminder({ nextFireAt: now + 99999 })], now, 5000),
    1200
  );
  assert.equal(scheduler.nextSchedulerDelayMs([onceReminder({ nextFireAt: now - 100 })], now, 5000), 250);
});

/* ---------------- 规则引擎：监控指标 ---------------- */

function snap(cpu, mem, t, disks = []) {
  return { cpuUsage: cpu, memUsagePct: mem, collectedAt: t, disks };
}

check('rules: 监控首次采样只建基线，连续 N 次超阈值才告警，同采样时间不重复计数', () => {
  const engine = new rulesMod.NotificationRuleEngine();
  const cfg = baseConfig();
  cfg.sources.monitor.consecutiveSamples = 3;
  cfg.sources.monitor.cpuPct = 90;
  const t0 = 1_000_000;
  // 首次采样即 99%，也不发通知
  assert.deepEqual(engine.evaluate(snap(99, 10, t0), null, cfg, t0), []);
  // 第二次评估：计数 1
  assert.deepEqual(engine.evaluate(snap(95, 10, t0 + 2000), null, cfg, t0 + 2000), []);
  // 同一 collectedAt 再调用 5 次也不增加连续计数
  assert.deepEqual(engine.evaluate(snap(99, 10, t0 + 2000), null, cfg, t0 + 2100), []);
  assert.deepEqual(engine.evaluate(snap(99, 10, t0 + 2000), null, cfg, t0 + 2200), []);
  // 第 2 次新采样：计数 2，仍未达 3
  assert.deepEqual(engine.evaluate(snap(95, 10, t0 + 4000), null, cfg, t0 + 4000), []);
  // 第 3 次新采样：达到 3，发出 warning（94 < 95 阈值升级线）
  const third = engine.evaluate(snap(94, 10, t0 + 6000), null, cfg, t0 + 6000);
  assert.equal(third.length, 1);
  assert.equal(third[0].source, 'monitor');
  assert.equal(third[0].level, 'warning');
  assert.equal(third[0].dedupeKey, 'monitor:cpu');
  assert.deepEqual(third[0].action, { kind: 'open-app', appId: 'srv-monitor.app' });
});

check('rules: 异常持续期间不刷屏，warning→critical 升级立即发，冷却与恢复滞回正确', () => {
  const engine = new rulesMod.NotificationRuleEngine();
  const cfg = baseConfig();
  cfg.sources.monitor.consecutiveSamples = 2;
  cfg.sources.monitor.cpuPct = 90;
  cfg.sources.monitor.cooldownMinutes = 30;
  cfg.sources.monitor.recovery = true;
  let t = 10_000_000;
  engine.evaluate(snap(50, 50, t), null, cfg, t);
  // 连续 2 次 92% -> warning
  engine.evaluate(snap(92, 50, (t += 2000)), null, cfg, t);
  const warn = engine.evaluate(snap(92, 50, (t += 2000)), null, cfg, t);
  assert.equal(warn.length, 1);
  assert.equal(warn[0].level, 'warning');
  // 持续 93% 不发新通知
  assert.deepEqual(engine.evaluate(snap(93, 50, (t += 2000)), null, cfg, t), []);
  // 升到 97% critical：立即升级补发，不受冷却限制
  const crit = engine.evaluate(snap(97, 50, (t += 2000)), null, cfg, t);
  assert.equal(crit.length, 1);
  assert.equal(crit[0].level, 'critical');
  // 回落到 88%（在阈值-5%=85% 之上，滞回区）：仍算异常，不发恢复
  assert.deepEqual(engine.evaluate(snap(88, 50, (t += 2000)), null, cfg, t), []);
  // 回落到 80%（低于 85%）：发 success 恢复通知
  const rec = engine.evaluate(snap(80, 50, (t += 2000)), null, cfg, t);
  assert.equal(rec.length, 1);
  assert.equal(rec[0].level, 'success');
  // 恢复后立刻又冲到 99%（仍在 30 分钟冷却期内）：进入异常态但不重复发告警
  engine.evaluate(snap(99, 50, (t += 2000)), null, cfg, t);
  assert.deepEqual(engine.evaluate(snap(99, 50, (t += 2000)), null, cfg, t), []);
  // 但升级/冷却逻辑：冷却期内首条未发（alerted=false），恢复到 50% 也不发恢复通知
  assert.deepEqual(engine.evaluate(snap(50, 50, (t += 2000)), null, cfg, t), []);
  // 冷却期（30 分钟）过后再次超阈值连续 2 次则重新告警
  t += 31 * 60_000;
  engine.evaluate(snap(99, 50, (t += 2000)), null, cfg, t);
  const afterCd = engine.evaluate(snap(99, 50, (t += 2000)), null, cfg, t);
  assert.equal(afterCd.length, 1);
});

check('rules: recovery=false 或来源关闭时不发恢复通知，来源关闭清空状态重开重建基线', () => {
  const engine = new rulesMod.NotificationRuleEngine();
  const cfg = baseConfig();
  cfg.sources.monitor.consecutiveSamples = 1;
  cfg.sources.monitor.recovery = false;
  let t = 20_000_000;
  engine.evaluate(snap(20, 20, t), null, cfg, t);
  const alert = engine.evaluate(snap(99, 20, (t += 2000)), null, cfg, t);
  assert.equal(alert.length, 1);
  // recovery=false：恢复不发
  assert.deepEqual(engine.evaluate(snap(20, 20, (t += 2000)), null, cfg, t), []);
  // 关闭来源后再开启：重新建基线，当前 99% 不在重开第一次发通知
  const disabledCfg = baseConfig();
  disabledCfg.sources.monitor.enabled = false;
  assert.deepEqual(engine.evaluate(snap(99, 20, (t += 2000)), null, disabledCfg, t), []);
  assert.deepEqual(engine.evaluate(snap(99, 20, (t += 2000)), null, cfg, t), []);
  // 全局 enabled=false 同样清空
  const globalOff = baseConfig();
  globalOff.enabled = false;
  assert.deepEqual(engine.evaluate(snap(10, 10, (t += 2000)), null, globalOff, t), []);
});

/* ---------------- 规则引擎：证书 ---------------- */

function certSnap(t, statuses) {
  return {
    available: true,
    collectedAt: t,
    domains: statuses.map(([domain, status, days = 20]) => ({
      domain,
      probePort: 443,
      status,
      daysRemaining: days,
      error: '',
    })),
  };
}

check('rules: 证书首次建基线不发，新转异常发 warning/critical，冷却内不刷屏，恢复 ok 发 success', () => {
  const engine = new rulesMod.NotificationRuleEngine();
  const cfg = baseConfig();
  cfg.sources.certs.cooldownMinutes = 60;
  cfg.sources.certs.recovery = true;
  const m = snap(10, 10, 500);
  let t = 1_000_000;
  assert.deepEqual(engine.evaluate(m, certSnap(t, [['a.com', 'ok', 60]]), cfg, t), []);
  // a.com 变 warn：发出 warning
  const warn = engine.evaluate(m, certSnap((t += 10_000), [['a.com', 'warn', 20]]), cfg, t);
  assert.equal(warn.length, 1);
  assert.equal(warn[0].source, 'certs');
  assert.equal(warn[0].level, 'warning');
  assert.equal(warn[0].dedupeKey, 'cert:a.com:warn');
  // 同一快照 collectedAt 不变：不重复评估
  assert.deepEqual(engine.evaluate(m, certSnap(t, [['a.com', 'warn', 20]]), cfg, t + 1000), []);
  // 冷却期内持续 warn：不发
  assert.deepEqual(engine.evaluate(m, certSnap((t += 10_000), [['a.com', 'warn', 19]]), cfg, t), []);
  // 升级为 critical：不受冷却限制立即发
  const crit = engine.evaluate(m, certSnap((t += 10_000), [['a.com', 'critical', 5]]), cfg, t);
  assert.equal(crit.length, 1);
  assert.equal(crit[0].level, 'critical');
  // 恢复到 ok：发 success
  const rec = engine.evaluate(m, certSnap((t += 10_000), [['a.com', 'ok', 89]]), cfg, t);
  assert.equal(rec.length, 1);
  assert.equal(rec[0].level, 'success');
});

check('rules: 证书基线时已过期的域名第二次评估补一次提醒并遵守冷却', () => {
  const engine = new rulesMod.NotificationRuleEngine();
  const cfg = baseConfig();
  cfg.sources.certs.cooldownMinutes = 60;
  const m = snap(10, 10, 500);
  let t = 2_000_000;
  assert.deepEqual(engine.evaluate(m, certSnap(t, [['exp.example', 'expired', 0]]), cfg, t), []);
  const second = engine.evaluate(m, certSnap((t += 10_000), [['exp.example', 'expired', 0]]), cfg, t);
  assert.equal(second.length, 1);
  assert.equal(second[0].level, 'critical');
  assert.deepEqual(engine.evaluate(m, certSnap((t += 10_000), [['exp.example', 'expired', 0]]), cfg, t), []);
});

// 集成测试：真实定时器端到端触发 + 重启后宽限内补触发（落盘到隔离临时目录）
const store = await import(pathToFileURL(path.join(ROOT, 'server', 'lib', 'notificationStore.ts')).href);
const { cfg } = await import(pathToFileURL(path.join(ROOT, 'server', 'config.ts')).href);

check('integration: 真实调度器定时触发未来 once 提醒并原子落盘通知（关浏览器也执行）', async () => {
  const origGrace = cfg.notifications.missedGraceMinutes;
  cfg.notifications.missedGraceMinutes = 10;
  const due = Date.now() + 900;
  const rem = await store.createReminderRecord({
    kind: 'once',
    title: 'Real timer integration',
    note: 'fired by scheduler timer',
    timeZone: 'UTC',
    enabled: true,
    sound: true,
    dueAt: due,
  });
  assert.equal(rem.nextFireAt, due);
  scheduler.startReminderScheduler();
  try {
    // 最多等 6s 让调度器触发并落盘
    const deadline = Date.now() + 6000;
    let found = null;
    while (Date.now() < deadline) {
      const page = await store.listNotifications({ limit: 50 });
      found = page.items.find((n) => n.reminderId === rem.id && n.title === 'Real timer integration');
      if (found) break;
      await new Promise((r) => setTimeout(r, 150));
    }
    assert.ok(found, 'scheduled notification must be persisted by background timer');
    const after = await store.getReminderById(rem.id);
    assert.equal(after.enabled, false);
    assert.ok(typeof after.completedAt === 'number');
  } finally {
    scheduler.stopReminderScheduler();
    await store.deleteReminderRecord(rem.id);
    cfg.notifications.missedGraceMinutes = origGrace;
  }
});

check('integration: 重启恢复时宽限内过期提醒补触发一次（missed=true）且只补一次', async () => {
  // 用独立子进程模拟「进程启动后首次加载 store 并启动调度器」，验证重启恢复路径
  const { spawnSync } = await import('node:child_process');
  const script = `
    import fs from 'node:fs';
    const s = await import('./server/lib/notificationStore.ts');
    const sch = await import('./server/lib/notificationScheduler.ts');
    const now = Date.now();
    // 直接在磁盘写入一条 2 分钟前到期、enabled=true、nextFireAt=now-120000 的持久化提醒
    const file = s.notificationFile();
    const disk = JSON.parse(fs.readFileSync(file, 'utf8'));
    disk.reminders.push({
      id: 'rem_sim_missed', title: 'Missed 2m ago', kind: 'once', dueAt: now - 120000,
      timeZone: 'UTC', enabled: true, sound: true, createdAt: now - 3600000, updatedAt: now - 3600000,
      nextFireAt: now - 120000,
    });
    fs.writeFileSync(file, JSON.stringify(disk), 'utf8');
    sch.startReminderScheduler();
    await new Promise((r) => setTimeout(r, 1200));
    sch.stopReminderScheduler();
    const afterRem = await s.getReminderById('rem_sim_missed');
    const page = await s.listNotifications({ limit: 100 });
    const hits = page.items.filter((n) => n.reminderId === 'rem_sim_missed');
    if (!afterRem || afterRem.enabled !== false || !afterRem.completedAt) throw new Error('missed reminder not completed: ' + JSON.stringify(afterRem));
    if (hits.length !== 1) throw new Error('expected exactly 1 missed notification, got ' + hits.length);
    if (hits[0].missed !== true) throw new Error('expected missed=true on catch-up notification');
    console.log('restart-catchup-ok');
  `;
  const r = spawnSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', script], {
    cwd: ROOT,
    env: { ...process.env, WATCHDOG_HOME: tc.dir, WATCHDOG_ENV_FILE: path.join(tc.dir, '__no_env__'), HOST: '', PORT: '', BASE_PATH: '' },
    encoding: 'utf8',
    timeout: 20_000,
  });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(r.stdout.includes('restart-catchup-ok'), r.stdout);
});

for (const [name, fn] of asyncChecks) {
  try {
    await fn();
    passed++;
    console.log(`PASS ${name}`);
  } catch (e) {
    failed++;
    console.error(`FAIL ${name}: ${e && e.stack ? e.stack : e}`);
  }
}

tc.cleanup();
console.log(`\nSummary: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
