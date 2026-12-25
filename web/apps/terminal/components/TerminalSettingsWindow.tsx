import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import {
  ClassicyButton,
  ClassicyCheckbox,
  ClassicyComboBox,
  ClassicyForm,
  ClassicyInput,
  ClassicyPopUpMenu,
  ClassicySpinner,
  ClassicyTabs,
  ClassicyWindow,
} from '@classicy/classicy';
import {
  AppConfigError,
  fetchAppConfig,
  prefsSetTerminal,
  saveAppConfig,
  Unauthorized,
  type TerminalAppConfig,
} from '../../../api';
import {
  SettingsError,
  SettingsRestartNotice,
  parseIntInRange,
  splitListInput,
} from '../../../ui/SettingsCommon';
import { withCjkFallback } from '../../../utils/fontStacks';
import { useViewport } from '../../../utils/responsive';
import {
  APP_ID,
  DEFAULT_SERVER_DRAFT,
  DEFAULT_SETTINGS,
  FALLBACK_FONT_FAMILIES,
  ICON,
  MAX_FONT_SIZE,
  MAX_HEARTBEAT_INTERVAL,
  MIN_FONT_SIZE,
  MIN_HEARTBEAT_INTERVAL,
  SERVER_BACKEND_OPTIONS,
  THEME_OPTIONS,
  buildServerPatch,
  isWindowsClient,
  listSystemFontFamilies,
  serverDraftFromConfig,
  type TerminalServerDraft,
  type TerminalSettings,
  type TerminalTheme,
} from '../lib';

interface TerminalSettingsWindowProps {
  settings: TerminalSettings;
  onSaved: (next: TerminalSettings) => void;
  onClose: () => void;
}

type ServerField =
  | 'enabled'
  | 'backend'
  | 'ttydPath'
  | 'ttydPort'
  | 'ttydArgs'
  | 'cwd'
  | 'wsl'
  | 'heartbeatEnabled'
  | 'heartbeatIntervalMs';

const SERVER_TAB = 2;

const MONO_VAR = { '--pt-settings-mono': withCjkFallback('var(--pt-mono-font)') } as CSSProperties;

function serverFieldOf(field?: string): ServerField | null {
  if (!field) return null;
  return field === 'enabled' ||
    field === 'backend' ||
    field === 'ttydPath' ||
    field === 'ttydPort' ||
    field === 'ttydArgs' ||
    field === 'cwd' ||
    field === 'wsl' ||
    field === 'heartbeatEnabled' ||
    field === 'heartbeatIntervalMs'
    ? field
    : null;
}

/** 设置行：左侧标签列 + 紧凑控件列；错误与提示互斥，显示在控件下方。 */
function SetRow({
  htmlFor,
  label,
  width,
  children,
  hint,
  error,
}: {
  htmlFor: string;
  label: string;
  width: 'sm' | 'md' | 'wide';
  children: ReactNode;
  hint?: ReactNode;
  error?: string;
}) {
  return (
    <div className="wd-term-set-row">
      <label className="wd-term-set-label" htmlFor={htmlFor}>
        {label}
      </label>
      <div className="wd-term-set-field">
        <div className={`wd-term-set-control wd-term-set-control-${width}`}>{children}</div>
        {error ? (
          <div className="wd-term-set-error" role="alert">
            {error}
          </div>
        ) : hint ? (
          <div className="wd-term-set-hint">{hint}</div>
        ) : null}
      </div>
    </div>
  );
}

/** 复选配置行：错误提示显示在复选框下方，避免挤在同一行。 */
function CheckField({
  id,
  label,
  checked,
  disabled,
  error,
  onChange,
}: {
  id: string;
  label: string;
  checked: boolean;
  disabled: boolean;
  error?: string;
  onChange: (checked: boolean) => void;
}) {
  return (
    <div className="wd-term-set-check-field">
      <div className="wd-term-set-check">
        <ClassicyCheckbox id={id} label={label} checked={checked} disabled={disabled} onClickFunc={onChange} />
      </div>
      {error && (
        <div className="wd-term-set-error" role="alert">
          {error}
        </div>
      )}
    </div>
  );
}

/**
 * 设置面板用本地草稿：改控件不立刻改屏幕，Save 才提交并落盘。
 * - Appearance / Behavior 走 ~/.watchdog-os/data.json（/api/prefs/terminal），保存后即时生效；
 * - Server 走 ~/.watchdog-os/config.yaml（/api/config/apps/terminal），保存后需重启生效。
 * 关闭窗口丢弃草稿；Server 字段在窗口打开时从服务端加载。
 * 参考 Layout Settings 的控制面板范式，内部模块用 ClassicyTabs 页签区分，窗口不滚动。
 */
export function TerminalSettingsWindow({ settings, onSaved, onClose }: TerminalSettingsWindowProps) {
  const { layout } = useViewport();
  const mobile = layout === 'mobile';
  const [draft, setDraft] = useState<TerminalSettings>(settings);
  const [fontOptions, setFontOptions] = useState(FALLBACK_FONT_FAMILIES.map((value) => ({ value, label: value })));
  const [serverDraft, setServerDraft] = useState<TerminalServerDraft>(DEFAULT_SERVER_DRAFT);
  const [serverBase, setServerBase] = useState<TerminalAppConfig | null>(null);
  const [configState, setConfigState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [configError, setConfigError] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<ServerField, string>>>({});
  const [restartFields, setRestartFields] = useState<string[]>([]);
  // 当前页签（0 = Appearance，1 = Behavior，2 = Server）；ClassicyTabs 非受控，程序化跳页签时递增 nonce 强制重挂载。
  const [activeTab, setActiveTab] = useState(0);
  const [tabNonce, setTabNonce] = useState(0);

  const patch = (p: Partial<TerminalSettings>) => {
    setDraft((prev) => ({ ...prev, ...p }));
    setError('');
    setRestartFields([]);
  };
  const patchServer = (p: Partial<TerminalServerDraft>) => {
    setServerDraft((prev) => ({ ...prev, ...p }));
    setError('');
    setRestartFields([]);
    const keys = Object.keys(p) as ServerField[];
    setFieldErrors((prev) => {
      if (!keys.some((k) => prev[k])) return prev;
      const next = { ...prev };
      for (const k of keys) delete next[k];
      return next;
    });
  };
  const setFontSize = (value: string) => {
    const size = Number(value);
    if (Number.isFinite(size) && size !== draft.fontSize) patch({ fontSize: size });
  };
  const showServerTab = () => {
    if (activeTab === SERVER_TAB) return;
    setActiveTab(SERVER_TAB);
    setTabNonce((n) => n + 1);
  };
  const windowsClient = isWindowsClient();
  const serverDisabled = saving || configState !== 'ready';

  // 字体列表来自浏览器所在系统；API 不可用 / 拒绝授权时保留常见字体兜底列表。
  useEffect(() => {
    let cancelled = false;
    void listSystemFontFamilies().then(({ families }) => {
      if (cancelled) return;
      setFontOptions(families.map((value) => ({ value, label: value })));
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // 打开设置窗时加载 config.yaml 的 apps.terminal；窗口条件渲染，关闭重开即重新拉取。
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const r = await fetchAppConfig('terminal');
        if (cancelled) return;
        setServerBase(r.config);
        setServerDraft(serverDraftFromConfig(r.config));
        setConfigState('ready');
      } catch (e) {
        if (cancelled) return;
        if (e instanceof Unauthorized) return; // 401 已由 api 层统一通知登出
        setConfigError(e instanceof Error ? e.message : String(e));
        setConfigState('error');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const handleSave = async () => {
    if (saving || configState === 'loading') return;
    // 上一次保存已提示重启且草稿未再改动：Done/Save 直接关闭窗口。
    if (restartFields.length > 0) {
      onClose();
      return;
    }
    setError('');
    setFieldErrors({});
    let port: number | null = null;
    let heartbeatMs: number | null = null;
    if (configState === 'ready') {
      port = parseIntInRange(serverDraft.ttydPort, 1, 65535);
      heartbeatMs = parseIntInRange(serverDraft.heartbeatIntervalMs, MIN_HEARTBEAT_INTERVAL, MAX_HEARTBEAT_INTERVAL);
      const errors: Partial<Record<ServerField, string>> = {};
      if (port === null) errors.ttydPort = 'Port Must Be A Whole Number From 1 To 65535';
      if (heartbeatMs === null) {
        errors.heartbeatIntervalMs = `Heartbeat Interval Must Be A Whole Number From ${MIN_HEARTBEAT_INTERVAL} To ${MAX_HEARTBEAT_INTERVAL}`;
      }
      if (port === null || heartbeatMs === null) {
        setFieldErrors(errors);
        showServerTab();
        return;
      }
    }
    setSaving(true);
    setRestartFields([]);
    try {
      await prefsSetTerminal(draft);
      onSaved(draft);
      if (configState === 'ready' && serverBase && port !== null && heartbeatMs !== null) {
        const serverPatch = buildServerPatch(serverDraft, serverBase, port, splitListInput(serverDraft.ttydArgs), heartbeatMs);
        if (serverPatch) {
          const r = await saveAppConfig('terminal', serverPatch);
          setServerBase(r.config);
          setServerDraft(serverDraftFromConfig(r.config));
          if (r.restartRequired && r.restartFields.length > 0) {
            setRestartFields(r.restartFields);
            return; // 保持窗口打开并提示重启；再次点击 Save 时无变更即关闭
          }
        }
      }
      onClose();
    } catch (e) {
      if (e instanceof Unauthorized) return;
      if (e instanceof AppConfigError) {
        const field = serverFieldOf(e.field);
        if (field) {
          setFieldErrors({ [field]: e.message });
          showServerTab();
        } else {
          setError(e.message);
        }
      } else {
        setError(e instanceof Error ? e.message : String(e));
      }
    } finally {
      setSaving(false);
    }
  };

  // Reset 恢复外观默认值，并把 Server 草稿恢复为默认值（保存前的可撤销草稿）。
  const handleReset = () => {
    if (saving) return;
    setDraft(DEFAULT_SETTINGS);
    if (configState === 'ready') setServerDraft(DEFAULT_SERVER_DRAFT);
    setError('');
    setFieldErrors({});
    setRestartFields([]);
  };

  return (
    <ClassicyWindow
      id="term-settings"
      appId={APP_ID}
      title="Terminal Settings"
      icon={ICON}
      windowType="utility"
      scrollable={false}
      growable
      resizable={false}
      zoomable={false}
      collapsable={false}
      closable
      backgroundColor="var(--color-system-03)"
      // 固定 500px 宽在手机上放不下：移动档撑到桌面 96%
      initialSize={mobile ? ['96%', '96%'] : [500, 520]}
      initialPosition={['center', 'center']}
      onCloseFunc={onClose}
    >
      <ClassicyForm
        className="wd-term-set-form"
        style={MONO_VAR}
        onSubmitFunc={(e) => {
          e.preventDefault();
          void handleSave();
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && !saving) onClose();
        }}
      >
        <ClassicyTabs
          key={tabNonce}
          defaultTab={activeTab}
          onTabChange={setActiveTab}
          tabs={[
            {
              title: 'Appearance',
              children: (
                <div className="wd-term-set-body">
                  <SetRow htmlFor="term-set-font" label="Font" width="wide">
                    <ClassicyComboBox
                      id="term-set-font"
                      options={fontOptions}
                      prefillValue={draft.fontFamily}
                      filter="contains"
                      disabled={saving}
                      onSelectFunc={(value) => patch({ fontFamily: value })}
                    />
                  </SetRow>
                  <SetRow htmlFor="term-set-size" label="Font Size" width="sm">
                    <ClassicySpinner
                      id="term-set-size"
                      minValue={MIN_FONT_SIZE}
                      maxValue={MAX_FONT_SIZE}
                      prefillValue={draft.fontSize}
                      disabled={saving}
                      onChangeFunc={(e) => setFontSize(e.target.value)}
                    />
                  </SetRow>
                  <SetRow htmlFor="term-set-theme" label="Theme" width="md">
                    <ClassicyPopUpMenu
                      id="term-set-theme"
                      options={THEME_OPTIONS}
                      selected={draft.theme}
                      disabled={saving}
                      onChangeFunc={(e) => patch({ theme: e.target.value as TerminalTheme })}
                    />
                  </SetRow>
                </div>
              ),
            },
            {
              title: 'Behavior',
              children: (
                <div className="wd-term-set-body">
                  <CheckField
                    id="term-set-copy"
                    label="Copy Selected Text"
                    checked={draft.copyOnSelect}
                    disabled={saving}
                    onChange={(checked) => patch({ copyOnSelect: checked })}
                  />
                  <CheckField
                    id="term-set-paste"
                    label="Right-Click To Paste"
                    checked={draft.pasteOnRightClick}
                    disabled={saving}
                    onChange={(checked) => patch({ pasteOnRightClick: checked })}
                  />
                </div>
              ),
            },
            {
              title: 'Server',
              children: (
                <div className="wd-term-set-body">
                  {configState === 'error' && (
                    <SettingsError>{`Could Not Load Terminal Configuration: ${configError}`}</SettingsError>
                  )}
                  <CheckField
                    id="term-set-enabled"
                    label="Enable Terminal"
                    checked={serverDraft.enabled}
                    disabled={serverDisabled}
                    error={fieldErrors.enabled}
                    onChange={(checked) => patchServer({ enabled: checked })}
                  />
                  <SetRow htmlFor="term-set-backend" label="Backend" width="md" error={fieldErrors.backend}>
                    <ClassicyPopUpMenu
                      id="term-set-backend"
                      options={SERVER_BACKEND_OPTIONS}
                      selected={serverDraft.backend}
                      disabled={serverDisabled}
                      onChangeFunc={(e) => patchServer({ backend: e.target.value as TerminalAppConfig['backend'] })}
                    />
                  </SetRow>
                  <SetRow
                    htmlFor="term-set-ttyd-path"
                    label="ttyd Path"
                    width="wide"
                    hint="Empty = ttyd"
                    error={fieldErrors.ttydPath}
                  >
                    <ClassicyInput
                      id="term-set-ttyd-path"
                      placeholder="ttyd"
                      prefillValue={serverDraft.ttydPath}
                      disabled={serverDisabled}
                      onChangeFunc={(e) => patchServer({ ttydPath: e.target.value })}
                    />
                  </SetRow>
                  <SetRow
                    htmlFor="term-set-ttyd-port"
                    label="ttyd Port"
                    width="sm"
                    hint="1–65535"
                    error={fieldErrors.ttydPort}
                  >
                    <ClassicyInput
                      id="term-set-ttyd-port"
                      prefillValue={serverDraft.ttydPort}
                      disabled={serverDisabled}
                      onChangeFunc={(e) => patchServer({ ttydPort: e.target.value })}
                    />
                  </SetRow>
                  <SetRow
                    htmlFor="term-set-args"
                    label="Shell Args"
                    width="wide"
                    hint="One Argument Per Line. Empty = Platform Default."
                    error={fieldErrors.ttydArgs}
                  >
                    <textarea
                      id="term-set-args"
                      className="pt-settings-textarea wd-term-set-textarea"
                      rows={3}
                      value={serverDraft.ttydArgs}
                      spellCheck={false}
                      disabled={serverDisabled}
                      aria-invalid={fieldErrors.ttydArgs ? 'true' : undefined}
                      onChange={(e) => patchServer({ ttydArgs: e.target.value })}
                    />
                  </SetRow>
                  <SetRow
                    htmlFor="term-set-cwd"
                    label="Working Directory"
                    width="wide"
                    hint="Empty = Home Folder"
                    error={fieldErrors.cwd}
                  >
                    <ClassicyInput
                      id="term-set-cwd"
                      placeholder="Home"
                      prefillValue={serverDraft.cwd}
                      disabled={serverDisabled}
                      onChangeFunc={(e) => patchServer({ cwd: e.target.value })}
                    />
                  </SetRow>
                  {windowsClient && (
                    <CheckField
                      id="term-set-wsl"
                      label="Use WSL"
                      checked={serverDraft.wsl}
                      disabled={serverDisabled}
                      error={fieldErrors.wsl}
                      onChange={(checked) => patchServer({ wsl: checked })}
                    />
                  )}
                  <CheckField
                    id="term-set-heartbeat"
                    label="WebSocket Heartbeat"
                    checked={serverDraft.heartbeatEnabled}
                    disabled={serverDisabled}
                    error={fieldErrors.heartbeatEnabled}
                    onChange={(checked) => patchServer({ heartbeatEnabled: checked })}
                  />
                  <SetRow
                    htmlFor="term-set-heartbeat-interval"
                    label="Heartbeat Interval"
                    width="sm"
                    hint="Milliseconds, 5000 To 600000. Keep Below Proxy Idle Timeout; Applies Immediately."
                    error={fieldErrors.heartbeatIntervalMs}
                  >
                    <ClassicyInput
                      id="term-set-heartbeat-interval"
                      placeholder="30000"
                      prefillValue={serverDraft.heartbeatIntervalMs}
                      disabled={serverDisabled}
                      onChangeFunc={(e) => patchServer({ heartbeatIntervalMs: e.target.value })}
                    />
                  </SetRow>
                  <div className="wd-term-set-hint">
                    Server Settings Are Stored In config.yaml; Restart WatchDog OS After Changes.
                  </div>
                </div>
              ),
            },
          ]}
        />
        <div className="wd-term-set-foot">
          {error && <SettingsError>{error}</SettingsError>}
          <SettingsRestartNotice fields={restartFields} />
          <div className="wd-term-set-actions">
            <ClassicyButton id="term-set-reset" disabled={saving} onClickFunc={handleReset}>
              Reset
            </ClassicyButton>
            <ClassicyButton
              id="term-set-save"
              isDefault
              buttonType="submit"
              disabled={saving || configState === 'loading'}
            >
              {saving ? 'Saving…' : 'Save'}
            </ClassicyButton>
          </div>
        </div>
      </ClassicyForm>
    </ClassicyWindow>
  );
}
