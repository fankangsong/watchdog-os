/**
 * IPP 客户端（零第三方依赖）：IPP over HTTP(S) 编解码与出站请求。
 * - 纯函数 encodeIppRequest / decodeIppResponse / build*Uri / mapPrinterState / mapJobState /
 *   sniffDocumentFormat 全部导出供单测。
 * - 传输层用 node:http / node:https：支持 HTTP Basic（密码来自 config.yaml 的 apps.printer.cupsPassword，
 *   仅服务端使用，不进响应/日志）、超时、自签证书开关（cfg.printer.cupsInsecureTls）。
 * - 错误归一化：上游 401/403 → CUPS authentication failed；连接失败/5xx → CUPS unavailable；
 *   响应坏包 → Bad CUPS response；其它 IPP 状态错误 → IPP error。
 *   注意：上游 401/403 绝不透传为 401，避免前端把 CUPS 鉴权失败误判为自身会话失效而登出。
 */
'use strict';

import * as http from 'node:http';
import * as https from 'node:https';
import type { IncomingHttpHeaders, IncomingMessage } from 'node:http';
import { cfg } from '../config';

/* ================= 类型 ================= */

export type IppAttrType =
  | 'boolean'
  | 'integer'
  | 'enum'
  | 'name'
  | 'text'
  | 'keyword'
  | 'uri'
  | 'mimeMediaType'
  | 'charset'
  | 'naturalLanguage'
  | 'rangeOfInteger';

/** rangeOfInteger 用 [lo, hi] 元组；其余类型为标量；1setOf 用数组承载多个值 */
export type IppAttrScalar = string | number | boolean | [number, number];

export interface IppRequestAttribute {
  name: string;
  type: IppAttrType;
  value: IppAttrScalar | IppAttrScalar[];
  /** 所属分组：operation（默认）/ job */
  group?: 'operation' | 'job';
}

export type IppValue = string | number | boolean | Buffer;

export interface IppAttribute {
  name: string;
  tag: number;
  /** 第一个值（便于单值属性直接取用） */
  value: IppValue;
  /** 全部值（1setOf 属性会有多个） */
  values: IppValue[];
}

export interface IppResponseGroup {
  tag: number;
  name: string;
  attrs: IppAttribute[];
}

export interface IppResponse {
  versionMajor: number;
  versionMinor: number;
  statusCode: number;
  requestId: number;
  groups: IppResponseGroup[];
}

export type IppErrorCode =
  | 'CUPS authentication failed'
  | 'CUPS unavailable'
  | 'IPP error'
  | 'Bad CUPS response';

/** 归一化后的 IPP 错误：printer.ts 直接把 ippCode 当 PrinterOpError.error 返回 */
export class IppError extends Error {
  readonly ippCode: IppErrorCode;
  readonly ippStatus?: number;

  constructor(ippCode: IppErrorCode, message: string, ippStatus?: number) {
    super(message);
    this.name = 'IppError';
    this.ippCode = ippCode;
    this.ippStatus = ippStatus;
  }
}

/* ================= 常量 ================= */

const IPP_VERSION_MAJOR = 2;
const IPP_VERSION_MINOR = 0;

const TAG_OPERATION_ATTRIBUTES = 0x01;
const TAG_JOB_ATTRIBUTES = 0x02;
const TAG_END_OF_ATTRIBUTES = 0x03;

const GROUP_TAG_NAMES: Record<number, string> = {
  0x01: 'operation-attributes-tag',
  0x02: 'job-attributes-tag',
  0x04: 'printer-attributes-tag',
  0x05: 'unsupported-attributes-tag',
  0x06: 'subscription-attributes-tag',
  0x07: 'event-notification-attributes-tag',
  0x08: 'resource-attributes-tag',
  0x09: 'document-attributes-tag',
};

const VALUE_TAGS: Record<IppAttrType, number> = {
  integer: 0x21,
  boolean: 0x22,
  enum: 0x23,
  rangeOfInteger: 0x33,
  text: 0x41,
  name: 0x42,
  keyword: 0x44,
  uri: 0x45,
  charset: 0x47,
  naturalLanguage: 0x48,
  mimeMediaType: 0x49,
};

/** IPP operation-id（来自 PWG IPP 注册表 / CUPS ipp.h） */
export const IPP_OPERATIONS: Record<string, number> = {
  'Print-Job': 0x0002,
  'Validate-Job': 0x0004,
  'Cancel-Job': 0x0008,
  'Get-Job-Attributes': 0x0009,
  'Get-Jobs': 0x000a,
  'Get-Printer-Attributes': 0x000b,
  'Hold-Job': 0x000c,
  'Release-Job': 0x000d,
  'Pause-Printer': 0x0010,
  'Resume-Printer': 0x0011,
  'Purge-Jobs': 0x0012,
  'Enable-Printer': 0x0022,
  'Disable-Printer': 0x0023,
  'CUPS-Get-Printers': 0x4002,
};

/** 以 job-uri 为目标的操作（其余以 printer-uri 为目标） */
const JOB_TARGET_OP_IDS = new Set<number>([0x0008, 0x0009, 0x000c, 0x000d]);

const IPP_STATUS_TEXT: Record<number, string> = {
  0x0000: 'successful-ok',
  0x0001: 'successful-ok-ignored-or-substituted-attributes',
  0x0002: 'successful-ok-conflicting-attributes',
  0x0400: 'client-error-bad-request',
  0x0401: 'client-error-forbidden',
  0x0402: 'client-error-not-authenticated',
  0x0403: 'client-error-not-authorized',
  0x0404: 'client-error-not-possible',
  0x0405: 'client-error-timeout',
  0x0406: 'client-error-not-found',
  0x0407: 'client-error-gone',
  0x0408: 'client-error-request-entity-too-large',
  0x0409: 'client-error-request-value-too-long',
  0x040a: 'client-error-document-format-not-supported',
  0x040b: 'client-error-attributes-or-values-not-supported',
  0x040c: 'client-error-uri-scheme-not-supported',
  0x040d: 'client-error-charset-not-supported',
  0x040e: 'client-error-conflicting-attributes',
  0x040f: 'client-error-compression-not-supported',
  0x0410: 'client-error-compression-error',
  0x0411: 'client-error-document-format-error',
  0x0412: 'client-error-document-access-error',
  0x0413: 'client-error-attributes-not-settable',
  0x0500: 'server-error-internal-error',
  0x0501: 'server-error-operation-not-supported',
  0x0502: 'server-error-service-unavailable',
  0x0503: 'server-error-version-not-supported',
  0x0504: 'server-error-device-error',
  0x0505: 'server-error-temporary-error',
  0x0506: 'server-error-not-accepting-jobs',
  0x0507: 'server-error-busy',
  0x0508: 'server-error-job-canceled',
  0x0509: 'server-error-multiple-document-jobs-not-supported',
};

/* ================= 编码 ================= */

let requestIdSeq = 1;

function nextRequestId(): number {
  requestIdSeq = requestIdSeq >= 0x7fffffff ? 1 : requestIdSeq + 1;
  return requestIdSeq;
}

function operationIdOf(op: string | number): number {
  if (typeof op === 'number' && Number.isInteger(op) && op > 0) return op;
  const key = String(op ?? '');
  if (IPP_OPERATIONS[key] != null) return IPP_OPERATIONS[key];
  const found = Object.keys(IPP_OPERATIONS).find((k) => k.toLowerCase() === key.toLowerCase());
  if (found) return IPP_OPERATIONS[found];
  throw new Error(`Unknown IPP operation: ${key}`);
}

function isJobTargetOp(opId: number): boolean {
  return JOB_TARGET_OP_IDS.has(opId);
}

function normalizeValues(attr: IppRequestAttribute): IppAttrScalar[] {
  if (attr.type === 'rangeOfInteger') {
    const v = attr.value;
    if (Array.isArray(v) && v.length > 0 && Array.isArray(v[0])) {
      return v as IppAttrScalar[];
    }
    return [v as IppAttrScalar];
  }
  return Array.isArray(attr.value) ? attr.value : [attr.value];
}

function encodeValue(type: IppAttrType, value: IppAttrScalar): Buffer {
  switch (type) {
    case 'integer':
    case 'enum': {
      const n = Number(value);
      if (!Number.isFinite(n)) throw new Error(`Invalid ${type} value for IPP attribute`);
      const b = Buffer.alloc(4);
      b.writeInt32BE(Math.trunc(n), 0);
      return b;
    }
    case 'boolean':
      return Buffer.from([value ? 1 : 0]);
    case 'rangeOfInteger': {
      const pair = value as [number, number];
      const b = Buffer.alloc(8);
      b.writeInt32BE(Math.trunc(Number(pair[0])), 0);
      b.writeInt32BE(Math.trunc(Number(pair[1])), 4);
      return b;
    }
    default:
      return Buffer.from(String(value), 'utf8');
  }
}

function encodeAttribute(attr: IppRequestAttribute): Buffer {
  const tag = VALUE_TAGS[attr.type];
  if (tag == null) throw new Error(`Unknown IPP attribute type: ${String(attr.type)}`);
  const values = normalizeValues(attr);
  if (values.length === 0) throw new Error(`IPP attribute ${attr.name} has no value`);
  const nameBuf = Buffer.from(attr.name, 'utf8');
  const parts: Buffer[] = [];
  values.forEach((val, i) => {
    const nb = i === 0 ? nameBuf : Buffer.alloc(0);
    const vb = encodeValue(attr.type, val);
    if (vb.length > 0xffff) throw new Error(`IPP attribute ${attr.name} value too long`);
    const head = Buffer.alloc(1 + 2 + nb.length + 2);
    head[0] = tag;
    head.writeUInt16BE(nb.length, 1);
    nb.copy(head, 3);
    head.writeUInt16BE(vb.length, 3 + nb.length);
    parts.push(head, vb);
  });
  return Buffer.concat(parts);
}

/**
 * 编码一个 IPP 请求。operation group 自动包含 attributes-charset=utf-8、
 * attributes-natural-language=en，以及目标 URI（作业操作用 job-uri，其余用 printer-uri；
 * 调用方若已显式提供 printer-uri/job-uri 则不重复添加）。document 追加在 end-of-attributes 之后。
 */
export function encodeIppRequest(
  op: string | number,
  uri: string,
  attrs: IppRequestAttribute[] = [],
  document?: Buffer
): Buffer {
  const opId = operationIdOf(op);
  const opAttrs = attrs.filter((a) => (a.group ?? 'operation') === 'operation');
  const jobAttrs = attrs.filter((a) => a.group === 'job');
  const hasTarget = opAttrs.some((a) => a.name === 'printer-uri' || a.name === 'job-uri');

  const header = Buffer.alloc(8);
  header[0] = IPP_VERSION_MAJOR;
  header[1] = IPP_VERSION_MINOR;
  header.writeUInt16BE(opId, 2);
  header.writeUInt32BE(nextRequestId(), 4);

  const chunks: Buffer[] = [header, Buffer.from([TAG_OPERATION_ATTRIBUTES])];
  const autoAttrs: IppRequestAttribute[] = [
    { name: 'attributes-charset', type: 'charset', value: 'utf-8' },
    { name: 'attributes-natural-language', type: 'naturalLanguage', value: 'en' },
  ];
  if (!hasTarget && uri) {
    autoAttrs.push({ name: isJobTargetOp(opId) ? 'job-uri' : 'printer-uri', type: 'uri', value: uri });
  }
  for (const a of autoAttrs) chunks.push(encodeAttribute(a));
  for (const a of opAttrs) chunks.push(encodeAttribute(a));

  if (jobAttrs.length > 0) {
    chunks.push(Buffer.from([TAG_JOB_ATTRIBUTES]));
    for (const a of jobAttrs) chunks.push(encodeAttribute(a));
  }
  chunks.push(Buffer.from([TAG_END_OF_ATTRIBUTES]));
  if (document && document.length > 0) chunks.push(document);
  return Buffer.concat(chunks);
}

/* ================= 解码 ================= */

function decodeValue(tag: number, raw: Buffer): IppValue {
  switch (tag) {
    case 0x21:
    case 0x23:
      if (raw.length < 4) throw new Error('Bad CUPS response');
      return raw.readInt32BE(0);
    case 0x22:
      return raw.length > 0 && raw[0] !== 0;
    case 0x33:
      if (raw.length < 8) throw new Error('Bad CUPS response');
      return `${raw.readInt32BE(0)}-${raw.readInt32BE(4)}`;
    case 0x41:
    case 0x42:
    case 0x44:
    case 0x45:
    case 0x46:
    case 0x47:
    case 0x48:
    case 0x49:
    case 0x4a:
      return raw.toString('utf8');
    case 0x10:
    case 0x11:
    case 0x12:
    case 0x13:
    case 0x15:
    case 0x16:
    case 0x17:
      return '';
    default:
      return Buffer.from(raw);
  }
}

/** 解码 IPP 响应；格式非法一律抛 Error('Bad CUPS response') */
export function decodeIppResponse(buf: Buffer): IppResponse {
  const bad = (): never => {
    throw new Error('Bad CUPS response');
  };
  if (!Buffer.isBuffer(buf) || buf.length < 8) return bad();
  const versionMajor = buf[0];
  const versionMinor = buf[1];
  const statusCode = buf.readUInt16BE(2);
  const requestId = buf.readUInt32BE(4);

  const groups: IppResponseGroup[] = [];
  let cur: IppResponseGroup | null = null;
  let off = 8;
  while (off < buf.length) {
    const tag = buf[off++];
    if (tag === TAG_END_OF_ATTRIBUTES) break;
    if (tag < 0x10) {
      cur = { tag, name: GROUP_TAG_NAMES[tag] || `group-0x${tag.toString(16)}`, attrs: [] };
      groups.push(cur);
      continue;
    }
    if (!cur) return bad();
    if (off + 2 > buf.length) return bad();
    const nameLen = buf.readUInt16BE(off);
    off += 2;
    if (off + nameLen + 2 > buf.length) return bad();
    const name = buf.toString('utf8', off, off + nameLen);
    off += nameLen;
    const valLen = buf.readUInt16BE(off);
    off += 2;
    if (off + valLen > buf.length) return bad();
    const raw = buf.subarray(off, off + valLen);
    off += valLen;
    const value = decodeValue(tag, raw);
    if (nameLen === 0 && cur.attrs.length > 0) {
      cur.attrs[cur.attrs.length - 1].values.push(value);
    } else {
      if (!name) return bad();
      cur.attrs.push({ name, tag, value, values: [value] });
    }
  }
  return { versionMajor, versionMinor, statusCode, requestId, groups };
}

/** 分组内取属性第一个值（单值属性等价于取值） */
export function getAttr(group: IppResponseGroup | undefined, name: string): IppValue | undefined {
  const a = group?.attrs.find((x) => x.name === name);
  return a ? a.value : undefined;
}

/** 分组内取属性的全部值（1setOf 场景） */
export function getAttrValues(group: IppResponseGroup | undefined, name: string): IppValue[] {
  const a = group?.attrs.find((x) => x.name === name);
  return a ? a.values : [];
}

/** 按分组名（如 printer-attributes-tag）取第一个匹配分组 */
export function findGroup(resp: IppResponse, name: string): IppResponseGroup | undefined {
  return resp.groups.find((g) => g.name === name);
}

/** 按分组名取全部匹配分组（如多个 job-attributes-tag） */
export function findGroups(resp: IppResponse, name: string): IppResponseGroup[] {
  return resp.groups.filter((g) => g.name === name);
}

/* ================= CUPS 地址与 URI ================= */

export interface CupsBase {
  secure: boolean;
  /** URL 中的 hostname（IPv6 保留方括号） */
  hostname: string;
  port: number;
  httpOrigin: string;
  ippOrigin: string;
  /** baseUrl 自带路径前缀（规范化，无尾部 /；根路径为空串） */
  pathPrefix: string;
}

/** 解析 PRINTER_CUPS_URL（仅接受 http / https）；非法抛 Error('Invalid CUPS URL') */
export function parseCupsBase(baseUrl: string): CupsBase {
  let u: URL;
  try {
    u = new URL(String(baseUrl || '').trim());
  } catch {
    throw new Error('Invalid CUPS URL');
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('Invalid CUPS URL');
  const secure = u.protocol === 'https:';
  const port = u.port ? parseInt(u.port, 10) : secure ? 443 : 80;
  const host = u.hostname;
  const authority = `${host}${u.port ? `:${u.port}` : ''}`;
  const pathPrefix = u.pathname.replace(/\/+$/, '');
  const ippScheme = secure ? 'ipps' : 'ipp';
  return {
    secure,
    hostname: host,
    port,
    httpOrigin: `${u.protocol}//${authority}`,
    ippOrigin: `${ippScheme}://${host}:${port}`,
    pathPrefix,
  };
}

export function buildServerUri(baseUrl: string): string {
  const b = parseCupsBase(baseUrl);
  return `${b.ippOrigin}${b.pathPrefix}/`;
}

export function buildPrinterUri(baseUrl: string, name: string): string {
  const b = parseCupsBase(baseUrl);
  return `${b.ippOrigin}${b.pathPrefix}/printers/${encodeURIComponent(name)}`;
}

export function buildJobUri(baseUrl: string, id: string): string {
  const b = parseCupsBase(baseUrl);
  return `${b.ippOrigin}${b.pathPrefix}/jobs/${encodeURIComponent(id)}`;
}

export function buildRootPath(baseUrl: string): string {
  const b = parseCupsBase(baseUrl);
  return `${b.pathPrefix}/`;
}

export function buildPrinterPath(baseUrl: string, name: string): string {
  const b = parseCupsBase(baseUrl);
  return `${b.pathPrefix}/printers/${encodeURIComponent(name)}`;
}

export function buildJobPath(baseUrl: string, id: string): string {
  const b = parseCupsBase(baseUrl);
  return `${b.pathPrefix}/jobs/${encodeURIComponent(id)}`;
}

export function buildAdminPath(baseUrl: string): string {
  const b = parseCupsBase(baseUrl);
  return `${b.pathPrefix}/admin/`;
}

/* ================= 状态映射与文件类型嗅探 ================= */

/** CUPS printer-state 数字枚举 → 现有字符串 */
export function mapPrinterState(value: number | string): string {
  const n = Number(value);
  if (n === 3) return 'idle';
  if (n === 4) return 'processing';
  if (n === 5) return 'stopped';
  const s = String(value ?? '').toLowerCase();
  return s === 'idle' || s === 'processing' || s === 'stopped' ? s : 'unknown';
}

/** CUPS job-state 数字枚举 → 前端既有字符串（JOB_STATE_TEXT 的键） */
export function mapJobState(value: number | string): string {
  const n = Number(value);
  if (n === 3) return 'pending';
  if (n === 4) return 'pending-held';
  if (n === 5) return 'processing';
  if (n === 6) return 'processing-stopped';
  if (n === 7) return 'canceled';
  if (n === 8) return 'aborted';
  if (n === 9) return 'completed';
  const s = String(value ?? '').toLowerCase();
  return ['pending', 'pending-held', 'processing', 'processing-stopped', 'canceled', 'aborted', 'completed'].includes(s)
    ? s
    : 'unknown';
}

/**
 * 按文件头嗅探 CUPS 可直接处理的文档 MIME：
 * PDF / PostScript / PNG / JPEG / GIF / BMP / TIFF / 纯文本；其余返回 null。
 * 仅读取前 1KB（由调用方传入），避免大文件整块入内存。
 */
export function sniffDocumentFormat(head: Buffer): string | null {
  if (!head || head.length === 0) return 'text/plain'; // 空文件：按纯文本打印一张空白页
  const starts = (s: string) => head.length >= s.length && head.subarray(0, s.length).equals(Buffer.from(s, 'binary'));
  if (starts('%PDF')) return 'application/pdf';
  if (starts('%!PS')) return 'application/postscript';
  if (starts('\x89PNG')) return 'image/png';
  if (starts('\xff\xd8\xff')) return 'image/jpeg';
  if (starts('GIF87a') || starts('GIF89a')) return 'image/gif';
  if (starts('BM')) return 'image/bmp';
  if (head.length >= 4 && head.subarray(0, 4).equals(Buffer.from([0x49, 0x49, 0x2a, 0x00]))) return 'image/tiff';
  if (head.length >= 4 && head.subarray(0, 4).equals(Buffer.from([0x4d, 0x4d, 0x00, 0x2a]))) return 'image/tiff';
  // 纯文本：前 1KB 内无 NUL、无控制字符（Tab/LF/CR 放行；≥0x80 视为 UTF-8 多字节放行）
  for (const b of head) {
    if (b === 0) return null;
    if (b < 0x20 && b !== 0x09 && b !== 0x0a && b !== 0x0d) return null;
  }
  return 'text/plain';
}

/* ================= 出站传输 ================= */

interface RawHttpResponse {
  status: number;
  headers: IncomingHttpHeaders;
  body: Buffer;
}

function statusText(status: number): string {
  return IPP_STATUS_TEXT[status] || `status 0x${status.toString(16).padStart(4, '0')}`;
}

function postIpp(path: string, body: Buffer, timeoutMs: number): Promise<RawHttpResponse> {
  const base = parseCupsBase(cfg.printer.cupsUrl);
  const lib = base.secure ? https : http;
  const headers: Record<string, string | number> = {
    'Content-Type': 'application/ipp',
    Accept: 'application/ipp',
    'Content-Length': body.length,
  };
  // 密码为空时不发 Authorization 头（允许匿名只读）；密码持久化在 config.yaml（0600）
  const password = cfg.printer.cupsPassword;
  if (password) {
    const token = Buffer.from(`${cfg.printer.cupsUser}:${password}`, 'utf8').toString('base64');
    headers.Authorization = `Basic ${token}`;
  }
  return new Promise<RawHttpResponse>((resolve, reject) => {
    let settled = false;
    const settle = (fn: () => void) => {
      if (settled) return;
      settled = true;
      fn();
    };
    let req: http.ClientRequest;
    try {
      req = lib.request(
        {
          protocol: base.secure ? 'https:' : 'http:',
          hostname: base.hostname.replace(/^\[|\]$/g, ''),
          port: base.port,
          path,
          method: 'POST',
          headers,
          timeout: timeoutMs,
          ...(base.secure ? { rejectUnauthorized: !cfg.printer.cupsInsecureTls } : {}),
        },
        (res: IncomingMessage) => {
          const chunks: Buffer[] = [];
          res.on('data', (c: Buffer) => chunks.push(c));
          res.on('end', () =>
            settle(() =>
              resolve({ status: res.statusCode || 0, headers: res.headers, body: Buffer.concat(chunks) })
            )
          );
          res.on('error', (e: Error) =>
            settle(() => reject(new IppError('CUPS unavailable', `CUPS unavailable: ${e.message}`)))
          );
        }
      );
    } catch (e) {
      reject(new IppError('CUPS unavailable', `CUPS unavailable: ${(e as Error).message}`));
      return;
    }
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', (e: Error) =>
      settle(() => reject(new IppError('CUPS unavailable', `CUPS unavailable: ${e.message}`)))
    );
    req.end(body);
  });
}

/**
 * 发送已编码的 IPP 请求体到 CUPS（HTTP POST application/ipp），返回解码后的 IPP 响应。
 * path 为 CUPS HTTP 路径（如 '/'、'/printers/L130'、'/admin/'）。
 */
export async function sendIpp(path: string, body: Buffer, timeoutMs?: number): Promise<IppResponse> {
  const effectiveTimeout = Math.max(1000, timeoutMs ?? cfg.printer.cupsTimeoutMs);
  let raw: RawHttpResponse;
  try {
    raw = await postIpp(path, body, effectiveTimeout);
  } catch (e) {
    if (e instanceof IppError) throw e;
    throw new IppError('CUPS unavailable', `CUPS unavailable: ${(e as Error).message}`);
  }

  if (raw.status === 401 || raw.status === 403) {
    const challenge = String(raw.headers['www-authenticate'] || '');
    const digestOnly = /digest/i.test(challenge) && !/basic/i.test(challenge);
    const detail = digestOnly
      ? 'CUPS requires Digest authentication, which is not supported (only HTTP Basic is supported)'
      : !cfg.printer.cupsPassword
        ? 'CUPS requires authentication; enter a password in CUPS Server…'
        : 'Invalid CUPS username or password';
    throw new IppError('CUPS authentication failed', detail);
  }
  if (raw.status >= 500) throw new IppError('CUPS unavailable', `CUPS HTTP ${raw.status}`);
  if (raw.status !== 200) throw new IppError('Bad CUPS response', `CUPS HTTP ${raw.status}`);

  let resp: IppResponse;
  try {
    resp = decodeIppResponse(raw.body);
  } catch {
    throw new IppError('Bad CUPS response', 'Invalid IPP response from CUPS');
  }
  if (resp.statusCode >= 0x0100) {
    const opGroup = findGroup(resp, 'operation-attributes-tag');
    const msg = getAttr(opGroup, 'status-message');
    const detail = `${statusText(resp.statusCode)} (0x${resp.statusCode.toString(16).padStart(4, '0')})${
      msg ? `: ${String(msg)}` : ''
    }`;
    throw new IppError('IPP error', detail, resp.statusCode);
  }
  return resp;
}

/** 编码并发送一个 IPP 操作；opts.path 是 HTTP 请求路径，uri 是 printer-uri / job-uri 属性值 */
export async function callIpp(
  op: string,
  uri: string,
  attrs: IppRequestAttribute[],
  opts: { path: string; document?: Buffer; timeoutMs?: number }
): Promise<IppResponse> {
  let body: Buffer;
  try {
    body = encodeIppRequest(op, uri, attrs, opts.document);
  } catch (e) {
    throw new IppError('IPP error', (e as Error).message);
  }
  return sendIpp(opts.path, body, opts.timeoutMs);
}
