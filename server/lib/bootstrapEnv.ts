/**
 * 启动期监听配置（HOST / PORT / BASE_PATH）：
 * 优先级：同名环境变量 > 项目根 .env（可用 WATCHDOG_ENV_FILE 覆盖路径） > config.yaml system.server（兼容回退） > 默认值。
 * 仅在进程启动时解析一次；setup 运行时配置不修改监听参数，因此首次引导完成无需重启。
 */
import fs from 'node:fs';

export const LISTENER_ENV_KEYS = ['HOST', 'PORT', 'BASE_PATH'] as const;

export type ListenerSource = 'env' | 'dotenv' | 'config' | 'default';

export interface ListenerConfig {
  host: string;
  port: number;
  basePath: string;
}

export interface ListenerSettings extends ListenerConfig {
  /** 三个字段中优先级最高的来源，供 Setup UI 展示 */
  source: ListenerSource;
  sources: {
    host: ListenerSource;
    port: ListenerSource;
    basePath: ListenerSource;
  };
}

export const DEFAULT_LISTENER: ListenerConfig = { host: '0.0.0.0', port: 3000, basePath: '/' };

function normalizeBasePath(raw: string): string {
  let s = String(raw ?? '').trim();
  if (!s) s = '/';
  if (!s.startsWith('/')) s = '/' + s;
  if (s.length > 1 && s.endsWith('/')) s = s.replace(/\/+$/, '') || '/';
  return s;
}

/** 解析 .env 文本（零依赖）：支持 export 前缀、单/双引号、未加引号值的行尾注释；不做变量展开。 */
export function parseDotEnv(text: string): Record<string, string> {
  const out: Record<string, string> = {};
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

export function loadDotEnvFile(filePath: string): Record<string, string> {
  try {
    return parseDotEnv(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return {};
  }
}

/**
 * 解析最终监听参数。opts.config 作为 env/.env 缺省时的回退（通常来自 config.yaml，Setup Mode 下为默认值）。
 * 非法 env / .env 值打 [warn] 并回退到下一优先级。
 */
export function resolveListenerSettings(opts: {
  config?: Partial<ListenerConfig>;
  envFile?: Record<string, string>;
  env?: NodeJS.ProcessEnv;
  warn?: (message: string) => void;
}): ListenerSettings {
  const env = opts.env || {};
  const file = opts.envFile || {};
  const cfg = opts.config || {};
  const warn = opts.warn || ((m: string) => console.warn(m));

  const configHost = cfg.host || DEFAULT_LISTENER.host;
  const configPort = Number.isInteger(cfg.port) && (cfg.port as number) >= 1 && (cfg.port as number) <= 65535
    ? (cfg.port as number)
    : DEFAULT_LISTENER.port;
  const configBase = cfg.basePath || DEFAULT_LISTENER.basePath;
  const hasConfig = !!cfg.host || cfg.port !== undefined || !!cfg.basePath;

  const rawPick = (key: string): { raw: string; source: ListenerSource } | null => {
    const e = env[key];
    if (e !== undefined && String(e).trim() !== '') return { raw: String(e).trim(), source: 'env' };
    const f = file[key];
    if (f !== undefined && String(f).trim() !== '') return { raw: String(f).trim(), source: 'dotenv' };
    return null;
  };

  const validateHost = (raw: string): string | null => {
    const s = raw.trim();
    if (!s || /\s/.test(s)) return null;
    return s;
  };
  const validatePort = (raw: string): number | null => {
    if (!/^\d+$/.test(raw)) return null;
    const n = Number(raw);
    return Number.isInteger(n) && n >= 1 && n <= 65535 ? n : null;
  };
  const validateBase = (raw: string): string | null => {
    const s = raw.trim();
    if (!s || /\s/.test(s)) return null;
    return normalizeBasePath(s);
  };

  const pick = <T>(
    key: 'HOST' | 'PORT' | 'BASE_PATH',
    validate: (raw: string) => T | null,
    configValue: T,
    fallback: T
  ): { value: T; source: ListenerSource } => {
    const hit = rawPick(key);
    if (hit) {
      const v = validate(hit.raw);
      if (v !== null) return { value: v, source: hit.source };
      warn(`[warn] ${key}=${JSON.stringify(hit.raw)} 非法，已忽略${hit.source === 'dotenv' ? '(.env)' : ''}`);
    }
    if (hasConfig) return { value: configValue, source: 'config' };
    return { value: fallback, source: 'default' };
  };

  const host = pick('HOST', validateHost, configHost, DEFAULT_LISTENER.host);
  const port = pick('PORT', validatePort, configPort, DEFAULT_LISTENER.port);
  const basePath = pick('BASE_PATH', validateBase, configBase, DEFAULT_LISTENER.basePath);

  const sources = { host: host.source, port: port.source, basePath: basePath.source };
  const order: ListenerSource[] = ['env', 'dotenv', 'config', 'default'];
  const source = order.find((s) => Object.values(sources).includes(s)) || 'default';

  return {
    host: host.value,
    port: port.value,
    basePath: basePath.value,
    source,
    sources,
  };
}
