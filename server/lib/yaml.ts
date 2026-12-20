/**
 * 受限 YAML 子集：零依赖解析与序列化，供 ~/.watchdog-os/config.yaml 使用。
 *
 * 支持：缩进映射、块序列（- item）、标量流序列（[] / [a, b]）、单/双引号字符串、
 * 数字、布尔、null/~、整行与行内注释。
 * 不支持：锚点/别名、标签、多行块标量、流映射（遇到时抛出带行号的错误）。
 */
'use strict';

interface Line {
  indent: number;
  text: string;
  no: number;
}

export class YamlError extends Error {
  line: number;
  constructor(message: string, line: number) {
    super(`YAML 第 ${line} 行：${message}`);
    this.name = 'YamlError';
    this.line = line;
  }
}

function stripComment(raw: string): string {
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (quote) {
      if (quote === '"' && ch === '\\') {
        i++;
        continue;
      }
      if (ch === quote) {
        if (quote === "'" && raw[i + 1] === "'") {
          i++;
          continue;
        }
        quote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === '#' && (i === 0 || /\s/.test(raw[i - 1]))) {
      return raw.slice(0, i);
    }
  }
  return raw;
}

function tokenize(text: string): Line[] {
  const out: Line[] = [];
  const rawLines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  for (let i = 0; i < rawLines.length; i++) {
    const no = i + 1;
    const raw = rawLines[i];
    if (/^\s*$/.test(raw)) continue;
    if (/^\t/.test(raw) || /^ *\t/.test(raw)) {
      throw new YamlError('缩进不能使用 Tab，请使用空格', no);
    }
    const stripped = stripComment(raw);
    if (!stripped.trim()) continue;
    const indent = stripped.length - stripped.trimStart().length;
    out.push({ indent, text: stripped.trim(), no });
  }
  return out;
}

function findColon(text: string): number {
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      if (quote === '"' && ch === '\\') {
        i++;
        continue;
      }
      if (ch === quote) {
        if (quote === "'" && text[i + 1] === "'") {
          i++;
          continue;
        }
        quote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === ':' && (i === text.length - 1 || /\s/.test(text[i + 1]))) {
      return i;
    }
  }
  return -1;
}

function splitFlowItems(inner: string, no: number): string[] {
  const items: string[] = [];
  let cur = '';
  let quote: '"' | "'" | null = null;
  let depth = 0;
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    if (quote) {
      cur += ch;
      if (quote === '"' && ch === '\\' && i + 1 < inner.length) {
        cur += inner[++i];
        continue;
      }
      if (ch === quote) {
        if (quote === "'" && inner[i + 1] === "'") {
          cur += inner[++i];
          continue;
        }
        quote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      cur += ch;
      continue;
    }
    if (ch === '[') {
      depth++;
      if (depth > 0) throw new YamlError('不支持嵌套流序列', no);
    }
    if (ch === '{') throw new YamlError('不支持流映射', no);
    if (ch === ',') {
      items.push(cur);
      cur = '';
      continue;
    }
    cur += ch;
  }
  if (quote) throw new YamlError('引号未闭合', no);
  items.push(cur);
  return items;
}

function parseScalar(raw: string, no: number): unknown {
  const s = raw.trim();
  if (s === '') return null;
  if (s.startsWith('"')) {
    if (s.length < 2 || !s.endsWith('"')) throw new YamlError('双引号字符串未闭合', no);
    const inner = s.slice(1, -1);
    try {
      return JSON.parse('"' + inner + '"') as string;
    } catch {
      return inner.replace(/\\n/g, '\n').replace(/\\r/g, '\r').replace(/\\t/g, '\t').replace(/\\"/g, '"').replace(/\\\\/g, '\\');
    }
  }
  if (s.startsWith("'")) {
    if (s.length < 2 || !s.endsWith("'")) throw new YamlError('单引号字符串未闭合', no);
    return s.slice(1, -1).replace(/''/g, "'");
  }
  if (/^[&*!|>%@`]/.test(s)) {
    throw new YamlError(`不支持的 YAML 语法（锚点/标签/块标量）：${s}`, no);
  }
  if (/^(true|false)$/i.test(s)) return s.toLowerCase() === 'true';
  if (/^(null|~)$/i.test(s)) return null;
  if (/^-?(0|[1-9]\d*)$/.test(s)) return Number(s);
  if (/^-?\d+\.\d+$/.test(s)) return Number(s);
  return s;
}

function parseInline(raw: string, no: number): unknown {
  const s = raw.trim();
  if (s.startsWith('{')) throw new YamlError('不支持流映射', no);
  if (s.startsWith('[')) {
    if (!s.endsWith(']')) throw new YamlError('流序列未闭合', no);
    const inner = s.slice(1, -1).trim();
    if (!inner) return [];
    return splitFlowItems(inner, no).map((part) => {
      const v = parseScalar(part, no);
      if (v !== null && typeof v === 'object') throw new YamlError('流序列元素必须是标量', no);
      return v;
    });
  }
  return parseScalar(s, no);
}

function parseSequence(lines: Line[], index: number, indent: number): [unknown[], number] {
  const out: unknown[] = [];
  let i = index;
  while (i < lines.length) {
    const line = lines[i];
    if (line.indent < indent) break;
    if (line.indent > indent) throw new YamlError('序列项缩进异常', line.no);
    if (!(line.text === '-' || line.text.startsWith('- '))) break;
    const rest = line.text.slice(1).trim();
    if (!rest) throw new YamlError('不支持空的/嵌套的序列项', line.no);
    if (rest.startsWith('- ')) throw new YamlError('不支持嵌套序列', line.no);
    const v = parseInline(rest, line.no);
    if (v !== null && typeof v === 'object') throw new YamlError('序列元素必须是标量', line.no);
    out.push(v);
    i++;
  }
  return [out, i];
}

function parseMapping(lines: Line[], index: number, indent: number): [Record<string, unknown>, number] {
  const out: Record<string, unknown> = {};
  let i = index;
  while (i < lines.length) {
    const line = lines[i];
    if (line.indent < indent) break;
    if (line.indent > indent) throw new YamlError('缩进异常', line.no);
    if (line.text === '-' || line.text.startsWith('- ')) {
      throw new YamlError('映射中出现了非法序列', line.no);
    }
    const colon = findColon(line.text);
    if (colon <= 0) throw new YamlError('缺少 "key: value" 结构', line.no);
    const keyRaw = line.text.slice(0, colon).trim();
    const key = /^["']/.test(keyRaw) ? String(parseScalar(keyRaw, line.no)) : keyRaw;
    if (!key) throw new YamlError('键名不能为空', line.no);
    const rest = line.text.slice(colon + 1).trim();
    i++;
    if (rest === '') {
      if (i < lines.length && lines[i].indent > indent) {
        const childIndent = lines[i].indent;
        if (lines[i].text === '-' || lines[i].text.startsWith('- ')) {
          const [seq, next] = parseSequence(lines, i, childIndent);
          out[key] = seq;
          i = next;
        } else {
          const [map, next] = parseMapping(lines, i, childIndent);
          out[key] = map;
          i = next;
        }
      } else {
        out[key] = null;
      }
    } else {
      out[key] = parseInline(rest, line.no);
      if (i < lines.length && lines[i].indent > indent) {
        throw new YamlError('标量后出现了意外缩进', lines[i].no);
      }
    }
  }
  return [out, i];
}

/** 解析受限 YAML 文本；顶层必须是映射（空文件返回空对象）。 */
export function parseYaml(text: string): unknown {
  const lines = tokenize(String(text ?? ''));
  if (lines.length === 0) return {};
  if (lines[0].indent !== 0) throw new YamlError('顶层必须从第 1 列开始', lines[0].no);
  if (lines[0].text === '-' || lines[0].text.startsWith('- ')) {
    throw new YamlError('顶层必须是映射', lines[0].no);
  }
  const [val, next] = parseMapping(lines, 0, 0);
  if (next < lines.length) throw new YamlError('存在无法解析的内容', lines[next].no);
  return val;
}

function quoteString(s: string): string {
  const plainSafe =
    /^[A-Za-z0-9_/.][A-Za-z0-9_./-]*$/.test(s) &&
    !/^(true|false|null|~)$/i.test(s) &&
    !/^-?(0|[1-9]\d*)$/.test(s) &&
    !/^-?\d+\.\d+$/.test(s);
  return plainSafe ? s : JSON.stringify(s);
}

function scalarToYaml(v: unknown): string {
  if (typeof v === 'string') return quoteString(v);
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) throw new Error('YAML 不支持非有限数字');
    return String(v);
  }
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (v === null || v === undefined) return 'null';
  throw new Error('YAML 标量仅支持字符串/数字/布尔/null');
}

function emit(v: unknown, indent: number, out: string[]): void {
  const pad = ' '.repeat(indent);
  if (Array.isArray(v)) {
    for (const item of v) {
      if (item !== null && typeof item === 'object') throw new Error('YAML 序列仅支持标量');
      out.push(`${pad}- ${scalarToYaml(item)}`);
    }
    return;
  }
  if (v && typeof v === 'object') {
    for (const [key, val] of Object.entries(v as Record<string, unknown>)) {
      if (val === undefined) continue;
      if (Array.isArray(val)) {
        if (val.length === 0) out.push(`${pad}${key}: []`);
        else {
          out.push(`${pad}${key}:`);
          emit(val, indent + 2, out);
        }
      } else if (val && typeof val === 'object') {
        out.push(`${pad}${key}:`);
        emit(val, indent + 2, out);
      } else {
        out.push(`${pad}${key}: ${scalarToYaml(val)}`);
      }
    }
    return;
  }
  out.push(`${pad}${scalarToYaml(v)}`);
}

/** 序列化为 2 空格缩进的标准 YAML；对象必须只含映射/标量序列。 */
export function stringifyYaml(value: unknown): string {
  const out: string[] = [];
  emit(value, 0, out);
  return out.join('\n') + (out.length ? '\n' : '');
}
