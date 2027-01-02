#!/usr/bin/env node
/**
 * 铃铛下拉通知清单纯函数单测：
 *   node --no-warnings test/test-notification-menu-model.mjs
 */
import assert from 'node:assert/strict';
import {
  MAX_DROPDOWN_ITEMS,
  buildNotificationMenuItems,
  truncateNotificationTitle,
} from '../web/apps/notifications/notificationMenuModel.ts';

let passed = 0;
function check(name, fn) {
  fn();
  passed++;
  console.log(`PASS ${name}`);
}

const baseInput = {
  items: [],
  unreadCount: 0,
  loading: false,
  dndEnabled: false,
  dndActive: false,
};

function makeHandlers(overrides = {}) {
  return {
    onOpenItem: () => {},
    onOpenCenter: () => {},
    onMarkAllRead: () => {},
    onToggleDnd: () => {},
    onOpenSettings: () => {},
    onNewReminder: () => {},
    ...overrides,
  };
}

function makeItem(seq, extra = {}) {
  return {
    id: `n-${seq}`,
    seq,
    title: `Notification ${seq}`,
    source: 'monitor',
    createdAt: 1700000000000 + seq * 60000,
    ...extra,
  };
}

check('空列表给出 No Notifications 禁用项，Mark All Read 禁用且带 Open Notification Center', () => {
  const menu = buildNotificationMenuItems(baseInput, makeHandlers());
  const empty = menu.find((i) => i.id === 'wd-ntf-menu-empty');
  assert.ok(empty && empty.disabled && empty.title === 'No Notifications');
  assert.equal(menu.find((i) => i.id === 'wd-ntf-menu-status').title, 'No Unread Notifications');
  assert.equal(menu.find((i) => i.id === 'wd-ntf-menu-mark-all-read').disabled, true);
  assert.equal(menu.find((i) => i.id === 'wd-ntf-menu-open-center').title, 'Open Notification Center');
});

check('加载中且无数据时显示 Loading Notifications…', () => {
  const menu = buildNotificationMenuItems({ ...baseInput, loading: true }, makeHandlers());
  assert.equal(menu.find((i) => i.id === 'wd-ntf-menu-empty').title, 'Loading Notifications…');
});

check('未读置顶且带 mark=diamond，已读排在后且不带 mark，dismissed 项不出现', () => {
  const items = [
    makeItem(1, { readAt: 123 }),
    makeItem(2, {}),
    makeItem(3, { dismissedAt: 456 }),
    makeItem(4, { readAt: 124 }),
    makeItem(5, {}),
  ];
  const menu = buildNotificationMenuItems({ ...baseInput, items, unreadCount: 2 }, makeHandlers());
  const rowIds = menu.filter((i) => i.id.startsWith('wd-ntf-menu-item-')).map((i) => i.id);
  assert.deepEqual(rowIds, ['wd-ntf-menu-item-n-5', 'wd-ntf-menu-item-n-2', 'wd-ntf-menu-item-n-4', 'wd-ntf-menu-item-n-1']);
  const unreadRow = menu.find((i) => i.id === 'wd-ntf-menu-item-n-5');
  assert.equal(unreadRow.mark, 'diamond');
  assert.equal(unreadRow.checked, undefined);
  const readRow = menu.find((i) => i.id === 'wd-ntf-menu-item-n-1');
  assert.equal(readRow.mark, undefined);
  assert.equal(readRow.checked, undefined);
});

check('超过 8 条截断并给出剩余条数项，点击回调透传正确', () => {
  const items = Array.from({ length: 12 }, (_, i) => makeItem(i + 1, { readAt: 10 }));
  let openedId = '';
  let openedCenter = false;
  const menu = buildNotificationMenuItems(
    { ...baseInput, items },
    makeHandlers({ onOpenItem: (id) => (openedId = id), onOpenCenter: () => (openedCenter = true) })
  );
  const rows = menu.filter((i) => i.id.startsWith('wd-ntf-menu-item-'));
  assert.equal(rows.length, MAX_DROPDOWN_ITEMS);
  assert.equal(rows[0].id, `wd-ntf-menu-item-n-${12}`);
  const more = menu.find((i) => i.id === 'wd-ntf-menu-more');
  assert.equal(more.title, 'And 4 More Notifications…');
  rows[0].onClickFunc();
  assert.equal(openedId, 'n-12');
  more.onClickFunc();
  assert.equal(openedCenter, true);
});

check('DND 开关与状态行、Settings… 回调正确', () => {
  let dndToggled = false;
  let settingsOpened = false;
  const menu = buildNotificationMenuItems(
    { ...baseInput, dndEnabled: true, dndActive: true },
    makeHandlers({ onToggleDnd: () => (dndToggled = true), onOpenSettings: () => (settingsOpened = true) })
  );
  assert.ok(menu.some((i) => i.id === 'wd-ntf-menu-dnd-status' && i.disabled));
  const dnd = menu.find((i) => i.id === 'wd-ntf-menu-dnd');
  assert.equal(dnd.checked, true);
  dnd.onClickFunc();
  assert.equal(dndToggled, true);
  menu.find((i) => i.id === 'wd-ntf-menu-settings').onClickFunc();
  assert.equal(settingsOpened, true);
});

check('长标题压缩空白并截断为省略号', () => {
  assert.equal(truncateNotificationTitle('  Hello\n   world  '), 'Hello world');
  const out = truncateNotificationTitle('a'.repeat(80));
  assert.equal(out.length, 48);
  assert.ok(out.endsWith('…'));
});

console.log(`\nnotification menu model tests: ${passed} passed`);
