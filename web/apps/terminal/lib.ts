import terminalIcon from '../../assets/icons/terminal.svg?no-inline';
import { withCjkFallback } from '../../utils/fontStacks';

export const APP_ID = 'srv-terminal.app';
export const APP_NAME = 'Terminal';
/** 自绘 Platinum 像素终端图标，必须带 ?no-inline（见 docs/icon-pipeline.md §6.2）。 */
export const ICON = terminalIcon;

export type TerminalFont = 'meslo' | 'monaco' | 'menlo' | 'consolas' | 'courier';
export type TerminalTheme = 'dark' | 'light' | 'amber' | 'green';

export interface TerminalSettings {
  font: TerminalFont;
  theme: TerminalTheme;
  fontSize: number;
  copyOnSelect: boolean;
}

export const DEFAULT_SETTINGS: TerminalSettings = {
  font: 'meslo',
  theme: 'dark',
  fontSize: 12,
  copyOnSelect: false,
};

export const MIN_FONT_SIZE = 10;
export const MAX_FONT_SIZE = 18;

/**
 * 字体栈在 JS 侧拼接：xterm 用 fontFamily 直接绘制，CJK 回落沿用
 * web/utils/fontStacks.ts 的常量，不在 CSS 里另造一套回落栈。
 */
export const FONT_STACKS: Record<TerminalFont, string> = {
  meslo: withCjkFallback('"MesloLGS NF", "Monaco", ui-monospace, SFMono-Regular, Menlo, monospace'),
  monaco: withCjkFallback('"Monaco", ui-monospace, SFMono-Regular, Menlo, monospace'),
  menlo: withCjkFallback('"Menlo", ui-monospace, SFMono-Regular, Monaco, monospace'),
  consolas: withCjkFallback('"Consolas", "Courier New", ui-monospace, monospace'),
  courier: withCjkFallback('"Courier New", ui-monospace, SFMono-Regular, monospace'),
};

export const FONT_OPTIONS: { value: TerminalFont; label: string }[] = [
  { value: 'meslo', label: 'Meslo (default)' },
  { value: 'monaco', label: 'Monaco' },
  { value: 'menlo', label: 'Menlo' },
  { value: 'consolas', label: 'Consolas' },
  { value: 'courier', label: 'Courier New' },
];

export const THEME_OPTIONS: { value: TerminalTheme; label: string }[] = [
  { value: 'dark', label: 'Dark' },
  { value: 'light', label: 'Light' },
  { value: 'amber', label: 'Amber' },
  { value: 'green', label: 'Green' },
];

/** 服务端偏好 → 本地设置：枚举 / 范围逐一校验，历史脏数据一律回落默认值。 */
export function mergeServerSettings(base: TerminalSettings, raw: Record<string, unknown>): TerminalSettings {
  const font = FONT_OPTIONS.some((o) => o.value === raw.font) ? (raw.font as TerminalFont) : base.font;
  const theme = THEME_OPTIONS.some((o) => o.value === raw.theme) ? (raw.theme as TerminalTheme) : base.theme;
  const fontSize =
    typeof raw.fontSize === 'number' && Number.isInteger(raw.fontSize) && raw.fontSize >= MIN_FONT_SIZE && raw.fontSize <= MAX_FONT_SIZE
      ? raw.fontSize
      : base.fontSize;
  const copyOnSelect = typeof raw.copyOnSelect === 'boolean' ? raw.copyOnSelect : base.copyOnSelect;
  return { font, theme, fontSize, copyOnSelect };
}

/** 前端连接状态：disabled/unavailable 由状态接口判定，connecting/error 由 WS 生命周期判定。 */
export type TerminalLinkState = 'idle' | 'connecting' | 'connected' | 'error';

export interface TerminalLink {
  state: TerminalLinkState;
  message: string;
  /** 永久性错误（终端未启用）不展示重试按钮 */
  permanent?: boolean;
}
