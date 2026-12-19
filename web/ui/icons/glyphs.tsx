/**
 * 12px currentColor glyph：整像素网格、crispEdges、无 text/title。
 * 复制 web/apps/shortcuts/icons.tsx 的 PixelSvg 模式，供通用按钮与 Icons 应用复用。
 */
import type { ReactNode, SVGProps } from 'react';

export const GLYPH_NAMES = [
  'new', 'open', 'save', 'find', 'delete', 'refresh', 'settings', 'home',
  'undo', 'redo', 'back', 'up', 'sidebar', 'close', 'plus', 'search',
  'zoom-in', 'zoom-out', 'upload', 'download', 'edit', 'run', 'stop',
] as const;

export type GlyphName = (typeof GLYPH_NAMES)[number];

export const GLYPH_PATHS: Record<GlyphName, string> = {
  new: 'M3 1h6l2 2v9H3zM6 4h1v2h2v1H7v2H6V7H4V6h2z',
  open: 'M1 4h5l2 2h7v7H1zM6 1h7v9H6zM8 4h3v1H8zM8 6h3v1H8z',
  save: 'M2 1h12v14H2zM3 2h10v12H3zM5 2h6v5H5zM5 10h6v1H5zM5 12h6v1H5z',
  find: 'M4 1h4v1H4zM3 2h1v4H3zM8 2h1v4H8zM4 6h4v1H4zM7 7h2v1H7zM8 8h2v1H8zM9 9h2v1H9zM10 10h1v1h-1z',
  delete: 'M4 1h4v1H4zM1 2h10v1H1zM2 3h2v8H2zM8 3h2v8H8zM4 4h1v5H4zM7 4h1v5H7zM4 9h4v1H4z',
  refresh: 'M4 1h5v1H4zM2 3h2v2H2zM9 3h2v2H9zM1 5h1v5H1zM10 5h1v5h-1zM2 10h2v2H2zM9 10h2v2H9zM4 11h5v1H4zM8 1h3v3H9V3H8zM2 10h3v2H4v-1H2z',
  settings: 'M5 1h3v2h2v2h2v3h-2v2H8v2H5v-2H3v-2H1V5h2V3h2zM5 5h2v1h2v2h1v1H8v-2H6v2H4V8h1V6h1z',
  home: 'M6 1h1l4 4h-1v6H3V5H2zM4 6h5v1H4zM5 7h3v2H5z',
  undo: 'M5 1h1v1H5zM4 2h2v1H4zM3 3h2v1H3zM2 4h2v1H2zM1 5h2v4H1zM2 9h2v1H2zM3 10h2v1H3zM5 5h6v1H5zM5 7h5v1H5z',
  redo: 'M6 1h1v1H6zM6 2h2v1H6zM7 3h2v1H7zM8 4h2v1H8zM9 5h2v4H9zM8 9h2v1H8zM7 10h2v1H7zM1 5h6v1H1zM3 7h5v1H3z',
  back: 'M5 1h1v1H5zM4 2h2v1H4zM3 3h3v1H3zM2 4h4v1H2zM1 5h10v2H1zM2 7h4v1H2zM3 8h3v1H3zM4 9h2v1H4zM5 10h1v1H5z',
  up: 'M5 1h2v1H5zM4 2h4v1H4zM3 3h6v1H3zM2 4h8v1H2zM1 5h10v2H1zM4 7h2v1H4zM5 8h2v3H5z',
  sidebar: 'M1 1h10v1H1zM1 2h1v8H1zM10 2h1v8h-1zM1 10h10v1H1zM2 2h3v8H2z',
  close: 'M2 2h2v1H2zM8 2h2v1H8zM3 3h2v1H3zM7 3h2v1H7zM4 4h2v1H4zM6 4h2v1H6zM5 5h2v2H5zM4 7h2v1H4zM6 7h2v1H6zM3 8h2v1H3zM7 8h2v1H7zM2 9h2v1H2zM8 9h2v1H8z',
  plus: 'M5 1h2v4h4v2H7v4H5V7H1V5h4z',
  search: 'M4 1h4v1H4zM3 2h1v4H3zM8 2h1v4H8zM4 6h4v1H4zM7 7h2v1H7zM8 8h2v1H8zM9 9h2v1H9zM10 10h1v1h-1z',
  'zoom-in': 'M4 1h4v1H4zM3 2h1v4H3zM8 2h1v4H8zM4 6h4v1H4zM7 7h2v1H7zM8 8h2v1H8zM9 9h2v1H9zM10 10h1v1h-1zM5 3h2v1H5zM4 4h4v1H4zM5 5h2v1H5z',
  'zoom-out': 'M4 1h4v1H4zM3 2h1v4H3zM8 2h1v4H8zM4 6h4v1H4zM7 7h2v1H7zM8 8h2v1H8zM9 9h2v1H9zM10 10h1v1h-1zM4 4h4v1H4z',
  upload: 'M5 0h2v1H5zM4 1h4v1H4zM3 2h6v1H3zM2 3h8v1H2zM5 4h2v5H5zM0 8h1v4H0zM11 8h1v4h-1zM1 11h10v1H1z',
  download: 'M5 0h2v5H5zM2 5h8v1H2zM3 6h6v1H3zM4 7h4v1H4zM5 8h2v1H5zM0 8h1v4H0zM11 8h1v4h-1zM1 11h10v1H1z',
  edit: 'M8 1h2v2H8zM7 3h2v1H7zM6 4h2v1H6zM5 5h2v1H5zM4 6h2v1H4zM3 7h2v1H3zM2 8h2v1H2zM2 9h1v1H2zM1 10h1v1H1z',
  run: 'M4 2h2v1H4zM4 3h3v1H4zM4 4h4v1H4zM4 5h5v1H4zM4 6h5v1H4zM4 7h4v1H4zM4 8h3v1H4zM4 9h2v1H4z',
  stop: 'M3 3h6v6H3z',
};

type PixelIconProps = {
  size?: number;
  className?: string;
};

function PixelSvg({
  size = 12,
  className,
  children,
  ...rest
}: PixelIconProps & SVGProps<SVGSVGElement> & { children: ReactNode }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      shapeRendering="crispEdges"
      fill="currentColor"
      aria-hidden="true"
      focusable="false"
      className={className}
      {...rest}
    >
      {children}
    </svg>
  );
}

export function GlyphIcon({ name, size = 12, className }: PixelIconProps & { name: GlyphName }) {
  return (
    <PixelSvg size={size} className={className}>
      <path fillRule="evenodd" d={GLYPH_PATHS[name]} />
    </PixelSvg>
  );
}
