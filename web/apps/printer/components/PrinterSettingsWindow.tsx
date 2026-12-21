import { useEffect, useState, type ReactNode } from 'react';
import {
  ClassicyButton,
  ClassicyCheckbox,
  ClassicyForm,
  ClassicyInput,
  ClassicyWindow,
} from '@classicy/classicy';
import {
  AppConfigError,
  fetchAppConfig,
  saveAppConfig,
  Unauthorized,
  type PrinterAppConfig,
} from '../../../api';
import { parseIntInRange } from '../../../ui/SettingsCommon';
import { APP_ID, ICON } from '../lib';

/** 本地草稿：数字字段保留原始输入串，保存时统一做范围校验 */
interface PrinterDraft {
  enabled: boolean;
  cupsUrl: string;
  cupsUser: string;
  cupsTimeoutMs: string;
  cupsInsecureTls: boolean;
  intervalMs: string;
  historyIntervalMs: string;
  historyLimit: string;
}

type FieldKey = keyof PrinterDraft;
type FieldErrors = Partial<Record<FieldKey | 'cupsPassword', string>>;

const FIELD_KEYS: FieldKey[] = [
  'enabled',
  'cupsUrl',
  'cupsUser',
  'cupsTimeoutMs',
  'cupsInsecureTls',
  'intervalMs',
  'historyIntervalMs',
  'historyLimit',
];

function isFieldKey(value: string): value is FieldKey | 'cupsPassword' {
  return value === 'cupsPassword' || (FIELD_KEYS as string[]).includes(value);
}

/** 留空数字字段回退的默认值（与 config.example.yaml 一致） */
const DEFAULTS = {
  cupsTimeoutMs: 15000,
  intervalMs: 10000,
  historyIntervalMs: 60000,
  historyLimit: 200,
} as const;

function parseNumber(raw: string, min: number, max: number, fallback: number): number | null {
  if (!raw.trim()) return fallback;
  return parseIntInRange(raw, min, max);
}

function toDraft(config: PrinterAppConfig): PrinterDraft {
  return {
    enabled: config.enabled,
    cupsUrl: config.cupsUrl,
    cupsUser: config.cupsUser,
    cupsTimeoutMs: String(config.cupsTimeoutMs),
    cupsInsecureTls: config.cupsInsecureTls,
    intervalMs: String(config.intervalMs),
    historyIntervalMs: String(config.historyIntervalMs),
    historyLimit: String(config.historyLimit),
  };
}

function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/**
 * Printer Settings 窗口：本地草稿 + 显式保存（PUT /api/config/apps/printer）。
 * CUPS URL / 账号 / 密码均持久化在 config.yaml（仅 URL 必填，账号密码可选；
 * 密码为只写 secret，留空保持、勾选可清空；URL 留空表示移除已添加的 CUPS 服务器）。
 */
export function PrinterSettingsWindow({
  onClose,
  onSaved,
  onLogout,
}: {
  onClose: () => void;
  onSaved?: () => void;
  onLogout?: () => void;
}) {
  const [draft, setDraft] = useState<PrinterDraft | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [saveError, setSaveError] = useState('');
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState(false);
  const [restartFields, setRestartFields] = useState<string[]>([]);
  const [hasStoredPassword, setHasStoredPassword] = useState(false);
  const [passwordInput, setPasswordInput] = useState('');
  const [clearPassword, setClearPassword] = useState(false);

  useEffect(() => {
    let alive = true;
    fetchAppConfig('printer')
      .then((res) => {
        if (!alive) return;
        setDraft(toDraft(res.config));
        setHasStoredPassword(res.secrets?.cupsPassword === true);
        setPasswordInput('');
        setClearPassword(false);
        setLoading(false);
      })
      .catch((e: unknown) => {
        if (!alive) return;
        if (e instanceof Unauthorized) {
          onLogout?.();
          setLoading(false);
          return;
        }
        setLoadError(errorText(e));
        setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [onLogout]);

  const patch = (p: Partial<PrinterDraft>) => {
    setDraft((prev) => (prev ? { ...prev, ...p } : prev));
    setFieldErrors((prev) => {
      const keys = Object.keys(p) as FieldKey[];
      if (!keys.some((k) => prev[k])) return prev;
      const next = { ...prev };
      for (const k of keys) delete next[k];
      return next;
    });
    setSaveError('');
  };

  const busy = saving || done;

  const handleSubmit = () => {
    if (!draft || busy) return;

    const errors: FieldErrors = {};

    const cupsUrl = draft.cupsUrl.trim();
    if (cupsUrl.length > 1024) {
      errors.cupsUrl = 'Use at most 1024 characters.';
    } else if (cupsUrl) {
      try {
        const parsed = new URL(cupsUrl);
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw new Error('bad protocol');
      } catch {
        errors.cupsUrl = 'Enter a valid http(s) URL, e.g. http://127.0.0.1:631.';
      }
    }

    const cupsUser = draft.cupsUser.trim();
    if (cupsUser.length > 256) errors.cupsUser = 'Use at most 256 characters.';
    if (!clearPassword && passwordInput.length > 1024) {
      errors.cupsPassword = 'Use at most 1024 characters.';
    }

    const cupsTimeoutMs = parseNumber(draft.cupsTimeoutMs, 1000, 120000, DEFAULTS.cupsTimeoutMs);
    if (cupsTimeoutMs === null) errors.cupsTimeoutMs = 'Enter a whole number from 1000 to 120000.';

    const intervalMs = parseNumber(draft.intervalMs, 5000, 3600000, DEFAULTS.intervalMs);
    if (intervalMs === null) errors.intervalMs = 'Enter a whole number from 5000 to 3600000.';

    const historyIntervalMs = parseNumber(
      draft.historyIntervalMs,
      15000,
      3600000,
      DEFAULTS.historyIntervalMs
    );
    if (historyIntervalMs === null) errors.historyIntervalMs = 'Enter a whole number from 15000 to 3600000.';

    const historyLimit = parseNumber(draft.historyLimit, 1, 500, DEFAULTS.historyLimit);
    if (historyLimit === null) errors.historyLimit = 'Enter a whole number from 1 to 500.';

    setFieldErrors(errors);
    setSaveError('');
    if (
      Object.keys(errors).length > 0 ||
      cupsTimeoutMs === null ||
      intervalMs === null ||
      historyIntervalMs === null ||
      historyLimit === null
    ) {
      return;
    }

    setSaving(true);
    void (async () => {
      try {
        const patch: Record<string, unknown> = {
          enabled: draft.enabled,
          cupsUrl,
          cupsUser,
          cupsTimeoutMs,
          cupsInsecureTls: draft.cupsInsecureTls,
          intervalMs,
          historyIntervalMs,
          historyLimit,
        };
        if (clearPassword) patch.cupsPassword = '';
        else if (passwordInput) patch.cupsPassword = passwordInput;

        const res = await saveAppConfig('printer', patch);
        onSaved?.();
        if (res.restartRequired) {
          setSaving(false);
          setRestartFields(res.restartFields);
          setDone(true);
        } else {
          setSaving(false);
          onClose();
        }
      } catch (e) {
        setSaving(false);
        if (e instanceof Unauthorized) {
          onLogout?.();
          return;
        }
        if (e instanceof AppConfigError && e.field && isFieldKey(e.field)) {
          setFieldErrors({ [e.field]: e.message });
          return;
        }
        setSaveError(errorText(e));
      }
    })();
  };

  /** 字段下方的提示 / 错误（控制面板范式：错误优先，二者只显示其一） */
  const note = (key: FieldKey | 'cupsPassword', hint: ReactNode) => {
    if (fieldErrors[key]) {
      return <div className="pt-print-set-error" role="alert">{fieldErrors[key]}</div>;
    }
    if (!hint) return null;
    return <div className="pt-print-set-hint">{hint}</div>;
  };

  return (
    <ClassicyWindow
      id="printer-settings"
      appId={APP_ID}
      title="Printer Settings"
      icon={ICON}
      closable
      resizable={false}
      zoomable={false}
      collapsable={false}
      scrollable={false}
      backgroundColor="var(--color-system-03)"
      initialSize={[480, 0]}
      initialPosition={['center', 'center']}
      onCloseFunc={onClose}
    >
      <ClassicyForm
        className="pt-print-set-form"
        onSubmitFunc={handleSubmit}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && !saving) onClose();
        }}
      >
        {loading ? (
          <div className="pt-print-set-state">Loading Configuration…</div>
        ) : loadError ? (
          <div className="pt-print-set-error" role="alert">{loadError}</div>
        ) : draft ? (
          <>
            {/* CUPS 分组 */}
            <section className="pt-print-set-group" aria-labelledby="print-set-cups">
              <h2 id="print-set-cups" className="pt-print-set-title">CUPS</h2>
              <div className="pt-print-set-body">
                <div className="pt-print-set-check">
                  <ClassicyCheckbox
                    id="print-set-enabled"
                    label="Enable Printer"
                    checked={draft.enabled}
                    disabled={busy}
                    onClickFunc={(checked) => patch({ enabled: checked })}
                  />
                </div>

                <div className="pt-print-set-row">
                  <label className="pt-print-set-label" htmlFor="print-set-cups-url">CUPS URL</label>
                  <div className="pt-print-set-field">
                    <div className="pt-print-set-control pt-print-set-control-wide">
                      <ClassicyInput
                        id="print-set-cups-url"
                        prefillValue={draft.cupsUrl}
                        placeholder="http://127.0.0.1:631"
                        disabled={busy}
                        onChangeFunc={(e) => patch({ cupsUrl: e.target.value })}
                      />
                    </div>
                    {note('cupsUrl', 'Required To Connect; Empty = No CUPS Server Configured. User Name and Password Are Optional.')}
                  </div>
                </div>

                <div className="pt-print-set-row">
                  <label className="pt-print-set-label" htmlFor="print-set-cups-user">User Name</label>
                  <div className="pt-print-set-field">
                    <div className="pt-print-set-control pt-print-set-control-md">
                      <ClassicyInput
                        id="print-set-cups-user"
                        prefillValue={draft.cupsUser}
                        placeholder="Anonymous"
                        disabled={busy}
                        onChangeFunc={(e) => patch({ cupsUser: e.target.value })}
                      />
                    </div>
                    {note('cupsUser', 'Optional. Empty = anonymous.')}
                  </div>
                </div>

                <div className="pt-print-set-row">
                  <label className="pt-print-set-label" htmlFor="print-set-cups-password">Password</label>
                  <div className="pt-print-set-field">
                    <div className="pt-print-set-control pt-print-set-control-md">
                      <ClassicyInput
                        id="print-set-cups-password"
                        type="password"
                        analyticsPrivate
                        prefillValue={passwordInput}
                        placeholder={hasStoredPassword ? 'Stored — leave blank to keep' : 'Leave blank for anonymous'}
                        disabled={busy || clearPassword}
                        onChangeFunc={(e) => {
                          setPasswordInput(e.target.value);
                          setFieldErrors((prev) => {
                            if (!prev.cupsPassword) return prev;
                            const next = { ...prev };
                            delete next.cupsPassword;
                            return next;
                          });
                          setSaveError('');
                        }}
                      />
                    </div>
                    <div className="pt-print-set-check">
                      <ClassicyCheckbox
                        id="print-set-cups-password-clear"
                        label="Clear Stored Password"
                        checked={clearPassword}
                        disabled={busy || !hasStoredPassword}
                        onClickFunc={(checked) => {
                          setClearPassword(checked);
                          setFieldErrors((prev) => {
                            if (!prev.cupsPassword) return prev;
                            const next = { ...prev };
                            delete next.cupsPassword;
                            return next;
                          });
                        }}
                      />
                    </div>
                    {note(
                      'cupsPassword',
                      hasStoredPassword
                        ? 'Stored In config.yaml (0600); Leave Blank To Keep The Existing Password.'
                        : 'Optional. Stored In config.yaml (0600) And Never Returned By The API. Leave Blank For Anonymous.'
                    )}
                  </div>
                </div>

                <div className="pt-print-set-row">
                  <label className="pt-print-set-label" htmlFor="print-set-cups-timeout">Timeout (ms)</label>
                  <div className="pt-print-set-field">
                    <div className="pt-print-set-control pt-print-set-control-sm">
                      <ClassicyInput
                        id="print-set-cups-timeout"
                        prefillValue={draft.cupsTimeoutMs}
                        placeholder="15000"
                        disabled={busy}
                        onChangeFunc={(e) => patch({ cupsTimeoutMs: e.target.value })}
                      />
                    </div>
                    {note('cupsTimeoutMs', '1000–120000 ms. Empty = 15000.')}
                  </div>
                </div>

                <div className="pt-print-set-check">
                  <ClassicyCheckbox
                    id="print-set-cups-insecure"
                    label="Insecure TLS"
                    checked={draft.cupsInsecureTls}
                    disabled={busy}
                    onClickFunc={(checked) => patch({ cupsInsecureTls: checked })}
                  />
                </div>
                {note('cupsInsecureTls', 'Skip TLS certificate verification for HTTPS CUPS servers.')}
              </div>
            </section>

            {/* Monitoring 分组 */}
            <section className="pt-print-set-group" aria-labelledby="print-set-monitoring">
              <h2 id="print-set-monitoring" className="pt-print-set-title">Monitoring</h2>
              <div className="pt-print-set-body">
                <div className="pt-print-set-row">
                  <label className="pt-print-set-label" htmlFor="print-set-interval">Poll Interval (ms)</label>
                  <div className="pt-print-set-field">
                    <div className="pt-print-set-control pt-print-set-control-md">
                      <ClassicyInput
                        id="print-set-interval"
                        prefillValue={draft.intervalMs}
                        placeholder="10000"
                        disabled={busy}
                        onChangeFunc={(e) => patch({ intervalMs: e.target.value })}
                      />
                    </div>
                    {note('intervalMs', '5000–3600000 ms. Empty = 10000. Restart WatchDog OS after change.')}
                  </div>
                </div>

                <div className="pt-print-set-row">
                  <label className="pt-print-set-label" htmlFor="print-set-history-interval">History Interval (ms)</label>
                  <div className="pt-print-set-field">
                    <div className="pt-print-set-control pt-print-set-control-md">
                      <ClassicyInput
                        id="print-set-history-interval"
                        prefillValue={draft.historyIntervalMs}
                        placeholder="60000"
                        disabled={busy}
                        onChangeFunc={(e) => patch({ historyIntervalMs: e.target.value })}
                      />
                    </div>
                    {note('historyIntervalMs', '15000–3600000 ms. Empty = 60000. Restart WatchDog OS after change.')}
                  </div>
                </div>

                <div className="pt-print-set-row">
                  <label className="pt-print-set-label" htmlFor="print-set-history-limit">History Limit</label>
                  <div className="pt-print-set-field">
                    <div className="pt-print-set-control pt-print-set-control-sm">
                      <ClassicyInput
                        id="print-set-history-limit"
                        prefillValue={draft.historyLimit}
                        placeholder="200"
                        disabled={busy}
                        onChangeFunc={(e) => patch({ historyLimit: e.target.value })}
                      />
                    </div>
                    {note('historyLimit', '1–500 entries. Empty = 200.')}
                  </div>
                </div>
              </div>
            </section>

            <div className="pt-print-set-foot">
              {restartFields.length > 0 && (
                <div className="pt-print-set-hint" role="status">
                  Restart WatchDog OS to apply: {restartFields.join(', ')}
                </div>
              )}
              {saveError && (
                <div className="pt-print-set-error" role="alert">{saveError}</div>
              )}
              <div className="pt-print-set-actions">
                {done ? (
                  <ClassicyButton isDefault onClickFunc={onClose}>Done</ClassicyButton>
                ) : (
                  <>
                    <ClassicyButton disabled={saving} onClickFunc={onClose}>Cancel</ClassicyButton>
                    <ClassicyButton isDefault buttonType="submit" disabled={saving || !draft}>
                      {saving ? 'Saving…' : 'Save'}
                    </ClassicyButton>
                  </>
                )}
              </div>
            </div>
          </>
        ) : (
          <div className="pt-print-set-foot">
            <div className="pt-print-set-actions">
              <ClassicyButton isDefault onClickFunc={onClose}>Close</ClassicyButton>
            </div>
          </div>
        )}
      </ClassicyForm>
    </ClassicyWindow>
  );
}
