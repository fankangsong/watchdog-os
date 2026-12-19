import { runStatusText, statusTone, type ShortcutView } from '../lib';

/** 中央卡片：按 demo/window.html 的 title / excerpt / meta 三段式，操作移到右侧栏 */
export function ShortcutCard({
  shortcut,
  selected,
  onSelect,
  registerCardRef,
  onKeyDown,
}: {
  shortcut: ShortcutView;
  selected: boolean;
  onSelect: () => void;
  registerCardRef: (id: string, el: HTMLButtonElement | null) => void;
  onKeyDown: (event: React.KeyboardEvent<HTMLButtonElement>, id: string) => void;
}) {
  const run = shortcut.activeRun ?? shortcut.latestRun;
  const modeLabel = shortcut.background ? 'Background' : 'Foreground';

  return (
    <button
      ref={(el) => registerCardRef(shortcut.id, el)}
      type="button"
      className={`pt-sc-card${selected ? ' sel' : ''}`}
      role="option"
      aria-selected={selected}
      title={`${shortcut.name}\n${shortcut.scriptPath}`}
      onClick={onSelect}
      onKeyDown={(event) => onKeyDown(event, shortcut.id)}
    >
      <span className="pt-sc-card-title">{shortcut.name}</span>
      <span className="pt-sc-card-excerpt">{shortcut.interpreter} script</span>
      <span className="pt-sc-card-meta">
        <span className="pt-sc-card-status">
          <i
            className={`pt-sc-dot tone-${run ? statusTone(run.status) : 'idle'}`}
            aria-hidden="true"
          />
          <span>{runStatusText(run)}</span>
        </span>
        <span className="pt-sc-card-tag">
          <i
            className={`pt-sc-tag-sq ${shortcut.background ? 'tag-active' : 'tag-idle'}`}
            aria-hidden="true"
          />
          <span>{modeLabel}</span>
        </span>
      </span>
    </button>
  );
}
