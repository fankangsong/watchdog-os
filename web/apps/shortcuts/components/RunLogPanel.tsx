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
import { Pencil, Play, Stop, Trash } from 'pixelarticons/react';
import { PixelArtIcon } from '../../../ui/icons/pixelart';
import { DocumentIcon, ScriptIcon } from '../icons';
import { EmptyState } from './EmptyState';
import { PanelHeader } from './PanelHeader';

type LogTab = 'run' | 'output' | 'history';

const LOG_TABS: Array<{ key: LogTab; label: string }> = [
  { key: 'run', label: 'Run' },
  { key: 'output', label: 'Output' },
  { key: 'history', label: 'History' },
];

/** 底部 Run Log：与命令面板上下分屏；Run / Output / History 按标签切换，Output 四向滚动 */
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
  const [tab, setTab] = useState<LogTab>('output');
  const runId = selectedRun?.id ?? null;
  const isActive = shortcut?.activeRun != null;

  // 切换运行时回到 Output 且贴底跟随
  useEffect(() => {
    followRef.current = true;
    setFollowing(true);
    setTab('output');
  }, [runId]);

  // 标签在 Output 且处于贴底状态时才自动滚动
  useEffect(() => {
    if (tab !== 'output' || !followRef.current) return;
    const el = terminalRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [tab, runId, logText]);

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
    setTab('output');
    requestAnimationFrame(() => {
      const el = terminalRef.current;
      if (el) el.scrollTop = el.scrollHeight;
    });
  };

  const headerMeta: ReactNode = selectedRun ? (
    <span className="pt-sc-panel-state">
      <i className={`pt-sc-dot tone-${statusTone(selectedRun.status)}`} aria-hidden="true" />
      {RUN_STATUS_LABEL[selectedRun.status]}
    </span>
  ) : (
    'No Run'
  );

  const tabs = LOG_TABS.filter((item) => item.key !== 'history' || (shortcut?.runs.length ?? 0) > 0);

  return (
    <aside className="pt-sc-log" aria-label="Run log">
      <PanelHeader title="Run Log" meta={headerMeta} closeLabel="Hide Run Log" onClose={onClose} />
      <div className="pt-sc-log-bar">
        {selectedRun && (
          <div className="pt-sc-seg pt-sc-tabs" role="tablist" aria-label="Run log views">
            {tabs.map((item) => (
              <button
                key={item.key}
                type="button"
                role="tab"
                id={`sc-log-tab-${item.key}`}
                aria-selected={tab === item.key}
                aria-controls={`sc-log-panel-${item.key}`}
                className="pt-sc-btn"
                onClick={() => setTab(item.key)}
              >
                {item.label}
              </button>
            ))}
          </div>
        )}
        <span className="pt-sc-spacer" aria-hidden="true" />
        {selectedRun && tab === 'output' && !following && (
          <button type="button" className="pt-sc-btn pt-sc-btn-sm" onClick={jumpToLatest}>
            Jump to Latest
          </button>
        )}
        <div className="pt-sc-log-actions" role="toolbar" aria-label="Shortcut actions">
          {isActive ? (
            <button
              type="button"
              className="pt-sc-btn pt-sc-glyph"
              aria-label="Stop Shortcut"
              title="Stop Shortcut"
              onClick={onStop}
            >
              <PixelArtIcon icon={Stop} size={12} />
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
              <PixelArtIcon icon={Play} size={12} />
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
            <PixelArtIcon icon={Pencil} size={12} />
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
            <PixelArtIcon icon={Trash} size={12} />
          </button>
        </div>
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

            {tab === 'run' && (
              <div
                className="pt-sc-tab-panel"
                role="tabpanel"
                id="sc-log-panel-run"
                aria-labelledby="sc-log-tab-run"
              >
                <div className="pt-sc-kv">
                  <KVRow k="Status" v={runStatusText(selectedRun)} />
                  <KVRow k="Mode" v={selectedRun.mode === 'background' ? 'Background' : 'Foreground'} />
                  <KVRow k="Started" v={formatStamp(selectedRun.startedAt)} />
                  <KVRow k="Duration" v={formatDuration(selectedRun.startedAt, selectedRun.endedAt)} />
                  <KVRow k="Exit Code" v={selectedRun.exitCode == null ? '—' : String(selectedRun.exitCode)} />
                </div>
                {activeRun && activeRun.id !== selectedRun.id && (
                  <div className="pt-sc-panel-foot">
                    <button type="button" className="pt-sc-btn pt-sc-btn-sm" onClick={onBackToActive}>
                      Back to Active Run
                    </button>
                  </div>
                )}
              </div>
            )}

            {tab === 'output' && (
              <div
                className="pt-sc-tab-panel"
                role="tabpanel"
                id="sc-log-panel-output"
                aria-labelledby="sc-log-tab-output"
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
              </div>
            )}

            {tab === 'history' && shortcut.runs.length > 0 && (
              <div
                className="pt-sc-tab-panel"
                role="tabpanel"
                id="sc-log-panel-history"
                aria-labelledby="sc-log-tab-history"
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
              </div>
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
