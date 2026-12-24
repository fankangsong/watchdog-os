import { useEffect, useState, type ReactNode } from 'react';
import {
  ClassicyButton,
  ClassicyCheckbox,
  ClassicyForm,
  ClassicyInput,
  ClassicyWindow,
  type ClassicyMenuItem,
} from '@classicy/classicy';
import { AppConfigError, fetchAppConfig, saveAppConfig, Unauthorized, type CertsAppConfig } from '../../../api';
import { parseIntInRange } from '../../../ui/SettingsCommon';
import { APP_ID, ICON } from '../lib';

/** 本地草稿：数字字段保留原始输入串，保存时统一做范围校验 */
interface CertsDraft {
  enabled: boolean;
  workspaceDir: string;
  acmeHome: string;
  domainsText: string;
  warnDays: string;
  criticalDays: string;
  intervalMs: string;
  probeTimeoutMs: string;
  historyLimit: string;
  renewTimeoutMs: string;
  npmEnabled: boolean;
  npmUrl: string;
  npmUser: string;
  npmTimeoutMs: string;
}

type FieldKey = keyof CertsDraft;
type FieldErrors = Partial<Record<FieldKey | 'npmPassword', string>>;

/** 留空数字字段回退的默认值（与 config.example.yaml 一致） */
const DEFAULTS = {
  warnDays: 30,
  criticalDays: 14,
  intervalMs: 60000,
  probeTimeoutMs: 5000,
  historyLimit: 300,
  renewTimeoutMs: 600000,
  npmTimeoutMs: 10000,
} as const;

function parseNumber(raw: string, min: number, max: number, fallback: number): number | null {
  if (!raw.trim()) return fallback;
  return parseIntInRange(raw, min, max);
}

function toDraft(config: CertsAppConfig): CertsDraft {
  return {
    enabled: config.enabled,
    workspaceDir: config.workspaceDir,
    acmeHome: config.acmeHome,
    domainsText: config.domains.join('\n'),
    warnDays: String(config.warnDays),
    criticalDays: String(config.criticalDays),
    intervalMs: String(config.intervalMs),
    probeTimeoutMs: String(config.probeTimeoutMs),
    historyLimit: String(config.historyLimit),
    renewTimeoutMs: String(config.renewTimeoutMs),
    npmEnabled: config.npm.enabled,
    npmUrl: config.npm.url,
    npmUser: config.npm.user,
    npmTimeoutMs: String(config.npm.timeoutMs),
  };
}

function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** 域名输入逐行解析："domain" 或 "domain:port"（端口 1–65535） */
function parseDomains(text: string): { domains: string[]; error?: string } {
  const out: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const m = /^([A-Za-z0-9._-]+)(?::(\d{1,5}))?$/.exec(line);
    const port = m && m[2] ? Number(m[2]) : 0;
    if (!m || !m[1].includes('.') || (m[2] !== undefined && (port < 1 || port > 65535))) {
      return { domains: out, error: `Invalid entry “${line}” — use domain or domain:port.` };
    }
    if (!out.includes(line)) out.push(line);
  }
  if (out.length === 0) return { domains: out, error: 'Enter at least one domain.' };
  return { domains: out };
}

/**
 * Certificates Settings 窗口：参考官方控制面板范式（基准配方 web/apps/layout Settings，
 * docs/design-guide.md §9/§14）——灰底 + 2px groove 分组 + 压线分组标题 + 三档控件宽。
 * 本地草稿 + 显式保存（PUT /api/config/apps/certs）；npm.password 为只写 secret：
 * 留空保持、勾选 Clear 清空；所有字段热生效（无 restartRequired）。
 */
export function CertsSettingsWindow({
  appMenu,
  onClose,
  onSaved,
  onLogout,
}: {
  appMenu?: ClassicyMenuItem[];
  onClose: () => void;
  onSaved?: () => void;
  onLogout?: () => void;
}) {
  const [draft, setDraft] = useState<CertsDraft | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [saveError, setSaveError] = useState('');
  const [saving, setSaving] = useState(false);
  const [hasStoredPassword, setHasStoredPassword] = useState(false);
  const [passwordInput, setPasswordInput] = useState('');
  const [clearPassword, setClearPassword] = useState(false);

  useEffect(() => {
    let alive = true;
    fetchAppConfig('certs')
      .then((res) => {
        if (!alive) return;
        setDraft(toDraft(res.config));
        setHasStoredPassword(res.secrets?.['npm.password'] === true);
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

  const patch = (p: Partial<CertsDraft>) => {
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

  const busy = saving;

  const handleSubmit = () => {
    if (!draft || busy) return;
    const errors: FieldErrors = {};

    const workspaceDir = draft.workspaceDir.trim();
    if (workspaceDir.length > 1024) errors.workspaceDir = 'Use at most 1024 characters.';
    const acmeHome = draft.acmeHome.trim();
    if (acmeHome.length > 1024) errors.acmeHome = 'Use at most 1024 characters.';

    const parsedDomains = parseDomains(draft.domainsText);
    if (parsedDomains.error) errors.domainsText = parsedDomains.error;

    const warnDays = parseNumber(draft.warnDays, 1, 365, DEFAULTS.warnDays);
    if (warnDays === null) errors.warnDays = 'Enter a whole number from 1 to 365.';
    const criticalDays = parseNumber(draft.criticalDays, 1, 365, DEFAULTS.criticalDays);
    if (criticalDays === null) errors.criticalDays = 'Enter a whole number from 1 to 365.';
    if (warnDays != null && criticalDays != null && criticalDays > warnDays) {
      errors.criticalDays = 'Must not exceed Warn Days.';
    }

    const intervalMs = parseNumber(draft.intervalMs, 30000, 3600000, DEFAULTS.intervalMs);
    if (intervalMs === null) errors.intervalMs = 'Enter a whole number from 30000 to 3600000.';
    const probeTimeoutMs = parseNumber(draft.probeTimeoutMs, 1000, 30000, DEFAULTS.probeTimeoutMs);
    if (probeTimeoutMs === null) errors.probeTimeoutMs = 'Enter a whole number from 1000 to 30000.';
    const historyLimit = parseNumber(draft.historyLimit, 50, 2000, DEFAULTS.historyLimit);
    if (historyLimit === null) errors.historyLimit = 'Enter a whole number from 50 to 2000.';
    const renewTimeoutMs = parseNumber(draft.renewTimeoutMs, 60000, 1800000, DEFAULTS.renewTimeoutMs);
    if (renewTimeoutMs === null) errors.renewTimeoutMs = 'Enter a whole number from 60000 to 1800000.';

    const npmUrl = draft.npmUrl.trim();
    if (npmUrl) {
      try {
        const parsed = new URL(npmUrl);
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw new Error('bad protocol');
      } catch {
        errors.npmUrl = 'Enter a valid http(s) URL, e.g. http://192.168.100.2:81.';
      }
    }
    if (draft.npmEnabled && !npmUrl) errors.npmUrl = 'URL is required when live comparison is enabled.';
    const npmTimeoutMs = parseNumber(draft.npmTimeoutMs, 1000, 60000, DEFAULTS.npmTimeoutMs);
    if (npmTimeoutMs === null) errors.npmTimeoutMs = 'Enter a whole number from 1000 to 60000.';
    if (!clearPassword && passwordInput.length > 1024) errors.npmPassword = 'Use at most 1024 characters.';

    setFieldErrors(errors);
    setSaveError('');
    if (
      Object.keys(errors).length > 0 ||
      warnDays == null ||
      criticalDays == null ||
      intervalMs == null ||
      probeTimeoutMs == null ||
      historyLimit == null ||
      renewTimeoutMs == null ||
      npmTimeoutMs == null
    ) {
      return;
    }

    setSaving(true);
    void (async () => {
      try {
        const patchBody: Record<string, unknown> = {
          enabled: draft.enabled,
          workspaceDir,
          acmeHome,
          domains: parsedDomains.domains,
          warnDays,
          criticalDays,
          intervalMs,
          probeTimeoutMs,
          historyLimit,
          renewTimeoutMs,
          npm: {
            enabled: draft.npmEnabled,
            url: npmUrl,
            user: draft.npmUser.trim(),
            timeoutMs: npmTimeoutMs,
          },
        };
        if (clearPassword) (patchBody.npm as Record<string, unknown>).password = '';
        else if (passwordInput) (patchBody.npm as Record<string, unknown>).password = passwordInput;

        await saveAppConfig('certs', patchBody);
        onSaved?.();
        setSaving(false);
        onClose();
      } catch (e) {
        setSaving(false);
        if (e instanceof Unauthorized) {
          onLogout?.();
          return;
        }
        if (e instanceof AppConfigError && e.field) {
          const field = e.field.replace('npm.', 'npm');
          setFieldErrors({ [field === 'npmpassword' ? 'npmPassword' : field]: e.message });
          return;
        }
        setSaveError(errorText(e));
      }
    })();
  };

  /** 字段下方的提示 / 错误（控制面板范式：错误优先，二者只显示其一） */
  const note = (key: FieldKey | 'npmPassword', hint: ReactNode) => {
    if (fieldErrors[key]) {
      return <div className="pt-cert-set-error" role="alert">{fieldErrors[key]}</div>;
    }
    if (!hint) return null;
    return <div className="pt-cert-set-hint">{hint}</div>;
  };

  return (
    <ClassicyWindow
      id="certs-settings"
      appId={APP_ID}
      title="Certificates Settings"
      icon={ICON}
      closable
      resizable={false}
      zoomable={false}
      collapsable={false}
      scrollable="whenCapped"
      backgroundColor="var(--color-system-03)"
      initialSize={[520, 0]}
      initialPosition={['center', 'center']}
      appMenu={appMenu}
      onCloseFunc={onClose}
    >
      <ClassicyForm
        className="pt-cert-settings-form"
        onSubmitFunc={handleSubmit}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && !saving) onClose();
        }}
      >
        {loading ? (
          <div className="pt-cert-set-state">Loading Configuration…</div>
        ) : loadError ? (
          <div className="pt-cert-set-error" role="alert">{loadError}</div>
        ) : draft ? (
          <>
            <section className="pt-cert-set-group" aria-labelledby="cert-set-monitoring">
              <h2 id="cert-set-monitoring" className="pt-cert-set-title">Monitoring</h2>
              <div className="pt-cert-set-body">
                <div className="pt-cert-set-check">
                  <ClassicyCheckbox
                    id="cert-set-enabled"
                    label="Enable Certificates"
                    checked={draft.enabled}
                    disabled={busy}
                    onClickFunc={(checked) => patch({ enabled: checked })}
                  />
                </div>

                <div className="pt-cert-set-row">
                  <label className="pt-cert-set-label" htmlFor="cert-set-workspace">renew-ssl Directory</label>
                  <div className="pt-cert-set-field">
                    <div className="pt-cert-set-control pt-cert-set-control-wide">
                      <ClassicyInput
                        id="cert-set-workspace"
                        prefillValue={draft.workspaceDir}
                        placeholder="/srv/webdav/data/code-server/workspace/renew-ssl"
                        disabled={busy}
                        onChangeFunc={(e) => patch({ workspaceDir: e.target.value })}
                      />
                    </div>
                    {note('workspaceDir', 'Contains renew.log / npm-sync.log / syno-sync.log And renew.sh.')}
                  </div>
                </div>

                <div className="pt-cert-set-row">
                  <label className="pt-cert-set-label" htmlFor="cert-set-acmehome">acme.sh Home</label>
                  <div className="pt-cert-set-field">
                    <div className="pt-cert-set-control pt-cert-set-control-wide">
                      <ClassicyInput
                        id="cert-set-acmehome"
                        prefillValue={draft.acmeHome}
                        placeholder="Empty = ~/.acme.sh"
                        disabled={busy}
                        onChangeFunc={(e) => patch({ acmeHome: e.target.value })}
                      />
                    </div>
                    {note('acmeHome', 'Reads <domain>_ecc/<domain>.cer And .conf From Here.')}
                  </div>
                </div>

                <div className="pt-cert-set-row">
                  <label className="pt-cert-set-label" htmlFor="cert-set-domains">Domains</label>
                  <div className="pt-cert-set-field">
                    <textarea
                      id="cert-set-domains"
                      className="pt-cert-set-textarea"
                      rows={4}
                      value={draft.domainsText}
                      placeholder={'memos.imcolin.fan:4433\nnas.imcolin.fan:4433\nimcolin.fan:443'}
                      disabled={busy}
                      onChange={(e) => patch({ domainsText: e.target.value })}
                    />
                    {note('domainsText', 'One Per Line: domain Or domain:port (Default 443). Domains Without A Local acme.sh Cert Are Probe-Only.')}
                  </div>
                </div>

                <div className="pt-cert-set-row">
                  <label className="pt-cert-set-label" htmlFor="cert-set-warn">Warn Days</label>
                  <div className="pt-cert-set-field">
                    <div className="pt-cert-set-control pt-cert-set-control-sm">
                      <ClassicyInput
                        id="cert-set-warn"
                        prefillValue={draft.warnDays}
                        placeholder="30"
                        disabled={busy}
                        onChangeFunc={(e) => patch({ warnDays: e.target.value })}
                      />
                    </div>
                    {note('warnDays', '1–365 Days. Empty = 30.')}
                  </div>
                </div>

                <div className="pt-cert-set-row">
                  <label className="pt-cert-set-label" htmlFor="cert-set-critical">Critical Days</label>
                  <div className="pt-cert-set-field">
                    <div className="pt-cert-set-control pt-cert-set-control-sm">
                      <ClassicyInput
                        id="cert-set-critical"
                        prefillValue={draft.criticalDays}
                        placeholder="14"
                        disabled={busy}
                        onChangeFunc={(e) => patch({ criticalDays: e.target.value })}
                      />
                    </div>
                    {note('criticalDays', '1–365 Days, Must Not Exceed Warn Days. Empty = 14.')}
                  </div>
                </div>

                <div className="pt-cert-set-row">
                  <label className="pt-cert-set-label" htmlFor="cert-set-interval">Interval (ms)</label>
                  <div className="pt-cert-set-field">
                    <div className="pt-cert-set-control pt-cert-set-control-md">
                      <ClassicyInput
                        id="cert-set-interval"
                        prefillValue={draft.intervalMs}
                        placeholder="60000"
                        disabled={busy}
                        onChangeFunc={(e) => patch({ intervalMs: e.target.value })}
                      />
                    </div>
                    {note('intervalMs', '30000–3600000 ms. Empty = 60000. Applies Immediately.')}
                  </div>
                </div>

                <div className="pt-cert-set-row">
                  <label className="pt-cert-set-label" htmlFor="cert-set-probe-timeout">Probe Timeout (ms)</label>
                  <div className="pt-cert-set-field">
                    <div className="pt-cert-set-control pt-cert-set-control-sm">
                      <ClassicyInput
                        id="cert-set-probe-timeout"
                        prefillValue={draft.probeTimeoutMs}
                        placeholder="5000"
                        disabled={busy}
                        onChangeFunc={(e) => patch({ probeTimeoutMs: e.target.value })}
                      />
                    </div>
                    {note('probeTimeoutMs', '1000–30000 ms. Empty = 5000.')}
                  </div>
                </div>

                <div className="pt-cert-set-row">
                  <label className="pt-cert-set-label" htmlFor="cert-set-history-limit">History Limit</label>
                  <div className="pt-cert-set-field">
                    <div className="pt-cert-set-control pt-cert-set-control-sm">
                      <ClassicyInput
                        id="cert-set-history-limit"
                        prefillValue={draft.historyLimit}
                        placeholder="300"
                        disabled={busy}
                        onChangeFunc={(e) => patch({ historyLimit: e.target.value })}
                      />
                    </div>
                    {note('historyLimit', '50–2000 Entries. Empty = 300.')}
                  </div>
                </div>

                <div className="pt-cert-set-row">
                  <label className="pt-cert-set-label" htmlFor="cert-set-renew-timeout">Renewal Timeout (ms)</label>
                  <div className="pt-cert-set-field">
                    <div className="pt-cert-set-control pt-cert-set-control-md">
                      <ClassicyInput
                        id="cert-set-renew-timeout"
                        prefillValue={draft.renewTimeoutMs}
                        placeholder="600000"
                        disabled={busy}
                        onChangeFunc={(e) => patch({ renewTimeoutMs: e.target.value })}
                      />
                    </div>
                    {note('renewTimeoutMs', '60000–1800000 ms. Empty = 600000. A Real Renewal (DNS-01) Can Take Minutes.')}
                  </div>
                </div>
              </div>
            </section>

            <section className="pt-cert-set-group" aria-labelledby="cert-set-npm">
              <h2 id="cert-set-npm" className="pt-cert-set-title">Nginx Proxy Manager</h2>
              <div className="pt-cert-set-body">
                <div className="pt-cert-set-check">
                  <ClassicyCheckbox
                    id="cert-set-npm-enabled"
                    label="Live Hash Comparison"
                    checked={draft.npmEnabled}
                    disabled={busy}
                    onClickFunc={(checked) => patch({ npmEnabled: checked })}
                  />
                </div>
                {note('npmEnabled', 'Compares The NPM-Served Certificate Hash With The Local One (10-Minute Cache).')}

                <div className="pt-cert-set-row">
                  <label className="pt-cert-set-label" htmlFor="cert-set-npm-url">NPM URL</label>
                  <div className="pt-cert-set-field">
                    <div className="pt-cert-set-control pt-cert-set-control-wide">
                      <ClassicyInput
                        id="cert-set-npm-url"
                        prefillValue={draft.npmUrl}
                        placeholder="http://192.168.100.2:81"
                        disabled={busy}
                        onChangeFunc={(e) => patch({ npmUrl: e.target.value })}
                      />
                    </div>
                    {note('npmUrl', 'Required When Live Comparison Is Enabled.')}
                  </div>
                </div>

                <div className="pt-cert-set-row">
                  <label className="pt-cert-set-label" htmlFor="cert-set-npm-user">User Name</label>
                  <div className="pt-cert-set-field">
                    <div className="pt-cert-set-control pt-cert-set-control-md">
                      <ClassicyInput
                        id="cert-set-npm-user"
                        prefillValue={draft.npmUser}
                        placeholder="NPM Admin Account"
                        disabled={busy}
                        onChangeFunc={(e) => patch({ npmUser: e.target.value })}
                      />
                    </div>
                    {note('npmUser', 'NPM Login Account (Not The DSM Account).')}
                  </div>
                </div>

                <div className="pt-cert-set-row">
                  <label className="pt-cert-set-label" htmlFor="cert-set-npm-password">Password</label>
                  <div className="pt-cert-set-field">
                    <div className="pt-cert-set-control pt-cert-set-control-md">
                      <ClassicyInput
                        id="cert-set-npm-password"
                        type="password"
                        analyticsPrivate
                        prefillValue={passwordInput}
                        placeholder={hasStoredPassword ? 'Stored — leave blank to keep' : 'NPM Password'}
                        disabled={busy || clearPassword}
                        onChangeFunc={(e) => {
                          setPasswordInput(e.target.value);
                          setFieldErrors((prev) => {
                            if (!prev.npmPassword) return prev;
                            const next = { ...prev };
                            delete next.npmPassword;
                            return next;
                          });
                          setSaveError('');
                        }}
                      />
                    </div>
                    <div className="pt-cert-set-check">
                      <ClassicyCheckbox
                        id="cert-set-npm-password-clear"
                        label="Clear Stored Password"
                        checked={clearPassword}
                        disabled={busy || !hasStoredPassword}
                        onClickFunc={(checked) => {
                          setClearPassword(checked);
                          setFieldErrors((prev) => {
                            if (!prev.npmPassword) return prev;
                            const next = { ...prev };
                            delete next.npmPassword;
                            return next;
                          });
                        }}
                      />
                    </div>
                    {note(
                      'npmPassword',
                      hasStoredPassword
                        ? 'Stored In config.yaml (0600); Leave Blank To Keep The Existing Password.'
                        : 'Stored In config.yaml (0600) And Never Returned By The API.'
                    )}
                  </div>
                </div>

                <div className="pt-cert-set-row">
                  <label className="pt-cert-set-label" htmlFor="cert-set-npm-timeout">Timeout (ms)</label>
                  <div className="pt-cert-set-field">
                    <div className="pt-cert-set-control pt-cert-set-control-sm">
                      <ClassicyInput
                        id="cert-set-npm-timeout"
                        prefillValue={draft.npmTimeoutMs}
                        placeholder="10000"
                        disabled={busy}
                        onChangeFunc={(e) => patch({ npmTimeoutMs: e.target.value })}
                      />
                    </div>
                    {note('npmTimeoutMs', '1000–60000 ms. Empty = 10000.')}
                  </div>
                </div>
              </div>
            </section>

            {saveError && (
              <div className="pt-cert-set-error" role="alert">{saveError}</div>
            )}

            <div className="pt-cert-set-actions">
              <ClassicyButton disabled={saving} onClickFunc={onClose}>Cancel</ClassicyButton>
              <ClassicyButton isDefault buttonType="submit" disabled={saving || !draft}>
                {saving ? 'Saving…' : 'Save'}
              </ClassicyButton>
            </div>
          </>
        ) : (
          <div className="pt-cert-set-actions">
            <ClassicyButton isDefault onClickFunc={onClose}>Close</ClassicyButton>
          </div>
        )}
      </ClassicyForm>
    </ClassicyWindow>
  );
}
