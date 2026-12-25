import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import './styles.css';
import {
  ClassicyAlert,
  ClassicyApp,
  ClassicyWindow,
  useClassicyAboutMenu,
  useClassicyEditMenu,
  type ClassicyMenuItem,
} from '@classicy/classicy';
import { quitMenuItem } from '../../utils/quitMenuItem';
import { withCjkFallback } from '../../utils/fontStacks';
import { useViewport } from '../../utils/responsive';
import {
  Unauthorized,
  createShortcut,
  deleteShortcut,
  fetchShortcutLog,
  fetchShortcuts,
  runShortcut,
  stopShortcut,
  updateShortcut,
  type ShortcutFormValues,
  type ShortcutsState,
} from '../../api';
import { useAppOpen } from '../../common/hooks/useAppOpen';
import {
  APP_ID,
  APP_NAME,
  FILTER_LABEL,
  ICON,
  LOG_HEIGHT,
  SORT_HINT,
  SIDE_WIDTH,
  type FilterKey,
  type Shortcut,
  type ShortcutView,
  type ShortcutViewMode,
  type SortKey,
} from './lib';
import { LibrarySidebar } from './components/LibrarySidebar';
import { PaneSeparator } from './components/PaneSeparator';
import { RunLogPanel } from './components/RunLogPanel';
import { ShortcutFormDialog } from './components/ShortcutFormDialog';
import { ShortcutsCanvas } from './components/ShortcutsCanvas';
import { ShortcutsSettingsWindow } from './components/ShortcutsSettingsWindow';
import { ShortcutsStatusBar, statusNotice, type StatusBarNotice } from './components/ShortcutsStatusBar';
import { ShortcutsToolbar } from './components/ShortcutsToolbar';

type FormState = { mode: 'create' } | { mode: 'edit'; shortcut: Shortcut };

/**
 * 应用：快捷指令。
 * 数据全部来自 /api/shortcuts；运行日志按字节偏移增量拉取，
 * 有活动运行时每 2s 刷新列表，日志每 1s 增量读取，窗口关闭即停止轮询。
 */
export function ShortcutsApp({ onLogout }: { onLogout?: () => void }) {
  const open = useAppOpen(APP_ID);
  // 移动档（<768）：窗口全屏、侧栏与日志面板默认收起（触控下先看列表，面板按需展开）
  const { layout } = useViewport();
  const mobile = layout === 'mobile';
  const [state, setState] = useState<ShortcutsState | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [filter, setFilter] = useState<FilterKey>('all');
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<SortKey>('recent');
  const [view, setView] = useState<ShortcutViewMode>('cards');
  const [sideOpen, setSideOpen] = useState(() => !mobile);
  const [logOpen, setLogOpen] = useState(() => !mobile);
  const [sideWidth, setSideWidth] = useState<number>(SIDE_WIDTH.initial);
  const [logHeight, setLogHeight] = useState<number>(LOG_HEIGHT.initial);
  const [form, setForm] = useState<FormState | null>(null);
  const [pendingDelete, setPendingDelete] = useState<Shortcut | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [notice, setNotice] = useState<StatusBarNotice>({ text: 'Ready', tone: 'muted' });

  const [logText, setLogText] = useState('');
  const logOffsetRef = useRef(0);
  const logRunIdRef = useRef<string | null>(null);

  const searchRef = useRef<HTMLInputElement | null>(null);
  const sideToggleRef = useRef<HTMLButtonElement | null>(null);
  const logToggleRef = useRef<HTMLButtonElement | null>(null);

  const { aboutMenuItem, aboutWindow } = useClassicyAboutMenu(APP_ID, APP_NAME, ICON);
  const editMenu = useClassicyEditMenu(APP_ID);

  const handleError = useCallback(
    (e: unknown) => {
      if (e instanceof Unauthorized) {
        onLogout?.();
        return;
      }
      setNotice({ text: e instanceof Error ? e.message : String(e), tone: 'bad' });
    },
    [onLogout]
  );

  const refresh = useCallback(async () => {
    try {
      const next = await fetchShortcuts();
      setState(next);
      setNotice((cur) => (cur.tone === 'bad' ? { text: 'Ready', tone: 'muted' } : cur));
    } catch (e) {
      handleError(e);
    }
  }, [handleError]);

  useEffect(() => {
    if (!open) return;
    void refresh();
  }, [open, refresh]);

  const views = useMemo<ShortcutView[]>(
    () =>
      (state?.enabled ? state.shortcuts : []).map((item) => ({
        ...item,
        lastActivityAt: Math.max(
          item.updatedAt,
          item.runs[0]?.endedAt ?? item.runs[0]?.startedAt ?? item.createdAt
        ),
      })),
    [state]
  );

  const counts = useMemo(
    () => ({
      running: views.filter((item) => item.activeRun).length,
      failed: views.filter((item) => item.latestRun?.status === 'failed').length,
      background: views.filter((item) => item.background).length,
      foreground: views.filter((item) => !item.background).length,
    }),
    [views]
  );

  const query = search.trim().toLowerCase();
  const visibleShortcuts = useMemo(() => {
    const matched = views.filter((item) => {
      if (filter === 'running') return item.activeRun != null;
      if (filter === 'failed') return item.latestRun?.status === 'failed';
      if (filter === 'background') return item.background;
      if (filter === 'foreground') return !item.background;
      return true;
    });
    const searched = query
      ? matched.filter(
          (item) =>
            item.name.toLowerCase().includes(query) ||
            item.scriptPath.toLowerCase().includes(query)
        )
      : matched;
    return searched.slice().sort((a, b) => {
      if (sort === 'name') return a.name.localeCompare(b.name);
      if (sort === 'newest') return b.createdAt - a.createdAt;
      return b.updatedAt - a.updatedAt || a.name.localeCompare(b.name);
    });
  }, [views, filter, query, sort]);

  const selectedShortcut = useMemo(
    () => views.find((item) => item.id === selectedId) ?? null,
    [views, selectedId]
  );
  const selectedRun = useMemo(() => {
    if (!selectedShortcut) return null;
    if (selectedRunId) return selectedShortcut.runs.find((run) => run.id === selectedRunId) ?? null;
    return selectedShortcut.activeRun ?? selectedShortcut.latestRun;
  }, [selectedShortcut, selectedRunId]);

  /* ---------- 日志：按字节偏移增量读取；运行结束再补一次尾段 ---------- */
  useEffect(() => {
    const runId = selectedRun?.id ?? null;
    if (logRunIdRef.current !== runId) {
      logRunIdRef.current = runId;
      logOffsetRef.current = 0;
      setLogText('');
    }
    if (!runId) {
      return;
    }
    let alive = true;
    const load = async () => {
      try {
        const r = await fetchShortcutLog(runId, logOffsetRef.current);
        if (!alive) return;
        logOffsetRef.current = r.nextOffset;
        setLogText((cur) => (logOffsetRef.current === r.nextOffset ? cur + r.text : cur));
      } catch (e) {
        if (!alive) return;
        handleError(e);
      }
    };
    void load();
    if (selectedRun?.status !== 'running') return () => { alive = false; };
    const timer = window.setInterval(() => void load(), 1000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [selectedRun?.id, selectedRun?.status, logOpen, handleError]);

  /* ---------- 列表轮询：仅存在活动运行时启用 ---------- */
  const hasActiveRun = useMemo(
    () => views.some((item) => item.activeRun != null),
    [views]
  );
  useEffect(() => {
    if (!open || !hasActiveRun) return;
    const timer = window.setInterval(() => void refresh(), 2000);
    return () => window.clearInterval(timer);
  }, [open, hasActiveRun, refresh]);

  /* ---------- 操作 ---------- */

  const selectShortcut = useCallback((id: string) => {
    setSelectedId(id);
    setSelectedRunId(null);
    setLogOpen(true);
  }, []);

  const startRun = useCallback(
    async (shortcut: ShortcutView) => {
      try {
        const r = await runShortcut(shortcut.id);
        setSelectedId(shortcut.id);
        setSelectedRunId(r.run.id);
        setLogOpen(true);
        setNotice(statusNotice('running', shortcut.name));
        await refresh();
      } catch (e) {
        handleError(e);
        await refresh();
      }
    },
    [refresh, handleError]
  );

  const stopRun = useCallback(
    async (shortcut: ShortcutView) => {
      try {
        const r = await stopShortcut(shortcut.id);
        setNotice(statusNotice(r.run.status, shortcut.name));
        await refresh();
      } catch (e) {
        handleError(e);
        await refresh();
      }
    },
    [refresh, handleError]
  );

  const saveShortcut = useCallback(
    async (values: ShortcutFormValues) => {
      if (!form) return;
      try {
        if (form.mode === 'edit') await updateShortcut(form.shortcut.id, values);
        else await createShortcut(values);
        setForm(null);
        setNotice({ text: form.mode === 'edit' ? 'Shortcut updated' : 'Shortcut created', tone: 'ok' });
        await refresh();
        if (form.mode === 'create') setSelectedId(null);
      } catch (e) {
        handleError(e);
      }
    },
    [form, refresh, handleError]
  );

  const deleteShortcutById = useCallback(async () => {
    const shortcut = pendingDelete;
    if (!shortcut) return;
    setPendingDelete(null);
    try {
      await deleteShortcut(shortcut.id);
      if (selectedId === shortcut.id) {
        setSelectedId(null);
        setSelectedRunId(null);
      }
      setNotice({ text: 'Shortcut deleted', tone: 'muted' });
      await refresh();
    } catch (e) {
      handleError(e);
    }
  }, [pendingDelete, selectedId, refresh, handleError]);

  const handleFilterChange = useCallback((next: FilterKey) => setFilter(next), []);
  const toggleSide = useCallback(() => setSideOpen((v) => !v), []);
  const toggleLog = useCallback(() => setLogOpen((v) => !v), []);
  const closeSidePanel = useCallback(() => {
    setSideOpen(false);
    requestAnimationFrame(() => sideToggleRef.current?.focus());
  }, []);
  const closeLogPanel = useCallback(() => {
    setLogOpen(false);
    requestAnimationFrame(() => logToggleRef.current?.focus());
  }, []);
  const clearSearch = useCallback(() => setSearch(''), []);
  const refreshNotice = useCallback(
    () => setNotice({ text: 'Shortcuts refreshed', tone: 'muted' }),
    []
  );

  /* ---------- 应用菜单 ---------- */

  const appMenu = useMemo<ClassicyMenuItem[]>(
    () => [
      {
        id: 'shortcuts-menu',
        title: APP_NAME,
        menuChildren: [
          aboutMenuItem,
          { id: 'spacer' },
          {
            id: 'sc-m-settings',
            title: 'Settings…',
            keyboardShortcut: '⌘,',
            onClickFunc: () => setSettingsOpen(true),
          },
          { id: 'spacer' },
          quitMenuItem(APP_ID, APP_NAME, ICON),
        ],
      },
      {
        id: 'shortcuts-file',
        title: 'File',
        menuChildren: [
          { id: 'sc-m-new', title: 'New Shortcut…', keyboardShortcut: '⌘N', onClickFunc: () => setForm({ mode: 'create' }) },
          {
            id: 'sc-m-edit',
            title: 'Edit Shortcut…',
            keyboardShortcut: '⌘E',
            disabled: !selectedShortcut || selectedShortcut.activeRun != null,
            onClickFunc: () => selectedShortcut && setForm({ mode: 'edit', shortcut: selectedShortcut }),
          },
          {
            id: 'sc-m-delete',
            title: 'Delete Shortcut…',
            keyboardShortcut: '⌘⌫',
            disabled: !selectedShortcut || selectedShortcut.activeRun != null,
            onClickFunc: () => selectedShortcut && setPendingDelete(selectedShortcut),
          },
          { id: 'spacer' },
          {
            id: 'sc-m-run',
            title: 'Run Shortcut',
            keyboardShortcut: '⌘R',
            disabled: !selectedShortcut || selectedShortcut.activeRun != null,
            onClickFunc: () => selectedShortcut && void startRun(selectedShortcut),
          },
          {
            id: 'sc-m-stop',
            title: 'Stop Shortcut',
            keyboardShortcut: '⌘.',
            disabled: !selectedShortcut?.activeRun,
            onClickFunc: () => selectedShortcut && void stopRun(selectedShortcut),
          },
        ],
      },
      editMenu,
      {
        id: 'shortcuts-view',
        title: 'View',
        menuChildren: [
          { id: 'sc-m-refresh', title: 'Refresh', keyboardShortcut: '⇧⌘R', checked: false, onClickFunc: () => { void refresh(); refreshNotice(); } },
          { id: 'spacer' },
          { id: 'sc-m-cards', title: 'Cards', checked: view === 'cards', onClickFunc: () => setView('cards') },
          { id: 'sc-m-list', title: 'List', checked: view === 'list', onClickFunc: () => setView('list') },
          { id: 'spacer' },
          { id: 'sc-m-side', title: 'Show Library', keyboardShortcut: '⌘L', checked: sideOpen, onClickFunc: toggleSide },
          { id: 'sc-m-log', title: 'Show Run Log', keyboardShortcut: '⌥⌘L', checked: logOpen, onClickFunc: toggleLog },
        ],
      },
    ],
    [
      aboutMenuItem,
      editMenu,
      refresh,
      refreshNotice,
      selectedShortcut,
      sideOpen,
      logOpen,
      view,
      startRun,
      stopRun,
      toggleSide,
      toggleLog,
    ]
  );

  const selectionLabel = selectedShortcut ? selectedShortcut.name : 'No selection';
  const countText = `${visibleShortcuts.length} of ${views.length} Shortcuts`;
  const roots = state?.roots ?? [];
  const disabled = state ? !state.enabled : false;

  return (
    <ClassicyApp id={APP_ID} name={APP_NAME} icon={ICON} defaultWindow="shortcuts-main">
      <ClassicyWindow
        id="shortcuts-main"
        title={APP_NAME}
        icon={ICON}
        appId={APP_ID}
        scrollable={false}
        // 移动档全屏：100%×100% + resizable=false 忽略持久化尺寸；旧位置由 Classicy 钳回可视区
        initialSize={mobile ? ['100%', '100%'] : [1080, 680]}
        initialPosition={mobile ? ['left', 'top'] : ['center', 'center']}
        minimumSize={mobile ? [0, 0] : [820, 560]}
        resizable={!mobile}
        zoomable={!mobile}
        collapsable={!mobile}
        closable
        appMenu={appMenu}
      >
        <div
          className="pt-shortcuts"
          style={
            {
              '--pt-sc-side-w': `${sideWidth}px`,
              '--pt-sc-log-h': `${logHeight}px`,
              '--pt-sc-log-font': withCjkFallback('Consolas, var(--pt-mono-font)'),
            } as CSSProperties
          }
        >
          <ShortcutsToolbar
            view={view}
            onViewChange={setView}
            sort={sort}
            onSortChange={setSort}
            search={search}
            onSearchChange={setSearch}
            onClearSearch={clearSearch}
            onNewShortcut={() => setForm({ mode: 'create' })}
            newDisabled={disabled}
            sideOpen={sideOpen}
            logOpen={logOpen}
            onToggleSide={toggleSide}
            onToggleLog={toggleLog}
            searchRef={searchRef}
            sideToggleRef={sideToggleRef}
            logToggleRef={logToggleRef}
          />

          <div className="pt-sc-body">
            {sideOpen && (
              <LibrarySidebar
                total={views.length}
                counts={counts}
                filter={filter}
                onFilterChange={handleFilterChange}
                onClose={closeSidePanel}
                separator={
                  <PaneSeparator
                    side="left"
                    value={sideWidth}
                    min={SIDE_WIDTH.min}
                    max={SIDE_WIDTH.max}
                    defaultValue={SIDE_WIDTH.initial}
                    label="Resize library"
                    onChange={setSideWidth}
                  />
                }
              />
            )}

            <div className="pt-sc-workspace">
              <ShortcutsCanvas
                title={disabled ? 'Shortcuts Disabled' : FILTER_LABEL[filter]}
                countText={countText}
                hint={SORT_HINT[sort]}
                shortcuts={disabled ? [] : visibleShortcuts}
                totalShortcuts={disabled ? 0 : views.length}
                view={view}
                selectedId={selectedId}
                onSelect={selectShortcut}
              />

              {logOpen && (
                <RunLogPanel
                  shortcut={disabled ? null : selectedShortcut}
                  selectedRun={disabled ? null : selectedRun}
                  activeRun={disabled ? null : selectedShortcut?.activeRun ?? null}
                  logText={logText}
                  onSelectRun={setSelectedRunId}
                  onBackToActive={() => setSelectedRunId(selectedShortcut?.activeRun?.id ?? null)}
                  onRun={() => selectedShortcut && void startRun(selectedShortcut)}
                  onStop={() => selectedShortcut && void stopRun(selectedShortcut)}
                  onEdit={() => selectedShortcut && setForm({ mode: 'edit', shortcut: selectedShortcut })}
                  onDelete={() => selectedShortcut && setPendingDelete(selectedShortcut)}
                  onClose={closeLogPanel}
                  separator={
                    <PaneSeparator
                      side="bottom"
                      value={logHeight}
                      min={LOG_HEIGHT.min}
                      max={LOG_HEIGHT.max}
                      defaultValue={LOG_HEIGHT.initial}
                      label="Resize run log"
                      onChange={setLogHeight}
                    />
                  }
                />
              )}
            </div>
          </div>

          <ShortcutsStatusBar
            notice={notice}
            selectionLabel={selectionLabel}
            countText={countText}
          />
        </div>
      </ClassicyWindow>

      {settingsOpen && (
        <ShortcutsSettingsWindow
          onClose={() => setSettingsOpen(false)}
          onSaved={() => {
            void refresh();
          }}
          onLogout={onLogout}
        />
      )}

      {form && (
        <ShortcutFormDialog
          mode={form.mode}
          shortcut={form.mode === 'edit' ? form.shortcut : undefined}
          roots={roots}
          onSaved={(values) => void saveShortcut(values)}
          onClose={() => setForm(null)}
        />
      )}

      {pendingDelete && (
        <ClassicyAlert
          id="sc-delete-alert"
          appId={APP_ID}
          alertType="caution"
          label={`Delete “${pendingDelete.name}”?`}
          message="This removes the shortcut and its run history. The script file on disk is not deleted."
          defaultButtonId="sc-delete-cancel"
          buttons={[
            {
              id: 'sc-delete-cancel',
              label: 'Cancel',
              role: 'cancel',
              onClick: () => setPendingDelete(null),
            },
            {
              id: 'sc-delete-confirm',
              label: 'Delete',
              role: 'normal',
              onClick: () => void deleteShortcutById(),
            },
          ]}
          onClose={() => setPendingDelete(null)}
        />
      )}

      {aboutWindow}
    </ClassicyApp>
  );
}
