// Monitor 设置窗口：读写 config.yaml 的 apps.monitor 段。
// 窗口壳、分组与控件由 Classicy 负责；多行输入、提示、错误与重启提示复用 SettingsCommon。
import { useEffect, useRef, useState } from 'react';
import {
  ClassicyButton,
  ClassicyControlGroup,
  ClassicyControlGroupFormRow,
  ClassicyControlGroupStack,
  ClassicyFormButtonRow,
  ClassicyInput,
  ClassicyWindow,
} from '@classicy/classicy';
import {
  AppConfigError,
  fetchAppConfig,
  saveAppConfig,
  Unauthorized,
  type MonitorAppConfig,
} from '../../../api';
import {
  SettingsError,
  SettingsHint,
  SettingsRestartNotice,
  SettingsTextArea,
  listToText,
  parseIntInRange,
  splitListInput,
} from '../../../ui/SettingsCommon';
import { APP_ID, ICON } from '../lib';

interface MonitorSettingsWindowProps {
  onClose: () => void;
  onLogout?: () => void;
}

interface MonitorDraft {
  diskMounts: string;
  collectIntervalMs: string;
  dockerIntervalMs: string;
  processIntervalMs: string;
  processTopN: string;
}

type MonitorField = keyof MonitorDraft;
type NumericField = 'collectIntervalMs' | 'dockerIntervalMs' | 'processIntervalMs' | 'processTopN';

const FIELDS: readonly MonitorField[] = [
  'diskMounts',
  'collectIntervalMs',
  'dockerIntervalMs',
  'processIntervalMs',
  'processTopN',
];

const DEFAULTS: Record<NumericField, number> = {
  collectIntervalMs: 2000,
  dockerIntervalMs: 5000,
  processIntervalMs: 10000,
  processTopN: 50,
};

const RANGES: Record<NumericField, readonly [number, number]> = {
  collectIntervalMs: [500, 3600000],
  dockerIntervalMs: [2000, 3600000],
  processIntervalMs: [3000, 3600000],
  processTopN: [1, 1000],
};

function draftFromConfig(cfg: MonitorAppConfig): MonitorDraft {
  return {
    diskMounts: listToText(cfg.diskMounts),
    collectIntervalMs: String(cfg.collectIntervalMs ?? DEFAULTS.collectIntervalMs),
    dockerIntervalMs: String(cfg.dockerIntervalMs ?? DEFAULTS.dockerIntervalMs),
    processIntervalMs: String(cfg.processIntervalMs ?? DEFAULTS.processIntervalMs),
    processTopN: String(cfg.processTopN ?? DEFAULTS.processTopN),
  };
}

/** 空串回退默认值，否则严格解析整数并校验范围；非法返回 null */
function parseNumericField(raw: string, field: NumericField): number | null {
  if (!raw.trim()) return DEFAULTS[field];
  const [min, max] = RANGES[field];
  return parseIntInRange(raw, min, max);
}

export function MonitorSettingsWindow({ onClose, onLogout }: MonitorSettingsWindowProps) {
  const [draft, setDraft] = useState<MonitorDraft | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<MonitorField, string>>>({});
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  /** null = 未保存；保存后需要重启时为服务端返回的字段列表 */
  const [restartFields, setRestartFields] = useState<string[] | null>(null);

  const onLogoutRef = useRef(onLogout);
  onLogoutRef.current = onLogout;

  // 挂载加载一次；用取消标志避免关闭窗口后 setState
  useEffect(() => {
    let cancelled = false;
    fetchAppConfig('monitor')
      .then((res) => {
        if (cancelled) return;
        setDraft(draftFromConfig(res.config));
        setLoading(false);
      })
      .catch((e) => {
        if (cancelled) return;
        if (e instanceof Unauthorized) {
          onLogoutRef.current?.();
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

  const update = (field: MonitorField, value: string) => {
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
    const collectIntervalMs = parseNumericField(draft.collectIntervalMs, 'collectIntervalMs');
    const dockerIntervalMs = parseNumericField(draft.dockerIntervalMs, 'dockerIntervalMs');
    const processIntervalMs = parseNumericField(draft.processIntervalMs, 'processIntervalMs');
    const processTopN = parseNumericField(draft.processTopN, 'processTopN');

    const errors: Partial<Record<MonitorField, string>> = {};
    if (collectIntervalMs === null) {
      errors.collectIntervalMs = 'Enter an integer from 500 to 3600000.';
    }
    if (dockerIntervalMs === null) {
      errors.dockerIntervalMs = 'Enter an integer from 2000 to 3600000.';
    }
    if (processIntervalMs === null) {
      errors.processIntervalMs = 'Enter an integer from 3000 to 3600000.';
    }
    if (processTopN === null) {
      errors.processTopN = 'Enter an integer from 1 to 1000.';
    }
    setError('');
    setFieldErrors(errors);
    if (
      collectIntervalMs === null ||
      dockerIntervalMs === null ||
      processIntervalMs === null ||
      processTopN === null
    ) {
      return;
    }

    setSaving(true);
    try {
      const res = await saveAppConfig('monitor', {
        diskMounts: splitListInput(draft.diskMounts),
        collectIntervalMs,
        dockerIntervalMs,
        processIntervalMs,
        processTopN,
      });
      if (res.restartRequired) {
        setRestartFields(res.restartFields || []);
      } else {
        onClose();
      }
    } catch (e) {
      if (e instanceof Unauthorized) {
        onLogoutRef.current?.();
        return;
      }
      if (e instanceof AppConfigError) {
        setError(e.message);
        if (e.field && (FIELDS as readonly string[]).includes(e.field)) {
          setFieldErrors((prev) => ({ ...prev, [e.field as MonitorField]: e.message }));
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
      id="monitor-settings"
      appId={APP_ID}
      title="Monitor Settings"
      icon={ICON}
      windowType="utility"
      scrollable={false}
      resizable={false}
      zoomable={false}
      collapsable={false}
      closable
      initialSize={[540, 500]}
      initialPosition={['center', 'center']}
      onCloseFunc={onClose}
    >
      <div className="wd-mon-set">
        {loading ? (
          <SettingsHint>Loading Settings…</SettingsHint>
        ) : loadError ? (
          <SettingsError>{loadError}</SettingsError>
        ) : draft ? (
          <>
            <ClassicyControlGroupStack>
              <ClassicyControlGroup label="Sampling" layout="form">
                <ClassicyControlGroupFormRow className="wd-mon-set-row">
                  <SettingsTextArea
                    id="mon-set-mounts"
                    label="Disk Mounts"
                    rows={3}
                    value={draft.diskMounts}
                    placeholder="/"
                    hint="One mount per line. Empty = platform default."
                    error={fieldErrors.diskMounts}
                    disabled={saving}
                    onChange={(value) => update('diskMounts', value)}
                  />
                </ClassicyControlGroupFormRow>
                <ClassicyInput
                  id="mon-set-collect"
                  labelTitle="Collect Interval (ms)"
                  labelSize="small"
                  labelPosition="left"
                  prefillValue={draft.collectIntervalMs}
                  disabled={saving}
                  onChangeFunc={(e) => update('collectIntervalMs', e.target.value)}
                />
                <ClassicyControlGroupFormRow>
                  {fieldErrors.collectIntervalMs ? (
                    <SettingsError>{fieldErrors.collectIntervalMs}</SettingsError>
                  ) : (
                    <SettingsHint>500 to 3600000 ms. Empty = 2000. Restart required.</SettingsHint>
                  )}
                </ClassicyControlGroupFormRow>
                <ClassicyInput
                  id="mon-set-docker"
                  labelTitle="Docker Interval (ms)"
                  labelSize="small"
                  labelPosition="left"
                  prefillValue={draft.dockerIntervalMs}
                  disabled={saving}
                  onChangeFunc={(e) => update('dockerIntervalMs', e.target.value)}
                />
                <ClassicyControlGroupFormRow>
                  {fieldErrors.dockerIntervalMs ? (
                    <SettingsError>{fieldErrors.dockerIntervalMs}</SettingsError>
                  ) : (
                    <SettingsHint>2000 to 3600000 ms. Empty = 5000. Restart required.</SettingsHint>
                  )}
                </ClassicyControlGroupFormRow>
                <ClassicyInput
                  id="mon-set-process"
                  labelTitle="Process Interval (ms)"
                  labelSize="small"
                  labelPosition="left"
                  prefillValue={draft.processIntervalMs}
                  disabled={saving}
                  onChangeFunc={(e) => update('processIntervalMs', e.target.value)}
                />
                <ClassicyControlGroupFormRow>
                  {fieldErrors.processIntervalMs ? (
                    <SettingsError>{fieldErrors.processIntervalMs}</SettingsError>
                  ) : (
                    <SettingsHint>3000 to 3600000 ms. Empty = 10000. Restart required.</SettingsHint>
                  )}
                </ClassicyControlGroupFormRow>
                <ClassicyInput
                  id="mon-set-topn"
                  labelTitle="Process Top N"
                  labelSize="small"
                  labelPosition="left"
                  prefillValue={draft.processTopN}
                  disabled={saving}
                  onChangeFunc={(e) => update('processTopN', e.target.value)}
                />
                <ClassicyControlGroupFormRow>
                  {fieldErrors.processTopN ? (
                    <SettingsError>{fieldErrors.processTopN}</SettingsError>
                  ) : (
                    <SettingsHint>1 to 1000. Empty = 50.</SettingsHint>
                  )}
                </ClassicyControlGroupFormRow>
              </ClassicyControlGroup>
            </ClassicyControlGroupStack>
            {(error || (restartFields !== null && restartFields.length > 0)) && (
              <div className="wd-mon-set-status">
                {error && <SettingsError>{error}</SettingsError>}
                {restartFields !== null && restartFields.length > 0 && (
                  <SettingsRestartNotice fields={restartFields} />
                )}
              </div>
            )}
          </>
        ) : null}
      </div>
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
            <ClassicyButton isDefault disabled={saving} onClickFunc={() => void handleSave()}>
              {saving ? 'Saving…' : 'Save'}
            </ClassicyButton>
          </>
        )}
      </ClassicyFormButtonRow>
    </ClassicyWindow>
  );
}
