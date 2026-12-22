import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import {
  ClassicyAlert,
  ClassicyApp,
  ClassicyScrollArea,
  ClassicyWindow,
  useAppManager,
  useClassicyAboutMenu,
  useClassicyEditMenu,
  type ClassicyMenuItem,
} from '@classicy/classicy';
import { quitMenuItem } from '../../utils/quitMenuItem';
import {
  ScheduleError,
  Unauthorized,
  createScheduleTask,
  deleteScheduleTask,
  fetchSchedule,
  importScheduleEntries,
  updateScheduleTask,
  type ScheduleImportEntry,
  type ScheduleState,
  type ScheduleTask,
  type ScheduleTaskPayload,
} from '../../api';
import { useAppOpen } from '../../common/hooks/useAppOpen';
import {
  APP_ID,
  APP_NAME,
  FILTER_LABEL,
  ICON,
  MAIN_WIN_ID,
  MONO_FONT_STACK,
  type FilterKey,
  type ScheduleFormError,
} from './lib';
import { ImportDialog } from './components/ImportDialog';
import { ScheduleList } from './components/ScheduleList';
import { ScheduleToolbar } from './components/ScheduleToolbar';
import { TaskFormDialog } from './components/TaskFormDialog';
import { CalendarIcon, ImportIcon, WarningIcon } from './icons';
import './styles.css';

type FormState =
  | { mode: 'create'; revision: string }
  | { mode: 'edit'; task: ScheduleTask; revision: string };

interface PendingDelete {
  task: ScheduleTask;
  revision: string;
}

interface ConflictState {
  state: ScheduleState;
  message: string;
}

interface Notice {
  text: string;
  tone: 'ok' | 'bad' | 'warn' | 'muted';
}

function unsupportedMessage(state: ScheduleState): string {
  if (state.reason === 'Linux only') {
    return 'Schedule Task manages the Linux system crontab and is only available on Linux servers.';
  }
  if (state.reason === 'crontab command not found') {
    return 'The crontab command was not found. Install cron or set apps.schedule.crontabPath in config.yaml.';
  }
  return state.reason || 'Schedule Task is not available on this server.';
}

function StatePane({
  icon,
  title,
  text,
  action,
}: {
  icon?: ReactNode;
  title: string;
  text: string;
  action?: ReactNode;
}) {
  return (
    <div className="pt-sch-state">
      {icon}
      <b>{title}</b>
      <span>{text}</span>
      {action}
    </div>
  );
}

/**
 * 应用：Schedule Task（Linux crontab 可视化管理）。
 * 数据来自 /api/schedule；打开窗口时加载一次，不做后台轮询，写操作成功后用返回的最新快照更新。
 */
export function ScheduleApp({ onLogout }: { onLogout?: () => void }) {
  const open = useAppOpen(APP_ID);
  // 主窗口被关闭（应用可能仍在运行列表）视为不可见；重新打开窗口时重新加载快照
  const mainWindowClosed = useAppManager((s) => {
    const app = s.System.Manager.Applications.apps[APP_ID];
    if (!app?.open) return true;
    const w = app.windows?.[MAIN_WIN_ID];
    return w ? Boolean(w.closed) : false;
  });
  const active = open && !mainWindowClosed;
  const [state, setState] = useState<ScheduleState | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [filter, setFilter] = useState<FilterKey>('all');
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [form, setForm] = useState<FormState | null>(null);
  const [importRevision, setImportRevision] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<PendingDelete | null>(null);
  const [conflict, setConflict] = useState<ConflictState | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice>({ text: 'Ready', tone: 'muted' });
  const searchRef = useRef<HTMLInputElement | null>(null);

  const { aboutMenuItem, aboutWindow } = useClassicyAboutMenu(APP_ID, APP_NAME, ICON);
  const editMenu = useClassicyEditMenu(APP_ID);
  const handleUnauthorized = useCallback(() => onLogout?.(), [onLogout]);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const next = await fetchSchedule();
      setState(next);
      setLoadError('');
      setNotice((cur) => (cur.tone === 'bad' ? { text: 'Ready', tone: 'muted' } : cur));
    } catch (e) {
      if (e instanceof Unauthorized) {
        handleUnauthorized();
        return;
      }
      const msg = e instanceof Error ? e.message : String(e);
      setLoadError(msg);
      setNotice({ text: msg, tone: 'bad' });
    } finally {
      setLoading(false);
    }
  }, [handleUnauthorized]);

  useEffect(() => {
    if (!active) return;
    void refresh();
  }, [active, refresh]);

  const editable = !!state && state.enabled && state.supported;
  const allTasks = useMemo(
    () => (state && state.enabled && state.supported ? state.tasks : []),
    [state]
  );
  const counts = useMemo(
    () => ({
      total: allTasks.length,
      enabled: allTasks.filter((task) => task.enabled).length,
      disabled: allTasks.filter((task) => !task.enabled).length,
    }),
    [allTasks]
  );
  const visibleTasks = useMemo(() => {
    const query = search.trim().toLowerCase();
    return allTasks.filter((task) => {
      if (filter === 'enabled' && !task.enabled) return false;
      if (filter === 'disabled' && task.enabled) return false;
      if (!query) return true;
      return (
        task.name.toLowerCase().includes(query) ||
        task.expression.toLowerCase().includes(query) ||
        task.command.toLowerCase().includes(query)
      );
    });
  }, [allTasks, filter, search]);
  const selectedTask = useMemo(
    () => allTasks.find((task) => task.id === selectedId) ?? null,
    [allTasks, selectedId]
  );
  const selectedLabel = selectedTask ? selectedTask.name : 'No selection';
  const countText = `${visibleTasks.length} of ${counts.total} Tasks`;

  const applyError = useCallback(
    (e: unknown) => {
      if (e instanceof Unauthorized) {
        handleUnauthorized();
        return;
      }
      if (e instanceof ScheduleError && e.status === 409 && e.state) {
        setConflict({ state: e.state, message: e.message });
        setForm(null);
        setImportRevision(null);
        setPendingDelete(null);
        setNotice({ text: 'Crontab changed outside Schedule Task', tone: 'warn' });
        return;
      }
      const msg = e instanceof Error ? e.message : String(e);
      setNotice({ text: msg, tone: 'bad' });
    },
    [handleUnauthorized]
  );

  const toggleTask = useCallback(
    async (task: ScheduleTask, enabled: boolean) => {
      if (!state || busyId) return;
      setBusyId(task.id);
      try {
        const next = await updateScheduleTask(task.id, state.revision, {
          name: task.name,
          expression: task.expression,
          enabled,
          mode: 'command',
          command: task.command,
        });
        setState(next);
        setNotice({ text: `${enabled ? 'Enabled' : 'Disabled'} ${task.name}`, tone: 'ok' });
      } catch (e) {
        applyError(e);
      } finally {
        setBusyId(null);
      }
    },
    [state, busyId, applyError]
  );

  const confirmDelete = useCallback(async () => {
    if (!pendingDelete || busyId) return;
    const { task, revision } = pendingDelete;
    setBusyId(task.id);
    try {
      const next = await deleteScheduleTask(task.id, revision);
      setState(next);
      setPendingDelete(null);
      if (selectedId === task.id) setSelectedId(null);
      setNotice({ text: `Deleted ${task.name}`, tone: 'ok' });
    } catch (e) {
      applyError(e);
      setPendingDelete(null);
    } finally {
      setBusyId(null);
    }
  }, [pendingDelete, busyId, selectedId, applyError]);

  const submitForm = useCallback(
    async (payload: ScheduleTaskPayload): Promise<ScheduleFormError | null> => {
      if (!form) return { message: 'Schedule Task is not ready.' };
      try {
        const next =
          form.mode === 'create'
            ? await createScheduleTask(form.revision, payload)
            : await updateScheduleTask(form.task.id, form.revision, payload);
        setState(next);
        setForm(null);
        setLoadError('');
        if (form.mode === 'edit') setSelectedId(form.task.id);
        setNotice({
          text: `${form.mode === 'create' ? 'Created' : 'Updated'} ${payload.name}`,
          tone: 'ok',
        });
        return null;
      } catch (e) {
        if (e instanceof Unauthorized) {
          handleUnauthorized();
          return null;
        }
        if (e instanceof ScheduleError) {
          if (e.status === 409 && e.state) {
            setConflict({ state: e.state, message: e.message });
            setForm(null);
            setImportRevision(null);
            setPendingDelete(null);
            setNotice({ text: 'Crontab changed outside Schedule Task', tone: 'warn' });
            return null;
          }
          return { message: e.message, field: e.field, code: e.code };
        }
        return { message: e instanceof Error ? e.message : String(e) };
      }
    },
    [form, handleUnauthorized]
  );

  const submitImport = useCallback(
    async (entries: ScheduleImportEntry[]): Promise<ScheduleFormError | null> => {
      if (importRevision === null) return { message: 'Reload Schedule Task and try again.' };
      try {
        const next = await importScheduleEntries(importRevision, entries);
        setState(next);
        setImportRevision(null);
        setLoadError('');
        setNotice({
          text: `Imported ${entries.length} task${entries.length === 1 ? '' : 's'}`,
          tone: 'ok',
        });
        return null;
      } catch (e) {
        if (e instanceof Unauthorized) {
          handleUnauthorized();
          return null;
        }
        if (e instanceof ScheduleError) {
          if (e.status === 409 && e.state) {
            setConflict({ state: e.state, message: e.message });
            setForm(null);
            setImportRevision(null);
            setPendingDelete(null);
            setNotice({ text: 'Crontab changed outside Schedule Task', tone: 'warn' });
            return null;
          }
          return { message: e.message, field: e.field, code: e.code };
        }
        return { message: e instanceof Error ? e.message : String(e) };
      }
    },
    [importRevision, handleUnauthorized]
  );

  const reloadConflict = useCallback(() => {
    if (!conflict) return;
    setState(conflict.state);
    setConflict(null);
    setLoadError('');
    setNotice({ text: 'Reloaded latest crontab', tone: 'ok' });
  }, [conflict]);

  const openNewTask = useCallback(() => {
    if (!editable || !state) return;
    setForm({ mode: 'create', revision: state.revision });
  }, [editable, state]);

  const openEditTask = useCallback(
    (task: ScheduleTask) => {
      if (!editable || !state || busyId) return;
      setForm({ mode: 'edit', task, revision: state.revision });
    },
    [editable, state, busyId]
  );

  const openDeleteTask = useCallback(
    (task: ScheduleTask) => {
      if (!editable || !state || busyId) return;
      setPendingDelete({ task, revision: state.revision });
    },
    [editable, state, busyId]
  );

  const openImport = useCallback(() => {
    if (!editable || !state || state.unmanaged.length === 0) return;
    setImportRevision(state.revision);
  }, [editable, state]);

  const appMenu = useMemo<ClassicyMenuItem[]>(
    () => [
      {
        id: 'schedule-menu',
        title: APP_NAME,
        menuChildren: [
          aboutMenuItem,
          { id: 'spacer' },
          quitMenuItem(APP_ID, APP_NAME, ICON),
        ],
      },
      {
        id: 'schedule-file',
        title: 'File',
        menuChildren: [
          {
            id: 'sch-m-new',
            title: 'New Task…',
            keyboardShortcut: '⌘N',
            disabled: !editable,
            onClickFunc: openNewTask,
          },
          {
            id: 'sch-m-edit',
            title: 'Edit Task…',
            keyboardShortcut: '⌘E',
            disabled: !selectedTask || !editable || busyId !== null,
            onClickFunc: () => selectedTask && openEditTask(selectedTask),
          },
          {
            id: 'sch-m-delete',
            title: 'Delete Task…',
            keyboardShortcut: '⌘⌫',
            disabled: !selectedTask || !editable || busyId !== null,
            onClickFunc: () => selectedTask && openDeleteTask(selectedTask),
          },
          { id: 'spacer' },
          {
            id: 'sch-m-import',
            title: 'Import…',
            disabled: !editable || !state || state.unmanaged.length === 0,
            onClickFunc: openImport,
          },
        ],
      },
      editMenu,
      {
        id: 'schedule-view',
        title: 'View',
        menuChildren: [
          {
            id: 'sch-m-refresh',
            title: 'Refresh',
            keyboardShortcut: '⇧⌘R',
            checked: false,
            disabled: loading,
            onClickFunc: () => {
              void refresh();
            },
          },
          { id: 'spacer' },
          {
            id: 'sch-m-filter-all',
            title: 'All Tasks',
            checked: filter === 'all',
            onClickFunc: () => setFilter('all'),
          },
          {
            id: 'sch-m-filter-enabled',
            title: 'Enabled Tasks',
            checked: filter === 'enabled',
            onClickFunc: () => setFilter('enabled'),
          },
          {
            id: 'sch-m-filter-disabled',
            title: 'Disabled Tasks',
            checked: filter === 'disabled',
            onClickFunc: () => setFilter('disabled'),
          },
        ],
      },
    ],
    [
      aboutMenuItem,
      editMenu,
      editable,
      selectedTask,
      busyId,
      state,
      loading,
      filter,
      openNewTask,
      openEditTask,
      openDeleteTask,
      openImport,
      refresh,
    ]
  );

  const handleFilterChange = useCallback((next: FilterKey) => {
    setFilter(next);
    setNotice({ text: FILTER_LABEL[next] + ' tasks', tone: 'muted' });
  }, []);

  const handleTaskToggle = useCallback(
    (task: ScheduleTask, enabled: boolean) => {
      void toggleTask(task, enabled);
    },
    [toggleTask]
  );

  const importDisabled = !editable || !state || state.unmanaged.length === 0;

  return (
    <ClassicyApp id={APP_ID} name={APP_NAME} icon={ICON} defaultWindow={MAIN_WIN_ID}>
      <ClassicyWindow
        id={MAIN_WIN_ID}
        title={APP_NAME}
        icon={ICON}
        appId={APP_ID}
        scrollable={false}
        resizable
        zoomable
        collapsable
        closable
        initialSize={[1080, 680]}
        initialPosition={['center', 'center']}
        minimumSize={[780, 540]}
        appMenu={appMenu}
      >
        <div
          className="pt-schedule"
          style={{ '--pt-sch-mono': MONO_FONT_STACK } as CSSProperties}
        >
          <ScheduleToolbar
            filter={filter}
            onFilterChange={handleFilterChange}
            search={search}
            onSearchChange={setSearch}
            onClearSearch={() => setSearch('')}
            onNewTask={openNewTask}
            onImport={openImport}
            onRefresh={() => {
              void refresh();
            }}
            editable={editable}
            importDisabled={importDisabled}
            loading={loading}
            searchRef={searchRef}
          />

          <div className="pt-sch-body">
            {!state ? (
              loadError ? (
                <StatePane
                  icon={<CalendarIcon size={32} />}
                  title="Schedule Task Unavailable"
                  text={loadError}
                  action={
                    <button
                      type="button"
                      className="pt-sch-btn"
                      onClick={() => {
                        void refresh();
                      }}
                    >
                      Retry
                    </button>
                  }
                />
              ) : (
                <StatePane
                  icon={<CalendarIcon size={32} />}
                  title="Loading Schedule Task…"
                  text="Reading the system crontab."
                />
              )
            ) : (
              <>
                {loadError && (
                  <div className="pt-sch-banner pt-sch-banner-error" role="alert">
                    <div className="pt-sch-banner-title">
                      <WarningIcon size={12} />
                      <span>Could not refresh crontab</span>
                    </div>
                    <div className="pt-sch-banner-note">{loadError}</div>
                  </div>
                )}

                {!state.enabled ? (
                  <StatePane
                    icon={<CalendarIcon size={32} />}
                    title="Schedule Task Disabled"
                    text="Schedule Task is disabled in config.yaml. Set apps.schedule.enabled to true, then refresh."
                  />
                ) : !state.supported ? (
                  <StatePane
                    icon={<CalendarIcon size={32} />}
                    title="Schedule Task Unavailable"
                    text={unsupportedMessage(state)}
                    action={
                      <button
                        type="button"
                        className="pt-sch-btn"
                        onClick={() => {
                          void refresh();
                        }}
                      >
                        Refresh
                      </button>
                    }
                  />
                ) : (
                  <ClassicyScrollArea className="pt-sch-main-scroll" vertical="auto" horizontal="never">
                    <main className="pt-sch-main-content" aria-label="Schedule Task">
                      {state.warnings.length > 0 && (
                      <div className="pt-sch-banner pt-sch-banner-warn" role="status">
                        <div className="pt-sch-banner-title">
                          <WarningIcon size={12} />
                          <span>Managed blocks need attention</span>
                        </div>
                        <ul className="pt-sch-warning-list">
                          {state.warnings.map((warning, index) => (
                            <li key={`${warning.line}-${warning.code}-${index}`}>
                              Line {warning.line}: {warning.message}
                            </li>
                          ))}
                        </ul>
                        <div className="pt-sch-banner-note">
                          These lines are preserved as-is. Fix them with crontab -e.
                        </div>
                      </div>
                    )}

                    <ScheduleList
                      tasks={visibleTasks}
                      totalTasks={counts.total}
                      selectedId={selectedId}
                      timezone={state.timezone}
                      editable={editable}
                      busyId={busyId}
                      onSelect={setSelectedId}
                      onToggle={handleTaskToggle}
                      onEdit={openEditTask}
                      onDelete={openDeleteTask}
                    />

                    {state.unmanaged.length > 0 && (
                      <section className="pt-sch-external" aria-label="Other crontab entries">
                        <div className="pt-sch-section-head">
                          <h3>Other Crontab Entries</h3>
                          <span>{state.unmanaged.length} preserved</span>
                          <button
                            type="button"
                            className="pt-sch-btn pt-sch-btn-sm pt-sch-btn-labeled"
                            disabled={importDisabled}
                            onClick={openImport}
                          >
                            <ImportIcon size={12} />
                            <span>Import…</span>
                          </button>
                        </div>
                        <div className="pt-sch-external-list">
                          {state.unmanaged.map((entry) => (
                            <div key={entry.key} className="pt-sch-external-row">
                              <span className="pt-sch-external-line">Line {entry.line}</span>
                              <code className="pt-sch-code">{entry.expression}</code>
                              <code className="pt-sch-code pt-sch-command" title={entry.command}>
                                {entry.command}
                              </code>
                            </div>
                          ))}
                        </div>
                        <div className="pt-sch-section-note">
                          Unmanaged lines are kept exactly as they are. Import an entry to manage it here.
                        </div>
                      </section>
                    )}
                    </main>
                  </ClassicyScrollArea>
                )}
              </>
            )}
          </div>

          <footer className="pt-sch-statusbar" role="status" aria-live="polite">
            <i className={`pt-sch-dot tone-${notice.tone}`} aria-hidden="true" />
            <span className={`pt-sch-status-msg${notice.tone === 'bad' ? ' bad' : ''}`}>{notice.text}</span>
            <span className="pt-sch-status-sp" aria-hidden="true" />
            {state && state.supported && (
              <>
                <span className="pt-sch-status-stat pt-sch-status-user">{state.user}</span>
                <span className="pt-sch-status-stat pt-sch-status-tz">{state.timezone}</span>
              </>
            )}
            {state && state.supported && (
              <span className="pt-sch-status-stat pt-sch-status-count">{countText}</span>
            )}
            <span className="pt-sch-status-stat pt-sch-status-selection">{selectedLabel}</span>
          </footer>
        </div>
      </ClassicyWindow>

      {form && state && (
        <TaskFormDialog
          key={form.mode === 'edit' ? `edit-${form.task.id}-${form.revision}` : `create-${form.revision}`}
          mode={form.mode}
          task={form.mode === 'edit' ? form.task : undefined}
          timezone={state.timezone}
          onUnauthorized={handleUnauthorized}
          onSubmit={submitForm}
          onClose={() => setForm(null)}
        />
      )}

      {importRevision !== null && state && (
        <ImportDialog
          entries={state.unmanaged}
          onSubmit={submitImport}
          onClose={() => setImportRevision(null)}
        />
      )}

      {pendingDelete && (
        <ClassicyAlert
          id="sch-delete-alert"
          appId={APP_ID}
          alertType="caution"
          label={`Delete “${pendingDelete.task.name}”?`}
          message="This removes the task from the system crontab. The script file is not deleted."
          defaultButtonId="sch-delete-cancel"
          buttons={[
            {
              id: 'sch-delete-cancel',
              label: 'Cancel',
              role: 'cancel',
              onClick: () => setPendingDelete(null),
            },
            {
              id: 'sch-delete-confirm',
              label: 'Delete',
              role: 'normal',
              onClick: () => {
                void confirmDelete();
              },
            },
          ]}
          onClose={() => setPendingDelete(null)}
        />
      )}

      {conflict && (
        <ClassicyAlert
          id="sch-conflict-alert"
          appId={APP_ID}
          alertType="caution"
          label="Crontab Changed"
          message="The system crontab was modified outside Schedule Task. Reload the latest content before trying again. Your unsaved changes were not applied."
          defaultButtonId="sch-conflict-reload"
          buttons={[
            {
              id: 'sch-conflict-reload',
              label: 'Reload',
              role: 'normal',
              onClick: reloadConflict,
            },
            {
              id: 'sch-conflict-close',
              label: 'Close',
              role: 'cancel',
              onClick: () => setConflict(null),
            },
          ]}
          onClose={() => setConflict(null)}
        />
      )}

      {aboutWindow}
    </ClassicyApp>
  );
}
