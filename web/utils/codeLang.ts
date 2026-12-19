/* 扩展名 → 语言包 key 的纯逻辑映射。
 * 从 CodeEditor.tsx 抽出：editor/index.tsx 只需 langKeyForPath 推断状态栏语言，
 * 若继续从 CodeEditor 导入会把整套 CodeMirror 拖进桌面首屏 chunk。
 * 本模块不含任何 CodeMirror 依赖，可安全地被编辑器外壳直接引用。 */
const EXT_LANG: Record<string, string> = {
  js: 'javascript', mjs: 'javascript', cjs: 'javascript', jsx: 'jsx',
  ts: 'typescript', mts: 'typescript', cts: 'typescript', tsx: 'tsx',
  json: 'json', jsonc: 'json', map: 'json',
  md: 'markdown', markdown: 'markdown',
  py: 'python', pyw: 'python',
  html: 'html', htm: 'html',
  css: 'css', scss: 'css', less: 'css',
  xml: 'xml', xsl: 'xml', xslt: 'xml', plist: 'xml', svg: 'xml',
  sql: 'sql',
  yml: 'yaml', yaml: 'yaml',
  c: 'c', h: 'c',
  cpp: 'cpp', cc: 'cpp', cxx: 'cpp', 'c++': 'cpp', hpp: 'cpp', hh: 'cpp', hxx: 'cpp',
  cs: 'csharp',
  java: 'java',
  go: 'go',
  rs: 'rust',
  kt: 'kotlin', kts: 'kotlin',
  swift: 'swift',
  rb: 'ruby',
  sh: 'shell', bash: 'shell', zsh: 'shell',
  lua: 'lua',
  ps1: 'powershell', psm1: 'powershell', psd1: 'powershell',
  toml: 'toml',
  scala: 'scala', sc: 'scala',
  dart: 'dart',
  r: 'r',
  pl: 'perl', pm: 'perl',
};

/** 依据文件路径推断语言包 key（无扩展名/未知类型返回 null，按纯文本处理） */
export function langKeyForPath(p: string): string | null {
  const slash = Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\'));
  const name = p.slice(slash + 1).toLowerCase();
  if (name === 'dockerfile' || name === 'containerfile' || name.startsWith('dockerfile.')) return 'dockerfile';
  const dot = p.lastIndexOf('.');
  if (dot === -1 || dot <= slash) return null;
  return EXT_LANG[p.slice(dot + 1).toLowerCase()] ?? null;
}
