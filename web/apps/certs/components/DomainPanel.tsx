import type { CertDomainSnapshot, CertsThresholds } from '../../../api';
import { Tooltip } from '../../../ui/Tooltip';
import {
  fmtDate,
  fmtDateTime,
  fmtDays,
  runwayClass,
  STATUS_CLASS,
  STATUS_TEXT,
} from '../lib';

/** 跑道格数：整条轴固定为 [签发时间 → 到期时间]，共 91 格 */
const RUNWAY_CELLS = 91;
const RUNWAY_CELL_INDEX = Array.from({ length: RUNWAY_CELLS }, (_, i) => i);

/**
 * 右侧主面板：Overview（证书事实 + 剩余寿命跑道条）。
 * 跑道左端 = 签发时间（本机 notBefore；无本机证书的外部证书用探活 servedNotBefore），
 * 右端 = 到期时间（本机 notAfter 或探活 servedNotAfter，与上方 Expires / Days Left 同源）；
 * 点亮右侧格子表示 [今天 → 到期] 的剩余区间，右端始终贴住到期线，越接近到期亮区越短。
 */
export function DomainPanel({ domain, thresholds }: { domain: CertDomainSnapshot; thresholds: CertsThresholds }) {
  const local = domain.local;
  const probe = domain.probe;
  const startAt = local ? local.notBefore : probe.servedNotBefore;
  const expiresAt = local ? local.notAfter : probe.servedNotAfter;
  const daysLeft = local ? local.daysRemaining : probe.daysRemaining;
  const nowMs = Date.now();
  const validSpan = expiresAt != null && startAt != null && expiresAt > startAt;
  const fillClass = runwayClass(daysLeft, thresholds.warnDays, thresholds.criticalDays);
  const expired = expiresAt != null && nowMs >= expiresAt;

  /** 时间戳在 [startAt, expiresAt] 区间内对应的格子位置（0–91，91 = 右端到期线） */
  const posCells = (ms: number) =>
    validSpan ? Math.min(RUNWAY_CELLS, Math.max(0, ((ms - startAt) / (expiresAt - startAt)) * RUNWAY_CELLS)) : 0;
  const markPct = (ms: number) => (posCells(ms) / RUNWAY_CELLS) * 100;
  const warnAt = validSpan ? expiresAt! - thresholds.warnDays * 86_400_000 : null;
  const critAt = validSpan ? expiresAt! - thresholds.criticalDays * 86_400_000 : null;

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

      <div className="ptc-sect">Runway</div>
      <div className="ptc-runway">
        {validSpan && warnAt != null && critAt != null && (
          <div className="ptc-runway-ticks" role="img" aria-label={`Thresholds: Warn ${fmtDays(thresholds.warnDays)}, Critical ${fmtDays(thresholds.criticalDays)}`}>
            {warnAt > startAt! && warnAt < expiresAt && (
              <Tooltip
                className="ptc-tick warn-tick"
                style={{ left: `${markPct(warnAt)}%` }}
                content={`Warn Threshold · ${fmtDays(thresholds.warnDays)} Left · ${fmtDate(warnAt)}`}
              />
            )}
            {critAt > startAt! && critAt < expiresAt && (
              <Tooltip
                className="ptc-tick crit-tick"
                style={{ left: `${markPct(critAt)}%` }}
                content={`Critical Threshold · ${fmtDays(thresholds.criticalDays)} Left · ${fmtDate(critAt)}`}
              />
            )}
          </div>
        )}
        <div className="ptc-bar" role="img" aria-label={`Runway: ${fmtDays(daysLeft)}`}>
          <div className="ptc-bar-cells">
            {RUNWAY_CELL_INDEX.map((i) => {
              if (!validSpan) {
                return <Tooltip key={i} className="ptc-bar-cell" content="Certificate dates unavailable" />;
              }
              // 第 i 格覆盖 [cellT0, cellT1]：与剩余寿命区间 [nowMs, expiresAt] 相交即点亮（右端钉死在到期线）
              const cellT0 = startAt! + ((expiresAt - startAt!) * i) / RUNWAY_CELLS;
              const cellT1 = startAt! + ((expiresAt - startAt!) * (i + 1)) / RUNWAY_CELLS;
              const lit = !expired && cellT1 > nowMs;
              const tipDate = cellT0 < nowMs && cellT1 > nowMs ? `Today · ${fmtDate(nowMs)}` : fmtDate(cellT0);
              return (
                <Tooltip
                  key={i}
                  className={`ptc-bar-cell${lit ? ` ${fillClass}` : ''}`}
                  content={tipDate}
                />
              );
            })}
          </div>
        </div>
      </div>
      <div className="ptc-bar-scale">
        <span>{startAt != null ? `Issued ${fmtDate(startAt)}` : 'Issued —'}</span>
        <span>{expiresAt != null ? `Expires ${fmtDate(expiresAt)}` : 'Expires —'}</span>
      </div>
      {local?.renewalDue ? (
        <div className="ptc-due" role="alert">
          Renewal window reached — next cron run (daily 04:20) should renew, or run Renewal Check now.
        </div>
      ) : null}
    </div>
  );
}
