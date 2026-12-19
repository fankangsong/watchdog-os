import type { RefObject } from 'react';
import {
  ClassicyWindow,
  type ClassicyWindowPositionX,
  type ClassicyWindowPositionY,
} from '@classicy/classicy';
import { APP_ID, ICON } from '../lib';

interface TerminalFindWindowProps {
  /** ClassicyWindow id：每个终端窗口的查找窗必须全局唯一。 */
  id: string;
  query: string;
  total: number;
  current: number;
  /** 打开位置；由主窗口右上角换算得出，未给出时退回桌面右上。 */
  position?: [ClassicyWindowPositionX, ClassicyWindowPositionY];
  inputRef: RefObject<HTMLInputElement | null>;
  onQuery: (query: string) => void;
  onFind: () => void;
  onPrev: () => void;
  onNext: () => void;
  onClose: () => void;
}

/** 查找窗内容宽；TerminalWindow 用它换算所属终端窗口右上角的默认打开位置。 */
export const FIND_WINDOW_WIDTH = 320;

/**
 * 12×12 像素字形（对齐 demo/platinum-ui icons.html 的 glyph buttons）：
 * 路径只写像素矩形，颜色由按钮的 currentColor 决定，按下 / 禁用时随文字一起变色。
 */
const FindIcon = () => (
  <svg width="12" height="12" viewBox="0 0 12 12" shapeRendering="crispEdges" aria-hidden="true">
    <path d="M4 1h4v1H4zM3 2h1v4H3zM8 2h1v4H8zM4 6h4v1H4zM7 7h2v1H7zM8 8h2v1H8zM9 9h2v1H9zM10 10h1v1h-1z" />
  </svg>
);

/** 向上箭头：三角形箭头 + 2px 竖柄，指向上一处匹配。 */
const PrevIcon = () => (
  <svg width="12" height="12" viewBox="0 0 12 12" shapeRendering="crispEdges" aria-hidden="true">
    <path d="M5 1h2v1H5zM4 2h4v1H4zM3 3h6v1H3zM2 4h8v1H2zM1 5h10v1H1zM5 6h2v5H5z" />
  </svg>
);

/** 向下箭头：与 PrevIcon 上下镜像，指向下一处匹配。 */
const NextIcon = () => (
  <svg width="12" height="12" viewBox="0 0 12 12" shapeRendering="crispEdges" aria-hidden="true">
    <path d="M5 1h2v5H5zM1 6h10v1H1zM2 7h8v1H2zM3 8h6v1H3zM4 9h4v1H4zM5 10h2v1H5z" />
  </svg>
);

/** 查找面板作为 utility 浮动窗：输入 + Find + 上/下一个 + 常驻计数；关闭交给窗口自身的关闭框。 */
export function TerminalFindWindow({
  id,
  query,
  total,
  current,
  position,
  inputRef,
  onQuery,
  onFind,
  onPrev,
  onNext,
  onClose,
}: TerminalFindWindowProps) {
  const meta = !query
    ? 'Type to find text on the screen.'
    : total === 0
      ? 'No matches'
      : `${current} of ${total} match${total === 1 ? '' : 'es'}`;
  // 无搜索词或零命中时三个动作都是空操作：按 glyph button 规范呈平面禁用态。
  const idle = !query || total === 0;

  return (
    <ClassicyWindow
      id={id}
      appId={APP_ID}
      title="Find"
      icon={ICON}
      windowType="utility"
      scrollable={false}
      resizable={false}
      zoomable={false}
      collapsable={false}
      closable
      initialSize={[FIND_WINDOW_WIDTH, 0]}
      initialPosition={position ?? ['right', 'top']}
      initialFocusRef={inputRef}
      onCloseFunc={onClose}
    >
      <div className="wd-term-find-body">
        <div className="wd-term-find-bar">
          <input
            id="term-find-input"
            className="wd-term-find-input"
            ref={inputRef}
            type="text"
            value={query}
            placeholder="Find in screen…"
            aria-label="Find in screen"
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            onChange={(e) => onQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                onFind();
              }
            }}
          />
          <button
            id="term-find-go"
            className="wd-term-find-glyph"
            type="button"
            aria-label="Find"
            title="Find"
            disabled={idle}
            onClick={onFind}
          >
            <FindIcon />
          </button>
          <button
            id="term-find-prev"
            className="wd-term-find-glyph"
            type="button"
            aria-label="Previous match"
            title="Previous match"
            disabled={idle}
            onClick={onPrev}
          >
            <PrevIcon />
          </button>
          <button
            id="term-find-next"
            className="wd-term-find-glyph"
            type="button"
            aria-label="Next match"
            title="Next match"
            disabled={idle}
            onClick={onNext}
          >
            <NextIcon />
          </button>
        </div>
        <div className={`wd-term-find-meta${query && total === 0 ? ' none' : ''}`} aria-live="polite">
          {meta}
        </div>
      </div>
    </ClassicyWindow>
  );
}
