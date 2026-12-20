// Editor 应用特有常量、类型与工具函数。
// 应用 id / 名称 / 图标 / 窗口 id / 联动事件与 pendingPath 由 common/bridges/editorBridge 统一提供，勿在此重复声明。
import {
  DEFAULT_PREFS,
  parseStoredPrefs,
} from '../../common/stores/editorPrefs';
import type { EditorPrefs } from '../../common/stores/editorPrefs';

export const PREFS_KEY = 'srv-editor-prefs';
export const RECENT_KEY = 'srv-editor-recent';
export const FONT_SIZES = [10, 12, 13, 14, 16, 18, 20, 24];
/* 与后端 DRAFT 上限 / FS_MAX_TEXT 对齐：超过 2MB 的文件本来也打不开，粘贴超限时跳过缓存 */
export const DRAFT_MAX_CHARS = 2 * 1024 * 1024;

/* 首屏兜底：localStorage 里上次的偏好（服务端值到达前先渲染，避免闪烁） */
export function loadPrefs(): EditorPrefs {
  try {
    return parseStoredPrefs(localStorage.getItem(PREFS_KEY));
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

export function loadRecent(): string[] {
  try {
    const j = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]');
    return Array.isArray(j) ? j.filter((x) => typeof x === 'string').slice(0, 8) : [];
  } catch {
    return [];
  }
}

export const isMdPath = (p: string) => /\.(md|markdown|mdx)$/i.test(p);

/** CodeMirror 统一使用 LF；打开 / 恢复时也把基线归一为 LF，避免 CRLF 文件一打开就被判成未保存 */
export function normalizeText(s: string): string {
  return s.replace(/\r\n?/g, '\n');
}

export function baseName(p: string): string {
  const norm = p.replace(/[\\/]+$/, '');
  const i = Math.max(norm.lastIndexOf('\\'), norm.lastIndexOf('/'));
  return i >= 0 ? norm.slice(i + 1) : norm;
}

export function fmtTime(ms: number): string {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

/** 草稿可能跨天，列表里带日期 */
export function fmtDateTime(ms: number): string {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${fmtTime(ms)}`;
}

/** 恢复来源的提示信息 */
export interface RestoredInfo {
  /** 草稿写入时间 */
  at: number;
  /** 草稿基于的版本与磁盘当前版本不一致（保存会覆盖别人的改动） */
  diskChanged: boolean;
  /** 源文件读不到（已删除 / 无权限），保存会直接写入原路径 */
  unreadable: boolean;
}
