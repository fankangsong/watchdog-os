import type { ScheduleTask } from '../../../api';
import { ClockIcon, CalendarIcon } from '../icons';
import { nextRunText, upcomingRunsText, isRebootExpression } from '../lib';

/** 托管任务列表：列头 + 行；无内容时区分「还没有任务」与「过滤/搜索无结果」 */
export function ScheduleList({
  tasks,
  totalTasks,
  selectedId,
  timezone,
  editable,
  busyId,
  onSelect,
  onToggle,
  onEdit,
  onDelete,
}: {
  tasks: ScheduleTask[];
  totalTasks: number;
  selectedId: string | null;
  timezone: string;
  editable: boolean;
  busyId: string | null;
  onSelect: (id: string) => void;
  onToggle: (task: ScheduleTask, enabled: boolean) => void;
  onEdit: (task: ScheduleTask) => void;
  onDelete: (task: ScheduleTask) => void;
}) {
  if (totalTasks === 0) {
    return (
      <div className="pt-sch-empty">
        <CalendarIcon size={32} />
        <b>No Scheduled Tasks</b>
        <span>Use New Task… to manage a script in the system crontab.</span>
      </div>
    );
  }

  if (tasks.length === 0) {
    return (
      <div className="pt-sch-empty">
        <CalendarIcon size={32} />
        <b>No Matching Tasks</b>
        <span>Try another word or clear the filters.</span>
      </div>
    );
  }

  return (
    <div className="pt-sch-table" role="table" aria-label="Scheduled tasks">
      <div className="pt-sch-table-head" role="row">
        <span role="columnheader">Task</span>
        <span role="columnheader">Schedule</span>
        <span role="columnheader" className="pt-sch-col-cmd">Command</span>
        <span role="columnheader">Next Run</span>
        <span role="columnheader" className="pt-sch-col-toggle">Enabled</span>
        <span role="columnheader" className="pt-sch-col-actions">Actions</span>
      </div>

      {tasks.map((task) => {
        const selected = selectedId === task.id;
        const busy = busyId === task.id;
        const nextText = nextRunText(task, timezone);
        const upcoming = upcomingRunsText(task.nextRuns, timezone);
        const nextTitle = isRebootExpression(task.expression)
          ? 'Runs when the system boots'
          : upcoming.length > 0
            ? upcoming.join('\n')
            : 'No upcoming run within 5 years';
        return (
          <div
            key={task.id}
            role="row"
            className={`pt-sch-row${selected ? ' selected' : ''}`}
            tabIndex={0}
            aria-selected={selected}
            onClick={() => onSelect(task.id)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                onSelect(task.id);
              }
            }}
          >
            <span role="cell" className="pt-sch-cell pt-sch-cell-name">
              <span className="pt-sch-task-name">{task.name}</span>
              <span className="pt-sch-task-line">Line {task.line}</span>
            </span>
            <span role="cell" className="pt-sch-cell">
              <code className="pt-sch-code">{task.expression}</code>
            </span>
            <span role="cell" className="pt-sch-cell pt-sch-col-cmd">
              <code className="pt-sch-code pt-sch-command" title={task.command}>
                {task.command}
              </code>
            </span>
            <span role="cell" className="pt-sch-cell pt-sch-next" title={nextTitle}>
              <ClockIcon size={12} />
              <span>{nextText}</span>
            </span>
            <span role="cell" className="pt-sch-cell pt-sch-col-toggle">
              <button
                type="button"
                role="switch"
                aria-checked={task.enabled}
                aria-label={`${task.enabled ? 'Disable' : 'Enable'} ${task.name}`}
                title={task.enabled ? 'Enabled' : 'Disabled'}
                className={`pt-sch-switch${task.enabled ? ' on' : ''}`}
                disabled={!editable || busy}
                onClick={(event) => {
                  event.stopPropagation();
                  onToggle(task, !task.enabled);
                }}
              >
                <span className="pt-sch-switch-knob" aria-hidden="true" />
              </button>
            </span>
            <span role="cell" className="pt-sch-cell pt-sch-col-actions">
              <button
                type="button"
                className="pt-sch-btn pt-sch-btn-sm"
                disabled={!editable || busy}
                onClick={(event) => {
                  event.stopPropagation();
                  onEdit(task);
                }}
              >
                Edit
              </button>
              <button
                type="button"
                className="pt-sch-btn pt-sch-btn-sm pt-sch-btn-danger"
                disabled={!editable || busy}
                onClick={(event) => {
                  event.stopPropagation();
                  onDelete(task);
                }}
              >
                Delete
              </button>
            </span>
          </div>
        );
      })}
    </div>
  );
}
