#!/usr/bin/env node
/**
 * upgrade.mjs - 旧版 watchdog-os 升级迁移脚本（纯 Node.js 实现）
 *
 * 解决两件事：
 *   1. 业务配置从项目根 .env 切换到 ~/.watchdog-os/config.yaml
 *      - .env 仍保留启动期监听参数 HOST / PORT / BASE_PATH（缺失或非法时自动补齐为有效值）
 *   2. 账本数据目录从 <项目根>/bank-ledger 迁移到 ~/.watchdog-os/ledger
 *      （ledger.db 及 WAL/SHM 伴生文件 + categories.json / rules.json / config*.json）
 *
 * 用法：
 *   node scripts/upgrade.mjs            # 执行迁移（检测到 watchdog-os 服务在运行会先停后启）
 *   node scripts/upgrade.mjs --dry-run  # 只打印迁移计划，不修改文件、不操作服务
 *   node scripts/upgrade.mjs --help
 *
 * 特性：
 *   - 幂等：已存在 config.yaml 时保留不覆盖；目标账本库已存在时不覆盖
 *   - 修改 .env 前自动备份到 ~/.watchdog-os/backup-<时间戳>/.env（目录 0700，文件 0600）
 *   - 生成 config.yaml 前校验旧 .env 的 PASSWORD / JWT_SECRET，避免写出无法启动的配置
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SERVICE = 'watchdog-os';
const LISTENER_KEYS = ['HOST', 'PORT', 'BASE_PATH'];

const USER_HOME = os.homedir();
const CONFIG_DIR = path.resolve(ROOT, process.env.WATCHDOG_HOME || path.join(USER_HOME, '.watchdog-os'));
const CONFIG_FILE = path.join(CONFIG_DIR, 'config.yaml');
const ENV_FILE = path.resolve(ROOT, process.env.WATCHDOG_ENV_FILE || '.env');

function pad2(n) {
  return String(n).padStart(2, '0');
}
function timestamp() {
  const d = new Date();
  return `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}-${pad2(d.getHours())}${pad2(d.getMinutes())}${pad2(d.getSeconds())}`;
}
const BACKUP_DIR = path.join(CONFIG_DIR, `backup-${timestamp()}`);

function info(msg) { console.log(`[INFO] ${msg}`); }
function ok(msg) { console.log(`[OK] ${msg}`); }
function warn(msg) { console.warn(`[WARN] ${msg}`); }

function printUsage(stream = process.stdout) {
  stream.write(
    [
      '用法: node scripts/upgrade.mjs [选项]',
      '',
      '将旧版 .env 业务配置迁移为 ~/.watchdog-os/config.yaml（.env 保留 HOST / PORT / BASE_PATH），',
      '并把旧账本数据库（项目根 bank-ledger/ledger.db）迁移到 ~/.watchdog-os/ledger/ledger.db。',
      '',
      '选项:',
      '  --dry-run   只打印将要执行的操作，不写文件、不重启服务',
      '  -h, --help  显示本帮助',
      '',
      '环境变量:',
      '  WATCHDOG_HOME       覆盖配置目录（默认 ~/.watchdog-os）',
      '  WATCHDOG_ENV_FILE   覆盖 .env 路径（默认 <项目根>/.env）',
      '',
    ].join('\n')
  );
}

/* ---------- .env 解析（与 server/lib/bootstrapEnv.ts 保持一致） ---------- */

function parseDotEnv(text) {
  const out = {};
  for (const rawLine of String(text || '').split(/\r?\n/)) {
    let line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    if (line.startsWith('export ')) line = line.slice(7).trim();
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
    let val = line.slice(eq + 1).trim();
    if (val.startsWith('"') || val.startsWith("'")) {
      const quote = val[0];
      const end = val.indexOf(quote, 1);
      val = end > 0 ? val.slice(1, end) : val;
    } else {
      const hash = /\s+#/.exec(val);
      if (hash) val = val.slice(0, hash.index).trim();
    }
    out[key] = val;
  }
  return out;
}

function normalizeBasePath(raw) {
  let s = String(raw || '').trim();
  if (!s) s = '/';
  if (!s.startsWith('/')) s = '/' + s;
  if (s.length > 1 && s.endsWith('/')) s = s.replace(/\/+$/, '') || '/';
  return s;
}

function expandHome(p) {
  if (!p) return p;
  if (p === '~' || p === '~/') return os.homedir();
  if (p.startsWith('~/') || p.startsWith('~\\')) return path.join(os.homedir(), p.slice(2));
  return p;
}

/* ---------- YAML 序列化（与 server/lib/yaml.ts 的受限子集一致） ---------- */

function quoteString(s) {
  const plainSafe =
    /^[A-Za-z0-9_/.][A-Za-z0-9_./-]*$/.test(s) &&
    !/^(true|false|null|~)$/i.test(s) &&
    !/^-?(0|[1-9]\d*)$/.test(s) &&
    !/^-?\d+\.\d+$/.test(s);
  return plainSafe ? s : JSON.stringify(s);
}

function scalarToYaml(v) {
  if (typeof v === 'string') return quoteString(v);
  if (typeof v === 'number') return String(v);
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  return 'null';
}

function emitYaml(v, indent, out) {
  const pad = ' '.repeat(indent);
  if (Array.isArray(v)) {
    if (v.length === 0) {
      out.push(`${pad}[]`);
      return;
    }
    for (const item of v) out.push(`${pad}- ${scalarToYaml(item)}`);
    return;
  }
  if (v && typeof v === 'object') {
    for (const [key, val] of Object.entries(v)) {
      if (val === undefined) continue;
      if (Array.isArray(val)) {
        if (val.length === 0) out.push(`${pad}${key}: []`);
        else {
          out.push(`${pad}${key}:`);
          emitYaml(val, indent + 2, out);
        }
      } else if (val && typeof val === 'object') {
        out.push(`${pad}${key}:`);
        emitYaml(val, indent + 2, out);
      } else {
        out.push(`${pad}${key}: ${scalarToYaml(val)}`);
      }
    }
    return;
  }
  out.push(`${pad}${scalarToYaml(v)}`);
}

function stringifyYaml(value) {
  const out = [];
  emitYaml(value, 0, out);
  return out.join('\n') + (out.length ? '\n' : '');
}

/* ---------- 从已有 config.yaml 中提取标量（仅取单行标量，够用） ---------- */

function stripYamlComment(raw) {
  let quote = null;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (quote) {
      if (quote === '"' && ch === '\\') { i++; continue; }
      if (ch === quote) {
        if (quote === "'" && raw[i + 1] === "'") { i++; continue; }
        quote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; continue; }
    if (ch === '#' && (i === 0 || /\s/.test(raw[i - 1]))) return raw.slice(0, i);
  }
  return raw;
}

function findYamlColon(text) {
  let quote = null;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      if (quote === '"' && ch === '\\') { i++; continue; }
      if (ch === quote) {
        if (quote === "'" && text[i + 1] === "'") { i++; continue; }
        quote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; continue; }
    if (ch === ':' && (i === text.length - 1 || /\s/.test(text[i + 1]))) return i;
  }
  return -1;
}

function parseYamlScalarText(raw) {
  const s = raw.trim();
  if (!s) return null;
  if (s.startsWith('"')) {
    try { return JSON.parse(s); } catch { return s.replace(/^"|"$/g, ''); }
  }
  if (s.startsWith("'")) return s.slice(1, -1).replace(/''/g, "'");
  if (/^(null|~)$/i.test(s)) return null;
  return s;
}

function readYamlScalarPath(text, targetPath) {
  const stack = [];
  for (const rawLine of String(text || '').split(/\r?\n/)) {
    if (/^\s*$/.test(rawLine)) continue;
    const stripped = stripYamlComment(rawLine);
    if (!stripped.trim()) continue;
    const indent = stripped.length - stripped.trimStart().length;
    const line = stripped.trim();
    if (line === '-' || line.startsWith('- ')) continue;
    const colon = findYamlColon(line);
    if (colon <= 0) continue;
    let key = line.slice(0, colon).trim();
    if (key.startsWith('"') || key.startsWith("'")) key = String(parseYamlScalarText(key));
    const rest = line.slice(colon + 1).trim();
    while (stack.length && stack[stack.length - 1].indent >= indent) stack.pop();
    if (rest === '') {
      stack.push({ indent, key });
    } else {
      const keys = stack.map((x) => x.key).concat(key);
      if (keys.length === targetPath.length && keys.every((k, i) => k === targetPath[i])) {
        const v = parseYamlScalarText(rest);
        return v === null ? '' : String(v);
      }
    }
  }
  return null;
}

/* ---------- 默认配置（与 server/config.ts 的 defaultRawConfig 对齐） ---------- */

function defaultConfig() {
  return {
    system: {
      schemaVersion: 2,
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
      },
      converter: { bin: 'ffmpeg', timeoutMs: 120000 },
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
      },
      shortcuts: {
        enabled: false,
        dir: '',
        roots: [],
        historyLimit: 20,
        logMaxBytes: 1024 * 1024,
        maxActive: 8,
        stopGraceMs: 2000,
        gitSafeDirectory: '*',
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
        usage: {
          enabled: false,
          deepseekKey: '',
          deepseekBaseUrl: '',
          zaiKey: '',
          zaiBaseUrl: 'https://open.bigmodel.cn',
          envFile: '/root/.hermes/.env',
          timeoutMs: 15000,
        },
      },
    },
  };
}

/* ---------- 私有文件原子写入（0700 目录 / 0600 文件） ---------- */

function writePrivateFile(file, content) {
  const dir = path.dirname(file);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  try { fs.chmodSync(dir, 0o700); } catch { /* Windows 忽略 */ }
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, content, { encoding: 'utf8', mode: 0o600 });
  try { fs.chmodSync(tmp, 0o600); } catch { /* Windows 忽略 */ }
  try {
    fs.renameSync(tmp, file);
  } catch {
    fs.writeFileSync(file, content, { encoding: 'utf8' });
    try { fs.rmSync(tmp, { force: true }); } catch { /* ignore */ }
  }
  try { fs.chmodSync(file, 0o600); } catch { /* Windows 忽略 */ }
}

function uniqueBackupPath() {
  let p = path.join(BACKUP_DIR, '.env');
  let i = 1;
  while (fs.existsSync(p)) p = path.join(BACKUP_DIR, `.env.${i++}`);
  return p;
}

/* ---------- 旧 .env 中已知的业务配置键（未知键告警但保留在备份中） ---------- */

const KNOWN_OLD_KEYS = new Set([
  'PASSWORD', 'LOGIN_USERNAME', 'JWT_SECRET', 'JWT_EXPIRES_IN', 'REMEMBER_EXPIRES_IN',
  'COOKIE_SECURE', 'PUBLIC_ORIGIN',
  'DISK_MOUNTS', 'COLLECT_INTERVAL', 'DOCKER_INTERVAL', 'PROCESS_INTERVAL', 'PROCESS_TOP_N',
  'FS_ROOTS', 'ARCHIVE_TAR_PATH', 'ARCHIVE_UNZIP_PATH', 'ARCHIVE_ZIP_PATH',
  'DRAFT_DIR', 'DRAFT_MAX_ENTRIES', 'DRAFT_RETENTION_DAYS',
  'CONVERTER_BIN', 'CONVERTER_TIMEOUT_MS',
  'PRINTER_ENABLED', 'PRINTER_INTERVAL', 'PRINTER_HISTORY_LIMIT', 'PRINTER_HISTORY_INTERVAL',
  'PRINTER_CUPS_URL', 'PRINTER_CUPS_USER', 'PRINTER_CUPS_TIMEOUT_MS', 'PRINTER_CUPS_INSECURE_TLS',
  'LEDGER_ENABLED', 'LEDGER_DB', 'LEDGER_MAX_IMPORT_BYTES', 'LEDGER_IMPORT_BUSY_TIMEOUT_MS',
  'LEDGER_BACKUP_DIR', 'LEDGER_BACKUP_KEEP', 'LEDGER_MAX_BACKUP_BYTES', 'LEDGER_AUTO_BACKUP_ON_IMPORT',
  'TERMINAL_ENABLED', 'TTYD_BACKEND', 'TTYD_PATH', 'TTYD_PORT', 'TTYD_ARGS', 'TTYD_CWD', 'TTYD_WSL',
  'SHORTCUTS_ENABLED', 'SHORTCUTS_DIR', 'SHORTCUTS_ROOTS', 'SHORTCUTS_HISTORY_LIMIT',
  'SHORTCUTS_LOG_MAX_BYTES', 'SHORTCUTS_MAX_ACTIVE', 'SHORTCUTS_STOP_GRACE_MS', 'SHORTCUTS_GIT_SAFE_DIRECTORY',
  'HERMES_ENABLED', 'HERMES_BASE_URL', 'HERMES_API_KEY', 'HERMES_API_SERVER_KEY', 'HERMES_MODEL',
  'HERMES_TIMEOUT_MS', 'HERMES_SKILLS_SNAPSHOT',
  'USAGE_ENABLED', 'DEEPSEEK_API_KEY', 'DEEPSEEK_BASE_URL', 'ZAI_API_KEY', 'ZAI_BASE_URL',
  'USAGE_ENV_FILE', 'USAGE_TIMEOUT_MS',
]);

/* ---------- 分析并生成迁移计划（不修改磁盘） ---------- */

function buildPlan() {
  let envText = null;
  try {
    envText = fs.readFileSync(ENV_FILE, 'utf8');
  } catch (e) {
    if (e.code !== 'ENOENT') throw new Error(`读取 ${ENV_FILE} 失败：${e.message}`);
  }
  const oldEnv = envText === null ? {} : parseDotEnv(envText);
  const has = (key) =>
    Object.prototype.hasOwnProperty.call(oldEnv, key) && String(oldEnv[key]).trim() !== '';
  const raw = (key) => (has(key) ? String(oldEnv[key]).trim() : '');

  const nonListenerKeys = Object.keys(oldEnv).filter((k) => !LISTENER_KEYS.includes(k));
  const legacyKeys = nonListenerKeys.filter((k) => String(oldEnv[k]).trim() !== '');
  const configExists = fs.existsSync(CONFIG_FILE);

  /* 1. 启动期监听参数（旧 .env 有效值 > 默认值） */
  const pickedHost = raw('HOST');
  const pickedPort = raw('PORT');
  const pickedBase = raw('BASE_PATH');
  const hostValid = !!pickedHost && !/\s/.test(pickedHost);
  const portValid = /^\d+$/.test(pickedPort) && Number(pickedPort) >= 1 && Number(pickedPort) <= 65535;
  const baseValid = !!pickedBase && !/\s/.test(pickedBase);
  const listener = {
    host: hostValid ? pickedHost : '0.0.0.0',
    port: portValid ? Number(pickedPort) : 3000,
    basePath: baseValid ? normalizeBasePath(pickedBase) : '/',
  };
  if (pickedHost && !hostValid) warn(`HOST=${JSON.stringify(pickedHost)} 非法，使用默认 0.0.0.0`);
  if (pickedPort && !portValid) warn(`PORT=${JSON.stringify(pickedPort)} 非法，使用默认 3000`);
  if (pickedBase && !baseValid) warn(`BASE_PATH=${JSON.stringify(pickedBase)} 非法，使用默认 /`);

  const plan = {
    configWrite: null,
    legacyCount: legacyKeys.length,
    envWrite: null,
    ledgerMove: null,
    hasChanges: false,
  };

  /* 2. 旧 .env 业务配置 -> config.yaml */
  if (!configExists && legacyKeys.length > 0) {
    const password = oldEnv.PASSWORD === undefined ? '' : String(oldEnv.PASSWORD);
    const jwtSecret = oldEnv.JWT_SECRET === undefined ? '' : String(oldEnv.JWT_SECRET);
    const problems = [];
    if (!password) problems.push('PASSWORD 为空');
    if (Buffer.byteLength(jwtSecret, 'utf8') < 32) problems.push('JWT_SECRET 缺失或不足 32 字节');
    if (problems.length > 0) {
      throw new Error(`旧 .env 无法生成 config.yaml：${problems.join('；')}。请先修复 .env 后重试`);
    }

    const cfg = defaultConfig();
    const auth = cfg.system.auth;
    auth.password = password;
    auth.jwtSecret = jwtSecret;
    cfg.system.server = { host: listener.host, port: listener.port, basePath: listener.basePath };

    const mapStr = (envKey, setter) => {
      if (has(envKey)) setter(String(oldEnv[envKey]));
    };
    const mapBool = (envKey, setter) => {
      if (!has(envKey) || !setter) return;
      const v = String(oldEnv[envKey]).trim().toLowerCase();
      setter(['1', 'true', 'yes', 'on'].includes(v));
    };
    const mapInt = (envKey, setter, def, min, max) => {
      if (!has(envKey)) return;
      const s = String(oldEnv[envKey]).trim();
      if (!/^-?\d+$/.test(s)) {
        warn(`${envKey}=${JSON.stringify(s)} 不是整数，已忽略`);
        return;
      }
      const n = parseInt(s, 10);
      const clamped = Math.min(Math.max(n, min), max);
      if (clamped !== n) warn(`${envKey}=${n} 超出范围，已收敛为 ${clamped}（${min}~${max}）`);
      setter(clamped);
    };
    const mapJsonArray = (envKey, setter) => {
      if (!has(envKey)) return;
      const s = String(oldEnv[envKey]).trim();
      try {
        const parsed = JSON.parse(s);
        if (!Array.isArray(parsed)) {
          warn(`${envKey} 不是 JSON 数组，已忽略`);
          return;
        }
        setter(parsed.map((x) => String(x).trim()).filter(Boolean));
      } catch {
        warn(`${envKey} JSON 解析失败，已忽略`);
      }
    };

    mapStr('LOGIN_USERNAME', (v) => { auth.username = v; });
    mapInt('JWT_EXPIRES_IN', (v) => { auth.jwtExpiresIn = v; }, auth.jwtExpiresIn, 300, 2592000);
    mapInt('REMEMBER_EXPIRES_IN', (v) => { auth.rememberExpiresIn = v; }, auth.rememberExpiresIn, 300, 2592000);
    if (has('COOKIE_SECURE')) {
      const v = String(oldEnv.COOKIE_SECURE).trim().toLowerCase();
      if (['auto', 'always', 'never'].includes(v)) auth.cookieSecure = v;
      else if (['1', 'true', 'yes', 'on'].includes(v)) auth.cookieSecure = 'always';
      else if (['0', 'false', 'no', 'off'].includes(v)) auth.cookieSecure = 'never';
      else warn(`COOKIE_SECURE=${JSON.stringify(oldEnv.COOKIE_SECURE)} 无法识别，使用 auto`);
    }
    if (has('PUBLIC_ORIGIN')) {
      const list = String(oldEnv.PUBLIC_ORIGIN)
        .split(',')
        .map((s) => s.trim().replace(/\/+$/, '').toLowerCase())
        .filter(Boolean);
      const origins = [];
      for (const s of list) {
        try {
          const u = new URL(s);
          if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('bad protocol');
          if (!origins.includes(s)) origins.push(s);
        } catch {
          warn(`PUBLIC_ORIGIN 中 ${JSON.stringify(s)} 不是合法 http/https origin，已忽略`);
        }
      }
      auth.publicOrigin = origins;
    }

    /* monitor */
    const monitor = cfg.apps.monitor;
    mapJsonArray('DISK_MOUNTS', (v) => { monitor.diskMounts = v; });
    mapInt('COLLECT_INTERVAL', (v) => { monitor.collectIntervalMs = v; }, monitor.collectIntervalMs, 500, 3600000);
    mapInt('DOCKER_INTERVAL', (v) => { monitor.dockerIntervalMs = v; }, monitor.dockerIntervalMs, 2000, 3600000);
    mapInt('PROCESS_INTERVAL', (v) => { monitor.processIntervalMs = v; }, monitor.processIntervalMs, 3000, 3600000);
    mapInt('PROCESS_TOP_N', (v) => { monitor.processTopN = v; }, monitor.processTopN, 1, 1000);

    /* files */
    const files = cfg.apps.files;
    if (has('FS_ROOTS')) {
      files.fsRoots = String(oldEnv.FS_ROOTS)
        .split(path.delimiter)
        .map((s) => s.trim())
        .filter(Boolean);
    }
    mapStr('ARCHIVE_TAR_PATH', (v) => { files.archive.tarPath = v; });
    mapStr('ARCHIVE_UNZIP_PATH', (v) => { files.archive.unzipPath = v; });
    mapStr('ARCHIVE_ZIP_PATH', (v) => { files.archive.zipPath = v; });

    /* editor */
    const drafts = cfg.apps.editor.drafts;
    mapStr('DRAFT_DIR', (v) => { drafts.dir = v; });
    mapInt('DRAFT_MAX_ENTRIES', (v) => { drafts.maxEntries = v; }, drafts.maxEntries, 1, 500);
    mapInt('DRAFT_RETENTION_DAYS', (v) => { drafts.retentionDays = v; }, drafts.retentionDays, 1, 3650);

    /* converter */
    const converter = cfg.apps.converter;
    mapStr('CONVERTER_BIN', (v) => { converter.bin = v; });
    mapInt('CONVERTER_TIMEOUT_MS', (v) => { converter.timeoutMs = v; }, converter.timeoutMs, 1000, 600000);

    /* printer */
    const printer = cfg.apps.printer;
    // 旧版 PRINTER_CUPS_URL 缺省值为本机 CUPS，迁移时保持原有效行为（新版默认空串会触发引导）
    printer.cupsUrl = 'http://127.0.0.1:631';
    mapBool('PRINTER_ENABLED', (v) => { printer.enabled = v; });
    mapInt('PRINTER_INTERVAL', (v) => { printer.intervalMs = v; }, printer.intervalMs, 5000, 3600000);
    mapInt('PRINTER_HISTORY_LIMIT', (v) => { printer.historyLimit = v; }, printer.historyLimit, 1, 500);
    mapInt('PRINTER_HISTORY_INTERVAL', (v) => { printer.historyIntervalMs = v; }, printer.historyIntervalMs, 15000, 3600000);
    mapStr('PRINTER_CUPS_URL', (v) => { printer.cupsUrl = v; });
    mapStr('PRINTER_CUPS_USER', (v) => { printer.cupsUser = v; });
    mapInt('PRINTER_CUPS_TIMEOUT_MS', (v) => { printer.cupsTimeoutMs = v; }, printer.cupsTimeoutMs, 1000, 120000);
    mapBool('PRINTER_CUPS_INSECURE_TLS', (v) => { printer.cupsInsecureTls = v; });

    /* ledger */
    const ledger = cfg.apps.ledger;
    mapBool('LEDGER_ENABLED', (v) => { ledger.enabled = v; });
    mapStr('LEDGER_DB', (v) => { ledger.dbPath = v; });
    mapInt('LEDGER_MAX_IMPORT_BYTES', (v) => { ledger.maxImportBytes = v; }, ledger.maxImportBytes, 1024, 1073741824);
    mapInt('LEDGER_IMPORT_BUSY_TIMEOUT_MS', (v) => { ledger.busyTimeoutMs = v; }, ledger.busyTimeoutMs, 100, 600000);
    mapStr('LEDGER_BACKUP_DIR', (v) => { ledger.backupDir = v; });
    mapInt('LEDGER_BACKUP_KEEP', (v) => { ledger.backupKeep = v; }, ledger.backupKeep, 1, 200);
    mapInt('LEDGER_MAX_BACKUP_BYTES', (v) => { ledger.maxBackupBytes = v; }, ledger.maxBackupBytes, 1024, 1073741824);
    mapBool('LEDGER_AUTO_BACKUP_ON_IMPORT', (v) => { ledger.autoBackupOnImport = v; });

    /* terminal */
    const terminal = cfg.apps.terminal;
    mapBool('TERMINAL_ENABLED', (v) => { terminal.enabled = v; });
    if (has('TTYD_BACKEND')) {
      const v = String(oldEnv.TTYD_BACKEND).trim().toLowerCase();
      if (['auto', 'ttyd', 'native'].includes(v)) terminal.backend = v;
      else warn(`TTYD_BACKEND=${JSON.stringify(oldEnv.TTYD_BACKEND)} 非法，使用 auto`);
    }
    mapStr('TTYD_PATH', (v) => { terminal.ttydPath = v; });
    mapInt('TTYD_PORT', (v) => { terminal.ttydPort = v; }, terminal.ttydPort, 1, 65535);
    mapJsonArray('TTYD_ARGS', (v) => { terminal.ttydArgs = v; });
    mapStr('TTYD_CWD', (v) => { terminal.cwd = v; });
    mapBool('TTYD_WSL', (v) => { terminal.wsl = v; });

    /* shortcuts */
    const shortcuts = cfg.apps.shortcuts;
    mapBool('SHORTCUTS_ENABLED', (v) => { shortcuts.enabled = v; });
    mapStr('SHORTCUTS_DIR', (v) => { shortcuts.dir = v; });
    if (has('SHORTCUTS_ROOTS')) {
      shortcuts.roots = String(oldEnv.SHORTCUTS_ROOTS)
        .split(path.delimiter)
        .map((s) => s.trim())
        .filter(Boolean);
    }
    mapInt('SHORTCUTS_HISTORY_LIMIT', (v) => { shortcuts.historyLimit = v; }, shortcuts.historyLimit, 1, 100);
    mapInt('SHORTCUTS_LOG_MAX_BYTES', (v) => { shortcuts.logMaxBytes = v; }, shortcuts.logMaxBytes, 65536, 16777216);
    mapInt('SHORTCUTS_MAX_ACTIVE', (v) => { shortcuts.maxActive = v; }, shortcuts.maxActive, 1, 32);
    mapInt('SHORTCUTS_STOP_GRACE_MS', (v) => { shortcuts.stopGraceMs = v; }, shortcuts.stopGraceMs, 0, 10000);
    mapStr('SHORTCUTS_GIT_SAFE_DIRECTORY', (v) => { shortcuts.gitSafeDirectory = v; });

    /* chat */
    const hermes = cfg.apps.chat.hermes;
    mapBool('HERMES_ENABLED', (v) => { hermes.enabled = v; });
    mapStr('HERMES_BASE_URL', (v) => { hermes.baseUrl = v; });
    mapStr('HERMES_API_KEY', (v) => { hermes.apiKey = v; });
    mapStr('HERMES_API_SERVER_KEY', (v) => { hermes.apiServerKey = v; });
    mapStr('HERMES_MODEL', (v) => { hermes.model = v; });
    mapInt('HERMES_TIMEOUT_MS', (v) => { hermes.timeoutMs = v; }, hermes.timeoutMs, 1000, 3600000);
    mapStr('HERMES_SKILLS_SNAPSHOT', (v) => { hermes.skillsSnapshot = v; });

    const usage = cfg.apps.chat.usage;
    mapBool('USAGE_ENABLED', (v) => { usage.enabled = v; });
    mapStr('DEEPSEEK_API_KEY', (v) => { usage.deepseekKey = v; });
    mapStr('DEEPSEEK_BASE_URL', (v) => { usage.deepseekBaseUrl = v; });
    mapStr('ZAI_API_KEY', (v) => { usage.zaiKey = v; });
    mapStr('ZAI_BASE_URL', (v) => { usage.zaiBaseUrl = v; });
    mapStr('USAGE_ENV_FILE', (v) => { usage.envFile = v; });
    mapInt('USAGE_TIMEOUT_MS', (v) => { usage.timeoutMs = v; }, usage.timeoutMs, 1000, 600000);

    const header =
      '# WatchDog OS configuration\n' +
      '# Migrated from .env by scripts/upgrade.mjs. Manual edits require a restart.\n' +
      '# Keep this file private (0600); do not commit it.\n';
    plan.configWrite = { content: header + stringifyYaml(cfg) };
  } else if (configExists) {
    info(`已存在 ${CONFIG_FILE}，保留现有配置不覆盖`);
  } else if (envText !== null) {
    info('未发现旧版业务配置（.env 仅含监听参数或为空），无需生成 config.yaml');
  } else {
    info('未发现 .env 与 config.yaml（全新安装或已清理），跳过配置迁移');
  }

  /* 3. .env 收窄为仅 HOST / PORT / BASE_PATH（缺失或非法时补齐） */
  const configReady = configExists || plan.configWrite !== null;
  const hasAnyNonListenerKey = Object.keys(oldEnv).some((k) => !LISTENER_KEYS.includes(k));
  const listenerComplete =
    hostValid &&
    portValid &&
    baseValid &&
    normalizeBasePath(pickedBase) === listener.basePath &&
    pickedHost === listener.host &&
    Number(pickedPort) === listener.port;
  if (configReady && envText !== null && (hasAnyNonListenerKey || !listenerComplete)) {
    const backupPath = uniqueBackupPath();
    const content =
      '# WatchDog OS 启动期监听配置（仅 HOST / PORT / BASE_PATH）\n' +
      `# 业务配置已迁移至 ${CONFIG_FILE}；旧 .env 备份：${backupPath}\n` +
      `HOST=${listener.host}\n` +
      `PORT=${listener.port}\n` +
      `BASE_PATH=${listener.basePath}\n`;
    plan.envWrite = { content, backupPath };
  }

  /* 旧 .env 中新版已移除/无对应的键提示（原值仍在备份中） */
  const unknownLegacyKeys = legacyKeys.filter((k) => !KNOWN_OLD_KEYS.has(k));
  if (unknownLegacyKeys.length > 0) {
    warn(`旧 .env 中以下键在新版无对应配置，已忽略（原值保留在备份中）：${unknownLegacyKeys.join(', ')}`);
  }

  /* 4. 账本数据目录迁移：<项目根>/bank-ledger -> ~/.watchdog-os/ledger */
  const oldLedgerDir = path.join(ROOT, 'bank-ledger');
  const newLedgerDir = path.join(USER_HOME, '.watchdog-os', 'ledger');
  const oldLedgerDbRaw = raw('LEDGER_DB');
  const ledgerSrc = oldLedgerDbRaw
    ? path.resolve(ROOT, expandHome(oldLedgerDbRaw))
    : path.join(oldLedgerDir, 'ledger.db');

  let newLedgerDbRaw = '';
  if (plan.configWrite) {
    newLedgerDbRaw = readYamlScalarPath(plan.configWrite.content, ['apps', 'ledger', 'dbPath']) || '';
  } else if (configExists) {
    try {
      const text = fs.readFileSync(CONFIG_FILE, 'utf8');
      newLedgerDbRaw = readYamlScalarPath(text, ['apps', 'ledger', 'dbPath']) || '';
    } catch (e) {
      warn(`读取 ${CONFIG_FILE} 失败，账本按默认目录处理：${e.message}`);
      newLedgerDbRaw = '';
    }
  }
  const ledgerDst = newLedgerDbRaw.trim()
    ? path.resolve(ROOT, expandHome(newLedgerDbRaw.trim()))
    : path.join(newLedgerDir, 'ledger.db');

  if (path.resolve(ledgerSrc) === path.resolve(ledgerDst)) {
    if (fs.existsSync(ledgerSrc)) info(`账本数据库路径未变化：${ledgerSrc}`);
  } else if (!fs.existsSync(ledgerSrc)) {
    if (fs.existsSync(ledgerDst)) ok(`账本数据库已在新位置：${ledgerDst}（无需重复迁移）`);
    else info(`未找到旧账本数据库 ${ledgerSrc}，跳过账本数据库迁移`);
  } else if (fs.existsSync(ledgerDst)) {
    warn(`旧账本 ${ledgerSrc} 与目标 ${ledgerDst} 同时存在，为避免覆盖已跳过迁移，请人工确认后处理`);
  } else {
    const suffixes = ['', '-wal', '-shm', '-journal'];
    const sourceFiles = suffixes.map((s) => ledgerSrc + s).filter((f) => fs.existsSync(f));
    plan.ledgerMove = {
      src: ledgerSrc,
      dst: ledgerDst,
      files: sourceFiles.map((f) => ({ src: f, dst: ledgerDst + f.slice(ledgerSrc.length) })),
    };
  }

  /* 账本分类/规则/PII 配置固定从新的 LEDGER_DIR 读取，必须一并迁移 */
  const LEDGER_META_FILES = ['categories.json', 'rules.json', 'config.example.json', 'config.json'];
  const metaFiles = [];
  for (const name of LEDGER_META_FILES) {
    const src = path.join(oldLedgerDir, name);
    const dst = path.join(newLedgerDir, name);
    if (!fs.existsSync(src)) continue;
    if (path.resolve(src) === path.resolve(dst)) continue;
    if (fs.existsSync(dst)) {
      info(`账本数据文件已在新位置，跳过：${dst}`);
      continue;
    }
    metaFiles.push({ name, src, dst });
  }
  if (metaFiles.length > 0) plan.ledgerMetaMove = { files: metaFiles };

  plan.hasChanges = Boolean(plan.configWrite || plan.envWrite || plan.ledgerMove || plan.ledgerMetaMove);
  return plan;
}

/* ---------- 执行迁移 ---------- */

function backupEnvTo(dst) {
  fs.mkdirSync(BACKUP_DIR, { recursive: true, mode: 0o700 });
  try { fs.chmodSync(BACKUP_DIR, 0o700); } catch { /* ignore */ }
  fs.copyFileSync(ENV_FILE, dst);
  try { fs.chmodSync(dst, 0o600); } catch { /* ignore */ }
}

/** 先把所有源文件复制到目标目录临时文件，再统一改名并删除源文件；失败可回滚。 */
function commitFileMoves(files, errorLabel) {
  const staged = [];
  const renamed = [];
  try {
    for (const item of files) {
      const dstDir = path.dirname(item.dst);
      fs.mkdirSync(dstDir, { recursive: true, mode: 0o700 });
      try { fs.chmodSync(dstDir, 0o700); } catch { /* ignore */ }
      if (fs.existsSync(item.dst)) throw new Error(`目标文件已存在：${item.dst}`);
      const tmpPath = path.join(dstDir, `.${path.basename(item.dst)}.upgrade-${process.pid}.tmp`);
      fs.copyFileSync(item.src, tmpPath);
      try { fs.chmodSync(tmpPath, 0o600); } catch { /* ignore */ }
      staged.push({ tmp: tmpPath, final: item.dst, src: item.src });
    }
    for (const item of staged) {
      fs.renameSync(item.tmp, item.final);
      renamed.push(item.final);
    }
  } catch (e) {
    for (const item of staged) { try { fs.rmSync(item.tmp, { force: true }); } catch { /* ignore */ } }
    for (const f of renamed) { try { fs.rmSync(f, { force: true }); } catch { /* ignore */ } }
    throw new Error(`${errorLabel}：${e.message}`);
  }
  for (const item of staged) {
    try {
      fs.unlinkSync(item.src);
    } catch (e) {
      warn(`已复制到新位置，但删除旧文件失败 ${item.src}：${e.message}`);
    }
  }
}

function applyLedgerMoves(plan) {
  if (plan.ledgerMove) {
    commitFileMoves(plan.ledgerMove.files, '账本数据库迁移失败');
    ok(`账本数据库已迁移：${plan.ledgerMove.src} -> ${plan.ledgerMove.dst}`);
  }
  if (plan.ledgerMetaMove) {
    commitFileMoves(plan.ledgerMetaMove.files, '账本数据文件迁移失败');
    const names = plan.ledgerMetaMove.files.map((f) => f.name).join(', ');
    ok(`账本数据文件已迁移：${names} -> ${path.dirname(plan.ledgerMetaMove.files[0].dst)}`);
  }
  if (plan.ledgerMove || plan.ledgerMetaMove) {
    const oldLedgerDir = path.join(ROOT, 'bank-ledger');
    if (fs.existsSync(oldLedgerDir)) {
      try {
        fs.rmdirSync(oldLedgerDir);
        info('已移除空的旧 bank-ledger 目录');
      } catch {
        info('旧 bank-ledger 目录仍保留其他文件（脚本 / CSV / 报表等），未删除');
      }
    }
  }
}

function stopServiceIfRunning() {
  const probe = spawnSync('systemctl', ['is-active', '--quiet', SERVICE], { stdio: 'ignore' });
  if (probe.error || probe.status !== 0) return false;
  info(`停止服务 ${SERVICE} ...`);
  const r = spawnSync('systemctl', ['stop', SERVICE], { stdio: 'inherit' });
  if (r.error || r.status !== 0) {
    throw new Error(`无法停止服务 ${SERVICE}，请以 root 运行或先手动停止后重试`);
  }
  return true;
}

function restartService() {
  info(`重新启动服务 ${SERVICE} ...`);
  const r = spawnSync('systemctl', ['start', SERVICE], { stdio: 'inherit' });
  if (r.error || r.status !== 0) {
    console.error(`[FAIL] ${SERVICE} 启动失败，请手动检查：systemctl status ${SERVICE}`);
    process.exitCode = 1;
    return;
  }
  ok(`${SERVICE} 已重新启动`);
}

function applyPlan(plan) {
  if (!plan.hasChanges) {
    info('无需迁移变更');
    return;
  }

  if (DRY) {
    if (plan.configWrite) {
      info(`将生成 ${CONFIG_FILE}（从旧 .env 导入 ${plan.legacyCount} 项业务配置）`);
    }
    if (plan.envWrite) {
      info(`将备份 ${ENV_FILE} -> ${plan.envWrite.backupPath}`);
      info(`将重写 ${ENV_FILE}：仅保留 HOST / PORT / BASE_PATH（缺失或非法值已补齐）`);
    }
    if (plan.ledgerMove) {
      info(`将迁移账本数据库：${plan.ledgerMove.src} -> ${plan.ledgerMove.dst}（含 ${plan.ledgerMove.files.length - 1} 个伴生文件）`);
    }
    if (plan.ledgerMetaMove) {
      const names = plan.ledgerMetaMove.files.map((f) => f.name).join(', ');
      info(`将迁移账本数据文件：${names} -> ${path.dirname(plan.ledgerMetaMove.files[0].dst)}`);
    }
    info('dry-run 完成，未修改任何文件');
    return;
  }

  let wasActive = false;
  try {
    wasActive = stopServiceIfRunning();

    if (plan.configWrite) {
      writePrivateFile(CONFIG_FILE, plan.configWrite.content);
      ok(`已生成 ${CONFIG_FILE}（从旧 .env 导入 ${plan.legacyCount} 项业务配置）`);
    }

    if (plan.envWrite) {
      backupEnvTo(plan.envWrite.backupPath);
      writePrivateFile(ENV_FILE, plan.envWrite.content);
      ok(`.env 已保存监听参数 HOST / PORT / BASE_PATH，旧文件备份：${plan.envWrite.backupPath}`);
    }

    if (plan.ledgerMove || plan.ledgerMetaMove) {
      applyLedgerMoves(plan);
    }

    ok('升级迁移完成');
  } finally {
    if (wasActive) restartService();
  }
}

/* ---------- 入口 ---------- */

let DRY = false;
for (const arg of process.argv.slice(2)) {
  if (arg === '--dry-run') DRY = true;
  else if (arg === '-h' || arg === '--help') {
    printUsage();
    process.exit(0);
  } else {
    console.error(`[FAIL] 未知参数: ${arg}`);
    printUsage(process.stderr);
    process.exit(2);
  }
}
if (DRY) info('dry-run：仅打印迁移计划，不修改文件、不操作服务');

try {
  const plan = buildPlan();
  applyPlan(plan);
} catch (e) {
  console.error(`[FAIL] ${e.message}`);
  process.exitCode = 1;
}
