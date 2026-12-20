/**
 * 终端模块：ttyd 子进程生命周期管理（启动 / 退避重试 / WSL 清理）
 * 与零依赖代理（token HTTP 转发 + WS 裸 TCP 管道升级转发）。
 * 从 server.js 原样搬移（原 661-743、1077-1124 行）；
 * shutdown 所需的清理能力封装为 stopTerminal() / cleanupSync() 供入口调用。
 */
'use strict';

import * as fs from 'fs';
import * as http from 'http';
import * as net from 'net';
import * as os from 'os';
import * as path from 'path';
import { spawn } from 'child_process';
import type { ChildProcess, SpawnOptions } from 'child_process';
import type { IncomingMessage } from 'http';
import type { Socket } from 'net';
import { cfg, ROOT_DIR } from '../config';
import { send } from '../lib/http';
import type { Req, Res } from '../types';

/** 终端运行状态（ttyd 子进程存活 + 最近失败原因 + 当前 shell，供状态接口与前端状态栏） */
export interface TerminalStatus {
  enabled: boolean;
  ready: boolean;
  error: string;
  /** TTYD_ARGS 首项：Windows 默认 powershell.exe，Linux 默认 bash */
  shell: string;
  /** TTYD_ARGS 其余参数（如 -NoLogo / -l） */
  shellArgs: string[];
}

/** /token 代理返回的 token JSON 形状（字段由 ttyd 决定，这里描述共享契约） */
export interface TerminalTokenResult {
  token?: string;
  [key: string]: unknown;
}

let ttydProc: ChildProcess | null = null; // 当前 ttyd 子进程；null 表示未运行
let ttydLastError = '';       // 最近一次启动/退出失败原因（供接口提示与排错）
let ttydRetryTimer: NodeJS.Timeout | null = null; // 启动失败后的重试定时器
let ttydRetryDelay = 0;       // 当前重试退避间隔 ms（存活时间够长后重置）
let shuttingDown = false;     // 进程正在退出，停止子进程重试
const TTYD_RETRY_MIN = 5000;  // 重试退避下限 ms
const TTYD_RETRY_MAX = 60000; // 重试退避上限 ms

/**
 * 终端启动工作目录（TTYD_CWD）。
 * 未配置时用用户主目录（~/）；配置了就以配置为准，支持 ~ 与 ~/xxx 前缀。
 * 目录不存在或不是目录时 [warn] 并回退主目录 —— 否则 spawn 会 ENOENT 后无限退避重试。
 */
function resolveTerminalCwd(): string {
  const home = os.homedir();
  const raw = String(cfg.terminal.cwd || '').trim();
  if (!raw) return home;
  let p = raw;
  if (p === '~') p = home;
  else if (p.startsWith('~/') || p.startsWith('~\\')) p = path.join(home, p.slice(2));
  p = path.resolve(p);
  try {
    if (!fs.statSync(p).isDirectory()) throw new Error('不是目录');
    return p;
  } catch {
    console.warn(`[warn] 终端工作目录 "${p}" 不存在或不是目录，回退用户主目录 ${home}`);
    return home;
  }
}

/**
 * ttyd 子进程的环境：剔除宿主环境里可能存在的 HOST（避免 shell 的 HOST 参数被覆盖）。
 * zsh 的 HOST 特殊参数优先取同名环境变量，若被写成监听地址，提示符 / OSC 标题的主机名
 * 会变成按首个点截断后的值（真实主机名只在 gethostname() 里）。
 */
function terminalEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  delete env.HOST;
  return env;
}

/** 单引号安全包裹（WSL 侧是 shell 语义，路径可能含空格 / 特殊字符） */
function shQuote(s: string): string {
  return "'" + String(s).replace(/'/g, "'\\''") + "'";
}

/** WSL 模式的启动命令：先清理 WSL 内残留的 ttyd，切到目标目录，再以登录环境拉起（~/.profile 的 PATH 生效）；
 *  -W 开启可写（ttyd 1.7.x 起默认只读模式，不加则键盘输入无效）。
 *  目录在 WSL 内解析：未配置 / ~ 交给 $HOME，配置值按原样 cd（失败回退 $HOME，不影响终端可用性）。 */
function wslTtydCmd(): string {
  const raw = String(cfg.terminal.cwd || '').trim();
  const cd = !raw || raw === '~' ? 'cd "$HOME"' : `cd ${shQuote(raw)} 2>/dev/null || cd "$HOME"`;
  return `pkill -x ttyd 2>/dev/null; ${cd}; exec ttyd -W "$@"`;
}

/** 实际使用的后端：auto 在 Windows（非 WSL）走 ConPTY 原生 PTY，其余平台走 ttyd */
function resolveBackend(): 'ttyd' | 'native' {
  const raw = cfg.terminal.backend;
  if (raw === 'ttyd' || raw === 'native') return raw;
  return process.platform === 'win32' && !cfg.terminal.wsl ? 'native' : 'ttyd';
}

/**
 * 拉起终端子进程（仅监听 127.0.0.1）。
 * native：Node + node-pty(ConPTY) 的 ttyd 协议兼容服务；ttyd：外部 ttyd 二进制。
 * 失败不永久禁用终端：记录原因并退避重试（端口被占用 / 后端缺失等场景可自愈）。
 */
function startTtyd(): void {
  if (!cfg.terminal.enabled || shuttingDown || ttydProc) return;
  const backend = resolveBackend();
  let cmd = cfg.terminal.ttydPath;
  let args = ['-i', '127.0.0.1', '-p', String(cfg.terminal.ttydPort), ...cfg.terminal.ttydArgs];
  const isWsl = cfg.terminal.wsl && process.platform === 'win32';
  const cwd = resolveTerminalCwd();
  if (backend === 'native') {
    // 与 tsc 产物同目录：dev 下只有 .ts（用 --import tsx 直跑），build 后用 .js
    const js = path.join(__dirname, 'native-terminal.js');
    const ts = path.join(__dirname, 'native-terminal.ts');
    const script = fs.existsSync(js) ? js : ts;
    cmd = process.execPath;
    args = [...(script === ts ? ['--import', 'tsx'] : []), script, '-i', '127.0.0.1',
      '-p', String(cfg.terminal.ttydPort), '--cwd', cwd, ...cfg.terminal.ttydArgs];
  } else if (isWsl) {
    // Windows 本地联调：经 WSL 运行 Linux 版 ttyd，WSL2 会把 WSL 内监听的端口
    // 自动转发到 Windows 的 127.0.0.1；经 bash 登录环境启动以保证 ~/.local/bin 下的 ttyd 可见。
    // 仅 Windows 生效：同一目录在 WSL 内运行时忽略该开关，走原生 ttyd。
    cmd = 'wsl.exe';
    args = ['-e', 'bash', '-lc', wslTtydCmd(), 'bash', ...args];
  }
  let proc: ChildProcess;
  try {
    // stderr 保留用于诊断（如端口冲突时的 "Address already in use"），stdout 丢弃
    // cwd 只在原生 ttyd 生效；WSL 模式的目录已由 wslTtydCmd() 在 WSL 内 cd 处理
    const spawnOpts: SpawnOptions = { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true, env: terminalEnv() };
    // native 子进程从项目根启动，才能解析 dev 的 --import tsx 与已装依赖；
    // 真正的 shell 工作目录通过 --cwd 传给它（见 native-terminal.ts）
    if (!isWsl) spawnOpts.cwd = backend === 'native' ? ROOT_DIR : cwd;
    proc = spawn(cmd, args, spawnOpts);
  } catch (e) {
    ttydLastError = (e as Error).message;
    console.warn('[warn] ttyd 启动失败，终端暂不可用，稍后重试:', (e as Error).message);
    scheduleTtydRetry();
    return;
  }
  ttydProc = proc;
  ttydLastError = '';
  const startedAt = Date.now();
  // stderr 透传做双重防御：父进程 stderr 管道异常（EPIPE 等）不得冒成未捕获异常打翻主服务
  proc.stderr!.on('data', (c: Buffer) => {
    try {
      process.stderr.write(`[${backend}] ` + c);
    } catch { /* 父进程 stderr 不可写：丢弃诊断输出，不影响 ttyd 生命周期与主服务 */ }
  });
  proc.stderr!.on('error', () => { /* stderr 管道错误忽略，避免冒泡为未捕获异常 */ });
  proc.on('error', (e: Error) => {
    if (ttydProc !== proc) return;
    ttydProc = null;
    ttydLastError = e.message;
    console.warn(`[warn] ${backend} 后端不可用（未安装或无法执行），终端暂不可用，稍后重试:`, e.message);
    scheduleTtydRetry();
  });
  proc.on('exit', (code: number | null, signal: NodeJS.Signals | null) => {
    if (ttydProc !== proc) return;
    ttydProc = null;
    ttydLastError = signal ? `被信号 ${signal} 终止` : `退出码 ${code}`;
    // 存活超 10s 视为正常启动过：重置退避，下次立刻重试；否则按启动失败继续退避
    if (Date.now() - startedAt > 10000) ttydRetryDelay = 0;
    console.warn(
      `[warn] ${backend} 进程退出（${ttydLastError}），终端暂不可用，稍后重试` +
        `（请确认端口 ${cfg.terminal.ttydPort} 未被占用）`
    );
    scheduleTtydRetry();
  });
  console.log(
    `[sysprobe] 终端已拉起（${backend}）: 127.0.0.1:${cfg.terminal.ttydPort}  cwd=${isWsl ? cfg.terminal.cwd || '~' : cwd}  args=${args.join(' ')}`
  );
}

/** ttyd 启动失败时按退避策略重试（5s 起，上限 60s） */
function scheduleTtydRetry(): void {
  if (!cfg.terminal.enabled || shuttingDown || ttydRetryTimer) return;
  ttydRetryDelay = ttydRetryDelay ? Math.min(ttydRetryDelay * 2, TTYD_RETRY_MAX) : TTYD_RETRY_MIN;
  ttydRetryTimer = setTimeout(() => {
    ttydRetryTimer = null;
    startTtyd();
  }, ttydRetryDelay);
  ttydRetryTimer.unref?.();
}

/** WSL 模式兜底：终止 Windows 侧 wsl.exe 不保证 WSL 内 ttyd 退出，需显式清理 Linux 侧进程 */
function killWslTtyd(): void {
  if (process.platform !== 'win32') return;
  try {
    spawn('wsl.exe', ['-e', 'pkill', '-x', 'ttyd'], { stdio: 'ignore', windowsHide: true });
  } catch { /* 清理失败忽略 */ }
}

/** 终端是否就绪（ttyd 子进程存活）；路由据此区分 503 disabled / unavailable */
function ttydReady(): boolean {
  return !!ttydProc;
}

/** 最近一次启动/退出失败原因（供接口 detail 提示） */
function ttydError(): string {
  return ttydLastError;
}

/** 终端状态快照（GET /api/terminal/status 恒 200）；shell 来自 TTYD_ARGS，供前端状态栏显示 */
function terminalStatus(): TerminalStatus {
  const args = cfg.terminal.ttydArgs;
  return {
    enabled: !!cfg.terminal.enabled,
    ready: ttydReady(),
    error: ttydLastError,
    shell: args[0] || '',
    shellArgs: args.slice(1),
  };
}

/**
 * 退出前清理（SIGINT/SIGTERM）：停止重试定时器并 SIGTERM ttyd 子进程。
 * 行为与原 server.js 的 shutdown() 中 ttyd 段一致。
 */
function stopTerminal(): void {
  shuttingDown = true;
  if (ttydRetryTimer) {
    clearTimeout(ttydRetryTimer);
    ttydRetryTimer = null;
  }
  if (ttydProc) {
    ttydProc.kill('SIGTERM');
    if (cfg.terminal.wsl) killWslTtyd();
    ttydProc = null;
  }
}

/** process 'exit' 阶段的同步兜底清理（与原 exit handler 的 ttyd 段一致） */
function cleanupSync(): void {
  if (ttydProc) {
    ttydProc.kill('SIGTERM');
    if (cfg.terminal.wsl) killWslTtyd();
  }
}

/** HTTP 代理：/api/terminal/token → http://127.0.0.1:{port}/token */
function proxyTerminalToken(req: Req, res: Res): void {
  const up = http.request(
    { host: '127.0.0.1', port: cfg.terminal.ttydPort, path: '/token', method: 'GET', timeout: 5000 },
    (ur: IncomingMessage) => {
      const chunks: Buffer[] = [];
      ur.on('data', (c: Buffer) => chunks.push(c));
      ur.on('end', () => {
        let body = Buffer.concat(chunks).toString('utf8');
        try { body = JSON.stringify(JSON.parse(body) as TerminalTokenResult); } catch { /* 非 JSON 时透传原文 */ }
        send(res, ur.statusCode || 502, body, { 'Content-Type': 'application/json; charset=utf-8' });
      });
    }
  );
  up.on('error', () => send(res, 502, { error: 'ttyd unreachable' }));
  up.on('timeout', () => {
    up.destroy();
    send(res, 502, { error: 'ttyd timeout' });
  });
  up.end();
}

/**
 * WebSocket 升级代理：/api/terminal/ws → ttyd /ws
 * 校验鉴权后，改写请求行/Host 并向 ttyd / 浏览器双向转发原始字节（不解析载荷）。
 *
 * 保活心跳：空闲终端若链路上有反代 / 隧道，常被 60~100s 的 idle timeout 掐断。
 * 这里按 apps.terminal.heartbeatEnabled / heartbeatIntervalMs 定期向浏览器发送
 * 空载荷 Ping 帧（RFC 6455，服务端→客户端不加掩码），浏览器会自动回 Pong 并经管道
 * 回传 ttyd，双向都有流量。上行字节按 WS 帧边界跟踪，Ping 只落在帧与帧之间，
 * 不会插进正在转发的帧中间破坏帧结构。开关与间隔每轮读取 cfg，配置热更新后即时生效。
 */

/** RFC 6455 服务端→客户端空载荷 Ping 帧：FIN=1 + opcode=0x9，len=0 */
const WS_PING_FRAME = Buffer.from([0x89, 0x00]);
/** 握手响应头异常膨胀时的兜底上限 */
const MAX_UPSTREAM_HANDSHAKE_BYTES = 64 * 1024;
/** 心跳关闭期间轮询配置开关的间隔（热开启后无需重连） */
const HEARTBEAT_DISABLED_RECHECK_MS = 5000;

/** 读取 WS 帧头完整字节数（RFC 6455）；已读字节不足时返回 0 */
function wsHeaderLength(buf: Buffer, len: number): number {
  if (len < 2) return 0;
  const len7 = buf[1] & 0x7f;
  const ext = len7 === 126 ? 2 : len7 === 127 ? 8 : 0;
  const masked = (buf[1] & 0x80) !== 0;
  return 2 + ext + (masked ? 4 : 0);
}

/** 已完整读取帧头时，计算整帧字节数（帧头 + 载荷） */
function wsFrameLength(buf: Buffer, headerLen: number): number {
  const len7 = buf[1] & 0x7f;
  let payload = len7;
  if (len7 === 126) payload = buf.readUInt16BE(2);
  else if (len7 === 127) payload = Number(buf.readBigUInt64BE(2));
  return headerLen + payload;
}

function proxyTerminalWs(req: Req, clientSocket: Socket, search: string): void {
  let upstream: Socket | null = null;
  let closed = false;
  let heartbeatTimer: NodeJS.Timeout | null = null;
  let handshakeDone = false; // 上游 101 响应头已转发，后续字节按 WS 帧解析
  let handshakeBuf = Buffer.alloc(0);
  // 服务端→客户端帧边界状态：frameRemain>0 表示当前帧还差多少字节到达边界
  let frameRemain = 0;
  const hdrBuf = Buffer.alloc(14);
  let hdrLen = 0;
  let pingPending = false; // 到点发 Ping 但处在帧中间：等帧边界再发

  const atBoundary = (): boolean => frameRemain === 0 && hdrLen === 0;

  /** 仅按长度跟踪帧边界，不解析载荷；与转发使用同一份字节流 */
  const trackFrames = (chunk: Buffer): void => {
    let off = 0;
    while (off < chunk.length) {
      if (frameRemain > 0) {
        const take = Math.min(frameRemain, chunk.length - off);
        frameRemain -= take;
        off += take;
        continue;
      }
      hdrBuf[hdrLen++] = chunk[off++];
      const hl = wsHeaderLength(hdrBuf, hdrLen);
      if (hl > 0 && hdrLen === hl) {
        frameRemain = wsFrameLength(hdrBuf, hl) - hl;
        hdrLen = 0;
      }
    }
  };

  /** 写浏览器方向，保留 pipe 的背压语义：写满时暂停读取上游，排空后恢复 */
  const writeClient = (buf: Buffer): void => {
    if (closed || clientSocket.destroyed) return;
    if (!clientSocket.write(buf)) {
      upstream?.pause();
      clientSocket.once('drain', () => {
        if (!closed) upstream?.resume();
      });
    }
  };

  const writePing = (): void => {
    if (closed || clientSocket.destroyed) return;
    try {
      clientSocket.write(WS_PING_FRAME);
    } catch {
      /* 写失败由 close/error 触发 teardown */
    }
  };

  const scheduleHeartbeat = (): void => {
    if (closed) return;
    if (heartbeatTimer) clearTimeout(heartbeatTimer);
    const t = cfg.terminal;
    const delay = t.heartbeatEnabled
      ? Math.max(1000, t.heartbeatIntervalMs || 30000)
      : HEARTBEAT_DISABLED_RECHECK_MS;
    heartbeatTimer = setTimeout(() => {
      heartbeatTimer = null;
      if (closed) return;
      if (cfg.terminal.heartbeatEnabled) {
        // 帧边界立即发；正在转发某帧时挂起，等该帧转发完再发
        if (atBoundary()) writePing();
        else pingPending = true;
      }
      scheduleHeartbeat();
    }, delay);
    heartbeatTimer.unref?.();
  };

  /** 上游握手完成后的字节：先转发，再按最新边界状态补发挂起的 Ping */
  const forwardUpstreamChunk = (chunk: Buffer): void => {
    writeClient(chunk);
    trackFrames(chunk);
    if (pingPending && atBoundary()) {
      writePing();
      pingPending = false;
    }
  };

  const teardown = (): void => {
    if (closed) return;
    closed = true;
    if (heartbeatTimer) {
      clearTimeout(heartbeatTimer);
      heartbeatTimer = null;
    }
    clientSocket.destroy();
    upstream?.destroy();
  };

  upstream = net.connect(cfg.terminal.ttydPort, '127.0.0.1', () => {
    const h = Object.assign({}, req.headers);
    h.host = `127.0.0.1:${cfg.terminal.ttydPort}`;
    // 不向 ttyd 泄露任何会话凭据（纵深防御：服务端鉴权只用 Cookie，这些头本不该出现）
    delete h.cookie;
    delete h.authorization;
    delete h['x-auth-token'];
    let head = `GET /ws${search || ''} HTTP/1.1\r\n`;
    for (const [k, v] of Object.entries(h)) head += `${k}: ${v}\r\n`;
    head += '\r\n';
    upstream!.write(head);
    clientSocket.pipe(upstream!);
  });
  const up = upstream;
  up.on('data', (chunk: Buffer) => {
    if (closed) return;
    if (!handshakeDone) {
      handshakeBuf = handshakeBuf.length ? Buffer.concat([handshakeBuf, chunk]) : chunk;
      const idx = handshakeBuf.indexOf('\r\n\r\n');
      if (idx === -1) {
        if (handshakeBuf.length > MAX_UPSTREAM_HANDSHAKE_BYTES) teardown();
        return;
      }
      handshakeDone = true;
      const end = idx + 4;
      const headBytes = handshakeBuf.subarray(0, end);
      const rest = handshakeBuf.subarray(end);
      handshakeBuf = Buffer.alloc(0);
      writeClient(headBytes);
      if (rest.length) forwardUpstreamChunk(rest);
      scheduleHeartbeat();
      return;
    }
    forwardUpstreamChunk(chunk);
  });
  up.on('error', teardown);
  up.on('close', teardown);
  clientSocket.on('error', teardown);
  clientSocket.on('close', teardown);
}

export {
  startTtyd as startTerminal,
  stopTerminal,
  cleanupSync,
  ttydReady,
  ttydError,
  terminalStatus,
  proxyTerminalToken,
  proxyTerminalWs,
};
