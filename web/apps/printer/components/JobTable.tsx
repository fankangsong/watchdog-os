import { useMemo } from 'react';
import {
  ClassicyBevelButton,
  ClassicyButtonToolbar,
  ClassicyButtonToolbarGroup,
  ClassicyTable,
  type ClassicyTableColumn,
} from '@classicy/classicy';
import type { PrinterJob, PrinterJobAction } from '../../../api';
import { JOB_STATE_TEXT, fmtTime, jobKey, type ActionFeedback } from '../lib';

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

export function JobTable({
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
