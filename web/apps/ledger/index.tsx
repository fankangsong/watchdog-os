import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import './styles.css';
import {
  ClassicyApp,
  ClassicyWindow,
  useClassicyAboutMenu,
  useClassicyEditMenu,
  type ClassicyMenuItem,
} from '@classicy/classicy';
import {
  createLedgerBackup,
  fetchLedgerMeta,
  fetchLedgerStatus,
  Unauthorized,
  type LedgerMeta,
  type LedgerStatus,
} from '../../api';
import { useAppOpen } from '../../common/hooks/useAppOpen';
import { quitMenuItem } from '../../utils/quitMenuItem';
import { fmtClock } from '../../utils/format';
import { LedgerImportTab } from './components/LedgerImportTab';
import { LedgerDetailTab } from './components/LedgerDetailTab';
import { LedgerReportTab } from './components/LedgerReportTab';
import { LedgerMaintenanceTab } from './components/LedgerMaintenanceTab';
import { LedgerSettingsWindow } from './components/LedgerSettingsWindow';
import { APP_ID, APP_NAME, ICON, TAB_DEFS, type TabKey } from './lib';

/**
 * 应用：财务账本（CSV 导入 / 流水明细 / 报表 / 备份恢复）。
 * 全部数据经 api.ts；用 useAppOpen 门控请求，任一子组件 Unauthorized → onLogout。
 * 成功后 bumpRefresh() 递增 refreshKey，触发其它 Tab 重载（元数据 / 流水 / 报表 / 备份列表）。
 * 标签栏为内容区自绘的 Platinum 标签条（受控 activeTab，与 View 菜单勾选一致），
 * 四个面板始终挂载、仅隐藏非活动项，保持筛选与预览状态。
 */
export function LedgerApp({ onLogout }: { onLogout?: () => void }) {
  const open = useAppOpen(APP_ID);
  const [activeTab, setActiveTab] = useState<TabKey>('transactions');
  const [refreshKey, setRefreshKey] = useState(0);
  const [meta, setMeta] = useState<LedgerMeta | null>(null);
  const [status, setStatus] = useState<LedgerStatus | null>(null);
  const [loadError, setLoadError] = useState<Error | null>(null);
  const [lastUpdated, setLastUpdated] = useState(0);
  const [notice, setNotice] = useState<{ text: string; isError: boolean } | null>(null);
  const [backupBusy, setBackupBusy] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const tabRefs = useRef<Record<TabKey, HTMLButtonElement | null>>({
    transactions: null,
    reports: null,
    import: null,
    maintenance: null,
  });

  const { aboutMenuItem, aboutWindow } = useClassicyAboutMenu(APP_ID, APP_NAME, ICON);
  // 有标准文本输入，注册系统 Edit 菜单（Undo / Cut / Copy / Paste / Select All）
  const editMenu = useClassicyEditMenu('ledger');

  const bumpRefresh = useCallback(() => setRefreshKey((k) => k + 1), []);

  /** 导入 / 改类别 / 恢复成功：状态栏提示 + 让其它 Tab 重载 */
  const handleChanged = useCallback(
    (msg: string) => {
      setNotice({ text: msg, isError: false });
      bumpRefresh();
    },
    [bumpRefresh]
  );

  /** 子组件错误统一入口：Unauthorized → 登出；其余 → 状态栏红字（不弹 alert） */
  const handleError = useCallback(
    (e: unknown) => {
      if (e instanceof Unauthorized) {
        onLogout?.();
        return;
      }
      setNotice({ text: e instanceof Error ? e.message : String(e), isError: true });
    },
    [onLogout]
  );

  // 元数据 + 连接状态：仅在本应用启动期间加载；refreshKey 变化（导入/恢复后）重新拉取
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    Promise.all([fetchLedgerMeta(), fetchLedgerStatus()])
      .then(([m, s]) => {
        if (cancelled) return;
        setMeta(m);
        setStatus(s);
        setLoadError(null);
        setLastUpdated(Date.now());
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        if (e instanceof Unauthorized) {
          onLogout?.();
          return;
        }
        setLoadError(e instanceof Error ? e : new Error(String(e)));
      });
    return () => {
      cancelled = true;
    };
  }, [open, refreshKey, onLogout]);

  /** File > Backup Database…：直接创建一份手动备份并刷新各 Tab */
  const doBackupNow = useCallback(async () => {
    setBackupBusy(true);
    try {
      await createLedgerBackup();
      handleChanged('已创建数据库备份');
    } catch (e) {
      handleError(e);
    } finally {
      setBackupBusy(false);
    }
  }, [handleChanged, handleError]);

  const selectTab = useCallback((key: TabKey) => setActiveTab(key), []);

  /** 标签键盘操作：左右方向键循环、Home/End 直达，与菜单勾选保持同步 */
  const onTabKeyDown = (e: ReactKeyboardEvent<HTMLButtonElement>, key: TabKey) => {
    const idx = TAB_DEFS.findIndex((d) => d.key === key);
    let nextIdx = idx;
    if (e.key === 'ArrowRight') nextIdx = (idx + 1) % TAB_DEFS.length;
    else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + TAB_DEFS.length) % TAB_DEFS.length;
    else if (e.key === 'Home') nextIdx = 0;
    else if (e.key === 'End') nextIdx = TAB_DEFS.length - 1;
    else return;
    e.preventDefault();
    const next = TAB_DEFS[nextIdx];
    setActiveTab(next.key);
    tabRefs.current[next.key]?.focus();
  };

  const appMenu = useMemo<ClassicyMenuItem[]>(
    () => [
      {
        id: 'ledger-menu',
        title: APP_NAME,
        menuChildren: [
          aboutMenuItem,
          { id: 'spacer' },
          {
            id: 'ledger-m-settings',
            title: 'Settings…',
            keyboardShortcut: '⌘,',
            onClickFunc: () => setSettingsOpen(true),
          },
          { id: 'spacer' },
          quitMenuItem(APP_ID, APP_NAME, ICON),
        ],
      },
      {
        id: 'ledger-file',
        title: 'File',
        menuChildren: [
          {
            id: 'ledger-m-backup',
            title: 'Backup Database…',
            keyboardShortcut: '⌘B',
            disabled: backupBusy,
            onClickFunc: () => {
              void doBackupNow();
            },
          },
        ],
      },
      editMenu,
      {
        id: 'ledger-view',
        title: 'View',
        menuChildren: [
          { id: 'ledger-m-refresh', title: 'Refresh', keyboardShortcut: '⌘R', checked: false, onClickFunc: bumpRefresh },
          { id: 'spacer' },
          ...TAB_DEFS.map((d, i) => ({
            id: `ledger-m-tab-${d.key}`,
            title: d.title,
            keyboardShortcut: `⌘${i + 1}`,
            checked: activeTab === d.key,
            onClickFunc: () => selectTab(d.key),
          })),
        ],
      },
    ],
    [aboutMenuItem, editMenu, backupBusy, doBackupNow, bumpRefresh, activeTab, selectTab]
  );

  // 状态栏左区：错误优先（保留旧数据），其次成功提示，最后常规上下文
  const statusText = notice
    ? notice.text
    : loadError
      ? `连接失败：${loadError.message}${meta ? '（显示上次数据）' : ''}`
      : '就绪';
  const statusIsError = (notice?.isError ?? false) || !!loadError;
  const connText = status ? `已连接 · 引擎 ${status.engine || 'SQLite'}` : '未连接';
  const rightText = `${connText}${lastUpdated ? ` · 更新 ${fmtClock(lastUpdated)}` : ''}`;

  return (
    <ClassicyApp id={APP_ID} name={APP_NAME} icon={ICON} defaultWindow="ledger-main">
      <ClassicyWindow
        id="ledger-main"
        title={APP_NAME}
        icon={ICON}
        appId={APP_ID}
        scrollable={false}
        resizable
        zoomable
        collapsable
        closable
        initialSize={[1040, 680]}
        initialPosition={['center', 'center']}
        minimumSize={[820, 520]}
        appMenu={appMenu}
      >
        <div className="pt-ledger">
          <div className="ptl-tabs">
            <div className="ptl-tabbar" role="tablist" aria-label="Ledger Sections">
              {TAB_DEFS.map((d) => (
                <button
                  key={d.key}
                  ref={(el) => {
                    tabRefs.current[d.key] = el;
                  }}
                  type="button"
                  role="tab"
                  id={`ledger-tab-${d.key}`}
                  aria-selected={activeTab === d.key}
                  aria-controls={`ledger-panel-${d.key}`}
                  tabIndex={activeTab === d.key ? 0 : -1}
                  className={`ptl-tab${activeTab === d.key ? ' active' : ''}`}
                  onClick={() => selectTab(d.key)}
                  onKeyDown={(e) => onTabKeyDown(e, d.key)}
                >
                  {d.title}
                </button>
              ))}
            </div>
          </div>
          <div className="ptl-panel">
            {TAB_DEFS.map((d) => (
              <section
                key={d.key}
                role="tabpanel"
                id={`ledger-panel-${d.key}`}
                aria-labelledby={`ledger-tab-${d.key}`}
                hidden={activeTab !== d.key}
                className="ptl-pane"
              >
                {d.key === 'transactions' &&
                  (meta ? (
                    <LedgerDetailTab
                      meta={meta}
                      refreshKey={refreshKey}
                      onChanged={handleChanged}
                      onError={handleError}
                    />
                  ) : (
                    <p className="ptl-loading">正在加载账本元数据…</p>
                  ))}
                {d.key === 'reports' &&
                  (meta ? (
                    <LedgerReportTab meta={meta} refreshKey={refreshKey} onError={handleError} />
                  ) : (
                    <p className="ptl-loading">正在加载账本元数据…</p>
                  ))}
                {d.key === 'import' && (
                  <LedgerImportTab onImported={handleChanged} onError={handleError} />
                )}
                {d.key === 'maintenance' && (
                  <LedgerMaintenanceTab
                    refreshKey={refreshKey}
                    onChanged={handleChanged}
                    onError={handleError}
                  />
                )}
              </section>
            ))}
          </div>
          <div className="ptl-statusbar" role="status">
            <span className={`ptl-status-text${statusIsError ? ' ptl-status-err' : ''}`}>
              {statusText}
            </span>
            <span className="ptl-status-right">{rightText}</span>
          </div>
        </div>
      </ClassicyWindow>
      {settingsOpen && (
        <LedgerSettingsWindow onClose={() => setSettingsOpen(false)} onLogout={onLogout} />
      )}
      {aboutWindow}
    </ClassicyApp>
  );
}
