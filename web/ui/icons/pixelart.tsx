/**
 * Pixelarticons（pixelarticons/react）统一使用方式：
 * - 业务代码从 'pixelarticons/react' 具名导入图标组件（可 tree-shake），禁止从包根导入（包根依赖 Node fs）。
 * - 图标位于 24×24 像素网格，尺寸用 24 的整数倍（24 / 48 / 96），避免非整倍缩放发虚。
 * - 颜色跟随 currentColor，不在 JSX 里写死颜色；统一用 PixelArtIcon 包装默认尺寸与硬边渲染。
 *
 * 用法：
 *   import { Heart } from 'pixelarticons/react';
 *   <PixelArtIcon icon={Heart} />
 *   <PixelArtIcon icon={Heart} size={48} />
 */
import type { ComponentType, SVGProps } from 'react';

/** Pixelarticons 像素网格边长 */
export const PIXEL_ART_GRID = 24;

/** 检视器可用的整数倍缩放尺寸 */
export const PIXEL_ART_ZOOM_STEPS = [24, 48, 96] as const;

export type PixelArtStyle = 'base' | 'sharp' | 'solid' | 'glyph';

export const PIXEL_ART_STYLE_LABELS: Record<PixelArtStyle, string> = {
  base: 'Base',
  sharp: 'Sharp',
  solid: 'Solid',
  glyph: 'Glyph',
};

/** 单条 <path>：d 为路径，opacity 仅极少数图标使用 */
export interface PixelArtPath {
  d: string;
  opacity?: string;
}

/** Icons 应用展示用的图标条目（由 pixelartData.ts 从原始 SVG 解析） */
export interface PixelArtEntry {
  /** kebab-case 图标名，如 heart、alarm-clock */
  name: string;
  /** pixelarticons/react 导出的 PascalCase 组件名，如 Heart */
  component: string;
  style: PixelArtStyle;
  paths: PixelArtPath[];
}

export type PixelArtComponent = ComponentType<SVGProps<SVGSVGElement>>;

/** kebab-case 图标名转 React 组件名（与 pixelarticons/react 生成规则一致） */
export function pixelArtComponentName(name: string): string {
  return name
    .split('-')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join('');
}

/**
 * 统一包装 pixelarticons/react 图标：默认 24×24、crispEdges 硬边渲染，
 * 其余 SVG 属性原样透传，颜色由 currentColor 决定。
 */
export function PixelArtIcon({
  icon: Icon,
  size = PIXEL_ART_GRID,
  ...rest
}: Omit<SVGProps<SVGSVGElement>, 'width' | 'height'> & {
  icon: PixelArtComponent;
  size?: number;
}) {
  return <Icon width={size} height={size} shapeRendering="crispEdges" {...rest} />;
}
