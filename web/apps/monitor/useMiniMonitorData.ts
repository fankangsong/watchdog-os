import { useMemo } from 'react';
import { useAppOpen } from '../../common/hooks/useAppOpen';
import { monitorPoll } from '../../common/polls';
import { useSharedPoll } from '../../common/sharedPoll';
import { Unauthorized } from '../../api';
import {
  APP_ID,
  historyForRange,
  platformSummary,
  summarizeDisks,
  type HistoryPoint,
} from './lib';

/**
 * Mini Monitor 的展示数据契约。
 *
 * 这一层刻意把「UI 长什么样」和「数据从哪来」分开：
 * - 阶段 A（静态 UI 验收）：返回 demo 模拟值与合成波形（已验收，本文件函数体已替换为阶段 B）；
 * - 阶段 B（功能接线）：订阅共享轮询 monitorPoll（/api/metrics，5s 一轮），组装真实 metrics。
 *
 * UI 组件（MiniMonitorWindow / ControlStripMonitorPanel）与本接口在两阶段保持一致。
 * 401 由 api.ts 的 unauthorized() 统一收口（endSession），宿主 MonitorApp 亦有 onLogout 兜底，
 * 本 hook 不重复触发收口；非鉴权错误只在状态栏体现。
 */
export interface MiniMonitorViewData {
  /** CPU 占用百分比（0~100） */
  cpuPct: number;
  /** 内存占用百分比（0~100） */
  memPct: number;
  /** 磁盘占用百分比（0~100）；null 表示无可读挂载点，界面显示「—」且不点亮仪表 */
  diskPct: number | null;
  /** CPU 核心数 */
  coreCount: number;
  /** 状态栏左侧平台摘要，如 'Linux 6.8 · 4 cores' */
  platformText: string;
  /** 最近 60 秒 CPU 采样（最右为最新），供 14px 历史图使用 */
  history: HistoryPoint[];
  /** 状态栏右侧文案，如 'live' */
  statusRight: string;
}

/** 未拿到数据时返回稳定占位：仪表不点亮、历史图留 LCD 底色，不伪造波形 */
const PLACEHOLDER: MiniMonitorViewData = {
  cpuPct: 0,
  memPct: 0,
  diskPct: null,
  coreCount: 0,
  platformText: 'Connecting…',
  history: [],
  statusRight: '',
};

const finitePct = (v: number): number => (Number.isFinite(v) ? Math.min(100, Math.max(0, v)) : 0);

/**
 * 阶段 B：复用宿主同一路轮询，不新建第二路请求。
 * enabled 缺省为 app 启动状态；Control Strip 面板 / 托盘标签是常驻桌面控件，
 * 传 true 让其即使 Monitor app 未打开也显示实时数据（共享轮询支持多订阅者）。
 */
export function useMiniMonitorData(enabled?: boolean): MiniMonitorViewData {
  const open = useAppOpen(APP_ID);
  const poll = useSharedPoll(monitorPoll, enabled ?? open);
  const metrics = poll.data?.metrics ?? null;
  const error = poll.error;

  return useMemo(() => {
    // 401 由会话层统一收口，这里只避免把错误态显示成「live」
    const statusRight = error && !(error instanceof Unauthorized) ? 'Update failed' : error ? '' : 'live';
    if (!metrics) return { ...PLACEHOLDER, statusRight };

    const host = metrics.host;
    const cores = Number.isFinite(host?.cpuCount)
      ? host.cpuCount
      : Array.isArray(metrics.cpu?.cores)
        ? metrics.cpu.cores.length
        : 0;
    return {
      cpuPct: finitePct(metrics.cpu?.usage ?? 0),
      memPct: finitePct(metrics.mem?.usagePct ?? 0),
      diskPct: summarizeDisks(metrics.disks)?.usagePct ?? null,
      coreCount: cores,
      platformText: host ? platformSummary(host) : 'Connecting…',
      history: historyForRange(metrics, 'live'),
      statusRight,
    };
  }, [metrics, error]);
}
