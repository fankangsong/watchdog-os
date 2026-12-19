import type { ReactNode } from 'react';
import { DisclosureIcon } from '../icons';

/** 折叠分节：标题行可点击展开/收起；右侧可放独立动作（如 Jump to Latest） */
export function CollapsibleSection({
  id,
  title,
  open,
  onToggle,
  action,
  className,
  children,
}: {
  id: string;
  title: string;
  open: boolean;
  onToggle: () => void;
  action?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section
      id={id}
      className={`pt-sc-section${className ? ` ${className}` : ''}${open ? ' open' : ''}`}
      aria-labelledby={`${id}-title`}
    >
      <div className="pt-sc-section-head">
        <button
          type="button"
          className="pt-sc-collapse-btn"
          aria-expanded={open}
          aria-controls={`${id}-body`}
          onClick={onToggle}
        >
          <DisclosureIcon size={12} open={open} />
          <span id={`${id}-title`} className="pt-sc-section-title">
            {title}
          </span>
        </button>
        {action}
      </div>
      {open && (
        <div id={`${id}-body`} className="pt-sc-section-body">
          {children}
        </div>
      )}
    </section>
  );
}
