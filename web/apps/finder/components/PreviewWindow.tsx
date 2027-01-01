// 预览窗口：图片内联 / Markdown 渲染（可切源码）/ HTML 沙箱渲染（可切源码）/ 文本只读高亮 / PDF 与 Docx
// 文本类预览（text / markdown / html）带 Editor 同款工具条：Theme / Size 弹出菜单与 Source 开关，
// 显隐经 View 菜单 Show Toolbar 切换，偏好（工具条 / 字号 / 主题）持久化在 localStorage。
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import './PreviewWindow.css';
// 与 Editor 完全同观感的工具条：直接复用 editor/styles.css 的 pt-editor-* 内容区样式
// （全局 class，EditorApp 挂载时已加载；此处显式引入保证独立可用）
import '../../editor/styles.css';
import type { CSSProperties, KeyboardEvent as ReactKeyboardEvent, MouseEvent as ReactMouseEvent } from 'react';
import { ClassicyWindow } from '@classicy/classicy';
import type { ClassicyMenuItem } from '@classicy/classicy';
import { EDITOR_THEMES } from '../../../common/stores/editorThemes';
import type { EditorThemeId } from '../../../common/stores/editorThemes';
import { fsRawUrl, fsRead, Unauthorized } from '../../../api';
import type { FsEntry } from '../../../api';
import { fmtBytes } from '../../../utils/format';
import { useViewport } from '../../../utils/responsive';
import { cancelScope, loadBlob, loadImage } from '../../../utils/imageLoader';
import { DocxPreview } from '../../../ui/DocxPreview';
import {
  APP_ID,
  APP_NAME,
  ICON,
  PREVIEW_DEFAULT_FONT_SIZE,
  PREVIEW_FONT_SIZES,
  ZOOM_MAX,
  ZOOM_MIN,
  ZOOM_STEP,
  iconFor,
  loadPreviewPrefs,
  savePreviewPrefs,
} from '../lib';
import type { PreviewPrefs } from '../lib';
import { quitMenuItem } from '../../../utils/quitMenuItem';

/* 重型预览渲染器按需加载：CodeMirror / marked+DOMPurify 只在打开对应预览时下载。 */
const CodeEditor = lazy(() => import('../../../ui/CodeEditor').then((m) => ({ default: m.CodeEditor })));
const MarkdownPreview = lazy(() =>
  import('../../../ui/MarkdownPreview').then((m) => ({ default: m.MarkdownPreview }))
);
const lazyFallback = <div className="wd-fm-preview-body"><span className="wd-muted">Loading…</span></div>;

/** 工具条普通文本按钮：与 Editor ToolButton 同款（复用 pt-editor-tool 样式） */
function PreviewToolButton({ label, onClick, disabled }: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <button type="button" className="pt-editor-tool" disabled={disabled} onClick={onClick}>
      {label}
    </button>
  );
}

/** 工具条复选框：与 Editor ToolCheckbox 同款（复用 pt-editor-check 样式） */
function PreviewToolCheckbox({ id, label, checked, disabled, onChange }: {
  id: string;
  label: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <label className="pt-editor-check" htmlFor={id}>
      <input
        id={id}
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span>{label}</span>
    </label>
  );
}

/* ---------- HTML 预览：沙箱 iframe + CSP + 本地相对资源内联 ---------- */
/** 沙箱 iframe 不含 allow-same-origin（opaque origin，读不到 Cookie / 母页 DOM）；
 *  CSP 再禁掉网络连接与表单提交，仅放行展示型资源；外链样式/脚本仍可加载以还原页面效果。 */
const HTML_PREVIEW_CSP =
  "default-src 'none'; script-src 'unsafe-inline' https: http: data:; " +
  "style-src 'unsafe-inline' https: http: data:; img-src https: http: data: blob:; " +
  "font-src https: http: data:; media-src https: http: data: blob:; " +
  "connect-src 'none'; form-action 'none'; base-uri 'none'";

/** 沙箱 iframe 是 opaque origin，真实 localStorage/sessionStorage 访问会抛 SecurityError。
 *  在 head 最前注入内存 Storage shim（Proxy 同时支持 getItem/setItem 与属性读写），
 *  并把 localStorage 的变更经 postMessage 交宿主页按文件路径持久化，重开预览仍保留存档。 */
const HTML_STORAGE_PREFIX = 'wd-fm-html-storage:';
const HTML_STORAGE_SHIM = (initialJson: string): string => `<script>
(function(){
  var saved = ${initialJson};
  function makeStorage(seed, persist){
    var d = Object.create(null);
    if (seed) { try { var o = JSON.parse(seed); if (o && typeof o === 'object') for (var k in o) if (typeof o[k] === 'string') d[k] = o[k]; } catch(e){} }
    var timer = 0;
    function flush(){
      timer = 0;
      if (!persist) return;
      try { parent.postMessage({ type: 'wd-fm-html-storage', data: JSON.stringify(d) }, '*'); } catch(e){}
    }
    function touch(){ if (persist && !timer) timer = setTimeout(flush, 100); }
    var api = {
      getItem: function(k){ k = String(k); return Object.prototype.hasOwnProperty.call(d, k) ? d[k] : null; },
      setItem: function(k, v){ d[String(k)] = String(v); touch(); },
      removeItem: function(k){ delete d[String(k)]; touch(); },
      clear: function(){ d = Object.create(null); touch(); },
      key: function(i){ var ks = Object.keys(d); return i >= 0 && i < ks.length ? ks[i] : null; }
    };
    Object.defineProperty(api, 'length', { get: function(){ return Object.keys(d).length; }, configurable: true });
    return new Proxy(api, {
      get: function(t, p){ if (typeof p === 'string' && p in t) return t[p]; return typeof p === 'string' && Object.prototype.hasOwnProperty.call(d, p) ? d[p] : undefined; },
      set: function(t, p, v){ if (typeof p === 'string'){ d[p] = String(v); touch(); } return true; },
      deleteProperty: function(t, p){ if (typeof p === 'string'){ delete d[p]; touch(); } return true; },
      has: function(t, p){ return typeof p === 'string' && (p in t || Object.prototype.hasOwnProperty.call(d, p)); },
      ownKeys: function(){ return Object.keys(d); },
      getOwnPropertyDescriptor: function(t, p){ return typeof p === 'string' && Object.prototype.hasOwnProperty.call(d, p) ? { enumerable: true, configurable: true, value: d[p] } : undefined; }
    });
  }
  try { Object.defineProperty(window, 'localStorage', { value: makeStorage(saved, true), configurable: true }); } catch(e){}
  try { Object.defineProperty(window, 'sessionStorage', { value: makeStorage(null, false), configurable: true }); } catch(e){}
})();
</script>`;

function readHtmlStorage(path: string): string {
  try { return localStorage.getItem(HTML_STORAGE_PREFIX + path) || '{}'; } catch { return '{}'; }
}

/** 内联资源按扩展名补 MIME（/api/fs/raw 非图片/PDF 返回 octet-stream，data: URL 需真实类型） */
const HTML_ASSET_MIME: Record<string, string> = {
  '.css': 'text/css', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.webp': 'image/webp', '.bmp': 'image/bmp', '.ico': 'image/x-icon',
  '.avif': 'image/avif', '.woff': 'font/woff', '.woff2': 'font/woff2',
  '.ttf': 'font/ttf', '.otf': 'font/otf', '.mp3': 'audio/mpeg',
  '.mp4': 'video/mp4', '.webm': 'video/webm',
};
const EXTERNAL_REF = /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i;
const HTML_ASSET_SELECTORS: Array<[string, string]> = [
  ['img[src]', 'src'],
  ['link[rel~="stylesheet"][href]', 'href'],
  ['script[src]', 'src'],
  ['source[src]', 'src'],
  ['video[poster]', 'poster'],
  ['audio[src]', 'src'],
];

/** 相对路径 → 宿主机绝对路径（与 MarkdownPreview.resolveImgSrc 同规则）；外链/锚点返回 null */
function resolveLocalRef(docPath: string, ref: string): string | null {
  const raw = ref.trim();
  if (!raw || EXTERNAL_REF.test(raw) || raw.startsWith('#')) return null;
  const pathPart = raw.split(/[?#]/, 1)[0];
  if (!pathPart) return null;
  if (pathPart.startsWith('/') || /^[A-Za-z]:[\\/]/.test(pathPart)) return pathPart;
  const normDoc = docPath.replace(/[\\/]+$/, '');
  const lastSep = Math.max(normDoc.lastIndexOf('/'), normDoc.lastIndexOf('\\'));
  const base = lastSep >= 0 ? normDoc.slice(0, lastSep) : '';
  const segs: string[] = [];
  for (const seg of pathPart.split(/[\\/]+/)) {
    if (!seg || seg === '.') continue;
    if (seg === '..') segs.pop(); // 多于目录深度时 clamp（与 path.resolve 一致）
    else segs.push(seg);
  }
  return base ? `${base}/${segs.join('/')}` : segs.join('/');
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(String(fr.result));
    fr.onerror = () => reject(fr.error || new Error('Failed to read asset'));
    fr.readAsDataURL(blob);
  });
}

/** 解析 HTML → 注入 CSP → 把相对路径的本地资源经 imageLoader 内联为 data: URL → 序列化为 srcDoc。
 *  沙箱 iframe 无 Cookie，无法直接请求受保护的 /api/fs/raw，故资源需由宿主页鉴权后内联。 */
async function buildHtmlSrcDoc(
  html: string,
  docPath: string,
  scope: string,
  initialStorage: string
): Promise<string> {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const meta = doc.createElement('meta');
  meta.setAttribute('http-equiv', 'Content-Security-Policy');
  meta.setAttribute('content', HTML_PREVIEW_CSP);
  doc.head.insertBefore(meta, doc.head.firstChild);
  // 注入顺序：CSP → Storage shim → 页面自身脚本，确保页面首次读存档时 shim 已就位
  const shim = doc.createElement('script');
  shim.textContent = HTML_STORAGE_SHIM(initialStorage.replace(/</g, '\\u003c'));
  doc.head.insertBefore(shim, meta.nextSibling);

  const refs: Array<{ el: Element; attr: string; resolved: string }> = [];
  for (const [sel, attr] of HTML_ASSET_SELECTORS) {
    for (const el of Array.from(doc.querySelectorAll(sel))) {
      const val = el.getAttribute(attr);
      const resolved = val ? resolveLocalRef(docPath, val) : null;
      if (resolved) refs.push({ el, attr, resolved });
    }
  }
  await Promise.all(
    refs.map(async ({ el, attr, resolved }) => {
      try {
        const blob = await loadBlob(fsRawUrl(resolved), scope);
        const i = resolved.lastIndexOf('.');
        const mime = i >= 0 ? HTML_ASSET_MIME[resolved.slice(i).toLowerCase()] : undefined;
        const typed = mime && mime !== blob.type ? new Blob([blob], { type: mime }) : blob;
        el.setAttribute(attr, await blobToDataUrl(typed));
      } catch {
        // 单个资源缺失或 scope 被取消时忽略，不影响整页渲染
      }
    })
  );
  const doctype = doc.doctype ? new XMLSerializer().serializeToString(doc.doctype) : '<!DOCTYPE html>';
  return doctype + doc.documentElement.outerHTML;
}

/** 预览窗口：图片内联 / Markdown 渲染（可切源码）/ HTML 沙箱渲染（可切源码）/ 文本只读高亮 */
export function PreviewWindow({
  entry,
  winId,
  onEdit,
  onDownload,
  onPrint,
  onClose,
  onLogout,
  aboutMenuItem,
}: {
  entry: FsEntry;
  winId: string;
  onEdit: (entry: FsEntry) => void;
  onDownload: () => void;
  onPrint: (entry: FsEntry) => void;
  onClose: () => void;
  onLogout: () => void;
  aboutMenuItem: ClassicyMenuItem;
}) {
  const [state, setState] = useState<{ loading: boolean; error: string; content: string }>({
    loading: true,
    error: '',
    content: '',
  });
  const [source, setSource] = useState(false);
  /* 预览偏好：工具条显隐 / 正文字号 / 源码主题（localStorage 持久化，每次变更即落盘） */
  const [pvPrefs, setPvPrefs] = useState<PreviewPrefs>(loadPreviewPrefs);
  // HTML 渲染后的 srcDoc（含 CSP 与内联本地资源）
  const [htmlDoc, setHtmlDoc] = useState('');
  // 单图 / PDF 的 blob URL（受控加载，可取消）；空串表示仍在加载
  const [mediaUrl, setMediaUrl] = useState('');
  const mediaScope = `finder:${winId}`;
  const htmlFrameRef = useRef<HTMLIFrameElement | null>(null);

  const isMd = entry.previewable === 'markdown';
  const isImage = entry.previewable === 'image';
  const isPdf = entry.previewable === 'pdf';
  const isHtml = entry.previewable === 'html';
  const { layout } = useViewport();
  const mobile = layout === 'mobile';
  const canRender = isMd || isHtml;
  const canEdit = entry.previewable === 'text' || canRender;
  /* 文本类预览：工具条 / 字号 / 主题只对这类文件生效 */
  const textish = entry.previewable === 'text' || isMd || isHtml;

  /** 预览偏好变更入口：合并后立刻写 localStorage */
  const updatePreviewPrefs = useCallback((patch: Partial<PreviewPrefs>) => {
    setPvPrefs((p) => {
      const next = { ...p, ...patch };
      savePreviewPrefs(next);
      return next;
    });
  }, []);

  /** 正文字号步进：沿 PREVIEW_FONT_SIZES 清单 ±1 档（菜单 Zoom In/Out 与 ⌘± 共用） */
  const stepFontSize = useCallback((dir: 1 | -1) => {
    setPvPrefs((p) => {
      const idx = PREVIEW_FONT_SIZES.indexOf(p.fontSize);
      const cur = idx < 0 ? PREVIEW_FONT_SIZES.indexOf(PREVIEW_DEFAULT_FONT_SIZE) : idx;
      const next = PREVIEW_FONT_SIZES[Math.min(PREVIEW_FONT_SIZES.length - 1, Math.max(0, cur + dir))];
      const merged = { ...p, fontSize: next };
      savePreviewPrefs(merged);
      return merged;
    });
  }, []);

  // 单图 / PDF：经 imageLoader 受控加载，关闭窗口/切文件时整 scope 取消，
  // 归还同源连接，避免原生 <img>/<iframe> 请求无法 abort 而挤占列表接口。
  useEffect(() => {
    if (entry.previewable !== 'image' && entry.previewable !== 'pdf') return;
    let alive = true;
    setMediaUrl('');
    void loadImage(fsRawUrl(entry.path), mediaScope)
      .then((url) => {
        if (alive) setMediaUrl(url);
      })
      .catch((e) => {
        if (!alive || (e instanceof DOMException && e.name === 'AbortError')) return;
        setState({ loading: false, error: (e as Error).message, content: '' });
      });
    return () => {
      alive = false;
      cancelScope(mediaScope);
    };
  }, [entry.path, entry.previewable, mediaScope]);

  // HTML：经 loadBlob 取原文（不受 2MB 文本上限约束，且可随 scope 取消），
  // 注入 CSP + 内联本地相对资源后作为 srcDoc 渲染；Source View 仍展示原始源码
  useEffect(() => {
    if (!isHtml) return;
    let alive = true;
    setHtmlDoc('');
    setState({ loading: true, error: '', content: '' });
    void (async () => {
      try {
        const blob = await loadBlob(fsRawUrl(entry.path), mediaScope);
        if (!alive) return;
        const html = await blob.text();
        if (!alive) return;
        const doc = await buildHtmlSrcDoc(html, entry.path, mediaScope, readHtmlStorage(entry.path));
        if (!alive) return;
        setHtmlDoc(doc);
        setState({ loading: false, error: '', content: html });
      } catch (e) {
        if (!alive || (e instanceof DOMException && e.name === 'AbortError')) return;
        setState({ loading: false, error: (e as Error).message, content: '' });
      }
    })();
    return () => {
      alive = false;
      cancelScope(mediaScope);
    };
  }, [isHtml, entry.path, mediaScope]);

  // 接收 HTML 沙箱内的存档变更：只接受当前预览 iframe 的消息，且只写当前文件路径对应的键
  useEffect(() => {
    if (!isHtml) return;
    const onMessage = (e: MessageEvent) => {
      if (e.source !== htmlFrameRef.current?.contentWindow) return;
      const data = e.data as { type?: unknown; data?: unknown } | null;
      if (!data || data.type !== 'wd-fm-html-storage' || typeof data.data !== 'string') return;
      try { localStorage.setItem(HTML_STORAGE_PREFIX + entry.path, data.data); } catch { /* 配额/隐私模式忽略 */ }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [isHtml, entry.path]);

  useEffect(() => {
    let alive = true;
    // pdf/docx 不走文本 read 通道（read 对二进制只返回 binary:true 标记），与 image 同为「无文本内容」分支；
    // html 由上面的专用 effect 加载并渲染
    if (isImage || entry.previewable === 'pdf' || entry.previewable === 'docx' || isHtml) {
      setState({ loading: false, error: '', content: '' });
      return;
    }
    setState({ loading: true, error: '', content: '' });
    void (async () => {
      try {
        const r = await fsRead(entry.path);
        if (!alive) return;
        if (r.tooLarge) {
          setState({ loading: false, error: `Too large to preview (${fmtBytes(r.size)}). Text preview is limited to 2MB.`, content: '' });
        } else if (r.binary) {
          setState({ loading: false, error: 'Binary file — download it to open.', content: '' });
        } else {
          setState({ loading: false, error: '', content: r.content ?? '' });
        }
      } catch (e) {
        if (!alive) return;
        if (e instanceof Unauthorized) return onLogout();
        setState({ loading: false, error: (e as Error).message, content: '' });
      }
    })();
    return () => {
      alive = false;
    };
  }, [entry.path, entry.previewable, isImage, isHtml, onLogout]);

  // ---- 图片缩放 / 平移 ----
  // 两种模式：fitMode（默认，等比缩放到不超出预览区，小图保持 100%）与手动 scale。
  // 图片按「原图像素 × 缩放」显式定宽高（而不是 transform: scale）——只有真实尺寸变化
  // 才会产生溢出，滚动容器才能正确出现滚动条并支持拖动平移。
  const [imgSize, setImgSize] = useState<{ w: number; h: number } | null>(null);
  const [boxSize, setBoxSize] = useState({ w: 0, h: 0 });
  const [scale, setScale] = useState(1);
  const [fitMode, setFitMode] = useState(true);
  const [panning, setPanning] = useState(false);
  const imgBoxRef = useRef<HTMLDivElement | null>(null);
  // 缩放后需要补偿的滚动量：在 useLayoutEffect（DOM 已按新尺寸更新、尚未绘制）里写入，
  // 保证「光标下的像素」在缩放前后不动，不会闪一下再跳
  const pendingScrollRef = useRef<{ left: number; top: number } | null>(null);

  /** 贴合窗口的缩放比例：只缩不放（小图按 100% 显示） */
  const fitScale = useMemo(() => {
    if (!imgSize || !boxSize.w || !boxSize.h) return 1;
    return Math.min(1, boxSize.w / imgSize.w, boxSize.h / imgSize.h);
  }, [imgSize, boxSize]);
  const zoom = fitMode ? fitScale : scale;

  // 预览区尺寸：窗口缩放 / 改大小后贴合比例要重算（ResizeObserver 比 window.resize 准，
  // 覆盖窗口本体拖动改尺寸的情形）
  useEffect(() => {
    const box = imgBoxRef.current;
    if (!isImage || !box) return;
    const measure = () => setBoxSize({ w: box.clientWidth, h: box.clientHeight });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(box);
    return () => ro.disconnect();
  }, [isImage, state.loading, state.error, entry.path]);

  useLayoutEffect(() => {
    const box = imgBoxRef.current;
    const p = pendingScrollRef.current;
    if (!box || !p) return;
    box.scrollLeft = p.left;
    box.scrollTop = p.top;
    pendingScrollRef.current = null;
  }, [zoom]);

  /**
   * 缩放到 next（相对原图像素）。anchor 为视口坐标的光标位置——给了就「以光标为不动点」，
   * 没给则以预览区中心为不动点。贴合态下内容可能小于可视区并被居中，故先换算成内容坐标
   * 再按比例映射回滚动量。
   */
  const zoomTo = useCallback(
    (next: number, anchor?: { x: number; y: number }) => {
      const target = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, next));
      const cur = fitMode ? fitScale : scale;
      if (!fitMode && Math.abs(target - cur) < 1e-4) return; // 已到边界，不产生无意义的重渲染
      const box = imgBoxRef.current;
      if (box && imgSize) {
        const rect = box.getBoundingClientRect();
        const ax = anchor ? anchor.x - rect.left - box.clientLeft : box.clientWidth / 2;
        const ay = anchor ? anchor.y - rect.top - box.clientTop : box.clientHeight / 2;
        const r = target / cur;
        const offX = Math.max(0, (box.clientWidth - imgSize.w * cur) / 2);
        const offY = Math.max(0, (box.clientHeight - imgSize.h * cur) / 2);
        pendingScrollRef.current = {
          left: (box.scrollLeft + ax - offX) * r + Math.max(0, (box.clientWidth - imgSize.w * target) / 2) - ax,
          top: (box.scrollTop + ay - offY) * r + Math.max(0, (box.clientHeight - imgSize.h * target) / 2) - ay,
        };
      }
      setFitMode(false);
      setScale(target);
    },
    [fitMode, fitScale, scale, imgSize]
  );

  const zoomBy = useCallback(
    (factor: number, anchor?: { x: number; y: number }) => zoomTo((fitMode ? fitScale : scale) * factor, anchor),
    [fitMode, fitScale, scale, zoomTo]
  );

  const zoomToFit = useCallback(() => setFitMode(true), []);
  const zoomToActual = useCallback(() => zoomTo(1), [zoomTo]);
  /** 双击手势：贴合态 → 100%，已手动缩放 → 回到贴合 */
  const toggleFitActual = useCallback(() => {
    if (fitMode) zoomTo(1);
    else setFitMode(true);
  }, [fitMode, zoomTo]);

  // 移动档触控：单指拖动平移滚动区，双指捏合以两指中点为不动点缩放，
  // 单指双击切换贴合 / 100%（不依赖移动浏览器不可靠的原生 dblclick）。
  // touch-action: none 防止浏览器接管单指滑动触发 pointercancel 打断双指捏合。
  const zoomStateRef = useRef({ fitMode, fitScale, scale, zoomTo, toggleFitActual });
  zoomStateRef.current = { fitMode, fitScale, scale, zoomTo, toggleFitActual };
  useEffect(() => {
    const box = imgBoxRef.current;
    if (!mobile || !isImage || !box) return;
    const points = new Map<number, { x: number; y: number; startX: number; startY: number }>();
    let pinchDist = 0;
    let pinchZoom = 1;
    let moved = false;
    let lastTap = 0;

    const onPointerDown = (e: PointerEvent) => {
      if (e.pointerType === 'mouse') return;
      box.focus({ preventScroll: true });
      try { box.setPointerCapture(e.pointerId); } catch { /* 合成事件无有效指针时忽略 */ }
      if (points.size === 0) moved = false;
      points.set(e.pointerId, { x: e.clientX, y: e.clientY, startX: e.clientX, startY: e.clientY });
      if (points.size === 2) {
        const [a, b] = Array.from(points.values());
        const { fitMode: fm, fitScale: fs, scale: sc } = zoomStateRef.current;
        pinchDist = Math.hypot(a.x - b.x, a.y - b.y);
        pinchZoom = fm ? fs : sc;
        moved = true;
      }
    };
    const onPointerMove = (e: PointerEvent) => {
      if (e.pointerType === 'mouse' || !points.has(e.pointerId)) return;
      const prev = points.get(e.pointerId)!;
      points.set(e.pointerId, { ...prev, x: e.clientX, y: e.clientY });
      if (Math.hypot(e.clientX - prev.startX, e.clientY - prev.startY) > 10) moved = true;
      if (points.size === 2 && pinchDist > 0) {
        e.preventDefault();
        const [a, b] = Array.from(points.values());
        const dist = Math.hypot(a.x - b.x, a.y - b.y);
        if (dist > 0) {
          zoomStateRef.current.zoomTo(pinchZoom * (dist / pinchDist), { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
        }
        return;
      }
      if (points.size === 1 && moved) {
        e.preventDefault();
        box.scrollLeft -= e.clientX - prev.x;
        box.scrollTop -= e.clientY - prev.y;
      }
    };
    const onPointerUp = (e: PointerEvent) => {
      const wasPinch = points.size >= 2;
      points.delete(e.pointerId);
      if (points.size < 2) pinchDist = 0;
      if (wasPinch || moved || e.pointerType === 'mouse') return;
      const now = Date.now();
      if (now - lastTap < 320) {
        zoomStateRef.current.toggleFitActual();
        lastTap = 0;
      } else {
        lastTap = now;
      }
    };

    box.addEventListener('pointerdown', onPointerDown);
    box.addEventListener('pointermove', onPointerMove, { passive: false });
    box.addEventListener('pointerup', onPointerUp);
    box.addEventListener('pointercancel', onPointerUp);
    return () => {
      box.removeEventListener('pointerdown', onPointerDown);
      box.removeEventListener('pointermove', onPointerMove);
      box.removeEventListener('pointerup', onPointerUp);
      box.removeEventListener('pointercancel', onPointerUp);
    };
  }, [mobile, isImage, state.loading, state.error, entry.path]);

  // Ctrl/⌘ + 滚轮缩放。不用 React 的 onWheel：它在根节点上是 passive 监听，
  // preventDefault 无效，浏览器会把 Ctrl+滚轮当成整页缩放
  useEffect(() => {
    const box = imgBoxRef.current;
    if (!isImage || !box) return;
    const onWheel = (e: WheelEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return; // 普通滚轮保留原生滚动（放大后滚动查看局部）
      e.preventDefault();
      zoomBy(e.deltaY < 0 ? ZOOM_STEP : 1 / ZOOM_STEP, { x: e.clientX, y: e.clientY });
    };
    box.addEventListener('wheel', onWheel, { passive: false });
    return () => box.removeEventListener('wheel', onWheel);
  }, [isImage, state.loading, state.error, entry.path, zoomBy]);

  /** 放大后内容溢出容器时，按住左键拖动平移（用滚动量实现，松手位置即焦点不变） */
  const startPan = useCallback((e: ReactMouseEvent<HTMLDivElement>) => {
    const box = imgBoxRef.current;
    if (!box || e.button !== 0) return;
    if (box.scrollWidth <= box.clientWidth && box.scrollHeight <= box.clientHeight) return;
    // 不 preventDefault：原生图片拖拽与文本选择分别由 img[draggable=false] 和 user-select
    // 拦住，而 preventDefault 会连带阻止点击聚焦，缩放快捷键就失去作用域
    const start = { x: e.clientX, y: e.clientY, left: box.scrollLeft, top: box.scrollTop };
    const onMove = (ev: MouseEvent) => {
      const b = imgBoxRef.current;
      if (!b) return;
      b.scrollLeft = start.left - (ev.clientX - start.x);
      b.scrollTop = start.top - (ev.clientY - start.y);
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      setPanning(false);
    };
    setPanning(true);
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  }, []);

  // 缩放快捷键：与 View 菜单声明一致（⌘+ / ⌘− / ⌘0 / ⌘9）。
  // 菜单项由 Classicy 分发器处理；这里在「焦点在预览区」时先一步接管并 preventDefault，
  // 使分发器跳过，避免多个预览窗口同时响应。
  // 图片预览缩放图片；文本类预览（text / markdown / html）改为调整正文字号（⌘0 复位默认字号）。
  const onPreviewKeyDown = useCallback(
    (e: ReactKeyboardEvent<HTMLDivElement>) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey) return;
      if (isImage) {
        if (e.key === '+' || e.key === '=') {
          e.preventDefault();
          zoomBy(ZOOM_STEP);
        } else if (e.key === '-' || e.key === '_') {
          e.preventDefault();
          zoomBy(1 / ZOOM_STEP);
        } else if (e.key === '0') {
          e.preventDefault();
          zoomToActual();
        } else if (e.key === '9') {
          e.preventDefault();
          zoomToFit();
        }
        return;
      }
      if (!textish) return; // PDF / Docx 预览不接管缩放键
      if (e.key === '+' || e.key === '=') {
        e.preventDefault();
        stepFontSize(1);
      } else if (e.key === '-' || e.key === '_') {
        e.preventDefault();
        stepFontSize(-1);
      } else if (e.key === '0') {
        e.preventDefault();
        updatePreviewPrefs({ fontSize: PREVIEW_DEFAULT_FONT_SIZE });
      }
    },
    [isImage, textish, zoomBy, zoomToActual, zoomToFit, stepFontSize, updatePreviewPrefs]
  );

  /** 内容超出可视区才启用拖拽平移（贴合态永远不超出）；+0.5 吸收亚像素误差 */
  const canPan = !!imgSize && (imgSize.w * zoom > boxSize.w + 0.5 || imgSize.h * zoom > boxSize.h + 0.5);

  // 预览窗口聚焦时的专属菜单：编辑/下载/视图切换在菜单栏
  const appMenu = useMemo(
    () => [
      {
        id: 'fm-pv-menu',
        title: APP_NAME,
        menuChildren: [
          aboutMenuItem,
          { id: 'spacer' },
          quitMenuItem(APP_ID, APP_NAME, ICON),
        ],
      },
      {
        id: 'fm-pv-file',
        title: 'File',
        menuChildren: [
          {
            id: 'fm-pv-m-edit',
            title: 'Open with Editor',
            keyboardShortcut: '⌘E',
            // 仅文本/Markdown/HTML 可编辑：不可用时保留菜单项置灰而非隐藏
            disabled: !canEdit,
            onClickFunc: () => onEdit(entry),
          },
          { id: 'fm-pv-m-download', title: 'Download', keyboardShortcut: '⌘D', onClickFunc: onDownload },
          { id: 'spacer' },
          { id: 'fm-pv-m-print', title: 'Print…', keyboardShortcut: '⌘P', onClickFunc: () => onPrint(entry) },
          { id: 'fm-pv-m-close', title: 'Close Window', keyboardShortcut: '⌘W', onClickFunc: onClose },
        ],
      },
      {
        id: 'fm-pv-view',
        title: 'View',
        menuChildren: [
          {
            id: 'fm-pv-m-rendered',
            title: 'Rendered View',
            disabled: !canRender,
            checked: canRender && !source,
            onClickFunc: () => setSource(false),
          },
          {
            id: 'fm-pv-m-source',
            title: 'Source View',
            disabled: !canRender,
            checked: canRender && source,
            onClickFunc: () => setSource(true),
          },
          { id: 'spacer' },
          {
            id: 'fm-pv-m-toolbar',
            title: 'Show Toolbar',
            // 工具条只对文本类预览有意义；图片 / PDF / Docx 保留置灰项而非隐藏
            disabled: !textish,
            checked: pvPrefs.showToolbar,
            onClickFunc: () => updatePreviewPrefs({ showToolbar: !pvPrefs.showToolbar }),
          },
          { id: 'spacer' },
          // 缩放：图片调图片比例，文本类调正文字号（其它预览类型保留置灰项）。checked 必须显式声明，
          // 否则 classicy 不渲染勾选列，同菜单内标题左起点会不齐
          {
            id: 'fm-pv-m-zoomin',
            title: 'Zoom In',
            keyboardShortcut: '⌘+',
            disabled: !isImage && !textish,
            checked: false,
            onClickFunc: () => (isImage ? zoomBy(ZOOM_STEP) : stepFontSize(1)),
          },
          {
            id: 'fm-pv-m-zoomout',
            title: 'Zoom Out',
            keyboardShortcut: '⌘−',
            disabled: !isImage && !textish,
            checked: false,
            onClickFunc: () => (isImage ? zoomBy(1 / ZOOM_STEP) : stepFontSize(-1)),
          },
          {
            id: 'fm-pv-m-actual',
            title: 'Actual Size',
            keyboardShortcut: '⌘0',
            disabled: !isImage && !textish,
            checked: (isImage && !fitMode && Math.abs(scale - 1) < 1e-3) || (!isImage && textish && pvPrefs.fontSize === PREVIEW_DEFAULT_FONT_SIZE),
            onClickFunc: () => (isImage ? zoomToActual() : updatePreviewPrefs({ fontSize: PREVIEW_DEFAULT_FONT_SIZE })),
          },
          {
            id: 'fm-pv-m-fit',
            title: 'Fit to Window',
            keyboardShortcut: '⌘9',
            disabled: !isImage,
            checked: isImage && fitMode,
            onClickFunc: zoomToFit,
          },
        ],
      },
    ],
    [
      aboutMenuItem,
      canEdit,
      canRender,
      source,
      isImage,
      textish,
      fitMode,
      scale,
      pvPrefs,
      entry,
      onEdit,
      onDownload,
      onPrint,
      onClose,
      updatePreviewPrefs,
      stepFontSize,
      zoomBy,
      zoomToActual,
      zoomToFit,
    ]
  );

  return (
    <>
      <ClassicyWindow
        id={winId}
        appId={APP_ID}
        title={`Preview · ${entry.name}`}
        icon={iconFor(entry)}
        closable
        resizable={!mobile}
        zoomable={!mobile}
        collapsable={!mobile}
        scrollable={false}
        initialSize={mobile ? ['100%', '100%'] : [720, 520]}
        initialPosition={mobile ? ['left', 'top'] : ['center', 'center']}
        minimumSize={mobile ? [0, 0] : [420, 320]}
        appMenu={appMenu}
        onCloseFunc={onClose}
      >
        {/* 缩放快捷键挂在预览区容器上：焦点在预览区或缩放条/工具条按钮上都生效（点过 +/- 之后
            焦点在按钮上，若只绑预览区快捷键就失效）；图片缩放图片，文本类调整字号，
            PDF / Docx 由 handler 内部直接返回 */}
        <div className="wd-fm-preview" onKeyDown={onPreviewKeyDown}>
          {/* 预览工具条：与 Editor 同款（复用 pt-editor-* 样式），仅文本类预览显示 */}
          {textish && pvPrefs.showToolbar && !state.loading && !state.error && (
            <div className="pt-editor-toolbar" role="toolbar" aria-label="Preview">
              <div className="pt-editor-tools">
                <PreviewToolButton label="Open with Editor" disabled={!canEdit} onClick={() => onEdit(entry)} />
                <PreviewToolButton label="Download" onClick={onDownload} />
                <span className="pt-editor-sep" aria-hidden="true" />
                <PreviewToolCheckbox
                  id="fm-pv-tb-source"
                  label="Source"
                  checked={source}
                  disabled={!canRender}
                  onChange={setSource}
                />
              </div>
              {!mobile && <span className="pt-editor-spacer" />}
              <div className="pt-editor-fields">
                <div className="pt-editor-field">
                  <span className="pt-editor-popup pt-editor-popup-lang">
                    <select
                      id="fm-pv-tb-theme"
                      value={pvPrefs.theme}
                      onChange={(e) => updatePreviewPrefs({ theme: e.target.value })}
                      aria-label="Theme"
                    >
                      {EDITOR_THEMES.map((t) => (
                        <option key={t.id} value={t.id}>{t.label}</option>
                      ))}
                    </select>
                    <span className="pt-editor-well" aria-hidden="true"><i /></span>
                  </span>
                </div>
                <div className="pt-editor-field">
                  <span className="pt-editor-popup pt-editor-popup-size">
                    <select
                      id="fm-pv-tb-size"
                      value={String(pvPrefs.fontSize)}
                      onChange={(e) => updatePreviewPrefs({ fontSize: parseInt(e.target.value, 10) })}
                      aria-label="Font size"
                    >
                      {PREVIEW_FONT_SIZES.map((n) => (
                        <option key={n} value={String(n)}>{n} px</option>
                      ))}
                    </select>
                    <span className="pt-editor-well" aria-hidden="true"><i /></span>
                  </span>
                </div>
              </div>
            </div>
          )}
          {/* 预览缩放条：ghost 按钮 + 百分比 + Fit / 1:1，整条在图片上方不随图片滚动 */}
          {(isImage || (mobile && isPdf)) && !state.loading && !state.error && (
            isImage ? (
            <div className="wd-fm-pv-bar">
              <button
                type="button"
                className="wd-fm-ghost"
                title="Zoom Out (⌘−)"
                aria-label="Zoom Out"
                disabled={zoom <= ZOOM_MIN + 1e-6}
                onClick={() => zoomBy(1 / ZOOM_STEP)}
              >
                −
              </button>
              <span className="wd-fm-zoom-value" title="Zoom level (double-click the image to toggle Fit / 100%)">
                {Math.round(zoom * 100)}%
              </span>
              <button
                type="button"
                className="wd-fm-ghost"
                title="Zoom In (⌘+)"
                aria-label="Zoom In"
                disabled={zoom >= ZOOM_MAX - 1e-6}
                onClick={() => zoomBy(ZOOM_STEP)}
              >
                +
              </button>
              <button
                type="button"
                className="wd-fm-ghost wd-fm-sm"
                title="Fit to Window (⌘9)"
                disabled={fitMode}
                onClick={zoomToFit}
              >
                Fit
              </button>
              <button
                type="button"
                className="wd-fm-ghost wd-fm-sm"
                title="Actual Size (⌘0)"
                disabled={!fitMode && Math.abs(scale - 1) < 1e-3}
                onClick={zoomToActual}
              >
                1:1
              </button>
            </div>
            ) : (
              <div className="wd-fm-pv-bar wd-fm-pdf-bar">
                <button
                  type="button"
                  className="wd-fm-ghost wd-fm-sm"
                  onClick={onDownload}
                >
                  Download PDF
                </button>
              </div>
            )
          )}
          {state.loading ? (
            <div className="wd-fm-preview-body">
              <span className="wd-muted">Loading…</span>
            </div>
          ) : state.error ? (
            <div className="wd-fm-preview-body">
              <span className="wd-fm-pulse">{state.error}</span>
            </div>
          ) : isImage && !mediaUrl ? (
            <div className="wd-fm-preview-body">
              <span className="wd-muted">Loading…</span>
            </div>
          ) : isImage ? (
            // 滚动容器（wd-fm-img）+ 内层画布：内层用 max-content/最小 100% 承担居中，
            // 这样放大溢出的部分两个方向都能滚到（flex 居中会裁掉左上角）
            <div
              ref={imgBoxRef}
              className={`wd-fm-preview-body wd-fm-img${canPan ? ' wd-fm-img-pan' : ''}${
                panning ? ' wd-fm-img-panning' : ''
              }`}
              // 可聚焦：缩放快捷键只在焦点落在本窗口预览区（图片 / 缩放条）时生效，
              // 多个预览窗口因此互不干扰；handler 挂在 .wd-fm-preview 上，这里只管聚焦
              tabIndex={0}
              onMouseDown={startPan}
              onDoubleClick={mobile ? undefined : toggleFitActual}
            >
              <div className="wd-fm-img-canvas">
                <img
                  src={mediaUrl}
                  alt={entry.name}
                  draggable={false}
                  onLoad={(e) => {
                    const el = e.currentTarget;
                    setImgSize({ w: el.naturalWidth, h: el.naturalHeight });
                  }}
                  // 量到原图尺寸前先隐藏：否则大图会以原尺寸闪现一帧（滚动条也跟着跳）
                  style={
                    imgSize
                      ? { width: imgSize.w * zoom, height: imgSize.h * zoom }
                      : { visibility: 'hidden' }
                  }
                />
              </div>
            </div>
          ) : entry.previewable === 'pdf' ? (
            mediaUrl ? (
              <div className="wd-fm-preview-body wd-fm-pdf">
                <iframe src={mediaUrl} title={entry.name} />
              </div>
            ) : (
              <div className="wd-fm-preview-body">
                <span className="wd-muted">Loading…</span>
              </div>
            )
          ) : entry.previewable === 'docx' ? (
            <DocxPreview path={entry.path} scope={mediaScope} />
          ) : isHtml && !source ? (
            <div className="wd-fm-preview-body wd-fm-html">
              <iframe
                ref={htmlFrameRef}
                srcDoc={htmlDoc}
                title={entry.name}
                sandbox="allow-scripts"
                referrerPolicy="no-referrer"
              />
            </div>
          ) : isMd && !source ? (
            <div
              className="wd-fm-preview-body wd-fm-md"
              // Markdown 渲染面跟随工具条字号（标题 / 行距维持既有比例）
              style={{ '--wd-fm-md-size': `${pvPrefs.fontSize}px` } as CSSProperties}
            >
              <Suspense fallback={lazyFallback}>
                <MarkdownPreview source={state.content} docPath={entry.path} scope={mediaScope} />
              </Suspense>
            </div>
          ) : (
            <div className="wd-fm-preview-body wd-fm-code">
              <Suspense fallback={lazyFallback}>
                <CodeEditor
                  path={entry.path}
                  value={state.content}
                  readOnly
                  theme={pvPrefs.theme as EditorThemeId}
                  fontSize={pvPrefs.fontSize}
                />
              </Suspense>
            </div>
          )}
        </div>
      </ClassicyWindow>
    </>
  );
}
