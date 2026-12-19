import type { ReactNode } from 'react';
import type { PrinterInfo, PrinterState } from '../../../api';
import {
  LINK_STATE_TEXT,
  READY_STATE_TEXT,
  fmtAgo,
  fmtClock,
  resumeKey,
  type ActionFeedback,
  type TestPageResult,
} from '../lib';

type Tone = 'ok' | 'bad' | 'idle';

/** 详情独立成行，与状态行共用左侧标签缩进，避免长文本把状态挤成参差的多行 */
function Detail({ children, bad }: { children: ReactNode; bad?: boolean }) {
  return <span className={`ptp-detail${bad ? ' bad' : ''}`}>{children}</span>;
}

/** 状态行：6px 圆点（ok 绿 / bad 红 / idle 灰）+ 状态文字，详情由 children 逐行给出 */
function StateLine({ tone, text, children }: { tone: Tone; text: string; children?: ReactNode }) {
  return (
    <>
      <span className="ptp-status-line">
        <i className={`ptp-lamp ${tone}`} aria-hidden="true" />
        <span className={`ptp-state ${tone === 'idle' ? '' : tone}`}>{text}</span>
      </span>
      {children}
    </>
  );
}

/** 链路：USB 由服务端 sysfs 探测；网络打印机由 CUPS 判定可达性 */
function linkStatus(p: PrinterInfo) {
  if (p.transport !== 'usb') {
    const scheme = p.deviceUri.split('://')[0] || 'other';
    const disconnected = p.link?.state === 'disconnected';
    return (
      <StateLine tone={disconnected ? 'bad' : 'ok'} text={`Network (${scheme})`}>
        <Detail>Reachability Determined By CUPS</Detail>
      </StateLine>
    );
  }
  const link = p.link;
  if (!link) return <StateLine tone="idle" text={LINK_STATE_TEXT.unknown} />;
  if (link.state === 'connected') {
    return (
      <StateLine tone="ok" text={LINK_STATE_TEXT.connected}>
        <Detail>USB {link.devicePath}</Detail>
        <Detail>
          {link.driverBound ? 'Driver Bound' : 'Driver Unbound'} · Since {fmtClock(link.since)}
        </Detail>
      </StateLine>
    );
  }
  if (link.state === 'disconnected') {
    return (
      <StateLine tone="bad" text={LINK_STATE_TEXT.disconnected}>
        {link.lastSeen ? <Detail>Last Seen {fmtAgo(link.lastSeen)}</Detail> : null}
      </StateLine>
    );
  }
  return (
    <StateLine tone="idle" text={LINK_STATE_TEXT.unknown}>
      {link.detail ? <Detail>{link.detail}</Detail> : null}
    </StateLine>
  );
}

/** 打印能力：暂停 / 缺纸 / 离线 / 队列长度 */
function readyStatus(p: PrinterInfo) {
  const ready = p.ready || { state: 'unknown', reasons: [], detail: '' };
  const text = p.state === 'processing' ? 'Printing' : READY_STATE_TEXT[ready.state] || ready.state;
  const tone: Tone = ready.state === 'ready' ? 'ok' : ready.state === 'unknown' ? 'idle' : 'bad';
  return (
    <StateLine tone={tone} text={text}>
      {p.accepting ? null : <Detail bad>Rejecting New Jobs</Detail>}
      {ready.reasons.length ? <Detail>{ready.reasons.join(', ')}</Detail> : null}
      {ready.detail ? <Detail>{ready.detail}</Detail> : null}
      <Detail>Queue {p.queuedJobCount ?? 0}</Detail>
    </StateLine>
  );
}

/** 顶部工具栏：总数 / 链路 / 异常汇总 + 立即刷新 */
export function PrinterToolbar({
  state,
  onRefresh,
}: {
  state: PrinterState | null;
  onRefresh: () => void;
}) {
  const printers = state?.printers ?? [];
  const total = printers.length;
  const linked = printers.filter((p) =>
    p.transport === 'usb' ? p.link?.state === 'connected' : p.link?.state !== 'disconnected'
  ).length;
  const issues = printers.filter((p) => ['offline', 'error', 'paused'].includes(p.ready?.state || '')).length;
  return (
    <div className="ptp-toolbar">
      <div className="ptp-stats">
        <span className="ptp-stat">
          <b>{total}</b>Printers
        </span>
        <span className="ptp-stat">
          <b>{linked}</b>Connected
        </span>
        <span className={`ptp-stat${issues ? ' bad' : ''}`}>
          <b>{issues}</b>Issues
        </span>
      </div>
      <span className="ptp-spacer" />
      <button type="button" className="ptp-btn" onClick={onRefresh}>
        Refresh
      </button>
    </div>
  );
}

/** 打印机列表（左栏）：每台一张白纸卡片，附「Print Test Page」与暂停时的「Resume Printing」 */
export function PrinterList({
  state,
  error,
  testingName,
  testResult,
  onTestPage,
  onResume,
  busy,
  activeKey,
  feedback,
}: {
  state: PrinterState | null;
  error: string;
  testingName: string;
  testResult: TestPageResult | null;
  onTestPage: (name: string) => void;
  onResume: (name: string) => void;
  busy: boolean;
  activeKey: string | null;
  feedback: ActionFeedback | null;
}) {
  if (!state) return <p className="ptp-empty">{error || 'Loading…'}</p>;
  if (!state.available) return <p className="ptp-empty">{state.error || 'CUPS Unavailable'}</p>;
  if (state.printers.length === 0) return <p className="ptp-empty">No Printers Found</p>;
  return (
    <div className="ptp-list">
      {state.printers.map((p) => {
        // 已停止（cupsdisable）或拒收新任务（cupsreject）都视为暂停，提供一键恢复
        const paused = p.state === 'stopped' || !p.accepting;
        // USB 链路确认断开时不能打印；探测 unknown 不阻止操作（可能只是探测手段不可用）
        const linkDown = p.transport === 'usb' && p.link?.state === 'disconnected';
        const rk = resumeKey(p.name);
        return (
          <div key={p.name} className="ptp-card">
            <div className="ptp-card-head">
              <span className="ptp-card-name" title={p.name}>
                {p.name}
              </span>
              {p.model ? (
                <span className="ptp-card-model" title={p.model}>
                  {p.model}
                </span>
              ) : null}
            </div>
            <div className="ptp-fields">
              <div className="ptp-field">
                <span className="ptp-field-label">Link</span>
                <div className="ptp-field-value">{linkStatus(p)}</div>
              </div>
              <div className="ptp-field">
                <span className="ptp-field-label">Ready</span>
                <div className="ptp-field-value">{readyStatus(p)}</div>
              </div>
              <div className="ptp-field">
                <span className="ptp-field-label">Device</span>
                <div className="ptp-field-value">
                  <span className="ptp-uri" title={p.deviceUri}>
                    {p.deviceUri}
                  </span>
                </div>
              </div>
            </div>
            <div className="ptp-card-actions">
              <button
                type="button"
                className="ptp-btn"
                disabled={!!testingName || !p.accepting || linkDown}
                title={linkDown ? 'USB Disconnected; Cannot Print' : undefined}
                onClick={() => onTestPage(p.name)}
              >
                {testingName === p.name ? 'Submitting…' : 'Print Test Page'}
              </button>
              {paused && (
                <button
                  type="button"
                  className="ptp-btn"
                  disabled={busy}
                  title="Clear The Stopped State And Accept New Jobs Again"
                  onClick={() => onResume(p.name)}
                >
                  {activeKey === rk ? 'Resuming…' : 'Resume Printing'}
                </button>
              )}
            </div>
            {testResult && testResult.printer === p.name && (
              <div className={`ptp-feedback ${testResult.ok ? 'ok' : 'bad'}`}>{testResult.text}</div>
            )}
            {feedback && feedback.key === rk && (
              <div className={`ptp-feedback ${feedback.ok ? 'ok' : 'bad'}`}>{feedback.text}</div>
            )}
          </div>
        );
      })}
    </div>
  );
}
