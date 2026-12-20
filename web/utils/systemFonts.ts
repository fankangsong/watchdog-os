/**
 * 系统字体枚举与字体族名校验（Terminal / Editor 共用）。
 *
 * 浏览器本地字体访问 API（当前 lib.dom.d.ts 尚未声明 queryLocalFonts）：
 * 不支持或被拒绝授权时由调用方提供常见字体兜底清单。
 */

/** 浏览器本地字体访问 API 的最小结构化类型。 */
interface LocalFontFace {
  family: string;
}

type LocalFontsWindow = Window & {
  queryLocalFonts?: () => Promise<LocalFontFace[]>;
};

export const MAX_SYSTEM_FONT_FAMILY_LENGTH = 64;

/** 清掉会破坏 CSS font-family 的字符，并按调用方上限截断（超长返回空串）。 */
export function sanitizeFontFamily(raw: unknown, maxLength = MAX_SYSTEM_FONT_FAMILY_LENGTH): string {
  if (typeof raw !== 'string') return '';
  const s = raw.trim().replace(/["'\\;{}<>]/g, '');
  return s.length > 0 && s.length <= maxLength ? s : '';
}

/** 从当前系统枚举字体族名；API 缺失或授权被拒时回落调用方提供的清单。 */
export async function listSystemFontFamilies(
  fallback: string[]
): Promise<{ families: string[]; fromSystem: boolean }> {
  const query = typeof window !== 'undefined' ? (window as LocalFontsWindow).queryLocalFonts : undefined;
  if (typeof query !== 'function') return { families: fallback, fromSystem: false };
  try {
    const fonts = await query.call(window);
    const families = new Set<string>();
    for (const font of fonts) {
      const name = sanitizeFontFamily(font.family);
      if (name) families.add(name);
    }
    if (!families.size) return { families: fallback, fromSystem: false };
    return { families: [...families].sort((a, b) => a.localeCompare(b)), fromSystem: true };
  } catch {
    return { families: fallback, fromSystem: false };
  }
}
