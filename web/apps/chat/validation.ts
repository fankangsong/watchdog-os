/** Chat 配置表单共用校验与密钥字段映射（Settings / 启动引导 / Usage Dashboard 面板共用）。 */

export type SecretField = 'hermesApiKey' | 'hermesApiServerKey' | 'deepseekKey' | 'zaiKey';

export const SECRET_PATHS: Record<SecretField, string> = {
  hermesApiKey: 'hermes.apiKey',
  hermesApiServerKey: 'hermes.apiServerKey',
  deepseekKey: 'usage.deepseekKey',
  zaiKey: 'usage.zaiKey',
};

export const SECRET_FIELDS: SecretField[] = ['hermesApiKey', 'hermesApiServerKey', 'deepseekKey', 'zaiKey'];

/** 校验 http(s) URL；required=false 时允许空串（表示使用默认 URL）。 */
export function urlError(raw: string, required: boolean): string | null {
  const s = raw.trim();
  if (!s) return required ? 'Base URL is required.' : null;
  if (s.length > 1024) return 'The URL is too long.';
  try {
    const u = new URL(s);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('bad protocol');
  } catch {
    return 'Enter a valid http(s) URL.';
  }
  return null;
}

/** 上游 Bearer 仅允许可见 ASCII：空白/控制字符/中文会让 HTTP 请求头构造失败 */
const SECRET_TOKEN_RE = /^[\x21-\x7e]+$/;

export function secretError(raw: string): string | null {
  const s = raw.trim();
  if (!s) return null;
  if (new TextEncoder().encode(s).length > 4096) return 'The key is too long.';
  if (!SECRET_TOKEN_RE.test(s)) return 'Use visible ASCII characters only (no spaces or non-ASCII).';
  if (/^https?:\/\//i.test(s)) return 'Enter an API Key, not a URL.';
  return null;
}

export function pathError(raw: string): string | null {
  return raw.trim().length > 1024 ? 'The path is too long.' : null;
}
