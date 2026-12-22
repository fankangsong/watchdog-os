/**
 * Camera API：服务端摄像头采集（仅 Linux V4L2；基于系统 ffmpeg，零 npm 运行时依赖）。
 *
 * 单个 CameraManager 独占摄像头设备：
 *  - 预览：ffmpeg 输出 mpjpeg → 解析完整 JPEG 帧 → 缓存最新帧并广播给所有
 *    multipart/x-mixed-replace 观看者（浏览器 <img> 原生刷新）。无观看者后按
 *    apps.camera.streamIdleMs 自动结束 ffmpeg，释放 /dev/video0。
 *  - 拍照：默认把最新预览帧直接落盘（零停顿）；highQualityPhoto=true 时短暂停预览，
 *    以 photoWidth x photoHeight 抓单帧后恢复预览。
 *  - 录像：单输入双输出（H.264+AAC mp4 + mpjpeg 继续供预览）；向 ffmpeg stdin 写 q
 *    优雅收尾，临时文件原子 rename 为最终文件。录像中禁止拍照与重复开始。
 *  - 相册 / 文件：照片存 ~/Pictures（IMG_YYYYMMDD_HHmmss.jpg），视频存 ~/Videos
 *    （VID_YYYYMMDD_HHmmss.mp4）；文件接口支持单段 Range 以便视频拖动播放。
 *
 * Windows 暂不兼容：status 返回 supported=false，采集类接口 503 UNSUPPORTED；
 * 相册/文件为纯文件操作，任意平台可用（便于本地测试与浏览既有目录）。
 */
'use strict';

import { execFile, spawn, type ChildProcess } from 'node:child_process';
import * as fs from 'node:fs';
import { promises as fsp } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { cfg } from '../config';
import { send } from '../lib/http';
import type { Req, Res } from '../types';

/* ---------- 常量与类型 ---------- */

const SUPPORTED = process.platform === 'linux';
const MJPEG_BOUNDARY = 'wdosframe';
const START_TIMEOUT_MS = 8000;
const STOP_TIMEOUT_MS = 6000;
const SNAPSHOT_TIMEOUT_MS = 10000;
const PROBE_TTL_MS = 10000;
/** 探测失败只短暂缓存：首次启动/负载抖动导致的偶发失败尽快自动恢复，不长时间卡在「FFmpeg Not Found」 */
const PROBE_FAIL_TTL_MS = 1500;
const DEVICE_TTL_MS = 5000;
const AUDIO_TTL_MS = 30000;
const PREVIEW_RETRY_MS = 1000;
const MAX_FRAME_BYTES = 8 * 1024 * 1024;
const MAX_PHOTO_BYTES = 16 * 1024 * 1024;
const MAX_VIEWER_BUFFER = 4 * 1024 * 1024;

/** 相册文件名：IMG_/VID_ + 本地时间 YYYYMMDD_HHmmss + 可选 _N 后缀（重名） */
const FILE_RE = /^(IMG|VID)_(\d{8})_(\d{6})(?:_(\d+))?\.(jpg|mp4)$/;

export interface CameraDevice {
  id: string;
  path: string;
  name: string;
}

export interface CameraItem {
  kind: 'photo' | 'video';
  name: string;
  size: number;
  mtime: number;
  url: string;
}

interface FfmpegProbe {
  available: boolean;
  bin: string;
  version: string;
  error: string;
}

interface RecordingResult {
  item: CameraItem | null;
  durationMs: number;
}

type Mode = 'idle' | 'preview' | 'recording';
type PipelineKind = 'preview' | 'recording';

interface Pipeline {
  proc: ChildProcess;
  kind: PipelineKind;
  stderr: string;
  stopRequested: boolean;
  finished: boolean;
  firstFrameDone: boolean;
  exited: Promise<void>;
  resolveExit: () => void;
  spawnError: CameraError | null;
  firstFrame: Promise<void>;
  onFirstFrame: (() => void) | null;
  onStartFail: ((e: Error) => void) | null;
}

interface RecordingState {
  name: string;
  path: string;
  tmpPath: string;
  startedAt: number;
  maxSeconds: number;
  pipeline: Pipeline;
  finalizePromise: Promise<RecordingResult> | null;
}

interface ResolvedMedia {
  dir: string;
  name: string;
  full: string;
  type: string;
}

/** Camera API 统一错误：携带 HTTP 状态码与可选机器码（BUSY 等供前端自动重试） */
class CameraError extends Error {
  status: number;
  code: string;
  constructor(status: number, message: string, code = '') {
    super(message);
    this.name = 'CameraError';
    this.status = status;
    this.code = code;
  }
}

/* ---------- 配置/路径辅助（全部按请求读取 cfg.camera，支持配置热更新） ---------- */

function trimStr(v: unknown): string {
  return typeof v === 'string' ? v.trim() : '';
}

function expandHome(p: string): string {
  if (!p) return p;
  if (p === '~' || p === '~/') return os.homedir();
  if (p.startsWith('~/') || p.startsWith('~\\')) return path.join(os.homedir(), p.slice(2));
  return p;
}

function ffmpegBin(): string {
  return trimStr(cfg.camera.ffmpegPath) || 'ffmpeg';
}

function photoDir(): string {
  return path.resolve(expandHome(trimStr(cfg.camera.photoDir)) || path.join(os.homedir(), 'Pictures'));
}

function videoDir(): string {
  return path.resolve(expandHome(trimStr(cfg.camera.videoDir)) || path.join(os.homedir(), 'Videos'));
}

function stampNow(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

function mediaUrl(kind: 'photo' | 'video', name: string): string {
  return `./api/camera/files/${kind}/${encodeURIComponent(name)}`;
}

async function itemFor(kind: 'photo' | 'video', name: string, full: string): Promise<CameraItem> {
  const st = await fsp.stat(full);
  return { kind, name, size: st.size, mtime: Math.floor(st.mtimeMs), url: mediaUrl(kind, name) };
}

/* ---------- 探测（短 TTL 缓存，?refresh=1 强制刷新） ---------- */

let ffmpegCache: { bin: string; at: number; value: FfmpegProbe } | null = null;

function probeFfmpeg(force = false): Promise<FfmpegProbe> {
  const bin = ffmpegBin();
  const ttl = ffmpegCache?.value.available ? PROBE_TTL_MS : PROBE_FAIL_TTL_MS;
  if (!force && ffmpegCache && ffmpegCache.bin === bin && Date.now() - ffmpegCache.at < ttl) {
    return Promise.resolve(ffmpegCache.value);
  }
  return new Promise<FfmpegProbe>((resolve) => {
    execFile(bin, ['-version'], { timeout: 3000, windowsHide: true }, (err, stdout, stderr) => {
      let value: FfmpegProbe;
      if (err) {
        const e = err as NodeJS.ErrnoException;
        const detail =
          e.code === 'ENOENT'
            ? `FFmpeg not found (${bin})`
            : String(stderr || '')
                .trim()
                .split(/\r?\n/)[0] || e.message || 'FFmpeg probe failed';
        value = { available: false, bin, version: '', error: detail };
      } else {
        const first = String(stdout || '').trim().split(/\r?\n/)[0] || '';
        const m = /ffmpeg version\s+(\S+)/i.exec(first);
        value = { available: true, bin, version: m ? m[1] : first, error: '' };
      }
      ffmpegCache = { bin, at: Date.now(), value };
      resolve(value);
    });
  });
}

let deviceCache: { at: number; value: CameraDevice[] } | null = null;
let v4l2Missing = false;

/** 用 v4l2-ctl 判断节点是否为真正的采集节点（metadata 节点没有格式条目） */
function probeFormats(dev: string): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    execFile('v4l2-ctl', ['-d', dev, '--list-formats'], { timeout: 2000, windowsHide: true }, (err, stdout) => {
      if (err) {
        const code = (err as NodeJS.ErrnoException).code;
        if (code === 'ENOENT') {
          v4l2Missing = true;
          resolve(true);
          return;
        }
        // 设备忙 / 权限 / 超时等异常保守保留节点（元数据节点正常返回 exit 0 且无 [0]: 条目，在成功分支过滤）
        resolve(true);
        return;
      }
      resolve(/^\s*\[0\]:\s/m.test(String(stdout || '')));
    });
  });
}

function discoverDevices(force = false): Promise<CameraDevice[]> {
  if (!SUPPORTED) return Promise.resolve([]);
  if (!force && deviceCache && Date.now() - deviceCache.at < DEVICE_TTL_MS) {
    return Promise.resolve(deviceCache.value);
  }
  return (async () => {
    const entries = await fsp.readdir('/dev').catch(() => [] as string[]);
    const nodes = entries
      .filter((n) => /^video\d+$/.test(n))
      .sort((a, b) => Number(a.slice(5)) - Number(b.slice(5)));
    const out: CameraDevice[] = [];
    v4l2Missing = false;
    for (const node of nodes) {
      const devPath = '/dev/' + node;
      let name = node;
      try {
        name = (await fsp.readFile(`/sys/class/video4linux/${node}/name`, 'utf8')).trim() || node;
      } catch {
        /* sysfs 读取失败：回退节点名 */
      }
      const keep = v4l2Missing ? true : await probeFormats(devPath);
      if (keep) out.push({ id: node, path: devPath, name });
    }
    deviceCache = { at: Date.now(), value: out };
    return out;
  })();
}

let audioCache: { at: number; value: string } | null = null;

function discoverAudioDevice(force = false): Promise<string> {
  const configured = trimStr(cfg.camera.audioDevice);
  if (configured) return Promise.resolve(configured);
  if (!SUPPORTED) return Promise.resolve('');
  if (!force && audioCache && Date.now() - audioCache.at < AUDIO_TTL_MS) {
    return Promise.resolve(audioCache.value);
  }
  return new Promise<string>((resolve) => {
    execFile('arecord', ['-l'], { timeout: 2000, windowsHide: true }, (err, stdout) => {
      let value = '';
      if (!err) {
        const m = /card\s+(\d+):[^\n]*?device\s+(\d+):/.exec(String(stdout || ''));
        if (m) value = `plughw:${m[1]},${m[2]}`;
      }
      audioCache = { at: Date.now(), value };
      resolve(value);
    });
  });
}

async function effectiveDevice(force = false): Promise<string> {
  const configured = trimStr(cfg.camera.device);
  if (configured) return expandHome(configured);
  const devices = await discoverDevices(force);
  return devices[0]?.path || '/dev/video0';
}

/* ---------- MJPEG 帧解析器 ---------- */

/**
 * 解析 ffmpeg `-f mpjpeg` 输出：每帧为
 *   --ffmpeg\r\n...Content-Length: N\r\n\r\n<N 字节 JPEG>\r\n
 * 只回调校验过 SOI（FF D8）的完整帧；buffer 超限时丢弃防失控。
 */
function createMjpegParser(onFrame: (frame: Buffer) => void): (chunk: Buffer) => void {
  let buf: Buffer = Buffer.alloc(0);
  const HEADER_END = Buffer.from('\r\n\r\n', 'latin1');
  const BOUNDARY_MARK = Buffer.from('\r\n--', 'latin1');
  return (chunk: Buffer) => {
    buf = buf.length ? Buffer.concat([buf, chunk]) : chunk;
    if (buf.length > MAX_FRAME_BYTES) buf = Buffer.alloc(0);
    for (;;) {
      if (buf.length < 2) return;
      // 对齐到边界行（以 -- 开头）
      if (!(buf[0] === 0x2d && buf[1] === 0x2d)) {
        const idx = buf.indexOf(BOUNDARY_MARK);
        if (idx < 0) {
          if (buf.length > 2) buf = buf.subarray(buf.length - 2);
          return;
        }
        buf = buf.subarray(idx + 2); // 指向 '--'
        continue;
      }
      const hEnd = buf.indexOf(HEADER_END);
      if (hEnd < 0) return; // 等待完整头部
      const header = buf.subarray(0, hEnd).toString('latin1');
      const m = /content-length:\s*(\d+)/i.exec(header);
      if (!m) {
        const idx = buf.indexOf(BOUNDARY_MARK, 2);
        if (idx < 0) {
          if (buf.length > 2) buf = buf.subarray(buf.length - 2);
          return;
        }
        buf = buf.subarray(idx + 2);
        continue;
      }
      const len = Number(m[1]);
      if (!Number.isFinite(len) || len <= 0 || len > MAX_FRAME_BYTES) {
        const idx = buf.indexOf(BOUNDARY_MARK, 2);
        if (idx < 0) {
          buf = Buffer.alloc(0);
          return;
        }
        buf = buf.subarray(idx + 2);
        continue;
      }
      const frameStart = hEnd + 4;
      if (buf.length < frameStart + len) return; // 等待完整帧
      const frame = Buffer.from(buf.subarray(frameStart, frameStart + len));
      buf = buf.subarray(frameStart + len);
      if (buf.length >= 2 && buf[0] === 0x0d && buf[1] === 0x0a) buf = buf.subarray(2);
      if (frame.length >= 2 && frame[0] === 0xff && frame[1] === 0xd8) onFrame(frame);
    }
  };
}

/* ---------- 错误映射 ---------- */

function mapSpawnError(err: NodeJS.ErrnoException): CameraError {
  if (err.code === 'ENOENT') return new CameraError(503, 'FFmpeg is not available on the server', 'FFMPEG_MISSING');
  if (err.code === 'EACCES' || err.code === 'EPERM') {
    return new CameraError(503, 'FFmpeg is not executable', 'FFMPEG_MISSING');
  }
  return new CameraError(500, err.message || 'Could not start FFmpeg', 'FAILED');
}

function mapFfmpegError(stderr: string, fallback: string): CameraError {
  const text = `${stderr}\n${fallback}`;
  if (/Device or resource busy/i.test(text)) {
    return new CameraError(409, 'Camera is busy (in use by another process)', 'BUSY');
  }
  if (/Permission denied/i.test(text)) {
    return new CameraError(403, 'Camera device is not readable', 'PERMISSION');
  }
  if (/No such file or directory|Cannot open video device|No such device/i.test(text)) {
    return new CameraError(503, 'Camera device not found', 'NO_DEVICE');
  }
  const last =
    stderr
      .trim()
      .split(/\r?\n/)
      .filter(Boolean)
      .pop() ||
    fallback ||
    'Camera operation failed';
  return new CameraError(500, last, 'FAILED');
}

/* ---------- 管线参数 ---------- */

function buildPreviewArgs(device: string): string[] {
  const c = cfg.camera;
  return [
    '-hide_banner', '-loglevel', 'error',
    '-f', 'v4l2', '-input_format', 'mjpeg',
    '-video_size', `${c.width}x${c.height}`, '-framerate', String(c.fps),
    '-i', device,
    '-an', '-c:v', 'mjpeg', '-q:v', String(c.quality),
    '-f', 'mpjpeg', 'pipe:1',
  ];
}

function buildRecordingArgs(device: string, tmpPath: string, audioDevice: string): string[] {
  const c = cfg.camera;
  const withAudio = c.recordAudio && !!audioDevice;
  const args = [
    '-hide_banner', '-loglevel', 'error',
    '-f', 'v4l2', '-input_format', 'mjpeg',
    '-video_size', `${c.width}x${c.height}`, '-framerate', String(c.fps),
    '-i', device,
  ];
  if (withAudio) args.push('-thread_queue_size', '512', '-f', 'alsa', '-i', audioDevice);
  args.push('-map', '0:v:0');
  if (withAudio) args.push('-map', '1:a:0');
  args.push('-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p');
  if (withAudio) args.push('-c:a', 'aac', '-b:a', '96k', '-shortest');
  args.push('-movflags', '+faststart', tmpPath);
  args.push('-map', '0:v:0', '-an', '-c:v', 'mjpeg', '-q:v', String(c.quality), '-f', 'mpjpeg', 'pipe:1');
  return args;
}

function buildSnapshotArgs(device: string): string[] {
  const c = cfg.camera;
  return [
    '-hide_banner', '-loglevel', 'error',
    '-f', 'v4l2', '-input_format', 'mjpeg',
    '-video_size', `${c.photoWidth}x${c.photoHeight}`, '-framerate', String(c.fps),
    '-i', device,
    '-frames:v', '1', '-an', '-c:v', 'mjpeg', '-q:v', '2',
    '-f', 'image2pipe', 'pipe:1',
  ];
}

/* ---------- CameraManager 状态 ---------- */

let current: Pipeline | null = null;
let mode: Mode = 'idle';
const viewers = new Set<Res>();
let lastFrame: Buffer | null = null;
let starting: Promise<void> | null = null;
let idleTimer: NodeJS.Timeout | null = null;
let recTimer: NodeJS.Timeout | null = null;
let recording: RecordingState | null = null;
let lastError = '';
let closing = false;

/* 串行锁：序列化 start/stop/photo/stream 启动等管理操作，避免并发争抢摄像头 */
let opChain: Promise<unknown> = Promise.resolve();
function exclusive<T>(fn: () => Promise<T>): Promise<T> {
  const run = opChain.then(fn, fn);
  opChain = run.then(
    () => {},
    () => {}
  );
  return run;
}

function assertCaptureReadyBase(): void {
  if (!cfg.camera.enabled) throw new CameraError(503, 'Camera disabled', 'DISABLED');
  if (!SUPPORTED) throw new CameraError(503, 'Camera is only supported on Linux servers', 'UNSUPPORTED');
}

function clearIdleTimer(): void {
  if (idleTimer) {
    clearTimeout(idleTimer);
    idleTimer = null;
  }
}

function scheduleIdleStop(): void {
  clearIdleTimer();
  const ms = Math.max(1000, Math.min(300000, Number(cfg.camera.streamIdleMs) || 15000));
  idleTimer = setTimeout(() => {
    idleTimer = null;
    if (closing || mode !== 'preview' || viewers.size > 0) return;
    void exclusive(() => stopPreviewLocked()).catch(() => {});
  }, ms);
}

function framePart(frame: Buffer): Buffer {
  const head = Buffer.from(
    `--${MJPEG_BOUNDARY}\r\nContent-Type: image/jpeg\r\nContent-Length: ${frame.length}\r\n\r\n`,
    'latin1'
  );
  return Buffer.concat([head, frame, Buffer.from('\r\n', 'latin1')]);
}

function broadcastFrame(frame: Buffer): void {
  if (viewers.size === 0) return;
  const part = framePart(frame);
  for (const res of Array.from(viewers)) {
    if (res.writableEnded || res.destroyed) {
      viewers.delete(res);
      continue;
    }
    // 慢客户端不无限堆积：缓冲过多时丢弃本帧
    if (res.writableLength > MAX_VIEWER_BUFFER) continue;
    try {
      res.write(part);
    } catch {
      viewers.delete(res);
      try {
        res.destroy();
      } catch {
        /* ignore */
      }
    }
  }
}

function attachViewer(res: Res): void {
  clearIdleTimer();
  res.writeHead(200, {
    'Content-Type': `multipart/x-mixed-replace; boundary=${MJPEG_BOUNDARY}`,
    'Cache-Control': 'no-store',
    Pragma: 'no-cache',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  if (typeof res.flushHeaders === 'function') res.flushHeaders();
  viewers.add(res);
  if (lastFrame) {
    try {
      res.write(framePart(lastFrame));
    } catch {
      viewers.delete(res);
      try {
        res.destroy();
      } catch {
        /* ignore */
      }
      return;
    }
  }
  res.on('close', () => {
    viewers.delete(res);
    if (viewers.size === 0 && mode === 'preview') scheduleIdleStop();
  });
  res.on('error', () => {
    viewers.delete(res);
  });
}

function waitExit(p: Pipeline, timeoutMs: number): Promise<void> {
  return new Promise<void>((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      try {
        p.proc.kill('SIGKILL');
      } catch {
        /* ignore */
      }
      setTimeout(finish, 2000).unref?.();
    }, timeoutMs);
    void p.exited.then(finish);
  });
}

function queuePreviewRestart(delayMs: number = PREVIEW_RETRY_MS): void {
  const t = setTimeout(() => {
    if (closing || viewers.size === 0 || recording) return;
    void exclusive(async () => {
      try {
        await ensurePreviewLocked();
      } catch (e) {
        lastError = e instanceof Error ? e.message : String(e);
      }
    }).catch(() => {});
  }, Math.max(0, delayMs));
  t.unref?.();
}

async function launchPipeline(kind: PipelineKind, args: string[]): Promise<Pipeline> {
  if (closing) throw new CameraError(503, 'Camera service is shutting down', 'FAILED');
  const probe = await probeFfmpeg();
  if (!probe.available) {
    lastError = probe.error;
    throw new CameraError(503, 'FFmpeg is not available on the server', 'FFMPEG_MISSING');
  }
  const bin = probe.bin;
  const child = spawn(bin, args, {
    stdio: kind === 'recording' ? ['pipe', 'pipe', 'pipe'] : ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  let resolveExit!: () => void;
  const exited = new Promise<void>((resolve) => {
    resolveExit = resolve;
  });
  const p: Pipeline = {
    proc: child,
    kind,
    stderr: '',
    stopRequested: false,
    finished: false,
    firstFrameDone: false,
    exited,
    resolveExit,
    spawnError: null,
    firstFrame: Promise.resolve(),
    onFirstFrame: null,
    onStartFail: null,
  };
  const parser = createMjpegParser((frame) => {
    lastFrame = frame;
    if (!p.firstFrameDone) {
      p.firstFrameDone = true;
      p.onFirstFrame?.();
    }
    broadcastFrame(frame);
  });
  child.stdout?.on('data', (chunk: Buffer) => {
    try {
      parser(chunk);
    } catch {
      /* 单帧解析异常忽略，等待后续帧 */
    }
  });
  child.stderr?.on('data', (chunk: Buffer) => {
    p.stderr = (p.stderr + chunk.toString('utf8')).slice(-4096);
  });
  child.on('error', (err: NodeJS.ErrnoException) => {
    p.spawnError = mapSpawnError(err);
    p.onStartFail?.(p.spawnError);
    void handlePipelineEnd(p, null, null);
  });
  child.on('close', (code: number | null, signal: NodeJS.Signals | null) => {
    void handlePipelineEnd(p, code, signal);
  });
  const firstFrame = new Promise<void>((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      p.stopRequested = true;
      try {
        child.kill('SIGKILL');
      } catch {
        /* ignore */
      }
      reject(new CameraError(504, 'Camera start timed out', 'TIMEOUT'));
    }, START_TIMEOUT_MS);
    p.onFirstFrame = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve();
    };
    p.onStartFail = (e: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(e);
    };
  });
  firstFrame.catch(() => {});
  p.firstFrame = firstFrame;
  current = p;
  return p;
}

async function handlePipelineEnd(
  p: Pipeline,
  code: number | null,
  signal: NodeJS.Signals | null
): Promise<void> {
  if (p.finished) return;
  p.finished = true;
  p.resolveExit();
  if (current === p) current = null;
  if (!p.firstFrameDone) {
    const err =
      p.spawnError ||
      mapFfmpegError(
        p.stderr,
        code != null ? `FFmpeg exited with code ${code}` : `FFmpeg exited${signal ? ` (${signal})` : ''}`
      );
    lastError = err.message;
    p.onStartFail?.(err);
  }
  if (p.kind === 'preview') {
    if (mode === 'preview' && !recording) {
      lastFrame = null;
      if (!p.stopRequested && viewers.size > 0 && !closing) {
        if (p.firstFrameDone) {
          lastError = p.stderr.trim() ? mapFfmpegError(p.stderr, 'Camera stream stopped').message : 'Camera stream stopped';
        }
        queuePreviewRestart();
      } else {
        mode = 'idle';
      }
    }
    return;
  }
  const rec = recording;
  if (rec && rec.pipeline === p) {
    if (!rec.finalizePromise) rec.finalizePromise = finishRecording(rec, p);
    rec.finalizePromise.catch((e: unknown) => {
      lastError = e instanceof Error ? e.message : String(e);
    });
  } else if (mode === 'recording' && !current) {
    mode = 'idle';
  }
}

async function stopPreviewLocked(): Promise<void> {
  clearIdleTimer();
  const p = current;
  if (!p || p.kind !== 'preview') return;
  p.stopRequested = true;
  try {
    p.proc.kill('SIGTERM');
  } catch {
    /* ignore */
  }
  await waitExit(p, 3000);
  if (mode === 'preview' && !current) mode = 'idle';
  lastFrame = null;
}

async function ensurePreviewLocked(): Promise<void> {
  assertCaptureReadyBase();
  if (current && current.kind === 'recording' && !current.finished) return; // 录像管线已带预览输出
  if (current && current.kind === 'preview' && !current.finished) {
    clearIdleTimer();
    return;
  }
  if (starting) return starting;
  clearIdleTimer();
  const probe = await probeFfmpeg();
  if (!probe.available) {
    lastError = probe.error;
    throw new CameraError(503, 'FFmpeg is not available on the server', 'FFMPEG_MISSING');
  }
  const device = await effectiveDevice();
  const task = (async () => {
    for (let attempt = 0; ; attempt++) {
      const p = await launchPipeline('preview', buildPreviewArgs(device));
      mode = 'preview';
      try {
        await p.firstFrame;
        break;
      } catch (e) {
        // 摄像头刚被上一管线释放或被短暂占用（BUSY）时在服务端内部快速重试，避免浏览器端闪现错误
        if (e instanceof CameraError && e.code === 'BUSY' && attempt < 2 && !closing) {
          await new Promise((r) => setTimeout(r, 400));
          if (closing) throw e;
          continue;
        }
        throw e;
      }
    }
    lastError = '';
  })();
  starting = task;
  try {
    await task;
  } catch (e) {
    lastError = e instanceof Error ? e.message : String(e);
    if (mode === 'preview' && !current) mode = 'idle';
    throw e;
  } finally {
    if (starting === task) starting = null;
  }
}

async function writePhotoFile(dir: string, jpeg: Buffer): Promise<{ name: string; full: string }> {
  await fsp.mkdir(dir, { recursive: true });
  const base = `IMG_${stampNow()}`;
  for (let i = 0; i < 100; i++) {
    const name = `${base}${i === 0 ? '' : '_' + i}.jpg`;
    const full = path.join(dir, name);
    try {
      await fsp.writeFile(full, jpeg, { flag: 'wx' });
      return { name, full };
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'EEXIST') continue;
      throw e;
    }
  }
  throw new CameraError(500, 'Could not allocate a file name', 'FAILED');
}

async function uniqueVideoName(dir: string): Promise<string> {
  const base = `VID_${stampNow()}`;
  for (let i = 0; i < 100; i++) {
    const name = `${base}${i === 0 ? '' : '_' + i}.mp4`;
    const exists = await fsp.stat(path.join(dir, name)).then(
      () => true,
      () => false
    );
    if (!exists) return name;
  }
  throw new CameraError(500, 'Could not allocate a file name', 'FAILED');
}

async function captureHighQualityPhotoLocked(): Promise<Buffer> {
  const hadViewers = viewers.size > 0;
  if (current && current.kind === 'preview') await stopPreviewLocked();
  const probe = await probeFfmpeg();
  if (!probe.available) {
    lastError = probe.error;
    throw new CameraError(503, 'FFmpeg is not available on the server', 'FFMPEG_MISSING');
  }
  const device = await effectiveDevice();
  try {
    return await new Promise<Buffer>((resolve, reject) => {
      const child = spawn(probe.bin, buildSnapshotArgs(device), {
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      });
      const chunks: Buffer[] = [];
      let size = 0;
      let stderr = '';
      let done = false;
      let timer: NodeJS.Timeout | undefined;
      const finishErr = (e: CameraError) => {
        if (done) return;
        done = true;
        if (timer) clearTimeout(timer);
        try {
          child.kill('SIGKILL');
        } catch {
          /* ignore */
        }
        lastError = e.message;
        reject(e);
      };
      timer = setTimeout(() => finishErr(new CameraError(504, 'Camera start timed out', 'TIMEOUT')), SNAPSHOT_TIMEOUT_MS);
      child.stdout?.on('data', (b: Buffer) => {
        size += b.length;
        if (size > MAX_PHOTO_BYTES) {
          finishErr(new CameraError(500, 'Snapshot is too large', 'FAILED'));
          return;
        }
        chunks.push(b);
      });
      child.stderr?.on('data', (b: Buffer) => {
        stderr = (stderr + b.toString('utf8')).slice(-4096);
      });
      child.on('error', (err: NodeJS.ErrnoException) => finishErr(mapSpawnError(err)));
      child.on('close', (code: number | null) => {
        if (done) return;
        done = true;
        if (timer) clearTimeout(timer);
        const buf = Buffer.concat(chunks);
        if (code !== 0 || buf.length < 2 || buf[0] !== 0xff || buf[1] !== 0xd8) {
          const err =
            code !== 0
              ? mapFfmpegError(stderr, `FFmpeg exited with code ${code ?? 'unknown'}`)
              : new CameraError(500, 'Camera returned no picture', 'FAILED');
          lastError = err.message;
          reject(err);
          return;
        }
        lastError = '';
        resolve(buf);
      });
    });
  } finally {
    if (hadViewers && !closing && mode !== 'recording' && viewers.size > 0) {
      try {
        await ensurePreviewLocked();
      } catch (e) {
        lastError = e instanceof Error ? e.message : String(e);
      }
    }
  }
}

async function takePhotoLocked(): Promise<CameraItem> {
  assertCaptureReadyBase();
  if (mode === 'recording' || recording) {
    throw new CameraError(409, 'Camera is recording', 'RECORDING');
  }
  const probe = await probeFfmpeg();
  if (!probe.available) {
    lastError = probe.error;
    throw new CameraError(503, 'FFmpeg is not available on the server', 'FFMPEG_MISSING');
  }
  const dir = photoDir();
  let jpeg: Buffer;
  if (cfg.camera.highQualityPhoto) {
    jpeg = await captureHighQualityPhotoLocked();
  } else {
    await ensurePreviewLocked();
    if (!lastFrame) throw new CameraError(500, 'No frame available yet', 'FAILED');
    jpeg = Buffer.from(lastFrame);
  }
  const { name, full } = await writePhotoFile(dir, jpeg);
  return itemFor('photo', name, full);
}

async function startRecordingLocked(): Promise<{ name: string; startedAt: number; maxSeconds: number }> {
  assertCaptureReadyBase();
  if (mode === 'recording' || recording) {
    throw new CameraError(409, 'Already recording', 'RECORDING');
  }
  const probe = await probeFfmpeg();
  if (!probe.available) {
    lastError = probe.error;
    throw new CameraError(503, 'FFmpeg is not available on the server', 'FFMPEG_MISSING');
  }
  const device = await effectiveDevice();
  const dir = videoDir();
  await fsp.mkdir(dir, { recursive: true });
  if (current && current.kind === 'preview') await stopPreviewLocked();
  const name = await uniqueVideoName(dir);
  const full = path.join(dir, name);
  const tmpPath = path.join(dir, `.${name}.tmp.mp4`);
  await fsp.unlink(tmpPath).catch(() => {});
  const audioDevice = cfg.camera.recordAudio ? await discoverAudioDevice() : '';
  const maxSeconds = cfg.camera.recordMaxSeconds;
  const startedAt = Date.now();
  let p: Pipeline | null = null;
  try {
    p = await launchPipeline('recording', buildRecordingArgs(device, tmpPath, audioDevice));
    mode = 'recording';
    await p.firstFrame;
  } catch (e) {
    if (p) {
      p.stopRequested = true;
      try {
        p.proc.kill('SIGKILL');
      } catch {
        /* ignore */
      }
      await waitExit(p, 2000);
    }
    await fsp.unlink(tmpPath).catch(() => {});
    if (mode === 'recording' && !recording) mode = 'idle';
    if (viewers.size > 0 && !closing) {
      try {
        await ensurePreviewLocked();
      } catch (err) {
        lastError = err instanceof Error ? err.message : String(err);
      }
    }
    throw e;
  }
  const rec: RecordingState = {
    name,
    path: full,
    tmpPath,
    startedAt,
    maxSeconds,
    pipeline: p,
    finalizePromise: null,
  };
  recording = rec;
  mode = 'recording';
  lastError = '';
  recTimer = setTimeout(() => {
    recTimer = null;
    void exclusive(() => stopRecordingLocked()).catch(() => {});
  }, Math.max(1, maxSeconds) * 1000);
  return { name, startedAt, maxSeconds };
}

async function finishRecording(rec: RecordingState, p: Pipeline): Promise<RecordingResult> {
  if (recTimer) {
    clearTimeout(recTimer);
    recTimer = null;
  }
  const durationMs = Math.max(0, Date.now() - rec.startedAt);
  let item: CameraItem | null = null;
  let failure: CameraError | null = null;
  try {
    const st = await fsp.stat(rec.tmpPath).catch(() => null);
    if (st && st.size > 0) {
      await fsp.rename(rec.tmpPath, rec.path);
      item = await itemFor('video', rec.name, rec.path);
    } else {
      await fsp.unlink(rec.tmpPath).catch(() => {});
      failure =
        p.spawnError ||
        (p.stderr.trim()
          ? mapFfmpegError(p.stderr, 'Recording failed')
          : new CameraError(500, 'Recording failed', 'FAILED'));
    }
  } catch (e) {
    failure = e instanceof CameraError ? e : new CameraError(500, e instanceof Error ? e.message : String(e), 'FAILED');
  }
  if (recording === rec) recording = null;
  if (mode === 'recording' && !current) mode = 'idle';
  lastFrame = null;
  // 录像结束后尽快恢复预览（立即排队，不等待失败重试退避）
  if (!closing && viewers.size > 0) queuePreviewRestart(0);
  if (failure) {
    lastError = failure.message;
    throw failure;
  }
  lastError = '';
  return { item, durationMs };
}

async function stopRecordingLocked(): Promise<RecordingResult> {
  const rec = recording;
  if (!rec) return { item: null, durationMs: 0 };
  if (recTimer) {
    clearTimeout(recTimer);
    recTimer = null;
  }
  const p = rec.pipeline;
  if (!p.finished) {
    p.stopRequested = true;
    try {
      p.proc.stdin?.write('q\n');
    } catch {
      /* stdin 已关闭则等待进程自行结束 */
    }
    await waitExit(p, STOP_TIMEOUT_MS);
  }
  const fin = rec.finalizePromise || (rec.finalizePromise = finishRecording(rec, p));
  return await fin;
}

/* ---------- 相册 / 文件 ---------- */

async function listAlbum(kind: 'photo' | 'video' | null): Promise<CameraItem[]> {
  const kinds: Array<'photo' | 'video'> = kind ? [kind] : ['photo', 'video'];
  const items: CameraItem[] = [];
  for (const k of kinds) {
    const dir = k === 'photo' ? photoDir() : videoDir();
    const names = await fsp.readdir(dir).catch(() => [] as string[]);
    for (const name of names) {
      if (name.startsWith('.')) continue;
      const m = FILE_RE.exec(name);
      if (!m) continue;
      if (k === 'photo' && (m[1] !== 'IMG' || m[5] !== 'jpg')) continue;
      if (k === 'video' && (m[1] !== 'VID' || m[5] !== 'mp4')) continue;
      const st = await fsp.stat(path.join(dir, name)).catch(() => null);
      if (!st || !st.isFile()) continue;
      items.push({ kind: k, name, size: st.size, mtime: Math.floor(st.mtimeMs), url: mediaUrl(k, name) });
    }
  }
  items.sort((a, b) => b.mtime - a.mtime || b.name.localeCompare(a.name));
  return items;
}

function resolveMedia(kind: string, rawName: string): ResolvedMedia | null {
  if (kind !== 'photo' && kind !== 'video') return null;
  let name = rawName;
  try {
    name = decodeURIComponent(rawName);
  } catch {
    return null;
  }
  const m = FILE_RE.exec(name);
  if (!m) return null;
  if (kind === 'photo' && (m[1] !== 'IMG' || m[5] !== 'jpg')) return null;
  if (kind === 'video' && (m[1] !== 'VID' || m[5] !== 'mp4')) return null;
  const dir = kind === 'photo' ? photoDir() : videoDir();
  const full = path.join(dir, name);
  if (path.dirname(full) !== dir) return null; // 名称正则已排除分隔符，双保险
  return { dir, name, full, type: kind === 'photo' ? 'image/jpeg' : 'video/mp4' };
}

async function serveMedia(req: Req, res: Res, media: ResolvedMedia): Promise<void> {
  const st = await fsp.stat(media.full).catch(() => null);
  if (!st || !st.isFile()) {
    send(res, 404, { error: 'File not found' });
    return;
  }
  const size = st.size;
  const rangeHeader = typeof req.headers.range === 'string' ? req.headers.range.trim() : '';
  let start = 0;
  let end = Math.max(0, size - 1);
  let partial = false;
  if (rangeHeader) {
    const bad = () => send(res, 416, { error: 'Invalid range' }, { 'Content-Range': `bytes */${size}` });
    const m = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader);
    if (!m) {
      bad();
      return;
    }
    const hasStart = m[1] !== '';
    const hasEnd = m[2] !== '';
    if ((!hasStart && !hasEnd) || size === 0) {
      bad();
      return;
    }
    if (!hasStart) {
      const suffix = Number(m[2]);
      if (!Number.isFinite(suffix) || suffix <= 0) {
        bad();
        return;
      }
      start = Math.max(0, size - suffix);
    } else {
      start = Number(m[1]);
      if (!Number.isFinite(start)) {
        bad();
        return;
      }
      if (hasEnd) {
        const e = Number(m[2]);
        if (!Number.isFinite(e) || e < start) {
          bad();
          return;
        }
        end = Math.min(e, size - 1);
      }
    }
    if (start < 0 || start >= size || end < start) {
      bad();
      return;
    }
    partial = true;
  }
  const headers: Record<string, string> = {
    'Content-Type': media.type,
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'no-store',
    'Content-Length': String(size === 0 ? 0 : end - start + 1),
  };
  if (partial) headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
  res.writeHead(partial ? 206 : 200, headers);
  if (size === 0) {
    res.end();
    return;
  }
  const stream = fs.createReadStream(media.full, { start, end });
  stream.on('error', () => {
    try {
      res.destroy();
    } catch {
      /* ignore */
    }
  });
  res.on('close', () => stream.destroy());
  stream.pipe(res);
}

/* ---------- 状态 ---------- */

async function buildStatus(force: boolean): Promise<Record<string, unknown>> {
  const c = cfg.camera;
  const [ffmpeg, devices] = await Promise.all([probeFfmpeg(force), discoverDevices(force)]);
  const audioDevice = await discoverAudioDevice(force);
  const configuredDevice = trimStr(c.device);
  const device = configuredDevice ? expandHome(configuredDevice) : devices[0]?.path || '/dev/video0';
  return {
    enabled: c.enabled,
    supported: SUPPORTED,
    ffmpeg,
    devices,
    device,
    state: mode === 'idle' ? 'idle' : mode === 'recording' ? 'recording' : 'streaming',
    preview: { width: c.width, height: c.height, fps: c.fps, quality: c.quality },
    audio: { enabled: c.recordAudio, available: !!audioDevice, device: audioDevice },
    recording: recording
      ? { name: recording.name, startedAt: recording.startedAt, maxSeconds: recording.maxSeconds }
      : null,
    viewers: viewers.size,
    dirs: { photos: photoDir(), videos: videoDir() },
    error: lastError,
  };
}

/* ---------- 路由 ---------- */

export async function cameraRoute(req: Req, res: Res, p: string, url: URL): Promise<void> {
  try {
    const method = req.method || 'GET';

    /* GET /api/camera/status：信息性接口恒 200（未启用 / 平台不支持 / ffmpeg 缺失也返回状态） */
    if (p === '/api/camera/status') {
      if (method !== 'GET') return send(res, 404, { error: 'not found' });
      const force = url.searchParams.get('refresh') === '1';
      return send(res, 200, await buildStatus(force));
    }

    /* GET /api/camera/stream：MJPEG 实时预览（先确保首帧成功再写响应头，失败可返回 JSON 错误） */
    if (p === '/api/camera/stream') {
      if (method !== 'GET') return send(res, 404, { error: 'not found' });
      assertCaptureReadyBase();
      let startErr: unknown = null;
      await exclusive(async () => {
        try {
          await ensurePreviewLocked();
        } catch (e) {
          startErr = e;
        }
      });
      if (startErr) throw startErr;
      if (res.writableEnded || res.destroyed) return;
      attachViewer(res);
      return;
    }

    /* POST /api/camera/photo：保存一张照片（即时=当前预览帧；高清=短暂停预览抓单帧） */
    if (p === '/api/camera/photo') {
      if (method !== 'POST') return send(res, 404, { error: 'not found' });
      const item = await exclusive(() => takePhotoLocked());
      return send(res, 200, { ok: true, item });
    }

    /* POST /api/camera/record/start、/stop */
    if (p === '/api/camera/record/start') {
      if (method !== 'POST') return send(res, 404, { error: 'not found' });
      const r = await exclusive(() => startRecordingLocked());
      return send(res, 200, { ok: true, ...r });
    }
    if (p === '/api/camera/record/stop') {
      if (method !== 'POST') return send(res, 404, { error: 'not found' });
      const r = await exclusive(() => stopRecordingLocked());
      return send(res, 200, { ok: true, ...r });
    }

    /* GET /api/camera/album：相册列表（纯文件操作，只要求 enabled） */
    if (p === '/api/camera/album') {
      if (method !== 'GET') return send(res, 404, { error: 'not found' });
      if (!cfg.camera.enabled) return send(res, 503, { error: 'Camera disabled' });
      const rawKind = url.searchParams.get('kind');
      if (rawKind !== null && rawKind !== 'photo' && rawKind !== 'video') {
        return send(res, 400, { error: 'Invalid kind' });
      }
      const items = await listAlbum(rawKind as 'photo' | 'video' | null);
      return send(res, 200, { items });
    }

    /* GET / DELETE /api/camera/files/:kind/:name：媒体文件读取（支持 Range）与删除 */
    const fm = /^\/api\/camera\/files\/(photo|video)\/([^/]+)$/.exec(p);
    if (fm) {
      if (!cfg.camera.enabled) return send(res, 503, { error: 'Camera disabled' });
      const media = resolveMedia(fm[1], fm[2]);
      if (!media) return send(res, 400, { error: 'Invalid file name' });
      if (method === 'GET') return serveMedia(req, res, media);
      if (method === 'DELETE') {
        try {
          await fsp.unlink(media.full);
        } catch (e) {
          if ((e as NodeJS.ErrnoException).code === 'ENOENT') return send(res, 404, { error: 'File not found' });
          throw e;
        }
        return send(res, 200, { ok: true });
      }
      return send(res, 404, { error: 'not found' });
    }

    return send(res, 404, { error: 'not found' });
  } catch (e) {
    if (res.headersSent) {
      try {
        res.destroy();
      } catch {
        /* ignore */
      }
      return;
    }
    if (e instanceof CameraError) {
      return send(res, e.status, { error: e.message, code: e.code });
    }
    return send(res, 500, { error: e instanceof Error ? e.message : String(e), code: 'FAILED' });
  }
}

/* ---------- 进程退出清理（同步兜底） ---------- */

export function stopCameraSync(): void {
  closing = true;
  clearIdleTimer();
  if (recTimer) {
    clearTimeout(recTimer);
    recTimer = null;
  }
  for (const v of Array.from(viewers)) {
    try {
      v.destroy();
    } catch {
      /* ignore */
    }
  }
  viewers.clear();
  const rec = recording;
  const p = current;
  if (p) {
    p.stopRequested = true;
    try {
      p.proc.kill('SIGKILL');
    } catch {
      /* ignore */
    }
  }
  current = null;
  mode = 'idle';
  recording = null;
  lastFrame = null;
  starting = null;
  if (rec) {
    try {
      fs.unlinkSync(rec.tmpPath);
    } catch {
      /* ignore */
    }
  }
  closing = false;
}
