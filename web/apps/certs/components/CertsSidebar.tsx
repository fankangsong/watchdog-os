import { ClassicyScrollArea } from '@classicy/classicy';
import type { CertsSummary, CertDomainSnapshot } from '../../../api';
import { fmtDays, STATUS_CLASS, STATUS_TEXT } from '../lib';

/** 左侧域名列表：状态点 + 剩余天数 + 下次续期；顶部显示汇总（告警数 / 最短剩余） */
export function CertsSidebar({
  domains,
  summary,
  error,
  selected,
  onSelect,
}: {
  domains: CertDomainSnapshot[];
  summary: CertsSummary | null;
  error: string;
  selected: string | null;
  onSelect: (domain: string) => void;
}) {
  return (
    <div className="ptc-side">
      <div className="ptc-side-head">
        <span>Domains</span>
        <span className="ptc-count">{domains.length}</span>
      </div>
      {error ? (
        <div className="ptc-side-error" role="alert">{error}</div>
      ) : (
        <ClassicyScrollArea className="ptc-side-scroll" vertical="auto" horizontal="never">
          <div className="ptc-side-list">
            {domains.length === 0 ? (
              <div className="ptc-side-empty">No Domains Configured</div>
            ) : (
              domains.map((d) => (
                <button
                  key={d.domain}
                  type="button"
                  className={`ptc-dcard${selected === d.domain ? ' on' : ''}`}
                  aria-pressed={selected === d.domain}
                  onClick={() => onSelect(d.domain)}
                >
                  <span className="ptc-dcard-row">
                    <span className={`ptc-dot ${STATUS_CLASS[d.status]}`} aria-hidden />
                    <span className="ptc-dcard-name" title={`${d.domain}:${d.probePort}`}>{d.domain}</span>
                  </span>
                  <span className="ptc-dcard-meta">
                    <span className={`ptc-badge ${STATUS_CLASS[d.status]}`}>{STATUS_TEXT[d.status]}</span>
                    <span>{fmtDays(d.local?.daysRemaining ?? d.probe.daysRemaining)}</span>
                  </span>
                </button>
              ))
            )}
          </div>
        </ClassicyScrollArea>
      )}
      <div className="ptc-side-foot">
        {summary && summary.alertCount > 0 ? (
          <span className="ptc-side-alert">{summary.alertCount} Alert{summary.alertCount === 1 ? '' : 's'}</span>
        ) : (
          <span>{domains.length > 0 && summary && summary.alertCount === 0 ? 'All Valid' : ''}</span>
        )}
        {summary?.minDaysRemaining != null && (
          <span title="Shortest Runway">Min {summary.minDaysRemaining} Days</span>
        )}
      </div>
    </div>
  );
}
