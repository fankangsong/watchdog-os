/**
 * 监控指标与 SSL 证书告警规则引擎。
 *
 * 三原则：
 *  1. 首次有效采样只建基线，不发通知（避免服务启动/开启开关瞬间轰炸历史状态）；
 *  2. 连续 consecutiveSamples 次新采样超阈值才进入异常并发告警，冷却期内不重复；
 *     告警级别从 warning 升级为 critical 允许立即补发一条；
 *  3. 回落到阈值 - 5%（滞回）以下或证书回到 ok 时发 success 恢复通知（需 recovery 开启且此前确实发过告警）。
 *
 * 核心 NotificationRuleEngine.evaluate 为同步纯计算（只更新引擎内部状态、返回待发送通知），
 * 不碰文件系统；外部定时器读取现成的 metrics state 与 certSnapshot()（绝不重复跑采集），再串行落盘。
 */
'use strict';

import type { NotificationsConfig } from '../config';
import { cfg } from '../config';
import { state } from '../api/metrics';
import { certSnapshot } from '../api/certs';
import { createNotification, getNotificationPolicy, type CreateNotificationInput } from './notificationStore';

export interface MonitorRuleDisk {
  mount: string;
  usagePct: number;
  error?: string;
}

export interface MonitorRuleSnapshot {
  /** CPU 占用率百分比；未知/未就绪为 null */
  cpuUsage: number | null;
  /** 内存占用率百分比；未就绪为 null */
  memUsagePct: number | null;
  disks: MonitorRuleDisk[];
  /** 核心采集时间戳（ms）；为 null 或 0 表示尚未采集 */
  collectedAt: number | null;
}

export type CertRuleStatus = 'ok' | 'warn' | 'critical' | 'expired' | 'stale' | 'error' | string;

export interface CertRuleDomain {
  domain: string;
  probePort?: number;
  status: CertRuleStatus;
  daysRemaining?: number | null;
  error?: string;
}

export interface CertRuleSnapshot {
  available: boolean;
  collectedAt: number;
  domains: CertRuleDomain[];
}

interface MonitorKeyState {
  consecutive: number;
  /** 当前是否处于超阈值异常态（含冷却抑制未发首条的态） */
  active: boolean;
  /** 此前是否真正发出过异常告警（只有 true 才发恢复通知） */
  alerted: boolean;
  activeLevel: 'warning' | 'critical' | null;
  lastAlertAt: number;
}

interface CertDomainState {
  status: string;
  alertLevel: 'warning' | 'critical' | null;
  alerted: boolean;
  lastAlertAt: number;
}

const RULES_INTERVAL_MS = 10_000;
/** 磁盘列表独立 10s 刷新一次：距上次磁盘计数 ≥8s 才计为新样本 */
const DISK_SAMPLE_MIN_GAP_MS = 8_000;
/** 恢复滞回：低于阈值 5 个百分点 */
const HYSTERESIS_DROP_PCT = 5;

const MONITOR_LABELS = {
  cpu: { title: 'CPU Usage High', recovered: 'CPU Usage Recovered', name: 'CPU usage' },
  mem: { title: 'Memory Usage High', recovered: 'Memory Usage Recovered', name: 'Memory usage' },
  disk: { title: 'Disk Usage High', recovered: 'Disk Usage Recovered', name: 'Disk usage' },
} as const;

function metricLevel(value: number, threshold: number): 'warning' | 'critical' {
  return value >= Math.max(95, threshold + HYSTERESIS_DROP_PCT) ? 'critical' : 'warning';
}

function certLevel(status: string): 'warning' | 'critical' {
  return status === 'critical' || status === 'expired' ? 'critical' : 'warning';
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

export class NotificationRuleEngine {
  private monitorBaselined = false;
  private lastMonitorCollectedAt: number | null = null;
  private lastDiskSampleAt = 0;
  private monitorKeys = new Map<string, MonitorKeyState>();

  private certBaselined = false;
  private lastCertCollectedAt = 0;
  private certDomains = new Map<string, CertDomainState>();

  /** 清空监控规则状态（关闭来源/全局通知时调用，重开重新建基线） */
  resetMonitor(): void {
    this.monitorBaselined = false;
    this.lastMonitorCollectedAt = null;
    this.lastDiskSampleAt = 0;
    this.monitorKeys.clear();
  }

  /** 清空证书规则状态 */
  resetCerts(): void {
    this.certBaselined = false;
    this.lastCertCollectedAt = 0;
    this.certDomains.clear();
  }

  resetAll(): void {
    this.resetMonitor();
    this.resetCerts();
  }

  private getMonitorKeyState(key: string): MonitorKeyState {
    let st = this.monitorKeys.get(key);
    if (!st) {
      st = { consecutive: 0, active: false, alerted: false, activeLevel: null, lastAlertAt: 0 };
      this.monitorKeys.set(key, st);
    }
    return st;
  }

  private evalMonitorEntry(
    out: CreateNotificationInput[],
    entry: {
      key: string;
      value: number | null | undefined;
      skip: boolean;
      threshold: number;
      cooldownMs: number;
      consecutiveRequired: number;
      recoveryEnabled: boolean;
      now: number;
      labels: { title: string; recovered: string; name: string };
      dedupeKey: string;
    }
  ): void {
    const { value, threshold, cooldownMs, consecutiveRequired, recoveryEnabled, now, labels, dedupeKey } = entry;
    if (entry.skip || value === null || value === undefined || !Number.isFinite(value)) return;
    const st = this.getMonitorKeyState(entry.key);
    const over = value >= threshold;
    const level = metricLevel(value, threshold);
    const action = { kind: 'open-app', appId: 'srv-monitor.app' } as const;

    if (!st.active) {
      st.consecutive = over ? st.consecutive + 1 : 0;
      if (!over || st.consecutive < Math.max(1, consecutiveRequired)) return;
      // 达到连续阈值：若不在冷却期内则发送；冷却期内进入 active 但不发首条（也不误发后续恢复）
      const inCooldown = st.lastAlertAt > 0 && now - st.lastAlertAt < cooldownMs;
      st.active = true;
      st.activeLevel = level;
      if (!inCooldown) {
        st.lastAlertAt = now;
        st.alerted = true;
        out.push({
          source: 'monitor',
          level,
          title: labels.title,
          body: `${labels.name} is ${round1(value)}% (threshold ${threshold}%, ${st.consecutive} consecutive samples).`,
          dedupeKey,
          action,
        });
      }
      return;
    }

    // 已处于异常态：先判滞回恢复
    if (value < threshold - HYSTERESIS_DROP_PCT) {
      const shouldNotifyRecovery = st.alerted && recoveryEnabled;
      st.active = false;
      st.consecutive = 0;
      st.activeLevel = null;
      st.alerted = false;
      if (shouldNotifyRecovery) {
        out.push({
          source: 'monitor',
          level: 'success',
          title: labels.recovered,
          body: `${labels.name} dropped back to ${round1(value)}% (below ${threshold - HYSTERESIS_DROP_PCT}%).`,
          dedupeKey: `${dedupeKey}:recovered`,
          action,
        });
      }
      return;
    }

    // 持续异常：仅当等级从 warning 升级为 critical 时立即补发（不受冷却限制）
    if (over && level === 'critical' && st.activeLevel === 'warning') {
      st.activeLevel = 'critical';
      st.lastAlertAt = now;
      st.alerted = true;
      out.push({
        source: 'monitor',
        level: 'critical',
        title: labels.title.replace('High', 'Critical'),
        body: `${labels.name} escalated to ${round1(value)}% (critical, threshold ${threshold}%).`,
        dedupeKey: `${dedupeKey}:critical`,
        action,
      });
    }
  }

  private evalCerts(
    out: CreateNotificationInput[],
    certInput: CertRuleSnapshot | null,
    config: NotificationsConfig,
    now: number
  ): void {
    if (!config.enabled || !config.sources.certs.enabled || !certInput) {
      this.resetCerts();
      return;
    }
    if (!certInput.available || !certInput.collectedAt || !Array.isArray(certInput.domains)) return;
    if (certInput.collectedAt === this.lastCertCollectedAt) return; // 同一快照不重复评估
    this.lastCertCollectedAt = certInput.collectedAt;

    const cooldownMs = Math.max(1, config.sources.certs.cooldownMinutes) * 60_000;
    const recoveryEnabled = config.sources.certs.recovery;

    if (!this.certBaselined) {
      this.certBaselined = true;
      for (const d of certInput.domains) {
        if (!d || typeof d.domain !== 'string') continue;
        const k = `${d.domain}:${d.probePort || 443}`;
        this.certDomains.set(k, { status: d.status, alertLevel: null, alerted: false, lastAlertAt: 0 });
      }
      return; // 首次采样只建基线，不发通知
    }

    for (const d of certInput.domains) {
      if (!d || typeof d.domain !== 'string') continue;
      const k = `${d.domain}:${d.probePort || 443}`;
      let st = this.certDomains.get(k);
      if (!st) {
        // 新增监控域名：首次见到只建基线
        st = { status: d.status, alertLevel: null, alerted: false, lastAlertAt: 0 };
        this.certDomains.set(k, st);
        continue;
      }
      const action = { kind: 'open-app', appId: 'srv-certs.app' } as const;
      const portSuffix = d.probePort && d.probePort !== 443 ? `:${d.probePort}` : '';
      const label = `${d.domain}${portSuffix}`;

      if (d.status === 'ok') {
        const shouldNotifyRecovery = st.alerted && recoveryEnabled && st.status !== 'ok';
        st.status = 'ok';
        st.alertLevel = null;
        st.alerted = false;
        if (shouldNotifyRecovery) {
          const daysText = d.daysRemaining != null ? ` (${d.daysRemaining} days remaining)` : '';
          out.push({
            source: 'certs',
            level: 'success',
            title: 'Certificate Healthy',
            body: `Certificate for ${label} is valid again${daysText}.`,
            dedupeKey: `cert:${d.domain}:ok`,
            action,
          });
        }
        continue;
      }

      const level = certLevel(d.status);
      const cooldownPassed = st.lastAlertAt === 0 || now - st.lastAlertAt >= cooldownMs;
      const escalatedToCritical = level === 'critical' && st.alertLevel !== 'critical';
      if (cooldownPassed || escalatedToCritical) {
        st.lastAlertAt = now;
        st.alerted = true;
        st.alertLevel = level;
        st.status = d.status;
        const detail =
          d.daysRemaining != null
            ? `Expires in ${d.daysRemaining} days.`
            : d.error
              ? `Probe error: ${d.error}`
              : 'Check certificate status.';
        out.push({
          source: 'certs',
          level,
          title: level === 'critical' ? 'Certificate Expiring / Invalid' : 'Certificate Warning',
          body: `${label}: ${d.status}. ${detail}`,
          dedupeKey: `cert:${d.domain}:${d.status}`,
          action,
        });
      } else {
        st.status = d.status;
      }
    }
  }

  /**
   * 同步评估一轮输入，返回本轮应写入的通知列表（副作用由外层落盘）。
   */
  evaluate(
    input: MonitorRuleSnapshot,
    certInput: CertRuleSnapshot | null,
    config: NotificationsConfig,
    now: number
  ): CreateNotificationInput[] {
    const out: CreateNotificationInput[] = [];

    if (!config.enabled || !config.sources.monitor.enabled) {
      this.resetMonitor();
    } else {
      const collectedAt = input.collectedAt;
      const hasCoreSample = typeof collectedAt === 'number' && collectedAt > 0;
      const coreFresh = hasCoreSample && collectedAt !== this.lastMonitorCollectedAt;
      const diskFresh = hasCoreSample && now - this.lastDiskSampleAt >= DISK_SAMPLE_MIN_GAP_MS;

      if (!this.monitorBaselined) {
        if (hasCoreSample) {
          this.monitorBaselined = true;
          this.lastMonitorCollectedAt = collectedAt as number;
          this.lastDiskSampleAt = now;
          // 只登记键位，不累计次数、不发告警
          this.getMonitorKeyState('monitor:cpu');
          if (input.memUsagePct !== null && input.memUsagePct !== undefined) this.getMonitorKeyState('monitor:mem');
          for (const d of input.disks || []) {
            if (d && d.mount) this.getMonitorKeyState(`monitor:disk:${d.mount}`);
          }
        }
      } else if (hasCoreSample) {
        const m = config.sources.monitor;
        const cooldownMs = Math.max(1, m.cooldownMinutes) * 60_000;
        if (coreFresh) {
          this.lastMonitorCollectedAt = collectedAt as number;
          this.evalMonitorEntry(out, {
            key: 'monitor:cpu',
            value: input.cpuUsage,
            skip: false,
            threshold: m.cpuPct,
            cooldownMs,
            consecutiveRequired: m.consecutiveSamples,
            recoveryEnabled: m.recovery,
            now,
            labels: MONITOR_LABELS.cpu,
            dedupeKey: 'monitor:cpu',
          });
          this.evalMonitorEntry(out, {
            key: 'monitor:mem',
            value: input.memUsagePct,
            skip: input.memUsagePct === null || input.memUsagePct === undefined,
            threshold: m.memPct,
            cooldownMs,
            consecutiveRequired: m.consecutiveSamples,
            recoveryEnabled: m.recovery,
            now,
            labels: MONITOR_LABELS.mem,
            dedupeKey: 'monitor:mem',
          });
        }
        if (diskFresh) {
          this.lastDiskSampleAt = now;
          for (const d of input.disks || []) {
            if (!d || !d.mount) continue;
            this.evalMonitorEntry(out, {
              key: `monitor:disk:${d.mount}`,
              value: d.usagePct,
              skip: !!d.error,
              threshold: m.diskPct,
              cooldownMs,
              consecutiveRequired: m.consecutiveSamples,
              recoveryEnabled: m.recovery,
              now,
              labels: {
                ...MONITOR_LABELS.disk,
                title: `Disk ${d.mount} Usage High`,
                recovered: `Disk ${d.mount} Usage Recovered`,
                name: `Disk ${d.mount} usage`,
              },
              dedupeKey: `monitor:disk:${d.mount}`,
            });
          }
        }
      }
    }

    this.evalCerts(out, certInput, config, now);
    return out;
  }
}

let running = false;
let timer: ReturnType<typeof setInterval> | null = null;
let initialTimer: ReturnType<typeof setTimeout> | null = null;
let ticking = false;

const sharedEngine = new NotificationRuleEngine();

function readMonitorSnapshot(): MonitorRuleSnapshot {
  return {
    cpuUsage: state.cpu && typeof state.cpu.usage === 'number' ? state.cpu.usage : null,
    memUsagePct: state.mem ? state.mem.usagePct : null,
    disks: (state.disks || []).map((d) => ({
      mount: d.mount,
      usagePct: d.usagePct,
      ...(d.error ? { error: d.error } : {}),
    })),
    collectedAt: state.collectedAt,
  };
}

function readCertSnapshot(): CertRuleSnapshot | null {
  if (!cfg.certs.enabled) return null;
  const snap = certSnapshot();
  return {
    available: snap.available,
    collectedAt: snap.collectedAt,
    domains: (snap.domains || []).map((d) => ({
      domain: d.domain,
      probePort: d.probePort,
      status: d.status,
      daysRemaining: d.local?.daysRemaining ?? d.probe?.daysRemaining ?? null,
      error: d.probe?.error || '',
    })),
  };
}

async function runRulesTick(): Promise<void> {
  if (!running || ticking) return;
  ticking = true;
  try {
    const policy = getNotificationPolicy();
    const out = sharedEngine.evaluate(readMonitorSnapshot(), readCertSnapshot(), policy, Date.now());
    // 串行写入保证通知 seq 顺序与评估顺序一致
    for (const n of out) {
      await createNotification(n);
    }
  } catch (e) {
    console.warn('[notifications] 规则引擎轮次失败:', (e as Error).message);
  } finally {
    ticking = false;
  }
}

/** 启动规则引擎定时器（幂等；每 10s 评估一次，只读现有采集结果） */
export function startNotificationRules(): void {
  if (running) return;
  running = true;
  initialTimer = setTimeout(() => {
    initialTimer = null;
    void runRulesTick();
  }, 3000);
  if (typeof initialTimer.unref === 'function') initialTimer.unref();
  timer = setInterval(() => {
    void runRulesTick();
  }, RULES_INTERVAL_MS);
  if (typeof timer.unref === 'function') timer.unref();
}

/** 停止规则引擎定时器并清理内部状态 */
export function stopNotificationRules(): void {
  running = false;
  if (initialTimer) {
    clearTimeout(initialTimer);
    initialTimer = null;
  }
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
  sharedEngine.resetAll();
}
