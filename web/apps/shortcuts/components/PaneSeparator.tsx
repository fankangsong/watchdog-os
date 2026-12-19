import { useRef, type KeyboardEvent, type PointerEvent } from 'react';

/**
 * 内容区分栏把手：7px 命中区跨在 1px 接缝上，不新增边线。
 * 行为照 demo window.js：pointer capture、Arrow ±16px、双击复位。
 */
export function PaneSeparator({
  side,
  value,
  min,
  max,
  defaultWidth,
  label,
  onChange,
}: {
  side: 'left' | 'right';
  value: number;
  min: number;
  max: number;
  defaultWidth: number;
  label: string;
  onChange: (width: number) => void;
}) {
  const drag = useRef<{ pointerId: number; startX: number; startWidth: number } | null>(null);

  const clamp = (width: number) => Math.min(max, Math.max(min, Math.round(width)));

  const handlePointerDown = (event: PointerEvent<HTMLButtonElement>) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startWidth: value,
    };
    event.currentTarget.focus({ preventScroll: true });
  };

  const handlePointerMove = (event: PointerEvent<HTMLButtonElement>) => {
    const state = drag.current;
    if (!state || state.pointerId !== event.pointerId) return;
    const dx = event.clientX - state.startX;
    onChange(clamp(side === 'left' ? state.startWidth + dx : state.startWidth - dx));
  };

  const endDrag = (event: PointerEvent<HTMLButtonElement>) => {
    const state = drag.current;
    if (!state || state.pointerId !== event.pointerId) return;
    drag.current = null;
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    // 右栏把手向右拖会变窄，因此方向键语义与左栏相反
    const delta = event.key === 'ArrowLeft' ? -16 : event.key === 'ArrowRight' ? 16 : 0;
    if (!delta) return;
    event.preventDefault();
    onChange(clamp(value + (side === 'left' ? delta : -delta)));
  };

  return (
    <button
      type="button"
      className="pt-sc-grip"
      data-side={side}
      role="separator"
      aria-orientation="vertical"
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
      onDoubleClick={() => onChange(defaultWidth)}
      onKeyDown={handleKeyDown}
    />
  );
}
