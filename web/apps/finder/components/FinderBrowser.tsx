// Finder 浏览主体（Files 应用的窗口内容，按 winId + initialPath 支持多实例）：
// 主窗口（根列表起步）、收藏夹双击新开的文件夹窗口共用本组件，各自持有独立的
// 当前目录/选中/历史/预览等状态。默认图标视图（大图标 + 下方名称，OS8 选中高亮），
// View 菜单可切换列表视图。无状态栏；主窗口左侧有收藏夹侧栏——默认展开（首次打开即见
// Favorites 目录），工具栏最左侧 Sidebar 图标按钮或 Favorites 菜单切换显隐，选择经
// web/finderPrefs.ts 持久化到服务端 ~/.watchdog-os/data.json（下次打开按上次选择恢复）。
// 目录导航经双击进入 + Go 菜单（Back ⌘[ / Open Parent Folder ⌘↑）。
// 支持上传（从系统拖入窗口 / Upload File…，进度/取消/覆盖确认）、新建文件夹、新建文本文件、
// 重命名（可改扩展名）、删除、
// 复制/剪切/粘贴（服务端递归复制，同名自动追加 copy 后缀）、Get Info、
// 收藏夹（右键文件夹 Add/Remove from Favorites、侧栏开关按钮、菜单栏 Favorites 菜单）：
// 以及图片/文本/Markdown 预览窗口（图片可缩放：Ctrl/⌘+滚轮、双击、底部缩放条、
// View 菜单，放大后可拖动平移）、打印（File > Print… / 右键菜单 / 预览窗口菜单）：
// 打印前弹出 PrintDialog 选择打印机、纸张大小、彩色黑白与页码范围，再提交 CUPS。
// 文件选择类命令走 Edit 菜单（Cut/Copy/Paste/Select All/Delete…）
// 与快捷键（⌘C/⌘X/⌘V/⌘A/⌘⌫），与右键菜单三路等价。
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  DragEvent as ReactDragEvent,
  MouseEvent as ReactMouseEvent,
} from 'react';
import {
  ClassicyAlert,
  ClassicyButton,
  ClassicyContextualMenuTarget,
  ClassicyForm,
  ClassicyFormButtonRow,
  ClassicyInput,
  ClassicyWindow,
  dispatch,
  useClassicyContextualMenu,
} from '@classicy/classicy';
import type { ClassicyMenuItem } from '@classicy/classicy';
import { useViewport } from '../../../utils/responsive';
import {
  fetchArchiveCaps,
  fsCopy,
  fsDelete,
  fsList,
  fsMkdir,
  fsRawUrl,
  fsRename,
  fsUpload,
  fsWrite,
  Unauthorized,
} from '../../../api';
import type { ArchiveCaps, ArchiveFormat, ArchiveResult, FsEntry } from '../../../api';
import { addFavorites, isFavorite, removeFavorites, useFavorites } from '../../../common/stores/favoritesStore';
import { setShowFavoritesSidebar, setShowHiddenFiles, useFinderPrefs } from '../../../common/stores/finderPrefs';
import { copyText } from '../../../utils/clipboard';
import { openInEditor } from '../../../common/bridges/editorBridge';
import {
  cancelConverterPick,
  confirmConverterPick,
  isConverterPicking,
  onConverterPickingChange,
} from '../../../common/bridges/converterBridge';
import { useAppOpen } from '../../../common/hooks/useAppOpen';
import { cancelByPrefix } from '../../../utils/imageLoader';
import { quitMenuItem } from '../../../utils/quitMenuItem';
import { PrintDialog } from '../../../ui/PrintDialog';
import { ArchiveDialog, archiveFormatOf } from '../../../ui/ArchiveDialog';
import {
  APP_ID,
  APP_NAME,
  ICON,
  MAIN_WIN_ID,
  MAX_PREVIEWS,
  DEFAULT_NEW_FILE,
  PREFS_KEY,
  safeId,
  loadViewMode,
  SortCol,
  ViewMode,
  KIND_META,
  kindFor,
  iconFor,
  winIdFor,
  isVolumeRoot,
  parentPath,
  joinPath,
  baseName,
  fmtDate,
  fmtEntrySize,
  entryLabel,
  hasFilePayload,
  nextFolderCascade,
  setMainNavHandler,
} from '../lib';
import type { UploadTask, FmAlert, FmDialog } from '../lib';
import { DemoIcon, DEMO_CHECK, GhostGlyph, DemoToggle } from './DemoIcons';
import { PreviewWindow } from './PreviewWindow';
export function FinderBrowser({
  winId,
  initialPath = '',
  onLogout,
  onOpenFolder,
  onOpenSettings,
  onCloseWindow,
  aboutMenuItem,
}: {
  /** 窗口 id（主窗口 MAIN_WIN_ID；收藏目标窗口用 folderWinId(path)，同路径复用） */
  winId: string;
  /** 初始目录；空串为根列表视图 */
  initialPath?: string;
  onLogout: () => void;
  /** 在新窗口打开收藏的文件夹（由 FinderApp 维护窗口注册表） */
  onOpenFolder: (path: string) => void;
  /** 打开 Files Settings 窗口（由 FinderApp 统一持有窗口显隐） */
  onOpenSettings: () => void;
  /** 窗口关闭时回调（移除注册表项；主窗口不传） */
  onCloseWindow?: () => void;
  /** 应用外壳单点注册的 About 菜单项（由 FinderApp 的 useClassicyAboutMenu 提供） */
  aboutMenuItem: ClassicyMenuItem;
}) {
  const [current, setCurrent] = useState('');
  const [entries, setEntries] = useState<FsEntry[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [backStack, setBackStack] = useState<string[]>([]);
  const [previews, setPreviews] = useState<FsEntry[]>([]);
  const [uploads, setUploads] = useState<UploadTask[]>([]);
  const [alert, setAlert] = useState<FmAlert | null>(null);
  // Get Info 属性窗口：显示选中条目（或当前目录）的名称/路径/大小等
  const [infoEntry, setInfoEntry] = useState<FsEntry | null>(null);
  // Print… 对话框：单选中的文件（null = 关闭）；同一时刻只开一个
  const [printEntry, setPrintEntry] = useState<FsEntry | null>(null);
  // 归档对话框（解压单个归档 / 压缩选中条目）：null = 关闭
  const [archiveTask, setArchiveTask] = useState<
    { mode: 'extract'; entry: FsEntry } | { mode: 'compress'; entries: FsEntry[] } | null
  >(null);
  // 服务端归档工具能力：仅用于菜单置灰与对话框提示；null = 未探测到（乐观放行，由服务端 503 兜底）
  const [archiveCaps, setArchiveCaps] = useState<ArchiveCaps | null>(null);
  // Get Info 路径行点击复制反馈（短暂显示 Copied ✓）
  const [infoCopied, setInfoCopied] = useState(false);
  // 地址栏：显示当前目录路径，回车快速跳转（Windows/Linux 路径原样交给后端 resolve 校验）
  const [addrValue, setAddrValue] = useState('');
  // 选文件模式（Converter 经 converterBridge 调起）：双击文件=确认选择，Esc/关窗=取消
  const [picking, setPicking] = useState(isConverterPicking);
  // 视图模式：默认图标视图（对齐参考图 Workspace），View 菜单切换并持久化
  const [viewMode, setViewModeState] = useState<ViewMode>(loadViewMode);
  // 收藏夹侧栏显隐（仅主窗口渲染；工具栏最左侧 Sidebar 图标按钮 / Favorites 菜单切换）
  // 与 Show Hidden Files 同在 finderPrefs store：切换经 /api/prefs/finder 落盘
  // ~/.watchdog-os/data.json，下次打开按上次选择恢复
  const { showFavoritesSidebar: showFavs, showHiddenFiles: showHidden } = useFinderPrefs();
  // 非主窗口的级联偏移（挂载时取一次，重开同 id 窗口时由 store 记录保留原位）
  const [cascade] = useState(() => nextFolderCascade() * 26);

  // 剪贴板：Copy/Cut 时的条目快照；mode 决定 Paste 是复制还是移动（剪切）
  const [clipboard, setClipboard] = useState<{ entries: FsEntry[]; mode: 'copy' | 'cut' } | null>(null);
  // 命令式右键菜单：图标视图在事件时构建菜单（含未选中项的即时改选），保证菜单与点击目标一致
  const { showContextMenu } = useClassicyContextualMenu();
  const [dialog, setDialog] = useState<FmDialog | null>(null);
  const [dialogValue, setDialogValue] = useState('');
  const [treeVersion, setTreeVersion] = useState(0);
  // 收藏夹（外部 store，与收藏夹侧栏等其它实例共享）
  const favorites = useFavorites();
  const isMain = winId === MAIN_WIN_ID;
  // 移动档（<768）：窗口全屏打开、侧栏改覆盖层、工具栏收敛（见各 mobile 分支）
  const { layout } = useViewport();
  const mobile = layout === 'mobile';
  // 移动档侧栏是覆盖层：显隐走会话态（默认收起），不写 finderPrefs，避免覆盖桌面端偏好
  const [mobileSideOpen, setMobileSideOpen] = useState(false);
  const sideShown = mobile ? mobileSideOpen : showFavs;

  const childrenCache = useRef(new Map<string, FsEntry[]>());
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const abortRef = useRef(new Map<string, () => void>());
  const cascadeRef = useRef(0);
  // 图标视图 shift 连选的锚点下标
  const iconAnchor = useRef(-1);
  // 列表视图 shift 连选的锚点下标
  const tableAnchor = useRef(-1);
  // 图标视图拖拽框选（rubber band）：画布引用、拖动参数、应用结果去抖、最后命中下标
  const iconsRef = useRef<HTMLDivElement | null>(null);
  const bandStartRef = useRef<{ x: number; y: number; base: string[]; mod: 'plain' | 'shift' | 'cmd' } | null>(null);
  const bandDidDragRef = useRef(false);
  const bandAppliedRef = useRef<string[] | null>(null);
  const bandLastHitRef = useRef(-1);
  const bandUpRef = useRef<(() => void) | null>(null);
  const [band, setBand] = useState<{ left: number; top: number; width: number; height: number } | null>(null);
  // 窗口内菜单条：当前展开的菜单及固定定位坐标
  const [openMenu, setOpenMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  // 列表视图的排序与目录内联展开状态
  const [sort, setSort] = useState<{ col: 'name' | 'size' | 'mtime' | 'kind'; dir: 1 | -1 }>({
    col: 'name',
    dir: 1,
  });
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());

  const setViewMode = useCallback((m: ViewMode) => {
    setViewModeState(m);
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify({ viewMode: m }));
    } catch {
      // 持久化失败不影响本次切换
    }
  }, []);

  // 401 只做本地收尾（清会话存储 + 回登录页），**不再**发 /api/logout：
  // 会话已失效时再 POST 一次会让并发 401 雪崩（见 web/session.ts）
  const handleLogout = useCallback(() => onLogout(), [onLogout]);

  const stopAlert = useCallback((label: string, message: string) => {
    setAlert({ alertType: 'stop', label, message, buttons: [{ id: 'ok', label: 'OK', role: 'default' }] });
  }, []);

  const fetchDir = useCallback(
    async (p: string) => {
      setLoading(true);
      try {
        const r = await fsList(p);
        setEntries(r.entries);
        setSelected([]);
        setCurrent(r.path);
        setAddrValue(r.path);
        setExpanded(new Set());
        iconAnchor.current = -1;
        tableAnchor.current = -1;
        if (r.path) {
          childrenCache.current.set(r.path, r.entries);
          setTreeVersion((v) => v + 1);
        }
      } catch (e) {
        if (e instanceof Unauthorized) return handleLogout();
        // 目录加载均为用户主动动作，失败弹 alert 说明原因；已有列表保留（stale-while-revalidate）
        stopAlert('Cannot Read Folder', (e as Error).message);
      } finally {
        setLoading(false);
      }
    },
    [handleLogout, stopAlert]
  );

  const navigate = useCallback(
    (p: string, pushHistory = true) => {
      if (pushHistory) {
        setBackStack((s) => (current && current !== p ? [...s.slice(-30), current] : s));
      }
      void fetchDir(p);
    },
    [fetchDir, current]
  );

  // 挂载即加载初始目录（主窗口为根列表：盘符视图即初始视图，收藏夹侧栏并列其左）
  useEffect(() => {
    void fetchDir(initialPath);
  }, [fetchDir, initialPath]);

  // 退出整个 Files App 时取消本应用所有在途图片/raw 请求。
  // classicy 关窗与 Quit 都不卸载组件（只加 invisible class / 改 open 状态），
  // 单靠组件 cleanup 捕获不到，必须用 App open 状态门控（见 web/hooks/useAppOpen.ts）。
  const appOpen = useAppOpen(APP_ID);
  const wasOpenRef = useRef(appOpen);
  useEffect(() => {
    if (wasOpenRef.current && !appOpen) cancelByPrefix('finder:');
    wasOpenRef.current = appOpen;
  }, [appOpen]);

  // 归档工具能力探测：每次挂载拉一次（服务端缓存 5 分钟）。失败静默——菜单保持乐观可用，
  // 真缺工具时由 POST 返回 503 + 安装提示兜底，不因为一次探测失败就禁用功能。
  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const c = await fetchArchiveCaps();
        if (alive) setArchiveCaps(c);
      } catch (e) {
        if (!alive) return;
        if (e instanceof Unauthorized) handleLogout();
      }
    })();
    return () => {
      alive = false;
    };
  }, [handleLogout]);

  // 主窗口注册导航桥（收藏夹窗口覆盖打开用）；仅主窗口注册，次窗口不参与
  useEffect(() => {
    if (winId !== MAIN_WIN_ID) return;
    setMainNavHandler((p) => navigate(p));
    return () => {
      setMainNavHandler(null);
    };
  }, [winId, navigate]);

  // 目录树懒加载缓存（列表视图的目录行内联展开用）
  const ensureChildren = useCallback(
    async (dir: string) => {
      if (childrenCache.current.has(dir)) return;
      try {
        const r = await fsList(dir);
        childrenCache.current.set(dir, r.entries);
        setTreeVersion((v) => v + 1);
      } catch (e) {
        if (e instanceof Unauthorized) return handleLogout();
        stopAlert('Cannot Read Folder', (e as Error).message);
      }
    },
    [handleLogout, stopAlert]
  );

  const openEntry = useCallback(
    (entry: FsEntry) => {
      // 选文件模式：双击/回车文件即确认选择（目录仍正常进入浏览）
      if (picking && entry.type === 'file') return confirmConverterPick(entry);
      if (entry.type === 'dir') return navigate(entry.path);
      if (entry.previewable === 'none') {
        setAlert({
          alertType: 'caution',
          label: 'Cannot Preview',
          message: `“${entry.name}” is not a previewable type. Download it to open.`,
          buttons: [{ id: 'ok', label: 'OK', role: 'default' }],
        });
        return;
      }
      setPreviews((prev) => {
        const next = [...prev.filter((p) => p.path !== entry.path), entry];
        return next.slice(Math.max(0, next.length - MAX_PREVIEWS));
      });
      const off = (cascadeRef.current++ % 6) * 26;
      const winId = winIdFor(entry.path);
      dispatch({
        type: 'ClassicyWindowOpen',
        app: { id: APP_ID },
        window: {
          id: winId,
          // 移动档预览窗全屏（resizable 语义在 ClassicyWindow 组件侧处理）
          minimumSize: mobile ? [0, 0] : [420, 320],
          size: mobile ? ['100%', '100%'] : [720, 520],
          position: mobile ? ['left', 'top'] : [120 + off, 80 + off],
        },
      });
      // 窗口关闭后记录仍保留在 classicy store（仅标记 closed），再次 Open 只重置
      // closed 不聚焦，导致重开的预览窗口被主窗口遮挡。追加 Focus 保证每次打开都
      // 置顶（与 classicy 内部重开窗口的 Open+Focus 组合一致，对已聚焦窗口无副作用）。
      dispatch({
        type: 'ClassicyWindowFocus',
        app: { id: APP_ID },
        window: { id: winId },
      });
    },
    [navigate, picking, mobile]
  );

  // 订选文件模式开关（Converter 侧 startConverterPick/cancel 时同步各浏览窗口）
  useEffect(() => onConverterPickingChange(setPicking), []);

  // ---- 触屏打开条目（mobile 档）----
  // 「打开」在桌面端绑在 dblclick 上（图标视图 onDoubleClick、表格视图 onActivateRow 亦然），
  // 但移动浏览器对双击的支持不可靠：iOS Safari 在双击缩放生效时不派发 dblclick，
  // 手机上点文件夹就只剩「选中」。这里保留单击选择，另用「350ms 内连续两次点击同一目标」
  // 合成打开动作（不依赖原生 dblclick）；仅 mobile 档启用，桌面交互零变化。
  const touchOpen = mobile;
  const lastTapRef = useRef<{ key: string; at: number } | null>(null);
  const tapOpen = useCallback(
    (key: string, entry: FsEntry) => {
      if (!touchOpen) return;
      const now = Date.now();
      const last = lastTapRef.current;
      lastTapRef.current = { key, at: now };
      if (last && last.key === key && now - last.at < 350) {
        lastTapRef.current = null;
        openEntry(entry);
      }
    },
    [touchOpen, openEntry]
  );

  // 选文件模式下 Esc 取消回到 Converter（输入框聚焦时放行，避免打断打字）
  useEffect(() => {
    if (!picking) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return;
      e.preventDefault();
      cancelConverterPick();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [picking]);

  const downloadEntries = useCallback((list: FsEntry[]) => {
    for (const e of list) {
      if (e.type !== 'file') continue;
      const a = document.createElement('a');
      a.href = fsRawUrl(e.path, true);
      a.rel = 'noopener';
      document.body.appendChild(a);
      a.click();
      a.remove();
    }
  }, []);

  const doDelete = useCallback(
    async (list: FsEntry[]) => {
      try {
        for (const e of list) await fsDelete(e.path);
        for (const e of list) childrenCache.current.delete(e.path);
        childrenCache.current.delete(current);
        await fetchDir(current);
      } catch (e) {
        if (e instanceof Unauthorized) return handleLogout();
        stopAlert('Delete Failed', (e as Error).message);
      }
    },
    [current, fetchDir, handleLogout, stopAlert]
  );

  const requestDelete = useCallback(
    (list: FsEntry[]) => {
      if (!list.length) return;
      setAlert({
        alertType: 'caution',
        label: list.length === 1 ? `Delete “${list[0].name}”?` : `Delete these ${list.length} items?`,
        message: `${list.map((e) => e.name).join(', ')} will be permanently deleted (folders are deleted recursively). This cannot be undone.`,
        // 有数据丢失风险：默认按钮为安全项 Cancel（Return 不触发删除），删除为普通按钮
        defaultButtonId: 'cancel',
        buttons: [
          { id: 'cancel', label: 'Cancel', role: 'cancel' },
          { id: 'ok', label: 'Delete', role: 'normal', onClick: () => void doDelete(list) },
        ],
      });
    },
    [doDelete]
  );

  /** 放入剪贴板（Copy 复制 / Cut 剪切）；右键菜单绑定到菜单自身作用对象 list */
  const setClipboardFor = useCallback((list: FsEntry[], mode: 'copy' | 'cut') => {
    if (!list.length) return;
    setClipboard({ entries: list, mode });
  }, []);

  /**
   * 粘贴：Copy 模式为服务端递归复制；Cut 模式先复制后删源（复制失败不删源，避免数据丢失），
   * 完成后清空剪贴板。同名冲突由服务端自动追加 " copy" 后缀，不做破坏性覆盖。
   */
  const doPaste = useCallback(async () => {
    if (!clipboard) return;
    const { entries: list, mode } = clipboard;
    if (!list.length) {
      setClipboard(null);
      return;
    }
    if (!current) {
      setAlert({
        alertType: 'caution',
        label: 'Cannot Paste',
        message: 'Open a folder before pasting.',
        buttons: [{ id: 'ok', label: 'OK', role: 'default' }],
      });
      return;
    }
    const created: string[] = [];
    try {
      for (const e of list) {
        // 剪切到条目所在目录自身：空操作（与 macOS Finder 一致）
        if (mode === 'cut' && parentPath(e.path) === current) continue;
        const r = await fsCopy(e.path, current);
        created.push(r.path);
        if (mode === 'cut') await fsDelete(e.path);
      }
      if (mode === 'cut') setClipboard(null); // 剪切粘贴后清空；复制保留以便多次粘贴
      childrenCache.current.delete(current);
      await fetchDir(current);
      // fetchDir 会清空选中，粘贴完成后选中新建条目
      if (created.length) setSelected(created);
    } catch (e) {
      if (e instanceof Unauthorized) return handleLogout();
      childrenCache.current.delete(current);
      await fetchDir(current).catch(() => {});
      stopAlert('Paste Failed', (e as Error).message);
    }
  }, [clipboard, current, fetchDir, handleLogout, stopAlert]);

  const uploadOne = useCallback(
    async (dir: string, file: File, key: string, overwrite: boolean) => {
      setUploads((u) => [...u, { key, name: file.name, loaded: 0, total: file.size }]);
      const { promise, abort } = fsUpload(dir, file, overwrite, (loaded) =>
        setUploads((u) => u.map((x) => (x.key === key ? { ...x, loaded } : x)))
      );
      abortRef.current.set(key, abort);
      try {
        await promise;
      } catch (e) {
        if (e instanceof Unauthorized) return handleLogout();
        const msg = (e as Error).message;
        if (msg === 'File already exists') {
          setAlert({
            alertType: 'caution',
            label: 'File Exists',
            message: `“${file.name}” already exists. Overwrite it?`,
            // 覆盖会丢失原文件：默认按钮为 Cancel
            defaultButtonId: 'cancel',
            buttons: [
              { id: 'cancel', label: 'Cancel', role: 'cancel' },
              {
                id: 'ok',
                label: 'Overwrite',
                role: 'normal',
                onClick: () => void uploadOne(dir, file, key, true),
              },
            ],
          });
          return;
        }
        if (msg !== 'Upload canceled') stopAlert('Upload Failed', `${file.name}: ${msg}`);
      } finally {
        abortRef.current.delete(key);
        setUploads((u) => u.filter((x) => x.key !== key));
      }
    },
    [handleLogout, stopAlert]
  );

  const uploadFiles = useCallback(
    async (files: FileList | File[]) => {
      if (!current) {
        setAlert({
          alertType: 'caution',
          label: 'Cannot Upload',
          message: 'Open a folder before uploading.',
          buttons: [{ id: 'ok', label: 'OK', role: 'default' }],
        });
        return;
      }
      for (const file of Array.from(files)) {
        await uploadOne(current, file, `${file.name}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, false);
      }
      await fetchDir(current);
    },
    [current, fetchDir, uploadOne]
  );

  // ---- 从系统拖拽文件上传（HTML5 DnD）----
  // 浏览器对文件拖放的默认行为是「导航并打开该文件」，整个面板会被替换；因此必须在
  // dragover 上 preventDefault 才会派发 drop，drop 里也要吞掉默认行为。
  // dragenter/dragleave 会在子元素之间反复触发，用计数器判定是否真的离开了投递区，
  // 否则鼠标在图标/表格格子上移动时提示层就会闪。目录不参与上传：浏览器不给目录内文件。
  const dragDepthRef = useRef(0);
  const [dragOver, setDragOver] = useState(false);

  const handleDragEnter = useCallback((e: ReactDragEvent<HTMLDivElement>) => {
    if (!hasFilePayload(e.dataTransfer)) return; // 文本/链接拖拽放行给浏览器默认
    e.preventDefault();
    dragDepthRef.current += 1;
    if (dragDepthRef.current === 1) setDragOver(true);
  }, []);

  const handleDragOver = useCallback((e: ReactDragEvent<HTMLDivElement>) => {
    if (!hasFilePayload(e.dataTransfer)) return;
    e.preventDefault(); // 必需：不拦截则浏览器接管，drop 事件不会派发
    e.dataTransfer.dropEffect = 'copy';
  }, []);

  // 离开时不看 types：个别浏览器在 dragleave 阶段已清空 dataTransfer，再判定一次就
  // 减不下去，提示层会卡到下一次 drop 才复位
  const handleDragLeave = useCallback(() => {
    if (dragDepthRef.current === 0) return;
    dragDepthRef.current -= 1;
    if (dragDepthRef.current === 0) setDragOver(false);
  }, []);

  const handleDrop = useCallback(
    (e: ReactDragEvent<HTMLDivElement>) => {
      // drop 阶段以 files 兜底：types 判定失败时也不能把文件交给浏览器去打开
      if (!hasFilePayload(e.dataTransfer) && e.dataTransfer.files.length === 0) return;
      e.preventDefault(); // 吞掉默认行为：不让浏览器把拖入文件当页面打开
      dragDepthRef.current = 0;
      setDragOver(false);
      // 用 items 而非 files：只有 DataTransferItem 能查 webkitGetAsEntry，据此剔除目录
      const files: File[] = [];
      let dirCount = 0;
      for (const item of Array.from(e.dataTransfer.items)) {
        if (item.kind !== 'file') continue;
        const entry = (item as DataTransferItem & { webkitGetAsEntry?: () => FileSystemEntry | null }).webkitGetAsEntry?.();
        if (entry?.isDirectory) {
          dirCount += 1;
          continue;
        }
        const f = item.getAsFile();
        if (f) files.push(f);
      }
      // 无当前目录（根列表）时由 uploadFiles 统一提示，与「Upload File…」同一出口
      if (files.length) void uploadFiles(files);
      else if (dirCount)
        stopAlert('Cannot Upload Folder', 'Folders cannot be uploaded. Upload the files inside instead.');
    },
    [stopAlert, uploadFiles]
  );

  const submitDialog = useCallback(async () => {
    if (!dialog) return;
    const name = dialogValue.trim();
    try {
      if (dialog.kind === 'mkdir') {
        if (!name || !current) return;
        await fsMkdir(joinPath(current, name));
      } else if (dialog.kind === 'newfile') {
        if (!name || !current) return;
        // 文件名必须是纯名称（可含扩展名），禁止路径分隔符与相对路径片段
        if (/[\\/]/.test(name) || name === '.' || name === '..') {
          stopAlert('New File Failed', 'A file name cannot contain path separators.');
          return;
        }
        await fsWrite(joinPath(current, name), '', true);
      } else if (dialog.kind === 'rename') {
        if (!name) return;
        const target = dialog.target;
        await fsRename(target.path, name);
        childrenCache.current.delete(parentPath(target.path));
      }
      childrenCache.current.delete(current);
      setDialog(null);
      await fetchDir(current);
    } catch (e) {
      if (e instanceof Unauthorized) return handleLogout();
      stopAlert(
        dialog.kind === 'mkdir' ? 'New Folder Failed' : dialog.kind === 'newfile' ? 'New File Failed' : 'Rename Failed',
        (e as Error).message
      );
    }
  }, [dialog, dialogValue, current, fetchDir, handleLogout, stopAlert]);

  // 选中条目索引：主列表 + 懒加载缓存（列表视图内联展开的子行也纳入选中与操作范围）
  const entryIndex = useMemo(() => {
    const m = new Map<string, FsEntry>();
    for (const e of entries) m.set(e.path, e);
    for (const kids of childrenCache.current.values()) for (const e of kids) m.set(e.path, e);
    return m;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entries, treeVersion]);
  const selectedEntries = useMemo(
    () => selected.map((id) => entryIndex.get(id)).filter((e): e is FsEntry => !!e),
    [selected, entryIndex]
  );
  const visibleEntries = useMemo(
    () => (showHidden ? entries : entries.filter((e) => !e.name.startsWith('.'))),
    [entries, showHidden]
  );
  /** 全选当前可见条目（受 Show Hidden Files 过滤影响） */
  const selectAllVisible = useCallback(() => {
    setSelected(visibleEntries.map((e) => e.path));
  }, [visibleEntries]);
  // 剪切待移动的条目集合：粘贴或重新剪切前置灰显示（macOS Finder 语义）
  const cutPaths = useMemo(
    () => (clipboard?.mode === 'cut' ? new Set(clipboard.entries.map((e) => e.path)) : null),
    [clipboard]
  );

  // 列表视图：按列排序（目录在名称列始终在前）+ 展开目录内联平铺
  const sortedVisible = useMemo(() => {
    const list = [...visibleEntries];
    list.sort((a, b) => {
      if (sort.col === 'name' && (a.type === 'dir') !== (b.type === 'dir')) return a.type === 'dir' ? -1 : 1;
      let x: string | number;
      let y: string | number;
      if (sort.col === 'size') {
        x = a.type === 'dir' ? -1 : a.size;
        y = b.type === 'dir' ? -1 : b.size;
      } else if (sort.col === 'mtime') {
        x = a.mtime;
        y = b.mtime;
      } else if (sort.col === 'kind') {
        x = KIND_META[kindFor(a)].label;
        y = KIND_META[kindFor(b)].label;
      } else {
        x = a.name.toLowerCase();
        y = b.name.toLowerCase();
      }
      return (x < y ? -1 : x > y ? 1 : 0) * sort.dir;
    });
    return list;
  }, [visibleEntries, sort]);
  const flatRows = useMemo(() => {
    const out: Array<{ entry: FsEntry; depth: number }> = [];
    const walk = (list: FsEntry[], depth: number) => {
      for (const e of list) {
        out.push({ entry: e, depth });
        if (e.type === 'dir' && expanded.has(e.path)) {
          const kids = (childrenCache.current.get(e.path) ?? []).filter(
            (k) => showHidden || !k.name.startsWith('.')
          );
          walk(kids, depth + 1);
        }
      }
    };
    walk(sortedVisible, 0);
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sortedVisible, expanded, showHidden, treeVersion]);
  const toggleSort = useCallback((col: SortCol) => {
    setSort((s) => ({ col, dir: s.col === col && s.dir === 1 ? -1 : 1 }));
  }, []);
  const handleRowClick = useCallback(
    (e: ReactMouseEvent<HTMLTableRowElement>, entry: FsEntry, idx: number) => {
      e.stopPropagation();
      if (e.shiftKey && tableAnchor.current >= 0) {
        const [a, b] = tableAnchor.current < idx ? [tableAnchor.current, idx] : [idx, tableAnchor.current];
        setSelected(flatRows.slice(a, b + 1).map((r) => r.entry.path));
      } else if (e.metaKey || e.ctrlKey) {
        setSelected((s) => (s.includes(entry.path) ? s.filter((p) => p !== entry.path) : [...s, entry.path]));
      } else {
        setSelected([entry.path]);
      }
      tableAnchor.current = idx;
      tapOpen(entry.path, entry);
    },
    [flatRows, tapOpen]
  );

  const goBack = useCallback(() => {
    setBackStack((s) => {
      if (!s.length) return s;
      const prev = s[s.length - 1];
      void fetchDir(prev);
      return s.slice(0, -1);
    });
  }, [fetchDir]);

  const goUp = useCallback(() => {
    navigate(parentPath(current), false);
  }, [navigate, current]);

  // Go 菜单快捷键兜底：菜单已声明 ⌘[ / ⌘↑，由 Classicy 分发器优先触发；
  // 这里仅在分发器未处理时兜底（如焦点不在任何 app 的菜单作用域）。输入框内放行。
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      if (!(e.metaKey || e.ctrlKey) || e.altKey) return;
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return;
      if (e.key === '[') {
        e.preventDefault();
        goBack();
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        goUp();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [goBack, goUp]);

  // 文件编辑类快捷键兜底：菜单已声明 ⌘C/⌘X/⌘V/⌘A/⌘⌫，由 Classicy 分发器优先触发；
  // 这里处理未声明的 Delete 键，并在分发器未处理时兜底。
  // 普通 Backspace 不绑定（Windows 用户预期它是“向上”，macOS Finder 亦不用它删除）。
  // 焦点在输入框/编辑器（对话框、CodeMirror）时放行，不劫持打字。
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      if (e.altKey) return;
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return;
      // Get Info 窗口激活时放行原生文本复制/全选等快捷键，不操作后台文件列表
      if (document.querySelector('.classicyWindow.active .wd-fm-info')) return;
      const mod = e.metaKey || e.ctrlKey;
      const k = e.key.toLowerCase();
      if (mod && k === 'c') {
        e.preventDefault();
        setClipboardFor(selectedEntries, 'copy');
      } else if (mod && k === 'x') {
        e.preventDefault();
        setClipboardFor(selectedEntries, 'cut');
      } else if (mod && k === 'v') {
        e.preventDefault();
        void doPaste();
      } else if (mod && k === 'a') {
        e.preventDefault();
        selectAllVisible();
      } else if ((mod && e.key === 'Backspace') || (!mod && e.key === 'Delete')) {
        e.preventDefault();
        requestDelete(selectedEntries);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selectedEntries, setClipboardFor, doPaste, selectAllVisible, requestDelete]);

  // 新建文本文件对话框（预填默认名，可在输入时修改扩展名）
  const openNewFileDialog = useCallback(() => {
    setDialogValue(DEFAULT_NEW_FILE);
    setDialog({ kind: 'newfile', value: DEFAULT_NEW_FILE });
  }, []);

  const openNewFolderDialog = useCallback(() => {
    setDialogValue('');
    setDialog({ kind: 'mkdir', value: '' });
  }, []);

  const openRenameDialog = useCallback((t: FsEntry) => {
    setDialogValue(t.name);
    setDialog({ kind: 'rename', value: t.name, target: t });
  }, []);

  // ---- 收藏夹侧栏 ----

  /** 移出收藏夹确认（破坏性命令以 … 结尾 + 默认按钮为安全项 Cancel），目录本身不受影响 */
  const requestRemoveFavorite = useCallback((path: string) => {
    setAlert({
      alertType: 'caution',
      label: 'Remove from Favorites?',
      message: `“${baseName(path) || path}” will be removed from the favorites list. The folder itself is not affected.`,
      defaultButtonId: 'cancel',
      buttons: [
        { id: 'cancel', label: 'Cancel', role: 'cancel' },
        {
          id: 'ok',
          label: 'Remove',
          role: 'normal',
          onClick: () => void removeFavorites([path]).catch((e) => stopAlert('Favorites Update Failed', (e as Error).message)),
        },
      ],
    });
  }, [stopAlert]);

  /** 侧栏条目右键菜单：进入目录 / 移出收藏夹 */
  const sideFavMenu = useCallback(
    (p: string): ClassicyMenuItem[] => [
      { id: 'fm-favside-open', title: 'Open', onClickFunc: () => navigate(p) },
      { id: 'fm-favside-remove', title: 'Remove from Favorites…', onClickFunc: () => requestRemoveFavorite(p) },
    ],
    [navigate, requestRemoveFavorite]
  );

  /** 侧栏条目右键菜单：命中 ListBox 的 role=option 后按 options 顺序映射回收藏路径 */
  const handleFavSideContextMenu = useCallback(
    (e: ReactMouseEvent<HTMLDivElement>) => {
      const opt = (e.target as HTMLElement).closest('[role="option"]');
      if (!opt?.parentElement) return;
      const opts = Array.from(opt.parentElement.querySelectorAll('[role="option"]'));
      const idx = opts.indexOf(opt);
      const p = favorites[idx];
      if (!p) return;
      e.preventDefault();
      showContextMenu(sideFavMenu(p), [e.clientX, e.clientY]);
    },
    [favorites, showContextMenu, sideFavMenu]
  );

  /** 右键菜单收藏夹切换：选中目录全部已收藏则整体移出，否则整体加入 */
  const toggleFavoritesFor = useCallback(
    async (list: FsEntry[]) => {
      const dirs = list.filter((e) => e.type === 'dir');
      if (!dirs.length) return;
      try {
        if (dirs.every((d) => isFavorite(d.path))) await removeFavorites(dirs.map((d) => d.path));
        else await addFavorites(dirs.map((d) => d.path));
      } catch (e) {
        stopAlert('Favorites Update Failed', (e as Error).message);
      }
    },
    [stopAlert]
  );

  /** 当前目录收藏夹切换（右键空白处 / Favorites 菜单用） */
  const toggleCurrentFavorite = useCallback(async () => {
    if (!current) return;
    try {
      if (isFavorite(current)) await removeFavorites([current]);
      else await addFavorites([current]);
    } catch (e) {
      stopAlert('Favorites Update Failed', (e as Error).message);
    }
  }, [current, stopAlert]);

  // ---- 归档（解压 / 压缩）：能力判定与对话框入口 ----

  /**
   * 单个文件的解压能力。仅 .zip / .tar.gz / .tgz 返回结果（其余返回 null → 菜单不出该项）。
   * caps 尚未到达时按可用处理（ok=true），点击后由服务端给出 503 + 安装提示。
   */
  const extractCapFor = useCallback(
    (name: string): { format: ArchiveFormat; ok: boolean; hint: string } | null => {
      const format = archiveFormatOf(name);
      if (!format) return null;
      const cap = format === 'zip' ? archiveCaps?.can.extractZip : archiveCaps?.can.extractTarGz;
      return {
        format,
        ok: !cap || cap.ok,
        hint: cap && !cap.ok ? cap.hint || 'No archive tool is available on the server.' : '',
      };
    },
    [archiveCaps]
  );

  /** 压缩能力提示：两种格式都不可用时返回安装提示（空串 = 至少一种可用） */
  const compressBlockedHint = useMemo(() => {
    if (!archiveCaps) return '';
    if (archiveCaps.can.compressZip.ok || archiveCaps.can.compressTarGz.ok) return '';
    return (
      archiveCaps.can.compressZip.hint ||
      archiveCaps.can.compressTarGz.hint ||
      'No archive tool is available on the server.'
    );
  }, [archiveCaps]);

  /** 归档成功：目标路径与其父目录的缓存都失效（可能是新建目录或新文件） */
  const handleArchiveDone = useCallback(
    (r: ArchiveResult) => {
      childrenCache.current.delete(r.dest);
      childrenCache.current.delete(parentPath(r.dest));
      setTreeVersion((v) => v + 1);
      void fetchDir(current);
    },
    [current, fetchDir]
  );

  /** 「Show in Files」：导航到解压出的目录 */
  const revealArchiveResult = useCallback(
    (path: string) => {
      childrenCache.current.delete(parentPath(path));
      setTreeVersion((v) => v + 1);
      navigate(path);
    },
    [navigate]
  );

  // ---- 右键菜单构建（图标视图事件时调用；表格视图经 ContextualMenuTarget 复用） ----

  /** 选中条目菜单：list 即菜单作用对象（单选为该条目，多选为整组选中）
   *  按功能分组并以分隔线间隔：打开 / 导出打印 / 归档 / 收藏与信息 / 编辑（剪切复制重命名删除） */
  const buildItemMenu = useCallback(
    (list: FsEntry[]): ClassicyMenuItem[] => {
      const first = list[0];
      const groups: ClassicyMenuItem[][] = [];

      // 1. 打开
      const openGroup: ClassicyMenuItem[] = [];
      if (list.length === 1) {
        openGroup.push({ id: 'fm-cm-open', title: 'Open', onClickFunc: () => openEntry(first) });
        if (first.type === 'file' && first.previewable !== 'none') {
          openGroup.push({ id: 'fm-cm-edit', title: 'Open with Editor', onClickFunc: () => openInEditor(first.path) });
        }
      }
      groups.push(openGroup);

      // 2. 导出 / 打印
      const transferGroup: ClassicyMenuItem[] = [];
      if (list.some((f) => f.type === 'file')) {
        transferGroup.push({ id: 'fm-cm-download', title: 'Download', onClickFunc: () => downloadEntries(list) });
      }
      if (list.length === 1 && first.type === 'file') {
        transferGroup.push({ id: 'fm-cm-print', title: 'Print…', onClickFunc: () => setPrintEntry(first) });
      }
      groups.push(transferGroup);

      // 3. 归档：单个归档文件 → Extract…；任意选中项 → Compress…（缺工具时置灰并给安装提示）
      const archiveGroup: ClassicyMenuItem[] = [];
      if (list.length === 1 && first.type === 'file') {
        const ex = extractCapFor(first.name);
        if (ex) {
          archiveGroup.push({
            id: 'fm-cm-extract',
            title: 'Extract…',
            disabled: !ex.ok,
            balloon: ex.ok ? undefined : { content: ex.hint },
            onClickFunc: () => setArchiveTask({ mode: 'extract', entry: first }),
          });
        }
      }
      // 卷根（盘符 / 根斜杠）不可压缩：整组都是根时置灰，混选仍可压缩非根条目
      const rootsOnly = list.length > 0 && list.every((e) => e.type === 'dir' && isVolumeRoot(e.path));
      archiveGroup.push({
        id: 'fm-cm-compress',
        title: `Compress${list.length > 1 ? ` ${list.length} Items` : ''}…`,
        disabled: !!compressBlockedHint || rootsOnly,
        balloon: compressBlockedHint ? { content: compressBlockedHint } : undefined,
        onClickFunc: () => setArchiveTask({ mode: 'compress', entries: list }),
      });
      groups.push(archiveGroup);

      // 4. 收藏与信息：收藏夹作用于选中的目录（多选时全部已收藏才显示移出）
      const organizeGroup: ClassicyMenuItem[] = [];
      const favDirs = list.filter((e) => e.type === 'dir');
      if (favDirs.length > 0) {
        const allFav = favDirs.every((d) => isFavorite(d.path));
        organizeGroup.push({
          id: 'fm-cm-fav',
          title: allFav ? 'Remove from Favorites' : 'Add to Favorites',
          onClickFunc: () => void toggleFavoritesFor(favDirs),
        });
      }
      if (list.length === 1) {
        organizeGroup.push({ id: 'fm-cm-info', title: 'Get Info…', onClickFunc: () => setInfoEntry(first) });
      }
      groups.push(organizeGroup);

      // 5. 编辑：剪切/复制绑定到菜单作用对象 list（而非渲染时的选中态），保证与点击目标一致；
      //    删除为破坏性操作，置于本组末位
      const editGroup: ClassicyMenuItem[] = [
        { id: 'fm-cm-cut', title: 'Cut', onClickFunc: () => setClipboardFor(list, 'cut') },
        { id: 'fm-cm-copy', title: 'Copy', onClickFunc: () => setClipboardFor(list, 'copy') },
      ];
      if (list.length === 1) {
        editGroup.push({ id: 'fm-cm-rename', title: 'Rename…', onClickFunc: () => openRenameDialog(first) });
      }
      editGroup.push({
        id: 'fm-cm-delete',
        title: `Delete${list.length > 1 ? ` ${list.length} Items` : ''}…`,
        onClickFunc: () => requestDelete(list),
      });
      groups.push(editGroup);

      const items: ClassicyMenuItem[] = [];
      for (const group of groups) {
        if (group.length === 0) continue;
        if (items.length > 0) items.push({ id: 'spacer' });
        items.push(...group);
      }
      return items;
    },
    [openEntry, downloadEntries, requestDelete, openRenameDialog, setClipboardFor, toggleFavoritesFor, extractCapFor, compressBlockedHint]
  );

  /** 空白处菜单：作用于当前目录 */
  const buildDirMenu = useCallback((): ClassicyMenuItem[] => {
    const items: ClassicyMenuItem[] = [
      { id: 'fm-cm-newdir', title: 'New Folder…', disabled: !current, onClickFunc: openNewFolderDialog },
      { id: 'fm-cm-newfile', title: 'New Text File…', disabled: !current, onClickFunc: openNewFileDialog },
      {
        id: 'fm-cm-upload',
        title: 'Upload File…',
        disabled: !current,
        onClickFunc: () => fileInputRef.current?.click(),
      },
      { id: 'spacer' },
      { id: 'fm-cm-paste', title: 'Paste', disabled: !clipboard || !current, onClickFunc: () => void doPaste() },
    ];
    if (current) {
      items.push({
        id: 'fm-cm-fav-current',
        title: isFavorite(current) ? 'Remove Current Folder from Favorites' : 'Add Current Folder to Favorites',
        onClickFunc: () => void toggleCurrentFavorite(),
      });
    }
    items.push({ id: 'spacer' });
    items.push({ id: 'fm-cm-refresh', title: 'Refresh', onClickFunc: () => void fetchDir(current) });
    if (current) {
      items.push({ id: 'fm-cm-parent', title: 'Open Parent Folder', onClickFunc: goUp });
    }
    return items;
  }, [current, clipboard, openNewFolderDialog, openNewFileDialog, fetchDir, goUp, doPaste, toggleCurrentFavorite]);

  // 表格视图右键菜单（ContextualMenuTarget 按渲染时选中态解析；必须 useMemo）
  const menuItems: ClassicyMenuItem[] = useMemo(
    () => (selectedEntries.length > 0 ? buildItemMenu(selectedEntries) : buildDirMenu()),
    [selectedEntries, buildItemMenu, buildDirMenu]
  );

  // ---- 图标视图交互 ----

  /** 单击选择：普通单击改选、⌘/Ctrl 切换、⇧ 范围连选；空白处单击清空选中 */
  const handleIconClick = useCallback(
    (entry: FsEntry, idx: number, e: ReactMouseEvent<HTMLDivElement>) => {
      e.stopPropagation();
      if (e.shiftKey && iconAnchor.current >= 0) {
        const [a, b] = iconAnchor.current < idx ? [iconAnchor.current, idx] : [idx, iconAnchor.current];
        setSelected(sortedVisible.slice(a, b + 1).map((x) => x.path));
      } else if (e.metaKey || e.ctrlKey) {
        setSelected((s) => (s.includes(entry.path) ? s.filter((p) => p !== entry.path) : [...s, entry.path]));
        iconAnchor.current = idx;
      } else {
        setSelected([entry.path]);
        iconAnchor.current = idx;
      }
    },
    [sortedVisible]
  );

  /**
   * 图标视图拖拽框选（rubber band，对齐经典 Finder / Windows 资源管理器）：
   * 画布任意位置按下左键拖动超过 4px 即开始框选，与矩形相交（含边缘相触）的条目被选中。
   * 修饰键语义与单击一致——plain：框内结果整体替换选中；⇧：在按下时的选中基础上追加；
   * ⌘/Ctrl：以按下时的选中为基座，对框内条目取反。Esc 取消并还原按下时的选中。
   * 未超过阈值的移动视为单击，选择/清空仍走既有 click handlers。
   */
  const handleIconsMouseDown = useCallback(
    (e: ReactMouseEvent<HTMLDivElement>) => {
      if (e.button !== 0) return;
      // 上一次拖动残留（如在窗口外松键/失焦未收尾）：先收尾再开始新的，避免状态卡死
      bandUpRef.current?.();
      const canvas = iconsRef.current;
      if (!canvas) return;
      const start = {
        x: e.clientX,
        y: e.clientY,
        base: selected,
        mod: e.shiftKey ? ('shift' as const) : e.metaKey || e.ctrlKey ? ('cmd' as const) : ('plain' as const),
      };
      bandStartRef.current = start;
      bandDidDragRef.current = false;
      bandAppliedRef.current = null;
      bandLastHitRef.current = -1;

      // 把「框内命中」按修饰键合并到基座选中上；每帧结果与上次相同则跳过 setState（去抖）
      const applyHits = (hits: string[]) => {
        let next: string[];
        if (start.mod === 'plain') {
          next = hits; // 无修饰键：框内结果整体替换
        } else if (start.mod === 'shift') {
          const s = new Set(start.base);
          for (const p of hits) s.add(p); // ⇧：在按下时的选中上追加（含已选项不去重）
          next = [...s];
        } else {
          const s = new Set(start.base);
          for (const p of hits) {
            if (s.has(p)) s.delete(p); // ⌘/Ctrl：以按下时的选中为基座取反
            else s.add(p);
          }
          next = [...s];
        }
        const prev = bandAppliedRef.current;
        if (prev && prev.length === next.length && prev.every((p, i) => p === next[i])) return;
        bandAppliedRef.current = next;
        setSelected(next);
      };

      const onMove = (ev: MouseEvent) => {
        const dx = ev.clientX - start.x;
        const dy = ev.clientY - start.y;
        if (!bandDidDragRef.current && Math.abs(dx) + Math.abs(dy) < 4) return;
        if (!bandDidDragRef.current) {
          bandDidDragRef.current = true;
          document.body.classList.add('wd-fm-band-active');
        }
        ev.preventDefault(); // 阻止拖动途中的原生文本选择/图片拖拽
        const x0 = Math.min(start.x, ev.clientX);
        const x1 = Math.max(start.x, ev.clientX);
        const y0 = Math.min(start.y, ev.clientY);
        const y1 = Math.max(start.y, ev.clientY);
        // 命中测试：条目客户区矩形与选框相交（边缘相触即算）；querySelectorAll 顺序即渲染顺序
        const hits: string[] = [];
        canvas.querySelectorAll<HTMLElement>('[data-fm-item]').forEach((el, i) => {
          const r = el.getBoundingClientRect();
          if (r.right < x0 || r.left > x1 || r.bottom < y0 || r.top > y1) return;
          const p = el.dataset.fmItem;
          if (p) {
            hits.push(p);
            bandLastHitRef.current = i;
          }
        });
        applyHits(hits);
        // 选框定位换算为画布内容坐标（含滚动偏移），画布滚动时不错位
        const cr = canvas.getBoundingClientRect();
        setBand({
          left: x0 - cr.left + canvas.scrollLeft,
          top: y0 - cr.top + canvas.scrollTop,
          width: x1 - x0,
          height: y1 - y0,
        });
      };

      const finish = (cancel: boolean) => {
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
        window.removeEventListener('keydown', onKeyDown, true);
        window.removeEventListener('blur', onBlur);
        bandUpRef.current = null;
        document.body.classList.remove('wd-fm-band-active');
        if (bandDidDragRef.current) {
          if (cancel) setSelected(start.base); // Esc：还原按下时的选中
          else iconAnchor.current = bandLastHitRef.current; // 供随后 shift 连选延伸
        }
        bandStartRef.current = null;
        setBand(null);
      };
      const onUp = () => finish(false);
      const onBlur = () => finish(false); // 窗口失焦（如 alt-tab）时收尾，保留当前框选结果
      const onKeyDown = (ev: KeyboardEvent) => {
        // 仅真正拖动中的 Escape 归框选所有（取消并还原）；未激活时放行给其它处理器
        if (ev.key === 'Escape' && bandDidDragRef.current) {
          ev.preventDefault();
          ev.stopPropagation();
          finish(true);
        }
      };
      bandUpRef.current = onUp;
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
      window.addEventListener('keydown', onKeyDown, true);
      window.addEventListener('blur', onBlur);
    },
    [selected]
  );

  /** 图标视图右键：命中条目则即时改选并构建条目菜单，空白处构建目录菜单（preventDefault 使 ContextualMenuTarget 静默） */
  const handleIconsContextMenu = useCallback(
    (e: ReactMouseEvent<HTMLDivElement>) => {
      const path = (e.target as HTMLElement).closest<HTMLElement>('[data-fm-item]')?.dataset.fmItem;
      if (path) {
        const hit = entryIndex.get(path);
        if (!hit) return;
        if (!selected.includes(path)) setSelected([path]);
        e.preventDefault();
        showContextMenu(buildItemMenu(selected.includes(path) ? selectedEntries : [hit]), [e.clientX, e.clientY]);
      } else {
        if (selected.length) setSelected([]);
        e.preventDefault();
        showContextMenu(buildDirMenu(), [e.clientX, e.clientY]);
      }
    },
    [entryIndex, selected, selectedEntries, showContextMenu, buildItemMenu, buildDirMenu]
  );

  /**
   * Edit 组（自建并内联实现）：操作对象是文件选择而非文本框，
   * 故不用 useClassicyEditMenu（AGENTS.md 菜单规范）。与右键菜单、快捷键三路等价。
   */
  const editMenuItems: ClassicyMenuItem[] = useMemo(
    () => [
      {
        id: 'fm-m-cut',
        title: 'Cut',
        keyboardShortcut: '⌘X',
        disabled: selectedEntries.length === 0,
        onClickFunc: () => setClipboardFor(selectedEntries, 'cut'),
      },
      {
        id: 'fm-m-copy',
        title: 'Copy',
        keyboardShortcut: '⌘C',
        disabled: selectedEntries.length === 0,
        onClickFunc: () => setClipboardFor(selectedEntries, 'copy'),
      },
      {
        id: 'fm-m-paste',
        title: 'Paste',
        keyboardShortcut: '⌘V',
        disabled: !clipboard || !current,
        onClickFunc: () => void doPaste(),
      },
      { id: 'spacer' },
      {
        id: 'fm-m-selectall',
        title: 'Select All',
        keyboardShortcut: '⌘A',
        disabled: visibleEntries.length === 0,
        onClickFunc: selectAllVisible,
      },
      { id: 'spacer' },
      {
        id: 'fm-m-delete',
        title: 'Delete…',
        keyboardShortcut: '⌘⌫',
        disabled: selectedEntries.length === 0,
        onClickFunc: () => requestDelete(selectedEntries),
      },
    ],
    [selectedEntries, clipboard, current, visibleEntries.length, setClipboardFor, doPaste, selectAllVisible, requestDelete]
  );

  /** Favorites 菜单组（Go 之后、Help 之前）：侧栏开关 + 直达各收藏 + 当前目录收藏切换 */
  const favoritesMenuItems: ClassicyMenuItem[] = useMemo(() => {
    const items: ClassicyMenuItem[] = [
      {
        id: 'fm-m-fav-open',
        title: showFavs ? 'Hide Favorites Sidebar' : 'Show Favorites Sidebar',
        keyboardShortcut: '⌥⌘S',
        // 侧栏仅在主窗口渲染；次窗口保留菜单项置灰（保留项不隐藏）
        disabled: !isMain,
        onClickFunc: () => setShowFavoritesSidebar(!showFavs),
      },
    ];
    if (favorites.length > 0) {
      items.push({ id: 'spacer' });
      for (const p of favorites) {
        items.push({
          id: `fm-m-fav-${safeId(p)}`,
          title: baseName(p) || p,
          // 菜单宽度有限，完整路径经 balloon 提示
          balloon: { content: p },
          onClickFunc: () => onOpenFolder(p),
        });
      }
    } else {
      items.push({ id: 'fm-m-fav-none', title: 'No Favorites Yet', disabled: true });
    }
    items.push(
      { id: 'spacer' },
      {
        id: 'fm-m-fav-current',
        title: current && isFavorite(current) ? 'Remove Current Folder from Favorites' : 'Add Current Folder to Favorites',
        disabled: !current,
        onClickFunc: () => void toggleCurrentFavorite(),
      }
    );
    return items;
  }, [favorites, current, showFavs, isMain, onOpenFolder, toggleCurrentFavorite]);

  const appMenu = useMemo(
    () => [
      {
        id: 'fm-menu',
        title: APP_NAME,
        menuChildren: [
          aboutMenuItem,
          { id: 'spacer' },
          {
            id: 'fm-m-settings',
            title: 'Settings…',
            keyboardShortcut: '⌘,',
            onClickFunc: onOpenSettings,
          },
          { id: 'spacer' },
          quitMenuItem(APP_ID, APP_NAME, ICON),
        ],
      },
      {
        id: 'fm-file',
        title: 'File',
        menuChildren: [
          {
            id: 'fm-m-newdir',
            title: 'New Folder…',
            keyboardShortcut: '⇧⌘N',
            // 无当前目录时不可执行（对齐右键菜单语义）：保留菜单项置灰而非隐藏
            disabled: !current,
            onClickFunc: openNewFolderDialog,
          },
          { id: 'fm-m-newfile', title: 'New Text File…', keyboardShortcut: '⌘N', disabled: !current, onClickFunc: openNewFileDialog },
          {
            id: 'fm-m-upload',
            title: 'Upload File…',
            keyboardShortcut: '⌥⌘U',
            disabled: !current,
            onClickFunc: () => fileInputRef.current?.click(),
          },
          { id: 'spacer' },
          {
            id: 'fm-m-info',
            title: 'Get Info…',
            keyboardShortcut: '⌘I',
            // 选中条目或当前目录均可查看属性；根列表且无选中时置灰（保留项不隐藏）
            disabled: selectedEntries.length === 0 && !current,
            onClickFunc: () => {
              if (selectedEntries.length > 0) {
                setInfoEntry(selectedEntries[0]);
              } else if (current) {
                setInfoEntry({
                  name: baseName(current) || current,
                  path: current,
                  type: 'dir',
                  size: 0,
                  mtime: 0,
                  mode: '',
                  previewable: 'none',
                });
              }
            },
          },
          {
            id: 'fm-m-print',
            title: 'Print…',
            keyboardShortcut: '⌘P',
            // 打印作用于单个文件；多选/目录/无选中时保留菜单项置灰（不隐藏）
            disabled: selectedEntries.length !== 1 || selectedEntries[0].type !== 'file',
            onClickFunc: () => setPrintEntry(selectedEntries[0]),
          },
          {
            id: 'fm-m-extract',
            title: 'Extract…',
            keyboardShortcut: '⌥⌘E',
            // 仅单个 .zip / .tar.gz / .tgz 可解压；工具缺失也置灰（保留项，不隐藏）
            disabled:
              selectedEntries.length !== 1 ||
              selectedEntries[0].type !== 'file' ||
              !extractCapFor(selectedEntries[0].name)?.ok,
            onClickFunc: () => setArchiveTask({ mode: 'extract', entry: selectedEntries[0] }),
          },
          {
            id: 'fm-m-compress',
            title: 'Compress…',
            keyboardShortcut: '⌥⌘C',
            disabled:
              selectedEntries.length === 0 ||
              !!compressBlockedHint ||
              selectedEntries.every((e) => e.type === 'dir' && isVolumeRoot(e.path)),
            onClickFunc: () => setArchiveTask({ mode: 'compress', entries: selectedEntries }),
          },
        ],
      },
      {
        id: 'fm-edit',
        title: 'Edit',
        menuChildren: editMenuItems,
      },
      {
        id: 'fm-view',
        title: 'View',
        menuChildren: [
          {
            id: 'fm-m-icons',
            title: 'View as Icons',
            keyboardShortcut: '⌘1',
            checked: viewMode === 'icons',
            onClickFunc: () => setViewMode('icons'),
          },
          {
            id: 'fm-m-list',
            title: 'View as List',
            keyboardShortcut: '⌘2',
            checked: viewMode === 'list',
            onClickFunc: () => setViewMode('list'),
          },
          { id: 'spacer' },
          {
            id: 'fm-m-hidden',
            title: 'Show Hidden Files',
            keyboardShortcut: '⇧⌘.',
            checked: showHidden,
            onClickFunc: () => setShowHiddenFiles(!showHidden),
          },
          // checked:false 必须显式声明：classicy 仅对 checked!==undefined 的项渲染勾选列，
          // 同菜单混用会导致标题左起点不齐（无勾选列的项左移 21px）
          { id: 'fm-m-refresh', title: 'Refresh', keyboardShortcut: '⌘R', checked: false, onClickFunc: () => void fetchDir(current) },
        ],
      },
      {
        id: 'fm-go',
        title: 'Go',
        menuChildren: [
          {
            id: 'fm-m-back',
            title: 'Back',
            keyboardShortcut: '⌘[',
            disabled: backStack.length === 0,
            onClickFunc: goBack,
          },
          {
            id: 'fm-m-parent',
            title: 'Open Parent Folder',
            keyboardShortcut: '⌘↑',
            disabled: !current,
            onClickFunc: goUp,
          },
        ],
      },
      {
        id: 'fm-favorites',
        title: 'Favorites',
        menuChildren: favoritesMenuItems,
      },
    ],
    [
      aboutMenuItem,
      onOpenSettings,
      editMenuItems,
      viewMode,
      showHidden,
      current,
      selectedEntries,
      backStack.length,
      setViewMode,
      fetchDir,
      openNewFolderDialog,
      openNewFileDialog,
      goBack,
      goUp,
      favoritesMenuItems,
      extractCapFor,
      compressBlockedHint,
    ]
  );

  // 窗口内菜单条：菜单项直接复用 appMenu，Help 用 About + 快捷键说明
  const windowMenus = useMemo(() => {
    const byId = new Map(appMenu.map((m) => [m.id, m.menuChildren ?? []]));
    const help: ClassicyMenuItem[] = [
      aboutMenuItem,
      { id: 'spacer' },
      {
        id: 'fm-help-shortcuts',
        title: 'Keyboard Shortcuts',
        checked: false,
        onClickFunc: () =>
          setAlert({
            alertType: 'note',
            label: 'Keyboard Shortcuts',
            message: '⌘[ Back · ⌘↑ Parent · ⌘C Copy · ⌘X Cut · ⌘V Paste · ⌘A Select All · ⌘⌫ Delete',
            buttons: [{ id: 'ok', label: 'OK', role: 'default' }],
          }),
      },
    ];
    return [
      { id: 'file', title: 'File', items: byId.get('fm-file') ?? [] },
      { id: 'edit', title: 'Edit', items: byId.get('fm-edit') ?? [] },
      { id: 'view', title: 'View', items: byId.get('fm-view') ?? [] },
      { id: 'favorites', title: 'Favorites', items: byId.get('fm-favorites') ?? [] },
      { id: 'help', title: 'Help', items: help },
    ];
  }, [appMenu, aboutMenuItem]);

  // Get Info 窗口激活时接管文本编辑快捷键：在捕获阶段拦住 Classicy 菜单快捷键派发与
  // Files 文件快捷键兜底，Ctrl/Cmd+C 走浏览器原生复制当前选区，Ctrl/Cmd+A 选中信息区全部文本。
  useEffect(() => {
    if (!infoEntry) return;
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey) return;
      const infoEl = document.querySelector<HTMLElement>('.classicyWindow.active .wd-fm-info');
      if (!infoEl) return;
      const key = e.key.toLowerCase();
      if (key !== 'c' && key !== 'x' && key !== 'v' && key !== 'a') return;
      if (key === 'a') {
        const sel = window.getSelection();
        if (!sel) return;
        const range = document.createRange();
        range.selectNodeContents(infoEl);
        sel.removeAllRanges();
        sel.addRange(range);
        e.preventDefault();
      } else if (key === 'x' || key === 'v') {
        // 信息区只读：拦截剪切/粘贴，避免落到后台文件列表
        e.preventDefault();
      }
      e.stopPropagation();
      e.stopImmediatePropagation();
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [infoEntry]);

  // 点菜单外或 Escape 收起窗口内下拉
  useEffect(() => {
    if (!openMenu) return;
    const onDown = (e: MouseEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && (el.closest('.wd-fm-menu-title') || el.closest('.wd-fm-dropdown'))) return;
      setOpenMenu(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenMenu(null);
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [openMenu]);

  // Get Info 路径行点击复制：写入剪贴板后短暂显示 Copied ✓（1.5s 自动复原）
  const infoCopiedTimer = useRef<number | null>(null);
  const copyInfoPath = useCallback(() => {
    if (!infoEntry) return;
    void copyText(infoEntry.path).then((ok) => {
      if (!ok) {
        stopAlert('Copy Failed', 'The path could not be copied to the clipboard.');
        return;
      }
      setInfoCopied(true);
      if (infoCopiedTimer.current) window.clearTimeout(infoCopiedTimer.current);
      infoCopiedTimer.current = window.setTimeout(() => setInfoCopied(false), 1500);
    });
  }, [infoEntry, stopAlert]);

  return (
    <>
      <ClassicyWindow
        id={winId}
        title={`${picking ? 'Choose File · ' : ''}${APP_NAME}${current ? ' · ' + (baseName(current) || current) : ''}`}
        icon={ICON}
        appId={APP_ID}
        scrollable={false}
        // 移动档全屏：100%×100% + resizable=false 忽略持久化尺寸；旧位置由 Classicy 钳回可视区
        initialSize={mobile ? ['100%', '100%'] : isMain ? ['72%', '72%'] : [760, 540]}
        initialPosition={
          mobile ? ['left', 'top'] : isMain ? ['center', 'center'] : [140 + cascade, 90 + cascade]
        }
        minimumSize={mobile ? [0, 0] : [680, 480]}
        resizable={!mobile}
        zoomable={!mobile}
        collapsable={!mobile}
        closable
        appMenu={appMenu}
        // 关窗即取消选文件模式（Converter 收到 null 回到空闲态）；cancel 幂等，
        // 经确认/取消路径触发的关窗不会重复广播
        onCloseFunc={() => {
          if (picking) cancelConverterPick();
          onCloseWindow?.();
        }}
      >
      <ClassicyContextualMenuTarget menuItems={menuItems} className="wd-fm-ctx">
        {/* 拖拽上传挂在窗口主体：工具栏/侧栏/内容区都可投放，整窗即投递区；
            仅拦截含文件的拖拽，选中文本/链接的拖放照常交给浏览器 */}
        <div
          className="wd-fm-main"
          onDragEnter={handleDragEnter}
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
        >
          {/* 窗口内菜单条：File / Edit / View / Favorites / Help */}
          {/* <div className="wd-fm-menubar" role="menubar" aria-label="Files menus">
            {windowMenus.map((m) => (
              <button
                key={m.id}
                type="button"
                role="menuitem"
                aria-haspopup="menu"
                aria-expanded={openMenu?.id === m.id}
                className={`wd-fm-menu-title${openMenu?.id === m.id ? ' open' : ''}`}
                onClick={(e) => {
                  const r = e.currentTarget.getBoundingClientRect();
                  setOpenMenu((prev) => (prev?.id === m.id ? null : { id: m.id, x: r.left, y: r.bottom }));
                }}
              >
                {m.title}
              </button>
            ))}
          </div> */}
          {openMenu && (
            <div className="wd-fm-dropdown" role="menu" style={{ left: openMenu.x, top: openMenu.y }}>
              {(windowMenus.find((m) => m.id === openMenu.id)?.items ?? []).map((item, idx) =>
                item.id === 'spacer' ? (
                  <div key={`${item.id}-${idx}`} className="wd-fm-dd-sep" role="separator" />
                ) : (
                  <button
                    key={`${item.id}-${idx}`}
                    type="button"
                    role="menuitem"
                    aria-checked={item.checked}
                    disabled={item.disabled}
                    className={`wd-fm-dd-item${item.disabled ? ' dis' : ''}`}
                    onClick={() => {
                      setOpenMenu(null);
                      item.onClickFunc?.();
                    }}
                  >
                    {item.checked ? DEMO_CHECK : null}
                    <span>{item.title}</span>
                  </button>
                )
              )}
            </div>
          )}
          {/* 工具栏：28px 单色字形按钮 + 1px 分隔线 + 凹陷地址输入 */}
          <div className="wd-fm-toolbar" role="toolbar" aria-label="Files toolbar">
            {isMain && (
              <button
                type="button"
                className="wd-fm-ghost"
                title={sideShown ? 'Hide Sidebar' : 'Show Sidebar'}
                aria-label={sideShown ? 'Hide Sidebar' : 'Show Sidebar'}
                aria-pressed={sideShown}
                disabled={picking}
                onClick={() =>
                  mobile ? setMobileSideOpen(!mobileSideOpen) : setShowFavoritesSidebar(!showFavs)
                }
              >
                <GhostGlyph kind="sidebar" />
              </button>
            )}
            <button
              type="button"
              className="wd-fm-ghost"
              title="Back (Command-[)"
              aria-label="Back"
              disabled={backStack.length === 0}
              onClick={goBack}
            >
              <GhostGlyph kind="back" />
            </button>
            <button
              type="button"
              className="wd-fm-ghost"
              title="Up (Command-Up Arrow)"
              aria-label="Up"
              disabled={!current}
              onClick={goUp}
            >
              <GhostGlyph kind="up" />
            </button>
            <span className="wd-fm-bar-sep" aria-hidden="true" />

            {/* views 快捷按钮: 刷新、list/grid 切换按钮、是否显示隐藏文件（与 View 菜单同源）；
                移动档工具栏只留高频动作，视图/隐藏文件仍可从 View 菜单触达 */}
            <button
              type="button"
              className="wd-fm-ghost"
              title="Refresh"
              aria-label="Refresh"
              disabled={!current}
              onClick={() => void fetchDir(current)}
            >
              <GhostGlyph kind="refresh" />
            </button>
            {!mobile && (
              <button
                type="button"
                className="wd-fm-ghost"
                title={viewMode === 'list' ? 'View as Icons' : 'View as List'}
                aria-label={viewMode === 'list' ? 'View as Icons' : 'View as List'}
                aria-pressed={viewMode === 'list'}
                onClick={() => setViewMode(viewMode === 'list' ? 'icons' : 'list')}
              >
                <GhostGlyph kind="viewlist" />
              </button>
            )}
            {!mobile && (
              <button
                type="button"
                className="wd-fm-ghost"
                title={showHidden ? 'Hide Hidden Files' : 'Show Hidden Files'}
                aria-label={showHidden ? 'Hide Hidden Files' : 'Show Hidden Files'}
                aria-pressed={showHidden}
                onClick={() => setShowHiddenFiles(!showHidden)}
              >
                <GhostGlyph kind="hidden" />
              </button>
            )}

            {/* 地址栏：Windows（C:\…）与 Linux（/…）路径原样提交，由后端 resolve + FS_ROOTS 校验 */}
            <input
              type="text"
              className="wd-fm-addr"
              aria-label="Address"
              spellCheck={false}
              autoComplete="off"
              value={addrValue}
              onChange={(e) => setAddrValue(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void navigate(addrValue.trim());
              }}
            />
            {picking && (
              <span className="wd-fm-pick-hint">Choose a file, then press Return. Escape cancels.</span>
            )}
          </div>
          {/* 主体横向布局：收藏夹侧栏（可收起，仅主窗口）+ 内容区；
              移动档侧栏为覆盖层（不挤压内容区），显隐用会话态 mobileSideOpen，不回写桌面端持久化偏好 */}
          <div className="wd-fm-body">
            {isMain && sideShown && (
              <div
                className={`wd-fm-side${mobile ? ' wd-fm-side-overlay' : ''}`}
                onContextMenu={handleFavSideContextMenu}
              >
                <div className="wd-fm-side-head">Favorites</div>
                <div className="wd-fm-favlist" role="listbox" aria-label="Favorites" tabIndex={0}>
                  {favorites.map((p) => (
                    <div
                      key={p}
                      role="option"
                      aria-selected={current === p}
                      data-fm-fav={p}
                      title={p}
                      className={`wd-fm-fav-item${current === p ? ' sel' : ''}`}
                      onClick={() => navigate(p)}
                      onDoubleClick={() => onOpenFolder(p)}
                    >
                      <span className="wd-fm-fav-ico">
                        <DemoIcon entry={entryIndex.get(p)} size={16} />
                      </span>
                      <span className="wd-fm-fav-txt">{baseName(p) || p}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
            <div className="wd-fm-content">
          {/* 拖入提示层（pointer-events:none，不抢 drop；根列表先提示进入目录） */}
          {dragOver && (
            <div className="wd-fm-drop-hint">{current ? 'Drop files to upload' : 'Open a folder to upload'}</div>
          )}
          {loading && entries.length === 0 ? (
            <div className="wd-fm-empty wd-fm-empty-dir">Loading…</div>
          ) : visibleEntries.length === 0 ? (
            <div className="wd-fm-empty wd-fm-empty-dir">This folder is empty.</div>
          ) : viewMode === 'icons' ? (
            // 图标视图：88px 栅格 + 32px 像素图标 + 单行名称；画布即滚动视口
            <div
              ref={iconsRef}
              className="wd-fm-view"
              onMouseDown={handleIconsMouseDown}
              onClick={(e) => {
                // 吞掉拖拽框选结束后跟随的那次画布 click，避免清空刚框出的选中
                if (bandDidDragRef.current) {
                  bandDidDragRef.current = false;
                  return;
                }
                if ((e.target as HTMLElement).closest('[data-fm-item]')) return;
                setSelected([]);
                iconAnchor.current = -1;
              }}
              onContextMenu={handleIconsContextMenu}
            >
              <div className="wd-fm-icons">
                {sortedVisible.map((entry, idx) => (
                  <div
                    key={entry.path}
                    data-fm-item={entry.path}
                    className={[
                      'wd-fm-item',
                      selected.includes(entry.path) ? 'sel' : '',
                      cutPaths?.has(entry.path) ? 'cut' : '',
                    ]
                      .filter(Boolean)
                      .join(' ')}
                    title={entry.type === 'dir' ? entryLabel(entry) : `${entryLabel(entry)} — ${fmtEntrySize(entry)}`}
                    onClick={(e) => {
                      handleIconClick(entry, idx, e);
                      // 触屏：350ms 内同一目标点两次即打开（桌面仍走 dblclick）
                      tapOpen(entry.path, entry);
                    }}
                    onDoubleClick={() => openEntry(entry)}
                  >
                    <DemoIcon entry={entry} size={32} />
                    <span className="wd-fm-nm">{entryLabel(entry)}</span>
                  </div>
                ))}
                {/* 拖拽框选矩形（绝对定位于画布内容坐标，不拦截鼠标） */}
                {band && (
                  <div
                    className="wd-fm-band"
                    style={{ left: band.left, top: band.top, width: band.width, height: band.height }}
                  />
                )}
              </div>
            </div>
          ) : (
            // 列表视图：原生 table + 排序箭头 + 行内展开（双击/回车进目录）
            <div
              className="wd-fm-view wd-fm-list"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                  e.preventDefault();
                  const idx = flatRows.findIndex((r) => r.entry.path === selected[0]);
                  const next = Math.max(
                    0,
                    Math.min(flatRows.length - 1, idx + (e.key === 'ArrowDown' ? 1 : -1))
                  );
                  const p = flatRows[next]?.entry.path;
                  if (p) setSelected([p]);
                } else if (e.key === 'Enter' && selected[0]) {
                  const hit = entryIndex.get(selected[0]);
                  if (hit) openEntry(hit);
                }
              }}
              onContextMenu={(e) => {
                if ((e.target as HTMLElement).closest('tr')) return;
                e.preventDefault();
                showContextMenu(buildDirMenu(), [e.clientX, e.clientY]);
              }}
            >
              <table className="wd-fm-tbl">
                <thead>
                  <tr>
                    {(
                      [
                        ['name', 'Name', 'c-name'],
                        ['size', 'Size', 'c-size'],
                        ['mtime', 'Modified', 'c-date'],
                        ['kind', 'Kind', 'c-kind'],
                      ] as const
                    ).map(([col, label, cls]) => (
                      <th
                        key={col}
                        className={`${cls}${sort.col === col ? ' sorted' : ''}`}
                        onClick={() => toggleSort(col)}
                      >
                        {label}
                        {sort.col === col && <span className="wd-fm-arw">{sort.dir > 0 ? '▲' : '▼'}</span>}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {flatRows.map(({ entry, depth }, idx) => (
                    <tr
                      key={entry.path}
                      data-fm-row={entry.path}
                      className={`${selected.includes(entry.path) ? 'sel ' : ''}${
                        cutPaths?.has(entry.path) ? 'cut' : ''
                      }`}
                      onClick={(e) => handleRowClick(e, entry, idx)}
                      onDoubleClick={() => openEntry(entry)}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        const list = selected.includes(entry.path) ? selectedEntries : [entry];
                        if (!selected.includes(entry.path)) setSelected([entry.path]);
                        showContextMenu(buildItemMenu(list), [e.clientX, e.clientY]);
                      }}
                    >
                      <td className="c-name">
                        <span className="wd-fm-cell-name" style={{ paddingLeft: `${depth * 24}px` }}>
                          <span
                            className="wd-fm-tri"
                            onClick={(e) => {
                              e.stopPropagation();
                              if (entry.type !== 'dir') return;
                              setExpanded((s) => {
                                const n = new Set(s);
                                if (n.has(entry.path)) n.delete(entry.path);
                                else n.add(entry.path);
                                return n;
                              });
                              if (!childrenCache.current.has(entry.path)) void ensureChildren(entry.path);
                            }}
                          >
                            {entry.type === 'dir' &&
                            (childrenCache.current.get(entry.path)?.length || expanded.has(entry.path)) ? (
                              <DemoToggle open={expanded.has(entry.path)} />
                            ) : null}
                          </span>
                          <DemoIcon entry={entry} size={16} />
                          <span>{entryLabel(entry)}</span>
                        </span>
                      </td>
                      <td className="c-size">{fmtEntrySize(entry)}</td>
                      <td className="c-date">{entry.mtime ? fmtDate(entry.mtime) : '—'}</td>
                      <td className="c-kind" title={`Permissions: ${entry.mode}`}>
                        {KIND_META[kindFor(entry)].label}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
            </div>
          </div>
          {/* 上传进度条贴在窗口底部、横跨侧栏与内容区（fm-uploads 位置），不占内容区高度 */}
          {uploads.length > 0 && (
            <div className="wd-fm-uploads">
              {uploads.map((u) => (
                <div key={u.key} className="wd-fm-up-row">
                  <span className="wd-fm-up-name" title={u.name}>
                    {u.name}
                  </span>
                  <span className="wd-fm-up-bar">
                    <i style={{ width: `${Math.min(100, (u.loaded / (u.total || 1)) * 100)}%` }} />
                  </span>
                  <span className="wd-fm-up-pct">{Math.round((u.loaded / (u.total || 1)) * 100)}%</span>
                  <button
                    type="button"
                    className="wd-fm-ghost wd-fm-sm"
                    title="Cancel upload"
                    aria-label="Cancel Upload"
                    onClick={() => abortRef.current.get(u.key)?.()}
                  >
                    ×
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </ClassicyContextualMenuTarget>

      {alert && (
        <ClassicyAlert
          appId={APP_ID}
          alertType={alert.alertType}
          label={alert.label}
          message={alert.message}
          defaultButtonId={alert.defaultButtonId}
          buttons={alert.buttons}
          onClose={() => setAlert(null)}
        />
      )}

      {/* 程序化文件选择管道：File 菜单 / 右键 Upload File… 通过 ref 触发；隐藏原生 input 不呈现原生控件视觉，
          保留为平台管道（ClassicyFileInput 是带文件列表的可见复合控件，不提供外部触发打开对话框的 API） */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          if (e.target.files?.length) void uploadFiles(e.target.files);
          e.target.value = '';
        }}
      />
      </ClassicyWindow>

      {/* 打印对话框：主窗口 / 收藏夹窗口 / 预览窗口共用本实例渲染，id 带 winId 避免多实例冲突 */}
      {printEntry && (
        <PrintDialog
          appId={APP_ID}
          icon={ICON}
          winId={winId}
          entry={printEntry}
          onClose={() => setPrintEntry(null)}
          onLogout={handleLogout}
          onSubmitted={(r) => {
            const name = printEntry.name;
            setPrintEntry(null);
            setAlert({
              alertType: 'note',
              label: 'Print Job Submitted',
              message: `“${name}” was sent to ${r.printer}${r.jobId ? ` (job #${r.jobId})` : ''}${r.pageRange ? ` · pages ${r.pageRange}` : ''}.`,
              buttons: [{ id: 'ok', label: 'OK', role: 'default' }],
            });
          }}
        />
      )}

      {/* 归档对话框：解压单个 .zip/.tar.gz，或压缩当前选中的文件/目录。
          进度来自单请求 NDJSON 流（对话框内 await 一个 Promise），无轮询。 */}
      {archiveTask && (
        <ArchiveDialog
          appId={APP_ID}
          icon={ICON}
          winId={winId}
          mode={archiveTask.mode}
          entry={archiveTask.mode === 'extract' ? archiveTask.entry : undefined}
          entries={archiveTask.mode === 'compress' ? archiveTask.entries : undefined}
          currentDir={current}
          siblings={
            archiveTask.mode === 'extract' && parentPath(archiveTask.entry.path) === current
              ? entries.map((e) => e.name)
              : undefined
          }
          caps={archiveCaps}
          subjectIcon={archiveTask.mode === 'extract' ? iconFor(archiveTask.entry) : ICON}
          onClose={() => setArchiveTask(null)}
          onDone={handleArchiveDone}
          // 压缩产物是文件，不能当目录导航；只有解压结果（目录）提供「Show in Files」
          onReveal={archiveTask.mode === 'extract' ? revealArchiveResult : undefined}
        />
      )}

      {dialog && (
        <ClassicyWindow
          id={`fm-dialog-${winId}`}
          appId={APP_ID}
          title={dialog.kind === 'mkdir' ? 'New Folder' : dialog.kind === 'newfile' ? 'New Text File' : 'Rename'}
          icon={ICON}
          modal
          closable={false}
          zoomable={false}
          collapsable={false}
          resizable={false}
          initialSize={mobile ? ['94%', 0] : [380, 0]}
          initialPosition={['center', 'center']}
        >
          <ClassicyForm
            layout="dialog"
            onSubmitFunc={(e) => {
              e.preventDefault();
              void submitDialog();
            }}
            // Escape 在对话框任意位置（含输入框内）取消并关闭
            onKeyDown={(e) => {
              if (e.key === 'Escape') setDialog(null);
            }}
          >
            <ClassicyInput
              id={`fm-dialog-name-${winId}`}
              key={dialog.kind + dialog.value}
              prefillValue={dialog.value}
              labelTitle={dialog.kind === 'rename' ? 'New Name' : dialog.kind === 'newfile' ? 'File Name' : 'Name'}
              labelPosition="left"
              onChangeFunc={(e) => setDialogValue(e.target.value)}
            />
            <ClassicyFormButtonRow>
              <ClassicyButton onClickFunc={() => setDialog(null)}>Cancel</ClassicyButton>
              <ClassicyButton isDefault buttonType="submit">
                {dialog.kind === 'rename' ? 'Rename' : 'Create'}
              </ClassicyButton>
            </ClassicyFormButtonRow>
          </ClassicyForm>
        </ClassicyWindow>
      )}

      {previews.map((pv) => (
        <PreviewWindow
          key={pv.path}
          entry={pv}
          winId={winIdFor(pv.path)}
          onEdit={(e) => openInEditor(e.path)}
          onDownload={() => downloadEntries([pv])}
          onPrint={(e) => setPrintEntry(e)}
          onClose={() => setPreviews((p) => p.filter((x) => x.path !== pv.path))}
          onLogout={handleLogout}
          aboutMenuItem={aboutMenuItem}
        />
      ))}
      {infoEntry && (
        <ClassicyWindow
          id={`fm-info-${winId}`}
          appId={APP_ID}
          title={`Info · ${infoEntry.name}`}
          icon={iconFor(infoEntry)}
          closable
          resizable={!mobile}
          scrollable={false}
          initialSize={mobile ? ['94%', 0] : [420, 0]}
          initialPosition={['center', 'center']}
          minimumSize={mobile ? [0, 0] : [380, 200]}
          onCloseFunc={() => setInfoEntry(null)}
        >
          {/* wd-selectable：classicy 桌面容器全局 user-select:none，信息区允许选中与复制全部文本 */}
          <div className="wd-fm-info wd-selectable">
            <div className="wd-fm-info-head">
              <span className="wd-fm-info-icon">
                <DemoIcon entry={infoEntry} size={32} />
              </span>
              <span className="wd-fm-info-name">{infoEntry.name}</span>
            </div>
            <dl className="wd-fm-info-grid">
              <Fragment key="kind">
                <dt className="wd-fm-info-key">Kind</dt>
                <dd className="wd-fm-info-value" id={`fm-info-kind-${winId}`}>
                  {infoEntry.type === 'dir' ? 'Folder' : 'File'}
                </dd>
              </Fragment>
              <Fragment key="size">
                <dt className="wd-fm-info-key">Size</dt>
                <dd className="wd-fm-info-value" id={`fm-info-size-${winId}`}>
                  {fmtEntrySize(infoEntry)}
                </dd>
              </Fragment>
              <Fragment key="modified">
                <dt className="wd-fm-info-key">Modified</dt>
                <dd className="wd-fm-info-value" id={`fm-info-modified-${winId}`}>
                  {infoEntry.mtime ? fmtDate(infoEntry.mtime) : '—'}
                </dd>
              </Fragment>
              <Fragment key="permissions">
                <dt className="wd-fm-info-key">Permissions</dt>
                <dd className="wd-fm-info-value" id={`fm-info-permissions-${winId}`}>
                  {infoEntry.mode || '—'}
                </dd>
              </Fragment>
              <Fragment key="path">
                <dt className={`wd-fm-info-key${infoCopied ? ' wd-fm-info-copied' : ''}`}>
                  {infoCopied ? 'Copied ✓' : 'Path'}
                </dt>
                <dd
                  className={`wd-fm-info-value wd-fm-info-path${infoCopied ? ' wd-fm-info-copied' : ''}`}
                  id={`fm-info-path-${winId}`}
                >
                  {/* 点击复制路径：label 短暂切换为 Copied ✓ 作反馈；按钮自带 Enter/Space 键盘等价 */}
                  <ClassicyButton
                    buttonSize="small"
                    className="wd-fm-info-path-btn"
                    title={infoCopied ? 'Copied to clipboard' : 'Click to copy path'}
                    onClickFunc={copyInfoPath}
                  >
                    {infoEntry.path}
                  </ClassicyButton>
                </dd>
              </Fragment>
            </dl>
          </div>
        </ClassicyWindow>
      )}
    </>
  );
}
