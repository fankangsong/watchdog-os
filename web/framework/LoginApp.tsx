import { useEffect, useRef, useState, type FormEvent, type Ref } from 'react';
import { fetchHealth, login } from '../api';
import macos9Icon from '../assets/icons/macos9.svg?url';
import './LoginApp.css';

/**
 * 登录页：真实 /api/health 探测 + /api/login 登录。
 * 视觉由同目录 LoginApp.css（.wd-login-* 命名空间）承载，桌面外不依赖 Classicy 主题。
 */

/** 健康探测结果，仅驱动头部状态灯/文案，不拦截登录 */
type ServerState = 'checking' | 'online' | 'offline';
type StatusKind = '' | 'err' | 'ok';
type InvalidField = 'user' | 'pass' | null;

const SERVER_LABEL: Record<ServerState, string> = {
  checking: 'Checking',
  online: 'Online',
  offline: 'Offline',
};
const HINT = 'Press Return to log in';
const STATUS_ID = 'wd-login-status';

function LoginField({
  label,
  type,
  value,
  onChange,
  inputRef,
  autoComplete,
  invalid,
  disabled,
  spellCheck,
}: {
  label: string;
  type: 'text' | 'password';
  value: string;
  onChange: (value: string) => void;
  inputRef: Ref<HTMLInputElement>;
  autoComplete: string;
  invalid: boolean;
  disabled: boolean;
  spellCheck?: boolean;
}) {
  return (
    <label className="wd-login-field">
      <span>{label}</span>
      <input
        ref={inputRef}
        className="wd-login-input"
        type={type}
        value={value}
        autoComplete={autoComplete}
        spellCheck={spellCheck}
        aria-describedby={STATUS_ID}
        aria-invalid={invalid ? 'true' : undefined}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
      />
    </label>
  );
}

export function LoginApp({ onSuccess }: { onSuccess: () => void }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [remember, setRemember] = useState(false);
  const [statusText, setStatusText] = useState(HINT);
  const [statusKind, setStatusKind] = useState<StatusKind>('');
  const [invalidField, setInvalidField] = useState<InvalidField>(null);
  const [busy, setBusy] = useState(false);
  const [server, setServer] = useState<ServerState>('checking');
  const [latency, setLatency] = useState<number | null>(null);
  const usernameRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    document.title = 'WatchDog OS';
    const started = performance.now();
    fetchHealth()
      .then(() => {
        setLatency(Math.round(performance.now() - started));
        setServer('online');
      })
      .catch(() => setServer('offline'));
  }, []);

  // 打开页面即可直接键入
  useEffect(() => {
    usernameRef.current?.focus();
  }, []);

  const say = (text: string, kind: StatusKind = '', invalid: InvalidField = null) => {
    setStatusText(text);
    setStatusKind(kind);
    setInvalidField(invalid);
  };

  const reset = () => {
    setUsername('');
    setPassword('');
    setRemember(false);
    say(HINT);
    usernameRef.current?.focus();
  };

  const clearFieldError = (field: InvalidField) => {
    if (statusKind === 'err' || statusKind === 'ok') say(HINT);
    else if (invalidField === field) setInvalidField(null);
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    const name = username.trim();
    if (!name) {
      say('Enter your user name.', 'err', 'user');
      usernameRef.current?.focus();
      return;
    }
    if (!password) {
      say('Enter your password.', 'err', 'pass');
      passwordRef.current?.focus();
      return;
    }
    setBusy(true);
    setStatusKind('');
    try {
      await login(name, password, remember);
      onSuccess();
    } catch (err) {
      setBusy(false);
      say(err instanceof Error ? err.message : 'Login failed. Retry.', 'err', 'pass');
      passwordRef.current?.focus();
      passwordRef.current?.select();
    }
  };

  const serverClass = server === 'online' ? '' : ` wd-login-${server}`;

  return (
    <div
      className="wd-login-page"
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          reset();
        }
      }}
    >
      <div className="wd-login-window" id="login-win">
        <div className="wd-login-titlebar">
          <div className="wd-login-stripe" />
          <div className="wd-login-title">WATCHDOG OS</div>
          <div className="wd-login-stripe" />
        </div>
        <div className="wd-login-frame">
          <div className="wd-login-body">
            <div className="wd-login-head">
              <img src={macos9Icon} alt="" width={32} height={32} />
              <h1>
                Login
                <small>
                  Server <i className={`wd-login-lamp${serverClass}`} aria-hidden="true" />
                  <span className={`wd-login-state${serverClass}`}>{SERVER_LABEL[server]}</span>
                  {server === 'online' && latency !== null ? ` · ${latency} ms` : ''}
                </small>
              </h1>
            </div>

            <form className="wd-login-form" onSubmit={submit} noValidate aria-busy={busy}>
              <div className="wd-login-fields">
                <LoginField
                  label="User Name"
                  type="text"
                  value={username}
                  onChange={(value) => {
                    setUsername(value);
                    clearFieldError('user');
                  }}
                  inputRef={usernameRef}
                  autoComplete="username"
                  spellCheck={false}
                  invalid={invalidField === 'user'}
                  disabled={busy}
                />
                <LoginField
                  label="Password"
                  type="password"
                  value={password}
                  onChange={(value) => {
                    setPassword(value);
                    clearFieldError('pass');
                  }}
                  inputRef={passwordRef}
                  autoComplete="current-password"
                  invalid={invalidField === 'pass'}
                  disabled={busy}
                />
              </div>

              <label className="wd-login-check wd-login-remember">
                <input
                  type="checkbox"
                  checked={remember}
                  disabled={busy}
                  onChange={(event) => setRemember(event.target.checked)}
                />
                Remember password
              </label>

              <div
                className={`wd-login-status${statusKind ? ` wd-login-${statusKind}` : ''}`}
                id={STATUS_ID}
                role="status"
                aria-live="polite"
              >
                {statusText}
              </div>

              <div className="wd-login-btns">
                <button type="button" disabled={busy} onClick={reset}>
                  Cancel
                </button>
                <button className="wd-login-default" type="submit" disabled={busy}>
                  Login
                </button>
              </div>
            </form>
          </div>
        </div>
      </div>
    </div>
  );
}
