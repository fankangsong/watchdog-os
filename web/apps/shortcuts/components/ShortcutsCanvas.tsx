import { useCallback, useRef } from 'react';
import { runStatusText, statusTone, type ShortcutView, type ShortcutViewMode } from '../lib';
import { DocumentIcon } from '../icons';
import { EmptyState } from './EmptyState';
import { ShortcutCard } from './ShortcutCard';

/** 中央画布：按 View 切换卡片网格或列表；无内容时区分“还没有”与“没搜到” */
export function ShortcutsCanvas({
  title,
  countText,
  hint,
  shortcuts,
  totalShortcuts,
  view,
  selectedId,
  onSelect,
}: {
  title: string;
  countText: string;
  hint: string;
  shortcuts: ShortcutView[];
  totalShortcuts: number;
  view: ShortcutViewMode;
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  const itemRefs = useRef(new Map<string, HTMLButtonElement>());
  const registerItemRef = useCallback((id: string, el: HTMLButtonElement | null) => {
    if (el) itemRefs.current.set(id, el);
    else itemRefs.current.delete(id);
  }, []);

  const handleItemKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLButtonElement>, id: string) => {
      const index = shortcuts.findIndex((item) => item.id === id);
      if (index < 0) return;
      let nextIndex: number | null = null;
      if (event.key === 'ArrowDown' || event.key === 'ArrowRight') nextIndex = index + 1;
      else if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') nextIndex = index - 1;
      else if (event.key === 'Home') nextIndex = 0;
      else if (event.key === 'End') nextIndex = shortcuts.length - 1;
      else return;
      event.preventDefault();
      const next = shortcuts[Math.min(shortcuts.length - 1, Math.max(0, nextIndex))];
      if (!next) return;
      onSelect(next.id);
      requestAnimationFrame(() => itemRefs.current.get(next.id)?.focus());
    },
    [shortcuts, onSelect]
  );

  return (
    <main className="pt-sc-main" aria-label="Shortcuts">
      <div className="pt-sc-main-head">
        <h2 className="pt-sc-main-title">{title}</h2>
        <span className="pt-sc-main-count">{countText}</span>
        <span className="pt-sc-main-hint">{hint}</span>
      </div>
      <div className="pt-sc-canvas">
        {shortcuts.length > 0 ? (
          view === 'cards' ? (
            <div className="pt-sc-cards" role="listbox" aria-label={title}>
              {shortcuts.map((shortcut) => (
                <ShortcutCard
                  key={shortcut.id}
                  shortcut={shortcut}
                  selected={shortcut.id === selectedId}
                  onSelect={() => onSelect(shortcut.id)}
                  registerCardRef={registerItemRef}
                  onKeyDown={handleItemKeyDown}
                />
              ))}
            </div>
          ) : (
            <div className="pt-sc-list" role="listbox" aria-label={title}>
              {shortcuts.map((shortcut) => (
                <ShortcutRow
                  key={shortcut.id}
                  shortcut={shortcut}
                  selected={shortcut.id === selectedId}
                  onSelect={() => onSelect(shortcut.id)}
                  registerRef={registerItemRef}
                  onKeyDown={handleItemKeyDown}
                />
              ))}
            </div>
          )
        ) : (
          <EmptyState
            icon={<DocumentIcon size={32} />}
            title={totalShortcuts === 0 ? 'No Shortcuts Yet' : 'No Shortcuts Found'}
            text={
              totalShortcuts === 0
                ? 'Use New Shortcut to save a disk script.'
                : 'Try another word or clear the search field.'
            }
          />
        )}
      </div>
    </main>
  );
}

function ShortcutRow({
  shortcut,
  selected,
  onSelect,
  registerRef,
  onKeyDown,
}: {
  shortcut: ShortcutView;
  selected: boolean;
  onSelect: () => void;
  registerRef: (id: string, el: HTMLButtonElement | null) => void;
  onKeyDown: (event: React.KeyboardEvent<HTMLButtonElement>, id: string) => void;
}) {
  const run = shortcut.activeRun ?? shortcut.latestRun;
  const modeLabel = shortcut.background ? 'Background' : 'Foreground';

  return (
    <button
      ref={(el) => registerRef(shortcut.id, el)}
      type="button"
      className={`pt-sc-row${selected ? ' sel' : ''}`}
      role="option"
      aria-selected={selected}
      title={`${shortcut.name}\n${shortcut.scriptPath}`}
      onClick={onSelect}
      onKeyDown={(event) => onKeyDown(event, shortcut.id)}
    >
      <span className="pt-sc-row-main">
        <span className="pt-sc-row-title">{shortcut.name}</span>
        <span className="pt-sc-row-excerpt">{shortcut.interpreter} script</span>
      </span>
      <span className="pt-sc-row-meta">
        <span className="pt-sc-row-state">
          <i
            className={`pt-sc-dot tone-${run ? statusTone(run.status) : 'idle'}`}
            aria-hidden="true"
          />
          <span>{runStatusText(run)}</span>
        </span>
        <span className="pt-sc-row-tag">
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
