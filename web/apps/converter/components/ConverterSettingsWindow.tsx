// Converter 设置窗口：读写 config.yaml 的 apps.converter 段（FFmpeg 路径与转换超时）。
// 窗口壳、分组与控件由 Classicy 负责；提示、错误与重启提示复用 SettingsCommon。
import { useEffect, useRef, useState } from 'react';
import {
  ClassicyButton,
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
  type ConverterAppConfig,
} from '../../../api';
import {
  SettingsError,
  SettingsHint,
  SettingsRestartNotice,
  parseIntInRange,
} from '../../../ui/SettingsCommon';
import { APP_ID, ICON } from '../lib';

interface ConverterSettingsWindowProps {
  onClose: () => void;
  onLogout: () => void;
}

interface ConverterDraft {
  bin: string;
  timeoutMs: string;
}

type ConverterField = keyof ConverterDraft;

const DEFAULT_TIMEOUT_MS = 120000;

function draftFromConfig(cfg: ConverterAppConfig): ConverterDraft {
  return {
    bin: cfg.bin ?? '',
    timeoutMs: String(cfg.timeoutMs ?? DEFAULT_TIMEOUT_MS),
  };
}

export function ConverterSettingsWindow({ onClose, onLogout }: ConverterSettingsWindowProps) {
  const [draft, setDraft] = useState<ConverterDraft | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<ConverterField, string>>>({});
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  /** null = 未保存；保存后需要重启时为服务端返回的字段列表（Converter 目前全部即时生效） */
  const [restartFields, setRestartFields] = useState<string[] | null>(null);

  // 提交失败后把焦点移到第一个错误字段（ClassicyInput 转发原生 <input> ref）
  const binRef = useRef<HTMLInputElement>(null);
  const timeoutRef = useRef<HTMLInputElement>(null);
  const focusField = (field: 'bin' | 'timeoutMs') => {
    (field === 'bin' ? binRef : timeoutRef).current?.focus();
  };

  const onLogoutRef = useRef(onLogout);
  onLogoutRef.current = onLogout;

  useEffect(() => {
    let cancelled = false;
    fetchAppConfig('converter')
      .then((res) => {
        if (cancelled) return;
        setDraft(draftFromConfig(res.config));
        setLoading(false);
      })
      .catch((e) => {
        if (cancelled) return;
        if (e instanceof Unauthorized) {
          onLogoutRef.current();
          setLoading(false);
          return;
        }
        setLoadError(e instanceof Error ? e.message : String(e));
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const update = (field: ConverterField, value: string) => {
    setDraft((prev) => (prev ? { ...prev, [field]: value } : prev));
    setFieldErrors((prev) => {
      if (!prev[field]) return prev;
      const next = { ...prev };
      delete next[field];
      return next;
    });
    setError('');
  };

  const handleSave = async () => {
    if (!draft || saving) return;
    const timeoutMs = draft.timeoutMs.trim()
      ? parseIntInRange(draft.timeoutMs, 1000, 600000)
      : DEFAULT_TIMEOUT_MS;
    setError('');
    setFieldErrors(timeoutMs === null ? { timeoutMs: 'Enter an integer from 1000 to 600000.' } : {});
    if (timeoutMs === null) {
      focusField('timeoutMs');
      return;
    }

    setSaving(true);
    try {
      const res = await saveAppConfig('converter', {
        bin: draft.bin.trim(),
        timeoutMs,
      });
      if (res.restartRequired) {
        setRestartFields(res.restartFields || []);
      } else {
        onClose();
      }
    } catch (e) {
      if (e instanceof Unauthorized) {
        onLogoutRef.current();
        return;
      }
      if (e instanceof AppConfigError) {
        setError(e.message);
        const field = e.field;
        if (field === 'bin' || field === 'timeoutMs') {
          setFieldErrors((prev) => ({ ...prev, [field]: e.message }));
          focusField(field);
        }
      } else {
        setError(e instanceof Error ? e.message : String(e));
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <ClassicyWindow
      id="converter-settings"
      appId={APP_ID}
      title="Converter Settings"
      icon={ICON}
      windowType="utility"
      scrollable={false}
      resizable={false}
      zoomable={false}
      collapsable={false}
      closable
      initialSize={[480, 0]}
      initialPosition={['center', 'center']}
      onCloseFunc={onClose}
    >
      <ClassicyForm
        className="pt-conv-set"
        onSubmitFunc={(e) => {
          e.preventDefault();
          void handleSave();
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && !saving) onClose();
        }}
      >
        {loading ? (
          <SettingsHint>Loading Settings…</SettingsHint>
        ) : loadError ? (
          <SettingsError>{loadError}</SettingsError>
        ) : draft ? (
          <>
            <ClassicyControlGroupStack>
              <ClassicyControlGroup label="Server" layout="form">
                <ClassicyInput
                  id="cv-set-bin"
                  ref={binRef}
                  labelTitle="FFmpeg Binary"
                  labelSize="small"
                  labelPosition="left"
                  prefillValue={draft.bin}
                  disabled={saving}
                  onChangeFunc={(e) => update('bin', e.target.value)}
                />
                <ClassicyControlGroupFormRow>
                  {fieldErrors.bin ? (
                    <SettingsError>{fieldErrors.bin}</SettingsError>
                  ) : (
                    <SettingsHint>Empty or ffmpeg = use PATH.</SettingsHint>
                  )}
                </ClassicyControlGroupFormRow>
                <ClassicyInput
                  id="cv-set-timeout"
                  ref={timeoutRef}
                  labelTitle="Conversion Timeout (ms)"
                  labelSize="small"
                  labelPosition="left"
                  prefillValue={draft.timeoutMs}
                  disabled={saving}
                  onChangeFunc={(e) => update('timeoutMs', e.target.value)}
                />
                <ClassicyControlGroupFormRow>
                  {fieldErrors.timeoutMs ? (
                    <SettingsError>{fieldErrors.timeoutMs}</SettingsError>
                  ) : (
                    <SettingsHint>1000 to 600000 ms. Empty = 120000.</SettingsHint>
                  )}
                </ClassicyControlGroupFormRow>
              </ClassicyControlGroup>
            </ClassicyControlGroupStack>
            {(error || (restartFields !== null && restartFields.length > 0)) && (
              <div className="pt-conv-set-status">
                {error && <SettingsError>{error}</SettingsError>}
                {restartFields !== null && restartFields.length > 0 && (
                  <SettingsRestartNotice fields={restartFields} />
                )}
              </div>
            )}
          </>
        ) : null}
        <ClassicyFormButtonRow>
          {loading || !!loadError || !draft ? (
            <ClassicyButton isDefault onClickFunc={onClose}>
              Close
            </ClassicyButton>
          ) : restartFields !== null ? (
            <ClassicyButton isDefault onClickFunc={onClose}>
              Done
            </ClassicyButton>
          ) : (
            <>
              <ClassicyButton disabled={saving} onClickFunc={onClose}>
                Cancel
              </ClassicyButton>
              <ClassicyButton isDefault buttonType="submit" disabled={saving}>
                {saving ? 'Saving…' : 'Save'}
              </ClassicyButton>
            </>
          )}
        </ClassicyFormButtonRow>
      </ClassicyForm>
    </ClassicyWindow>
  );
}
