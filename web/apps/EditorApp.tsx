// 文本编辑器：CodeMirror 6 + 社区主题（Dracula / GitHub / VSCode）。
// 保存（Ctrl/Cmd+S）/ 撤销 / 重做 / 查找（Mod-F）/ Markdown 分栏预览；
// 全部偏好（主题/字号/字体/换行/预览）持久化到服务端 ~/.watchdog-os/data.json 的 editor 键，
// localStorage 仅作首屏兜底与升级迁移；编辑中的未保存内容自动缓存为草稿（/api/drafts），
// 意外退出后可从 File > Restore Draft… 或启动时的恢复对话框取回；支持从文件管理器联动打开（editorBridge）。
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { redo, undo } from '@codemirror/commands';
import type { EditorView } from '@codemirror/view';
import {
  ClassicyAlert,
  ClassicyApp,
  ClassicyButton,
  ClassicyFileSystemEntryFileType,
  ClassicyForm,
  ClassicyFormButtonRow,
  ClassicyInput,
  ClassicyListBox,
  ClassicyPopUpMenu,
  ClassicyScrollArea,
  ClassicySplitView,
  ClassicyWindow,
  registerClassicyAppQuitGuard,
  useAppManager,
  useClassicyAboutMenu,
} from '@classicy/classicy';
import type { ClassicyMenuItem } from '@classicy/classicy';
import {
  draftsDeleteAll,
  draftsDeleteByPath,
  draftsGet,
  draftsList,
  draftsPut,
  fsRead,
  fsWrite,
  prefsGetEditor,
  prefsSetEditor,
  Unauthorized,
} from '../api';
import type { DraftEntry, EditorServerPrefs } from '../api';
import { CodeEditor } from '../ui/CodeEditor';
import type { EditorThemeId } from '../common/stores/editorThemes';
import { EDITOR_FONTS, EDITOR_THEMES } from '../common/stores/editorThemes';
import {
  DEFAULT_PREFS,
  mergeServerPrefs,
  parseStoredPrefs,
  prefsNeedPush,
} from '../common/stores/editorPrefs';
import type { EditorPrefs, PrefKey } from '../common/stores/editorPrefs';
import { createDraftAutosave } from '../common/stores/editorDraft';
import type { DraftAutosave } from '../common/stores/editorDraft';
import { MarkdownPreview } from '../ui/MarkdownPreview';
import { fmtBytes } from '../utils/format';
import { useViewport } from '../utils/responsive';
import { EDITOR_APP_ID, EDITOR_APP_NAME, EDITOR_ICON, EDITOR_OPEN_EVENT, EDITOR_WIN_ID, takePendingEditorPath } from '../common/bridges/editorBridge';
import { classicyToHost } from '../common/bridges/hostFsAdapter';
import { cancelByPrefix } from '../utils/imageLoader';

const PREFS_KEY = 'srv-editor-prefs';
const RECENT_KEY = 'srv-editor-recent';
const FONT_SIZES = [10, 12, 13, 14, 16, 18, 20, 24];
/* 与后端 DRAFT 上限 / FS_MAX_TEXT 对齐：超过 2MB 的文件本来也打不开，粘贴超限时跳过缓存 */
const DRAFT_MAX_CHARS = 2 * 1024 * 1024;

/* 首屏兜底：localStorage 里上次的偏好（服务端值到达前先渲染，避免闪烁） */
function loadPrefs(): EditorPrefs {
  try {
    return parseStoredPrefs(localStorage.getItem(PREFS_KEY));
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

function loadRecent(): string[] {
  try {
    const j = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]');
    return Array.isArray(j) ? j.filter((x) => typeof x === 'string').slice(0, 8) : [];
  } catch {
    return [];
  }
}

const isMdPath = (p: string) => /\.(md|markdown|mdx)$/i.test(p);

/** CodeMirror 统一使用 LF；打开 / 恢复时也把基线归一为 LF，避免 CRLF 文件一打开就被判成未保存 */
function normalizeText(s: string): string {
  return s.replace(/\r\n?/g, '\n');
}

function baseName(p: string): string {
  const norm = p.replace(/[\\/]+$/, '');
  const i = Math.max(norm.lastIndexOf('\\'), norm.lastIndexOf('/'));
  return i >= 0 ? norm.slice(i + 1) : norm;
}

function fmtTime(ms: number): string {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

/** 草稿可能跨天，列表里带日期 */
function fmtDateTime(ms: number): string {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${fmtTime(ms)}`;
}

/** 恢复来源的提示信息 */
interface RestoredInfo {
  /** 草稿写入时间 */
  at: number;
  /** 草稿基于的版本与磁盘当前版本不一致（保存会覆盖别人的改动） */
  diskChanged: boolean;
  /** 源文件读不到（已删除 / 无权限），保存会直接写入原路径 */
  unreadable: boolean;
}

export function EditorApp({ onLogout }: { onLogout: () => void }) {
  // 分栏方向随视口：手机上左右双栏各自不足 200px（minPaneSize），改上下堆叠；
  // ClassicySplitView 用内联 flex-basis 百分比排布，纯 CSS 无法可靠改轴，只能由 JS 传参
  const { layout } = useViewport();
  const splitDirection = layout === 'mobile' ? 'vertical' : 'horizontal';
  const [prefs, setPrefs] = useState<EditorPrefs>(loadPrefs);
  const [path, setPath] = useState('');
  const [content, setContent] = useState('');
  /* 与磁盘一致的版本：dirty 由 content !== baseline 派生。
     不再用布尔脏标记——CodeMirror 的外部 value 同步会触发一次 onChange，
     布尔标记会被"打开文件"这个动作本身误置为 true（并生成一份无意义的草稿）。 */
  const [baseline, setBaseline] = useState('');
  const [baseMtime, setBaseMtime] = useState<number | null>(null);
  /* 整篇替换（打开 / 恢复 / 丢弃）时 +1，作为 CodeEditor 的 key 重建 EditorState：
     否则撤销栈会跨文档存活（在 B 里 undo 会把 A 的编辑片段插进来） */
  const [docSeq, setDocSeq] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [stats, setStats] = useState({ line: 1, col: 1, size: 0 });
  const [openDialog, setOpenDialog] = useState(false);
  const [openInput, setOpenInput] = useState('');
  const [recent, setRecent] = useState<string[]>(loadRecent);
  const [confirmClose, setConfirmClose] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [draftError, setDraftError] = useState(false);
  const [restored, setRestored] = useState<RestoredInfo | null>(null);
  const [recoverOpen, setRecoverOpen] = useState(false);
  const [draftList, setDraftList] = useState<DraftEntry[]>([]);
  const [draftSel, setDraftSel] = useState<string | null>(null);
  const [draftBusy, setDraftBusy] = useState(false);
  const [confirmDiscardAll, setConfirmDiscardAll] = useState(false);
  /* 偏好同步状态：hydrated 必须参与推送 effect 的依赖——只放在 ref 里的话，
     "GET 还没回来就先改了偏好"这一帧会直接 return，之后 ref 变了也不会重跑，改动永远不落盘 */
  const [prefsHydrated, setPrefsHydrated] = useState(false);
  const [prefsFile, setPrefsFile] = useState('');
  const [prefsSync, setPrefsSync] = useState<'idle' | 'saving' | 'error'>('idle');

  const viewRef = useRef<EditorView | null>(null);
  const closeResolveRef = useRef<((ok: boolean) => void) | null>(null);
  const pendingConfirmRef = useRef<Promise<boolean> | null>(null);
  /* 偏好同步状态：pushed=最近一次已知的服务端快照（推送去重）；
     mutated=用户亲自改过的字段集合（hydration 只跳过这些字段，不再整轮放弃） */
  const prefsPushedRef = useRef<EditorServerPrefs>({});
  const prefsMutatedRef = useRef<Set<PrefKey>>(new Set());
  /* 自动草稿：实例在挂载时创建；draftPathRef 记录"当前确实写过草稿"的路径，
     避免打开一个已存在草稿的文件时把它误删 */
  const autosaveRef = useRef<DraftAutosave | null>(null);
  const draftPathRef = useRef<string | null>(null);
  const promptedRef = useRef(false);

  const dirty = path !== '' && content !== baseline;
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;

  const { aboutMenuItem, aboutWindow } = useClassicyAboutMenu(EDITOR_APP_ID, EDITOR_APP_NAME, EDITOR_ICON);

  // 401 只做本地收尾（清会话存储 + 回登录页），**不再**发 /api/logout（见 web/session.ts）
  const handleLogout = useCallback(() => onLogout(), [onLogout]);

  /* 偏好变更入口：按字段标记"本地已改"，hydration 时这些字段以本地为准。
     仅供用户显式操作（View 菜单 / 设置面板）调用；打开文件、恢复草稿、跨应用联动等
     程序化路径一律不得调用，否则会把自动值误记为用户偏好并回推服务端，覆盖用户已保存的选择。 */
  const updatePrefs = useCallback((patch: Partial<EditorPrefs>) => {
    for (const k of Object.keys(patch)) prefsMutatedRef.current.add(k as PrefKey);
    setPrefs((p) => ({ ...p, ...patch }));
  }, []);

  /* ---------- 自动草稿 ---------- */

  useEffect(() => {
    const a = createDraftAutosave({
      write: (p) => draftsPut(p.path, p.content, p.baseMtime),
      remove: (p) => draftsDeleteByPath(p),
      onError: (e) => {
        // null = 从失败恢复；401 已由 api 层触发全局登出，不额外提示
        if (e === null) setDraftError(false);
        else if (!(e instanceof Unauthorized)) setDraftError(true);
      },
    });
    autosaveRef.current = a;
    return () => {
      // 关窗不会卸载本组件（classicy 只隐藏窗口），这里只在页面卸载 / 登出重载时执行
      void a.flush();
      a.dispose();
      autosaveRef.current = null;
    };
  }, []);

  // 页面隐藏 / 刷新时尽力落盘：2s 防抖窗口内的最后几个字不至于丢
  useEffect(() => {
    const flush = () => {
      void autosaveRef.current?.flush();
    };
    const onVis = () => {
      if (document.visibilityState === 'hidden') flush();
    };
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('pagehide', flush);
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('pagehide', flush);
    };
  }, []);

  // 内容变化 → 调度草稿；回到基线（保存成功 / undo 回保存点）→ 删掉该文件的草稿
  useEffect(() => {
    const a = autosaveRef.current;
    if (!a || !path) return;
    if (content === baseline) {
      if (draftPathRef.current === path) {
        a.discard(path);
        draftPathRef.current = null;
      }
      return;
    }
    if (content.length > DRAFT_MAX_CHARS) {
      setDraftError(true);
      return;
    }
    draftPathRef.current = path;
    a.schedule({ path, content, baseMtime });
  }, [path, content, baseline, baseMtime]);

  /* ---------- 打开 / 保存 ---------- */

  /** 统一的"载入一份文档"入口：整篇替换 + 重建编辑器（撤销栈不跨文档）。
   *  baseline 默认等于正文（正常打开）；恢复草稿时传磁盘内容，正文与基线不同即自然变成"未保存"。 */
  const openDoc = useCallback(
    (nextPath: string, nextContent: string, mtime: number | null, nextBaseline: string = nextContent) => {
      setPath(nextPath);
      setContent(normalizeText(nextContent));
      setBaseline(normalizeText(nextBaseline));
      setBaseMtime(mtime);
      setSavedAt(null);
      setRestored(null);
      setDocSeq((n) => n + 1);
    },
    []
  );

  const loadFile = useCallback(
    async (p: string) => {
      const target = p.trim();
      if (!target) return;
      setLoading(true);
      setError('');
      try {
        // 先把当前文档还没落盘的草稿写完，再切换（否则旧文档最后几秒的改动会丢）
        await autosaveRef.current?.flush();
        const r = await fsRead(target);
        if (r.tooLarge) {
          setError(`File Is Too Large (${fmtBytes(r.size)}); Only Text Files Up To 2 MB Can Be Edited`);
          return;
        }
        if (r.binary) {
          setError('Binary Files Cannot Be Edited As Text');
          return;
        }
        openDoc(r.path, r.content ?? '', r.mtime);
        setOpenDialog(false);
        setRecent((prev) => {
          const next = [r.path, ...prev.filter((x) => x !== r.path)].slice(0, 8);
          try {
            localStorage.setItem(RECENT_KEY, JSON.stringify(next));
          } catch {
            // localStorage 不可用时忽略
          }
          return next;
        });
      } catch (e) {
        if (e instanceof Unauthorized) return handleLogout();
        setError(`Open Failed: ${(e as Error).message}`);
      } finally {
        setLoading(false);
      }
    },
    [handleLogout, openDoc]
  );

  const save = useCallback(async (): Promise<boolean> => {
    if (!path) return false;
    // await 前快照：保存期间继续输入时，不能把新输入也当成已保存
    const snapshot = content;
    const wasDirty = snapshot !== baseline;
    try {
      const r = await fsWrite(path, snapshot);
      setBaseline(snapshot);
      setBaseMtime(r.mtime);
      setSavedAt(Date.now());
      setError('');
      setRestored(null);
      // 只在"确实写入了未保存改动"时清草稿：对无改动的文件按 Ctrl+S 不该顺手删掉历史草稿
      if (wasDirty) {
        autosaveRef.current?.discard(path);
        draftPathRef.current = null;
      }
      return true;
    } catch (e) {
      if (e instanceof Unauthorized) {
        handleLogout();
        return false;
      }
      setError(`Save Failed: ${(e as Error).message}`);
      return false;
    }
  }, [path, content, baseline, handleLogout]);

  // Ctrl/Cmd+S 保存
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void save();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [save]);

  // 文件管理器联动：挂载即消费待打开路径；已挂载时监听 DOM 事件
  useEffect(() => {
    const p = takePendingEditorPath();
    if (p) void loadFile(p);
    const onOpen = (e: Event) => {
      const detail = (e as CustomEvent<{ path?: string }>).detail;
      if (detail?.path) void loadFile(detail.path);
    };
    window.addEventListener(EDITOR_OPEN_EVENT, onOpen);
    return () => window.removeEventListener(EDITOR_OPEN_EVENT, onOpen);
  }, [loadFile]);

  // 内置 Finder（Macintosh HD）双击联动：注册了 text_file/markdown 处理器后，classicy 的
  // 通用兜底会把路径（classicy 冒号路径）写入本应用 data.openFiles 并打开窗口；
  // 这里监视新增项，还原宿主机路径后加载。首次快照只记为已处理（可能是上个会话残留），
  // 只响应本会话内的新增双击，避免启动即自动打开旧文件。
  const openFiles = useAppManager(
    (s) => s.System.Manager.Applications.apps[EDITOR_APP_ID]?.data?.openFiles
  ) as string[] | undefined;
  const seenOpenFilesRef = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (!Array.isArray(openFiles)) return;
    if (seenOpenFilesRef.current === null) {
      seenOpenFilesRef.current = new Set(openFiles);
      return;
    }
    for (const p of openFiles) {
      if (seenOpenFilesRef.current.has(p)) continue;
      seenOpenFilesRef.current.add(p);
      void loadFile(classicyToHost(p) ?? p);
    }
  }, [openFiles, loadFile]);

  /* ---------- 恢复草稿 ---------- */

  const fetchDrafts = useCallback(async (): Promise<DraftEntry[]> => {
    const r = await draftsList();
    setDraftList(r.drafts);
    setDraftSel(r.drafts[0]?.id ?? null);
    return r.drafts;
  }, []);

  const openRecovery = useCallback(() => {
    setRecoverOpen(true);
    setDraftBusy(true);
    fetchDrafts()
      .catch((e) => {
        if (e instanceof Unauthorized) handleLogout();
        else setError(`Could Not Load Drafts: ${(e as Error).message}`);
      })
      .finally(() => setDraftBusy(false));
  }, [fetchDrafts, handleLogout]);

  // 窗口首次打开时提醒一次（本页面会话内不再重复弹）；刷新后草稿仍在会再提醒
  const editorOpen = useAppManager((s) => s.System.Manager.Applications.apps[EDITOR_APP_ID]?.open) as
    | boolean
    | undefined;
  // 退出 Editor App 时取消预览里的在途图片请求（classicy 关窗不卸载组件，需 open 门控）
  const editorWasOpenRef = useRef(editorOpen);
  useEffect(() => {
    if (editorWasOpenRef.current && !editorOpen) cancelByPrefix('editor:');
    editorWasOpenRef.current = editorOpen;
  }, [editorOpen]);
  /* path 的即时镜像：下面要延迟判断"是不是刚被 Finder 直接打开了一个文件"，
     用 state 会拿到闭包里的旧值 */
  const pathRef = useRef('');
  useEffect(() => {
    pathRef.current = path;
  }, [path]);
  useEffect(() => {
    if (!editorOpen || promptedRef.current) return;
    let cancelled = false;
    // 稍等一拍再判断：双击文本文件打开编辑器时，loadFile 与本 effect 同时起跑，
    // 若已有文件在载入就不要再用草稿盖上去（用户可随时走 File > Restore Draft…）
    const timer = setTimeout(() => {
      if (cancelled || promptedRef.current) return;
      promptedRef.current = true;
      if (pathRef.current) return;
      draftsList()
        .then((r) => {
          if (cancelled || r.drafts.length === 0) return;
          setDraftList(r.drafts);
          setDraftSel(r.drafts[0].id);
          setRecoverOpen(true);
        })
        .catch((e) => {
          if (e instanceof Unauthorized) handleLogout();
        });
    }, 600);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [editorOpen, handleLogout]);

  const restoreDraft = useCallback(
    async (entry: DraftEntry) => {
      setDraftBusy(true);
      try {
        const full = await draftsGet(entry.id);
        await autosaveRef.current?.flush();
        let diskContent = '';
        let diskMtime: number | null = null;
        let unreadable = false;
        let diskChanged = false;
        try {
          const r = await fsRead(entry.path);
          if (r.tooLarge || r.binary) throw new Error('Source File Is Not Editable');
          diskContent = r.content ?? '';
          diskMtime = r.mtime;
          diskChanged = full.baseMtime != null && r.mtime !== full.baseMtime;
        } catch (e) {
          if (e instanceof Unauthorized) {
            handleLogout();
            return;
          }
          unreadable = true;
        }
        // 草稿与磁盘完全一致：没有任何可恢复的内容，顺手清掉这条草稿
        if (!unreadable && normalizeText(full.content) === normalizeText(diskContent)) {
          draftPathRef.current = null;
          void draftsDeleteByPath(entry.path).catch(() => {});
          openDoc(entry.path, diskContent, diskMtime);
          setRecoverOpen(false);
          return;
        }
        openDoc(entry.path, full.content, diskMtime, diskContent);
        setRestored({ at: full.updatedAt, diskChanged, unreadable });
        setRecoverOpen(false);
        // 恢复出来的内容就是"未保存改动"：后续自动缓存继续覆盖这份草稿
        draftPathRef.current = entry.path;
      } catch (e) {
        if (e instanceof Unauthorized) handleLogout();
        else setError(`Restore Failed: ${(e as Error).message}`);
      } finally {
        setDraftBusy(false);
      }
    },
    [handleLogout, openDoc]
  );

  /** 丢弃当前文档的草稿并回退到磁盘版本 */
  const discardRestored = useCallback(() => {
    if (!path) return;
    autosaveRef.current?.discard(path);
    draftPathRef.current = null;
    setContent(baseline);
    setDocSeq((n) => n + 1);
    setRestored(null);
  }, [path, baseline]);

  /* ---------- 偏好持久化 ---------- */

  // localStorage 只作首屏兜底与升级迁移载体（服务端不可用时至少保留本机外观）
  useEffect(() => {
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
    } catch {
      // localStorage 不可用时忽略
    }
  }, [prefs]);

  // hydration：挂载即拉取服务端值。逐字段处理——用户已亲自改过的字段以本地为准，
  // 其余字段一律采用服务端值（含首屏兜底里没有的 theme/fontSize/fontFamily）。
  // 失败重试一次；仍失败也要放开 hydrated，让后续变更走推送（否则本地改动永远不落盘）。
  useEffect(() => {
    let cancelled = false;
    const run = async () => {
      for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
          const r = await prefsGetEditor();
          if (cancelled) return;
          const s = r.editor || {};
          if (typeof r.file === 'string' && r.file) setPrefsFile(r.file);
          prefsPushedRef.current = s;
          setPrefs((p) => mergeServerPrefs(p, s, prefsMutatedRef.current));
          setPrefsHydrated(true);
          return;
        } catch (e) {
          if (cancelled) return;
          if (e instanceof Unauthorized) {
            handleLogout();
            return;
          }
          if (attempt === 0) {
            await new Promise((r) => setTimeout(r, 1500));
            if (cancelled) return;
          }
        }
      }
      if (!cancelled) setPrefsHydrated(true);
    };
    void run();
    return () => {
      cancelled = true;
    };
  }, [handleLogout]);

  // 推送：与服务端快照相同则跳过；服务端缺该键时只有"非默认值"才推（从未动过设置 = 零写盘）。
  // 失败重试一次，仍失败则置 error（设置面板可见），下次变更自动再试。
  useEffect(() => {
    if (!prefsHydrated) return;
    if (!prefsNeedPush(prefs, prefsPushedRef.current)) return;
    let cancelled = false;
    const push = async () => {
      setPrefsSync('saving');
      for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
          const r = await prefsSetEditor(prefs);
          if (cancelled) return;
          prefsPushedRef.current = r.editor || {};
          setPrefsSync('idle');
          return;
        } catch (e) {
          if (cancelled) return;
          if (e instanceof Unauthorized) return;
          if (attempt === 0) {
            await new Promise((r) => setTimeout(r, 1200));
            if (cancelled) return;
          }
        }
      }
      if (!cancelled) setPrefsSync('error');
    };
    void push();
    return () => {
      cancelled = true;
    };
  }, [prefs, prefsHydrated, handleLogout]);

  /* ---------- 关闭 / 菜单 ---------- */

  // 关闭拦截与整应用退出守卫共用同一套未保存确认；并发触发复用同一个 Promise
  const askUnsaved = useCallback(() => {
    if (!dirtyRef.current) return Promise.resolve(true);
    if (pendingConfirmRef.current) return pendingConfirmRef.current;
    const promise = new Promise<boolean>((resolve) => {
      closeResolveRef.current = resolve;
      setConfirmClose(true);
    });
    pendingConfirmRef.current = promise;
    return promise;
  }, []);

  const beforeClose = useCallback(() => askUnsaved(), [askUnsaved]);

  useEffect(() => registerClassicyAppQuitGuard(EDITOR_APP_ID, askUnsaved), [askUnsaved]);

  const settleClose = useCallback((ok: boolean) => {
    const r = closeResolveRef.current;
    closeResolveRef.current = null;
    pendingConfirmRef.current = null;
    setConfirmClose(false);
    r?.(ok);
  }, []);

  const saveRef = useRef(save);
  saveRef.current = save;

  const doOpen = useCallback(() => {
    setOpenDialog(false);
    void loadFile(openInput);
  }, [loadFile, openInput]);

  const isMd = isMdPath(path);

  const appMenu: ClassicyMenuItem[] = useMemo(
    () => [
      {
        id: 'ed-app',
        title: EDITOR_APP_NAME,
        menuChildren: [aboutMenuItem],
      },
      {
        id: 'ed-file',
        title: 'File',
        menuChildren: [
          {
            id: 'ed-m-open',
            title: 'Open…',
            keyboardShortcut: '⌘O',
            onClickFunc: () => {
              setOpenInput(path);
              setOpenDialog(true);
            },
          },
          { id: 'ed-m-save', title: 'Save', keyboardShortcut: '⌘S', onClickFunc: () => void saveRef.current() },
          { id: 'spacer' },
          { id: 'ed-m-restore', title: 'Restore Draft…', onClickFunc: openRecovery },
        ],
      },
      {
        // CodeMirror 自管撤销/重做栈，非标准文本框，按规范例外条款自建并内联实现
        id: 'ed-edit',
        title: 'Edit',
        menuChildren: [
          { id: 'ed-m-undo', title: 'Undo', keyboardShortcut: '⌘Z', onClickFunc: () => viewRef.current && undo(viewRef.current) },
          { id: 'ed-m-redo', title: 'Redo', keyboardShortcut: '⇧⌘Z', onClickFunc: () => viewRef.current && redo(viewRef.current) },
          { id: 'spacer' },
          { id: 'ed-m-prefs', title: 'Editor Settings…', onClickFunc: () => setSettingsOpen(true) },
        ],
      },
      {
        id: 'ed-view',
        title: 'View',
        menuChildren: [
          { id: 'ed-m-wrap', title: 'Word Wrap', checked: prefs.wordWrap, onClickFunc: () => updatePrefs({ wordWrap: !prefs.wordWrap }) },
          { id: 'ed-m-preview', title: 'Show Preview', checked: prefs.showPreview, onClickFunc: () => updatePrefs({ showPreview: !prefs.showPreview }) },
        ],
      },
    ],
    [aboutMenuItem, path, updatePrefs, prefs.wordWrap, prefs.showPreview, openRecovery]
  );

  const editorNode = (
    <CodeEditor
      key={docSeq}
      path={path}
      value={content}
      onChange={(v) => setContent(v)}
      theme={prefs.theme}
      fontSize={prefs.fontSize}
      fontFamily={prefs.fontFamily}
      wordWrap={prefs.wordWrap}
      onReady={(v) => (viewRef.current = v)}
      onStats={setStats}
      className="wd-editor-code"
    />
  );

  const selectedDraft = draftList.find((d) => d.id === draftSel) ?? null;

  return (
    <ClassicyApp
      id={EDITOR_APP_ID}
      name={EDITOR_APP_NAME}
      icon={EDITOR_ICON}
      defaultWindow={EDITOR_WIN_ID}
      // 注册为文本类文件的处理器：内置 Finder（Macintosh HD）双击文本/markdown 时路由到本应用
      handlesFileTypes={[
        ClassicyFileSystemEntryFileType.TextFile,
        ClassicyFileSystemEntryFileType.Markdown,
      ]}
    >
      <ClassicyWindow
        id={EDITOR_WIN_ID}
        title={`${dirty ? '● ' : ''}${path ? baseName(path) + ' — ' : ''}${EDITOR_APP_NAME}`}
        icon={EDITOR_ICON}
        appId={EDITOR_APP_ID}
        scrollable={false}
        resizable
        zoomable
        collapsable
        closable
        initialSize={[880, 620]}
        initialPosition={['center', 'center']}
        minimumSize={[620, 420]}
        appMenu={appMenu}
        onBeforeClose={beforeClose}
      >
        <div className="wd-editor">
          {restored && path && (
            <div className={`wd-editor-banner${restored.diskChanged || restored.unreadable ? ' wd-editor-banner-warn' : ''}`}>
              <span className="wd-editor-banner-text" title={path}>
                {`Recovered From Draft Cache (${fmtDateTime(restored.at)})`}
                {restored.unreadable
                  ? ' · Source File Is Unreadable Or Was Deleted; Saving Will Write Directly To That Path'
                  : restored.diskChanged
                    ? ' · Source File Changed Since The Draft Was Cached; Saving Will Overwrite The Newer Disk Version'
                    : ' · Disk File Is Unchanged'}
              </span>
              <span className="wd-editor-banner-actions">
                <ClassicyButton buttonSize="small" onClickFunc={() => void save()}>Save To File</ClassicyButton>
                <ClassicyButton buttonSize="small" onClickFunc={discardRestored}>Discard Draft</ClassicyButton>
              </span>
            </div>
          )}

          {!path && !loading ? (
            <div className="wd-editor-empty">
              <span>{error ? <span className="wd-error wd-small">{error}</span> : 'No File Open'}</span>
              <ClassicyButton
                isDefault
                onClickFunc={() => {
                  setOpenInput('');
                  setOpenDialog(true);
                }}
              >
                Open File…
              </ClassicyButton>
            </div>
          ) : prefs.showPreview ? (
            <ClassicySplitView direction={splitDirection} defaultSizes={[55, 45]} minPaneSize={200} className="wd-editor-body">
              {editorNode}
              <div className="wd-editor-preview">
                <ClassicyScrollArea className="wd-editor-preview-scroll">
                  {isMd ? (
                    <MarkdownPreview source={content} docPath={path || undefined} scope={`editor:${path || 'none'}`} />
                  ) : (
                    <pre className="wd-editor-plain">{content}</pre>
                  )}
                </ClassicyScrollArea>
              </div>
            </ClassicySplitView>
          ) : (
            <div className="wd-editor-body">{editorNode}</div>
          )}

          <div className="wd-editor-status">
            <span title={path}>
              {dirty ? '● ' : ''}
              {path || 'No File Open'}
            </span>
            <span>
              {loading
                ? 'Loading…'
                : path
                  ? `${stats.line}:${stats.col} · ${fmtBytes(stats.size)}${savedAt ? ` · Saved ${fmtTime(savedAt)}` : ''}${
                      draftError ? ' · Draft Not Cached' : ''
                    }${error ? ` · ${error}` : ''}`
                  : ''}
            </span>
          </div>
        </div>
      </ClassicyWindow>

      {confirmClose && (
        <ClassicyAlert
          id="ed-close-alert"
          appId={EDITOR_APP_ID}
          alertType="caution"
          label="Unsaved Changes"
          message="This Document Has Unsaved Changes. Save Before Closing? Choosing Don't Save Keeps A Draft That You Can Restore From File > Restore Draft…."
          defaultButtonId="ed-save-close"
          buttons={[
            {
              id: 'ed-save-close',
              label: 'Save & Close',
              role: 'default',
              onClick: () => void (async () => { const ok = await saveRef.current(); settleClose(ok); })(),
            },
            {
              id: 'ed-discard',
              label: "Don't Save",
              role: 'normal',
              // 关窗不卸载组件，但先把草稿落盘再放行，避免"最后 2 秒"的输入丢失
              onClick: () => void (async () => { await autosaveRef.current?.flush(); settleClose(true); })(),
            },
            { id: 'ed-cancel', label: 'Cancel', role: 'cancel', onClick: () => settleClose(false) },
          ]}
        />
      )}

      {openDialog && (
        <ClassicyWindow
          id="ed-open-win"
          appId={EDITOR_APP_ID}
          title="Open File"
          icon={EDITOR_ICON}
          modal
          closable
          zoomable={false}
          collapsable={false}
          resizable={false}
          scrollable={false}
          initialSize={[460, 330]}
          initialPosition={['center', 'center']}
          onCloseFunc={() => setOpenDialog(false)}
        >
          <ClassicyForm
            layout="dialog"
            onSubmitFunc={(e) => {
              e.preventDefault();
              doOpen();
            }}
          >
            <ClassicyInput
              id="ed-open-path"
              labelTitle="File Path"
              labelSize="small"
              labelPosition="above"
              placeholder="/etc/nginx/nginx.conf"
              prefillValue={openInput}
              onChangeFunc={(e) => setOpenInput(e.target.value)}
            />
            {recent.length > 0 && (
              <ClassicyListBox
                id="ed-open-recent"
                label="Recent Files"
                labelSize="small"
                options={recent.map((r) => ({ value: r, label: r }))}
                visibleRows={5}
                onChangeFunc={(vals) => {
                  if (vals[0]) setOpenInput(vals[0]);
                }}
                onActivateFunc={(p) => {
                  setOpenInput(p);
                  void loadFile(p);
                }}
              />
            )}
            <ClassicyFormButtonRow>
              <ClassicyButton onClickFunc={() => setOpenDialog(false)}>Cancel</ClassicyButton>
              <ClassicyButton isDefault buttonType="submit">Open</ClassicyButton>
            </ClassicyFormButtonRow>
          </ClassicyForm>
        </ClassicyWindow>
      )}

      {recoverOpen && (
        <ClassicyWindow
          id="ed-recover-win"
          appId={EDITOR_APP_ID}
          title="Restore Draft"
          icon={EDITOR_ICON}
          modal
          closable
          zoomable={false}
          collapsable={false}
          resizable={false}
          scrollable={false}
          initialSize={[560, 420]}
          initialPosition={['center', 'center']}
          onCloseFunc={() => setRecoverOpen(false)}
        >
          <ClassicyForm
            layout="dialog"
            onSubmitFunc={(e) => {
              e.preventDefault();
              if (selectedDraft) void restoreDraft(selectedDraft);
            }}
          >
            {draftBusy && draftList.length === 0 ? (
              <p className="wd-form-message">Loading Drafts…</p>
            ) : draftList.length === 0 ? (
              <p className="wd-form-message">No Unsaved Drafts.</p>
            ) : (
              <>
                <p className="wd-form-message">The Following Content Has Not Been Written To A File. Select A Draft To Restore:</p>
                <ClassicyListBox
                  id="ed-recover-list"
                  label="Drafts"
                  labelSize="small"
                  options={draftList.map((d) => ({
                    value: d.id,
                    label: `${d.name} — ${fmtDateTime(d.updatedAt)} · ${fmtBytes(d.size)}`,
                  }))}
                  selected={draftSel ? [draftSel] : []}
                  onChangeFunc={(vals) => setDraftSel(vals[0] ?? null)}
                  onActivateFunc={(id) => {
                    const d = draftList.find((x) => x.id === id);
                    if (d) void restoreDraft(d);
                  }}
                  visibleRows={6}
                />
                {selectedDraft && (
                  <>
                    <div className="wd-draft-meta wd-break">{selectedDraft.path}</div>
                    {!selectedDraft.disk.exists ? (
                      <div className="wd-error wd-small">Source File Was Deleted</div>
                    ) : selectedDraft.baseMtime != null && selectedDraft.disk.mtime !== selectedDraft.baseMtime ? (
                      <div className="wd-error wd-small">Source File Changed Since The Draft Was Saved</div>
                    ) : null}
                  </>
                )}
              </>
            )}
            <ClassicyFormButtonRow>
              <ClassicyButton onClickFunc={() => setRecoverOpen(false)}>Cancel</ClassicyButton>
              {draftList.length > 0 && (
                <ClassicyButton onClickFunc={() => setConfirmDiscardAll(true)}>Discard All…</ClassicyButton>
              )}
              <ClassicyButton isDefault buttonType="submit" disabled={!selectedDraft || draftBusy}>
                Restore
              </ClassicyButton>
            </ClassicyFormButtonRow>
          </ClassicyForm>
        </ClassicyWindow>
      )}

      {confirmDiscardAll && (
        <ClassicyAlert
          id="ed-discard-all-alert"
          appId={EDITOR_APP_ID}
          alertType="caution"
          label="Discard All Drafts"
          message="All Unsaved Drafts Will Be Permanently Deleted And Cannot Be Recovered."
          defaultButtonId="ed-da-cancel"
          buttons={[
            { id: 'ed-da-cancel', label: 'Cancel', role: 'cancel', onClick: () => setConfirmDiscardAll(false) },
            {
              id: 'ed-da-ok',
              label: 'Discard All',
              role: 'normal',
              onClick: () =>
                void (async () => {
                  try {
                    await draftsDeleteAll();
                    setDraftList([]);
                    setDraftSel(null);
                    setConfirmDiscardAll(false);
                    setRecoverOpen(false);
                    draftPathRef.current = null;
                    setRestored(null);
                  } catch (e) {
                    if (e instanceof Unauthorized) handleLogout();
                    else setError(`Discard Failed: ${(e as Error).message}`);
                  }
                })(),
            },
          ]}
        />
      )}

      {settingsOpen && (
        <ClassicyWindow
          id="ed-settings-win"
          appId={EDITOR_APP_ID}
          title="Editor Settings"
          icon={EDITOR_ICON}
          modal
          closable
          zoomable={false}
          collapsable={false}
          resizable={false}
          scrollable={false}
          initialSize={[380, 340]}
          initialPosition={['center', 'center']}
          onCloseFunc={() => setSettingsOpen(false)}
        >
          <ClassicyForm
            layout="dialog"
            onSubmitFunc={(e) => {
              e.preventDefault();
              setSettingsOpen(false);
            }}
          >
            <ClassicyPopUpMenu
              id="ed-set-theme"
              label="Theme"
              labelSize="small"
              labelPosition="above"
              options={EDITOR_THEMES.map((t) => ({ value: t.id, label: t.label }))}
              selected={prefs.theme}
              onChangeFunc={(e) => updatePrefs({ theme: e.target.value as EditorThemeId })}
            />
            <ClassicyPopUpMenu
              id="ed-set-fsize"
              label="Font Size"
              labelSize="small"
              labelPosition="above"
              options={FONT_SIZES.map((n) => ({ value: String(n), label: `${n}px` }))}
              selected={String(prefs.fontSize)}
              onChangeFunc={(e) => updatePrefs({ fontSize: parseInt(e.target.value, 10) })}
            />
            <ClassicyPopUpMenu
              id="ed-set-font"
              label="Font"
              labelSize="small"
              labelPosition="above"
              options={EDITOR_FONTS.map((f) => ({ value: f.value, label: f.label }))}
              selected={prefs.fontFamily}
              onChangeFunc={(e) => updatePrefs({ fontFamily: e.target.value })}
            />
            <div className="wd-form-note">
              {prefsSync === 'error'
                ? 'Preferences Could Not Be Saved. Changes Will Retry Automatically.'
                : prefsSync === 'saving'
                  ? 'Saving Preferences…'
                  : prefsFile
                    ? `Preferences Saved To ${prefsFile}`
                    : 'Preferences Are Saved To ~/.watchdog-os/data.json In Your Home Folder'}
            </div>
            <ClassicyFormButtonRow>
              <ClassicyButton isDefault buttonType="submit">Done</ClassicyButton>
            </ClassicyFormButtonRow>
          </ClassicyForm>
        </ClassicyWindow>
      )}

      {aboutWindow}
    </ClassicyApp>
  );
}
