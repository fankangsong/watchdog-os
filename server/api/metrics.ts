/**
 * 指标采集模块（MonitorApp 数据源）：
 * CPU / 内存 / 温度 / 磁盘 / Docker / 进程采集 + 局域网/公网 IP + state 快照。
 * 从 server.js 原样搬移（原 267-634 行）；原文件顶部的立即执行采样改为
 * startCollectTimers() 由入口显式启动，其余函数体不变。
 */
'use strict';

import * as https from 'https'; // 仅 fetchWanIp 使用（公网 IP 查询走 HTTPS）
import * as fsp from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import type { IncomingMessage } from 'http';
import { cfg } from '../config';
import { runCmd } from '../lib/http';

const IS_LINUX = os.platform() === 'linux';

/* ---------- 数据形状（就近声明，编译期擦除） ---------- */

/** CPU 占用快照：usage 为整机百分比，cores 为每核百分比 */
export interface CpuUsage {
  usage: number;
  cores: number[];
  loadavg: number[] | null;
}

/** CPU 单次采样的累计时间（用于前后两次差值折算占用率） */
interface CpuTimes {
  idle: number;
  total: number;
}

/** readCpuTimes() 的返回：每核累计时间 + 全机合计 */
interface CpuTimesSnapshot {
  cores: CpuTimes[];
  idle: number;
  total: number;
}

/** 内存占用快照（total/used/free 单位字节；cached 仅 Linux 可读，Windows 省略） */
export interface MemInfo {
  total: number;
  used: number;
  free: number;
  usagePct: number;
  /** 可回收缓存（Linux: Buffers + Cached + SReclaimable；其它平台不返回） */
  cached?: number;
}

/** Swap 占用快照（total/used 单位字节） */
export interface SwapInfo {
  total: number;
  used: number;
  usagePct: number;
}

/** 单个温度探头 */
export interface TempInfo {
  label: string;
  temp: number;
}

/** 单个磁盘挂载点占用（device/fsType 为尽力采集的可选展示字段） */
export interface DiskInfo {
  mount: string;
  total: number;
  free: number;
  used: number;
  usagePct: number;
  error?: string;
  device?: string;
  fsType?: string;
}

/** docker ps / docker stats 合并后的单个容器 */
export interface DockerContainerInfo {
  id: string;
  name: string;
  image: string;
  status: string;
  cpu?: string;
  mem?: string;
  memPct?: string;
  net?: string;
  block?: string;
  pids?: string;
}

/** Docker 采集结果 */
export interface DockerInfo {
  available: boolean;
  containers: DockerContainerInfo[];
  error?: string;
}

/** 单个进程条目 */
export interface ProcessInfo {
  pid: number;
  user: string;
  cpuPct: number;
  memPct: number;
  mem: number;
  etime: string;
  cmd: string;
  /** 进程名（Linux 取命令行首段 basename，Windows 取 ProcessName） */
  name?: string;
  /** 进程状态（Windows/Linux 统一为 running / sleeping / idle / waiting / stopped / zombie / not responding） */
  state?: string;
}

/** 进程列表采集结果 */
export interface ProcessesInfo {
  available: boolean;
  list: ProcessInfo[];
  total?: number | null;
  error?: string;
}

/** 一次 CPU / 内存采样点（state.history 最近 120 个点） */
export interface MetricsSnapshot {
  t: number;
  cpu: number;
  mem: number;
}

/** 主机静态信息 + 动态 IP（IP 由后台异步填充） */
interface HostInfo {
  hostname: string;
  platform: string;
  release: string;
  arch: string;
  cpuModel: string;
  cpuCount: number;
  totalMem: number;
  uptime: number;
  lanIp: string[];
  wanIp: string | null;
}

/** 打印机采集快照（字段由 printer 模块填充，这里仅描述共享 state 中的容器形状） */
export interface PrinterState {
  available?: boolean;
  printers?: unknown[];
  activeJobs?: unknown[];
  history?: unknown[];
  error?: string;
  collectedAt?: number;
  [key: string]: unknown;
}

/** 完整 state 快照形状（/api/metrics 发送给前端的形状，history 为最近 5 分钟、history1h 为 1 小时分桶） */
export interface ClientMetrics extends Omit<SystemState, 'history'> {
  history: MetricsSnapshot[];
  history1h: MetricsSnapshot[];
}

/** 内部完整 state 形状（history 保留最近 1 小时原始采样点） */
export interface SystemState {
  cpu: CpuUsage;
  mem: MemInfo | null;
  swap: SwapInfo | null;
  temps: TempInfo[];
  disks: DiskInfo[];
  docker: DockerInfo;
  processes: ProcessesInfo;
  printer: PrinterState;
  history: MetricsSnapshot[];
  host: HostInfo;
  collectedAt: number | null;
}

function readCpuTimes(): CpuTimesSnapshot {
  const cpus = os.cpus();
  const cores: CpuTimes[] = cpus.map((c) => {
    const t = c.times;
    return { idle: t.idle, total: t.user + t.nice + t.sys + t.idle + t.irq };
  });
  return {
    cores,
    idle: cores.reduce((s, c) => s + c.idle, 0),
    total: cores.reduce((s, c) => s + c.total, 0),
  };
}

let prevCpu: CpuTimesSnapshot | null = null;
function sampleCpu(): CpuUsage {
  const snap = readCpuTimes();
  const out: CpuUsage = { usage: 0, cores: [], loadavg: IS_LINUX ? os.loadavg() : null };
  if (prevCpu) {
    const dt = snap.total - prevCpu.total;
    const di = snap.idle - prevCpu.idle;
    if (dt > 0) out.usage = +(((dt - di) / dt) * 100).toFixed(1);
    out.cores = snap.cores.map((c, i) => {
      const p = prevCpu!.cores[i];
      if (!p) return 0;
      const d = c.total - p.total;
      return d > 0 ? +(((d - (c.idle - p.idle)) / d) * 100).toFixed(1) : 0;
    });
  } else {
    out.cores = snap.cores.map(() => 0);
  }
  prevCpu = snap;
  return out;
}

async function readMem(): Promise<{ mem: MemInfo; swap: SwapInfo | null }> {
  if (IS_LINUX) {
    try {
      const txt = await fsp.readFile('/proc/meminfo', 'utf8');
      const info: Record<string, number> = {};
      for (const line of txt.split('\n')) {
        const m = line.match(/^(\w+):\s+(\d+)/);
        if (m) info[m[1]] = +m[2] * 1024; // kB -> B
      }
      const total = info.MemTotal || 0;
      const available = info.MemAvailable != null ? info.MemAvailable : info.MemFree || 0;
      // 与 free 命令的 buff/cache 口径一致：Buffers + Cached + SReclaimable（可回收部分）
      const cached = (info.Buffers || 0) + (info.Cached || 0) + (info.SReclaimable || 0);
      const mem: MemInfo = {
        total,
        used: total - available,
        free: available,
        usagePct: total ? +(((total - available) / total) * 100).toFixed(1) : 0,
        ...(cached > 0 ? { cached } : {}),
      };
      let swap: SwapInfo | null = null;
      if (info.SwapTotal > 0) {
        const sUsed = info.SwapTotal - (info.SwapFree || 0);
        swap = {
          total: info.SwapTotal,
          used: sUsed,
          usagePct: +((sUsed / info.SwapTotal) * 100).toFixed(1),
        };
      }
      return { mem, swap };
    } catch { /* fallthrough */ }
  }
  const total = os.totalmem();
  const free = os.freemem();
  return {
    mem: {
      total,
      used: total - free,
      free,
      usagePct: +(((total - free) / total) * 100).toFixed(1),
    },
    swap: null,
  };
}

async function readTemps(): Promise<TempInfo[]> {
  const temps: TempInfo[] = [];
  if (IS_LINUX) {
    try {
      // 优先 hwmon（含 CPU/主板等带标签的温度）
      const hwmons = await fsp.readdir('/sys/class/hwmon').catch(() => []);
      for (const hw of hwmons) {
        const dir = path.join('/sys/class/hwmon', hw);
        const chip = (await fsp.readFile(path.join(dir, 'name'), 'utf8').catch(() => '')).trim();
        const entries = await fsp.readdir(dir).catch(() => []);
        for (const e of entries) {
          if (!/^temp\d+_input$/.test(e)) continue;
          const v = parseInt((await fsp.readFile(path.join(dir, e), 'utf8').catch(() => '')).trim(), 10);
          if (!Number.isFinite(v)) continue;
          const labelFile = e.replace('_input', '_label');
          const label = (await fsp.readFile(path.join(dir, labelFile), 'utf8').catch(() => '')).trim();
          temps.push({ label: label || chip || hw, temp: +(v / 1000).toFixed(1) });
        }
      }
      // 兜底：thermal_zone
      if (temps.length === 0) {
        const zones = await fsp.readdir('/sys/class/thermal').catch(() => []);
        for (const z of zones) {
          if (!/^thermal_zone\d+$/.test(z)) continue;
          const v = parseInt(
            (await fsp.readFile(path.join('/sys/class/thermal', z, 'temp'), 'utf8').catch(() => '')).trim(),
            10
          );
          if (!Number.isFinite(v)) continue;
          const type = (await fsp.readFile(path.join('/sys/class/thermal', z, 'type'), 'utf8').catch(() => '')).trim();
          temps.push({ label: type || z, temp: +(v / 1000).toFixed(1) });
        }
      }
    } catch { /* ignore */ }
    return temps;
  }
  // Windows：尝试 ACPI 温度（PowerShell CIM），多数环境拿不到则返回空
  try {
    const out = await runCmd(
      'powershell',
      ['-NoProfile', '-NonInteractive', '-Command',
        'Get-CimInstance -Namespace root/wmi -ClassName MSAcpi_ThermalZoneTemperature -ErrorAction Stop | ForEach-Object { $_.CurrentTemperature }'],
      5000
    );
    if (out) {
      for (const line of out.split('\n')) {
        const m = line.match(/\d{3,}/);
        if (m) {
          const c = +(parseInt(m[0], 10) / 10 - 273.15).toFixed(1);
          if (c > -50 && c < 150) temps.push({ label: 'ACPI Thermal Zone', temp: c });
        }
      }
    }
  } catch { /* ignore */ }
  return temps;
}

/** Linux /proc/self/mountinfo 中一条挂载记录（仅取设备名与文件系统类型） */
interface MountMeta {
  mountPoint: string;
  fsType: string;
  source: string;
}

/** mountinfo 对空格等字符做八进制转义（\040），展示前还原 */
function unescapeMountField(s: string): string {
  return s.replace(/\\([0-7]{3})/g, (_, oct: string) => String.fromCharCode(parseInt(oct, 8)));
}

async function readLinuxMountTable(): Promise<MountMeta[]> {
  const txt = await fsp.readFile('/proc/self/mountinfo', 'utf8').catch(() => '');
  const out: MountMeta[] = [];
  for (const line of txt.split('\n')) {
    if (!line) continue;
    const sep = line.indexOf(' - ');
    if (sep < 0) continue;
    const left = line.slice(0, sep).split(' ');
    const right = line.slice(sep + 3).split(' ');
    if (left.length < 5 || right.length < 2) continue;
    out.push({
      mountPoint: unescapeMountField(left[4]),
      fsType: unescapeMountField(right[0]),
      source: unescapeMountField(right[1]),
    });
  }
  return out;
}

function matchMountMeta(target: string, table: MountMeta[]): MountMeta | null {
  const norm = path.resolve(target);
  let best: MountMeta | null = null;
  for (const m of table) {
    const mp = m.mountPoint;
    const matched = mp === '/' || norm === mp || norm.startsWith(mp.endsWith(path.sep) ? mp : mp + path.sep);
    if (matched && (!best || mp.length > best.mountPoint.length)) best = m;
  }
  return best;
}

/** Windows 盘符 → 文件系统类型（只查 DeviceID/FileSystem，失败返回空表） */
async function readWindowsVolumes(): Promise<Map<string, string>> {
  const out = await runCmd(
    'powershell',
    ['-NoProfile', '-NonInteractive', '-Command',
      'Get-CimInstance Win32_LogicalDisk | ForEach-Object { "$($_.DeviceID)|$($_.FileSystem)" }'],
    5000
  );
  const map = new Map<string, string>();
  if (!out) return map;
  for (const line of out.split('\n')) {
    const [dev, fsType] = line.trim().split('|');
    if (dev) map.set(dev.toUpperCase(), (fsType || '').trim());
  }
  return map;
}

async function readDisks(): Promise<DiskInfo[]> {
  const disks: DiskInfo[] = [];
  const isWin = os.platform() === 'win32';
  const mountTable = IS_LINUX ? await readLinuxMountTable() : [];
  const winVols = isWin ? await readWindowsVolumes() : null;
  for (const mount of cfg.diskMounts) {
    // 尽力补充设备名 / 文件系统类型；拿不到就不返回对应字段，前端显示破折号
    let meta: Pick<DiskInfo, 'device' | 'fsType'> = {};
    if (IS_LINUX) {
      const m = matchMountMeta(mount, mountTable);
      if (m) meta = { device: m.source || undefined, fsType: m.fsType || undefined };
    } else if (winVols) {
      const root = path.parse(path.resolve(mount)).root;
      const dev = root.slice(0, 2).toUpperCase();
      if (dev) meta = { device: dev, fsType: winVols.get(dev) || undefined };
    }
    try {
      const s = await fsp.statfs(mount);
      const bsize = s.bsize || 1;
      const total = s.blocks * bsize;
      const free = s.bavail * bsize; // 可供普通用户使用
      const used = total - free;
      disks.push({
        mount,
        total,
        free,
        used,
        usagePct: total ? +((used / total) * 100).toFixed(1) : 0,
        ...meta,
      });
    } catch {
      disks.push({ mount, total: 0, free: 0, used: 0, usagePct: 0, error: 'Unreadable', ...meta });
    }
  }
  return disks;
}

async function readDocker(): Promise<DockerInfo> {
  const psOut = await runCmd('docker', [
    'ps', '--format', '{{.ID}}|{{.Names}}|{{.Image}}|{{.Status}}',
  ]);
  if (psOut === null) {
    return { available: false, containers: [], error: 'Docker command unavailable or no permission' };
  }
  const containers: DockerContainerInfo[] = psOut
    .trim()
    .split('\n')
    .filter(Boolean)
    .map((l) => {
      const [id, name, image, status] = l.split('|');
      return { id, name, image, status };
    });
  const statsOut = await runCmd('docker', [
    'stats', '--no-stream', '--format',
    '{{.Name}}|{{.CPUPerc}}|{{.MemUsage}}|{{.MemPerc}}|{{.NetIO}}|{{.BlockIO}}|{{.PIDs}}',
  ]);
  const statsMap: Record<string, { cpu: string; mem: string; memPct: string; net: string; block: string; pids: string }> = {};
  if (statsOut) {
    for (const l of statsOut.trim().split('\n').filter(Boolean)) {
      const [name, cpu, mem, memPct, net, block, pids] = l.split('|');
      statsMap[name] = { cpu, mem, memPct, net, block, pids };
    }
  }
  for (const c of containers) {
    Object.assign(c, statsMap[c.name] || { cpu: '-', mem: '-', memPct: '-', net: '-', block: '-', pids: '-' });
  }
  return { available: true, containers };
}

/* ---------------- 进程列表 ---------------- */
const CORE_COUNT = Math.max(1, os.cpus().length);
let prevProcCpu: Record<number, number> = {}; // pid -> 累计 CPU 秒（Windows 增量计算用）
let prevProcAt = 0;

/** 从命令行取展示名：首段 basename（去掉引号与尾部冒号），如 "nginx: master" -> "nginx" */
function processName(cmd: string): string {
  const first = (cmd.trim().split(/\s+/)[0] || cmd || '').replace(/^["']|["']$/g, '');
  const base = first.split(/[\\/]/).pop() || first;
  return base.replace(/:+$/, '') || base || '?';
}

/** ps STAT 首字母 → 统一状态词（Windows 侧输出同一套词，前端无需分平台） */
function psState(stat: string): string {
  switch ((stat || '').charAt(0).toUpperCase()) {
    case 'R': return 'running';
    case 'S': return 'sleeping';
    case 'I': return 'idle';
    case 'D': return 'waiting';
    case 'T': return 'stopped';
    case 'Z': return 'zombie';
    case 'X': return 'dead';
    default: return 'sleeping';
  }
}

async function readProcesses(): Promise<ProcessesInfo> {
  const topN = Math.max(1, parseInt(String(cfg.processTopN), 10) || 50);
  if (IS_LINUX) {
    // ps 直接输出累计 CPU%，按其排序；解析全量以得到真实总数，再截断 topN
    const out = await runCmd('ps', [
      '-eo', 'pid,user,pcpu,pmem,rss,etime,stat,args', '--sort=-pcpu', '--no-headers',
    ]);
    if (out === null) return { available: false, list: [], error: 'ps command unavailable' };
    const list: ProcessInfo[] = [];
    for (const line of out.split('\n')) {
      const m = line.match(/^\s*(\d+)\s+(\S+)\s+([\d.]+)\s+([\d.]+)\s+(\d+)\s+(\S+)\s+(\S+)\s*(.*)$/);
      if (!m) continue;
      const cmd = m[8] || m[2];
      list.push({
        pid: +m[1],
        user: m[2],
        cpuPct: +(+m[3]).toFixed(1),
        memPct: +(+m[4]).toFixed(1),
        mem: +m[5] * 1024, // kB -> B
        etime: m[6],
        cmd,
        name: processName(cmd),
        state: psState(m[7]),
      });
    }
    return { available: true, list: list.slice(0, topN), total: list.length };
  }

  // Windows：PowerShell 取全量进程累计 CPU 秒，两次采样差值折算 CPU%
  const script =
    'Get-Process | Where-Object { $_.CPU -ne $null } | ' +
    'ForEach-Object { "$($_.Id)|$($_.ProcessName)|$($_.CPU)|$($_.WorkingSet64)|$($_.Responding)" }';
  const out = await runCmd(
    'powershell',
    ['-NoProfile', '-NonInteractive', '-Command', script],
    15000
  );
  if (out === null) return { available: false, list: [], error: 'PowerShell process query failed' };
  const now = Date.now();
  const dtSec = prevProcAt ? Math.max(1, (now - prevProcAt) / 1000) : 0;
  const cur: Record<number, number> = {};
  const list: ProcessInfo[] = [];
  const totalMem = os.totalmem() || 1;
  for (const line of out.split('\n')) {
    const parts = line.trim().split('|');
    if (parts.length < 4) continue;
    const pid = +parts[0];
    const cpuSec = parseFloat(parts[2]);
    const ws = parseInt(parts[3], 10) || 0;
    if (!Number.isFinite(pid)) continue;
    cur[pid] = Number.isFinite(cpuSec) ? cpuSec : 0;
    let cpuPct = 0;
    if (dtSec > 0 && prevProcCpu[pid] != null) {
      const delta = cur[pid] - prevProcCpu[pid];
      if (delta > 0) cpuPct = +((delta / dtSec) * 100 / CORE_COUNT).toFixed(1);
    }
    const pname = parts[1] || '?';
    const responding = (parts[4] || '').trim().toLowerCase() !== 'false';
    list.push({
      pid,
      user: '-',
      cpuPct,
      memPct: +((ws / totalMem) * 100).toFixed(1),
      mem: ws,
      etime: '',
      cmd: pname,
      name: pname,
      // Windows 没有 ps STAT；用 Responding + 本轮 CPU 增量近似 running / sleeping
      state: !responding ? 'not responding' : cpuPct > 0 ? 'running' : 'sleeping',
    });
  }
  prevProcCpu = cur;
  prevProcAt = now;
  list.sort((a, b) => b.cpuPct - a.cpuPct || b.mem - a.mem);
  return { available: true, list: list.slice(0, topN), total: list.length };
}

/* ---------------- 状态快照与后台采样 ---------------- */

/* 局域网 IPv4 列表（排除回环与内部地址） */
function getLanIps(): string[] {
  const list: string[] = [];
  const nifs = os.networkInterfaces();
  for (const name of Object.keys(nifs || {})) {
    for (const n of nifs[name] || []) {
      if (n.family === 'IPv4' && !n.internal) list.push(n.address);
    }
  }
  return list;
}

/* 公网 IP 候选端点（依次尝试，取第一个可用） */
const WAN_IP_ENDPOINTS: string[] = [
  'https://api.ipify.org',
  'https://icanhazip.com',
  'https://ipinfo.io/ip',
];

/* 公网 IP：成功才写入，全部失败则静默等待下次重试 */
function fetchWanIp(): void {
  let idx = 0;
  const tryNext = (): void => {
    if (idx >= WAN_IP_ENDPOINTS.length) return;
    const url = WAN_IP_ENDPOINTS[idx++];
    const req = https.get(url, { timeout: 6000 }, (res: IncomingMessage) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (c: string) => {
        body += c;
        if (body.length > 64) req.destroy();
      });
      res.on('end', () => {
        const ip = body.trim();
        if (/^(\d{1,3}\.){3}\d{1,3}$/.test(ip)) state.host.wanIp = ip;
        else tryNext();
      });
    });
    req.on('error', tryNext);
    req.on('timeout', () => req.destroy());
  };
  tryNext();
}

const state: SystemState = {
  cpu: { usage: 0, cores: [], loadavg: null },
  mem: null,
  swap: null,
  temps: [],
  disks: [],
  docker: { available: false, containers: [], error: 'Collecting…' },
  processes: { available: false, list: [], error: 'Collecting…' },
  printer: { available: false, printers: [], activeJobs: [], history: [], error: 'Collecting…' },
  history: [], // 保留最近 1 小时原始采样点 {t, cpu, mem}（对外由 snapshotForClient 裁剪/分桶）
  host: {
    hostname: os.hostname(),
    platform: os.platform(),
    release: os.release(),
    arch: os.arch(),
    cpuModel: (os.cpus()[0] && os.cpus()[0].model) || '',
    cpuCount: os.cpus().length,
    totalMem: os.totalmem(),
    uptime: os.uptime(),
    lanIp: getLanIps(), // 局域网 IPv4 列表
    wanIp: null,        // 公网 IP，由 fetchWanIp 异步填充
  },
  collectedAt: null,
};

/** 后台采集间隔（与 startCollectTimers 的 collectCore 定时器共用） */
const COLLECT_MS = Math.max(500, cfg.collectInterval);
/** 内部 history 保留点数：覆盖 1 小时（500ms 极短间隔时上限 7200 点，约 1 小时） */
const HISTORY_LIMIT = Math.max(120, Math.min(7200, Math.ceil(3600_000 / COLLECT_MS) + 2));

async function collectCore(): Promise<void> {
  state.cpu = sampleCpu();
  const m = await readMem();
  state.mem = m.mem;
  state.swap = m.swap;
  const t = Date.now();
  state.collectedAt = t;
  state.history.push({
    t,
    cpu: state.cpu.usage,
    mem: state.mem ? state.mem.usagePct : 0,
  });
  const overflow = state.history.length - HISTORY_LIMIT;
  if (overflow > 0) state.history.splice(0, overflow);
}

/* ---------------- 进程刷新与结束 ---------------- */

/** 同一时间只跑一次进程采集（定时刷新与结束进程后的即时刷新共用，避免 prevProcCpu 竞态） */
let processRefresh: Promise<void> | null = null;
function refreshProcesses(): Promise<void> {
  if (!processRefresh) {
    processRefresh = readProcesses()
      .then((p) => {
        state.processes = p;
      })
      .catch(() => {
        /* 单次采集异常保留上一次快照，不清空列表 */
      })
      .finally(() => {
        processRefresh = null;
      });
  }
  return processRefresh;
}

/** 结束进程接口错误：code 供路由映射 HTTP 状态码 */
export class ProcessEndError extends Error {
  code: 'BAD_PID' | 'FORBIDDEN' | 'NOT_FOUND' | 'PERMISSION' | 'FAILED';

  constructor(message: string, code: ProcessEndError['code']) {
    super(message);
    this.name = 'ProcessEndError';
    this.code = code;
  }
}

/**
 * 结束指定 PID 的进程（Windows/Linux 共用：Windows 上 SIGTERM 等价于强制结束）。
 * 安全约束：拒绝非正整数、本服务自身、Linux PID 1 与 Windows System (PID 4)。
 */
async function endProcess(rawPid: unknown): Promise<{ ok: true; pid: number }> {
  const pid =
    typeof rawPid === 'number'
      ? rawPid
      : typeof rawPid === 'string' && /^\d+$/.test(rawPid.trim())
        ? Number(rawPid.trim())
        : NaN;
  if (!Number.isInteger(pid) || pid <= 0) {
    throw new ProcessEndError('Invalid process id', 'BAD_PID');
  }
  if (pid === process.pid) {
    throw new ProcessEndError('Cannot end the watchdog-os server process', 'FORBIDDEN');
  }
  if (pid <= 1 || (process.platform === 'win32' && pid === 4)) {
    throw new ProcessEndError('Cannot end a critical system process', 'FORBIDDEN');
  }
  try {
    process.kill(pid, 'SIGTERM');
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (code === 'ESRCH') throw new ProcessEndError('Process not found', 'NOT_FOUND');
    if (code === 'EPERM' || code === 'EACCES') throw new ProcessEndError('Permission denied', 'PERMISSION');
    throw new ProcessEndError('Could not end process', 'FAILED');
  }
  // 稍等进程退出后立即刷新服务端快照，让下一次轮询就能看到结果
  setTimeout(() => {
    void refreshProcesses();
  }, 250);
  return { ok: true, pid };
}

/* ---------------- 对外 metrics 快照 ---------------- */

/** 超过上限时按连续分段求均值降采样（保留最后时间戳） */
function downsampleHistory(points: MetricsSnapshot[], maxPoints: number): MetricsSnapshot[] {
  if (points.length <= maxPoints) return points.slice();
  const out: MetricsSnapshot[] = [];
  const size = points.length / maxPoints;
  for (let i = 0; i < maxPoints; i++) {
    const from = Math.floor(i * size);
    const to = Math.max(from + 1, Math.floor((i + 1) * size));
    const slice = points.slice(from, to);
    if (slice.length === 0) continue;
    let cpu = 0;
    let mem = 0;
    for (const p of slice) {
      cpu += p.cpu;
      mem += p.mem;
    }
    out.push({
      t: slice[slice.length - 1].t,
      cpu: +(cpu / slice.length).toFixed(1),
      mem: +(mem / slice.length).toFixed(1),
    });
  }
  return out;
}

/** 按固定时间片分桶求均值；空桶跳过（前端按时间戳填补空档） */
function bucketHistory(
  points: MetricsSnapshot[],
  bucketMs: number,
  bucketCount: number,
  now: number
): MetricsSnapshot[] {
  const out: MetricsSnapshot[] = [];
  const start = now - bucketMs * bucketCount;
  for (let i = 0; i < bucketCount; i++) {
    const from = start + i * bucketMs;
    const to = from + bucketMs;
    let count = 0;
    let cpu = 0;
    let mem = 0;
    for (const p of points) {
      if (p.t > from && p.t <= to) {
        count++;
        cpu += p.cpu;
        mem += p.mem;
      }
    }
    if (count > 0) {
      out.push({ t: to, cpu: +(cpu / count).toFixed(1), mem: +(mem / count).toFixed(1) });
    }
  }
  return out;
}

/**
 * /api/metrics 的响应快照：保持 state 字段不变，内部分钟级原始 history 不外发——
 * history 只带最近 5 分钟（超过 300 点时降采样），history1h 为 30 个 2 分钟桶。
 */
function snapshotForClient(): ClientMetrics {
  const now = Date.now();
  const recent = state.history.filter((p) => p.t >= now - 5 * 60 * 1000);
  return {
    ...state,
    history: downsampleHistory(recent, 300),
    history1h: bucketHistory(state.history, 2 * 60 * 1000, 30, now),
  };
}

/** 启动全部后台采集定时器（入口调用一次；语义与原 server.js 模块加载期行为一致） */
function startCollectTimers(): void {
  collectCore();
  setInterval(collectCore, COLLECT_MS);
  readTemps().then((t) => (state.temps = t));
  setInterval(async () => (state.temps = await readTemps()), 5000);
  readDisks().then((d) => (state.disks = d));
  setInterval(async () => (state.disks = await readDisks()), 10000);
  readDocker().then((d) => (state.docker = d));
  setInterval(async () => (state.docker = await readDocker()), Math.max(2000, cfg.dockerInterval));
  void refreshProcesses();
  setInterval(() => {
    void refreshProcesses();
  }, Math.max(3000, cfg.processInterval));

  /* IP 刷新：启动即取，之后每 10 分钟同步一次（公网 IP 失败则下次自动重试） */
  fetchWanIp();
  setInterval(() => {
    state.host.lanIp = getLanIps();
    fetchWanIp();
  }, 600000);
}

export { state, startCollectTimers, snapshotForClient, endProcess };
