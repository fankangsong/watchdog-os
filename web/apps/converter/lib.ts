// Converter 应用特有常量、类型与工具函数。
import { ClassicyIcons } from '@classicy/classicy';
import type { FsEntry } from '../../api';
// ⚠️ 必须带 ?no-inline（仅 ?url 不够，它不绕过 assetsInlineLimit），
// 否则 classicy 桌面图标遮罩会静默失效（见 docs/icon-pipeline.md §6.2）
import converterIcon from '../../assets/icons/converter.svg?no-inline';

export const APP_ID = 'srv-converter.app';
export const APP_NAME = 'Converter';
/** 应用图标：Platinum 规范自绘（上蓝紫 → / 下琥珀 ← 交换箭头），见 web/assets/icons/converter.svg */
export const ICON = converterIcon;
export const MAIN_WIN_ID = 'converter-main';
export const HELP_WIN_ID = 'converter-help';
/** 偏好持久化键（srv- 前缀，规范 §10） */
export const PREFS_KEY = 'srv-converter-prefs';

/** 可转换的图片扩展名（iPhone 默认为 .heic，部分相机/工具产出 .heif） */
export const HEIC_EXT = ['.heic', '.heif'];

/** JPEG 质量档位（value 同时作为持久化标识与 POST /api/converter/convert 的 quality 字段） */
export const QUALITY_LEVELS = [
  { value: 'high', label: 'High' },
  { value: 'medium', label: 'Medium' },
  { value: 'low', label: 'Low' },
];

export interface ConvAlert {
  alertType: 'caution' | 'stop';
  label: string;
  message?: string;
  /** 指定默认按钮 id；有数据丢失风险的确认必须指向安全项（Cancel） */
  defaultButtonId?: string;
  buttons: Array<{ id: string; label: string; role?: 'default' | 'cancel' | 'normal'; onClick?: () => void }>;
}

export interface Prefs {
  /** 质量档位 value */
  quality: string;
}

/** 一次成功转换的结果（导出面板展示与复制用） */
export interface ConvResult {
  /** 导出地址：输出 JPEG 的绝对路径 */
  path: string;
  name: string;
  size: number;
  /** 转换时使用的质量档位名（避免切换 Quality 后回改历史结果文案） */
  qualityLabel: string;
}

export function loadPrefs(): Prefs {
  try {
    const raw = JSON.parse(localStorage.getItem(PREFS_KEY) || '{}') as Partial<Prefs>;
    return {
      quality: QUALITY_LEVELS.some((q) => q.value === raw.quality) ? (raw.quality as string) : 'high',
    };
  } catch {
    return { quality: 'high' };
  }
}

export function isHeicName(name: string): boolean {
  const i = name.lastIndexOf('.');
  return i > 0 && HEIC_EXT.includes(name.slice(i).toLowerCase());
}

/** 同目录输出名：IMG_0001.HEIC → IMG_0001.jpg */
export function jpgNameFor(name: string): string {
  const i = name.lastIndexOf('.');
  return (i > 0 ? name.slice(0, i) : name) + '.jpg';
}

/** 取父目录（文件所在目录——转换结果保存位置） */
export function parentOf(p: string): string {
  const i = Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\'));
  if (i < 0) return '';
  if (i === 0) return '/';
  // Windows 盘符根：C:\a.heic → C:\（不能截成 "C:"，否则解析到盘符当前目录）
  if (i === 2 && /^[a-zA-Z]:$/.test(p.slice(0, 2))) return p.slice(0, 3);
  return p.slice(0, i);
}

/** 文件选择器条目：FsEntry + 选择器可选项标记 */
export type ConvPickerEntry = FsEntry & { selectable: boolean };

/** 文件选择器「上一级」：根列表无上级（null）；位于根目录时返回 ''（回根列表）；越界返回 null */
export function pickerParent(path: string, roots: string[]): string | null {
  if (!path) return null;
  const trimmed = path.replace(/[\\/]+$/, '');
  if (!trimmed || trimmed === '/') return '';
  const win = path.includes('\\');
  const key = (s: string) => (win ? s.toLowerCase() : s);
  if (roots.some((root) => key(root.replace(/[\\/]+$/, '')) === key(trimmed))) return '';
  const i = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'));
  if (i < 0) return null;
  const parent =
    i === 0
      ? '/'
      : i === 2 && /^[a-zA-Z]:$/.test(trimmed.slice(0, 2))
        ? trimmed.slice(0, 3)
        : trimmed.slice(0, i);
  const pk = key(parent);
  const inside = roots.some((root) => {
    const rk = key(root);
    const prefix = rk.endsWith('\\') || rk.endsWith('/') ? rk : rk + (win ? '\\' : '/');
    return pk === rk || pk.startsWith(prefix);
  });
  return inside ? parent : null;
}

/** 英文日期（规范 §8 界面文案一律英文）：今天「Today HH:mm」、今年「Oct 3, 14:30」、往年「2024-10-03」 */
export function fmtDate(ms: number): string {
  const d = new Date(ms);
  if (isNaN(+d)) return '—';
  const p = (n: number) => String(n).padStart(2, '0');
  const hm = `${p(d.getHours())}:${p(d.getMinutes())}`;
  const now = new Date();
  const today =
    d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
  if (today) return `Today ${hm}`;
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  if (d.getFullYear() === now.getFullYear()) return `${months[d.getMonth()]} ${d.getDate()}, ${hm}`;
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export const JPEG_ICON = ClassicyIcons.system.files.photo;

export function iconFor(e: FsEntry): string {
  if (e.type === 'dir') return ClassicyIcons.system.folders.directory;
  return isHeicName(e.name) ? ClassicyIcons.system.files.photo : ClassicyIcons.system.files.file;
}
