/**
 * 设备标识：记住密码会话用它派生设备指纹并绑定 JWT。
 *
 * 设计要点：
 * - localStorage 为权威源，Cookie（sp_did）只是传输载体 —— 浏览器每次请求自动携带，
 *   无需改动任何 fetch 调用点，后端 checkAuth 内部即可完成设备校验。
 * - 标识跨登录/登出保留：wd-device-id 刻意不加入 session.ts 的 SESSION_KEYS。
 * - 仅用随机 UUID，不掺 UA / 语言：浏览器升级或改语言不应导致 7 天内意外登出。
 * - 必须在首屏渲染前同步调用 ensureDeviceCookie()，否则持有 remember token 的用户
 *   首次 probeAuth() 会因缺 sp_did 被误判未登录。
 */

const LS_KEY = 'wd-device-id';
const COOKIE = 'sp_did';
const MAX_AGE = 604800; // 7 天，与后端 REMEMBER_EXPIRES_IN 默认值一致

function genId(): string {
  // randomUUID 仅在安全上下文（HTTPS / localhost）可用；HTTP 局域网访问需兜底
  const c = globalThis.crypto as Crypto | undefined;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
}

/** 幂等：恢复或生成设备 ID，并（重新）写入 Cookie 以续期。返回当前设备 ID。 */
export function ensureDeviceCookie(): string {
  let id = '';
  try {
    id = localStorage.getItem(LS_KEY) || '';
  } catch {
    // 存储被禁用时仍可本次会话内使用生成的 ID
  }
  if (!/^[A-Za-z0-9-]{8,64}$/.test(id)) {
    id = genId();
    try {
      localStorage.setItem(LS_KEY, id);
    } catch {
      // 写入失败不影响 Cookie 与本次会话
    }
  }
  document.cookie = `${COOKIE}=${id}; Path=/; SameSite=Lax; Max-Age=${MAX_AGE}`;
  return id;
}
