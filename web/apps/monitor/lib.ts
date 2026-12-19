import { useSyncExternalStore } from 'react';
import type { DiskItem, HostInfo, Metrics, ProcItem, TempItem } from '../../api';
import { fmtBytes } from '../../utils/format';
// ⚠️ 必须带 ?no-inline：classicy 把图标地址写进 CSS 的 --classicy-icon-mask，
// Vite 内联的 data URI 含单引号会让 CSS 无引号 url() 非法、遮罩静默失效（见 docs/icon-pipeline.md §6.2）。
import activityIcon from '../../assets/icons/activity.svg?no-inline';

export const APP_ID = 'srv-monitor.app';
export const APP_NAME = 'System Monitor';
/** Mini Monitor 次窗口 id（与 monitor-main 同属 srv-monitor.app） */
export const MINI_WIN_ID = 'srv-monitor-mini';
/** 应用图标：demo/platinum-ui 的 activity 像素显示器（32x32 像素画，窗口/桌面/工具条共用） */
export const ICON = activityIcon;

export type RangeKey = 'live' | '5m' | '1h';
export type TabKey = 'overview' | 'processes' | 'storage';

export const TABS: { key: TabKey; title: string }[] = [
  { key: 'overview', title: 'Overview' },
  { key: 'processes', title: 'Processes' },
  { key: 'storage', title: 'Storage' },
];

export interface RangeDef {
  key: RangeKey;
  label: string;
  windowMs: number;
  histSub: string;
  axis: [string, string, string];
}

/** Live / 5 Min / 1 Hour 三个历史范围：文案与轴标签对齐 demo/platinum-ui/monitor.html */
export const RANGE_DEFS: RangeDef[] = [
  {
    key: 'live',
    label: 'Live',
    windowMs: 60_000,
    histSub: 'last 60 seconds · newest at the right',
    axis: ['60 s ago', '30 s', 'now'],
  },
  {
    key: '5m',
    label: '5 Min',
    windowMs: 5 * 60_000,
    histSub: 'last 5 minutes · 10 s a column',
    axis: ['5 min ago', '2.5 min', 'now'],
  },
  {
    key: '1h',
    label: '1 Hour',
    windowMs: 60 * 60_000,
    histSub: 'last hour · 2 min a column',
    axis: ['1 hour ago', '30 min', 'now'],
  },
];

export const RANGE_BY_KEY: Record<RangeKey, RangeDef> = {
  live: RANGE_DEFS[0],
  '5m': RANGE_DEFS[1],
  '1h': RANGE_DEFS[2],
};

/* ---------- 画布仪表调色板（platinum.md「Pixels at every scale / Apps」）----------
 * LCD 与仪表 ramp 是「画面」，不是主题铬：和 demo monitor.js 一样保持白天的固定色
 * （Active Monitor 的 LCD #16162e、2px 段、60% 琥珀 / 85% 红、热力 ramp 紫→红）。
 * 这些常量只给 canvas 使用；CSS 里的文字、边框、底色一律走 Classicy 主题 token。 */
export const LCD_BG = '#16162e';
export const LCD_UNLIT = '#2a2a52';
export const VU_GREEN = '#33cc66';
export const VU_AMBER = '#ffcc33';
export const VU_RED = '#ff4433';
export const HEAT_RAMP = [
  '#3d3dad',
  '#3366dd',
  '#2a9fd6',
  '#33cc99',
  '#66cc33',
  '#ffcc33',
  '#ff8833',
  '#ff4433',
] as const;

export function clamp01(v: number): number {
  return Math.min(1, Math.max(0, Number.isFinite(v) ? v : 0));
}

/** 电平表分段颜色：按该段所在位置（不是当前值）取色，低压段绿、60% 后琥珀、85% 后红 */
export function vuColor(frac: number): string {
  return frac < 0.6 ? VU_GREEN : frac < 0.85 ? VU_AMBER : VU_RED;
}

/** 历史柱颜色：idle 紫 → 蓝 → 绿 → 红 的 8 档热力 ramp */
export function heatColor(frac: number): string {
  const i = Math.min(HEAT_RAMP.length - 1, Math.floor(clamp01(frac) * HEAT_RAMP.length));
  return HEAT_RAMP[Math.max(0, i)];
}

/** 百分比展示：与 demo 相同四舍五入到整数（输入为 0~100） */
export function pct(v: number): string {
  if (!Number.isFinite(v)) return '—';
  return `${Math.round(Math.min(100, Math.max(0, v)))}%`;
}

/** 把 used/total 折算到同一个自适应单位：返回 [usedText, totalText, unit] */
function pairParts(used: number, total: number): [string, string, string] | null {
  if (!Number.isFinite(total) || total <= 0) return null;
  const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
  let unit = 0;
  let t = total;
  // 用 > 1024：1024 MB 仍显示为 1024 MB（demo 的 /boot 310 / 1024 MB），不压成 1 GB
  while (t > 1024 && unit < units.length - 1) {
    t /= 1024;
    unit++;
  }
  const u = Math.max(0, Number.isFinite(used) ? used : 0) / 1024 ** unit;
  const fmt = (n: number) => (n >= 100 ? Math.round(n).toString() : (Math.round(n * 10) / 10).toString());
  return [fmt(u), fmt(t), units[unit]];
}

/** 标题磁贴 / 内存副标题："11.1 of 16 GB"（demo 句式） */
export function fmtUsedOfTotal(used: number, total: number): string {
  const p = pairParts(used, total);
  return p ? `${p[0]} of ${p[1]} ${p[2]}` : '—';
}

/** 存储表 Size 列："432 / 800 GB"（demo 句式） */
export function fmtUsedSlash(used: number, total: number): string {
  const p = pairParts(used, total);
  return p ? `${p[0]} / ${p[1]} ${p[2]}` : '—';
}

/** 运行时长简称："12d 4h" / "4h 12m" / "12m" */
export function fmtUptimeShort(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '—';
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}

/** 开机日期："since Dec 18" */
export function fmtSince(sec: number, now = Date.now()): string {
  if (!Number.isFinite(sec) || sec < 0) return '';
  const boot = new Date(now - sec * 1000);
  return `since ${boot.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`;
}

/** 状态栏右侧平台摘要："Linux 6.8 · 4 cores" / "Windows 10.0.26100 · 16 cores" */
export function platformSummary(host: HostInfo): string {
  const name =
    host.platform === 'win32'
      ? 'Windows'
      : host.platform === 'linux'
        ? 'Linux'
        : host.platform === 'darwin'
          ? 'macOS'
          : host.platform || 'Unknown';
  const release = (host.release || '').trim().split(/\s+/)[0];
  const cores = Number.isFinite(host.cpuCount)
    ? `${host.cpuCount} ${host.cpuCount === 1 ? 'core' : 'cores'}`
    : '';
  return [name + (release ? ` ${release}` : ''), cores].filter(Boolean).join(' · ');
}

/** CPU 副标题：Linux 带 load average，Windows（loadavg 为 null）只显示核数 */
export function cpuSubtitle(cores: number, loadavg: number[] | null): string {
  const coreText = `${cores} ${cores === 1 ? 'core' : 'cores'}`;
  if (!loadavg || loadavg.length === 0) return coreText;
  return `${coreText} · load average ${loadavg.slice(0, 3).map((v) => v.toFixed(2)).join(' ')}`;
}

/** 磁贴副标题：与 demo "4 cores · load 0.42" 对齐；无 loadavg 时只留核数 */
export function cpuDelta(cores: number, loadavg: number[] | null): string {
  const coreText = `${cores} ${cores === 1 ? 'core' : 'cores'}`;
  if (!loadavg || loadavg.length === 0) return coreText;
  return `${coreText} · load ${loadavg[0].toFixed(2)}`;
}

/** 内存副标题："11.1 of 16 GB used · 1.2 GB cached"；Windows 无 cached 时省略后半段 */
export function memSubtitle(mem: NonNullable<Metrics['mem']>): string {
  let s = `${fmtUsedOfTotal(mem.used, mem.total)} used`;
  if (typeof mem.cached === 'number' && mem.cached > 0) s += ` · ${fmtBytes(mem.cached)} cached`;
  return s;
}

/** 磁贴温度：优先 package / cpu 探针，其次第一个可用探针；Windows 多数环境拿不到则为 null */
export function pickTemperature(temps: TempItem[] | null | undefined): TempItem | null {
  if (!temps || temps.length === 0) return null;
  return temps.find((t) => /package|tctl|tdie|cpu/i.test(t.label)) ?? temps[0];
}

export interface DiskSummary {
  total: number;
  used: number;
  usagePct: number;
  count: number;
}

/** 所有可读挂载点合计（供 Disk 磁贴与 Storage 汇总）；全部不可读返回 null */
export function summarizeDisks(disks: DiskItem[] | null | undefined): DiskSummary | null {
  if (!disks) return null;
  let total = 0;
  let used = 0;
  let count = 0;
  for (const d of disks) {
    if (d.error || !(d.total > 0)) continue;
    total += d.total;
    used += d.used;
    count++;
  }
  if (count === 0) return null;
  return { total, used, usagePct: total > 0 ? (used / total) * 100 : 0, count };
}

/** 进程展示名：后端 name 优先，缺失时从 cmd 首段取 basename（兼容 Windows / POSIX 分隔符） */
export function processDisplayName(p: ProcItem): string {
  if (p.name && p.name.trim()) return p.name.trim();
  const first = (p.cmd || '').trim().split(/\s+/)[0]?.replace(/^["']|["']$/g, '') || '';
  const base = first.split(/[\\/]/).pop() || first;
  return base.replace(/:+$/, '') || `pid ${p.pid}`;
}

/** 进程状态（后端统一小写词；旧数据缺字段时显示 unknown） */
export function processState(p: ProcItem): string {
  return (p.state || 'unknown').trim() || 'unknown';
}

export function processIsRunning(p: ProcItem): boolean {
  return p.state === 'running' || p.state === 'not responding';
}

export interface HistoryPoint {
  t: number;
  cpu: number;
}

/**
 * 取当前范围的历史点：
 *  - live / 5m 从服务端最近 5 分钟原始 history 中按最新样本时间裁剪；
 *  - 1h 优先用服务端 30 个 2 分钟桶 history1h，缺失时退化为裁剪原始 history。
 */
export function historyForRange(m: Metrics | null, range: RangeKey): HistoryPoint[] {
  if (!m) return [];
  const def = RANGE_BY_KEY[range];
  const buckets = m.history1h;
  if (range === '1h' && buckets && buckets.length > 0) {
    return buckets.map((p) => ({ t: p.t, cpu: p.cpu }));
  }
  const raw = m.history || [];
  if (raw.length === 0) return [];
  const latest = raw[raw.length - 1].t;
  return raw.filter((p) => p.t >= latest - def.windowMs).map((p) => ({ t: p.t, cpu: p.cpu }));
}

/** 状态栏左侧的更新时间（真实轮询间隔，不是 demo 的静态文案） */
export function fmtUpdated(ageMs: number): string {
  const s = Math.max(0, Math.floor(ageMs / 1000));
  if (s < 5) return 'Updated just now';
  if (s < 60) return `Updated ${s} s ago`;
  const m = Math.floor(s / 60);
  return `Updated ${m} min ago`;
}

/** 错误消息提取 */
export function errText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/* ---------- Mini Monitor 打开请求（底部面板 → 宿主 App 的轻量桥接）----------
 * Control Strip 的 content 是独立组件，拿不到 MonitorApp 的 state；
 * 用模块级 useSyncExternalStore store 传「打开次数」而非 DOM 全局事件，
 * 与 sharedPoll / favoritesStore 同一模式。subscribe/getSnapshot 引用稳定。 */
let miniOpenRequests = 0;
const miniOpenListeners = new Set<() => void>();

/** 底部面板点击时调用：请求打开（或前置）mini 次窗口 */
export function requestOpenMiniMonitor(): void {
  miniOpenRequests++;
  for (const fn of miniOpenListeners) fn();
}

const subscribeMiniOpen = (onStoreChange: () => void) => {
  miniOpenListeners.add(onStoreChange);
  return () => {
    miniOpenListeners.delete(onStoreChange);
  };
};
const getMiniOpenSnapshot = () => miniOpenRequests;

/** 订阅打开请求计数（0 = 尚无请求） */
export function useMiniMonitorRequest(): number {
  return useSyncExternalStore(subscribeMiniOpen, getMiniOpenSnapshot, getMiniOpenSnapshot);
}
