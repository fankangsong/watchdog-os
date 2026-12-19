/**
 * 通用图标清单：资源型 SVG 全部放本目录 assets/，并一律用 ?no-inline 导入，
 * 避免 Vite 内联 data URI 破坏 Classicy 的 --classicy-icon-mask。
 * 12px glyph 为 inline currentColor 组件，见 glyphs.tsx。
 */
import type { GlyphName } from './glyphs';

const assetModules = import.meta.glob<string>('./assets/*.svg', {
  eager: true,
  query: '?no-inline',
  import: 'default',
});

const asset = (name: string): string => assetModules[`./assets/${name}.svg`] ?? '';

export type IconGroup =
  | 'file' | 'edit' | 'navigate' | 'view' | 'system'
  | 'apps' | 'toolbar' | 'glyph';

/** 使用场景：图标在界面中真正被放在哪里，而不是它“是什么意思” */
export type IconScenario =
  | 'app' | 'toolbar' | 'glyph'
  | 'file' | 'edit' | 'navigate' | 'view' | 'system';

export interface IconEntry {
  id: string;
  label: string;
  group: IconGroup;
  scenario: IconScenario;
  app?: string;
  toolbar?: string;
  glyph: GlyphName;
  source32?: string;
  source16?: string;
}

type IconSeed = Omit<IconEntry, 'scenario'> & { scenario?: IconScenario };

export const ICON_SCENARIOS: Array<{
  id: IconScenario;
  label: string;
  description: string;
}> = [
  { id: 'app', label: 'App & Object Icons', description: '32×32 desktop, title bar, About and file-type display' },
  { id: 'toolbar', label: 'Toolbar Buttons', description: '16×16 icons in 22×20 bevel buttons' },
  { id: 'glyph', label: 'Glyph Buttons', description: '12px currentColor glyphs in 30px / 20px buttons' },
  { id: 'file', label: 'File Actions', description: 'New, open, save, delete, upload and download' },
  { id: 'edit', label: 'Edit Actions', description: 'Undo, redo, edit, find and search' },
  { id: 'navigate', label: 'Navigation', description: 'Home, back, up and refresh' },
  { id: 'view', label: 'View Controls', description: 'Sidebar, close, add, zoom and panel visibility' },
  { id: 'system', label: 'System Actions', description: 'Settings, run and stop' },
];

const SCENARIO_BY_GROUP: Record<IconGroup, IconScenario> = {
  file: 'file',
  edit: 'edit',
  navigate: 'navigate',
  view: 'view',
  system: 'system',
  apps: 'app',
  toolbar: 'toolbar',
  glyph: 'glyph',
};

export const ICON_GROUPS: Array<{ id: IconGroup; label: string }> = [
  { id: 'file', label: 'File' },
  { id: 'edit', label: 'Edit' },
  { id: 'navigate', label: 'Navigate' },
  { id: 'view', label: 'View' },
  { id: 'system', label: 'System' },
  { id: 'apps', label: 'App Icons' },
  { id: 'toolbar', label: 'Toolbar' },
  { id: 'glyph', label: 'Glyph' },
];

const path32 = (name: string) => `web/ui/icons/assets/${name}.svg`;

const ICON_SEEDS: IconSeed[] = [
  /* 通用操作 */
  { id: 'new', label: 'New', group: 'file', app: asset('new-32'), toolbar: asset('new-16'), glyph: 'new', source32: path32('new-32'), source16: path32('new-16') },
  { id: 'open', label: 'Open', group: 'file', app: asset('open-32'), toolbar: asset('open-16'), glyph: 'open', source32: path32('open-32'), source16: path32('open-16') },
  { id: 'save', label: 'Save', group: 'file', app: asset('save-32'), toolbar: asset('save-16'), glyph: 'save', source32: path32('save-32'), source16: path32('save-16') },
  { id: 'delete', label: 'Delete', group: 'file', app: asset('delete-32'), toolbar: asset('delete-16'), glyph: 'delete', source32: path32('delete-32'), source16: path32('delete-16') },
  { id: 'find', label: 'Find', group: 'edit', app: asset('find-32'), toolbar: asset('find-16'), glyph: 'find', source32: path32('find-32'), source16: path32('find-16') },
  { id: 'undo', label: 'Undo', group: 'edit', toolbar: asset('undo-16'), glyph: 'undo', source16: path32('undo-16') },
  { id: 'redo', label: 'Redo', group: 'edit', toolbar: asset('redo-16'), glyph: 'redo', source16: path32('redo-16') },
  { id: 'edit', label: 'Edit', group: 'edit', glyph: 'edit' },
  { id: 'home', label: 'Home', group: 'navigate', app: asset('home-32'), toolbar: asset('home-16'), glyph: 'home', source32: path32('home-32'), source16: path32('home-16') },
  { id: 'back', label: 'Back', group: 'navigate', toolbar: asset('back-16'), glyph: 'back', source16: path32('back-16') },
  { id: 'up', label: 'Up', group: 'navigate', toolbar: asset('up-16'), glyph: 'up', source16: path32('up-16') },
  { id: 'refresh', label: 'Refresh', group: 'navigate', app: asset('refresh-32'), toolbar: asset('refresh-16'), glyph: 'refresh', source32: path32('refresh-32'), source16: path32('refresh-16') },
  { id: 'sidebar', label: 'Sidebar', group: 'view', toolbar: asset('sidebar-16'), glyph: 'sidebar', source16: path32('sidebar-16') },
  { id: 'close', label: 'Close', group: 'view', toolbar: asset('close-16'), glyph: 'close', source16: path32('close-16') },
  { id: 'plus', label: 'Plus', group: 'view', toolbar: asset('plus-16'), glyph: 'plus', source16: path32('plus-16') },
  { id: 'search', label: 'Search', group: 'view', toolbar: asset('search-16'), glyph: 'search', source16: path32('search-16') },
  { id: 'settings', label: 'Settings', group: 'system', app: asset('settings-32'), toolbar: asset('settings-16'), glyph: 'settings', source32: path32('settings-32'), source16: path32('settings-16') },
  { id: 'run', label: 'Run', group: 'system', glyph: 'run' },
  { id: 'stop', label: 'Stop', group: 'system', glyph: 'stop' },
  { id: 'zoom-in', label: 'Zoom In', group: 'view', toolbar: asset('fm-zoom-in'), glyph: 'zoom-in', source16: path32('fm-zoom-in') },
  { id: 'zoom-out', label: 'Zoom Out', group: 'view', toolbar: asset('fm-zoom-out'), glyph: 'zoom-out', source16: path32('fm-zoom-out') },
  { id: 'upload', label: 'Upload', group: 'file', glyph: 'upload' },
  { id: 'download', label: 'Download', group: 'file', glyph: 'download' },

  /* demo 的 32×32 应用 / 对象图标 */
  { id: 'activity-app', label: 'Activity Monitor', group: 'apps', app: asset('activity'), glyph: 'refresh', source32: path32('activity') },
  { id: 'agents', label: 'Agents', group: 'apps', app: asset('agents'), glyph: 'settings', source32: path32('agents') },
  { id: 'analytics', label: 'Analytics', group: 'apps', app: asset('analytics'), glyph: 'find', source32: path32('analytics') },
  { id: 'chat-app', label: 'Chat', group: 'apps', app: asset('chat'), glyph: 'search', source32: path32('chat') },
  { id: 'converter-app', label: 'Converter', group: 'apps', app: asset('converter'), glyph: 'refresh', source32: path32('converter') },
  { id: 'darkroom', label: 'Darkroom', group: 'apps', app: asset('darkroom'), glyph: 'find', source32: path32('darkroom') },
  { id: 'dict', label: 'Dictionary', group: 'apps', app: asset('dict'), glyph: 'find', source32: path32('dict') },
  { id: 'editor-app', label: 'Editor', group: 'apps', app: asset('editor'), glyph: 'edit', source32: path32('editor') },
  { id: 'files-app', label: 'Files', group: 'apps', app: asset('files'), glyph: 'open', source32: path32('files') },
  { id: 'hub', label: 'Hub', group: 'apps', app: asset('hub'), glyph: 'home', source32: path32('hub') },
  { id: 'ledger-app', label: 'Ledger', group: 'apps', app: asset('ledger'), glyph: 'save', source32: path32('ledger') },
  { id: 'macos9', label: 'Mac OS 9', group: 'apps', app: asset('macos9'), glyph: 'home', source32: path32('macos9') },
  { id: 'printer-app', label: 'Printer', group: 'apps', app: asset('printer'), glyph: 'save', source32: path32('printer') },
  { id: 'solana', label: 'Solana', group: 'apps', app: asset('solana'), glyph: 'refresh', source32: path32('solana') },
  { id: 'terminal-app', label: 'Terminal', group: 'apps', app: asset('terminal'), glyph: 'run', source32: path32('terminal') },
  { id: 'trash-app', label: 'Trash', group: 'apps', app: asset('trash'), glyph: 'delete', source32: path32('trash') },
  { id: 'watchdog-app', label: 'WatchDog OS', group: 'apps', app: asset('watchdog'), glyph: 'home', source32: path32('watchdog') },
  { id: 'welcome', label: 'Welcome', group: 'apps', app: asset('welcome'), glyph: 'home', source32: path32('welcome') },
  { id: 'watchdog-logo', label: 'WatchDog Logo', group: 'apps', app: asset('watchdog-logo'), glyph: 'home', source32: path32('watchdog-logo') },
  { id: 'shortcuts-app', label: 'Shortcuts', group: 'apps', app: asset('shortcuts'), glyph: 'run', source32: path32('shortcuts') },

  /* demo 的 16×16 工具栏 / 迷你图标 */
  { id: 'ed-open', label: 'Open (Editor)', group: 'toolbar', toolbar: asset('ed-open'), glyph: 'open', source16: path32('ed-open') },
  { id: 'ed-save', label: 'Save (Editor)', group: 'toolbar', toolbar: asset('ed-save'), glyph: 'save', source16: path32('ed-save') },
  { id: 'ed-undo', label: 'Undo (Editor)', group: 'toolbar', toolbar: asset('ed-undo'), glyph: 'undo', source16: path32('ed-undo') },
  { id: 'ed-redo', label: 'Redo (Editor)', group: 'toolbar', toolbar: asset('ed-redo'), glyph: 'redo', source16: path32('ed-redo') },
  { id: 'ed-find', label: 'Find (Editor)', group: 'toolbar', toolbar: asset('ed-find'), glyph: 'find', source16: path32('ed-find') },
  { id: 'fm-sidebar', label: 'Sidebar (Files)', group: 'toolbar', toolbar: asset('fm-sidebar'), glyph: 'sidebar', source16: path32('fm-sidebar') },
  { id: 'fm-back', label: 'Back (Files)', group: 'toolbar', toolbar: asset('fm-back'), glyph: 'back', source16: path32('fm-back') },
  { id: 'fm-up', label: 'Up (Files)', group: 'toolbar', toolbar: asset('fm-up'), glyph: 'up', source16: path32('fm-up') },
  { id: 'fm-fav', label: 'Favorites (Files)', group: 'toolbar', toolbar: asset('fm-fav'), glyph: 'plus', source16: path32('fm-fav') },
  { id: 'fm-fit', label: 'Fit (Files)', group: 'toolbar', toolbar: asset('fm-fit'), glyph: 'plus', source16: path32('fm-fit') },
  { id: 'fm-actual', label: 'Actual Size (Files)', group: 'toolbar', toolbar: asset('fm-actual'), glyph: 'stop', source16: path32('fm-actual') },
  { id: 'fm-hidden', label: 'Hidden (Files)', group: 'toolbar', toolbar: asset('fm-hidden'), glyph: 'sidebar', source16: path32('fm-hidden') },
  { id: 'fm-refresh', label: 'Refresh (Files)', group: 'toolbar', toolbar: asset('fm-refresh'), glyph: 'refresh', source16: path32('fm-refresh') },
  { id: 'fm-viewlist', label: 'View List (Files)', group: 'toolbar', toolbar: asset('fm-viewlist'), glyph: 'search', source16: path32('fm-viewlist') },
  { id: 'home-demo', label: 'Home (Files)', group: 'toolbar', toolbar: asset('home'), glyph: 'home', source16: path32('home') },
  { id: 'chat-new', label: 'New Chat', group: 'toolbar', toolbar: asset('chat-new'), glyph: 'plus', source16: path32('chat-new') },
  { id: 'chat-delete', label: 'Delete Chat', group: 'toolbar', toolbar: asset('chat-delete'), glyph: 'delete', source16: path32('chat-delete') },
  { id: 'sign-out', label: 'Sign Out', group: 'toolbar', toolbar: asset('sign-out'), glyph: 'back', source16: path32('sign-out') },
  { id: 'look-sun', label: 'Light', group: 'toolbar', toolbar: asset('look-sun'), glyph: 'plus', source16: path32('look-sun') },
  { id: 'look-moon', label: 'Dark', group: 'toolbar', toolbar: asset('look-moon'), glyph: 'stop', source16: path32('look-moon') },
  { id: 'look-auto', label: 'Auto', group: 'toolbar', toolbar: asset('look-auto'), glyph: 'refresh', source16: path32('look-auto') },
  { id: 'cloud16', label: 'Cloudflare', group: 'toolbar', toolbar: asset('cloud16'), glyph: 'refresh', source16: path32('cloud16') },
  { id: 'monitor16', label: 'System Monitor', group: 'toolbar', toolbar: asset('monitor16'), glyph: 'find', source16: path32('monitor16') },
  { id: 'open-monitor16', label: 'Open Monitor', group: 'toolbar', toolbar: asset('open-monitor16'), glyph: 'find', source16: path32('open-monitor16') },
  { id: 'icons-app', label: 'Icons', group: 'apps', app: asset('icons-app-32'), glyph: 'plus', source32: path32('icons-app-32') },
];

export const ICON_REGISTRY: IconEntry[] = ICON_SEEDS.map((entry) => ({
  ...entry,
  scenario: entry.scenario ?? SCENARIO_BY_GROUP[entry.group],
}));

export const ICON_BY_ID = new Map(ICON_REGISTRY.map((entry) => [entry.id, entry]));
