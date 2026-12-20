// Camera 设置窗口：读写 config.yaml 的 apps.camera 段（拍照画质/录音/最长录像/目录/ffmpeg 路径）。
// 视觉对齐 Layout Settings：灰底窗口（--color-system-03）+ 2px groove 分组 + 粗体分组标题压在边线上，
// 左标签列 + 三档控件宽（110 / 160 / 200px）；Classicy 原生输入/复选框/按钮由框架负责。
import { useEffect, useRef, useState } from 'react';
import {
  ClassicyButton,
  ClassicyCheckbox,
  ClassicyForm,
  ClassicyInput,
  ClassicyWindow,
} from '@classicy/classicy';
import {
  AppConfigError,
  fetchAppConfig,
  saveAppConfig,
  Unauthorized,
  type CameraAppConfig,
} from '../../../api';
import { parseIntInRange } from '../../../ui/SettingsCommon';
import { APP_ID, ICON } from '../lib';

interface CameraSettingsWindowProps {
  onClose: () => void;
  onSaved: () => void;
  onLogout: () => void;
}

interface CameraDraft {
  highQualityPhoto: boolean;
  recordAudio: boolean;
  recordMaxSeconds: string;
  photoDir: string;
  videoDir: string;
  ffmpegPath: string;
}

type CameraField = 'recordMaxSeconds' | 'photoDir' | 'videoDir' | 'ffmpegPath';

const DEFAULT_MAX_SECONDS = 300;

function draftFromConfig(cfg: CameraAppConfig): CameraDraft {
  return {
    highQualityPhoto: cfg.highQualityPhoto === true,
    recordAudio: cfg.recordAudio !== false,
    recordMaxSeconds: String(cfg.recordMaxSeconds ?? DEFAULT_MAX_SECONDS),
    photoDir: cfg.photoDir ?? '',
    videoDir: cfg.videoDir ?? '',
    ffmpegPath: cfg.ffmpegPath ?? '',
  };
}

export function CameraSettingsWindow({ onClose, onSaved, onLogout }: CameraSettingsWindowProps) {
  const [draft, setDraft] = useState<CameraDraft | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<CameraField, string>>>({});
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [restartFields, setRestartFields] = useState<string[] | null>(null);

  const onLogoutRef = useRef(onLogout);
  onLogoutRef.current = onLogout;

  useEffect(() => {
    let cancelled = false;
    fetchAppConfig('camera')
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

  const updateText = (field: CameraField, value: string) => {
    setDraft((prev) => (prev ? { ...prev, [field]: value } : prev));
    setFieldErrors((prev) => {
      if (!prev[field]) return prev;
      const next = { ...prev };
      delete next[field];
      return next;
    });
    setError('');
  };

  const updateBool = (field: 'highQualityPhoto' | 'recordAudio', value: boolean) => {
    setDraft((prev) => (prev ? { ...prev, [field]: value } : prev));
    setError('');
  };

  const handleSave = async () => {
    if (!draft || saving) return;
    const recordMaxSeconds = draft.recordMaxSeconds.trim()
      ? parseIntInRange(draft.recordMaxSeconds, 5, 3600)
      : DEFAULT_MAX_SECONDS;
    setError('');
    const nextFieldErrors: Partial<Record<CameraField, string>> =
      recordMaxSeconds === null ? { recordMaxSeconds: 'Enter an integer from 5 to 3600.' } : {};
    setFieldErrors(nextFieldErrors);
    if (recordMaxSeconds === null) return;

    setSaving(true);
    try {
      const res = await saveAppConfig('camera', {
        highQualityPhoto: draft.highQualityPhoto,
        recordAudio: draft.recordAudio,
        recordMaxSeconds,
        photoDir: draft.photoDir.trim(),
        videoDir: draft.videoDir.trim(),
        ffmpegPath: draft.ffmpegPath.trim(),
      });
      onSaved();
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
        if (field === 'recordMaxSeconds' || field === 'photoDir' || field === 'videoDir' || field === 'ffmpegPath') {
          setFieldErrors((prev) => ({ ...prev, [field]: e.message }));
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
      id="camera-settings"
      appId={APP_ID}
      title="Camera Settings"
      icon={ICON}
      closable
      resizable={false}
      zoomable={false}
      collapsable={false}
      scrollable={false}
      backgroundColor="var(--color-system-03)"
      initialSize={[500, 0]}
      initialPosition={['center', 'center']}
      onCloseFunc={onClose}
    >
      <ClassicyForm
        className="pt-cam-settings-form"
        onSubmitFunc={(e) => {
          e.preventDefault();
          void handleSave();
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && !saving) onClose();
        }}
      >
        {loading ? (
          <div className="pt-cam-set-state">Loading Settings…</div>
        ) : loadError ? (
          <div className="pt-cam-set-error" role="alert">
            {loadError}
          </div>
        ) : draft ? (
          <>
            <section className="pt-cam-set-group" aria-labelledby="cam-set-capture">
              <h2 id="cam-set-capture" className="pt-cam-set-title">
                Capture
              </h2>
              <div className="pt-cam-set-body">
                <div className="pt-cam-set-check">
                  <ClassicyCheckbox
                    id="cam-set-hq"
                    label="High-Quality Photos"
                    checked={draft.highQualityPhoto}
                    disabled={saving}
                    onClickFunc={(checked) => updateBool('highQualityPhoto', checked)}
                  />
                </div>
                <div className="pt-cam-set-hint">
                  When on, each photo briefly pauses the preview and captures at 1600 × 1200.
                </div>
                <div className="pt-cam-set-check">
                  <ClassicyCheckbox
                    id="cam-set-audio"
                    label="Record Audio"
                    checked={draft.recordAudio}
                    disabled={saving}
                    onClickFunc={(checked) => updateBool('recordAudio', checked)}
                  />
                </div>
                <div className="pt-cam-set-hint">
                  Record microphone audio (AAC) with videos when an input is detected.
                </div>
                <div className="pt-cam-set-row">
                  <label className="pt-cam-set-label" htmlFor="cam-set-max">
                    Max Recording (s)
                  </label>
                  <div className="pt-cam-set-field">
                    <div className="pt-cam-set-control pt-cam-set-control-sm">
                      <ClassicyInput
                        id="cam-set-max"
                        prefillValue={draft.recordMaxSeconds}
                        disabled={saving}
                        onChangeFunc={(e) => updateText('recordMaxSeconds', e.target.value)}
                      />
                    </div>
                    {fieldErrors.recordMaxSeconds ? (
                      <div className="pt-cam-set-error" role="alert">
                        {fieldErrors.recordMaxSeconds}
                      </div>
                    ) : (
                      <div className="pt-cam-set-hint">5 to 3600 seconds. Empty = 300.</div>
                    )}
                  </div>
                </div>
              </div>
            </section>

            <section className="pt-cam-set-group" aria-labelledby="cam-set-storage">
              <h2 id="cam-set-storage" className="pt-cam-set-title">
                Storage
              </h2>
              <div className="pt-cam-set-body">
                <div className="pt-cam-set-row">
                  <label className="pt-cam-set-label" htmlFor="cam-set-photos">
                    Photo Folder
                  </label>
                  <div className="pt-cam-set-field">
                    <div className="pt-cam-set-control pt-cam-set-control-wide">
                      <ClassicyInput
                        id="cam-set-photos"
                        prefillValue={draft.photoDir}
                        disabled={saving}
                        onChangeFunc={(e) => updateText('photoDir', e.target.value)}
                      />
                    </div>
                    {fieldErrors.photoDir ? (
                      <div className="pt-cam-set-error" role="alert">
                        {fieldErrors.photoDir}
                      </div>
                    ) : (
                      <div className="pt-cam-set-hint">Empty = ~/Pictures (server user home).</div>
                    )}
                  </div>
                </div>
                <div className="pt-cam-set-row">
                  <label className="pt-cam-set-label" htmlFor="cam-set-videos">
                    Video Folder
                  </label>
                  <div className="pt-cam-set-field">
                    <div className="pt-cam-set-control pt-cam-set-control-wide">
                      <ClassicyInput
                        id="cam-set-videos"
                        prefillValue={draft.videoDir}
                        disabled={saving}
                        onChangeFunc={(e) => updateText('videoDir', e.target.value)}
                      />
                    </div>
                    {fieldErrors.videoDir ? (
                      <div className="pt-cam-set-error" role="alert">
                        {fieldErrors.videoDir}
                      </div>
                    ) : (
                      <div className="pt-cam-set-hint">Empty = ~/Videos (server user home).</div>
                    )}
                  </div>
                </div>
              </div>
            </section>

            <section className="pt-cam-set-group" aria-labelledby="cam-set-server">
              <h2 id="cam-set-server" className="pt-cam-set-title">
                Server
              </h2>
              <div className="pt-cam-set-body">
                <div className="pt-cam-set-row">
                  <label className="pt-cam-set-label" htmlFor="cam-set-ffmpeg">
                    FFmpeg Binary
                  </label>
                  <div className="pt-cam-set-field">
                    <div className="pt-cam-set-control pt-cam-set-control-wide">
                      <ClassicyInput
                        id="cam-set-ffmpeg"
                        prefillValue={draft.ffmpegPath}
                        disabled={saving}
                        onChangeFunc={(e) => updateText('ffmpegPath', e.target.value)}
                      />
                    </div>
                    {fieldErrors.ffmpegPath ? (
                      <div className="pt-cam-set-error" role="alert">
                        {fieldErrors.ffmpegPath}
                      </div>
                    ) : (
                      <div className="pt-cam-set-hint">Empty or ffmpeg = use PATH.</div>
                    )}
                  </div>
                </div>
              </div>
            </section>

            <div className="pt-cam-set-foot">
              <div className="pt-cam-set-note">
                Preview resolution, frame rate, and quality are edited in config.yaml and take effect next time the
                stream starts.
              </div>
              {error && (
                <div className="pt-cam-set-error" role="alert">
                  {error}
                </div>
              )}
              {restartFields !== null && restartFields.length > 0 && (
                <div className="pt-cam-set-hint">Restart WatchDog OS to apply: {restartFields.join(', ')}</div>
              )}

              <div className="pt-cam-set-actions">
                {restartFields !== null ? (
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
              </div>
            </div>
          </>
        ) : null}
        {!draft && (
          <div className="pt-cam-set-foot">
            <div className="pt-cam-set-actions">
              <ClassicyButton isDefault onClickFunc={onClose}>
                Close
              </ClassicyButton>
            </div>
          </div>
        )}
      </ClassicyForm>
    </ClassicyWindow>
  );
}
