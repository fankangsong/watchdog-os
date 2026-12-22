import { useMemo, useState } from 'react';
import type { CertHistoryEntry, RenewalRunState } from '../../../api';
import { fmtTime, SOURCE_LABEL } from '../lib';

type SourceFilter = 'all' | 'renew' | 'npm' | 'dsm';

const FILTERS: Array<{ key: SourceFilter; label: string }> = [
  { key: 'all', label: 'All' },
  { key: 'renew', label: 'Renewal' },
  { key: 'npm', label: 'NPM' },
  { key: 'dsm', label: 'DSM' },
];

const DAY_TITLES = new Intl.DateTimeFormat('en-US', {
  weekday: 'short',
  month: 'short',
  day: 'numeric',
  year: 'numeric',
});
const DAY_KEY = new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit' });

/** 手动续期检查的运行状态行（进行中 / 结束摘要 + 输出尾部展开） */
function RenewalRunRow({ run }: { run: RenewalRunState }) {
  const [expanded, setExpanded] = useState(false);
  if (!run.running && !run.finishedAt) return null;
  const elapsed = run.running && run.startedAt ? Math.round((Date.now() - run.startedAt) / 1000) : null;
  return (
    <div className="ptc-run-row">
      {run.running ? (
        <span className="ptc-run-state" role="status">
          <span className="ptc-run-spinner" aria-hidden />
          Renewal Check Running{elapsed != null ? ` · ${elapsed}s` : ''}…
        </span>
      ) : (
        <span className={`ptc-run-state ${run.exitCode === 0 && !run.error ? '' : 'bad'}`} role="status">
          Renewal Check {run.timedOut ? 'Timed Out' : 'Finished'}
          {run.exitCode != null ? ` · Exit ${run.exitCode}` : ''}
          {run.error ? ` · ${run.error}` : ''}
        </span>
      )}
      {run.outputTail ? (
        <button type="button" className="ptc-run-toggle" onClick={() => setExpanded((v) => !v)}>
          {expanded ? 'Hide Output' : 'Show Output'}
        </button>
      ) : null}
      {expanded && run.outputTail ? (
        <pre className="ptc-run-output">{run.outputTail}</pre>
      ) : null}
    </div>
  );
}

/**
 * 历史时间线：renew.log / npm-sync.log / syno-sync.log 合并后的结构化条目，
 * 按天分组 + 来源过滤；日志消息原文展示（中文日志保持原样）。
 */
export function HistoryTimeline({
  history,
  renewalRun,
}: {
  history: CertHistoryEntry[];
  renewalRun: RenewalRunState;
}) {
  const [filter, setFilter] = useState<SourceFilter>('all');

  const groups = useMemo(() => {
    const shown = filter === 'all' ? history : history.filter((e) => e.source === filter);
    const out: Array<{ day: string; title: string; entries: CertHistoryEntry[] }> = [];
    let cur: { day: string; title: string; entries: CertHistoryEntry[] } | null = null;
    for (const e of shown) {
      const day = DAY_KEY.format(new Date(e.at));
      if (!cur || cur.day !== day) {
        cur = { day, title: DAY_TITLES.format(new Date(e.at)), entries: [] };
        out.push(cur);
      }
      cur.entries.push(e);
    }
    return out;
  }, [history, filter]);

  return (
    <div className="ptc-panel ptc-history">
      <div className="ptc-sect ptc-history-head">
        <span>History</span>
        <span className="ptc-chips" role="group" aria-label="History Filter">
          {FILTERS.map((f) => (
            <button
              key={f.key}
              type="button"
              className={`ptc-chip${filter === f.key ? ' on' : ''}`}
              aria-pressed={filter === f.key}
              onClick={() => setFilter(f.key)}
            >
              {f.label}
            </button>
          ))}
        </span>
      </div>
      <div className="ptc-timeline">
        <RenewalRunRow run={renewalRun} />
        {history.length === 0 ? (
          <div className="ptc-timeline-empty">No History Found (Log Files Missing Or Empty)</div>
        ) : (
          groups.map((g) => (
            <div key={g.day} className="ptc-tl-day">
              <div className="ptc-tl-day-title">{g.title}</div>
              {g.entries.map((e, i) => (
                <div key={`${e.at}|${i}`} className="ptc-tl-row">
                  <span className="ptc-tl-time">{fmtTime(e.at)}</span>
                  <span className={`ptc-tl-src ptc-tl-src-${e.source}`}>{SOURCE_LABEL[e.source]}</span>
                  <span className={`ptc-tl-dot ${e.level}`} aria-hidden />
                  <span className="ptc-tl-msg" title={e.message}>{e.message}</span>
                </div>
              ))}
            </div>
          ))
        )}
      </div>
    </div>
  );
}
