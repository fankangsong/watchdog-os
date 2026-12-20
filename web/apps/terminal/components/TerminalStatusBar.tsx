import { type TerminalLink, type TerminalLinkState } from '../lib';

interface TerminalStatusBarProps {
  link: TerminalLink;
  cols: number;
  rows: number;
  shell: string;
}

const LABELS: Record<TerminalLinkState, string> = {
  idle: 'Idle',
  connecting: 'Connecting',
  connected: 'Connected',
  error: 'Disconnected',
};

/** 终端状态行：真实连接状态、PTY 行列与 shell（来自 /api/terminal/status）。 */
export function TerminalStatusBar({ link, cols, rows, shell }: TerminalStatusBarProps) {
  return (
    <div className="wd-term-status" role="status">
      <span className="wd-term-conn" title={link.message || undefined}>
        <i className={`wd-term-dot${link.state === 'connected' ? '' : ' off'}`} aria-hidden="true" />
        {LABELS[link.state]}
      </span>
      <span className="wd-term-status-sp" />
      <span className="wd-term-figures">{cols}×{rows} · {shell || 'shell'} · utf-8</span>
    </div>
  );
}
