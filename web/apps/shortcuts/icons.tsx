/**
 * Shortcuts 内容区像素图标：12/16px、整数坐标、crispEdges，
 * 颜色一律 currentColor，由 `.pt-*` 主题 token 决定。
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

export function SidebarIcon({ size = 12, className }: PixelIconProps) {
  return (
    <PixelSvg size={size} className={className}>
      <path
        fill="currentColor"
        d="M1 1h10v1H1zM1 2h1v8H1zM10 2h1v8h-1zM1 10h10v1H1zM2 2h3v8H2z"
      />
    </PixelSvg>
  );
}

export function InspectorIcon({ size = 12, className }: PixelIconProps) {
  return (
    <PixelSvg size={size} className={className}>
      <path
        fill="currentColor"
        d="M1 1h10v1H1zM1 2h1v8H1zM10 2h1v8h-1zM1 10h10v1H1zM7 2h3v8H7z"
      />
    </PixelSvg>
  );
}

export function ScriptIcon({ size = 16, className }: PixelIconProps) {
  return (
    <PixelSvg size={size} className={className}>
      <path
        fill="currentColor"
        fillRule="evenodd"
        d={
          size >= 16
            ? 'M4 1h6l3 3v11H4zM5 2h4v4h4v9H5zM6 8h6v1H6zM6 10h6v1H6zM6 12h4v1H6z'
            : 'M3 1h5l2 2v9H3zM4 2h3v3h3v7H4zM5 7h5v1H5zM5 9h5v1H5zM5 11h3v1H5z'
        }
      />
    </PixelSvg>
  );
}

/* 12px currentColor glyph：Run / Stop 切换、Edit、Delete（demo/icons.html） */
export function RunIcon({ size = 12, className }: PixelIconProps) {
  return (
    <PixelSvg size={size} className={className}>
      <path
        fill="currentColor"
        d="M4 3h2v1H4zM4 4h3v1H4zM4 5h4v1H4zM4 6h5v1H4zM4 7h4v1H4zM4 8h3v1H4zM4 9h2v1H4z"
      />
    </PixelSvg>
  );
}

export function StopIcon({ size = 12, className }: PixelIconProps) {
  return (
    <PixelSvg size={size} className={className}>
      <path fill="currentColor" d="M3 3h6v6H3z" />
    </PixelSvg>
  );
}

export function EditIcon({ size = 12, className }: PixelIconProps) {
  return (
    <PixelSvg size={size} className={className}>
      <path
        fill="currentColor"
        d="M8 1h2v2H8zM7 3h2v1H7zM6 4h2v1H6zM5 5h2v1H5zM4 6h2v1H4zM3 7h2v1H3zM2 8h2v1H2zM2 9h1v1H2zM1 10h1v1H1z"
      />
    </PixelSvg>
  );
}

export function TrashIcon({ size = 12, className }: PixelIconProps) {
  return (
    <PixelSvg size={size} className={className}>
      <path
        fill="currentColor"
        d="M4 1h4v1H4zM1 2h10v1H1zM2 3h2v8H2zM8 3h2v8H8zM4 4h1v5H4zM7 4h1v5H7zM4 10h4v1H4z"
      />
    </PixelSvg>
  );
}

export function FolderIcon({ size = 12, className }: PixelIconProps) {
  return (
    <PixelSvg size={size} className={className}>
      <path
        fill="currentColor"
        d="M1 3h4l1 1h5v6H1zM2 5h8v4H2z"
        fillRule="evenodd"
      />
    </PixelSvg>
  );
}

export function FolderUpIcon({ size = 12, className }: PixelIconProps) {
  return (
    <PixelSvg size={size} className={className}>
      <path
        fill="currentColor"
        d="M5 1h2v6H5zM4 2h1v1H4zM3 3h1v1H3zM2 4h1v1H2zM7 2h1v1H7zM8 3h1v1H8zM9 4h1v1H9zM4 9h4v1H4z"
      />
    </PixelSvg>
  );
}

export function ListIcon({ size = 12, className }: PixelIconProps) {
  return (
    <PixelSvg size={size} className={className}>
      <path fill="currentColor" d="M2 3h8v1H2zM2 6h8v1H2zM2 9h8v1H2z" />
    </PixelSvg>
  );
}

export function WarningIcon({ size = 12, className }: PixelIconProps) {
  return (
    <PixelSvg size={size} className={className}>
      <path
        fill="currentColor"
        d="M5 1h2v7H5zM5 9h2v2H5z"
      />
    </PixelSvg>
  );
}

export function ClockIcon({ size = 12, className }: PixelIconProps) {
  return (
    <PixelSvg size={size} className={className}>
      <path
        fill="currentColor"
        d="M3 2h6v1H3zM2 3h1v6H2zM9 3h1v6H9zM3 9h6v1H3zM5 4h1v3H5zM6 6h2v1H6z"
      />
    </PixelSvg>
  );
}

export function DisclosureIcon({ size = 12, open, className }: PixelIconProps & { open: boolean }) {
  return (
    <PixelSvg size={size} className={className}>
      {open ? (
        <path fill="currentColor" d="M2 5h8v1H2zM3 6h6v1H3zM4 7h4v1H4zM5 8h2v1H5z" />
      ) : (
        <path fill="currentColor" d="M3 2h1v8H3zM4 3h1v6H4zM5 4h1v4H5zM6 5h1v2H6z" />
      )}
    </PixelSvg>
  );
}

export function DocumentIcon({ size = 32, className }: PixelIconProps) {
  return (
    <PixelSvg size={size} className={className}>
      <path
        fill="currentColor"
        fillRule="evenodd"
        d="M8 4h12l4 4v21H8zM9 5h10v4h4v19H9z"
      />
      <path
        fill="currentColor"
        d="M11 11h10v1H11zM11 15h10v1H11zM11 19h10v1H11zM11 23h6v1h-6z"
      />
    </PixelSvg>
  );
}
