import type { CertDomainSnapshot } from '../../../api';
import { fmtDateTime } from '../lib';

interface StageView {
  key: string;
  title: string;
  ok: boolean | null;
  meta: string;
  detail: string;
  detailClass: '' | 'ok' | 'warn' | 'bad';
}

/** 单阶段 → 展示行（applicable=false 的阶段不渲染） */
function stagesOf(d: CertDomainSnapshot): StageView[] {
  const out: StageView[] = [];
  if (d.local) {
    out.push({
      key: 'local',
      title: 'Local acme.sh',
      ok: true,
      meta: d.local.nextRenewAt ? `Auto renew ${fmtDateTime(d.local.nextRenewAt)}` : 'Renew window unknown',
      detail: d.local.renewalDue ? 'Renewal Due' : 'Issued By ' + d.local.issuer,
      detailClass: d.local.renewalDue ? 'warn' : 'ok',
    });
  }
  if (d.npm.applicable) {
    const npm = d.npm;
    const resultText =
      npm.lastResult === 'ok' ? 'Uploaded'
        : npm.lastResult === 'skipped' ? 'Hash Match'
          : npm.lastResult === 'failed' ? 'Failed'
            : 'No Sync Yet';
    const live = npm.live;
    const liveText = live
      ? live.error
        ? `Live Check Failed: ${live.error}`
        : live.hashMatch === true
          ? 'Live Hash Match ✓'
          : live.hashMatch === false
            ? 'Live Hash Mismatch ⚠'
            : 'Live Check Pending'
      : 'Live Check Not Configured';
    out.push({
      key: 'npm',
      title: 'NPM Sync',
      ok: npm.lastResult !== 'failed' && live?.hashMatch !== false,
      meta: npm.lastSyncAt ? `${resultText} · ${fmtDateTime(npm.lastSyncAt)}` : 'Never Synced',
      detail: [liveText, live?.expiresOn ? `NPM Expires ${fmtDateTime(live.expiresOn)}` : '']
        .filter(Boolean)
        .join(' · '),
      detailClass: live?.hashMatch === false || live?.error ? 'bad' : live?.hashMatch === true ? 'ok' : '',
    });
  }
  if (d.dsm.applicable) {
    const dsm = d.dsm;
    out.push({
      key: 'dsm',
      title: 'DSM (Manual)',
      ok: dsm.lastResult !== 'failed',
      meta: dsm.lastDeployAt ? `Deployed ${fmtDateTime(dsm.lastDeployAt)}` : 'Never Deployed',
      detail: dsm.lastMessage || (dsm.lastResult === 'failed' ? 'Last Deploy Failed' : 'syno-sync.sh Runs Manually (OTP)'),
      detailClass: dsm.lastResult === 'failed' ? 'bad' : '',
    });
  }
  const probe = d.probe;
  const servedText =
    probe.status === 'error'
      ? probe.error || 'Probe Failed'
      : probe.status === 'expired'
        ? 'Served Cert Expired'
        : probe.status === 'invalid'
          ? `Invalid Cert: ${probe.error}`
          : `Served Expires ${fmtDateTime(probe.servedNotAfter)} · ${probe.durationMs} ms`;
  out.push({
    key: 'probe',
    title: 'Live TLS',
    ok: probe.status === 'ok' ? (probe.matchesLocal !== false) : false,
    meta: `${probe.host}:${probe.port} · ${servedText}`,
    detail:
      probe.status === 'error'
        ? 'Endpoint Unreachable'
        : probe.matchesLocal === true
          ? 'Matches Local Cert ✓'
          : probe.matchesLocal === false
            ? 'Served Cert Differs From Local ⚠'
            : 'No Local Cert To Compare',
    detailClass:
      probe.status === 'error' || probe.status === 'expired' || probe.matchesLocal === false
        ? 'bad'
        : probe.matchesLocal === true
          ? 'ok'
          : '',
  });
  return out;
}

/** 部署管线：Local acme → NPM → DSM → Live TLS（applicable=false 的阶段隐藏） */
export function PipelineStages({ domain }: { domain: CertDomainSnapshot }) {
  const stages = stagesOf(domain);
  return (
    <div className="ptc-panel">
      <div className="ptc-sect">Pipeline</div>
      <div className="ptc-pipe">
        {stages.map((s, i) => (
          <div key={s.key} className="ptc-pipe-row">
            <span className="ptc-pipe-idx">{i + 1}</span>
            <span className="ptc-pipe-title">{s.title}</span>
            <span className={`ptc-pipe-state ${s.detailClass || (s.ok === false ? 'bad' : 'ok')}`}>
              {s.detail || (s.ok === false ? 'Not OK' : 'OK')}
            </span>
            <span className="ptc-pipe-meta">{s.meta}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
