/**
 * SSL 证书监控（Certificates App）采集器：
 *  - 本机 acme.sh 证书解析：<acmeHome>/<domain>_ecc/<domain>.cer（X509Certificate）与 .conf（Le_NextRenewTime）
 *  - renew-ssl 工作目录日志解析：renew.log / npm-sync.log / syno-sync.log → 结构化历史时间线
 *  - 在役证书 TLS 探活：rejectUnauthorized:false（监控必须能「看见」过期/无效证书并报告校验状态）
 *  - 可选 NPM（Nginx Proxy Manager）实时哈希比对：裸 fetch（POST /api/tokens + GET /api/nginx/certificates）
 *  - 手动续期检查：执行 <workspaceDir>/renew.sh（幂等：未到续期时间 acme.sh 返回 2 自动跳过）；
 *    运行状态（running / 退出码 / 输出尾部）实时合并进 GET /api/certs 快照
 * 仅使用 Node 内置模块；配置经 cfg 运行时读取（intervalMs / 阈值等全部热生效）。
 */
'use strict';

import { execFile } from 'node:child_process';
import { createHash, X509Certificate } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { isIP } from 'node:net';
import tls from 'node:tls';
import { cfg } from '../config';

/* ================= 类型（与 web/api/index.ts 的 CertsSnapshot 对齐） ================= */

export interface CertLocalInfo {
  issuer: string;
  subject: string;
  sans: string[];
  notBefore: number;
  notAfter: number;
  daysRemaining: number;
  serial: string;
  /** DER 的 SHA-256（十六进制），与在役证书 / NPM 侧比对 */
  fingerprint: string;
  /** acme.sh 下次自动续期时间（Le_NextRenewTime）；缺失为 null */
  nextRenewAt: number | null;
  /** 已到 / 越过下次续期时间（cron 停摆或漏跑时 UI 提示） */
  renewalDue: boolean;
}

export interface CertProbeResult {
  status: 'ok' | 'expired' | 'invalid' | 'error';
  host: string;
  port: number;
  /** 在役证书有效期起始（notBefore）；探活失败为 null */
  servedNotBefore: number | null;
  servedNotAfter: number | null;
  servedFingerprint: string | null;
  /** 在役证书指纹是否与本机 acme 证书一致；无本机证书时为 null */
  matchesLocal: boolean | null;
  daysRemaining: number | null;
  /** TLS 校验是否通过（rejectUnauthorized:false 下仍报告 authorized 状态） */
  authorized: boolean | null;
  error: string;
  durationMs: number;
}

export interface CertNpmLive {
  checkedAt: number;
  hashMatch: boolean | null;
  expiresOn: number | null;
  error: string;
}

export interface CertNpmStage {
  applicable: boolean;
  lastSyncAt: number | null;
  lastResult: 'ok' | 'skipped' | 'failed' | null;
  lastMessage: string;
  live: CertNpmLive | null;
}

export interface CertDsmStage {
  applicable: boolean;
  lastDeployAt: number | null;
  lastResult: 'ok' | 'failed' | null;
  lastMessage: string;
}

export interface CertDomainSnapshot {
  domain: string;
  probePort: number;
  status: 'ok' | 'warn' | 'critical' | 'expired' | 'stale' | 'error';
  local: CertLocalInfo | null;
  npm: CertNpmStage;
  dsm: CertDsmStage;
  probe: CertProbeResult;
}

export interface CertHistoryEntry {
  at: number;
  source: 'renew' | 'npm' | 'dsm';
  domain: string;
  level: 'info' | 'success' | 'warn' | 'error';
  message: string;
}

export interface CertsSummary {
  minDaysRemaining: number | null;
  nextRenewAt: number | null;
  lastCheckAt: number | null;
  lastCheckOk: boolean | null;
  alertCount: number;
}

/** 到期预警阈值（服务端权威值，前端倒计时条按此着色） */
export interface CertsThresholds {
  warnDays: number;
  criticalDays: number;
}

export interface CertsSnapshot {
  available: boolean;
  error: string;
  collectedAt: number;
  summary: CertsSummary;
  thresholds: CertsThresholds;
  domains: CertDomainSnapshot[];
  history: CertHistoryEntry[];
  renewalRun: RenewalRunState;
}

export interface RenewalRunState {
  running: boolean;
  startedAt: number | null;
  finishedAt: number | null;
  exitCode: number | null;
  timedOut: boolean;
  /** 启动失败原因（脚本缺失 / ENOENT 等）；运行成功为空 */
  error: string;
  outputTail: string;
}

/* ================= 常量与小工具 ================= */

const DAY_MS = 24 * 60 * 60 * 1000;
/** 每份日志最多读取的尾部字节数（防超长日志吃内存） */
const LOG_TAIL_BYTES = 256 * 1024;
const RENEW_OUTPUT_TAIL_BYTES = 4 * 1024;
/** NPM 实时比对结果缓存 TTL */
const NPM_CACHE_TTL_MS = 600_000;

function errorTextOf(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function daysLeft(notAfterMs: number, now: number): number {
  return Math.floor((notAfterMs - now) / DAY_MS);
}

/** PEM 中首个 CERTIFICATE 块的 DER SHA-256（十六进制；与 npm-sync.mjs 的 certHash 语义一致） */
export function certDerSha256(pem: string): string {
  const m = String(pem).match(/-----BEGIN CERTIFICATE-----([\s\S]*?)-----END CERTIFICATE-----/);
  if (!m) throw new Error('证书 PEM 中未找到 CERTIFICATE 块');
  const der = Buffer.from(m[1].replace(/\s+/g, ''), 'base64');
  return createHash('sha256').update(der).digest('hex');
}

/** 读取文件尾部（最多 maxBytes），截掉开头可能不完整的行 */
function readTail(path: string, maxBytes: number): string {
  try {
    const stat = statSync(path);
    if (!stat.isFile()) return '';
    const start = Math.max(0, stat.size - maxBytes);
    const buf = readFileSync(path);
    let text = buf.subarray(start).toString('utf8');
    if (start > 0) {
      const nl = text.indexOf('\n');
      if (nl >= 0) text = text.slice(nl + 1);
      else return '';
    }
    return text;
  } catch {
    return '';
  }
}

function tailText(text: string, maxBytes: number): string {
  if (Buffer.byteLength(text, 'utf8') <= maxBytes) return text;
  let out = text;
  while (Buffer.byteLength(out, 'utf8') > maxBytes) out = out.slice(1);
  const nl = out.indexOf('\n');
  return nl >= 0 ? out.slice(nl + 1) : out;
}

/* ================= 本机 acme.sh 证书 ================= */

function cnOf(dn: string): string {
  const m = /(?:^|\n)\s*CN\s*=\s*([^,\n]+)/.exec(dn);
  return (m ? m[1] : dn.replace(/\n/g, ' ')).trim();
}

function readLocalCert(domain: string, now: number): CertLocalInfo | null {
  const home = cfg.certs.acmeHome || join(homedir(), '.acme.sh');
  const cerPath = join(home, `${domain}_ecc`, `${domain}.cer`);
  const confPath = join(home, `${domain}_ecc`, `${domain}.conf`);
  try {
    const pem = readFileSync(cerPath, 'utf8');
    const x = new X509Certificate(pem);
    const notAfter = new Date(x.validTo).getTime();
    if (!Number.isFinite(notAfter)) return null;
    const sans = (x.subjectAltName || '')
      .split(',')
      .map((s) => s.trim().replace(/^DNS:/i, ''))
      .filter((s) => s && !/^IP Address:/i.test(s));
    let nextRenewAt: number | null = null;
    try {
      const conf = readFileSync(confPath, 'utf8');
      const m = /^Le_NextRenewTime='(\d+)'$/m.exec(conf);
      if (m) nextRenewAt = Number(m[1]) * 1000;
    } catch { /* conf 缺失时无续期窗口信息 */ }
    return {
      issuer: cnOf(x.issuer),
      subject: cnOf(x.subject),
      sans,
      notBefore: new Date(x.validFrom).getTime(),
      notAfter,
      daysRemaining: daysLeft(notAfter, now),
      serial: x.serialNumber,
      fingerprint: createHash('sha256').update(x.raw).digest('hex'),
      nextRenewAt,
      renewalDue: nextRenewAt != null && now >= nextRenewAt,
    };
  } catch {
    return null; // 本机 acme 未管理该域名（仅探活目标）
  }
}

/* ================= 在役证书 TLS 探活 ================= */

async function probeCert(host: string, port: number, timeoutMs: number): Promise<CertProbeResult> {
  const started = Date.now();
  const base: CertProbeResult = {
    status: 'error', host, port, servedNotBefore: null, servedNotAfter: null, servedFingerprint: null,
    matchesLocal: null, daysRemaining: null, authorized: null, error: '', durationMs: 0,
  };
  return await new Promise<CertProbeResult>((resolvePromise) => {
    let settled = false;
    const finish = (result: CertProbeResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(hardTimer); // 兜底计时器：DNS 解析阶段不受 socket timeout 约束，必须有硬超时保证落定
      result.durationMs = Date.now() - started;
      resolvePromise(result);
    };
    // DNS 挂起 / 事件循环阻塞兜底：超时后强制以 error 结果返回，保证 collectCerts 不被卡死
    const hardTimer = setTimeout(() => {
      try { socket?.destroy(); } catch { /* ignore */ }
      finish({ ...base, error: `探活硬超时（>${timeoutMs + 2000}ms，可能为 DNS 解析挂起）` });
    }, timeoutMs + 2000);
    let socket: tls.TLSSocket | null = null;
    try {
      socket = tls.connect({
        host,
        port,
        // RFC 6066 不允许把 IP 作为 SNI；IP 目标省略 servername
        servername: isIP(host) ? undefined : host,
        rejectUnauthorized: false, // 监控要能看见过期/无效证书，校验状态单独报告
        timeout: timeoutMs,
      });
    } catch (e) {
      base.error = errorTextOf(e);
      finish(base);
      return;
    }
    socket.on('secureConnect', () => {
      const now = Date.now();
      try {
        const cert = socket!.getPeerCertificate();
        if (!cert || !cert.valid_to) {
          base.error = '服务器未返回证书';
          socket!.destroy();
          finish(base);
          return;
        }
        const notBefore = new Date(cert.valid_from).getTime();
        const notAfter = new Date(cert.valid_to).getTime();
        const raw = cert.raw ? createHash('sha256').update(cert.raw).digest('hex') : null;
        const authorized = socket!.authorized === true;
        base.servedNotBefore = Number.isFinite(notBefore) ? notBefore : null;
        base.servedNotAfter = notAfter;
        base.servedFingerprint = raw;
        base.authorized = authorized;
        base.daysRemaining = daysLeft(notAfter, now);
        if (notAfter <= now) base.status = 'expired';
        else if (!authorized) base.status = 'invalid';
        else base.status = 'ok';
        if (!authorized) {
          const authErr = String(socket!.authorizationError?.message || socket!.authorizationError || '');
          base.error = authErr ? `校验失败: ${authErr}` : base.error || 'TLS 校验失败';
        }
      } catch (e) {
        base.error = errorTextOf(e);
      }
      socket!.destroy();
      finish(base);
    });
    socket.on('timeout', () => {
      base.error = `探活超时（${timeoutMs}ms）`;
      socket!.destroy();
      finish(base);
    });
    socket.on('error', (e: Error) => {
      base.error = e.message || '连接失败';
      socket?.destroy();
      finish(base);
    });
  });
}

/* ================= 日志解析（导出供测试） ================= */

const RENEW_LOG_LINE = /^\[(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2})\] (.*)$/;
const NPM_LOG_LINE = /^\[(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?)\] (?:\[([^\]]+)\] )?(.*)$/;
const SYNO_LOG_LINE = /^\[(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2})\] (.*)$/;

function parseLocalTime(date: string, time: string): number {
  return new Date(`${date}T${time}`).getTime() || 0;
}

/** renew.log：脚本行 `[YYYY-MM-DD HH:MM:SS] msg`（其余为 acme.sh 原始输出，跳过） */
export function parseRenewLog(text: string): CertHistoryEntry[] {
  const out: CertHistoryEntry[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const m = RENEW_LOG_LINE.exec(raw);
    if (!m) continue;
    const at = parseLocalTime(m[1], m[2]);
    const msg = m[3];
    let level: CertHistoryEntry['level'] = 'info';
    let domain = '';
    const dm = /^(\S+) (证书已续期|未到续期时间|续期失败)/.exec(msg);
    if (dm) {
      domain = dm[1];
      level = dm[2] === '证书已续期' ? 'success' : dm[2] === '续期失败' ? 'error' : 'info';
    } else if (msg.includes('npm-sync.mjs 同步完成')) level = 'success';
    else if (msg.includes('npm-sync.mjs 同步失败')) level = 'error';
    else if (msg.includes('失败') || msg.includes('错误')) level = 'error';
    // 其余脚本行（检查开始/结束、检测到证书更新、无证书更新等）保持 info
    out.push({ at, source: 'renew', domain, level, message: msg });
  }
  return out;
}

/** npm-sync.log：`[ISO] [domain] msg` 或 `[ISO] msg`（全局行） */
export function parseNpmSyncLog(text: string): CertHistoryEntry[] {
  const out: CertHistoryEntry[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const m = NPM_LOG_LINE.exec(raw);
    if (!m) continue;
    const at = new Date(m[1]).getTime() || 0;
    const domain = m[2] || '';
    const msg = m[3];
    let level: CertHistoryEntry['level'] = 'info';
    if (msg.startsWith('错误') || msg.includes('致命错误') || msg.includes('同步失败')) level = 'error';
    else if (msg.includes('上传成功') || msg.includes('已重载 NPM nginx')) level = 'success';
    // 哈希一致 / DRY-RUN / 已登录 NPM 等保持 info
    out.push({ at, source: 'npm', domain, level, message: msg });
  }
  return out;
}

/** syno-sync.log：`[YYYY-MM-DD HH:MM:SS] msg`（部署成功 / 部署失败 / DRY-RUN） */
export function parseSynoLog(text: string, domains: string[]): CertHistoryEntry[] {
  const out: CertHistoryEntry[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const m = SYNO_LOG_LINE.exec(raw);
    if (!m) continue;
    const at = parseLocalTime(m[1], m[2]);
    const msg = m[3];
    let level: CertHistoryEntry['level'] = 'info';
    if (msg.includes('部署成功')) level = 'success';
    else if (msg.includes('部署失败') || msg.startsWith('错误')) level = 'error';
    const domain = domains.find((d) => msg.includes(d)) || '';
    out.push({ at, source: 'dsm', domain, level, message: msg });
  }  return out;
}

/* ================= NPM 实时比对（可选） ================= */

interface NpmCertItem {
  id?: number;
  domain_names?: string[];
  expires_on?: string;
  meta?: { certificate?: string };
}

async function fetchWithTimeout(url: string, options: RequestInit, timeoutMs: number): Promise<Response> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function npmLogin(baseUrl: string, user: string, password: string, timeoutMs: number): Promise<string> {
  const res = await fetchWithTimeout(
    `${baseUrl.replace(/\/+$/, '')}/api/tokens`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identity: user, password }),
    },
    timeoutMs
  );
  if (!res.ok) throw new Error(`NPM 登录失败 HTTP ${res.status}`);
  const data = (await res.json()) as { token?: string };
  if (!data.token) throw new Error('NPM 登录响应缺少 token');
  return data.token;
}

/** 对单个域名做 NPM 侧证书哈希比对（调用方已保证本地证书存在） */
async function npmCheckDomain(domain: string, localFp: string, force: boolean): Promise<CertNpmLive> {
  const cached = npmCache.get(domain);
  if (!force && cached && Date.now() - cached.checkedAt < NPM_CACHE_TTL_MS) return cached.live;
  const live: CertNpmLive = { checkedAt: Date.now(), hashMatch: null, expiresOn: null, error: '' };
  try {
    const { url, user, password, timeoutMs } = cfg.certs.npm;
    const base = url.replace(/\/+$/, '');
    const token = await npmLogin(base, user, password, timeoutMs);
    const res = await fetchWithTimeout(
      `${base}/api/nginx/certificates?expand=none`,
      { headers: { Authorization: `Bearer ${token}` } },
      timeoutMs
    );
    if (!res.ok) throw new Error(`NPM 证书列表 HTTP ${res.status}`);
    const certs = (await res.json()) as NpmCertItem[];
    const cert = certs.find((c) => Array.isArray(c.domain_names) && c.domain_names.includes(domain));
    if (!cert) throw new Error('NPM 中未找到该域名的证书');
    const npmPem = cert.meta?.certificate || '';
    const expiresOn = cert.expires_on ? new Date(cert.expires_on).getTime() : null;
    live.expiresOn = expiresOn != null && Number.isFinite(expiresOn) ? expiresOn : null;
    live.hashMatch = npmPem ? certDerSha256(npmPem) === localFp : null;
    if (!npmPem) live.error = 'NPM 未返回证书内容';
  } catch (e) {
    live.error = errorTextOf(e);
    live.hashMatch = null;
  }
  npmCache.set(domain, { checkedAt: live.checkedAt, live });
  return live;
}

const npmCache = new Map<string, { checkedAt: number; live: CertNpmLive }>();

/* ================= 快照组装 ================= */

function domainStatus(
  local: CertLocalInfo | null,
  probe: CertProbeResult,
  npmHashMatch: boolean | null,
  warnDays: number,
  criticalDays: number
): CertDomainSnapshot['status'] {
  if ((local && local.daysRemaining <= 0) || probe.status === 'expired') return 'expired';
  const days = probe.daysRemaining != null && (local == null || probe.daysRemaining < local.daysRemaining)
    ? probe.daysRemaining
    : local?.daysRemaining ?? null;
  if (days != null && days < criticalDays) return 'critical';
  if (probe.status === 'error') return 'error';
  if (npmHashMatch === false || probe.matchesLocal === false) return 'stale';
  if (days != null && days < warnDays) return 'warn';
  return 'ok';
}

function emptySnapshot(): CertsSnapshot {
  return {
    available: false,
    error: '',
    collectedAt: 0,
    summary: { minDaysRemaining: null, nextRenewAt: null, lastCheckAt: null, lastCheckOk: null, alertCount: 0 },
    thresholds: { warnDays: cfg.certs.warnDays, criticalDays: cfg.certs.criticalDays },
    domains: [],
    history: [],
    renewalRun: { running: false, startedAt: null, finishedAt: null, exitCode: null, timedOut: false, error: '', outputTail: '' },
  };
}

export function certSnapshot(): CertsSnapshot {
  // renewalRun 用模块实时状态覆盖快照嵌入值：快照只在采集完成时重建，
  // 手动续期「运行中 / 刚结束」的状态必须随每次 GET 即时可见，而不是等下个采集周期
  return { ...snapshot, renewalRun };
}

async function doCollect(force: boolean): Promise<void> {
  const now = Date.now();
  const conf = cfg.certs;
  const domains = conf.domains;
  if (domains.length === 0) {
    snapshot = { ...emptySnapshot(), error: 'No domains configured' };
    return;
  }

  // ① 本机证书 + 日志（同步 fs，快）
  const locals = new Map<string, CertLocalInfo | null>();
  for (const spec of domains) locals.set(spec.domain, readLocalCert(spec.domain, now));

  const logDir = conf.workspaceDir;
  const hasLogs = !!logDir && existsSync(logDir);
  const renewEntries = hasLogs ? parseRenewLog(readTail(join(logDir, 'renew.log'), LOG_TAIL_BYTES)) : [];
  const npmEntries = hasLogs ? parseNpmSyncLog(readTail(join(logDir, 'npm-sync.log'), LOG_TAIL_BYTES)) : [];
  const dsmEntries = hasLogs
    ? parseSynoLog(readTail(join(logDir, 'syno-sync.log'), LOG_TAIL_BYTES), domains.map((d) => d.domain))
    : [];

  // ② 在役证书探活（并行，各自超时）
  const probes = await Promise.all(
    domains.map((spec) => probeCert(spec.domain, spec.port, conf.probeTimeoutMs))
  );

  // ③ NPM 实时比对（仅本机证书存在且已配置；TTL 缓存，force 绕过）
  const npmEnabled = conf.npm.enabled && !!conf.npm.url && !!conf.npm.user;
  const npmLiveByDomain = new Map<string, CertNpmLive>();
  if (npmEnabled) {
    await Promise.all(
      domains.map(async (spec) => {
        const local = locals.get(spec.domain);
        if (!local) return;
        npmLiveByDomain.set(spec.domain, await npmCheckDomain(spec.domain, local.fingerprint, force));
      })
    );
  }

  // ④ 各域名部署阶段（applicable 由日志覆盖面推导）
  const domainSnapshots: CertDomainSnapshot[] = domains.map((spec, i) => {
    const local = locals.get(spec.domain) ?? null;
    const npmMine = npmEntries.filter((e) => e.domain === spec.domain);
    const npmLatest = npmMine[0] ?? null; // 解析按文件顺序，取首条即最近（下方统一重排）
    const npmLive = npmLiveByDomain.get(spec.domain) ?? null;
    let npmLastResult: CertNpmStage['lastResult'] = null;
    if (npmLatest) {
      npmLastResult =
        npmLatest.level === 'error' ? 'failed'
          : npmLatest.message.includes('上传成功') ? 'ok'
            : npmLatest.message.includes('哈希一致') ? 'skipped'
              : 'ok';
    }
    const dsmMine = dsmEntries.filter((e) => e.domain === spec.domain || e.message.includes(spec.domain));
    const dsmLatest = dsmMine[0] ?? null;
    const npm: CertNpmStage = {
      applicable: (local != null && (npmMine.length > 0 || npmEnabled)) || npmLive != null,
      lastSyncAt: npmLatest?.at ?? null,
      lastResult: npmLastResult,
      lastMessage: npmLatest?.message ?? '',
      live: npmLive,
    };
    const dsm: CertDsmStage = {
      applicable: dsmMine.length > 0,
      lastDeployAt: dsmLatest?.at ?? null,
      lastResult: dsmLatest ? (dsmLatest.level === 'error' ? 'failed' : 'ok') : null,
      lastMessage: dsmLatest?.message ?? '',
    };
    const probe = probes[i];
    if (probe.status === 'ok' && local) probe.matchesLocal = probe.servedFingerprint === local.fingerprint;
    return {
      domain: spec.domain,
      probePort: spec.port,
      status: domainStatus(local, probe, npm.live?.hashMatch ?? null, conf.warnDays, conf.criticalDays),
      local,
      npm,
      dsm,
      probe,
    };
  });

  // ⑤ 历史：合并 + 降序 + 去重 + 截断
  const all = [...renewEntries, ...npmEntries, ...dsmEntries]
    .sort((a, b) => b.at - a.at)
    .filter((e, i, arr) => {
      const key = `${e.at}|${e.source}|${e.domain}|${e.message}`;
      const prevKey = `${arr[i - 1]?.at}|${arr[i - 1]?.source}|${arr[i - 1]?.domain}|${arr[i - 1]?.message}`;
      return i === 0 || key !== prevKey;
    })
    .slice(0, Math.max(1, conf.historyLimit));

  // ⑥ 汇总
  const lastStart = [...renewEntries].reverse().find((e) => e.message.includes('===== 续期检查开始 ====='));
  const errorsAfterStart = lastStart
    ? renewEntries.some((e) => e.at >= lastStart.at && e.level === 'error')
    : false;
  const nextRenewAt = domains
    .map((spec) => locals.get(spec.domain)?.nextRenewAt ?? null)
    .filter((t): t is number => t != null)
    .sort((a, b) => a - b)[0] ?? null;
  const minDays = domainSnapshots
    .map((d) => d.local?.daysRemaining ?? d.probe.daysRemaining ?? null)
    .filter((n): n is number => n != null)
    .sort((a, b) => a - b)[0] ?? null;
  const summary: CertsSummary = {
    minDaysRemaining: minDays,
    nextRenewAt,
    lastCheckAt: lastStart?.at ?? null,
    lastCheckOk: lastStart ? !errorsAfterStart : null,
    alertCount: domainSnapshots.filter((d) => d.status !== 'ok').length,
  };

  snapshot = {
    available: true,
    error: '',
    collectedAt: Date.now(),
    summary,
    thresholds: { warnDays: conf.warnDays, criticalDays: conf.criticalDays },
    domains: domainSnapshots,
    history: all,
    renewalRun,
  };
}

let snapshot: CertsSnapshot = emptySnapshot();
let collectPromise: Promise<void> | null = null;

/** 采集一次（并发调用合并为同一次运行；force 用于手动 Refresh 绕过 NPM 缓存） */
export function collectCerts(force = false): Promise<void> {
  if (collectPromise) return collectPromise;
  collectPromise = doCollect(force).finally(() => {
    collectPromise = null;
  });
  return collectPromise;
}

/** 快照过期时自愈：超过 3 个采集周期无更新则后台补采（GET 路径调用，不阻塞响应） */
export function ensureFreshCerts(): void {
  if (collectPromise) return;
  const interval = Math.max(30000, cfg.certs.intervalMs);
  if (snapshot.collectedAt && Date.now() - snapshot.collectedAt < interval * 3) return;
  void collectCerts().catch(() => {});
}

/* ================= 手动续期检查（执行 renew.sh） ================= */

let renewalRun: RenewalRunState = { running: false, startedAt: null, finishedAt: null, exitCode: null, timedOut: false, error: '', outputTail: '' };

export function getRenewalRun(): RenewalRunState {
  return renewalRun;
}

/** renew.sh 路径解析：workspaceDir 下必须存在可执行脚本；未配置返回 null */
function renewScriptPath(): string | null {
  const dir = cfg.certs.workspaceDir;
  if (!dir) return null;
  const p = join(dir, 'renew.sh');
  try {
    if (!statSync(p).isFile()) return null;
  } catch {
    return null;
  }
  return p;
}

export function runRenewal(): { started: boolean; error?: string } {
  if (renewalRun.running) return { started: false, error: 'Already running' };
  const script = renewScriptPath();
  if (!script) return { started: false, error: 'Renew script not configured or missing' };
  const startedAt = Date.now();
  renewalRun = { running: true, startedAt, finishedAt: null, exitCode: null, timedOut: false, error: '', outputTail: '' };
  // renew.sh 是 POSIX 脚本（cron 同款入口 /bin/sh）；Windows 开发机无 sh 时在 error 字段如实报告
  execFile(
    '/bin/sh',
    [script],
    {
      cwd: cfg.certs.workspaceDir || undefined,
      timeout: Math.max(60000, cfg.certs.renewTimeoutMs),
      killSignal: 'SIGTERM',
      maxBuffer: 1024 * 1024,
      encoding: 'utf8',
    },
    (err, stdout, stderr) => {
      const code = err
        ? typeof (err as NodeJS.ErrnoException).code === 'number'
          ? ((err as NodeJS.ErrnoException).code as unknown as number)
          : null
        : 0;
      const enoent = (err as NodeJS.ErrnoException)?.code === 'ENOENT';
      renewalRun = {
        running: false,
        startedAt,
        finishedAt: Date.now(),
        exitCode: code,
        timedOut: err != null && (err as { killed?: boolean }).killed === true,
        error: enoent ? 'Renew script execution failed: /bin/sh not found' : err ? errorTextOf(err) : '',
        outputTail: tailText(`${stdout || ''}${stderr || ''}`, RENEW_OUTPUT_TAIL_BYTES),
      };
      // renew.sh 可能已完成续期 + NPM 同步：完成后立即强刷一次快照
      void collectCerts(true).catch(() => {});
    }
  );
  return { started: true };
}

/* ================= 后台定时器 ================= */

let timer: ReturnType<typeof setTimeout> | null = null;

/** 启动采集定时器：自重排调度，每轮读取最新 cfg.certs.intervalMs（配置热更新即时生效） */
export function startCertsTimer(): void {
  if (timer) return;
  const scheduleNext = (): void => {
    timer = setTimeout(() => {
      timer = null;
      void collectCerts().catch(() => {});
      scheduleNext();
    }, Math.max(30000, cfg.certs.intervalMs));
  };
  void collectCerts().catch(() => {});
  scheduleNext();
}
