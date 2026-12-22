import { useMemo, useState, type CSSProperties } from 'react';
import {
  ClassicyButton,
  ClassicyCheckbox,
  ClassicyForm,
  ClassicyInput,
  ClassicyScrollArea,
  ClassicyWindow,
} from '@classicy/classicy';
import type { ScheduleImportEntry, ScheduleUnmanagedEntry } from '../../../api';
import {
  APP_ID,
  MONO_FONT_STACK,
  describeCronExpression,
  suggestImportName,
  type ScheduleFormError,
} from '../lib';

/** 导入未托管 crontab 条目：勾选、命名，原地转换为托管块 */
export function ImportDialog({
  entries,
  onSubmit,
  onClose,
}: {
  entries: ScheduleUnmanagedEntry[];
  onSubmit: (entries: ScheduleImportEntry[]) => Promise<ScheduleFormError | null>;
  onClose: () => void;
}) {
  const initialNames = useMemo(() => {
    const map: Record<string, string> = {};
    entries.forEach((entry, index) => {
      map[entry.key] = suggestImportName(entry.command, index);
    });
    return map;
  }, [entries]);

  const [names, setNames] = useState<Record<string, string>>(initialNames);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const selectedCount = selected.size;
  const allSelected = entries.length > 0 && selectedCount === entries.length;

  const toggle = (key: string, checked: boolean) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (checked) next.add(key);
      else next.delete(key);
      return next;
    });
    setError('');
  };

  const toggleAll = (checked: boolean) => {
    setSelected(checked ? new Set(entries.map((entry) => entry.key)) : new Set());
    setError('');
  };

  /** 聚焦名称输入框即视为选择该行，免去先找复选框的操作 */
  const selectOnNameFocus = (key: string) => {
    setSelected((prev) => (prev.has(key) ? prev : new Set(prev).add(key)));
  };

  const handleSubmit = async () => {
    if (submitting) return;
    const chosen = entries.filter((entry) => selected.has(entry.key));
    if (chosen.length === 0) {
      setError('Select at least one entry to import.');
      return;
    }
    const payload: ScheduleImportEntry[] = [];
    for (const entry of chosen) {
      const name = (names[entry.key] ?? '').trim();
      if (!name) {
        setError(`Enter a name for line ${entry.line}.`);
        return;
      }
      payload.push({ key: entry.key, name });
    }
    setError('');
    setSubmitting(true);
    const result = await onSubmit(payload);
    if (!result) return;
    setError(result.message);
    setSubmitting(false);
  };

  return (
    <ClassicyWindow
      id="sch-import-dialog"
      appId={APP_ID}
      title="Import Crontab Entries"
      icon={undefined}
      modal
      closable
      zoomable={false}
      collapsable={false}
      resizable={false}
      scrollable={false}
      initialSize={[600, 600]}
      initialPosition={['center', 'center']}
      onCloseFunc={onClose}
    >
      <ClassicyForm
        layout="dialog"
        className="pt-sch-form pt-sch-import-form"
        style={{ '--pt-sch-mono': MONO_FONT_STACK } as CSSProperties}
        onSubmitFunc={() => {
          void handleSubmit();
        }}
        onKeyDown={(event) => {
          if (event.key === 'Escape' && !submitting) onClose();
        }}
      >
        <div className="pt-sch-import-head">
          <p className="pt-sch-import-intro">Selected entries become managed tasks in place.</p>
          <p className="pt-sch-import-assure">
            <b>Always preserved:</b> comments, blank lines and environment variables.
          </p>
        </div>

        {error && (
          <div className="pt-sch-form-error" role="alert">
            {error}
          </div>
        )}

        <div className="pt-sch-import-toolbar">
          <ClassicyCheckbox
            id="sch-import-all"
            label="Select All"
            checked={allSelected}
            disabled={submitting}
            onClickFunc={toggleAll}
          />
        </div>

        <div className="pt-sch-import-well">
          <ClassicyScrollArea className="pt-sch-import-scroll" vertical="auto" horizontal="never">
            <ul className="pt-sch-import-list">
              {entries.map((entry, index) => {
                const isSelected = selected.has(entry.key);
                const desc = describeCronExpression(entry.expression);
                return (
                  <li key={entry.key} className={`pt-sch-import-row${isSelected ? ' selected' : ''}`}>
                    <div className="pt-sch-import-check">
                      <ClassicyCheckbox
                        id={`sch-import-check-${index}`}
                        label=""
                        checked={isSelected}
                        disabled={submitting}
                        onClickFunc={(checked) => toggle(entry.key, checked)}
                      />
                    </div>
                    <div className="pt-sch-import-body">
                      <div className="pt-sch-import-meta">
                        <span className="pt-sch-import-line">Line {entry.line}</span>
                        <code className="pt-sch-chip">{entry.expression}</code>
                        {desc && <span className="pt-sch-import-desc">{desc}</span>}
                      </div>
                      <code className="pt-sch-code pt-sch-import-cmd" title={entry.command}>
                        {entry.command}
                      </code>
                      <div className="pt-sch-import-name" onFocusCapture={() => selectOnNameFocus(entry.key)}>
                        <label className="pt-sch-import-name-label" htmlFor={`sch-import-name-${index}`}>
                          Task Name
                        </label>
                        <ClassicyInput
                          id={`sch-import-name-${index}`}
                          className="pt-sch-import-name-input"
                          prefillValue={names[entry.key] ?? ''}
                          placeholder="Imported task"
                          disabled={submitting}
                          onChangeFunc={(event) => {
                            const value = event.target.value;
                            setNames((cur) => ({ ...cur, [entry.key]: value }));
                          }}
                        />
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          </ClassicyScrollArea>
        </div>

        <div className="pt-sch-import-actions">
          <span className="pt-sch-import-summary">
            {selectedCount > 0
              ? `${selectedCount} of ${entries.length} selected`
              : 'No entries selected'}
          </span>
          <span className="pt-sch-import-actions-sp" aria-hidden="true" />
          <ClassicyButton disabled={submitting} onClickFunc={onClose}>
            Cancel
          </ClassicyButton>
          <ClassicyButton
            isDefault
            buttonType="submit"
            disabled={submitting || selectedCount === 0}
            title={selectedCount === 0 ? 'Select at least one entry first' : undefined}
          >
            {submitting ? 'Importing…' : selectedCount > 0 ? `Import ${selectedCount} Selected` : 'Import Selected'}
          </ClassicyButton>
        </div>
      </ClassicyForm>
    </ClassicyWindow>
  );
}
