import type { CSSProperties, RefObject } from 'react';
import {
  ClassicyButton,
  ClassicyInput,
  ClassicyWindow,
  type ClassicyWindowPositionX,
  type ClassicyWindowPositionY,
} from '@classicy/classicy';
import { APP_ID, ICON } from '../lib';

interface TerminalFindWindowProps {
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

/** 查找窗内容宽；index.tsx 用它换算主窗口右上角的默认打开位置。 */
export const FIND_WINDOW_WIDTH = 320;

/** 8×8 像素网格箭头，比放大镜小一档；按次要灰绘制，退居 Find 之后。 */
const PrevIcon = () => (
  <svg
    className="wd-term-find-nav-icon"
    width="8"
    height="8"
    viewBox="0 0 8 8"
    shapeRendering="crispEdges"
    aria-hidden="true"
  >
    <path fill="currentColor" d="M4 0h1v1H4zM3 1h3v1H3zM2 2h5v2H2zM1 4h7v2H1zM0 6h8v2H0z" />
  </svg>
);

const NextIcon = () => (
  <svg
    className="wd-term-find-nav-icon"
    width="8"
    height="8"
    viewBox="0 0 8 8"
    shapeRendering="crispEdges"
    aria-hidden="true"
  >
    <path fill="currentColor" d="M0 0h8v2H0zM1 2h7v2H1zM2 4h5v2H2zM3 6h3v1H3zM4 7h1v1H4z" />
  </svg>
);

/** 9×9 像素放大镜：空心镜圈 + 斜柄，按按钮文字色绘制。 */
const FindIcon = () => (
  <svg width="9" height="9" viewBox="0 0 9 9" shapeRendering="crispEdges" aria-hidden="true">
    <path
      fill="currentColor"
      d="M1 0h4v1H1zM0 1h1v4H0zM5 1h1v4H5zM1 5h5v1H1zM5 6h2v1H5zM6 7h2v1H6zM7 8h2v1H7z"
    />
  </svg>
);

/** 查找面板作为 utility 浮动窗：输入 + Find + 上/下一个 + 常驻计数；关闭交给窗口自身的关闭框。 */
export function TerminalFindWindow({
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

  return (
    <ClassicyWindow
      id="term-find"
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
          <ClassicyInput
            id="term-find-input"
            className="wd-term-find-input"
            style={{ '--edit-field-height': '14px' } as CSSProperties}
            ref={inputRef}
            placeholder="Find in screen…"
            analyticsPrivate
            prefillValue={query}
            onChangeFunc={(e) => onQuery(e.target.value)}
            onEnterFunc={onFind}
          />
          <ClassicyButton
            id="term-find-go"
            className="wd-term-find-btn wd-term-find-btn-icon"
            buttonSize="small"
            buttonShape="square"
            aria-label="Find"
            onClickFunc={onFind}
          >
            <FindIcon />
          </ClassicyButton>
          <ClassicyButton
            id="term-find-prev"
            className="wd-term-find-btn wd-term-find-btn-icon"
            buttonSize="small"
            buttonShape="square"
            aria-label="Previous match"
            onClickFunc={onPrev}
          >
            <PrevIcon />
          </ClassicyButton>
          <ClassicyButton
            id="term-find-next"
            className="wd-term-find-btn wd-term-find-btn-icon"
            buttonSize="small"
            buttonShape="square"
            aria-label="Next match"
            onClickFunc={onNext}
          >
            <NextIcon />
          </ClassicyButton>
        </div>
        <div className="wd-term-find-meta" aria-live="polite">
          {meta}
        </div>
      </div>
    </ClassicyWindow>
  );
}
