// 像素字形组件：文件图标 / 菜单勾选 / 工具栏单色字形 / 展开三角
import type { ReactNode } from 'react';
import type { FsEntry } from '../../../api';
import { extOf, kindFor } from '../lib';
import type { FileKind } from '../lib';
import backIcon from '../../../assets/icons/fm-back.svg?no-inline';
import upIcon from '../../../assets/icons/fm-up.svg?no-inline';
import sidebarIcon from '../../../assets/icons/fm-sidebar.svg?no-inline';
import refreshIcon from '../../../assets/icons/fm-refresh.svg?no-inline';
import viewListIcon from '../../../assets/icons/fm-viewlist.svg?no-inline';
import hiddenIcon from '../../../assets/icons/fm-hidden.svg?no-inline';

// 目录图标与应用图标 files.svg 同源（Platinum 蓝紫 ramp 文件夹），保证浏览视图、
// 收藏夹、Info 与桌面/图标库观感一致；文件图标仍为内联像素画以叠加扩展名小标。
import dirIcon from '../../../assets/icons/files.svg?no-inline';

/** 扩展名小标底色：按文件种类区分代码 / Office 与文档 / 可执行文件等 */
const KIND_BADGE_COLOR: Record<FileKind, string> = {
  folder: '#333399',
  image: '#1f9e33',
  text: '#cc6633',
  markdown: '#cc6633',
  document: '#cc6633',
  script: '#6666cc',
  audio: '#9933aa',
  video: '#b83a6a',
  application: '#b03030',
  archive: '#996633',
  font: '#555555',
  other: '#777777',
};

/** icon() 像素画：目录复用 files.svg / 文档绘制扩展名细分；文件图标右下角叠加扩展名小标 */
export function DemoIcon({ entry, size = 32 }: { entry?: FsEntry | null; size?: number }) {
  if (!entry || entry.type === 'dir') {
    return (
      <img
        src={dirIcon}
        width={size}
        height={size}
        alt=""
        aria-hidden="true"
        draggable={false}
      />
    );
  }
  const inner: ReactNode = (() => {
    const ext = extOf(entry.name);
    const kind = kindFor(entry);
    const extLabel = ext.toUpperCase().slice(0, 4);
    // 小标按字符数自适应：2 字内 9px、3 字 8px、4 字 7px，保证 32px 图标下目视可读
    const badgeFont = extLabel.length <= 2 ? 9 : extLabel.length === 3 ? 8 : 7;
    const badgeW = extLabel ? (extLabel.length <= 2 ? 13 : extLabel.length === 3 ? 17 : 19) : 0;
    const glyph =
      ext === 'txt' || ext === 'md' ? (
        <path fill="#777777" d="M9 10h14v1H9zM9 13h14v1H9zM9 16h14v1H9zM9 19h10v1H9z" />
      ) : ext === 'js' || ext === 'json' || ext === 'css' || ext === 'py' ? (
        <path fill="#6666cc" d="M10 10h12v1H10zM10 13h8v1h-8zM10 16h12v1H10zM10 19h6v1h-6z" />
      ) : ext === 'png' || ext === 'jpg' || ext === 'jpeg' || ext === 'gif' || ext === 'svg' ? (
        <>
          <path fill="#1f9e33" d="M9 20h4v-4h3v-3h3v-3h3v13H9z" />
          <path fill="#6666cc" d="M10 12h3v3h-3z" />
        </>
      ) : ext === 'zip' || ext === 'gz' ? (
        <path fill="#777777" d="M15 9h3v13h-3zM12 13h9v2h-9z" />
      ) : (
        <path fill="#777777" d="M9 10h14v1H9zM9 13h14v1H9zM9 16h9v1H9z" />
      );
    return (
      <>
        <path fill="#ffffff" d="M7 4h14l5 5v19H7z" />
        <path fill="#000000" d="M7 3h15v1H7zM6 4h1v24H6zM21 4h1v5h-1zM22 8h5v1h-5zM26 9h1v19h-1zM7 27h20v1H7z" />
        {glyph}
        {extLabel && (
          <g>
            <rect x={26 - badgeW} y={17} width={badgeW} height={9} fill={KIND_BADGE_COLOR[kind]} />
            <text
              x={26 - badgeW / 2}
              y={21.5 + badgeFont * 0.35}
              textAnchor="middle"
              fontSize={badgeFont}
              fontWeight="bold"
              fontFamily="Geneva, 'Segoe UI', 'Helvetica Neue', Verdana, Arial, sans-serif"
              fill="#ffffff"
            >
              {extLabel}
            </text>
          </g>
        )}
      </>
    );
  })();
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" shapeRendering="crispEdges" aria-hidden="true">
      {inner}
    </svg>
  );
}

/** 菜单勾选标记 */
export const DEMO_CHECK = (
  <span className="wd-fm-dd-chk">
    <svg width="10" height="8" viewBox="0 0 10 8" shapeRendering="crispEdges" aria-hidden="true">
      <path d="M9 0h1v2H9zM8 1h1v2H8zM7 2h1v2H7zM6 3h1v2H6zM5 4h1v2H5zM4 5h1v2H4zM3 6h1v2H3zM0 3h1v2H0zM1 4h1v2H1zM2 5h1v2H2z" />
    </svg>
  </span>
);

/** 工具栏的 16×16 双色像素图标：与 fm-*.svg 同源，三态由 CSS filter 补 */
export function GhostGlyph({ kind }: { kind: 'sidebar' | 'back' | 'up' | 'refresh' | 'viewlist' | 'hidden' }) {
  const src =
    kind === 'sidebar'
      ? sidebarIcon
      : kind === 'back'
        ? backIcon
        : kind === 'up'
          ? upIcon
          : kind === 'refresh'
            ? refreshIcon
            : kind === 'viewlist'
              ? viewListIcon
              : hiddenIcon;
  return <img className="wd-fm-tb-icon" src={src} width={16} height={16} alt="" aria-hidden="true" />;
}

/** demo 的展开三角：12x12，合拢朝右、展开朝下 */
export function DemoToggle({ open }: { open: boolean }) {
  return (
    <svg viewBox="0 0 12 12" shapeRendering="crispEdges" aria-hidden="true">
      {open ? (
        <>
          <path fill="#000" d="M2 4h8v1H2zM3 5h6v1H3zM4 6h4v1H4zM5 7h2v1H5zM6 8h1v1H6z" />
          <path fill="#bbb" d="M2 3h8v1H2zM3 4h6v1H3zM4 5h4v1H4zM5 6h2v1H5zM6 7h1v1H6z" />
        </>
      ) : (
        <>
          <path fill="#000" d="M4 2h1v1H4zM5 3h1v1H5zM6 4h1v1H6zM7 5h1v1H7zM8 6h1v1H8zM7 7h1v1H7zM6 8h1v1H6zM5 9h1v1H5zM4 10h1v1H4z" />
          <path fill="#bbb" d="M1 5h3v1H1zM2 6h2v1H2z" />
        </>
      )}
    </svg>
  );
}