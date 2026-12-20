/**
 * Layout 内容区像素图标：12px、整数坐标、crispEdges，
 * 颜色一律 currentColor，由 `.pt-ly-*` 主题 token 决定。
 */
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

export function NewIcon({ size = 12, className }: PixelIconProps) {
  return (
    <PixelSvg size={size} className={className}>
      <path fill="currentColor" d="M5 1h2v4h4v2H7v4H5V7H1V5h4z" />
    </PixelSvg>
  );
}

export function OpenIcon({ size = 12, className }: PixelIconProps) {
  return (
    <PixelSvg size={size} className={className}>
      <path
        fill="currentColor"
        fillRule="evenodd"
        d="M1 3h4l1 1h5v6H1zM2 5h8v4H2z"
      />
    </PixelSvg>
  );
}

export function SaveIcon({ size = 12, className }: PixelIconProps) {
  return (
    <PixelSvg size={size} className={className}>
      <path
        fill="currentColor"
        fillRule="evenodd"
        d="M1 1h10v10H1zM3 2h4v3H3zM7 2h2v2H7zM3 7h6v3H3z"
      />
    </PixelSvg>
  );
}

export function LeftPanelIcon({ size = 12, className }: PixelIconProps) {
  return (
    <PixelSvg size={size} className={className}>
      <path
        fill="currentColor"
        d="M1 1h10v1H1zM1 2h1v8H1zM10 2h1v8h-1zM1 10h10v1H1zM2 2h3v8H2z"
      />
    </PixelSvg>
  );
}

export function RightPanelIcon({ size = 12, className }: PixelIconProps) {
  return (
    <PixelSvg size={size} className={className}>
      <path
        fill="currentColor"
        d="M1 1h10v1H1zM1 2h1v8H1zM10 2h1v8h-1zM1 10h10v1H1zM7 2h3v8H7z"
      />
    </PixelSvg>
  );
}

export function BottomPanelIcon({ size = 12, className }: PixelIconProps) {
  return (
    <PixelSvg size={size} className={className}>
      <path
        fill="currentColor"
        d="M1 1h10v1H1zM1 2h1v8H1zM10 2h1v8h-1zM1 10h10v1H1zM2 7h8v3H2z"
      />
    </PixelSvg>
  );
}
