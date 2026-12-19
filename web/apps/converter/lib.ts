// Converter 应用特有常量、类型与工具函数。
// 注意：heicToPromise 是本模块唯一的 heic-to 动态 import 缓存，必须只保留一份，避免多实例重复加载 WASM。
import { ClassicyIcons } from '@classicy/classicy';
import { fsRawUrl, Unauthorized } from '../../api';
import type { FsEntry } from '../../api';
// ⚠️ 必须带 ?no-inline（仅 ?url 不够，它不绕过 assetsInlineLimit），
// 否则 classicy 桌面图标遮罩会静默失效（见 docs/icon-pipeline.md §6.2）
import converterIcon from '../../assets/icons/converter.svg?no-inline';
// HEIC 内嵌 EXIF 读取（exifr 支持 HEIF 容器）：与 heic-to 一样按需动态 import，
// 只在真正转换 HEIC 时才下载，避免把 EXIF 解析库压进桌面首屏入口 chunk。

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

/** JPEG 质量档位（value 同时作为持久化标识） */
export const QUALITY_LEVELS = [
  { value: 'high', label: 'High', quality: 0.92 },
  { value: 'medium', label: 'Medium', quality: 0.8 },
  { value: 'low', label: 'Low', quality: 0.6 },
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
  return p.slice(0, i);
}

/** 拼接目录 + 文件名（按目录自身风格选分隔符；根目录不重复斜线） */
export function joinPath(dir: string, name: string): string {
  const sep = dir.includes('\\') ? '\\' : '/';
  return dir.replace(/[\\/]+$/, '') + sep + name;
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

export function iconFor(e: FsEntry): string {
  if (e.type === 'dir') return ClassicyIcons.system.folders.directory;
  return isHeicName(e.name) ? ClassicyIcons.system.files.photo : ClassicyIcons.system.files.file;
}

/** heic-to 为命名导出（1.6.x 起无 default），动态 import 让 WASM 单独成 chunk、按需加载 */
export type HeicToFn = (opts: { blob: Blob; type: 'image/jpeg'; quality: number }) => Promise<Blob>;
let heicToPromise: Promise<HeicToFn> | null = null;
export function loadHeicTo(): Promise<HeicToFn> {
  if (!heicToPromise) {
    heicToPromise = import('heic-to').then((m) => m.heicTo as unknown as HeicToFn);
  }
  return heicToPromise;
}

/**
 * 按 EXIF Orientation 旋转/翻转图像（值与 createImageBitmap 的 from-image 语义一致）。
 * 1/undefined 为正常方向直接返回原 blob；2-8 走 canvas 变换后重新编码 JPEG。
 */
export async function applyExifOrientation(blob: Blob, orientation: number, quality: number): Promise<Blob> {
  if (!(orientation >= 2 && orientation <= 8)) return blob;
  const bmp = await createImageBitmap(blob);
  const swap = orientation >= 5; // 5-8 旋转 90/270°，宽高需交换
  const canvas = document.createElement('canvas');
  canvas.width = swap ? bmp.height : bmp.width;
  canvas.height = swap ? bmp.width : bmp.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable');
  switch (orientation) {
    case 2: ctx.transform(-1, 0, 0, 1, bmp.width, 0); break; // 水平翻转
    case 3: ctx.transform(-1, 0, 0, -1, bmp.width, bmp.height); break; // 180°
    case 4: ctx.transform(1, 0, 0, -1, 0, bmp.height); break; // 垂直翻转
    case 5: ctx.transform(0, 1, 1, 0, 0, 0); break; // 转置
    case 6: ctx.transform(0, 1, -1, 0, bmp.height, 0); break; // 顺时针 90°
    case 7: ctx.transform(0, -1, -1, 0, bmp.height, bmp.width); break; // 转置 + 翻转
    case 8: ctx.transform(0, -1, 1, 0, 0, bmp.width); break; // 逆时针 90°
  }
  ctx.drawImage(bmp, 0, 0);
  bmp.close();
  return await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('JPEG encode failed'))),
      'image/jpeg',
      quality
    );
  });
}

/** 单个 HEIC → JPEG Blob（读原文件字节 → 解码 → 应用 EXIF 方向） */
export async function convertOne(entry: FsEntry, quality: number, signal?: AbortSignal): Promise<Blob> {
  const r = await fetch(fsRawUrl(entry.path), { signal });
  if (r.status === 401) throw new Unauthorized();
  if (!r.ok) throw new Error(`Read failed: HTTP ${r.status}`);
  const src = new Blob([await r.arrayBuffer()], { type: 'image/heic' });
  let orientation = 1;
  try {
    const { default: exifr } = await import('exifr');
    const ex = await exifr.parse(src, ['Orientation']);
    const v = Number(ex?.Orientation);
    if (v >= 2 && v <= 8) orientation = v;
  } catch {
    // 无 EXIF 块或解析失败：按存储方向输出
  }
  const heicTo = await loadHeicTo();
  const out = await heicTo({ blob: src, type: 'image/jpeg', quality });
  return await applyExifOrientation(out, orientation, quality);
}
