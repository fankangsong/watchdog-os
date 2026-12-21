import { useEffect, useMemo, useState } from 'react';
import {
  ClassicyButton,
  ClassicyCheckbox,
  ClassicyControlGroup,
  ClassicyControlGroupFormRow,
  ClassicyControlGroupStack,
  ClassicyForm,
  ClassicyInput,
  ClassicyOutput,
  ClassicyPopUpMenu,
  ClassicySpinner,
  ClassicyWindow,
} from '@classicy/classicy';
import {
  Unauthorized,
  previewSchedule,
  type ScheduleTask,
  type ScheduleTaskPayload,
} from '../../../api';
import {
  APP_ID,
  APP_NAME,
  DEFAULT_PRESET_FIELDS,
  PRESET_LABEL,
  PRESET_ORDER,
  WEEKDAY_OPTIONS,
  buildPresetExpression,
  buildScriptPreview,
  clampPresetFields,
  detectPreset,
  extractScriptCommand,
  formatScheduleTime,
  isRebootExpression,
  mapScheduleField,
  type FormFieldKey,
  type PresetFields,
  type ScheduleFormError,
  type SchedulePresetId,
} from '../lib';

const PRESET_OPTIONS = PRESET_ORDER.map((id) => ({ value: id, label: PRESET_LABEL[id] }));
const WEEKDAY_POPUP_OPTIONS = WEEKDAY_OPTIONS.map((item) => ({
  value: String(item.value),
  label: item.label,
}));

interface PreviewState {
  status: 'idle' | 'loading' | 'ok' | 'error';
  expr: string;
  nextRuns: string[];
  error?: string;
}

/**
 * 新建 / 编辑托管任务：日程预设 + 自定义表达式，实时预览接下来 3 次执行时间。
 * Command 区默认选中 Script（Script 在前），编辑已有任务时从命令中还原脚本路径与参数。
 */
export function TaskFormDialog({
  mode,
  task,
  timezone,
  onUnauthorized,
  onSubmit,
  onClose,
}: {
  mode: 'create' | 'edit';
  task?: ScheduleTask;
  timezone: string;
  onUnauthorized: () => void;
  onSubmit: (payload: ScheduleTaskPayload) => Promise<ScheduleFormError | null>;
  onClose: () => void;
}) {
  const initial = useMemo(() => {
    const expr = task?.expression ?? '0 2 * * *';
    const detected = detectPreset(expr);
    const script = extractScriptCommand(task?.command);
    return { expr, ...detected, script };
  }, [task?.expression, task?.command]);

  const [name, setName] = useState(task?.name ?? '');
  const [preset, setPreset] = useState<SchedulePresetId>(initial.preset);
  const [fields, setFields] = useState<PresetFields>(initial.fields ?? { ...DEFAULT_PRESET_FIELDS });
  const [expression, setExpression] = useState(initial.expr);
  const [enabled, setEnabled] = useState(task?.enabled ?? true);
  const [commandMode, setCommandMode] = useState<'script' | 'command'>('script');
  const [command, setCommand] = useState(task?.command ?? '');
  const [scriptPath, setScriptPath] = useState(initial.script?.scriptPath ?? '');
  const [scriptArgs, setScriptArgs] = useState(initial.script?.scriptArgs ?? '');
  const [preview, setPreview] = useState<PreviewState>({ status: 'idle', expr: '', nextRuns: [] });
  const [errors, setErrors] = useState<Partial<Record<FormFieldKey | 'general', string>>>({});
  const [submitting, setSubmitting] = useState(false);

  const title = mode === 'edit' ? 'Edit Task' : 'New Task';
  const trimmedExpr = expression.trim();
  const previewReady = preview.status === 'ok' && preview.expr === trimmedExpr;
  const previewSynced = preview.expr === trimmedExpr;
  const effectiveStatus = !trimmedExpr ? 'error' : previewSynced ? preview.status : 'loading';
  const effectiveError = !trimmedExpr ? 'Expression is required.' : preview.error;
  const scriptPreview = buildScriptPreview(scriptPath, scriptArgs);
  const hasRawCommandWithoutScript =
    mode === 'edit' && !initial.script && !!task?.command.trim();

  useEffect(() => {
    const expr = expression.trim();
    if (!expr) {
      setPreview({ status: 'error', expr: '', nextRuns: [], error: 'Expression is required.' });
      return;
    }
    let alive = true;
    setPreview({ status: 'loading', expr, nextRuns: [] });
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const res = await previewSchedule(expr);
          if (!alive) return;
          if (res.valid) setPreview({ status: 'ok', expr, nextRuns: res.nextRuns });
          else {
            setPreview({
              status: 'error',
              expr,
              nextRuns: [],
              error: res.error || 'Invalid cron expression.',
            });
          }
        } catch (e) {
          if (!alive) return;
          if (e instanceof Unauthorized) {
            onUnauthorized();
            return;
          }
          setPreview({
            status: 'error',
            expr,
            nextRuns: [],
            error: e instanceof Error ? e.message : String(e),
          });
        }
      })();
    }, 300);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [expression, onUnauthorized]);

  const changePreset = (next: SchedulePresetId) => {
    setPreset(next);
    setErrors((cur) => ({ ...cur, expression: undefined }));
    if (next !== 'custom') {
      setExpression(buildPresetExpression(next, fields));
    } else if (!expression.trim()) {
      setExpression(buildPresetExpression('daily', fields));
    }
  };

  const updateFields = (patch: Partial<PresetFields>) => {
    const next = clampPresetFields({ ...fields, ...patch });
    setFields(next);
    if (preset !== 'custom') setExpression(buildPresetExpression(preset, next));
    setErrors((cur) => ({ ...cur, expression: undefined }));
  };

  const handleSubmit = async () => {
    if (submitting) return;
    const nextErrors: Partial<Record<FormFieldKey | 'general', string>> = {};
    const trimmedName = name.trim();
    if (!trimmedName) nextErrors.name = 'Enter a task name.';
    else if (trimmedName.length > 64) nextErrors.name = 'Use at most 64 characters.';

    if (!previewReady) nextErrors.expression = effectiveError || 'Enter a valid cron expression.';

    if (commandMode === 'command') {
      const trimmedCommand = command.trim();
      if (!trimmedCommand) nextErrors.command = 'Enter a shell command.';
      else if (trimmedCommand.length > 1024) nextErrors.command = 'Use at most 1024 characters.';
    } else {
      const trimmedPath = scriptPath.trim();
      if (!trimmedPath) nextErrors.scriptPath = 'Enter a script path.';
      else if (!trimmedPath.startsWith('/') && !trimmedPath.startsWith('~/')) {
        nextErrors.scriptPath = 'Use an absolute path or ~/…';
      }
    }

    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors);
      return;
    }

    setErrors({});
    setSubmitting(true);
    const payload: ScheduleTaskPayload =
      commandMode === 'command'
        ? {
            name: trimmedName,
            expression: trimmedExpr,
            enabled,
            mode: 'command',
            command: command.trim(),
          }
        : {
            name: trimmedName,
            expression: trimmedExpr,
            enabled,
            mode: 'script',
            scriptPath: scriptPath.trim(),
            scriptArgs: scriptArgs.trim(),
          };

    const result = await onSubmit(payload);
    if (!result) return; // 成功或已由父组件处理冲突/登出，对话框将关闭
    const key = mapScheduleField(result.field);
    setErrors({ [key]: result.message });
    setSubmitting(false);
  };

  const previewBlock = (
    <ClassicyControlGroupFormRow>
      <div className="pt-sch-preview-box" role="status" aria-live="polite">
        <div className="pt-sch-preview-label">
          Next Runs <span>({timezone})</span>
        </div>
        {effectiveStatus === 'loading' && <div className="pt-sch-preview-note">Checking expression…</div>}
        {effectiveStatus === 'error' && (
          <div className="pt-sch-preview-error">{effectiveError || 'Invalid cron expression.'}</div>
        )}
        {effectiveStatus === 'ok' &&
          (isRebootExpression(trimmedExpr) ? (
            <div className="pt-sch-preview-note">Runs when the system boots.</div>
          ) : preview.nextRuns.length > 0 ? (
            <ol className="pt-sch-preview-runs">
              {preview.nextRuns.map((iso) => (
                <li key={iso}>{formatScheduleTime(iso, timezone)}</li>
              ))}
            </ol>
          ) : (
            <div className="pt-sch-preview-note">No upcoming run within 5 years.</div>
          ))}
      </div>
    </ClassicyControlGroupFormRow>
  );

  return (
    <ClassicyWindow
      id="sch-form-dialog"
      appId={APP_ID}
      title={title}
      icon={undefined}
      modal
      closable={false}
      zoomable={false}
      collapsable={false}
      resizable={false}
      scrollable={false}
      initialSize={[580, 0]}
      initialPosition={['center', 'center']}
    >
      <ClassicyForm
        layout="dialog"
        className="pt-sch-form pt-sch-task-form"
        onSubmitFunc={() => {
          void handleSubmit();
        }}
        onKeyDown={(event) => {
          if (event.key === 'Escape' && !submitting) onClose();
        }}
      >
        <p className="pt-sch-form-intro">
          {mode === 'edit' ? `${APP_NAME} · Edit managed crontab task` : `${APP_NAME} · New managed crontab task`}
        </p>

        {errors.general && (
          <div className="pt-sch-form-error" role="alert">
            {errors.general}
          </div>
        )}

        <ClassicyControlGroupStack>
          <ClassicyControlGroup label="Task" layout="form">
            <ClassicyInput
              id="sch-form-name"
              labelTitle="Name"
              labelPosition="left"
              className="pt-sch-input-lg"
              prefillValue={name}
              placeholder="Nightly Backup"
              disabled={submitting}
              onChangeFunc={(event) => setName(event.target.value)}
            />
            {errors.name && (
              <ClassicyControlGroupFormRow>
                <div className="pt-sch-field-error">{errors.name}</div>
              </ClassicyControlGroupFormRow>
            )}
          </ClassicyControlGroup>

          <ClassicyControlGroup label="Schedule" layout="form">
            <ClassicyPopUpMenu
              id="sch-form-preset"
              label="Preset"
              labelPosition="left"
              className="pt-sch-popup-md"
              options={PRESET_OPTIONS}
              selected={preset}
              disabled={submitting}
              onChangeFunc={(event) => changePreset(event.target.value as SchedulePresetId)}
            />

            {preset === 'every-n-minutes' && (
              <ClassicySpinner
                id="sch-form-step"
                labelTitle="Every (minutes)"
                labelPosition="left"
                minValue={1}
                maxValue={59}
                prefillValue={fields.step}
                disabled={submitting}
                onChangeFunc={(event) => updateFields({ step: Number(event.target.value) })}
              />
            )}
            {preset === 'hourly' && (
              <ClassicySpinner
                id="sch-form-hourly-minute"
                labelTitle="Minute"
                labelPosition="left"
                minValue={0}
                maxValue={59}
                prefillValue={fields.minute}
                disabled={submitting}
                onChangeFunc={(event) => updateFields({ minute: Number(event.target.value) })}
              />
            )}
            {preset === 'weekly' && (
              <ClassicyPopUpMenu
                id="sch-form-weekday"
                label="Weekday"
                labelPosition="left"
                className="pt-sch-popup-md"
                options={WEEKDAY_POPUP_OPTIONS}
                selected={String(fields.dayOfWeek)}
                disabled={submitting}
                onChangeFunc={(event) => updateFields({ dayOfWeek: Number(event.target.value) })}
              />
            )}
            {preset === 'monthly' && (
              <ClassicySpinner
                id="sch-form-dom"
                labelTitle="Day of month"
                labelPosition="left"
                minValue={1}
                maxValue={31}
                prefillValue={fields.dayOfMonth}
                disabled={submitting}
                onChangeFunc={(event) => updateFields({ dayOfMonth: Number(event.target.value) })}
              />
            )}
            {(preset === 'daily' || preset === 'weekly' || preset === 'monthly') && (
              <>
                <ClassicySpinner
                  id="sch-form-hour"
                  labelTitle="Hour"
                  labelPosition="left"
                  minValue={0}
                  maxValue={23}
                  prefillValue={fields.hour}
                  disabled={submitting}
                  onChangeFunc={(event) => updateFields({ hour: Number(event.target.value) })}
                />
                <ClassicySpinner
                  id="sch-form-minute"
                  labelTitle="Minute"
                  labelPosition="left"
                  minValue={0}
                  maxValue={59}
                  prefillValue={fields.minute}
                  disabled={submitting}
                  onChangeFunc={(event) => updateFields({ minute: Number(event.target.value) })}
                />
              </>
            )}
            {preset === 'every-minute' && (
              <ClassicyControlGroupFormRow>
                <div className="pt-sch-form-hint">Runs every minute.</div>
              </ClassicyControlGroupFormRow>
            )}

            {preset === 'custom' ? (
              <ClassicyInput
                id="sch-form-expression"
                labelTitle="Expression"
                labelPosition="left"
                className="pt-sch-input-lg"
                prefillValue={expression}
                placeholder="*/5 * * * * or @daily"
                disabled={submitting}
                onChangeFunc={(event) => {
                  setExpression(event.target.value);
                  setErrors((cur) => ({ ...cur, expression: undefined }));
                }}
              />
            ) : (
              <ClassicyOutput
                id="sch-form-expression-preview"
                label="Expression"
                labelPosition="left"
                variant="inset"
                mono
                className="pt-sch-output"
                value={expression}
              />
            )}

            {previewBlock}

            {errors.expression && (
              <ClassicyControlGroupFormRow>
                <div className="pt-sch-field-error">{errors.expression}</div>
              </ClassicyControlGroupFormRow>
            )}
            <ClassicyControlGroupFormRow>
              <div className="pt-sch-form-hint">
                Custom expressions: minute hour day-of-month month day-of-week, or @reboot / @daily / @hourly.
              </div>
            </ClassicyControlGroupFormRow>
          </ClassicyControlGroup>

          <ClassicyControlGroup label="Command" layout="form">
            <ClassicyControlGroupFormRow>
              <div className="pt-sch-mode-row" role="group" aria-label="Command input mode">
                <ClassicyButton
                  buttonType="button"
                  buttonSize="small"
                  depressed={commandMode === 'script'}
                  aria-pressed={commandMode === 'script'}
                  disabled={submitting}
                  onClickFunc={() => setCommandMode('script')}
                >
                  Script
                </ClassicyButton>
                <ClassicyButton
                  buttonType="button"
                  buttonSize="small"
                  depressed={commandMode === 'command'}
                  aria-pressed={commandMode === 'command'}
                  disabled={submitting}
                  onClickFunc={() => setCommandMode('command')}
                >
                  Command
                </ClassicyButton>
              </div>
            </ClassicyControlGroupFormRow>

            {commandMode === 'command' ? (
              <>
                <ClassicyInput
                  id="sch-form-command"
                  labelTitle="Shell Command"
                  labelPosition="left"
                  className="pt-sch-input-lg"
                  prefillValue={command}
                  placeholder="/home/user/scripts/backup.sh --full"
                  disabled={submitting}
                  onChangeFunc={(event) => setCommand(event.target.value)}
                />
                {errors.command && (
                  <ClassicyControlGroupFormRow>
                    <div className="pt-sch-field-error">{errors.command}</div>
                  </ClassicyControlGroupFormRow>
                )}
                <ClassicyControlGroupFormRow>
                  <div className="pt-sch-form-hint">
                    Runs with the service user&apos;s crontab shell environment.
                  </div>
                </ClassicyControlGroupFormRow>
              </>
            ) : (
              <>
                <ClassicyInput
                  id="sch-form-script-path"
                  labelTitle="Script Path"
                  labelPosition="left"
                  className="pt-sch-input-lg"
                  prefillValue={scriptPath}
                  placeholder="/home/user/scripts/backup.sh"
                  disabled={submitting}
                  onChangeFunc={(event) => setScriptPath(event.target.value)}
                />
                {errors.scriptPath && (
                  <ClassicyControlGroupFormRow>
                    <div className="pt-sch-field-error">{errors.scriptPath}</div>
                  </ClassicyControlGroupFormRow>
                )}
                <ClassicyInput
                  id="sch-form-script-args"
                  labelTitle="Arguments"
                  labelPosition="left"
                  className="pt-sch-input-md"
                  prefillValue={scriptArgs}
                  placeholder="--full"
                  disabled={submitting}
                  onChangeFunc={(event) => setScriptArgs(event.target.value)}
                />
                {errors.scriptArgs && (
                  <ClassicyControlGroupFormRow>
                    <div className="pt-sch-field-error">{errors.scriptArgs}</div>
                  </ClassicyControlGroupFormRow>
                )}
                {scriptPreview && (
                  <ClassicyControlGroupFormRow>
                    <div className="pt-sch-expression-preview">
                      <span>Command Preview</span>
                      <code>{scriptPreview}</code>
                    </div>
                  </ClassicyControlGroupFormRow>
                )}
                {hasRawCommandWithoutScript && (
                  <ClassicyControlGroupFormRow>
                    <div className="pt-sch-form-hint">
                      This task currently runs <code className="pt-sch-inline-code">{task?.command}</code>.
                      Switch to Command to edit it as a shell command.
                    </div>
                  </ClassicyControlGroupFormRow>
                )}
                {errors.command && (
                  <ClassicyControlGroupFormRow>
                    <div className="pt-sch-field-error">{errors.command}</div>
                  </ClassicyControlGroupFormRow>
                )}
                <ClassicyControlGroupFormRow>
                  <div className="pt-sch-form-hint">
                    The path is validated as an executable file on save and quoted for the shell.
                  </div>
                </ClassicyControlGroupFormRow>
              </>
            )}

            <ClassicyControlGroupFormRow>
              <ClassicyCheckbox
                id="sch-form-enabled"
                label="Enabled"
                checked={enabled}
                disabled={submitting}
                onClickFunc={setEnabled}
              />
              <div className="pt-sch-check-note">
                Disabled tasks stay in the crontab as commented-out lines.
              </div>
            </ClassicyControlGroupFormRow>
          </ClassicyControlGroup>
        </ClassicyControlGroupStack>

        <div className="pt-sch-form-actions">
          <ClassicyButton disabled={submitting} onClickFunc={onClose}>
            Cancel
          </ClassicyButton>
          <ClassicyButton isDefault buttonType="submit" disabled={submitting || !previewReady}>
            {submitting ? 'Saving…' : 'Save'}
          </ClassicyButton>
        </div>
      </ClassicyForm>
    </ClassicyWindow>
  );
}
