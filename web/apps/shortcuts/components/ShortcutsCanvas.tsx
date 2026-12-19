import { useCallback, useRef } from 'react';
import { type ShortcutView } from '../lib';
import { DocumentIcon } from '../icons';
import { EmptyState } from './EmptyState';
import { ShortcutCard } from './ShortcutCard';

/** 中央画布：过滤后的卡片网格；无内容时区分“还没有”与“没搜到” */
export function ShortcutsCanvas({
  title,
  countText,
  hint,
  shortcuts,
  totalShortcuts,
  selectedId,
  onSelect,
  onRun,
  onStop,
  onEdit,
  onDelete,
}: {
  title: string;
  countText: string;
  hint: string;
  shortcuts: ShortcutView[];
  totalShortcuts: number;
  selectedId: string | null;
  onSelect: (id: string) => void;
  onRun: (shortcut: ShortcutView) => void;
  onStop: (shortcut: ShortcutView) => void;
  onEdit: (shortcut: ShortcutView) => void;
  onDelete: (shortcut: ShortcutView) => void;
}) {
  const cardRefs = useRef(new Map<string, HTMLButtonElement>());
  const registerCardRef = useCallback((id: string, el: HTMLButtonElement | null) => {
    if (el) cardRefs.current.set(id, el);
    else cardRefs.current.delete(id);
  }, []);

  const handleCardKeyDown = useCallback(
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
      requestAnimationFrame(() => cardRefs.current.get(next.id)?.focus());
    },
    [shortcuts, onSelect]
  );

  return (
    <main className="pt-sc-main" aria-label="Shortcut cards">
      <div className="pt-sc-main-head">
        <h2 className="pt-sc-main-title">{title}</h2>
        <span className="pt-sc-main-count">{countText}</span>
        <span className="pt-sc-main-hint">{hint}</span>
      </div>
      <div className="pt-sc-canvas">
        {shortcuts.length > 0 ? (
          <div className="pt-sc-cards" role="list" aria-label={title}>
            {shortcuts.map((shortcut) => (
              <ShortcutCard
                key={shortcut.id}
                shortcut={shortcut}
                selected={shortcut.id === selectedId}
                onSelect={() => onSelect(shortcut.id)}
                onRun={() => onRun(shortcut)}
                onStop={() => onStop(shortcut)}
                onEdit={() => onEdit(shortcut)}
                onDelete={() => onDelete(shortcut)}
                registerCardRef={registerCardRef}
                onKeyDown={handleCardKeyDown}
              />
            ))}
          </div>
        ) : (
          <EmptyState
            icon={<DocumentIcon size={32} />}
            title={totalShortcuts === 0 ? 'No Shortcuts Yet' : 'No Shortcuts Found'}
            text={
              totalShortcuts === 0
                ? 'Use New Shortcut to save a disk script as a card.'
                : 'Try another word or clear the search field.'
            }
          />
        )}
      </div>
    </main>
  );
}
