#!/usr/bin/env node
/**
 * git 提交检查：防止 ~/.watchdog-os/config.yaml 中的敏感值或硬编码密钥进入仓库。
 *
 * 用法：
 *   - 由 .githooks/pre-commit 自动调用（git config core.hooksPath .githooks）
 *   - 也可手动运行：node scripts/check-commit-env.mjs
 *
 * 规则：
 *   1. .env / config.yaml 被暂存 → 拦截（本地配置不入库）
 *   2. 暂存新增行中出现本地 config.yaml 的敏感字段值 → 拦截
 *   3. 暂存新增行中出现敏感字段（PASSWORD / *SECRET / *KEY / *TOKEN）的硬编码赋值 → 拦截
 *
 * 敏感字段清单来自 config.example.yaml 与本机 config.yaml 的键名并集；
 * 检测用的「值」只来自本机 config.yaml（模板文件中的空值/示例值不参与）。
 */
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import os from 'node:os';
import path from 'node:path';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CONFIG_DIR = process.env.WATCHDOG_HOME
  ? path.resolve(process.env.WATCHDOG_HOME)
  : path.join(os.homedir(), '.watchdog-os');
const CONFIG_FILE = path.join(CONFIG_DIR, 'config.yaml');
const TEMPLATE_FILE = path.join(repoRoot, 'config.example.yaml');

/** 入库的模板文件：字段名/占位示例出现是预期行为，不扫描 */
const EXCLUDED_FILES = new Set(['config.example.yaml']);

/** 敏感字段名模式 */
const SENSITIVE_KEY_RE = /(password|secret|token|api[_-]?key|apikey|apiserverkey|deepseekkey|zaikey)/i;

function isSkippableValue(v) {
  if (!v || v.length < 4) return true;
  if (/^(true|false|yes|no|on|off|null|~)$/i.test(v)) return true;
  if (/^\d+$/.test(v)) return true;
  if (/^\*+$/.test(v)) return true;
  if (v.startsWith('http://127.0.0.1') || v === 'http://127.0.0.1:631' || v === 'http://127.0.0.1:8642') return true;
  return false;
}

/** 从 YAML 文本提取 [key, value]（只需处理单行标量；足够覆盖配置模板与本机配置） */
function parseConfigYaml(file) {
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    return null;
  }
  const fields = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const m = line.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*:\s*(.*)$/);
    if (!m) continue;
    let value = m[2].trim();
    if (!value.startsWith('"') && !value.startsWith("'")) {
      const hash = value.indexOf(' #');
      if (hash !== -1) value = value.slice(0, hash).trim();
    }
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    fields.push([m[1], value]);
  }
  return fields;
}

function git(args) {
  return execFileSync('git', args, { cwd: repoRoot, encoding: 'utf8' });
}

function mask(value) {
  if (!value) return '(空)';
  if (value.length <= 6) return '*'.repeat(value.length);
  return value.slice(0, 3) + '…' + value.slice(-2);
}

function looksLikeSecretAssignment(added) {
  // 兼容 KEY=value 与 YAML/JS 风格 key: value（仅检查行首赋值）
  let m = added.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(\S.*)$/);
  if (!m) m = added.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*:\s*["']?([^\s"']+).*$/);
  if (!m) return null;
  const [, key, value] = m;
  if (!SENSITIVE_KEY_RE.test(key)) return null;
  const v = value.trim();
  if (!v || v === '""' || v === "''" || v === 'null' || v === 'undefined') return null;
  return { key, value: v };
}

function main() {
  const exampleFields = parseConfigYaml(TEMPLATE_FILE) ?? [];
  const localFields = parseConfigYaml(CONFIG_FILE) ?? [];
  const keys = new Set([...exampleFields.map(([k]) => k), ...localFields.map(([k]) => k)]);
  const sensitiveKeys = new Set([...keys].filter((k) => SENSITIVE_KEY_RE.test(k)));
  const valueFields = localFields.filter(
    ([key, value]) => SENSITIVE_KEY_RE.test(key) && !isSkippableValue(value)
  );

  let stagedFiles = '';
  try {
    stagedFiles = git(['diff', '--cached', '--name-only']);
  } catch (err) {
    console.error('[pre-commit] 无法读取暂存区（git diff --cached 失败），跳过配置检查：', err.message);
    process.exit(0);
  }
  const stagedList = stagedFiles.split(/\r?\n/);
  for (const forbidden of ['.env', 'config.yaml']) {
    if (stagedList.includes(forbidden)) {
      console.error('');
      console.error(`❌ 提交被拒绝：${forbidden} 已被暂存。`);
      console.error('   本地配置文件含密码与密钥，禁止入库。');
      console.error(`   执行: git restore --staged ${forbidden}`);
      console.error('');
      process.exit(1);
    }
  }

  const diff = git(['diff', '--cached', '--unified=0']);
  const valueHits = [];
  const assignHits = [];
  let currentFile = null;
  for (const line of diff.split(/\r?\n/)) {
    if (line.startsWith('+++ b/')) {
      currentFile = line.slice(6);
      continue;
    }
    if (!line.startsWith('+') || line.startsWith('+++')) continue;
    if (EXCLUDED_FILES.has(currentFile)) continue;
    const added = line.slice(1);
    for (const [key, value] of valueFields) {
      if (added.includes(value)) valueHits.push({ file: currentFile, key, value });
    }
    const assign = looksLikeSecretAssignment(added);
    if (assign && (sensitiveKeys.has(assign.key) || SENSITIVE_KEY_RE.test(assign.key))) {
      assignHits.push({ file: currentFile, key: assign.key, value: assign.value });
    }
  }

  if (valueHits.length > 0 || assignHits.length > 0) {
    console.error('');
    console.error('❌ 提交被拒绝：暂存内容中疑似包含本地配置敏感值或硬编码密钥');
    console.error('');
    const seen = new Set();
    for (const f of valueHits) {
      const tag = `[值泄露] ${f.file} ← ${f.key}=${mask(f.value)}`;
      if (seen.has(tag)) continue;
      seen.add(tag);
      console.error(`   ${tag}`);
    }
    for (const f of assignHits) {
      const tag = `[硬编码] ${f.file} ← ${f.key}=${mask(f.value)}`;
      if (seen.has(tag)) continue;
      seen.add(tag);
      console.error(`   ${tag}`);
    }
    console.error('');
    console.error('   请从提交中移除明文密钥，改用 config.yaml（~/.watchdog-os/）或运行时配置。');
    console.error('   或运行 node scripts/check-commit-env.mjs 复查。');
    console.error('');
    process.exit(1);
  }

  process.exit(0);
}

main();
