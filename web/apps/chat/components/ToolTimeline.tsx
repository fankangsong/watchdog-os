import { memo } from 'react';
import type { ToolStep } from '../lib';

/** 工具调用时间线：Platinum 凹陷白格；每步 12px 状态灯 + 名称 + 状态/耗时，详情可展开。
    memo 化：steps 数组引用仅在活跃行的 commit 中变化，非活跃历史行命中缓存跳过重渲染。 */
export const ToolTimeline = memo(function ToolTimeline({
  steps,
  live,
  label = 'Tool Calls',
}: {
  steps: ToolStep[];
  live: boolean;
  label?: string;
}) {
  const running = steps.some((s) => s.status === 'running');
  return (
    <details className="wd-chat-disclosure wd-chat-tools-block">
      <summary>{label} · {steps.length}{running && live ? ' · Running' : ''}</summary>
      <div className="wd-chat-tools-list">
          {steps.map((s, i) => {
            const dur =
              s.status !== 'running' && s.endedAt
                ? `${Math.max(1, Math.round((s.endedAt - s.startedAt) / 100) / 10)}s`
                : undefined;
            return (
              <div key={`${s.key}-${i}`} className={`wd-chat-tools-step ${s.status}${i === steps.length - 1 ? ' last' : ''}`}>
                <span className="wd-chat-tools-mark" aria-hidden="true" />
                <span className="wd-chat-tools-step-name">{s.name}</span>
                <span className="wd-chat-tools-step-state">
                  {s.status === 'running' ? 'Running…' : s.status === 'error' ? 'Error' : dur ?? 'Done'}
                </span>
              </div>
            );
          })}
          {steps.map((s, i) =>
            s.args || s.result || s.detail ? (
              <details key={`${s.key}-${i}-details`} className="wd-chat-disclosure wd-chat-tools-detail">
                <summary>Details</summary>
                {s.args && (
                  <>
                    <div className="wd-chat-tools-detail-label">Arguments</div>
                    <pre>{s.args}</pre>
                  </>
                )}
                {s.result && (
                  <>
                    <div className="wd-chat-tools-detail-label">Result</div>
                    <pre>{s.result}</pre>
                  </>
                )}
                {s.detail && (
                  <>
                    <div className="wd-chat-tools-detail-label">Event</div>
                    <pre>{s.detail}</pre>
                  </>
                )}
              </details>
            ) : null
          )}
      </div>
    </details>
  );
});
