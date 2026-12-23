// 预览窗口：图片内联 / Markdown 渲染（可切源码）/ 文本只读高亮 / PDF 与 Docx
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import './PreviewWindow.css';
import type { KeyboardEvent as ReactKeyboardEvent, MouseEvent as ReactMouseEvent } from 'react';
import { ClassicyWindow } from '@classicy/classicy';
import type { ClassicyMenuItem } from '@classicy/classicy';
import { fsRawUrl, fsRead, Unauthorized } from '../../../api';
import type { FsEntry } from '../../../api';
import { fmtBytes } from '../../../utils/format';
import { cancelScope, loadImage } from '../../../utils/imageLoader';
import { DocxPreview } from '../../../ui/DocxPreview';
import { APP_ID, APP_NAME, ICON, ZOOM_MAX, ZOOM_MIN, ZOOM_STEP, iconFor } from '../lib';
import { quitMenuItem } from '../../../utils/quitMenuItem';

/* 重型预览渲染器按需加载：CodeMirror / marked+DOMPurify 只在打开对应预览时下载。 */
const CodeEditor = lazy(() => import('../../../ui/CodeEditor').then((m) => ({ default: m.CodeEditor })));
const MarkdownPreview = lazy(() =>
  import('../../../ui/MarkdownPreview').then((m) => ({ default: m.MarkdownPreview }))
);
const lazyFallback = <div className="wd-fm-preview-body"><span className="wd-muted">Loading…</span></div>;

/** 预览窗口：图片内联 / Markdown 渲染（可切源码）/ 文本只读高亮 */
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
  // 单图 / PDF 的 blob URL（受控加载，可取消）；空串表示仍在加载
  const [mediaUrl, setMediaUrl] = useState('');
  const mediaScope = `finder:${winId}`;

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

  useEffect(() => {
    let alive = true;
    // pdf/docx 不走文本 read 通道（read 对二进制只返回 binary:true 标记），与 image 同为「无文本内容」分支
    if (entry.previewable === 'image' || entry.previewable === 'pdf' || entry.previewable === 'docx') {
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
  }, [entry.path, entry.previewable, onLogout]);

  const isMd = entry.previewable === 'markdown';
  const isImage = entry.previewable === 'image';
  const canEdit = entry.previewable === 'text' || isMd;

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
  // 菜单项由 Classicy 分发器处理；这里在「焦点在图片预览区」时先一步接管并 preventDefault，
  // 使分发器跳过，避免多个预览窗口同时响应。
  const onImageKeyDown = useCallback(
    (e: ReactKeyboardEvent<HTMLDivElement>) => {
      if (!isImage) return; // 文本 / Markdown / PDF 预览不接管缩放键
      if (!(e.metaKey || e.ctrlKey) || e.altKey) return;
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
    },
    [isImage, zoomBy, zoomToActual, zoomToFit]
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
            // 仅文本/Markdown 可编辑：不可用时保留菜单项置灰而非隐藏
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
            disabled: !isMd,
            checked: isMd && !source,
            onClickFunc: () => setSource(false),
          },
          {
            id: 'fm-pv-m-source',
            title: 'Source View',
            disabled: !isMd,
            checked: isMd && source,
            onClickFunc: () => setSource(true),
          },
          { id: 'spacer' },
          // 缩放：仅图片可用（其它预览类型保留置灰项）。checked 必须显式声明，
          // 否则 classicy 不渲染勾选列，同菜单内标题左起点会不齐
          {
            id: 'fm-pv-m-zoomin',
            title: 'Zoom In',
            keyboardShortcut: '⌘+',
            disabled: !isImage,
            checked: false,
            onClickFunc: () => zoomBy(ZOOM_STEP),
          },
          {
            id: 'fm-pv-m-zoomout',
            title: 'Zoom Out',
            keyboardShortcut: '⌘−',
            disabled: !isImage,
            checked: false,
            onClickFunc: () => zoomBy(1 / ZOOM_STEP),
          },
          {
            id: 'fm-pv-m-actual',
            title: 'Actual Size',
            keyboardShortcut: '⌘0',
            disabled: !isImage,
            checked: isImage && !fitMode && Math.abs(scale - 1) < 1e-3,
            onClickFunc: zoomToActual,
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
      isMd,
      source,
      isImage,
      fitMode,
      scale,
      entry,
      onEdit,
      onDownload,
      onPrint,
      onClose,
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
        resizable
        zoomable
        collapsable
        scrollable={false}
        initialSize={[720, 520]}
        initialPosition={['center', 'center']}
        minimumSize={[420, 320]}
        appMenu={appMenu}
        onCloseFunc={onClose}
      >
        {/* 缩放快捷键挂在预览区容器上：焦点在图片区或缩放条按钮上都生效（点过 +/- 之后
            焦点在按钮上，若只绑图片区快捷键就失效），非图片预览由 handler 内部直接返回 */}
        <div className="wd-fm-preview" onKeyDown={onImageKeyDown}>
          {/* 预览缩放条：ghost 按钮 + 百分比 + Fit / 1:1，整条在图片上方不随图片滚动 */}
          {isImage && !state.loading && !state.error && (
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
              onDoubleClick={toggleFitActual}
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
          ) : isMd && !source ? (
            <div className="wd-fm-preview-body wd-fm-md">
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
                  theme="dracula"
                  fontSize={13}
                />
              </Suspense>
            </div>
          )}
        </div>
      </ClassicyWindow>
    </>
  );
}