import { useEffect, useMemo, useState } from 'react';
import {
  ClassicyButton,
  ClassicyInput,
  ClassicyPopUpMenu,
  ClassicyScrollArea,
  ClassicyTextEditor,
  ClassicyToggleButton,
  ClassicyWindow,
  dispatch,
  useAppManager,
  type ClassicyMenuItem,
} from '@classicy/classicy';
import {
  APP_ID,
  APP_NAME,
  COLOR_LABEL,
  COLOR_OPTIONS,
  ICON,
  MAIN_WIN_ID,
  MAX_NOTE_CONTENT,
  NOTE_COLORS,
  formatNoteTime,
  noteSummary,
  type Note,
  type NoteColor,
} from '../lib';
import { NoteColorSwatches } from './NoteColorSwatches';

export interface ManagerNotice {
  text: string;
  tone: 'ok' | 'bad' | 'muted';
}

interface ManagerWindowProps {
  notes: Note[];
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  onNewNote: (pinned: boolean) => void;
  onTogglePin: (id: string) => void;
  onSavePatch: (id: string, patch: Record<string, unknown>, immediate?: boolean) => void;
  onContentInput: (id: string, content: string) => void;
  onBlurSave: (id: string) => void;
  onRequestDelete: (note: Note) => void;
  onCloseManager: () => void;
  onQuit: () => void;
  notice: ManagerNotice;
  aboutMenuItem: ClassicyMenuItem;
  editMenu: ClassicyMenuItem;
}

const FILTER_OPTIONS = [
  { value: 'all', label: 'All Colors' },
  ...COLOR_OPTIONS,
];

export function ManagerWindow({
  notes,
  selectedId,
  onSelect,
  onNewNote,
  onTogglePin,
  onSavePatch,
  onContentInput,
  onBlurSave,
  onRequestDelete,
  onCloseManager,
  onQuit,
  notice,
  aboutMenuItem,
  editMenu,
}: ManagerWindowProps) {
  useEffect(() => {
    const storeWindow = useAppManager.getState().System.Manager.Applications.apps[APP_ID]?.windows?.[MAIN_WIN_ID];
    dispatch({
      type: 'ClassicyWindowOpen',
      app: { id: APP_ID },
      window: { id: MAIN_WIN_ID, ...(storeWindow ? { closed: false } : {}) },
    });
    dispatch({
      type: 'ClassicyWindowFocus',
      app: { id: APP_ID },
      window: { id: MAIN_WIN_ID },
    });
  }, []);
  const [search, setSearch] = useState('');
  const [colorFilter, setColorFilter] = useState<'all' | NoteColor>('all');
  const [pinnedOnly, setPinnedOnly] = useState(false);

  const selected = useMemo(() => notes.find((n) => n.id === selectedId) ?? null, [notes, selectedId]);

  const visibleNotes = useMemo(() => {
    const q = search.trim().toLowerCase();
    return notes.filter((n) => {
      if (colorFilter !== 'all' && n.color !== colorFilter) return false;
      if (pinnedOnly && !n.pinned) return false;
      if (q && !n.content.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [notes, search, colorFilter, pinnedOnly]);

  const appMenu = useMemo<ClassicyMenuItem[]>(
    () => [
      {
        id: 'stickies-menu',
        title: APP_NAME,
        menuChildren: [
          aboutMenuItem,
          { id: 'spacer' },
          {
            id: 'stickies-m-quit',
            title: 'Quit',
            keyboardShortcut: '⌥Q',
            onClickFunc: onQuit,
          },
        ],
      },
      {
        id: 'stickies-file',
        title: 'File',
        menuChildren: [
          {
            id: 'stickies-m-new',
            title: 'New Note',
            keyboardShortcut: '⌘N',
            onClickFunc: () => onNewNote(false),
          },
          {
            id: 'stickies-m-new-pinned',
            title: 'New Desktop Note',
            keyboardShortcut: '⇧⌘N',
            onClickFunc: () => onNewNote(true),
          },
          { id: 'spacer' },
          {
            id: 'stickies-m-pin-toggle',
            title: selected?.pinned ? 'Remove from Desktop' : 'Pin to Desktop',
            keyboardShortcut: '⌘P',
            disabled: !selected,
            onClickFunc: () => selected && onTogglePin(selected.id),
          },
          {
            id: 'stickies-m-delete',
            title: 'Delete Note…',
            keyboardShortcut: '⌘⌫',
            disabled: !selected,
            onClickFunc: () => selected && onRequestDelete(selected),
          },
        ],
      },
      editMenu,
      {
        id: 'stickies-view',
        title: 'View',
        menuChildren: [
          {
            id: 'stickies-m-color-all',
            title: 'All Colors',
            checked: colorFilter === 'all',
            onClickFunc: () => setColorFilter('all'),
          },
          ...NOTE_COLORS.map((c) => ({
            id: `stickies-m-color-${c}`,
            title: COLOR_LABEL[c],
            checked: colorFilter === c,
            onClickFunc: () => setColorFilter(c),
          })),
          { id: 'spacer' },
          {
            id: 'stickies-m-pinned-only',
            title: 'Show Desktop Notes Only',
            checked: pinnedOnly,
            onClickFunc: () => setPinnedOnly((v) => !v),
          },
        ],
      },
    ],
    [aboutMenuItem, editMenu, onNewNote, onTogglePin, onRequestDelete, onQuit, selected, colorFilter, pinnedOnly]
  );

  return (
    <ClassicyWindow
      id={MAIN_WIN_ID}
      appId={APP_ID}
      title={APP_NAME}
      icon={ICON}
      scrollable={false}
      resizable
      zoomable
      collapsable
      closable
      initialSize={[880, 540]}
      initialPosition={['center', 'center']}
      minimumSize={[680, 420]}
      appMenu={appMenu}
      onCloseFunc={onCloseManager}
    >
      <div className="pt-note">
        <div className="pt-note-toolbar" role="toolbar" aria-label="Stickies toolbar">
          <div className="pt-note-toolbar-actions" role="group" aria-label="Note actions">
            <ClassicyButton margin="sm" padding="sm" onClickFunc={() => onNewNote(false)} title="Create a note (⌘N)">
              New Note
            </ClassicyButton>
            <ClassicyButton
              margin="sm"
              padding="sm"
              disabled={!selected}
              onClickFunc={() => selected && onTogglePin(selected.id)}
            >
              {selected?.pinned ? 'Unpin' : 'Pin'}
            </ClassicyButton>
            <ClassicyButton
              margin="sm"
              padding="sm"
              disabled={!selected}
              onClickFunc={() => selected && onRequestDelete(selected)}
            >
              Delete…
            </ClassicyButton>
          </div>
          <div className="pt-note-toolbar-filters" role="group" aria-label="Filter notes">
            <span className="pt-note-field pt-note-field-color">
              <ClassicyPopUpMenu
                id="stickies-color-filter"
                label="Color"
                labelPosition="left"
                options={FILTER_OPTIONS}
                selected={colorFilter}
                size="medium"
                onChangeFunc={(e) => setColorFilter(e.target.value as 'all' | NoteColor)}
              />
            </span>
            <span className="pt-note-field pt-note-field-search">
              <ClassicyInput
                id="stickies-search"
                labelTitle="Search"
                labelPosition="left"
                placeholder="Filter notes"
                prefillValue={search}
                onChangeFunc={(e) => setSearch(e.target.value)}
              />
            </span>
          </div>
        </div>

        <div className="pt-note-body">
          <div className="pt-note-sidebar">
            {visibleNotes.length === 0 ? (
              <div className="pt-note-empty">
                <span>{notes.length === 0 ? 'No notes yet.' : 'No matching notes.'}</span>
              </div>
            ) : (
              <ClassicyScrollArea className="pt-note-list-scroll" vertical="auto" horizontal="never">
                <ul className="pt-note-list" role="listbox" aria-label="Notes">
                  {visibleNotes.map((note) => (
                    <li
                      key={note.id}
                      role="option"
                      aria-selected={note.id === selectedId}
                      tabIndex={0}
                      className="pt-note-item"
                      onClick={() => {
                        if (selectedId && selectedId !== note.id) onBlurSave(selectedId);
                        onSelect(note.id);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          if (selectedId && selectedId !== note.id) onBlurSave(selectedId);
                          onSelect(note.id);
                        }
                      }}
                    >
                      <div className="pt-note-item-title">
                        <span className={`pt-note-dot pt-note-swatch-${note.color}`} aria-hidden="true" />
                        <span className="pt-note-item-name">{noteSummary(note.content)}</span>
                      </div>
                      <div className="pt-note-item-meta">
                        <span>{formatNoteTime(note.updatedAt)}</span>
                        {note.pinned && <span className="pt-note-tag">Pin</span>}
                        {note.alwaysOnTop && <span className="pt-note-tag">Top</span>}
                      </div>
                    </li>
                  ))}
                </ul>
              </ClassicyScrollArea>
            )}
          </div>

          <div className="pt-note-main">
            {selected ? (
              <>
                <div className="pt-note-detail-bar">
                  <div className="pt-note-color-group" role="group" aria-label="Note paper color">
                    <span className="pt-note-detail-label">Color</span>
                    <NoteColorSwatches
                      value={selected.color}
                      onChange={(color) => onSavePatch(selected.id, { color }, true)}
                      idPrefix={`mgr-color-${selected.id}`}
                    />
                  </div>
                  <div className="pt-note-detail-toggles" role="group" aria-label="Note pinning options">
                    <ClassicyToggleButton
                      margin="sm"
                      padding="sm"
                      pressed={selected.pinned}
                      onChangeFunc={() => onTogglePin(selected.id)}
                    >
                      {selected.pinned ? 'Pinned' : 'Pin to Desktop'}
                    </ClassicyToggleButton>
                    <ClassicyToggleButton
                      margin="sm"
                      padding="sm"
                      pressed={selected.alwaysOnTop}
                      onChangeFunc={(v) => onSavePatch(selected.id, { alwaysOnTop: v }, true)}
                    >
                      Always on Top
                    </ClassicyToggleButton>
                  </div>
                </div>
                <div className={`pt-note-editor-fill pt-note-editor-paper pt-note-paper-${selected.color}`}>
                  <ClassicyTextEditor
                    id={`mgr-editor-${selected.id}`}
                    content={selected.content}
                    border={false}
                    fontSize="medium"
                    onChangeFunc={(e) => {
                      if (e.target.value.length <= MAX_NOTE_CONTENT) onContentInput(selected.id, e.target.value);
                    }}
                  />
                </div>
              </>
            ) : (
              <div className="pt-note-empty">
                <b>Select a note or create a new one</b>
                <span>Pin a note to keep it on your desktop while you work.</span>
                <ClassicyButton isDefault margin="sm" padding="sm" onClickFunc={() => onNewNote(true)}>
                  New Desktop Note
                </ClassicyButton>
              </div>
            )}
          </div>
        </div>

        <div className="pt-note-statusbar" role="status" aria-live="polite">
          <span className={`pt-note-status-dot pt-note-status-dot-${notice.tone}`} aria-hidden="true" />
          <span className={`pt-note-status-msg pt-note-status-${notice.tone}`}>{notice.text}</span>
          <span className="pt-note-spacer" />
          <span className="pt-note-status-stat">
            {visibleNotes.length} of {notes.length} Notes
          </span>
        </div>
      </div>
    </ClassicyWindow>
  );
}
