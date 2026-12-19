import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  RUN_STATUS_LABEL,
  formatDuration,
  formatStamp,
  runStatusText,
  statusTone,
  type RunRecord,
  type ShortcutView,
} from '../lib';
import { DocumentIcon, EditIcon, RunIcon, ScriptIcon, StopIcon, TrashIcon } from '../icons';
import { CollapsibleSection } from './CollapsibleSection';
import { EmptyState } from './EmptyState';
import { PanelHeader } from './PanelHeader';

/** 右侧 Run Log：固定右栏；Run/History 默认折叠，Output 占据主区域并四向滚动 */
export function RunLogPanel({
  shortcut,
  selectedRun,
  activeRun,
  logText,
  onSelectRun,
  onBackToActive,
  onRun,
  onStop,
  onEdit,
  onDelete,
  onClose,
  separator,
}: {
  shortcut: ShortcutView | null;
  selectedRun: RunRecord | null;
  activeRun: RunRecord | null;
  logText: string;
  onSelectRun: (runId: string) => void;
  onBackToActive: () => void;
  onRun: () => void;
  onStop: () => void;
  onEdit: () => void;
  onDelete: () => void;
  onClose: () => void;
  separator?: ReactNode;
}) {
  const terminalRef = useRef<HTMLDivElement | null>(null);
  const followRef = useRef(true);
  const [following, setFollowing] = useState(true);
  const [runOpen, setRunOpen] = useState(false);
  const [outputOpen, setOutputOpen] = useState(true);
  const [historyOpen, setHistoryOpen] = useState(false);
  const runId = selectedRun?.id ?? null;
  const isActive = shortcut?.activeRun != null;

  // 切换运行时回到底部；日志增量到达时仅在“贴底跟随”时滚动
  useEffect(() => {
    followRef.current = true;
    setFollowing(true);
    setOutputOpen(true);
    const el = terminalRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [runId, logText]);

  useEffect(() => {
    if (!followRef.current) return;
    const el = terminalRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [logText]);

  const handleLogScroll = () => {
    const el = terminalRef.current;
    if (!el) return;
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight <= 24;
    followRef.current = atBottom;
    if (atBottom !== following) setFollowing(atBottom);
  };

  const jumpToLatest = () => {
    followRef.current = true;
    setFollowing(true);
    setOutputOpen(true);
    const el = terminalRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  };

  const headerMeta: ReactNode = selectedRun ? (
    <span className="pt-sc-panel-state">
      <i className={`pt-sc-dot tone-${statusTone(selectedRun.status)}`} aria-hidden="true" />
      {RUN_STATUS_LABEL[selectedRun.status]}
    </span>
  ) : (
    'No Run'
  );

  return (
    <aside className="pt-sc-log" aria-label="Run log">
      <PanelHeader title="Run Log" meta={headerMeta} closeLabel="Hide Run Log" onClose={onClose} />
      <div className="pt-sc-log-actions" role="toolbar" aria-label="Shortcut actions">
        {isActive ? (
          <button
            type="button"
            className="pt-sc-btn pt-sc-glyph"
            aria-label="Stop Shortcut"
            title="Stop Shortcut"
            onClick={onStop}
          >
            <StopIcon size={12} />
          </button>
        ) : (
          <button
            type="button"
            className="pt-sc-btn pt-sc-glyph"
            aria-label="Run Shortcut"
            title={shortcut ? 'Run Shortcut' : 'Select a shortcut to run'}
            disabled={!shortcut}
            onClick={onRun}
          >
            <RunIcon size={12} />
          </button>
        )}
        <button
          type="button"
          className="pt-sc-btn pt-sc-glyph"
          aria-label="Edit Shortcut"
          title={
            !shortcut
              ? 'No shortcut selected'
              : isActive
                ? `${RUN_STATUS_LABEL.running} — stop first`
                : 'Edit Shortcut'
          }
          disabled={!shortcut || isActive}
          onClick={onEdit}
        >
          <EditIcon size={12} />
        </button>
        <button
          type="button"
          className="pt-sc-btn pt-sc-glyph pt-sc-btn-danger"
          aria-label="Delete Shortcut"
          title={
            !shortcut
              ? 'No shortcut selected'
              : isActive
                ? `${RUN_STATUS_LABEL.running} — stop first`
                : 'Delete Shortcut'
          }
          disabled={!shortcut || isActive}
          onClick={onDelete}
        >
          <TrashIcon size={12} />
        </button>
      </div>
      <div className="pt-sc-log-body">
        {!shortcut ? (
          <EmptyState
            icon={<DocumentIcon size={32} />}
            title="No Shortcut Selected"
            text="Select a shortcut card to inspect its latest run."
          />
        ) : !selectedRun ? (
          <>
            <SelectedShortcutHeader shortcut={shortcut} />
            <EmptyState
              icon={<DocumentIcon size={32} />}
              title="No Runs Yet"
              text="Use Run above to see output here."
            />
          </>
        ) : (
          <>
            <SelectedShortcutHeader shortcut={shortcut} />

            <CollapsibleSection
              id="sc-run-info"
              title="Run"
              open={runOpen}
              onToggle={() => setRunOpen((open) => !open)}
            >
              <div className="pt-sc-kv">
                <KVRow k="Status" v={runStatusText(selectedRun)} />
                <KVRow k="Mode" v={selectedRun.mode === 'background' ? 'Background' : 'Foreground'} />
                <KVRow k="Started" v={formatStamp(selectedRun.startedAt)} />
                <KVRow k="Duration" v={formatDuration(selectedRun.startedAt, selectedRun.endedAt)} />
                <KVRow k="Exit Code" v={selectedRun.exitCode == null ? '—' : String(selectedRun.exitCode)} />
              </div>
              {activeRun && activeRun.id !== selectedRun.id && (
                <div className="pt-sc-section-foot">
                  <button type="button" className="pt-sc-btn pt-sc-btn-sm" onClick={onBackToActive}>
                    Back to Active Run
                  </button>
                </div>
              )}
            </CollapsibleSection>

            <CollapsibleSection
              id="sc-run-output"
              title="Output"
              open={outputOpen}
              onToggle={() => setOutputOpen((open) => !open)}
              className="pt-sc-output-section"
              action={
                !following && outputOpen ? (
                  <button type="button" className="pt-sc-btn pt-sc-btn-sm" onClick={jumpToLatest}>
                    Jump to Latest
                  </button>
                ) : null
              }
            >
              <div className="pt-sc-terminal" ref={terminalRef} onScroll={handleLogScroll}>
                {selectedRun.truncated && (
                  <div className="pt-sc-terminal-note">Earlier output was truncated.</div>
                )}
                {logText ? (
                  <pre className="pt-sc-terminal-text">{logText}</pre>
                ) : selectedRun.status === 'running' ? (
                  <div className="pt-sc-terminal-empty">Waiting for output…</div>
                ) : (
                  <div className="pt-sc-terminal-empty">This run produced no output.</div>
                )}
              </div>
            </CollapsibleSection>

            {shortcut.runs.length > 0 && (
              <CollapsibleSection
                id="sc-run-history"
                title="History"
                open={historyOpen}
                onToggle={() => setHistoryOpen((open) => !open)}
              >
                <div className="pt-sc-history" role="listbox" aria-label="Run history">
                  {shortcut.runs.map((run) => (
                    <button
                      key={run.id}
                      type="button"
                      role="option"
                      aria-selected={run.id === selectedRun.id}
                      className={`pt-sc-history-row${run.id === selectedRun.id ? ' sel' : ''}`}
                      onClick={() => onSelectRun(run.id)}
                    >
                      <i className={`pt-sc-dot tone-${statusTone(run.status)}`} aria-hidden="true" />
                      <span className="pt-sc-history-time">{formatStamp(run.startedAt)}</span>
                      <span className="pt-sc-history-state">{RUN_STATUS_LABEL[run.status]}</span>
                    </button>
                  ))}
                </div>
              </CollapsibleSection>
            )}
          </>
        )}
      </div>
      {separator}
    </aside>
  );
}

function SelectedShortcutHeader({ shortcut }: { shortcut: ShortcutView }) {
  return (
    <div className="pt-sc-object">
      <span className="pt-sc-object-tile" aria-hidden="true">
        <ScriptIcon size={16} />
      </span>
      <span className="pt-sc-object-id">
        <b title={shortcut.name}>{shortcut.name}</b>
        <span className="pt-sc-object-path" title={shortcut.scriptPath}>
          {shortcut.scriptPath}
        </span>
      </span>
    </div>
  );
}

function KVRow({ k, v }: { k: string; v: string }) {
  return (
    <div className="pt-sc-kv-row">
      <span className="k">{k}</span>
      <span className="v">{v}</span>
    </div>
  );
}
