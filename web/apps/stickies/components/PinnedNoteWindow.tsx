import { useCallback, useEffect, useRef } from 'react';
import { ClassicyTextEditor, ClassicyWindow, dispatch, useAppManager } from '@classicy/classicy';
import {
  APP_ID,
  GEOM_DEBOUNCE_MS,
  ICON,
  MAX_NOTE_CONTENT,
  MIN_NOTE_SIZE,
  noteSummary,
  noteWindowId,
  type Note,
  type NoteColor,
} from '../lib';
import { NoteColorSwatches } from './NoteColorSwatches';

interface PinnedNoteWindowProps {
  note: Note;
  onSavePatch: (id: string, patch: Record<string, unknown>, immediate?: boolean) => void;
  onContentInput: (id: string, content: string) => void;
  onCloseNote: (id: string) => void;
}

function samePair(a: readonly [number, number], b: readonly [number, number]): boolean {
  return a[0] === b[0] && a[1] === b[1];
}

export function PinnedNoteWindow({ note, onSavePatch, onContentInput, onCloseNote }: PinnedNoteWindowProps) {
  const winId = noteWindowId(note.id);
  // 条件渲染重新挂载时，store 里可能残留上次关闭的 closed=true 记录；挂载即确保打开
  useEffect(() => {
    const storeWindow = useAppManager.getState().System.Manager.Applications.apps[APP_ID]?.windows?.[winId];
    dispatch({
      type: 'ClassicyWindowOpen',
      app: { id: APP_ID },
      window: { id: winId, ...(storeWindow ? { closed: false } : {}) },
    });
  }, [winId]);
  const geomKey = useAppManager((s) => {
    const w = s.System.Manager.Applications.apps[APP_ID]?.windows?.[winId];
    if (!w) return '';
    const p = w.position ?? [0, 0];
    const z = w.size ?? MIN_NOTE_SIZE;
    return `${p[0]},${p[1]},${z[0]},${z[1]},${w.moving || w.dragging ? 1 : 0},${w.resizing ? 1 : 0}`;
  });

  const geomTimerRef = useRef<number | null>(null);
  const lastSentGeomRef = useRef<{ position: [number, number]; size: [number, number] }>({
    position: note.position,
    size: note.size,
  });

  useEffect(() => {
    if (!geomKey) return;
    const [x, y, w, h, moving, resizing] = geomKey.split(',').map(Number);
    if (moving || resizing) return;
    const position: [number, number] = [Math.max(0, Math.min(20000, Math.round(x))), Math.max(0, Math.min(20000, Math.round(y)))];
    const size: [number, number] = [
      Math.max(MIN_NOTE_SIZE[0], Math.min(8000, Math.round(w))),
      Math.max(MIN_NOTE_SIZE[1], Math.min(8000, Math.round(h))),
    ];
    const last = lastSentGeomRef.current;
    if (samePair(last.position, position) && samePair(last.size, size)) return;
    lastSentGeomRef.current = { position, size };
    if (geomTimerRef.current !== null) window.clearTimeout(geomTimerRef.current);
    geomTimerRef.current = window.setTimeout(() => {
      geomTimerRef.current = null;
      onSavePatch(note.id, { position, size }, true);
    }, GEOM_DEBOUNCE_MS);
  }, [geomKey, note.id, onSavePatch]);

  useEffect(() => {
    return () => {
      if (geomTimerRef.current !== null) window.clearTimeout(geomTimerRef.current);
    };
  }, []);

  const handleClose = useCallback(() => {
    onCloseNote(note.id);
  }, [note.id, onCloseNote]);

  const handleColor = useCallback(
    (color: NoteColor) => {
      onSavePatch(note.id, { color }, true);
    },
    [note.id, onSavePatch]
  );

  const handleToggleTop = useCallback(() => {
    onSavePatch(note.id, { alwaysOnTop: !note.alwaysOnTop }, true);
  }, [note.alwaysOnTop, note.id, onSavePatch]);

  const handleTextChange = useCallback(
    (content: string) => {
      if (content.length > MAX_NOTE_CONTENT) return;
      onContentInput(note.id, content);
    },
    [note.id, onContentInput]
  );

  return (
    <ClassicyWindow
      id={winId}
      appId={APP_ID}
      title={noteSummary(note.content)}
      icon={ICON}
      windowType="utility"
      utilityTitle
      alwaysOnTop={note.alwaysOnTop}
      scrollable={false}
      resizable
      zoomable={false}
      collapsable={false}
      closable
      initialSize={note.size}
      initialPosition={note.position}
      minimumSize={MIN_NOTE_SIZE}
      onCloseFunc={handleClose}
    >
      <div className={`pt-note pt-note-float pt-note-paper-${note.color}`}>
        <div className="pt-note-float-bar">
          <NoteColorSwatches
            value={note.color}
            onChange={handleColor}
            idPrefix={`pin-color-${note.id}`}
          />
          <div className="pt-note-float-actions">
            <button
              type="button"
              className="pt-note-mini-btn"
              aria-pressed={note.alwaysOnTop}
              title="Keep this note above other windows"
              onClick={handleToggleTop}
            >
              On Top
            </button>
            <button
              type="button"
              className="pt-note-mini-btn"
              title="Remove from desktop (keeps the note)"
              onClick={handleClose}
            >
              Unpin
            </button>
          </div>
        </div>
        <div className="pt-note-float-body">
          <ClassicyTextEditor
            id={`pin-editor-${note.id}`}
            content={note.content}
            border={false}
            fontSize="medium"
            onChangeFunc={(e) => handleTextChange(e.target.value)}
          />
        </div>
      </div>
    </ClassicyWindow>
  );
}
