// 通用文件选择对话框：白名单根内单列浏览目录，选中文件后双击 / Choose 确认。
// 目录数据源由调用方经 load 注入；应用侧统一通过 FsPickerDialog 使用。
import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import {
  ClassicyButton,
  ClassicyScrollArea,
  ClassicyWindow,
} from '@classicy/classicy';
import './FilePickerDialog.css';
import { useViewport } from '../utils/responsive';

export interface FilePickerEntry {
  name: string;
  path: string;
  type: 'dir' | 'file';
  selectable: boolean;
}

export interface FilePickerListing<T extends FilePickerEntry> {
  path: string;
  parent: string | null;
  entries: T[];
}

function Glyph({ children }: { children: ReactNode }) {
  return (
    <svg
      width={12}
      height={12}
      viewBox="0 0 12 12"
      shapeRendering="crispEdges"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  );
}

function FolderGlyph() {
  return (
    <Glyph>
      <path fill="currentColor" fillRule="evenodd" d="M1 3h4l1 1h5v6H1zM2 5h8v4H2z" />
    </Glyph>
  );
}

function FolderUpGlyph() {
  // 加粗：实心三角箭头 + 4px 竖干 + 底部托盘线，避免 1px 斜线在高倍屏下显细
  return (
    <Glyph>
      <path
        fill="currentColor"
        d="M4 1h4v1H4zM3 2h6v1H3zM2 3h8v1H2zM4 4h4v6H4zM1 10h10v1H1z"
      />
    </Glyph>
  );
}

function GoGlyph() {
  return (
    <Glyph>
      <path
        fill="currentColor"
        d="M1 5h6v2H1zM6 2h2v1H6zM6 3h3v1H6zM6 4h4v1H6zM6 5h5v1H6zM6 6h5v1H6zM6 7h4v1H6zM6 8h3v1H6zM6 9h2v1H6z"
      />
    </Glyph>
  );
}

function FileGlyph() {
  return (
    <Glyph>
      <path
        fill="currentColor"
        fillRule="evenodd"
        d="M3 1h5l2 2v9H3zM4 2h3v3h3v7H4zM5 7h5v1H5zM5 9h5v1H5zM5 11h3v1H5z"
      />
    </Glyph>
  );
}

export function FilePickerDialog<T extends FilePickerEntry>({
  id,
  appId,
  title,
  icon,
  initialPath,
  load,
  meta,
  iconFor,
  emptyText,
  hint,
  pickDirectories,
  extraAction,
  onChoose,
  onClose,
  onError,
  initialSize = [480, 360],
}: {
  id: string;
  appId: string;
  title: string;
  icon?: string;
  /** 初始目录（空串表示根列表，由 load 自行解释） */
  initialPath: string;
  load: (path: string) => Promise<FilePickerListing<T>>;
  /** 行右侧说明（如解释器 / 文件大小） */
  meta?: (entry: T) => string;
  /** 行图标（默认文件夹 / 文件字形） */
  iconFor?: (entry: T) => ReactNode;
  emptyText: string;
  /** 选中项提示；没有可选文件时传 null */
  hint: (selected: T | null) => string;
  /** 文件夹选择器语义：目录条目也可选中确认（双击仍进入子目录） */
  pickDirectories?: boolean;
  /** actions 区左侧附加动作（如清除已选值） */
  extraAction?: { label: string; disabled?: boolean; onAction: () => void };
  onChoose: (entry: T) => void;
  onClose: () => void;
  onError?: (message: string) => void;
  initialSize?: [number | `${number}%`, number | `${number}%`];
}) {
  const [currentPath, setCurrentPath] = useState(initialPath);
  // 地址栏草稿：跟随实际目录回填，用户输入期间仅更新草稿
  const [pathDraft, setPathDraft] = useState(initialPath);
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [entries, setEntries] = useState<T[]>([]);
  const [parentPath, setParentPath] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const { layout } = useViewport();
  const mobile = layout === 'mobile';
  const lastTapRef = useRef<{ path: string; at: number } | null>(null);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError('');
    void (async () => {
      try {
        const r = await load(currentPath);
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
  }, [currentPath, load, onError]);

  // 地址栏草稿跟随实际目录：进入子目录 / 上一级 / 导航成功后回填规范化路径
  useEffect(() => {
    setPathDraft(currentPath);
  }, [currentPath]);

  // 地址栏回车 / Go：切换到草稿路径；无效路径经 load 报错展示，草稿保留可继续修改
  const goToDraft = () => {
    const target = pathDraft.trim();
    if (!target) return;
    setCurrentPath(target);
    setSelectedPath(null);
  };

  // Esc 取消选择（与文件选择行为一致）
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const selectedEntry = entries.find((entry) => entry.path === selectedPath) ?? null;
  // Go 按钮禁用态：草稿为空或去尾斜杠后与当前目录相同
  const trimmedDraft = pathDraft.trim();
  const goDisabled =
    !trimmedDraft || trimmedDraft.replace(/[\\/]+$/, '') === currentPath.replace(/[\\/]+$/, '');
  // pickDirectories（文件夹选择器）时目录条目与文件同等可选；否则仅可选中的文件
  const selectableEntry =
    selectedEntry?.selectable && (selectedEntry.type === 'file' || pickDirectories)
      ? selectedEntry
      : null;

  const enterDirectory = (entry: T) => {
    setCurrentPath(entry.path);
    setSelectedPath(null);
  };

  const activateEntry = (entry: T) => {
    if (entry.type === 'dir') enterDirectory(entry);
    else if (entry.selectable) onChoose(entry);
  };

  const handleRowKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>, entry: T) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    activateEntry(entry);
  };

  return (
    <ClassicyWindow
      id={id}
      appId={appId}
      title={title}
      icon={icon}
      modal
      closable={false}
      zoomable={false}
      collapsable={false}
      resizable={false}
      initialSize={initialSize}
      initialPosition={['center', 'center']}
    >
      <div className="pt-fp">
        <div className="pt-fp-bar">
          <button
            type="button"
            className="pt-fp-tool-btn"
            aria-label="Up one folder"
            title="Up one folder"
            disabled={parentPath === null}
            onClick={() => {
              if (parentPath !== null) {
                setCurrentPath(parentPath);
                setSelectedPath(null);
              }
            }}
          >
            <FolderUpGlyph />
          </button>
          <input
            type="text"
            className="pt-fp-path"
            value={pathDraft}
            placeholder="Roots"
            spellCheck={false}
            autoCapitalize="off"
            autoComplete="off"
            autoCorrect="off"
            enterKeyHint="go"
            aria-label="Folder path"
            onChange={(event) => setPathDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== 'Enter') return;
              event.preventDefault();
              event.stopPropagation();
              goToDraft();
            }}
          />
          <button
            type="button"
            className="pt-fp-tool-btn"
            aria-label="Go"
            title="Go"
            disabled={goDisabled}
            onClick={goToDraft}
          >
            <GoGlyph />
          </button>
        </div>

        <div className="pt-fp-list">
          <ClassicyScrollArea
            className="pt-fp-list-scroll"
            vertical="auto"
            horizontal="never"
            viewportProps={{ role: 'listbox', 'aria-label': 'Files and folders' }}
          >
            {loading ? (
              <div className="pt-fp-empty">Loading folder…</div>
            ) : error ? (
              <div className="pt-fp-empty">{error}</div>
            ) : entries.length > 0 ? (
              entries.map((entry) => {
                const metaText = meta?.(entry);
                return (
                  <button
                    key={entry.path}
                    type="button"
                    role="option"
                    aria-selected={entry.path === selectedPath}
                    className={`pt-fp-row${entry.path === selectedPath ? ' sel' : ''}`}
                    onClick={() => setSelectedPath(entry.path)}
                    onDoubleClick={mobile ? undefined : () => activateEntry(entry)}
                    onKeyDown={(event) => handleRowKeyDown(event, entry)}
                    onPointerUp={(event) => {
                      if (!mobile || event.pointerType === 'mouse') return;
                      const now = Date.now();
                      const last = lastTapRef.current;
                      lastTapRef.current = { path: entry.path, at: now };
                      if (last && last.path === entry.path && now - last.at < 350) {
                        lastTapRef.current = null;
                        activateEntry(entry);
                      }
                    }}
                  >
                    {iconFor ? iconFor(entry) : entry.type === 'dir' ? <FolderGlyph /> : <FileGlyph />}
                    <span className="pt-fp-name">{entry.name}</span>
                    {metaText ? <span className="pt-fp-meta">{metaText}</span> : null}
                  </button>
                );
              })
            ) : (
              <div className="pt-fp-empty">{emptyText}</div>
            )}
          </ClassicyScrollArea>
        </div>

        <div className="pt-fp-hint" role="status" aria-live="polite">
          <span
            className="pt-fp-hint-dot"
            data-state={selectableEntry ? 'ok' : 'muted'}
            aria-hidden="true"
          />
          <span className="pt-fp-hint-text">{hint(selectableEntry)}</span>
        </div>

        <div className="pt-fp-actions">
          {extraAction && (
            <ClassicyButton disabled={extraAction.disabled} onClickFunc={extraAction.onAction}>
              {extraAction.label}
            </ClassicyButton>
          )}
          <span className="pt-fp-sp" />
          <ClassicyButton onClickFunc={onClose}>Cancel</ClassicyButton>
          <ClassicyButton
            isDefault
            disabled={!selectableEntry}
            onClickFunc={() => selectableEntry && onChoose(selectableEntry)}
          >
            Choose
          </ClassicyButton>
        </div>
      </div>
    </ClassicyWindow>
  );
}
