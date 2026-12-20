import layoutIcon from '../../assets/icons/layout.svg?no-inline';

/** 应用 id / 名称 / 图标：入口、窗口与 About 菜单共用，避免多处重复声明漂移 */
export const APP_ID = 'layout.app';
export const APP_NAME = 'Layout';
/** 应用图标：Platinum 规范自绘（窗口 + 左 / 右 / 底三面板），见 web/assets/icons/layout.svg */
export const ICON = layoutIcon;

export const MAIN_WIN_ID = 'layout-main';
export const SETTINGS_WIN_ID = 'layout-settings';

export type StartupView = 'three-pane' | 'left-main' | 'main-only';
export type SyncMode = 'manual' | 'auto' | 'on-focus';
export type PanelSide = 'left' | 'right' | 'bottom';

export interface LayoutSettings {
  workspaceName: string;
  startupView: StartupView;
  showStatusBar: boolean;
  /** 像素字符串，直接作为 --pt-ly-*-w / --pt-ly-bottom-h 使用 */
  leftWidth: string;
  rightWidth: string;
  bottomHeight: string;
  autoSave: boolean;
  refreshInterval: string;
  syncMode: SyncMode;
  showNotifications: boolean;
}

export interface SelectOption {
  value: string;
  label: string;
}

export const STARTUP_VIEW_OPTIONS: SelectOption[] = [
  { value: 'three-pane', label: 'Three Panes' },
  { value: 'left-main', label: 'Left + Main' },
  { value: 'main-only', label: 'Main Only' },
];

export const LEFT_WIDTH_OPTIONS: SelectOption[] = [
  { value: '160', label: '160 px' },
  { value: '200', label: '200 px' },
  { value: '240', label: '240 px' },
  { value: '280', label: '280 px' },
];

export const RIGHT_WIDTH_OPTIONS: SelectOption[] = [
  { value: '180', label: '180 px' },
  { value: '220', label: '220 px' },
  { value: '260', label: '260 px' },
];

export const BOTTOM_HEIGHT_OPTIONS: SelectOption[] = [
  { value: '120', label: '120 px' },
  { value: '160', label: '160 px' },
  { value: '220', label: '220 px' },
];

export const SYNC_MODE_OPTIONS: SelectOption[] = [
  { value: 'manual', label: 'Manual' },
  { value: 'auto', label: 'Automatic' },
  { value: 'on-focus', label: 'On Focus' },
];

export const DEFAULT_SETTINGS: LayoutSettings = {
  workspaceName: 'Workspace',
  startupView: 'three-pane',
  showStatusBar: true,
  leftWidth: '200',
  rightWidth: '220',
  bottomHeight: '160',
  autoSave: false,
  refreshInterval: '30',
  syncMode: 'auto',
  showNotifications: true,
};

/** 启动布局预设 → 三个面板的显隐组合（保存设置时应用） */
export function startupViewPanels(view: StartupView): {
  left: boolean;
  right: boolean;
  bottom: boolean;
} {
  if (view === 'three-pane') return { left: true, right: true, bottom: true };
  if (view === 'left-main') return { left: true, right: false, bottom: false };
  return { left: false, right: false, bottom: false };
}

export interface StatusNotice {
  text: string;
  tone: 'ok' | 'bad' | 'warn' | 'muted';
}
