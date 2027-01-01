import { HttpError, Unauthorized, type Note, type NoteColor } from '../../api';

export type { Note, NoteColor };

export interface NoteCreatePayload {
  content?: string;
  color?: NoteColor;
  pinned?: boolean;
  alwaysOnTop?: boolean;
  position?: [number, number];
  size?: [number, number];
}

export type NotePatchPayload = Partial<NoteCreatePayload>;

export class NoteApiError extends Error {
  status: number;
  field?: string;
  constructor(message: string, status: number, field?: string) {
    super(message);
    this.name = 'NoteApiError';
    this.status = status;
    this.field = field;
  }
}

async function notesRequest<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, init);
  if (r.status === 401) {
    throw new Unauthorized();
  }
  const data = (await r.json().catch(() => null)) as ({ error?: string; field?: string } & T) | null;
  if (!r.ok) {
    throw new NoteApiError(data?.error || `HTTP ${r.status}`, r.status, data?.field);
  }
  return data as T;
}

export function fetchNotes(): Promise<{ notes: Note[] }> {
  return notesRequest('./api/notes');
}

export function createNote(payload: NoteCreatePayload = {}): Promise<{ note: Note }> {
  return notesRequest('./api/notes', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

export function updateNote(id: string, patch: NotePatchPayload): Promise<{ note: Note }> {
  return notesRequest(`./api/notes/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(patch),
  });
}

export function deleteNote(id: string): Promise<{ ok: true }> {
  return notesRequest(`./api/notes/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export { HttpError, Unauthorized };
