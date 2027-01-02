#!/usr/bin/env node
/**
 * 通知设置二级页签映射单测：
 *   node --import tsx test/test-notification-settings-tabs.mjs
 * 验证本地校验 key 与服务端 dotted field 都能定位到正确的二级页签。
 */
import assert from 'node:assert/strict';
import {
  SETTINGS_SUBTAB_INDEX,
  SETTINGS_SUBTABS,
  settingsSubTabOfField,
  tabShowsField,
} from '../web/apps/notifications/settingsTabs.ts';

let passed = 0;
function check(name, fn) {
  fn();
  passed++;
  console.log(`PASS ${name}`);
}

check('二级页签顺序固定为 General / Do Not Disturb / Notification Center / Gmail', () => {
  assert.deepEqual(
    SETTINGS_SUBTABS.map((t) => t.title),
    ['General', 'Do Not Disturb', 'Notification Center', 'Gmail']
  );
  assert.deepEqual(SETTINGS_SUBTAB_INDEX, {
    general: 0,
    dnd: 1,
    notificationCenter: 2,
    gmail: 3,
  });
});

check('General 字段映射到 General 页签', () => {
  for (const key of ['enabled', 'sound', 'toastEnabled', 'toastDurationMs', 'retentionDays', 'historyLimit']) {
    assert.equal(settingsSubTabOfField(key), SETTINGS_SUBTAB_INDEX.general, key);
  }
});

check('免打扰字段映射到 Do Not Disturb 页签', () => {
  for (const key of ['dndEnabled', 'dndStart', 'dndEnd']) {
    assert.equal(settingsSubTabOfField(key), SETTINGS_SUBTAB_INDEX.dnd, key);
  }
});

check('监控阈值字段（本地与服务端两种写法）都映射到 Notification Center 页签', () => {
  for (const key of [
    'monitorEnabled',
    'monitorRecovery',
    'monitorCooldownMinutes',
    'cpuPct',
    'memPct',
    'diskPct',
    'consecutiveSamples',
    'sources.monitor.enabled',
    'sources.monitor.cpuPct',
    'sources.monitor.cooldownMinutes',
  ]) {
    assert.equal(settingsSubTabOfField(key), SETTINGS_SUBTAB_INDEX.notificationCenter, key);
  }
});

check('证书与提醒来源字段（本地与服务端两种写法）都映射到 Notification Center 页签', () => {
  for (const key of [
    'certsEnabled',
    'certsCooldownMinutes',
    'certsRecovery',
    'remindersEnabled',
    'missedGraceMinutes',
    'scheduleEnabled',
    'shortcutsEnabled',
    'warnDays',
    'criticalDays',
    'intervalMs',
    'sources.certs.enabled',
    'sources.certs.cooldownMinutes',
    'sources.reminders.enabled',
    'sources.schedule.enabled',
    'sources.shortcuts.enabled',
  ]) {
    assert.equal(settingsSubTabOfField(key), SETTINGS_SUBTAB_INDEX.notificationCenter, key);
  }
});

check('tabShowsField 识别各页实际展示的字段（含服务端 sources.* 字段），当前页已展示则不跳页', () => {
  const nc = SETTINGS_SUBTAB_INDEX.notificationCenter;
  for (const key of [
    'monitorEnabled',
    'sources.monitor.cpuPct',
    'sources.monitor.consecutiveSamples',
    'sources.monitor.cooldownMinutes',
    'monitorRecovery',
    'sources.certs.enabled',
    'sources.certs.cooldownMinutes',
    'remindersEnabled',
    'missedGraceMinutes',
    'scheduleEnabled',
    'shortcutsEnabled',
    'warnDays',
    'criticalDays',
    'intervalMs',
  ]) {
    assert.equal(tabShowsField(nc, key), true, key);
  }
  // Notification Center 只保留应用通知来源开关与来源参数，不再展示全局投递/免打扰配置
  for (const key of [
    'enabled',
    'sound',
    'toastEnabled',
    'toastDurationMs',
    'retentionDays',
    'historyLimit',
    'dndEnabled',
    'dndStart',
    'dndEnd',
    'gmailAddress',
  ]) {
    assert.equal(tabShowsField(nc, key), false, key);
  }
  assert.equal(tabShowsField(SETTINGS_SUBTAB_INDEX.general, 'toastDurationMs'), true);
  assert.equal(tabShowsField(SETTINGS_SUBTAB_INDEX.general, 'cpuPct'), false);
  const dnd = SETTINGS_SUBTAB_INDEX.dnd;
  for (const key of ['dndEnabled', 'dndStart', 'dndEnd']) {
    assert.equal(tabShowsField(dnd, key), true, key);
  }
  assert.equal(tabShowsField(dnd, 'missedGraceMinutes'), false);
});

check('Gmail 字段（本地 key 与服务端 gmail.* dotted 写法）都映射到 Gmail 页签', () => {
  const gmail = SETTINGS_SUBTAB_INDEX.gmail;
  for (const key of [
    'gmailEnabled',
    'gmailAddress',
    'gmailAppPassword',
    'gmailTo',
    'gmailMinLevel',
    'gmail.enabled',
    'gmail.address',
    'gmail.appPassword',
    'gmail.to',
    'gmail.minLevel',
  ]) {
    assert.equal(settingsSubTabOfField(key), gmail, key);
  }
  for (const key of ['gmailEnabled', 'gmail.address', 'gmail.appPassword', 'gmail.to', 'gmail.minLevel']) {
    assert.equal(tabShowsField(gmail, key), true, key);
  }
  assert.equal(tabShowsField(SETTINGS_SUBTAB_INDEX.notificationCenter, 'gmailEnabled'), false);
  assert.equal(tabShowsField(SETTINGS_SUBTAB_INDEX.general, 'gmailAddress'), false);
});

check('Gmail 按应用开关位于 Notification Center 页签并映射到对应字段', () => {
  const nc = SETTINGS_SUBTAB_INDEX.notificationCenter;
  for (const key of [
    'gmailMonitor',
    'gmailCerts',
    'gmailReminders',
    'gmailSchedule',
    'gmailShortcuts',
    'gmail.sources.monitor',
    'gmail.sources.certs',
    'gmail.sources.reminders',
    'gmail.sources.schedule',
    'gmail.sources.shortcuts',
  ]) {
    assert.equal(settingsSubTabOfField(key), nc, key);
    assert.equal(tabShowsField(nc, key), true, key);
  }
  assert.equal(tabShowsField(SETTINGS_SUBTAB_INDEX.gmail, 'gmailMonitor'), false);
  assert.equal(tabShowsField(SETTINGS_SUBTAB_INDEX.gmail, 'gmail.sources.monitor'), false);
});

console.log(`\nnotification settings tabs tests: ${passed} passed`);
