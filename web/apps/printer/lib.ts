import type { PrinterJob, PrinterJobAction } from '../../api';
// ⚠️ 必须带 ?no-inline：classicy 把图标地址写进 CSS 的 --classicy-icon-mask，
// Vite 内联的 data URI 含单引号会让 CSS 无引号 url() 非法、遮罩静默失效（见 docs/icon-pipeline.md §6.2）。
import printerIcon from '../../assets/icons/printer.svg?no-inline';

export const APP_ID = 'srv-printer.app';
export const APP_NAME = 'Printer';
/** 应用图标：自绘 Platinum 像素画（米色机身 + 出纸口 + 纸张），见 web/assets/icons/printer.svg */
export const ICON = printerIcon;

/** 链路状态（link.state）：unknown 表示探测手段不可用，不是「没插」 */
export const LINK_STATE_TEXT: Record<string, string> = {
  connected: 'Connected',
  disconnected: 'Disconnected',
  unknown: 'Unknown',
};

/** 打印能力（ready.state）：与链路层解耦，暂停/缺纸/离线各自独立 */
export const READY_STATE_TEXT: Record<string, string> = {
  ready: 'Ready',
  offline: 'Offline',
  paused: 'Paused',
  error: 'Needs Attention',
  unknown: 'Unknown',
};

export const JOB_STATE_TEXT: Record<string, string> = {
  pending: 'Queued',
  'pending-held': 'Held',
  processing: 'Printing',
  'processing-stopped': 'Stopped',
  canceled: 'Canceled',
  aborted: 'Aborted',
  completed: 'Completed',
};

export const JOB_ACTION_OK_TEXT: Record<PrinterJobAction, string> = {
  hold: 'Job Held',
  resume: 'Job Resumed',
  cancel: 'Job Canceled',
  delete: 'Job Deleted',
};

/** 一条操作反馈：按目标 key 就地展示在对应打印机行 / 任务行 */
export interface ActionFeedback {
  key: string;
  ok: boolean;
  text: string;
}

/** 测试页操作结果（按打印机名关联，成功/失败都就地展示在对应行） */
export interface TestPageResult {
  printer: string;
  ok: boolean;
  text: string;
}

export const jobKey = (j: PrinterJob) => `job:${j.printer}-${j.id}`;
export const rowId = (j: PrinterJob) => `${j.printer}-${j.id}`;
export const resumeKey = (name: string) => `resume:${name}`;

/** 测试页任务标题前缀（与服务端 printTestPage 的 lp -t 标题一致）。只在 Queue 隐藏，History 保留归档。 */
const TEST_PAGE_PREFIX = 'watchdog-os Test Page';
export const isTestPageJob = (j: PrinterJob) => j.name.startsWith(TEST_PAGE_PREFIX);

export function fmtTime(ms: number | null): string {
  if (!ms) return '—';
  return new Date(ms).toLocaleString('en-US');
}

export function fmtClock(ms: number): string {
  return new Date(ms).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
}

export function fmtAgo(ms: number): string {
  if (!ms) return '—';
  const min = Math.floor((Date.now() - ms) / 60000);
  if (min < 1) return 'Just Now';
  if (min < 60) return `${min} Min Ago`;
  const h = Math.floor(min / 60);
  return h < 24 ? `${h} Hr Ago` : `${Math.floor(h / 24)} D Ago`;
}
