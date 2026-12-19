import { useEffect, useState, type KeyboardEvent } from 'react';
import { ClassicyButton, ClassicyFormButtonRow, ClassicyWindow } from '@classicy/classicy';
import { browseShortcutFiles, type ShortcutFileEntry } from '../../../api';
import { FolderIcon, FolderUpIcon, ScriptIcon } from '../icons';

/** 脚本选择器：服务端白名单目录浏览，只展示目录与受支持脚本 */
export function ScriptPickerDialog({
  roots,
  startPath,
  onChoose,
  onClose,
  onError,
}: {
  roots: string[];
  startPath: string;
  onChoose: (path: string) => void;
  onClose: () => void;
  onError?: (message: string) => void;
}) {
  const initialPath = roots[0] ?? startPath ?? '/';
  const [currentPath, setCurrentPath] = useState(initialPath);
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [entries, setEntries] = useState<ShortcutFileEntry[]>([]);
  const [parentPath, setParentPath] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError('');
    void (async () => {
      try {
        const r = await browseShortcutFiles(currentPath);
        if (!alive) return;
        setEntries(r.entries);
        setParentPath(r.parent);
      } catch (e) {
        if (!alive) return;
        const msg = e instanceof Error ? e.message : String(e);
        setError(msg);
        onError?.(msg);
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [currentPath, onError]);

  const selectedEntry = entries.find((entry) => entry.path === selectedPath) ?? null;
  const selectableEntry = selectedEntry?.type === 'file' && selectedEntry.selectable ? selectedEntry : null;

  const enterDirectory = (entry: ShortcutFileEntry) => {
    setCurrentPath(entry.path);
    setSelectedPath(null);
  };

  const activateEntry = (entry: ShortcutFileEntry) => {
    if (entry.type === 'dir') enterDirectory(entry);
    else if (entry.selectable) onChoose(entry.path);
  };

  const handleRowKeyDown = (event: KeyboardEvent<HTMLButtonElement>, entry: ShortcutFileEntry) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    activateEntry(entry);
  };

  return (
    <ClassicyWindow
      id="sc-script-picker"
      appId="shortcuts"
      title="Choose Script"
      icon={undefined}
      modal
      closable={false}
      zoomable={false}
      collapsable={false}
      resizable={false}
      initialSize={[480, 360]}
      initialPosition={['center', 'center']}
    >
      <div className="pt-sc-picker">
        <div className="pt-sc-picker-bar">
          <button
            type="button"
            className="pt-sc-tool-btn"
            aria-label="Up one folder"
            title="Up one folder"
            disabled={!parentPath}
            onClick={() => {
              if (parentPath) {
                setCurrentPath(parentPath);
                setSelectedPath(null);
              }
            }}
          >
            <FolderUpIcon size={12} />
          </button>
          <span className="pt-sc-picker-path" aria-label="Current folder">
            {currentPath}
          </span>
        </div>

        <div className="pt-sc-picker-list" role="listbox" aria-label="Files and folders">
          {loading ? (
            <div className="pt-sc-picker-empty">Loading folder…</div>
          ) : error ? (
            <div className="pt-sc-picker-empty">{error}</div>
          ) : entries.length > 0 ? (
            entries.map((entry) => (
              <button
                key={entry.path}
                type="button"
                role="option"
                aria-selected={entry.path === selectedPath}
                className={`pt-sc-picker-row${entry.path === selectedPath ? ' sel' : ''}`}
                onClick={() => setSelectedPath(entry.path)}
                onDoubleClick={() => activateEntry(entry)}
                onKeyDown={(event) => handleRowKeyDown(event, entry)}
              >
                {entry.type === 'dir' ? <FolderIcon size={12} /> : <ScriptIcon size={12} />}
                <span className="pt-sc-picker-name">{entry.name}</span>
                <span className="pt-sc-picker-meta">
                  {entry.type === 'dir' ? 'Folder' : entry.interpreter || 'Script'}
                </span>
              </button>
            ))
          ) : (
            <div className="pt-sc-picker-empty">This folder has no supported scripts.</div>
          )}
        </div>

        <div className="pt-sc-picker-hint">
          {selectableEntry
            ? `Runs with: ${selectableEntry.interpreter || 'Script'}`
            : 'Select a script file. Double-click a folder to open it.'}
        </div>

        <ClassicyFormButtonRow>
          <ClassicyButton onClickFunc={onClose}>Cancel</ClassicyButton>
          <ClassicyButton
            isDefault
            disabled={!selectableEntry}
            onClickFunc={() => selectableEntry && onChoose(selectableEntry.path)}
          >
            Choose
          </ClassicyButton>
        </ClassicyFormButtonRow>
      </div>
    </ClassicyWindow>
  );
}
