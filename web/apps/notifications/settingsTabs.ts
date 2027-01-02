/**
 * 设置面板二级页签定义与「出错字段 → 二级页签」映射（纯函数，无 React/Classicy 依赖，便于单测）。
 * 顺序与 NotificationSettingsWindow 中 ClassicyTabs 的 tabs 数组严格一致。
 */
export const SETTINGS_SUBTABS = [
  { id: 'general', title: 'General' },
  { id: 'dnd', title: 'Do Not Disturb' },
  { id: 'notificationCenter', title: 'Notification Center' },
  { id: 'gmail', title: 'Gmail' },
] as const;

export type SettingsSubTabId = (typeof SETTINGS_SUBTABS)[number]['id'];

export const SETTINGS_SUBTAB_INDEX: Record<SettingsSubTabId, number> = {
  general: 0,
  dnd: 1,
  notificationCenter: 2,
  gmail: 3,
};

/** 服务端 sources.<group>.<field> 或本地 camelCase 字段 → 统一规范 key */
const CANONICAL_FIELD: Record<string, string> = {
  'monitor.enabled': 'monitorEnabled',
  'monitor.cpuPct': 'cpuPct',
  'monitor.memPct': 'memPct',
  'monitor.diskPct': 'diskPct',
  'monitor.consecutiveSamples': 'consecutiveSamples',
  'monitor.cooldownMinutes': 'monitorCooldownMinutes',
  'monitor.recovery': 'monitorRecovery',
  'certs.enabled': 'certsEnabled',
  'certs.cooldownMinutes': 'certsCooldownMinutes',
  'certs.recovery': 'certsRecovery',
  'reminders.enabled': 'remindersEnabled',
  'schedule.enabled': 'scheduleEnabled',
  'shortcuts.enabled': 'shortcutsEnabled',
  'gmail.enabled': 'gmailEnabled',
  'gmail.address': 'gmailAddress',
  'gmail.appPassword': 'gmailAppPassword',
  'gmail.to': 'gmailTo',
  'gmail.minLevel': 'gmailMinLevel',
  'gmail.sources.monitor': 'gmailMonitor',
  'gmail.sources.certs': 'gmailCerts',
  'gmail.sources.reminders': 'gmailReminders',
  'gmail.sources.schedule': 'gmailSchedule',
  'gmail.sources.shortcuts': 'gmailShortcuts',
};

function canonicalField(field: string): string {
  const key = field.startsWith('sources.') ? field.slice('sources.'.length) : field;
  return CANONICAL_FIELD[key] ?? key;
}

/** 各页签直接展示的规范字段集合（保存报错时当前页已展示该字段则就地提示，不跳页） */
const TAB_FIELDS: Record<SettingsSubTabId, ReadonlySet<string>> = {
  general: new Set(['enabled', 'sound', 'toastEnabled', 'toastDurationMs', 'retentionDays', 'historyLimit']),
  dnd: new Set(['dndEnabled', 'dndStart', 'dndEnd']),
  notificationCenter: new Set([
    'monitorEnabled',
    'cpuPct',
    'memPct',
    'diskPct',
    'consecutiveSamples',
    'monitorCooldownMinutes',
    'monitorRecovery',
    'certsEnabled',
    'certsCooldownMinutes',
    'certsRecovery',
    'remindersEnabled',
    'missedGraceMinutes',
    'warnDays',
    'criticalDays',
    'intervalMs',
    'scheduleEnabled',
    'shortcutsEnabled',
    'gmailMonitor',
    'gmailCerts',
    'gmailReminders',
    'gmailSchedule',
    'gmailShortcuts',
  ]),
  gmail: new Set([
    'gmailEnabled',
    'gmailAddress',
    'gmailAppPassword',
    'gmailTo',
    'gmailMinLevel',
  ]),
};

/** 判断指定页签下标是否直接展示该字段（本地 key 或服务端 sources.* dotted field 均可） */
export function tabShowsField(tabIndex: number, field: string): boolean {
  const tab = SETTINGS_SUBTABS[tabIndex];
  if (!tab) return false;
  return TAB_FIELDS[tab.id].has(canonicalField(field));
}

/** 默认兜底跳转页签（当前页未展示该字段时才用） */
export function settingsSubTabOfField(field: string): number {
  const key = canonicalField(field);
  const order: SettingsSubTabId[] = ['general', 'dnd', 'notificationCenter', 'gmail'];
  for (const id of order) {
    if (TAB_FIELDS[id].has(key)) return SETTINGS_SUBTAB_INDEX[id];
  }
  return 0;
}
