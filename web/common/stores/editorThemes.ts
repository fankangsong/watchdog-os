/**
 * 编辑器主题 / 字体清单（纯数据，不依赖 CodeMirror）。
 *
 * 单独成文件的原因：偏好合并逻辑（web/common/stores/editorPrefs.ts）需要按这些白名单做枚举回退，
 * 若常量留在 CodeEditor.tsx 里会把整套 CodeMirror 依赖拖进纯逻辑单测。
 */
export type EditorThemeId = 'dracula' | 'githubDark' | 'githubLight' | 'vscodeDark';

export const EDITOR_THEMES: Array<{ id: EditorThemeId; label: string }> = [
  { id: 'dracula', label: 'Dracula' },
  { id: 'githubDark', label: 'GitHub Dark' },
  { id: 'githubLight', label: 'GitHub Light' },
  { id: 'vscodeDark', label: 'VSCode Dark' },
];

/** 本地字体 API 不可用或被拒绝时的常见等宽字体，保证仍能选字体。
 *  Monaco 按设计规范（docs/design-guide.md §4）已下架，不入清单。 */
export const EDITOR_FALLBACK_FONT_FAMILIES: string[] = [
  'Consolas',
  'JetBrains Mono',
  'Source Code Pro',
  'Menlo',
  'Courier New',
  'Cascadia Mono',
  'Cascadia Code',
  'MesloLGS NF',
  'DejaVu Sans Mono',
  'Liberation Mono',
  'Noto Sans Mono',
  'SF Mono',
  'monospace',
];

/* 默认浅色：书写面是白纸，CodeMirror 主题仍可在设置面板切换（功能不删） */
export const DEFAULT_EDITOR_THEME: EditorThemeId = 'githubLight';
export const DEFAULT_EDITOR_FONT = 'Consolas';

/** 与服务端 prefs 的 fontFamily 长度上限一致，避免选到无法落盘的超长字体名。 */
export const MAX_EDITOR_FONT_FAMILY_LENGTH = 64;

/** 历史偏好里存的是整条 CSS 字体栈，读取时映射为对应的字体族名。
 *  含 Monaco 的旧栈键仅用于把历史值归一到 Menlo（Monaco 已按规范下架），不构成新使用。 */
const LEGACY_EDITOR_FONT_STACKS: Record<string, string> = {
  'Consolas, "Courier New", monospace': 'Consolas',
  '"JetBrains Mono", Consolas, monospace': 'JetBrains Mono',
  '"Source Code Pro", Consolas, monospace': 'Source Code Pro',
  'Menlo, Monaco, "Courier New", monospace': 'Menlo',
  '"Courier New", monospace': 'Courier New',
  monospace: 'monospace',
};

const INVALID_FONT_FAMILY_CHARS = /["'\\;{}<>,]/;
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

/** 严格校验字体族名（拒绝注入 CSS 的字符与超长值）；非法值回落默认字体。 */
export function pickEditorFont(raw: unknown): string {
  if (typeof raw !== 'string') return DEFAULT_EDITOR_FONT;
  const s = raw.trim();
  if (!s) return DEFAULT_EDITOR_FONT;
  const legacy = LEGACY_EDITOR_FONT_STACKS[s];
  if (legacy) return legacy;
  if (
    s.length > MAX_EDITOR_FONT_FAMILY_LENGTH ||
    INVALID_FONT_FAMILY_CHARS.test(s) ||
    CONTROL_CHARS.test(s)
  ) {
    return DEFAULT_EDITOR_FONT;
  }
  return s;
}

const GENERIC_FONT_FAMILIES = new Set([
  'monospace',
  'serif',
  'sans-serif',
  'cursive',
  'fantasy',
  'system-ui',
  'ui-monospace',
  'ui-sans-serif',
  'ui-serif',
  'ui-rounded',
  'emoji',
  'math',
  'fangsong',
]);

const BASE_MONO_STACK = 'ui-monospace, SFMono-Regular, Menlo, Consolas, "Courier New"';

/**
 * 把选中的系统字体族名拼成 CSS 字体栈（等宽栈兜底）。
 * 调用方按需再追加 web/utils/fontStacks.ts 的中文回落。
 */
export function editorFontStack(family: string): string {
  const name = pickEditorFont(family);
  const head = GENERIC_FONT_FAMILIES.has(name.toLowerCase()) ? name : `"${name}"`;
  return `${head}, ${BASE_MONO_STACK}`;
}
