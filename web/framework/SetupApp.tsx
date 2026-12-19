import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import {
  completeSetup,
  SetupError,
  type SetupListener,
  type SetupListenerSource,
  type SetupPayload,
  type SetupStatus,
} from '../api';
import watchdogIcon from '../assets/icons/watchdog.svg?url';
import desktopPattern from '../../demo/platinum-ui/img/mac-os-default.png?url';
import './SetupApp.css';

/**
 * 首次安装引导（登录前强制页面）。
 * 只收集 system 级别的配置；apps 默认值由服务端在写入时自动初始化。
 * 视觉参考 demo/platinum-ui/setup.html 与 docs/platinum-ui/platinum.md 向导条目。
 */

const STEPS = [
  { id: 'start', name: 'Start' },
  { id: 'account', name: 'Account' },
  { id: 'security', name: 'Security' },
  { id: 'review', name: 'Review' },
] as const;

type StepId = (typeof STEPS)[number]['id'];
type Mode = 'form' | 'done';
type StatusKind = '' | 'err' | 'ok';
type InvalidName = 'password' | 'username' | 'jwtSecret' | 'publicOrigin' | null;

const DEFAULT_NOTES: Record<StepId, string> = {
  start: 'Runtime settings are stored in ~/.watchdog-os/config.yaml. Listener HOST / PORT / BASE_PATH come from the environment or .env at startup.',
  account: 'The access password is stored only in config.yaml on this machine.',
  security: 'The JWT secret signs session cookies. Generate one or paste your own (at least 32 bytes).',
  review: 'Nothing is saved until you press Write Config.',
};

const LISTENER_SOURCE_LABEL: Record<SetupListenerSource, string> = {
  env: 'environment variables',
  dotenv: '.env',
  config: 'config.yaml fallback',
  default: 'defaults',
};

const CHECK_PATH =
  'M1 4h1v1H1zM2 5h1v1H2zM3 6h1v1H3zM4 7h1v1H4zM5 6h1v1H5zM6 5h1v1H6zM7 4h1v1H7zM8 3h1v1H8zM8 2h1v1H8zM2 4h1v1H2zM3 5h1v1H3zM4 6h1v1H4zM5 5h1v1H5zM6 4h1v1H6zM7 3h1v1H7z';

const DURATIONS: Record<string, string> = {
  '3600': '1 hour',
  '43200': '12 hours',
  '86400': '1 day',
  '604800': '7 days',
  '2592000': '30 days',
};

function CheckMark() {
  return (
    <svg className="pt-setup-check" viewBox="0 0 10 10" width="10" height="10" shapeRendering="crispEdges" aria-hidden="true">
      <path fill="currentColor" d={CHECK_PATH} />
    </svg>
  );
}

function byteLen(s: string): number {
  return new TextEncoder().encode(s).length;
}

function parseOrigins(raw: string): { ok: true; list: string[] } | { ok: false; msg: string } {
  const parts = raw
    .split(/[\n,]/)
    .map((s) => s.trim())
    .filter(Boolean);
  const out: string[] = [];
  for (const item of parts) {
    const s = item.replace(/\/+$/, '').toLowerCase();
    try {
      const u = new URL(s);
      if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('protocol');
      if (u.pathname !== '/' && u.pathname !== '') throw new Error('path');
      out.push(s);
    } catch {
      return { ok: false, msg: `Invalid origin: ${item}. Use http:// or https:// with no path.` };
    }
  }
  return { ok: true, list: [...new Set(out)] };
}

function reviewYaml(v: {
  password: string;
  username: string;
  jwtSecret: string;
  jwtExpiresIn: string;
  rememberExpiresIn: string;
  cookieSecure: string;
  listen: SetupListener;
  publicOrigin: string;
}): string {
  const origins = parseOrigins(v.publicOrigin);
  const originLines =
    origins.ok && origins.list.length
      ? origins.list.map((o) => `      - ${JSON.stringify(o)}`)
      : ['    publicOrigin: []'];
  const jwt = v.jwtSecret ? `${v.jwtSecret.slice(0, 8)}...${v.jwtSecret.slice(-4)}` : '';
  const lines = [
    'system:',
    '  # server mirrors startup HOST / PORT / BASE_PATH (.env or environment); fallback only',
    '  server:',
    `    port: ${v.listen.port}`,
    `    host: ${JSON.stringify(v.listen.host)}`,
    `    basePath: ${JSON.stringify(v.listen.basePath || '/')}`,
    '  auth:',
    `    password: ${v.password ? '********' : '""'}`,
    `    username: ${JSON.stringify(v.username)}`,
    `    jwtSecret: ${jwt ? JSON.stringify(jwt) : '""'}`,
    `    jwtExpiresIn: ${v.jwtExpiresIn}`,
    `    rememberExpiresIn: ${v.rememberExpiresIn}`,
    `    cookieSecure: ${v.cookieSecure}`,
    ...(origins.ok && origins.list.length ? ['    publicOrigin:', ...originLines] : ['    publicOrigin: []']),
    '# apps: defaults are initialized automatically; personalize them in each app Settings window.',
  ];
  return lines.join('\n');
}

export function SetupApp({ status, onLoginReady }: { status: SetupStatus; onLoginReady: () => void }) {
  const defaults = status.defaults;
  const listen: SetupListener = status.listen || {
    host: '0.0.0.0',
    port: 3000,
    basePath: '/',
    source: 'default',
  };
  const [mode, setMode] = useState<Mode>('form');
  const [step, setStep] = useState(0);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; kind: StatusKind }>({
    text: DEFAULT_NOTES.start,
    kind: '',
  });
  const [invalid, setInvalid] = useState<InvalidName>(null);

  const [password, setPassword] = useState('');
  const [username, setUsername] = useState('');
  const [jwtSecret, setJwtSecret] = useState('');
  const [jwtExpiresIn, setJwtExpiresIn] = useState(String(defaults?.jwtExpiresIn ?? 86400));
  const [rememberExpiresIn, setRememberExpiresIn] = useState(String(defaults?.rememberExpiresIn ?? 604800));
  const [cookieSecure, setCookieSecure] = useState<'auto' | 'always' | 'never'>(defaults?.cookieSecure ?? 'auto');
  const [publicOrigin, setPublicOrigin] = useState('');
  const [generated, setGenerated] = useState(false);

  const rootRef = useRef<HTMLDivElement>(null);
  const stepId: StepId = STEPS[Math.min(step, STEPS.length - 1)].id;

  useEffect(() => {
    document.title = 'WatchDog OS Setup';
  }, []);

  const clearError = (field?: InvalidName) => {
    if (field) setInvalid((cur) => (cur === field ? null : cur));
    if (note.kind === 'err') setNote({ text: DEFAULT_NOTES[stepId], kind: '' });
  };

  const focusField = (field: InvalidName) => {
    if (!field) return;
    requestAnimationFrame(() => {
      rootRef.current?.querySelector<HTMLElement>(`[data-field="${field}"]`)?.focus({ preventScroll: true });
    });
  };

  const goStep = (next: number) => {
    setStep(next);
    setInvalid(null);
    setNote({ text: DEFAULT_NOTES[STEPS[next].id], kind: '' });
  };

  // 切页聚焦：窄屏不自动聚焦首个输入，避免手机软键盘自动弹出
  useEffect(() => {
    if (mode !== 'form') return;
    if (typeof window !== 'undefined' && window.matchMedia('(max-width: 460px)').matches) return;
    const el = rootRef.current?.querySelector<HTMLElement>('.pt-setup-pages input, .pt-setup-pages select');
    el?.focus({ preventScroll: true });
  }, [step, mode]);

  const validateStep = (id: StepId): { msg: string; field: InvalidName } | null => {
    if (id === 'account') {
      if (!password.trim()) return { msg: 'Enter an access password to continue.', field: 'password' };
      if (username && !/^[A-Za-z0-9_.-]{1,64}$/.test(username)) {
        return { msg: 'User name may only contain letters, digits, dot, underscore, and dash (max 64).', field: 'username' };
      }
    }
    if (id === 'security') {
      if (!jwtSecret) return { msg: 'JWT secret is required — generate one or paste your own.', field: 'jwtSecret' };
      if (byteLen(jwtSecret) < 32) return { msg: 'JWT secret must be at least 32 bytes.', field: 'jwtSecret' };
      const origins = parseOrigins(publicOrigin);
      if (!origins.ok) return { msg: origins.msg, field: 'publicOrigin' };
    }
    return null;
  };

  const generateSecret = () => {
    const bytes = new Uint8Array(32);
    crypto.getRandomValues(bytes);
    setJwtSecret(Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join(''));
    setGenerated(true);
    setInvalid(null);
    if (note.kind === 'err') setNote({ text: DEFAULT_NOTES.security, kind: '' });
  };

  const submit = async () => {
    if (busy) return;
    const origins = parseOrigins(publicOrigin);
    if (!origins.ok) {
      goStep(2);
      setInvalid('publicOrigin');
      setNote({ text: origins.msg, kind: 'err' });
      focusField('publicOrigin');
      return;
    }
    const payload: SetupPayload = {
      password,
      username: username.trim(),
      jwtSecret,
      jwtExpiresIn: Number(jwtExpiresIn),
      rememberExpiresIn: Number(rememberExpiresIn),
      cookieSecure,
      publicOrigin: origins.list,
    };
    setBusy(true);
    setNote({ text: 'Writing configuration…', kind: '' });
    try {
      await completeSetup(payload);
      setBusy(false);
      setMode('done');
      setNote({ text: 'Configuration saved to ~/.watchdog-os/config.yaml.', kind: 'ok' });
    } catch (e) {
      setBusy(false);
      if (e instanceof SetupError) {
        const field = e.field as InvalidName | undefined;
        const stepForField: Record<string, number> = {
          password: 1,
          username: 1,
          jwtSecret: 2,
          jwtExpiresIn: 2,
          rememberExpiresIn: 2,
          cookieSecure: 2,
          publicOrigin: 2,
        };
        if (field && stepForField[field] !== undefined) {
          const nextStep = stepForField[field];
          setStep(nextStep);
          setInvalid(field);
          setNote({ text: e.message, kind: 'err' });
          focusField(field);
        } else {
          setNote({ text: e.message || 'Could not write configuration.', kind: 'err' });
        }
      } else {
        setNote({ text: e instanceof Error ? e.message : 'Could not write configuration.', kind: 'err' });
      }
    }
  };

  const onNext = () => {
    if (busy) return;
    if (mode === 'done') {
      onLoginReady();
      return;
    }
    if (step === STEPS.length - 1) {
      void submit();
      return;
    }
    const id = STEPS[step].id;
    const err = validateStep(id);
    if (err) {
      setInvalid(err.field);
      setNote({ text: err.msg, kind: 'err' });
      focusField(err.field);
      return;
    }
    goStep(step + 1);
  };

  const onBack = () => {
    if (busy || mode !== 'form' || step === 0) return;
    goStep(step - 1);
  };

  const currentStepIndex = mode === 'form' ? step : STEPS.length - 1;
  const currentStepName = mode === 'done' ? 'Setup Complete' : STEPS[step].name;
  const countText = mode === 'form' ? `Step ${step + 1} of ${STEPS.length}: ${STEPS[step].name}` : currentStepName;
  const listenText = `${listen.host}:${listen.port}${listen.basePath === '/' ? '/' : listen.basePath}`;
  const listenSourceText = LISTENER_SOURCE_LABEL[listen.source] || 'startup configuration';

  const reviewRows = useMemo(() => {
    const origins = parseOrigins(publicOrigin);
    const sessionText = `${DURATIONS[jwtExpiresIn] || `${jwtExpiresIn}s`} · remember ${DURATIONS[rememberExpiresIn] || `${rememberExpiresIn}s`} · cookie ${cookieSecure}`;
    return [
      {
        name: 'Password',
        value: password ? `Set · ${password.length} characters` : 'Not set',
        tone: password ? '' : 'bad',
      },
      { name: 'User name', value: username || 'Not set — password only', tone: username ? '' : 'dim' },
      {
        name: 'JWT secret',
        value: jwtSecret
          ? generated
            ? 'Generated · 64 hex'
            : `Set · ${byteLen(jwtSecret)} bytes`
          : 'Not set',
        tone: jwtSecret ? '' : 'bad',
      },
      { name: 'Session', value: sessionText, tone: '' },
      {
        name: 'Listener',
        value: `${listenText} · ${listenSourceText}`,
        tone: 'dim',
      },
      {
        name: 'Origins',
        value: origins.ok && origins.list.length ? origins.list.join(', ') : 'Same origin only',
        tone: origins.ok && origins.list.length ? '' : 'dim',
      },
      { name: 'Apps', value: 'Defaults · personalize in each app later', tone: 'dim' },
    ];
  }, [password, username, jwtSecret, generated, jwtExpiresIn, rememberExpiresIn, cookieSecure, listenText, listenSourceText, publicOrigin]);

  const yamlPreview = useMemo(
    () => reviewYaml({ password, username, jwtSecret, jwtExpiresIn, rememberExpiresIn, cookieSecure, listen, publicOrigin }),
    [password, username, jwtSecret, jwtExpiresIn, rememberExpiresIn, cookieSecure, listen, publicOrigin]
  );

  return (
    <div
      className="pt-setup-page"
      ref={rootRef}
      style={{ '--pt-setup-pattern': `url("${desktopPattern}")` } as CSSProperties}
      onKeyDown={(e) => {
        if (e.key === 'Escape') return; // 强制引导：Esc 不关闭
        if (e.key !== 'Enter') return;
        const t = e.target as HTMLElement;
        if (t && ['BUTTON', 'SELECT', 'TEXTAREA'].includes(t.tagName)) return;
        e.preventDefault();
        onNext();
      }}
    >
      <div className="pt-setup-window" role="dialog" aria-modal="true" aria-labelledby="pt-setup-title">
        <div className="pt-setup-titlebar">
          <div className="pt-setup-stripe" />
          <div className="pt-setup-title" id="pt-setup-title">
            WatchDog OS Setup
          </div>
          <div className="pt-setup-stripe" />
        </div>
        <div className="pt-setup-frame">
          <div className="pt-setup-head">
            <img src={watchdogIcon} width={32} height={32} alt="" />
            <div className="pt-setup-head-txt">
              <h1>Setup Assistant</h1>
              <div className="pt-setup-sub">Set the values WatchDog OS needs for its first run.</div>
              <div className="pt-setup-count">{countText}</div>
            </div>
          </div>

          <div className="pt-setup-main">
            <nav className="pt-setup-steps" aria-label="Setup steps">
              <ol>
                {STEPS.map((s, i) => {
                  const done = i < currentStepIndex || mode === 'done';
                  const cur = mode === 'form' && i === step;
                  return (
                    <li
                      key={s.id}
                      className={`pt-setup-step${cur ? ' cur' : ''}`}
                      aria-current={cur ? 'step' : undefined}
                    >
                      <span className="pt-setup-mark">
                        {done ? <CheckMark /> : cur ? <i className="pt-setup-dot" /> : null}
                      </span>
                      <span>{s.name}</span>
                    </li>
                  );
                })}
              </ol>
            </nav>

            <div className="pt-setup-right">
              <div className="pt-setup-pages">
                {mode === 'form' && step === 0 && (
                  <section className="pt-setup-pagestack">
                    <div className="pt-setup-lead">Set up WatchDog OS for its first run.</div>
                    <p className="pt-setup-copy">
                      WatchDog OS keeps its settings in <span className="mono">~/.watchdog-os/config.yaml</span>.
                      This assistant collects the few <b>system</b> values the server needs and writes them for you.
                    </p>
                    <div className="pt-setup-facts">
                      <div className="pt-setup-fact"><b>Required</b><span>Access password and a JWT signing secret.</span></div>
                      <div className="pt-setup-fact">
                        <b>Listener</b>
                        <span>
                          {listenText} · {listenSourceText}. Set <span className="mono">HOST</span> /{' '}
                          <span className="mono">PORT</span> / <span className="mono">BASE_PATH</span> in <span className="mono">.env</span>{' '}
                          or the environment before starting the service; setup never changes it and needs no restart.
                        </span>
                      </div>
                      <div className="pt-setup-fact"><b>Apps</b><span>Start with defaults; change later in each app's Settings.</span></div>
                    </div>
                  </section>
                )}

                {mode === 'form' && step === 1 && (
                  <section className="pt-setup-pagestack">
                    <div className="pt-setup-lead">Choose how you will sign in.</div>
                    <p className="pt-setup-copy">
                      The access password is required. The user name is optional — leave it empty to sign in with the password alone.
                    </p>
                    <div className="pt-setup-fields">
                      <label className="pt-setup-field">
                        <span>Password <i className="pt-setup-tag-note">Required</i></span>
                        <input
                          className="pt-setup-input"
                          data-field="password"
                          type="password"
                          value={password}
                          autoComplete="new-password"
                          spellCheck={false}
                          disabled={busy}
                          aria-invalid={invalid === 'password' ? 'true' : undefined}
                          onChange={(e) => {
                            setPassword(e.target.value);
                            clearError('password');
                          }}
                        />
                      </label>
                      <label className="pt-setup-field">
                        <span>User Name <i className="pt-setup-tag-note">Optional</i></span>
                        <input
                          className="pt-setup-input"
                          data-field="username"
                          type="text"
                          value={username}
                          autoComplete="username"
                          spellCheck={false}
                          placeholder="e.g. ops — leave empty for password only"
                          disabled={busy}
                          aria-invalid={invalid === 'username' ? 'true' : undefined}
                          onChange={(e) => {
                            setUsername(e.target.value);
                            clearError('username');
                          }}
                        />
                      </label>
                    </div>
                  </section>
                )}

                {mode === 'form' && step === 2 && (
                  <section className="pt-setup-pagestack">
                    <div className="pt-setup-lead">Generate the JWT signing secret.</div>
                    <p className="pt-setup-copy">
                      Every session cookie is signed with <span className="mono">jwtSecret</span>, at least 32 bytes.
                    </p>
                    <div className="pt-setup-fields">
                      <div className="pt-setup-field">
                        <label htmlFor="pt-setup-jwt">JWT Secret <i className="pt-setup-tag-note">Required</i></label>
                        <div className="pt-setup-inline">
                          <input
                            id="pt-setup-jwt"
                            className="pt-setup-input pt-setup-mono"
                            data-field="jwtSecret"
                            type="text"
                            value={jwtSecret}
                            autoComplete="off"
                            spellCheck={false}
                            disabled={busy}
                            aria-invalid={invalid === 'jwtSecret' ? 'true' : undefined}
                            onChange={(e) => {
                              setJwtSecret(e.target.value.trim());
                              setGenerated(false);
                              clearError('jwtSecret');
                            }}
                          />
                          <button className="pt-setup-btn" type="button" disabled={busy} onClick={generateSecret}>
                            Generate
                          </button>
                        </div>
                        <span className="pt-setup-state">
                          {!jwtSecret
                            ? 'Not set — generate one or paste your own.'
                            : generated
                              ? 'Generated · 64 hex characters'
                              : `Custom secret · ${byteLen(jwtSecret)} bytes`}
                        </span>
                      </div>
                    </div>
                    <div className="pt-setup-group">
                      <div className="pt-setup-grid">
                        <label className="pt-setup-field">
                          <span>Token lifetime</span>
                          <select
                            className="pt-setup-select"
                            value={jwtExpiresIn}
                            disabled={busy}
                            onChange={(e) => setJwtExpiresIn(e.target.value)}
                          >
                            <option value="3600">1 hour</option>
                            <option value="43200">12 hours</option>
                            <option value="86400">1 day</option>
                            <option value="604800">7 days</option>
                          </select>
                        </label>
                        <label className="pt-setup-field">
                          <span>Remember me</span>
                          <select
                            className="pt-setup-select"
                            value={rememberExpiresIn}
                            disabled={busy}
                            onChange={(e) => setRememberExpiresIn(e.target.value)}
                          >
                            <option value="86400">1 day</option>
                            <option value="604800">7 days</option>
                            <option value="2592000">30 days</option>
                          </select>
                        </label>
                        <label className="pt-setup-field">
                          <span>Cookie Secure</span>
                          <select
                            className="pt-setup-select"
                            value={cookieSecure}
                            disabled={busy}
                            onChange={(e) => setCookieSecure(e.target.value as 'auto' | 'always' | 'never')}
                          >
                            <option value="auto">auto</option>
                            <option value="always">always</option>
                            <option value="never">never</option>
                          </select>
                        </label>
                      </div>
                      <label className="pt-setup-field pt-setup-field-gap">
                        <span>Public Origins <i className="pt-setup-tag-note">Optional · comma separated</i></span>
                        <input
                          className="pt-setup-input pt-setup-mono"
                          data-field="publicOrigin"
                          type="text"
                          value={publicOrigin}
                          spellCheck={false}
                          placeholder="https://panel.example.com"
                          disabled={busy}
                          aria-invalid={invalid === 'publicOrigin' ? 'true' : undefined}
                          onChange={(e) => {
                            setPublicOrigin(e.target.value);
                            clearError('publicOrigin');
                          }}
                        />
                      </label>
                    </div>
                  </section>
                )}

                {mode === 'form' && step === 3 && (
                  <section className="pt-setup-pagestack">
                    <div className="pt-setup-lead">Review and write config.yaml</div>
                    <p className="pt-setup-copy">
                      These values will be written to <span className="mono">~/.watchdog-os/config.yaml</span>. Nothing is saved until you press <b>Write Config</b>.
                    </p>
                    <div className="pt-setup-review">
                      {reviewRows.map((r) => (
                        <div className="pt-setup-rrow" key={r.name}>
                          <span className="pt-setup-rmark" />
                          <span className="pt-setup-rname">{r.name}</span>
                          <span className={`pt-setup-rval${r.tone ? ` ${r.tone}` : ''}`}>{r.value}</span>
                        </div>
                      ))}
                    </div>
                    <div className="pt-setup-preview-label">config.yaml preview (system section)</div>
                    <pre className="pt-setup-preview" tabIndex={0} aria-label="config.yaml preview">
                      {yamlPreview}
                    </pre>
                  </section>
                )}

                {mode === 'done' && (
                  <section className="pt-setup-pagestack">
                    <div className="pt-setup-done-lead">Setup complete.</div>
                    <p className="pt-setup-done-copy">
                      <span className="mono">~/.watchdog-os/config.yaml</span> has been written with your system settings and default app settings.
                      You can sign in now with the password you set.
                    </p>
                    <p className="pt-setup-done-copy">
                      Personalize apps later from each app's <b>Settings…</b> menu.
                    </p>
                  </section>
                )}

              </div>

              <div className={`pt-setup-note${note.kind ? ` ${note.kind}` : ''}`} role="status" aria-live="polite">
                {note.text}
              </div>
            </div>
          </div>

          <div className="pt-setup-btnrow">
            {mode === 'form' && (
              <button className="pt-setup-btn" type="button" disabled={busy || step === 0} onClick={onBack}>
                Go Back
              </button>
            )}
            <span className="pt-setup-spacer" />
            <button className="pt-setup-btn default" type="button" disabled={busy} onClick={onNext}>
              {mode === 'done'
                ? 'Continue to Login'
                : step === STEPS.length - 1
                  ? busy
                    ? 'Writing…'
                    : 'Write Config'
                  : 'Continue'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
