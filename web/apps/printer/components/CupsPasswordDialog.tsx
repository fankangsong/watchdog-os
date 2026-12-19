import { useCallback, useState } from 'react';
import {
  ClassicyButton,
  ClassicyForm,
  ClassicyFormButtonRow,
  ClassicyInput,
  ClassicyWindow,
} from '@classicy/classicy';
import { setPrinterPassword, Unauthorized, type PrinterConnection } from '../../../api';
import { APP_ID, APP_NAME, ICON } from '../lib';

/** 连接 CUPS 次窗：只读展示服务器/用户名，密码草稿仅在点击 Connect 时提交，关闭即丢弃 */
export function CupsPasswordDialog({
  connection,
  onConnected,
  onClose,
  onLogout,
}: {
  connection: PrinterConnection | null;
  onConnected: (hasPassword: boolean) => void;
  onClose: () => void;
  onLogout?: () => void;
}) {
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = useCallback(() => {
    if (busy) return;
    if (!password) {
      setError('Enter the CUPS password.');
      return;
    }
    if (password.length > 1024) {
      setError('The password is too long.');
      return;
    }
    setError('');
    setBusy(true);
    void (async () => {
      try {
        const r = await setPrinterPassword(password);
        onConnected(r.hasPassword);
      } catch (e) {
        if (e instanceof Unauthorized) {
          onLogout?.();
          return;
        }
        setError((e as Error).message || 'Could not connect to CUPS.');
        setBusy(false);
      }
    })();
  }, [busy, password, onConnected, onLogout]);

  const url = connection?.url || '';
  const user = connection?.user || '';

  return (
    <ClassicyWindow
      id="printer-connect-dialog"
      appId={APP_ID}
      title={`Connect to CUPS · ${APP_NAME}`}
      icon={ICON}
      modal
      closable={false}
      zoomable={false}
      collapsable={false}
      resizable={false}
      initialSize={[430, 0]}
      initialPosition={['center', 'center']}
    >
      <ClassicyForm
        layout="dialog"
        className="pt-cups-form"
        onSubmitFunc={handleSubmit}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && !busy) onClose();
        }}
      >
        <div className="pt-cups-info">
          <div className="pt-cups-row">
            <span className="pt-cups-label">CUPS Server</span>
            <span className="pt-cups-value" title={url || undefined}>
              {url || 'Not Configured'}
            </span>
          </div>
          <div className="pt-cups-row">
            <span className="pt-cups-label">User Name</span>
            <span className="pt-cups-value" title={user || undefined}>
              {user || 'Anonymous'}
            </span>
          </div>
        </div>

        <div className="pt-cups-field">
          <ClassicyInput
            id="pt-cups-password"
            labelTitle="Password"
            labelPosition="above"
            type="password"
            analyticsPrivate
            prefillValue={password}
            placeholder="CUPS / Linux account password"
            disabled={busy}
            onChangeFunc={(e) => setPassword(e.target.value)}
          />
          {error ? (
            <div className="pt-cups-error">{error}</div>
          ) : (
            <div className="pt-cups-hint">
              {connection?.hasPassword
                ? 'A password is already set for this session. Enter a new one to replace it.'
                : 'The password is kept in server memory only and is cleared on sign out or restart.'}
            </div>
          )}
        </div>

        <ClassicyFormButtonRow>
          <ClassicyButton disabled={busy} onClickFunc={onClose}>
            Cancel
          </ClassicyButton>
          <ClassicyButton isDefault buttonType="submit" disabled={busy}>
            {busy ? 'Connecting…' : 'Connect'}
          </ClassicyButton>
        </ClassicyFormButtonRow>
      </ClassicyForm>
    </ClassicyWindow>
  );
}
