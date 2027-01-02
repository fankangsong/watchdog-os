/**
 * 应用级配置 API：GET/PUT /api/config/apps/:app
 * 读写 ~/.watchdog-os/config.yaml 的 apps 段；敏感字段脱敏、局部合并、严格校验、返回重启提示。
 * 进入前已完成 checkAuth（401 优先）。
 */
'use strict';

import {
  APP_CONFIG_KEYS,
  commitRawConfig,
  getConfigFilePath,
  getRawConfig,
  type AppConfigKey,
} from '../config';
import { readBody, send } from '../lib/http';
import type { Req, Res } from '../types';

type SchemaMap = { [key: string]: SchemaNode };
type SchemaNode = SchemaLeaf | SchemaMap;

interface SchemaLeaf {
  kind: 'bool' | 'int' | 'string' | 'secret' | 'token' | 'url' | 'urlOrEmpty' | 'enum' | 'stringList';
  min?: number;
  max?: number;
  allowEmpty?: boolean;
  trim?: boolean;
  /** stringList 专用：允许 null（用于 printers: null 表示管理全部） */
  nullable?: boolean;
  values?: string[];
  /** string / secret 专用：正则字符串，不匹配则返回 400 */
  pattern?: string;
  /** pattern 不匹配时的自定义错误文案（缺省沿用 HH:mm 提示） */
  patternMessage?: string;
  /** secret 专用：校验/保存前去掉空白字符（用于 Google 应用专用密码展示空格） */
  stripWhitespace?: boolean;
}

interface FieldError {
  error: string;
  field?: string;
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function isLeaf(v: SchemaNode): v is SchemaLeaf {
  return typeof (v as SchemaLeaf).kind === 'string';
}

const SCHEMAS: Record<AppConfigKey, SchemaMap> = {
  monitor: {
    diskMounts: { kind: 'stringList', max: 1024 },
    collectIntervalMs: { kind: 'int', min: 500, max: 3600000 },
    dockerIntervalMs: { kind: 'int', min: 2000, max: 3600000 },
    processIntervalMs: { kind: 'int', min: 3000, max: 3600000 },
    processTopN: { kind: 'int', min: 1, max: 1000 },
  },
  files: {
    fsRoots: { kind: 'stringList', max: 1024 },
    archive: {
      tarPath: { kind: 'string', allowEmpty: true, max: 1024 },
      unzipPath: { kind: 'string', allowEmpty: true, max: 1024 },
      zipPath: { kind: 'string', allowEmpty: true, max: 1024 },
    },
  },
  editor: {
    drafts: {
      dir: { kind: 'string', allowEmpty: true, max: 1024 },
      maxEntries: { kind: 'int', min: 1, max: 500 },
      retentionDays: { kind: 'int', min: 1, max: 3650 },
    },
    export: {
      pandocPath: { kind: 'string', allowEmpty: true, max: 1024 },
      timeoutMs: { kind: 'int', min: 5000, max: 600000 },
    },
  },
  converter: {
    bin: { kind: 'string', allowEmpty: true, max: 1024 },
    timeoutMs: { kind: 'int', min: 1000, max: 600000 },
  },
  camera: {
    enabled: { kind: 'bool' },
    device: { kind: 'string', allowEmpty: true, max: 512 },
    width: { kind: 'int', min: 160, max: 4096 },
    height: { kind: 'int', min: 160, max: 4096 },
    fps: { kind: 'int', min: 1, max: 30 },
    quality: { kind: 'int', min: 2, max: 31 },
    highQualityPhoto: { kind: 'bool' },
    photoWidth: { kind: 'int', min: 160, max: 4096 },
    photoHeight: { kind: 'int', min: 160, max: 4096 },
    recordAudio: { kind: 'bool' },
    audioDevice: { kind: 'string', allowEmpty: true, max: 256 },
    recordMaxSeconds: { kind: 'int', min: 5, max: 3600 },
    streamIdleMs: { kind: 'int', min: 1000, max: 300000 },
    photoDir: { kind: 'string', allowEmpty: true, max: 1024 },
    videoDir: { kind: 'string', allowEmpty: true, max: 1024 },
    ffmpegPath: { kind: 'string', allowEmpty: true, max: 1024 },
  },
  printer: {
    enabled: { kind: 'bool' },
    intervalMs: { kind: 'int', min: 5000, max: 3600000 },
    historyLimit: { kind: 'int', min: 1, max: 500 },
    historyIntervalMs: { kind: 'int', min: 15000, max: 3600000 },
    cupsUrl: { kind: 'urlOrEmpty', max: 1024 },
    cupsUser: { kind: 'string', allowEmpty: true, max: 256 },
    cupsPassword: { kind: 'secret', max: 1024 },
    printers: { kind: 'stringList', max: 256, nullable: true },
    cupsTimeoutMs: { kind: 'int', min: 1000, max: 120000 },
    cupsInsecureTls: { kind: 'bool' },
  },
  ledger: {
    enabled: { kind: 'bool' },
    dbPath: { kind: 'string', allowEmpty: true, max: 1024 },
    maxImportBytes: { kind: 'int', min: 1024, max: 1073741824 },
    busyTimeoutMs: { kind: 'int', min: 100, max: 600000 },
    backupDir: { kind: 'string', allowEmpty: true, max: 1024 },
    backupKeep: { kind: 'int', min: 1, max: 200 },
    maxBackupBytes: { kind: 'int', min: 1024, max: 1073741824 },
    autoBackupOnImport: { kind: 'bool' },
  },
  terminal: {
    enabled: { kind: 'bool' },
    backend: { kind: 'enum', values: ['auto', 'ttyd', 'native'] },
    ttydPath: { kind: 'string', allowEmpty: true, max: 1024 },
    ttydPort: { kind: 'int', min: 1, max: 65535 },
    ttydArgs: { kind: 'stringList', max: 256 },
    cwd: { kind: 'string', allowEmpty: true, max: 1024 },
    wsl: { kind: 'bool' },
    heartbeatEnabled: { kind: 'bool' },
    heartbeatIntervalMs: { kind: 'int', min: 5000, max: 600000 },
  },
  shortcuts: {
    dir: { kind: 'string', allowEmpty: true, max: 1024 },
    roots: { kind: 'stringList', max: 1024 },
    historyLimit: { kind: 'int', min: 1, max: 100 },
    logMaxBytes: { kind: 'int', min: 65536, max: 16777216 },
    maxActive: { kind: 'int', min: 1, max: 32 },
    stopGraceMs: { kind: 'int', min: 0, max: 10000 },
    gitSafeDirectory: { kind: 'string', allowEmpty: true, trim: false, max: 1024 },
  },
  schedule: {
    enabled: { kind: 'bool' },
    crontabPath: { kind: 'string', allowEmpty: true, max: 1024 },
  },
  certs: {
    enabled: { kind: 'bool' },
    acmeHome: { kind: 'string', allowEmpty: true, max: 1024 },
    workspaceDir: { kind: 'string', allowEmpty: true, max: 1024 },
    domains: { kind: 'stringList', max: 256 },
    warnDays: { kind: 'int', min: 1, max: 365 },
    criticalDays: { kind: 'int', min: 1, max: 365 },
    intervalMs: { kind: 'int', min: 30000, max: 3600000 },
    probeTimeoutMs: { kind: 'int', min: 1000, max: 30000 },
    historyLimit: { kind: 'int', min: 50, max: 2000 },
    renewTimeoutMs: { kind: 'int', min: 60000, max: 1800000 },
    npm: {
      enabled: { kind: 'bool' },
      url: { kind: 'urlOrEmpty', max: 1024 },
      user: { kind: 'string', allowEmpty: true, max: 256 },
      password: { kind: 'secret', max: 1024 },
      timeoutMs: { kind: 'int', min: 1000, max: 60000 },
    },
  },
  chat: {
    hermes: {
      enabled: { kind: 'bool' },
      baseUrl: { kind: 'url', max: 1024 },
      apiKey: { kind: 'token', max: 4096 },
      apiServerKey: { kind: 'token', max: 4096 },
      model: { kind: 'string', max: 128 },
      timeoutMs: { kind: 'int', min: 1000, max: 3600000 },
      skillsSnapshot: { kind: 'string', allowEmpty: true, max: 1024 },
    },
  },
  notifications: {
    enabled: { kind: 'bool' },
    sound: { kind: 'bool' },
    toastEnabled: { kind: 'bool' },
    toastDurationMs: { kind: 'int', min: 3000, max: 60000 },
    dndEnabled: { kind: 'bool' },
    dndStart: { kind: 'string', allowEmpty: true, max: 5, pattern: '^([01]\\d|2[0-3]):[0-5]\\d$' },
    dndEnd: { kind: 'string', allowEmpty: true, max: 5, pattern: '^([01]\\d|2[0-3]):[0-5]\\d$' },
    missedGraceMinutes: { kind: 'int', min: 0, max: 1440 },
    retentionDays: { kind: 'int', min: 1, max: 365 },
    historyLimit: { kind: 'int', min: 50, max: 2000 },
    gmail: {
      enabled: { kind: 'bool' },
      address: {
        kind: 'string',
        allowEmpty: true,
        max: 254,
        pattern: '^[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\\.[A-Za-z0-9-]+)+$',
        patternMessage: 'address must be a valid email address',
      },
      appPassword: {
        kind: 'secret',
        max: 64,
        pattern: '^[A-Za-z0-9]{16}$',
        patternMessage: 'appPassword must be a 16-character Google App Password (letters and digits)',
        stripWhitespace: true,
      },
      to: {
        kind: 'string',
        allowEmpty: true,
        max: 254,
        pattern: '^[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\\.[A-Za-z0-9-]+)+$',
        patternMessage: 'to must be a valid email address or empty',
      },
      minLevel: { kind: 'enum', values: ['info', 'success', 'warning', 'critical'] },
      sources: {
        monitor: { kind: 'bool' },
        certs: { kind: 'bool' },
        reminders: { kind: 'bool' },
        schedule: { kind: 'bool' },
        shortcuts: { kind: 'bool' },
      },
    },
    sources: {
      monitor: {
        enabled: { kind: 'bool' },
        cpuPct: { kind: 'int', min: 50, max: 100 },
        memPct: { kind: 'int', min: 50, max: 100 },
        diskPct: { kind: 'int', min: 50, max: 100 },
        consecutiveSamples: { kind: 'int', min: 1, max: 60 },
        cooldownMinutes: { kind: 'int', min: 1, max: 1440 },
        recovery: { kind: 'bool' },
      },
      certs: {
        enabled: { kind: 'bool' },
        cooldownMinutes: { kind: 'int', min: 1, max: 1440 },
        recovery: { kind: 'bool' },
      },
      reminders: {
        enabled: { kind: 'bool' },
      },
      schedule: {
        enabled: { kind: 'bool' },
      },
      shortcuts: {
        enabled: { kind: 'bool' },
      },
    },
  },
};

export const RESTART_FIELDS: Record<AppConfigKey, string[]> = {
  monitor: ['collectIntervalMs', 'dockerIntervalMs', 'processIntervalMs'],
  files: [],
  editor: ['drafts.dir'],
  converter: [],
  camera: [],
  printer: ['intervalMs', 'historyIntervalMs'],
  ledger: ['dbPath', 'backupDir', 'busyTimeoutMs'],
  terminal: ['enabled', 'backend', 'ttydPath', 'ttydPort', 'ttydArgs', 'cwd', 'wsl'],
  shortcuts: ['roots', 'dir'],
  schedule: [],
  certs: [],
  chat: [],
  notifications: [],
};

const SECRET_PATHS: Partial<Record<AppConfigKey, string[]>> = {
  chat: ['hermes.apiKey', 'hermes.apiServerKey'],
  printer: ['cupsPassword'],
  certs: ['npm.password'],
  notifications: ['gmail.appPassword'],
};

function getAt(obj: unknown, dotted: string): unknown {
  let cur: unknown = obj;
  for (const part of dotted.split('.')) {
    if (!isPlainObject(cur)) return undefined;
    cur = cur[part];
  }
  return cur;
}

function setAt(obj: Record<string, unknown>, dotted: string, value: unknown): void {
  const parts = dotted.split('.');
  let cur = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    const next = cur[parts[i]];
    if (!isPlainObject(next)) cur[parts[i]] = {};
    cur = cur[parts[i]] as Record<string, unknown>;
  }
  cur[parts[parts.length - 1]] = value;
}

function validateLeaf(leaf: SchemaLeaf, value: unknown, field: string): unknown | FieldError {
  if (leaf.kind === 'bool') {
    if (typeof value !== 'boolean') return { error: `${field} must be a boolean`, field };
    return value;
  }
  if (leaf.kind === 'int') {
    if (typeof value !== 'number' || !Number.isInteger(value)) {
      return { error: `${field} must be an integer`, field };
    }
    if (leaf.min !== undefined && value < leaf.min) {
      return { error: `${field} must be >= ${leaf.min}`, field };
    }
    if (leaf.max !== undefined && value > leaf.max) {
      return { error: `${field} must be <= ${leaf.max}`, field };
    }
    return value;
  }
  if (leaf.kind === 'enum') {
    if (typeof value !== 'string' || !(leaf.values || []).includes(value)) {
      return { error: `${field} must be one of: ${(leaf.values || []).join(', ')}`, field };
    }
    return value;
  }
  if (leaf.kind === 'secret') {
    if (typeof value !== 'string') return { error: `${field} must be a string`, field };
    const s = leaf.stripWhitespace ? value.replace(/\s+/g, '') : value;
    if (s === '') return '';
    if (Buffer.byteLength(s, 'utf8') > (leaf.max ?? 4096)) return { error: `${field} is too long`, field };
    if (leaf.pattern && !new RegExp(leaf.pattern).test(s)) {
      return { error: leaf.patternMessage || `${field} has an invalid format`, field };
    }
    return s;
  }
  if (leaf.kind === 'token') {
    if (typeof value !== 'string') return { error: `${field} must be a string`, field };
    const s = value.trim();
    if (s === '') return '';
    if (s.length > (leaf.max ?? 4096)) return { error: `${field} is too long`, field };
    if (!/^[\x21-\x7e]+$/.test(s)) {
      return {
        error: `${field} must contain visible ASCII characters only (no spaces or non-ASCII)`,
        field,
      };
    }
    if (/^https?:\/\//i.test(s)) {
      return { error: `${field} must be an API key, not a URL`, field };
    }
    return s;
  }
  if (leaf.kind === 'stringList') {
    if (value === null && leaf.nullable) return null;
    if (!Array.isArray(value)) return { error: `${field} must be an array of strings`, field };
    if (value.length > 200) return { error: `${field} has too many items`, field };
    const out: string[] = [];
    for (const item of value) {
      if (typeof item !== 'string') return { error: `${field} must be an array of strings`, field };
      const s = item.trim();
      if (!s) return { error: `${field} must not contain empty items`, field };
      if (leaf.max && s.length > leaf.max) return { error: `${field} contains an item that is too long`, field };
      if (!out.includes(s)) out.push(s);
    }
    return out;
  }
  if (leaf.kind === 'url' || leaf.kind === 'urlOrEmpty') {
    if (typeof value !== 'string') return { error: `${field} must be a string`, field };
    const s = value.trim();
    if (!s) {
      if (leaf.kind === 'urlOrEmpty' || leaf.allowEmpty) return '';
      return { error: `${field} is required`, field };
    }
    if (leaf.max && s.length > leaf.max) return { error: `${field} is too long`, field };
    try {
      const u = new URL(s);
      if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('bad protocol');
    } catch {
      return { error: `${field} must be a valid http(s) URL`, field };
    }
    return s;
  }
  // string
  if (typeof value !== 'string') return { error: `${field} must be a string`, field };
  const s = leaf.trim === false ? value : value.trim();
  if (!s && !leaf.allowEmpty) return { error: `${field} is required`, field };
  if (leaf.max && s.length > leaf.max) return { error: `${field} is too long`, field };
  if (leaf.pattern && s !== '' && !new RegExp(leaf.pattern).test(s)) {
    return { error: leaf.patternMessage || `${field} must match HH:mm (24-hour)`, field };
  }
  return s;
}

function applyPatch(
  schema: SchemaMap,
  target: Record<string, unknown>,
  patch: Record<string, unknown>,
  prefix: string
): void | FieldError {
  for (const [key, rawVal] of Object.entries(patch)) {
    const node = schema[key];
    const field = prefix ? `${prefix}.${key}` : key;
    if (!node) return { error: `Unknown field: ${field}`, field };
    if (isLeaf(node)) {
      const v = validateLeaf(node, rawVal, field);
      if (isPlainObject(v) && typeof v.error === 'string') return v as unknown as FieldError;
      target[key] = v;
    } else {
      if (!isPlainObject(rawVal)) return { error: `${field} must be an object`, field };
      if (!isPlainObject(target[key])) target[key] = {};
      const nested = applyPatch(node, target[key] as Record<string, unknown>, rawVal, field);
      if (nested) return nested;
    }
  }
}

function publicView(app: AppConfigKey, rawApp: Record<string, unknown>): {
  config: Record<string, unknown>;
  secrets: Record<string, boolean>;
} {
  const config = JSON.parse(JSON.stringify(rawApp)) as Record<string, unknown>;
  const secrets: Record<string, boolean> = {};
  for (const dotted of SECRET_PATHS[app] || []) {
    const v = getAt(rawApp, dotted);
    secrets[dotted] = typeof v === 'string' && v.length > 0;
    const parts = dotted.split('.');
    let cur: unknown = config;
    for (let i = 0; i < parts.length - 1; i++) {
      if (!isPlainObject(cur)) break;
      cur = cur[parts[i]];
    }
    if (isPlainObject(cur)) delete cur[parts[parts.length - 1]];
  }
  return { config, secrets };
}

/** 处理 /api/config/apps/:app；调用前已完成 checkAuth。 */
export async function configRoute(req: Req, res: Res, p: string): Promise<boolean> {
  const m = /^\/api\/config\/apps\/([a-z][a-z0-9_-]*)$/.exec(p);
  if (!m) return false;
  const app = m[1] as AppConfigKey;
  if (!APP_CONFIG_KEYS.includes(app)) {
    send(res, 404, { error: 'Unknown app' });
    return true;
  }
  const method = req.method || 'GET';

  if (method === 'GET') {
    const raw = getRawConfig();
    const rawApp = raw.apps[app] as unknown as Record<string, unknown>;
    const view = publicView(app, rawApp);
    send(res, 200, {
      app,
      config: view.config,
      secrets: view.secrets,
      configPath: getConfigFilePath(),
      restartFields: RESTART_FIELDS[app],
    });
    return true;
  }

  if (method === 'PUT') {
    let body: unknown;
    try {
      body = JSON.parse((await readBody(req, 64 * 1024)) || '{}');
    } catch {
      send(res, 400, { error: 'Invalid request body' });
      return true;
    }
    if (!isPlainObject(body)) {
      send(res, 400, { error: 'Request body must be a JSON object' });
      return true;
    }
    const raw = getRawConfig();
    const oldApp = raw.apps[app] as unknown as Record<string, unknown>;
    const nextApp = JSON.parse(JSON.stringify(oldApp)) as Record<string, unknown>;
    const err = applyPatch(SCHEMAS[app], nextApp, body, '');
    if (err) {
      send(res, 400, err);
      return true;
    }

    const changedRestart: string[] = [];
    for (const field of RESTART_FIELDS[app]) {
      if (JSON.stringify(getAt(oldApp, field)) !== JSON.stringify(getAt(nextApp, field))) {
        changedRestart.push(field);
      }
    }
    (raw.apps as unknown as Record<string, unknown>)[app] = nextApp;
    try {
      await commitRawConfig(raw);
    } catch (e) {
      send(res, 500, { error: (e as Error)?.message || 'Could not write configuration' });
      return true;
    }
    const fresh = getRawConfig().apps[app] as unknown as Record<string, unknown>;
    const view = publicView(app, fresh);
    send(res, 200, {
      ok: true,
      app,
      config: view.config,
      secrets: view.secrets,
      restartRequired: changedRestart.length > 0,
      restartFields: changedRestart,
    });
    return true;
  }

  send(res, 404, { error: 'not found' });
  return true;
}
