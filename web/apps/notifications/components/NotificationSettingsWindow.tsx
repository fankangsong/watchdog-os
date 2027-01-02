/**
 * 通知设置独立窗口（应用菜单 Settings… / 主窗口工具栏 Settings… / 铃铛下拉 Settings… 打开，条件渲染挂载）：
 * - 遵守 docs/design-guide.md §9 控制面板范式：独立 ClassicyWindow、不可缩放/折叠/调整大小、
 *   initialSize={[680, 0]} 高度随当前页签贴合、scrollable="whenCapped"、传入 appMenu；
 * - 内部用 ClassicyTabs（medium 档）分 General / Do Not Disturb / Monitoring / Notification Center / Gmail 五页，
 *   前三页排「左标签列 + 控件列」（.pt-ntf-set-page）；Notification Center 页用三列 Grid
 *   （标题和描述｜配置项目｜开关），集中呈现来源与投递开关并共享同一 draft；Gmail 页配置个人 Gmail
 *   应用专用密码邮件通知（凭据仅存 config.yaml、API 脱敏，提供测试邮件按钮）；
 * - 草稿 state 放在 ClassicyTabs 外层父组件，切页签或程序化重挂载均不丢草稿；
 *   本地校验或 AppConfigError.field 出错时，当前页已展示该字段则就地提示，否则跳转到含错误的页签。
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  ClassicyButton,
  ClassicyForm,
  ClassicyInput,
  ClassicyPopUpMenu,
  ClassicyTabs,
  ClassicyToggleButton,
  ClassicyWindow,
  dispatch,
  type ClassicyMenuItem,
} from '@classicy/classicy';
import { AppConfigError, fetchAppConfig, type NotificationsAppConfig } from '../../../api';
import { NotificationApiError, sendTestGmailApi } from '../api';
import {
  requestOpenNotificationCenter,
  saveNotificationSettings,
  useNotificationCenter,
} from '../../../common/notificationCenter';
import { parseIntInRange } from '../../../ui/SettingsCommon';
import { useLayoutMode } from '../../../utils/responsive';
import { APP_ID, ICON, SETTINGS_WIN_ID } from '../lib';
import { settingsSubTabOfField, tabShowsField } from '../settingsTabs';
import { LabeledCheckbox } from './LabeledCheckbox';

export interface NotificationSettingsWindowProps {
  onClose: () => void;
  appMenu?: ClassicyMenuItem[];
}

interface NotificationDraft {
  enabled: boolean;
  sound: boolean;
  toastEnabled: boolean;
  toastDurationMs: string;
  dndEnabled: boolean;
  dndStart: string;
  dndEnd: string;
  missedGraceMinutes: string;
  retentionDays: string;
  historyLimit: string;
  monitorEnabled: boolean;
  cpuPct: string;
  memPct: string;
  diskPct: string;
  consecutiveSamples: string;
  monitorCooldownMinutes: string;
  monitorRecovery: boolean;
  certsEnabled: boolean;
  certsCooldownMinutes: string;
  certsRecovery: boolean;
  remindersEnabled: boolean;
  gmailEnabled: boolean;
  gmailAddress: string;
  gmailTo: string;
  gmailMinLevel: GmailMinLevel;
}

type GmailMinLevel = NotificationsAppConfig['gmail']['minLevel'];

const GMAIL_LEVEL_OPTIONS: Array<{ value: GmailMinLevel; label: string }> = [
  { value: 'info', label: 'Info (All)' },
  { value: 'success', label: 'Success and Above' },
  { value: 'warning', label: 'Warning and Above' },
  { value: 'critical', label: 'Critical Only' },
];

const GMAIL_LEVEL_VALUES = new Set<string>(['info', 'success', 'warning', 'critical']);
const EMAIL_RE = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/;
const GMAIL_APP_PASSWORD_RE = /^[A-Za-z0-9]{16}$/;

const DEFAULTS = {
  toastDurationMs: 7000,
  missedGraceMinutes: 10,
  retentionDays: 30,
  historyLimit: 500,
  cpuPct: 90,
  memPct: 90,
  diskPct: 90,
  consecutiveSamples: 3,
  monitorCooldownMinutes: 30,
  certsCooldownMinutes: 360,
} as const;

const CLOCK_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

function toDraft(c: NotificationsAppConfig): NotificationDraft {
  return {
    enabled: c.enabled,
    sound: c.sound,
    toastEnabled: c.toastEnabled,
    toastDurationMs: String(c.toastDurationMs),
    dndEnabled: c.dndEnabled,
    dndStart: c.dndStart,
    dndEnd: c.dndEnd,
    missedGraceMinutes: String(c.missedGraceMinutes),
    retentionDays: String(c.retentionDays),
    historyLimit: String(c.historyLimit),
    monitorEnabled: c.sources.monitor.enabled,
    cpuPct: String(c.sources.monitor.cpuPct),
    memPct: String(c.sources.monitor.memPct),
    diskPct: String(c.sources.monitor.diskPct),
    consecutiveSamples: String(c.sources.monitor.consecutiveSamples),
    monitorCooldownMinutes: String(c.sources.monitor.cooldownMinutes),
    monitorRecovery: c.sources.monitor.recovery,
    certsEnabled: c.sources.certs.enabled,
    certsCooldownMinutes: String(c.sources.certs.cooldownMinutes),
    certsRecovery: c.sources.certs.recovery,
    remindersEnabled: c.sources.reminders.enabled,
    gmailEnabled: c.gmail?.enabled ?? false,
    gmailAddress: c.gmail?.address ?? '',
    gmailTo: c.gmail?.to ?? '',
    gmailMinLevel: c.gmail?.minLevel ?? 'warning',
  };
}

function parseNumber(raw: string, min: number, max: number, fallback: number): number | null {
  if (!raw.trim()) return fallback;
  return parseIntInRange(raw, min, max);
}

function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export function NotificationSettingsWindow({ onClose, appMenu }: NotificationSettingsWindowProps) {
  const layout = useLayoutMode();
  const mobile = layout === 'mobile';
  const cachedConfig = useNotificationCenter().config;

  const [draft, setDraft] = useState<NotificationDraft | null>(() => (cachedConfig ? toDraft(cachedConfig) : null));
  const [loadError, setLoadError] = useState('');
  const [reloadNonce, setReloadNonce] = useState(0);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [saveError, setSaveError] = useState('');
  const [saving, setSaving] = useState(false);
  const [activeTab, setActiveTab] = useState(0);
  const [tabNonce, setTabNonce] = useState(0);
  const [gmailPassword, setGmailPassword] = useState('');
  const [gmailHasStoredPassword, setGmailHasStoredPassword] = useState(false);
  const [gmailClearPassword, setGmailClearPassword] = useState(false);
  const [testingEmail, setTestingEmail] = useState(false);
  const [testEmailResult, setTestEmailResult] = useState<{ ok: boolean; text: string } | null>(null);
  const dirtyRef = useRef(false);

  // 组件挂载后（ClassicyWindow 已用完整 initialSize/initialPosition 注册窗口记录）再聚焦，不预创建默认坐标记录
  useEffect(() => {
    dispatch({ type: 'ClassicyWindowFocus', app: { id: APP_ID }, window: { id: SETTINGS_WIN_ID } });
  }, []);

  useEffect(() => {
    let alive = true;
    fetchAppConfig('notifications')
      .then((res) => {
        if (!alive) return;
        if (!dirtyRef.current) setDraft(toDraft(res.config));
        setGmailHasStoredPassword(res.secrets?.['gmail.appPassword'] === true);
        setLoadError('');
      })
      .catch((e: unknown) => {
        if (!alive) return;
        setLoadError(errorText(e));
      });
    return () => {
      alive = false;
    };
  }, [reloadNonce]);

  const clearErrorsFor = (keys: string[]) => {
    setFieldErrors((prev) => {
      if (!keys.some((k) => prev[k])) return prev;
      const next = { ...prev };
      for (const k of keys) delete next[k];
      return next;
    });
    setSaveError('');
  };

  const patch = (p: Partial<NotificationDraft>, errorKeys: string[]) => {
    dirtyRef.current = true;
    setDraft((prev) => (prev ? { ...prev, ...p } : prev));
    clearErrorsFor(errorKeys);
    setTestEmailResult(null);
  };

  const setGmailClear = (checked: boolean) => {
    setGmailClearPassword(checked);
    if (checked) setGmailPassword('');
    clearErrorsFor(['gmail.appPassword']);
    setTestEmailResult(null);
  };

  const handleTestEmail = () => {
    if (saving || testingEmail) return;
    setTestingEmail(true);
    setTestEmailResult(null);
    clearErrorsFor(['gmail.address', 'gmail.appPassword', 'gmail.to']);
    void sendTestGmailApi()
      .then(() => {
        setTestEmailResult({ ok: true, text: 'Test email sent. Check your inbox and spam folder.' });
      })
      .catch((e: unknown) => {
        if (e instanceof NotificationApiError && e.field) {
          setFieldErrors({ [e.field]: e.message });
          jumpToFieldTab(e.field);
        }
        setTestEmailResult({ ok: false, text: errorText(e) });
      })
      .finally(() => {
        setTestingEmail(false);
      });
  };

  const jumpToFieldTab = (field: string) => {
    if (tabShowsField(activeTab, field)) return;
    const target = settingsSubTabOfField(field);
    if (target === activeTab) return;
    setActiveTab(target);
    setTabNonce((n) => n + 1);
  };

  const note = (tabIndex: number, key: string, hint?: ReactNode) => {
    // ClassicyTabs 非激活面板 hidden 但保持挂载：只在该字段所属页签处于激活态时渲染 role="alert"，
    // 避免隐藏面板里的同字段错误被屏幕阅读器重复朗读；不在当前页时由 jumpToFieldTab 切到对应页签显示。
    if (fieldErrors[key] && activeTab === tabIndex) {
      return (
        <div className="pt-ntf-error" role="alert">
          {fieldErrors[key]}
        </div>
      );
    }
    return hint ? <div className="pt-ntf-hint">{hint}</div> : null;
  };

  const renderConfigError = (keys: string[]) => {
    if (activeTab !== 3) return null;
    for (const k of keys) {
      if (fieldErrors[k]) {
        return (
          <div className="pt-ntf-error" role="alert">
            {fieldErrors[k]}
          </div>
        );
      }
    }
    return null;
  };

  const renderMiniInput = (opts: {
    id: string;
    label: string;
    value: string;
    placeholder: string;
    disabled: boolean;
    onChange: (next: string) => void;
  }) => (
    <div className="pt-ntf-nc-mini-field" key={opts.id}>
      <label className="pt-ntf-nc-mini-label" htmlFor={opts.id}>
        {opts.label}
      </label>
      <ClassicyInput
        id={opts.id}
        prefillValue={opts.value}
        placeholder={opts.placeholder}
        disabled={opts.disabled}
        onChangeFunc={(e) => opts.onChange(e.target.value)}
      />
    </div>
  );

  const renderTimeField = (
    id: string,
    label: string,
    value: string,
    onChange: (next: string) => void
  ) => (
    <div className="pt-ntf-nc-mini-field" key={id}>
      <label className="pt-ntf-nc-mini-label" htmlFor={id}>
        {label}
      </label>
      <input
        id={id}
        type="time"
        className="pt-ntf-native-input"
        value={value}
        disabled={busy}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );

  const renderRecoveryCheckbox = (
    id: string,
    checked: boolean,
    disabled: boolean,
    onChange: (next: boolean) => void
  ) => (
    <LabeledCheckbox
      key={id}
      id={id}
      label="Notify When Recovered"
      checked={checked}
      disabled={disabled}
      onChange={onChange}
    />
  );

  const renderNcRow = (opts: {
    key: string;
    title: string;
    desc: string;
    config: ReactNode;
    switchId: string;
    switchLabel: string;
    checked: boolean;
    onToggle: (next: boolean) => void;
  }) => (
    <div className="pt-ntf-nc-row" key={opts.key}>
      <div className="pt-ntf-nc-info">
        <div className="pt-ntf-nc-title">{opts.title}</div>
        <div className="pt-ntf-nc-desc">{opts.desc}</div>
      </div>
      <div className="pt-ntf-nc-config">{opts.config}</div>
      <div className="pt-ntf-nc-switch">
        <ClassicyToggleButton
          id={opts.switchId}
          margin="sm"
          padding="sm"
          pressed={opts.checked}
          disabled={busy}
          aria-label={`${opts.switchLabel}: ${opts.checked ? 'On' : 'Off'}`}
          onChangeFunc={opts.onToggle}
        >
          {opts.checked ? 'On' : 'Off'}
        </ClassicyToggleButton>
      </div>
    </div>
  );

  const handleSubmit = () => {
    if (!draft || saving) return;
    const errors: Record<string, string> = {};

    const toastDurationMs = parseNumber(draft.toastDurationMs, 3000, 60000, DEFAULTS.toastDurationMs);
    if (toastDurationMs === null) errors.toastDurationMs = 'Enter a whole number from 3000 to 60000.';

    const start = draft.dndStart.trim();
    const end = draft.dndEnd.trim();
    if (start && !CLOCK_RE.test(start)) errors.dndStart = 'Use HH:mm in 24-hour format, e.g. 22:00.';
    if (end && !CLOCK_RE.test(end)) errors.dndEnd = 'Use HH:mm in 24-hour format, e.g. 07:00.';
    if (!errors.dndStart && !errors.dndEnd && ((start && !end) || (!start && end))) {
      errors.dndStart = 'Enter both start and end times, or leave both empty.';
      errors.dndEnd = 'Enter both start and end times, or leave both empty.';
    }

    const missedGraceMinutes = parseNumber(draft.missedGraceMinutes, 0, 1440, DEFAULTS.missedGraceMinutes);
    if (missedGraceMinutes === null) errors.missedGraceMinutes = 'Enter a whole number from 0 to 1440.';

    const retentionDays = parseNumber(draft.retentionDays, 1, 365, DEFAULTS.retentionDays);
    if (retentionDays === null) errors.retentionDays = 'Enter a whole number from 1 to 365.';

    const historyLimit = parseNumber(draft.historyLimit, 50, 2000, DEFAULTS.historyLimit);
    if (historyLimit === null) errors.historyLimit = 'Enter a whole number from 50 to 2000.';

    const cpuPct = parseNumber(draft.cpuPct, 50, 100, DEFAULTS.cpuPct);
    if (cpuPct === null) errors['sources.monitor.cpuPct'] = 'Enter a whole number from 50 to 100.';

    const memPct = parseNumber(draft.memPct, 50, 100, DEFAULTS.memPct);
    if (memPct === null) errors['sources.monitor.memPct'] = 'Enter a whole number from 50 to 100.';

    const diskPct = parseNumber(draft.diskPct, 50, 100, DEFAULTS.diskPct);
    if (diskPct === null) errors['sources.monitor.diskPct'] = 'Enter a whole number from 50 to 100.';

    const consecutiveSamples = parseNumber(
      draft.consecutiveSamples,
      1,
      60,
      DEFAULTS.consecutiveSamples
    );
    if (consecutiveSamples === null) errors['sources.monitor.consecutiveSamples'] = 'Enter a whole number from 1 to 60.';

    const monitorCooldownMinutes = parseNumber(
      draft.monitorCooldownMinutes,
      1,
      1440,
      DEFAULTS.monitorCooldownMinutes
    );
    if (monitorCooldownMinutes === null) errors['sources.monitor.cooldownMinutes'] = 'Enter a whole number from 1 to 1440.';

    const certsCooldownMinutes = parseNumber(
      draft.certsCooldownMinutes,
      1,
      1440,
      DEFAULTS.certsCooldownMinutes
    );
    if (certsCooldownMinutes === null) errors['sources.certs.cooldownMinutes'] = 'Enter a whole number from 1 to 1440.';

    const gmailAddress = draft.gmailAddress.trim();
    const gmailTo = draft.gmailTo.trim();
    const gmailPasswordTrim = gmailPassword.replace(/\s+/g, '');
    if (!GMAIL_LEVEL_VALUES.has(draft.gmailMinLevel)) {
      errors['gmail.minLevel'] = 'Choose a valid minimum notification level.';
    }
    if (draft.gmailEnabled && !gmailAddress) {
      errors['gmail.address'] = 'Gmail address is required.';
    } else if (gmailAddress && !EMAIL_RE.test(gmailAddress)) {
      errors['gmail.address'] = 'Enter a valid email address.';
    }
    if (gmailTo && !EMAIL_RE.test(gmailTo)) {
      errors['gmail.to'] = 'Enter a valid email address, or leave blank to send to yourself.';
    }
    if (gmailPasswordTrim && !GMAIL_APP_PASSWORD_RE.test(gmailPasswordTrim)) {
      errors['gmail.appPassword'] = 'App Password must be 16 letters or digits (spaces are ignored).';
    } else if (draft.gmailEnabled) {
      if (gmailClearPassword && !gmailPasswordTrim) {
        errors['gmail.appPassword'] = 'Enter a new App Password or turn off Gmail alerts.';
      } else if (!gmailPasswordTrim && !gmailHasStoredPassword) {
        errors['gmail.appPassword'] = 'Enter the 16-character Google App Password.';
      }
    }

    setFieldErrors(errors);
    setSaveError('');
    const errorKeys = Object.keys(errors);
    if (errorKeys.length > 0) {
      jumpToFieldTab(errorKeys[0]);
      return;
    }

    const gmailPayload: Record<string, unknown> = {
      enabled: draft.gmailEnabled,
      address: gmailAddress,
      to: gmailTo,
      minLevel: draft.gmailMinLevel,
    };
    if (gmailPasswordTrim) gmailPayload.appPassword = gmailPasswordTrim;
    else if (gmailClearPassword) gmailPayload.appPassword = '';

    const payload: Record<string, unknown> = {
      enabled: draft.enabled,
      sound: draft.sound,
      toastEnabled: draft.toastEnabled,
      toastDurationMs,
      dndEnabled: draft.dndEnabled,
      dndStart: start,
      dndEnd: end,
      missedGraceMinutes,
      retentionDays,
      historyLimit,
      sources: {
        monitor: {
          enabled: draft.monitorEnabled,
          cpuPct,
          memPct,
          diskPct,
          consecutiveSamples,
          cooldownMinutes: monitorCooldownMinutes,
          recovery: draft.monitorRecovery,
        },
        certs: {
          enabled: draft.certsEnabled,
          cooldownMinutes: certsCooldownMinutes,
          recovery: draft.certsRecovery,
        },
        reminders: {
          enabled: draft.remindersEnabled,
        },
      },
      gmail: gmailPayload,
    };

    setSaving(true);
    void saveNotificationSettings(payload)
      .then(() => {
        dirtyRef.current = false;
        onClose();
      })
      .catch((e: unknown) => {
        setSaving(false);
        if (e instanceof AppConfigError && e.field) {
          setFieldErrors({ [e.field]: e.message });
          jumpToFieldTab(e.field);
          return;
        }
        setSaveError(errorText(e));
      });
  };

  const busy = saving;

  return (
    <ClassicyWindow
      id={SETTINGS_WIN_ID}
      appId={APP_ID}
      title="Notifications Settings"
      icon={ICON}
      closable
      taskbarButton={false}
      scrollable="whenCapped"
      resizable={false}
      zoomable={false}
      collapsable={false}
      backgroundColor="var(--color-window-document)"
      initialSize={mobile ? ['94%', 0] : [680, 0]}
      initialPosition={['center', 'center']}
      appMenu={appMenu}
      onCloseFunc={() => {
        if (!saving) onClose();
      }}
    >
      <ClassicyForm
        layout="dialog"
        className="pt-ntf pt-ntf-set-form"
        onSubmitFunc={handleSubmit}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && !saving) onClose();
        }}
      >
        {!draft ? (
          loadError ? (
            <div className="pt-ntf-set-state">
              <div className="pt-ntf-error" role="alert">
                {loadError}
              </div>
              <div className="pt-ntf-set-actions">
                <ClassicyButton buttonType="button" onClickFunc={onClose}>
                  Close
                </ClassicyButton>
                <ClassicyButton
                  isDefault
                  buttonType="button"
                  onClickFunc={() => {
                    setLoadError('');
                    setReloadNonce((n) => n + 1);
                  }}
                >
                  Retry
                </ClassicyButton>
              </div>
            </div>
          ) : (
            <div className="pt-ntf-set-state">Loading Settings…</div>
          )
        ) : (
          <>
            <ClassicyTabs
              key={tabNonce}
              size="medium"
              defaultTab={activeTab}
              onTabChange={setActiveTab}
              tabs={[
                {
                  title: 'General',
                  children: (
                    <div className="pt-ntf-set-page">
                      <LabeledCheckbox
                        id="ntf-set-enabled"
                        label="Enable Notifications"
                        checked={draft.enabled}
                        disabled={busy}
                        onChange={(checked) => patch({ enabled: checked }, [])}
                      />
                      <LabeledCheckbox
                        id="ntf-set-sound"
                        label="Play Sound"
                        checked={draft.sound}
                        disabled={busy}
                        onChange={(checked) => patch({ sound: checked }, [])}
                      />
                      <LabeledCheckbox
                        id="ntf-set-toast"
                        label="Show Desktop Toasts"
                        checked={draft.toastEnabled}
                        disabled={busy}
                        onChange={(checked) => patch({ toastEnabled: checked }, [])}
                        hint={note(0, 'toastEnabled', 'Critical alerts always show a toast. Reminders use alert cards.')}
                      />
                      <div className="pt-ntf-set-row">
                        <label className="pt-ntf-set-label" htmlFor="ntf-set-toast-duration">
                          Toast Duration (ms)
                        </label>
                        <div className="pt-ntf-set-field">
                          <div className="pt-ntf-set-control pt-ntf-set-control-sm">
                            <ClassicyInput
                              id="ntf-set-toast-duration"
                              prefillValue={draft.toastDurationMs}
                              placeholder="7000"
                              disabled={busy}
                              onChangeFunc={(e) => patch({ toastDurationMs: e.target.value }, ['toastDurationMs'])}
                            />
                          </div>
                          {note(0, 'toastDurationMs', '3000–60000 ms. Empty = 7000. Critical toasts never auto-hide.')}
                        </div>
                      </div>
                      <div className="pt-ntf-set-row">
                        <label className="pt-ntf-set-label" htmlFor="ntf-set-retention">
                          Keep History (days)
                        </label>
                        <div className="pt-ntf-set-field">
                          <div className="pt-ntf-set-control pt-ntf-set-control-sm">
                            <ClassicyInput
                              id="ntf-set-retention"
                              prefillValue={draft.retentionDays}
                              placeholder="30"
                              disabled={busy}
                              onChangeFunc={(e) => patch({ retentionDays: e.target.value }, ['retentionDays'])}
                            />
                          </div>
                          {note(0, 'retentionDays', '1–365 days. Empty = 30.')}
                        </div>
                      </div>
                      <div className="pt-ntf-set-row">
                        <label className="pt-ntf-set-label" htmlFor="ntf-set-limit">
                          History Limit
                        </label>
                        <div className="pt-ntf-set-field">
                          <div className="pt-ntf-set-control pt-ntf-set-control-sm">
                            <ClassicyInput
                              id="ntf-set-limit"
                              prefillValue={draft.historyLimit}
                              placeholder="500"
                              disabled={busy}
                              onChangeFunc={(e) => patch({ historyLimit: e.target.value }, ['historyLimit'])}
                            />
                          </div>
                          {note(0, 'historyLimit', '50–2000 items. Empty = 500.')}
                        </div>
                      </div>
                    </div>
                  ),
                },
                {
                  title: 'Do Not Disturb',
                  children: (
                    <div className="pt-ntf-set-page">
                      <LabeledCheckbox
                        id="ntf-set-dnd-enabled"
                        label="Do Not Disturb"
                        checked={draft.dndEnabled}
                        disabled={busy}
                        onChange={(checked) => patch({ dndEnabled: checked }, [])}
                        hint={note(1, 'dndEnabled', 'Silences sounds, toasts and reminder cards. Unread badges and critical alerts still show.')}
                      />
                      <div className="pt-ntf-set-row">
                        <label className="pt-ntf-set-label" htmlFor="ntf-set-dnd-start">
                          Quiet Hours Start
                        </label>
                        <div className="pt-ntf-set-field">
                          <div className="pt-ntf-set-control pt-ntf-set-control-sm">
                            <input
                              id="ntf-set-dnd-start"
                              type="time"
                              className="pt-ntf-native-input"
                              value={draft.dndStart}
                              disabled={busy}
                              onChange={(e) => patch({ dndStart: e.target.value }, ['dndStart', 'dndEnd'])}
                            />
                          </div>
                          {note(1, 'dndStart', 'Browser local time (HH:mm). Supports overnight ranges such as 22:00 to 07:00.')}
                        </div>
                      </div>
                      <div className="pt-ntf-set-row">
                        <label className="pt-ntf-set-label" htmlFor="ntf-set-dnd-end">
                          Quiet Hours End
                        </label>
                        <div className="pt-ntf-set-field">
                          <div className="pt-ntf-set-control pt-ntf-set-control-sm">
                            <input
                              id="ntf-set-dnd-end"
                              type="time"
                              className="pt-ntf-native-input"
                              value={draft.dndEnd}
                              disabled={busy}
                              onChange={(e) => patch({ dndEnd: e.target.value }, ['dndStart', 'dndEnd'])}
                            />
                          </div>
                          {note(1, 'dndEnd', 'Leave both start and end empty to turn off scheduled quiet hours.')}
                        </div>
                      </div>
                      <div className="pt-ntf-set-row">
                        <label className="pt-ntf-set-label" htmlFor="ntf-set-grace">
                          Missed Grace (min)
                        </label>
                        <div className="pt-ntf-set-field">
                          <div className="pt-ntf-set-control pt-ntf-set-control-sm">
                            <ClassicyInput
                              id="ntf-set-grace"
                              prefillValue={draft.missedGraceMinutes}
                              placeholder="10"
                              disabled={busy}
                              onChangeFunc={(e) =>
                                patch({ missedGraceMinutes: e.target.value }, ['missedGraceMinutes'])
                              }
                            />
                          </div>
                          {note(1, 'missedGraceMinutes', '0–1440 minutes. On next login, reminders missed within this window appear as one summary card.')}
                        </div>
                      </div>
                    </div>
                  ),
                },
                {
                  title: 'Monitoring',
                  children: (
                    <div className="pt-ntf-set-page">
                      <LabeledCheckbox
                        id="ntf-set-mon-enabled"
                        label="Monitor CPU, Memory and Disk"
                        checked={draft.monitorEnabled}
                        disabled={busy}
                        onChange={(checked) => patch({ monitorEnabled: checked }, [])}
                      />
                      <div className="pt-ntf-set-row">
                        <label className="pt-ntf-set-label" htmlFor="ntf-set-cpu">
                          CPU Threshold (%)
                        </label>
                        <div className="pt-ntf-set-field">
                          <div className="pt-ntf-set-control pt-ntf-set-control-sm">
                            <ClassicyInput
                              id="ntf-set-cpu"
                              prefillValue={draft.cpuPct}
                              placeholder="90"
                              disabled={busy || !draft.monitorEnabled}
                              onChangeFunc={(e) => patch({ cpuPct: e.target.value }, ['sources.monitor.cpuPct'])}
                            />
                          </div>
                          {note(2, 'sources.monitor.cpuPct', '50–100%. Empty = 90.')}
                        </div>
                      </div>
                      <div className="pt-ntf-set-row">
                        <label className="pt-ntf-set-label" htmlFor="ntf-set-mem">
                          Memory Threshold (%)
                        </label>
                        <div className="pt-ntf-set-field">
                          <div className="pt-ntf-set-control pt-ntf-set-control-sm">
                            <ClassicyInput
                              id="ntf-set-mem"
                              prefillValue={draft.memPct}
                              placeholder="90"
                              disabled={busy || !draft.monitorEnabled}
                              onChangeFunc={(e) => patch({ memPct: e.target.value }, ['sources.monitor.memPct'])}
                            />
                          </div>
                          {note(2, 'sources.monitor.memPct', '50–100%. Empty = 90.')}
                        </div>
                      </div>
                      <div className="pt-ntf-set-row">
                        <label className="pt-ntf-set-label" htmlFor="ntf-set-disk">
                          Disk Threshold (%)
                        </label>
                        <div className="pt-ntf-set-field">
                          <div className="pt-ntf-set-control pt-ntf-set-control-sm">
                            <ClassicyInput
                              id="ntf-set-disk"
                              prefillValue={draft.diskPct}
                              placeholder="90"
                              disabled={busy || !draft.monitorEnabled}
                              onChangeFunc={(e) => patch({ diskPct: e.target.value }, ['sources.monitor.diskPct'])}
                            />
                          </div>
                          {note(2, 'sources.monitor.diskPct', '50–100%. Empty = 90.')}
                        </div>
                      </div>
                      <div className="pt-ntf-set-row">
                        <label className="pt-ntf-set-label" htmlFor="ntf-set-samples">
                          Consecutive Samples
                        </label>
                        <div className="pt-ntf-set-field">
                          <div className="pt-ntf-set-control pt-ntf-set-control-sm">
                            <ClassicyInput
                              id="ntf-set-samples"
                              prefillValue={draft.consecutiveSamples}
                              placeholder="3"
                              disabled={busy || !draft.monitorEnabled}
                              onChangeFunc={(e) =>
                                patch({ consecutiveSamples: e.target.value }, ['sources.monitor.consecutiveSamples'])
                              }
                            />
                          </div>
                          {note(2, 'sources.monitor.consecutiveSamples', '1–60 samples above threshold before alerting. Empty = 3.')}
                        </div>
                      </div>
                      <div className="pt-ntf-set-row">
                        <label className="pt-ntf-set-label" htmlFor="ntf-set-mon-cooldown">
                          Cooldown (min)
                        </label>
                        <div className="pt-ntf-set-field">
                          <div className="pt-ntf-set-control pt-ntf-set-control-sm">
                            <ClassicyInput
                              id="ntf-set-mon-cooldown"
                              prefillValue={draft.monitorCooldownMinutes}
                              placeholder="30"
                              disabled={busy || !draft.monitorEnabled}
                              onChangeFunc={(e) =>
                                patch({ monitorCooldownMinutes: e.target.value }, ['sources.monitor.cooldownMinutes'])
                              }
                            />
                          </div>
                          {note(2, 'sources.monitor.cooldownMinutes', '1–1440 minutes between repeated alerts. Empty = 30.')}
                        </div>
                      </div>
                      <LabeledCheckbox
                        id="ntf-set-mon-recovery"
                        label="Notify When Metrics Recover"
                        checked={draft.monitorRecovery}
                        disabled={busy || !draft.monitorEnabled}
                        onChange={(checked) => patch({ monitorRecovery: checked }, [])}
                      />
                    </div>
                  ),
                },
                {
                  title: 'Notification Center',
                  children: (
                    <div className="pt-ntf-set-page pt-ntf-nc-page">
                      <div className="pt-ntf-nc-grid" role="group" aria-label="Notification Center Settings">
                        <div className="pt-ntf-nc-head" aria-hidden="true">
                          <div>Title &amp; Description</div>
                          <div>Configuration</div>
                          <div>Switch</div>
                        </div>
                        {renderNcRow({
                          key: 'enabled',
                          title: 'Enable Notifications',
                          desc: 'Master switch for desktop alerts, sounds and reminder cards. History is still recorded.',
                          config: (
                            <div className="pt-ntf-nc-action">
                              <ClassicyButton
                                id="ntf-nc-open-center"
                                buttonType="button"
                                margin="sm"
                                padding="sm"
                                onClickFunc={() => {
                                  requestOpenNotificationCenter('notifications');
                                  onClose();
                                }}
                              >
                                Open Notification Center
                              </ClassicyButton>
                            </div>
                          ),
                          switchId: 'ntf-nc-enabled-toggle',
                          switchLabel: 'Enable Notifications',
                          checked: draft.enabled,
                          onToggle: (next) => patch({ enabled: next }, []),
                        })}
                        {renderNcRow({
                          key: 'monitor',
                          title: 'System Monitor',
                          desc: 'Alerts when CPU, memory or disk stay above threshold for consecutive samples.',
                          config: (
                            <div className="pt-ntf-nc-config-group">
                              <div className="pt-ntf-nc-mini-grid">
                                {renderMiniInput({
                                  id: 'ntf-nc-cpu',
                                  label: 'CPU %',
                                  value: draft.cpuPct,
                                  placeholder: '90',
                                  disabled: busy || !draft.monitorEnabled,
                                  onChange: (v) => patch({ cpuPct: v }, ['sources.monitor.cpuPct']),
                                })}
                                {renderMiniInput({
                                  id: 'ntf-nc-mem',
                                  label: 'MEM %',
                                  value: draft.memPct,
                                  placeholder: '90',
                                  disabled: busy || !draft.monitorEnabled,
                                  onChange: (v) => patch({ memPct: v }, ['sources.monitor.memPct']),
                                })}
                                {renderMiniInput({
                                  id: 'ntf-nc-disk',
                                  label: 'Disk %',
                                  value: draft.diskPct,
                                  placeholder: '90',
                                  disabled: busy || !draft.monitorEnabled,
                                  onChange: (v) => patch({ diskPct: v }, ['sources.monitor.diskPct']),
                                })}
                                {renderMiniInput({
                                  id: 'ntf-nc-samples',
                                  label: 'Samples',
                                  value: draft.consecutiveSamples,
                                  placeholder: '3',
                                  disabled: busy || !draft.monitorEnabled,
                                  onChange: (v) =>
                                    patch({ consecutiveSamples: v }, ['sources.monitor.consecutiveSamples']),
                                })}
                              </div>
                              {renderMiniInput({
                                id: 'ntf-nc-mon-cooldown',
                                label: 'Cooldown (min)',
                                value: draft.monitorCooldownMinutes,
                                placeholder: '30',
                                disabled: busy || !draft.monitorEnabled,
                                onChange: (v) =>
                                  patch({ monitorCooldownMinutes: v }, ['sources.monitor.cooldownMinutes']),
                              })}
                              {renderRecoveryCheckbox(
                                'ntf-nc-mon-recovery',
                                draft.monitorRecovery,
                                busy || !draft.monitorEnabled,
                                (checked) => patch({ monitorRecovery: checked }, [])
                              )}
                              {renderConfigError([
                                'sources.monitor.cpuPct',
                                'sources.monitor.memPct',
                                'sources.monitor.diskPct',
                                'sources.monitor.consecutiveSamples',
                                'sources.monitor.cooldownMinutes',
                              ])}
                            </div>
                          ),
                          switchId: 'ntf-nc-monitor-toggle',
                          switchLabel: 'System Monitor',
                          checked: draft.monitorEnabled,
                          onToggle: (next) => patch({ monitorEnabled: next }, []),
                        })}
                        {renderNcRow({
                          key: 'certs',
                          title: 'Certificates',
                          desc: 'Alerts before TLS certificates expire and after a failed check recovers.',
                          config: (
                            <div className="pt-ntf-nc-config-group">
                              {renderMiniInput({
                                id: 'ntf-nc-certs-cooldown',
                                label: 'Cooldown (min)',
                                value: draft.certsCooldownMinutes,
                                placeholder: '360',
                                disabled: busy || !draft.certsEnabled,
                                onChange: (v) =>
                                  patch({ certsCooldownMinutes: v }, ['sources.certs.cooldownMinutes']),
                              })}
                              {renderRecoveryCheckbox(
                                'ntf-nc-certs-recovery',
                                draft.certsRecovery,
                                busy || !draft.certsEnabled,
                                (checked) => patch({ certsRecovery: checked }, [])
                              )}
                              {renderConfigError(['sources.certs.cooldownMinutes'])}
                            </div>
                          ),
                          switchId: 'ntf-nc-certs-toggle',
                          switchLabel: 'Certificates',
                          checked: draft.certsEnabled,
                          onToggle: (next) => patch({ certsEnabled: next }, []),
                        })}
                        {renderNcRow({
                          key: 'reminders',
                          title: 'Scheduled Reminders',
                          desc: 'Deliver due reminders and group missed ones caught within the grace window.',
                          config: (
                            <div className="pt-ntf-nc-config-group">
                              {renderMiniInput({
                                id: 'ntf-nc-grace',
                                label: 'Missed Grace (min)',
                                value: draft.missedGraceMinutes,
                                placeholder: '10',
                                disabled: busy,
                                onChange: (v) => patch({ missedGraceMinutes: v }, ['missedGraceMinutes']),
                              })}
                              {renderConfigError(['missedGraceMinutes'])}
                            </div>
                          ),
                          switchId: 'ntf-nc-reminders-toggle',
                          switchLabel: 'Scheduled Reminders',
                          checked: draft.remindersEnabled,
                          onToggle: (next) => patch({ remindersEnabled: next }, []),
                        })}
                        {renderNcRow({
                          key: 'sound',
                          title: 'Play Sound',
                          desc: 'Play the system alert sound for toasts and reminder alerts.',
                          config: (
                            <div className="pt-ntf-hint">
                              Uses the system alert sound and respects global sound settings.
                            </div>
                          ),
                          switchId: 'ntf-nc-sound-toggle',
                          switchLabel: 'Play Sound',
                          checked: draft.sound,
                          onToggle: (next) => patch({ sound: next }, []),
                        })}
                        {renderNcRow({
                          key: 'toast',
                          title: 'Desktop Toasts',
                          desc: 'Show non-modal toast banners for incoming notifications.',
                          config: (
                            <div className="pt-ntf-nc-config-group">
                              {renderMiniInput({
                                id: 'ntf-nc-toast-duration',
                                label: 'Duration (ms)',
                                value: draft.toastDurationMs,
                                placeholder: '7000',
                                disabled: busy,
                                onChange: (v) => patch({ toastDurationMs: v }, ['toastDurationMs']),
                              })}
                              {renderConfigError(['toastDurationMs'])}
                            </div>
                          ),
                          switchId: 'ntf-nc-toast-toggle',
                          switchLabel: 'Desktop Toasts',
                          checked: draft.toastEnabled,
                          onToggle: (next) => patch({ toastEnabled: next }, []),
                        })}
                        {renderNcRow({
                          key: 'dnd',
                          title: 'Do Not Disturb',
                          desc: 'Silence sounds, toasts and reminder cards during quiet hours (HH:mm).',
                          config: (
                            <div className="pt-ntf-nc-config-group">
                              <div className="pt-ntf-nc-mini-grid">
                                {renderTimeField('ntf-nc-dnd-start', 'From', draft.dndStart, (v) =>
                                  patch({ dndStart: v }, ['dndStart', 'dndEnd'])
                                )}
                                {renderTimeField('ntf-nc-dnd-end', 'To', draft.dndEnd, (v) =>
                                  patch({ dndEnd: v }, ['dndStart', 'dndEnd'])
                                )}
                              </div>
                              {renderConfigError(['dndStart', 'dndEnd'])}
                            </div>
                          ),
                          switchId: 'ntf-nc-dnd-toggle',
                          switchLabel: 'Do Not Disturb',
                          checked: draft.dndEnabled,
                          onToggle: (next) => patch({ dndEnabled: next }, []),
                        })}
                      </div>
                    </div>
                  ),
                },
                {
                  title: 'Gmail',
                  children: (
                    <div className="pt-ntf-set-page">
                      <LabeledCheckbox
                        id="ntf-set-gmail-enabled"
                        label="Send Notifications by Gmail"
                        checked={draft.gmailEnabled}
                        disabled={busy}
                        onChange={(checked) => patch({ gmailEnabled: checked }, [])}
                        hint={note(
                          4,
                          'gmail.enabled',
                          'Server-side email alerts via smtp.gmail.com. Works even when the desktop is closed; test notifications are never emailed.'
                        )}
                      />
                      <div className="pt-ntf-set-row">
                        <label className="pt-ntf-set-label" htmlFor="ntf-set-gmail-address">
                          Gmail Address
                        </label>
                        <div className="pt-ntf-set-field">
                          <div className="pt-ntf-set-control-md">
                            <ClassicyInput
                              id="ntf-set-gmail-address"
                              type="email"
                              prefillValue={draft.gmailAddress}
                              placeholder="you@gmail.com"
                              disabled={busy || !draft.gmailEnabled}
                              onChangeFunc={(e) => patch({ gmailAddress: e.target.value }, ['gmail.address'])}
                            />
                          </div>
                          {note(4, 'gmail.address', 'Your personal Gmail address. Used as the sender and SMTP login.')}
                        </div>
                      </div>
                      <div className="pt-ntf-set-row">
                        <label className="pt-ntf-set-label" htmlFor="ntf-set-gmail-password">
                          App Password
                        </label>
                        <div className="pt-ntf-set-field">
                          <div className="pt-ntf-set-control-md">
                            <ClassicyInput
                              id="ntf-set-gmail-password"
                              type="password"
                              analyticsPrivate
                              prefillValue={gmailPassword}
                              placeholder={gmailHasStoredPassword ? 'Stored — leave blank to keep' : '16-character App Password'}
                              disabled={busy || !draft.gmailEnabled || gmailClearPassword}
                              onChangeFunc={(e) => {
                                setGmailPassword(e.target.value);
                                clearErrorsFor(['gmail.appPassword']);
                                setTestEmailResult(null);
                              }}
                            />
                          </div>
                          <div className="pt-ntf-set-check">
                            <LabeledCheckbox
                              id="ntf-set-gmail-password-clear"
                              label="Clear Stored App Password"
                              checked={gmailClearPassword}
                              disabled={busy || !gmailHasStoredPassword}
                              onChange={setGmailClear}
                            />
                          </div>
                          {note(
                            4,
                            'gmail.appPassword',
                            gmailHasStoredPassword
                              ? 'Stored in config.yaml (0600); leave blank to keep the existing password.'
                              : 'Use a 16-character Google App Password (requires 2-Step Verification). Stored in config.yaml (0600), never returned by the API.'
                          )}
                        </div>
                      </div>
                      <div className="pt-ntf-set-row">
                        <label className="pt-ntf-set-label" htmlFor="ntf-set-gmail-to">
                          Send To
                        </label>
                        <div className="pt-ntf-set-field">
                          <div className="pt-ntf-set-control-md">
                            <ClassicyInput
                              id="ntf-set-gmail-to"
                              type="email"
                              prefillValue={draft.gmailTo}
                              placeholder="Leave blank to send to yourself"
                              disabled={busy || !draft.gmailEnabled}
                              onChangeFunc={(e) => patch({ gmailTo: e.target.value }, ['gmail.to'])}
                            />
                          </div>
                          {note(4, 'gmail.to', 'Optional recipient. Leave blank to email your own Gmail address.')}
                        </div>
                      </div>
                      <div className="pt-ntf-set-row">
                        <label className="pt-ntf-set-label" htmlFor="ntf-set-gmail-min-level">
                          Minimum Level
                        </label>
                        <div className="pt-ntf-set-field">
                          <div className="pt-ntf-set-control-md">
                            <ClassicyPopUpMenu
                              id="ntf-set-gmail-min-level"
                              options={GMAIL_LEVEL_OPTIONS}
                              selected={draft.gmailMinLevel}
                              disabled={busy || !draft.gmailEnabled}
                              onChangeFunc={(e) => {
                                const value = e.target.value;
                                if (GMAIL_LEVEL_VALUES.has(value)) {
                                  patch({ gmailMinLevel: value as GmailMinLevel }, ['gmail.minLevel']);
                                }
                              }}
                            />
                          </div>
                          {note(
                            4,
                            'gmail.minLevel',
                            'Only notifications at this level or higher are emailed. Default: Warning and Above.'
                          )}
                        </div>
                      </div>
                      <div className="pt-ntf-set-row">
                        <span className="pt-ntf-set-label">Test Email</span>
                        <div className="pt-ntf-set-field">
                          <div className="pt-ntf-set-test-row">
                            <ClassicyButton
                              id="ntf-set-gmail-test"
                              buttonType="button"
                              margin="sm"
                              padding="sm"
                              disabled={busy || testingEmail}
                              onClickFunc={handleTestEmail}
                            >
                              {testingEmail ? 'Sending…' : 'Send Test Email'}
                            </ClassicyButton>
                          </div>
                          {testEmailResult ? (
                            <div
                              className={testEmailResult.ok ? 'pt-ntf-hint' : 'pt-ntf-error'}
                              role={testEmailResult.ok ? 'status' : 'alert'}
                            >
                              {testEmailResult.text}
                            </div>
                          ) : (
                            <div className="pt-ntf-hint">Uses saved settings. Save your changes before testing.</div>
                          )}
                        </div>
                      </div>
                    </div>
                  ),
                },
              ]}
            />

            {loadError && (
              <div className="pt-ntf-error" role="alert">
                Could not refresh settings: {loadError}
              </div>
            )}
            {saveError && (
              <div className="pt-ntf-error" role="alert">
                {saveError}
              </div>
            )}

            <div className="pt-ntf-set-actions">
              <ClassicyButton buttonType="button" disabled={busy} onClickFunc={onClose}>
                Cancel
              </ClassicyButton>
              <ClassicyButton isDefault buttonType="submit" disabled={busy}>
                {saving ? 'Saving…' : 'Save'}
              </ClassicyButton>
            </div>
          </>
        )}
      </ClassicyForm>
    </ClassicyWindow>
  );
}
