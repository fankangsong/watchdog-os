import { FILTER_LABEL, type FilterKey } from '../lib';
import { RunIcon, ScriptIcon, WarningIcon } from '../icons';
import { PanelHeader } from './PanelHeader';
import type { ReactNode } from 'react';

type SidebarCounts = {
  running: number;
  failed: number;
  background: number;
  foreground: number;
};

/** 左侧 Library：Library 状态分组 + Mode 分组，行高 22px、右侧等宽计数 */
export function LibrarySidebar({
  total,
  counts,
  filter,
  onFilterChange,
  onClose,
  separator,
}: {
  total: number;
  counts: SidebarCounts;
  filter: FilterKey;
  onFilterChange: (filter: FilterKey) => void;
  onClose: () => void;
  separator?: ReactNode;
}) {
  const statusRows: Array<{
    key: FilterKey;
    label: string;
    count: number;
    icon: ReactNode;
  }> = [
    { key: 'all', label: FILTER_LABEL.all, count: total, icon: <ScriptIcon size={12} /> },
    { key: 'running', label: FILTER_LABEL.running, count: counts.running, icon: <RunIcon size={12} /> },
    { key: 'failed', label: FILTER_LABEL.failed, count: counts.failed, icon: <WarningIcon size={12} /> },
  ];

  const modeRows: Array<{
    key: FilterKey;
    label: string;
    count: number;
    tagClass: string;
  }> = [
    { key: 'background', label: FILTER_LABEL.background, count: counts.background, tagClass: 'tag-active' },
    { key: 'foreground', label: FILTER_LABEL.foreground, count: counts.foreground, tagClass: 'tag-idle' },
  ];

  const renderRow = (row: {
    key: FilterKey;
    label: string;
    count: number;
    icon?: ReactNode;
    tagClass?: string;
  }) => {
    const selected = filter === row.key;
    return (
      <button
        key={row.key}
        type="button"
        className={`pt-sc-side-row${selected ? ' sel' : ''}`}
        aria-current={selected ? 'true' : undefined}
        onClick={() => onFilterChange(row.key)}
      >
        {row.icon ?? <i className={`pt-sc-tag-sq ${row.tagClass ?? ''}`} aria-hidden="true" />}
        <span className="pt-sc-row-label">{row.label}</span>
        <span className="pt-sc-count">{row.count}</span>
      </button>
    );
  };

  return (
    <aside className="pt-sc-side" aria-label="Shortcut library">
      <PanelHeader title="Library" meta={`${total} Shortcuts`} closeLabel="Hide Library" onClose={onClose} />
      <div className="pt-sc-side-scroll">
        <section className="pt-sc-group">
          <h3 className="pt-sc-group-title">Library</h3>
          {statusRows.map(renderRow)}
        </section>
        <section className="pt-sc-group">
          <h3 className="pt-sc-group-title">Mode</h3>
          {modeRows.map(renderRow)}
        </section>
      </div>
      {separator}
    </aside>
  );
}
