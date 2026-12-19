// Files 设置窗口：读写 config.yaml 的 apps.files 段（访问根目录与归档工具路径）。
// 窗口壳、分组与控件由 Classicy 负责；多行输入、提示与错误复用 SettingsCommon。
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
  type FilesAppConfig,
} from '../../../api';
import {
  SettingsError,
  SettingsHint,
  SettingsRestartNotice,
  SettingsTextArea,
  listToText,
  splitListInput,
} from '../../../ui/SettingsCommon';
import { APP_ID, ICON } from '../lib';

interface FilesSettingsWindowProps {
  onClose: () => void;
  onLogout: () => void;
}

interface FilesDraft {
  fsRoots: string;
  tarPath: string;
  unzipPath: string;
  zipPath: string;
}

type FilesField = keyof FilesDraft;

const SERVER_FIELD_MAP: Record<string, FilesField> = {
  fsRoots: 'fsRoots',
  'archive.tarPath': 'tarPath',
  'archive.unzipPath': 'unzipPath',
  'archive.zipPath': 'zipPath',
};

function draftFromConfig(cfg: FilesAppConfig): FilesDraft {
  return {
    fsRoots: listToText(cfg.fsRoots),
    tarPath: cfg.archive?.tarPath ?? '',
    unzipPath: cfg.archive?.unzipPath ?? '',
    zipPath: cfg.archive?.zipPath ?? '',
  };
}

export function FilesSettingsWindow({ onClose, onLogout }: FilesSettingsWindowProps) {
  const [draft, setDraft] = useState<FilesDraft | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<FilesField, string>>>({});
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  /** null = 未保存；保存后需要重启时为服务端返回的字段列表（Files 目前全部即时生效） */
  const [restartFields, setRestartFields] = useState<string[] | null>(null);

  const onLogoutRef = useRef(onLogout);
  onLogoutRef.current = onLogout;

  useEffect(() => {
    let cancelled = false;
    fetchAppConfig('files')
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

  const update = (field: FilesField, value: string) => {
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
    setError('');
    setFieldErrors({});
    setSaving(true);
    try {
      const res = await saveAppConfig('files', {
        fsRoots: splitListInput(draft.fsRoots),
        archive: {
          tarPath: draft.tarPath.trim(),
          unzipPath: draft.unzipPath.trim(),
          zipPath: draft.zipPath.trim(),
        },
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
        const field = e.field ? SERVER_FIELD_MAP[e.field] : undefined;
        if (field) setFieldErrors((prev) => ({ ...prev, [field]: e.message }));
      } else {
        setError(e instanceof Error ? e.message : String(e));
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <ClassicyWindow
      id="fm-settings"
      appId={APP_ID}
      title="Files Settings"
      icon={ICON}
      windowType="utility"
      scrollable={false}
      resizable={false}
      zoomable={false}
      collapsable={false}
      closable
      initialSize={[540, 460]}
      initialPosition={['center', 'center']}
      onCloseFunc={onClose}
    >
      <div className="wd-fm-set">
        {loading ? (
          <SettingsHint>Loading Settings…</SettingsHint>
        ) : loadError ? (
          <SettingsError>{loadError}</SettingsError>
        ) : draft ? (
          <>
            <ClassicyControlGroupStack>
              <ClassicyControlGroup label="Access" layout="form">
                <ClassicyControlGroupFormRow className="wd-fm-set-row">
                  <SettingsTextArea
                    id="fm-set-roots"
                    label="Allowed Roots"
                    rows={4}
                    value={draft.fsRoots}
                    placeholder="/"
                    hint="One root path per line. Empty = platform default."
                    error={fieldErrors.fsRoots}
                    disabled={saving}
                    onChange={(value) => update('fsRoots', value)}
                  />
                </ClassicyControlGroupFormRow>
              </ClassicyControlGroup>
              <ClassicyControlGroup label="Archive Tools" layout="form">
                <ClassicyInput
                  id="fm-set-tar"
                  labelTitle="Tar Path"
                  labelSize="small"
                  labelPosition="left"
                  prefillValue={draft.tarPath}
                  disabled={saving}
                  onChangeFunc={(e) => update('tarPath', e.target.value)}
                />
                <ClassicyControlGroupFormRow>
                  {fieldErrors.tarPath ? (
                    <SettingsError>{fieldErrors.tarPath}</SettingsError>
                  ) : (
                    <SettingsHint>Empty = auto-detect.</SettingsHint>
                  )}
                </ClassicyControlGroupFormRow>
                <ClassicyInput
                  id="fm-set-unzip"
                  labelTitle="Unzip Path"
                  labelSize="small"
                  labelPosition="left"
                  prefillValue={draft.unzipPath}
                  disabled={saving}
                  onChangeFunc={(e) => update('unzipPath', e.target.value)}
                />
                <ClassicyControlGroupFormRow>
                  {fieldErrors.unzipPath ? (
                    <SettingsError>{fieldErrors.unzipPath}</SettingsError>
                  ) : (
                    <SettingsHint>Empty = auto-detect.</SettingsHint>
                  )}
                </ClassicyControlGroupFormRow>
                <ClassicyInput
                  id="fm-set-zip"
                  labelTitle="Zip Path"
                  labelSize="small"
                  labelPosition="left"
                  prefillValue={draft.zipPath}
                  disabled={saving}
                  onChangeFunc={(e) => update('zipPath', e.target.value)}
                />
                <ClassicyControlGroupFormRow>
                  {fieldErrors.zipPath ? (
                    <SettingsError>{fieldErrors.zipPath}</SettingsError>
                  ) : (
                    <SettingsHint>Empty = auto-detect.</SettingsHint>
                  )}
                </ClassicyControlGroupFormRow>
              </ClassicyControlGroup>
            </ClassicyControlGroupStack>
            {(error || (restartFields !== null && restartFields.length > 0)) && (
              <div className="wd-fm-set-status">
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
