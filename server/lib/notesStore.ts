/**
 * 桌面便签存储（~/.watchdog-os/notes.json，零依赖）。
 *
 * 目录跟随 CONFIG_DIR（支持 WATCHDOG_HOME 测试隔离）；
 * 写入串行化 + 临时文件 rename + 0600 权限；损坏 JSON 自动备份后从空列表恢复。
 */
'use strict';

import { promises as fsp } from 'node:fs';
import * as path from 'node:path';
import { CONFIG_DIR } from '../config';

export type NoteColor = 'yellow' | 'white' | 'blue' | 'pink' | 'green';

export interface Note {
  id: string;
  content: string;
  color: NoteColor;
  pinned: boolean;
  alwaysOnTop: boolean;
  position: [number, number];
  size: [number, number];
  createdAt: number;
  updatedAt: number;
}

export const NOTE_COLORS: readonly NoteColor[] = ['yellow', 'white', 'blue', 'pink', 'green'];
export const MAX_NOTES = 200;
export const MAX_NOTE_CONTENT = 20000;
export const MIN_NOTE_SIZE: [number, number] = [200, 140];
export const MAX_NOTE_COORD = 20000;
export const MAX_NOTE_SIZE = 8000;
export const NOTE_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

interface NotesFileShape {
  version: 1;
  notes: Note[];
}

export class NoteFieldError extends Error {
  field: string;
  constructor(field: string, message: string) {
    super(message);
    this.name = 'NoteFieldError';
    this.field = field;
  }
}

let notesCache: Note[] | null = null;
let loadPromise: Promise<Note[]> | null = null;
let mutateChain: Promise<unknown> = Promise.resolve();
let writeChain: Promise<void> = Promise.resolve();

function enqueueMutation<T>(fn: () => Promise<T>): Promise<T> {
  const run = mutateChain.then(fn, fn);
  mutateChain = run.then(
    () => {},
    () => {}
  );
  return run;
}

export function notesFile(): string {
  return path.join(CONFIG_DIR, 'notes.json');
}

function isColor(v: unknown): v is NoteColor {
  return typeof v === 'string' && (NOTE_COLORS as readonly string[]).includes(v);
}

function defaultPosition(seed: number): [number, number] {
  const offset = (seed % 10) * 28;
  return [120 + offset, 100 + offset];
}

/** 严格校验坐标对（整数、非负、上限 20000） */
function validatePair(v: unknown, field: string, minValue: number, maxValue: number): [number, number] {
  if (!Array.isArray(v) || v.length !== 2) {
    throw new NoteFieldError(field, `${field} must be a pair of two integers`);
  }
  for (const item of v) {
    if (typeof item !== 'number' || !Number.isInteger(item) || item < minValue || item > maxValue) {
      throw new NoteFieldError(field, `${field} values must be integers between ${minValue} and ${maxValue}`);
    }
  }
  return [v[0], v[1]];
}

function validateSize(v: unknown): [number, number] {
  const pair = validatePair(v, 'size', MIN_NOTE_SIZE[1], MAX_NOTE_SIZE);
  if (pair[0] < MIN_NOTE_SIZE[0]) {
    throw new NoteFieldError('size', `size values must be at least [${MIN_NOTE_SIZE[0]}, ${MIN_NOTE_SIZE[1]}]`);
  }
  return pair;
}

export interface NoteCreateInput {
  content?: unknown;
  color?: unknown;
  pinned?: unknown;
  alwaysOnTop?: unknown;
  position?: unknown;
  size?: unknown;
}

export interface NotePatchInput extends NoteCreateInput {}

export function validateCreateInput(raw: unknown): NoteCreateInput {
  const body = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const out: NoteCreateInput = {};
  if ('content' in body) {
    if (typeof body.content !== 'string' || body.content.length > MAX_NOTE_CONTENT) {
      throw new NoteFieldError('content', `content must be a string up to ${MAX_NOTE_CONTENT} characters`);
    }
    out.content = body.content;
  }
  if ('color' in body) {
    if (!isColor(body.color)) throw new NoteFieldError('color', 'color must be one of yellow, white, blue, pink, green');
    out.color = body.color;
  }
  for (const key of ['pinned', 'alwaysOnTop'] as const) {
    if (key in body) {
      if (typeof body[key] !== 'boolean') throw new NoteFieldError(key, `${key} must be a boolean`);
      out[key] = body[key] as boolean;
    }
  }
  if ('position' in body) out.position = validatePair(body.position, 'position', 0, MAX_NOTE_COORD);
  if ('size' in body) out.size = validateSize(body.size);
  return out;
}

/** PATCH 至少需要一个可更新字段 */
export function validatePatchInput(raw: unknown): NotePatchInput {
  const out = validateCreateInput(raw);
  if (Object.keys(out).length === 0) {
    throw new NoteFieldError('body', 'At least one updatable field is required');
  }
  return out;
}

/** 读取磁盘时宽容清洗（不抛错，跳过坏条目） */
function sanitizeStoredNote(raw: unknown, index: number): Note | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== 'string' || !NOTE_ID_RE.test(r.id)) return null;
  const content = typeof r.content === 'string' ? r.content.slice(0, MAX_NOTE_CONTENT) : '';
  const color: NoteColor = isColor(r.color) ? r.color : 'yellow';
  let position: [number, number];
  let size: [number, number];
  try {
    position = validatePair(r.position ?? defaultPosition(index), 'position', 0, MAX_NOTE_COORD);
  } catch {
    position = defaultPosition(index);
  }
  try {
    size = validateSize(r.size ?? [260, 200]);
  } catch {
    size = [260, 200];
  }
  const createdAt = typeof r.createdAt === 'number' && Number.isFinite(r.createdAt) ? r.createdAt : Date.now();
  const updatedAt = typeof r.updatedAt === 'number' && Number.isFinite(r.updatedAt) ? r.updatedAt : createdAt;
  return {
    id: r.id,
    content,
    color,
    pinned: typeof r.pinned === 'boolean' ? r.pinned : false,
    alwaysOnTop: typeof r.alwaysOnTop === 'boolean' ? r.alwaysOnTop : false,
    position,
    size,
    createdAt,
    updatedAt,
  };
}

async function readFromDisk(): Promise<Note[]> {
  try {
    const text = await fsp.readFile(notesFile(), 'utf8');
    const parsed: unknown = JSON.parse(text);
    const rawNotes =
      parsed && typeof parsed === 'object' && Array.isArray((parsed as NotesFileShape).notes)
        ? (parsed as NotesFileShape).notes
        : [];
    const seen = new Set<string>();
    const notes: Note[] = [];
    for (let i = 0; i < rawNotes.length && notes.length < MAX_NOTES; i++) {
      const item = sanitizeStoredNote(rawNotes[i], i);
      if (!item || seen.has(item.id)) continue;
      seen.add(item.id);
      notes.push(item);
    }
    return notes;
  } catch (e) {
    const code = (e as { code?: unknown }).code;
    if (code !== 'ENOENT') {
      const corruptPath = `${notesFile()}.corrupt-${Date.now()}`;
      console.warn(`[notes] notes.json 读取/解析失败，备份为 ${corruptPath} 后从空列表恢复:`, (e as Error).message);
      await fsp.rename(notesFile(), corruptPath).catch(() => {});
    }
    return [];
  }
}

async function ensureLoaded(): Promise<Note[]> {
  if (notesCache) return notesCache;
  if (!loadPromise) {
    loadPromise = readFromDisk().then(
      (notes) => {
        if (!notesCache) notesCache = notes;
        return notesCache;
      },
      (e) => {
        loadPromise = null;
        throw e;
      }
    );
  }
  return loadPromise;
}

function writeToDisk(notes: Note[]): Promise<void> {
  const run = writeChain.then(async () => {
    await fsp.mkdir(CONFIG_DIR, { recursive: true, mode: 0o700 });
    await fsp.chmod(CONFIG_DIR, 0o700).catch(() => {});
    const tmp = `${notesFile()}.${process.pid}.tmp`;
    const payload: NotesFileShape = { version: 1, notes };
    await fsp.writeFile(tmp, JSON.stringify(payload, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 });
    await fsp.rename(tmp, notesFile());
    await fsp.chmod(notesFile(), 0o600).catch(() => {});
    notesCache = notes;
  });
  writeChain = run.then(
    () => {},
    () => {}
  );
  return run;
}

function sortNotes(notes: Note[]): Note[] {
  return [...notes].sort((a, b) => b.updatedAt - a.updatedAt || b.createdAt - a.createdAt);
}

export async function listNotes(): Promise<Note[]> {
  await mutateChain;
  const notes = await ensureLoaded();
  return sortNotes(notes);
}

function newNoteId(existing: Set<string>): string {
  for (let attempt = 0; attempt < 10; attempt++) {
    const id = `n_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    if (!existing.has(id)) return id;
  }
  return `n_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export async function createNote(input: NoteCreateInput): Promise<Note> {
  return enqueueMutation(async () => {
    const current = await ensureLoaded();
    if (current.length >= MAX_NOTES) {
      throw new NoteFieldError('limit', `At most ${MAX_NOTES} notes are allowed`);
    }
    const now = Date.now();
    const note: Note = {
      id: newNoteId(new Set(current.map((n) => n.id))),
      content: (input.content as string | undefined) ?? '',
      color: (input.color as NoteColor | undefined) ?? 'yellow',
      pinned: (input.pinned as boolean | undefined) ?? false,
      alwaysOnTop: (input.alwaysOnTop as boolean | undefined) ?? false,
      position: (input.position as [number, number] | undefined) ?? defaultPosition(current.length),
      size: (input.size as [number, number] | undefined) ?? [260, 200],
      createdAt: now,
      updatedAt: now,
    };
    await writeToDisk([note, ...current]);
    return note;
  });
}

/** 返回更新后的 Note；id 不存在返回 null */
export async function updateNote(id: string, patch: NotePatchInput): Promise<Note | null> {
  return enqueueMutation(async () => {
    const current = await ensureLoaded();
    const idx = current.findIndex((n) => n.id === id);
    if (idx < 0) return null;
    const prev = current[idx];
    const contentChanged = 'content' in patch && patch.content !== prev.content;
    const colorChanged = 'color' in patch && patch.color !== prev.color;
    const next: Note = {
      ...prev,
      content: ('content' in patch ? patch.content : prev.content) as string,
      color: ('color' in patch ? patch.color : prev.color) as NoteColor,
      pinned: ('pinned' in patch ? patch.pinned : prev.pinned) as boolean,
      alwaysOnTop: ('alwaysOnTop' in patch ? patch.alwaysOnTop : prev.alwaysOnTop) as boolean,
      position: ('position' in patch ? patch.position : prev.position) as [number, number],
      size: ('size' in patch ? patch.size : prev.size) as [number, number],
      updatedAt: contentChanged || colorChanged ? Date.now() : prev.updatedAt,
    };
    const list = [...current];
    list[idx] = next;
    await writeToDisk(list);
    return next;
  });
}

export async function deleteNote(id: string): Promise<void> {
  return enqueueMutation(async () => {
    const current = await ensureLoaded();
    const next = current.filter((n) => n.id !== id);
    if (next.length === current.length) return;
    await writeToDisk(next);
  });
}
