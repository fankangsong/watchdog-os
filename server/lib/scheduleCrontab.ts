/**
 * crontab 托管块解析与纯文本变换（Schedule 应用，零依赖）。
 *
 * 托管块格式：
 *   # >>> watchdog-os:task {"v":1,"id":"cron_xxx","name":"Backup"}
 *   0 2 * * * /path/script.sh
 *   # <<< watchdog-os:task cron_xxx
 *
 * 停用状态 = 块内任务行前加 `# `。块外所有行原样保留（顺序与文本不变）；
 * 破损托管块整体保留并产出 warning，不参与写操作。
 */
'use strict';

import { createHash, randomBytes } from 'node:crypto';
import { parseCron, validateCronExpression, type CronFieldName } from './scheduleCron';

export const START_PREFIX = '# >>> watchdog-os:task ';
export const END_PREFIX = '# <<< watchdog-os:task ';

export const TASK_ID_RE = /^[A-Za-z0-9_-]{1,80}$/;
export const MAX_TASKS = 200;
export const MAX_COMMAND_LENGTH = 1024;
export const MAX_NAME_LENGTH = 64;
export const MAX_EXPRESSION_LENGTH = 256;
export const MAX_CRONTAB_BYTES = 256 * 1024;
export const MAX_SCRIPT_ARGS_LENGTH = 512;

export interface ScheduleTask {
  id: string;
  name: string;
  expression: string;
  command: string;
  enabled: boolean;
  /** 1-based 行号（托管块起始行） */
  line: number;
}

export interface UnmanagedEntry {
  key: string;
  line: number;
  expression: string;
  command: string;
}

export interface ScheduleWarning {
  line: number;
  code: string;
  message: string;
}

export interface ParsedCrontab {
  tasks: ScheduleTask[];
  unmanaged: UnmanagedEntry[];
  warnings: ScheduleWarning[];
}

export interface TaskFields {
  name: string;
  expression: string;
  command: string;
  enabled: boolean;
}

export interface CrontabRenderOptions {
  /** 托管任务执行 hook 脚本绝对路径（POSIX） */
  hookPath: string;
  /** 执行结果 spool 目录绝对路径（POSIX） */
  spoolDir: string;
}

interface TaskItem {
  kind: 'task';
  startLine: number;
  task: Omit<ScheduleTask, 'line'>;
}

interface RawItem {
  kind: 'raw';
  startLine: number;
  lines: string[];
}

interface BrokenItem {
  kind: 'broken';
  startLine: number;
  lines: string[];
}

type DocItem = TaskItem | RawItem | BrokenItem;

interface ParsedDoc {
  items: DocItem[];
  tasks: ScheduleTask[];
  unmanaged: UnmanagedEntry[];
  warnings: ScheduleWarning[];
}

export type ValidateResult<T> = { ok: true; value: T } | { ok: false; error: string };

export function normalizeLineEndings(text: string): string {
  return String(text || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
}

function splitText(text: string): string[] {
  const norm = normalizeLineEndings(text);
  if (!norm) return [];
  const lines = norm.split('\n');
  if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
  return lines;
}

export function crontabRevision(text: string): string {
  return createHash('sha256').update(String(text || ''), 'utf8').digest('hex');
}

export function validateTaskName(raw: unknown): ValidateResult<string> {
  if (typeof raw !== 'string') return { ok: false, error: 'Name must be a string' };
  const value = raw.trim();
  if (!value) return { ok: false, error: 'Name is required' };
  if (value.length > MAX_NAME_LENGTH) return { ok: false, error: `Name must be at most ${MAX_NAME_LENGTH} characters` };
  if (/[\x00-\x1f\x7f]/.test(value)) return { ok: false, error: 'Name must be a single line without control characters' };
  return { ok: true, value };
}

export function validateTaskCommand(raw: unknown): ValidateResult<string> {
  if (typeof raw !== 'string') return { ok: false, error: 'Command must be a string' };
  const value = raw.trim();
  if (!value) return { ok: false, error: 'Command is required' };
  if (value.length > MAX_COMMAND_LENGTH) {
    return { ok: false, error: `Command must be at most ${MAX_COMMAND_LENGTH} characters` };
  }
  if (/[\x00-\x1f\x7f]/.test(value)) {
    return { ok: false, error: 'Command must be a single line without control characters' };
  }
  return { ok: true, value };
}

export function validateScriptArgs(raw: unknown): ValidateResult<string> {
  if (raw === undefined || raw === null || raw === '') return { ok: true, value: '' };
  if (typeof raw !== 'string') return { ok: false, error: 'Arguments must be a string' };
  const value = raw.trim();
  if (!value) return { ok: true, value: '' };
  if (value.length > MAX_SCRIPT_ARGS_LENGTH) {
    return { ok: false, error: `Arguments must be at most ${MAX_SCRIPT_ARGS_LENGTH} characters` };
  }
  if (/[\x00-\x1f\x7f]/.test(value)) {
    return { ok: false, error: 'Arguments must be a single line without control characters' };
  }
  return { ok: true, value };
}

export function validateTaskExpression(raw: unknown): ValidateResult<string> & { field?: CronFieldName } {
  if (typeof raw !== 'string') return { ok: false, error: 'Expression must be a string', field: 'expression' };
  const value = raw.trim();
  if (!value) return { ok: false, error: 'Expression is required', field: 'expression' };
  if (value.length > MAX_EXPRESSION_LENGTH) {
    return { ok: false, error: `Expression must be at most ${MAX_EXPRESSION_LENGTH} characters`, field: 'expression' };
  }
  const r = parseCron(value);
  if (!r.ok) return { ok: false, error: r.error, field: r.field };
  return { ok: true, value };
}

/** POSIX shell 单引号转义：'a'\''b' */
export function posixQuote(value: string): string {
  return `'${String(value).replace(/'/g, `'\\''`)}'`;
}

export function buildScriptCommand(scriptPath: string, args = ''): string {
  const trimmedArgs = args.trim();
  return trimmedArgs ? `${posixQuote(scriptPath)} ${trimmedArgs}` : posixQuote(scriptPath);
}

export function createTaskId(existing?: Set<string>): string {
  for (let i = 0; i < 16; i++) {
    const id = `cron_${Date.now().toString(36)}_${randomBytes(4).toString('hex')}`;
    if (!existing || !existing.has(id)) return id;
  }
  return `cron_${Date.now().toString(36)}_${randomBytes(8).toString('hex')}`;
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function parseTaskBlockLine(
  raw: string,
  maxCommandLength = MAX_COMMAND_LENGTH
): { expression: string; command: string; enabled: boolean } | null {
  let line = raw.trim();
  if (!line) return null;
  let enabled = true;
  if (line.startsWith('#')) {
    enabled = false;
    line = line.slice(1);
    if (line.startsWith(' ')) line = line.slice(1);
    line = line.trim();
  }
  const parsed = parseCronLine(line, maxCommandLength);
  if (!parsed) return null;
  return { ...parsed, enabled };
}

/** 解析单条用户 crontab 行（不含注释/环境变量行）；非法返回 null */
export function parseCronLine(
  rawLine: string,
  maxCommandLength = MAX_COMMAND_LENGTH
): { expression: string; command: string } | null {
  const line = String(rawLine || '').trim();
  if (!line) return null;
  let expression = '';
  let command = '';
  if (line.startsWith('@')) {
    const m = /^(\S+)\s+(.+)$/.exec(line);
    if (!m) return null;
    expression = m[1];
    command = m[2].trim();
  } else {
    const m = /^(\S+)\s+(\S+)\s+(\S+)\s+(\S+)\s+(\S+)\s+(.+)$/.exec(line);
    if (!m) return null;
    expression = `${m[1]} ${m[2]} ${m[3]} ${m[4]} ${m[5]}`;
    command = m[6].trim();
  }
  if (!command) return null;
  if (command.length > maxCommandLength || /[\x00-\x1f\x7f]/.test(command)) return null;
  if (!validateCronExpression(expression).valid) return null;
  return { expression, command };
}

function parseStartLine(
  line: string
):
  | { id: string; name: string; command?: string }
  | { error: string } {
  const raw = line.slice(START_PREFIX.length).trim();
  let obj: unknown;
  try {
    obj = JSON.parse(raw);
  } catch {
    return { error: 'metadata is not valid JSON' };
  }
  if (!isPlainObject(obj)) return { error: 'metadata must be a JSON object' };
  if (obj.v !== 1) return { error: 'unsupported metadata version' };
  if (typeof obj.id !== 'string' || !TASK_ID_RE.test(obj.id)) return { error: 'task id is invalid' };
  const name = validateTaskName(obj.name);
  if (!name.ok) return { error: name.error };
  let command: string | undefined;
  if (obj.command !== undefined) {
    const cmd = validateTaskCommand(obj.command);
    if (!cmd.ok) return { error: 'task metadata requires a valid command' };
    command = cmd.value;
  }
  return { id: obj.id, name: name.value, ...(command !== undefined ? { command } : {}) };
}

function parseEndId(line: string): string {
  return line.slice(END_PREFIX.length).trim();
}

/** 未托管 cron 条目稳定 key：行号 + 原始行哈希 */
export function unmanagedKey(lineNo: number, rawLine: string): string {
  const h = createHash('sha1').update(rawLine, 'utf8').digest('hex').slice(0, 10);
  return `L${lineNo}:${h}`;
}

function isEnvAssignment(trimmed: string): boolean {
  return /^[A-Za-z_][A-Za-z0-9_]*\s*=/.test(trimmed);
}

function isUnmanagedCandidate(rawLine: string): boolean {
  const trimmed = rawLine.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('#')) return false;
  if (isEnvAssignment(trimmed)) return false;
  return parseCronLine(trimmed) !== null;
}

function taskBlockLines(task: Omit<ScheduleTask, 'line'>, opts?: CrontabRenderOptions): string[] {
  const meta: Record<string, unknown> = { v: 1, id: task.id, name: task.name };
  let taskLine = `${task.expression} ${task.command}`;
  if (opts) {
    meta.command = task.command;
    const wrapped =
      `${posixQuote(opts.hookPath)} ${posixQuote(opts.spoolDir)} ` +
      `${posixQuote(task.id)} ${posixQuote(task.name)} ${posixQuote(task.command)}`;
    // cron 把命令字段中的 % 当作换行/标准输入分隔符，必须写成 \%
    taskLine = `${task.expression} ${wrapped.replace(/%/g, '\\%')}`;
  }
  return [
    START_PREFIX + JSON.stringify(meta),
    task.enabled ? taskLine : `# ${taskLine}`,
    END_PREFIX + task.id,
  ];
}

function renderDoc(items: DocItem[], opts?: CrontabRenderOptions): string {
  const lines: string[] = [];
  for (const item of items) {
    if (item.kind === 'task') lines.push(...taskBlockLines(item.task, opts));
    else lines.push(...item.lines);
  }
  return lines.length ? `${lines.join('\n')}\n` : '';
}

function parseDocument(text: string): ParsedDoc {
  const lines = splitText(text);
  const items: DocItem[] = [];
  const warnings: ScheduleWarning[] = [];
  const seenIds = new Set<string>();
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    if (!line.startsWith(START_PREFIX)) {
      if (line.startsWith(END_PREFIX)) {
        warnings.push({
          line: i + 1,
          code: 'orphan-end-marker',
          message: 'Managed task end marker has no matching start marker',
        });
      }
      items.push({ kind: 'raw', startLine: i, lines: [line] });
      i++;
      continue;
    }

    // 找到下一个 start / end 标记：先遇到 start 说明当前块未闭合
    let nextStart = -1;
    let nextEnd = -1;
    for (let j = i + 1; j < lines.length; j++) {
      if (lines[j].startsWith(END_PREFIX)) {
        nextEnd = j;
        break;
      }
      if (lines[j].startsWith(START_PREFIX)) {
        nextStart = j;
        break;
      }
    }
    const meta = parseStartLine(line);
    if (nextStart !== -1 || nextEnd === -1) {
      warnings.push({
        line: i + 1,
        code: 'unterminated-block',
        message: 'Managed task block has no end marker',
      });
      const endExclusive = nextStart !== -1 ? nextStart : lines.length;
      items.push({ kind: 'broken', startLine: i, lines: lines.slice(i, endExclusive) });
      i = endExclusive;
      continue;
    }

    const blockLines = lines.slice(i, nextEnd + 1);
    const pushBroken = (code: string, message: string): void => {
      warnings.push({ line: i + 1, code, message });
      items.push({ kind: 'broken', startLine: i, lines: blockLines });
      i = nextEnd + 1;
    };

    if (!('id' in meta)) {
      pushBroken('invalid-metadata', `Managed task metadata is invalid: ${meta.error}`);
      continue;
    }
    const endId = parseEndId(lines[nextEnd]);
    if (endId !== meta.id) {
      pushBroken('mismatched-end', 'Managed task end marker does not match start id');
      continue;
    }
    if (nextEnd !== i + 2) {
      pushBroken('invalid-block', 'Managed task block must contain exactly one task line');
      continue;
    }
    const content = parseTaskBlockLine(lines[i + 1], meta.command ? 8192 : MAX_COMMAND_LENGTH);
    if (!content) {
      pushBroken('invalid-content', 'Managed task line is not a valid cron entry');
      continue;
    }
    if (seenIds.has(meta.id)) {
      pushBroken('duplicate-id', `Duplicate managed task id: ${meta.id}`);
      continue;
    }
    seenIds.add(meta.id);
    items.push({
      kind: 'task',
      startLine: i,
      task: {
        id: meta.id,
        name: meta.name,
        expression: content.expression,
        command: meta.command ?? content.command,
        enabled: content.enabled,
      },
    });
    i = nextEnd + 1;
  }

  const tasks: ScheduleTask[] = [];
  const unmanaged: UnmanagedEntry[] = [];
  for (const item of items) {
    if (item.kind === 'task') {
      tasks.push({ ...item.task, line: item.startLine + 1 });
    } else if (item.kind === 'raw') {
      const rawLine = item.lines[0];
      if (isUnmanagedCandidate(rawLine)) {
        const parsed = parseCronLine(rawLine);
        if (parsed) {
          const lineNo = item.startLine + 1;
          unmanaged.push({
            key: unmanagedKey(lineNo, rawLine),
            line: lineNo,
            expression: parsed.expression,
            command: parsed.command,
          });
        }
      }
    }
  }
  warnings.sort((a, b) => a.line - b.line);
  return { items, tasks, unmanaged, warnings };
}

/** 解析 crontab 文本为快照（托管任务 / 可导入未托管条目 / 警告） */
export function parseCrontab(text: string): ParsedCrontab {
  const doc = parseDocument(text);
  return { tasks: doc.tasks, unmanaged: doc.unmanaged, warnings: doc.warnings };
}

/** 追加新任务托管块（末尾）。调用方需先完成字段校验与上限检查 */
export function appendTask(
  text: string,
  task: Omit<ScheduleTask, 'line'>,
  opts?: CrontabRenderOptions
): string {
  const doc = parseDocument(text);
  doc.items.push({
    kind: 'task',
    startLine: 0,
    task: {
      id: task.id,
      name: task.name,
      expression: task.expression,
      command: task.command,
      enabled: task.enabled,
    },
  });
  return renderDoc(doc.items, opts);
}

/** 原位更新托管任务；找不到（含破损块/重复 id 的后续块）返回 not-found */
export function updateTask(
  text: string,
  id: string,
  fields: TaskFields,
  opts?: CrontabRenderOptions
): { ok: true; text: string } | { ok: false; code: 'not-found' } {
  const doc = parseDocument(text);
  const item = doc.items.find((it): it is TaskItem => it.kind === 'task' && it.task.id === id);
  if (!item) return { ok: false, code: 'not-found' };
  item.task = {
    id,
    name: fields.name,
    expression: fields.expression,
    command: fields.command,
    enabled: fields.enabled,
  };
  return { ok: true, text: renderDoc(doc.items, opts) };
}

/** 删除托管任务块；找不到返回 not-found */
export function deleteTask(
  text: string,
  id: string,
  opts?: CrontabRenderOptions
): { ok: true; text: string } | { ok: false; code: 'not-found' } {
  const doc = parseDocument(text);
  const idx = doc.items.findIndex((it) => it.kind === 'task' && it.task.id === id);
  if (idx === -1) return { ok: false, code: 'not-found' };
  doc.items.splice(idx, 1);
  return { ok: true, text: renderDoc(doc.items, opts) };
}

export interface ImportRequestEntry {
  key: string;
  name: string;
}

export type ImportResult =
  | { ok: true; text: string }
  | { ok: false; code: 'invalid-import'; detail: string };

/** 将选中的未托管 cron 行原地替换为托管块；任何一项非法则整体失败 */
export function importUnmanaged(
  text: string,
  entries: ImportRequestEntry[],
  opts?: CrontabRenderOptions
): ImportResult {
  if (!Array.isArray(entries) || entries.length === 0) {
    return { ok: false, code: 'invalid-import', detail: 'Select at least one entry to import' };
  }
  const doc = parseDocument(text);
  const existingIds = new Set(doc.tasks.map((t) => t.id));
  if (doc.tasks.length + entries.length > MAX_TASKS) {
    return { ok: false, code: 'invalid-import', detail: `At most ${MAX_TASKS} managed tasks are allowed` };
  }

  const candidates = new Map<string, { itemIndex: number; expression: string; command: string }>();
  doc.items.forEach((item, index) => {
    if (item.kind !== 'raw') return;
    const rawLine = item.lines[0];
    if (!isUnmanagedCandidate(rawLine)) return;
    const parsed = parseCronLine(rawLine);
    if (!parsed) return;
    const key = unmanagedKey(item.startLine + 1, rawLine);
    candidates.set(key, { itemIndex: index, expression: parsed.expression, command: parsed.command });
  });

  const requested = new Set<string>();
  const replacements: Array<{ itemIndex: number; expression: string; command: string; name: string }> = [];
  for (const entry of entries) {
    if (!isPlainObject(entry)) return { ok: false, code: 'invalid-import', detail: 'Invalid import entry' };
    const key = typeof entry.key === 'string' ? entry.key : '';
    if (!key) return { ok: false, code: 'invalid-import', detail: 'Import entry key is required' };
    if (requested.has(key)) return { ok: false, code: 'invalid-import', detail: 'Duplicate import entry' };
    requested.add(key);
    const candidate = candidates.get(key);
    if (!candidate) {
      return { ok: false, code: 'invalid-import', detail: 'Entry is no longer available; reload and try again' };
    }
    const name = validateTaskName(entry.name);
    if (!name.ok) return { ok: false, code: 'invalid-import', detail: name.error };
    replacements.push({ ...candidate, name: name.value });
  }

  for (const rep of replacements) {
    const id = createTaskId(existingIds);
    existingIds.add(id);
    doc.items[rep.itemIndex] = {
      kind: 'task',
      startLine: 0,
      task: {
        id,
        name: rep.name,
        expression: rep.expression,
        command: rep.command,
        enabled: true,
      },
    };
  }
  return { ok: true, text: renderDoc(doc.items, opts) };
}

/** 把 crontab 中所有有效托管任务重渲染为带执行 hook 的包装形式（用于从旧版本迁移；无托管任务时原样返回） */
export function renderTasksWithHooks(text: string, opts: CrontabRenderOptions): string {
  const doc = parseDocument(text);
  if (doc.tasks.length === 0) return text;
  return renderDoc(doc.items, opts);
}
