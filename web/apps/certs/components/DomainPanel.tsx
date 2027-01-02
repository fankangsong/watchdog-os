import type { CertDomainSnapshot, CertsThresholds } from '../../../api';
import { Tooltip } from '../../../ui/Tooltip';
import {
  fmtDate,
  fmtDateTime,
  fmtDays,
  fmtYmdOffset,
  runwayClass,
  todayBaseMs,
  STATUS_CLASS,
  STATUS_TEXT,
} from '../lib';

/** 跑道刻度总天数（左 90d / 右 0d） */
const RUNWAY_DAYS = 90;
/** 每格代表 1 天：从左到右为 90d … 0d，共 91 格 */
const RUNWAY_CELL_DAYS = Array.from({ length: RUNWAY_DAYS + 1 }, (_, i) => RUNWAY_DAYS - i);

/**
 * 右侧主面板：Overview（证书事实 + 剩余天数方块刻度条）。
 * runDays 取本机与在役证书中较短者；无本机证书时显示 External 说明。
 */
export function DomainPanel({ domain, thresholds }: { domain: CertDomainSnapshot; thresholds: CertsThresholds }) {
  const local = domain.local;
  const runDays =
    domain.probe.daysRemaining != null && (local == null || domain.probe.daysRemaining < local.daysRemaining)
      ? domain.probe.daysRemaining
      : local?.daysRemaining ?? domain.probe.daysRemaining;
  const baseMs = todayBaseMs();
  const fillClass = runwayClass(runDays, thresholds.warnDays, thresholds.criticalDays);
  const markDate = (days: number) => fmtYmdOffset(baseMs, days);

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
      <div className="ptc-runway">
        <div className="ptc-runway-ticks" role="img" aria-label={`Thresholds: Warn ${fmtDays(thresholds.warnDays)}, Critical ${fmtDays(thresholds.criticalDays)}`}>
          <Tooltip
            className="ptc-tick warn-tick"
            style={{ left: `${markPct(thresholds.warnDays)}%` }}
            content={`Warn Threshold · ${fmtDays(thresholds.warnDays)} · ${markDate(thresholds.warnDays)}`}
          />
          <Tooltip
            className="ptc-tick crit-tick"
            style={{ left: `${markPct(thresholds.criticalDays)}%` }}
            content={`Critical Threshold · ${fmtDays(thresholds.criticalDays)} · ${markDate(thresholds.criticalDays)}`}
          />
        </div>
        <div className="ptc-bar" role="img" aria-label={`Runway: ${fmtDays(runDays)}`}>
          <div className="ptc-bar-cells">
            {RUNWAY_CELL_DAYS.map((days) => (
              <Tooltip
                key={days}
                className={`ptc-bar-cell${runDays != null && days <= runDays ? ` ${fillClass}` : ''}`}
                content={fmtYmdOffset(baseMs, days)}
              />
            ))}
          </div>
        </div>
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

/** 阈值刻度在第 days 天格右缘的位置（91 格逐日方块：90d → 0d） */
function markPct(days: number): number {
  return Math.min(100, Math.max(0, ((RUNWAY_DAYS + 1 - days) / (RUNWAY_DAYS + 1)) * 100));
}
