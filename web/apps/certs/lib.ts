import type { CertDomainSnapshot, CertHistoryEntry } from '../../api';
// ⚠️ 必须带 ?no-inline：classicy 把图标地址写进 CSS 的 --classicy-icon-mask，
// Vite 内联的 data URI 含单引号会让 CSS 无引号 url() 非法、遮罩静默失效（见 docs/icon-pipeline.md §6.2）。
import certificatesIcon from '../../assets/icons/certificates.svg?no-inline';

export const APP_ID = 'srv-certs.app';
export const APP_NAME = 'Certificates';
/** 应用图标：自绘 Platinum 像素画（证书纸面 + 红色缎带印章），见 web/assets/icons/certificates.svg */
export const ICON = certificatesIcon;

/** Help 次窗 id（条件渲染，桌面唯一） */
export const HELP_WIN_ID = 'certs-help';

/** 域名状态 → 展示文案（英文 Title Case） */
export const STATUS_TEXT: Record<CertDomainSnapshot['status'], string> = {
  ok: 'Valid',
  warn: 'Expiring Soon',
  critical: 'Critical',
  expired: 'Expired',
  stale: 'Out Of Sync',
  error: 'Unreachable',
};

/** 域名状态 → CSS 修饰类（pt-cert-* 内部约定：ok / warn / bad） */
export const STATUS_CLASS: Record<CertDomainSnapshot['status'], 'ok' | 'warn' | 'bad'> = {
  ok: 'ok',
  warn: 'warn',
  critical: 'bad',
  expired: 'bad',
  stale: 'warn',
  error: 'bad',
};

/** 历史条目来源 → 时间线标签 */
export const SOURCE_LABEL: Record<CertHistoryEntry['source'], string> = {
  renew: 'Renew',
  npm: 'NPM',
  dsm: 'DSM',
};

const DATE_FMT = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
const DATETIME_FMT = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});
const TIME_FMT = new Intl.DateTimeFormat('en-US', { hour: '2-digit', minute: '2-digit', hour12: false });

/** 2027-02-18 */
export function fmtDate(ms: number | null | undefined): string {
  return ms ? DATE_FMT.format(new Date(ms)) : '—';
}

/** 2027-02-18 04:20 */
export function fmtDateTime(ms: number | null | undefined): string {
  return ms ? DATETIME_FMT.format(new Date(ms)) : '—';
}

/** 04:20 */
export function fmtTime(ms: number | null | undefined): string {
  return ms ? TIME_FMT.format(new Date(ms)) : '—';
}

/** 剩余天数读数：正数「58 Days」、当天「0 Days」、过期「Expired」 */
export function fmtDays(days: number | null | undefined): string {
  if (days == null) return '—';
  if (days < 0) return `Expired ${-days} Days Ago`;
  if (days === 0) return 'Expires Today';
  return `${days} Day${days === 1 ? '' : 's'}`;
}

/** 2027-02-18（YYYY-MM-DD，本地时区） */
export function fmtYmd(ms: number): string {
  const d = new Date(ms);
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${mm}-${dd}`;
}

/** 本地今天中午的时间戳（作为日期偏移基准，避免夏令时切换导致跨日偏差） */
export function todayBaseMs(): number {
  const d = new Date();
  d.setHours(12, 0, 0, 0);
  return d.getTime();
}

/** 基准日 + days 天的日期（YYYY-MM-DD） */
export function fmtYmdOffset(baseMs: number, days: number): string {
  const d = new Date(baseMs);
  d.setDate(d.getDate() + days);
  return fmtYmd(d.getTime());
}

/** 倒计时条颜色档（与阈值对齐：绿 > warn、琥珀 [critical, warn)、红 < critical） */
export function runwayClass(days: number | null | undefined, warnDays: number, criticalDays: number): 'ok' | 'warn' | 'bad' {
  if (days == null || days <= 0 || days < criticalDays) return 'bad';
  if (days < warnDays) return 'warn';
  return 'ok';
}
