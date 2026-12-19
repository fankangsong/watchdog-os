import { useEffect, useState, type ReactNode } from 'react';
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
  type ShortcutsAppConfig,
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

/** 本地草稿：数字字段保留原始输入串，roots 保留多行文本，保存时统一校验并拆分 */
interface ShortcutsDraft {
  enabled: boolean;
  rootsText: string;
  dir: string;
  historyLimit: string;
  logMaxBytes: string;
  maxActive: string;
  stopGraceMs: string;
  /** 不裁剪首尾空白：原样提交给服务端 */
  gitSafeDirectory: string;
}

type FieldKey = keyof ShortcutsDraft;
type FieldErrors = Partial<Record<FieldKey, string>>;

const FIELD_KEYS: FieldKey[] = [
  'enabled',
  'rootsText',
  'dir',
  'historyLimit',
  'logMaxBytes',
  'maxActive',
  'stopGraceMs',
  'gitSafeDirectory',
];

/** 服务端字段名 roots 对应本地草稿的 rootsText */
function draftFieldFor(field: string): FieldKey | null {
  if (field === 'roots') return 'rootsText';
  return (FIELD_KEYS as string[]).includes(field) ? (field as FieldKey) : null;
}

/** 留空数字字段回退的默认值（与 config.example.yaml 一致） */
const DEFAULTS = {
  historyLimit: 20,
  logMaxBytes: 1048576,
  maxActive: 8,
  stopGraceMs: 2000,
} as const;

function parseNumber(raw: string, min: number, max: number, fallback: number): number | null {
  if (!raw.trim()) return fallback;
  return parseIntInRange(raw, min, max);
}

function toDraft(config: ShortcutsAppConfig): ShortcutsDraft {
  return {
    enabled: config.enabled,
    rootsText: listToText(config.roots),
    dir: config.dir,
    historyLimit: String(config.historyLimit),
    logMaxBytes: String(config.logMaxBytes),
    maxActive: String(config.maxActive),
    stopGraceMs: String(config.stopGraceMs),
    gitSafeDirectory: config.gitSafeDirectory,
  };
}

function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/**
 * Shortcuts Settings 窗口：本地草稿 + 显式保存（PUT /api/config/apps/shortcuts）。
 * 启用开关、脚本根目录、数据目录需重启生效，保存后留在窗口内展示重启提示。
 */
export function ShortcutsSettingsWindow({
  onClose,
  onSaved,
  onLogout,
}: {
  onClose: () => void;
  onSaved?: () => void;
  onLogout?: () => void;
}) {
  const [draft, setDraft] = useState<ShortcutsDraft | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [saveError, setSaveError] = useState('');
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState(false);
  const [restartFields, setRestartFields] = useState<string[]>([]);

  useEffect(() => {
    let alive = true;
    fetchAppConfig('shortcuts')
      .then((res) => {
        if (!alive) return;
        setDraft(toDraft(res.config));
        setLoading(false);
      })
      .catch((e: unknown) => {
        if (!alive) return;
        if (e instanceof Unauthorized) {
          onLogout?.();
          setLoading(false);
          return;
        }
        setLoadError(errorText(e));
        setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [onLogout]);

  const patch = (p: Partial<ShortcutsDraft>) => {
    setDraft((prev) => (prev ? { ...prev, ...p } : prev));
    setFieldErrors((prev) => {
      const keys = Object.keys(p) as FieldKey[];
      if (!keys.some((k) => prev[k])) return prev;
      const next = { ...prev };
      for (const k of keys) delete next[k];
      return next;
    });
    setSaveError('');
  };

  const busy = saving || done;

  const handleSubmit = () => {
    if (!draft || busy) return;

    const errors: FieldErrors = {};

    const dir = draft.dir.trim();
    if (dir.length > 1024) errors.dir = 'Use at most 1024 characters.';

    const roots = splitListInput(draft.rootsText);
    if (roots.length > 200) {
      errors.rootsText = 'Use at most 200 paths.';
    } else if (roots.some((p) => p.length > 1024)) {
      errors.rootsText = 'Each path must be at most 1024 characters.';
    }

    const historyLimit = parseNumber(draft.historyLimit, 1, 100, DEFAULTS.historyLimit);
    if (historyLimit === null) errors.historyLimit = 'Enter a whole number from 1 to 100.';

    const logMaxBytes = parseNumber(draft.logMaxBytes, 65536, 16777216, DEFAULTS.logMaxBytes);
    if (logMaxBytes === null) errors.logMaxBytes = 'Enter a whole number from 65536 to 16777216.';

    const maxActive = parseNumber(draft.maxActive, 1, 32, DEFAULTS.maxActive);
    if (maxActive === null) errors.maxActive = 'Enter a whole number from 1 to 32.';

    const stopGraceMs = parseNumber(draft.stopGraceMs, 0, 10000, DEFAULTS.stopGraceMs);
    if (stopGraceMs === null) errors.stopGraceMs = 'Enter a whole number from 0 to 10000.';

    const gitSafeDirectory = draft.gitSafeDirectory;
    if (gitSafeDirectory.length > 1024) errors.gitSafeDirectory = 'Use at most 1024 characters.';

    setFieldErrors(errors);
    setSaveError('');
    if (
      Object.keys(errors).length > 0 ||
      historyLimit === null ||
      logMaxBytes === null ||
      maxActive === null ||
      stopGraceMs === null
    ) {
      return;
    }

    setSaving(true);
    void (async () => {
      try {
        const res = await saveAppConfig('shortcuts', {
          enabled: draft.enabled,
          dir,
          roots,
          historyLimit,
          logMaxBytes,
          maxActive,
          stopGraceMs,
          gitSafeDirectory,
        });
        if (res.restartRequired) {
          setSaving(false);
          setRestartFields(res.restartFields);
          setDone(true);
        } else {
          onSaved?.();
          setSaving(false);
          onClose();
        }
      } catch (e) {
        setSaving(false);
        if (e instanceof Unauthorized) {
          onLogout?.();
          return;
        }
        if (e instanceof AppConfigError && e.field) {
          const key = draftFieldFor(e.field);
          if (key) {
            setFieldErrors({ [key]: e.message });
            return;
          }
        }
        setSaveError(errorText(e));
      }
    })();
  };

  const note = (key: FieldKey, hint: ReactNode) => {
    if (fieldErrors[key]) {
      return (
        <ClassicyControlGroupFormRow>
          <SettingsError>{fieldErrors[key]}</SettingsError>
        </ClassicyControlGroupFormRow>
      );
    }
    if (!hint) return null;
    return (
      <ClassicyControlGroupFormRow>
        <SettingsHint>{hint}</SettingsHint>
      </ClassicyControlGroupFormRow>
    );
  };

  return (
    <ClassicyWindow
      id="shortcuts-settings"
      appId={APP_ID}
      title="Shortcuts Settings"
      icon={ICON}
      closable
      resizable={false}
      zoomable={false}
      collapsable={false}
      scrollable
      initialSize={[500, 620]}
      initialPosition={['center', 'center']}
      onCloseFunc={onClose}
    >
      <ClassicyForm
        layout="dialog"
        className="pt-sc-set-form"
        onSubmitFunc={handleSubmit}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && !saving) onClose();
        }}
      >
        {loading ? (
          <SettingsHint>Loading Configuration…</SettingsHint>
        ) : loadError ? (
          <SettingsError>{loadError}</SettingsError>
        ) : draft ? (
          <ClassicyControlGroupStack>
            <ClassicyControlGroup label="General" layout="form">
              <ClassicyControlGroupFormRow>
                <ClassicyCheckbox
                  id="sc-set-enabled"
                  label="Enable Shortcuts"
                  labelSize="small"
                  checked={draft.enabled}
                  disabled={busy}
                  onClickFunc={(checked) => patch({ enabled: checked })}
                />
              </ClassicyControlGroupFormRow>
              {note('enabled', 'Enable the Shortcuts app and its API. Restart WatchDog OS after change.')}
              <ClassicyControlGroupFormRow style={{ display: 'block' }}>
                <SettingsTextArea
                  id="sc-set-roots"
                  label="Script Roots"
                  rows={4}
                  value={draft.rootsText}
                  placeholder="One path per line"
                  hint="One path per line. Empty = disabled (no script roots). Restart WatchDog OS after change."
                  error={fieldErrors.rootsText}
                  disabled={busy}
                  onChange={(next) => patch({ rootsText: next })}
                />
              </ClassicyControlGroupFormRow>
              <ClassicyInput
                id="sc-set-dir"
                labelTitle="Data Directory"
                labelPosition="left"
                labelSize="small"
                prefillValue={draft.dir}
                placeholder="Default"
                disabled={busy}
                onChangeFunc={(e) => patch({ dir: e.target.value })}
              />
              {note('dir', 'Empty = ~/.watchdog-os/shortcuts. Restart WatchDog OS after change.')}
            </ClassicyControlGroup>

            <ClassicyControlGroup label="Execution" layout="form">
              <ClassicyInput
                id="sc-set-history-limit"
                labelTitle="History Limit"
                labelPosition="left"
                labelSize="small"
                prefillValue={draft.historyLimit}
                placeholder="20"
                disabled={busy}
                onChangeFunc={(e) => patch({ historyLimit: e.target.value })}
              />
              {note('historyLimit', '1–100 runs per shortcut. Empty = 20.')}
              <ClassicyInput
                id="sc-set-log-max"
                labelTitle="Log Max Bytes"
                labelPosition="left"
                labelSize="small"
                prefillValue={draft.logMaxBytes}
                placeholder="1048576"
                disabled={busy}
                onChangeFunc={(e) => patch({ logMaxBytes: e.target.value })}
              />
              {note('logMaxBytes', '65536–16777216 bytes. Empty = 1048576.')}
              <ClassicyInput
                id="sc-set-max-active"
                labelTitle="Max Active"
                labelPosition="left"
                labelSize="small"
                prefillValue={draft.maxActive}
                placeholder="8"
                disabled={busy}
                onChangeFunc={(e) => patch({ maxActive: e.target.value })}
              />
              {note('maxActive', '1–32 concurrent runs. Empty = 8.')}
              <ClassicyInput
                id="sc-set-stop-grace"
                labelTitle="Stop Grace (ms)"
                labelPosition="left"
                labelSize="small"
                prefillValue={draft.stopGraceMs}
                placeholder="2000"
                disabled={busy}
                onChangeFunc={(e) => patch({ stopGraceMs: e.target.value })}
              />
              {note('stopGraceMs', '0–10000 ms. Empty = 2000.')}
              <ClassicyInput
                id="sc-set-git-safe"
                labelTitle="Git Safe Directory"
                labelPosition="left"
                labelSize="small"
                prefillValue={draft.gitSafeDirectory}
                placeholder="*"
                disabled={busy}
                onChangeFunc={(e) => patch({ gitSafeDirectory: e.target.value })}
              />
              {note('gitSafeDirectory', 'Empty = off. Default: *. Passed to Git as safe.directory.')}
            </ClassicyControlGroup>
          </ClassicyControlGroupStack>
        ) : null}

        <SettingsRestartNotice fields={restartFields} />
        {saveError && <SettingsError>{saveError}</SettingsError>}

        <ClassicyFormButtonRow>
          {done ? (
            <ClassicyButton isDefault onClickFunc={onClose}>
              Done
            </ClassicyButton>
          ) : loading || !!loadError || !draft ? (
            <ClassicyButton isDefault onClickFunc={onClose}>
              Close
            </ClassicyButton>
          ) : (
            <>
              <ClassicyButton disabled={saving} onClickFunc={onClose}>
                Cancel
              </ClassicyButton>
              <ClassicyButton isDefault buttonType="submit" disabled={saving || !draft}>
                {saving ? 'Saving…' : 'Save'}
              </ClassicyButton>
            </>
          )}
        </ClassicyFormButtonRow>
      </ClassicyForm>
    </ClassicyWindow>
  );
}
