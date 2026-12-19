// 剪贴板工具：优先 async Clipboard API（需安全上下文，localhost 可用）；
// HTTP 内网 IP 部署场景下 navigator.clipboard 为 undefined 或被 NotAllowedError
// 拒绝，写入回落隐藏 textarea + execCommand('copy')，读取尝试 execCommand('paste')。
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // 非安全上下文会 reject，走 execCommand 兜底
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

/** 读取剪贴板文本：安全上下文走 async API；失败时尝试 execCommand('paste') 兜底。 */
export async function readClipboardText(): Promise<string> {
  try {
    if (navigator.clipboard?.readText) {
      const text = await navigator.clipboard.readText();
      if (text) return text;
    }
  } catch {
    // 非安全上下文 / 权限拒绝：走下面的兜底
  }
  try {
    const ta = document.createElement('textarea');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    const ok = document.execCommand('paste');
    const text = ok ? ta.value : '';
    ta.remove();
    return text;
  } catch {
    return '';
  }
}
