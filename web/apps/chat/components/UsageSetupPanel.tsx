import { useCallback, useEffect, useState } from 'react';
import {
  ClassicyButton,
  ClassicyControlGroup,
  ClassicyControlGroupFormRow,
  ClassicyControlGroupStack,
  ClassicyForm,
  ClassicyInput,
} from '@classicy/classicy';
import {
  AppConfigError,
  fetchAppConfig,
  fetchUsageStatus,
  saveAppConfig,
  Unauthorized,
  type ChatAppConfig,
  type UsageStatus,
} from '../../../api';
import { SettingsError, SettingsHint } from '../../../ui/SettingsCommon';
import { secretError, urlError } from '../validation';

interface UsageDraft {
  deepseekBaseUrl: string;
  zaiBaseUrl: string;
}

const DEFAULT_DEEPSEEK_URL = 'https://api.deepseek.com';
const DEFAULT_BIGMODEL_URL = 'https://open.bigmodel.cn';

function initialDraft(cfg?: ChatAppConfig): UsageDraft {
  return {
    deepseekBaseUrl: cfg?.usage.deepseekBaseUrl || DEFAULT_DEEPSEEK_URL,
    zaiBaseUrl: cfg?.usage.zaiBaseUrl || DEFAULT_BIGMODEL_URL,
  };
}

/**
 * Usage Dashboard 内联配置面板：只在用户打开 Dashboard 时才检查并提示输入 URL / API Key。
 * 保存后自动启用 Usage 并刷新余额卡片；密钥留空表示保留已存储值。
 */
export function UsageSetupPanel({
  onSaved,
  onCancel,
  onLogout,
}: {
  onSaved: () => void;
  onCancel: () => void;
  onLogout?: () => void;
}) {
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [loadError, setLoadError] = useState('');
  const [draft, setDraft] = useState<UsageDraft>(initialDraft());
  const [stored, setStored] = useState<Record<string, boolean>>({});
  const [usageStatus, setUsageStatus] = useState<UsageStatus | null>(null);
  const [deepseekKey, setDeepseekKey] = useState('');
  const [zaiKey, setZaiKey] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [generalError, setGeneralError] = useState('');
  const [saving, setSaving] = useState(false);

  const loadConfig = useCallback(async () => {
    setStatus('loading');
    setLoadError('');
    try {
      const [cfgRes, st] = await Promise.all([fetchAppConfig('chat'), fetchUsageStatus()]);
      setDraft(initialDraft(cfgRes.config));
      setStored(cfgRes.secrets || {});
      setUsageStatus(st);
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

  const isStored = (path: string) => stored[path] === true;
  const envProvided = (provider: 'deepseek' | 'bigmodel') =>
    usageStatus?.providers[provider].source === 'hermes-env';

  const patch = (p: Partial<UsageDraft>, errorKey?: string) => {
    setDraft((prev) => ({ ...prev, ...p }));
    if (errorKey) clearFieldError(errorKey);
    setGeneralError('');
  };

  function clearFieldError(key: string) {
    setFieldErrors((prev) => {
      if (!(key in prev)) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  }

  const handleSave = () => {
    if (saving || status !== 'ready') return;
    const errs: Record<string, string> = {};
    const dsUrlErr = urlError(draft.deepseekBaseUrl, false);
    if (dsUrlErr) errs['usage.deepseekBaseUrl'] = dsUrlErr;
    const bmUrlErr = urlError(draft.zaiBaseUrl, false);
    if (bmUrlErr) errs['usage.zaiBaseUrl'] = bmUrlErr;
    const deepseekKeyTrim = deepseekKey.trim();
    const zaiKeyTrim = zaiKey.trim();
    const dsKeyErr = secretError(deepseekKeyTrim);
    if (dsKeyErr) errs['usage.deepseekKey'] = dsKeyErr;
    const bmKeyErr = secretError(zaiKeyTrim);
    if (bmKeyErr) errs['usage.zaiKey'] = bmKeyErr;

    const dsReady =
      !!deepseekKeyTrim || isStored('usage.deepseekKey') || !!usageStatus?.providers.deepseek.configured;
    const bmReady = !!zaiKeyTrim || isStored('usage.zaiKey') || !!usageStatus?.providers.bigmodel.configured;
    if (!dsReady && !bmReady) {
      errs.general = 'Enter At Least One API Key (DeepSeek Or Zhipu).';
    }

    setFieldErrors(errs);
    setGeneralError('');
    if (Object.keys(errs).length > 0) return;

    const usagePatch: Record<string, unknown> = {
      enabled: true,
      deepseekBaseUrl: draft.deepseekBaseUrl.trim(),
      zaiBaseUrl: draft.zaiBaseUrl.trim(),
    };
    if (deepseekKeyTrim) usagePatch.deepseekKey = deepseekKeyTrim;
    if (zaiKeyTrim) usagePatch.zaiKey = zaiKeyTrim;

    setSaving(true);
    void (async () => {
      try {
        await saveAppConfig('chat', { usage: usagePatch });
        onSaved();
      } catch (e) {
        setSaving(false);
        if (e instanceof Unauthorized) {
          onLogout?.();
          return;
        }
        if (e instanceof AppConfigError && e.field) {
          setFieldErrors((prev) => ({ ...prev, [e.field!]: e.message }));
        } else {
          setGeneralError(e instanceof Error ? e.message : String(e));
        }
      }
    })();
  };

  if (status === 'loading') {
    return (
      <div className="wd-chat-ui wd-usage-ui">
        <div className="wd-usage-state">Loading…</div>
      </div>
    );
  }
  if (status === 'error') {
    return (
      <div className="wd-chat-ui wd-usage-ui wd-usage-setup">
        <ClassicyForm layout="dialog" className="wd-usage-setup-form" onSubmitFunc={() => undefined}>
          <SettingsError>{loadError || 'Could Not Load Usage Configuration.'}</SettingsError>
          <div className="wd-usage-setup-actions">
            <ClassicyButton onClickFunc={onCancel}>Cancel</ClassicyButton>
            <ClassicyButton isDefault onClickFunc={() => void loadConfig()}>
              Retry
            </ClassicyButton>
          </div>
        </ClassicyForm>
      </div>
    );
  }

  const dsPlaceholder = isStored('usage.deepseekKey')
    ? 'Stored — leave blank to keep'
    : envProvided('deepseek')
      ? 'Provided by Hermes env file'
      : 'Optional';
  const bmPlaceholder = isStored('usage.zaiKey')
    ? 'Stored — leave blank to keep'
    : envProvided('bigmodel')
      ? 'Provided by Hermes env file'
      : 'Optional';

  return (
    <div className="wd-chat-ui wd-usage-ui wd-usage-setup">
      <ClassicyForm
        layout="dialog"
        className="wd-usage-setup-form"
        onSubmitFunc={(e) => {
          e.preventDefault();
          handleSave();
        }}
      >
        <div className="wd-usage-setup-head">
          <div className="wd-usage-setup-lead">Configure Usage Dashboard</div>
          <SettingsHint>
            Enter A Provider URL And API Key. Leave A Key Blank To Keep Its Stored Value.
          </SettingsHint>
        </div>
        <ClassicyControlGroupStack>
          <ClassicyControlGroup label="DeepSeek" layout="form">
            <ClassicyInput
              id="usage-setup-deepseek-url"
              className="wd-usage-setup-url"
              labelTitle="Base URL"
              labelPosition="left"
              labelSize="small"
              prefillValue={draft.deepseekBaseUrl}
              placeholder={DEFAULT_DEEPSEEK_URL}
              disabled={saving}
              onChangeFunc={(e) => patch({ deepseekBaseUrl: e.target.value }, 'usage.deepseekBaseUrl')}
            />
            {fieldErrors['usage.deepseekBaseUrl'] ? (
              <ClassicyControlGroupFormRow>
                <SettingsError>{fieldErrors['usage.deepseekBaseUrl']}</SettingsError>
              </ClassicyControlGroupFormRow>
            ) : (
              <ClassicyControlGroupFormRow>
                <SettingsHint>Empty = {DEFAULT_DEEPSEEK_URL}</SettingsHint>
              </ClassicyControlGroupFormRow>
            )}
            <ClassicyInput
              id="usage-setup-deepseek-key"
              className="wd-usage-setup-key"
              labelTitle="API Key"
              labelPosition="left"
              labelSize="small"
              type="password"
              analyticsPrivate
              prefillValue={deepseekKey}
              placeholder={dsPlaceholder}
              disabled={saving}
              onChangeFunc={(e) => {
                setDeepseekKey(e.target.value);
                clearFieldError('usage.deepseekKey');
                setGeneralError('');
              }}
            />
            {fieldErrors['usage.deepseekKey'] ? (
              <ClassicyControlGroupFormRow>
                <SettingsError>{fieldErrors['usage.deepseekKey']}</SettingsError>
              </ClassicyControlGroupFormRow>
            ) : (
              <ClassicyControlGroupFormRow>
                <SettingsHint>
                  {envProvided('deepseek')
                    ? 'A Key Is Already Available From The Hermes Env File.'
                    : isStored('usage.deepseekKey')
                      ? 'Stored — Leave Blank To Keep The Existing Key.'
                      : 'Required For DeepSeek Balance.'}
                </SettingsHint>
              </ClassicyControlGroupFormRow>
            )}
          </ClassicyControlGroup>

          <ClassicyControlGroup label="BigModel (Zhipu)" layout="form">
            <ClassicyInput
              id="usage-setup-zai-url"
              className="wd-usage-setup-url"
              labelTitle="Base URL"
              labelPosition="left"
              labelSize="small"
              prefillValue={draft.zaiBaseUrl}
              placeholder={DEFAULT_BIGMODEL_URL}
              disabled={saving}
              onChangeFunc={(e) => patch({ zaiBaseUrl: e.target.value }, 'usage.zaiBaseUrl')}
            />
            {fieldErrors['usage.zaiBaseUrl'] ? (
              <ClassicyControlGroupFormRow>
                <SettingsError>{fieldErrors['usage.zaiBaseUrl']}</SettingsError>
              </ClassicyControlGroupFormRow>
            ) : (
              <ClassicyControlGroupFormRow>
                <SettingsHint>Empty = {DEFAULT_BIGMODEL_URL}</SettingsHint>
              </ClassicyControlGroupFormRow>
            )}
            <ClassicyInput
              id="usage-setup-zai-key"
              className="wd-usage-setup-key"
              labelTitle="API Key"
              labelPosition="left"
              labelSize="small"
              type="password"
              analyticsPrivate
              prefillValue={zaiKey}
              placeholder={bmPlaceholder}
              disabled={saving}
              onChangeFunc={(e) => {
                setZaiKey(e.target.value);
                clearFieldError('usage.zaiKey');
                setGeneralError('');
              }}
            />
            {fieldErrors['usage.zaiKey'] ? (
              <ClassicyControlGroupFormRow>
                <SettingsError>{fieldErrors['usage.zaiKey']}</SettingsError>
              </ClassicyControlGroupFormRow>
            ) : (
              <ClassicyControlGroupFormRow>
                <SettingsHint>
                  {envProvided('bigmodel')
                    ? 'A Key Is Already Available From The Hermes Env File.'
                    : isStored('usage.zaiKey')
                      ? 'Stored — Leave Blank To Keep The Existing Key.'
                      : 'Optional. Used For BigModel Balance.'}
                </SettingsHint>
              </ClassicyControlGroupFormRow>
            )}
          </ClassicyControlGroup>
        </ClassicyControlGroupStack>

        {(fieldErrors.general || generalError) && (
          <SettingsError>{fieldErrors.general || generalError}</SettingsError>
        )}

        <div className="wd-usage-setup-actions">
          <ClassicyButton disabled={saving} onClickFunc={onCancel}>
            Cancel
          </ClassicyButton>
          <ClassicyButton isDefault buttonType="submit" disabled={saving}>
            {saving ? 'Saving…' : 'Save & Load'}
          </ClassicyButton>
        </div>
      </ClassicyForm>
    </div>
  );
}
