import { useMemo, useState } from 'react';
import {
  ClassicyButton,
  ClassicyCheckbox,
  ClassicyForm,
  ClassicyInput,
  ClassicyScrollArea,
  ClassicyWindow,
} from '@classicy/classicy';
import type { ScheduleImportEntry, ScheduleUnmanagedEntry } from '../../../api';
import { APP_ID, suggestImportName, type ScheduleFormError } from '../lib';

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

  const toggle = (key: string, checked: boolean) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (checked) next.add(key);
      else next.delete(key);
      return next;
    });
    setError('');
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
      closable={false}
      zoomable={false}
      collapsable={false}
      resizable={false}
      scrollable={false}
      initialSize={[580, 420]}
      initialPosition={['center', 'center']}
    >
      <ClassicyForm
        layout="dialog"
        className="pt-sch-form pt-sch-import-form"
        onSubmitFunc={() => {
          void handleSubmit();
        }}
        onKeyDown={(event) => {
          if (event.key === 'Escape' && !submitting) onClose();
        }}
      >
        <p className="pt-sch-import-intro">
          Selected entries move into managed blocks in place. Unmanaged comments, empty lines and
          environment variables are always preserved.
        </p>

        {error && (
          <div className="pt-sch-form-error" role="alert">
            {error}
          </div>
        )}

        <div className="pt-sch-import-well">
          <ClassicyScrollArea className="pt-sch-import-scroll" vertical="auto" horizontal="never">
            <div className="pt-sch-import-list">
              {entries.map((entry, index) => {
                const isSelected = selected.has(entry.key);
                return (
                  <div key={entry.key} className={`pt-sch-import-row${isSelected ? ' selected' : ''}`}>
                    <div className="pt-sch-import-check">
                      <ClassicyCheckbox
                        id={`sch-import-check-${index}`}
                        label="Select"
                        checked={isSelected}
                        disabled={submitting}
                        onClickFunc={(checked) => toggle(entry.key, checked)}
                      />
                    </div>
                    <div className="pt-sch-import-detail">
                      <div className="pt-sch-import-meta">
                        <span className="pt-sch-import-line">Line {entry.line}</span>
                        <code className="pt-sch-code pt-sch-import-expr">{entry.expression}</code>
                      </div>
                      <code className="pt-sch-code pt-sch-import-cmd" title={entry.command}>
                        {entry.command}
                      </code>
                      <ClassicyInput
                        id={`sch-import-name-${index}`}
                        className="pt-sch-import-name"
                        labelTitle="Task Name"
                        labelPosition="left"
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
                );
              })}
            </div>
          </ClassicyScrollArea>
        </div>

        <div className="pt-sch-import-actions">
          <ClassicyButton disabled={submitting} onClickFunc={onClose}>
            Cancel
          </ClassicyButton>
          <ClassicyButton isDefault buttonType="submit" disabled={submitting || selected.size === 0}>
            {submitting ? 'Importing…' : `Import Selected${selected.size ? ` (${selected.size})` : ''}`}
          </ClassicyButton>
        </div>
      </ClassicyForm>
    </ClassicyWindow>
  );
}
