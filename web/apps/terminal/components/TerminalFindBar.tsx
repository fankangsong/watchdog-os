import type { RefObject } from 'react';
import { ClassicyButton, ClassicyInput } from '@classicy/classicy';

interface TerminalFindPopoverProps {
  open: boolean;
  query: string;
  total: number;
  current: number;
  inputRef: RefObject<HTMLInputElement | null>;
  onQuery: (query: string) => void;
  onFind: () => void;
  onPrev: () => void;
  onNext: () => void;
  onClose: () => void;
}

/** demo 的 .search-pop 里的 Platinum 三角箭头，按当前按钮文字色绘制。 */
const PrevIcon = () => (
  <svg width="9" height="6" viewBox="0 0 9 6" shapeRendering="crispEdges" aria-hidden="true">
    <path fill="currentColor" d="M4 0h1v1H4zM3 1h3v1H3zM2 2h5v1H2zM1 3h7v1H1zM0 4h9v1H0z" />
  </svg>
);

const NextIcon = () => (
  <svg width="9" height="6" viewBox="0 0 9 6" shapeRendering="crispEdges" aria-hidden="true">
    <path fill="currentColor" d="M0 1h9v1H0zM1 2h7v1H1zM2 3h5v1H2zM3 4h3v1H3zM4 5h1v1H4z" />
  </svg>
);

const CloseIcon = () => (
  <svg width="9" height="9" viewBox="0 0 9 9" shapeRendering="crispEdges" aria-hidden="true">
    <path stroke="currentColor" strokeWidth="1" d="M1 1l7 7M8 1L1 8" />
  </svg>
);

/** 对应 demo 的 .search-pop：输入 + Find + 上/下一个 + 常驻计数，从窗口右上角弹出。 */
export function TerminalFindPopover({
  open,
  query,
  total,
  current,
  inputRef,
  onQuery,
  onFind,
  onPrev,
  onNext,
  onClose,
}: TerminalFindPopoverProps) {
  const meta = !query
    ? 'Type to find text on the screen.'
    : total === 0
      ? 'No matches'
      : `${current} of ${total} match${total === 1 ? '' : 'es'}`;

  return (
    <div
      className={`wd-term-find-pop${open ? ' open' : ''}`}
      role="dialog"
      aria-label="Find in screen"
      aria-hidden={!open}
    >
      <div className="wd-term-find-bar">
        <ClassicyInput
          id="term-find-input"
          className="wd-term-find-input"
          ref={inputRef}
          placeholder="Find in screen…"
          analyticsPrivate
          prefillValue={query}
          onChangeFunc={(e) => onQuery(e.target.value)}
          onEnterFunc={onFind}
        />
        <ClassicyButton id="term-find-go" className="wd-term-find-btn" buttonSize="small" onClickFunc={onFind}>
          Find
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
        <ClassicyButton
          id="term-find-close"
          className="wd-term-find-btn wd-term-find-btn-icon"
          buttonSize="small"
          buttonShape="square"
          aria-label="Close find bar"
          onClickFunc={onClose}
        >
          <CloseIcon />
        </ClassicyButton>
      </div>
      <div className="wd-term-find-meta" aria-live="polite">
        {meta}
      </div>
    </div>
  );
}
