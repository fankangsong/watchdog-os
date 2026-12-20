import type { StatusNotice } from '../lib';

/** 最底部状态栏：左侧状态提示，右侧工作区名与面板计数 */
export function LayoutStatusBar({
  notice,
  workspaceName,
  panelCount,
}: {
  notice: StatusNotice;
  workspaceName: string;
  panelCount: number;
}) {
  return (
    <footer className="pt-ly-statusbar" role="status" aria-live="polite">
      <i className={`pt-ly-dot tone-${notice.tone}`} aria-hidden="true" />
      <span className="pt-ly-status-msg">{notice.text}</span>
      <span className="pt-ly-status-sp" aria-hidden="true" />
      <span className="pt-ly-status-stat pt-ly-status-workspace">{workspaceName}</span>
      <span className="pt-ly-status-stat">{`${panelCount} / 3 Panels`}</span>
    </footer>
  );
}
