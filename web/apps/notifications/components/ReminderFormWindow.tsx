import { useEffect, useMemo, useState } from 'react';
import {
  ClassicyButton,
  ClassicyForm,
  ClassicyFormButtonRow,
  ClassicyInput,
  ClassicyPopUpMenu,
  ClassicyWindow,
} from '@classicy/classicy';
import { NotificationApiError, previewCronApi, type ReminderCreatePayload, type ReminderPatchPayload } from '../api';
import { createReminderItem, updateReminderItem } from '../../../common/notificationCenter';
import {
  APP_ID,
  ICON,
  REMINDER_FORM_WIN_ID,
  formatFullDateTime,
  type ReminderRecord,
} from '../lib';
import { useLayoutMode } from '../../../utils/responsive';
import { LabeledCheckbox, useControlLabelHidden } from './LabeledCheckbox';

export interface ReminderFormWindowProps {
  initial?: ReminderRecord | null;
  onClose: () => void;
  onSaved?: (r: ReminderRecord) => void;
}

const CRON_PRESETS: Array<{ value: string; label: string; cron: string }> = [
  { value: 'hourly', label: 'Every Hour', cron: '0 * * * *' },
  { value: 'daily9', label: 'Every Day At 09:00', cron: '0 9 * * *' },
  { value: 'weekday9', label: 'Weekdays At 09:00', cron: '0 9 * * 1-5' },
  { value: 'monday9', label: 'Mondays At 09:00', cron: '0 9 * * 1' },
  { value: 'custom', label: 'Custom Expression', cron: '' },
];

const KIND_OPTIONS = [
  { value: 'once', label: 'One Time' },
  { value: 'cron', label: 'Repeating (Cron)' },
];

function localTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

/** epoch ms → 本地 datetime-local 输入值（YYYY-MM-DDTHH:mm） */
function toDatetimeLocal(ms: number): string {
  const d = new Date(ms);
  if (!Number.isFinite(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function presetForCron(cron: string): string {
  const hit = CRON_PRESETS.find((p) => p.value !== 'custom' && p.cron === cron.trim());
  return hit ? hit.value : 'custom';
}

function initialDueLocal(initial?: ReminderRecord | null): string {
  if (initial?.kind === 'once' && initial.dueAt) return toDatetimeLocal(initial.dueAt);
  // 新建默认 10 分钟后（向上取整到整分钟）
  const base = Math.ceil((Date.now() + 10 * 60_000) / 60_000) * 60_000;
  return toDatetimeLocal(base);
}

type FieldKey = 'title' | 'dueAt' | 'cron' | 'timeZone' | 'note';
type FieldErrors = Partial<Record<FieldKey, string>>;

const FIELD_KEYS: FieldKey[] = ['title', 'dueAt', 'cron', 'timeZone', 'note'];

function isFieldKey(v: string): v is FieldKey {
  return (FIELD_KEYS as string[]).includes(v);
}

export function ReminderFormWindow({ initial, onClose, onSaved }: ReminderFormWindowProps) {
  const layout = useLayoutMode();
  const mobile = layout === 'mobile';
  const labelHidden = useControlLabelHidden();
  const initialKind = initial?.kind ?? 'once';
  const initialCron = initial?.cron ?? '0 9 * * *';
  const initialTz = initial?.timeZone || localTimeZone();

  const [title, setTitle] = useState(initial?.title ?? '');
  const [kind, setKind] = useState<'once' | 'cron'>(initialKind);
  const [dueLocal, setDueLocal] = useState(() => initialDueLocal(initial));
  const [cron, setCron] = useState(initialCron);
  const [preset, setPreset] = useState(() => presetForCron(initialCron));
  const [timeZone, setTimeZone] = useState(initialTz);
  const [note, setNote] = useState(initial?.note ?? '');
  const [enabled, setEnabled] = useState(() => initial?.enabled ?? true);
  const [sound, setSound] = useState(initial?.sound ?? true);

  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [saveError, setSaveError] = useState('');
  const [saving, setSaving] = useState(false);

  const [previewRuns, setPreviewRuns] = useState<string[]>([]);
  const [previewError, setPreviewError] = useState('');
  const [previewLoading, setPreviewLoading] = useState(false);

  // Cron 预览：防抖 400ms，过期请求结果丢弃
  useEffect(() => {
    if (kind !== 'cron') {
      setPreviewRuns([]);
      setPreviewError('');
      setPreviewLoading(false);
      return;
    }
    const expr = cron.trim();
    const tz = timeZone.trim();
    if (!expr || !tz) {
      setPreviewRuns([]);
      setPreviewError('');
      return;
    }
    let cancelled = false;
    setPreviewLoading(true);
    const timer = window.setTimeout(() => {
      previewCronApi(expr, tz)
        .then((runs) => {
          if (cancelled) return;
          setPreviewRuns(runs);
          setPreviewError('');
          setPreviewLoading(false);
        })
        .catch((e: unknown) => {
          if (cancelled) return;
          setPreviewRuns([]);
          setPreviewError(e instanceof Error ? e.message : String(e));
          setPreviewLoading(false);
        });
    }, 400);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [kind, cron, timeZone]);

  const patchErrors = (clear: FieldKey[]) => {
    setFieldErrors((prev) => {
      if (!clear.some((k) => prev[k])) return prev;
      const next = { ...prev };
      for (const k of clear) delete next[k];
      return next;
    });
    setSaveError('');
  };

  const applyQuickOffset = (minutes: number) => {
    setDueLocal(toDatetimeLocal(Date.now() + minutes * 60_000));
    patchErrors(['dueAt']);
  };

  const applyTomorrowMorning = () => {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    d.setHours(9, 0, 0, 0);
    setDueLocal(toDatetimeLocal(d.getTime()));
    patchErrors(['dueAt']);
  };

  const previewText = useMemo(() => {
    if (kind !== 'cron') return '';
    if (previewLoading) return 'Calculating next runs…';
    if (previewRuns.length === 0) return '';
    return previewRuns
      .map((iso) => {
        const ts = Date.parse(iso);
        return Number.isFinite(ts) ? formatFullDateTime(ts) : iso;
      })
      .join('  ·  ');
  }, [kind, previewLoading, previewRuns]);

  const handleSubmit = () => {
    if (saving) return;
    const errors: FieldErrors = {};
    const cleanTitle = title.trim();
    if (!cleanTitle) errors.title = 'Enter a reminder title.';
    else if (cleanTitle.length > 200) errors.title = 'Use at most 200 characters.';

    let dueAtMs: number | undefined;
    if (kind === 'once') {
      dueAtMs = dueLocal ? new Date(dueLocal).getTime() : NaN;
      if (!Number.isFinite(dueAtMs)) {
        errors.dueAt = 'Choose a valid date and time.';
      } else if (dueAtMs <= Date.now()) {
        errors.dueAt = 'Choose a time in the future.';
      }
    } else {
      const expr = cron.trim();
      if (!expr) errors.cron = 'Enter a 5-field cron expression.';
      else if (previewError && previewRuns.length === 0) {
        errors.cron = previewError;
      }
      if (!timeZone.trim()) errors.timeZone = 'Enter an IANA time zone.';
    }

    if (note.length > 4000) errors.note = 'Use at most 4000 characters.';
    setFieldErrors(errors);
    setSaveError('');
    if (Object.keys(errors).length > 0) return;

    setSaving(true);
    void (async () => {
      try {
        let saved: ReminderRecord;
        const tz = kind === 'cron' ? timeZone.trim() : localTimeZone();
        if (!initial) {
          const payload: ReminderCreatePayload = {
            kind,
            title: cleanTitle,
            note: note.trim() || undefined,
            timeZone: tz,
            enabled,
            sound,
          };
          if (kind === 'once') payload.dueAt = dueAtMs;
          else payload.cron = cron.trim();
          saved = await createReminderItem(payload);
        } else {
          const patch: ReminderPatchPayload = {
            kind,
            title: cleanTitle,
            note: note.trim() ? note.trim() : null,
            timeZone: tz,
            enabled,
            sound,
          };
          if (kind === 'once') {
            patch.dueAt = dueAtMs;
            // 已完成的一次性提醒选择了新的未来时间后自动恢复启用
            if (initial.completedAt && dueAtMs !== initial.dueAt) patch.enabled = true;
          }
          else patch.cron = cron.trim();
          saved = await updateReminderItem(initial.id, patch);
        }
        onSaved?.(saved);
        onClose();
      } catch (e) {
        setSaving(false);
        if (e instanceof NotificationApiError && e.field && isFieldKey(e.field)) {
          setFieldErrors({ [e.field]: e.message });
          return;
        }
        setSaveError(e instanceof Error ? e.message : String(e));
      }
    })();
  };

  const noteLine = (key: FieldKey, hint?: string) => {
    if (fieldErrors[key]) {
      return (
        <div className="pt-ntf-error" role="alert">
          {fieldErrors[key]}
        </div>
      );
    }
    return hint ? <div className="pt-ntf-hint">{hint}</div> : null;
  };

  return (
    <ClassicyWindow
      id={REMINDER_FORM_WIN_ID}
      appId={APP_ID}
      modal
      closable
      title={initial ? 'Edit Reminder' : 'New Reminder'}
      icon={ICON}
      scrollable="whenCapped"
      resizable={false}
      zoomable={false}
      collapsable={false}
      initialSize={mobile ? ['94%', 0] : [490, 0]}
      initialPosition={['center', 'center']}
      onCloseFunc={() => {
        if (!saving) onClose();
      }}
    >
      <ClassicyForm
        layout="dialog"
        className="pt-ntf pt-ntf-form"
        onSubmitFunc={handleSubmit}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && !saving) onClose();
        }}
      >
        <div className="pt-ntf-form-field">
          {labelHidden && (
            <label className="pt-ntf-form-label" htmlFor="ntf-form-title">
              Title
            </label>
          )}
          <ClassicyInput
            id="ntf-form-title"
            labelTitle={labelHidden ? undefined : 'Title'}
            labelPosition="above"
            prefillValue={title}
            placeholder="Stand up and stretch"
            disabled={saving}
            onChangeFunc={(e) => {
              setTitle(e.target.value);
              patchErrors(['title']);
            }}
          />
          {noteLine('title')}
        </div>

        <div className="pt-ntf-form-field">
          <div className="pt-ntf-field-row">
            {labelHidden && (
              <label className="pt-ntf-form-label" htmlFor="ntf-form-kind">
                Repeat
              </label>
            )}
            <div className="pt-ntf-field-control">
              <ClassicyPopUpMenu
                id="ntf-form-kind"
                label={labelHidden ? undefined : 'Repeat'}
                labelPosition="left"
                options={KIND_OPTIONS}
                selected={kind}
                size="medium"
                disabled={saving}
                onChangeFunc={(e) => {
                  setKind(e.target.value as 'once' | 'cron');
                  setFieldErrors({});
                  setSaveError('');
                }}
              />
            </div>
          </div>
        </div>

        {kind === 'once' ? (
          <div className="pt-ntf-form-field">
            <div className="pt-ntf-field-row">
              <label className="pt-ntf-form-label" htmlFor="ntf-form-due">
                Date &amp; Time
              </label>
              <div className="pt-ntf-field-control">
                <input
                  id="ntf-form-due"
                  type="datetime-local"
                  className="pt-ntf-native-input"
                  value={dueLocal}
                  disabled={saving}
                  onChange={(e) => {
                    setDueLocal(e.target.value);
                    patchErrors(['dueAt']);
                  }}
                />
              </div>
            </div>
            <div className="pt-ntf-quick-row" role="group" aria-label="Quick time presets">
              <button type="button" className="pt-ntf-mini-btn" disabled={saving} onClick={() => applyQuickOffset(10)}>
                +10 Minutes
              </button>
              <button type="button" className="pt-ntf-mini-btn" disabled={saving} onClick={() => applyQuickOffset(60)}>
                +1 Hour
              </button>
              <button type="button" className="pt-ntf-mini-btn" disabled={saving} onClick={applyTomorrowMorning}>
                Tomorrow 09:00
              </button>
            </div>
            {noteLine('dueAt', 'Uses your browser local time. Fires on the server even when this window is closed.')}
          </div>
        ) : (
          <>
            <div className="pt-ntf-form-field">
              <div className="pt-ntf-field-row">
                {labelHidden && (
                  <label className="pt-ntf-form-label" htmlFor="ntf-form-cron-preset">
                    Preset
                  </label>
                )}
                <div className="pt-ntf-field-control">
                  <ClassicyPopUpMenu
                    id="ntf-form-cron-preset"
                    label={labelHidden ? undefined : 'Preset'}
                    labelPosition="left"
                    options={CRON_PRESETS.map((p) => ({ value: p.value, label: p.label }))}
                    selected={preset}
                    size="medium"
                    disabled={saving}
                    onChangeFunc={(e) => {
                      const val = e.target.value;
                      setPreset(val);
                      const found = CRON_PRESETS.find((p) => p.value === val);
                      if (found && found.cron) {
                        setCron(found.cron);
                        patchErrors(['cron']);
                      }
                    }}
                  />
                </div>
              </div>
            </div>
            <div className="pt-ntf-form-field">
              {labelHidden && (
                <label className="pt-ntf-form-label" htmlFor="ntf-form-cron">
                  Cron Expression
                </label>
              )}
              <ClassicyInput
                id="ntf-form-cron"
                labelTitle={labelHidden ? undefined : 'Cron Expression'}
                labelPosition="above"
                prefillValue={cron}
                placeholder="0 9 * * *"
                disabled={saving}
                onChangeFunc={(e) => {
                  setCron(e.target.value);
                  setPreset(presetForCron(e.target.value));
                  patchErrors(['cron']);
                }}
              />
              {noteLine('cron', '5 fields: minute hour day-of-month month day-of-week (e.g. 30 8 * * 1-5).')}
            </div>
            <div className="pt-ntf-form-field">
              {labelHidden && (
                <label className="pt-ntf-form-label" htmlFor="ntf-form-tz">
                  Time Zone
                </label>
              )}
              <ClassicyInput
                id="ntf-form-tz"
                labelTitle={labelHidden ? undefined : 'Time Zone'}
                labelPosition="above"
                prefillValue={timeZone}
                placeholder="Asia/Shanghai"
                disabled={saving}
                onChangeFunc={(e) => {
                  setTimeZone(e.target.value);
                  patchErrors(['timeZone']);
                }}
              />
              {noteLine('timeZone', `IANA time zone name. Current browser zone: ${localTimeZone()}.`)}
            </div>
            {previewError ? (
              <div className="pt-ntf-error" role="alert">
                {previewError}
              </div>
            ) : previewText ? (
              <div className="pt-ntf-hint" role="status">
                Next runs (your local time): {previewText}
              </div>
            ) : null}
          </>
        )}

        <div className="pt-ntf-form-field">
          <label className="pt-ntf-form-label" htmlFor="ntf-form-note">
            Note
          </label>
          <textarea
            id="ntf-form-note"
            className="pt-ntf-textarea"
            rows={3}
            value={note}
            placeholder="Optional note shown when the reminder fires"
            disabled={saving}
            onChange={(e) => {
              setNote(e.target.value);
              patchErrors(['note']);
            }}
          />
          {noteLine('note')}
        </div>

        <div className="pt-ntf-form-checks">
          <LabeledCheckbox
            id="ntf-form-enabled"
            label="Enabled"
            checked={enabled}
            disabled={saving}
            onChange={setEnabled}
          />
          <LabeledCheckbox
            id="ntf-form-sound"
            label="Play Sound"
            checked={sound}
            disabled={saving}
            onChange={setSound}
          />
        </div>

        {saveError && (
          <div className="pt-ntf-error" role="alert">
            {saveError}
          </div>
        )}

        <ClassicyFormButtonRow className="pt-ntf-form-actions">
          <ClassicyButton buttonType="button" disabled={saving} onClickFunc={onClose}>
            Cancel
          </ClassicyButton>
          <ClassicyButton isDefault buttonType="submit" disabled={saving}>
            {saving ? 'Saving…' : initial ? 'Save' : 'Create'}
          </ClassicyButton>
        </ClassicyFormButtonRow>
      </ClassicyForm>
    </ClassicyWindow>
  );
}
