import type { CertDomainSnapshot, CertsThresholds } from '../../../api';
import { fmtDate, fmtDateTime, fmtDays, runwayClass, runwayPct, STATUS_CLASS, STATUS_TEXT } from '../lib';

/**
 * 右侧主面板：Overview（证书事实 + 剩余天数刻度条）。
 * runDays 取本机与在役证书中较短者；无本机证书时显示 External 说明。
 */
export function DomainPanel({ domain, thresholds }: { domain: CertDomainSnapshot; thresholds: CertsThresholds }) {
  const local = domain.local;
  const runDays =
    domain.probe.daysRemaining != null && (local == null || domain.probe.daysRemaining < local.daysRemaining)
      ? domain.probe.daysRemaining
      : local?.daysRemaining ?? domain.probe.daysRemaining;

  return (
    <div className="ptc-panel">
      <div className="ptc-panel-head">
        <span className="ptc-panel-name" title={`${domain.domain}:${domain.probePort}`}>{domain.domain}</span>
        <span className={`ptc-badge ${STATUS_CLASS[domain.status]}`}>{STATUS_TEXT[domain.status]}</span>
        <span className="ptc-panel-port">:{domain.probePort}</span>
      </div>

      {local ? (
        <div className="ptc-facts">
          <div className="ptc-fact"><span>Issuer</span><b title={local.issuer}>{local.issuer}</b></div>
          <div className="ptc-fact"><span>Expires</span><b>{fmtDate(local.notAfter)}</b></div>
          <div className="ptc-fact"><span>Days Left</span><b>{fmtDays(local.daysRemaining)}</b></div>
          <div className="ptc-fact">
            <span>Next Renew</span>
            <b>{local.nextRenewAt ? fmtDate(local.nextRenewAt) : '—'}</b>
          </div>
          <div className="ptc-fact"><span>Valid From</span><b>{fmtDate(local.notBefore)}</b></div>
          <div className="ptc-fact"><span>Serial</span><b title={local.serial}>{local.serial.slice(0, 24) || '—'}</b></div>
          <div className="ptc-fact ptc-fact-wide">
            <span>SANs</span>
            <b title={local.sans.join(', ')}>{local.sans.join(', ') || local.subject}</b>
          </div>
        </div>
      ) : (
        <div className="ptc-external">
          External certificate — not managed by renew-ssl
          {domain.probe.servedNotAfter ? (
            <span className="ptc-external-meta">
              {' '}Served cert expires {fmtDateTime(domain.probe.servedNotAfter)} · {fmtDays(domain.probe.daysRemaining)}
            </span>
          ) : null}
        </div>
      )}

      <div className="ptc-sect">Runway (0–90 Days)</div>
      <div className="ptc-bar">
        <div
          className={`ptc-bar-fill ${runwayClass(runDays, thresholds.warnDays, thresholds.criticalDays)}`}
          style={{ width: `${runwayPct(runDays)}%` }}
        />
        <span className="ptc-bar-mark warn-mark" style={{ left: `${markPct(thresholds.warnDays)}%` }} title={`Warn < ${thresholds.warnDays}d`} />
        <span className="ptc-bar-mark crit-mark" style={{ left: `${markPct(thresholds.criticalDays)}%` }} title={`Critical < ${thresholds.criticalDays}d`} />
      </div>
      <div className="ptc-bar-scale">
        <span>90d</span>
        <span>0d</span>
      </div>
      {local?.renewalDue ? (
        <div className="ptc-due" role="alert">
          Renewal window reached — next cron run (daily 04:20) should renew, or run Renewal Check now.
        </div>
      ) : null}
    </div>
  );
}

/** 阈值刻度在 0–90 天条上的位置（warn=30d → 66.7%，critical=14d → 84.4%） */
function markPct(days: number): number {
  return Math.min(100, Math.max(0, ((90 - days) / 90) * 100));
}
