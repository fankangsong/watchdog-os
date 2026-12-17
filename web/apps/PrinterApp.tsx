import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ClassicyAlert,
  ClassicyApp,
  ClassicyBevelButton,
  ClassicyButtonToolbar,
  ClassicyButtonToolbarGroup,
  ClassicyControlGroup,
  ClassicyIcons,
  ClassicyTable,
  type ClassicyTableColumn,
  ClassicyWindow,
  useClassicyAboutMenu,
} from '@classicy/classicy';
import {
  controlPrinterJob,
  printTestPage,
  resumePrinter,
  Unauthorized,
  type PrinterInfo,
  type PrinterJob,
  type PrinterJobAction,
  type PrinterState,
} from '../api';
import { printerHistoryPoll, printerPoll } from '../common/polls';
import { useSharedPoll } from '../common/sharedPoll';
import { useAppOpen } from '../common/hooks/useAppOpen';

const APP_ID = 'srv-printer.app';
const APP_NAME = 'Printer';

/** 链路状态（link.state）：unknown 表示探测手段不可用，不是「没插」 */
const LINK_STATE_TEXT: Record<string, string> = {
  connected: 'Connected',
  disconnected: 'Disconnected',
  unknown: 'Unknown',
};

/** 打印能力（ready.state）：与链路层解耦，暂停/缺纸/离线各自独立 */
const READY_STATE_TEXT: Record<string, string> = {
  ready: 'Ready',
  offline: 'Offline',
  paused: 'Paused',
  error: 'Needs Attention',
  unknown: 'Unknown',
};

const JOB_STATE_TEXT: Record<string, string> = {
  pending: 'Queued',
  'pending-held': 'Held',
  processing: 'Printing',
  'processing-stopped': 'Stopped',
  canceled: 'Canceled',
  aborted: 'Aborted',
  completed: 'Completed',
};

const JOB_ACTION_OK_TEXT: Record<PrinterJobAction, string> = {
  hold: 'Job Held',
  resume: 'Job Resumed',
  cancel: 'Job Canceled',
  delete: 'Job Deleted',
};

/** 一条操作反馈：按目标 key 就地展示在对应打印机行 / 任务行 */
interface ActionFeedback {
  key: string;
  ok: boolean;
  text: string;
}

const jobKey = (j: PrinterJob) => `job:${j.printer}-${j.id}`;
const resumeKey = (name: string) => `resume:${name}`;

function fmtTime(ms: number | null): string {
  if (!ms) return '—';
  return new Date(ms).toLocaleString('en-US');
}

function fmtClock(ms: number): string {
  return new Date(ms).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
}

function fmtAgo(ms: number): string {
  if (!ms) return '—';
  const min = Math.floor((Date.now() - ms) / 60000);
  if (min < 1) return 'Just Now';
  if (min < 60) return `${min} Min Ago`;
  const h = Math.floor(min / 60);
  return h < 24 ? `${h} Hr Ago` : `${Math.floor(h / 24)} D Ago`;
}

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

/** 测试页操作结果（按打印机名关联，成功/失败都就地展示在对应行） */
interface TestPageResult {
  printer: string;
  ok: boolean;
  text: string;
}

/** 打印机状态区（单台或多台逐行展示），每台附「打印测试页」按钮，暂停时附「恢复打印」 */
function PrinterList({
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

/** 队列任务操作列：暂停/恢复 + 取消 + 删除，结果就地反馈在单元格内 */
function JobActions({
  job,
  busy,
  activeKey,
  feedback,
  onAction,
  onAskDelete,
}: {
  job: PrinterJob;
  busy: boolean;
  activeKey: string | null;
  feedback: ActionFeedback | null;
  onAction: (j: PrinterJob, action: PrinterJobAction) => void;
  onAskDelete: (j: PrinterJob) => void;
}) {
  const key = jobKey(job);
  const held = job.state === 'pending-held' || job.state === 'processing-stopped';
  const toggle: PrinterJobAction = held ? 'resume' : 'hold';
  return (
    <div className="wd-printer-job-actions">
      <ClassicyButtonToolbar size="small">
        <ClassicyButtonToolbarGroup>
          <ClassicyBevelButton
            disabled={busy}
            title={held ? 'Release The Hold And Rejoin The Queue' : 'Hold The Job And Pause Printing'}
            onClickFunc={() => onAction(job, toggle)}
          >
            {held ? 'Resume' : 'Hold'}
          </ClassicyBevelButton>
          <ClassicyBevelButton
            disabled={busy}
            title="Abort The Job (Kept In Print History)"
            onClickFunc={() => onAction(job, 'cancel')}
          >
            Cancel
          </ClassicyBevelButton>
          <ClassicyBevelButton
            disabled={busy}
            title="Abort The Job And Delete Its Spool Data (No History Record)"
            onClickFunc={() => onAskDelete(job)}
          >
            Delete…
          </ClassicyBevelButton>
        </ClassicyButtonToolbarGroup>
      </ClassicyButtonToolbar>
      {activeKey === key && <span className="wd-printer-job-feedback wd-muted">Working…</span>}
      {feedback && feedback.key === key && (
        <span
          className={`wd-printer-job-feedback ${feedback.ok ? 'wd-ok' : 'wd-error'}`}
          title={feedback.text}
        >
          {feedback.text}
        </span>
      )}
    </div>
  );
}

function JobTable({
  jobs,
  showCompletedAt,
  busy,
  activeKey,
  feedback,
  onAction,
  onAskDelete,
}: {
  jobs: PrinterJob[];
  showCompletedAt: boolean;
  busy?: boolean;
  activeKey?: string | null;
  feedback?: ActionFeedback | null;
  onAction?: (j: PrinterJob, action: PrinterJobAction) => void;
  onAskDelete?: (j: PrinterJob) => void;
}) {
  const columns = useMemo<ClassicyTableColumn<PrinterJob>[]>(
    () => [
      { id: 'name', title: 'Document', accessor: (j) => j.name },
      { id: 'printer', title: 'Printer', accessor: (j) => j.printer, width: 90 },
      { id: 'host', title: 'Host', accessor: (j) => j.host, width: 130 },
      { id: 'user', title: 'User', accessor: (j) => j.user, width: 90 },
      {
        id: 'size',
        title: 'Size',
        accessor: (j) => j.sizeKB,
        width: 80,
        align: 'right',
        render: (j) => (j.sizeKB > 1024 ? `${(j.sizeKB / 1024).toFixed(1)}M` : `${j.sizeKB}K`),
      },
      ...(showCompletedAt
        ? []
        : [
            {
              id: 'state',
              title: 'State',
              accessor: (j) => JOB_STATE_TEXT[j.state] || j.state,
              width: 80,
            } as ClassicyTableColumn<PrinterJob>,
          ]),
      {
        id: 'time',
        title: showCompletedAt ? 'Completed At' : 'Submitted At',
        accessor: (j) => (showCompletedAt ? j.completedMs ?? j.createdMs : j.createdMs),
        width: 160,
        render: (j) => fmtTime(showCompletedAt ? j.completedMs ?? j.createdMs : j.createdMs),
      },
      ...(onAction
        ? [
            {
              id: 'actions',
              title: 'Actions',
              accessor: () => '',
              width: 200,
              sortable: false,
              render: (j) => (
                <JobActions
                  job={j}
                  busy={!!busy}
                  activeKey={activeKey ?? null}
                  feedback={feedback ?? null}
                  onAction={onAction}
                  onAskDelete={onAskDelete ?? (() => {})}
                />
              ),
            } as ClassicyTableColumn<PrinterJob>,
          ]
        : []),
    ],
    [showCompletedAt, onAction, onAskDelete, busy, activeKey, feedback]
  );

  if (jobs.length === 0) {
    return <p className="wd-empty">{showCompletedAt ? 'No Print History' : 'Queue Is Empty'}</p>;
  }
  return <ClassicyTable columns={columns} rows={jobs} getRowId={(j) => `${j.printer}-${j.id}`} />;
}

/** 应用：CUPS 打印机状态 / 打印队列 / 打印历史 */
export function PrinterApp({ onLogout }: { onLogout?: () => void }) {
  // 仅在本应用启动期间轮询 /api/printer：未启动 / Quit 后不发请求
  const open = useAppOpen(APP_ID);
  const poll = useSharedPoll(printerPoll, open);
  // 历史单独轮询（60s）：变化慢，没必要跟着 5s 的状态刷新反复传输
  const historyPoll = useSharedPoll(printerHistoryPoll, open);

  /** 正在提交测试页的打印机名（空串 = 空闲）；结果就地展示在对应打印机行 */
  const [testingName, setTestingName] = useState('');
  const [testResult, setTestResult] = useState<TestPageResult | null>(null);

  /** 恢复打印机 / 队列任务操作的通用状态：busyKey 锁住全部按钮，feedback 就地展示结果 */
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<ActionFeedback | null>(null);
  const [pendingDelete, setPendingDelete] = useState<PrinterJob | null>(null);

  const runAction = useCallback(
    async (key: string, fn: () => Promise<unknown>, okText: string) => {
      setBusyKey(key);
      setFeedback(null);
      try {
        await fn();
        setFeedback({ key, ok: true, text: okText });
        printerPoll.reload(); // CUPS 状态已变，立即刷新队列
        printerHistoryPoll.reload(); // 取消/删除会影响历史，立即刷新
      } catch (e) {
        setFeedback({ key, ok: false, text: e instanceof Error ? e.message : String(e) });
      } finally {
        setBusyKey(null);
      }
    },
    []
  );

  const onResume = useCallback(
    (name: string) => runAction(resumeKey(name), () => resumePrinter(name), 'Printing Resumed'),
    [runAction]
  );

  const onJobAction = useCallback(
    (j: PrinterJob, action: PrinterJobAction) =>
      runAction(jobKey(j), () => controlPrinterJob(j.printer, j.id, action), JOB_ACTION_OK_TEXT[action]),
    [runAction]
  );

  const onTestPage = async (name: string) => {
    setTestingName(name);
    setTestResult(null);
    try {
      const r = await printTestPage(name);
      setTestResult({ printer: name, ok: true, text: r.jobId ? `Test Page Submitted (Job #${r.jobId})` : 'Test Page Submitted' });
      printerPoll.reload(); // 新作业会出现在队列里，立即
      printerHistoryPoll.reload(); // 新作业也会进入历史
    } catch (e) {
      setTestResult({ printer: name, ok: false, text: e instanceof Error ? e.message : String(e) });
    } finally {
      setTestingName('');
    }
  };

  const { aboutMenuItem, aboutWindow } = useClassicyAboutMenu(APP_ID, APP_NAME, ClassicyIcons.system.printer);

  useEffect(() => {
    if (poll.error instanceof Unauthorized) onLogout?.();
  }, [poll.error, onLogout]);

  const appMenu = useMemo(
    () => [
      {
        id: 'printer-menu',
        title: APP_NAME,
        menuChildren: [aboutMenuItem],
      },
    ],
    [aboutMenuItem]
  );

  const state = poll.data;
  const history = historyPoll.data;
  const busy = busyKey !== null || testingName !== '';

  return (
    <ClassicyApp id={APP_ID} name={APP_NAME} icon={ClassicyIcons.system.printer} defaultWindow="printer-main">
      <ClassicyWindow
        id="printer-main"
        title={APP_NAME}
        icon={ClassicyIcons.system.printer}
        appId={APP_ID}
        scrollable
        resizable
        zoomable
        collapsable
        closable
        initialSize={[920, 560]}
        initialPosition={['center', 'center']}
        minimumSize={[620, 380]}
        appMenu={appMenu}
      >
        <div className="wd-printer">
          <ClassicyControlGroup label={`Printers (${state?.printers?.length ?? 0})`}>
            <PrinterList
              state={state}
              error={poll.error ? (poll.error instanceof Error ? poll.error.message : String(poll.error)) : ''}
              testingName={testingName}
              testResult={testResult}
              onTestPage={onTestPage}
              onResume={onResume}
              busy={busy}
              activeKey={busyKey}
              feedback={feedback}
            />
          </ClassicyControlGroup>
          <ClassicyControlGroup label={`Queue (${state?.activeJobs?.length ?? 0})`}>
            <JobTable
              jobs={state?.activeJobs ?? []}
              showCompletedAt={false}
              busy={busy}
              activeKey={busyKey}
              feedback={feedback}
              onAction={onJobAction}
              onAskDelete={setPendingDelete}
            />
          </ClassicyControlGroup>
          <ClassicyControlGroup label={`History (${history?.history?.length ?? 0})`}>
            <JobTable jobs={history?.history ?? []} showCompletedAt />
          </ClassicyControlGroup>
        </div>
      </ClassicyWindow>
      {pendingDelete && (
        <ClassicyAlert
          id="printer-delete-alert"
          appId={APP_ID}
          alertType="caution"
          label="Delete This Job?"
          message={`“${pendingDelete.name}” (${pendingDelete.printer} #${pendingDelete.id}) will be permanently removed.`}
          defaultButtonId="printer-delete-cancel"
          buttons={[
            {
              id: 'printer-delete-cancel',
              label: 'Cancel',
              role: 'cancel',
              onClick: () => setPendingDelete(null),
            },
            {
              id: 'printer-delete-confirm',
              label: 'Delete',
              role: 'normal',
              onClick: () => {
                const job = pendingDelete;
                setPendingDelete(null);
                onJobAction(job, 'delete');
              },
            },
          ]}
          onClose={() => setPendingDelete(null)}
        />
      )}
      {aboutWindow}
    </ClassicyApp>
  );
}
