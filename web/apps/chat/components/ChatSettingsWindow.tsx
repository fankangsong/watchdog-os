import { useCallback, useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import {
  ClassicyButton,
  ClassicyCheckbox,
  ClassicyForm,
  ClassicyFormButtonRow,
  ClassicyInput,
  ClassicyTabs,
  ClassicyWindow,
  type ClassicyMenuItem,
} from '@classicy/classicy';
import {
  AppConfigError,
  fetchAppConfig,
  saveAppConfig,
  Unauthorized,
  type ChatAppConfig,
} from '../../../api';
import {
  SettingsError,
  SettingsRestartNotice,
  parseIntInRange,
} from '../../../ui/SettingsCommon';
import { APP_ID, ICON } from '../lib';
import {
  SECRET_FIELDS,
  SECRET_PATHS,
  pathError,
  secretError,
  urlError,
  type SecretField,
} from '../validation';

interface ChatDraft {
  hermesEnabled: boolean;
  hermesBaseUrl: string;
  hermesModel: string;
  hermesTimeoutMs: string;
  skillsSnapshot: string;
  usageEnabled: boolean;
  deepseekBaseUrl: string;
  zaiBaseUrl: string;
  envFile: string;
  usageTimeoutMs: string;
}

const EMPTY_SECRET_INPUTS: Record<SecretField, string> = {
  hermesApiKey: '',
  hermesApiServerKey: '',
  deepseekKey: '',
  zaiKey: '',
};

const EMPTY_CLEAR_FLAGS: Record<SecretField, boolean> = {
  hermesApiKey: false,
  hermesApiServerKey: false,
  deepseekKey: false,
  zaiKey: false,
};

function draftFromConfig(cfg: ChatAppConfig): ChatDraft {
  return {
    hermesEnabled: !!cfg.hermes.enabled,
    hermesBaseUrl: cfg.hermes.baseUrl ?? '',
    hermesModel: cfg.hermes.model ?? '',
    hermesTimeoutMs: String(cfg.hermes.timeoutMs ?? 300000),
    skillsSnapshot: cfg.hermes.skillsSnapshot ?? '',
    usageEnabled: !!cfg.usage.enabled,
    deepseekBaseUrl: cfg.usage.deepseekBaseUrl ?? '',
    zaiBaseUrl: cfg.usage.zaiBaseUrl ?? '',
    envFile: cfg.usage.envFile ?? '',
    usageTimeoutMs: String(cfg.usage.timeoutMs ?? 15000),
  };
}

/** 设置行：左侧标签列 + 三档紧凑控件宽；错误与提示互斥，显示在控件列下方。 */
function SetRow({
  htmlFor,
  label,
  width,
  children,
  hint,
  error,
  meta,
}: {
  htmlFor: string;
  label: string;
  width: 'sm' | 'md' | 'wide';
  children: ReactNode;
  hint?: ReactNode;
  error?: string;
  meta?: ReactNode;
}) {
  return (
    <div className="pt-chat-set-row">
      <label className="pt-chat-set-label" htmlFor={htmlFor}>
        {label}
      </label>
      <div className="pt-chat-set-field">
        <div className={`pt-chat-set-control pt-chat-set-control-${width}`}>{children}</div>
        {error ? (
          <div className="pt-chat-set-error" role="alert">
            {error}
          </div>
        ) : hint ? (
          <div className="pt-chat-set-hint">{hint}</div>
        ) : null}
        {meta}
      </div>
    </div>
  );
}

/** 密钥行元信息：Clear Stored Key 开关与存储状态提示并排一行。 */
function SecretMeta({
  field,
  stored,
  clearFlag,
  disabled,
  hint,
  onClear,
}: {
  field: SecretField;
  stored: boolean;
  clearFlag: boolean;
  disabled: boolean;
  hint: string;
  onClear: (checked: boolean) => void;
}) {
  return (
    <div className="pt-chat-set-secret-meta">
      <ClassicyCheckbox
        id={`chat-set-${field}-clear`}
        label="Clear Stored Key"
        labelSize="small"
        checked={clearFlag}
        disabled={disabled || !stored}
        onClickFunc={onClear}
      />
      <span className="pt-chat-set-hint">{hint}</span>
    </div>
  );
}

/**
 * Chat Settings 窗口：读写 config.yaml 的 apps.chat（Hermes Proxy 与 Usage Dashboard）。
 * 参考官方控制面板（Date and Time）范式：灰底窗口、页签切换两个模块页、
 * 左标签列 + 紧凑控件列，本地草稿 + 显式 Save，Escape 关闭。
 * 密钥字段永远从空开始，留空 + 不勾选 Clear Stored Key 表示保持原值。
 */
export function ChatSettingsWindow({
  appMenu,
  onClose,
  onLogout,
}: {
  appMenu?: ClassicyMenuItem[];
  onClose: () => void;
  onLogout?: () => void;
}) {
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [loadError, setLoadError] = useState('');
  const [draft, setDraft] = useState<ChatDraft>({
    hermesEnabled: false,
    hermesBaseUrl: '',
    hermesModel: '',
    hermesTimeoutMs: '',
    skillsSnapshot: '',
    usageEnabled: false,
    deepseekBaseUrl: '',
    zaiBaseUrl: '',
    envFile: '',
    usageTimeoutMs: '',
  });
  const [stored, setStored] = useState<Record<string, boolean>>({});
  const [secretInputs, setSecretInputs] = useState<Record<SecretField, string>>(EMPTY_SECRET_INPUTS);
  const [clearFlags, setClearFlags] = useState<Record<SecretField, boolean>>(EMPTY_CLEAR_FLAGS);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [hermesError, setHermesError] = useState('');
  const [usageError, setUsageError] = useState('');
  const [generalError, setGeneralError] = useState('');
  const [restartFields, setRestartFields] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  // 当前页签（0 = Hermes Proxy，1 = Usage Dashboard）：保存校验失败时自动跳到含错误的页签
  const [activeTab, setActiveTab] = useState(0);
  // ClassicyTabs 非受控、defaultTab 仅挂载时生效；程序化跳页签时以递增 nonce 强制重挂载
  const [tabNonce, setTabNonce] = useState(0);

  const loadConfig = useCallback(async () => {
    setStatus('loading');
    setLoadError('');
    try {
      const res = await fetchAppConfig('chat');
      setDraft(draftFromConfig(res.config));
      setStored(res.secrets || {});
      setRestartFields(res.restartFields || []);
      setStatus('ready');
    } catch (e) {
      if (e instanceof Unauthorized) {
        onLogout?.();
        return;
      }
      setLoadError(e instanceof Error ? e.message : String(e));
      setStatus('error');
    }
  }, [onLogout]);

  useEffect(() => {
    void loadConfig();
  }, [loadConfig]);

  const isStored = (name: SecretField) => stored[SECRET_PATHS[name]] === true;

  function clearFieldError(key: string) {
    setFieldErrors((prev) => {
      if (!(key in prev)) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  }

  function setField<K extends keyof ChatDraft>(key: K, value: ChatDraft[K], errorKey?: string) {
    setDraft((prev) => ({ ...prev, [key]: value }));
    if (errorKey) clearFieldError(errorKey);
  }

  function setSecretInput(name: SecretField, value: string) {
    setSecretInputs((prev) => ({ ...prev, [name]: value }));
    clearFieldError(SECRET_PATHS[name]);
  }

  function setClearFlag(name: SecretField, checked: boolean) {
    setClearFlags((prev) => ({ ...prev, [name]: checked }));
    clearFieldError(SECRET_PATHS[name]);
  }

  const secretHint = (name: SecretField) =>
    isStored(name) ? 'Stored — leave blank to keep' : 'Not set — leave blank to keep unset';

  const handleSave = useCallback(() => {
    if (saving || status !== 'ready') return;
    const errs: Record<string, string> = {};

    const baseUrlErr = urlError(draft.hermesBaseUrl, true);
    if (baseUrlErr) errs['hermes.baseUrl'] = baseUrlErr;
    if (!draft.hermesModel.trim()) errs['hermes.model'] = 'Model is required.';
    else if (draft.hermesModel.trim().length > 128) errs['hermes.model'] = 'Model is too long.';
    const hermesTimeout = parseIntInRange(draft.hermesTimeoutMs, 1000, 3600000);
    if (hermesTimeout === null) errs['hermes.timeoutMs'] = 'Enter a whole number from 1000 to 3600000.';
    const snapshotErr = pathError(draft.skillsSnapshot);
    if (snapshotErr) errs['hermes.skillsSnapshot'] = snapshotErr;

    const deepseekUrlErr = urlError(draft.deepseekBaseUrl, false);
    if (deepseekUrlErr) errs['usage.deepseekBaseUrl'] = deepseekUrlErr;
    const zaiUrlErr = urlError(draft.zaiBaseUrl, false);
    if (zaiUrlErr) errs['usage.zaiBaseUrl'] = zaiUrlErr;
    const envFileErr = pathError(draft.envFile);
    if (envFileErr) errs['usage.envFile'] = envFileErr;
    const usageTimeout = parseIntInRange(draft.usageTimeoutMs, 1000, 600000);
    if (usageTimeout === null) errs['usage.timeoutMs'] = 'Enter a whole number from 1000 to 600000.';

    for (const name of SECRET_FIELDS) {
      if (clearFlags[name]) continue;
      const err = secretError(secretInputs[name].trim());
      if (err) errs[SECRET_PATHS[name]] = err;
    }
    // Chat 启用时 API Key 为必需项（已有存储值可留空保留；显式清空或从未设置必须有新输入）
    if (
      draft.hermesEnabled &&
      !errs['hermes.apiKey'] &&
      (clearFlags.hermesApiKey || (!secretInputs.hermesApiKey.trim() && !isStored('hermesApiKey')))
    ) {
      errs['hermes.apiKey'] = 'API Key Is Required For Chat.';
    }

    setFieldErrors(errs);
    setHermesError('');
    setUsageError('');
    setGeneralError('');
    if (Object.keys(errs).length > 0) {
      // 当前页签没有错误时跳到第一个含错误的页签，保证错误提示可见
      const hasHermes = Object.keys(errs).some((k) => k.startsWith('hermes.'));
      const hasUsage = Object.keys(errs).some((k) => k.startsWith('usage.'));
      const target = hasHermes ? 0 : hasUsage ? 1 : null;
      if (target !== null && target !== activeTab) {
        setActiveTab(target);
        setTabNonce((n) => n + 1);
      }
      return;
    }
    if (hermesTimeout === null || usageTimeout === null) return;

    const hermesPatch: Record<string, unknown> = {
      enabled: draft.hermesEnabled,
      baseUrl: draft.hermesBaseUrl.trim(),
      model: draft.hermesModel.trim(),
      timeoutMs: hermesTimeout,
      skillsSnapshot: draft.skillsSnapshot.trim(),
    };
    const usagePatch: Record<string, unknown> = {
      enabled: draft.usageEnabled,
      deepseekBaseUrl: draft.deepseekBaseUrl.trim(),
      zaiBaseUrl: draft.zaiBaseUrl.trim(),
      envFile: draft.envFile.trim(),
      timeoutMs: usageTimeout,
    };
    for (const name of SECRET_FIELDS) {
      const target = SECRET_PATHS[name].startsWith('hermes.') ? hermesPatch : usagePatch;
      const key = SECRET_PATHS[name].split('.')[1];
      const trimmed = secretInputs[name].trim();
      if (clearFlags[name]) target[key] = '';
      else if (trimmed !== '') target[key] = trimmed;
    }

    setSaving(true);
    void (async () => {
      try {
        const res = await saveAppConfig('chat', { hermes: hermesPatch, usage: usagePatch });
        setStored((prev) => ({ ...prev, ...(res.secrets || {}) }));
        if (res.restartRequired) {
          setRestartFields(res.restartFields || []);
          setDraft(draftFromConfig(res.config));
          setSecretInputs(EMPTY_SECRET_INPUTS);
          setClearFlags(EMPTY_CLEAR_FLAGS);
          setSaving(false);
        } else {
          onClose();
        }
      } catch (e) {
        if (e instanceof Unauthorized) {
          onLogout?.();
          return;
        }
        if (e instanceof AppConfigError) {
          if (e.field?.startsWith('hermes.')) setHermesError(e.message);
          else if (e.field?.startsWith('usage.')) setUsageError(e.message);
          else setGeneralError(e.message);
        } else {
          setGeneralError(e instanceof Error ? e.message : String(e));
        }
        setSaving(false);
      }
    })();
  }, [
    saving,
    status,
    draft,
    clearFlags,
    secretInputs,
    activeTab,
    onClose,
    onLogout,
  ]);

  return (
    <ClassicyWindow
      id="chat-settings"
      appId={APP_ID}
      title="Chat Settings"
      icon={ICON}
      scrollable="whenCapped"
      resizable={false}
      zoomable={false}
      collapsable={false}
      closable
      backgroundColor="var(--color-system-03)"
      initialSize={[460, 385]}
      initialPosition={['center', 'center']}
      appMenu={appMenu}
      onCloseFunc={onClose}
    >
      {status === 'loading' ? (
        <div className="pt-chat-settings-state">Loading…</div>
      ) : status === 'error' ? (
        <ClassicyForm className="pt-chat-settings-form" onSubmitFunc={() => undefined}>
          <SettingsError>{loadError || 'Could Not Load Chat Settings.'}</SettingsError>
          <ClassicyFormButtonRow>
            <ClassicyButton onClickFunc={() => void loadConfig()}>Retry</ClassicyButton>
            <ClassicyButton isDefault onClickFunc={onClose}>
              Close
            </ClassicyButton>
          </ClassicyFormButtonRow>
        </ClassicyForm>
      ) : (
        <ClassicyForm
          className="pt-chat-settings-form"
          onSubmitFunc={handleSave}
          onKeyDown={(e) => {
            if (e.key === 'Escape') onClose();
          }}
        >
          <ClassicyTabs
            key={tabNonce}
            defaultTab={activeTab}
            onTabChange={setActiveTab}
            tabs={[
              {
                title: 'Hermes Proxy',
                children: (
                  <div className="pt-chat-set-body">
              <div className="pt-chat-set-check">
                <ClassicyCheckbox
                  id="chat-set-hermes-enabled"
                  label="Enable Chat"
                  checked={draft.hermesEnabled}
                  disabled={saving}
                  onClickFunc={(checked) => setField('hermesEnabled', checked)}
                />
              </div>
              <SetRow
                htmlFor="chat-set-hermes-base-url"
                label="Base URL"
                width="wide"
                error={fieldErrors['hermes.baseUrl']}
              >
                <ClassicyInput
                  id="chat-set-hermes-base-url"
                  prefillValue={draft.hermesBaseUrl}
                  placeholder="http://127.0.0.1:8642"
                  disabled={saving}
                  onChangeFunc={(e) => setField('hermesBaseUrl', e.target.value, 'hermes.baseUrl')}
                />
              </SetRow>
              <SetRow
                htmlFor="chat-set-hermes-api-key"
                label="API Key"
                width="wide"
                error={fieldErrors['hermes.apiKey']}
                meta={
                  <SecretMeta
                    field="hermesApiKey"
                    stored={isStored('hermesApiKey')}
                    clearFlag={clearFlags.hermesApiKey}
                    disabled={saving}
                    hint={secretHint('hermesApiKey')}
                    onClear={(checked) => setClearFlag('hermesApiKey', checked)}
                  />
                }
              >
                <ClassicyInput
                  id="chat-set-hermes-api-key"
                  type="password"
                  analyticsPrivate
                  prefillValue={secretInputs.hermesApiKey}
                  disabled={saving || clearFlags.hermesApiKey}
                  onChangeFunc={(e) => setSecretInput('hermesApiKey', e.target.value)}
                />
              </SetRow>
              <SetRow
                htmlFor="chat-set-hermes-api-server-key"
                label="Sessions API Key"
                width="wide"
                error={fieldErrors['hermes.apiServerKey']}
                meta={
                  <SecretMeta
                    field="hermesApiServerKey"
                    stored={isStored('hermesApiServerKey')}
                    clearFlag={clearFlags.hermesApiServerKey}
                    disabled={saving}
                    hint={secretHint('hermesApiServerKey')}
                    onClear={(checked) => setClearFlag('hermesApiServerKey', checked)}
                  />
                }
              >
                <ClassicyInput
                  id="chat-set-hermes-api-server-key"
                  type="password"
                  analyticsPrivate
                  prefillValue={secretInputs.hermesApiServerKey}
                  disabled={saving || clearFlags.hermesApiServerKey}
                  onChangeFunc={(e) => setSecretInput('hermesApiServerKey', e.target.value)}
                />
              </SetRow>
              <SetRow htmlFor="chat-set-hermes-model" label="Model" width="md" error={fieldErrors['hermes.model']}>
                <ClassicyInput
                  id="chat-set-hermes-model"
                  prefillValue={draft.hermesModel}
                  placeholder="hermes-agent"
                  disabled={saving}
                  onChangeFunc={(e) => setField('hermesModel', e.target.value, 'hermes.model')}
                />
              </SetRow>
              <SetRow
                htmlFor="chat-set-hermes-timeout"
                label="Timeout (ms)"
                width="sm"
                error={fieldErrors['hermes.timeoutMs']}
              >
                <ClassicyInput
                  id="chat-set-hermes-timeout"
                  prefillValue={draft.hermesTimeoutMs}
                  placeholder="300000"
                  disabled={saving}
                  onChangeFunc={(e) => setField('hermesTimeoutMs', e.target.value, 'hermes.timeoutMs')}
                />
              </SetRow>
              <SetRow
                htmlFor="chat-set-skills-snapshot"
                label="Skills Snapshot"
                width="wide"
                error={fieldErrors['hermes.skillsSnapshot']}
                hint="Empty = ~/.hermes/.skills_prompt_snapshot.json"
              >
                <ClassicyInput
                  id="chat-set-skills-snapshot"
                  prefillValue={draft.skillsSnapshot}
                  disabled={saving}
                  onChangeFunc={(e) => setField('skillsSnapshot', e.target.value, 'hermes.skillsSnapshot')}
                />
              </SetRow>
              {hermesError && <SettingsError>{hermesError}</SettingsError>}
                  </div>
                ),
              },
              {
                title: 'Usage Dashboard',
                children: (
                  <div className="pt-chat-set-body">
              <div className="pt-chat-set-check">
                <ClassicyCheckbox
                  id="chat-set-usage-enabled"
                  label="Enable Dashboard"
                  checked={draft.usageEnabled}
                  disabled={saving}
                  onClickFunc={(checked) => setField('usageEnabled', checked)}
                />
              </div>
              <SetRow
                htmlFor="chat-set-deepseek-key"
                label="DeepSeek API Key"
                width="wide"
                error={fieldErrors['usage.deepseekKey']}
                meta={
                  <SecretMeta
                    field="deepseekKey"
                    stored={isStored('deepseekKey')}
                    clearFlag={clearFlags.deepseekKey}
                    disabled={saving}
                    hint={secretHint('deepseekKey')}
                    onClear={(checked) => setClearFlag('deepseekKey', checked)}
                  />
                }
              >
                <ClassicyInput
                  id="chat-set-deepseek-key"
                  type="password"
                  analyticsPrivate
                  prefillValue={secretInputs.deepseekKey}
                  disabled={saving || clearFlags.deepseekKey}
                  onChangeFunc={(e) => setSecretInput('deepseekKey', e.target.value)}
                />
              </SetRow>
              <SetRow
                htmlFor="chat-set-deepseek-base-url"
                label="DeepSeek Base URL"
                width="wide"
                error={fieldErrors['usage.deepseekBaseUrl']}
                hint="Empty = https://api.deepseek.com"
              >
                <ClassicyInput
                  id="chat-set-deepseek-base-url"
                  prefillValue={draft.deepseekBaseUrl}
                  disabled={saving}
                  onChangeFunc={(e) => setField('deepseekBaseUrl', e.target.value, 'usage.deepseekBaseUrl')}
                />
              </SetRow>
              <SetRow
                htmlFor="chat-set-zai-key"
                label="Zhipu API Key"
                width="wide"
                error={fieldErrors['usage.zaiKey']}
                meta={
                  <SecretMeta
                    field="zaiKey"
                    stored={isStored('zaiKey')}
                    clearFlag={clearFlags.zaiKey}
                    disabled={saving}
                    hint={secretHint('zaiKey')}
                    onClear={(checked) => setClearFlag('zaiKey', checked)}
                  />
                }
              >
                <ClassicyInput
                  id="chat-set-zai-key"
                  type="password"
                  analyticsPrivate
                  prefillValue={secretInputs.zaiKey}
                  disabled={saving || clearFlags.zaiKey}
                  onChangeFunc={(e) => setSecretInput('zaiKey', e.target.value)}
                />
              </SetRow>
              <SetRow
                htmlFor="chat-set-zai-base-url"
                label="Zhipu Base URL"
                width="wide"
                error={fieldErrors['usage.zaiBaseUrl']}
                hint="Empty = https://open.bigmodel.cn"
              >
                <ClassicyInput
                  id="chat-set-zai-base-url"
                  prefillValue={draft.zaiBaseUrl}
                  disabled={saving}
                  onChangeFunc={(e) => setField('zaiBaseUrl', e.target.value, 'usage.zaiBaseUrl')}
                />
              </SetRow>
              <SetRow
                htmlFor="chat-set-env-file"
                label="Hermes Env File"
                width="wide"
                error={fieldErrors['usage.envFile']}
                hint="Empty = /root/.hermes/.env"
              >
                <ClassicyInput
                  id="chat-set-env-file"
                  prefillValue={draft.envFile}
                  disabled={saving}
                  onChangeFunc={(e) => setField('envFile', e.target.value, 'usage.envFile')}
                />
              </SetRow>
              <SetRow
                htmlFor="chat-set-usage-timeout"
                label="Timeout (ms)"
                width="sm"
                error={fieldErrors['usage.timeoutMs']}
              >
                <ClassicyInput
                  id="chat-set-usage-timeout"
                  prefillValue={draft.usageTimeoutMs}
                  placeholder="15000"
                  disabled={saving}
                  onChangeFunc={(e) => setField('usageTimeoutMs', e.target.value, 'usage.timeoutMs')}
                />
              </SetRow>
              {usageError && <SettingsError>{usageError}</SettingsError>}
                  </div>
                ),
              },
            ]}
          />

          {generalError && <SettingsError>{generalError}</SettingsError>}
          <SettingsRestartNotice fields={restartFields} />

          <ClassicyFormButtonRow>
            <ClassicyButton disabled={saving} onClickFunc={onClose}>
              Cancel
            </ClassicyButton>
            <ClassicyButton isDefault buttonType="submit" disabled={saving}>
              {saving ? 'Saving…' : 'Save'}
            </ClassicyButton>
          </ClassicyFormButtonRow>
        </ClassicyForm>
      )}
    </ClassicyWindow>
  );
}
