#!/usr/bin/env node
/**
 * 生成新的 JWT 签名密钥并写回 ~/.watchdog-os/config.yaml（密钥轮换）。
 *
 * 用法：
 *   node scripts/rotate-jwt-secret.mjs              # 生成并写入 config.yaml
 *   node scripts/rotate-jwt-secret.mjs --dry-run    # 只生成并展示，不改文件
 *   npm run secret:rotate
 *
 * 行为：
 *   1. 生成 crypto.randomBytes(32) 的 hex 串（64 字符 = 32 字节），满足
 *      server/config.ts 对 system.auth.jwtSecret「≥32 字节」的启动校验；
 *   2. 只替换 system.auth.jwtSecret 的值，保留缩进、引号风格、行尾注释与换行风格；
 *      配置文件不存在 → 报错并提示先完成首次安装引导；
 *   3. 先写同目录临时文件再 rename，保持 0600 权限，避免写到一半留下损坏文件。
 *
 * 注意：
 *   - 轮换密钥会让所有已签发的会话令牌立即失效（用户需重新登录），不影响密码；
 *   - 生效需要重启服务（systemd: ./run.sh restart）；
 *   - 脚本不打印完整密钥，避免终端日志 / 截图泄露。
 */
import { randomBytes } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const CONFIG_DIR = process.env.WATCHDOG_HOME
  ? path.resolve(process.env.WATCHDOG_HOME)
  : path.join(os.homedir(), '.watchdog-os');
const CONFIG_FILE = path.join(CONFIG_DIR, 'config.yaml');
const SECRET_BYTES = 32;

const USAGE = `用法：node scripts/rotate-jwt-secret.mjs [--dry-run]

  --dry-run   只生成并校验新密钥，不写文件
  -h, --help  显示本帮助

生成 ${SECRET_BYTES} 字节随机密钥（hex，${SECRET_BYTES * 2} 字符），写入
${CONFIG_FILE} 的 system.auth.jwtSecret 字段。`;

function mask(value) {
  if (!value) return '(未配置)';
  if (value.length <= 8) return '*'.repeat(value.length);
  return `${value.slice(0, 4)}…${value.slice(-4)}`;
}

/** 解析旧的 jwtSecret 值（用于展示） */
function parseOldValue(rest) {
  const t = rest.trim();
  if (t.startsWith('"') || t.startsWith("'")) {
    const q = t[0];
    const end = t.indexOf(q, 1);
    return end === -1 ? t.slice(1) : t.slice(1, end);
  }
  const hash = t.indexOf(' #');
  return (hash === -1 ? t : t.slice(0, hash)).trim();
}

function writeConfig(content) {
  const tmp = `${CONFIG_FILE}.tmp-${process.pid}`;
  let mode = 0o600;
  if (existsSync(CONFIG_FILE)) {
    try {
      mode = statSync(CONFIG_FILE).mode & 0o777;
    } catch {
      // 读不到权限就沿用 600
    }
  }
  try {
    writeFileSync(tmp, content, { encoding: 'utf8', mode });
    try {
      chmodSync(tmp, 0o600);
    } catch {
      // Windows 上 chmod 近似无效，忽略
    }
    try {
      renameSync(tmp, CONFIG_FILE);
    } catch {
      // Windows 上目标被占用时 rename 可能 EPERM：直接覆盖写并清理临时文件
      writeFileSync(CONFIG_FILE, content, { encoding: 'utf8' });
      try {
        chmodSync(CONFIG_FILE, 0o600);
      } catch { /* ignore */ }
      try {
        unlinkSync(tmp);
      } catch { /* 残留临时文件不影响正确性 */ }
    }
  } catch (err) {
    try {
      unlinkSync(tmp);
    } catch { /* ignore */ }
    console.error(`❌ 写入 ${CONFIG_FILE} 失败：${err.message}`);
    process.exit(1);
  }
}

function main() {
  const argv = process.argv.slice(2);
  if (argv.includes('-h') || argv.includes('--help')) {
    console.log(USAGE);
    return;
  }
  const dryRun = argv.includes('--dry-run');
  const unknown = argv.filter((arg) => arg !== '--dry-run');
  if (unknown.length > 0) {
    console.error(`❌ 未知参数：${unknown.join(' ')}`);
    console.error(USAGE);
    process.exit(2);
  }

  const secret = randomBytes(SECRET_BYTES).toString('hex');
  console.log('');
  console.log(`🔑 新 JWT Secret：${mask(secret)}（${SECRET_BYTES} 字节，hex ${secret.length} 字符）`);
  console.log(`   目标：${CONFIG_FILE}`);

  if (!existsSync(CONFIG_FILE)) {
    if (dryRun) {
      console.log('   --dry-run：配置文件尚不存在（首次运行服务时由 Setup Assistant 创建）');
      return;
    }
    console.error('❌ 未找到 config.yaml：请先启动服务完成首次安装引导，或参照 config.example.yaml 创建配置。');
    process.exit(1);
  }

  const text = readFileSync(CONFIG_FILE, 'utf8');
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const lineRe = /^(\s*jwtSecret\s*:\s*)(.*?)(\r?)$/gm;
  let oldValue = '';
  let replaced = 0;
  let out = text.replace(lineRe, (_line, prefix, rest, cr) => {
    if (/^\s/.test(prefix) === false) return _line;
    const lead = (rest.match(/^\s*/) ?? [''])[0];
    const trimmed = rest.slice(lead.length);
    let quote = '';
    let comment = '';
    if (trimmed.startsWith('"') || trimmed.startsWith("'")) {
      quote = trimmed[0];
      const end = trimmed.indexOf(quote, 1);
      comment = end === -1 ? '' : trimmed.slice(end + 1);
    } else {
      const hash = trimmed.indexOf(' #');
      comment = hash === -1 ? '' : trimmed.slice(hash);
    }
    if (!oldValue) oldValue = parseOldValue(rest);
    replaced += 1;
    return `${prefix}${quote}${secret}${quote}${comment}${cr}`;
  });

  if (replaced === 0) {
    console.error('❌ 未找到 system.auth.jwtSecret 字段，请检查 config.yaml 结构（可参考 config.example.yaml）。');
    process.exit(1);
  }

  console.log(`   原值：${mask(oldValue)}`);
  console.log(`   动作：替换 ${replaced} 处 system.auth.jwtSecret`);

  if (dryRun) {
    console.log('   --dry-run：未写入文件');
    return;
  }

  writeConfig(out.endsWith('\n') ? out : out + eol);
  console.log('✅ 已写入。');
  console.log('   轮换密钥会让所有已签发的令牌失效（用户需重新登录），重启服务后生效。');
}

main();
