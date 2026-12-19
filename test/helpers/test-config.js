/* 测试配置辅助：在系统临时目录生成隔离的 ~/.watchdog-os 配置（WATCHDOG_HOME）。
   自起服务测试通过配置文件注入配置，不再依赖 PASSWORD / JWT_SECRET / PRINTER_* 等环境变量。 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');

const DEFAULT_PASSWORD = 'test123';
const DEFAULT_JWT_SECRET = 'test-only-jwt-secret-0123456789abcdef0123456789';

function defaultConfig(overrides = {}) {
  const base = {
    system: {
      schemaVersion: 2,
      server: { port: 3000, host: '127.0.0.1', basePath: '/' },
      auth: {
        password: DEFAULT_PASSWORD,
        username: '',
        jwtSecret: DEFAULT_JWT_SECRET,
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
      editor: { drafts: { dir: '', maxEntries: 50, retentionDays: 30 } },
      converter: { bin: 'ffmpeg', timeoutMs: 120000 },
      printer: {
        enabled: true,
        intervalMs: 10000,
        historyLimit: 200,
        historyIntervalMs: 60000,
        cupsUrl: 'http://127.0.0.1:631',
        cupsUser: '',
        cupsPassword: '',
        cupsTimeoutMs: 15000,
        cupsInsecureTls: false,
      },
      ledger: {
        enabled: true,
        dbPath: '',
        maxImportBytes: 8388608,
        busyTimeoutMs: 5000,
        backupDir: '',
        backupKeep: 20,
        maxBackupBytes: 52428800,
        autoBackupOnImport: true,
      },
      terminal: {
        enabled: false,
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
        logMaxBytes: 1048576,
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
  return deepMerge(base, overrides);
}

function isPlain(v) {
  return v && typeof v === 'object' && !Array.isArray(v);
}

function deepMerge(target, patch) {
  if (!isPlain(patch)) return patch;
  const out = isPlain(target) ? { ...target } : {};
  for (const [k, v] of Object.entries(patch)) {
    if (isPlain(v) && isPlain(out[k])) out[k] = deepMerge(out[k], v);
    else out[k] = v;
  }
  return out;
}

function scalar(v) {
  if (typeof v === 'string') return JSON.stringify(v);
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  if (v === null || v === undefined) return 'null';
  throw new Error('unsupported scalar');
}

function toYaml(value, indent = 0) {
  const pad = ' '.repeat(indent);
  const lines = [];
  if (Array.isArray(value)) {
    if (value.length === 0) return '[]';
    for (const item of value) lines.push(`${pad}- ${scalar(item)}`);
    return '\n' + lines.join('\n');
  }
  if (isPlain(value)) {
    for (const [k, v] of Object.entries(value)) {
      if (Array.isArray(v)) {
        if (v.length === 0) lines.push(`${pad}${k}: []`);
        else lines.push(`${pad}${k}:` + toYaml(v, indent + 2));
      } else if (isPlain(v)) {
        lines.push(`${pad}${k}:` + toYaml(v, indent + 2));
      } else {
        lines.push(`${pad}${k}: ${scalar(v)}`);
      }
    }
    return '\n' + lines.join('\n');
  }
  return scalar(value);
}

/**
 * 创建隔离配置目录并写入 config.yaml。
 * @param {object} [overrides] 深合并进默认配置的对象
 * @param {{ rawYaml?: string }} [opts]
 */
function createTestConfig(overrides = {}, opts = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'srv-test-home-'));
  const configPath = path.join(dir, 'config.yaml');
  if (typeof opts.rawYaml === 'string') {
    fs.writeFileSync(configPath, opts.rawYaml, 'utf8');
  } else {
    const cfg = defaultConfig(overrides);
    fs.writeFileSync(configPath, '# test config\n' + toYaml(cfg).replace(/^\n/, ''), 'utf8');
  }
  return {
    dir,
    configPath,
    // 隔离宿主 shell 的 HOST / PORT / BASE_PATH 与项目根 .env，确保测试监听 config.yaml 中的端口
    env: {
      WATCHDOG_HOME: dir,
      WATCHDOG_ENV_FILE: path.join(dir, '__no_env__'),
      HOST: '',
      PORT: '',
      BASE_PATH: '',
    },
    cleanup() {
      try {
        fs.rmSync(dir, { recursive: true, force: true });
      } catch { /* ignore */ }
    },
  };
}

/** 生成普通启动 env：隔离宿主 shell 的监听环境变量与项目根 .env，确保测试使用临时 config.yaml */
function serverEnv(testConfig, extra = {}) {
  return {
    ...process.env,
    WATCHDOG_HOME: testConfig.dir,
    WATCHDOG_ENV_FILE: path.join(testConfig.dir, '__no_env__'),
    HOST: '',
    PORT: '',
    BASE_PATH: '',
    ...extra,
  };
}

module.exports = {
  DEFAULT_PASSWORD,
  DEFAULT_JWT_SECRET,
  defaultConfig,
  deepMerge,
  toYaml,
  createTestConfig,
  serverEnv,
};
