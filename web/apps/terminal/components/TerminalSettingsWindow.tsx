import { useEffect, useState } from 'react';
import {
  ClassicyButton,
  ClassicyCheckbox,
  ClassicyComboBox,
  ClassicyControlGroup,
  ClassicyControlGroupFormRow,
  ClassicyControlGroupStack,
  ClassicyFormButtonRow,
  ClassicyInput,
  ClassicyPopUpMenu,
  ClassicySpinner,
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
  SettingsHint,
  SettingsRestartNotice,
  SettingsTextArea,
  parseIntInRange,
  splitListInput,
} from '../../../ui/SettingsCommon';
import {
  APP_ID,
  DEFAULT_SERVER_DRAFT,
  DEFAULT_SETTINGS,
  FALLBACK_FONT_FAMILIES,
  ICON,
  MAX_FONT_SIZE,
  MIN_FONT_SIZE,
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

type ServerField = 'enabled' | 'backend' | 'ttydPath' | 'ttydPort' | 'ttydArgs' | 'cwd' | 'wsl';

function serverFieldOf(field?: string): ServerField | null {
  if (!field) return null;
  return field === 'enabled' ||
    field === 'backend' ||
    field === 'ttydPath' ||
    field === 'ttydPort' ||
    field === 'ttydArgs' ||
    field === 'cwd' ||
    field === 'wsl'
    ? field
    : null;
}

/** 字段下方的一行提示或错误（错误优先），供 Server 分组复用。 */
function FormHintRow({ hint, error }: { hint?: string; error?: string }) {
  if (error) {
    return (
      <ClassicyControlGroupFormRow>
        <SettingsError>{error}</SettingsError>
      </ClassicyControlGroupFormRow>
    );
  }
  if (!hint) return null;
  return (
    <ClassicyControlGroupFormRow>
      <SettingsHint>{hint}</SettingsHint>
    </ClassicyControlGroupFormRow>
  );
}

/**
 * 设置面板用本地草稿：改控件不立刻改屏幕，Save 才提交并落盘。
 * - Appearance / Behavior 走 ~/.watchdog-os/data.json（/api/prefs/terminal），保存后即时生效；
 * - Server 走 ~/.watchdog-os/config.yaml（/api/config/apps/terminal），保存后需重启生效。
 * 关闭窗口丢弃草稿；Server 字段在窗口打开时从服务端加载。
 */
export function TerminalSettingsWindow({ settings, onSaved, onClose }: TerminalSettingsWindowProps) {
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
    if (configState === 'ready') {
      port = parseIntInRange(serverDraft.ttydPort, 1, 65535);
      if (port === null) {
        setFieldErrors({ ttydPort: 'Port Must Be A Whole Number From 1 To 65535' });
        return;
      }
    }
    setSaving(true);
    setRestartFields([]);
    try {
      await prefsSetTerminal(draft);
      onSaved(draft);
      if (configState === 'ready' && serverBase && port !== null) {
        const serverPatch = buildServerPatch(serverDraft, serverBase, port, splitListInput(serverDraft.ttydArgs));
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
        if (field) setFieldErrors({ [field]: e.message });
        else setError(e.message);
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
      scrollable
      resizable={false}
      zoomable={false}
      collapsable={false}
      closable
      initialSize={[460, 640]}
      initialPosition={['center', 'center']}
      onCloseFunc={onClose}
    >
      <div className="wd-term-set-form">
        <ClassicyControlGroupStack>
          <ClassicyControlGroup label="Appearance" layout="form">
            <ClassicyComboBox
              id="term-set-font"
              label="Font"
              labelPosition="left"
              labelSize="small"
              options={fontOptions}
              prefillValue={draft.fontFamily}
              filter="contains"
              disabled={saving}
              onSelectFunc={(value) => patch({ fontFamily: value })}
            />
            <ClassicySpinner
              id="term-set-size"
              labelTitle="Font size"
              labelPosition="left"
              labelSize="small"
              minValue={MIN_FONT_SIZE}
              maxValue={MAX_FONT_SIZE}
              prefillValue={draft.fontSize}
              disabled={saving}
              onChangeFunc={(e) => setFontSize(e.target.value)}
            />
            <ClassicyPopUpMenu
              id="term-set-theme"
              label="Theme"
              labelPosition="left"
              labelSize="small"
              size="small"
              options={THEME_OPTIONS}
              selected={draft.theme}
              disabled={saving}
              onChangeFunc={(e) => patch({ theme: e.target.value as TerminalTheme })}
            />
          </ClassicyControlGroup>
          <ClassicyControlGroup label="Behavior" layout="form">
            <ClassicyControlGroupFormRow>
              <ClassicyCheckbox
                id="term-set-copy"
                label="Copy selected text"
                labelSize="small"
                checked={draft.copyOnSelect}
                disabled={saving}
                onClickFunc={(checked) => patch({ copyOnSelect: checked })}
              />
            </ClassicyControlGroupFormRow>
            <ClassicyControlGroupFormRow>
              <ClassicyCheckbox
                id="term-set-paste"
                label="Right-click to paste"
                labelSize="small"
                checked={draft.pasteOnRightClick}
                disabled={saving}
                onClickFunc={(checked) => patch({ pasteOnRightClick: checked })}
              />
            </ClassicyControlGroupFormRow>
          </ClassicyControlGroup>
          <ClassicyControlGroup label="Server" layout="form">
            {configState === 'error' && (
              <ClassicyControlGroupFormRow>
                <SettingsError>{`Could Not Load Terminal Configuration: ${configError}`}</SettingsError>
              </ClassicyControlGroupFormRow>
            )}
            <ClassicyControlGroupFormRow>
              <ClassicyCheckbox
                id="term-set-enabled"
                label="Enable Terminal"
                labelSize="small"
                checked={serverDraft.enabled}
                disabled={serverDisabled}
                onClickFunc={(checked) => patchServer({ enabled: checked })}
              />
            </ClassicyControlGroupFormRow>
            <FormHintRow error={fieldErrors.enabled} />
            <ClassicyPopUpMenu
              id="term-set-backend"
              label="Backend"
              labelPosition="left"
              labelSize="small"
              size="small"
              options={SERVER_BACKEND_OPTIONS}
              selected={serverDraft.backend}
              disabled={serverDisabled}
              onChangeFunc={(e) => patchServer({ backend: e.target.value as TerminalAppConfig['backend'] })}
            />
            <FormHintRow error={fieldErrors.backend} />
            <ClassicyInput
              id="term-set-ttyd-path"
              labelTitle="ttyd Path"
              labelPosition="left"
              labelSize="small"
              placeholder="ttyd"
              prefillValue={serverDraft.ttydPath}
              disabled={serverDisabled}
              onChangeFunc={(e) => patchServer({ ttydPath: e.target.value })}
            />
            <FormHintRow hint="Empty = ttyd" error={fieldErrors.ttydPath} />
            <ClassicyInput
              id="term-set-ttyd-port"
              labelTitle="ttyd Port"
              labelPosition="left"
              labelSize="small"
              prefillValue={serverDraft.ttydPort}
              disabled={serverDisabled}
              onChangeFunc={(e) => patchServer({ ttydPort: e.target.value })}
            />
            <FormHintRow hint="1–65535" error={fieldErrors.ttydPort} />
            <ClassicyControlGroupFormRow className="wd-term-set-row">
              <SettingsTextArea
                id="term-set-args"
                label="Shell Args"
                rows={3}
                value={serverDraft.ttydArgs}
                disabled={serverDisabled}
                hint="One Argument Per Line. Empty = Platform Default."
                error={fieldErrors.ttydArgs}
                onChange={(next) => patchServer({ ttydArgs: next })}
              />
            </ClassicyControlGroupFormRow>
            <ClassicyInput
              id="term-set-cwd"
              labelTitle="Working Directory"
              labelPosition="left"
              labelSize="small"
              placeholder="Home"
              prefillValue={serverDraft.cwd}
              disabled={serverDisabled}
              onChangeFunc={(e) => patchServer({ cwd: e.target.value })}
            />
            <FormHintRow hint="Empty = Home Folder" error={fieldErrors.cwd} />
            {windowsClient && (
              <>
                <ClassicyControlGroupFormRow>
                  <ClassicyCheckbox
                    id="term-set-wsl"
                    label="Use WSL"
                    labelSize="small"
                    checked={serverDraft.wsl}
                    disabled={serverDisabled}
                    onClickFunc={(checked) => patchServer({ wsl: checked })}
                  />
                </ClassicyControlGroupFormRow>
                <FormHintRow error={fieldErrors.wsl} />
              </>
            )}
            <ClassicyControlGroupFormRow>
              <SettingsHint>Server Settings Are Stored In config.yaml; Restart WatchDog OS After Changes.</SettingsHint>
            </ClassicyControlGroupFormRow>
          </ClassicyControlGroup>
        </ClassicyControlGroupStack>
        {error && <SettingsError>{error}</SettingsError>}
        <SettingsRestartNotice fields={restartFields} />
      </div>
      <ClassicyFormButtonRow>
        <ClassicyButton id="term-set-reset" disabled={saving} onClickFunc={handleReset}>
          Reset
        </ClassicyButton>
        <ClassicyButton
          id="term-set-save"
          isDefault
          disabled={saving || configState === 'loading'}
          onClickFunc={() => void handleSave()}
        >
          {saving ? 'Saving…' : 'Save'}
        </ClassicyButton>
      </ClassicyFormButtonRow>
    </ClassicyWindow>
  );
}
