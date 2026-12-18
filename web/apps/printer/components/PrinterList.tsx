import { ClassicyBevelButton, ClassicyButtonToolbar, ClassicyButtonToolbarGroup } from '@classicy/classicy';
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

/** 链路：USB 由服务端 sysfs 探测；网络打印机由 CUPS 判定可达性 */
function linkStatus(p: PrinterInfo) {
  if (p.transport !== 'usb') {
    const scheme = p.deviceUri.split('://')[0] || 'other';
    const disconnected = p.link?.state === 'disconnected';
    return (
      <span>
        <strong className={disconnected ? 'wd-error' : 'wd-muted'}>● Network ({scheme})</strong>
        <span className="wd-muted"> · Reachability Determined By CUPS</span>
      </span>
    );
  }
  const link = p.link;
  if (!link) return <span className="wd-muted">○ {LINK_STATE_TEXT.unknown}</span>;
  if (link.state === 'connected') {
    return (
      <span>
        <strong className="wd-ok">● {LINK_STATE_TEXT.connected}</strong>
        <span className="wd-muted">
          {` · USB ${link.devicePath}`}
          {` · ${link.driverBound ? 'Driver Bound' : 'Driver Unbound'}`}
          {` · Since ${fmtClock(link.since)}`}
        </span>
      </span>
    );
  }
  if (link.state === 'disconnected') {
    return (
      <span>
        <strong className="wd-error">● {LINK_STATE_TEXT.disconnected}</strong>
        {link.lastSeen ? <span className="wd-muted">{' · Last Seen '}{fmtAgo(link.lastSeen)}</span> : null}
      </span>
    );
  }
  return (
    <span>
      <strong className="wd-muted">○ {LINK_STATE_TEXT.unknown}</strong>
      {link.detail ? <span className="wd-muted">{' · '}{link.detail}</span> : null}
    </span>
  );
}

/** 打印能力：暂停/缺纸/离线/队列长度 */
function readyStatus(p: PrinterInfo) {
  const ready = p.ready || { state: 'unknown', reasons: [], detail: '' };
  const text = p.state === 'processing' ? 'Printing' : READY_STATE_TEXT[ready.state] || ready.state;
  const tone = ready.state === 'ready' ? 'wd-ok' : ready.state === 'unknown' ? 'wd-muted' : 'wd-error';
  return (
    <span>
      <strong className={tone}>● {text}</strong>
      {p.accepting ? '' : <span className="wd-error"> · Rejecting New Jobs</span>}
      {ready.reasons.length ? <span className="wd-muted"> ({ready.reasons.join(', ')})</span> : null}
      {ready.detail ? <span className="wd-muted">{' · '}{ready.detail}</span> : null}
      <span className="wd-muted">{' · Queue '}{p.queuedJobCount ?? 0}</span>
    </span>
  );
}

/** 顶部汇总：数量 / 链路 / 异常 / 采集方式与新鲜度（探测降级时标黄） */
function PrinterSummary({ state }: { state: PrinterState }) {
  const total = state.printers.length;
  const linked = state.printers.filter((p) =>
    p.transport === 'usb' ? p.link?.state === 'connected' : p.link?.state !== 'disconnected'
  ).length;
  const issues = state.printers.filter((p) => ['offline', 'error', 'paused'].includes(p.ready?.state || '')).length;
  const probe = state.probe;
  const age = state.collectedAt ? Math.max(0, Math.round((Date.now() - state.collectedAt) / 1000)) : null;
  return (
    <div className="wd-printer-summary">
      <span>{total} Printers</span>
      <span>· {linked} Connected</span>
      <span className={issues ? 'wd-error' : 'wd-muted'}>· {issues} Issues</span>
      {probe && probe.method !== 'none' ? <span>· Probe {probe.method} {probe.durationMs}ms</span> : null}
      {age !== null ? <span>· {age} Sec Ago</span> : null}
      {probe?.degraded ? (
        <span className="wd-warn">· ⚠ Probe Degraded{probe.error ? `: ${probe.error}` : ''}</span>
      ) : null}
    </div>
  );
}

/** 打印机状态区（单台或多台逐行展示），每台附「打印测试页」按钮，暂停时附「恢复打印」 */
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
  if (!state) return <p className="wd-empty">{error || 'Loading…'}</p>;
  if (!state.available) return <p className="wd-empty">{state.error || 'CUPS Unavailable'}</p>;
  if (state.printers.length === 0) return <p className="wd-empty">No Printers Found</p>;
  return (
    <div className="wd-printer-list">
      <PrinterSummary state={state} />
      {state.printers.map((p) => {
        // 已停止（cupsdisable）或拒收新任务（cupsreject）都视为暂停，提供一键恢复
        const paused = p.state === 'stopped' || !p.accepting;
        // USB 链路确认断开时不能打印；探测 unknown 不阻止操作（可能只是探测手段不可用）
        const linkDown = p.transport === 'usb' && p.link?.state === 'disconnected';
        const rk = resumeKey(p.name);
        return (
          <div key={p.name} className="wd-printer-item">
            <div className="wd-printer-item-head">
              <strong>{p.name}</strong>
              {p.model ? <span className="wd-muted">· {p.model}</span> : null}
            </div>
            <div>Link: {linkStatus(p)}</div>
            <div>Ready: {readyStatus(p)}</div>
            <div className="wd-printer-uri">{p.deviceUri}</div>
            <div className="wd-printer-actions">
              <ClassicyButtonToolbar size="small">
                <ClassicyButtonToolbarGroup>
                  <ClassicyBevelButton
                    disabled={!!testingName || !p.accepting || linkDown}
                    title={linkDown ? 'USB Disconnected; Cannot Print' : undefined}
                    onClickFunc={() => onTestPage(p.name)}
                  >
                    {testingName === p.name ? 'Submitting…' : 'Print Test Page'}
                  </ClassicyBevelButton>
                </ClassicyButtonToolbarGroup>
                {paused && (
                  <ClassicyButtonToolbarGroup>
                    <ClassicyBevelButton
                      disabled={busy}
                      title="Clear The Stopped State And Accept New Jobs Again"
                      onClickFunc={() => onResume(p.name)}
                    >
                      {activeKey === rk ? 'Resuming…' : 'Resume Printing'}
                    </ClassicyBevelButton>
                  </ClassicyButtonToolbarGroup>
                )}
              </ClassicyButtonToolbar>
              {testResult && testResult.printer === p.name && (
                <span className={`wd-printer-feedback wd-break ${testResult.ok ? 'wd-ok' : 'wd-error'}`}>
                  {testResult.text}
                </span>
              )}
            </div>
            {feedback && feedback.key === rk && (
              <div className={`wd-printer-feedback wd-break ${feedback.ok ? 'wd-ok' : 'wd-error'}`}>
                {feedback.text}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
