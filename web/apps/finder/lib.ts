// Finder 应用独有的常量 / 类型 / 工具 / 模块级单例。
// 注意：web/common/bridges/converterBridge.ts 故意独立声明 FINDER_* 常量破环，
// 不从此处 import，避免初始化环。
import { ClassicyIcons } from '@classicy/classicy';
import type { FsEntry } from '../../api';
import { fmtBytes } from '../../utils/format';
// 应用图标：Platinum 规范自绘 32x32 像素画（蓝紫 ramp 文件夹），应用/窗口/对话框共用
import filesIcon from '../../assets/icons/files.svg?no-inline';
export const APP_ID = 'srv-finder.app';
export const APP_NAME = 'Files';
/** 应用图标：Platinum 蓝紫 ramp 文件夹，应用/窗口/对话框共用 */
export const ICON = filesIcon;
/** 主窗口 id（根列表视图起步） */
export const MAIN_WIN_ID = 'fm-main';
export const MAX_PREVIEWS = 3;
/** 图片预览缩放范围（相对原图像素）与每次点按/滚轮的缩放倍数 */
export const ZOOM_MIN = 0.05;
export const ZOOM_MAX = 16;
export const ZOOM_STEP = 1.25;
/** 预览偏好持久化键（工具条显隐 / 正文字号 / 代码主题） */
export const PREVIEW_PREFS_KEY = 'srv-finder-preview-prefs';
/** 预览正文可选字号（与 Editor FONT_SIZES 保持一致） */
export const PREVIEW_FONT_SIZES = [10, 12, 13, 14, 16, 18, 20, 24];
export const PREVIEW_DEFAULT_FONT_SIZE = 13;
/** 新建文本文件的默认名（对话框内可改，含扩展名） */
export const DEFAULT_NEW_FILE = 'untitled.txt';
/** 视图偏好持久化键（icons | list） */
export const PREFS_KEY = 'srv-finder-prefs';
/** 收藏目标文件夹窗口计数（级联偏移，避免多窗口完全重叠） */
export let folderCascade = 0;

/** 路径 → 窗口 id 安全片段（菜单项 id / 预览窗口 id 复用） */
export function safeId(p: string): string {
  return p.replace(/[^a-zA-Z0-9_-]/g, (c) => '_' + c.charCodeAt(0).toString(36));
}

/** 收藏目标文件夹窗口 id：由路径生成——同一路径复用同一窗口（重复打开仅聚焦，不新开） */
export const folderWinId = (p: string) => `fm-folder-${safeId(p)}`;

/**
 * 主窗口导航桥：外部（FinderApp 的收藏夹列表窗口）请求主浏览窗口导航到某目录，
 * 实现「在已有窗口覆盖打开」而非新开窗口。主 FinderBrowser 常驻挂载（不随窗口
 * 关闭卸载），挂载时注册自身 navigate，请求总是可达；未注册时请求静默丢弃。
 */
export type MainNavHandler = (path: string) => void;
export let mainNavHandler: MainNavHandler | null = null;
export const requestMainNavigate = (path: string) => mainNavHandler?.(path);

export type ViewMode = 'icons' | 'list';
export type SortCol = 'name' | 'size' | 'mtime' | 'kind';

export function loadViewMode(): ViewMode {
  try {
    const raw = JSON.parse(localStorage.getItem(PREFS_KEY) || '{}') as { viewMode?: string };
    return raw.viewMode === 'list' ? 'list' : 'icons';
  } catch {
    return 'icons';
  }
}

/* ---------- 预览偏好（localStorage；损坏 / 非法值一律回落默认） ---------- */

export interface PreviewPrefs {
  /** 工具条显隐（View 菜单 Show Toolbar） */
  showToolbar: boolean;
  /** 文本 / Markdown 正文字号 */
  fontSize: number;
  /** 源码高亮主题（EDITOR_THEMES 白名单，非法值回落 dracula） */
  theme: string;
}

const PREVIEW_THEMES = new Set(['dracula', 'githubDark', 'githubLight', 'vscodeDark']);

export function loadPreviewPrefs(): PreviewPrefs {
  try {
    const j = JSON.parse(localStorage.getItem(PREVIEW_PREFS_KEY) || '{}') as {
      showToolbar?: unknown;
      fontSize?: unknown;
      theme?: unknown;
    };
    const n = typeof j.fontSize === 'number' ? j.fontSize : parseInt(String(j.fontSize), 10);
    return {
      showToolbar: typeof j.showToolbar === 'boolean' ? j.showToolbar : true,
      fontSize: PREVIEW_FONT_SIZES.includes(n) ? n : PREVIEW_DEFAULT_FONT_SIZE,
      theme: typeof j.theme === 'string' && PREVIEW_THEMES.has(j.theme) ? j.theme : 'dracula',
    };
  } catch {
    return { showToolbar: true, fontSize: PREVIEW_DEFAULT_FONT_SIZE, theme: 'dracula' };
  }
}

export function savePreviewPrefs(prefs: PreviewPrefs): void {
  try {
    localStorage.setItem(PREVIEW_PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // localStorage 不可用时忽略
  }
}

/** 文件种类：驱动行图标、种类列文案与扩展名细分映射 */
export type FileKind =
  | 'folder'
  | 'image'
  | 'text'
  | 'markdown'
  | 'script'
  | 'audio'
  | 'video'
  | 'application'
  | 'archive'
  | 'font'
  | 'document'
  | 'other';

// 扩展名 → 种类（大小写不敏感）；未命中时回退到后端 previewable 标记
export const EXT_KIND: Record<string, FileKind> = {
  png: 'image',
  jpg: 'image',
  jpeg: 'image',
  gif: 'image',
  svg: 'image',
  webp: 'image',
  bmp: 'image',
  ico: 'image',
  txt: 'text',
  md: 'markdown',
  js: 'script',
  mjs: 'script',
  cjs: 'script',
  ts: 'script',
  tsx: 'script',
  jsx: 'script',
  py: 'script',
  sh: 'script',
  bash: 'script',
  zsh: 'script',
  json: 'script',
  yaml: 'script',
  yml: 'script',
  css: 'script',
  scss: 'script',
  html: 'script',
  htm: 'script',
  xml: 'script',
  sql: 'script',
  c: 'script',
  h: 'script',
  cpp: 'script',
  hpp: 'script',
  cc: 'script',
  go: 'script',
  rs: 'script',
  java: 'script',
  rb: 'script',
  php: 'script',
  lua: 'script',
  mp3: 'audio',
  wav: 'audio',
  flac: 'audio',
  aac: 'audio',
  ogg: 'audio',
  mp4: 'video',
  mov: 'video',
  avi: 'video',
  mkv: 'video',
  app: 'application',
  exe: 'application',
  command: 'application',
  zip: 'archive',
  tar: 'archive',
  gz: 'archive',
  tgz: 'archive',
  bz2: 'archive',
  '7z': 'archive',
  rar: 'archive',
  ttf: 'font',
  otf: 'font',
  pdf: 'document',
  doc: 'document',
  docx: 'document',
  xls: 'document',
  xlsx: 'document',
  ppt: 'document',
  pptx: 'document',
  rtf: 'document',
};

export const KIND_META: Record<FileKind, { label: string; icon: string }> = {
  // 目录与应用图标同源（files.svg），与浏览视图/收藏夹/Info 里的目录像素画一致
  folder: { label: 'Folder', icon: ICON },
  image: { label: 'Picture', icon: ClassicyIcons.system.files.photo },
  text: { label: 'Text Document', icon: ClassicyIcons.system.files.fileText },
  markdown: { label: 'Markdown', icon: ClassicyIcons.system.files.note },
  script: { label: 'Script', icon: ClassicyIcons.system.files.script },
  audio: { label: 'Audio', icon: ClassicyIcons.system.files.sound },
  video: { label: 'Movie', icon: ClassicyIcons.system.files.slideshow },
  application: { label: 'Application', icon: ClassicyIcons.system.files.application },
  archive: { label: 'Archive', icon: ClassicyIcons.system.folders.compressed },
  font: { label: 'Font', icon: ClassicyIcons.system.folders.fonts },
  document: { label: 'Document', icon: ClassicyIcons.system.files.document },
  other: { label: 'Other', icon: ClassicyIcons.system.files.file },
};

export function extOf(name: string): string {
  const i = name.lastIndexOf('.');
  return i > 0 ? name.slice(i + 1).toLowerCase() : '';
}

export function kindFor(entry: FsEntry): FileKind {
  if (entry.type === 'dir') return 'folder';
  return (
    EXT_KIND[extOf(entry.name)] ??
    (entry.previewable === 'image'
      ? 'image'
      : entry.previewable === 'markdown'
        ? 'markdown'
        : entry.previewable === 'text'
          ? 'text'
          : 'other')
  );
}

export function iconFor(entry: FsEntry): string {
  return KIND_META[kindFor(entry)].icon;
}

/** 预览窗口 id：路径转安全 id */
export function winIdFor(p: string): string {
  return 'fm-preview-' + safeId(p);
}

/** 卷根（Windows 盘符 / 根斜杠）：根目录压缩必然被服务端拒绝，菜单据此置灰 */
export function isVolumeRoot(p: string): boolean {
  if (!p) return false;
  return p === '/' || /^[A-Za-z]:[\\/]?$/.test(p);
}

/** 上一级目录；根目录返回 ''（根列表视图） */
export function parentPath(p: string): string {
  const norm = p.replace(/[\\/]+$/, '');
  if (!norm) return '';
  const i = Math.max(norm.lastIndexOf('\\'), norm.lastIndexOf('/'));
  if (i < 0) return '';
  if (i === 0) return norm[0] === '/' ? '/' : '';
  if (i === 2 && /^[a-zA-Z]:$/.test(norm.slice(0, 2))) return norm.slice(0, 3);
  return norm.slice(0, i);
}

export function joinPath(dir: string, name: string): string {
  const sep = dir.includes('\\') ? '\\' : '/';
  return dir.replace(/[\\/]+$/, '') + sep + name;
}

export function baseName(p: string): string {
  const norm = p.replace(/[\\/]+$/, '');
  const i = Math.max(norm.lastIndexOf('\\'), norm.lastIndexOf('/'));
  return i >= 0 ? norm.slice(i + 1) : norm;
}

/** Finder 风格日期：今天/昨天带时间，其余带年份 */
export function fmtDate(ms: number): string {
  const d = new Date(ms);
  if (isNaN(+d)) return '—';
  const p = (n: number) => String(n).padStart(2, '0');
  const hm = `${p(d.getHours())}:${p(d.getMinutes())}`;
  const now = new Date();
  const sameDay = (a: Date, b: Date) =>
    a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  if (sameDay(d, now)) return `Today, ${hm}`;
  if (sameDay(d, new Date(now.getTime() - 86400000))) return `Yesterday, ${hm}`;
  const md = `${d.getMonth() + 1}/${d.getDate()}`;
  return `${d.getFullYear() === now.getFullYear() ? md : `${md}/${d.getFullYear()}`} ${hm}`;
}

/** Finder 风格大小：目录 dash、空文件 “zero K”（表列规则） */
export function fmtEntrySize(e: FsEntry): string {
  if (e.type === 'dir') return '—';
  if (e.size === 0) return 'zero K';
  return fmtBytes(e.size);
}

/** 卷名：卷根的尾部分隔符去掉（D:\ → D:），其余原样 */
export function entryLabel(e: FsEntry): string {
  return e.name.replace(/[\\/]+$/, '') || e.name;
}


export interface UploadTask {
  key: string;
  name: string;
  loaded: number;
  total: number;
}

/**
 * 拖拽载荷是否含「文件」（而非选区文本 / 链接）。
 * dragenter / dragover 阶段拿不到 files，只能看 types；个别浏览器在 dragenter 时
 * types 尚为空但 items 已就绪，故用 items 兜底——首个事件若被放过，后续 dragover
 * 不 preventDefault 就永远等不到 drop。
 */
export function hasFilePayload(dt: DataTransfer | null): boolean {
  if (!dt) return false;
  return Array.from(dt.types).includes('Files') || (dt.types.length === 0 && dt.items.length > 0);
}

export interface FmAlert {
  alertType: 'note' | 'caution' | 'stop';
  label: string;
  message?: string;
  /** 指定默认按钮 id；有数据丢失风险的确认必须指向安全项（Cancel） */
  defaultButtonId?: string;
  buttons: Array<{ id: string; label: string; role?: 'default' | 'cancel' | 'normal'; onClick?: () => void }>;
}

export type FmDialog =
  | { kind: 'mkdir'; value: string }
  | { kind: 'newfile'; value: string }
  | { kind: 'rename'; value: string; target: FsEntry };
/** 取下一个收藏窗口级联偏移：写操作集中在此，folderCascade 始终仅本模块一个实例 */
export function nextFolderCascade(): number {
  return folderCascade++ % 6;
}

/** 设置主窗口导航桥处理器：mainNavHandler 单例的唯一写入口 */
export function setMainNavHandler(handler: MainNavHandler | null): void {
  mainNavHandler = handler;
}
