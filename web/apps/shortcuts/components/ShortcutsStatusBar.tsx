import { RUN_STATUS_LABEL, type RunStatus } from '../lib';

export type StatusBarNotice = {
  text: string;
  tone: 'ok' | 'bad' | 'warn' | 'muted';
};

/** 底部状态行：15px 总高，右侧计数在窄容器由 CSS 收起 */
export function ShortcutsStatusBar({
  notice,
  selectionLabel,
  countText,
}: {
  notice: StatusBarNotice;
  selectionLabel: string;
  countText: string;
}) {
  return (
    <footer className="pt-sc-statusbar" role="status" aria-live="polite">
      <i className={`pt-sc-dot tone-${notice.tone}`} aria-hidden="true" />
      <span className={`pt-sc-status-msg${notice.tone === 'bad' ? ' bad' : ''}`}>{notice.text}</span>
      <span className="pt-sc-status-sp" aria-hidden="true" />
      <span className="pt-sc-status-stat pt-sc-status-selection">{selectionLabel}</span>
      <span className="pt-sc-status-stat pt-sc-status-count">{countText}</span>
    </footer>
  );
}

/** 供应用层把运行状态转成状态栏通知 */
export function statusNotice(status: RunStatus, name: string): StatusBarNotice {
  if (status === 'running') return { text: `Running ${name}…`, tone: 'ok' };
  if (status === 'succeeded') return { text: `${name} finished`, tone: 'ok' };
  if (status === 'failed' || status === 'lost') return { text: `${name} ${RUN_STATUS_LABEL[status]}`, tone: 'bad' };
  if (status === 'interrupted') return { text: `${name} was interrupted`, tone: 'warn' };
  return { text: `${name} was stopped`, tone: 'muted' };
}
