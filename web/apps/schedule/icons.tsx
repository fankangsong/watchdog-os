/** Schedule 内容区像素图标：12/16px、整数坐标、crispEdges，颜色一律 currentColor。 */
import type { ReactNode, SVGProps } from 'react';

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
      aria-hidden="true"
      focusable="false"
      className={className}
      {...rest}
    >
      {children}
    </svg>
  );
}

export function PlusIcon({ size = 12, className }: PixelIconProps) {
  return (
    <PixelSvg size={size} className={className}>
      <path fill="currentColor" d="M5 1h2v4h4v2H7v4H5V7H1V5h4z" />
    </PixelSvg>
  );
}

export function SearchIcon({ size = 12, className }: PixelIconProps) {
  return (
    <PixelSvg size={size} className={className}>
      <path
        fill="currentColor"
        d="M4 1h4v1H4zM3 2h1v4H3zM8 2h1v4H8zM4 6h4v1H4zM7 7h2v1H7zM8 8h2v1H8zM9 9h2v1H9zM10 10h1v1h-1z"
      />
    </PixelSvg>
  );
}

export function CloseIcon({ size = 12, className }: PixelIconProps) {
  return (
    <PixelSvg size={size} className={className}>
      <path
        fill="currentColor"
        d="M2 2h2v1H2zM8 2h2v1H8zM3 3h2v1H3zM7 3h2v1H7zM4 4h2v1H4zM6 4h2v1H6zM5 5h2v2H5zM4 7h2v1H4zM6 7h2v1H6zM3 8h2v1H3zM7 8h2v1H7zM2 9h2v1H2zM8 9h2v1H8z"
      />
    </PixelSvg>
  );
}

export function RefreshIcon({ size = 12, className }: PixelIconProps) {
  return (
    <PixelSvg size={size} className={className}>
      <path
        fill="currentColor"
        d="M4 1h4v1H4zM3 2h1v1H3zM8 2h1v4H8zM2 3h1v5H2zM3 8h1v1H3zM4 9h4v1H4zM8 9h1v1H8zM9 8h1v1H9zM10 3h1v4h-1zM9 6h1v2H9z"
      />
    </PixelSvg>
  );
}

export function ImportIcon({ size = 12, className }: PixelIconProps) {
  return (
    <PixelSvg size={size} className={className}>
      <path
        fill="currentColor"
        d="M5 1h2v6H5zM4 5h1v1H4zM3 6h1v1H3zM7 5h1v1H7zM8 6h1v1H8zM2 9h8v2H2z"
      />
    </PixelSvg>
  );
}

export function ClockIcon({ size = 12, className }: PixelIconProps) {
  return (
    <PixelSvg size={size} className={className}>
      <path
        fill="currentColor"
        d="M4 1h4v1H4zM3 2h1v1H3zM8 2h1v1H8zM2 3h1v1H2zM9 3h1v1H9zM1 4h1v4H1zM10 4h1v4h-1zM2 8h1v1H2zM9 8h1v1H9zM3 9h1v1H3zM8 9h1v1H8zM4 10h4v1H4zM5 3h2v1H5zM5 4h1v3H5zM6 6h3v1H6z"
      />
    </PixelSvg>
  );
}

export function WarningIcon({ size = 12, className }: PixelIconProps) {
  return (
    <PixelSvg size={size} className={className}>
      <path fill="currentColor" d="M5 1h2v1H5zM4 2h1v1H4zM7 2h1v1H7zM3 3h1v1H3zM8 3h1v1H8zM2 4h1v1H2zM9 4h1v1H9zM1 5h1v5H1zM10 5h1v5h-1zM2 10h1v1H2zM9 10h1v1H9zM3 11h6v1H3zM5 4h2v4H5zM5 9h2v1H5z" />
    </PixelSvg>
  );
}

export function CalendarIcon({ size = 32, className }: PixelIconProps) {
  return (
    <PixelSvg size={size} className={className}>
      <path
        fill="currentColor"
        d="M2 2h2v1H2zM8 2h2v1H8zM2 3h1v2H2zM9 3h1v2H9zM1 4h10v1H1zM1 5h1v5H1zM10 5h1v5h-1zM1 10h10v1H1zM2 11h1v1H2zM9 11h1v1H9zM3 12h6v1H3zM3 7h2v2H3zM6 7h2v2H6zM3 9h2v1H3zM6 9h2v1H6z"
      />
    </PixelSvg>
  );
}
