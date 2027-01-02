#!/usr/bin/env node
/**
 * 通知呈现纯函数策略单测（无需浏览器/服务）：
 *   node --import tsx test/test-notification-delivery.mjs
 * 覆盖：首拉不重播、宽限期 missed 汇总卡、后台合并、DND（含跨夜与手动开关）、critical 例外与自动过期。
 */
import assert from 'node:assert/strict';
import {
  DEFAULT_DELIVERY_CONFIG,
  createInitialDeliveryState,
  isDndActive,
  reduceDelivery,
} from '../web/common/notificationDelivery.ts';

let passed = 0;
function check(name, fn) {
  fn();
  passed++;
  console.log(`PASS ${name}`);
}

function makeItem(id, overrides = {}) {
  return {
    id,
    seq: Number(String(id).replace(/\D/g, '')) || 1,
    source: 'monitor',
    level: 'warning',
    title: `Item ${id}`,
    body: 'body',
    dedupeKey: id,
    createdAt: Date.now(),
    ...overrides,
  };
}

const BASE_CFG = { ...DEFAULT_DELIVERY_CONFIG };

check('首拉历史绝不重播普通历史 Toast；仅宽限期内 missed 提醒合并为一张汇总卡', () => {
  const now = Date.now();
  const unread = [
    makeItem('n1', { createdAt: now - 1000 }),
    makeItem('n2', { source: 'reminder', createdAt: now - 30_000, missed: true }),
    makeItem('n3', { source: 'reminder', createdAt: now - 30 * 60_000, missed: true }),
  ];
  const r = reduceDelivery(createInitialDeliveryState(), BASE_CFG, {
    kind: 'baseline', now, nowDate: new Date(now), hidden: false, baselineUnread: unread,
  });
  assert.equal(r.state.toasts.length, 0);
  assert.equal(r.state.alerts.length, 1);
  assert.equal(r.state.alerts[0].kind, 'summary');
  assert.equal(r.state.alerts[0].summaryKind, 'missed');
  assert.deepEqual(r.state.alerts[0].items.map((i) => i.id), ['n2']);
});

check('错过宽限期（超过 missedGraceMinutes）的 missed 提醒首拉不弹卡', () => {
  const now = Date.now();
  const unread = [
    makeItem('n10', { source: 'reminder', createdAt: now - 30 * 60_000, missed: true }),
  ];
  const r = reduceDelivery(createInitialDeliveryState(), BASE_CFG, {
    kind: 'baseline', now, nowDate: new Date(now), hidden: false, baselineUnread: unread,
  });
  assert.equal(r.state.alerts.length, 0);
  assert.equal(r.playSound, false);
});

check('首拉汇总卡关闭即不再重复出现（presentedIds 去重 + readAt 过滤）', () => {
  const now = Date.now();
  const missed = makeItem('n20', { source: 'reminder', createdAt: now - 10_000, missed: true });
  const s1 = createInitialDeliveryState();
  const r1 = reduceDelivery(s1, BASE_CFG, { kind: 'baseline', now, nowDate: new Date(now), hidden: false, baselineUnread: [missed] });
  assert.equal(r1.state.alerts.length, 1);
  // 模拟用户已关闭/已读后重新对齐基线（带 readAt 或未读列表为空）
  const r2 = reduceDelivery(createInitialDeliveryState(), BASE_CFG, {
    kind: 'baseline', now: now + 1000, nowDate: new Date(now + 1000), hidden: false, baselineUnread: [],
  });
  assert.equal(r2.state.alerts.length, 0);
  const again = reduceDelivery(r1.state, BASE_CFG, { kind: 'live', now: now + 500, nowDate: new Date(now + 500), hidden: false, liveItem: missed });
  assert.equal(again.state.alerts.length, 1); // 仍是同一张已存在的卡，不新增第二张
});

check('页面切后台只累计不弹卡不响铃，切回前台合并为一张汇总卡', () => {
  let s = createInitialDeliveryState();
  const now = Date.now();
  const a = makeItem('n30', { source: 'reminder', createdAt: now });
  const b = makeItem('n31', { source: 'monitor', createdAt: now + 100 });
  const r1 = reduceDelivery(s, BASE_CFG, { kind: 'live', now, nowDate: new Date(now), hidden: true, liveItem: a });
  const r2 = reduceDelivery(r1.state, BASE_CFG, { kind: 'live', now: now + 100, nowDate: new Date(now + 100), hidden: true, liveItem: b });
  assert.equal(r2.state.alerts.length, 0);
  assert.equal(r2.state.toasts.length, 0);
  assert.equal(r2.playSound, false);
  const r3 = reduceDelivery(r2.state, BASE_CFG, { kind: 'foreground', now: now + 2000, nowDate: new Date(now + 2000), hidden: false });
  assert.equal(r3.state.alerts.length, 1);
  assert.equal(r3.state.alerts[0].kind, 'summary');
  assert.deepEqual(r3.state.alerts[0].items.map((i) => i.id).sort(), ['n30', 'n31']);
  assert.equal(r3.state.pendingBackground.length, 0);
});

check('免打扰支持跨夜时间段与手动开关', () => {
  const cfg = { ...BASE_CFG, dndStart: '22:00', dndEnd: '07:00' };
  assert.equal(isDndActive(cfg, new Date(2027, 0, 1, 23, 30)), true);
  assert.equal(isDndActive(cfg, new Date(2027, 0, 2, 2, 0)), true);
  assert.equal(isDndActive(cfg, new Date(2027, 0, 2, 7, 0)), false);
  assert.equal(isDndActive(cfg, new Date(2027, 0, 1, 21, 59)), false);
  assert.equal(isDndActive({ ...cfg, dndEnabled: true, dndStart: '', dndEnd: '' }, new Date(2027, 0, 1, 12, 0)), true);
});

check('DND 期间抑制普通 Toast/提醒/声音但累计未读，critical 不静默', () => {
  const cfg = { ...BASE_CFG, dndEnabled: true };
  let s = createInitialDeliveryState();
  const now = Date.now();
  const warn = makeItem('n40', { level: 'warning' });
  const crit = makeItem('n41', { level: 'critical' });
  s = reduceDelivery(s, cfg, { kind: 'live', now, nowDate: new Date(now), hidden: false, liveItem: warn }).state;
  assert.equal(s.toasts.length, 0);
  assert.equal(s.alerts.length, 0);
  assert.equal(s.pendingDnd.length, 1);
  const rc = reduceDelivery(s, cfg, { kind: 'live', now: now + 10, nowDate: new Date(now + 10), hidden: false, liveItem: crit });
  assert.equal(rc.state.toasts.length, 1); // critical Toast 豁免
  assert.equal(rc.state.toasts[0].expiresAt, null); // critical 不自动消失
});

check('普通 Toast 按 toastDurationMs 自动过期，DND 结束后自动补呈现积压汇总', () => {
  let s = createInitialDeliveryState();
  const now = Date.now();
  s = reduceDelivery(s, BASE_CFG, { kind: 'live', now, nowDate: new Date(now), hidden: false, liveItem: makeItem('n50') }).state;
  assert.equal(s.toasts.length, 1);
  const beforeExpire = reduceDelivery(s, BASE_CFG, { kind: 'tick', now: now + 1000, nowDate: new Date(now + 1000), hidden: false });
  assert.equal(beforeExpire.state.toasts.length, 1);
  const afterExpire = reduceDelivery(s, BASE_CFG, { kind: 'tick', now: now + 8000, nowDate: new Date(now + 8000), hidden: false });
  assert.equal(afterExpire.state.toasts.length, 0);

  // DND 期间积压，DND 结束后 tick 自动出一张汇总卡
  const dndCfg = { ...BASE_CFG, dndEnabled: true };
  let sd = reduceDelivery(createInitialDeliveryState(), dndCfg, {
    kind: 'live', now, nowDate: new Date(now), hidden: false, liveItem: makeItem('n51'),
  }).state;
  assert.equal(sd.pendingDnd.length, 1);
  const ended = reduceDelivery(sd, BASE_CFG, { kind: 'tick', now: now + 60_000, nowDate: new Date(now + 60_000), hidden: false });
  assert.equal(ended.state.alerts.length, 1);
  assert.equal(ended.state.alerts[0].summaryKind, 'dnd');
});

check('断线重连追赶的积压通知合并为一张汇总卡，不逐条弹 Toast 也不响铃', () => {
  const now = Date.now();
  const items = [
    makeItem('n60', { source: 'reminder', createdAt: now - 40_000 }),
    makeItem('n61', { level: 'warning', createdAt: now - 30_000 }),
  ];
  const r = reduceDelivery(createInitialDeliveryState(), BASE_CFG, {
    kind: 'catchup', now, nowDate: new Date(now), hidden: false, catchUpItems: items,
  });
  assert.equal(r.state.toasts.length, 0);
  assert.equal(r.state.alerts.length, 1);
  assert.equal(r.state.alerts[0].kind, 'summary');
  assert.equal(r.playSound, false);
  // 已纳入 presentedIds，随后重复 live 到达同一项不会重复弹 Toast
  const again = reduceDelivery(r.state, BASE_CFG, { kind: 'live', now: now + 100, nowDate: new Date(now + 100), hidden: false, liveItem: items[1] });
  assert.equal(again.state.toasts.length, 0);
});

console.log(`\nnotification delivery tests: ${passed} passed`);
