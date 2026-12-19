import type { RefObject } from 'react';
import { SORT_LABEL, type ShortcutViewMode, type SortKey } from '../lib';
import { BottomPanelIcon, CloseIcon, PlusIcon, SearchIcon, SidebarIcon } from '../icons';

/** 顶部工具栏：New Shortcut / 排序 popup / 搜索 / 两侧面板开关 */
export function ShortcutsToolbar({
  view,
  onViewChange,
  sort,
  onSortChange,
  search,
  onSearchChange,
  onClearSearch,
  onNewShortcut,
  newDisabled,
  sideOpen,
  logOpen,
  onToggleSide,
  onToggleLog,
  searchRef,
  sideToggleRef,
  logToggleRef,
}: {
  view: ShortcutViewMode;
  onViewChange: (view: ShortcutViewMode) => void;
  sort: SortKey;
  onSortChange: (sort: SortKey) => void;
  search: string;
  onSearchChange: (value: string) => void;
  onClearSearch: () => void;
  onNewShortcut: () => void;
  newDisabled?: boolean;
  sideOpen: boolean;
  logOpen: boolean;
  onToggleSide: () => void;
  onToggleLog: () => void;
  searchRef: RefObject<HTMLInputElement | null>;
  sideToggleRef: RefObject<HTMLButtonElement | null>;
  logToggleRef: RefObject<HTMLButtonElement | null>;
}) {
  const handleClear = () => {
    onClearSearch();
    searchRef.current?.focus();
  };

  return (
    <div className="pt-sc-toolbar" role="toolbar" aria-label="Shortcuts toolbar">
      <button
        type="button"
        className="pt-sc-btn pt-sc-btn-labeled"
        disabled={newDisabled}
        onClick={onNewShortcut}
      >
        <PlusIcon size={12} />
        <span className="pt-sc-btn-label">New Shortcut</span>
      </button>

      <span className="pt-sc-sep" aria-hidden="true" />

      <div className="pt-sc-seg" role="group" aria-label="View as">
        <button
          type="button"
          className="pt-sc-btn"
          aria-pressed={view === 'list'}
          onClick={() => onViewChange('list')}
        >
          List
        </button>
        <button
          type="button"
          className="pt-sc-btn"
          aria-pressed={view === 'cards'}
          onClick={() => onViewChange('cards')}
        >
          Cards
        </button>
      </div>

      <span className="pt-sc-sep" aria-hidden="true" />

      <span className="pt-sc-popup pt-sc-sort">
        <select
          aria-label="Sort shortcuts"
          value={sort}
          onChange={(event) => onSortChange(event.target.value as SortKey)}
        >
          {(Object.keys(SORT_LABEL) as SortKey[]).map((key) => (
            <option key={key} value={key}>
              {SORT_LABEL[key]}
            </option>
          ))}
        </select>
        <span className="pt-sc-popup-well" aria-hidden="true">
          <i>
            <svg width="7" height="10" viewBox="0 0 7 10" shapeRendering="crispEdges" aria-hidden="true" focusable="false">
              <path
                fill="currentColor"
                d="M3 0h1v1H3zM2 1h3v1H2zM1 2h5v1H1zM0 3h7v1H0zM0 6h7v1H0zM1 7h5v1H1zM2 8h3v1H2zM3 9h1v1H3z"
              />
            </svg>
          </i>
        </span>
      </span>

      <span className="pt-sc-search">
        <SearchIcon size={12} className="pt-sc-search-icon" />
        <input
          ref={searchRef}
          type="text"
          value={search}
          placeholder="Search shortcuts"
          aria-label="Search shortcuts"
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          onChange={(event) => onSearchChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Escape' && search) {
              event.preventDefault();
              handleClear();
            }
          }}
        />
        <button
          type="button"
          className="pt-sc-search-clear"
          aria-label="Clear search"
          title="Clear search"
          hidden={!search}
          onMouseDown={(event) => event.preventDefault()}
          onClick={handleClear}
        >
          <CloseIcon size={12} />
        </button>
      </span>

      <span className="pt-sc-spacer" aria-hidden="true" />

      <button
        ref={sideToggleRef}
        type="button"
        className="pt-sc-tool-btn"
        aria-pressed={sideOpen}
        aria-label={sideOpen ? 'Hide Library' : 'Show Library'}
        title={sideOpen ? 'Hide Library' : 'Show Library'}
        onClick={onToggleSide}
      >
        <SidebarIcon size={12} />
      </button>
      <button
        ref={logToggleRef}
        type="button"
        className="pt-sc-tool-btn"
        aria-pressed={logOpen}
        aria-label={logOpen ? 'Hide Run Log' : 'Show Run Log'}
        title={logOpen ? 'Hide Run Log' : 'Show Run Log'}
        onClick={onToggleLog}
      >
        <BottomPanelIcon size={12} />
      </button>
    </div>
  );
}
