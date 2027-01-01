import { useEffect, useRef, useState, type CSSProperties, type FormEvent } from 'react';
import { fetchHealth, login } from '../api';
import macos9Icon from '../assets/icons/macos9.svg?url';
import desktopPattern from '../assets/mac-os-default.png?url';

/**
 * 登录页视觉按 Platinum 窗口铬规范实现：
 * 同一套 Platinum 窗口铬、字段排版、复选框、按钮组与状态行，样式集中在本文件自有
 * 命名空间（.wd-login-*），不覆盖任何 .classicy* 选择器。业务行为仍是真实的
 * /api/health 探测 + /api/login 登录。
 */

/** 健康探测结果，仅驱动头部状态灯/文案，不拦截登录 */
type ServerState = 'checking' | 'online' | 'offline';
const SERVER_LABEL: Record<ServerState, string> = {
  checking: 'Checking',
  online: 'Online',
  offline: 'Offline',
};

type StatusKind = '' | 'err' | 'ok';
type InvalidField = 'user' | 'pass' | null;
const HINT = 'Press Return to log in';

// 共享样式块（tokens/chrome/controls/checkbox）与 login 布局的选择器统一放在
// 项目自有命名空间，避免与 Classicy 内部样式互相影响。
const LOGIN_CSS = `
body:has(.wd-login-page) { margin: 0; padding: 0; }
.wd-login-page, .wd-login-page * { box-sizing: border-box; }
.wd-login-page {
  --wd-black: #262626;
  --wd-g200: #eee; --wd-g300: #ddd; --wd-g400: #ccc; --wd-g500: #bbb;
  --wd-g600: #999; --wd-g700: #808080; --wd-g800: #666;
  --wd-hl: #333399; --wd-green: #1f9e33; --wd-red: #cc3333;
  --wd-font: "Charcoal", "Chicago", "Geneva", "Lucida Grande", "Lucida Sans", Geneva, Verdana, sans-serif;
  display: flex; justify-content: center; align-items: flex-start;
  min-height: 100vh; padding-bottom: 40px;
  background: #ccf var(--wd-pattern) repeat;
  color: var(--wd-black); cursor: default;
  font: 12px/1.45 var(--wd-font);
  -webkit-user-select: none; user-select: none;
}
.wd-login-page a { color: var(--wd-hl); }

/* window chrome (chrome.css) */
.wd-login-window {
  position: relative; width: 400px; max-width: 100%;
  margin: clamp(24px, 11vh, 110px) 0 0;
  background: var(--wd-g400); border: 1px solid var(--wd-black);
  box-shadow: 2px 2px 0 var(--wd-black);
}
.wd-login-window::before { content: ""; position: absolute; inset: 0; pointer-events: none; z-index: 4;
  box-shadow: inset 1px 1px 0 rgba(255,255,255,.5), inset -1px -1px 0 var(--wd-g600), inset 1px 1px 0 #fff; }
.wd-login-titlebar { display: flex; align-items: center; gap: 4px; padding: 2px 4px;
  background: var(--wd-g400); -webkit-user-select: none; user-select: none; }
.wd-login-stripe { flex: 1; height: 12px; min-width: 8px; position: relative;
  background-color: var(--wd-g300);
  background-image: linear-gradient(#fff, #fff 50%, #777 50%, #777);
  background-size: 100% 2px; background-repeat: repeat; }
.wd-login-stripe::before { content: ""; position: absolute; top: 0; bottom: 0; left: 0; width: 1px;
  background-image: linear-gradient(#fff, #fff 50%, #ccc 50%, #ccc);
  background-size: 100% 2px; background-repeat: repeat; border-bottom: 1px solid #ccc; }
.wd-login-stripe::after { content: ""; position: absolute; top: 0; bottom: 0; right: 0; width: 1px;
  background-image: linear-gradient(#ccc, #ccc 50%, #777 50%, #777);
  background-size: 100% 2px; background-repeat: repeat; }
.wd-login-title { font-weight: bold; font-size: 12px; line-height: 13px; padding: 0 2px;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 70%;
  background: var(--wd-g400); }
.wd-login-frame { margin: 0 4px 4px; border: 1px solid var(--wd-black); background: var(--wd-g300);
  box-shadow: -1px -1px 0 var(--wd-g600), 1px 1px 0 #fff; }
.wd-login-body { padding: 12px; }
.wd-login-statusbar { border-top: 1px solid var(--wd-black); background: var(--wd-g300);
  box-shadow: inset 1px 1px 0 rgba(255,255,255,.6), inset -1px -1px 0 #aaa;
  padding: 3px 8px; font-size: 11px; color: #333; display: flex; align-items: center; gap: 12px; }
.wd-login-statusbar .wd-login-sp { flex: 1; }

/* head (login.css) */
.wd-login-head { display: flex; align-items: center; gap: 12px; margin-bottom: 12px; }
.wd-login-head img { display: block; width: 32px; height: 32px; image-rendering: pixelated; }
.wd-login-head h1 { margin: 0; font-size: 12px; line-height: 16px; font-weight: bold; }
.wd-login-head h1 small { display: block; font-size: 11px; font-weight: normal; color: #555; }
.wd-login-head h1 small .wd-login-lamp { display: inline-block; width: 6px; height: 6px; margin-right: 4px;
  vertical-align: 1px; border-radius: 50%; background: var(--wd-green);
  box-shadow: 0 0 0 1px rgba(0, 0, 0, .25); }
.wd-login-head h1 small .wd-login-state { font-weight: bold; color: #0f6b20; }
.wd-login-head h1 small .wd-login-lamp.wd-login-checking { background: var(--wd-g600); }
.wd-login-head h1 small .wd-login-lamp.wd-login-offline { background: var(--wd-red); }
.wd-login-head h1 small .wd-login-state.wd-login-checking { color: #555; }
.wd-login-head h1 small .wd-login-state.wd-login-offline { color: #7a1010; }

/* fields */
.wd-login-form { border-top: 1px solid var(--wd-g600); box-shadow: inset 0 1px 0 #fff; padding-top: 16px; }
.wd-login-fields { display: flex; flex-direction: column; gap: 12px; }
.wd-login-field { display: flex; flex-direction: column; align-items: flex-start; gap: 4px; width: 100%; }
.wd-login-field > span { font-size: 11px; color: #555; }
.wd-login-input[type=text], .wd-login-input[type=password] { width: 100%; height: 20px; padding: 2px 5px;
  background: #fff; color: var(--wd-black);
  border: 1px solid var(--wd-black); border-radius: 0;
  font: inherit; font-size: 12px; line-height: 14px;
  box-shadow: -1px -1px 0 var(--wd-g600), -1px 0 0 var(--wd-g600), 0 -1px 0 var(--wd-g600),
    1px 1px 0 #fff, 1px 0 0 #fff, 0 1px 0 #fff;
  -webkit-user-select: text; user-select: text; cursor: text; }
.wd-login-input[type=text]:focus, .wd-login-input[type=password]:focus { outline: 2px solid #9999fe; outline-offset: 0; }
.wd-login-input[type=text]:disabled, .wd-login-input[type=password]:disabled { background: var(--wd-g200); color: #888; }
.wd-login-input[aria-invalid="true"] { outline: 2px solid #7a1010; outline-offset: 0; }

/* checkbox (checkbox.css) */
.wd-login-check { display: flex; align-items: center; gap: 5px; }
.wd-login-remember { margin-top: 16px; }
.wd-login-check input[type=checkbox] { appearance: none; -webkit-appearance: none; box-sizing: border-box;
  flex: none; margin: 0; width: 12px; height: 12px;
  background: #fff; border: 1px solid var(--wd-black); border-radius: 0;
  box-shadow: inset 1px 1px 0 #999, 1px 1px 0 #fff; }
.wd-login-check input[type=checkbox]:checked { background: #fff url('data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10" shape-rendering="crispEdges"><path fill="black" d="M1 4h1v1H1zM2 5h1v1H2zM3 6h1v1H3zM4 7h1v1H4zM5 6h1v1H5zM6 5h1v1H6zM7 4h1v1H7zM8 3h1v1H8zM8 2h1v1H8zM2 4h1v1H2zM3 5h1v1H3zM4 6h1v1H4zM5 5h1v1H5zM6 4h1v1H6zM7 3h1v1H7z"/></svg>') center no-repeat; }
.wd-login-check input[type=checkbox]:focus { outline: none; }
.wd-login-check input[type=checkbox]:focus-visible { outline: 2px solid #9999fe; }
.wd-login-check input[type=checkbox]:disabled { border-color: #888; box-shadow: none; background-color: var(--wd-g200); }

/* status line (login.css) */
.wd-login-status { margin-top: 12px; min-height: 16px; line-height: 16px; font-size: 11px; color: #555; }
.wd-login-status.wd-login-err { color: #7a1010; }
.wd-login-status.wd-login-ok { color: #0f6b20; }

/* HIG button set (controls.css + login.css) */
.wd-login-btns { display: flex; justify-content: flex-end; gap: 12px; margin-top: 12px;
  padding-top: 12px; border-top: 1px solid var(--wd-g600); box-shadow: inset 0 1px 0 #fff; }
.wd-login-btns button { box-sizing: border-box; flex: none; min-width: 58px; height: 20px; padding: 2px 8px;
  background: var(--wd-g300); color: var(--wd-black);
  border: 1px solid var(--wd-black); border-radius: 3px;
  font: bold 12px/14px var(--wd-font); white-space: nowrap;
  box-shadow: inset 1px 1px 0 var(--wd-g300), inset -1px -1px 0 #777,
    inset 2px 2px 0 #fff, inset -2px -2px 0 #aaa; }
.wd-login-btns button:active { background: #666; color: #fff;
  box-shadow: inset 1px 1px 0 #444, inset -1px -1px 0 #888,
    inset 2px 2px 0 #555, inset -2px -2px 0 #777; }
.wd-login-btns button:focus { outline: none; }
.wd-login-btns button:focus-visible { outline: 2px solid #9999fe; outline-offset: 1px; }
.wd-login-btns button.wd-login-default { outline: 2px solid var(--wd-black); outline-offset: 1px; border-radius: 4px; }
.wd-login-btns button:disabled { background: var(--wd-g300); color: #777; border-color: #888; box-shadow: none; }
.wd-login-btns button.wd-login-default:disabled { outline-color: #888; }

@media (max-width: 480px) { .wd-login-window { margin-top: 16px; } }
/* iOS Safari 会忽略 user-scalable=no：触屏/窄屏下输入框字号须 ≥16px，否则聚焦时浏览器强制放大画面 */
@media (max-width: 767px), (pointer: coarse) {
  .wd-login-input[type=text], .wd-login-input[type=password] { height: 28px; font-size: 16px; line-height: 22px; touch-action: manipulation; }
}
`;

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
      style={{ '--wd-pattern': `url("${desktopPattern}")` } as CSSProperties}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          reset();
        }
      }}
    >
      <style>{LOGIN_CSS}</style>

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
                <label className="wd-login-field">
                  <span>User Name</span>
                  <input
                    ref={usernameRef}
                    className="wd-login-input"
                    type="text"
                    value={username}
                    autoComplete="username"
                    spellCheck={false}
                    aria-describedby="wd-login-status"
                    aria-invalid={invalidField === 'user' ? 'true' : undefined}
                    disabled={busy}
                    onChange={(event) => {
                      setUsername(event.target.value);
                      clearFieldError('user');
                    }}
                  />
                </label>
                <label className="wd-login-field">
                  <span>Password</span>
                  <input
                    ref={passwordRef}
                    className="wd-login-input"
                    type="password"
                    value={password}
                    autoComplete="current-password"
                    aria-describedby="wd-login-status"
                    aria-invalid={invalidField === 'pass' ? 'true' : undefined}
                    disabled={busy}
                    onChange={(event) => {
                      setPassword(event.target.value);
                      clearFieldError('pass');
                    }}
                  />
                </label>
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
                id="wd-login-status"
                role="status"
                aria-live="polite"
              >
                {statusText}
              </div>

              <div className="wd-login-btns">
                <button className="wd-login-ghost" type="button" disabled={busy} onClick={reset}>
                  Cancel
                </button>
                <button className="wd-login-ghost wd-login-default" type="submit" disabled={busy}>
                  Login
                </button>
              </div>
            </form>
          </div>
        </div>
        <div className="wd-login-statusbar">
          <span>WatchDog OS</span>
          <span className="wd-login-sp" />
          <span>
            {/* <a href="/">← Back</a> */}
          </span>
        </div>
      </div>
    </div>
  );
}
