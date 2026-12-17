import { useEffect, useRef, useState } from 'react';
import {
  ClassicyAlert,
  ClassicyButton,
  ClassicyCheckbox,
  ClassicyControlGroup,
  ClassicyControlGroupFormRow,
  ClassicyForm,
  ClassicyFormButtonRow,
  ClassicyInput,
  ClassicyWindowFrame,
} from '@classicy/classicy';
import { fetchHealth, login } from '../api';
import { PreAuthShell } from './PreAuthShell';

/** 状态栏的后端连通性（健康探测结果），仅用于展示，不拦截登录 */
type ServerState = 'checking' | 'online' | 'offline';

const SERVER_LABEL: Record<ServerState, string> = {
  checking: 'Checking Server…',
  online: 'Server Online',
  offline: 'Server Unreachable',
};

// 状态灯颜色：主题语义色 / 色阶，不写死色值
const SERVER_LED: Record<ServerState, string> = {
  checking: 'var(--color-system-05)',
  online: 'var(--color-theme-06)',
  offline: 'var(--color-error)',
};

// 状态栏时钟：独立组件 + 自身定时器，避免秒级刷新连带整个表单重渲染
function StatusClock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  // 数字读数：保留 digital 字体槽；字号与状态栏文案统一走 ui 字号槽
  return (
    <span
      style={{
        fontFamily: 'var(--digital-font)',
        fontSize: 'var(--ui-font-size)',
        fontVariantNumeric: 'tabular-nums',
      }}
    >
      {now.toTimeString().slice(0, 8)}
    </span>
  );
}

// 全屏登录页：登录整个系统。
// PreAuthShell 借 ClassicyDesktop 的 preBootScreen 模式注入外观主题变量，
// 使控件获得与桌面应用完全一致的 classicy 原生样式（不渲染桌面应用）。
export function LoginApp({ onSuccess }: { onSuccess: () => void }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [remember, setRemember] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [server, setServer] = useState<ServerState>('checking');
  const usernameRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);

  // 标题固定为产品名：/api/health 不再对未登录访客返回主机名（匿名信息收敛），
  // 未登录阶段不暴露主机名。登录后 MonitorApp 会把文档标题升级为「WatchDog OS · <主机名>」。
  useEffect(() => {
    document.title = 'WatchDog OS';
    // 保留一次健康探测：后端不可达时提前暴露问题（真正的失败仍由登录请求给出），
    // 结果同时驱动底部状态栏的指示灯
    fetchHealth()
      .then(() => setServer('online'))
      .catch(() => setServer('offline'));
  }, []);

  // 首屏自动聚焦用户名框：打开页面即可直接键入，无需先点一下输入框
  useEffect(() => {
    usernameRef.current?.focus();
  }, []);

  const doLogin = async () => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await login(username, password, remember);
      onSuccess();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Login failed. Retry.');
      setBusy(false);
      // 错误交给 ClassicyAlert 模态呈现，Alert 打开时由它持有键盘焦点；
      // 关闭后再回到密码框（届时 setBusy(false) 已生效，输入框不再是 disabled）
    }
  };

  const submit = () => {
    doLogin();
  };

  return (
    <PreAuthShell>
      <div
        style={{
          width: '100%',
          minHeight: '100dvh',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 16,
          padding: 16,
          boxSizing: 'border-box',
          // 与 ClassicyStartupScreen 一致：启动页背景取 --desktop-background-color
          background: 'var(--desktop-background-color)',
        }}
      >
        {/* preBoot 遮罩在 classicy.css 中硬编码 z-index:100000，stop 级 Alert 窗口为 99997；
            用自有命名空间抬高层级，使错误对话框显示在登录页之上（不改 classicy 内部选择器） */}
        <style>{'.wd-login-alert { z-index: 100001 !important; }'}</style>

        {/* <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <img src={pwaIcon} alt="" width={48} height={48} />
        </div> */}

        {/* width prop 只设 max-width（--classicy-window-frame-width），内容不足时会收缩；
            用 style.width 真正撑开容器，两者取同一值 */}
        <ClassicyWindowFrame title="Login" width={480} style={{ width: 360 }}>
          <ClassicyForm onSubmitFunc={submit} aria-busy={busy}>
            {/* form grid：label 与控件两列对齐；checkbox 不是 label/控件对，用 FormRow 跨两列，
                使复选框方框与上方 label 左边缘对齐 */}
            <ClassicyControlGroup layout="form">
              <ClassicyInput
                ref={usernameRef}
                id="wd-login-username"
                labelTitle="Username:"
                labelPosition="left"
                labelSize="small"
                placeholder="Leave empty for default account"
                prefillValue={username}
                disabled={busy}
                onChangeFunc={(e) => {
                  setUsername(e.target.value);
                  if (error) setError('');
                }}
                onEnterFunc={() => passwordRef.current?.focus()}
              />
              <ClassicyInput
                ref={passwordRef}
                id="wd-login-password"
                labelTitle="Password:"
                labelPosition="left"
                labelSize="small"
                type="password"
                placeholder="Enter password"
                prefillValue={password}
                disabled={busy}
                onChangeFunc={(e) => {
                  setPassword(e.target.value);
                  if (error) setError('');
                }}
                onEnterFunc={doLogin}
              />
              <ClassicyControlGroupFormRow>
                <ClassicyCheckbox
                  id="wd-login-remember"
                  checked={remember}
                  onClickFunc={(checked) => setRemember(checked)}
                  label="记住密码（当前设备 7 天免登录）"
                  labelSize="small"
                  labelPosition="right"
                  disabled={busy}
                />
              </ClassicyControlGroupFormRow>
            </ClassicyControlGroup>

            <ClassicyFormButtonRow>
              <ClassicyButton isDefault buttonType="submit" disabled={busy}>
                {busy ? 'Signing In…' : 'Sign In'}
              </ClassicyButton>
            </ClassicyFormButtonRow>

            {/* 底部状态栏：左侧「状态灯 + 文案」，右侧时钟，两端对齐；文案与时钟统一走 ui 字号槽 */}
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
              }}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <span
                  aria-hidden="true"
                  style={{
                    width: 10,
                    height: 10,
                    borderRadius: '50%',
                    display: 'inline-block',
                    background: SERVER_LED[server],
                  }}
                />
                <span
                  style={{
                    fontFamily: 'var(--ui-font)',
                    fontSize: 'var(--ui-font-size)',
                    color: 'var(--color-system-06)',
                  }}
                >
                  {SERVER_LABEL[server]}
                </span>
              </span>
              <StatusClock />
            </div>
          </ClassicyForm>
        </ClassicyWindowFrame>

        {/* 登录失败用 Classicy 原生 stop 警告对话框；Alert 自行管理焦点，关闭后再回到密码框 */}
        {error && (
          <ClassicyAlert
            id="wd-login-error"
            className="wd-login-alert"
            alertType="stop"
            label="Sign In Failed"
            message={error}
            buttons={[{ id: 'ok', label: 'OK', role: 'default' }]}
            onClose={() => {
              setError('');
              requestAnimationFrame(() => passwordRef.current?.focus());
            }}
          />
        )}
      </div>
    </PreAuthShell>
  );
}
