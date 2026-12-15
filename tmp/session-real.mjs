// src/imageLoader.ts
var MAX_CONCURRENT = 3;
var queue = [];
var active = 0;
var byScope = /* @__PURE__ */ new Map();
var scopeUrls = /* @__PURE__ */ new Map();
var unauthorizedNotified = false;
function handleUnauthorized() {
  if (unauthorizedNotified) return;
  unauthorizedNotified = true;
  notifyUnauthorized();
}
function pump() {
  while (active < MAX_CONCURRENT && queue.length > 0) {
    const req = queue.shift();
    if (req.controller.signal.aborted) continue;
    req.started = true;
    active += 1;
    void run(req).finally(() => {
      active -= 1;
      pump();
    });
  }
}
async function run(req) {
  try {
    const resp = await fetch(req.url, {
      signal: req.controller.signal,
      credentials: "same-origin"
    });
    if (resp.status === 401) {
      handleUnauthorized();
      throw new Error("Unauthorized");
    }
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const blob = await resp.blob();
    if (req.controller.signal.aborted) return;
    const value = req.convert(blob, req.scope);
    if (req.controller.signal.aborted) {
      if (typeof value === "string") URL.revokeObjectURL(value);
      return;
    }
    req.resolve(value);
  } catch (err) {
    if (!(err instanceof DOMException && err.name === "AbortError")) req.reject(err);
  } finally {
    const set = byScope.get(req.scope);
    set?.delete(req);
    if (set?.size === 0) byScope.delete(req.scope);
  }
}
function cancelScope(scope) {
  const set = byScope.get(scope);
  if (set) {
    for (const req of set) {
      req.controller.abort();
      req.reject(new DOMException("Aborted", "AbortError"));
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
function cancelAll() {
  const scopes = /* @__PURE__ */ new Set([...byScope.keys(), ...scopeUrls.keys()]);
  for (const scope of scopes) cancelScope(scope);
  unauthorizedNotified = false;
}
if (typeof window !== "undefined") {
  window.addEventListener("pagehide", cancelAll);
}

// src/session.ts
var SESSION_KEYS = [
  "classicyDesktopState",
  // classicy 持久化的桌面 / 窗口 / 菜单 / 应用数据
  "classicyStorage",
  // classicy 应用数据（含宿主机 FS 树镜像）
  "classicyStorage:seq",
  "srv-editor-recent",
  // 最近打开的文件（服务端路径）
  "watchdog-chat-history",
  // 旧版聊天记录（服务端数据）
  "watchdog-chat-sessions"
];
var SESSION_KEY_PREFIXES = ["watchdog-chat-session:"];
function clearClientSession() {
  try {
    for (const k of SESSION_KEYS) localStorage.removeItem(k);
    const kill = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const k = localStorage.key(i);
      if (k && SESSION_KEY_PREFIXES.some((p) => k.startsWith(p))) kill.push(k);
    }
    kill.forEach((k) => localStorage.removeItem(k));
  } catch {
  }
}
var ending = false;
var SIGNED_OUT_FLAG = "wd-signed-out";
function endSession() {
  if (ending) return;
  ending = true;
  cancelAll();
  clearClientSession();
  try {
    sessionStorage.setItem(SIGNED_OUT_FLAG, "1");
  } catch {
  }
  window.location.replace(window.location.href);
}
function consumeSignedOutFlag() {
  try {
    const hit = sessionStorage.getItem(SIGNED_OUT_FLAG) === "1";
    if (hit) sessionStorage.removeItem(SIGNED_OUT_FLAG);
    return hit;
  } catch {
    return false;
  }
}
function notifyUnauthorized() {
  endSession();
}
function __resetSessionState() {
  ending = false;
}
export {
  __resetSessionState,
  clearClientSession,
  consumeSignedOutFlag,
  endSession,
  notifyUnauthorized
};
