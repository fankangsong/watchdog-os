/**
 * Editor 导出 API（基于系统 pandoc，零 npm 运行时依赖）：
 *   GET  /api/editor/export/status  探测 pandoc 是否可用、版本、PDF 引擎与可选格式 / 主题
 *   POST /api/editor/export         把当前 Markdown 正文导出为 PDF / DOCX / HTML / EPUB / ODT / RTF
 *
 * 输入正文由前端传入（包含未保存改动），不要求磁盘文件已保存；输出文件与路径沿用
 * /api/fs 的 apps.files.fsRoots 白名单。临时输入 / 主题 CSS / 中间产物统一放系统临时目录，
 * 成功后再原子 rename 到目标路径，失败清理，不污染目标目录。
 */
'use strict';

import { execFile } from 'node:child_process';
import { promises as fsp } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { cfg } from '../config';
import { readBody, send } from '../lib/http';
import { fsAllowed, fsResolveRaw } from './fs';
import type { Req, Res } from '../types';

type ExportFormatId = 'pdf' | 'docx' | 'html' | 'epub' | 'odt' | 'rtf';

interface ExportFormatDef {
  id: ExportFormatId;
  label: string;
  ext: string;
  /** pandoc 由 -o 扩展名推断 writer，这里仅用于校验 / 展示 */
  notes: string;
}

interface ExportThemeDef {
  id: string;
  label: string;
  description: string;
  /** pandoc --highlight-style 内置风格 */
  highlight: string;
  /** 用于 HTML / EPUB 与 HTML 型 PDF 引擎的样式表 */
  css: string;
}

interface ExportStatus {
  available: boolean;
  /** 实际调用的 pandoc（配置值或 PATH 上的 pandoc） */
  path: string;
  version: string;
  error: string;
  pdfEngine: string;
  formats: Array<{ id: ExportFormatId; label: string; ext: string; available: boolean; note: string }>;
  themes: Array<{ id: string; label: string; description: string }>;
}

const BODY_LIMIT = 8 * 1024 * 1024;
const MAX_CONTENT_BYTES = 4 * 1024 * 1024;
/** MiKTeX 首次调用可能在建立格式/字体缓存时较慢，探测超时放宽到 15s，避免误跳过 xelatex 回落到 pdflatex */
const PROBE_TIMEOUT_MS = 15000;
const STATUS_TTL_MS = 10000;

const FORMATS: ExportFormatDef[] = [
  { id: 'pdf', label: 'PDF Document', ext: '.pdf', notes: 'Requires a PDF engine (weasyprint, wkhtmltopdf, xelatex, typst…)' },
  { id: 'docx', label: 'Word Document (DOCX)', ext: '.docx', notes: '' },
  { id: 'html', label: 'HTML Document', ext: '.html', notes: '' },
  { id: 'epub', label: 'EPUB E-Book', ext: '.epub', notes: '' },
  { id: 'odt', label: 'OpenDocument Text (ODT)', ext: '.odt', notes: '' },
  { id: 'rtf', label: 'Rich Text Format (RTF)', ext: '.rtf', notes: '' },
];

const CJK_SANS = '"Noto Sans CJK SC", "PingFang SC", "Microsoft YaHei", "Hiragino Sans GB", "Segoe UI", system-ui, sans-serif';
const CJK_SERIF = '"Noto Serif CJK SC", "Songti SC", "SimSun", Georgia, "Times New Roman", serif';
const MONO = 'Consolas, "SFMono-Regular", Menlo, Monaco, "Courier New", monospace';

const BASE_PRINT_CSS = `
@page { size: A4; margin: 20mm; }
* { box-sizing: border-box; }
html { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
body { max-width: 860px; margin: 0 auto; padding: 2rem 2.5rem; }
h1, h2, h3, h4, h5, h6 { line-height: 1.3; margin: 1.4em 0 0.6em; }
p { margin: 0.65em 0; }
a { text-decoration: underline; }
img { max-width: 100%; height: auto; }
blockquote { margin: 1em 0; padding: 0.2em 1em; border-left: 4px solid currentColor; opacity: 0.85; }
pre { padding: 0.9em 1em; overflow-x: auto; font-size: 0.9em; line-height: 1.5; border-radius: 4px; }
code { font-family: ${MONO}; font-size: 0.92em; }
pre code { font-size: 1em; }
table { width: 100%; border-collapse: collapse; margin: 1em 0; }
th, td { padding: 0.4em 0.6em; border: 1px solid #c7c7c7; text-align: left; vertical-align: top; }
th { font-weight: bold; }
hr { border: 0; border-top: 1px solid #c7c7c7; margin: 2em 0; }
@media print { body { max-width: none; padding: 0; margin: 0; } }
`;

function themeCss(bodyCss: string): string {
  return `${BASE_PRINT_CSS}\n${bodyCss}\n`;
}

const THEMES: ExportThemeDef[] = [
  {
    id: 'default',
    label: 'Default',
    description: 'Clean modern typography with balanced spacing.',
    highlight: 'pygments',
    css: themeCss(`
body { font-family: ${CJK_SANS}; font-size: 15px; line-height: 1.65; color: #1d1d1f; background: #ffffff; }
h1, h2, h3, h4, h5, h6 { font-family: ${CJK_SANS}; color: #111111; font-weight: 700; }
h1 { font-size: 1.9em; padding-bottom: 0.3em; border-bottom: 1px solid #e2e2e2; }
h2 { font-size: 1.45em; padding-bottom: 0.2em; border-bottom: 1px solid #ededed; }
a { color: #0b57d0; }
blockquote { color: #555555; background: #f6f8fa; border-left-color: #0b57d0; }
pre { background: #f6f8fa; border: 1px solid #e2e2e2; }
th { background: #f3f4f6; }
`),
  },
  {
    id: 'github',
    label: 'GitHub',
    description: 'Familiar README look with GitHub-like headings and code blocks.',
    highlight: 'pygments',
    css: themeCss(`
body { font-family: ${CJK_SANS}; font-size: 15px; line-height: 1.6; color: #1f2328; background: #ffffff; }
h1, h2, h3, h4, h5, h6 { font-family: ${CJK_SANS}; color: #1f2328; font-weight: 600; }
h1, h2 { padding-bottom: 0.3em; border-bottom: 1px solid #d1d9e0; }
a { color: #0969da; }
blockquote { color: #59636e; border-left-color: #d1d9e0; }
pre { background: #f6f8fa; border: 1px solid #d1d9e0; }
code { background: #f6f8fa; padding: 0.1em 0.3em; border-radius: 3px; }
pre code { background: transparent; padding: 0; }
th { background: #f6f8fa; }
th, td { border-color: #d1d9e0; }
hr { border-top-color: #d1d9e0; }
`),
  },
  {
    id: 'academic',
    label: 'Academic',
    description: 'Serif body text, justified paragraphs and centered title for papers.',
    highlight: 'tango',
    css: themeCss(`
body { font-family: ${CJK_SERIF}; font-size: 16px; line-height: 1.75; color: #111111; background: #ffffff; text-align: justify; }
h1, h2, h3, h4, h5, h6 { font-family: ${CJK_SERIF}; color: #111111; font-weight: 700; text-align: left; }
h1 { font-size: 1.8em; text-align: center; margin-bottom: 1em; }
h2 { font-size: 1.35em; margin-top: 1.8em; }
a { color: #1a3f7a; }
blockquote { color: #333333; border-left-color: #999999; font-style: italic; }
pre { background: #f7f7f7; border: 1px solid #dddddd; font-size: 0.88em; }
code { font-family: ${MONO}; }
th { background: #f0f0f0; }
th, td { border-color: #999999; }
`),
  },
  {
    id: 'modern',
    label: 'Modern',
    description: 'Bold accent color, spacious layout and soft section cards.',
    highlight: 'kate',
    css: themeCss(`
body { font-family: ${CJK_SANS}; font-size: 15px; line-height: 1.7; color: #23272f; background: #ffffff; }
h1, h2, h3, h4, h5, h6 { font-family: ${CJK_SANS}; color: #14345c; font-weight: 700; }
h1 { font-size: 2em; letter-spacing: -0.01em; }
h2 { font-size: 1.45em; margin-top: 1.8em; padding-left: 0.6em; border-left: 4px solid #2563eb; }
a { color: #2563eb; text-decoration: none; }
blockquote { color: #334155; background: #eff6ff; border-left-color: #2563eb; border-radius: 4px; }
pre { background: #0f172a; color: #e2e8f0; border-radius: 6px; }
pre code { color: inherit; }
code { font-family: ${MONO}; }
th { background: #eff6ff; color: #14345c; }
th, td { border-color: #cbd5e1; }
`),
  },
  {
    id: 'dark',
    label: 'Dark',
    description: 'Dark background with light text, best for on-screen HTML / PDF reading.',
    highlight: 'breezedark',
    css: themeCss(`
body { font-family: ${CJK_SANS}; font-size: 15px; line-height: 1.65; color: #e6e6e6; background: #16181d; }
h1, h2, h3, h4, h5, h6 { font-family: ${CJK_SANS}; color: #ffffff; font-weight: 700; }
h1, h2 { padding-bottom: 0.3em; border-bottom: 1px solid #3a3f4b; }
a { color: #7aa7ff; }
blockquote { color: #c3c8d1; background: #1f232b; border-left-color: #7aa7ff; }
pre { background: #0d0f12; border: 1px solid #3a3f4b; color: #e6e6e6; }
code { font-family: ${MONO}; }
th { background: #252a33; }
th, td { border-color: #3a3f4b; }
hr { border-top-color: #3a3f4b; }
`),
  },
];

const HTML_PDF_ENGINES = new Set(['weasyprint', 'wkhtmltopdf', 'prince', 'pagedjs-cli']);
const LATEX_PDF_ENGINES = new Set(['xelatex', 'lualatex', 'pdflatex', 'latexmk', 'tectonic']);
const PDF_ENGINE_CANDIDATES = [
  'weasyprint',
  'wkhtmltopdf',
  'prince',
  'pagedjs-cli',
  'typst',
  'tectonic',
  'xelatex',
  'lualatex',
  'pdflatex',
];

class ExportError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function pandocBin(): string {
  const raw = String(cfg.editorExport?.pandocPath || '').trim().replace(/^"(.*)"$/, '$1');
  return raw || 'pandoc';
}

function isExecutable(bin: string, args: string[]): Promise<boolean> {
  return new Promise((resolve) => {
    execFile(bin, args, { timeout: PROBE_TIMEOUT_MS, windowsHide: true, maxBuffer: 512 * 1024 }, (err) => {
      resolve(!err);
    });
  });
}

function probePandoc(bin: string): Promise<{ ok: boolean; version: string; error: string }> {
  return new Promise((resolve) => {
    execFile(
      bin,
      ['--version'],
      { timeout: PROBE_TIMEOUT_MS, windowsHide: true, maxBuffer: 512 * 1024 },
      (err, stdout, stderr) => {
        if (!err) {
          const first = String(stdout || '').trim().split(/\r?\n/)[0] || 'pandoc';
          resolve({ ok: true, version: first, error: '' });
          return;
        }
        const e = err as NodeJS.ErrnoException & { killed?: boolean };
        let msg = 'Pandoc could not be started.';
        if (e.code === 'ENOENT') {
          msg = `Pandoc is not installed or not on PATH (${bin}). Install pandoc or set the pandoc path in Editor Settings.`;
        } else if (e.code === 'EACCES' || e.code === 'EPERM') {
          msg = `Pandoc is not executable (${bin}). Check file permissions or the configured path.`;
        } else if (e.killed) {
          msg = 'Pandoc did not respond in time.';
        } else {
          const detail = String(stderr || '').trim().split(/\r?\n/).filter(Boolean).pop();
          if (detail) msg = detail;
        }
        resolve({ ok: false, version: '', error: msg });
      }
    );
  });
}

/** 正文是否包含 CJK（中文 / 日文 / 韩文 / 全角标点）；LaTeX 引擎默认字体不含这些字形，会输出空白 */
const CJK_RE = /[\u2e80-\u30ff\u3000-\u303f\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uff00-\uffef]/;

let cjkFontCache: { value: string } | null = null;

/** 探测一个同时覆盖拉丁与 CJK 字形的系统字体（供 xelatex/lualatex 的 mainfont 使用） */
async function detectCjkFont(): Promise<string> {
  if (cjkFontCache) return cjkFontCache.value;
  let found = '';
  if (process.platform === 'win32') {
    const winDir = process.env.WINDIR || process.env.SystemRoot || 'C:\\Windows';
    const fontsDir = path.join(winDir, 'Fonts');
    const candidates: Array<[string, string[]]> = [
      ['Microsoft YaHei', ['msyh.ttc', 'msyh.ttf']],
      ['SimSun', ['simsun.ttc']],
      ['SimHei', ['simhei.ttf']],
      ['DengXian', ['Deng.ttf']],
      ['NSimSun', ['nsimsun.ttc']],
    ];
    for (const [name, files] of candidates) {
      for (const f of files) {
        if (await fsp.stat(path.join(fontsDir, f)).catch(() => null)) {
          found = name;
          break;
        }
      }
      if (found) break;
    }
  } else if (process.platform === 'darwin') {
    const candidates: Array<[string, string]> = [
      ['PingFang SC', '/System/Library/Fonts/PingFang.ttc'],
      ['Songti SC', '/System/Library/Fonts/Supplemental/Songti.ttc'],
      ['Hiragino Sans GB', '/System/Library/Fonts/Hiragino Sans GB.ttc'],
    ];
    for (const [name, file] of candidates) {
      if (await fsp.stat(file).catch(() => null)) {
        found = name;
        break;
      }
    }
  } else {
    found = await new Promise<string>((resolve) => {
      execFile(
        'fc-match',
        ['-f', '%{family}\n', ':lang=zh'],
        { timeout: 3000, windowsHide: true, maxBuffer: 256 * 1024 },
        (err, stdout) => {
          if (err) return resolve('');
          const first = String(stdout || '').trim().split(/\r?\n/)[0] || '';
          const family = first.split(',')[0].trim();
          resolve(family);
        }
      );
    });
    if (!found || !/cjk|han|hei|song|kai|yahei|wenquanyi|noto|source|droid/i.test(found)) {
      const files: Array<[string, string]> = [
        ['Noto Sans CJK SC', '/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc'],
        ['Noto Serif CJK SC', '/usr/share/fonts/opentype/noto/NotoSerifCJK-Regular.ttc'],
        ['WenQuanYi Zen Hei', '/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc'],
        ['Source Han Sans SC', '/usr/share/fonts/opentype/source-han-sans/SourceHanSansSC-Regular.otf'],
      ];
      found = '';
      for (const [name, file] of files) {
        if (await fsp.stat(file).catch(() => null)) {
          found = name;
          break;
        }
      }
    }
  }
  cjkFontCache = { value: found };
  return found;
}

/** 从 "pandoc 3.1.11" 提取主次版本号，用于判断是否支持 --embed-resources（2.19+） */
function versionAtLeast(versionText: string, major: number, minor: number): boolean {
  const m = /(\d+)\.(\d+)/.exec(versionText);
  if (!m) return true;
  const a = Number(m[1]);
  const b = Number(m[2]);
  return a > major || (a === major && b >= minor);
}

async function detectPdfEngine(): Promise<string> {
  for (const candidate of PDF_ENGINE_CANDIDATES) {
    if (await isExecutable(candidate, ['--version'])) return candidate;
  }
  return '';
}

let statusCache: { key: string; at: number; value: ExportStatus } | null = null;

async function buildStatus(force = false): Promise<ExportStatus> {
  const bin = pandocBin();
  const now = Date.now();
  if (!force && statusCache && statusCache.key === bin && now - statusCache.at < STATUS_TTL_MS) {
    return statusCache.value;
  }
  const probe = await probePandoc(bin);
  const engine = probe.ok ? await detectPdfEngine() : '';
  const formats = FORMATS.map((f) => {
    if (f.id !== 'pdf') return { id: f.id, label: f.label, ext: f.ext, available: probe.ok, note: '' };
    if (!probe.ok) return { id: f.id, label: f.label, ext: f.ext, available: false, note: f.notes };
    if (!engine) {
      return {
        id: f.id,
        label: f.label,
        ext: f.ext,
        available: false,
        note: 'No PDF engine found. Install weasyprint, wkhtmltopdf, xelatex or typst.',
      };
    }
    return { id: f.id, label: f.label, ext: f.ext, available: true, note: `PDF engine: ${engine}` };
  });
  const value: ExportStatus = {
    available: probe.ok,
    path: bin,
    version: probe.version,
    error: probe.error,
    pdfEngine: engine,
    formats,
    themes: THEMES.map((t) => ({ id: t.id, label: t.label, description: t.description })),
  };
  statusCache = { key: bin, at: now, value };
  return value;
}

function swapExt(p: string, ext: string): string {
  const base = path.basename(p);
  const i = base.lastIndexOf('.');
  const stem = i > 0 ? base.slice(0, i) : base;
  return path.join(path.dirname(p), stem + ext);
}

function runPandoc(
  bin: string,
  args: string[],
  timeoutMs: number,
  signal: AbortSignal,
  cwd?: string
): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile(
      bin,
      args,
      {
        timeout: timeoutMs,
        windowsHide: true,
        maxBuffer: 8 * 1024 * 1024,
        signal,
        ...(cwd ? { cwd } : {}),
      },
      (err, _stdout, stderr) => {
        if (!err) return resolve();
        const e = err as NodeJS.ErrnoException & { killed?: boolean };
        if (e.name === 'AbortError' || e.code === 'ABORT_ERR') {
          return reject(new ExportError(499, 'Export canceled'));
        }
        if (e.code === 'ENOENT' || e.code === 'EACCES' || e.code === 'EPERM') {
          return reject(
            new ExportError(
              503,
              `Pandoc is not available on the server (${bin}). Install pandoc or set the pandoc path in Editor Settings.`
            )
          );
        }
        if (e.killed) return reject(new ExportError(504, 'Export timed out.'));
        const lines = String(stderr || '')
          .trim()
          .split(/\r?\n/)
          .map((s) => s.trim())
          .filter(Boolean);
        const detail = lines.slice(-4).join(' ').slice(0, 600) || e.message || 'Export failed';
        return reject(new ExportError(500, detail));
      }
    );
  });
}

async function handleStatus(req: Req, res: Res, url: URL): Promise<void> {
  if ((req.method || 'GET') !== 'GET') return send(res, 404, { error: 'not found' });
  const force = url.searchParams.get('refresh') === '1';
  return send(res, 200, await buildStatus(force));
}

interface ExportRequest {
  content?: unknown;
  sourcePath?: unknown;
  format?: unknown;
  theme?: unknown;
  outputPath?: unknown;
  overwrite?: unknown;
}

async function handleExport(req: Req, res: Res): Promise<void> {
  if ((req.method || 'GET') !== 'POST') return send(res, 404, { error: 'not found' });

  let body: ExportRequest;
  try {
    body = JSON.parse((await readBody(req, BODY_LIMIT)) || '{}') as ExportRequest;
  } catch {
    throw new ExportError(400, 'Invalid request body');
  }

  const content = body.content;
  if (typeof content !== 'string' || !content.trim()) {
    throw new ExportError(400, 'Document content is empty');
  }
  if (Buffer.byteLength(content, 'utf8') > MAX_CONTENT_BYTES) {
    throw new ExportError(400, 'Document is too large to export');
  }

  const format = FORMATS.find((f) => f.id === body.format);
  if (!format) throw new ExportError(400, 'Unsupported export format');

  const theme = THEMES.find((t) => t.id === (body.theme == null ? 'default' : body.theme));
  if (!theme) throw new ExportError(400, 'Unknown export theme');

  let sourceAbs = '';
  let sourceDir = '';
  if (typeof body.sourcePath === 'string' && body.sourcePath.trim()) {
    const src = fsResolveRaw(body.sourcePath);
    if (!src || !fsAllowed(src)) throw new ExportError(403, 'Path is outside the allowed roots');
    sourceAbs = src;
    const st = await fsp.stat(src).catch(() => null);
    if (st && st.isFile()) sourceDir = path.dirname(src);
    else {
      const dirSt = await fsp.stat(path.dirname(src)).catch(() => null);
      if (dirSt && dirSt.isDirectory()) sourceDir = path.dirname(src);
    }
  }

  let outAbs = '';
  if (typeof body.outputPath === 'string' && body.outputPath.trim()) {
    outAbs = fsResolveRaw(body.outputPath) || '';
  } else if (sourceAbs) {
    outAbs = swapExt(sourceAbs, format.ext);
  }
  if (!outAbs) throw new ExportError(400, 'Output path is required');
  if (!fsAllowed(outAbs)) throw new ExportError(403, 'Path is outside the allowed roots');
  if (path.extname(outAbs).toLowerCase() !== format.ext) {
    throw new ExportError(400, `Output path must end with ${format.ext}`);
  }

  const outDir = path.dirname(outAbs);
  const dirSt = await fsp.stat(outDir).catch(() => null);
  if (!dirSt || !dirSt.isDirectory()) throw new ExportError(400, 'Output folder does not exist');
  const existing = await fsp.stat(outAbs).catch(() => null);
  if (existing && !existing.isFile()) {
    throw new ExportError(400, 'An existing item with that name is not a file');
  }
  const overwrite = body.overwrite === true;
  if (existing && !overwrite) throw new ExportError(409, 'File already exists');

  const status = await buildStatus();
  if (!status.available) throw new ExportError(503, status.error || 'Pandoc is not available on the server');
  if (format.id === 'pdf' && !status.pdfEngine) {
    throw new ExportError(
      503,
      'No PDF engine found. Install weasyprint, wkhtmltopdf, xelatex or typst on the server.'
    );
  }

  const timeoutMs = cfg.editorExport?.timeoutMs || 120000;
  const bin = pandocBin();
  const workDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'watchdog-export-'));
  const inputFile = path.join(workDir, 'input.md');
  const cssFile = path.join(workDir, 'theme.css');
  const tmpOut = path.join(
    outDir,
    `.watchdog-export-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2, 10)}${format.ext}`
  );

  const ac = new AbortController();
  const onClose = (): void => {
    if (!res.writableEnded) ac.abort();
  };
  res.on('close', onClose);

  try {
    await fsp.writeFile(inputFile, content, 'utf8');
    await fsp.writeFile(cssFile, theme.css, 'utf8');

    const args: string[] = [inputFile, '-f', 'markdown', '-o', tmpOut, '--standalone'];
    args.push('--highlight-style', theme.highlight);

    if (sourceDir) args.push('--resource-path', sourceDir);

    if (format.id === 'html') {
      args.push(versionAtLeast(status.version, 2, 19) ? '--embed-resources' : '--self-contained');
      args.push('--css', cssFile);
    } else if (format.id === 'epub') {
      args.push('--css', cssFile);
    } else if (format.id === 'pdf') {
      args.push('--pdf-engine', status.pdfEngine);
      if (HTML_PDF_ENGINES.has(status.pdfEngine)) {
        args.push('--css', cssFile);
      } else if (LATEX_PDF_ENGINES.has(status.pdfEngine)) {
        args.push('-V', 'colorlinks=true', '-V', 'geometry:margin=1in');
        // xelatex / lualatex 默认字体不含 CJK 字形：pandoc 只会打 Missing character 警告并输出
        // 看似空白的 PDF。改用系统 CJK 字体作为 mainfont（同时覆盖拉丁字符），避免空白页。
        if (
          CJK_RE.test(content) &&
          (status.pdfEngine === 'xelatex' || status.pdfEngine === 'lualatex' || status.pdfEngine === 'tectonic')
        ) {
          const cjkFont = await detectCjkFont();
          if (cjkFont) args.push('-V', `mainfont=${cjkFont}`);
        }
      }
    }

    await runPandoc(bin, args, timeoutMs, ac.signal, sourceDir || undefined);
    await fsp.rename(tmpOut, outAbs);
    const outStat = await fsp.stat(outAbs);
    return send(res, 200, {
      ok: true,
      path: outAbs,
      name: path.basename(outAbs),
      size: outStat.size,
      format: format.id,
      theme: theme.id,
    });
  } catch (e) {
    if (ac.signal.aborted) return; // 客户端已断开，无需再写响应
    throw e;
  } finally {
    res.off('close', onClose);
    await fsp.unlink(tmpOut).catch(() => {});
    await fsp.rm(workDir, { recursive: true, force: true }).catch(() => {});
  }
}

export async function editorExportRoute(req: Req, res: Res, p: string, url: URL): Promise<void> {
  try {
    if (p === '/api/editor/export/status') return await handleStatus(req, res, url);
    if (p === '/api/editor/export') return await handleExport(req, res);
    return send(res, 404, { error: 'not found' });
  } catch (e) {
    if (e instanceof ExportError) return send(res, e.status, { error: e.message });
    return send(res, 500, { error: (e as Error | undefined)?.message || 'Export failed' });
  }
}
