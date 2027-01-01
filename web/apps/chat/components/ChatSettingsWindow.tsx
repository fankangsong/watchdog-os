import { useCallback, useEffect, useState, type ReactNode } from 'react';
import {
  ClassicyButton,
  ClassicyCheckbox,
  ClassicyForm,
  ClassicyFormButtonRow,
  ClassicyInput,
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
import { useViewport } from '../../../utils/responsive';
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
}

const EMPTY_SECRET_INPUTS: Record<SecretField, string> = {
  hermesApiKey: '',
  hermesApiServerKey: '',
};

const EMPTY_CLEAR_FLAGS: Record<SecretField, boolean> = {
  hermesApiKey: false,
  hermesApiServerKey: false,
};

function draftFromConfig(cfg: ChatAppConfig): ChatDraft {
  return {
    hermesEnabled: !!cfg.hermes.enabled,
    hermesBaseUrl: cfg.hermes.baseUrl ?? '',
    hermesModel: cfg.hermes.model ?? '',
    hermesTimeoutMs: String(cfg.hermes.timeoutMs ?? 300000),
    skillsSnapshot: cfg.hermes.skillsSnapshot ?? '',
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
 * Chat Settings 窗口：读写 config.yaml 的 apps.chat（Hermes Proxy）。
 * 参考官方控制面板（Date and Time）范式：灰底窗口、左标签列 + 紧凑控件列、
 * 本地草稿 + 显式 Save，Escape 关闭。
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
  const { layout } = useViewport();
  const mobile = layout === 'mobile';
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [loadError, setLoadError] = useState('');
  const [draft, setDraft] = useState<ChatDraft>({
    hermesEnabled: false,
    hermesBaseUrl: '',
    hermesModel: '',
    hermesTimeoutMs: '',
    skillsSnapshot: '',
  });
  const [stored, setStored] = useState<Record<string, boolean>>({});
  const [secretInputs, setSecretInputs] = useState<Record<SecretField, string>>(EMPTY_SECRET_INPUTS);
  const [clearFlags, setClearFlags] = useState<Record<SecretField, boolean>>(EMPTY_CLEAR_FLAGS);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [hermesError, setHermesError] = useState('');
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
    setGeneralError('');
    if (Object.keys(errs).length > 0 || hermesTimeout === null) return;

    const hermesPatch: Record<string, unknown> = {
      enabled: draft.hermesEnabled,
      baseUrl: draft.hermesBaseUrl.trim(),
      model: draft.hermesModel.trim(),
      timeoutMs: hermesTimeout,
      skillsSnapshot: draft.skillsSnapshot.trim(),
    };
    for (const name of SECRET_FIELDS) {
      const key = SECRET_PATHS[name].split('.')[1];
      const trimmed = secretInputs[name].trim();
      if (clearFlags[name]) hermesPatch[key] = '';
      else if (trimmed !== '') hermesPatch[key] = trimmed;
    }

    setSaving(true);
    void (async () => {
      try {
        const res = await saveAppConfig('chat', { hermes: hermesPatch });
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
          setHermesError(e.message);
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
    stored,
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
      initialSize={mobile ? ['94%', 0] : [460, 0]}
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
            <SetRow htmlFor="chat-set-hermes-base-url" label="Base URL" width="wide" error={fieldErrors['hermes.baseUrl']}>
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
            <SetRow htmlFor="chat-set-hermes-timeout" label="Timeout (ms)" width="sm" error={fieldErrors['hermes.timeoutMs']}>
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
