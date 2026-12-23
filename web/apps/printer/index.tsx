import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import './styles.css';
import { ClassicyAlert, ClassicyApp, ClassicyWindow, useClassicyAboutMenu } from '@classicy/classicy';
import {
  controlPrinterJob,
  fetchAppConfig,
  fetchPrinterConnection,
  printTestPage,
  refreshPrinterState,
  resumePrinter,
  saveAppConfig,
  Unauthorized,
  type PrinterConnection,
  type PrinterJob,
  type PrinterJobAction,
  type PrinterState,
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
  deleteKey,
  isTestPageJob,
  jobKey,
  resumeKey,
  rowId,
  type ActionFeedback,
  type TestPageResult,
} from './lib';
import { PrinterList, PrinterToolbar } from './components/PrinterList';
import { JobTable } from './components/JobTable';
import { CupsServerDialog } from './components/CupsServerDialog';
import { PrinterSettingsWindow } from './components/PrinterSettingsWindow';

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
  /** 已提交但尚未结束的测试页作业（按打印机跟踪，任务结束前按钮保持置灰） */
  const [testPending, setTestPending] = useState<
    Record<string, { jobId: string; seen: boolean; since: number }>
  >({});

  /** 恢复打印机 / 队列任务操作的通用状态：busyKey 锁住全部按钮，feedback 就地展示结果 */
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<ActionFeedback | null>(null);
  const [pendingDelete, setPendingDelete] = useState<PrinterJob | null>(null);
  /** 待确认删除的 CUPS 打印机名 */
  const [pendingPrinterDelete, setPendingPrinterDelete] = useState<string | null>(null);

  /** CUPS 连接：地址/用户名/是否已配置密码（密码持久化在 config.yaml，接口不返回明文） */
  const [connection, setConnection] = useState<PrinterConnection | null>(null);
  const [cupsOpen, setCupsOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [connError, setConnError] = useState('');
  /** 本次应用打开期间是否已自动引导过 CUPS 服务器（避免重复弹窗） */
  const autoPromptedRef = useRef(false);

  // 仅在本应用启动期间读取 CUPS 连接配置：进入桌面但未打开应用时不发请求
  useEffect(() => {
    if (!open) {
      setConnection(null);
      return;
    }
    let alive = true;
    fetchPrinterConnection()
      .then((c) => {
        if (alive) setConnection(c);
      })
      .catch((e) => {
        if (e instanceof Unauthorized) onLogout?.();
        else if (alive) setConnError(e instanceof Error ? e.message : String(e));
      });
    return () => {
      alive = false;
    };
  }, [open, onLogout]);

  const refresh = useCallback(() => {
    printerPoll.reload();
    printerHistoryPoll.reload();
  }, []);

  const reloadConnection = useCallback(() => {
    fetchPrinterConnection()
      .then((c) => {
        setConnection(c);
        setConnError('');
      })
      .catch((e) => {
        if (e instanceof Unauthorized) onLogout?.();
        else setConnError(e instanceof Error ? e.message : String(e));
      });
  }, [onLogout]);

  // 首次打开 Printer 且尚未添加 CUPS 服务器（URL 为空）时自动弹出 Add CUPS Server 引导；关闭应用后重置
  useEffect(() => {
    if (!open) {
      autoPromptedRef.current = false;
      setCupsOpen(false);
      setSettingsOpen(false);
      return;
    }
    if (!autoPromptedRef.current && connection && !connection.configured) {
      autoPromptedRef.current = true;
      setCupsOpen(true);
    }
  }, [open, connection]);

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
      setTestPending((prev) => ({
        ...prev,
        [name]: { jobId: r.jobId || '', seen: false, since: Date.now() },
      }));
      refresh(); // 新作业会出现在队列与历史里，立即
    } catch (e) {
      setTestResult({ printer: name, ok: false, text: e instanceof Error ? e.message : String(e) });
    } finally {
      setTestingName('');
    }
  };

  const clearTransient = useCallback(() => {
    setSelectedJobId(null);
    setTestResult(null);
    setTestPending({});
    setFeedback(null);
  }, []);

  const onCupsConnected = useCallback(
    (_snapshot: PrinterState) => {
      setCupsOpen(false);
      setConnError('');
      clearTransient();
      reloadConnection();
      refresh();
    },
    [clearTransient, reloadConnection, refresh]
  );

  /** 对话框已保存配置但探活失败：同步连接状态与轮询（保持对话框打开显示错误） */
  const onCupsSaved = useCallback(() => {
    reloadConnection();
    refresh();
  }, [reloadConnection, refresh]);

  /** Settings 保存成功：刷新连接状态与轮询（不自动重弹引导，避免配置窗口意外弹出） */
  const onSettingsSaved = useCallback(() => {
    autoPromptedRef.current = true;
    reloadConnection();
    refresh();
  }, [reloadConnection, refresh]);

  /**
   * 从 Printer 移除这台打印机的管理：只更新 config.yaml 的 apps.printer.printers 列表，
   * 不调用 CUPS 删除接口（CUPS 中的打印机保持不变）。
   */
  const onConfirmDeletePrinter = useCallback(() => {
    const name = pendingPrinterDelete;
    setPendingPrinterDelete(null);
    if (!name) return;
    setTestResult((prev) => (prev && prev.printer === name ? null : prev));
    setTestPending((prev) => {
      if (!(name in prev)) return prev;
      const next = { ...prev };
      delete next[name];
      return next;
    });
    void runAction(
      deleteKey(name),
      async () => {
        const cfgRes = await fetchAppConfig('printer');
        const managed = cfgRes.config.printers;
        let next: string[];
        if (Array.isArray(managed)) {
          next = managed.filter((n) => n !== name);
        } else {
          // 尚未显式限制（管理 CUPS 全部打印机）：以当前 CUPS 列表为基线，移除这台后固化为显式列表
          const snap = await refreshPrinterState();
          next = snap.printers.map((p) => p.name).filter((n) => n !== name);
        }
        await saveAppConfig('printer', { printers: next });
        await refreshPrinterState();
      },
      'Printer Removed'
    );
  }, [pendingPrinterDelete, runAction]);

  const { aboutMenuItem, aboutWindow } = useClassicyAboutMenu(APP_ID, APP_NAME, ICON);

  useEffect(() => {
    if (poll.error instanceof Unauthorized) onLogout?.();
  }, [poll.error, onLogout]);

  // 活动队列展示全部活动任务（含测试页作业），打印中可在 Queue 直接看到并操作
  const activeJobs = state?.activeJobs ?? [];
  const selectedJob = selectedJobId ? activeJobs.find((j) => rowId(j) === selectedJobId) ?? null : null;

  // 轮询刷新后选中行已不在活动队列里（作业完成 / 被删除）时松开选择
  useEffect(() => {
    if (selectedJobId && state && !state.activeJobs.some((j) => rowId(j) === selectedJobId)) {
      setSelectedJobId(null);
    }
  }, [selectedJobId, state]);

  // 跟踪测试页作业：在活动队列里出现后，待其从队列消失才解除按钮置灰；
  // 极短作业若在两次轮询间就完成（从未被看到），超时兜底解除。
  useEffect(() => {
    if (!state) return;
    setTestPending((prev) => {
      const entries = Object.entries(prev);
      if (entries.length === 0) return prev;
      let changed = false;
      const next = { ...prev };
      for (const [name, info] of entries) {
        const active = (state.activeJobs || []).filter(
          (j) => j.printer === name && isTestPageJob(j)
        );
        const hit = info.jobId ? active.some((j) => j.id === info.jobId) : active.length > 0;
        if (hit) {
          if (!info.seen) {
            next[name] = { ...info, seen: true };
            changed = true;
          }
        } else if (info.seen) {
          delete next[name];
          changed = true;
        } else if (Date.now() - info.since > 12000) {
          delete next[name];
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [state]);

  const pendingTestPrinters = useMemo(() => Object.keys(testPending), [testPending]);
  // 已提交（含正在提交）但活动队列里尚未出现对应作业的打印机：
  // 打印状态显示 Submitted，Queue 列表显示等待数据中间态，避免轮询间隔内的空白。
  const submittedPrinters = useMemo(() => {
    const out = new Set<string>();
    if (testingName) out.add(testingName);
    const active = state?.activeJobs || [];
    for (const [name, info] of Object.entries(testPending)) {
      if (info.seen) continue;
      if (!active.some((j) => j.printer === name && isTestPageJob(j))) out.add(name);
    }
    return [...out];
  }, [testingName, testPending, state]);
  const queueWaiting = submittedPrinters.length > 0;

  const appMenu = useMemo(
    () => [
      {
        id: 'printer-menu',
        title: APP_NAME,
        menuChildren: [
          aboutMenuItem,
          { id: 'spacer' },
          {
            id: 'printer-m-settings',
            title: 'Settings…',
            keyboardShortcut: '⌘,',
            onClickFunc: () => setSettingsOpen(true),
          },
          { id: 'spacer' },
          quitMenuItem(APP_ID, APP_NAME, ICON),
        ],
      },
      {
        id: 'printer-file',
        title: 'File',
        menuChildren: [
          {
            id: 'printer-m-refresh',
            title: 'Refresh',
            keyboardShortcut: '⌘R',
            checked: false,
            onClickFunc: refresh,
          },
          { id: 'spacer' },
          {
            id: 'printer-m-cups',
            title: 'CUPS Server…',
            checked: false,
            onClickFunc: () => setCupsOpen(true),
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
  const statusError = errorText || connError;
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
                pendingTestPrinters={pendingTestPrinters}
                submittedPrinters={submittedPrinters}
                testResult={testResult}
                onTestPage={onTestPage}
                onResume={onResume}
                onDeletePrinter={(name) => setPendingPrinterDelete(name)}
                onOpenCups={() => setCupsOpen(true)}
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
                      waiting={queueWaiting}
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
            <span className={`ptp-status-text${statusError ? ' ptp-status-bad' : ''}`}>
              {statusError || (state ? 'CUPS Ready' : 'Loading…')}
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
      {settingsOpen && (
        <PrinterSettingsWindow
          onClose={() => setSettingsOpen(false)}
          onSaved={onSettingsSaved}
          onLogout={onLogout}
        />
      )}
      {cupsOpen && (
        <CupsServerDialog
          onConnected={onCupsConnected}
          onSaved={onCupsSaved}
          onClose={() => setCupsOpen(false)}
          onLogout={onLogout}
        />
      )}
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
      {pendingPrinterDelete && (
        <ClassicyAlert
          id="printer-delete-printer-alert"
          appId={APP_ID}
          alertType="caution"
          label="Remove This Printer?"
          message={`Printer “${pendingPrinterDelete}” will be removed from WatchDog Printer management (config.yaml). The printer stays on the CUPS server.`}
          defaultButtonId="printer-delete-printer-cancel"
          buttons={[
            {
              id: 'printer-delete-printer-cancel',
              label: 'Cancel',
              role: 'cancel',
              onClick: () => setPendingPrinterDelete(null),
            },
            {
              id: 'printer-delete-printer-confirm',
              label: 'Remove',
              role: 'normal',
              onClick: onConfirmDeletePrinter,
            },
          ]}
          onClose={() => setPendingPrinterDelete(null)}
        />
      )}
      {aboutWindow}
    </ClassicyApp>
  );
}
