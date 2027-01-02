/**
 * 配置模块：~/.watchdog-os/config.yaml（运行时业务配置唯一来源）、schema 校验、默认值、
 * Setup Mode 状态、原子写入与运行时配置刷新。
 *
 * 监听参数 HOST / PORT / BASE_PATH 属于启动期配置：优先读取同名环境变量与项目根 .env，
 * 缺省时回退 config.yaml system.server（兼容）与默认值；Setup 不修改监听参数、不要求重启。
 *
 * 配置结构分 system / apps 两级；字段缺失回退默认值，非法字段 [warn] 回落。
 * 配置文件存在但语法损坏、缺少访问密码或 JWT 密钥过短时 fail-fast 退出，不进入 Setup Mode。
 */
'use strict';

import * as fs from 'fs';
import { promises as fsp } from 'fs';
import * as path from 'path';
import * as os from 'os';
import * as crypto from 'crypto';
import { parseYaml, stringifyYaml } from './lib/yaml';
import {
  LISTENER_ENV_KEYS,
  loadDotEnvFile,
  resolveListenerSettings,
  type ListenerSettings,
} from './lib/bootstrapEnv';

/* ---------- 配置数据形状（供各模块 import type 复用） ---------- */

export type TerminalBackend = 'auto' | 'ttyd' | 'native';
export type CookieSecureMode = 'auto' | 'always' | 'never';

export interface TerminalConfig {
  enabled: boolean;
  backend: TerminalBackend;
  ttydPath: string;
  ttydPort: number;
  ttydArgs: string[];
  cwd: string;
  wsl: boolean;
  /** WebSocket 保活心跳开关（服务端定期向浏览器发 Ping，防反代 idle 超时断连） */
  heartbeatEnabled: boolean;
  /** 心跳间隔 ms */
  heartbeatIntervalMs: number;
}

export interface DraftsConfig {
  dir: string;
  maxEntries: number;
  retentionDays: number;
}

export interface EditorExportConfig {
  /** pandoc 可执行文件路径或 PATH 上的命令名；留空 = pandoc */
  pandocPath: string;
  timeoutMs: number;
}

export interface ArchiveConfig {
  tarPath: string;
  unzipPath: string;
  zipPath: string;
}

export interface ConverterConfig {
  bin: string;
  timeoutMs: number;
}

export interface CameraConfig {
  enabled: boolean;
  device: string;
  width: number;
  height: number;
  fps: number;
  quality: number;
  highQualityPhoto: boolean;
  photoWidth: number;
  photoHeight: number;
  recordAudio: boolean;
  audioDevice: string;
  recordMaxSeconds: number;
  streamIdleMs: number;
  photoDir: string;
  videoDir: string;
  ffmpegPath: string;
}

export interface PrinterConfig {
  enabled: boolean;
  interval: number;
  historyLimit: number;
  historyInterval: number;
  cupsUrl: string;
  cupsUser: string;
  cupsPassword: string;
  /** 由 Printer 管理的 CUPS 打印机名称列表；null = 管理 CUPS 上全部打印机 */
  printers: string[] | null;
  cupsTimeoutMs: number;
  cupsInsecureTls: boolean;
}

export interface HermesConfig {
  enabled: boolean;
  baseUrl: string;
  apiKey: string;
  apiServerKey: string;
  model: string;
  timeoutMs: number;
  skillsSnapshotPath: string;
}

export interface LedgerConfig {
  enabled: boolean;
  dbPath: string;
  maxImportBytes: number;
  busyTimeoutMs: number;
  backupDir: string;
  backupKeep: number;
  maxBackupBytes: number;
  autoBackupOnImport: boolean;
}

export interface ShortcutsConfig {
  dir: string;
  roots: string[];
  historyLimit: number;
  logMaxBytes: number;
  maxActive: number;
  stopGraceMs: number;
  gitSafeDirectory: string;
}

export interface ScheduleConfig {
  enabled: boolean;
  crontabPath: string;
}

/** 证书监控的单个监控目标（来自 "domain" 或 "domain:port" 配置项） */
export interface CertsDomainSpec {
  domain: string;
  port: number;
}

export interface CertsConfig {
  enabled: boolean;
  /** acme.sh 目录（已展开 ~；空 = 运行时回退 ~/.acme.sh） */
  acmeHome: string;
  /** renew-ssl 工作目录（已展开 ~；空 = 无日志/续期触发能力） */
  workspaceDir: string;
  domains: CertsDomainSpec[];
  warnDays: number;
  criticalDays: number;
  intervalMs: number;
  probeTimeoutMs: number;
  historyLimit: number;
  renewTimeoutMs: number;
  npm: {
    enabled: boolean;
    url: string;
    user: string;
    password: string;
    timeoutMs: number;
  };
}

export interface AppConfig {
  port: number;
  host: string;
  password: string;
  username: string;
  basePath: string;
  diskMounts: string[];
  collectInterval: number;
  dockerInterval: number;
  processInterval: number;
  processTopN: number;
  terminal: TerminalConfig;
  drafts: DraftsConfig;
  editorExport: EditorExportConfig;
  archive: ArchiveConfig;
  converter: ConverterConfig;
  camera: CameraConfig;
  printer: PrinterConfig;
  hermes: HermesConfig;
  ledger: LedgerConfig;
  shortcuts: ShortcutsConfig;
  schedule: ScheduleConfig;
  certs: CertsConfig;
  notifications: NotificationsConfig;
}

/* ---------- YAML 原始配置形状（system / apps） ---------- */

export interface RawSystemServer {
  port: number;
  host: string;
  basePath: string;
}

export interface RawSystemAuth {
  password: string;
  username: string;
  jwtSecret: string;
  jwtExpiresIn: number;
  rememberExpiresIn: number;
  cookieSecure: CookieSecureMode;
  publicOrigin: string[];
}

export interface RawMonitorConfig {
  diskMounts: string[];
  collectIntervalMs: number;
  dockerIntervalMs: number;
  processIntervalMs: number;
  processTopN: number;
}

export interface RawFilesConfig {
  fsRoots: string[];
  archive: ArchiveConfig;
}

export interface RawEditorConfig {
  drafts: DraftsConfig;
  export: EditorExportConfig;
}

export interface RawConverterConfig {
  bin: string;
  timeoutMs: number;
}

export interface RawCameraConfig {
  enabled: boolean;
  device: string;
  width: number;
  height: number;
  fps: number;
  quality: number;
  highQualityPhoto: boolean;
  photoWidth: number;
  photoHeight: number;
  recordAudio: boolean;
  audioDevice: string;
  recordMaxSeconds: number;
  streamIdleMs: number;
  photoDir: string;
  videoDir: string;
  ffmpegPath: string;
}

export interface RawPrinterConfig {
  enabled: boolean;
  intervalMs: number;
  historyLimit: number;
  historyIntervalMs: number;
  cupsUrl: string;
  cupsUser: string;
  cupsPassword: string;
  /** 由 Printer 管理的打印机名称列表；null = 未限制，管理 CUPS 上全部打印机 */
  printers: string[] | null;
  cupsTimeoutMs: number;
  cupsInsecureTls: boolean;
}

export interface RawLedgerConfig {
  enabled: boolean;
  dbPath: string;
  maxImportBytes: number;
  busyTimeoutMs: number;
  backupDir: string;
  backupKeep: number;
  maxBackupBytes: number;
  autoBackupOnImport: boolean;
}

export interface RawTerminalConfig {
  enabled: boolean;
  backend: TerminalBackend;
  ttydPath: string;
  ttydPort: number;
  ttydArgs: string[];
  cwd: string;
  wsl: boolean;
  heartbeatEnabled: boolean;
  heartbeatIntervalMs: number;
}

export interface RawShortcutsConfig {
  dir: string;
  roots: string[];
  historyLimit: number;
  logMaxBytes: number;
  maxActive: number;
  stopGraceMs: number;
  gitSafeDirectory: string;
}

export interface RawScheduleConfig {
  enabled: boolean;
  crontabPath: string;
}

export interface RawCertsNpmConfig {
  enabled: boolean;
  url: string;
  user: string;
  password: string;
  timeoutMs: number;
}

export interface RawCertsConfig {
  enabled: boolean;
  acmeHome: string;
  workspaceDir: string;
  /** "domain" 或 "domain:port" 字符串列表；构建 cfg 时解析为 CertsDomainSpec */
  domains: string[];
  warnDays: number;
  criticalDays: number;
  intervalMs: number;
  probeTimeoutMs: number;
  historyLimit: number;
  renewTimeoutMs: number;
  npm: RawCertsNpmConfig;
}

export interface RawChatConfig {
  hermes: {
    enabled: boolean;
    baseUrl: string;
    apiKey: string;
    apiServerKey: string;
    model: string;
    timeoutMs: number;
    skillsSnapshot: string;
  };
}

export interface RawNotificationsSourceMonitor {
  enabled: boolean;
  cpuPct: number;
  memPct: number;
  diskPct: number;
  consecutiveSamples: number;
  cooldownMinutes: number;
  recovery: boolean;
}

export interface RawNotificationsSourceCerts {
  enabled: boolean;
  cooldownMinutes: number;
  recovery: boolean;
}

export const GMAIL_MIN_LEVELS = ['info', 'success', 'warning', 'critical'] as const;
export type GmailMinLevel = (typeof GMAIL_MIN_LEVELS)[number];

export interface GmailSourceSwitches {
  monitor: boolean;
  certs: boolean;
  reminders: boolean;
  schedule: boolean;
  shortcuts: boolean;
}

export interface NotificationsGmailConfig {
  enabled: boolean;
  /** 发件与 SMTP 登录地址（个人 Gmail） */
  address: string;
  /** Google 应用专用密码（16 位字母数字，config.yaml 持久化、API 脱敏） */
  appPassword: string;
  /** 收件地址；留空 = 发给自己 */
  to: string;
  /** 触发邮件的最低通知级别 */
  minLevel: GmailMinLevel;
  /** 按通知来源（应用）控制是否发 Gmail 邮件；source=test 永不发信 */
  sources: GmailSourceSwitches;
}

export interface NotificationsConfig {
  enabled: boolean;
  sound: boolean;
  toastEnabled: boolean;
  toastDurationMs: number;
  dndEnabled: boolean;
  dndStart: string;
  dndEnd: string;
  missedGraceMinutes: number;
  retentionDays: number;
  historyLimit: number;
  gmail: NotificationsGmailConfig;
  sources: {
    monitor: RawNotificationsSourceMonitor;
    certs: RawNotificationsSourceCerts;
    reminders: { enabled: boolean };
    schedule: { enabled: boolean };
    shortcuts: { enabled: boolean };
  };
}

export interface RawNotificationsConfig extends NotificationsConfig {}

export interface RawAppsConfig {
  monitor: RawMonitorConfig;
  files: RawFilesConfig;
  editor: RawEditorConfig;
  converter: RawConverterConfig;
  camera: RawCameraConfig;
  printer: RawPrinterConfig;
  ledger: RawLedgerConfig;
  terminal: RawTerminalConfig;
  shortcuts: RawShortcutsConfig;
  schedule: RawScheduleConfig;
  certs: RawCertsConfig;
  chat: RawChatConfig;
  notifications: RawNotificationsConfig;
}

export interface RawConfig {
  system: {
    schemaVersion: number;
    server: RawSystemServer;
    auth: RawSystemAuth;
  };
  apps: RawAppsConfig;
}

/** 当前配置结构版本：v2 起 Terminal 默认开启，旧配置（无版本号）加载时一次性迁移。 */
export const CURRENT_SCHEMA_VERSION = 2;

export type AppConfigKey = keyof RawAppsConfig;
export const APP_CONFIG_KEYS: AppConfigKey[] = [
  'monitor', 'files', 'editor', 'converter', 'camera', 'printer', 'ledger', 'terminal', 'shortcuts', 'schedule', 'certs', 'chat', 'notifications',
];

/* ---------- 路径与项目根 ---------- */

function findRootDir(start: string): string {
  let dir = start;
  for (;;) {
    try {
      const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')) as { name?: string };
      if (pkg.name === 'watchdog-os') return dir;
    } catch { /* 继续向上 */ }
    const parent = path.dirname(dir);
    if (parent === dir) return start;
    dir = parent;
  }
}
const ROOT_DIR: string = findRootDir(__dirname);

/* 配置目录：默认 ~/.watchdog-os；WATCHDOG_HOME 仅作为测试/隔离的路径覆盖（不是业务配置项）。 */
const CONFIG_DIR: string = path.resolve(process.env.WATCHDOG_HOME || path.join(os.homedir(), '.watchdog-os'));
const CONFIG_FILE: string = path.join(CONFIG_DIR, 'config.yaml');

function expandHome(p: string): string {
  if (!p) return p;
  if (p === '~' || p === '~/') return os.homedir();
  if (p.startsWith('~/') || p.startsWith('~\\')) return path.join(os.homedir(), p.slice(2));
  return p;
}

const DEFAULT_TTYD_ARGS: string[] =
  process.platform === 'win32' ? ['powershell.exe', '-NoLogo'] : ['bash', '-l'];

/** 默认原始配置（每次返回全新对象） */
export function defaultRawConfig(): RawConfig {
  return {
    system: {
      schemaVersion: CURRENT_SCHEMA_VERSION,
      server: { port: 3000, host: '0.0.0.0', basePath: '/' },
      auth: {
        password: '',
        username: '',
        jwtSecret: '',
        jwtExpiresIn: 86400,
        rememberExpiresIn: 604800,
        cookieSecure: 'auto',
        publicOrigin: [],
      },
    },
    apps: {
      monitor: {
        diskMounts: [],
        collectIntervalMs: 2000,
        dockerIntervalMs: 5000,
        processIntervalMs: 10000,
        processTopN: 50,
      },
      files: {
        fsRoots: [],
        archive: { tarPath: '', unzipPath: '', zipPath: '' },
      },
      editor: {
        drafts: { dir: '', maxEntries: 50, retentionDays: 30 },
        export: { pandocPath: '', timeoutMs: 120000 },
      },
      converter: { bin: 'ffmpeg', timeoutMs: 120000 },
      camera: {
        enabled: true,
        device: '',
        width: 640,
        height: 480,
        fps: 15,
        quality: 5,
        highQualityPhoto: false,
        photoWidth: 1600,
        photoHeight: 1200,
        recordAudio: true,
        audioDevice: '',
        recordMaxSeconds: 300,
        streamIdleMs: 15000,
        photoDir: '',
        videoDir: '',
        ffmpegPath: '',
      },
      printer: {
        enabled: true,
        intervalMs: 10000,
        historyLimit: 200,
        historyIntervalMs: 60000,
        cupsUrl: '',
        cupsUser: '',
        cupsPassword: '',
        printers: null,
        cupsTimeoutMs: 15000,
        cupsInsecureTls: false,
      },
      ledger: {
        enabled: true,
        dbPath: '',
        maxImportBytes: 8 * 1024 * 1024,
        busyTimeoutMs: 5000,
        backupDir: '',
        backupKeep: 20,
        maxBackupBytes: 50 * 1024 * 1024,
        autoBackupOnImport: true,
      },
      terminal: {
        enabled: true,
        backend: 'auto',
        ttydPath: 'ttyd',
        ttydPort: 7681,
        ttydArgs: [],
        cwd: '',
        wsl: false,
        heartbeatEnabled: true,
        heartbeatIntervalMs: 30000,
      },
      shortcuts: {
        dir: '',
        roots: [],
        historyLimit: 20,
        logMaxBytes: 1024 * 1024,
        maxActive: 8,
        stopGraceMs: 2000,
        gitSafeDirectory: '*',
      },
      schedule: {
        enabled: true,
        crontabPath: 'crontab',
      },
      certs: {
        enabled: true,
        acmeHome: '',
        workspaceDir: '/srv/webdav/data/code-server/workspace/renew-ssl',
        domains: ['memos.imcolin.fan:4433', 'nas.imcolin.fan:4433', 'imcolin.fan:443'],
        warnDays: 30,
        criticalDays: 14,
        intervalMs: 60000,
        probeTimeoutMs: 5000,
        historyLimit: 300,
        renewTimeoutMs: 600000,
        npm: { enabled: false, url: '', user: '', password: '', timeoutMs: 10000 },
      },
      chat: {
        hermes: {
          enabled: false,
          baseUrl: 'http://127.0.0.1:8642',
          apiKey: '',
          apiServerKey: '',
          model: 'hermes-agent',
          timeoutMs: 300000,
          skillsSnapshot: '~/.hermes/.skills_prompt_snapshot.json',
        },
      },
      notifications: {
        enabled: true,
        sound: true,
        toastEnabled: true,
        toastDurationMs: 7000,
        dndEnabled: false,
        dndStart: '',
        dndEnd: '',
        missedGraceMinutes: 10,
        retentionDays: 30,
        historyLimit: 500,
        gmail: {
          enabled: false,
          address: '',
          appPassword: '',
          to: '',
          minLevel: 'warning',
          sources: { monitor: true, certs: true, reminders: true, schedule: true, shortcuts: true },
        },
        sources: {
          monitor: {
            enabled: true,
            cpuPct: 90,
            memPct: 90,
            diskPct: 90,
            consecutiveSamples: 3,
            cooldownMinutes: 30,
            recovery: true,
          },
          certs: {
            enabled: true,
            cooldownMinutes: 360,
            recovery: true,
          },
          reminders: {
            enabled: true,
          },
          schedule: {
            enabled: true,
          },
          shortcuts: {
            enabled: true,
          },
        },
      },
    },
  };
}

/* ---------- 宽松校验辅助（文件加载：warn + 回落/收敛） ---------- */

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function warnField(field: string, msg: string): void {
  console.warn(`[warn] 配置 ${field} ${msg}`);
}

function warnUnknown(obj: Record<string, unknown>, known: string[], prefix: string): void {
  for (const k of Object.keys(obj)) {
    if (!known.includes(k)) console.warn(`[warn] 忽略未知配置项：${prefix}${k}`);
  }
}

/** HTTP 请求头可安全携带的 token：仅可见 ASCII（0x21-0x7E），禁止空白/控制字符/非 ASCII */
const HEADER_SAFE_TOKEN_RE = /^[\x21-\x7e]+$/;

/** 密钥类字段归一：trim 后仅接受可见 ASCII，非法值告警并回退为空（避免构造请求头时同步抛错） */
function asHeaderToken(v: unknown, field: string): string {
  if (v === undefined || v === null) return '';
  if (typeof v !== 'string') {
    warnField(field, '类型非法，回退为空');
    return '';
  }
  const s = v.trim();
  if (!s) return '';
  if (s.length > 4096) {
    warnField(field, '超过长度上限，回退为空');
    return '';
  }
  if (!HEADER_SAFE_TOKEN_RE.test(s)) {
    warnField(field, '含非法字符（仅允许可见 ASCII，不能含空格或中文），已忽略');
    return '';
  }
  if (/^https?:\/\//i.test(s)) {
    warnField(field, '看起来是 URL 而不是 API Key，已忽略');
    return '';
  }
  return s;
}

function asString(v: unknown, def: string, field: string, opts: { trim?: boolean; max?: number } = {}): string {
  if (v === undefined || v === null) return def;
  if (typeof v !== 'string') {
    warnField(field, `类型非法，回退默认值`);
    return def;
  }
  const s = opts.trim === false ? v : v.trim();
  if (opts.max && s.length > opts.max) {
    warnField(field, `超过长度上限，回退默认值`);
    return def;
  }
  return s;
}

function asInt(v: unknown, def: number, min: number, max: number, field: string): number {
  if (v === undefined || v === null) return def;
  if (typeof v !== 'number' || !Number.isFinite(v) || !Number.isInteger(v)) {
    warnField(field, `不是整数，回退默认 ${def}`);
    return def;
  }
  const clamped = Math.min(Math.max(v, min), max);
  if (clamped !== v) warnField(field, `超出范围，已收敛为 ${clamped}（${min}~${max}）`);
  return clamped;
}

function asBool(v: unknown, def: boolean, field: string): boolean {
  if (v === undefined || v === null) return def;
  if (typeof v !== 'boolean') {
    warnField(field, `不是布尔值，回退默认 ${def}`);
    return def;
  }
  return v;
}

function asEnum<T extends string>(v: unknown, allowed: readonly T[], def: T, field: string): T {
  if (v === undefined || v === null) return def;
  if (typeof v === 'string' && (allowed as readonly string[]).includes(v)) return v as T;
  warnField(field, `取值非法（可选 ${allowed.join(' / ')}），回退 ${def}`);
  return def;
}

function asStringList(v: unknown, def: string[], field: string, opts: { max?: number } = {}): string[] {
  if (v === undefined || v === null) return def;
  if (!Array.isArray(v)) {
    warnField(field, `不是字符串数组，回退默认值`);
    return def;
  }
  const out: string[] = [];
  for (const item of v) {
    if (typeof item === 'string') {
      const s = item.trim();
      if (s && (!opts.max || s.length <= opts.max)) out.push(s);
    } else if (item !== null && item !== undefined) {
      warnField(field, `数组项不是字符串，已忽略`);
    }
  }
  return out;
}

function normalizeOriginList(v: unknown, field: string): string[] {
  const list = asStringList(v, [], field, { max: 256 });
  const out: string[] = [];
  for (const item of list) {
    const s = item.replace(/\/+$/, '').toLowerCase();
    try {
      const u = new URL(s);
      if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('bad protocol');
      out.push(s);
    } catch {
      warnField(field, `忽略非法 origin：${item}`);
    }
  }
  return [...new Set(out)];
}

/** 邮箱格式校验（与前端 Gmail 表单、API strict schema 保持同一规则；拒绝尖括号/引号/空白/控制字符） */
export const EMAIL_ADDRESS_RE = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/;
/** Google 应用专用密码：忽略展示空格后为 16 位字母或数字 */
export const GMAIL_APP_PASSWORD_RE = /^[A-Za-z0-9]{16}$/;

/** 归一 Google 应用专用密码：去掉复制时带上的空格；空串表示未设置 */
export function normalizeGmailAppPassword(v: unknown): string {
  if (typeof v !== 'string') return '';
  return v.replace(/\s+/g, '');
}

function asEmailAddress(v: unknown, def: string, field: string): string {
  const s = asString(v, def, field, { max: 254 });
  if (s === '') return '';
  if (!EMAIL_ADDRESS_RE.test(s)) {
    warnField(field, '邮箱格式非法，回退为空');
    return '';
  }
  return s;
}

function asGmailAppPassword(v: unknown, def: string, field: string): string {
  if (v === undefined || v === null) return def;
  if (typeof v !== 'string') {
    warnField(field, '类型非法，回退默认值');
    return def;
  }
  const s = normalizeGmailAppPassword(v);
  if (!s) return '';
  if (!GMAIL_APP_PASSWORD_RE.test(s)) {
    warnField(field, '应为 16 位字母数字的 Google 应用专用密码，已忽略');
    return '';
  }
  return s;
}

function asClockTime(v: unknown, def: string, field: string): string {
  const s = asString(v, def, field);
  if (s === '') return '';
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(s)) {
    warnField(field, `格式非法（应为 HH:mm 或留空），回退默认 "${def}"`);
    return def;
  }
  return s;
}

export function normalizeBasePath(raw: unknown): string {
  let s = String(raw ?? '').trim();
  if (!s) s = '/';
  if (!s.startsWith('/')) s = '/' + s;
  if (s.length > 1 && s.endsWith('/')) s = s.replace(/\/+$/, '') || '/';
  return s;
}

/** 将任意输入规范化为完整 RawConfig（缺失补默认，非法 warn 回落） */
export function normalizeRawConfig(input: unknown): RawConfig {
  const def = defaultRawConfig();
  if (!isPlainObject(input)) {
    if (input !== null && input !== undefined) console.warn('[warn] 配置根节点不是映射，使用全部默认值');
    return def;
  }
  warnUnknown(input, ['system', 'apps'], '');
  const incomingVersion =
    isPlainObject(input.system) &&
    typeof input.system.schemaVersion === 'number' &&
    Number.isInteger(input.system.schemaVersion)
      ? input.system.schemaVersion
      : 1;

  // system
  if (isPlainObject(input.system)) {
    warnUnknown(input.system, ['schemaVersion', 'server', 'auth'], 'system.');
    if (isPlainObject(input.system.server)) {
      const s = input.system.server;
      warnUnknown(s, ['port', 'host', 'basePath'], 'system.server.');
      def.system.server.port = asInt(s.port, def.system.server.port, 1, 65535, 'system.server.port');
      def.system.server.host = asString(s.host, def.system.server.host, 'system.server.host') || def.system.server.host;
      def.system.server.basePath = normalizeBasePath(
        asString(s.basePath, def.system.server.basePath, 'system.server.basePath')
      );
    } else if (input.system.server !== undefined) {
      console.warn('[warn] 配置 system.server 不是映射，使用默认值');
    }
    if (isPlainObject(input.system.auth)) {
      const a = input.system.auth;
      warnUnknown(
        a,
        ['password', 'username', 'jwtSecret', 'jwtExpiresIn', 'rememberExpiresIn', 'cookieSecure', 'publicOrigin'],
        'system.auth.'
      );
      def.system.auth.password = asString(a.password, '', 'system.auth.password', { trim: false });
      def.system.auth.username = asString(a.username, '', 'system.auth.username');
      def.system.auth.jwtSecret = asString(a.jwtSecret, '', 'system.auth.jwtSecret', { trim: false });
      def.system.auth.jwtExpiresIn = asInt(a.jwtExpiresIn, 86400, 300, 2592000, 'system.auth.jwtExpiresIn');
      def.system.auth.rememberExpiresIn = asInt(
        a.rememberExpiresIn, 604800, 300, 2592000, 'system.auth.rememberExpiresIn'
      );
      def.system.auth.cookieSecure = asEnum(a.cookieSecure, ['auto', 'always', 'never'], 'auto', 'system.auth.cookieSecure');
      def.system.auth.publicOrigin = normalizeOriginList(a.publicOrigin, 'system.auth.publicOrigin');
    } else if (input.system.auth !== undefined) {
      console.warn('[warn] 配置 system.auth 不是映射，使用默认值');
    }
  } else if (input.system !== undefined) {
    console.warn('[warn] 配置 system 不是映射，使用默认值');
  }

  // apps
  if (isPlainObject(input.apps)) {
    warnUnknown(
      input.apps,
      ['monitor', 'files', 'editor', 'converter', 'camera', 'printer', 'ledger', 'terminal', 'shortcuts', 'schedule', 'certs', 'chat', 'notifications'],
      'apps.'
    );
    const apps = input.apps;
    if (isPlainObject(apps.monitor)) {
      const m = apps.monitor;
      warnUnknown(m, ['diskMounts', 'collectIntervalMs', 'dockerIntervalMs', 'processIntervalMs', 'processTopN'], 'apps.monitor.');
      const d = def.apps.monitor;
      d.diskMounts = asStringList(m.diskMounts, d.diskMounts, 'apps.monitor.diskMounts', { max: 1024 });
      d.collectIntervalMs = asInt(m.collectIntervalMs, d.collectIntervalMs, 500, 3600000, 'apps.monitor.collectIntervalMs');
      d.dockerIntervalMs = asInt(m.dockerIntervalMs, d.dockerIntervalMs, 2000, 3600000, 'apps.monitor.dockerIntervalMs');
      d.processIntervalMs = asInt(m.processIntervalMs, d.processIntervalMs, 3000, 3600000, 'apps.monitor.processIntervalMs');
      d.processTopN = asInt(m.processTopN, d.processTopN, 1, 1000, 'apps.monitor.processTopN');
    }
    if (isPlainObject(apps.files)) {
      const f = apps.files;
      warnUnknown(f, ['fsRoots', 'archive'], 'apps.files.');
      const d = def.apps.files;
      d.fsRoots = asStringList(f.fsRoots, d.fsRoots, 'apps.files.fsRoots', { max: 1024 });
      if (isPlainObject(f.archive)) {
        const a = f.archive;
        warnUnknown(a, ['tarPath', 'unzipPath', 'zipPath'], 'apps.files.archive.');
        d.archive.tarPath = asString(a.tarPath, '', 'apps.files.archive.tarPath', { max: 1024 });
        d.archive.unzipPath = asString(a.unzipPath, '', 'apps.files.archive.unzipPath', { max: 1024 });
        d.archive.zipPath = asString(a.zipPath, '', 'apps.files.archive.zipPath', { max: 1024 });
      }
    }
    if (isPlainObject(apps.editor)) {
      const e = apps.editor;
      warnUnknown(e, ['drafts', 'export'], 'apps.editor.');
      const d = def.apps.editor;
      if (isPlainObject(e.drafts)) {
        const dr = e.drafts;
        warnUnknown(dr, ['dir', 'maxEntries', 'retentionDays'], 'apps.editor.drafts.');
        d.drafts.dir = asString(dr.dir, '', 'apps.editor.drafts.dir', { max: 1024 });
        d.drafts.maxEntries = asInt(dr.maxEntries, 50, 1, 500, 'apps.editor.drafts.maxEntries');
        d.drafts.retentionDays = asInt(dr.retentionDays, 30, 1, 3650, 'apps.editor.drafts.retentionDays');
      }
      if (isPlainObject(e.export)) {
        const ex = e.export;
        warnUnknown(ex, ['pandocPath', 'timeoutMs'], 'apps.editor.export.');
        d.export.pandocPath = asString(ex.pandocPath, '', 'apps.editor.export.pandocPath', { max: 1024 });
        d.export.timeoutMs = asInt(ex.timeoutMs, 120000, 5000, 600000, 'apps.editor.export.timeoutMs');
      }
    }
    if (isPlainObject(apps.converter)) {
      const c = apps.converter;
      warnUnknown(c, ['bin', 'timeoutMs'], 'apps.converter.');
      const d = def.apps.converter;
      d.bin = asString(c.bin, d.bin, 'apps.converter.bin', { max: 1024 });
      d.timeoutMs = asInt(c.timeoutMs, d.timeoutMs, 1000, 600000, 'apps.converter.timeoutMs');
    }
    if (isPlainObject(apps.camera)) {
      const c = apps.camera;
      warnUnknown(
        c,
        ['enabled', 'device', 'width', 'height', 'fps', 'quality', 'highQualityPhoto', 'photoWidth', 'photoHeight',
          'recordAudio', 'audioDevice', 'recordMaxSeconds', 'streamIdleMs', 'photoDir', 'videoDir', 'ffmpegPath'],
        'apps.camera.'
      );
      const d = def.apps.camera;
      d.enabled = asBool(c.enabled, d.enabled, 'apps.camera.enabled');
      d.device = asString(c.device, d.device, 'apps.camera.device', { max: 512 });
      d.width = asInt(c.width, d.width, 160, 4096, 'apps.camera.width');
      d.height = asInt(c.height, d.height, 160, 4096, 'apps.camera.height');
      d.fps = asInt(c.fps, d.fps, 1, 30, 'apps.camera.fps');
      d.quality = asInt(c.quality, d.quality, 2, 31, 'apps.camera.quality');
      d.highQualityPhoto = asBool(c.highQualityPhoto, d.highQualityPhoto, 'apps.camera.highQualityPhoto');
      d.photoWidth = asInt(c.photoWidth, d.photoWidth, 160, 4096, 'apps.camera.photoWidth');
      d.photoHeight = asInt(c.photoHeight, d.photoHeight, 160, 4096, 'apps.camera.photoHeight');
      d.recordAudio = asBool(c.recordAudio, d.recordAudio, 'apps.camera.recordAudio');
      d.audioDevice = asString(c.audioDevice, d.audioDevice, 'apps.camera.audioDevice', { max: 256 });
      d.recordMaxSeconds = asInt(c.recordMaxSeconds, d.recordMaxSeconds, 5, 3600, 'apps.camera.recordMaxSeconds');
      d.streamIdleMs = asInt(c.streamIdleMs, d.streamIdleMs, 1000, 300000, 'apps.camera.streamIdleMs');
      d.photoDir = asString(c.photoDir, d.photoDir, 'apps.camera.photoDir', { max: 1024 });
      d.videoDir = asString(c.videoDir, d.videoDir, 'apps.camera.videoDir', { max: 1024 });
      d.ffmpegPath = asString(c.ffmpegPath, d.ffmpegPath, 'apps.camera.ffmpegPath', { max: 1024 });
    }
    if (isPlainObject(apps.printer)) {
      const p = apps.printer;
      warnUnknown(
        p,
        ['enabled', 'intervalMs', 'historyLimit', 'historyIntervalMs', 'cupsUrl', 'cupsUser', 'cupsPassword', 'printers', 'cupsTimeoutMs', 'cupsInsecureTls'],
        'apps.printer.'
      );
      const d = def.apps.printer;
      d.enabled = asBool(p.enabled, d.enabled, 'apps.printer.enabled');
      d.intervalMs = asInt(p.intervalMs, d.intervalMs, 5000, 3600000, 'apps.printer.intervalMs');
      d.historyLimit = asInt(p.historyLimit, d.historyLimit, 1, 500, 'apps.printer.historyLimit');
      d.historyIntervalMs = asInt(p.historyIntervalMs, d.historyIntervalMs, 15000, 3600000, 'apps.printer.historyIntervalMs');
      d.cupsUrl = asString(p.cupsUrl, d.cupsUrl, 'apps.printer.cupsUrl', { max: 1024 });
      d.cupsUser = asString(p.cupsUser, d.cupsUser, 'apps.printer.cupsUser', { max: 256 });
      d.cupsPassword = asString(p.cupsPassword, '', 'apps.printer.cupsPassword', { trim: false, max: 1024 });
      // printers: null/缺省 = 管理 CUPS 全部打印机（兼容旧配置）；数组（可为空）= 仅管理列出的打印机
      if (p.printers === undefined || p.printers === null) {
        d.printers = null;
      } else if (Array.isArray(p.printers)) {
        d.printers = [...new Set(asStringList(p.printers, [], 'apps.printer.printers', { max: 256 }))];
      } else {
        warnField('apps.printer.printers', '不是字符串数组，回退为管理全部打印机');
        d.printers = null;
      }
      d.cupsTimeoutMs = asInt(p.cupsTimeoutMs, d.cupsTimeoutMs, 1000, 120000, 'apps.printer.cupsTimeoutMs');
      d.cupsInsecureTls = asBool(p.cupsInsecureTls, d.cupsInsecureTls, 'apps.printer.cupsInsecureTls');
    }
    if (isPlainObject(apps.ledger)) {
      const l = apps.ledger;
      warnUnknown(
        l,
        ['enabled', 'dbPath', 'maxImportBytes', 'busyTimeoutMs', 'backupDir', 'backupKeep', 'maxBackupBytes', 'autoBackupOnImport'],
        'apps.ledger.'
      );
      const d = def.apps.ledger;
      d.enabled = asBool(l.enabled, d.enabled, 'apps.ledger.enabled');
      d.dbPath = asString(l.dbPath, '', 'apps.ledger.dbPath', { max: 1024 });
      d.maxImportBytes = asInt(l.maxImportBytes, d.maxImportBytes, 1024, 1073741824, 'apps.ledger.maxImportBytes');
      d.busyTimeoutMs = asInt(l.busyTimeoutMs, d.busyTimeoutMs, 100, 600000, 'apps.ledger.busyTimeoutMs');
      d.backupDir = asString(l.backupDir, '', 'apps.ledger.backupDir', { max: 1024 });
      d.backupKeep = asInt(l.backupKeep, d.backupKeep, 1, 200, 'apps.ledger.backupKeep');
      d.maxBackupBytes = asInt(l.maxBackupBytes, d.maxBackupBytes, 1024, 1073741824, 'apps.ledger.maxBackupBytes');
      d.autoBackupOnImport = asBool(l.autoBackupOnImport, d.autoBackupOnImport, 'apps.ledger.autoBackupOnImport');
    }
    if (isPlainObject(apps.terminal)) {
      const t = apps.terminal;
      warnUnknown(
        t,
        ['enabled', 'backend', 'ttydPath', 'ttydPort', 'ttydArgs', 'cwd', 'wsl', 'heartbeatEnabled', 'heartbeatIntervalMs'],
        'apps.terminal.'
      );
      const d = def.apps.terminal;
      d.enabled = asBool(t.enabled, d.enabled, 'apps.terminal.enabled');
      d.backend = asEnum(t.backend, ['auto', 'ttyd', 'native'], 'auto', 'apps.terminal.backend');
      d.ttydPath = asString(t.ttydPath, d.ttydPath, 'apps.terminal.ttydPath', { max: 1024 }) || d.ttydPath;
      d.ttydPort = asInt(t.ttydPort, d.ttydPort, 1, 65535, 'apps.terminal.ttydPort');
      d.ttydArgs = asStringList(t.ttydArgs, [], 'apps.terminal.ttydArgs', { max: 256 });
      d.cwd = asString(t.cwd, '', 'apps.terminal.cwd', { max: 1024 });
      d.wsl = asBool(t.wsl, d.wsl, 'apps.terminal.wsl');
      d.heartbeatEnabled = asBool(t.heartbeatEnabled, d.heartbeatEnabled, 'apps.terminal.heartbeatEnabled');
      d.heartbeatIntervalMs = asInt(
        t.heartbeatIntervalMs, d.heartbeatIntervalMs, 5000, 600000, 'apps.terminal.heartbeatIntervalMs'
      );
    }
    if (isPlainObject(apps.shortcuts)) {
      const s = apps.shortcuts;
      warnUnknown(
        s,
        ['dir', 'roots', 'historyLimit', 'logMaxBytes', 'maxActive', 'stopGraceMs', 'gitSafeDirectory'],
        'apps.shortcuts.'
      );
      const d = def.apps.shortcuts;
      d.dir = asString(s.dir, '', 'apps.shortcuts.dir', { max: 1024 });
      d.roots = asStringList(s.roots, [], 'apps.shortcuts.roots', { max: 1024 });
      d.historyLimit = asInt(s.historyLimit, d.historyLimit, 1, 100, 'apps.shortcuts.historyLimit');
      d.logMaxBytes = asInt(s.logMaxBytes, d.logMaxBytes, 65536, 16777216, 'apps.shortcuts.logMaxBytes');
      d.maxActive = asInt(s.maxActive, d.maxActive, 1, 32, 'apps.shortcuts.maxActive');
      d.stopGraceMs = asInt(s.stopGraceMs, d.stopGraceMs, 0, 10000, 'apps.shortcuts.stopGraceMs');
      d.gitSafeDirectory = asString(s.gitSafeDirectory, '*', 'apps.shortcuts.gitSafeDirectory', { trim: false, max: 1024 });
    }
    if (isPlainObject(apps.schedule)) {
      const s = apps.schedule;
      warnUnknown(s, ['enabled', 'crontabPath'], 'apps.schedule.');
      const d = def.apps.schedule;
      d.enabled = asBool(s.enabled, d.enabled, 'apps.schedule.enabled');
      d.crontabPath = asString(s.crontabPath, d.crontabPath, 'apps.schedule.crontabPath', { max: 1024 }) || d.crontabPath;
    }
    if (isPlainObject(apps.certs)) {
      const c = apps.certs;
      warnUnknown(
        c,
        ['enabled', 'acmeHome', 'workspaceDir', 'domains', 'warnDays', 'criticalDays', 'intervalMs', 'probeTimeoutMs', 'historyLimit', 'renewTimeoutMs', 'npm'],
        'apps.certs.'
      );
      const d = def.apps.certs;
      d.enabled = asBool(c.enabled, d.enabled, 'apps.certs.enabled');
      d.acmeHome = asString(c.acmeHome, d.acmeHome, 'apps.certs.acmeHome', { max: 1024 });
      d.workspaceDir = asString(c.workspaceDir, d.workspaceDir, 'apps.certs.workspaceDir', { max: 1024 });
      d.domains = asStringList(c.domains, d.domains, 'apps.certs.domains', { max: 64 });
      // 逐项校验 "domain" 或 "domain:port" 格式，非法项剔除（探活目标必须是可解析的主机:端口）
      const validDomains: string[] = [];
      for (const item of d.domains) {
        const m = /^([A-Za-z0-9._-]+)(?::(\d{1,5}))?$/.exec(item.trim());
        const port = m && m[2] ? Number(m[2]) : 0;
        if (!m || !m[1].includes('.') || (m[2] !== undefined && (port < 1 || port > 65535))) {
          warnField('apps.certs.domains', `忽略非法条目 "${item}"（应为 domain 或 domain:port）`);
          continue;
        }
        validDomains.push(item.trim());
      }
      d.domains = validDomains;
      d.warnDays = asInt(c.warnDays, d.warnDays, 1, 365, 'apps.certs.warnDays');
      d.criticalDays = asInt(c.criticalDays, d.criticalDays, 1, 365, 'apps.certs.criticalDays');
      // 临界阈值不得大于警告阈值，否则颜色阶梯失去意义
      if (d.criticalDays > d.warnDays) {
        warnField('apps.certs.criticalDays', '大于 warnDays，收敛为 warnDays');
        d.criticalDays = d.warnDays;
      }
      d.intervalMs = asInt(c.intervalMs, d.intervalMs, 30000, 3600000, 'apps.certs.intervalMs');
      d.probeTimeoutMs = asInt(c.probeTimeoutMs, d.probeTimeoutMs, 1000, 30000, 'apps.certs.probeTimeoutMs');
      d.historyLimit = asInt(c.historyLimit, d.historyLimit, 50, 2000, 'apps.certs.historyLimit');
      d.renewTimeoutMs = asInt(c.renewTimeoutMs, d.renewTimeoutMs, 60000, 1800000, 'apps.certs.renewTimeoutMs');
      if (isPlainObject(c.npm)) {
        const n = c.npm;
        warnUnknown(n, ['enabled', 'url', 'user', 'password', 'timeoutMs'], 'apps.certs.npm.');
        d.npm.enabled = asBool(n.enabled, d.npm.enabled, 'apps.certs.npm.enabled');
        d.npm.url = asString(n.url, d.npm.url, 'apps.certs.npm.url', { max: 1024 });
        d.npm.user = asString(n.user, d.npm.user, 'apps.certs.npm.user', { max: 256 });
        d.npm.password = asString(n.password, d.npm.password, 'apps.certs.npm.password', { trim: false, max: 1024 });
        d.npm.timeoutMs = asInt(n.timeoutMs, d.npm.timeoutMs, 1000, 60000, 'apps.certs.npm.timeoutMs');
      }
    }
    if (isPlainObject(apps.chat)) {
      const c = apps.chat;
      // 旧版 usage（已移除的用量 Dashboard）留在允许键里静默忽略，不读入归一结果，落盘时自然清除
      warnUnknown(c, ['hermes', 'usage'], 'apps.chat.');
      const d = def.apps.chat;
      if (isPlainObject(c.hermes)) {
        const h = c.hermes;
        warnUnknown(
          h,
          ['enabled', 'baseUrl', 'apiKey', 'apiServerKey', 'model', 'timeoutMs', 'skillsSnapshot'],
          'apps.chat.hermes.'
        );
        d.hermes.enabled = asBool(h.enabled, d.hermes.enabled, 'apps.chat.hermes.enabled');
        d.hermes.baseUrl = asString(h.baseUrl, d.hermes.baseUrl, 'apps.chat.hermes.baseUrl', { max: 1024 }) || d.hermes.baseUrl;
        d.hermes.apiKey = asHeaderToken(h.apiKey, 'apps.chat.hermes.apiKey');
        d.hermes.apiServerKey = asHeaderToken(h.apiServerKey, 'apps.chat.hermes.apiServerKey');
        d.hermes.model = asString(h.model, d.hermes.model, 'apps.chat.hermes.model', { max: 128 }) || d.hermes.model;
        d.hermes.timeoutMs = asInt(h.timeoutMs, d.hermes.timeoutMs, 1000, 3600000, 'apps.chat.hermes.timeoutMs');
        d.hermes.skillsSnapshot = asString(
          h.skillsSnapshot, d.hermes.skillsSnapshot, 'apps.chat.hermes.skillsSnapshot', { max: 1024 }
        );
      }
    }
    if (isPlainObject(apps.notifications)) {
      const n = apps.notifications;
      warnUnknown(
        n,
        ['enabled', 'sound', 'toastEnabled', 'toastDurationMs', 'dndEnabled', 'dndStart', 'dndEnd', 'missedGraceMinutes', 'retentionDays', 'historyLimit', 'gmail', 'sources'],
        'apps.notifications.'
      );
      const d = def.apps.notifications;
      d.enabled = asBool(n.enabled, d.enabled, 'apps.notifications.enabled');
      d.sound = asBool(n.sound, d.sound, 'apps.notifications.sound');
      d.toastEnabled = asBool(n.toastEnabled, d.toastEnabled, 'apps.notifications.toastEnabled');
      d.toastDurationMs = asInt(n.toastDurationMs, d.toastDurationMs, 3000, 60000, 'apps.notifications.toastDurationMs');
      d.dndEnabled = asBool(n.dndEnabled, d.dndEnabled, 'apps.notifications.dndEnabled');
      d.dndStart = asClockTime(n.dndStart, d.dndStart, 'apps.notifications.dndStart');
      d.dndEnd = asClockTime(n.dndEnd, d.dndEnd, 'apps.notifications.dndEnd');
      d.missedGraceMinutes = asInt(n.missedGraceMinutes, d.missedGraceMinutes, 0, 1440, 'apps.notifications.missedGraceMinutes');
      d.retentionDays = asInt(n.retentionDays, d.retentionDays, 1, 365, 'apps.notifications.retentionDays');
      d.historyLimit = asInt(n.historyLimit, d.historyLimit, 50, 2000, 'apps.notifications.historyLimit');
      if (isPlainObject(n.gmail)) {
        const g = n.gmail;
        warnUnknown(g, ['enabled', 'address', 'appPassword', 'to', 'minLevel', 'sources'], 'apps.notifications.gmail.');
        const dg = d.gmail;
        dg.enabled = asBool(g.enabled, dg.enabled, 'apps.notifications.gmail.enabled');
        dg.address = asEmailAddress(g.address, dg.address, 'apps.notifications.gmail.address');
        dg.appPassword = asGmailAppPassword(g.appPassword, dg.appPassword, 'apps.notifications.gmail.appPassword');
        dg.to = asEmailAddress(g.to, dg.to, 'apps.notifications.gmail.to');
        dg.minLevel = asEnum(g.minLevel, GMAIL_MIN_LEVELS, dg.minLevel, 'apps.notifications.gmail.minLevel');
        if (isPlainObject(g.sources)) {
          const gs = g.sources;
          warnUnknown(gs, ['monitor', 'certs', 'reminders', 'schedule', 'shortcuts'], 'apps.notifications.gmail.sources.');
          const dgs = dg.sources;
          dgs.monitor = asBool(gs.monitor, dgs.monitor, 'apps.notifications.gmail.sources.monitor');
          dgs.certs = asBool(gs.certs, dgs.certs, 'apps.notifications.gmail.sources.certs');
          dgs.reminders = asBool(gs.reminders, dgs.reminders, 'apps.notifications.gmail.sources.reminders');
          dgs.schedule = asBool(gs.schedule, dgs.schedule, 'apps.notifications.gmail.sources.schedule');
          dgs.shortcuts = asBool(gs.shortcuts, dgs.shortcuts, 'apps.notifications.gmail.sources.shortcuts');
        }
      }
      if (isPlainObject(n.sources)) {
        const src = n.sources;
        warnUnknown(src, ['monitor', 'certs', 'reminders', 'schedule', 'shortcuts'], 'apps.notifications.sources.');
        if (isPlainObject(src.monitor)) {
          const m = src.monitor;
          warnUnknown(m, ['enabled', 'cpuPct', 'memPct', 'diskPct', 'consecutiveSamples', 'cooldownMinutes', 'recovery'], 'apps.notifications.sources.monitor.');
          const dm = d.sources.monitor;
          dm.enabled = asBool(m.enabled, dm.enabled, 'apps.notifications.sources.monitor.enabled');
          dm.cpuPct = asInt(m.cpuPct, dm.cpuPct, 50, 100, 'apps.notifications.sources.monitor.cpuPct');
          dm.memPct = asInt(m.memPct, dm.memPct, 50, 100, 'apps.notifications.sources.monitor.memPct');
          dm.diskPct = asInt(m.diskPct, dm.diskPct, 50, 100, 'apps.notifications.sources.monitor.diskPct');
          dm.consecutiveSamples = asInt(m.consecutiveSamples, dm.consecutiveSamples, 1, 60, 'apps.notifications.sources.monitor.consecutiveSamples');
          dm.cooldownMinutes = asInt(m.cooldownMinutes, dm.cooldownMinutes, 1, 1440, 'apps.notifications.sources.monitor.cooldownMinutes');
          dm.recovery = asBool(m.recovery, dm.recovery, 'apps.notifications.sources.monitor.recovery');
        }
        if (isPlainObject(src.certs)) {
          const c = src.certs;
          warnUnknown(c, ['enabled', 'cooldownMinutes', 'recovery'], 'apps.notifications.sources.certs.');
          const dc = d.sources.certs;
          dc.enabled = asBool(c.enabled, dc.enabled, 'apps.notifications.sources.certs.enabled');
          dc.cooldownMinutes = asInt(c.cooldownMinutes, dc.cooldownMinutes, 1, 1440, 'apps.notifications.sources.certs.cooldownMinutes');
          dc.recovery = asBool(c.recovery, dc.recovery, 'apps.notifications.sources.certs.recovery');
        }
        if (isPlainObject(src.reminders)) {
          warnUnknown(src.reminders, ['enabled'], 'apps.notifications.sources.reminders.');
          d.sources.reminders.enabled = asBool(src.reminders.enabled, d.sources.reminders.enabled, 'apps.notifications.sources.reminders.enabled');
        }
        if (isPlainObject(src.schedule)) {
          warnUnknown(src.schedule, ['enabled'], 'apps.notifications.sources.schedule.');
          d.sources.schedule.enabled = asBool(src.schedule.enabled, d.sources.schedule.enabled, 'apps.notifications.sources.schedule.enabled');
        }
        if (isPlainObject(src.shortcuts)) {
          warnUnknown(src.shortcuts, ['enabled'], 'apps.notifications.sources.shortcuts.');
          d.sources.shortcuts.enabled = asBool(src.shortcuts.enabled, d.sources.shortcuts.enabled, 'apps.notifications.sources.shortcuts.enabled');
        }
      }
    }
  } else if (input.apps !== undefined) {
    console.warn('[warn] 配置 apps 不是映射，使用默认值');
  }

  // v1 -> v2 迁移：旧版 Setup 自动写入 terminal.enabled=false，统一迁移为默认开启；
  // 已升级配置（schemaVersion=2）保留用户显式设置。
  if (incomingVersion < CURRENT_SCHEMA_VERSION) {
    if (!def.apps.terminal.enabled) {
      console.warn('[warn] 配置迁移：Terminal 默认开启已启用（system.schemaVersion -> 2）');
    }
    def.apps.terminal.enabled = true;
  }
  def.system.schemaVersion = CURRENT_SCHEMA_VERSION;

  return def;
}

/* ---------- 读取磁盘配置 / Setup Mode 状态 ---------- */

interface LoadedConfig {
  raw: RawConfig;
  exists: boolean;
}

function readConfigFromDisk(): LoadedConfig {
  let text: string;
  try {
    text = fs.readFileSync(CONFIG_FILE, 'utf8');
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (code !== 'ENOENT') {
      console.error(`[fatal] 读取配置失败 ${CONFIG_FILE}：${(e as Error).message}`);
      process.exit(1);
    }
    return { raw: defaultRawConfig(), exists: false };
  }
  let parsed: unknown;
  try {
    parsed = parseYaml(text);
  } catch (e) {
    console.error(`[fatal] 配置解析失败 ${CONFIG_FILE}：${(e as Error).message}`);
    process.exit(1);
  }
  const raw = normalizeRawConfig(parsed);
  if (!raw.system.auth.password) {
    console.error(`[fatal] 未配置访问密码：请在 ${CONFIG_FILE} 的 system.auth.password 中设置`);
    process.exit(1);
  }
  if (Buffer.byteLength(raw.system.auth.jwtSecret, 'utf8') < 32) {
    console.error(
      `[fatal] JWT 签名密钥未配置或过短：请在 ${CONFIG_FILE} 的 system.auth.jwtSecret 中` +
        '设置至少 32 字节的随机串（生成：node scripts/rotate-jwt-secret.mjs）'
    );
    process.exit(1);
  }
  return { raw, exists: true };
}

const loaded: LoadedConfig = readConfigFromDisk();

/* 启动期监听参数：环境变量 / 项目根 .env 优先，缺省回退 config.yaml system.server（兼容）与默认值。
   .env 仅用于 HOST / PORT / BASE_PATH，不再承载任何业务配置。 */
const ENV_FILE: string = process.env.WATCHDOG_ENV_FILE
  ? path.resolve(process.env.WATCHDOG_ENV_FILE)
  : path.join(ROOT_DIR, '.env');
const dotEnvVars: Record<string, string> = loadDotEnvFile(ENV_FILE);
const extraEnvKeys = Object.keys(dotEnvVars).filter(
  (k) => !(LISTENER_ENV_KEYS as readonly string[]).includes(k)
);
if (extraEnvKeys.length > 0) {
  console.warn(
    `[warn] ${ENV_FILE} 仅读取 HOST / PORT / BASE_PATH；忽略其余键 ${extraEnvKeys.join(', ')}（业务配置请使用 ${CONFIG_FILE}）`
  );
}
const bootListener: ListenerSettings = resolveListenerSettings({
  config: loaded.raw.system.server,
  envFile: dotEnvVars,
  env: process.env,
});
loaded.raw.system.server = {
  host: bootListener.host,
  port: bootListener.port,
  basePath: bootListener.basePath,
};

let currentRaw: RawConfig = loaded.raw;
let setupMode: boolean = !loaded.exists;
let setupInProgress: boolean = false;

/* ---------- 运行时形态 cfg（兼容既有模块字段名） ---------- */

/** 通用根目录白名单：显式配置优先，空列表回退平台默认根（Windows 项目盘符 + C 盘 / 其它 /） */
function computeAllowedRoots(rawRoots: string[]): string[] {
  const list = (rawRoots.length
    ? rawRoots
    : process.platform === 'win32'
      ? [process.cwd().slice(0, 3), 'C:\\']
      : ['/']
  )
    .map((s) => expandHome(String(s).trim()))
    .filter(Boolean)
    .map((r) => path.resolve(r));
  const out: string[] = [];
  const seen = new Set<string>();
  for (const r of list) {
    const key = process.platform === 'win32' ? r.toLowerCase() : r;
    if (!seen.has(key)) {
      seen.add(key);
      out.push(r);
    }
  }
  return out;
}

/** 解析 "domain" 或 "domain:port"（默认 443）；normalize 已保证格式合法，此处静默解析 */
function parseDomainSpec(item: string): CertsDomainSpec {
  const m = /^([A-Za-z0-9._-]+)(?::(\d{1,5}))?$/.exec(item.trim());
  if (!m) return { domain: item.trim(), port: 443 };
  return { domain: m[1], port: m[2] ? Number(m[2]) : 443 };
}

function buildCfg(raw: RawConfig): AppConfig {
  const platformDisk = process.platform === 'win32' ? [process.cwd().slice(0, 3)] : ['/'];
  const ttydArgs = raw.apps.terminal.ttydArgs.length ? raw.apps.terminal.ttydArgs : DEFAULT_TTYD_ARGS;
  return {
    port: raw.system.server.port,
    host: raw.system.server.host,
    password: raw.system.auth.password,
    username: raw.system.auth.username,
    basePath: normalizeBasePath(raw.system.server.basePath),
    diskMounts: raw.apps.monitor.diskMounts.length ? raw.apps.monitor.diskMounts : platformDisk,
    collectInterval: raw.apps.monitor.collectIntervalMs,
    dockerInterval: raw.apps.monitor.dockerIntervalMs,
    processInterval: raw.apps.monitor.processIntervalMs,
    processTopN: raw.apps.monitor.processTopN,
    terminal: {
      enabled: raw.apps.terminal.enabled,
      backend: raw.apps.terminal.backend,
      ttydPath: raw.apps.terminal.ttydPath,
      ttydPort: raw.apps.terminal.ttydPort,
      ttydArgs,
      cwd: raw.apps.terminal.cwd,
      wsl: raw.apps.terminal.wsl,
      heartbeatEnabled: raw.apps.terminal.heartbeatEnabled,
      heartbeatIntervalMs: raw.apps.terminal.heartbeatIntervalMs,
    },
    drafts: {
      dir: raw.apps.editor.drafts.dir,
      maxEntries: raw.apps.editor.drafts.maxEntries,
      retentionDays: raw.apps.editor.drafts.retentionDays,
    },
    editorExport: { ...raw.apps.editor.export },
    archive: { ...raw.apps.files.archive },
    converter: { ...raw.apps.converter },
    camera: { ...raw.apps.camera },
    printer: {
      enabled: raw.apps.printer.enabled,
      interval: raw.apps.printer.intervalMs,
      historyLimit: raw.apps.printer.historyLimit,
      historyInterval: raw.apps.printer.historyIntervalMs,
      cupsUrl: raw.apps.printer.cupsUrl,
      cupsUser: raw.apps.printer.cupsUser,
      cupsPassword: raw.apps.printer.cupsPassword,
      printers: raw.apps.printer.printers === null ? null : [...raw.apps.printer.printers],
      cupsTimeoutMs: raw.apps.printer.cupsTimeoutMs,
      cupsInsecureTls: raw.apps.printer.cupsInsecureTls,
    },
    hermes: {
      enabled: raw.apps.chat.hermes.enabled,
      baseUrl: raw.apps.chat.hermes.baseUrl,
      apiKey: raw.apps.chat.hermes.apiKey,
      apiServerKey: raw.apps.chat.hermes.apiServerKey,
      model: raw.apps.chat.hermes.model,
      timeoutMs: raw.apps.chat.hermes.timeoutMs,
      skillsSnapshotPath: raw.apps.chat.hermes.skillsSnapshot,
    },
    ledger: {
      enabled: raw.apps.ledger.enabled,
      dbPath: raw.apps.ledger.dbPath,
      maxImportBytes: raw.apps.ledger.maxImportBytes,
      busyTimeoutMs: raw.apps.ledger.busyTimeoutMs,
      backupDir: raw.apps.ledger.backupDir,
      backupKeep: raw.apps.ledger.backupKeep,
      maxBackupBytes: raw.apps.ledger.maxBackupBytes,
      autoBackupOnImport: raw.apps.ledger.autoBackupOnImport,
    },
    shortcuts: {
      dir: raw.apps.shortcuts.dir,
      roots: [...raw.apps.shortcuts.roots],
      historyLimit: raw.apps.shortcuts.historyLimit,
      logMaxBytes: raw.apps.shortcuts.logMaxBytes,
      maxActive: raw.apps.shortcuts.maxActive,
      stopGraceMs: raw.apps.shortcuts.stopGraceMs,
      gitSafeDirectory: raw.apps.shortcuts.gitSafeDirectory,
    },
    schedule: {
      enabled: raw.apps.schedule.enabled,
      crontabPath: raw.apps.schedule.crontabPath,
    },
    certs: {
      enabled: raw.apps.certs.enabled,
      acmeHome: expandHome(raw.apps.certs.acmeHome),
      workspaceDir: expandHome(raw.apps.certs.workspaceDir),
      domains: raw.apps.certs.domains.map(parseDomainSpec),
      warnDays: raw.apps.certs.warnDays,
      criticalDays: raw.apps.certs.criticalDays,
      intervalMs: raw.apps.certs.intervalMs,
      probeTimeoutMs: raw.apps.certs.probeTimeoutMs,
      historyLimit: raw.apps.certs.historyLimit,
      renewTimeoutMs: raw.apps.certs.renewTimeoutMs,
      npm: { ...raw.apps.certs.npm },
    },
    notifications: {
      ...raw.apps.notifications,
      gmail: {
        ...raw.apps.notifications.gmail,
        sources: { ...raw.apps.notifications.gmail.sources },
      },
      sources: {
        monitor: { ...raw.apps.notifications.sources.monitor },
        certs: { ...raw.apps.notifications.sources.certs },
        reminders: { ...raw.apps.notifications.sources.reminders },
        schedule: { ...raw.apps.notifications.sources.schedule },
        shortcuts: { ...raw.apps.notifications.sources.shortcuts },
      },
    },
  };
}

const cfg: AppConfig = buildCfg(currentRaw);

/* 认证相关运行时值：引导完成且监听未变时可热更新，供 router/auth 通过 getter 读取。
   Setup Mode 下没有配置密钥，使用随机临时密钥，避免空密钥被伪造 token 命中。 */
let runtimeJwtSecret: string = setupMode
  ? crypto.randomBytes(32).toString('hex')
  : currentRaw.system.auth.jwtSecret;
let runtimeJwtExpires: number = currentRaw.system.auth.jwtExpiresIn;
let runtimeRememberExpires: number = currentRaw.system.auth.rememberExpiresIn;
let runtimeCookieSecureMode: CookieSecureMode = currentRaw.system.auth.cookieSecure;
let runtimeOriginAllowList: string[] = [...currentRaw.system.auth.publicOrigin];

function applyRawConfig(raw: RawConfig): void {
  Object.assign(cfg, buildCfg(raw));
  runtimeJwtSecret = raw.system.auth.jwtSecret || crypto.randomBytes(32).toString('hex');
  runtimeJwtExpires = raw.system.auth.jwtExpiresIn;
  runtimeRememberExpires = raw.system.auth.rememberExpiresIn;
  runtimeCookieSecureMode = raw.system.auth.cookieSecure;
  runtimeOriginAllowList = [...raw.system.auth.publicOrigin];
}

/* 监听参数与 basePath 为启动期常量：来自 HOST / PORT / BASE_PATH（环境变量或 .env），
   缺省回退 config.yaml。Setup 不修改它们，因此首次引导完成无需重启。 */
let BASE: string = normalizeBasePath(currentRaw.system.server.basePath);
cfg.basePath = BASE;

const COOKIE_NAME: string = 'sp_token';
const DEVICE_COOKIE_NAME: string = 'sp_did';

const DIST_DIR: string = path.join(ROOT_DIR, 'dist');
const PUBLIC_DIR: string = path.join(DIST_DIR, 'client');

const LEDGER_DIR: string = path.join(os.homedir(), '.watchdog-os', 'ledger');
const LEDGER_DB_PATH: string = path.resolve(
  expandHome(cfg.ledger.dbPath) || path.join(LEDGER_DIR, 'ledger.db')
);
const LEDGER_BACKUP_DIR: string = path.resolve(
  expandHome(cfg.ledger.backupDir) || path.join(os.homedir(), '.watchdog-os', 'ledger-backups')
);
const SHORTCUTS_DIR: string = path.resolve(
  expandHome(cfg.shortcuts.dir) || path.join(os.homedir(), '.watchdog-os', 'shortcuts')
);
const SHORTCUTS_ROOTS: string[] = computeAllowedRoots(cfg.shortcuts.roots);

/* ---------- 写入配置（原子 + 串行） ---------- */

const CONFIG_HEADER =
  '# WatchDog OS configuration\n' +
  '# Generated by Setup Assistant / app Settings. Manual edits require a restart.\n' +
  '# Keep this file private (0600); do not commit it.\n';

let writeChain: Promise<void> = Promise.resolve();

async function writeConfigFile(raw: RawConfig): Promise<void> {
  const text = CONFIG_HEADER + stringifyYaml(raw);
  await fsp.mkdir(CONFIG_DIR, { recursive: true, mode: 0o700 });
  await fsp.chmod(CONFIG_DIR, 0o700).catch(() => {});
  const tmp = `${CONFIG_FILE}.${process.pid}.${Date.now()}.tmp`;
  try {
    await fsp.writeFile(tmp, text, { encoding: 'utf8', mode: 0o600 });
    await fsp.chmod(tmp, 0o600).catch(() => {});
    try {
      await fsp.rename(tmp, CONFIG_FILE);
    } catch {
      // Windows 上目标被占用时 rename 可能失败：直接覆盖写并清理临时文件
      await fsp.writeFile(CONFIG_FILE, text, { encoding: 'utf8' });
      await fsp.unlink(tmp).catch(() => {});
    }
    await fsp.chmod(CONFIG_FILE, 0o600).catch(() => {});
  } catch (e) {
    await fsp.unlink(tmp).catch(() => {});
    throw e;
  }
}

function cloneRaw(raw: RawConfig): RawConfig {
  return JSON.parse(JSON.stringify(raw)) as RawConfig;
}

/** 读取当前完整配置的深拷贝（含敏感字段，仅服务端使用）。 */
export function getRawConfig(): RawConfig {
  return cloneRaw(currentRaw);
}

/** 写入并应用完整配置（应用配置 API 使用；system 由调用方保持不变）。 */
export function commitRawConfig(nextRaw: RawConfig): Promise<void> {
  const normalized = normalizeRawConfig(nextRaw);
  const run = writeChain.then(async () => {
    await writeConfigFile(normalized);
    currentRaw = normalized;
    applyRawConfig(normalized);
  });
  writeChain = run.catch(() => {});
  return run;
}

/* ---------- Setup Mode ---------- */

export function isSetupMode(): boolean {
  return setupMode;
}

/** 未初始化：登录与受保护 API 一律 503；引导完成后热切换，不再有 restartRequired。 */
export function isSetupBlocked(): boolean {
  return setupMode;
}

/** 当前进程生效的启动期监听参数及来源（供 Setup UI 只读展示与日志）。 */
export function getListenerInfo(): ListenerSettings {
  return { ...bootListener, sources: { ...bootListener.sources } };
}

export function getConfigFilePath(): string {
  return CONFIG_FILE;
}

export function getConfigDirPath(): string {
  return CONFIG_DIR;
}

export function getSetupDefaults(): Pick<
  RawSystemAuth,
  'jwtExpiresIn' | 'rememberExpiresIn' | 'cookieSecure'
> {
  const d = defaultRawConfig().system;
  return {
    jwtExpiresIn: d.auth.jwtExpiresIn,
    rememberExpiresIn: d.auth.rememberExpiresIn,
    cookieSecure: d.auth.cookieSecure,
  };
}

export class AlreadyInitializedError extends Error {
  constructor() {
    super('Already initialized');
    this.name = 'AlreadyInitializedError';
  }
}

/**
 * 完成首次安装：仅允许未初始化时调用一次；写入完整配置（system 认证值 + 当前启动期监听参数 + apps 默认值），
 * 监听参数不在 Setup 中修改，因此直接热加载认证/业务配置，无需重启。
 */
export async function completeInitialSetup(input: RawConfig): Promise<void> {
  if (!setupMode) throw new AlreadyInitializedError();
  if (setupInProgress) throw new AlreadyInitializedError();
  setupInProgress = true;
  try {
    const raw = normalizeRawConfig(input);
    // 监听参数永远与启动时一致，忽略请求体/历史配置中的任何偏差
    raw.system.server = {
      host: bootListener.host,
      port: bootListener.port,
      basePath: bootListener.basePath,
    };
    await writeConfigFile(raw);
    currentRaw = raw;
    raw.system.server.basePath = BASE;
    applyRawConfig(raw);
    setupMode = false;
  } finally {
    setupInProgress = false;
  }
}

/* ---------- 配置访问器 ---------- */

export function getFsRoots(): string[] {
  return computeAllowedRoots(currentRaw.apps.files.fsRoots);
}

export function getHermesSkillsSnapshotPath(): string {
  const raw = String(cfg.hermes.skillsSnapshotPath || '').trim();
  const expanded = expandHome(raw);
  return path.resolve(expanded || path.join(os.homedir(), '.hermes', '.skills_prompt_snapshot.json'));
}

export function getJwtSecret(): string {
  return runtimeJwtSecret;
}
export function getJwtExpires(): number {
  return runtimeJwtExpires;
}
export function getRememberExpires(): number {
  return runtimeRememberExpires;
}
export function getCookieSecureMode(): CookieSecureMode {
  return runtimeCookieSecureMode;
}
export function getOriginAllowList(): string[] {
  return runtimeOriginAllowList;
}

export {
  ROOT_DIR,
  CONFIG_DIR,
  CONFIG_FILE,
  SHORTCUTS_DIR,
  SHORTCUTS_ROOTS,
  cfg,
  BASE,
  COOKIE_NAME,
  DEVICE_COOKIE_NAME,
  DIST_DIR,
  PUBLIC_DIR,
  LEDGER_DIR,
  LEDGER_DB_PATH,
  LEDGER_BACKUP_DIR,
};
