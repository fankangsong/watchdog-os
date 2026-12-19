import type { ReactNode } from 'react';
import { CloseIcon } from '../icons';

/** 侧栏 / 日志栏共用的 20px 面板头：标题占满省略，meta 或状态点靠右 */
export function PanelHeader({
  title,
  meta,
  closeLabel,
  onClose,
}: {
  title: string;
  meta?: ReactNode;
  closeLabel: string;
  onClose: () => void;
}) {
  return (
    <div className="pt-sc-panel-head">
      <span className="pt-sc-panel-title">{title}</span>
      {meta != null && <span className="pt-sc-panel-meta">{meta}</span>}
      <button
        type="button"
        className="pt-sc-panel-close"
        aria-label={closeLabel}
        title={closeLabel}
        onClick={onClose}
      >
        <CloseIcon size={12} />
      </button>
    </div>
  );
}
