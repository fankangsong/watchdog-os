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

check('二级页签顺序固定为 General / Do Not Disturb / Monitoring / Notification Center / Gmail', () => {
  assert.deepEqual(
    SETTINGS_SUBTABS.map((t) => t.title),
    ['General', 'Do Not Disturb', 'Monitoring', 'Notification Center', 'Gmail']
  );
  assert.deepEqual(SETTINGS_SUBTAB_INDEX, {
    general: 0,
    dnd: 1,
    monitoring: 2,
    notificationCenter: 3,
    gmail: 4,
  });
});

check('General 字段映射到 General 页签', () => {
  for (const key of ['enabled', 'sound', 'toastEnabled', 'toastDurationMs', 'retentionDays', 'historyLimit']) {
    assert.equal(settingsSubTabOfField(key), SETTINGS_SUBTAB_INDEX.general, key);
  }
});

check('免打扰与宽限期字段映射到 Do Not Disturb 页签', () => {
  for (const key of ['dndEnabled', 'dndStart', 'dndEnd', 'missedGraceMinutes']) {
    assert.equal(settingsSubTabOfField(key), SETTINGS_SUBTAB_INDEX.dnd, key);
  }
});

check('监控阈值字段（本地与服务端两种写法）都映射到 Monitoring 页签', () => {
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
    assert.equal(settingsSubTabOfField(key), SETTINGS_SUBTAB_INDEX.monitoring, key);
  }
});

check('证书与提醒来源字段（本地与服务端两种写法）都映射到 Notification Center 页签', () => {
  for (const key of [
    'certsEnabled',
    'certsCooldownMinutes',
    'certsRecovery',
    'remindersEnabled',
    'sources.certs.enabled',
    'sources.certs.cooldownMinutes',
    'sources.reminders.enabled',
  ]) {
    assert.equal(settingsSubTabOfField(key), SETTINGS_SUBTAB_INDEX.notificationCenter, key);
  }
});

check('tabShowsField 识别各页实际展示的字段（含服务端 sources.* 字段），当前页已展示则不跳页', () => {
  const nc = SETTINGS_SUBTAB_INDEX.notificationCenter;
  for (const key of [
    'enabled',
    'monitorEnabled',
    'sources.monitor.cpuPct',
    'sources.monitor.consecutiveSamples',
    'sources.monitor.cooldownMinutes',
    'monitorRecovery',
    'sources.certs.enabled',
    'sources.certs.cooldownMinutes',
    'remindersEnabled',
    'missedGraceMinutes',
    'toastDurationMs',
    'dndEnabled',
    'dndStart',
  ]) {
    assert.equal(tabShowsField(nc, key), true, key);
  }
  assert.equal(tabShowsField(nc, 'retentionDays'), false);
  assert.equal(tabShowsField(nc, 'historyLimit'), false);
  assert.equal(tabShowsField(SETTINGS_SUBTAB_INDEX.general, 'toastDurationMs'), true);
  assert.equal(tabShowsField(SETTINGS_SUBTAB_INDEX.monitoring, 'sources.monitor.cpuPct'), true);
  assert.equal(tabShowsField(SETTINGS_SUBTAB_INDEX.monitoring, 'certsCooldownMinutes'), false);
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

console.log(`\nnotification settings tabs tests: ${passed} passed`);
