/**
 * Printer 模块（打印机监控数据源）：基于远程 CUPS 的零依赖 IPP over HTTP 客户端。
 * 全面改为 IPP，不再调用本机 ipptool / lp / lpstat / cancel / cupsenable 等 CLI，也不再读 sysfs：
 *  - CUPS-Get-Printers：打印机列表 + 状态（idle/processing/stopped）、printer-state-reasons、
 *    device-uri、queued-job-count、printer-make-and-model
 *  - Get-Jobs（带 requesting-user-name，否则匿名请求会被 CUPS 以 Unknown/Withheld 隐藏）：
 *      which-jobs=not-completed → 打印中队列
 *      which-jobs=completed     → 打印历史
 *    属性：job-name、job-originating-user-name、job-originating-host-name、
 *    time-at-creation/completed、job-k-octets、job-state
 *  - 写操作：Print-Job / Resume-Printer / Enable-Printer / Hold-Job / Release-Job / Cancel-Job(+purge-job)
 *  - 地址、用户名与密码来自 cfg.printer（config.yaml 的 apps.printer，密码仅服务端使用、不进日志/响应）
 */
'use strict';

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { cfg } from '../config';
import { fsResolveRaw, fsAllowed } from './fs';
import type { PrinterState } from './metrics';
import {
  callIpp,
  buildServerUri,
  buildPrinterUri,
  buildJobUri,
  buildRootPath,
  buildPrinterPath,
  buildJobPath,
  buildAdminPath,
  findGroup,
  findGroups,
  getAttr,
  getAttrValues,
  IppError,
  mapPrinterState,
  mapJobState,
  sniffDocumentFormat,
  type IppRequestAttribute,
  type IppResponse,
} from './ipp';

/** 链路状态（保留原形状；现由 device-uri scheme 推导，不再读 sysfs） */
export interface PrinterLink {
  state: string;
  source: string;
  devicePath: string;
  driverBound: boolean;
  serial: string;
  ambiguous: boolean;
  detail: string;
  since?: number;
  lastSeen?: number;
}

/** 打印能力层（由 CUPS printer-state / printer-state-reasons 推导） */
export interface PrinterReady {
  state: string;
  reasons: string[];
  detail: string;
}

/** 单台打印机信息 */
export interface PrinterInfo {
  name: string;
  model: string;
  state: string;
  stateReasons: string;
  stateMessage: string;
  accepting: boolean;
  queuedJobCount: number;
  deviceUri: string;
  transport: string;
  usbConfigured: boolean;
  usbConnected: boolean;
  link?: PrinterLink;
  ready?: PrinterReady;
}

/** 打印任务（活动队列与历史共用形状） */
export interface PrintJob {
  id: string;
  printer: string;
  name: string;
  user: string;
  host: string;
  state: string;
  sizeKB: number;
  createdMs: number;
  completedMs: number | null;
  /** CUPS job-state-message（如 "Printing page 1, 64%"；无则空串） */
  stateMessage?: string;
  /** CUPS job-media-sheets-completed（已完成张数） */
  pagesCompleted?: number;
}

/** 打印历史条目（与 PrintJob 同形，独立命名便于前端/调用方引用） */
export interface PrinterHistoryEntry extends PrintJob {}

/** 采集探测元信息（形状保留；method 固定为 ipp） */
export interface PrinterProbe {
  method: string;
  durationMs: number;
  degraded: boolean;
  error: string;
}

/** readPrinter 采集快照（可用与不可用两种形态） */
export interface PrinterSnapshot {
  available: boolean;
  collectedAt?: number;
  probe: PrinterProbe;
  printers: PrinterInfo[];
  activeJobs: PrintJob[];
  history?: PrintJob[];
  error: string;
  [key: string]: unknown;
}

/** 打印相关写接口的请求体 */
export interface PrintRequest {
  path?: string;
  printer?: string;
  paperSize?: string;
  colorMode?: string;
  pageRange?: string;
  jobId?: string;
  action?: string;
}

/** 打印操作失败返回 */
export interface PrinterOpError {
  error: string;
  detail?: string;
}

/** 打印操作成功返回 */
export interface PrinterOpSuccess {
  ok: true;
  printer: string;
  jobId?: string;
  requestId?: string;
  title?: string;
  pageRange?: string;
  action?: string;
}

type PrinterOpResult = PrinterOpSuccess | PrinterOpError;

/** readPrinterHistory 返回 */
interface PrinterHistoryResult {
  collectedAt: number;
  history: PrintJob[];
  error: string;
}

/** 请求 CUPS 的打印机属性白名单 */
const PRINTER_REQUESTED_ATTRIBUTES = [
  'printer-name',
  'printer-state',
  'printer-state-reasons',
  'printer-state-message',
  'printer-is-accepting-jobs',
  'printer-make-and-model',
  'device-uri',
  'queued-job-count',
  'printer-uri-supported',
];

/** Get-Jobs 请求的作业属性（沿用既有 8 字段 + job-printer-uri） */
const JOB_REQUESTED_ATTRIBUTES = [
  'job-id',
  'job-name',
  'job-printer-uri',
  'job-originating-user-name',
  'job-originating-host-name',
  'job-state',
  'job-state-message',
  'job-media-sheets-completed',
  'job-k-octets',
  'time-at-creation',
  'time-at-completed',
];

/** CUPS 的 printer-state-reasons 里「需要人处理」的原因码 → ready=error */
const ERROR_REASONS = new Set([
  'media-jam',
  'media-empty',
  'media-needed',
  'media-low',
  'toner-empty',
  'toner-low',
  'marker-supply-empty',
  'marker-supply-low',
  'cover-open',
  'door-open',
  'input-tray-missing',
  'output-area-full',
]);

/** device-uri → 连接方式（与旧规则保持一致：usb / network / other） */
function transportOf(uri: string): string {
  const scheme = uriScheme(uri);
  if (scheme === 'usb') return 'usb';
  if (['ipp', 'ipps', 'lpd', 'socket', 'http', 'https', 'dnssd'].includes(scheme)) return 'network';
  return 'other';
}

/** 取 device-uri 的 scheme（小写；无 scheme 返回空串） */
function uriScheme(uri: string): string {
  const m = /^([A-Za-z][A-Za-z0-9+.-]*):/.exec(String(uri || '').trim());
  return m ? m[1].toLowerCase() : '';
}

/** 从 device-uri 的 ?serial= 取序列号（URI 中可能是百分号编码） */
function uriSerial(uri: string): string {
  const m = /[?&]serial=([^&]*)/i.exec(uri || '');
  if (!m) return '';
  try {
    return decodeURIComponent(m[1]).trim();
  } catch {
    return m[1].trim();
  }
}

/** 环境变量可能为空串：匿名请求统一用 anonymous 作为 requesting-user-name */
function requestingUser(): string {
  return cfg.printer.cupsUser || 'anonymous';
}

/** CUPS 服务器是否已配置（cupsUrl 非空；空 = 尚未添加 CUPS 服务器） */
function cupsConfigured(): boolean {
  return !!String(cfg.printer.cupsUrl || '').trim();
}

/** 打印机是否归 Printer 管理：printers=null 表示管理 CUPS 上全部打印机；显式列表则仅管理列出的名称 */
function isPrinterManaged(name: string): boolean {
  const list = cfg.printer.printers;
  return list === null || list.includes(name);
}

function errorTextOf(e: unknown): string {
  if (e instanceof IppError) {
    return e.message && !e.message.startsWith(e.ippCode) ? `${e.ippCode}: ${e.message}` : e.message;
  }
  return `IPP error: ${(e as Error | null)?.message || String(e)}`;
}

function ippFailure(e: unknown): PrinterOpError {
  if (e instanceof IppError) return { error: e.ippCode, detail: e.message };
  return { error: 'IPP error', detail: (e as Error | null)?.message || String(e) };
}

/** device-uri → link 对象（链路细节改为 CUPS 上报的 scheme；不再探测物理链路） */
function linkFromDeviceUri(uri: string, stateMessage: string, now: number): PrinterLink {
  const scheme = uriScheme(uri);
  return {
    state: scheme ? 'connected' : 'unknown',
    source: 'cups',
    devicePath: '',
    driverBound: false,
    serial: uriSerial(uri),
    ambiguous: false,
    detail: scheme ? `${scheme}:` : stateMessage || 'No device-uri reported by CUPS',
    since: now,
    lastSeen: scheme ? now : 0,
  };
}

/** 打印能力层：由 CUPS 上报状态推导（暂停 / 缺纸 / 离线 / 可打） */
function deriveReady(p: PrinterInfo): PrinterReady {
  const reasons = String(p.stateReasons || '')
    .split(',')
    .map((r) => r.trim())
    .filter((r) => r && r !== 'none');
  const detail = p.stateMessage || '';
  if (reasons.includes('offline-report')) return { state: 'offline', reasons, detail };
  if (!p.accepting || p.state === 'stopped') return { state: 'paused', reasons, detail };
  if (reasons.some((r) => ERROR_REASONS.has(r))) return { state: 'error', reasons, detail };
  if (p.state === 'idle' || p.state === 'processing') return { state: 'ready', reasons, detail };
  return { state: 'unknown', reasons, detail };
}

function failSnapshot(msg: string): PrinterSnapshot {
  return {
    available: false,
    probe: { method: 'ipp', durationMs: 0, degraded: false, error: msg },
    printers: [],
    activeJobs: [],
    history: [],
    error: msg,
  };
}

/* ================= 读路径：CUPS-Get-Printers / Get-Jobs ================= */

/** 拉取打印机列表与状态（CUPS-Get-Printers），同时返回请求耗时供 probe 使用 */
async function fetchPrinters(): Promise<{ printers: PrinterInfo[]; durationMs: number }> {
  const started = Date.now();
  let resp: IppResponse;
  try {
    resp = await callIpp(
      'CUPS-Get-Printers',
      buildServerUri(cfg.printer.cupsUrl),
      [
        { name: 'requesting-user-name', type: 'name', value: requestingUser() },
        { name: 'requested-attributes', type: 'keyword', value: PRINTER_REQUESTED_ATTRIBUTES },
      ],
      { path: buildRootPath(cfg.printer.cupsUrl) }
    );
  } catch (e) {
    // CUPS 中没有任何打印机/队列时，CUPS-Get-Printers 返回 0x0406 "No destinations added."
    // 这是正常的空列表，不是连接错误：返回零打印机，避免界面报错或阻止保存 CUPS 服务器。
    if (e instanceof IppError && e.ippStatus === 0x0406) {
      return { printers: [], durationMs: Date.now() - started };
    }
    throw e;
  }
  const durationMs = Date.now() - started;
  const printers: PrinterInfo[] = [];
  for (const g of findGroups(resp, 'printer-attributes-tag')) {
    const name = String(getAttr(g, 'printer-name') ?? '');
    if (!name) continue;
    const deviceUri = String(getAttr(g, 'device-uri') ?? '');
    const reasons = getAttrValues(g, 'printer-state-reasons')
      .map((v) => String(v))
      .filter(Boolean)
      .join(',');
    const info: PrinterInfo = {
      name,
      model: String(getAttr(g, 'printer-make-and-model') ?? ''),
      state: mapPrinterState((getAttr(g, 'printer-state') ?? '') as number | string),
      stateReasons: reasons,
      stateMessage: String(getAttr(g, 'printer-state-message') ?? ''),
      accepting: getAttr(g, 'printer-is-accepting-jobs') === true,
      queuedJobCount: Number(getAttr(g, 'queued-job-count') ?? 0) || 0,
      deviceUri,
      transport: transportOf(deviceUri),
      usbConfigured: deviceUri.startsWith('usb://'),
      usbConnected: false,
    };
    const now = Date.now();
    info.link = linkFromDeviceUri(deviceUri, info.stateMessage, now);
    info.ready = deriveReady(info);
    // 旧字段保留：等价于 link.state === 'connected'（device-uri 存在即视为已配置链路）
    info.usbConnected = info.link.state === 'connected';
    printers.push(info);
  }
  return { printers, durationMs };
}

async function readPrinter(): Promise<PrinterSnapshot> {
  if (!cfg.printer.enabled) return failSnapshot('Printer disabled');
  if (!cupsConfigured()) return failSnapshot('CUPS server not configured');
  let fetched: { printers: PrinterInfo[]; durationMs: number };
  try {
    fetched = await fetchPrinters();
  } catch (e) {
    const msg = errorTextOf(e);
    return {
      available: false,
      probe: { method: 'ipp', durationMs: 0, degraded: false, error: msg },
      printers: [],
      activeJobs: [],
      history: [],
      error: msg,
    };
  }

  // 仅展示归 Printer 管理的打印机（从 config.yaml 的 apps.printer.printers 列表移除后不再管理）
  const printers = fetched.printers.filter((p) => isPrinterManaged(p.name));

  /* 打印中队列（历史单独走 /api/printer/history，不跟随 10s 轮询） */
  const activeJobs = (
    await Promise.all(printers.map((p) => readJobs('jobsActive', p.name)))
  ).flat();

  return {
    available: true,
    collectedAt: Date.now(),
    probe: { method: 'ipp', durationMs: fetched.durationMs, degraded: false, error: '' },
    printers,
    activeJobs,
    error: '',
  };
}

/** Get-Jobs：必须指向具体打印机，逐台查询后由调用方合并 */
async function readJobs(kind: 'jobsActive' | 'jobsDone', printerName: string): Promise<PrintJob[]> {
  let resp: IppResponse;
  try {
    resp = await callIpp(
      'Get-Jobs',
      buildPrinterUri(cfg.printer.cupsUrl, printerName),
      [
        { name: 'requesting-user-name', type: 'name', value: requestingUser() },
        { name: 'which-jobs', type: 'keyword', value: kind === 'jobsActive' ? 'not-completed' : 'completed' },
        { name: 'requested-attributes', type: 'keyword', value: JOB_REQUESTED_ATTRIBUTES },
      ],
      { path: buildPrinterPath(cfg.printer.cupsUrl, printerName) }
    );
  } catch {
    return [];
  }
  const jobs: PrintJob[] = [];
  for (const g of findGroups(resp, 'job-attributes-tag')) {
    const jobId = getAttr(g, 'job-id');
    if (jobId == null) continue;
    const created = Number(getAttr(g, 'time-at-creation') ?? 0) || 0;
    const completed = Number(getAttr(g, 'time-at-completed') ?? 0) || 0;
    jobs.push({
      id: String(jobId),
      printer: printerName,
      name: String(getAttr(g, 'job-name') ?? '(未命名)') || '(未命名)',
      user: String(getAttr(g, 'job-originating-user-name') ?? '-') || '-',
      host: String(getAttr(g, 'job-originating-host-name') ?? '-') || '-',
      state: mapJobState((getAttr(g, 'job-state') ?? '') as number | string),
      sizeKB: Number(getAttr(g, 'job-k-octets') ?? 0) || 0,
      createdMs: created * 1000,
      completedMs: completed * 1000 || null,
      stateMessage: String(getAttr(g, 'job-state-message') ?? ''),
      pagesCompleted: Number(getAttr(g, 'job-media-sheets-completed') ?? 0) || 0,
    });
  }
  return jobs;
}

/**
 * 打印历史（GET /api/printer/history）：变化慢，独立采集、独立缓存，
 * 不再随 10s 状态轮询重复传输，也不进入 /api/metrics 的聚合响应。
 */
async function readPrinterHistory(): Promise<PrinterHistoryResult> {
  const now = Date.now();
  if (!cfg.printer.enabled) return { collectedAt: now, history: [], error: 'Printer disabled' };
  if (!cupsConfigured()) return { collectedAt: now, history: [], error: 'CUPS server not configured' };
  let printers: PrinterInfo[];
  try {
    printers = (await fetchPrinters()).printers.filter((p) => isPrinterManaged(p.name));
  } catch (e) {
    return { collectedAt: now, history: [], error: errorTextOf(e) };
  }
  const lists = await Promise.all(printers.map((p) => readJobs('jobsDone', p.name)));
  const history = lists
    .flat()
    .sort((a, b) => (b.completedMs || b.createdMs) - (a.completedMs || a.createdMs))
    .slice(0, Math.max(1, cfg.printer.historyLimit));
  return { collectedAt: Date.now(), history, error: '' };
}

/** 启动 printer 采集定时器并写入共享 state（入口调用；语义与原 server.js 模块加载期行为一致） */
function startPrinterTimer(state: { printer: PrinterState }): void {
  readPrinter().then((p) => (state.printer = p));
  setInterval(async () => (state.printer = await readPrinter()), Math.max(5000, cfg.printer.interval));
}

/** 历史缓存：留在模块内而不是共享 state，避免进入 /api/metrics 的聚合响应 */
let historyCache: PrinterHistoryResult = { collectedAt: 0, history: [], error: '' };

/** 启动历史采集定时器：默认 60s，与 10s 状态轮询解耦 */
function startPrinterHistoryTimer(): void {
  const tick = async () => {
    historyCache = await readPrinterHistory();
  };
  tick();
  setInterval(tick, Math.max(15000, cfg.printer.historyInterval));
}

/** 最近一次历史采集结果（GET /api/printer/history） */
function getPrinterHistory(): PrinterHistoryResult {
  return historyCache;
}

/* ================= 写路径公共：打印机存在性 / IPP 结果 ================= */

/** CUPS 打印机名约束：字母/数字开头，仅允许 字母 数字 空格 . _ -（拒绝路径分隔符与控制字符） */
const PRINTER_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,127}$/;

/** CUPS 全局作业号为十进制正整数；拒绝其它字符防参数混淆 */
const JOB_ID_RE = /^\d{1,10}$/;

/**
 * 打印机存在性探测：Get-Printer-Attributes（只读）。
 * 返回 null 表示存在；否则返回 { error, detail }（Printer not found / CUPS unavailable / 鉴权失败等）。
 */
async function ensurePrinter(name: string): Promise<PrinterOpError | null> {
  if (!cupsConfigured()) return { error: 'CUPS server not configured' };
  if (!isPrinterManaged(name)) return { error: 'Printer not found' };
  try {
    await callIpp(
      'Get-Printer-Attributes',
      buildPrinterUri(cfg.printer.cupsUrl, name),
      [
        { name: 'requesting-user-name', type: 'name', value: requestingUser() },
        { name: 'requested-attributes', type: 'keyword', value: ['printer-name'] },
      ],
      { path: buildPrinterPath(cfg.printer.cupsUrl, name) }
    );
    return null;
  } catch (e) {
    if (e instanceof IppError) {
      if (e.ippCode === 'IPP error' && e.ippStatus === 0x0406) {
        return { error: 'Printer not found', detail: e.message };
      }
      return { error: e.ippCode, detail: e.message };
    }
    return { error: 'IPP error', detail: (e as Error | null)?.message || String(e) };
  }
}

/** Print-Job 成功响应 → 现有 PrinterOpSuccess 形状（job-id / job-uri 取操作响应属性） */
function printSuccess(resp: IppResponse, printer: string, extra: Partial<PrinterOpSuccess>): PrinterOpSuccess {
  const opGroup = findGroup(resp, 'operation-attributes-tag');
  const jobIdVal = getAttr(opGroup, 'job-id');
  const jobUriVal = getAttr(opGroup, 'job-uri');
  return {
    ok: true,
    printer,
    jobId: jobIdVal != null ? String(jobIdVal) : '',
    requestId: jobUriVal != null ? String(jobUriVal) : printer,
    ...extra,
  };
}

/* ================= 打印测试页（POST /api/printer/test-page） ================= */

/** PostScript 字符串转义：反斜杠与圆括号（PS 字面量定界符）；仅保留 ASCII 可打印字符 */
function psStr(s: string): string {
  return String(s)
    .replace(/[^\x20-\x7e]/g, '?')
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

/** 生成测试页 PostScript：边框 + 打印机/主机/时间（ISO，Courier 无中文字形）+ 可读性确认行 */
function buildTestPagePs(printerName: string): string {
  const L = [
    'watchdog-os Test Page',
    '',
    `Printer: ${printerName}`,
    `Host:    ${os.hostname()}`,
    `Date:    ${new Date().toISOString()}`,
    '',
    'If you can read this line, printing works.',
  ];
  return (
    '%!PS-Adobe-3.0\n' +
    '/Courier findfont 12 scalefont setfont\n' +
    '2 setlinewidth\n' +
    '36 36 540 720 rectstroke\n' +
    L.map((t, i) => `72 ${708 - i * 24} moveto (${psStr(t)}) show\n`).join('') +
    'showpage\n'
  );
}

/**
 * 向指定打印机提交一张测试页：Print-Job 发送 PostScript 字节，
 * 保留前端「Queue 隐藏测试页、History 保留」的标题前缀约定。
 */
async function printTestPage(printerName: string): Promise<PrinterOpResult> {
  const name = String(printerName || '').trim();
  if (!PRINTER_NAME_RE.test(name)) return { error: 'Bad printer name' };

  const printerErr = await ensurePrinter(name);
  if (printerErr) return printerErr;

  const title = `watchdog-os Test Page - ${new Date().toISOString()}`;
  const document = Buffer.from(buildTestPagePs(name), 'utf8');
  const attrs: IppRequestAttribute[] = [
    { name: 'requesting-user-name', type: 'name', value: requestingUser() },
    { name: 'job-name', type: 'name', value: title },
    { name: 'document-format', type: 'mimeMediaType', value: 'application/postscript' },
  ];
  try {
    const resp = await callIpp('Print-Job', buildPrinterUri(cfg.printer.cupsUrl, name), attrs, {
      path: buildPrinterPath(cfg.printer.cupsUrl, name),
      document,
    });
    return printSuccess(resp, name, { title });
  } catch (e) {
    return ippFailure(e);
  }
}

/* ================= 打印文件（POST /api/printer/print） ================= */

/** 纸张尺寸白名单：CUPS media（IPP 标准）/ PPD PageSize 关键字；不接收任意值防选项注入 */
const PRINT_PAPER_SIZES = new Set(['A4', 'A3', 'A5', 'Letter', 'Legal', 'Executive', 'Tabloid', 'B5']);
/**
 * 色彩模式 → IPP 选项。两种写法都传：
 *  - print-color-mode 是 IPP Everywhere 标准关键字（CUPS ≥2.2）
 *  - ColorModel 是 PPD 驱动（如本机 Gutenprint）的实际选项
 * 二者语义一致（color↔RGB / monochrome↔Gray），不支持的一方会被 cupsd 忽略。
 */
const PRINT_COLOR_MODES: Record<string, [string, string]> = {
  color: ['color', 'RGB'],
  mono: ['monochrome', 'Gray'],
};
/** 页码范围：1-3、5、8- 等，逗号分隔；空串表示全部 */
const PRINT_PAGE_RANGE_RE = /^\d+(-\d*)?(,\d+(-\d*)?)*$/;
/** 单文件打印上限（只嗅探前 1KB，避免把巨型文件塞进 CUPS 队列） */
const PRINT_MAX_SIZE = 50 * 1024 * 1024;

/** IPP page-ranges 上限：开放区间 "8-" 的结束页 */
const PAGE_RANGE_MAX = 2147483647;

/** 页码范围字符串 → IPP rangeOfInteger 值列表（纯函数，便于单测） */
function parsePageRanges(range: string): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (const part of String(range || '').split(',')) {
    const m = /^(\d+)(?:-(\d*))?$/.exec(part.trim());
    if (!m) continue;
    const start = parseInt(m[1], 10);
    let end: number;
    if (m[2] === undefined) end = start; // "5" → 仅第 5 页
    else if (m[2] === '') end = PAGE_RANGE_MAX; // "8-" → 第 8 页到末尾
    else end = parseInt(m[2], 10);
    out.push([start, end]);
  }
  return out;
}

export interface PrintJobOptions {
  jobName: string;
  paperSize: string;
  colorMode: string;
  pageRange?: string;
  documentFormat?: string;
}

/**
 * 拼装 Print-Job 属性（纯函数，便于单测；所有值都经调用方白名单/正则校验）：
 *  - 操作属性：job-name、document-format（按文件内容嗅探的 MIME）
 *  - 作业属性：media、print-color-mode、ColorModel（PPD 兼容）、page-ranges（仅非空时）
 */
function buildJobAttributes(opts: PrintJobOptions): IppRequestAttribute[] {
  const [mode, model] = PRINT_COLOR_MODES[opts.colorMode] || PRINT_COLOR_MODES.color;
  const attrs: IppRequestAttribute[] = [{ name: 'job-name', type: 'name', value: opts.jobName }];
  if (opts.documentFormat) {
    attrs.push({ name: 'document-format', type: 'mimeMediaType', value: opts.documentFormat });
  }
  attrs.push({ name: 'media', type: 'keyword', value: opts.paperSize, group: 'job' });
  attrs.push({ name: 'print-color-mode', type: 'keyword', value: mode, group: 'job' });
  attrs.push({ name: 'ColorModel', type: 'name', value: model, group: 'job' });
  const ranges = parsePageRanges(opts.pageRange || '');
  if (ranges.length > 0) {
    attrs.push({ name: 'page-ranges', type: 'rangeOfInteger', value: ranges, group: 'job' });
  }
  return attrs;
}

/** 只读取文件前 1KB 做类型嗅探（大文件不整块入内存） */
async function readHead(abs: string): Promise<Buffer> {
  const fh = await fs.promises.open(abs, 'r');
  try {
    const buf = Buffer.alloc(1024);
    const { bytesRead } = await fh.read(buf, 0, buf.length, 0);
    return buf.subarray(0, bytesRead);
  } finally {
    await fh.close();
  }
}

/**
 * 向指定打印机提交一个文件。body: { path, printer, paperSize, colorMode, pageRange }。
 * 路径校验复用 /api/fs 的 fsResolveRaw + fsAllowed（同一套 apps.files.fsRoots 白名单；JSON 路径不做 URL 解码）。
 */
async function printFile(body: PrintRequest): Promise<PrinterOpResult> {
  const name = String((body && body.printer) || '').trim();
  if (!PRINTER_NAME_RE.test(name)) return { error: 'Bad printer name' };
  const paperSize = String((body && body.paperSize) || 'A4');
  if (!PRINT_PAPER_SIZES.has(paperSize)) return { error: 'Bad paper size' };
  const colorMode = String((body && body.colorMode) || 'color');
  if (!PRINT_COLOR_MODES[colorMode]) return { error: 'Bad color mode' };
  // 去掉空白后按白名单校验：page-ranges 会编码进 IPP 属性，必须先挡掉畸形输入
  const pageRange = String((body && body.pageRange) || '').replace(/\s+/g, '');
  if (pageRange && !PRINT_PAGE_RANGE_RE.test(pageRange)) return { error: 'Bad page range' };

  const abs = fsResolveRaw(body && body.path);
  if (!abs || !fsAllowed(abs)) return { error: 'Path is outside the allowed roots' };
  const st = await fs.promises.stat(abs).catch(() => null);
  if (!st) return { error: 'File not found' };
  if (!st.isFile()) return { error: 'Not a regular file' };
  if (st.size > PRINT_MAX_SIZE) {
    return { error: 'File too large to print', detail: `上限 ${PRINT_MAX_SIZE / 1024 / 1024}MB` };
  }

  let documentFormat: string | null;
  try {
    documentFormat = sniffDocumentFormat(await readHead(abs));
  } catch (e) {
    return { error: 'File not readable', detail: (e as Error | null)?.message || String(e) };
  }
  if (!documentFormat) {
    return {
      error: 'Unsupported file type',
      detail: 'Only PDF, PostScript, images and plain text can be printed.',
    };
  }

  let document: Buffer;
  try {
    document = await fs.promises.readFile(abs);
  } catch (e) {
    return { error: 'File not readable', detail: (e as Error | null)?.message || String(e) };
  }

  const printerErr = await ensurePrinter(name);
  if (printerErr) return printerErr;

  const title = path.basename(abs);
  const attrs: IppRequestAttribute[] = [
    { name: 'requesting-user-name', type: 'name', value: requestingUser() },
    ...buildJobAttributes({ jobName: title, paperSize, colorMode, pageRange, documentFormat }),
  ];
  try {
    const resp = await callIpp('Print-Job', buildPrinterUri(cfg.printer.cupsUrl, name), attrs, {
      path: buildPrinterPath(cfg.printer.cupsUrl, name),
      document,
    });
    return printSuccess(resp, name, { title, pageRange });
  } catch (e) {
    return ippFailure(e);
  }
}

/* ================= 打印机恢复 / 队列任务控制 ================= */

/**
 * 队列任务动作 → IPP operation（动作白名单；未知动作返回 null）：
 *  - hold   （暂停）：Hold-Job     挂起作业不再打印（可用 resume 解除）
 *  - resume （恢复）：Release-Job  解除挂起，重新排队
 *  - cancel （取消）：Cancel-Job   中止作业但保留在打印历史中
 *  - delete （删除）：Cancel-Job + purge-job=true  取消并移除历史与文档文件
 */
function jobOperationOf(action: string): string | null {
  switch (action) {
    case 'hold':
      return 'Hold-Job';
    case 'resume':
      return 'Release-Job';
    case 'cancel':
    case 'delete':
      return 'Cancel-Job';
    default:
      return null;
  }
}

/**
 * 恢复被暂停的打印机：Resume-Printer + Enable-Printer（CUPS-Accept-Jobs 已弃用，不新增使用）。
 * 两者都成功才返回成功；任一失败即返回对应错误。
 */
async function resumePrinter(printerName: string): Promise<PrinterOpResult> {
  const name = String(printerName || '').trim();
  if (!PRINTER_NAME_RE.test(name)) return { error: 'Bad printer name' };

  const printerErr = await ensurePrinter(name);
  if (printerErr) return printerErr;

  const attrs: IppRequestAttribute[] = [
    { name: 'requesting-user-name', type: 'name', value: requestingUser() },
  ];
  for (const op of ['Resume-Printer', 'Enable-Printer']) {
    try {
      await callIpp(op, buildPrinterUri(cfg.printer.cupsUrl, name), attrs, {
        path: buildAdminPath(cfg.printer.cupsUrl),
      });
    } catch (e) {
      return ippFailure(e);
    }
  }
  return { ok: true, printer: name };
}

/**
 * 队列任务控制。body: { printer, jobId, action }。
 * 校验（打印机名 / 作业号 / 动作白名单）都在触达 CUPS 之前完成。
 */
async function controlPrinterJob(body: PrintRequest): Promise<PrinterOpResult> {
  const name = String((body && body.printer) || '').trim();
  const jobId = String((body && body.jobId) || '').trim();
  const action = String((body && body.action) || '').trim();
  if (!PRINTER_NAME_RE.test(name)) return { error: 'Bad printer name' };
  if (!JOB_ID_RE.test(jobId)) return { error: 'Bad job id' };
  const op = jobOperationOf(action);
  if (!op) return { error: 'Bad job action' };

  const printerErr = await ensurePrinter(name);
  if (printerErr) return printerErr;

  const attrs: IppRequestAttribute[] = [
    { name: 'requesting-user-name', type: 'name', value: requestingUser() },
    { name: 'printer-uri', type: 'uri', value: buildPrinterUri(cfg.printer.cupsUrl, name) },
    { name: 'job-uri', type: 'uri', value: buildJobUri(cfg.printer.cupsUrl, jobId) },
    { name: 'job-id', type: 'integer', value: parseInt(jobId, 10) },
  ];
  if (action === 'delete') attrs.push({ name: 'purge-job', type: 'boolean', value: true });
  try {
    await callIpp(op, buildJobUri(cfg.printer.cupsUrl, jobId), attrs, {
      path: buildJobPath(cfg.printer.cupsUrl, jobId),
    });
  } catch (e) {
    return ippFailure(e);
  }
  return { ok: true, printer: name, jobId, action };
}

export {
  readPrinter,
  startPrinterTimer,
  startPrinterHistoryTimer,
  getPrinterHistory,
  printTestPage,
  printFile,
  buildJobAttributes,
  resumePrinter,
  controlPrinterJob,
};
