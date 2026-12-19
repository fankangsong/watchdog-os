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
  type LedgerAppConfig,
} from '../../../api';
import {
  SettingsError,
  SettingsHint,
  SettingsRestartNotice,
  parseIntInRange,
} from '../../../ui/SettingsCommon';
import { APP_ID, ICON } from '../lib';

/** 本地草稿：数字字段保留原始输入串，保存时统一做范围校验 */
interface LedgerDraft {
  enabled: boolean;
  dbPath: string;
  backupDir: string;
  backupKeep: string;
  maxImportBytes: string;
  busyTimeoutMs: string;
  maxBackupBytes: string;
  autoBackupOnImport: boolean;
}

type FieldKey = keyof LedgerDraft;
type FieldErrors = Partial<Record<FieldKey, string>>;

const FIELD_KEYS: FieldKey[] = [
  'enabled',
  'dbPath',
  'backupDir',
  'backupKeep',
  'maxImportBytes',
  'busyTimeoutMs',
  'maxBackupBytes',
  'autoBackupOnImport',
];

function isFieldKey(value: string): value is FieldKey {
  return (FIELD_KEYS as string[]).includes(value);
}

/** 留空数字字段回退的默认值（与 config.example.yaml 一致） */
const DEFAULTS = {
  backupKeep: 20,
  maxImportBytes: 8388608,
  busyTimeoutMs: 5000,
  maxBackupBytes: 52428800,
} as const;

function parseNumber(raw: string, min: number, max: number, fallback: number): number | null {
  if (!raw.trim()) return fallback;
  return parseIntInRange(raw, min, max);
}

function toDraft(config: LedgerAppConfig): LedgerDraft {
  return {
    enabled: config.enabled,
    dbPath: config.dbPath,
    backupDir: config.backupDir,
    backupKeep: String(config.backupKeep),
    maxImportBytes: String(config.maxImportBytes),
    busyTimeoutMs: String(config.busyTimeoutMs),
    maxBackupBytes: String(config.maxBackupBytes),
    autoBackupOnImport: config.autoBackupOnImport,
  };
}

function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/**
 * Ledger Settings 窗口：本地草稿 + 显式保存（PUT /api/config/apps/ledger）。
 * DB 路径、备份目录、busy timeout 需重启生效，保存后留在窗口内展示重启提示。
 */
export function LedgerSettingsWindow({
  onClose,
  onLogout,
}: {
  onClose: () => void;
  onLogout?: () => void;
}) {
  const [draft, setDraft] = useState<LedgerDraft | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [saveError, setSaveError] = useState('');
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState(false);
  const [restartFields, setRestartFields] = useState<string[]>([]);

  useEffect(() => {
    let alive = true;
    fetchAppConfig('ledger')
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

  const patch = (p: Partial<LedgerDraft>) => {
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

    const dbPath = draft.dbPath.trim();
    if (dbPath.length > 1024) errors.dbPath = 'Use at most 1024 characters.';

    const backupDir = draft.backupDir.trim();
    if (backupDir.length > 1024) errors.backupDir = 'Use at most 1024 characters.';

    const backupKeep = parseNumber(draft.backupKeep, 1, 200, DEFAULTS.backupKeep);
    if (backupKeep === null) errors.backupKeep = 'Enter a whole number from 1 to 200.';

    const maxImportBytes = parseNumber(draft.maxImportBytes, 1024, 1073741824, DEFAULTS.maxImportBytes);
    if (maxImportBytes === null) errors.maxImportBytes = 'Enter a whole number from 1024 to 1073741824.';

    const busyTimeoutMs = parseNumber(draft.busyTimeoutMs, 100, 600000, DEFAULTS.busyTimeoutMs);
    if (busyTimeoutMs === null) errors.busyTimeoutMs = 'Enter a whole number from 100 to 600000.';

    const maxBackupBytes = parseNumber(draft.maxBackupBytes, 1024, 1073741824, DEFAULTS.maxBackupBytes);
    if (maxBackupBytes === null) errors.maxBackupBytes = 'Enter a whole number from 1024 to 1073741824.';

    setFieldErrors(errors);
    setSaveError('');
    if (
      Object.keys(errors).length > 0 ||
      backupKeep === null ||
      maxImportBytes === null ||
      busyTimeoutMs === null ||
      maxBackupBytes === null
    ) {
      return;
    }

    setSaving(true);
    void (async () => {
      try {
        const res = await saveAppConfig('ledger', {
          enabled: draft.enabled,
          dbPath,
          backupDir,
          backupKeep,
          maxImportBytes,
          busyTimeoutMs,
          maxBackupBytes,
          autoBackupOnImport: draft.autoBackupOnImport,
        });
        if (res.restartRequired) {
          setSaving(false);
          setRestartFields(res.restartFields);
          setDone(true);
        } else {
          setSaving(false);
          onClose();
        }
      } catch (e) {
        setSaving(false);
        if (e instanceof Unauthorized) {
          onLogout?.();
          return;
        }
        if (e instanceof AppConfigError && e.field && isFieldKey(e.field)) {
          setFieldErrors({ [e.field]: e.message });
          return;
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
      id="ledger-settings"
      appId={APP_ID}
      title="Ledger Settings"
      icon={ICON}
      closable
      resizable={false}
      zoomable={false}
      collapsable={false}
      scrollable
      initialSize={[500, 600]}
      initialPosition={['center', 'center']}
      onCloseFunc={onClose}
    >
      <ClassicyForm
        layout="dialog"
        className="pt-ledger-set-form"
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
            <ClassicyControlGroup label="Ledger" layout="form">
              <ClassicyControlGroupFormRow>
                <ClassicyCheckbox
                  id="ledger-set-enabled"
                  label="Enable Ledger"
                  labelSize="small"
                  checked={draft.enabled}
                  disabled={busy}
                  onClickFunc={(checked) => patch({ enabled: checked })}
                />
              </ClassicyControlGroupFormRow>
              {note('enabled', 'Turn the Ledger app and its API on or off. Takes effect immediately.')}
            </ClassicyControlGroup>

            <ClassicyControlGroup label="Storage" layout="form">
              <ClassicyInput
                id="ledger-set-db-path"
                labelTitle="Database Path"
                labelPosition="left"
                labelSize="small"
                prefillValue={draft.dbPath}
                placeholder="Default"
                disabled={busy}
                onChangeFunc={(e) => patch({ dbPath: e.target.value })}
              />
              {note(
                'dbPath',
                'Empty = ~/.watchdog-os/ledger/ledger.db. Supports ~ prefix. Restart WatchDog OS after change.'
              )}
              <ClassicyInput
                id="ledger-set-backup-dir"
                labelTitle="Backup Directory"
                labelPosition="left"
                labelSize="small"
                prefillValue={draft.backupDir}
                placeholder="Default"
                disabled={busy}
                onChangeFunc={(e) => patch({ backupDir: e.target.value })}
              />
              {note(
                'backupDir',
                'Empty = ~/.watchdog-os/ledger-backups. Supports ~ prefix. Restart WatchDog OS after change.'
              )}
              <ClassicyInput
                id="ledger-set-backup-keep"
                labelTitle="Backup Keep"
                labelPosition="left"
                labelSize="small"
                prefillValue={draft.backupKeep}
                placeholder="20"
                disabled={busy}
                onChangeFunc={(e) => patch({ backupKeep: e.target.value })}
              />
              {note('backupKeep', '1–200 backups. Empty = 20.')}
            </ClassicyControlGroup>

            <ClassicyControlGroup label="Import" layout="form">
              <ClassicyInput
                id="ledger-set-max-import"
                labelTitle="Max Import Bytes"
                labelPosition="left"
                labelSize="small"
                prefillValue={draft.maxImportBytes}
                placeholder="8388608"
                disabled={busy}
                onChangeFunc={(e) => patch({ maxImportBytes: e.target.value })}
              />
              {note('maxImportBytes', '1024–1073741824 bytes. Empty = 8388608.')}
              <ClassicyInput
                id="ledger-set-busy-timeout"
                labelTitle="Busy Timeout (ms)"
                labelPosition="left"
                labelSize="small"
                prefillValue={draft.busyTimeoutMs}
                placeholder="5000"
                disabled={busy}
                onChangeFunc={(e) => patch({ busyTimeoutMs: e.target.value })}
              />
              {note('busyTimeoutMs', '100–600000 ms. Empty = 5000. Restart WatchDog OS after change.')}
              <ClassicyInput
                id="ledger-set-max-backup"
                labelTitle="Max Backup Bytes"
                labelPosition="left"
                labelSize="small"
                prefillValue={draft.maxBackupBytes}
                placeholder="52428800"
                disabled={busy}
                onChangeFunc={(e) => patch({ maxBackupBytes: e.target.value })}
              />
              {note('maxBackupBytes', '1024–1073741824 bytes. Empty = 52428800.')}
              <ClassicyControlGroupFormRow>
                <ClassicyCheckbox
                  id="ledger-set-auto-backup"
                  label="Auto Backup Before Import"
                  labelSize="small"
                  checked={draft.autoBackupOnImport}
                  disabled={busy}
                  onClickFunc={(checked) => patch({ autoBackupOnImport: checked })}
                />
              </ClassicyControlGroupFormRow>
              {note('autoBackupOnImport', 'Create a database backup before each CSV import.')}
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
