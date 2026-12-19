import { useCallback, useEffect, useState } from 'react';
import {
  ClassicyButton,
  ClassicyForm,
  ClassicyFormButtonRow,
  ClassicyInput,
  ClassicyWindow,
} from '@classicy/classicy';
import {
  AppConfigError,
  fetchAppConfig,
  refreshPrinterState,
  saveAppConfig,
  Unauthorized,
  type PrinterState,
} from '../../../api';
import { SettingsError, SettingsHint } from '../../../ui/SettingsCommon';
import { APP_ID, APP_NAME, ICON } from '../lib';

const DEFAULT_CUPS_URL = 'http://127.0.0.1:631';

function urlError(raw: string): string | null {
  const s = raw.trim();
  if (!s) return 'CUPS URL is required.';
  if (s.length > 1024) return 'The URL is too long.';
  try {
    const u = new URL(s);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('bad protocol');
  } catch {
    return 'Enter a valid http(s) URL, e.g. http://127.0.0.1:631.';
  }
  return null;
}

/**
 * Add CUPS Server 引导对话框：仅 CUPS URL 必填，用户名与密码可选（匿名访问或只读监控也可用）。
 * 配置持久化到 config.yaml；保存会把 apps.printer.printers 重置为 null（恢复管理该服务器全部打印机），
 * 并调用 /api/printer/refresh 立即探活，成功才关闭并刷新打印机列表。
 */
export function CupsServerDialog({
  onConnected,
  onSaved,
  onClose,
  onLogout,
}: {
  onConnected: (snapshot: PrinterState) => void;
  onSaved?: () => void;
  onClose: () => void;
  onLogout?: () => void;
}) {
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [url, setUrl] = useState(DEFAULT_CUPS_URL);
  const [user, setUser] = useState('');
  const [password, setPassword] = useState('');
  const [hasStoredPassword, setHasStoredPassword] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const loadConfig = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      const res = await fetchAppConfig('printer');
      setUrl(res.config.cupsUrl || DEFAULT_CUPS_URL);
      setUser(res.config.cupsUser || '');
      setHasStoredPassword(res.secrets?.cupsPassword === true);
      setLoading(false);
    } catch (e) {
      if (e instanceof Unauthorized) {
        onLogout?.();
        return;
      }
      setLoadError(e instanceof Error ? e.message : String(e));
      setLoading(false);
    }
  }, [onLogout]);

  useEffect(() => {
    void loadConfig();
  }, [loadConfig]);

  const clearFieldError = (key: string) => {
    setFieldErrors((prev) => {
      if (!(key in prev)) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
    setError('');
  };

  const handleSubmit = () => {
    if (busy || loading || loadError) return;
    const errs: Record<string, string> = {};
    const urlErr = urlError(url);
    if (urlErr) errs.cupsUrl = urlErr;
    const trimmedUser = user.trim();
    if (trimmedUser.length > 256) errs.cupsUser = 'User Name is too long.';
    if (password.length > 1024) errs.cupsPassword = 'The password is too long.';
    setFieldErrors(errs);
    setError('');
    if (Object.keys(errs).length > 0) return;

    const patch: Record<string, unknown> = {
      enabled: true,
      cupsUrl: url.trim(),
      cupsUser: trimmedUser,
      // 保存 CUPS 服务器时恢复管理该服务器上的全部打印机（可重新显示此前从 Printer 移除的打印机）
      printers: null,
    };
    if (password) patch.cupsPassword = password;

    setBusy(true);
    void (async () => {
      try {
        const saved = await saveAppConfig('printer', patch);
        setHasStoredPassword(saved.secrets?.cupsPassword === true);
        const snapshot = await refreshPrinterState();
        if (snapshot.available && !snapshot.error) {
          setBusy(false);
          onConnected(snapshot);
          return;
        }
        setBusy(false);
        onSaved?.();
        setError(snapshot.error || 'CUPS Unavailable. Check The URL (And User Name / Password If Required).');
      } catch (e) {
        setBusy(false);
        if (e instanceof Unauthorized) {
          onLogout?.();
          return;
        }
        onSaved?.();
        if (e instanceof AppConfigError && e.field) {
          setFieldErrors((prev) => ({ ...prev, [e.field!]: e.message }));
        } else {
          setError(e instanceof Error ? e.message : String(e));
        }
      }
    })();
  };

  return (
    <ClassicyWindow
      id="printer-cups-dialog"
      appId={APP_ID}
      title={`Add CUPS Server · ${APP_NAME}`}
      icon={ICON}
      modal
      closable={false}
      zoomable={false}
      collapsable={false}
      resizable={false}
      initialSize={[460, 0]}
      initialPosition={['center', 'center']}
    >
      <ClassicyForm
        layout="dialog"
        className="pt-cups-form"
        onSubmitFunc={(e) => {
          e.preventDefault();
          handleSubmit();
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && !busy) onClose();
        }}
      >
        {loading ? (
          <SettingsHint>Loading CUPS Configuration…</SettingsHint>
        ) : loadError ? (
          <>
            <SettingsError>{loadError}</SettingsError>
            <ClassicyFormButtonRow>
              <ClassicyButton onClickFunc={onClose}>Cancel</ClassicyButton>
              <ClassicyButton isDefault onClickFunc={() => void loadConfig()}>
                Retry
              </ClassicyButton>
            </ClassicyFormButtonRow>
          </>
        ) : (
          <>
            <SettingsHint>
              Enter The CUPS Server URL To Add The Server And Fetch Printers. User Name And Password Are Optional. Saving Restores Management Of All Printers On The CUPS Server.
            </SettingsHint>
            <div className="pt-cups-field">
              <ClassicyInput
                id="pt-cups-url"
                labelTitle="CUPS URL"
                labelPosition="above"
                prefillValue={url}
                placeholder={DEFAULT_CUPS_URL}
                disabled={busy}
                onChangeFunc={(e) => {
                  setUrl(e.target.value);
                  clearFieldError('cupsUrl');
                }}
              />
              {fieldErrors.cupsUrl && <div className="pt-cups-error">{fieldErrors.cupsUrl}</div>}
            </div>
            <div className="pt-cups-field">
              <ClassicyInput
                id="pt-cups-user"
                labelTitle="User Name (Optional)"
                labelPosition="above"
                prefillValue={user}
                placeholder="Optional — CUPS / Linux account"
                disabled={busy}
                onChangeFunc={(e) => {
                  setUser(e.target.value);
                  clearFieldError('cupsUser');
                }}
              />
              {fieldErrors.cupsUser && <div className="pt-cups-error">{fieldErrors.cupsUser}</div>}
            </div>
            <div className="pt-cups-field">
              <ClassicyInput
                id="pt-cups-password"
                labelTitle="Password (Optional)"
                labelPosition="above"
                type="password"
                analyticsPrivate
                prefillValue={password}
                placeholder={hasStoredPassword ? 'Stored — leave blank to keep' : 'Optional — CUPS / Linux account password'}
                disabled={busy}
                onChangeFunc={(e) => {
                  setPassword(e.target.value);
                  clearFieldError('cupsPassword');
                }}
              />
              {fieldErrors.cupsPassword ? (
                <div className="pt-cups-error">{fieldErrors.cupsPassword}</div>
              ) : (
                <div className="pt-cups-hint">
                  {hasStoredPassword
                    ? 'A Password Is Already Stored In config.yaml. Enter A New One To Replace It.'
                    : 'Optional. Anonymous Access Works For Read-Only Monitoring; Stored In config.yaml (0600), Never Returned By The API.'}
                </div>
              )}
            </div>
            {error && <div className="pt-cups-error">{error}</div>}
            <ClassicyFormButtonRow>
              <ClassicyButton disabled={busy} onClickFunc={onClose}>
                Cancel
              </ClassicyButton>
              <ClassicyButton isDefault buttonType="submit" disabled={busy}>
                {busy ? 'Connecting…' : 'Connect'}
              </ClassicyButton>
            </ClassicyFormButtonRow>
          </>
        )}
      </ClassicyForm>
    </ClassicyWindow>
  );
}
