import { useEffect, useState } from 'react';
import type { PrinterInfo, PrinterJob, PrinterState } from '../../../api';
import {
  deleteKey,
  isTestPageJob,
  resumeKey,
  type ActionFeedback,
  type TestPageResult,
} from '../lib';

type Tone = 'ok' | 'bad' | 'idle';
type WorkTone = Tone | 'info';
type WorkKind = 'ready' | 'printing' | 'error' | 'unknown';

/** 连接插头图标：实心插头 + 线缆；非连接态线缆中间留缺口 */
function PlugIcon({ tone, plugged }: { tone: Tone; plugged: boolean }) {
  return (
    <svg
      className={`ptp-icon ptp-plug-icon ${tone}`}
      viewBox="0 0 16 16"
      width="16"
      height="16"
      aria-hidden="true"
      focusable="false"
      shapeRendering="crispEdges"
    >
      <rect x="5" y="1" width="2" height="4" />
      <rect x="9" y="1" width="2" height="4" />
      <rect x="3" y="5" width="10" height="6" />
      {plugged ? (
        <rect x="7" y="11" width="2" height="5" />
      ) : (
        <>
          <rect x="7" y="11" width="2" height="2" />
          <rect x="7" y="14" width="2" height="2" />
        </>
      )}
    </svg>
  );
}

/** 打印工作状态图标：打印机 + 数据传输动画；ready 对勾 / error 感叹号 / unknown 双点 */
function PrinterWorkIcon({ kind }: { kind: WorkKind }) {
  return (
    <svg
      className={`ptp-icon ptp-work-icon ${kind}`}
      viewBox="0 0 16 16"
      width="16"
      height="16"
      aria-hidden="true"
      focusable="false"
      shapeRendering="crispEdges"
    >
      <rect x="4" y="1" width="8" height="4" />
      <rect x="1" y="5" width="14" height="7" />
      <rect x="4" y="12" width="8" height="3" />
      {kind === 'printing' && (
        <>
          <rect className="ptp-transfer-dot d1" x="2" y="9" width="2" height="2" />
          <rect className="ptp-transfer-dot d2" x="2" y="9" width="2" height="2" />
          <rect className="ptp-transfer-dot d3" x="2" y="9" width="2" height="2" />
        </>
      )}
      {kind === 'ready' && (
        <g className="ptp-icon-cut">
          <rect x="4" y="8" width="2" height="2" />
          <rect x="6" y="10" width="2" height="2" />
          <rect x="8" y="8" width="2" height="2" />
          <rect x="10" y="6" width="2" height="2" />
        </g>
      )}
      {kind === 'error' && (
        <g className="ptp-icon-cut">
          <rect x="7" y="6" width="2" height="4" />
          <rect x="7" y="11" width="2" height="1" />
        </g>
      )}
      {kind === 'unknown' && (
        <g className="ptp-icon-cut">
          <rect x="5" y="9" width="2" height="2" />
          <rect x="9" y="9" width="2" height="2" />
        </g>
      )}
    </svg>
  );
}

/** device-uri 的 scheme（usb / ipp / ipps / lpd / socket …） */
function schemeOf(p: PrinterInfo): string {
  const m = /^([A-Za-z][A-Za-z0-9+.-]*):/.exec(String(p.deviceUri || '').trim());
  return m ? m[1].toLowerCase() : '';
}

interface ConnectionStatus {
  tone: Tone;
  text: string;
  usbConnected: boolean;
}

/** 连接状态：USB connected / USB disconnected / USB unknown（其它 scheme 同理） */
function connectionStatus(p: PrinterInfo): ConnectionStatus {
  const scheme = schemeOf(p);
  const state = p.link?.state || (scheme ? 'connected' : 'unknown');
  const tone: Tone = state === 'connected' ? 'ok' : state === 'disconnected' ? 'bad' : 'idle';
  if (scheme === 'usb' || p.transport === 'usb') {
    const text = state === 'connected' ? 'USB connected' : state === 'disconnected' ? 'USB disconnected' : 'USB unknown';
    return { tone, text, usbConnected: state === 'connected' };
  }
  if (!scheme) return { tone, text: 'No connection', usbConnected: false };
  const stateLabel = state === 'connected' ? 'connected' : state === 'disconnected' ? 'disconnected' : 'unknown';
  return { tone, text: `${scheme.toUpperCase()} ${stateLabel}`, usbConnected: false };
}

interface WorkStatus {
  kind: WorkKind;
  tone: WorkTone;
  text: string;
  details: string[];
  job: PrinterJob | null;
}

const LIFE_STEPS = ['Queued', 'Printing', 'Done'] as const;

function clockOf(ms: number): string {
  return new Date(ms).toLocaleTimeString('en-US', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function durationOf(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  if (totalSec < 60) return `${totalSec}s`;
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  if (min < 60) return `${min}m ${String(sec).padStart(2, '0')}s`;
  const hr = Math.floor(min / 60);
  return `${hr}h ${String(min % 60).padStart(2, '0')}m`;
}

/** 作业生命周期：Queued → Printing → Done 阶段条 + 提交时间与已耗时（每秒刷新） */
function JobLifecycle({ job }: { job: PrinterJob }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const stage = job.state === 'processing' || job.state === 'processing-stopped' ? 1 : 0;
  const hasCreated = job.createdMs > 0;
  const elapsed = hasCreated ? Math.max(0, now - job.createdMs) : 0;
  return (
    <div className="ptp-lifecycle">
      <div className="ptp-life-steps">
        {LIFE_STEPS.map((label, i) => (
          <span key={label} className="ptp-life-seg">
            <span
              className={`ptp-life-step${i < stage ? ' done' : i === stage ? ' active' : ''}`}
            >
              <i className="ptp-life-dot" aria-hidden="true" />
              <span className="ptp-life-label">{label}</span>
            </span>
            {i < LIFE_STEPS.length - 1 && (
              <span
                className={`ptp-life-link${i < stage ? ' done' : ''}`}
                aria-hidden="true"
              />
            )}
          </span>
        ))}
      </div>
      {hasCreated && (
        <span className="ptp-life-time">
          Submitted {clockOf(job.createdMs)} · Elapsed {durationOf(elapsed)}
        </span>
      )}
    </div>
  );
}

/**
 * 打印工作状态（与连接状态独立，三项互斥，优先级：错误 > 有任务进度 > ready）：
 *  - 错误：卡纸/缺纸/离线/暂停/拒收新任务 → 显示错误信息（红色 + 感叹号）
 *  - 有任务：显示作业进度（stateMessage / 页数 / 作业名；蓝色 + 数据传输动画）
 *  - 无任务且就绪：Ready（绿色 + 对勾）
 */
function workStatus(p: PrinterInfo, jobs: PrinterJob[], submitted = false): WorkStatus {
  const ready = p.ready || { state: 'unknown', reasons: [], detail: '' };
  const reasons = (ready.reasons || []).filter(Boolean);
  const detail = (ready.detail || '').trim();

  if (ready.state === 'error' || ready.state === 'offline' || ready.state === 'paused') {
    let text = detail;
    if (!text && ready.state === 'error') text = reasons.join(', ') || p.stateMessage || 'Printer error';
    else if (!text && ready.state === 'offline') text = 'Offline';
    else if (!text && ready.state === 'paused') {
      text = p.state === 'stopped' ? 'Printer stopped' : !p.accepting ? 'Rejecting new jobs' : 'Paused';
    }
    return { kind: 'error', tone: 'bad', text: text || 'Printer error', details: [], job: null };
  }

  const job = jobs.find((j) => j.state === 'processing') || jobs[0] || null;
  if (job) {
    // 主状态文本用枚举短词，避免长作业名撑满卡片；细节交给生命周期/Queue 展示
    let text: string;
    if (job.state === 'pending') text = 'Queued';
    else if (job.state === 'pending-held') text = 'Held';
    else if (job.state === 'processing-stopped') text = 'Stopped';
    else text = 'Printing';
    const details: string[] = [];
    if (p.queuedJobCount > 0) details.push(`Queue ${p.queuedJobCount}`);
    return { kind: 'printing', tone: 'info', text, details, job };
  }

  if (submitted) {
    return { kind: 'printing', tone: 'info', text: 'Submitted', details: [], job: null };
  }

  if (p.state === 'processing') {
    const details = p.queuedJobCount > 0 ? [`Queue ${p.queuedJobCount}`] : [];
    return { kind: 'printing', tone: 'info', text: 'Printing', details, job: null };
  }

  if (ready.state === 'ready') {
    return { kind: 'ready', tone: 'ok', text: 'Ready', details: [], job: null };
  }

  return {
    kind: 'unknown',
    tone: 'idle',
    text: 'Unknown',
    details: detail ? [detail] : [],
    job: null,
  };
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
  const linked = printers.filter((p) => connectionStatus(p).tone === 'ok').length;
  const issues = printers.filter((p) => workStatus(p, []).kind === 'error').length;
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
  pendingTestPrinters,
  submittedPrinters,
  testResult,
  onTestPage,
  onResume,
  onDeletePrinter,
  onOpenCups,
  busy,
  activeKey,
  feedback,
}: {
  state: PrinterState | null;
  error: string;
  testingName: string;
  pendingTestPrinters: string[];
  submittedPrinters: string[];
  testResult: TestPageResult | null;
  onTestPage: (name: string) => void;
  onResume: (name: string) => void;
  onDeletePrinter: (name: string) => void;
  onOpenCups: () => void;
  busy: boolean;
  activeKey: string | null;
  feedback: ActionFeedback | null;
}) {
  const emptyWithCups = (message: string) => (
    <div className="ptp-empty">
      <span>{message}</span>
      <button type="button" className="ptp-btn" onClick={onOpenCups}>
        Add CUPS Server…
      </button>
    </div>
  );
  if (!state) return error ? emptyWithCups(error) : <p className="ptp-empty">Loading…</p>;
  if (!state.available) return emptyWithCups(state.error || 'CUPS Unavailable');
  if (state.printers.length === 0) return emptyWithCups('No Printers Found');
  const allJobs = state.activeJobs || [];
  return (
    <div className="ptp-list">
      {state.printers.map((p) => {
        // 已停止（Disable-Printer）或拒收新任务都视为暂停，提供一键恢复
        const paused = p.state === 'stopped' || !p.accepting;
        const rk = resumeKey(p.name);
        const dk = deleteKey(p.name);
        const conn = connectionStatus(p);
        const work = workStatus(
          p,
          allJobs.filter((j) => j.printer === p.name),
          submittedPrinters.includes(p.name)
        );
        const activeTestJob = allJobs.some((j) => j.printer === p.name && isTestPageJob(j));
        const testPending = activeTestJob || pendingTestPrinters.includes(p.name);
        const testBlocked = !!testingName || testPending || !p.accepting;
        const testTitle = !p.accepting
          ? 'Printer Is Not Accepting Jobs'
          : testPending
            ? 'Test Page Job Is Still Running'
            : undefined;
        return (
          <div key={p.name} className="ptp-card">
            <div className="ptp-card-head">
              <span className="ptp-card-name" title={p.name}>
                {p.name}
              </span>
              {conn.usbConnected && p.deviceUri ? (
                <span className="ptp-card-uri" title={p.deviceUri}>
                  {p.deviceUri}
                </span>
              ) : null}
              {p.model ? (
                <span className="ptp-card-model" title={p.model}>
                  {p.model}
                </span>
              ) : null}
            </div>
            <div className="ptp-card-status">
              <div className="ptp-status-row">
                <PlugIcon tone={conn.tone} plugged={conn.tone === 'ok'} />
                <span className={`ptp-status-text ${conn.tone}`}>{conn.text}</span>
              </div>
              <div className="ptp-status-row">
                <PrinterWorkIcon kind={work.kind} />
                <div className="ptp-status-body">
                  <span className={`ptp-status-text ${work.tone}`}>{work.text}</span>
                  {work.job && <JobLifecycle job={work.job} />}
                  {work.details.map((d, i) => (
                    <span className="ptp-detail" key={`${d}-${i}`}>
                      {d}
                    </span>
                  ))}
                </div>
              </div>
            </div>
            <div className="ptp-card-actions">
              <button
                type="button"
                className="ptp-btn"
                disabled={testBlocked}
                title={testTitle}
                onClick={() => onTestPage(p.name)}
              >
                Print Test Page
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
              <button
                type="button"
                className="ptp-btn"
                disabled={busy}
                title="Remove This Printer From WatchDog Printer Management (Keeps It In CUPS)"
                onClick={() => onDeletePrinter(p.name)}
              >
                {activeKey === dk ? 'Removing…' : 'Delete…'}
              </button>
            </div>
            {testResult && testResult.printer === p.name && (
              <div className={`ptp-feedback ${testResult.ok ? 'ok' : 'bad'}`}>{testResult.text}</div>
            )}
            {feedback && (feedback.key === rk || feedback.key === dk) && (
              <div className={`ptp-feedback ${feedback.ok ? 'ok' : 'bad'}`}>{feedback.text}</div>
            )}
          </div>
        );
      })}
    </div>
  );
}
