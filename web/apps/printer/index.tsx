import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ClassicyAlert,
  ClassicyApp,
  ClassicyControlGroup,
  ClassicyIcons,
  ClassicyWindow,
  useClassicyAboutMenu,
} from '@classicy/classicy';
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
import {
  APP_ID,
  APP_NAME,
  JOB_ACTION_OK_TEXT,
  jobKey,
  resumeKey,
  type ActionFeedback,
  type TestPageResult,
} from './lib';
import { PrinterList } from './components/PrinterList';
import { JobTable } from './components/JobTable';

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
