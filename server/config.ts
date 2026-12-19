/**
 * 配置模块：.env 加载（唯一配置来源）、环境变量解析、默认值、fail-fast 与 basePath 规范化。
 *
 * 配置约定：所有可配置项统一写在项目根目录的 .env 中，由 loadEnv() 读入 process.env；
 * 同名的真实环境变量优先（不被 .env 覆盖）。
 */
'use strict';

import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';

/* ---------- 配置数据形状（供各模块 import type 复用） ---------- */

/** 终端后端：auto = Windows 用 ConPTY 原生 PTY，其余平台用 ttyd；可显式覆盖 */
export type TerminalBackend = 'auto' | 'ttyd' | 'native';

/** 终端（ttyd / 原生 PTY）配置 */
export interface TerminalConfig {
  enabled: boolean;
  backend: TerminalBackend;
  ttydPath: string;
  ttydPort: number;
  ttydArgs: string[];
  cwd: string;
  wsl: boolean;
}

/** Runner：远程触发脚本任务配置 */
/** 登录审计日志配置 */
export interface AuditConfig {
  enabled: boolean;
  dir: string;
  retentionDays: number;
  maxEntries: number;
  bruteThreshold: number;
  bruteWindowMinutes: number;
  dedupeSec: number;
}

/** 编辑器草稿配置 */
export interface DraftsConfig {
  dir: string;
  maxEntries: number;
  retentionDays: number;
}

/** 压缩 / 解压（Files）配置 */
export interface ArchiveConfig {
  tarPath: string;
  unzipPath: string;
  zipPath: string;
}

/** 网络挂载（Files 的 SMB / WebDAV）配置 */
export interface MountsConfig {
  dir: string;
  autoMount: boolean;
  timeoutMs: number;
}

/** Printer：CUPS 打印机与任务监控配置 */
export interface PrinterConfig {
  enabled: boolean;
  interval: number;
  historyLimit: number;
  historyInterval: number;
  probe: string;
  usbIds: string[];
}

/** Hermes 聊天代理配置 */
export interface HermesConfig {
  enabled: boolean;
  baseUrl: string;
  apiKey: string;
  apiServerKey: string;
  model: string;
  timeoutMs: number;
  skillsSnapshotPath: string;
}

/** 大模型用量 Dashboard 配置 */
export interface UsageConfig {
  enabled: boolean;
  deepseekKey: string;
  deepseekBaseUrl: string;
  zaiKey: string;
  zaiBaseUrl: string;
  envFile: string;
  timeoutMs: number;
}

/** 财务账本（Ledger）配置 */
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

/** 快捷指令配置：显式启用 + 脚本路径白名单 */
export interface ShortcutsConfig {
  enabled: boolean;
  dir: string;
  roots: string[];
  historyLimit: number;
  logMaxBytes: number;
  maxActive: number;
  stopGraceMs: number;
}

/** 顶层配置：所有可配置项集中于此，由下面的环境变量解析逐项构造 */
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
  audit: AuditConfig;
  drafts: DraftsConfig;
  archive: ArchiveConfig;
  mounts: MountsConfig;
  printer: PrinterConfig;
  hermes: HermesConfig;
  usage: UsageConfig;
  ledger: LedgerConfig;
  shortcuts: ShortcutsConfig;
}

/* 项目根目录：.env / dist / data / bank-ledger / scripts 均以根目录定位。
   不能写死 __dirname 的层级——dev/测试经 tsx 直跑源码时 __dirname 为 <root>/server，
   build 后 node 跑产物时为 <root>/dist/server，两者差一级。改为从 __dirname 逐级向上
   查找含 package.json(name=watchdog-os) 的目录，两种场景都收敛到同一项目根。 */
function findRootDir(start: string): string {
  let dir = start;
  for (;;) {
    try {
      const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')) as { name?: string };
      if (pkg.name === 'watchdog-os') return dir;
    } catch { /* 该级无 package.json 或解析失败：继续向上 */ }
    const parent = path.dirname(dir);
    if (parent === dir) return start; // 兜底：找不到就退回起点（不应发生）
    dir = parent;
  }
}
const ROOT_DIR: string = findRootDir(__dirname);

/* .env 加载（零依赖）：写入 process.env，不覆盖已有环境变量 */
function loadEnv(): void {
  try {
    const txt = fs.readFileSync(path.join(ROOT_DIR, '.env'), 'utf8');
    for (const line of txt.split('\n')) {
      const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
      if (!m) continue;
      const val = m[2].replace(/^["']|["']$/g, '');
      if (!(m[1] in process.env)) process.env[m[1]] = val;
    }
  } catch { /* 无 .env 文件时忽略 */ }
}
loadEnv();

/* ---------- 环境变量解析辅助：统一处理缺失、类型与非法值回落 ---------- *
 * 约定：未设置与空串一律视为「未设置」并回退默认值，避免 .env 里写了空值
 * 就把配置清零（原先各分支判断不一致，PORT 甚至可能被写成 NaN）。 */

/** 取字符串；未设置或空串回退默认值 */
function envStr(name: string, def: string): string {
  const v = process.env[name];
  return v == null || v === '' ? def : v;
}

/** 取整数；非法值 [warn] 并回退默认值（避免 NaN 静默流入配置） */
function envInt(name: string, def: number): number {
  const raw = process.env[name];
  if (raw == null || raw.trim() === '') return def;
  const n = parseInt(raw.trim(), 10);
  if (!Number.isFinite(n)) {
    console.warn(`[warn] ${name}="${raw}" 非法，回退默认 ${def}`);
    return def;
  }
  return n;
}

/** 取终端后端白名单值；非法值 [warn] 后回退 auto */
function envTerminalBackend(name: string, def: TerminalBackend): TerminalBackend {
  const raw = process.env[name];
  if (raw == null || raw.trim() === '') return def;
  const v = raw.trim().toLowerCase();
  if (v === 'auto' || v === 'ttyd' || v === 'native') return v;
  console.warn(`[warn] ${name}=${raw} 非法（可选 auto / ttyd / native），回退 ${def}`);
  return def;
}

/** 取布尔；真值沿用项目既有语义：1 / true / yes / on */
function envBool(name: string, def: boolean): boolean {
  const raw = process.env[name];
  if (raw == null || raw.trim() === '') return def;
  return ['1', 'true', 'yes', 'on'].includes(raw.trim().toLowerCase());
}

/** 取整数并收敛到 [min, max]；超出范围时 [warn]（审计日志保留期 / 阈值等参数不允许多少都行） */
function envClampedInt(name: string, def: number, min: number, max: number): number {
  const n = envInt(name, def);
  const clamped = Math.min(Math.max(n, min), max);
  if (clamped !== n) {
    console.warn(`[warn] ${name}=${n} 超出允许范围，已收敛为 ${clamped}（${min}~${max}）`);
  }
  return clamped;
}

/** 取 JSON 字符串数组（用于 TTYD_ARGS / DISK_MOUNTS）；解析失败 [warn] 并回退默认值 */
function envJsonArray(name: string, def: string[]): string[] {
  const raw = process.env[name];
  if (raw == null || raw.trim() === '') return def;
  try {
    const parsed: unknown = JSON.parse(raw.trim());
    if (Array.isArray(parsed)) return parsed.map((s: unknown) => String(s).trim()).filter(Boolean);
    console.warn(`[warn] ${name} 不是 JSON 数组，回退默认 ${JSON.stringify(def)}`);
  } catch {
    console.warn(`[warn] ${name} JSON 解析失败，回退默认 ${JSON.stringify(def)}`);
  }
  return def;
}

const cfg: AppConfig = {
  /* 服务 */
  port: envInt('PORT', 3000),
  host: envStr('HOST', '0.0.0.0'),
  password: envStr('PASSWORD', ''), // 必配，缺失时下方 fail-fast
  username: envStr('LOGIN_USERNAME', ''), // 单用户登录名；留空 = 不启用用户名校验（纯密码模式），无内置默认用户名
  basePath: envStr('BASE_PATH', '/'),
  /* 监控采样的磁盘挂载点（≠ FS_ROOTS，后者是文件管理器可浏览白名单） */
  diskMounts: envJsonArray('DISK_MOUNTS', []),
  collectInterval: envInt('COLLECT_INTERVAL', 2000), // CPU / 内存采样间隔 ms
  dockerInterval: envInt('DOCKER_INTERVAL', 5000), // docker stats 刷新间隔 ms
  processInterval: envInt('PROCESS_INTERVAL', 10000), // 进程列表刷新间隔 ms
  processTopN: envInt('PROCESS_TOP_N', 50), // 进程列表返回条数（按 CPU 排序）

  /* 终端（ttyd）：仅监听 127.0.0.1 */
  terminal: {
    enabled: envBool('TERMINAL_ENABLED', false), // 需服务器安装 ttyd 或启用原生 PTY
    backend: envTerminalBackend('TTYD_BACKEND', 'auto'), // Windows 默认用 ConPTY，不依赖 mock/ttyd
    ttydPath: envStr('TTYD_PATH', 'ttyd'), // ttyd 可执行文件路径（native 模式忽略）
    ttydPort: envInt('TTYD_PORT', 7681), // 监听端口（仅本机 127.0.0.1）
    // 要运行的 shell 及参数：Windows 默认 PowerShell，cmd 可配 ["cmd.exe","/Q"]；
    // Linux/macOS 默认登录 bash（加载 ~/.profile），zsh 可配 ["zsh","-l"]。
    ttydArgs: envJsonArray('TTYD_ARGS', process.platform === 'win32' ? ['powershell.exe', '-NoLogo'] : ['bash', '-l']),
    cwd: envStr('TTYD_CWD', ''), // 终端启动工作目录；留空 = 用户主目录（支持 ~ 前缀）
    wsl: envBool('TTYD_WSL', false), // Windows 下经 WSL 运行 Linux 版 ttyd
  },

  /* 登录审计日志：登录成功/失败、登出、受保护接口 401 按本地日期分文件落盘（JSONL） */
  audit: {
    enabled: envBool('LOGIN_LOG_ENABLED', true),
    dir: envStr('LOGIN_LOG_DIR', ''), // 留空 = ~/.watchdog-os/login-log（与 data.json 同目录）
    retentionDays: envClampedInt('LOGIN_LOG_RETENTION_DAYS', 30, 1, 3650),
    maxEntries: envClampedInt('LOGIN_LOG_MAX_ENTRIES', 20000, 100, 200000), // 单次读取解析上限
    bruteThreshold: envClampedInt('LOGIN_LOG_BRUTE_THRESHOLD', 5, 2, 100), // 窗口内失败次数 → 疑似暴力破解
    bruteWindowMinutes: envClampedInt('LOGIN_LOG_BRUTE_WINDOW_MIN', 10, 1, 1440),
    dedupeSec: envClampedInt('LOGIN_LOG_401_DEDUPE_SEC', 60, 0, 3600), // 同 IP + 同路径 401 合并窗口，0 = 关闭去重
  },

  /* 编辑器草稿：自动缓存未保存内容，落盘独立目录（正文最大 2MB，不写 data.json） */
  drafts: {
    dir: envStr('DRAFT_DIR', ''), // 留空 = ~/.watchdog-os/drafts（支持 ~ 前缀）
    maxEntries: envClampedInt('DRAFT_MAX_ENTRIES', 50, 1, 500),
    retentionDays: envClampedInt('DRAFT_RETENTION_DAYS', 30, 1, 3650),
  },

  /* 压缩 / 解压（Files）：调用系统归档工具（Windows 自带 bsdtar，Linux 用 tar + unzip / zip）。
     三项留空 = 自动探测（Windows 优先 %SystemRoot%\System32\tar.exe）；非空 = 只用指定路径、不回落。 */
  archive: {
    tarPath: envStr('ARCHIVE_TAR_PATH', ''), // bsdtar / GNU tar / busybox tar 的绝对路径
    unzipPath: envStr('ARCHIVE_UNZIP_PATH', ''), // Info-ZIP unzip（busybox 亦可）
    zipPath: envStr('ARCHIVE_ZIP_PATH', ''), // Info-ZIP zip
  },

  /* 网络挂载（Files 的 SMB / WebDAV）：远程共享经系统原生 mount 挂到 mounts.dir/<id>，
     之后 Files 的 node:fs 操作对远程目录完全透明。挂载动作需 root —— 后端经 sudo -n
     调用随项目附带的 mount-helper.sh（sudoers 白名单只允许该脚本，脚本内部再校验参数）。 */
  mounts: {
    dir: envStr('MOUNTS_DIR', ''), // 挂载父目录，留空 = ~/.watchdog-os/mounts（支持 ~ 前缀）
    autoMount: envBool('MOUNTS_AUTO_MOUNT', true), // 启动时恢复标记为 autoMount 的连接
    timeoutMs: envInt('MOUNTS_TIMEOUT_MS', 30000), // 单次 mount/umount 命令超时
  },

  /* Printer：CUPS 打印机与任务监控（依赖 ipptool / lpinfo，命令缺失时 available=false） */
  printer: {
    enabled: envBool('PRINTER_ENABLED', true),
    interval: envInt('PRINTER_INTERVAL', 10000), // 采集间隔 ms
    historyLimit: envInt('PRINTER_HISTORY_LIMIT', 200), // 历史条数上限（CUPS Get-Jobs 单次最多 500）
    historyInterval: envInt('PRINTER_HISTORY_INTERVAL', 60000), // 历史采集间隔 ms（变化慢，与状态轮询解耦）
    /* USB 链路探测方式：auto=sysfs 优先、不可读才回退 lpinfo；sysfs=只读 sysfs；lpinfo=旧行为。
     * sysfs 读的是 /sys/bus/usb/devices，毫秒级且不会 detach 内核 usblp 驱动；
     * lpinfo -v 会拉起全部 backend 枚举（本机实测 2.8s）并让 usb 后端卸载/重挂 usblp。 */
    probe: envStr('PRINTER_PROBE', 'auto'),
    /* 可选：限定 VID:PID（JSON 数组，如 ["04b8:007c"]）。留空 = 自动识别打印机类接口（bInterfaceClass=07）。 */
    usbIds: envJsonArray('PRINTER_USB_IDS', []),
  },

  /* Hermes 聊天代理：转发到 OpenAI 兼容上游。apiKey 等仅服务端持有，不回传任何响应 */
  hermes: {
    enabled: envBool('HERMES_ENABLED', false),
    baseUrl: envStr('HERMES_BASE_URL', 'http://127.0.0.1:8642'),
    apiKey: envStr('HERMES_API_KEY', ''), // 上游 Bearer（可为空）
    apiServerKey: envStr('HERMES_API_SERVER_KEY', ''), // Sessions API 专用 Bearer，为空回退 apiKey
    model: envStr('HERMES_MODEL', 'hermes-agent'), // 客户端未指定 model 时注入
    timeoutMs: envInt('HERMES_TIMEOUT_MS', 300000), // agent 执行工具可能很久
    // Chat 输入框 `/` 命令源：Hermes 自动生成的 skills 快照路径（只读）
    skillsSnapshotPath: envStr('HERMES_SKILLS_SNAPSHOT', '~/.hermes/.skills_prompt_snapshot.json'),
  },
  // 大模型用量 Dashboard（余额/配额，/api/usage/* 代理；key 只存服务端，不回传前端）
  usage: {
    enabled: envBool('USAGE_ENABLED', false),
    deepseekKey: envStr('DEEPSEEK_API_KEY', ''), // DeepSeek 上游 Bearer（留空从本机 hermes 配置读取）
    deepseekBaseUrl: envStr('DEEPSEEK_BASE_URL', ''), // 留空 = hermes 配置值优先，否则官方 https://api.deepseek.com
    zaiKey: envStr('ZAI_API_KEY', ''), // 智谱（BigModel）API Key：账户余额查询用标准 API Key 即可
    zaiBaseUrl: envStr('ZAI_BASE_URL', 'https://open.bigmodel.cn'), // 国际站改 https://api.z.ai
    // 两个 key 留空时的兜底：读本机 hermes 的 .env（2026-11-01 hermes 已从 Mac 迁到本机 hermes-gateway）
    envFile: envStr('USAGE_ENV_FILE', '/root/.hermes/.env'),
    timeoutMs: envInt('USAGE_TIMEOUT_MS', 15000),
  },

  /* 财务账本（Ledger）：复用 bank-ledger/ledger.db，由 node:sqlite 直读直写。
     需要 Node >=22.5（node:sqlite 为内置实验模块）；不可用时仅账本功能 503，服务本身照常启动。 */
  ledger: {
    enabled: envBool('LEDGER_ENABLED', true),
    dbPath: envStr('LEDGER_DB', ''), // 留空 = <项目根>/bank-ledger/ledger.db
    maxImportBytes: envInt('LEDGER_MAX_IMPORT_BYTES', 8 * 1024 * 1024), // CSV 文本 / 请求体上限
    busyTimeoutMs: envInt('LEDGER_IMPORT_BUSY_TIMEOUT_MS', 5000),
    backupDir: envStr('LEDGER_BACKUP_DIR', ''), // 留空 = ~/.watchdog-os/ledger-backups
    backupKeep: envClampedInt('LEDGER_BACKUP_KEEP', 20, 1, 200),
    maxBackupBytes: envInt('LEDGER_MAX_BACKUP_BYTES', 50 * 1024 * 1024), // 上传 .db 上限
    autoBackupOnImport: envBool('LEDGER_AUTO_BACKUP_ON_IMPORT', true),
  },

  /* 快捷指令：默认关闭；启用时必须显式给出脚本路径白名单，否则 API 仍报告 disabled */
  shortcuts: {
    enabled: envBool('SHORTCUTS_ENABLED', false),
    dir: envStr('SHORTCUTS_DIR', ''), // 留空 = ~/.watchdog-os/shortcuts（支持 ~ 前缀）
    roots: envStr('SHORTCUTS_ROOTS', '')
      .split(path.delimiter)
      .map((s) => s.trim())
      .filter(Boolean),
    historyLimit: envClampedInt('SHORTCUTS_HISTORY_LIMIT', 20, 1, 100),
    logMaxBytes: envClampedInt('SHORTCUTS_LOG_MAX_BYTES', 1024 * 1024, 64 * 1024, 16 * 1024 * 1024),
    maxActive: envClampedInt('SHORTCUTS_MAX_ACTIVE', 8, 1, 32),
    stopGraceMs: envClampedInt('SHORTCUTS_STOP_GRACE_MS', 2000, 0, 10000),
  },
};

/* 访问密码 fail-fast：无内置默认口令，必须显式配置。
   历史上默认口令会让「改了配置就以为安全了」的部署直接暴露在局域网，故一律拒绝启动。 */
if (!cfg.password) {
  console.error('[fatal] 未配置访问密码：请在项目根目录 .env 或环境变量的 PASSWORD 中设置');
  process.exit(1);
}

/* basePath 规范化：必须以 / 开头，去除末尾 /（根路径保留为 '/'） */
let BASE: string = String(cfg.basePath || '/').trim();
if (!BASE.startsWith('/')) BASE = '/' + BASE;
if (BASE.length > 1 && BASE.endsWith('/')) BASE = BASE.slice(0, -1);
cfg.basePath = BASE;

/* diskMounts 缺省时按平台兜底：Windows 取项目所在盘符，POSIX 取根 */
if (!Array.isArray(cfg.diskMounts) || cfg.diskMounts.length === 0) {
  cfg.diskMounts = os.platform() === 'win32' ? [process.cwd().slice(0, 3)] : ['/'];
}

const COOKIE_NAME: string = 'sp_token';
/* 设备 ID Cookie（JS 可读，仅标识设备、非凭据）：记住密码会话用它派生设备指纹并绑定 JWT。
   前端在首屏渲染前同步写入，跨登录/登出保留，不参与鉴权旁路。 */
const DEVICE_COOKIE_NAME: string = 'sp_did';

/* JWT 签名密钥（HS256，零依赖）：独立于访问密码，必须显式配置。
   与密码解耦的原因：旧的 sha256('sysprobe::jwt::' + 密码) 派生方式下，
   任何一个泄露的 token 都能被用来离线反推密码，且弱口令可直接伪造任意会话。
   要求 ≥32 字节，把弱密钥挡在启动阶段（可用 `openssl rand -hex 32` 生成）。 */
const JWT_SECRET: string = envStr('JWT_SECRET', '');
if (Buffer.byteLength(JWT_SECRET, 'utf8') < 32) {
  console.error(
    '[fatal] JWT 签名密钥未配置或过短：请在项目根目录 .env 或环境变量的 JWT_SECRET 中' +
      '设置至少 32 字节的随机串（生成：openssl rand -hex 32）'
  );
  process.exit(1);
}

/* token 有效期（秒）：JWT_EXPIRES_IN 配置，clamp 到[300, 2592000]（5 分钟 ~ 30 天），
   非法值回退默认 24h。签发处 exp=iat+JWT_EXPIRES 与 Cookie Max-Age 同源，改这里即两者同步生效。 */
const JWT_EXPIRES_DEFAULT: number = 86400;
const JWT_EXPIRES_MIN: number = 300;
const JWT_EXPIRES_MAX: number = 2592000;
const JWT_EXPIRES: number = (() => {
  const raw = process.env.JWT_EXPIRES_IN;
  const parsed = parseInt(raw || '', 10);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    if (raw) console.warn(`[warn] JWT_EXPIRES_IN="${raw}" 非法，回退默认 ${JWT_EXPIRES_DEFAULT} 秒`);
    return JWT_EXPIRES_DEFAULT;
  }
  const clamped = Math.min(Math.max(parsed, JWT_EXPIRES_MIN), JWT_EXPIRES_MAX);
  if (clamped !== parsed) {
    console.warn(
      `[warn] JWT_EXPIRES_IN=${parsed} 超出允许范围，已收敛为 ${clamped} 秒（${JWT_EXPIRES_MIN}~${JWT_EXPIRES_MAX}）`
    );
  }
  return clamped;
})();

/* 记住密码会话有效期（秒）：勾选后签发 7 天有效的 token，绑定设备指纹。
   与 JWT_EXPIRES 同源：exp=iat+REMEMBER_EXPIRES_IN，Cookie Max-Age 亦取此值。 */
const REMEMBER_EXPIRES_DEFAULT: number = 604800; // 7 天
const REMEMBER_EXPIRES: number = (() => {
  const raw = process.env.REMEMBER_EXPIRES_IN;
  const parsed = parseInt(raw || '', 10);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    if (raw) console.warn(`[warn] REMEMBER_EXPIRES_IN="${raw}" 非法，回退默认 ${REMEMBER_EXPIRES_DEFAULT} 秒`);
    return REMEMBER_EXPIRES_DEFAULT;
  }
  const clamped = Math.min(Math.max(parsed, JWT_EXPIRES_MIN), JWT_EXPIRES_MAX);
  if (clamped !== parsed) {
    console.warn(
      `[warn] REMEMBER_EXPIRES_IN=${parsed} 超出允许范围，已收敛为 ${clamped} 秒（${JWT_EXPIRES_MIN}~${JWT_EXPIRES_MAX}）`
    );
  }
  return clamped;
})();

/* Cookie Secure 策略（COOKIE_SECURE）：
   - auto（默认）：仅当请求本身走 HTTPS（含反代标注 X-Forwarded-Proto/X-Forwarded-Ssl）时附加 Secure。
     这样 Nginx 配了 TLS 就自动收紧，而内网纯 HTTP 部署不会因 Secure Cookie 被浏览器丢弃而全面 401。
   - always：恒附加（仅在确定全站 HTTPS 时用）
   - never：恒不附加 */
const COOKIE_SECURE_MODE: 'always' | 'never' | 'auto' = (() => {
  const v = envStr('COOKIE_SECURE', 'auto').trim().toLowerCase();
  if (['1', 'true', 'yes', 'on', 'always'].includes(v)) return 'always';
  if (['0', 'false', 'no', 'off', 'never'].includes(v)) return 'never';
  if (v !== 'auto') console.warn(`[warn] COOKIE_SECURE="${v}" 无法识别，回退 auto`);
  return 'auto';
})();

/* WebSocket Origin 白名单（PUBLIC_ORIGIN）：逗号分隔多值，规范化小写并去尾部 /。
   空数组表示「仅同源」（由 router.js 的 originAllowed 按请求 Host 推导）。 */
const ORIGIN_ALLOW_LIST: string[] = envStr('PUBLIC_ORIGIN', '')
  .split(',')
  .map((s) => s.trim().replace(/\/+$/, '').toLowerCase())
  .filter(Boolean);

/* 静态目录：只服务 SPA 构建产物 dist/client/（旧版零依赖前端已移除）。
   前端产物在 dist/client，后端产物在 dist/server（不会被静态服务暴露）。
   dist/client 不存在时不静默降级，由 static.js 的 serveIndex 返回 503 + 构建提示。 */
const DIST_DIR: string = path.join(ROOT_DIR, 'dist');
const PUBLIC_DIR: string = path.join(DIST_DIR, 'client');

/* 财务账本路径：库默认复用 Python 工具链产出的 bank-ledger/ledger.db；
   备份默认放用户主目录（.gitignore 已整目录忽略 bank-ledger，备份不进版本控制）。 */
function expandHome(p: string): string {
  if (!p) return p;
  if (p === '~' || p === '~/') return os.homedir();
  if (p.startsWith('~/') || p.startsWith('~\\')) return path.join(os.homedir(), p.slice(2));
  return p;
}
const LEDGER_DIR: string = path.join(ROOT_DIR, 'bank-ledger');
const LEDGER_DB_PATH: string = path.resolve(expandHome(cfg.ledger.dbPath) || path.join(LEDGER_DIR, 'ledger.db'));
const LEDGER_BACKUP_DIR: string = path.resolve(
  expandHome(cfg.ledger.backupDir) || path.join(os.homedir(), '.watchdog-os', 'ledger-backups')
);

/* 网络挂载父目录：每个连接的挂载点为 <MOUNTS_DIR>/<id>。该目录会被并入 fs.js 的
   FS_ROOTS 白名单，故必须与用户数据同属服务进程可写位置；默认 ~/.watchdog-os/mounts。 */
const MOUNTS_DIR: string = path.resolve(expandHome(cfg.mounts.dir) || path.join(os.homedir(), '.watchdog-os', 'mounts'));

/* 快捷指令数据目录与脚本根白名单：均支持 ~ 前缀；roots 按 path.delimiter 拆分 */
const SHORTCUTS_DIR: string = path.resolve(
  expandHome(cfg.shortcuts.dir) || path.join(os.homedir(), '.watchdog-os', 'shortcuts')
);
const SHORTCUTS_ROOTS: string[] = cfg.shortcuts.roots.map((r) => path.resolve(expandHome(r))).filter(Boolean);

/* Hermes skills 快照：只读路径，支持 ~ 前缀；相对路径按项目根解析 */
const HERMES_SKILLS_SNAPSHOT_PATH: string = path.resolve(
  expandHome(cfg.hermes.skillsSnapshotPath) || path.join(os.homedir(), '.hermes', '.skills_prompt_snapshot.json')
);

export {
  ROOT_DIR,
  MOUNTS_DIR,
  HERMES_SKILLS_SNAPSHOT_PATH,
  SHORTCUTS_DIR,
  SHORTCUTS_ROOTS,
  cfg,
  BASE,
  COOKIE_NAME,
  DEVICE_COOKIE_NAME,
  JWT_SECRET,
  JWT_EXPIRES,
  REMEMBER_EXPIRES,
  COOKIE_SECURE_MODE,
  ORIGIN_ALLOW_LIST,
  DIST_DIR,
  PUBLIC_DIR,
  LEDGER_DIR,
  LEDGER_DB_PATH,
  LEDGER_BACKUP_DIR,
};
