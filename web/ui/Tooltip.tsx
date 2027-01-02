import {
  useCallback,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import './Tooltip.css';

type TooltipProps = {
  /** 悬停时显示的提示内容 */
  content: ReactNode;
  /** 触发元素（固定渲染为 span，可直接承载方块 / 刻度线样式）的类 */
  className?: string;
  style?: CSSProperties;
  /** 优先展示方位，视口空间不足时自动翻转 */
  placement?: 'top' | 'bottom';
  children?: ReactNode;
};

type AnchorRect = { left: number; right: number; top: number; bottom: number };
type TipPosition = { left: number; top: number; above: boolean };

const VIEWPORT_MARGIN = 4;
const GAP = 6;

/**
 * 自研 Hover Tip：鼠标进入立即显示（跳过浏览器 title 的延迟），portal 到 body 防窗口 / 滚动区裁剪，
 * 入场带淡入上浮动画（reduced-motion 下关闭）；不使用 CSS :hover 态。
 */
export function Tooltip({ content, className, style, placement = 'top', children }: TooltipProps) {
  const tipId = useId();
  const anchorRef = useRef<HTMLSpanElement | null>(null);
  const tipRef = useRef<HTMLDivElement | null>(null);
  const anchorRectRef = useRef<AnchorRect | null>(null);
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<TipPosition | null>(null);

  const show = useCallback(() => {
    const el = anchorRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    anchorRectRef.current = { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
    setPos(null);
    setOpen(true);
  }, []);

  const hide = useCallback(() => {
    setOpen(false);
    setPos(null);
  }, []);

  useLayoutEffect(() => {
    if (!open) return;
    const rect = anchorRectRef.current;
    const tip = tipRef.current;
    if (!rect || !tip) return;
    const w = tip.offsetWidth;
    const h = tip.offsetHeight;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const spaceAbove = rect.top - GAP - h;
    const spaceBelow = vh - rect.bottom - GAP - h;
    let above = placement === 'top';
    if (above && spaceAbove < VIEWPORT_MARGIN && spaceBelow >= spaceAbove) above = false;
    if (!above && spaceBelow < VIEWPORT_MARGIN && spaceAbove >= VIEWPORT_MARGIN) above = true;
    const top = above
      ? Math.max(VIEWPORT_MARGIN, spaceAbove)
      : Math.min(vh - h - VIEWPORT_MARGIN, rect.bottom + GAP);
    const centerX = rect.left + (rect.right - rect.left) / 2;
    const left = Math.min(
      Math.max(VIEWPORT_MARGIN, centerX - w / 2),
      Math.max(VIEWPORT_MARGIN, vw - w - VIEWPORT_MARGIN)
    );
    setPos({ left: Math.round(left), top: Math.round(top), above });
  }, [open, placement]);

  return (
    <>
      <span
        ref={anchorRef}
        className={[className, open ? 'pt-tip-hot' : ''].filter(Boolean).join(' ')}
        style={style}
        aria-describedby={open ? tipId : undefined}
        onMouseEnter={show}
        onMouseLeave={hide}
      >
        {children}
      </span>
      {open &&
        createPortal(
          <div
            ref={tipRef}
            id={tipId}
            role="tooltip"
            className={`pt-tip${pos?.above === false ? ' pt-tip-below' : ''}`}
            style={pos ? { left: pos.left, top: pos.top } : { left: 0, top: 0, visibility: 'hidden' }}
          >
            {content}
          </div>,
          document.body
        )}
    </>
  );
}
