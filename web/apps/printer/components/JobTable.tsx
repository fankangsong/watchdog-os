import { useMemo } from 'react';
import { ClassicyTable, type ClassicyTableColumn } from '@classicy/classicy';
import type { PrinterJob } from '../../../api';
import { JOB_STATE_TEXT, fmtTime, rowId } from '../lib';

/** 运行状态语义色：打印中/完成 → 绿；取消/中止 → 红；挂起/停止 → 灰 */
function stateTone(state: string): string {
  if (state === 'processing' || state === 'completed') return 'ok';
  if (state === 'canceled' || state === 'aborted') return 'bad';
  if (state === 'pending-held' || state === 'processing-stopped') return 'held';
  return '';
}

/** 队列 / 历史列表：ClassicyTable 原生列表视图（列宽合计适配右栏，操作在底栏） */
export function JobTable({
  jobs,
  showCompletedAt,
  waiting,
  selected,
  onSelectionChange,
}: {
  jobs: PrinterJob[];
  showCompletedAt: boolean;
  /** Queue 在作业提交后、活动列表返回前显示等待数据中间态 */
  waiting?: boolean;
  selected?: string[];
  onSelectionChange?: (ids: string[]) => void;
}) {
  const columns = useMemo<ClassicyTableColumn<PrinterJob>[]>(
    () => [
      { id: 'name', title: 'Document', accessor: (j) => j.name },
      { id: 'printer', title: 'Printer', accessor: (j) => j.printer, width: 76 },
      { id: 'host', title: 'Host', accessor: (j) => j.host, width: 96 },
      { id: 'user', title: 'User', accessor: (j) => j.user, width: 64 },
      {
        id: 'size',
        title: 'Size',
        accessor: (j) => j.sizeKB,
        width: 60,
        align: 'right',
        render: (j) => (j.sizeKB > 1024 ? `${(j.sizeKB / 1024).toFixed(1)}M` : `${j.sizeKB}K`),
      },
      {
        id: 'state',
        title: 'State',
        accessor: (j) => JOB_STATE_TEXT[j.state] || j.state,
        width: 80,
        render: (j) => (
          <span className={`ptp-job-state ${stateTone(j.state)}`}>
            {JOB_STATE_TEXT[j.state] || j.state}
          </span>
        ),
      },
      {
        id: 'time',
        title: showCompletedAt ? 'Completed At' : 'Submitted At',
        accessor: (j) => (showCompletedAt ? j.completedMs ?? j.createdMs : j.createdMs),
        width: 126,
        render: (j) => fmtTime(showCompletedAt ? j.completedMs ?? j.createdMs : j.createdMs),
      },
    ],
    [showCompletedAt]
  );

  const waitingNode = waiting ? (
    <>
      <span className="ptp-waiting-dots" aria-hidden="true">
        <i />
        <i />
        <i />
      </span>
      Waiting For Job Data…
    </>
  ) : null;

  return (
    <div className="ptp-sheet">
      {jobs.length === 0 ? (
        waiting ? (
          <p className="ptp-empty ptp-queue-waiting" role="status">
            {waitingNode}
          </p>
        ) : (
          <p className="ptp-empty">{showCompletedAt ? 'No Print History' : 'Queue Is Empty'}</p>
        )
      ) : (
        <>
          <div className="ptp-table-scroll">
            <ClassicyTable
              columns={columns}
              rows={jobs}
              getRowId={rowId}
              selectionMode={onSelectionChange ? 'single' : 'none'}
              selected={selected}
              onSelectionChange={onSelectionChange}
              rowClassName={(_j, isSelected) => (isSelected ? 'ptp-row-selected' : undefined)}
              scrollable={false}
              stickyHeader
            />
          </div>
          {waiting && (
            <div className="ptp-queue-waiting-bar" role="status">
              {waitingNode}
            </div>
          )}
        </>
      )}
    </div>
  );
}
