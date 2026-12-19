import { useCallback, useEffect, useMemo, useState } from 'react';
import './styles.css';
import { ClassicyAlert, ClassicyApp, ClassicyWindow, useClassicyAboutMenu } from '@classicy/classicy';
import {
  controlPrinterJob,
  printTestPage,
  resumePrinter,
  Unauthorized,
  type PrinterJob,
  type PrinterJobAction,
} from '../../api';
import { printerHistoryPoll, printerPoll } from '../../common/polls';
import { useSharedPoll } from '../../common/sharedPoll';
import { useAppOpen } from '../../common/hooks/useAppOpen';
import { quitMenuItem } from '../../utils/quitMenuItem';
import {
  APP_ID,
  APP_NAME,
  ICON,
  JOB_ACTION_OK_TEXT,
  isTestPageJob,
  jobKey,
  resumeKey,
  rowId,
  type ActionFeedback,
  type TestPageResult,
} from './lib';
import { PrinterList, PrinterToolbar } from './components/PrinterList';
import { JobTable } from './components/JobTable';

/** 应用：CUPS 打印机状态 / 打印队列 / 打印历史 */
export function PrinterApp({ onLogout }: { onLogout?: () => void }) {
  // 仅在本应用启动期间轮询 /api/printer：未启动 / Quit 后不发请求
  const open = useAppOpen(APP_ID);
  const poll = useSharedPoll(printerPoll, open);
  // 历史单独轮询（60s）：变化慢，没必要跟着 5s 的状态刷新反复传输
  const historyPoll = useSharedPoll(printerHistoryPoll, open);
  const state = poll.data;
  const history = historyPoll.data;

  /** 右栏视图：Queue / History（分段按钮） */
  const [view, setView] = useState<'queue' | 'history'>('queue');
  /** Queue 选中的任务行 id（空 = 未选中）；选中后在底栏操作 */
  const [selectedJobId, setSelectedJobId] = useState<string | null>(null);

  /** 正在提交测试页的打印机名（空串 = 空闲）；结果就地展示在对应打印机卡片 */
  const [testingName, setTestingName] = useState('');
  const [testResult, setTestResult] = useState<TestPageResult | null>(null);

  /** 恢复打印机 / 队列任务操作的通用状态：busyKey 锁住全部按钮，feedback 就地展示结果 */
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<ActionFeedback | null>(null);
  const [pendingDelete, setPendingDelete] = useState<PrinterJob | null>(null);

  const refresh = useCallback(() => {
    printerPoll.reload();
    printerHistoryPoll.reload();
  }, []);

  const runAction = useCallback(
    async (key: string, fn: () => Promise<unknown>, okText: string) => {
      setBusyKey(key);
      setFeedback(null);
      try {
        await fn();
        setFeedback({ key, ok: true, text: okText });
        refresh(); // CUPS 状态已变，立即刷新队列与历史
      } catch (e) {
        setFeedback({ key, ok: false, text: e instanceof Error ? e.message : String(e) });
      } finally {
        setBusyKey(null);
      }
    },
    [refresh]
  );

  const onResume = useCallback(
    (name: string) => runAction(resumeKey(name), () => resumePrinter(name), 'Printing Resumed'),
    [runAction]
  );

  const onJobAction = useCallback(
    (j: PrinterJob, action: PrinterJobAction) => {
      // 取消 / 删除后该行可能从队列消失，先松开选择，反馈仍留在底栏
      if (action === 'cancel' || action === 'delete') {
        setSelectedJobId((cur) => (cur === rowId(j) ? null : cur));
      }
      return runAction(jobKey(j), () => controlPrinterJob(j.printer, j.id, action), JOB_ACTION_OK_TEXT[action]);
    },
    [runAction]
  );

  const onTestPage = async (name: string) => {
    setTestingName(name);
    setTestResult(null);
    try {
      const r = await printTestPage(name);
      setTestResult({
        printer: name,
        ok: true,
        text: r.jobId ? `Test Page Submitted (Job #${r.jobId})` : 'Test Page Submitted',
      });
      refresh(); // 新作业会出现在队列与历史里，立即
    } catch (e) {
      setTestResult({ printer: name, ok: false, text: e instanceof Error ? e.message : String(e) });
    } finally {
      setTestingName('');
    }
  };

  const { aboutMenuItem, aboutWindow } = useClassicyAboutMenu(APP_ID, APP_NAME, ICON);

  useEffect(() => {
    if (poll.error instanceof Unauthorized) onLogout?.();
  }, [poll.error, onLogout]);

  // 测试页任务不在 Queue 展示；打印完成后仍留在 History 归档
  const activeJobs = (state?.activeJobs ?? []).filter((j) => !isTestPageJob(j));
  const selectedJob = selectedJobId ? activeJobs.find((j) => rowId(j) === selectedJobId) ?? null : null;

  // 轮询刷新后选中行已不在展示队列里（作业完成 / 被删除）时松开选择
  useEffect(() => {
    if (
      selectedJobId &&
      state &&
      !state.activeJobs.some((j) => !isTestPageJob(j) && rowId(j) === selectedJobId)
    ) {
      setSelectedJobId(null);
    }
  }, [selectedJobId, state]);

  const appMenu = useMemo(
    () => [
      {
        id: 'printer-menu',
        title: APP_NAME,
        menuChildren: [aboutMenuItem, { id: 'spacer' }, quitMenuItem(APP_ID, APP_NAME, ICON)],
      },
      {
        id: 'printer-file',
        title: 'File',
        menuChildren: [
          {
            id: 'printer-m-refresh',
            title: 'Refresh',
            keyboardShortcut: '⌘R',
            onClickFunc: refresh,
          },
        ],
      },
    ],
    [aboutMenuItem, refresh]
  );

  const busy = busyKey !== null || testingName !== '';
  const queueCount = activeJobs.length;
  const historyCount = history?.history?.length ?? 0;
  const probe = state?.probe;
  const age = state?.collectedAt ? Math.max(0, Math.round((Date.now() - state.collectedAt) / 1000)) : null;
  const errorText = poll.error
    ? poll.error instanceof Error
      ? poll.error.message
      : String(poll.error)
    : state && !state.available
      ? state.error || 'CUPS Unavailable'
      : '';
  const degraded = !!probe?.degraded;

  return (
    <ClassicyApp id={APP_ID} name={APP_NAME} icon={ICON} defaultWindow="printer-main">
      <ClassicyWindow
        id="printer-main"
        title={APP_NAME}
        icon={ICON}
        appId={APP_ID}
        scrollable={false}
        resizable
        zoomable
        collapsable
        closable
        initialSize={[1060, 620]}
        initialPosition={['center', 'center']}
        minimumSize={[720, 440]}
        appMenu={appMenu}
      >
        <div className="pt-printer">
          <PrinterToolbar state={state} onRefresh={refresh} />
          <div className="ptp-body">
            <div className="ptp-side">
              <div className="ptp-side-head">
                <span>Printers</span>
                <span className="ptp-count">{state?.printers?.length ?? 0}</span>
              </div>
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
            </div>
            <div className="ptp-main">
              <div className="ptp-main-head">
                <div className="ptp-seg" role="group" aria-label="Job View">
                  <button
                    type="button"
                    className={`ptp-btn${view === 'queue' ? ' on' : ''}`}
                    aria-pressed={view === 'queue'}
                    onClick={() => setView('queue')}
                  >
                    Queue ({queueCount})
                  </button>
                  <button
                    type="button"
                    className={`ptp-btn${view === 'history' ? ' on' : ''}`}
                    aria-pressed={view === 'history'}
                    onClick={() => setView('history')}
                  >
                    History ({historyCount})
                  </button>
                </div>
                <span className="ptp-head-note">
                  {view === 'queue' ? 'Active Print Jobs' : 'Completed & Recent Jobs'}
                </span>
              </div>
              <div className="ptp-panel">
                {view === 'queue' ? (
                  <>
                    <JobTable
                      jobs={activeJobs}
                      showCompletedAt={false}
                      selected={selectedJobId ? [selectedJobId] : []}
                      onSelectionChange={(ids) => setSelectedJobId(ids[0] ?? null)}
                    />
                    <div className="ptp-jobbar">
                      {busyKey && busyKey.startsWith('job:') ? (
                        <span className="ptp-job-feedback idle">Working…</span>
                      ) : feedback && feedback.key.startsWith('job:') ? (
                        <span
                          className={`ptp-job-feedback ${feedback.ok ? 'ok' : 'bad'}`}
                          title={feedback.text}
                        >
                          {feedback.text}
                        </span>
                      ) : (
                        <span className="ptp-jobbar-hint">
                          {selectedJob
                            ? `${selectedJob.name} · ${selectedJob.printer} #${selectedJob.id}`
                            : 'Select a Job To Hold, Cancel, or Delete'}
                        </span>
                      )}
                      <span className="ptp-spacer" />
                      <div className="ptp-job-actions">
                        <button
                          type="button"
                          className="ptp-btn"
                          disabled={!selectedJob || busy}
                          title={
                            selectedJob &&
                            (selectedJob.state === 'pending-held' || selectedJob.state === 'processing-stopped')
                              ? 'Release The Hold And Rejoin The Queue'
                              : 'Hold The Job And Pause Printing'
                          }
                          onClick={() => {
                            if (!selectedJob) return;
                            const held =
                              selectedJob.state === 'pending-held' || selectedJob.state === 'processing-stopped';
                            onJobAction(selectedJob, held ? 'resume' : 'hold');
                          }}
                        >
                          {selectedJob &&
                          (selectedJob.state === 'pending-held' || selectedJob.state === 'processing-stopped')
                            ? 'Resume'
                            : 'Hold'}
                        </button>
                        <button
                          type="button"
                          className="ptp-btn"
                          disabled={!selectedJob || busy}
                          title="Abort The Job (Kept In Print History)"
                          onClick={() => selectedJob && onJobAction(selectedJob, 'cancel')}
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          className="ptp-btn"
                          disabled={!selectedJob || busy}
                          title="Abort The Job And Delete Its Spool Data (No History Record)"
                          onClick={() => selectedJob && setPendingDelete(selectedJob)}
                        >
                          Delete…
                        </button>
                      </div>
                    </div>
                  </>
                ) : (
                  <JobTable jobs={history?.history ?? []} showCompletedAt />
                )}
              </div>
            </div>
          </div>
          <div className="ptp-statusbar" role="status">
            <span className={`ptp-status-text${errorText ? ' ptp-status-bad' : ''}`}>
              {errorText || (state ? 'CUPS Ready' : 'Loading…')}
            </span>
            <span className="ptp-status-right">
              {probe && probe.method !== 'none' ? (
                <span className="ptp-status-sep">
                  Probe {probe.method} {probe.durationMs}ms
                </span>
              ) : null}
              {degraded ? (
                <span className="ptp-status-warn" title={probe?.error || undefined}>
                  Probe Degraded{probe?.error ? `: ${probe.error}` : ''}
                </span>
              ) : null}
              {age !== null ? <span>{age} Sec Ago</span> : null}
            </span>
          </div>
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
