import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, KeyboardEvent as ReactKeyboardEvent } from 'react';
import './styles.css';
import {
  ClassicyApp,
  ClassicyWindow,
  registerClassicyControlStripModule,
  useAppManagerDispatch,
  useClassicyAboutMenu,
} from '@classicy/classicy';
import type { ClassicyMenuItem } from '@classicy/classicy';
import monitor16Icon from '../../assets/icons/monitor16.svg?no-inline';
import { endProcess, Unauthorized, type ProcItem } from '../../api';
import { monitorPoll } from '../../common/polls';
import { useSharedPoll } from '../../common/sharedPoll';
import { useAppOpen } from '../../common/hooks/useAppOpen';
import { fmtBytes } from '../../utils/format';
import { quitMenuItem } from '../../utils/quitMenuItem';
import { HistoryCanvas, PixelMeter } from './components/Canvases';
import { MiniMonitorWindow } from './components/MiniMonitorWindow';
import { MonitorSettingsWindow } from './components/MonitorSettingsWindow';
import { ControlStripMonitorPanel } from './components/ControlStripMonitorPanel';
import { useMiniMonitorData } from './useMiniMonitorData';
import {
  APP_ID,
  APP_NAME,
  ICON,
  RANGE_BY_KEY,
  RANGE_DEFS,
  TABS,
  clamp01,
  cpuDelta,
  cpuSubtitle,
  errText,
  fmtSince,
  fmtUpdated,
  fmtUptimeShort,
  fmtUsedOfTotal,
  fmtUsedSlash,
  historyForRange,
  memSubtitle,
  pct,
  pickTemperature,
  platformSummary,
  processDisplayName,
  processIsRunning,
  processState,
  summarizeDisks,
  useMiniMonitorRequest,
  type RangeKey,
  type TabKey,
} from './lib';

/** Control Strip 模块点击后弹出的面板：常驻控件，即使 Monitor app 未打开也显示实时数据 */
function ControlStripPanel() {
  const data = useMiniMonitorData(true);
  return <ControlStripMonitorPanel data={data} />;
}

/** Windows 98 状态区提示：hook 形式读真实 CPU%；hook 调用必须无条件（Classicy 以 hook 运行） */
function monitorTrayLabel(): string {
  const data = useMiniMonitorData(true);
  return data.coreCount > 0 ? `CPU ${pct(data.cpuPct)}` : 'System Monitor';
}

// 模块顶层注册一次：appId 让模块仅在 System Monitor app 挂载时显示。
registerClassicyControlStripModule({
  id: 'srv-monitor-activity',
  appId: APP_ID,
  label: APP_NAME,
  icon: monitor16Icon,
  order: 50,
  trayLabel: monitorTrayLabel,
  content: ControlStripPanel,
});

interface ProcMessage {
  kind: 'info' | 'error';
  text: string;
}

/**
 * System Monitor：按 demo/platinum-ui/monitor.html 还原的窗口内容区。
 * 外壳（标题条 / grow box / 菜单栏）交给 Classicy；内容区三标签（Overview / Processes / Storage）
 * + 手绘像素仪表与历史图。数据来自 monitorPoll（/api/metrics + /api/processes，5s 一轮），
 * 未启动 / Quit 后停轮；401 走 onLogout 收口。
 * 跨平台降级：Windows 无 swap/loadavg/温度时相应磁贴显示 N/A / bare cores / unavailable，不伪造数据。
 */
export function MonitorApp({ onLogout }: { onLogout?: () => void }) {
  const open = useAppOpen(APP_ID);
  const poll = useSharedPoll(monitorPoll, open);
  const metrics = poll.data?.metrics ?? null;
  const processes = poll.data?.processes ?? null;

  /* ---------- Mini Monitor 次窗口（阶段 A：静态数据 + 窗口接线）---------- */
  const dispatch = useAppManagerDispatch();
  const miniOpenReq = useMiniMonitorRequest();
  const miniData = useMiniMonitorData();
  const [miniOpen, setMiniOpen] = useState(false);
  /** Settings 窗口显隐（条件渲染，仅用户从菜单主动打开） */
  const [settingsOpen, setSettingsOpen] = useState(false);
  // 从底部图标启动时只开 mini：ClassicyAppOpen 会连带打开 app 下所有「已挂载」窗口，
  // 所以这里让 monitor-main 不挂载，成为唯一窗口；从桌面图标正常启动时恢复挂载。
  const [mainSuppressed, setMainSuppressed] = useState(false);

  // 底部面板点击 → 挂载次窗口。ClassicyApp 的 children 仅在 app open 时渲染，
  // 且 ClassicyWindowOpen 不置 apps[id].open，所以必须派发 ClassicyAppOpen。
  // 先置 mainSuppressed，令本次启动不挂载 monitor-main，从而只显示 mini。
  // 用 ref 记录已处理请求，避免 open 变化（用户稍后 Quit）时重复拉起 app。
  const handledMiniReq = useRef(0);
  useEffect(() => {
    if (miniOpenReq <= handledMiniReq.current) return;
    handledMiniReq.current = miniOpenReq;
    setMainSuppressed(true);
    setMiniOpen(true);
    if (!open) {
      dispatch({ type: 'ClassicyAppOpen', app: { id: APP_ID, name: APP_NAME, icon: ICON } });
    }
  }, [miniOpenReq, open, dispatch]);

  // app 退出后复位：下一次从桌面图标正常启动应显示全页主窗口。
  useEffect(() => {
    if (!open) {
      setMainSuppressed(false);
      setMiniOpen(false);
      setSettingsOpen(false);
    }
  }, [open]);

  // 菜单里的 Mini Monitor 切换项：需确保 app 已启动，否则 children 不会渲染次窗口
  const toggleMini = useCallback(() => {
    if (!miniOpen && !open) {
      setMainSuppressed(true);
      dispatch({ type: 'ClassicyAppOpen', app: { id: APP_ID, name: APP_NAME, icon: ICON } });
    }
    setMiniOpen(!miniOpen);
  }, [miniOpen, open, dispatch]);

  // 关闭 mini：若它是本次启动的唯一窗口，则退出 app，避免留下无窗口的空 app
  // （空 app 再点桌面图标不会重新打开任何窗口，是 Classicy 的启动语义）
  const closeMini = useCallback(() => {
    setMiniOpen(false);
    if (mainSuppressed) dispatch({ type: 'ClassicyAppClose', app: { id: APP_ID } });
    else setMainSuppressed(false);
  }, [mainSuppressed, dispatch]);

  // Mini 的「Open Full Monitor…」：恢复全页主窗口挂载并前置，mini 保持打开
  const openFullWindow = useCallback(() => {
    setMainSuppressed(false);
    dispatch({
      type: 'ClassicyWindowOpen',
      app: { id: APP_ID },
      window: { id: 'monitor-main', minimumSize: [620, 440], size: [880, 620] },
    });
    dispatch({ type: 'ClassicyWindowFocus', app: { id: APP_ID }, window: { id: 'monitor-main' } });
  }, [dispatch]);

  const [range, setRange] = useState<RangeKey>('live');
  const [tab, setTab] = useState<TabKey>('overview');

  // 数据新鲜度：poll.data 每轮更新后刷新 updatedAt；每秒 tick 一次，状态栏显示真实「Updated X s ago」
  const [now, setNow] = useState(() => Date.now());
  const [updatedAt, setUpdatedAt] = useState(0);
  useEffect(() => {
    if (poll.data) setUpdatedAt(Date.now());
  }, [poll.data]);
  useEffect(() => {
    if (!open) return;
    setNow(Date.now());
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [open]);

  useEffect(() => {
    if (poll.error instanceof Unauthorized) onLogout?.();
  }, [poll.error, onLogout]);

  /* ---------- 菜单 ---------- */
  const { aboutMenuItem, aboutWindow } = useClassicyAboutMenu(APP_ID, APP_NAME, ICON);
  const openSettings = useCallback(() => setSettingsOpen(true), []);
  const closeSettings = useCallback(() => setSettingsOpen(false), []);
  const settingsItem = useMemo<ClassicyMenuItem>(
    () => ({ id: 'monitor-m-settings', title: 'Settings…', keyboardShortcut: '⌘,', onClickFunc: openSettings }),
    [openSettings]
  );
  const appMenu = useMemo<ClassicyMenuItem[]>(
    () => [
      {
        id: 'monitor-menu',
        title: APP_NAME,
        menuChildren: [
          aboutMenuItem,
          { id: 'spacer' },
          settingsItem,
          { id: 'spacer' },
          quitMenuItem(APP_ID, APP_NAME, ICON),
        ],
      },
      {
        id: 'monitor-file',
        title: 'File',
        menuChildren: [
          { id: 'monitor-m-refresh', title: 'Refresh', keyboardShortcut: '⌘R', onClickFunc: () => monitorPoll.reload() },
        ],
      },
      {
        id: 'monitor-range',
        title: 'Range',
        menuChildren: RANGE_DEFS.map((r, i) => ({
          id: `monitor-m-range-${r.key}`,
          title: r.label,
          keyboardShortcut: `⌥${i + 1}`,
          checked: range === r.key,
          onClickFunc: () => setRange(r.key),
        })),
      },
      {
        id: 'monitor-view',
        title: 'View',
        menuChildren: [
          ...TABS.map((t, i) => ({
            id: `monitor-m-tab-${t.key}`,
            title: t.title,
            keyboardShortcut: `⌘${i + 1}`,
            checked: tab === t.key,
            onClickFunc: () => setTab(t.key),
          })),
          { id: 'spacer' },
          {
            id: 'monitor-m-mini',
            title: 'Mini Monitor',
            keyboardShortcut: '⌥⌘M',
            checked: miniOpen,
            onClickFunc: toggleMini,
          },
        ],
      },
    ],
    [aboutMenuItem, settingsItem, range, tab, miniOpen, toggleMini]
  );

  /* ---------- 标签页键盘切换 ---------- */
  const tabRefs = useRef<Record<TabKey, HTMLButtonElement | null>>({
    overview: null,
    processes: null,
    storage: null,
  });
  const onTabKeyDown = (e: ReactKeyboardEvent<HTMLButtonElement>, key: TabKey) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    e.preventDefault();
    const i = TABS.findIndex((t) => t.key === key);
    const next = TABS[(i + (e.key === 'ArrowRight' ? 1 : -1) + TABS.length) % TABS.length];
    setTab(next.key);
    tabRefs.current[next.key]?.focus();
  };

  /* ---------- 进程列表：选择 / 检查 / 两步确认结束 ---------- */
  const [endedPids, setEndedPids] = useState<Set<number>>(() => new Set());
  const processRows = useMemo(() => {
    if (!processes || !processes.available) return [];
    return processes.list.filter((p) => !endedPids.has(p.pid));
  }, [processes, endedPids]);

  // 服务端快照已不含被结束的 PID 后清理本地隐藏集合（避免 PID 复用后长期被隐藏）
  useEffect(() => {
    const list = processes?.list;
    if (!list) return;
    setEndedPids((prev) => {
      if (prev.size === 0) return prev;
      const next = new Set(prev);
      for (const pid of prev) {
        if (!list.some((p) => p.pid === pid)) next.delete(pid);
      }
      return next.size === prev.size ? prev : next;
    });
  }, [processes]);

  const [selectedPid, setSelectedPid] = useState<number | null>(null);
  const selectedProc = useMemo(
    () => processRows.find((p) => p.pid === selectedPid) ?? null,
    [processRows, selectedPid]
  );
  const [armedPid, setArmedPid] = useState<number | null>(null);
  const [ending, setEnding] = useState(false);
  const armTimer = useRef<number | null>(null);
  const [procMessage, setProcMessage] = useState<ProcMessage | null>(null);

  const resetArm = useCallback(() => {
    if (armTimer.current != null) {
      window.clearTimeout(armTimer.current);
      armTimer.current = null;
    }
    setArmedPid(null);
  }, []);
  useEffect(
    () => () => {
      if (armTimer.current != null) window.clearTimeout(armTimer.current);
    },
    []
  );

  // 首次数据到达或被选进程消失时自动选第一行（对齐 demo 默认选中首行）
  useEffect(() => {
    if (processRows.length === 0) {
      if (selectedPid !== null) setSelectedPid(null);
      return;
    }
    if (selectedPid === null || !processRows.some((p) => p.pid === selectedPid)) {
      setSelectedPid(processRows[0].pid);
      setProcMessage(null);
      resetArm();
    }
  }, [processRows, selectedPid, resetArm]);

  const selectProcess = (p: ProcItem) => {
    resetArm();
    setSelectedPid(p.pid);
    setProcMessage(null);
  };

  const stepProcess = (delta: number) => {
    if (processRows.length === 0) return;
    const i = processRows.findIndex((p) => p.pid === selectedPid);
    const at = i < 0 ? 0 : Math.min(processRows.length - 1, Math.max(0, i + delta));
    selectProcess(processRows[at]);
  };

  const onProcListKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    stepProcess(e.key === 'ArrowDown' ? 1 : -1);
  };

  const inspectProcess = () => {
    if (!selectedProc) return;
    setProcMessage({
      kind: 'info',
      text: `${processDisplayName(selectedProc)}: ${selectedProc.cpuPct.toFixed(1)}% CPU · ${fmtBytes(selectedProc.mem)} memory · ${processState(selectedProc)} · user ${selectedProc.user || '-'}`,
    });
  };

  const endSelectedProcess = async () => {
    const p = selectedProc;
    if (!p || ending) return;
    const name = processDisplayName(p);
    if (armedPid !== p.pid) {
      resetArm();
      setArmedPid(p.pid);
      const prompt = `End ${name} (pid ${p.pid})? Click End Process again.`;
      setProcMessage({ kind: 'info', text: prompt });
      armTimer.current = window.setTimeout(() => {
        armTimer.current = null;
        setArmedPid(null);
        setProcMessage((prev) => (prev?.text === prompt ? null : prev));
      }, 4000);
      return;
    }
    resetArm();
    setEnding(true);
    setProcMessage({ kind: 'info', text: `Ending ${name} (pid ${p.pid})…` });
    try {
      await endProcess(p.pid);
      const idx = processRows.findIndex((r) => r.pid === p.pid);
      const fallback = processRows[idx + 1] ?? processRows[idx - 1] ?? null;
      const next = fallback ?? null;
      setEndedPids((prev) => {
        const n = new Set(prev);
        n.add(p.pid);
        return n;
      });
      if (next) {
        setSelectedPid(next.pid);
        setProcMessage({
          kind: 'info',
          text: `Ended ${name} (pid ${p.pid}). Selected: ${processDisplayName(next)} (pid ${next.pid})`,
        });
      } else {
        setSelectedPid(null);
        setProcMessage({ kind: 'info', text: `Ended ${name} (pid ${p.pid}).` });
      }
      monitorPoll.reload();
    } catch (e) {
      if (e instanceof Unauthorized) return;
      setProcMessage({
        kind: 'error',
        text: `Could not end ${name} (pid ${p.pid}): ${errText(e)}`,
      });
    } finally {
      setEnding(false);
    }
  };

  const runningCount = processRows.filter(processIsRunning).length;
  const procSum =
    processes?.available === false
      ? 'Unavailable'
      : processes
        ? `${processRows.length} ${processRows.length === 1 ? 'process' : 'processes'} · ${runningCount} running`
        : 'Loading…';
  const procReadout =
    procMessage?.text ??
    (selectedProc
      ? `Selected: ${processDisplayName(selectedProc)} (pid ${selectedProc.pid})`
      : processes?.available === false
        ? processes.error || 'Process data unavailable'
        : processRows.length === 0
          ? 'No processes'
          : 'Select a process');
  const procEmpty = !processes
    ? 'Loading processes…'
    : processes.available === false
      ? processes.error || 'Process data unavailable'
      : processRows.length === 0
        ? 'No processes.'
        : '';

  /* ---------- 存储卷 ---------- */
  const disks = useMemo(() => metrics?.disks ?? [], [metrics]);
  const diskSummary = useMemo(() => summarizeDisks(disks), [disks]);
  const [selectedMount, setSelectedMount] = useState<string | null>(null);
  const selectedDisk = useMemo(
    () => disks.find((d) => d.mount === selectedMount) ?? null,
    [disks, selectedMount]
  );
  useEffect(() => {
    if (disks.length === 0) {
      if (selectedMount !== null) setSelectedMount(null);
      return;
    }
    if (selectedMount === null || !disks.some((d) => d.mount === selectedMount)) {
      setSelectedMount(disks[0].mount);
    }
  }, [disks, selectedMount]);

  const stepDisk = (delta: number) => {
    if (disks.length === 0) return;
    const i = disks.findIndex((d) => d.mount === selectedMount);
    const at = i < 0 ? 0 : Math.min(disks.length - 1, Math.max(0, i + delta));
    setSelectedMount(disks[at].mount);
  };
  const onStoreListKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    stepDisk(e.key === 'ArrowDown' ? 1 : -1);
  };

  const mountWord = disks.length === 1 ? 'mount' : 'mounts';
  const storageSum = diskSummary
    ? `${disks.length} ${mountWord} · ${pct(diskSummary.usagePct)} used overall`
    : disks.length > 0
      ? `${disks.length} ${mountWord} · unreadable`
      : metrics
        ? 'No mounts configured'
        : 'Loading…';
  const storageReadout = selectedDisk
    ? `Selected: ${selectedDisk.mount} · ${selectedDisk.error ? selectedDisk.error : fmtUsedSlash(selectedDisk.used, selectedDisk.total)} · ${selectedDisk.error ? 'unreadable' : 'mounted'}`
    : metrics
      ? 'No volume selected'
      : 'Loading volumes…';

  /* ---------- Overview 派生数据 ---------- */
  const cpu = metrics?.cpu ?? null;
  const mem = metrics?.mem ?? null;
  const swap = metrics?.swap ?? null;
  const host = metrics?.host ?? null;
  const cores = cpu?.cores ?? [];
  const coreCount = cores.length || host?.cpuCount || 0;
  const temp = pickTemperature(metrics?.temps);
  const rangeDef = RANGE_BY_KEY[range];
  const historyPoints = useMemo(() => historyForRange(metrics, range), [metrics, range]);

  const cpuPct = cpu ? cpu.usage : 0;
  const memPct = mem ? mem.usagePct : 0;
  const cpuValue = cpu ? pct(cpu.usage) : '—';
  const memValue = mem ? pct(mem.usagePct) : '—';

  const memFigs = useMemo(() => {
    if (!mem) return [];
    const total = mem.total || 1;
    const rows: Array<{ key: string; label: string; frac: number; value: string }> = [
      {
        key: 'swap',
        label: 'Swap',
        frac: swap ? clamp01(swap.usagePct / 100) : 0,
        value: swap ? pct(swap.usagePct) : 'N/A',
      },
      { key: 'used', label: 'Used', frac: clamp01(mem.usagePct / 100), value: pct(mem.usagePct) },
      { key: 'free', label: 'Free', frac: clamp01(mem.free / total), value: pct((mem.free / total) * 100) },
    ];
    if (typeof mem.cached === 'number') {
      rows.push({
        key: 'cached',
        label: 'Cached',
        frac: clamp01(mem.cached / total),
        value: pct((mem.cached / total) * 100),
      });
    }
    return rows;
  }, [mem, swap]);

  const tiles: Array<{ label: string; value: string; detail: string }> = [
    {
      label: 'CPU',
      value: cpuValue,
      detail: cpu ? cpuDelta(coreCount, cpu.loadavg) : metrics ? `${coreCount} cores` : 'Loading…',
    },
    {
      label: 'Memory',
      value: memValue,
      detail: mem ? fmtUsedOfTotal(mem.used, mem.total) : metrics ? 'Unavailable' : 'Loading…',
    },
    {
      label: 'Swap',
      value: swap ? pct(swap.usagePct) : '—',
      detail: swap ? fmtUsedOfTotal(swap.used, swap.total) : metrics ? 'not configured' : 'Loading…',
    },
    {
      label: 'Disk',
      value: diskSummary ? pct(diskSummary.usagePct) : '—',
      detail: diskSummary
        ? fmtUsedOfTotal(diskSummary.used, diskSummary.total)
        : metrics
          ? 'no readable mounts'
          : 'Loading…',
    },
    {
      label: 'Temperature',
      value: temp ? `${Math.round(temp.temp)}°C` : '—',
      detail: temp ? temp.label : metrics ? 'unavailable' : 'Loading…',
    },
    {
      label: 'Uptime',
      value: host ? fmtUptimeShort(host.uptime) : '—',
      detail: host ? fmtSince(host.uptime, now) : '',
    },
  ];

  const nodeLabel = host?.hostname ? `watchdog-os · ${host.hostname}` : 'watchdog-os · connecting…';
  const cpuSub = cpu ? cpuSubtitle(coreCount, cpu.loadavg) : metrics ? `${coreCount} cores` : 'Loading…';
  const memSub = mem ? memSubtitle(mem) : metrics ? 'Unavailable' : 'Loading…';
  const statusErr = !!poll.error && !(poll.error instanceof Unauthorized);
  const statusLeft = statusErr
    ? `Update failed: ${errText(poll.error)}`
    : metrics
      ? fmtUpdated(now - (updatedAt || now))
      : 'Connecting…';
  const statusRight = host ? platformSummary(host) : '—';
  const figRowsStyle =
    cores.length > 4
      ? ({ gridTemplateRows: `repeat(${Math.ceil(cores.length / 2)}, 18px)` } as CSSProperties)
      : undefined;

  return (
    <ClassicyApp id={APP_ID} name={APP_NAME} icon={ICON} defaultWindow="monitor-main">
      {!mainSuppressed && (
      <ClassicyWindow
        id="monitor-main"
        title={APP_NAME}
        icon={ICON}
        appId={APP_ID}
        scrollable={false}
        resizable
        zoomable
        collapsable
        closable
        initialSize={[880, 620]}
        initialPosition={['center', 'center']}
        minimumSize={[620, 440]}
        appMenu={appMenu}
      >
        <div className="wd-mon-ui">
          {/* 工具条：范围分段按钮 + 节点标签（无 Night 开关：明暗由 Classicy 主题统一接管） */}
          <div className="wd-mon-bar">
            <div className="wd-mon-seg" role="group" aria-label="History range">
              {RANGE_DEFS.map((r) => (
                <button
                  key={r.key}
                  type="button"
                  className={`wd-mon-btn${range === r.key ? ' on' : ''}`}
                  aria-pressed={range === r.key}
                  onClick={() => setRange(r.key)}
                >
                  {r.label}
                </button>
              ))}
            </div>
            <span className="wd-mon-node" title={host?.hostname}>
              <img src={ICON} alt="" width={16} height={16} />
              {nodeLabel}
            </span>
            <span className="wd-mon-sp" />
          </div>

          <div className="wd-mon-app-tabs">
            <div className="wd-mon-tabbar" role="tablist" aria-label="System Monitor sections">
              {TABS.map((t) => (
                <button
                  key={t.key}
                  ref={(el) => {
                    tabRefs.current[t.key] = el;
                  }}
                  id={`wd-mon-tab-${t.key}`}
                  type="button"
                  role="tab"
                  aria-selected={tab === t.key}
                  aria-controls={`wd-mon-pane-${t.key}`}
                  tabIndex={tab === t.key ? 0 : -1}
                  className={`wd-mon-tab${tab === t.key ? ' active' : ''}`}
                  onClick={() => setTab(t.key)}
                  onKeyDown={(e) => onTabKeyDown(e, t.key)}
                >
                  {t.title}
                </button>
              ))}
            </div>

            {/* ---------- Overview ---------- */}
            <div
              className="wd-mon-tabpanel"
              id="wd-mon-pane-overview"
              role="tabpanel"
              aria-labelledby="wd-mon-tab-overview"
              hidden={tab !== 'overview'}
            >
              <div className="wd-mon-tiles" aria-label="Headline figures">
                {tiles.map((t) => (
                  <div className="wd-mon-tile" key={t.label}>
                    <div className="wd-mon-tl">{t.label}</div>
                    <div className="wd-mon-tv">{t.value}</div>
                    <div className="wd-mon-td" title={t.detail}>
                      {t.detail}
                    </div>
                  </div>
                ))}
              </div>

              <div className="wd-mon-sec">
                <div className="wd-mon-head">
                  <span className="wd-mon-t">Processor</span>
                  <span className="wd-mon-sub" title={cpuSub}>
                    {cpuSub}
                  </span>
                  <span className="wd-mon-big">{cpuValue}</span>
                </div>
                <div className="wd-mon-row">
                  <div className="wd-mon-art">
                    <div className="wd-mon-lcd wd-mon-lcd-big">
                      <PixelMeter
                        kind="big"
                        value={clamp01(cpuPct / 100)}
                        label={`Overall CPU load ${cpuValue}`}
                      />
                    </div>
                  </div>
                  <div
                    className={`wd-mon-figs${cores.length > 4 ? ' multi' : ''}`}
                    style={figRowsStyle}
                  >
                    {cores.map((v, i) => (
                      <div className="wd-mon-fig" key={i}>
                        <span className="wd-mon-k" title={`Core ${i}`}>
                          Core {i}
                        </span>
                        <span className="wd-mon-lcd wd-mon-meter">
                          <PixelMeter kind="meter" value={clamp01(v / 100)} label="" />
                        </span>
                        <span className="wd-mon-v">{pct(v)}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              <div className="wd-mon-sep" aria-hidden="true" />

              <div className="wd-mon-sec">
                <div className="wd-mon-head">
                  <span className="wd-mon-t">Memory</span>
                  <span className="wd-mon-sub" title={memSub}>
                    {memSub}
                  </span>
                  <span className="wd-mon-big">{memValue}</span>
                </div>
                <div className="wd-mon-row">
                  <div className="wd-mon-art">
                    <div className="wd-mon-lcd wd-mon-lcd-big">
                      <PixelMeter
                        kind="big"
                        value={clamp01(memPct / 100)}
                        label={`Memory used ${memValue}`}
                      />
                    </div>
                  </div>
                  <div className={`wd-mon-figs${memFigs.length > 4 ? ' multi' : ''}`}>
                    {memFigs.map((f) => (
                      <div className="wd-mon-fig" key={f.key}>
                        <span className="wd-mon-k">{f.label}</span>
                        <span className="wd-mon-lcd wd-mon-meter">
                          <PixelMeter kind="meter" value={f.frac} label="" />
                        </span>
                        <span className="wd-mon-v">{f.value}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              <div className="wd-mon-sep" aria-hidden="true" />

              <div className="wd-mon-sec">
                <div className="wd-mon-head">
                  <span className="wd-mon-t">CPU load</span>
                  <span className="wd-mon-sub">{rangeDef.histSub}</span>
                  <span className="wd-mon-big">{cpuValue}</span>
                </div>
                <div className="wd-mon-lcd wd-mon-lcd-hist">
                  <HistoryCanvas
                    points={historyPoints}
                    range={range}
                    bucketMs={range === '1h' && (metrics?.history1h?.length ?? 0) > 0 ? 120_000 : 0}
                    label={`CPU load history — ${rangeDef.label}`}
                  />
                </div>
                <div className="wd-mon-axis">
                  <span>{rangeDef.axis[0]}</span>
                  <span>{rangeDef.axis[1]}</span>
                  <span>{rangeDef.axis[2]}</span>
                </div>
              </div>
            </div>

            {/* ---------- Processes ---------- */}
            <div
              className="wd-mon-tabpanel"
              id="wd-mon-pane-processes"
              role="tabpanel"
              aria-labelledby="wd-mon-tab-processes"
              hidden={tab !== 'processes'}
            >
              <div className="wd-mon-strip">
                <span className="wd-mon-st">Processes</span>
                <span className="wd-mon-sum">{procSum}</span>
              </div>
              <div
                className="wd-mon-listbox wd-mon-proc-list"
                tabIndex={0}
                aria-label="Processes"
                onKeyDown={onProcListKeyDown}
              >
                <table className="wd-mon-tbl">
                  <thead>
                    <tr>
                      <th>Name</th>
                      <th className="num">PID</th>
                      <th>User</th>
                      <th className="num">CPU</th>
                      <th className="num">Memory</th>
                      <th>State</th>
                    </tr>
                  </thead>
                  <tbody>
                    {procEmpty ? (
                      <tr>
                        <td colSpan={6} className="wd-mon-empty-cell">
                          {procEmpty}
                        </td>
                      </tr>
                    ) : (
                      processRows.map((p) => (
                        <tr
                          key={p.pid}
                          className={p.pid === selectedPid ? 'sel' : undefined}
                          onClick={() => selectProcess(p)}
                        >
                          <td title={p.cmd || processDisplayName(p)}>{processDisplayName(p)}</td>
                          <td className="num">{p.pid}</td>
                          <td>{p.user || '—'}</td>
                          <td className="num">{p.cpuPct.toFixed(1)}%</td>
                          <td className="num">{fmtBytes(p.mem)}</td>
                          <td>{processState(p)}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
              <div className="wd-mon-proc-actions">
                <span
                  className={`wd-mon-readout${procMessage?.kind === 'error' ? ' err' : ''}`}
                  title={procReadout}
                >
                  {procReadout}
                </span>
                <span className="wd-mon-sp" />
                <button
                  className="wd-mon-btn"
                  type="button"
                  disabled={!selectedProc || ending}
                  onClick={inspectProcess}
                >
                  Inspect
                </button>
                <button
                  className={`wd-mon-btn${armedPid != null && armedPid === selectedProc?.pid ? ' armed' : ''}`}
                  type="button"
                  disabled={!selectedProc || ending}
                  onClick={() => void endSelectedProcess()}
                >
                  {ending
                    ? 'Ending…'
                    : armedPid != null && armedPid === selectedProc?.pid
                      ? 'Click Again'
                      : 'End Process…'}
                </button>
              </div>
            </div>

            {/* ---------- Storage ---------- */}
            <div
              className="wd-mon-tabpanel"
              id="wd-mon-pane-storage"
              role="tabpanel"
              aria-labelledby="wd-mon-tab-storage"
              hidden={tab !== 'storage'}
            >
              <div className="wd-mon-strip">
                <span className="wd-mon-st">Volumes</span>
                <span className="wd-mon-sum">{storageSum}</span>
              </div>
              <div
                className="wd-mon-listbox wd-mon-store-list"
                tabIndex={0}
                aria-label="Volumes"
                onKeyDown={onStoreListKeyDown}
              >
                <table className="wd-mon-tbl">
                  <thead>
                    <tr>
                      <th>Mount</th>
                      <th>Device</th>
                      <th>Filesystem</th>
                      <th>Used</th>
                      <th className="num">Size</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {disks.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="wd-mon-empty-cell">
                          {metrics ? 'No mounts configured.' : 'Loading volumes…'}
                        </td>
                      </tr>
                    ) : (
                      disks.map((d) => (
                        <tr
                          key={d.mount}
                          className={d.mount === selectedMount ? 'sel' : undefined}
                          title={d.error ? `${d.mount}: ${d.error}` : undefined}
                          onClick={() => setSelectedMount(d.mount)}
                        >
                          <td>{d.mount}</td>
                          <td>{d.device || '—'}</td>
                          <td>{d.fsType || '—'}</td>
                          <td>
                            <span className="wd-mon-lcd wd-mon-meter wd-mon-cellm">
                              <PixelMeter
                                kind="meter"
                                value={d.error ? 0 : clamp01(d.usagePct / 100)}
                                label=""
                              />
                            </span>
                          </td>
                          <td className="num">{d.error ? '—' : fmtUsedSlash(d.used, d.total)}</td>
                          <td>{d.error ? 'unreadable' : 'mounted'}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
              <div className="wd-mon-proc-actions">
                <span className="wd-mon-readout" title={storageReadout}>
                  {storageReadout}
                </span>
              </div>
            </div>
          </div>

          {/* 状态栏：live dot + 更新时间 + 平台摘要（右侧留 22px 给 grow box） */}
          <div className="wd-mon-statusbar" role="status">
            <span className="wd-mon-live-dot" aria-hidden="true" />
            <span className={statusErr ? 'wd-mon-status-err' : undefined}>{statusLeft}</span>
            <span className="wd-mon-sp" />
            <span title={statusRight}>{statusRight}</span>
          </div>
        </div>
      </ClassicyWindow>
      )}
      {miniOpen && (
        <MiniMonitorWindow data={miniData} onClose={closeMini} onOpenFull={openFullWindow} />
      )}
      {settingsOpen && (
        <MonitorSettingsWindow onClose={closeSettings} onLogout={onLogout} />
      )}
      {aboutWindow}
    </ClassicyApp>
  );
}
