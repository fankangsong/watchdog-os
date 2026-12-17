// Markdown 渲染预览：marked 解析 + DOMPurify 净化（防 XSS）+ 相对路径图片改写
// 代码块右上角附加「复制」按钮：经 DOM API 挂载（不经 dangerouslySetInnerHTML，
// 无净化旁路风险），点击走事件委托；流式输出时 html 变化触发 effect 重新挂载
//
// 图片加载走 imageLoader 调度：并发闸门 + scope 取消 + blob URL。
// 原生 <img src> 由浏览器自行发请求、无法 abort，关窗后仍占着同源连接，
// 会挤掉文件列表等控制面接口；这里改为 data-fs-src 占位 + 受控加载，
// 视口外图片不发起请求，卸载/切文档时整 scope 取消。
import { useEffect, useMemo, useRef } from 'react';
import { marked } from 'marked';
import DOMPurify from 'dompurify';
import { fsRawUrl } from '../api';
import { cancelScope, loadImage } from '../utils/imageLoader';
import { copyText } from '../utils/clipboard';

marked.setOptions({ gfm: true, breaks: true });

/** 不可改写的 src 前缀：外部资源 / 内联数据 / 协议相对地址一律原样保留 */
const EXTERNAL_SRC = /^(https?:|data:|blob:|mailto:|\/\/)/i;

/** 组件实例唯一标识，避免同一文档在多个窗口预览时 scope 冲突 */
let uidSeq = 0;

/**
 * 把 markdown 内的图片 src 解析为宿主机绝对路径（基于 md 文件所在目录），无法解析返回 null。
 * - 先剥掉 query/hash（?v=1#x 等非 FS 路径语义）
 * - `./` `../` 与裸相对名逐段解析；分隔符兼容 / 与 \（Windows 开发环境）
 * - 以 / 或盘符开头视为宿主机绝对路径直接使用；越权由后端 fsAllowed 兜底（403 空显）
 */
function resolveImgSrc(docPath: string, src: string): string | null {
  const raw = src.trim();
  if (!raw || EXTERNAL_SRC.test(raw)) return null;
  const pathPart = raw.split(/[?#]/, 1)[0];
  if (!pathPart) return null;
  if (pathPart.startsWith('/') || /^[A-Za-z]:[\\/]/.test(pathPart)) return pathPart;
  // 基座 = docPath 去掉末尾最后一个路径段（文件名）后的目录部分
  const normDoc = docPath.replace(/[\\/]+$/, '');
  const lastSep = Math.max(normDoc.lastIndexOf('/'), normDoc.lastIndexOf('\\'));
  const base = lastSep >= 0 ? normDoc.slice(0, lastSep) : '';
  const segs: string[] = [];
  for (const seg of pathPart.split(/[\\/]+/)) {
    if (!seg || seg === '.') continue;
    if (seg === '..') segs.pop(); // 多于目录深度时 clamp（与 path.resolve 行为一致）
    else segs.push(seg);
  }
  return base ? `${base}/${segs.join('/')}` : segs.join('/');
}

/**
 * DOM 后处理：把相对路径的 img.src 改写为 data-fs-src 占位（去掉 src，
 * 阻止浏览器自行发请求），由下方受控 effect 按需加载并回填 blob URL。
 * 统一走 DOM 解析，同时覆盖 ![]() 语法与 markdown 内嵌的裸 <img> HTML。
 */
function rewriteImages(html: string, docPath: string): string {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  for (const img of Array.from(doc.querySelectorAll('img'))) {
    const attr = img.getAttribute('web');
    if (!attr) continue;
    const resolved = resolveImgSrc(docPath, attr);
    if (!resolved) continue;
    img.removeAttribute('web');
    img.setAttribute('data-fs-src', resolved);
  }
  return doc.body.innerHTML;
}

export function MarkdownPreview({
  source,
  docPath,
  scope,
}: {
  source: string;
  docPath?: string;
  /** 归属作用域（如 `finder:<winId>`）；缺省时用组件实例 id，仅靠卸载取消 */
  scope?: string;
}) {
  const html = useMemo(() => {
    const sanitized = DOMPurify.sanitize(marked.parse(source, { async: false }) as string);
    // docPath 缺省（如聊天气泡）无文件上下文，保持原行为
    return docPath ? rewriteImages(sanitized, docPath) : sanitized;
  }, [source, docPath]);
  const rootRef = useRef<HTMLDivElement>(null);
  const scopeRef = useRef(scope || `md:${docPath || 'anon'}:${++uidSeq}`);
  if (scope) scopeRef.current = scope;

  // 每次渲染后给所有 pre 挂复制按钮（流式输出会反复重渲染，按标记去重）
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    root.querySelectorAll('pre').forEach((pre) => {
      if (pre.dataset.copyBtn === '1') return;
      pre.dataset.copyBtn = '1';
      // 按钮挂在 pre 外层的 relative wrapper 上：pre 自身是滚动容器，
      // 绝对定位在 pre 内会跟随内容滚动
      const wrap = document.createElement('div');
      wrap.className = 'sp-md-code-wrap';
      pre.replaceWith(wrap);
      wrap.appendChild(pre);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'sp-md-copy';
      btn.textContent = 'Copy';
      btn.setAttribute('aria-label', 'Copy code');
      wrap.appendChild(btn);
    });
  }, [html]);

  // 受控加载内嵌图片：先取消上一次（含已完成的 blob URL），再对占位 img 建观察器
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    // 内容变化/卸载时整 scope 取消：abort 在飞请求 + revoke 旧 blob URL
    cancelScope(scopeRef.current);

    const imgs = Array.from(root.querySelectorAll<HTMLImageElement>('img[data-fs-src]'));
    if (imgs.length === 0) return;

    const load = (img: HTMLImageElement) => {
      const rawPath = img.getAttribute('data-fs-src');
      if (!rawPath) return;
      img.removeAttribute('data-fs-src'); // 防重复入队
      void loadImage(fsRawUrl(rawPath), scopeRef.current)
        .then((url) => {
          // img 可能已被后续渲染替换；赋给仍挂载在 root 内的节点才有效
          if (root.contains(img)) img.src = url;
        })
        .catch(() => { /* 取消是正常收尾，忽略 */ });
    };

    // 无 IntersectionObserver（老环境）时退化为全部加载
    if (typeof IntersectionObserver === 'undefined') {
      imgs.forEach(load);
      return () => cancelScope(scopeRef.current);
    }

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          observer.unobserve(entry.target);
          load(entry.target as HTMLImageElement);
        }
      },
      { rootMargin: '200px' }
    );
    imgs.forEach((img) => observer.observe(img));
    return () => {
      observer.disconnect();
      cancelScope(scopeRef.current);
    };
  }, [html]);

  const handleClick = (e: React.MouseEvent) => {
    const target = e.target as HTMLElement;
    const btn = target.closest('button.sp-md-copy') as HTMLButtonElement | null;
    if (!btn) return;
    const pre = btn.parentElement?.querySelector('pre');
    const code = pre?.querySelector('code')?.textContent ?? pre?.textContent ?? '';
    void copyText(code).then((ok) => {
      btn.textContent = ok ? 'Copied' : 'Copy failed';
      setTimeout(() => {
        btn.textContent = 'Copy';
      }, 1500);
    });
  };

  return (
    <div
      ref={rootRef}
      className="sp-md-preview"
      onClick={handleClick}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}
