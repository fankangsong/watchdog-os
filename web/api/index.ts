// 后端 API 封装：全部使用相对路径，兼容任意 basePath 部署
import { notifyUnauthorized } from '../common/session';

export interface HealthInfo {
  ok: boolean;
  basePath: string;
}

export type NoteColor = 'yellow' | 'white' | 'blue' | 'pink' | 'green';

export interface Note {
  id: string;
  content: string;
  color: NoteColor;
  pinned: boolean;
  alwaysOnTop: boolean;
  position: [number, number];
  size: [number, number];
  createdAt: number;
  updatedAt: number;
}

export async function fetchHealth(): Promise<HealthInfo> {
  const r = await fetch('./api/health');
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json() as Promise<HealthInfo>;
}

export class Unauthorized extends Error {
  constructor() {
    super('Unauthorized');
    this.name = 'Unauthorized';
  }
}

/**
 * 构造 401 异常并**同时通知会话失效**（清本地会话存储 + 回登录页）。
 * 所有鉴权接口的 401 都必须走这里，否则会出现「某个应用 401 了、界面却停在桌面」的半死状态。
 * 例外：`login()` 的 401 是「用户名或密码错误」，不是会话失效，不得调用本函数。
 */
function unauthorized(): Unauthorized {
  notifyUnauthorized();
  return new Unauthorized();
}

/** HTTP 非 2xx 错误：带 status 字段，便于调用方区分 403 等预期降级场景 */
export class HttpError extends Error {
  status: number;
  constructor(status: number) {
    super(`HTTP ${status}`);
    this.name = 'HttpError';
    this.status = status;
  }
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, init);
  if (r.status === 401) throw unauthorized();
  if (!r.ok) throw new HttpError(r.status);
  return r.json() as Promise<T>;
}

/**
 * 静默鉴权探测（App 启动时判断是否已登录）。
 * 专用公开接口 `/api/auth/check`：恒 200 + `{ authenticated }`，几十字节。
 * 不用受保护接口（曾是 `/api/metrics`）：那会 ① 让登录页访客每次打开都写一条 401 审计，
 * 把「自己刷新页面」混进撞库信号；② 已登录时白拉整份 metrics 响应体。
 * 不读 r.status===401 的语义，故不存在「401 → 全局登出 → 重载 → 再探测」的死循环风险；
 * 服务异常 / 网络异常一律按「已登录」处理，交由后续接口自然报错。
 */
export async function probeAuth(): Promise<boolean> {
  try {
    const r = await fetch('./api/auth/check');
    if (!r.ok) return true;
    const d = (await r.json()) as { authenticated?: boolean };
    return d.authenticated === true;
  } catch {
    return true;
  }
}

export interface HostInfo {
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

export interface TempItem {
  label: string;
  temp: number;
}

/** 对齐后端 server/api/metrics.ts readDisks()：{ mount, total, free, used, usagePct, device?, fsType?, error? } */
export interface DiskItem {
  mount: string;
  total: number;
  free: number;
  used: number;
  usagePct: number;
  /** statfs 读取失败时的降级标记（此时容量字段全为 0） */
  error?: string;
  /** 设备名（Linux 取 mountinfo source，Windows 为盘符如 D:）；拿不到时缺省 */
  device?: string;
  /** 文件系统类型（ext4 / xfs / NTFS …）；拿不到时缺省 */
  fsType?: string;
}

export interface Metrics {
  cpu: { usage: number; cores: number[]; loadavg: number[] | null };
  /** cached 仅 Linux 返回（Buffers + Cached + SReclaimable） */
  mem: { total: number; used: number; free: number; usagePct: number; cached?: number };
  swap: { total: number; used: number; usagePct: number } | null;
  temps: TempItem[];
  disks: DiskItem[];
  host: HostInfo;
  /** 最近 5 分钟采样点（超过 300 点时服务端会降采样），升序、最右为最新 */
  history: Array<{ t: number; cpu: number; mem: number }>;
  /** 最近 1 小时、每 2 分钟一桶的均值（空桶跳过）；用于 Monitor 的 1 Hour 范围 */
  history1h?: Array<{ t: number; cpu: number; mem: number }>;
}

export interface ProcItem {
  pid: number;
  user: string;
  cpuPct: number;
  mem: number;
  memPct: number;
  etime: string;
  cmd: string;
  /** 展示名（后端统一给出；缺失时前端从 cmd 推导） */
  name?: string;
  /** running / sleeping / idle / waiting / stopped / zombie / not responding */
  state?: string;
}

export interface Processes {
  available: boolean;
  list: ProcItem[];
  /** 进程总数（可能大于 list.length，list 按 CPU 取 top N） */
  total?: number | null;
  error?: string;
}

export const fetchMetrics = () => request<Metrics>('./api/metrics');
export const fetchProcesses = () => request<Processes>('./api/processes');

/** 结束进程（POST /api/processes/end）：失败时透出服务端可读 error（Permission denied 等） */
export async function endProcess(pid: number): Promise<{ ok: true; pid: number }> {
  const r = await fetch('./api/processes/end', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pid }),
  });
  if (r.status === 401) throw unauthorized();
  const data = (await r.json().catch(() => null)) as { ok?: boolean; pid?: number; error?: string } | null;
  if (!r.ok || !data?.ok) throw new Error(data?.error || `HTTP ${r.status}`);
  return { ok: true, pid: data.pid ?? pid };
}

/* ---------- 终端（ttyd，/api/terminal/*，复用 JWT Cookie 鉴权）---------- */

/** 获取终端（ttyd）访问令牌；503 + Terminal disabled 表示后端未启用终端功能 */
export async function getTerminalToken(): Promise<string> {
  const r = await fetch('./api/terminal/token');
  if (r.status === 401) throw unauthorized();
  if (r.status === 503) {
    const data = (await r.json().catch(() => null)) as { error?: string; detail?: string } | null;
    if (data?.error === 'Terminal disabled') throw new Error('Terminal disabled');
    // 后端已启用终端，但 ttyd 进程未就绪（未安装 / 端口冲突 / 退避重试中）
    throw new TerminalUnavailable(data?.detail || data?.error || 'ttyd 未运行');
  }
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const data = (await r.json()) as { token?: string };
  // ttyd 1.7+ 返回 { token }，旧版返回纯文本 token
  return data.token ?? (data as unknown as string);
}

/** 终端暂时不可用（ttyd 未就绪），与「未启用」区分，可由用户重试 */
export class TerminalUnavailable extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TerminalUnavailable';
  }
}

/** 终端状态信息接口：未启用 / 未就绪也返回 200，供界面显示当前 shell 与不可用原因 */
export interface TerminalStatus {
  enabled: boolean;
  ready: boolean;
  error: string;
  shell: string;
  shellArgs: string[];
}

export const fetchTerminalStatus = () => request<TerminalStatus>('./api/terminal/status');

export interface LoginResult {
  ok: boolean;
  expiresIn: number;
}

export async function login(username: string, password: string, remember: boolean): Promise<LoginResult> {
  const r = await fetch('./api/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password, remember }),
  });
  if (r.status === 401) throw new Error('Incorrect username or password');
  if (r.status === 400) throw new Error('Invalid username or device identifier required');
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json() as Promise<LoginResult>;
}

export async function logout(): Promise<void> {
  await fetch('./api/logout', { method: 'POST' }).catch(() => {});
}

/* ---------- 文件管理（/api/fs/*）---------- */

export type FsPreviewable = 'image' | 'pdf' | 'docx' | 'html' | 'text' | 'markdown' | 'none';

/** 目录条目（/api/fs/list 返回） */
export interface FsEntry {
  name: string;
  path: string;
  type: 'dir' | 'file';
  size: number;
  mtime: number;
  mode: string;
  previewable: FsPreviewable;
}

export interface FsListResult {
  path: string;
  roots: string[];
  entries: FsEntry[];
}

/** /api/fs/read 返回：tooLarge（超 2MB）或 binary（含 NUL 字节）时不含 content */
export interface FsReadResult {
  path: string;
  name: string;
  size: number;
  mtime: number;
  content?: string;
  tooLarge?: boolean;
  binary?: boolean;
}

const enc = encodeURIComponent;

export const fsList = (path: string) => request<FsListResult>(`./api/fs/list?path=${enc(path)}`);

export const fsRead = (path: string) => request<FsReadResult>(`./api/fs/read?path=${enc(path)}`);

/** create=1 时为「新建文件」语义：目标已存在返回 409，避免误覆盖 */
export const fsWrite = (path: string, content: string, create = false) =>
  request<{ ok: true; size: number; mtime: number }>(`./api/fs/write?path=${enc(path)}${create ? '&create=1' : ''}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    body: content,
  });

export const fsMkdir = (path: string) =>
  request<{ ok: true }>('./api/fs/mkdir', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path }),
  });

export const fsDelete = (path: string) =>
  request<{ ok: true }>('./api/fs/delete', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path }),
  });

export const fsRename = (path: string, name: string) =>
  request<{ ok: true; path: string }>('./api/fs/rename', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path, name }),
  });

/**
 * 复制文件/目录到目标目录（服务端递归复制）。
 * 同名不覆盖：服务端按 Finder 惯例自动追加 " copy" / " copy 2" 后缀，响应回传实际路径。
 */
export const fsCopy = (path: string, dir: string) =>
  request<{ ok: true; path: string; name: string }>('./api/fs/copy', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path, dir }),
  });

export const fsGetFavorites = () => request<{ favorites: string[] }>('./api/fs/favorites');

export const fsSetFavorites = (favorites: string[]) =>
  request<{ ok: true; favorites: string[] }>('./api/fs/favorites', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ favorites }),
  });

/** Editor 偏好（服务端持久化到 ~/.watchdog-os/data.json，跨浏览器/重部署生效）。
 *  PUT 为部分合并语义：仅传需要变更的字段，未传字段保留服务端原值。
 *  服务端只校验类型与长度，主题枚举由前端 EDITOR_THEMES 回退，字体族名由 pickEditorFont 校验。 */
export interface EditorServerPrefs {
  wordWrap?: boolean;
  showPreview?: boolean;
  showToolbar?: boolean;
  theme?: string;
  fontSize?: number;
  fontFamily?: string;
}

/** file 为服务端实际落盘路径（~/.watchdog-os/data.json），设置面板据此展示；PUT 不返回 */
export const prefsGetEditor = () => request<{ editor: EditorServerPrefs; file?: string }>('./api/prefs/editor');

export const prefsSetEditor = (editor: EditorServerPrefs) =>
  request<{ ok: true; editor: EditorServerPrefs }>('./api/prefs/editor', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ editor }),
  });

/** 服务端版本信息（About This System 窗口展示）：version / commit 为空串表示部署环境无法取得 */
export interface VersionInfo {
  version: string;
  commit: string;
  node: string;
  uptime: number;
}

export const fetchVersion = () => request<VersionInfo>('./api/version');

/** Files 偏好（服务端持久化到 ~/.watchdog-os/data.json 的 finder 键）。
 *  键缺失语义由前端决定：showFavoritesSidebar 缺省视为 true（首次打开即展开收藏夹侧栏） */
export interface FinderServerPrefs {
  showFavoritesSidebar?: boolean;
  showHiddenFiles?: boolean;
}

export const prefsGetFinder = () => request<{ finder: FinderServerPrefs }>('./api/prefs/finder');

export const prefsSetFinder = (finder: FinderServerPrefs) =>
  request<{ ok: true; finder: FinderServerPrefs }>('./api/prefs/finder', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ finder }),
  });

/** Terminal 偏好（服务端 ~/.watchdog-os/data.json 的 terminal 键，部分合并语义） */
export interface TerminalServerPrefs {
  /** 历史字体枚举 id（meslo / menlo / …；monaco 已下架，旧值回落默认），新设置只写 fontFamily，前端按此顺序回落 */
  font?: string;
  /** 屏幕配色 id（dark / light / amber / green），白名单由前端 THEME_OPTIONS 决定 */
  theme?: string;
  fontSize?: number;
  fontFamily?: string;
  copyOnSelect?: boolean;
  pasteOnRightClick?: boolean;
  cursorColor?: string;
  showScrollbar?: boolean;
  reduceMotion?: boolean;
}

export const prefsGetTerminal = () => request<{ terminal: TerminalServerPrefs; file?: string }>('./api/prefs/terminal');

export const prefsSetTerminal = (terminal: TerminalServerPrefs) =>
  request<{ ok: true; terminal: TerminalServerPrefs }>('./api/prefs/terminal', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ terminal }),
  });

/* ---------- 编辑器草稿（/api/drafts）：未保存内容的自动缓存 ---------- */

/** 源文件当前状态（服务端 stat 得出，只含元数据；列表里用来标「已变更 / 已删除」） */
export interface DraftDiskState {
  exists: boolean;
  mtime: number | null;
}

/** 列表条目：**不含正文**（正文可能 2MB，列表只读文件头） */
export interface DraftEntry {
  id: string;
  path: string;
  name: string;
  size: number;
  updatedAt: number;
  /** 草稿基于的磁盘 mtime；恢复时与当前 mtime 比对判断源文件是否已变 */
  baseMtime: number | null;
  disk: DraftDiskState;
}

export interface DraftFull extends DraftEntry {
  content: string;
}

export interface DraftListResult {
  drafts: DraftEntry[];
  limits: { maxBytes: number; maxEntries: number; retentionDays: number };
  dir: string;
}

export const draftsList = () => request<DraftListResult>('./api/drafts');

export const draftsGet = (id: string) => request<DraftFull>(`./api/drafts/${enc(id)}`);

/** 写入草稿（body 为 UTF-8 正文原文，与 /api/fs/write 同构）；baseMtime 供恢复时判断源文件是否已变 */
export const draftsPut = (path: string, content: string, baseMtime: number | null) =>
  request<{ ok: true; id: string; size: number; updatedAt: number; baseMtime: number | null }>(
    `./api/drafts?path=${enc(path)}${baseMtime != null ? `&baseMtime=${baseMtime}` : ''}`,
    { method: 'PUT', headers: { 'Content-Type': 'text/plain; charset=utf-8' }, body: content }
  );

/** 按路径删除（幂等）：保存成功 / 用户丢弃后调用，deleted=false 不算错误 */
export const draftsDeleteByPath = (path: string) =>
  request<{ ok: true; deleted: boolean }>(`./api/drafts?path=${enc(path)}`, { method: 'DELETE' });

export const draftsDeleteById = (id: string) =>
  request<{ ok: true; deleted: boolean }>(`./api/drafts/${enc(id)}`, { method: 'DELETE' });

export const draftsDeleteAll = () =>
  request<{ ok: true; deleted: number }>('./api/drafts', { method: 'DELETE' });

/* ---------- Editor 导出（Pandoc，/api/editor/export*）---------- */

/** 服务端探测结果：pandoc 是否可用、版本、PDF 引擎与可选格式 / 主题 */
export interface EditorExportStatus {
  available: boolean;
  path: string;
  version: string;
  error: string;
  pdfEngine: string;
  formats: Array<{ id: string; label: string; ext: string; available: boolean; note: string }>;
  themes: Array<{ id: string; label: string; description: string }>;
}

export interface EditorExportRequest {
  /** 当前编辑器正文（含未保存改动） */
  content: string;
  /** 当前打开文件路径（可选；用于相对图片资源与默认输出位置） */
  sourcePath?: string;
  format: string;
  theme: string;
  outputPath: string;
  overwrite?: boolean;
}

export interface EditorExportResult {
  ok: true;
  path: string;
  name: string;
  size: number;
  format: string;
  theme: string;
}

async function editorExportRequest<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, init);
  if (r.status === 401) throw unauthorized();
  const data = (await r.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!r.ok) throw new Error(data?.error || `HTTP ${r.status}`);
  return data as T;
}

export const fetchEditorExportStatus = (refresh = false) =>
  editorExportRequest<EditorExportStatus>(`./api/editor/export/status${refresh ? '?refresh=1' : ''}`);

export const exportEditorDocument = (body: EditorExportRequest, signal?: AbortSignal) =>
  editorExportRequest<EditorExportResult>('./api/editor/export', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  });

/** 图片内联预览地址；download=1 时走附件下载（HttpOnly Cookie 鉴权天然可用） */
export const fsRawUrl = (path: string, download = false) =>
  `./api/fs/raw?path=${enc(path)}${download ? '&download=1' : ''}`;

/** 服务端 HEIC/HEIF → JPEG 转换响应（转换器写入原文件同目录） */
export interface ConvertResultResponse {
  ok: true;
  path: string;
  name: string;
  size: number;
}

/** 服务端转换：保留后端 JSON 错误文案（409 'File already exists' 等由调用方判断） */
async function converterRequest<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, init);
  if (r.status === 401) throw unauthorized();
  if (!r.ok) {
    let msg = `HTTP ${r.status}`;
    try {
      const body = (await r.json()) as { error?: unknown; detail?: unknown };
      if (typeof body.error === 'string' && body.error) msg = body.error;
      else if (typeof body.detail === 'string' && body.detail) msg = body.detail;
    } catch {
      // 非 JSON 错误体：保留状态码文案
    }
    throw new Error(msg);
  }
  return r.json() as Promise<T>;
}

/** Converter：POST /api/converter/convert（服务端 ffmpeg；overwrite 由 409 确认后重试） */
export const convertHeic = (path: string, quality: string, overwrite = false, signal?: AbortSignal) =>
  converterRequest<ConvertResultResponse>('./api/converter/convert', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ path, quality, overwrite }),
    signal,
  });

/** 上传单个文件（XHR 以获得上传进度）；409 同名冲突时以 overwrite 重试 */
export function fsUpload(
  dir: string,
  file: File,
  overwrite = false,
  onProgress?: (loaded: number, total: number) => void
): { promise: Promise<{ ok: true; path: string; name: string; size: number }>; abort: () => void } {
  const xhr = new XMLHttpRequest();
  const promise = new Promise<{ ok: true; path: string; name: string; size: number }>((resolve, reject) => {
    xhr.open(
      'POST',
      `./api/fs/upload?path=${enc(dir)}&name=${enc(file.name)}${overwrite ? '&overwrite=1' : ''}`
    );
    xhr.responseType = 'json';
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress?.(e.loaded, e.total);
    };
    xhr.onload = () => {
      if (xhr.status === 401) return reject(unauthorized());
      const data = xhr.response as { ok?: boolean; error?: string; path?: string; name?: string; size?: number } | null;
      if (xhr.status >= 200 && xhr.status < 300 && data?.ok) {
        return resolve({ ok: true, path: data.path || '', name: data.name || file.name, size: data.size || file.size });
      }
      reject(new Error(data?.error || `HTTP ${xhr.status}`));
    };
    xhr.onerror = () => reject(new Error('Network error — upload failed'));
    xhr.onabort = () => reject(new Error('Upload canceled'));
    xhr.send(file);
  });
  return { promise, abort: () => xhr.abort() };
}

/* ---------- 归档（压缩 / 解压，单请求 NDJSON 进度流）---------- */

export type ArchiveFormat = 'zip' | 'tar.gz';

/** 单个动作的工具能力；ok=false 时 hint 给出安装命令 */
export interface ArchiveCapability {
  ok: boolean;
  /** 实际使用的工具：bsdtar / gnutar / unzip / zip */
  via: string | null;
  hint: string | null;
}

/** /api/fs/archive/caps：服务端探测到的归档工具（能力按探测结果分派，不按 OS 硬编码） */
export interface ArchiveCaps {
  platform: string;
  tools: {
    tar: { path: string; kind: string; version: string } | null;
    unzip: { path: string } | null;
    zip: { path: string } | null;
    gzip: { path: string } | null;
  };
  can: {
    extractZip: ArchiveCapability;
    extractTarGz: ArchiveCapability;
    compressZip: ArchiveCapability;
    compressTarGz: ArchiveCapability;
  };
  checkedAt: number;
}

export type ArchivePhase = 'listing' | 'running' | 'finalizing';

/** 流式进度帧；total=null 表示条目数未知（进度条走不确定态） */
export interface ArchiveProgress {
  phase: ArchivePhase;
  processed: number;
  total: number | null;
  percent: number;
  current: string;
}

export interface ArchiveResult {
  dest: string;
  items: number;
  bytes?: number;
  createdDest?: boolean;
  warnings?: string[];
}

interface ArchiveErrorBody {
  error?: string;
  code?: string;
  hint?: string | null;
  detail?: string | null;
  dest?: string;
}

/**
 * 归档接口错误：保留服务端的 code / hint / detail。
 * 与 request() 只抛 `HTTP xxx` 不同——缺工具时的安装命令、目标非空时的 dest
 * 都是界面必须展示的信息，不能被吞掉。
 */
export class ArchiveError extends Error {
  code: string;
  hint: string | null;
  detail: string | null;
  dest?: string;

  constructor(message: string, code: string, hint: string | null = null, detail: string | null = null, dest?: string) {
    super(message);
    this.name = 'ArchiveError';
    this.code = code;
    this.hint = hint;
    this.detail = detail;
    this.dest = dest;
  }
}

function archiveErrorFrom(data: ArchiveErrorBody | null, status: number): ArchiveError {
  return new ArchiveError(
    data?.error || `HTTP ${status}`,
    data?.code || `HTTP_${status}`,
    data?.hint ?? null,
    data?.detail ?? null,
    data?.dest
  );
}

export async function fetchArchiveCaps(refresh = false): Promise<ArchiveCaps> {
  const r = await fetch(`./api/fs/archive/caps${refresh ? '?refresh=1' : ''}`);
  if (r.status === 401) throw unauthorized();
  if (!r.ok) throw archiveErrorFrom(await r.json().catch(() => null), r.status);
  return r.json() as Promise<ArchiveCaps>;
}

/**
 * 一次请求跑完解压/压缩：响应是 NDJSON 流，`done` 帧到达时 resolve。
 * 调用方 `await promise` 即「同步等待结果」，进度由 onProgress 实时回调（无轮询、无 job id）。
 * abort() 会断开连接，服务端据此杀子进程并清理半成品。
 */
function archiveStream(
  url: string,
  payload: Record<string, unknown>,
  onProgress?: (p: ArchiveProgress) => void
): { promise: Promise<ArchiveResult>; abort: () => void } {
  const ac = new AbortController();
  const promise = (async (): Promise<ArchiveResult> => {
    const r = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: ac.signal,
    });
    if (r.status === 401) throw unauthorized();
    if (!r.ok) throw archiveErrorFrom(await r.json().catch(() => null), r.status);
    if (!r.body) throw new ArchiveError('Response does not contain a data stream', 'NO_STREAM');

    const out: { result: ArchiveResult | null; error: ArchiveError | null } = { result: null, error: null };

    const handleLine = (line: string) => {
      const s = line.trim();
      if (!s) return;
      let evt: Record<string, unknown>;
      try {
        evt = JSON.parse(s) as Record<string, unknown>;
      } catch {
        return; // 半行/非 JSON 容错忽略
      }
      if (evt.t === 'progress') {
        onProgress?.({
          phase: (evt.phase as ArchivePhase) || 'running',
          processed: typeof evt.processed === 'number' ? evt.processed : 0,
          total: typeof evt.total === 'number' ? evt.total : null,
          percent: typeof evt.percent === 'number' ? evt.percent : 0,
          current: typeof evt.current === 'string' ? evt.current : '',
        });
      } else if (evt.t === 'done') {
        out.result = {
          dest: typeof evt.dest === 'string' ? evt.dest : '',
          items: typeof evt.items === 'number' ? evt.items : 0,
          bytes: typeof evt.bytes === 'number' ? evt.bytes : undefined,
          createdDest: evt.createdDest === true,
          warnings: Array.isArray(evt.warnings) ? evt.warnings.map(String) : [],
        };
      } else if (evt.t === 'error') {
        out.error = new ArchiveError(
          typeof evt.error === 'string' ? evt.error : 'Archive task failed',
          typeof evt.code === 'string' ? evt.code : 'TOOL_FAILED',
          typeof evt.hint === 'string' ? evt.hint : null,
          typeof evt.detail === 'string' ? evt.detail : null
        );
      }
    };

    const reader = r.body.getReader();
    const dec = new TextDecoder();
    let buf = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let nl: number;
      while ((nl = buf.indexOf('\n')) >= 0) {
        handleLine(buf.slice(0, nl).replace(/\r$/, ''));
        buf = buf.slice(nl + 1);
      }
    }
    buf += dec.decode();
    if (buf) handleLine(buf.replace(/\r$/, ''));
    if (out.error) throw out.error;
    if (!out.result) {
      throw new ArchiveError('Connection closed before the task finished — check the destination folder.', 'UNEXPECTED_END');
    }
    return out.result;
  })();
  return { promise, abort: () => ac.abort() };
}

/** 解压归档；dest 为空串表示由服务端按「同名子文件夹 + 自动编号」推导 */
export function fsExtract(
  path: string,
  dest: string,
  overwrite = false,
  onProgress?: (p: ArchiveProgress) => void
): { promise: Promise<ArchiveResult>; abort: () => void } {
  return archiveStream('./api/fs/archive/extract', { path, dest, overwrite }, onProgress);
}

/** 压缩选中的文件/目录；重名由服务端自动追加 " 2"，绝不覆盖 */
export function fsCompress(
  paths: string[],
  format: ArchiveFormat,
  dest: string,
  name: string,
  onProgress?: (p: ArchiveProgress) => void
): { promise: Promise<ArchiveResult>; abort: () => void } {
  return archiveStream('./api/fs/archive/compress', { paths, format, dest, name }, onProgress);
}

/* ---------- Printer（CUPS 打印机与任务监控）---------- */

/** 链路信息：现由 CUPS 上报的 device-uri 推导（不再读本机 sysfs） */
export interface PrinterLink {
  state: 'connected' | 'disconnected' | 'unknown';
  /** cups / none */
  source: string;
  /** 保留字段（远程 CUPS 模式不再填充） */
  devicePath: string;
  driverBound: boolean;
  serial: string;
  ambiguous: boolean;
  detail: string;
  /** 本次状态开始时间 / 最近一次确认在位时间（ms） */
  since: number;
  lastSeen: number;
}

/** 打印能力：由 CUPS 状态推导，与链路层解耦 */
export interface PrinterReady {
  state: 'ready' | 'offline' | 'paused' | 'error' | 'unknown';
  reasons: string[];
  detail: string;
}

/** 本轮链路探测的元信息 */
export interface PrinterProbe {
  method: string;
  durationMs: number;
  degraded: boolean;
  error: string;
}

export interface PrinterInfo {
  name: string;
  model: string;
  /** idle 空闲 / processing 打印中 / stopped 已停止 */
  state: string;
  /** 缺纸、卡纸等状态原因（"none" 表示正常） */
  stateReasons: string;
  /** CUPS 的附加状态说明（如 "Unable to open USB device"） */
  stateMessage: string;
  accepting: boolean;
  /** CUPS 队列长度（queued-job-count） */
  queuedJobCount: number;
  deviceUri: string;
  /** usb / network / other */
  transport: 'usb' | 'network' | 'other';
  /** device-uri 为 usb:// 即配置为 USB 连接 */
  usbConfigured: boolean;
  /** 兼容字段：等价于 link.state === 'connected'（探测失败时为 false） */
  usbConnected: boolean;
  link: PrinterLink;
  ready: PrinterReady;
}

/** 一条打印任务（打印中 / 历史通用） */
export interface PrinterJob {
  id: string;
  printer: string;
  name: string;
  user: string;
  /** 发起打印的设备（客户端 IP） */
  host: string;
  state: string;
  sizeKB: number;
  createdMs: number;
  completedMs: number | null;
  /** CUPS job-state-message（如 "Printing page 1, 64%"；无则空串） */
  stateMessage?: string;
  /** CUPS job-media-sheets-completed（已完成张数） */
  pagesCompleted?: number;
}

export interface PrinterState {
  available: boolean;
  collectedAt?: number;
  probe?: PrinterProbe;
  printers: PrinterInfo[];
  activeJobs: PrinterJob[];
  error?: string;
}

/** GET /api/printer/history：历史独立采集（服务端默认 60s 一轮） */
export interface PrinterHistory {
  collectedAt?: number;
  history: PrinterJob[];
  error?: string;
}

export const fetchPrinter = () => request<PrinterState>('./api/printer');
export const fetchPrinterHistory = () => request<PrinterHistory>('./api/printer/history');

/** POST /api/printer/test-page 成功响应（jobId 为 CUPS 作业号字符串） */
export interface PrinterTestPageResult {
  ok: true;
  printer: string;
  jobId: string;
  requestId: string;
  title: string;
}

/** 提交打印测试页：非 2xx 时把服务端 error/detail 合并进异常消息（lp 的失败原因在 detail 里） */
export async function printTestPage(printer: string): Promise<PrinterTestPageResult> {
  const r = await fetch('./api/printer/test-page', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ printer }),
  });
  if (r.status === 401) throw unauthorized();
  const data = (await r.json().catch(() => null)) as
    | (PrinterTestPageResult & { error?: string; detail?: string })
    | null;
  if (!r.ok) {
    const msg = [data?.error, data?.detail].filter(Boolean).join('：') || `HTTP ${r.status}`;
    throw new Error(msg);
  }
  return data as PrinterTestPageResult;
}

/** POST /api/printer/print 的请求体：打印 Files 中选中的文件 */
export interface PrintFileOptions {
  /** 服务端 FS_ROOTS 白名单内的绝对路径 */
  path: string;
  /** CUPS 打印机名 */
  printer: string;
  /** media / PPD PageSize 关键字，见 server/api/printer.js 的 PRINT_PAPER_SIZES */
  paperSize: string;
  /** 'color' 彩色 / 'mono' 黑白 */
  colorMode: 'color' | 'mono';
  /** 页码范围（如 '1-3,5'、'8-'）；空串表示全部 */
  pageRange: string;
}

export interface PrintFileResult {
  ok: true;
  printer: string;
  jobId: string;
  requestId: string;
  title: string;
  pageRange: string;
}

/** 提交文件打印任务：非 2xx 时把服务端 error/detail 合并进异常消息（lp 的失败原因在 detail 里） */
export async function printFile(opts: PrintFileOptions): Promise<PrintFileResult> {
  const r = await fetch('./api/printer/print', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(opts),
  });
  if (r.status === 401) throw unauthorized();
  const data = (await r.json().catch(() => null)) as
    | (PrintFileResult & { error?: string; detail?: string })
    | null;
  if (!r.ok) {
    const msg = [data?.error, data?.detail].filter(Boolean).join('：') || `HTTP ${r.status}`;
    throw new Error(msg);
  }
  return data as PrintFileResult;
}

/* ---------- Printer 控制接口（恢复打印机 / 队列任务控制）---------- */

/** Printer 写接口公共 POST 封装：非 2xx 时把服务端 error/detail 合并进异常消息 */
async function printerPost<T>(url: string, body: unknown): Promise<T> {
  const r = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (r.status === 401) throw unauthorized();
  const data = (await r.json().catch(() => null)) as (T & { error?: string; detail?: string }) | null;
  if (!r.ok) {
    const msg = [data?.error, data?.detail].filter(Boolean).join('：') || `HTTP ${r.status}`;
    throw new Error(msg);
  }
  return data as T;
}

/** 恢复被暂停的打印机：解除「已停止」并恢复接收新任务 */
export const resumePrinter = (printer: string) =>
  printerPost<{ ok: true; printer: string }>('./api/printer/resume', { printer });

/** 队列任务动作：hold 暂停 / resume 恢复（挂起）/ cancel 取消 / delete 删除 */
export type PrinterJobAction = 'hold' | 'resume' | 'cancel' | 'delete';

export const controlPrinterJob = (printer: string, jobId: string, action: PrinterJobAction) =>
  printerPost<{ ok: true; printer: string; jobId: string; action: PrinterJobAction }>(
    './api/printer/job',
    { printer, jobId, action }
  );

/* ---------- Printer 连接配置（CUPS 密码持久化在 config.yaml，仅返回是否已设置）---------- */

export interface PrinterConnection {
  url: string;
  user: string;
  hasPassword: boolean;
  /** CUPS URL 非空即视为已添加 CUPS 服务器；false = 尚未配置，首次打开应用时弹出引导 */
  configured: boolean;
}

export const fetchPrinterConnection = () => request<PrinterConnection>('./api/printer/connection');

/** 立即探活 CUPS：同步拉取一次打印机并返回最新快照（用于添加 CUPS 服务器后验证连接） */
export async function refreshPrinterState(): Promise<PrinterState> {
  const r = await fetch('./api/printer/refresh', { method: 'POST' });
  if (r.status === 401) throw unauthorized();
  const data = (await r.json().catch(() => null)) as (PrinterState & { error?: string }) | null;
  if (!r.ok) throw new Error(data?.error || `HTTP ${r.status}`);
  return data as PrinterState;
}

/* ---------- SSL 证书监控（Certificates，/api/certs/*）---------- */

/** 本机 acme.sh 管理的证书信息（无本机证书的域名 local 为 null，仅探活展示） */
export interface CertLocalInfo {
  issuer: string;
  subject: string;
  sans: string[];
  notBefore: number;
  notAfter: number;
  daysRemaining: number;
  serial: string;
  /** DER 的 SHA-256（十六进制），用于与在役 / NPM 侧比对 */
  fingerprint: string;
  nextRenewAt: number | null;
  renewalDue: boolean;
}

/** 在役证书 TLS 探活结果（rejectUnauthorized:false，校验状态单独报告） */
export interface CertProbeResult {
  status: 'ok' | 'expired' | 'invalid' | 'error';
  host: string;
  port: number;
  /** 在役证书有效期起始（notBefore）；探活失败为 null */
  servedNotBefore: number | null;
  servedNotAfter: number | null;
  servedFingerprint: string | null;
  matchesLocal: boolean | null;
  daysRemaining: number | null;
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

/** 到期预警阈值（服务端权威值，倒计时条按此着色） */
export interface CertsThresholds {
  warnDays: number;
  criticalDays: number;
}

export interface RenewalRunState {
  running: boolean;
  startedAt: number | null;
  finishedAt: number | null;
  exitCode: number | null;
  timedOut: boolean;
  error: string;
  outputTail: string;
}

/** GET /api/certs：快照（后台定时采集；available=false 表示无域名配置） */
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

export const fetchCerts = () => request<CertsSnapshot>('./api/certs');

/** POST /api/certs/refresh：立即强采（绕过 NPM 比对缓存）并返回新快照 */
export async function refreshCerts(): Promise<CertsSnapshot> {
  const r = await fetch('./api/certs/refresh', { method: 'POST' });
  if (r.status === 401) throw unauthorized();
  const data = (await r.json().catch(() => null)) as (CertsSnapshot & { error?: string }) | null;
  if (!r.ok) throw new Error(data?.error || `HTTP ${r.status}`);
  return data as CertsSnapshot;
}

/** POST /api/certs/renewal-run：执行 renew.sh（幂等，未到续期时间自动跳过）；占用 409 / 脚本缺失 400 */
export async function runRenewalCheck(): Promise<{ ok: true; run: RenewalRunState }> {
  const r = await fetch('./api/certs/renewal-run', { method: 'POST' });
  if (r.status === 401) throw unauthorized();
  const data = (await r.json().catch(() => null)) as
    | ({ ok: true; run: RenewalRunState } & { error?: string })
    | null;
  if (!r.ok) throw new Error(data?.error || `HTTP ${r.status}`);
  return data as { ok: true; run: RenewalRunState };
}

/* ---------- Chat（Hermes 聊天代理，/api/chat/*）---------- */

export interface ChatStatus {
  enabled: boolean;
  baseUrl: string;
  needsSetup: boolean;
  /** 缺失的必填配置字段路径（如 hermes.apiKey），供启动引导定位 */
  missing: string[];
}

/** 发送给模型的消息（OpenAI 格式，无状态协议：每次全量重传会话历史） */
export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export const fetchChatStatus = () => request<ChatStatus>('./api/chat/status');

/** Chat 输入框 `/` 命令：来自 Hermes 自动生成的 skills 快照（只读，不经上游 HTTP） */
export interface HermesSkill {
  /** 与 Hermes skill_view(name) 一致的可加载名 */
  name: string;
  description: string;
  category: string;
}

/** 获取可用于 `/` 补全的 Hermes skills。快照缺失/损坏时服务端返回空列表。 */
export async function fetchChatSkills(): Promise<HermesSkill[]> {
  const data = await request<{ object?: string; data?: HermesSkill[]; warning?: string }>('./api/chat/skills');
  return Array.isArray(data?.data) ? data.data : [];
}

/** Hermes 模型选择器目录（GET /api/chat/model-options，经 watchdog 代理） */
export interface HermesModelProvider {
  slug: string;
  name: string;
  isCurrent: boolean;
  models: string[];
  /** model -> { reasoning?: boolean; fast?: boolean } */
  capabilities: Record<string, { reasoning?: boolean; fast?: boolean }>;
}

export interface HermesModelOptions {
  /** 服务端当前模型名（如 glm-5.3-flash） */
  model: string;
  /** 服务端当前 provider（如 zai） */
  provider: string;
  providers: HermesModelProvider[];
}

export async function fetchChatModelOptions(): Promise<HermesModelOptions> {
  const data = await request<HermesModelOptions>('./api/chat/model-options');
  return {
    model: typeof data?.model === 'string' ? data.model : '',
    provider: typeof data?.provider === 'string' ? data.provider : '',
    providers: Array.isArray(data?.providers) ? data.providers : [],
  };
}

/** Hermes 支持的思考级别（agent/reasoning_effort 词汇表） */
export const HERMES_REASONING_EFFORTS = [
  'none',
  'minimal',
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
  'ultra',
] as const;

/** 从错误响应中提取可读信息（兼容 OpenAI 风格 error.message 与后端 { error } / { detail }） */
async function chatHttpError(r: Response): Promise<string> {
  const data = (await r.json().catch(() => null)) as
    | { error?: { message?: string } | string; detail?: string; message?: string }
    | null;
  const primary =
    (typeof data?.error === 'object' ? data.error.message : data?.error) ||
    data?.message ||
    '';
  const detail = typeof data?.detail === 'string' ? data.detail : '';
  if (primary && detail && primary !== detail) return `${primary}：${detail}`;
  return primary || detail || `HTTP ${r.status}`;
}

/** Chat 域请求：非 2xx 时抛出带服务端 error/detail 的可读信息（而不是裸 HTTP 状态码） */
async function chatRequest<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, init);
  if (r.status === 401) throw unauthorized();
  if (!r.ok) throw new Error(await chatHttpError(r));
  return r.json() as Promise<T>;
}

/**
 * 非流式对话：返回完整回复文本。
 * 上游/代理错误（503 等）以 Error 抛出，message 为可读信息。
 */
export async function sendChatMessage(messages: ChatMessage[], signal?: AbortSignal): Promise<string> {
  const r = await fetch('./api/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ messages, stream: false }),
    signal,
  });
  if (r.status === 401) throw unauthorized();
  if (!r.ok) throw new Error(await chatHttpError(r));
  const data = (await r.json()) as { choices?: Array<{ message?: { content?: string } }> };
  return data?.choices?.[0]?.message?.content ?? '';
}

/** delta.tool_calls 按 index 分片累积后的单个调用视图 */
export interface StreamToolCall {
  index: number;
  /** 首片携带的调用 id（后续片可能省略） */
  id?: string;
  /** 首片携带的函数名（后续片可能省略） */
  name?: string;
  /** 各分片 arguments 字符串按序拼接，可能不完整 */
  arguments: string;
}

/** SSE 结束帧 usage（OpenAI 命名）。prompt_tokens 约等于本轮请求送入的上下文大小。 */
export interface ChatUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
}

export interface ChatStreamHandlers {
  messages: ChatMessage[];
  signal?: AbortSignal;
  /** 服务端会话 ID（有则随 X-Hermes-Session-Id 请求头带上，让 hermes 记入同一 transcript） */
  sessionId?: string;
  /** 本次请求使用的模型名（与 provider 同时传才会覆盖服务端默认路由） */
  model?: string;
  /** 本次请求使用的 provider（Hermes 原生端点恒生效） */
  provider?: string;
  /** 思考级别；'none' 关闭推理，不传则沿用服务端配置 */
  reasoningEffort?: string;
  /** 正文增量（choices[0].delta.content） */
  onDelta?: (text: string) => void;
  /** 推理内容增量（choices[0].delta.reasoning_content） */
  onReasoning?: (text: string) => void;
  /** 工具执行进度（自定义事件 data: {"type":"hermes.tool.progress", ...}），字段容错解析 */
  onToolProgress?: (data: Record<string, unknown>) => void;
  /**
   * 所有成功解析的 SSE JSON 事件整包透传（含未知 data.type / event: 行声明的事件）。
   * 前向兼容通道：hermes 私有协议新增事件时无需改本函数。
   * evName 为 SSE `event:` 字段行声明的类型（hermes 的工具事件用该方式传输，data JSON 内无 type 字段）。
   */
  onEvent?: (data: Record<string, unknown>, evName?: string) => void;
  /** delta.tool_calls 分片累积后的当前快照（按 index 升序全量回调） */
  onToolCall?: (calls: StreamToolCall[]) => void;
  /** 流结束前最后一帧的 usage（OpenAI 命名，prompt_tokens 为本轮上下文大小） */
  onUsage?: (usage: ChatUsage) => void;
  /** 流结束（收到 [DONE] 或连接关闭；用户 abort 也归入正常结束） */
  onDone?: () => void;
  /** 请求/流错误 */
  onError?: (e: Error) => void;
  /** 从 2xx 响应头读出的 X-Hermes-Session-Id（流开始前即触发，abort 前也已到达） */
  onSessionId?: (sid: string) => void;
}

/**
 * 从 SSE chunk 中提取流内失败原因；无错误返回 null。
 * Hermes 在 Session Authority 拒绝（如外部来源会话 permission_denied）或 agent 运行失败时，
 * 会先以 HTTP 200 开始 SSE，最后一帧带 finish_reason='error'、顶层 error 与 hermes.failed，
 * 而不是非 2xx 状态码。仅 finish_reason='cancelled' / 'length' 且无错误字段时视为正常收尾。
 */
export function extractStreamError(data: Record<string, unknown>): string | null {
  const rawErr = data.error;
  if (typeof rawErr === 'string' && rawErr.trim()) return rawErr.trim();
  if (rawErr && typeof rawErr === 'object') {
    const m = (rawErr as Record<string, unknown>).message;
    if (typeof m === 'string' && m.trim()) return m.trim();
  }

  const choices = Array.isArray(data.choices) ? data.choices : [];
  const first = choices[0] && typeof choices[0] === 'object' ? (choices[0] as Record<string, unknown>) : null;
  const finish = typeof first?.finish_reason === 'string' ? first.finish_reason : '';
  const hermes =
    data.hermes && typeof data.hermes === 'object' ? (data.hermes as Record<string, unknown>) : null;
  if (finish !== 'error' && hermes?.failed !== true) return null;

  if (hermes && typeof hermes.error === 'string' && hermes.error) return hermes.error;
  if (rawErr && typeof rawErr === 'object') {
    const t = (rawErr as Record<string, unknown>).type;
    if (typeof t === 'string' && t && t !== 'server_error') return t;
  }
  return `Agent run failed${finish ? ` (${finish})` : ''}`;
}

/**
 * 流式对话：fetch + ReadableStream 解析 SSE 帧（text/event-stream）。
 * - 处理跨 chunk 的行缓冲（半行数据留到下次拼接）
 * - data: [DONE] 结束；hermes.tool.progress 自定义事件按 JSON 容错解析
 * - onError 回调后 promise 正常 resolve，不向调用方抛异常
 */
export async function streamChat({
  messages,
  signal,
  sessionId,
  model,
  provider,
  reasoningEffort,
  onDelta,
  onReasoning,
  onToolProgress,
  onEvent,
  onToolCall,
  onUsage,
  onDone,
  onError,
  onSessionId,
}: ChatStreamHandlers): Promise<void> {
  try {
    const r = await fetch('./api/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(sessionId ? { 'X-Hermes-Session-Id': sessionId } : {}),
      },
      body: JSON.stringify({
        messages,
        stream: true,
        ...(model ? { model } : {}),
        ...(provider ? { provider } : {}),
        ...(reasoningEffort
          ? {
              model_options: {
                reasoning:
                  reasoningEffort === 'none'
                    ? { enabled: false }
                    : { enabled: true, effort: reasoningEffort },
              },
            }
          : {}),
      }),
      signal,
    });
    if (r.status === 401) throw unauthorized();
    if (!r.ok) throw new Error(await chatHttpError(r));
    const sid = r.headers.get('X-Hermes-Session-Id');
    if (sid) onSessionId?.(sid);
    if (!r.body) throw new Error('响应不含数据流');

    // delta.tool_calls 分片累积状态（每次 streamChat 调用独立，无跨流污染）
    const toolCallMap = new Map<number, StreamToolCall>();
    // 当前 SSE event: 字段行声明的类型（作用于紧随其后的 data 行，处理后重置）
    let eventName: string | undefined;

    const handleLine = (line: string) => {
      if (line.startsWith('event:')) {
        eventName = line.slice(6).trim() || undefined;
        return;
      }
      if (!line.startsWith('data:')) return;
      const payload = line.slice(5).trim();
      if (!payload) return;
      if (payload === '[DONE]') return; // 结束由连接关闭统一收口
      let data: Record<string, unknown>;
      try {
        data = JSON.parse(payload) as Record<string, unknown>;
      } catch {
        eventName = undefined;
        return; // 非 JSON 行容错忽略
      }
      // 流内错误帧：抛给外层 catch 走 onError，不能继续当空 delta 收尾触发 onDone
      const streamErr = extractStreamError(data);
      if (streamErr) throw new Error(streamErr);
      // 通用事件通道：所有解析成功的事件整包透传（含 event: 行声明的类型），放在分流之前
      onEvent?.(data, eventName);
      // hermes 工具进度：优先 data.type，回退到 SSE event: 行（真实协议为后者，data JSON 内无 type）
      const evType = typeof data.type === 'string' ? data.type : eventName;
      if (evType === 'hermes.tool.progress') {
        onToolProgress?.(data);
        eventName = undefined;
        return;
      }
      const delta = (data as { choices?: Array<{ delta?: { content?: string; reasoning_content?: string; tool_calls?: unknown } }> })
        ?.choices?.[0]?.delta;
      // OpenAI 标准工具调用分片：按 index 累积（id/name 首片取值，arguments 字符串拼接）
      if (Array.isArray(delta?.tool_calls)) {
        (delta.tool_calls as Array<Record<string, unknown>>).forEach((c, i) => {
          const idx = typeof c.index === 'number' ? c.index : i;
          const fn = (c.function ?? {}) as Record<string, unknown>;
          const cur = toolCallMap.get(idx) ?? { index: idx, arguments: '' };
          if (typeof c.id === 'string' && c.id) cur.id = c.id;
          if (typeof fn.name === 'string' && fn.name) cur.name = fn.name;
          if (typeof fn.arguments === 'string') cur.arguments += fn.arguments;
          toolCallMap.set(idx, cur);
        });
        onToolCall?.([...toolCallMap.values()].sort((a, b) => a.index - b.index));
        // 不提前 return：同一 delta 可能同时携带 tool_calls 与 content/reasoning
      }
      if (typeof delta?.content === 'string' && delta.content) onDelta?.(delta.content);
      if (typeof delta?.reasoning_content === 'string' && delta.reasoning_content) {
        onReasoning?.(delta.reasoning_content);
      }
      // 结束帧 usage（finish_reason 那一帧）：OpenAI 命名，兼容输入命名兜底
      const u = data.usage;
      if (u && typeof u === 'object') {
        const o = u as Record<string, unknown>;
        const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
        const prompt = num(o.prompt_tokens ?? o.input_tokens);
        const completion = num(o.completion_tokens ?? o.output_tokens);
        onUsage?.({
          promptTokens: prompt,
          completionTokens: completion,
          totalTokens: num(o.total_tokens) || prompt + completion,
        });
      }
      eventName = undefined; // data 行处理完毕，event: 类型不向后泄漏
    };

    const reader = r.body.getReader();
    const dec = new TextDecoder();
    let buf = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let nl: number;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).replace(/\r$/, '');
        buf = buf.slice(nl + 1);
        handleLine(line);
      }
    }
    buf += dec.decode(); // 冲刷解码器残存的半行
    if (buf) handleLine(buf.replace(/\r$/, ''));
    onDone?.();
  } catch (e) {
    // 用户主动停止（AbortController.abort）视为正常结束，保留已收到的部分回复
    if (e instanceof DOMException && e.name === 'AbortError') {
      onDone?.();
      return;
    }
    onError?.(e instanceof Error ? e : new Error(String(e)));
  }
}

/* ---------- Chat Sessions（hermes 服务端会话列表 / 历史，/api/chat/sessions*）---------- */

/** hermes 服务端会话（列表/元数据经适配后的展示模型） */
export interface HermesSession {
  id: string;
  /** 展示标题，提取失败回退 'Untitled' */
  title: string;
  /** ms 时间戳，解析失败为 0 */
  updatedAt: number;
  messageCount?: number;
  /** 会话累计 token（服务端统计；与 SSE 单轮 usage 不同，此处为整段会话求和） */
  inputTokens?: number;
  outputTokens?: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  reasoningTokens?: number;
  apiCallCount?: number;
  toolCallCount?: number;
  model?: string;
  /** 会话来源（api_server / telegram / bot_room 等）；上游未返回时为空 */
  source?: string;
}

/** 历史工具调用步骤（字段与 Chat ToolStep 结构一致，直接供 ToolTimeline 使用） */
export interface HistoryToolStep {
  key: string;
  kind: 'tool' | 'call' | 'event';
  name: string;
  status: 'running' | 'done' | 'error';
  startedAt: number;
  endedAt?: number;
  args?: string;
  result?: string;
  detail?: string;
}

/** 服务端历史消息适配后的最小气泡模型（ChatApp 再补 id 映射为 ChatBubble） */
export interface ChatHistoryBubble {
  role: 'user' | 'assistant';
  content: string;
  reasoning?: string;
  tools?: HistoryToolStep[];
  /** 消息时间（ms，提取失败为 0；hermes 字段官方未详述，按候选键容错） */
  at: number;
}

/* --- 宽松字段提取工具（hermes 响应 JSON 结构官方文档未详述，按候选键容错）--- */

function pickStr(obj: Record<string, unknown>, keys: string[]): string {
  for (const k of keys) {
    const v = obj[k];
    if (typeof v === 'string' && v) return v;
  }
  return '';
}

function pickNum(obj: Record<string, unknown>, keys: string[]): number | undefined {
  for (const k of keys) {
    const v = obj[k];
    if (typeof v === 'number' && Number.isFinite(v)) return v;
  }
  return undefined;
}

/** 从任意形状响应中取第一个数组（messages/data/sessions/items 包裹或直接数组） */
function pickArray(raw: unknown): Record<string, unknown>[] {
  if (Array.isArray(raw)) return raw as Record<string, unknown>[];
  if (raw && typeof raw === 'object') {
    for (const k of ['messages', 'data', 'sessions', 'items', 'results']) {
      const v = (raw as Record<string, unknown>)[k];
      if (Array.isArray(v)) return v as Record<string, unknown>[];
    }
  }
  return [];
}

/** 时间字段归一为 ms：ISO 字符串 / 秒 / 毫秒均尝试，失败返回 0 */
function pickTime(obj: Record<string, unknown>, keys: string[]): number {
  for (const k of keys) {
    const v = obj[k];
    if (typeof v === 'number' && Number.isFinite(v) && v > 0) {
      return v > 1e12 ? v : v * 1000; // 秒 → 毫秒
    }
    if (typeof v === 'string' && v) {
      const t = Date.parse(v);
      if (!Number.isNaN(t)) return t;
    }
  }
  return 0;
}

/** 会话的「最后更新时间」候选键：last_active 为 hermes 实测字段（秒级浮点） */
const SESSION_UPDATED_KEYS = [
  'last_active',
  'lastActive',
  'updated_at',
  'updatedAt',
  'last_message_at',
  'last_activity_at',
  'modified_at',
  'created_at',
  'createdAt',
];

/** 消息时间候选键（hermes 消息字段官方未详述，宽松容错；提取不到为 0，前端不显示时间） */
const MESSAGE_TIME_KEYS = [
  'created_at',
  'createdAt',
  'timestamp',
  'ts',
  'time',
  'sent_at',
  'date',
  'updated_at',
];

/** 消息 content 容错提取：string 直用；blocks 数组拼接各块 .text；对象取 .text/.body */
function pickContent(m: Record<string, unknown>): string {
  const c = m.content ?? m.text ?? m.body;
  if (typeof c === 'string') return c;
  if (Array.isArray(c)) {
    return c
      .map((b) => (b && typeof b === 'object' && typeof (b as Record<string, unknown>).text === 'string' ? (b as Record<string, unknown>).text : ''))
      .join('');
  }
  if (c && typeof c === 'object') {
    const o = c as Record<string, unknown>;
    if (typeof o.text === 'string') return o.text;
    if (typeof o.body === 'string') return o.body;
  }
  return '';
}

/** 会话列表适配：id 提取失败的条目丢弃 */
function adaptSessions(raw: unknown): HermesSession[] {
  const out: HermesSession[] = [];
  for (const s of pickArray(raw)) {
    if (!s || typeof s !== 'object') continue;
    const id = pickStr(s, ['id', 'session_id', 'sessionId', 'uuid']);
    if (!id) continue;
    const count = pickNum(s, ['message_count', 'messageCount', 'count', 'turns']);
    out.push({
      id,
      title: pickStr(s, ['title', 'name', 'summary', 'label', 'preview']) || 'Untitled',
      updatedAt: pickTime(s, SESSION_UPDATED_KEYS),
      messageCount: count,
      inputTokens: pickNum(s, ['input_tokens', 'inputTokens']),
      outputTokens: pickNum(s, ['output_tokens', 'outputTokens']),
      cacheReadTokens: pickNum(s, ['cache_read_tokens', 'cacheReadTokens']),
      cacheWriteTokens: pickNum(s, ['cache_write_tokens', 'cacheWriteTokens']),
      reasoningTokens: pickNum(s, ['reasoning_tokens', 'reasoningTokens']),
      apiCallCount: pickNum(s, ['api_call_count', 'apiCallCount']),
      toolCallCount: pickNum(s, ['tool_call_count', 'toolCallCount']),
      model: pickStr(s, ['model']) || undefined,
      source: pickStr(s, ['source']) || undefined,
    });
  }
  return out;
}

/** 历史工具入参/结果截断上限（对齐流式 ToolStep 2000 字符上限） */
const HISTORY_STEP_CLIP = 2000;
function clipHistory(s: string): string {
  return s.length > HISTORY_STEP_CLIP ? s.slice(0, HISTORY_STEP_CLIP) + '…' : s;
}

/** tool_calls 归一为对象数组（Hermes 返回数组，兼容 JSON 字符串形态） */
function parseToolCalls(raw: unknown): Array<Record<string, unknown>> {
  if (Array.isArray(raw)) return raw.filter((x): x is Record<string, unknown> => !!x && typeof x === 'object');
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed.filter((x): x is Record<string, unknown> => !!x && typeof x === 'object');
    } catch { /* 非法 JSON 忽略 */ }
  }
  return [];
}

/** 服务端历史消息适配：保留 user/assistant 正文、推理与工具调用步骤（配对 role=tool 结果），末尾 200 条防巨型历史 */
function adaptSessionMessages(raw: unknown): ChatHistoryBubble[] {
  const rows = pickArray(raw);
  // 按 tool_call_id 收集 role=tool 结果队列，与 assistant.tool_calls 按序配对
  const resultsById = new Map<string, Array<{ content: string; at: number }>>();
  for (const m of rows) {
    if (pickStr(m, ['role', 'sender', 'author']).toLowerCase() !== 'tool') continue;
    const id = pickStr(m, ['tool_call_id', 'call_id']);
    if (!id) continue;
    const list = resultsById.get(id) ?? [];
    list.push({ content: pickContent(m), at: pickTime(m, MESSAGE_TIME_KEYS) });
    resultsById.set(id, list);
  }

  const out: ChatHistoryBubble[] = [];
  for (const m of rows) {
    if (!m || typeof m !== 'object') continue;
    const roleRaw = pickStr(m, ['role', 'sender', 'author']).toLowerCase();
    if (roleRaw === 'tool' || roleRaw === 'session_meta') continue; // 工具结果已并入步骤；内部元数据不展示
    const role = /^(user|human)$/.test(roleRaw) ? 'user' : /^(assistant|ai|model)$/.test(roleRaw) ? 'assistant' : null;
    if (!role) continue;
    const content = pickContent(m);
    const reasoning = pickStr(m, ['reasoning_content', 'reasoning', 'thinking']);
    const at = pickTime(m, MESSAGE_TIME_KEYS);
    let tools: HistoryToolStep[] | undefined;
    if (role === 'assistant') {
      const calls = parseToolCalls(m.tool_calls);
      if (calls.length > 0) {
        tools = calls.map((tc, i) => {
          const fn = tc.function && typeof tc.function === 'object' ? (tc.function as Record<string, unknown>) : {};
          const name = (typeof fn.name === 'string' && fn.name) || (typeof tc.name === 'string' && tc.name) || 'Tool';
          const rawArgs = fn.arguments ?? tc.arguments;
          const args = typeof rawArgs === 'string' ? rawArgs : rawArgs !== undefined ? JSON.stringify(rawArgs) : '';
          const callId = pickStr(tc, ['id', 'call_id']);
          const queue = callId ? resultsById.get(callId) : undefined;
          const res = queue && queue.length > 0 ? queue.shift() : undefined;
          const step: HistoryToolStep = {
            key: `hist:${callId || `${at}-${i}`}`,
            kind: 'tool',
            name,
            status: 'done',
            startedAt: at,
          };
          if (res && at > 0 && res.at >= at) step.endedAt = res.at;
          if (args) step.args = clipHistory(args);
          if (res?.content) step.result = clipHistory(res.content);
          return step;
        });
      }
    }
    if (!content && !reasoning && (!tools || tools.length === 0)) continue;
    const bubble: ChatHistoryBubble = { role, content, at };
    if (reasoning) bubble.reasoning = reasoning;
    if (tools && tools.length > 0) bubble.tools = tools;
    out.push(bubble);
  }
  return out.slice(-200);
}

/** 会话列表（服务端为准，按时间倒序由前端表格排序） */
export async function fetchChatSessions(limit = 50): Promise<HermesSession[]> {
  const raw = await chatRequest<unknown>(`./api/chat/sessions?limit=${limit}`);
  return adaptSessions(raw);
}

/** 会话历史消息（原始 JSON，由调用方经 adaptSessionMessages 适配——保持独立便于测试） */
export async function fetchChatSessionMessagesRaw(id: string): Promise<unknown> {
  return chatRequest<unknown>(`./api/chat/sessions/${encodeURIComponent(id)}/messages?inline_images=false`);
}

/**
 * 历史过程轮归并：hermes agent 的工具调用会产生"只有 reasoning 无正文"的 assistant
 * 中间轮，逐条渲染会形成一排几乎空的 Reasoning 气泡。这里把连续的空正文 assistant 轮
 * 向前吸收进下一条有正文的 assistant 轮（reasoning 以空行分隔拼接）；
 * 直到下一条 user 消息仍无正文的，保留为独立气泡。纯视图层数据变换，
 * send 组装上下文时无正文气泡本就被过滤，不影响发给 API 的消息序列。
 */
function mergeProcessTurns(bubbles: ChatHistoryBubble[]): ChatHistoryBubble[] {
  const out: ChatHistoryBubble[] = [];
  const pending: ChatHistoryBubble[] = [];
  const flushPending = () => {
    out.push(...pending);
    pending.length = 0;
  };
  for (const b of bubbles) {
    if (b.role === 'assistant' && !b.content) {
      pending.push(b);
      continue;
    }
    if (b.role === 'assistant') {
      // 有正文的 assistant 轮：吸收此前累积的过程轮 reasoning 与工具调用步骤（保持时间顺序）
      const reasoning = [...pending.map((p) => p.reasoning), b.reasoning]
        .filter((s): s is string => !!s)
        .join('\n\n');
      const tools = [...pending.flatMap((p) => p.tools ?? []), ...(b.tools ?? [])];
      const merged: ChatHistoryBubble = { ...b };
      if (reasoning) merged.reasoning = reasoning;
      if (tools.length > 0) merged.tools = tools;
      out.push(merged);
      pending.length = 0;
      continue;
    }
    flushPending();
    out.push(b);
  }
  flushPending();
  return out;
}

export async function fetchChatSessionMessages(id: string): Promise<ChatHistoryBubble[]> {
  return mergeProcessTurns(adaptSessionMessages(await fetchChatSessionMessagesRaw(id)));
}

export async function deleteChatSession(id: string): Promise<void> {
  await chatRequest<unknown>(`./api/chat/sessions/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

/** Fork 会话：上游复制完整历史生成 source='api_server' 的新会话（返回体 { object, session }） */
export async function forkChatSession(id: string): Promise<HermesSession> {
  const raw = await chatRequest<unknown>(`./api/chat/sessions/${encodeURIComponent(id)}/fork`, {
    method: 'POST',
  });
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const inner = obj.session && typeof obj.session === 'object' ? obj.session : obj;
  const list = adaptSessions([inner]);
  if (!list[0]) throw new Error('Fork response missing session id');
  return list[0];
}

/* ============================ 财务账本 Ledger ============================ *
 * 所有接口走相对路径 ./api/ledger/...（兼容 basePath 子路径部署），
 * 401 统一走 unauthorized() → 全局登出；错误体里的 error 字段透出给用户看。
 * 服务端只返回脱敏后的 memoClean，绝不返回 memoRaw。
 * ======================================================================== */

export interface LedgerAccount {
  accountId: number;
  accountNoMasked: string;
  bankName: string | null;
  cardType: string | null;
  currency: string;
}

export interface LedgerCategory {
  categoryId: number;
  code: string;
  domain: string;
  level1: string;
  level2: string | null;
  label: string;
  includeInStats: number;
  sortNo: number;
}

export interface LedgerMeta {
  accounts: LedgerAccount[];
  categories: LedgerCategory[];
  years: string[];
  months: string[];
  channels: string[];
  txnTypes: string[];
  domains: string[];
}

export interface LedgerStats {
  txnCount: number;
  incomeCount: number;
  expenseCount: number;
  dateMin: string | null;
  dateMax: string | null;
  lockedCount: number;
  transferPairs: number;
  categoryCount: number;
  ruleCount: number;
  accountCount: number;
  fileName: string;
  sizeBytes: number;
  mtime: string | null;
  journalMode: string;
}

export interface LedgerStatus {
  enabled: boolean;
  available: boolean;
  engine: string;
  nodeVersion: string;
  experimentalWarning: boolean;
  dbPath: string;
  stats: LedgerStats | null;
  backup: { dir: string; count: number; lastAt: string | null };
  reason: string;
}

export interface LedgerFilters {
  account?: number | 'all';
  year?: string | 'all';
  month?: string | 'all';
  day?: string;
  from?: string;
  to?: string;
  category?: string | 'all';
  domain?: string | 'all';
  direction?: 'IN' | 'OUT' | 'all';
  scope?: 'net' | 'all';
  q?: string;
  sort?: 'txn_ts' | 'txn_date' | 'amount';
  order?: 'asc' | 'desc';
  limit?: number;
  offset?: number;
  dim?: 'period' | 'category';
  grain?: 'year' | 'month';
  topN?: number;
}

export interface LedgerTxn {
  txnId: number;
  txnDate: string;
  txnTime: string;
  txnTs: string;
  accountNoMasked: string | null;
  direction: 'IN' | 'OUT';
  incomeCent: number;
  expenseCent: number;
  amountSignedCent: number;
  balanceCent: number;
  txnType: string;
  memoClean: string | null;
  counterparty: string | null;
  channel: string | null;
  categoryCode: string | null;
  categoryLabel: string | null;
  domain: string | null;
  source: string | null;
  confidence: number | null;
  locked: number;
  isInternalTransfer: number;
}

export interface LedgerTxnResult {
  rows: LedgerTxn[];
  total: number;
  limit: number;
  offset: number;
  summary: {
    incomeCent: number;
    expenseCent: number;
    netCent: number;
    incomeCount: number;
    expenseCount: number;
  };
}

export interface LedgerReportRow {
  period?: string;
  categoryCode?: string;
  categoryLabel?: string;
  domain?: string;
  level1?: string;
  includeInStats?: number;
  incomeCent: number;
  expenseCent: number;
  netCent?: number;
  incomeCount?: number;
  expenseCount?: number;
  txnCount: number;
  expensePct?: number;
}

export interface LedgerReportResult {
  dim: string;
  grain: string;
  scope: string;
  filters: Record<string, unknown>;
  rows: LedgerReportRow[];
  totals: {
    incomeCent: number;
    expenseCent: number;
    netCent: number;
    txnCount: number;
    incomeCount: number;
    expenseCount: number;
  };
  generatedAt: number;
}

export interface LedgerPreviewRow {
  lineNo: number;
  rowHash: string;
  txnDate: string;
  txnTime: string;
  direction: 'IN' | 'OUT';
  amountCent: number;
  incomeCent: number;
  expenseCent: number;
  balanceCent: number;
  txnType: string;
  memoClean: string;
  counterparty: string | null;
  channel: string;
  categoryGuess: string;
  status: 'new' | 'exists' | 'conflict';
}

export interface LedgerPreviewResult {
  filename: string;
  account: {
    accountNoMasked: string;
    bankName: string;
    currency: string;
    periodStart: string | null;
    periodEnd: string | null;
    exportedAt: string | null;
  };
  declared: Record<string, number | null>;
  actual: Record<string, number>;
  checked: { declaredMatch: boolean; balanceChainWithinFile: boolean; chainErrors: string[] };
  warnings: string[];
  rowCount: number;
  counts: { new: number; exists: number; conflict: number };
  rows: LedgerPreviewRow[];
}

export interface LedgerBackup {
  name: string;
  kind: 'manual' | 'auto-before-import' | 'auto-before-restore';
  createdAt: string;
  sizeBytes: number;
  txnCount: number | null;
  dateMin: string | null;
  dateMax: string | null;
  lockedCount: number | null;
  transferPairs: number | null;
  sha256: string | null;
  isPreRestoreSafety: boolean;
}

export interface LedgerCommitResult {
  batchId: number;
  inserted: number;
  skipped: number;
  conflicts: number;
  classified: number;
  lowConfidence: number;
  transferPairs: number;
  autoBackup: LedgerBackup | null;
  stats: { txnCount: number };
  warnings: string[];
}

export interface LedgerRestoreResult extends LedgerStats {
  restored: boolean;
  preRestoreBackup: LedgerBackup;
  warnings: string[];
}

/** 与后端共用的请求封装：401 全局登出，其余错误透出 {error} 文本。 */
async function ledgerRequest<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, init);
  if (r.status === 401) throw unauthorized();
  if (!r.ok) {
    let msg = `HTTP ${r.status}`;
    try {
      const d = (await r.json()) as { error?: string };
      if (d && d.error) msg = d.error;
    } catch { /* 非 JSON 错误体沿用状态码 */ }
    throw new Error(msg);
  }
  return r.json() as Promise<T>;
}

async function ledgerDownload(url: string, init?: RequestInit): Promise<void> {
  const r = await fetch(url, init);
  if (r.status === 401) throw unauthorized();
  if (!r.ok) {
    let msg = `HTTP ${r.status}`;
    try {
      const d = (await r.json()) as { error?: string };
      if (d && d.error) msg = d.error;
    } catch { /* 忽略 */ }
    throw new Error(msg);
  }
  const blob = await r.blob();
  const cd = r.headers.get('content-disposition') || '';
  const m = /filename="([^"]+)"/.exec(cd);
  const href = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = href;
  a.download = m ? m[1] : `ledger-${new Date().toISOString().slice(0, 10)}.db`;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  window.setTimeout(() => {
    a.remove();
    URL.revokeObjectURL(href);
  }, 4000);
}

function ledgerQs(f: LedgerFilters): string {
  const p = new URLSearchParams();
  const keys: (keyof LedgerFilters)[] = [
    'account', 'year', 'month', 'day', 'from', 'to', 'category', 'domain',
    'direction', 'scope', 'q', 'sort', 'order', 'limit', 'offset',
    'dim', 'grain', 'topN',
  ];
  for (const k of keys) {
    const v = f[k];
    if (v === undefined || v === null || v === '' || v === 'all') continue;
    p.set(k, String(v));
  }
  return p.toString();
}

const jsonPost = (body: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
});

export const fetchLedgerStatus = () => ledgerRequest<LedgerStatus>('./api/ledger/status');
export const fetchLedgerMeta = () => ledgerRequest<LedgerMeta>('./api/ledger/meta');

export const previewImport = (filename: string, text: string) =>
  ledgerRequest<LedgerPreviewResult>('./api/ledger/import/preview', jsonPost({ filename, text }));

export const commitImport = (filename: string, text: string, selected: string[]) =>
  ledgerRequest<LedgerCommitResult>(
    './api/ledger/import/commit', jsonPost({ filename, text, selected })
  );

export const fetchImportBatches = (limit = 20) =>
  ledgerRequest<{ batches: Array<Record<string, unknown>> }>(`./api/ledger/import/batches?limit=${limit}`);

export const fetchLedgerTxns = (f: LedgerFilters) =>
  ledgerRequest<LedgerTxnResult>(`./api/ledger/transactions?${ledgerQs(f)}`);

export const downloadLedgerTxnsCsv = (f: LedgerFilters) =>
  ledgerDownload(`./api/ledger/transactions.csv?${ledgerQs(f)}`);

export const setLedgerCategory = (txnIds: number[], categoryCode: string, unlock = false) =>
  ledgerRequest<{ updated: number; locked: boolean }>('./api/ledger/classification', {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ txnIds, categoryCode, unlock }),
  });

export const fetchLedgerReport = (f: LedgerFilters) =>
  ledgerRequest<LedgerReportResult>(`./api/ledger/report?${ledgerQs(f)}`);

export const downloadLedgerReportCsv = (f: LedgerFilters) =>
  ledgerDownload(`./api/ledger/report.csv?${ledgerQs(f)}`);

export const fetchLedgerDbInfo = () =>
  ledgerRequest<LedgerStats & { backupDir: string; backupCount: number; backupKeep: number }>(
    './api/ledger/db/info'
  );

export const fetchLedgerBackups = (limit = 50) =>
  ledgerRequest<{ backups: LedgerBackup[]; dir: string; keep: number }>(
    `./api/ledger/db/backups?limit=${limit}`
  );

export const createLedgerBackup = () =>
  ledgerRequest<{ backup: LedgerBackup }>('./api/ledger/db/backup', jsonPost({ kind: 'manual' }));

export const downloadLedgerBackup = (name: string) =>
  ledgerDownload(`./api/ledger/db/backup?name=${encodeURIComponent(name)}`);

export const downloadCurrentDb = () => ledgerDownload('./api/ledger/db/current.db');

export const deleteLedgerBackup = (name: string) =>
  ledgerRequest<{ deleted: string }>(
    `./api/ledger/db/backup?name=${encodeURIComponent(name)}`, { method: 'DELETE' }
  );

export const restoreLedgerBackup = (name: string) =>
  ledgerRequest<LedgerRestoreResult>(
    './api/ledger/db/restore', jsonPost({ name, confirm: true })
  );

/** 上传本地 .db 文件恢复：raw body 直传二进制（项目无 multipart）。 */
export const uploadLedgerBackup = (file: File) =>
  ledgerRequest<LedgerRestoreResult>('./api/ledger/db/restore?upload=1', {
    method: 'POST',
    headers: { 'content-type': 'application/octet-stream' },
    body: file,
  });

/* ---------- Shortcuts（快捷指令） ---------- */

export type ShortcutRunStatus =
  | 'running'
  | 'succeeded'
  | 'failed'
  | 'stopped'
  | 'interrupted'
  | 'lost';

export interface ShortcutRun {
  id: string;
  shortcutId: string;
  mode: 'foreground' | 'background';
  status: ShortcutRunStatus;
  exitCode: number | null;
  signal: string | null;
  startedAt: number;
  endedAt: number | null;
  durationMs: number | null;
  truncated: boolean;
}

export interface ShortcutInfo {
  id: string;
  name: string;
  scriptPath: string;
  background: boolean;
  interpreter: string;
  createdAt: number;
  updatedAt: number;
  runs: ShortcutRun[];
  activeRun: ShortcutRun | null;
  latestRun: ShortcutRun | null;
}

export interface ShortcutsState {
  enabled: boolean;
  reason: string | null;
  platform: string;
  roots: string[];
  shortcuts: ShortcutInfo[];
}

export interface ShortcutFormValues {
  name: string;
  scriptPath: string;
  background: boolean;
}

export interface ShortcutFileEntry {
  name: string;
  path: string;
  type: 'dir' | 'file';
  selectable: boolean;
  interpreter?: string;
}

export interface ShortcutFileList {
  path: string;
  parent: string | null;
  entries: ShortcutFileEntry[];
}

export interface ShortcutLogResponse {
  text: string;
  nextOffset: number;
  size: number;
  truncated: boolean;
  running: boolean;
}

function shortcutError(code: unknown, detail: unknown): Error {
  const c = typeof code === 'string' ? code : '';
  const d = typeof detail === 'string' && detail ? detail : '';
  const map: Record<string, string> = {
    'invalid-name': 'Enter a valid shortcut name.',
    'bad-path': 'Choose a valid script path.',
    'unsupported-script': 'Unsupported script type.',
    'outside-roots': 'Script is outside the allowed roots.',
    'script-not-found': 'Script file not found.',
    'interpreter-unavailable': 'Interpreter is not available.',
    'already-running': 'Shortcut is already running.',
    'too-many-active': 'Too many shortcuts are running.',
    'too-many-shortcuts': 'Too many shortcuts.',
    'no-roots': 'No allowed script roots are configured.',
    'disabled': 'Shortcuts are disabled.',
    'not-found': 'Shortcut or run not found.',
    'bad-id': 'Invalid shortcut id.',
    'bad-body': 'Invalid request body.',
  };
  return new Error(map[c] || d || `HTTP error ${c || 'unknown'}`);
}

async function shortcutsRequest<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, init);
  if (r.status === 401) throw unauthorized();
  if (!r.ok) {
    let body: { error?: unknown; detail?: unknown } = {};
    try {
      body = (await r.json()) as typeof body;
    } catch { /* 非 JSON 错误体沿用状态码 */ }
    throw shortcutError(body.error, body.detail);
  }
  return r.json() as Promise<T>;
}

export const fetchShortcuts = () => shortcutsRequest<ShortcutsState>('./api/shortcuts');

export const createShortcut = (values: ShortcutFormValues) =>
  shortcutsRequest<ShortcutInfo>('./api/shortcuts', jsonPost(values));

export const updateShortcut = (id: string, values: ShortcutFormValues) =>
  shortcutsRequest<ShortcutInfo>(`./api/shortcuts/${encodeURIComponent(id)}`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(values),
  });

export const deleteShortcut = (id: string) =>
  shortcutsRequest<{ ok: true }>(`./api/shortcuts/${encodeURIComponent(id)}`, { method: 'DELETE' });

export const runShortcut = (id: string) =>
  shortcutsRequest<{ run: ShortcutRun }>(
    `./api/shortcuts/${encodeURIComponent(id)}/run`,
    jsonPost({})
  );

export const stopShortcut = (id: string) =>
  shortcutsRequest<{ run: ShortcutRun }>(
    `./api/shortcuts/${encodeURIComponent(id)}/stop`,
    jsonPost({})
  );

export const fetchShortcutRuns = (id: string, limit = 20) =>
  shortcutsRequest<{ runs: ShortcutRun[] }>(
    `./api/shortcuts/${encodeURIComponent(id)}/runs?limit=${limit}`
  );

export const fetchShortcutLog = (runId: string, offset = 0, limit = 65536) =>
  shortcutsRequest<ShortcutLogResponse>(
    `./api/shortcuts/runs/${encodeURIComponent(runId)}/log?offset=${offset}&limit=${limit}`
  );

export const browseShortcutFiles = (path?: string) =>
  shortcutsRequest<ShortcutFileList>(
    `./api/shortcuts/files${path ? `?path=${encodeURIComponent(path)}` : ''}`
  );

/* ---------- Schedule（计划任务，Linux crontab 可视化管理） ---------- */

export interface ScheduleTask {
  id: string;
  name: string;
  expression: string;
  command: string;
  enabled: boolean;
  line: number;
  nextRuns: string[];
}

export interface ScheduleUnmanagedEntry {
  key: string;
  line: number;
  expression: string;
  command: string;
}

export interface ScheduleWarning {
  line: number;
  code: string;
  message: string;
}

export interface ScheduleState {
  enabled: boolean;
  supported: boolean;
  reason: string | null;
  platform: string;
  user: string;
  timezone: string;
  serverTime: string;
  revision: string;
  tasks: ScheduleTask[];
  unmanaged: ScheduleUnmanagedEntry[];
  warnings: ScheduleWarning[];
}

export type ScheduleTaskPayload = {
  name: string;
  expression: string;
  enabled: boolean;
} & (
  | { mode: 'command'; command: string }
  | { mode: 'script'; scriptPath: string; scriptArgs?: string }
);

export interface SchedulePreviewResult {
  valid: boolean;
  error?: string;
  field?: string;
  nextRuns: string[];
}

export interface ScheduleImportEntry {
  key: string;
  name: string;
}

/** Schedule API 错误：保留状态码、机器码、字段与 409 冲突时附带的最新快照 */
export class ScheduleError extends Error {
  status: number;
  code: string;
  field?: string;
  state?: ScheduleState;
  constructor(
    message: string,
    status: number,
    code: string,
    opts: { field?: string; state?: ScheduleState } = {}
  ) {
    super(message);
    this.name = 'ScheduleError';
    this.status = status;
    this.code = code;
    this.field = opts.field;
    this.state = opts.state;
  }
}

const SCHEDULE_ERROR_TEXT: Record<string, string> = {
  disabled: 'Schedule is disabled.',
  unsupported: 'Schedule is not supported on this server.',
  'not-found': 'Task not found.',
  conflict: 'The system crontab was modified outside Schedule.',
  'invalid-revision': 'Reload Schedule and try again.',
  'crontab-failed': 'Could not access the system crontab.',
  'crontab-too-large': 'The crontab is too large to update.',
  'invalid-import': 'The selected entries could not be imported.',
};

function scheduleJsonInit(method: string, payload: unknown): RequestInit {
  return {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  };
}

async function scheduleRequest<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, init);
  if (r.status === 401) throw unauthorized();
  let body: unknown = null;
  try {
    body = await r.json();
  } catch {
    /* 非 JSON 响应按状态码处理 */
  }
  if (!r.ok) {
    const b = (body && typeof body === 'object' ? body : {}) as {
      error?: unknown;
      detail?: unknown;
      field?: unknown;
      state?: unknown;
    };
    const code = typeof b.error === 'string' ? b.error : '';
    const detail = typeof b.detail === 'string' && b.detail ? b.detail : '';
    const state =
      b.state && typeof b.state === 'object' ? (b.state as ScheduleState) : undefined;
    throw new ScheduleError(detail || SCHEDULE_ERROR_TEXT[code] || `HTTP ${r.status}`, r.status, code || 'http-error', {
      field: typeof b.field === 'string' ? b.field : undefined,
      state,
    });
  }
  return body as T;
}

export const fetchSchedule = () => scheduleRequest<ScheduleState>('./api/schedule');

export const previewSchedule = (expression: string) =>
  scheduleRequest<SchedulePreviewResult>('./api/schedule/preview', scheduleJsonInit('POST', { expression }));

export const createScheduleTask = (revision: string, payload: ScheduleTaskPayload) =>
  scheduleRequest<ScheduleState>('./api/schedule/tasks', scheduleJsonInit('POST', { revision, ...payload }));

export const updateScheduleTask = (id: string, revision: string, payload: ScheduleTaskPayload) =>
  scheduleRequest<ScheduleState>(
    `./api/schedule/tasks/${encodeURIComponent(id)}`,
    scheduleJsonInit('PUT', { revision, ...payload })
  );

export const deleteScheduleTask = (id: string, revision: string) =>
  scheduleRequest<ScheduleState>(
    `./api/schedule/tasks/${encodeURIComponent(id)}`,
    scheduleJsonInit('DELETE', { revision })
  );

export const importScheduleEntries = (revision: string, entries: ScheduleImportEntry[]) =>
  scheduleRequest<ScheduleState>('./api/schedule/import', scheduleJsonInit('POST', { revision, entries }));

/* ============================ 首次安装引导 Setup ============================ */

export interface SetupDefaults {
  jwtExpiresIn: number;
  rememberExpiresIn: number;
  cookieSecure: 'auto' | 'always' | 'never';
}

export type SetupListenerSource = 'env' | 'dotenv' | 'config' | 'default';

/** 启动期监听参数（HOST / PORT / BASE_PATH，环境变量或 .env；Setup 不修改） */
export interface SetupListener {
  host: string;
  port: number;
  basePath: string;
  source: SetupListenerSource;
  sources?: {
    host: SetupListenerSource;
    port: SetupListenerSource;
    basePath: SetupListenerSource;
  };
}

export interface SetupStatus {
  initialized: boolean;
  defaults?: SetupDefaults;
  listen?: SetupListener;
}

export interface SetupPayload {
  password: string;
  username: string;
  jwtSecret: string;
  jwtExpiresIn: number;
  rememberExpiresIn: number;
  cookieSecure: 'auto' | 'always' | 'never';
  publicOrigin: string[];
}

export interface SetupCompleteResult {
  ok: true;
}

export async function fetchSetupStatus(): Promise<SetupStatus> {
  const r = await fetch('./api/setup/status');
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json() as Promise<SetupStatus>;
}

export class SetupError extends Error {
  status: number;
  field?: string;
  constructor(message: string, status: number, field?: string) {
    super(message);
    this.name = 'SetupError';
    this.status = status;
    this.field = field;
  }
}

export async function completeSetup(payload: SetupPayload): Promise<SetupCompleteResult> {
  const r = await fetch('./api/setup/complete', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = (await r.json().catch(() => null)) as
    | { ok?: boolean; error?: string; field?: string }
    | null;
  if (!r.ok || !data?.ok) {
    throw new SetupError(data?.error || `HTTP ${r.status}`, r.status, data?.field);
  }
  return { ok: true };
}

/* ======================== 应用级配置（/api/config/apps/:app） ======================== */

export type ConfigAppKey =
  | 'monitor'
  | 'files'
  | 'editor'
  | 'converter'
  | 'camera'
  | 'printer'
  | 'ledger'
  | 'terminal'
  | 'shortcuts'
  | 'schedule'
  | 'certs'
  | 'chat'
  | 'notifications';

export type DeepPartial<T> = {
  [K in keyof T]?: T[K] extends Array<infer U> ? U[] : T[K] extends object ? DeepPartial<T[K]> : T[K];
};

export interface MonitorAppConfig {
  diskMounts: string[];
  collectIntervalMs: number;
  dockerIntervalMs: number;
  processIntervalMs: number;
  processTopN: number;
}

export interface FilesAppConfig {
  fsRoots: string[];
  archive: { tarPath: string; unzipPath: string; zipPath: string };
}

export interface EditorAppConfig {
  drafts: { dir: string; maxEntries: number; retentionDays: number };
  export: { pandocPath: string; timeoutMs: number };
}

export interface ConverterAppConfig {
  bin: string;
  timeoutMs: number;
}

export interface CameraAppConfig {
  enabled: boolean;
  device: string;
  width: number;
  height: number;
  fps: number;
  quality: number;
  highQualityPhoto: boolean;
  photoWidth: number;
  photoHeight: number;
  recordAudio: boolean;
  audioDevice: string;
  recordMaxSeconds: number;
  streamIdleMs: number;
  photoDir: string;
  videoDir: string;
  ffmpegPath: string;
}

export interface PrinterAppConfig {
  enabled: boolean;
  intervalMs: number;
  historyLimit: number;
  historyIntervalMs: number;
  cupsUrl: string;
  cupsUser: string;
  /** 仅用于 PUT 写入；GET 响应不返回明文，由 secrets.cupsPassword 表示是否已设置 */
  cupsPassword?: string;
  /** 由 Printer 管理的打印机名称列表；null = 管理 CUPS 上全部打印机 */
  printers: string[] | null;
  cupsTimeoutMs: number;
  cupsInsecureTls: boolean;
}

export interface LedgerAppConfig {
  enabled: boolean;
  dbPath: string;
  maxImportBytes: number;
  busyTimeoutMs: number;
  backupDir: string;
  backupKeep: number;
  maxBackupBytes: number;
  autoBackupOnImport: boolean;
}

export interface TerminalAppConfig {
  enabled: boolean;
  backend: 'auto' | 'ttyd' | 'native';
  ttydPath: string;
  ttydPort: number;
  ttydArgs: string[];
  cwd: string;
  wsl: boolean;
  heartbeatEnabled: boolean;
  heartbeatIntervalMs: number;
}

export interface ShortcutsAppConfig {
  dir: string;
  roots: string[];
  historyLimit: number;
  logMaxBytes: number;
  maxActive: number;
  stopGraceMs: number;
  gitSafeDirectory: string;
}

export interface ScheduleAppConfig {
  enabled: boolean;
  crontabPath: string;
}

export interface CertsAppConfig {
  enabled: boolean;
  acmeHome: string;
  workspaceDir: string;
  /** "domain" 或 "domain:port" 列表 */
  domains: string[];
  warnDays: number;
  criticalDays: number;
  intervalMs: number;
  probeTimeoutMs: number;
  historyLimit: number;
  renewTimeoutMs: number;
  npm: {
    enabled: boolean;
    url: string;
    user: string;
    /** 只读 secret：API 不回传明文 */
    password?: string;
    timeoutMs: number;
  };
}

export interface ChatAppConfig {
  hermes: {
    enabled: boolean;
    baseUrl: string;
    apiKey?: string;
    apiServerKey?: string;
    model: string;
    timeoutMs: number;
    skillsSnapshot: string;
  };
}

export interface NotificationsAppConfig {
  enabled: boolean;
  sound: boolean;
  toastEnabled: boolean;
  toastDurationMs: number;
  dndEnabled: boolean;
  dndStart: string;
  dndEnd: string;
  missedGraceMinutes: number;
  retentionDays: number;
  historyLimit: number;
  /** appPassword 仅 PUT 写入；GET 响应脱敏，通过 secrets['gmail.appPassword'] 判断是否已保存 */
  gmail: {
    enabled: boolean;
    address: string;
    to: string;
    minLevel: 'info' | 'success' | 'warning' | 'critical';
    sources: {
      monitor: boolean;
      certs: boolean;
      reminders: boolean;
      schedule: boolean;
      shortcuts: boolean;
    };
  };
  sources: {
    monitor: {
      enabled: boolean;
      cpuPct: number;
      memPct: number;
      diskPct: number;
      consecutiveSamples: number;
      cooldownMinutes: number;
      recovery: boolean;
    };
    certs: {
      enabled: boolean;
      cooldownMinutes: number;
      recovery: boolean;
    };
    reminders: {
      enabled: boolean;
    };
    schedule: {
      enabled: boolean;
    };
    shortcuts: {
      enabled: boolean;
    };
  };
}

export interface AppConfigMap {
  monitor: MonitorAppConfig;
  files: FilesAppConfig;
  editor: EditorAppConfig;
  converter: ConverterAppConfig;
  camera: CameraAppConfig;
  printer: PrinterAppConfig;
  ledger: LedgerAppConfig;
  terminal: TerminalAppConfig;
  shortcuts: ShortcutsAppConfig;
  schedule: ScheduleAppConfig;
  certs: CertsAppConfig;
  chat: ChatAppConfig;
  notifications: NotificationsAppConfig;
}

export interface AppConfigResponse<T = Record<string, unknown>> {
  app: ConfigAppKey;
  config: T;
  secrets: Record<string, boolean>;
  configPath: string;
  restartFields: string[];
}

export interface SaveAppConfigResponse<T = Record<string, unknown>> {
  ok: true;
  app: ConfigAppKey;
  config: T;
  secrets: Record<string, boolean>;
  restartRequired: boolean;
  restartFields: string[];
}

export class AppConfigError extends Error {
  status: number;
  field?: string;
  constructor(message: string, status: number, field?: string) {
    super(message);
    this.name = 'AppConfigError';
    this.status = status;
    this.field = field;
  }
}

async function appConfigRequest<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, init);
  if (r.status === 401) throw unauthorized();
  const data = (await r.json().catch(() => null)) as
    | (T & { error?: string; field?: string })
    | null;
  if (!r.ok) throw new AppConfigError(data?.error || `HTTP ${r.status}`, r.status, data?.field);
  return data as T;
}

export function fetchAppConfig<K extends ConfigAppKey>(
  app: K
): Promise<AppConfigResponse<AppConfigMap[K]>> {
  return appConfigRequest<AppConfigResponse<AppConfigMap[K]>>(`./api/config/apps/${app}`);
}

export function saveAppConfig<K extends ConfigAppKey>(
  app: K,
  patch: DeepPartial<AppConfigMap[K]> | Record<string, unknown>
): Promise<SaveAppConfigResponse<AppConfigMap[K]>> {
  return appConfigRequest<SaveAppConfigResponse<AppConfigMap[K]>>(`./api/config/apps/${app}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
}

/* ======================== Camera（/api/camera/*，Linux 服务端采集） ======================== */

export interface CameraDevice {
  id: string;
  path: string;
  name: string;
}

export interface CameraFfmpegInfo {
  available: boolean;
  bin: string;
  version: string;
  error: string;
}

export interface CameraRecordingInfo {
  name: string;
  startedAt: number;
  maxSeconds: number;
}

export interface CameraStatus {
  enabled: boolean;
  supported: boolean;
  ffmpeg: CameraFfmpegInfo;
  devices: CameraDevice[];
  device: string;
  state: 'idle' | 'streaming' | 'recording';
  preview: { width: number; height: number; fps: number; quality: number };
  audio: { enabled: boolean; available: boolean; device: string };
  recording: CameraRecordingInfo | null;
  viewers: number;
  dirs: { photos: string; videos: string };
  error: string;
}

export interface CameraItem {
  kind: 'photo' | 'video';
  name: string;
  size: number;
  mtime: number;
  url: string;
}

export interface CameraPhotoResult {
  ok: true;
  item: CameraItem;
}

export interface CameraRecordStartResult {
  ok: true;
  name: string;
  startedAt: number;
  maxSeconds: number;
}

export interface CameraRecordStopResult {
  ok: true;
  item: CameraItem | null;
  durationMs: number;
}

export class CameraError extends Error {
  status: number;
  code: string;
  constructor(message: string, status: number, code = '') {
    super(message);
    this.name = 'CameraError';
    this.status = status;
    this.code = code;
  }
}

async function cameraRequest<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, init);
  if (r.status === 401) throw unauthorized();
  const data = (await r.json().catch(() => null)) as (T & { error?: string; code?: string }) | null;
  if (!r.ok) throw new CameraError(data?.error || `HTTP ${r.status}`, r.status, data?.code || '');
  if (!data) throw new CameraError(`HTTP ${r.status}`, r.status, '');
  return data as T;
}

export function fetchCameraStatus(refresh = false): Promise<CameraStatus> {
  return cameraRequest<CameraStatus>(`./api/camera/status${refresh ? '?refresh=1' : ''}`);
}

export function takeCameraPhoto(): Promise<CameraPhotoResult> {
  return cameraRequest<CameraPhotoResult>('./api/camera/photo', { method: 'POST' });
}

export function startCameraRecording(): Promise<CameraRecordStartResult> {
  return cameraRequest<CameraRecordStartResult>('./api/camera/record/start', { method: 'POST' });
}

export function stopCameraRecording(): Promise<CameraRecordStopResult> {
  return cameraRequest<CameraRecordStopResult>('./api/camera/record/stop', { method: 'POST' });
}

export function fetchCameraAlbum(kind?: 'photo' | 'video'): Promise<{ items: CameraItem[] }> {
  return cameraRequest<{ items: CameraItem[] }>(`./api/camera/album${kind ? `?kind=${kind}` : ''}`);
}

export function deleteCameraFile(kind: 'photo' | 'video', name: string): Promise<{ ok: true }> {
  return cameraRequest<{ ok: true }>(`./api/camera/files/${kind}/${encodeURIComponent(name)}`, {
    method: 'DELETE',
  });
}

export function cameraStreamUrl(nonce?: number): string {
  return `./api/camera/stream${nonce ? `?t=${nonce}` : ''}`;
}

export function cameraMediaUrl(kind: 'photo' | 'video', name: string): string {
  return `./api/camera/files/${kind}/${encodeURIComponent(name)}`;
}
