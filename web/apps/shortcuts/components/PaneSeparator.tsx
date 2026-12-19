import { useRef, type KeyboardEvent, type PointerEvent } from 'react';

/**
 * 内容区分栏把手：7px 命中区跨在 1px 接缝上，不新增边线。
 * side=left/right 为左右分栏（横向拖动），side=bottom 为底部面板（纵向拖动）。
 * 行为照 demo window.js：pointer capture、Arrow ±16px、双击复位。
 */
export function PaneSeparator({
  side,
  value,
  min,
  max,
  defaultValue,
  label,
  onChange,
}: {
  side: 'left' | 'right' | 'bottom';
  value: number;
  min: number;
  max: number;
  defaultValue: number;
  label: string;
  onChange: (value: number) => void;
}) {
  const drag = useRef<{ pointerId: number; startPos: number; startValue: number } | null>(null);
  const vertical = side === 'bottom';

  const clamp = (next: number) => Math.min(max, Math.max(min, Math.round(next)));

  const handlePointerDown = (event: PointerEvent<HTMLButtonElement>) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = {
      pointerId: event.pointerId,
      startPos: vertical ? event.clientY : event.clientX,
      startValue: value,
    };
    event.currentTarget.focus({ preventScroll: true });
  };

  const handlePointerMove = (event: PointerEvent<HTMLButtonElement>) => {
    const state = drag.current;
    if (!state || state.pointerId !== event.pointerId) return;
    const delta = (vertical ? event.clientY : event.clientX) - state.startPos;
    if (vertical) onChange(clamp(state.startValue - delta));
    else onChange(clamp(side === 'left' ? state.startValue + delta : state.startValue - delta));
  };

  const endDrag = (event: PointerEvent<HTMLButtonElement>) => {
    const state = drag.current;
    if (!state || state.pointerId !== event.pointerId) return;
    drag.current = null;
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    // 右栏/底栏把手向右/上拖会变大，方向键语义与左栏相反
    const delta = vertical
      ? event.key === 'ArrowUp'
        ? 16
        : event.key === 'ArrowDown'
          ? -16
          : 0
      : event.key === 'ArrowLeft'
        ? -16
        : event.key === 'ArrowRight'
          ? 16
          : 0;
    if (!delta) return;
    event.preventDefault();
    onChange(clamp(vertical || side === 'left' ? value + delta : value - delta));
  };

  return (
    <button
      type="button"
      className="pt-sc-grip"
      data-side={side}
      role="separator"
      aria-orientation={vertical ? 'horizontal' : 'vertical'}
      aria-label={label}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={Math.round(value)}
      title={`${label} · double-click to reset`}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onLostPointerCapture={() => {
        drag.current = null;
      }}
      onDoubleClick={() => onChange(defaultValue)}
      onKeyDown={handleKeyDown}
    />
  );
}
