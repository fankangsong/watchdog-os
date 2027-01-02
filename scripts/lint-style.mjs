#!/usr/bin/env node
/**
 * Classicy UI 样式机检：拦截偏离设计规范的写法。
 *
 * 用法：
 *   pnpm check:style            # 增量模式（默认）：只检查 git 新增/改动的 CSS；发现违规时退出码 1
 *   node scripts/lint-style.mjs --all   # 全量扫描 web/ 下所有 CSS
 *
 * 增量模式取 git 工作区相对 HEAD 的新增/修改/重命名文件与未跟踪文件；无 git 或无提交时自动回退全量。
 *
 * 规则（出处 docs/design-guide.md 与根目录 AGENTS.md）：
 *   no-hex-color    禁止十六进制颜色字面量（合法例外见 COLOR_ALLOWLIST）
 *   no-rgb-literal  禁止 rgb()/rgba() 字面量（blend 一律走 color-mix(var(--token))）
 *   no-hover        禁止 :hover 态（没有 hover，瞬时按下用 :active）
 *   no-important    禁止 !important（display:none / 动画关闭等既有合法用法放行）
 *   no-classicy-sel 禁止 .classicy* / #classicy 选择器（不为对齐像素覆盖组件库内部视觉）
 *   forbidden-mono  禁止 var(--mono-font)（Platinum 打包的 Monaco，统一走 --pt-mono-font）
 *   font-size-min   禁止小于 12px 的硬编码字号（最小字号 12px，中英文一致）
 *
 * COLOR_ALLOWLIST 是「画面内容 / 桌面外无主题」的合法例外，只豁免颜色字面量规则，
 * 其余规则（hover / important / 选择器 / 字号）照常生效：
 *   web/apps/terminal/styles.css   终端屏幕配色（xterm 画面内容，非 UI chrome）
 *   web/apps/monitor/styles.css    LCD / 仪表 canvas 固定画面色（Pictures keep the day）
 *   web/framework/SetupApp.css     登录前引导页，桌面外拿不到 Classicy 主题变量
 *   web/framework/LoginApp.css     登录前页面，桌面外拿不到 Classicy 主题变量
 */
import { readdirSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCAN_DIR = path.join(repoRoot, 'web');

/** 颜色字面量规则的豁免文件（相对 repoRoot，正斜杠）；「画面内容/桌面外无主题」例外 */
const COLOR_ALLOWLIST = new Set([
  'web/apps/terminal/styles.css',
  'web/apps/monitor/styles.css',
  'web/framework/SetupApp.css',
  'web/framework/LoginApp.css',
  // Finder 系窗口（浏览 + 预览）自带的 90s 像素值配色（--wd-fm-* 局部变量）：
  // 与 FinderBrowser/styles.css 共用同一套硬编码像素值，刻意不接 Classicy 主题 token
  'web/apps/finder/components/PreviewWindow.css',
]);

const HEX_RE = /#[0-9a-fA-F]{3,8}\b/; // 判定用无 /g（/g 的 test 会带 lastIndex 状态）
const RGB_RE = /\brgba?\(\s*\d/;
const HOVER_RE = /:hover\b/i;
const IMPORTANT_RE = /!important/;
/** 既有合法用法：隐藏元素与 reduced-motion 关动画 */
const IMPORTANT_ALLOWED_RE = /(display\s*:\s*none|animation(?:-name)?\s*:\s*none|transition\s*:\s*none)/i;
const CLASSICY_SEL_RE = /\.classicy|#classicy/i;
const FORBIDDEN_MONO_RE = /var\(\s*--mono-font\s*\)/;
/** font / font-size 声明的值里第一个 px 字号 */
const FONT_DECL_RE = /\bfont(?:-size)?\s*:\s*([^;}]+)/g;
const PX_SIZE_RE = /(\d+(?:\.\d+)?)px/;
const MIN_FONT_PX = 12;

/** 逐行剥掉 /* *\/ 注释（跨行注释状态保留），行号与原文件一致 */
function stripCssComments(text) {
  let inComment = false;
  return text.split(/\r?\n/).map((line) => {
    let out = '';
    for (let i = 0; i < line.length; i++) {
      const two = line.slice(i, i + 2);
      if (!inComment && two === '/*') { inComment = true; i++; continue; }
      if (inComment && two === '*/') { inComment = false; i++; continue; }
      if (!inComment) out += line[i];
    }
    return out;
  });
}

/** 收集目录下全部 .css（相对 repoRoot 的正斜杠路径） */
function collectCss(dir, base = '') {
  const files = [];
  for (const name of readdirSync(dir, { withFileTypes: true })) {
    const rel = base ? `${base}/${name.name}` : name.name;
    if (name.isDirectory()) files.push(...collectCss(path.join(dir, name.name), rel));
    else if (name.name.endsWith('.css')) files.push(rel);
  }
  return files.sort();
}

/**
 * git 增量：工作区相对 HEAD 新增/修改/重命名（含暂存）+ 未跟踪文件里的 CSS。
 * 已删除文件不纳入；git 不可用或无提交时返回 null（回退全量）。
 */
function changedCssFiles() {
  try {
    const opts = { cwd: repoRoot, windowsHide: true };
    const tracked = execFileSync('git', ['diff', '--name-only', '-z', '--diff-filter=ACMR', 'HEAD'], opts);
    const untracked = execFileSync('git', ['ls-files', '--others', '--exclude-standard', '-z'], opts);
    const names = Buffer.concat([tracked, untracked]).toString('utf8').split('\0').filter(Boolean);
    return names.filter((f) => f.endsWith('.css'));
  } catch {
    return null;
  }
}

/** 检查单行（已去注释）代码，返回违规 { rule, file, line, snippet } 数组 */
function checkLine(rel, lineNo, rawLine) {
  const issues = [];
  const push = (rule) => issues.push({ rule, file: rel, line: lineNo, snippet: rawLine.trim() });
  // url(#id) 片段引用与颜色无关，先移除再查颜色字面量
  const line = rawLine.replace(/url\([^)]*\)/gi, '');

  const colorAllowed = COLOR_ALLOWLIST.has(rel);
  if (!colorAllowed) {
    if (HEX_RE.test(line)) push('no-hex-color');
    if (RGB_RE.test(line)) push('no-rgb-literal');
  }
  if (HOVER_RE.test(line)) push('no-hover');
  if (IMPORTANT_RE.test(line) && !IMPORTANT_ALLOWED_RE.test(line)) push('no-important');
  if (CLASSICY_SEL_RE.test(line)) push('no-classicy-sel');
  if (FORBIDDEN_MONO_RE.test(line)) push('forbidden-mono');
  for (const m of line.matchAll(FONT_DECL_RE)) {
    const px = m[1].match(PX_SIZE_RE);
    if (px && Number.parseFloat(px[1]) < MIN_FONT_PX) {
      push('font-size-min');
      break;
    }
  }
  return issues;
}

let files;
if (process.argv.includes('--all')) {
  files = collectCss(SCAN_DIR, 'web');
} else {
  const changed = changedCssFiles();
  if (changed === null) {
    console.log('[warn] 无法读取 git 变更（未初始化仓库或无提交），回退全量扫描');
    files = collectCss(SCAN_DIR, 'web');
  } else {
    files = changed;
    if (files.length === 0) {
      console.log('[ok] git 无新增/改动的 CSS 文件，跳过检查（全量扫描加 --all）');
      process.exit(0);
    }
    console.log(`[info] 增量模式：仅检查 git 新增/改动的 ${files.length} 个 CSS 文件（全量扫描加 --all）`);
  }
}

const violations = [];
for (const rel of files) {
  const stripped = stripCssComments(readFileSync(path.join(repoRoot, rel), 'utf8'));
  stripped.forEach((line, idx) => {
    if (line.trim()) violations.push(...checkLine(rel, idx + 1, line));
  });
}

if (violations.length === 0) {
  console.log(`[ok] 已扫描 ${files.length} 个 CSS 文件，未发现偏离 Classicy 设计规范的写法`);
  process.exit(0);
}

for (const v of violations) {
  const snippet = v.snippet.length > 96 ? `${v.snippet.slice(0, 96)}…` : v.snippet;
  console.log(`${v.file}:${v.line}  [${v.rule}]  ${snippet}`);
}
const byRule = {};
for (const v of violations) byRule[v.rule] = (byRule[v.rule] ?? 0) + 1;
const summary = Object.entries(byRule).map(([rule, n]) => `${rule}×${n}`).join('，');
console.log(`\n[fail] ${files.length} 个 CSS 文件中发现 ${violations.length} 处违规（${summary}）`);
console.log('     白名单例外见脚本头 COLOR_ALLOWLIST；新增例外需在脚本内说明理由。');
process.exit(1);
