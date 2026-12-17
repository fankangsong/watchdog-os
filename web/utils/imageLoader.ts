/**
 * 图片 / 原始文件加载调度中心（Files 单图、Markdown 内嵌图、PDF、Docx 共用）：
 *  1. 并发闸门：同源 HTTP/1.1 连接上限通常 6，最多占 3 路，给 fsList 等控制面接口留余量；
 *  2. scope 取消：每个请求登记到 scope（窗口 / 文档），关窗、切文档、退出 App、登出、页面卸载
 *     时按 scope 精确 abort 在飞请求并从队列移除未开始的任务，归还连接槽位；
 *  3. blob URL：fetch → blob → objectURL 供 <img>/<iframe> 使用，取消/卸载时 revoke，避免内存泄漏。
 *
 * 为什么不用原生 <img src>：`dangerouslySetInnerHTML` 注入的 <img> 由浏览器自行发请求，
 * 前端拿不到句柄、无法 abort —— 这正是「图片没传完关窗、重开后请求仍占连接」的根因。
 *
 * 不缓存：blob URL 仅本次会话内存有效，每次打开重新 fetch 原始文件，文件被替换后重开即是新图。
 */
import { notifyUnauthorized } from '../common/session';

/** 最大并发数（同源连接预留一半给控制面接口） */
const MAX_CONCURRENT = 3;

interface PendingRequest {
  url: string;
  scope: string;
  controller: AbortController;
  /** 成功时把 blob 转成结果（图片转 objectURL 并登记；docx 直接取 blob） */
  convert: (blob: Blob, scope: string) => unknown;
  resolve: (value: unknown) => void;
  reject: (reason: unknown) => void;
  started: boolean;
}

/** 等待队列（FIFO）+ 在飞计数，构成并发闸门 */
const queue: PendingRequest[] = [];
let active = 0;

/** scope -> 在飞/排队的请求（用于 abort 与 reject；已完成即移出） */
const byScope = new Map<string, Set<PendingRequest>>();
/** scope -> 已生成尚未 revoke 的 objectURL（scope 取消时统一释放） */
const scopeUrls = new Map<string, Set<string>>();

/** 401 幂等：批量图片同时 401 只触发一次全局登出（notifyUnauthorized 本身也幂等，这里减少抖动） */
let unauthorizedNotified = false;
function handleUnauthorized(): void {
  if (unauthorizedNotified) return;
  unauthorizedNotified = true;
  notifyUnauthorized();
}

function pump(): void {
  while (active < MAX_CONCURRENT && queue.length > 0) {
    const req = queue.shift()!;
    if (req.controller.signal.aborted) continue;
    req.started = true;
    active += 1;
    void run(req).finally(() => {
      active -= 1;
      pump();
    });
  }
}

async function run(req: PendingRequest): Promise<void> {
  try {
    const resp = await fetch(req.url, {
      signal: req.controller.signal,
      credentials: 'same-origin',
    });
    if (resp.status === 401) {
      handleUnauthorized();
      throw new Error('Unauthorized');
    }
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const blob = await resp.blob();
    // 上面每一处 await 之后都可能已被 cancel，二次校验再产出结果
    if (req.controller.signal.aborted) return;
    const value = req.convert(blob, req.scope);
    if (req.controller.signal.aborted) {
      // 转换（createObjectURL）与 cancel 交错：撤销刚生成的结果，不登记、不 resolve
      if (typeof value === 'string') URL.revokeObjectURL(value);
      return;
    }
    req.resolve(value);
  } catch (err) {
    // 取消 / 401 已由 cancelScope 结算，这里只上报真实失败
    if (!(err instanceof DOMException && err.name === 'AbortError')) req.reject(err);
  } finally {
    const set = byScope.get(req.scope);
    set?.delete(req);
    if (set?.size === 0) byScope.delete(req.scope);
  }
}

/** 入队一个请求；convert 在在飞上下文内同步执行，避免与取消交错泄漏资源 */
function request<T>(url: string, scope: string, convert: (blob: Blob, scope: string) => T): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const req: PendingRequest = {
      scope,
      controller: new AbortController(),
      convert,
      resolve: resolve as (value: unknown) => void,
      reject,
      started: false,
      url,
    };
    let set = byScope.get(scope);
    if (!set) {
      set = new Set();
      byScope.set(scope, set);
    }
    set.add(req);
    queue.push(req);
    pump();
  });
}

/** 登记 objectURL 到 scope，供取消时统一 revoke */
function registerUrl(scope: string, url: string): string {
  let urls = scopeUrls.get(scope);
  if (!urls) {
    urls = new Set();
    scopeUrls.set(scope, urls);
  }
  urls.add(url);
  return url;
}

/** 加载原始 blob（Docx 渲染复用同一调度与取消） */
export function loadBlob(url: string, scope: string): Promise<Blob> {
  return request<Blob>(url, scope, (blob) => blob);
}

/**
 * 加载一张图片，返回可直接赋给 <img src> 的 blob URL。
 * @param url  /api/fs/raw 的相对地址（由 fsRawUrl 生成）
 * @param scope 归属作用域（如 `finder:<winId>` / `md:<docPath>`），用于批量取消
 * 取消时 Promise 以 AbortError reject，调用方需自行忽略该错误。
 */
export function loadImage(url: string, scope: string): Promise<string> {
  return request<string>(url, scope, (blob, sc) => registerUrl(sc, URL.createObjectURL(blob)));
}

/**
 * 取消指定 scope 的全部请求：
 *  - abort 在飞 fetch（立即归还浏览器连接槽位）
 *  - reject 所有未完成的请求（含队列中未开始的，防止窗口关掉后还补发）
 *  - revoke 该 scope 已生成的全部 objectURL（释放 blob 内存）
 */
export function cancelScope(scope: string): void {
  const set = byScope.get(scope);
  if (set) {
    for (const req of set) {
      req.controller.abort();
      req.reject(new DOMException('Aborted', 'AbortError'));
    }
    byScope.delete(scope);
  }
  for (let i = queue.length - 1; i >= 0; i -= 1) {
    if (queue[i].scope === scope) queue.splice(i, 1);
  }
  const urls = scopeUrls.get(scope);
  if (urls) {
    for (const url of urls) URL.revokeObjectURL(url);
    scopeUrls.delete(scope);
  }
  pump();
}

/** 按前缀批量取消：如退出整个 Files App 时 cancelByPrefix('finder:') */
export function cancelByPrefix(prefix: string): void {
  const scopes = new Set<string>([...byScope.keys(), ...scopeUrls.keys()]);
  for (const scope of scopes) {
    if (scope.startsWith(prefix)) cancelScope(scope);
  }
}

/** 取消全部（登出 / 页面卸载） */
export function cancelAll(): void {
  const scopes = new Set<string>([...byScope.keys(), ...scopeUrls.keys()]);
  for (const scope of scopes) cancelScope(scope);
  unauthorizedNotified = false;
}

/** 仅供测试：当前在飞 / 排队数量 */
export function __stats(): { active: number; queued: number; scopes: number } {
  return { active, queued: queue.length, scopes: byScope.size };
}

/* 页面卸载兜底：刷新 / 关闭标签页时 abort 全部在途请求 */
if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', cancelAll);
}
