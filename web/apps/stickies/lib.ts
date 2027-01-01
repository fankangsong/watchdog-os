import noteIcon from './assets/note-32.svg?no-inline';
import type { NoteColor } from '../../api';

export type { Note, NoteColor } from '../../api';

export const APP_ID = 'stickies.app';
export const APP_NAME = 'Stickies';
export const ICON = noteIcon;
export const MAIN_WIN_ID = 'stickies-main';

export const MIN_NOTE_SIZE: [number, number] = [200, 140];
export const DEFAULT_NOTE_SIZE: [number, number] = [260, 200];
export const MAX_NOTE_CONTENT = 20000;
export const SAVE_DEBOUNCE_MS = 500;
export const GEOM_DEBOUNCE_MS = 400;

export const NOTE_COLORS: readonly NoteColor[] = ['yellow', 'white', 'blue', 'pink', 'green'];

export const COLOR_LABEL: Record<NoteColor, string> = {
  yellow: 'Yellow',
  white: 'White',
  blue: 'Blue',
  pink: 'Pink',
  green: 'Green',
};

export const COLOR_OPTIONS = NOTE_COLORS.map((id) => ({ value: id, label: COLOR_LABEL[id] }));

export const STICKIES_ACTION_OPEN_MANAGER = 'stickies:open-manager';
export const STICKIES_ACTION_NEW_PINNED = 'stickies:new-pinned';

export function noteWindowId(noteId: string): string {
  return `stickies-note-${noteId}`;
}

export function noteIdFromWindowId(windowId: string): string | null {
  const prefix = 'stickies-note-';
  return windowId.startsWith(prefix) ? windowId.slice(prefix.length) : null;
}

export function nextNotePosition(existingCount: number): [number, number] {
  const offset = (existingCount % 10) * 28;
  return [120 + offset, 100 + offset];
}

export function noteSummary(content: string): string {
  const firstLine = content.split('\n').map((l) => l.trim()).find(Boolean);
  if (!firstLine) return 'Untitled Note';
  return firstLine.length > 42 ? `${firstLine.slice(0, 42)}…` : firstLine;
}

export function formatNoteTime(ts: number): string {
  const d = new Date(ts);
  if (!Number.isFinite(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
