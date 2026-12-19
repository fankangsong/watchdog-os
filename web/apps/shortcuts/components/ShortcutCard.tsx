import {
  RUN_STATUS_LABEL,
  runStatusText,
  statusTone,
  type ShortcutView,
} from '../lib';
import { EditIcon, RunIcon, ScriptIcon, StopIcon, TrashIcon } from '../icons';

/** 中央卡片：正文是选择按钮，底部操作行是三个独立 ghost 按钮 */
export function ShortcutCard({
  shortcut,
  selected,
  onSelect,
  onRun,
  onStop,
  onEdit,
  onDelete,
  registerCardRef,
  onKeyDown,
}: {
  shortcut: ShortcutView;
  selected: boolean;
  onSelect: () => void;
  onRun: () => void;
  onStop: () => void;
  onEdit: () => void;
  onDelete: () => void;
  registerCardRef: (id: string, el: HTMLButtonElement | null) => void;
  onKeyDown: (event: React.KeyboardEvent<HTMLButtonElement>, id: string) => void;
}) {
  const run = shortcut.activeRun ?? shortcut.latestRun;
  const isActive = shortcut.activeRun != null;
  const modeLabel = shortcut.background ? 'Background' : 'Foreground';

  return (
    <article className={`pt-sc-card${selected ? ' sel' : ''}`} role="listitem">
      <button
        ref={(el) => registerCardRef(shortcut.id, el)}
        type="button"
        className="pt-sc-card-select"
        aria-pressed={selected}
        onClick={onSelect}
        onKeyDown={(event) => onKeyDown(event, shortcut.id)}
      >
        <span className="pt-sc-card-top">
          <span className="pt-sc-card-tile" aria-hidden="true">
            <ScriptIcon size={16} />
          </span>
          <span className="pt-sc-card-name" title={shortcut.name}>
            {shortcut.name}
          </span>
        </span>
        <span className="pt-sc-card-path" title={shortcut.scriptPath}>
          {shortcut.scriptPath}
        </span>
        <span className="pt-sc-card-meta">
          <i
            className={`pt-sc-tag-sq ${shortcut.background ? 'tag-active' : 'tag-idle'}`}
            aria-hidden="true"
          />
          <span>
            {modeLabel} · {shortcut.interpreter}
          </span>
        </span>
        <span className="pt-sc-card-status">
          <i
            className={`pt-sc-dot tone-${run ? statusTone(run.status) : 'idle'}`}
            aria-hidden="true"
          />
          <span>{runStatusText(run)}</span>
        </span>
      </button>

      <div className="pt-sc-card-actions" aria-label={`${shortcut.name} actions`}>
        {isActive ? (
          <button type="button" className="pt-sc-btn pt-sc-btn-sm" onClick={onStop}>
            <StopIcon size={10} />
            <span>Stop</span>
          </button>
        ) : (
          <button type="button" className="pt-sc-btn pt-sc-btn-sm" onClick={onRun}>
            <RunIcon size={10} />
            <span>Run</span>
          </button>
        )}
        <button
          type="button"
          className="pt-sc-btn pt-sc-btn-sm"
          disabled={isActive}
          title={isActive ? `${RUN_STATUS_LABEL.running} — stop first` : 'Edit Shortcut'}
          onClick={onEdit}
        >
          <EditIcon size={10} />
          <span>Edit</span>
        </button>
        <button
          type="button"
          className="pt-sc-btn pt-sc-btn-sm pt-sc-btn-danger"
          disabled={isActive}
          title={isActive ? `${RUN_STATUS_LABEL.running} — stop first` : 'Delete Shortcut'}
          onClick={onDelete}
        >
          <TrashIcon size={10} />
          <span>Delete</span>
        </button>
      </div>
    </article>
  );
}
