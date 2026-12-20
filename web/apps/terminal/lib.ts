import terminalIcon from '../../assets/icons/terminal.svg?no-inline';
import { withCjkFallback } from '../../utils/fontStacks';
import type { DeepPartial, TerminalAppConfig } from '../../api';

export const APP_ID = 'srv-terminal.app';
export const APP_NAME = 'Terminal';
/** 自绘 Platinum 像素终端图标，必须带 ?no-inline（见 docs/icon-pipeline.md §6.2）。 */
export const ICON = terminalIcon;

export type TerminalTheme = 'dark' | 'light' | 'amber' | 'green';

export interface TerminalSettings {
  /** 终端字体族名（从系统字体列表选取，也允许手输）；落盘到 prefs 的 fontFamily 键 */
  fontFamily: string;
  theme: TerminalTheme;
  fontSize: number;
  copyOnSelect: boolean;
  pasteOnRightClick: boolean;
}

export const DEFAULT_SETTINGS: TerminalSettings = {
  fontFamily: 'MesloLGS NF',
  theme: 'dark',
  fontSize: 14,
  copyOnSelect: false,
  pasteOnRightClick: true,
};

export const MIN_FONT_SIZE = 10;
export const MAX_FONT_SIZE = 18;
/** 与服务端 prefs 的 fontFamily 长度上限一致，避免选到无法落盘的超长字体名 */
export const MAX_FONT_FAMILY_LENGTH = 32;

/** 历史枚举 id → 字体族名，兼容旧 data.json（当时只存 font 枚举）。 */
const LEGACY_FONT_FAMILIES: Record<string, string> = {
  meslo: 'MesloLGS NF',
  monaco: 'Monaco',
  menlo: 'Menlo',
  consolas: 'Consolas',
  courier: 'Courier New',
};

/** 本地字体 API 不可用或被拒绝时的常见等宽字体，保证仍能选字体。 */
export const FALLBACK_FONT_FAMILIES: string[] = [
  'MesloLGS NF',
  'Monaco',
  'Menlo',
  'Consolas',
  'Cascadia Mono',
  'Cascadia Code',
  'Courier New',
  'DejaVu Sans Mono',
  'Liberation Mono',
  'Noto Sans Mono',
  'SF Mono',
  'Source Code Pro',
];

/** 清掉会破坏 CSS font-family 的字符，并卡到服务端字段上限。 */
export function normalizeFontFamily(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const s = raw.trim().replace(/["'\\;{}<>]/g, '');
  return s.length > 0 && s.length <= MAX_FONT_FAMILY_LENGTH ? s : '';
}

const BASE_MONO_STACK = 'ui-monospace, SFMono-Regular, Menlo, Consolas, "Courier New"';

/**
 * 字体栈在 JS 侧拼接：xterm 用 fontFamily 直接绘制，CJK 回落沿用
 * web/utils/fontStacks.ts 的常量，不在 CSS 里另造一套回落栈。
 */
export function fontStack(family: string): string {
  const name = normalizeFontFamily(family);
  return withCjkFallback(name ? `"${name}", ${BASE_MONO_STACK}` : BASE_MONO_STACK);
}

/** 浏览器本地字体访问 API（当前 lib.dom.d.ts 尚未声明 queryLocalFonts）。 */
interface LocalFontFace {
  family: string;
}
type LocalFontsWindow = Window & {
  queryLocalFonts?: () => Promise<LocalFontFace[]>;
};

/** 从当前系统枚举字体族名；API 缺失或授权被拒时回落常见清单。 */
export async function listSystemFontFamilies(): Promise<{ families: string[]; fromSystem: boolean }> {
  const query = typeof window !== 'undefined' ? (window as LocalFontsWindow).queryLocalFonts : undefined;
  if (typeof query !== 'function') return { families: FALLBACK_FONT_FAMILIES, fromSystem: false };
  try {
    const fonts = await query.call(window);
    const families = new Set<string>();
    for (const font of fonts) {
      const name = normalizeFontFamily(font.family);
      if (name) families.add(name);
    }
    if (!families.size) return { families: FALLBACK_FONT_FAMILIES, fromSystem: false };
    return { families: [...families].sort((a, b) => a.localeCompare(b)), fromSystem: true };
  } catch {
    return { families: FALLBACK_FONT_FAMILIES, fromSystem: false };
  }
}

export const THEME_OPTIONS: { value: TerminalTheme; label: string }[] = [
  { value: 'dark', label: 'Dark' },
  { value: 'light', label: 'Light' },
  { value: 'amber', label: 'Amber' },
  { value: 'green', label: 'Green' },
];

/** 服务端偏好 → 本地设置：仅接受合法字体名 / 枚举 / 范围，历史脏数据一律回落默认值。 */
export function mergeServerSettings(base: TerminalSettings, raw: Record<string, unknown>): TerminalSettings {
  const fromFamily = normalizeFontFamily(raw.fontFamily);
  const legacy = typeof raw.font === 'string' ? LEGACY_FONT_FAMILIES[raw.font] || '' : '';
  const fontFamily = fromFamily || legacy || base.fontFamily;
  const theme = THEME_OPTIONS.some((o) => o.value === raw.theme) ? (raw.theme as TerminalTheme) : base.theme;
  const fontSize =
    typeof raw.fontSize === 'number' && Number.isInteger(raw.fontSize) && raw.fontSize >= MIN_FONT_SIZE && raw.fontSize <= MAX_FONT_SIZE
      ? raw.fontSize
      : base.fontSize;
  const copyOnSelect = typeof raw.copyOnSelect === 'boolean' ? raw.copyOnSelect : base.copyOnSelect;
  const pasteOnRightClick = typeof raw.pasteOnRightClick === 'boolean' ? raw.pasteOnRightClick : base.pasteOnRightClick;
  return { fontFamily, theme, fontSize, copyOnSelect, pasteOnRightClick };
}

/* ---------- Server 分组（config.yaml 的 apps.terminal，保存后需重启生效） ---------- */

export const SERVER_BACKEND_OPTIONS: { value: TerminalAppConfig['backend']; label: string }[] = [
  { value: 'auto', label: 'Auto' },
  { value: 'native', label: 'Native' },
  { value: 'ttyd', label: 'ttyd' },
];

/** Server 控件草稿：数字字段保留字符串以便做范围校验与错误提示。 */
export interface TerminalServerDraft {
  enabled: boolean;
  backend: TerminalAppConfig['backend'];
  ttydPath: string;
  ttydPort: string;
  ttydArgs: string;
  cwd: string;
  wsl: boolean;
  heartbeatEnabled: boolean;
  heartbeatIntervalMs: string;
}

/** 心跳间隔范围与默认值：与服务端 config 校验保持一致 */
export const MIN_HEARTBEAT_INTERVAL = 5000;
export const MAX_HEARTBEAT_INTERVAL = 600000;
export const DEFAULT_HEARTBEAT_INTERVAL = 30000;

/** Reset 使用的默认值：空路径/参数表示回退平台默认（ttyd / home / 平台 shell 参数）。 */
export const DEFAULT_SERVER_DRAFT: TerminalServerDraft = {
  enabled: true,
  backend: 'auto',
  ttydPath: '',
  ttydPort: '7681',
  ttydArgs: '',
  cwd: '',
  wsl: false,
  heartbeatEnabled: true,
  heartbeatIntervalMs: String(DEFAULT_HEARTBEAT_INTERVAL),
};

export function serverDraftFromConfig(config: TerminalAppConfig): TerminalServerDraft {
  return {
    enabled: config.enabled === true,
    backend: config.backend === 'native' || config.backend === 'ttyd' ? config.backend : 'auto',
    ttydPath: typeof config.ttydPath === 'string' ? config.ttydPath : '',
    ttydPort: String(config.ttydPort),
    ttydArgs: Array.isArray(config.ttydArgs) ? config.ttydArgs.join('\n') : '',
    cwd: typeof config.cwd === 'string' ? config.cwd : '',
    wsl: config.wsl === true,
    heartbeatEnabled: config.heartbeatEnabled !== false,
    heartbeatIntervalMs: String(
      typeof config.heartbeatIntervalMs === 'number' ? config.heartbeatIntervalMs : DEFAULT_HEARTBEAT_INTERVAL
    ),
  };
}

/** 仅打包相对已加载配置发生变化的字段；无变化返回 null（跳过 PUT）。 */
export function buildServerPatch(
  draft: TerminalServerDraft,
  base: TerminalAppConfig,
  port: number,
  args: string[],
  heartbeatIntervalMs: number
): DeepPartial<TerminalAppConfig> | null {
  const patch: DeepPartial<TerminalAppConfig> = {};
  if (draft.enabled !== base.enabled) patch.enabled = draft.enabled;
  if (draft.backend !== base.backend) patch.backend = draft.backend;
  const ttydPath = draft.ttydPath.trim();
  if (ttydPath !== base.ttydPath) patch.ttydPath = ttydPath;
  if (port !== base.ttydPort) patch.ttydPort = port;
  if (args.length !== base.ttydArgs.length || args.some((item, i) => item !== base.ttydArgs[i])) patch.ttydArgs = args;
  const cwd = draft.cwd.trim();
  if (cwd !== base.cwd) patch.cwd = cwd;
  if (draft.wsl !== base.wsl) patch.wsl = draft.wsl;
  if (draft.heartbeatEnabled !== base.heartbeatEnabled) patch.heartbeatEnabled = draft.heartbeatEnabled;
  if (heartbeatIntervalMs !== base.heartbeatIntervalMs) patch.heartbeatIntervalMs = heartbeatIntervalMs;
  return Object.keys(patch).length > 0 ? patch : null;
}

/** Use WSL 只在 Windows 客户端显示；无法判定时按非 Windows 处理。 */
export function isWindowsClient(): boolean {
  if (typeof navigator === 'undefined') return false;
  const nav = navigator as Navigator & { userAgentData?: { platform?: string } };
  const platform = nav.userAgentData?.platform || nav.platform || nav.userAgent || '';
  return /win/i.test(platform);
}

/** 前端连接状态：disabled/unavailable 由状态接口判定，connecting/error 由 WS 生命周期判定。 */
export type TerminalLinkState = 'idle' | 'connecting' | 'connected' | 'error';

export interface TerminalLink {
  state: TerminalLinkState;
  message: string;
  /** 永久性错误（终端未启用）不展示重试按钮 */
  permanent?: boolean;
}
