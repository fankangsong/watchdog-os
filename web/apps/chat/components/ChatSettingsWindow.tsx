import { useCallback, useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import {
  ClassicyButton,
  ClassicyCheckbox,
  ClassicyControlGroup,
  ClassicyControlGroupFormRow,
  ClassicyControlGroupStack,
  ClassicyForm,
  ClassicyFormButtonRow,
  ClassicyInput,
  ClassicyWindow,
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
  SettingsHint,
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

function ErrorRow({ message }: { message?: string }) {
  if (!message) return null;
  return (
    <ClassicyControlGroupFormRow>
      <SettingsError>{message}</SettingsError>
    </ClassicyControlGroupFormRow>
  );
}

function HintRow({ children }: { children: ReactNode }) {
  return (
    <ClassicyControlGroupFormRow>
      <SettingsHint>{children}</SettingsHint>
    </ClassicyControlGroupFormRow>
  );
}

/**
 * Chat Settings 窗口：读写 config.yaml 的 apps.chat（Hermes Proxy 与 Usage Dashboard）。
 * 密钥字段永远从空开始，留空 + 不勾选 Clear Stored Key 表示保持原值。
 */
export function ChatSettingsWindow({
  onClose,
  onLogout,
}: {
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
    if (Object.keys(errs).length > 0) return;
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
    onClose,
    onLogout,
  ]);

  return (
    <ClassicyWindow
      id="chat-settings"
      appId={APP_ID}
      title="Chat Settings"
      icon={ICON}
      scrollable
      resizable={false}
      zoomable={false}
      collapsable={false}
      closable
      initialSize={[520, 620]}
      initialPosition={['center', 'center']}
      minimumSize={[420, 320]}
      onCloseFunc={onClose}
    >
      {status === 'loading' ? (
        <div className="pt-chat-settings-state">Loading…</div>
      ) : status === 'error' ? (
        <ClassicyForm layout="dialog" className="pt-chat-settings-form" onSubmitFunc={() => undefined}>
          <SettingsError>{loadError || 'Could Not Load Chat Settings.'}</SettingsError>
          <ClassicyFormButtonRow>
            <ClassicyButton onClickFunc={() => void loadConfig()}>Retry</ClassicyButton>
            <ClassicyButton isDefault onClickFunc={onClose}>
              Close
            </ClassicyButton>
          </ClassicyFormButtonRow>
        </ClassicyForm>
      ) : (
        <ClassicyForm layout="dialog" className="pt-chat-settings-form" onSubmitFunc={handleSave}>
          <ClassicyControlGroupStack>
            <ClassicyControlGroup label="Hermes Proxy" layout="form">
              <ClassicyControlGroupFormRow>
                <ClassicyCheckbox
                  id="chat-set-hermes-enabled"
                  label="Enable Chat"
                  labelSize="small"
                  checked={draft.hermesEnabled}
                  disabled={saving}
                  onClickFunc={(checked) => setField('hermesEnabled', checked)}
                />
              </ClassicyControlGroupFormRow>
              <ClassicyInput
                id="chat-set-hermes-base-url"
                labelTitle="Base URL"
                labelPosition="left"
                labelSize="small"
                prefillValue={draft.hermesBaseUrl}
                placeholder="http://127.0.0.1:8642"
                disabled={saving}
                onChangeFunc={(e) => setField('hermesBaseUrl', e.target.value, 'hermes.baseUrl')}
              />
              <ErrorRow message={fieldErrors['hermes.baseUrl']} />
              <ClassicyInput
                id="chat-set-hermes-api-key"
                labelTitle="API Key"
                labelPosition="left"
                labelSize="small"
                type="password"
                analyticsPrivate
                prefillValue={secretInputs.hermesApiKey}
                placeholder={isStored('hermesApiKey') ? 'Stored — leave blank to keep' : 'Leave blank'}
                disabled={saving || clearFlags.hermesApiKey}
                onChangeFunc={(e) => setSecretInput('hermesApiKey', e.target.value)}
              />
              <ErrorRow message={fieldErrors['hermes.apiKey']} />
              <ClassicyControlGroupFormRow>
                <div className="pt-chat-settings-secret-meta">
                  <ClassicyCheckbox
                    id="chat-set-hermes-api-key-clear"
                    label="Clear Stored Key"
                    labelSize="small"
                    checked={clearFlags.hermesApiKey}
                    disabled={saving || !isStored('hermesApiKey')}
                    onClickFunc={(checked) => setClearFlag('hermesApiKey', checked)}
                  />
                  <SettingsHint>{secretHint('hermesApiKey')}</SettingsHint>
                </div>
              </ClassicyControlGroupFormRow>
              <ClassicyInput
                id="chat-set-hermes-api-server-key"
                labelTitle="Sessions API Key"
                labelPosition="left"
                labelSize="small"
                type="password"
                analyticsPrivate
                prefillValue={secretInputs.hermesApiServerKey}
                placeholder={isStored('hermesApiServerKey') ? 'Stored — leave blank to keep' : 'Leave blank'}
                disabled={saving || clearFlags.hermesApiServerKey}
                onChangeFunc={(e) => setSecretInput('hermesApiServerKey', e.target.value)}
              />
              <ErrorRow message={fieldErrors['hermes.apiServerKey']} />
              <ClassicyControlGroupFormRow>
                <div className="pt-chat-settings-secret-meta">
                  <ClassicyCheckbox
                    id="chat-set-hermes-api-server-key-clear"
                    label="Clear Stored Key"
                    labelSize="small"
                    checked={clearFlags.hermesApiServerKey}
                    disabled={saving || !isStored('hermesApiServerKey')}
                    onClickFunc={(checked) => setClearFlag('hermesApiServerKey', checked)}
                  />
                  <SettingsHint>{secretHint('hermesApiServerKey')}</SettingsHint>
                </div>
              </ClassicyControlGroupFormRow>
              <ClassicyInput
                id="chat-set-hermes-model"
                labelTitle="Model"
                labelPosition="left"
                labelSize="small"
                prefillValue={draft.hermesModel}
                placeholder="hermes-agent"
                disabled={saving}
                onChangeFunc={(e) => setField('hermesModel', e.target.value, 'hermes.model')}
              />
              <ErrorRow message={fieldErrors['hermes.model']} />
              <ClassicyInput
                id="chat-set-hermes-timeout"
                labelTitle="Timeout (ms)"
                labelPosition="left"
                labelSize="small"
                prefillValue={draft.hermesTimeoutMs}
                placeholder="300000"
                disabled={saving}
                onChangeFunc={(e) => setField('hermesTimeoutMs', e.target.value, 'hermes.timeoutMs')}
              />
              <ErrorRow message={fieldErrors['hermes.timeoutMs']} />
              <ClassicyInput
                id="chat-set-skills-snapshot"
                labelTitle="Skills Snapshot"
                labelPosition="left"
                labelSize="small"
                prefillValue={draft.skillsSnapshot}
                disabled={saving}
                onChangeFunc={(e) => setField('skillsSnapshot', e.target.value, 'hermes.skillsSnapshot')}
              />
              {fieldErrors['hermes.skillsSnapshot'] ? (
                <ErrorRow message={fieldErrors['hermes.skillsSnapshot']} />
              ) : (
                <HintRow>Empty = ~/.hermes/.skills_prompt_snapshot.json</HintRow>
              )}
              {hermesError && (
                <ClassicyControlGroupFormRow>
                  <SettingsError>{hermesError}</SettingsError>
                </ClassicyControlGroupFormRow>
              )}
            </ClassicyControlGroup>

            <ClassicyControlGroup label="Usage Dashboard" layout="form">
              <ClassicyControlGroupFormRow>
                <ClassicyCheckbox
                  id="chat-set-usage-enabled"
                  label="Enable Dashboard"
                  labelSize="small"
                  checked={draft.usageEnabled}
                  disabled={saving}
                  onClickFunc={(checked) => setField('usageEnabled', checked)}
                />
              </ClassicyControlGroupFormRow>
              <ClassicyInput
                id="chat-set-deepseek-key"
                labelTitle="DeepSeek API Key"
                labelPosition="left"
                labelSize="small"
                type="password"
                analyticsPrivate
                prefillValue={secretInputs.deepseekKey}
                placeholder={isStored('deepseekKey') ? 'Stored — leave blank to keep' : 'Leave blank'}
                disabled={saving || clearFlags.deepseekKey}
                onChangeFunc={(e) => setSecretInput('deepseekKey', e.target.value)}
              />
              <ErrorRow message={fieldErrors['usage.deepseekKey']} />
              <ClassicyControlGroupFormRow>
                <div className="pt-chat-settings-secret-meta">
                  <ClassicyCheckbox
                    id="chat-set-deepseek-key-clear"
                    label="Clear Stored Key"
                    labelSize="small"
                    checked={clearFlags.deepseekKey}
                    disabled={saving || !isStored('deepseekKey')}
                    onClickFunc={(checked) => setClearFlag('deepseekKey', checked)}
                  />
                  <SettingsHint>{secretHint('deepseekKey')}</SettingsHint>
                </div>
              </ClassicyControlGroupFormRow>
              <ClassicyInput
                id="chat-set-deepseek-base-url"
                labelTitle="DeepSeek Base URL"
                labelPosition="left"
                labelSize="small"
                prefillValue={draft.deepseekBaseUrl}
                disabled={saving}
                onChangeFunc={(e) => setField('deepseekBaseUrl', e.target.value, 'usage.deepseekBaseUrl')}
              />
              {fieldErrors['usage.deepseekBaseUrl'] ? (
                <ErrorRow message={fieldErrors['usage.deepseekBaseUrl']} />
              ) : (
                <HintRow>Empty = https://api.deepseek.com</HintRow>
              )}
              <ClassicyInput
                id="chat-set-zai-key"
                labelTitle="Zhipu API Key"
                labelPosition="left"
                labelSize="small"
                type="password"
                analyticsPrivate
                prefillValue={secretInputs.zaiKey}
                placeholder={isStored('zaiKey') ? 'Stored — leave blank to keep' : 'Leave blank'}
                disabled={saving || clearFlags.zaiKey}
                onChangeFunc={(e) => setSecretInput('zaiKey', e.target.value)}
              />
              <ErrorRow message={fieldErrors['usage.zaiKey']} />
              <ClassicyControlGroupFormRow>
                <div className="pt-chat-settings-secret-meta">
                  <ClassicyCheckbox
                    id="chat-set-zai-key-clear"
                    label="Clear Stored Key"
                    labelSize="small"
                    checked={clearFlags.zaiKey}
                    disabled={saving || !isStored('zaiKey')}
                    onClickFunc={(checked) => setClearFlag('zaiKey', checked)}
                  />
                  <SettingsHint>{secretHint('zaiKey')}</SettingsHint>
                </div>
              </ClassicyControlGroupFormRow>
              <ClassicyInput
                id="chat-set-zai-base-url"
                labelTitle="Zhipu Base URL"
                labelPosition="left"
                labelSize="small"
                prefillValue={draft.zaiBaseUrl}
                disabled={saving}
                onChangeFunc={(e) => setField('zaiBaseUrl', e.target.value, 'usage.zaiBaseUrl')}
              />
              {fieldErrors['usage.zaiBaseUrl'] ? (
                <ErrorRow message={fieldErrors['usage.zaiBaseUrl']} />
              ) : (
                <HintRow>Empty = https://open.bigmodel.cn</HintRow>
              )}
              <ClassicyInput
                id="chat-set-env-file"
                labelTitle="Hermes Env File"
                labelPosition="left"
                labelSize="small"
                prefillValue={draft.envFile}
                disabled={saving}
                onChangeFunc={(e) => setField('envFile', e.target.value, 'usage.envFile')}
              />
              {fieldErrors['usage.envFile'] ? (
                <ErrorRow message={fieldErrors['usage.envFile']} />
              ) : (
                <HintRow>Empty = /root/.hermes/.env</HintRow>
              )}
              <ClassicyInput
                id="chat-set-usage-timeout"
                labelTitle="Timeout (ms)"
                labelPosition="left"
                labelSize="small"
                prefillValue={draft.usageTimeoutMs}
                placeholder="15000"
                disabled={saving}
                onChangeFunc={(e) => setField('usageTimeoutMs', e.target.value, 'usage.timeoutMs')}
              />
              <ErrorRow message={fieldErrors['usage.timeoutMs']} />
              {usageError && (
                <ClassicyControlGroupFormRow>
                  <SettingsError>{usageError}</SettingsError>
                </ClassicyControlGroupFormRow>
              )}
            </ClassicyControlGroup>
          </ClassicyControlGroupStack>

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
