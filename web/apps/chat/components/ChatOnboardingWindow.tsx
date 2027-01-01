import { useCallback, useEffect, useState } from 'react';
import {
  ClassicyButton,
  ClassicyControlGroup,
  ClassicyControlGroupFormRow,
  ClassicyControlGroupStack,
  ClassicyForm,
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
import { SettingsError, SettingsHint, parseIntInRange } from '../../../ui/SettingsCommon';
import { APP_ID, ICON } from '../lib';
import { useViewport } from '../../../utils/responsive';
import { pathError, secretError, urlError } from '../validation';

interface OnboardingDraft {
  baseUrl: string;
  model: string;
  timeoutMs: string;
  skillsSnapshot: string;
}

function initialDraft(cfg?: ChatAppConfig): OnboardingDraft {
  return {
    baseUrl: cfg?.hermes.baseUrl || 'http://127.0.0.1:8642',
    model: cfg?.hermes.model || 'hermes-agent',
    timeoutMs: String(cfg?.hermes.timeoutMs ?? 300000),
    skillsSnapshot: cfg?.hermes.skillsSnapshot ?? '',
  };
}

/**
 * Chat 首次启动引导：Hermes Proxy 的 Base URL / API Key / Model 为必需项。
 * 配置不完整时由 ChatApp 以模态窗口展示，保存后重新检查状态并进入聊天；
 * 窗口可关闭，关闭即退出 Chat 应用（由 ChatApp 派发 ClassicyAppClose），避免阻塞桌面。
 */
export function ChatOnboardingWindow({
  onConnected,
  onLogout,
  onClose,
}: {
  onConnected: () => void;
  onLogout?: () => void;
  onClose?: () => void;
}) {
  const { layout } = useViewport();
  const mobile = layout === 'mobile';
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [loadError, setLoadError] = useState('');
  const [draft, setDraft] = useState<OnboardingDraft>(initialDraft());
  const [stored, setStored] = useState<Record<string, boolean>>({});
  const [apiKey, setApiKey] = useState('');
  const [apiServerKey, setApiServerKey] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [generalError, setGeneralError] = useState('');
  const [saving, setSaving] = useState(false);

  const loadConfig = useCallback(async () => {
    setStatus('loading');
    setLoadError('');
    try {
      const res = await fetchAppConfig('chat');
      setDraft(initialDraft(res.config));
      setStored(res.secrets || {});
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

  const patch = (p: Partial<OnboardingDraft>, errorKey?: string) => {
    setDraft((prev) => ({ ...prev, ...p }));
    if (errorKey) {
      setFieldErrors((prev) => {
        if (!(errorKey in prev)) return prev;
        const next = { ...prev };
        delete next[errorKey];
        return next;
      });
    }
    setGeneralError('');
  };

  const isStored = (path: string) => stored[path] === true;

  const handleSubmit = () => {
    if (saving || status !== 'ready') return;
    const errs: Record<string, string> = {};
    const baseUrl = draft.baseUrl.trim();
    const baseErr = urlError(baseUrl, true);
    if (baseErr) errs['hermes.baseUrl'] = baseErr;

    const model = draft.model.trim();
    if (!model) errs['hermes.model'] = 'Model is required.';
    else if (model.length > 128) errs['hermes.model'] = 'Model is too long.';

    const timeoutMs = parseIntInRange(draft.timeoutMs, 1000, 3600000);
    if (timeoutMs === null) errs['hermes.timeoutMs'] = 'Enter a whole number from 1000 to 3600000.';

    const snapshotErr = pathError(draft.skillsSnapshot);
    if (snapshotErr) errs['hermes.skillsSnapshot'] = snapshotErr;

    const apiKeyTrim = apiKey.trim();
    const keyErr = secretError(apiKeyTrim);
    if (keyErr) errs['hermes.apiKey'] = keyErr;
    else if (!apiKeyTrim && !isStored('hermes.apiKey')) {
      errs['hermes.apiKey'] = 'API Key Is Required For Chat.';
    }
    const apiServerKeyTrim = apiServerKey.trim();
    const serverKeyErr = secretError(apiServerKeyTrim);
    if (serverKeyErr) errs['hermes.apiServerKey'] = serverKeyErr;

    setFieldErrors(errs);
    setGeneralError('');
    if (Object.keys(errs).length > 0 || timeoutMs === null) return;

    const hermesPatch: Record<string, unknown> = {
      enabled: true,
      baseUrl,
      model,
      timeoutMs,
      skillsSnapshot: draft.skillsSnapshot.trim(),
    };
    if (apiKeyTrim) hermesPatch.apiKey = apiKeyTrim;
    if (apiServerKeyTrim) hermesPatch.apiServerKey = apiServerKeyTrim;

    setSaving(true);
    void (async () => {
      try {
        await saveAppConfig('chat', { hermes: hermesPatch });
        onConnected();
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

  return (
    <ClassicyWindow
      id="chat-onboarding"
      appId={APP_ID}
      title="Chat Setup"
      icon={ICON}
      modal
      closable
      scrollable={mobile ? 'whenCapped' : false}
      resizable={false}
      zoomable={false}
      collapsable={false}
      initialSize={mobile ? ['94%', 0] : [520, 0]}
      initialPosition={['center', 'center']}
      onCloseFunc={() => onClose?.()}
    >
      {status === 'loading' ? (
        <div className="pt-chat-settings-state">Loading…</div>
      ) : status === 'error' ? (
        <ClassicyForm layout="dialog" className="pt-chat-settings-form" onSubmitFunc={() => undefined}>
          <SettingsError>{loadError || 'Could Not Load Chat Settings.'}</SettingsError>
          <div className="pt-chat-onboarding-actions">
            <ClassicyButton onClickFunc={() => void loadConfig()}>Retry</ClassicyButton>
            <ClassicyButton isDefault onClickFunc={() => onLogout?.()}>
              Sign Out
            </ClassicyButton>
          </div>
        </ClassicyForm>
      ) : (
        <ClassicyForm
          layout="dialog"
          className="pt-chat-settings-form pt-chat-onboarding"
          onSubmitFunc={(e) => {
            e.preventDefault();
            handleSubmit();
          }}
        >
          <div className="pt-chat-onboarding-head">
            <div className="pt-chat-onboarding-lead">Connect To Hermes Proxy</div>
            <SettingsHint>
              Enter The Hermes Proxy Details To Start Chatting. You Can Change Them Later In Chat Settings.
            </SettingsHint>
          </div>
          <ClassicyControlGroupStack>
            <ClassicyControlGroup label="Hermes Proxy" layout="form">
              {mobile && <label className="pt-chat-mobile-label" htmlFor="chat-setup-base-url">Base URL</label>}
              <ClassicyInput
                id="chat-setup-base-url"
                labelTitle={mobile ? undefined : 'Base URL'}
                labelPosition="left"
                labelSize="small"
                prefillValue={draft.baseUrl}
                placeholder="http://127.0.0.1:8642"
                disabled={saving}
                onChangeFunc={(e) => patch({ baseUrl: e.target.value }, 'hermes.baseUrl')}
              />
              {fieldErrors['hermes.baseUrl'] ? (
                <ClassicyControlGroupFormRow>
                  <SettingsError>{fieldErrors['hermes.baseUrl']}</SettingsError>
                </ClassicyControlGroupFormRow>
              ) : (
                <ClassicyControlGroupFormRow>
                  <SettingsHint>Required. Hermes Gateway URL, e.g. http://127.0.0.1:8642</SettingsHint>
                </ClassicyControlGroupFormRow>
              )}

              {mobile && <label className="pt-chat-mobile-label" htmlFor="chat-setup-api-key">API Key</label>}
              <ClassicyInput
                id="chat-setup-api-key"
                labelTitle={mobile ? undefined : 'API Key'}
                labelPosition="left"
                labelSize="small"
                type="password"
                analyticsPrivate
                prefillValue={apiKey}
                placeholder={isStored('hermes.apiKey') ? 'Stored — leave blank to keep' : 'Required'}
                disabled={saving}
                onChangeFunc={(e) => {
                  setApiKey(e.target.value);
                  setFieldErrors((prev) => {
                    if (!('hermes.apiKey' in prev)) return prev;
                    const next = { ...prev };
                    delete next['hermes.apiKey'];
                    return next;
                  });
                  setGeneralError('');
                }}
              />
              {fieldErrors['hermes.apiKey'] ? (
                <ClassicyControlGroupFormRow>
                  <SettingsError>{fieldErrors['hermes.apiKey']}</SettingsError>
                </ClassicyControlGroupFormRow>
              ) : (
                <ClassicyControlGroupFormRow>
                  <SettingsHint>
                    {isStored('hermes.apiKey')
                      ? 'Stored — Leave Blank To Keep The Existing Key.'
                      : 'Required. Bearer Token Used To Call Hermes.'}
                  </SettingsHint>
                </ClassicyControlGroupFormRow>
              )}

              {mobile && <label className="pt-chat-mobile-label" htmlFor="chat-setup-api-server-key">Sessions API Key</label>}
              <ClassicyInput
                id="chat-setup-api-server-key"
                labelTitle={mobile ? undefined : 'Sessions API Key'}
                labelPosition="left"
                labelSize="small"
                type="password"
                analyticsPrivate
                prefillValue={apiServerKey}
                placeholder={isStored('hermes.apiServerKey') ? 'Stored — leave blank to keep' : 'Optional'}
                disabled={saving}
                onChangeFunc={(e) => {
                  setApiServerKey(e.target.value);
                  setFieldErrors((prev) => {
                    if (!('hermes.apiServerKey' in prev)) return prev;
                    const next = { ...prev };
                    delete next['hermes.apiServerKey'];
                    return next;
                  });
                }}
              />
              {fieldErrors['hermes.apiServerKey'] && (
                <ClassicyControlGroupFormRow>
                  <SettingsError>{fieldErrors['hermes.apiServerKey']}</SettingsError>
                </ClassicyControlGroupFormRow>
              )}

              {mobile && <label className="pt-chat-mobile-label" htmlFor="chat-setup-model">Model</label>}
              <ClassicyInput
                id="chat-setup-model"
                labelTitle={mobile ? undefined : 'Model'}
                labelPosition="left"
                labelSize="small"
                prefillValue={draft.model}
                placeholder="hermes-agent"
                disabled={saving}
                onChangeFunc={(e) => patch({ model: e.target.value }, 'hermes.model')}
              />
              {fieldErrors['hermes.model'] ? (
                <ClassicyControlGroupFormRow>
                  <SettingsError>{fieldErrors['hermes.model']}</SettingsError>
                </ClassicyControlGroupFormRow>
              ) : (
                <ClassicyControlGroupFormRow>
                  <SettingsHint>Required. Default model when the client does not specify one.</SettingsHint>
                </ClassicyControlGroupFormRow>
              )}

              {mobile && <label className="pt-chat-mobile-label" htmlFor="chat-setup-timeout">Timeout (ms)</label>}
              <ClassicyInput
                id="chat-setup-timeout"
                labelTitle={mobile ? undefined : 'Timeout (ms)'}
                labelPosition="left"
                labelSize="small"
                prefillValue={draft.timeoutMs}
                placeholder="300000"
                disabled={saving}
                onChangeFunc={(e) => patch({ timeoutMs: e.target.value }, 'hermes.timeoutMs')}
              />
              {fieldErrors['hermes.timeoutMs'] ? (
                <ClassicyControlGroupFormRow>
                  <SettingsError>{fieldErrors['hermes.timeoutMs']}</SettingsError>
                </ClassicyControlGroupFormRow>
              ) : (
                <ClassicyControlGroupFormRow>
                  <SettingsHint>1000–3600000 ms. Empty = 300000.</SettingsHint>
                </ClassicyControlGroupFormRow>
              )}

              {mobile && <label className="pt-chat-mobile-label" htmlFor="chat-setup-skills-snapshot">Skills Snapshot</label>}
              <ClassicyInput
                id="chat-setup-skills-snapshot"
                labelTitle={mobile ? undefined : 'Skills Snapshot'}
                labelPosition="left"
                labelSize="small"
                prefillValue={draft.skillsSnapshot}
                disabled={saving}
                onChangeFunc={(e) => patch({ skillsSnapshot: e.target.value }, 'hermes.skillsSnapshot')}
              />
              {fieldErrors['hermes.skillsSnapshot'] ? (
                <ClassicyControlGroupFormRow>
                  <SettingsError>{fieldErrors['hermes.skillsSnapshot']}</SettingsError>
                </ClassicyControlGroupFormRow>
              ) : (
                <ClassicyControlGroupFormRow>
                  <SettingsHint>Optional. Empty = ~/.hermes/.skills_prompt_snapshot.json</SettingsHint>
                </ClassicyControlGroupFormRow>
              )}
            </ClassicyControlGroup>
          </ClassicyControlGroupStack>

          {generalError && <SettingsError>{generalError}</SettingsError>}

          <div className="pt-chat-onboarding-actions">
            <ClassicyButton isDefault buttonType="submit" disabled={saving}>
              {saving ? 'Connecting…' : 'Save & Continue'}
            </ClassicyButton>
          </div>
        </ClassicyForm>
      )}
    </ClassicyWindow>
  );
}
