import type { RefObject } from 'react';
import { FILTER_LABEL, type FilterKey } from '../lib';
import { CloseIcon, ImportIcon, PlusIcon, RefreshIcon, SearchIcon } from '../icons';

const FILTER_ORDER: FilterKey[] = ['all', 'enabled', 'disabled'];

/** 顶部工具栏：New Task… / Import… / Refresh / 过滤分段 / 搜索 */
export function ScheduleToolbar({
  filter,
  onFilterChange,
  search,
  onSearchChange,
  onClearSearch,
  onNewTask,
  onImport,
  onRefresh,
  editable,
  importDisabled,
  loading,
  searchRef,
}: {
  filter: FilterKey;
  onFilterChange: (filter: FilterKey) => void;
  search: string;
  onSearchChange: (value: string) => void;
  onClearSearch: () => void;
  onNewTask: () => void;
  onImport: () => void;
  onRefresh: () => void;
  editable: boolean;
  importDisabled: boolean;
  loading: boolean;
  searchRef: RefObject<HTMLInputElement | null>;
}) {
  const handleClear = () => {
    onClearSearch();
    searchRef.current?.focus();
  };

  return (
    <div className="pt-sch-toolbar" role="toolbar" aria-label="Schedule toolbar">
      <button type="button" className="pt-sch-btn pt-sch-btn-labeled" disabled={!editable} onClick={onNewTask}>
        <PlusIcon size={12} />
        <span>New Task…</span>
      </button>
      <button
        type="button"
        className="pt-sch-btn pt-sch-btn-labeled"
        disabled={!editable || importDisabled}
        title={importDisabled ? 'No unmanaged crontab entries' : 'Import existing crontab entries'}
        onClick={onImport}
      >
        <ImportIcon size={12} />
        <span>Import…</span>
      </button>
      <button
        type="button"
        className="pt-sch-btn pt-sch-btn-labeled"
        disabled={loading}
        onClick={onRefresh}
      >
        <RefreshIcon size={12} />
        <span>Refresh</span>
      </button>

      <span className="pt-sch-sep" aria-hidden="true" />

      <div className="pt-sch-seg" role="group" aria-label="Filter tasks">
        {FILTER_ORDER.map((key) => (
          <button
            key={key}
            type="button"
            className="pt-sch-btn"
            aria-pressed={filter === key}
            onClick={() => onFilterChange(key)}
          >
            {FILTER_LABEL[key]}
          </button>
        ))}
      </div>

      <span className="pt-sch-search">
        <SearchIcon size={12} className="pt-sch-search-icon" />
        <input
          ref={searchRef}
          type="text"
          value={search}
          placeholder="Search tasks"
          aria-label="Search tasks"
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
          className="pt-sch-search-clear"
          aria-label="Clear search"
          title="Clear search"
          hidden={!search}
          onMouseDown={(event) => event.preventDefault()}
          onClick={handleClear}
        >
          <CloseIcon size={12} />
        </button>
      </span>
    </div>
  );
}
