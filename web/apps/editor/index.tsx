// 文本编辑器：CodeMirror 6 + 社区主题（Dracula / GitHub / VSCode）。
// 保存（Ctrl/Cmd+S）/ 撤销 / 重做 / 查找（Mod-F）/ Markdown 分栏预览；
// 全部偏好（主题/字号/字体/换行/预览）持久化到服务端 ~/.watchdog-os/data.json 的 editor 键，
// localStorage 仅作首屏兜底与升级迁移；编辑中的未保存内容自动缓存为草稿（/api/drafts），
// 意外退出后可从 File > Restore Draft… 或启动时的恢复对话框取回；支持从文件管理器联动打开（editorBridge）。
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import './styles.css';
import type { EditorView } from '@codemirror/view';
import { findNext as cmFindNext, redoAt, replaceAll, replaceNext, setQuery, undoAt } from '../../utils/cmActions';
import {
  ClassicyAlert,
  ClassicyApp,
  ClassicyButton,
  ClassicyCheckbox,
  ClassicyComboBox,
  ClassicyControlGroup,
  ClassicyControlGroupFormRow,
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
  AppConfigError,
  draftsDeleteAll,
  draftsDeleteByPath,
  draftsGet,
  draftsList,
  draftsPut,
  fetchAppConfig,
  fsRead,
  fsWrite,
  prefsGetEditor,
  prefsSetEditor,
  saveAppConfig,
  Unauthorized,
} from '../../api';
import type { DraftEntry, EditorServerPrefs } from '../../api';
import { SettingsError, SettingsHint, SettingsRestartNotice, parseIntInRange } from '../../ui/SettingsCommon';
import { langKeyForPath } from '../../utils/codeLang';
import type { EditorThemeId } from '../../common/stores/editorThemes';
import {
  EDITOR_FALLBACK_FONT_FAMILIES,
  EDITOR_THEMES,
  editorFontStack,
  pickEditorFont,
} from '../../common/stores/editorThemes';
import { CJK_MONO_FALLBACK } from '../../utils/fontStacks';
import { quitMenuItem } from '../../utils/quitMenuItem';
import { listSystemFontFamilies } from '../../utils/systemFonts';
import {
  mergeServerPrefs,
  prefsNeedPush,
} from '../../common/stores/editorPrefs';
import type { EditorPrefs, PrefKey } from '../../common/stores/editorPrefs';
import { createDraftAutosave } from '../../common/stores/editorDraft';
import type { DraftAutosave } from '../../common/stores/editorDraft';
import { fmtBytes } from '../../utils/format';
import { useViewport } from '../../utils/responsive';
import { FsPickerDialog, parentDir } from '../../ui/FsPickerDialog';
import { EDITOR_APP_ID, EDITOR_APP_NAME, EDITOR_ICON, EDITOR_OPEN_EVENT, EDITOR_WIN_ID, takePendingEditorPath } from '../../common/bridges/editorBridge';
import { classicyToHost } from '../../common/bridges/hostFsAdapter';
import { cancelByPrefix } from '../../utils/imageLoader';
import type { RestoredInfo } from './lib';
import { EditorExportDialog } from './ExportDialog';
import {
  DRAFT_MAX_CHARS,
  FONT_SIZES,
  PREFS_KEY,
  RECENT_KEY,
  baseName,
  fmtDateTime,
  fmtTime,
  isMdPath,
  loadPrefs,
  loadRecent,
  normalizeText,
} from './lib';

/* 重型渲染组件按需加载：CodeMirror / marked+DOMPurify 只在真正打开编辑/预览时下载，
 * 不再压进桌面首屏入口 chunk。ClassicyApp 未打开时不渲染 children，故这些 import 不会提前触发。 */
const CodeEditor = lazy(() => import('../../ui/CodeEditor').then((m) => ({ default: m.CodeEditor })));
const MarkdownPreview = lazy(() =>
  import('../../ui/MarkdownPreview').then((m) => ({ default: m.MarkdownPreview }))
);
const lazyFallback = <div className="wd-empty">Loading…</div>;

/* 工具栏语言菜单：Auto 保持原来的按路径推断，其余项对应 CodeEditor 的可按需加载语言 */
const LANG_OPTIONS = [
  { value: '', label: 'Auto' },
  { value: 'javascript', label: 'JavaScript' },
  { value: 'typescript', label: 'TypeScript' },
  { value: 'python', label: 'Python' },
  { value: 'html', label: 'HTML' },
  { value: 'css', label: 'CSS' },
  { value: 'json', label: 'JSON' },
  { value: 'markdown', label: 'Markdown' },
  { value: 'xml', label: 'XML' },
  { value: 'sql', label: 'SQL' },
  { value: 'yaml', label: 'YAML' },
  { value: 'c', label: 'C' },
  { value: 'cpp', label: 'C++' },
  { value: 'csharp', label: 'C#' },
  { value: 'java', label: 'Java' },
  { value: 'go', label: 'Go' },
  { value: 'rust', label: 'Rust' },
  { value: 'kotlin', label: 'Kotlin' },
  { value: 'swift', label: 'Swift' },
  { value: 'ruby', label: 'Ruby' },
  { value: 'shell', label: 'Shell' },
  { value: 'lua', label: 'Lua' },
  { value: 'powershell', label: 'PowerShell' },
  { value: 'dockerfile', label: 'Dockerfile' },
  { value: 'toml', label: 'TOML' },
  { value: 'scala', label: 'Scala' },
  { value: 'dart', label: 'Dart' },
  { value: 'r', label: 'R' },
  { value: 'perl', label: 'Perl' },
  { value: 'text', label: 'Plain Text' },
];
const LANG_LABELS: Record<string, string> = {
  jsx: 'JavaScript', mjs: 'JavaScript', cjs: 'JavaScript',
  tsx: 'TypeScript', mts: 'TypeScript', cts: 'TypeScript',
  jsonc: 'JSON', htm: 'HTML', markdown: 'Markdown',
  xml: 'XML', xsl: 'XML', plist: 'XML', sql: 'SQL', yaml: 'YAML', yml: 'YAML', scss: 'CSS', less: 'CSS',
};

type DraftsField = 'dir' | 'maxEntries' | 'retentionDays' | 'exportTimeoutMs';

interface DraftsForm {
  dir: string;
  maxEntries: string;
  retentionDays: string;
}

const EMPTY_DRAFTS_FORM: DraftsForm = { dir: '', maxEntries: '', retentionDays: '' };

/** Recent Files 列表标签：长路径按估算可视宽度做中间省略，避免 ListBox 横向溢出 */
function recentLabel(p: string, maxUnits = 58): string {
  const units = (ch: string) => (ch.charCodeAt(0) > 0x2e7f ? 2 : 1);
  const chars = Array.from(p);
  const total = chars.reduce((n, ch) => n + units(ch), 0);
  if (total <= maxUnits) return p;
  // 头部保留约 18 单位路径，其余预算优先留给文件名 / 尾部
  let headEnd = 0;
  let headUnits = 0;
  while (headEnd < chars.length) {
    const w = units(chars[headEnd]);
    if (headUnits + w > 18) break;
    headUnits += w;
    headEnd += 1;
  }
  let tailStart = chars.length;
  let tailUnits = 0;
  while (tailStart > headEnd) {
    const w = units(chars[tailStart - 1]);
    if (tailUnits + w > maxUnits - headUnits - 1) break;
    tailUnits += w;
    tailStart -= 1;
  }
  return `${chars.slice(0, headEnd).join('')}…${chars.slice(tailStart).join('')}`;
}

function draftsFieldOf(field?: string): DraftsField | null {
  if (!field) return null;
  if (field === 'export.timeoutMs' || field === 'timeoutMs') return 'exportTimeoutMs';
  const key = field.startsWith('drafts.') ? field.slice('drafts.'.length) : field;
  return key === 'dir' || key === 'maxEntries' || key === 'retentionDays' ? key : null;
}

/** 工具栏普通文本按钮：20px push 按钮（12px 粗体 / 2px 13px 内距 / 凸起斜面） */
function ToolButton({ label, onClick, disabled }: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      className="pt-editor-tool"
      disabled={disabled}
      onClick={onClick}
    >
      {label}
    </button>
  );
}

/** 工具栏复选框：12px 框 + 10px 像素勾 + 5px 标签间距 */
function ToolCheckbox({ id, label, checked, onChange }: {
  id: string;
  label: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <label className="pt-editor-check" htmlFor={id}>
      <input
        id={id}
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span>{label}</span>
    </label>
  );
}

export function EditorApp({ onLogout }: { onLogout: () => void }) {
  // 分栏方向随视口：手机上左右双栏各自不足 200px（minPaneSize），改上下堆叠；
  // ClassicySplitView 用内联 flex-basis 百分比排布，纯 CSS 无法可靠改轴，只能由 JS 传参
  const { layout } = useViewport();
  const mobile = layout === 'mobile';
  const splitDirection = mobile ? 'vertical' : 'horizontal';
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
  const [pickerOpen, setPickerOpen] = useState(false);
  const [recent, setRecent] = useState<string[]>(loadRecent);
  const [confirmClose, setConfirmClose] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [systemFonts, setSystemFonts] = useState<string[]>(EDITOR_FALLBACK_FONT_FAMILIES);
  /* Drafts 配置（config.yaml，非外观偏好）：本地草稿、加载态与保存错误都在设置窗内闭环 */
  const [draftsForm, setDraftsForm] = useState<DraftsForm>(EMPTY_DRAFTS_FORM);
  const [draftsState, setDraftsState] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const [draftsLoadError, setDraftsLoadError] = useState('');
  const [draftsSaving, setDraftsSaving] = useState(false);
  const [draftsFieldErrors, setDraftsFieldErrors] = useState<Partial<Record<DraftsField, string>>>({});
  const [draftsSaveError, setDraftsSaveError] = useState('');
  const [draftsRestartFields, setDraftsRestartFields] = useState<string[]>([]);
  const [exportPandocPath, setExportPandocPath] = useState('');
  const [exportTimeoutMs, setExportTimeoutMs] = useState('');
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
  /* 内容区工具栏状态：查找/替换条与语言覆盖都是本会话的 UI 状态，不进持久化偏好 */
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState('');
  const [replaceOpen, setReplaceOpen] = useState(false);
  const [replaceQuery, setReplaceQuery] = useState('');
  const [language, setLanguage] = useState('');

  const viewRef = useRef<EditorView | null>(null);
  const findInputRef = useRef<HTMLInputElement | null>(null);
  const replaceFindInputRef = useRef<HTMLInputElement | null>(null);
  const replaceWithInputRef = useRef<HTMLInputElement | null>(null);
  const findActionsRef = useRef({
    open: () => {},
    openReplace: () => {},
    next: () => {},
    replace: () => {},
    replaceAll: () => {},
  });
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
      setLanguage(''); // 换文档回到按路径推断，避免上一份文件的手动语言串味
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
      // 相同的 ⌘S 已由菜单声明，Classicy 分发器先处理时这里不再重复保存。
      if (e.defaultPrevented) return;
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void save();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [save]);

  /* ---------- 查找栏：Find 条接到 CodeMirror 的 search 状态 ---------- */

  const findMatchCount = useMemo(() => {
    if (!findQuery) return 0;
    const hay = content.toLowerCase();
    const needle = findQuery.toLowerCase();
    let from = 0;
    let n = 0;
    while (needle && from <= hay.length) {
      const at = hay.indexOf(needle, from);
      if (at < 0) break;
      n += 1;
      from = at + needle.length;
    }
    return n;
  }, [content, findQuery]);

  const applySearchQuery = useCallback((view: EditorView, search: string, replace: string) => {
    void setQuery(view, search, replace);
  }, []);

  const openFind = useCallback(() => {
    setReplaceOpen(false);
    setFindOpen(true);
    requestAnimationFrame(() => {
      findInputRef.current?.focus();
      findInputRef.current?.select();
    });
  }, []);

  const openReplace = useCallback(() => {
    setFindOpen(false);
    setReplaceOpen(true);
    requestAnimationFrame(() => {
      replaceFindInputRef.current?.focus();
      replaceFindInputRef.current?.select();
    });
  }, []);

  const closeFind = useCallback(() => {
    setFindOpen(false);
    setReplaceOpen(false);
    setFindQuery('');
    setReplaceQuery('');
  }, []);

  const doFindNext = useCallback(() => {
    const view = viewRef.current;
    if (!view) return;
    if (!findQuery) {
      if (replaceOpen) {
        replaceFindInputRef.current?.focus();
        replaceFindInputRef.current?.select();
      } else {
        openFind();
      }
      return;
    }
    void cmFindNext(view, findQuery, replaceQuery);
  }, [findQuery, replaceQuery, replaceOpen, openFind]);

  /* 替换：若当前选区不是匹配项，先把下一处选中再替换；随后跳到再下一处匹配。
     Replace All 一次替换全部匹配。 */
  const doReplaceNext = useCallback(() => {
    const view = viewRef.current;
    if (!view) return;
    if (!findQuery) {
      replaceFindInputRef.current?.focus();
      return;
    }
    void replaceNext(view, findQuery, replaceQuery);
  }, [findQuery, replaceQuery]);

  const doReplaceAll = useCallback(() => {
    const view = viewRef.current;
    if (!view) return;
    if (!findQuery) {
      replaceFindInputRef.current?.focus();
      return;
    }
    void replaceAll(view, findQuery, replaceQuery);
  }, [findQuery, replaceQuery]);

  findActionsRef.current = {
    open: openFind,
    openReplace,
    next: doFindNext,
    replace: doReplaceNext,
    replaceAll: doReplaceAll,
  };

  // 查询 / 替换文本变化或换文档重建后同步 search 状态：高亮与查找/替换读同一份查询
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    applySearchQuery(view, findQuery, replaceQuery);
  }, [findQuery, replaceQuery, docSeq, applySearchQuery]);

  // Mod-F / Mod-G / F3 在捕获阶段拦下，避免 CodeMirror 自带搜索面板被同时打开
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (mod && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        e.stopPropagation();
        findActionsRef.current.open();
        return;
      }
      if (
        (findOpen || replaceOpen) &&
        ((mod && !e.altKey && e.key.toLowerCase() === 'g') || e.key === 'F3')
      ) {
        e.preventDefault();
        e.stopPropagation();
        findActionsRef.current.next();
      }
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [findOpen, replaceOpen]);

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

  /* ---------- 系统字体（Editor Settings 的 Font 下拉） ---------- */

  // 设置窗打开时枚举当前系统字体；Local Font Access 不可用或被拒时保留内置兜底清单。
  useEffect(() => {
    if (!settingsOpen) return;
    let cancelled = false;
    void listSystemFontFamilies(EDITOR_FALLBACK_FONT_FAMILIES).then(({ families }) => {
      if (!cancelled) setSystemFonts(families);
    });
    return () => {
      cancelled = true;
    };
  }, [settingsOpen]);

  /* ---------- Drafts 配置（config.yaml 的 apps.editor.drafts） ---------- */

  // 设置窗每次打开都从服务端取最新值；关闭后丢弃未保存草稿。
  // 外观偏好仍由上面的 /api/prefs/editor 自动保存，两套配置互不覆盖。
  useEffect(() => {
    if (!settingsOpen) {
      setDraftsState('idle');
      return;
    }
    let cancelled = false;
    setDraftsState('loading');
    setDraftsLoadError('');
    setDraftsSaveError('');
    setDraftsFieldErrors({});
    setDraftsRestartFields([]);
    const load = async () => {
      try {
        const r = await fetchAppConfig('editor');
        if (cancelled) return;
        const d = r.config.drafts;
        setDraftsForm({
          dir: d.dir ?? '',
          maxEntries: String(d.maxEntries),
          retentionDays: String(d.retentionDays),
        });
        setExportPandocPath(r.config.export?.pandocPath ?? '');
        setExportTimeoutMs(String(r.config.export?.timeoutMs ?? 120000));
        setDraftsState('ready');
      } catch (e) {
        if (cancelled) return;
        if (e instanceof Unauthorized) {
          handleLogout();
          return;
        }
        setDraftsLoadError(e instanceof Error ? e.message : String(e));
        setDraftsState('error');
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [settingsOpen, handleLogout]);

  const updateDraftsField = (field: DraftsField, value: string) => {
    setDraftsForm((prev) => ({ ...prev, [field]: value }));
    setDraftsFieldErrors((prev) => {
      if (!prev[field]) return prev;
      const next = { ...prev };
      delete next[field];
      return next;
    });
    setDraftsSaveError('');
    setDraftsRestartFields([]);
  };

  const updateExportTimeout = (value: string) => {
    setExportTimeoutMs(value);
    setDraftsFieldErrors((prev) => {
      if (!prev.exportTimeoutMs) return prev;
      const next = { ...prev };
      delete next.exportTimeoutMs;
      return next;
    });
    setDraftsSaveError('');
    setDraftsRestartFields([]);
  };

  const submitSettings = async () => {
    if (draftsSaving || draftsState === 'loading' || draftsState === 'idle') return;
    if (draftsState === 'error') {
      setSettingsOpen(false);
      return;
    }
    // 上一次保存已提示重启且草稿未再改动：Done 直接关闭窗口。
    if (draftsRestartFields.length > 0) {
      setSettingsOpen(false);
      return;
    }
    const maxEntries = parseIntInRange(draftsForm.maxEntries, 1, 500);
    const retentionDays = parseIntInRange(draftsForm.retentionDays, 1, 3650);
    const exportTimeout = parseIntInRange(exportTimeoutMs, 5000, 600000);
    const errors: Partial<Record<DraftsField, string>> = {};
    if (maxEntries === null) errors.maxEntries = 'Enter A Whole Number From 1 To 500';
    if (retentionDays === null) errors.retentionDays = 'Enter A Whole Number From 1 To 3650';
    if (exportTimeout === null) errors.exportTimeoutMs = 'Enter A Whole Number From 5000 To 600000';
    setDraftsFieldErrors(errors);
    setDraftsSaveError('');
    if (maxEntries === null || retentionDays === null || exportTimeout === null) return;
    setDraftsSaving(true);
    setDraftsRestartFields([]);
    try {
      const r = await saveAppConfig('editor', {
        drafts: { dir: draftsForm.dir.trim(), maxEntries, retentionDays },
        export: { pandocPath: exportPandocPath.trim(), timeoutMs: exportTimeout },
      });
      const d = r.config.drafts;
      setDraftsForm({
        dir: d.dir ?? '',
        maxEntries: String(d.maxEntries),
        retentionDays: String(d.retentionDays),
      });
      setExportPandocPath(r.config.export?.pandocPath ?? '');
      setExportTimeoutMs(String(r.config.export?.timeoutMs ?? 120000));
      if (r.restartRequired && r.restartFields.length > 0) {
        setDraftsRestartFields(r.restartFields);
        return;
      }
      setSettingsOpen(false);
    } catch (e) {
      if (e instanceof Unauthorized) {
        handleLogout();
        return;
      }
      if (e instanceof AppConfigError) {
        const field = draftsFieldOf(e.field);
        if (field) setDraftsFieldErrors({ [field]: e.message });
        else setDraftsSaveError(e.message);
      } else {
        setDraftsSaveError(e instanceof Error ? e.message : String(e));
      }
    } finally {
      setDraftsSaving(false);
    }
  };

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
  const fontOptions = useMemo(() => {
    const families = systemFonts.includes(prefs.fontFamily) ? systemFonts : [prefs.fontFamily, ...systemFonts];
    return families.map((value) => ({ value, label: value }));
  }, [systemFonts, prefs.fontFamily]);
  const previewStyle = {
    '--pt-editor-preview-font': `${editorFontStack(prefs.fontFamily)}, ${CJK_MONO_FALLBACK}`,
  } as CSSProperties;

  const appMenu: ClassicyMenuItem[] = useMemo(
    () => [
      {
        id: 'ed-menu',
        title: EDITOR_APP_NAME,
        menuChildren: [
          aboutMenuItem,
          { id: 'spacer' },
          { id: 'ed-m-settings', title: 'Settings…', keyboardShortcut: '⌘,', onClickFunc: () => setSettingsOpen(true) },
          { id: 'spacer' },
          // 共享守卫版退出：编辑器注册了 quit guard，未保存内容会先询问
          quitMenuItem(EDITOR_APP_ID, EDITOR_APP_NAME, EDITOR_ICON),
        ],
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
          { id: 'ed-m-export', title: 'Export…', keyboardShortcut: '⇧⌘E', onClickFunc: () => setExportOpen(true) },
          { id: 'spacer' },
          { id: 'ed-m-restore', title: 'Restore Draft…', onClickFunc: openRecovery },
        ],
      },
      {
        // CodeMirror 自管撤销/重做栈，非标准文本框，按规范例外条款自建并内联实现
        id: 'ed-edit',
        title: 'Edit',
        menuChildren: [
          { id: 'ed-m-undo', title: 'Undo', keyboardShortcut: '⌘Z', onClickFunc: () => viewRef.current && void undoAt(viewRef.current) },
          { id: 'ed-m-redo', title: 'Redo', keyboardShortcut: '⇧⌘Z', onClickFunc: () => viewRef.current && void redoAt(viewRef.current) },
          { id: 'spacer' },
          { id: 'ed-m-find', title: 'Find…', keyboardShortcut: '⌘F', onClickFunc: () => findActionsRef.current.open() },
          { id: 'ed-m-find-next', title: 'Find Next', keyboardShortcut: '⌘G', onClickFunc: () => findActionsRef.current.next() },
          { id: 'ed-m-replace', title: 'Replace…', keyboardShortcut: '⇧⌘H', onClickFunc: () => findActionsRef.current.openReplace() },
        ],
      },
      {
        id: 'ed-view',
        title: 'View',
        menuChildren: [
          { id: 'ed-m-wrap', title: 'Word Wrap', keyboardShortcut: '⌥⌘W', checked: prefs.wordWrap, onClickFunc: () => updatePrefs({ wordWrap: !prefs.wordWrap }) },
          { id: 'ed-m-preview', title: 'Show Preview', keyboardShortcut: '⌥⌘P', checked: prefs.showPreview, onClickFunc: () => updatePrefs({ showPreview: !prefs.showPreview }) },
          { id: 'ed-m-toolbar', title: 'Show Toolbar', checked: prefs.showToolbar, onClickFunc: () => updatePrefs({ showToolbar: !prefs.showToolbar }) },
        ],
      },
    ],
    [aboutMenuItem, path, updatePrefs, prefs.wordWrap, prefs.showPreview, prefs.showToolbar, openRecovery]
  );

  const editorNode = (
    <Suspense fallback={lazyFallback}>
      <CodeEditor
        key={docSeq}
        path={path}
        language={language || undefined}
        value={content}
        onChange={(v) => setContent(v)}
        theme={prefs.theme}
        fontSize={prefs.fontSize}
        fontFamily={prefs.fontFamily}
        wordWrap={prefs.wordWrap}
        findQuery={findQuery}
        onReady={(v) => (viewRef.current = v)}
        onStats={setStats}
        className="wd-editor-code pt-editor-code"
      />
    </Suspense>
  );

  const effectiveLang = language || (path ? langKeyForPath(path) || 'text' : 'text');
  const langLabel = LANG_LABELS[effectiveLang] || LANG_OPTIONS.find((o) => o.value === effectiveLang)?.label || effectiveLang;
  const findCountText = !findQuery ? 'No search' : findMatchCount ? `${findMatchCount} ${findMatchCount === 1 ? 'match' : 'matches'}` : 'No match';
  const selectedDraft = draftList.find((d) => d.id === draftSel) ?? null;
  const draftsDisabled = draftsSaving || draftsState !== 'ready';
  const draftsDoneDisabled = draftsSaving || draftsState === 'loading' || draftsState === 'idle';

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
        resizable={!mobile}
        zoomable={!mobile}
        collapsable={!mobile}
        closable
        initialSize={mobile ? ['100%', '100%'] : [880, 620]}
        initialPosition={mobile ? ['left', 'top'] : ['center', 'center']}
        minimumSize={mobile ? [0, 0] : [620, 420]}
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

          {prefs.showToolbar && (
            <div className="pt-editor-toolbar" role="toolbar" aria-label="Editor">
            <div className="pt-editor-tools">
              <ToolButton label="Open…" onClick={() => { setOpenInput(path); setOpenDialog(true); }} />
              <ToolButton label="Save" disabled={!path} onClick={() => void save()} />
              <span className="pt-editor-sep" aria-hidden="true" />
              <ToolButton label="Undo" disabled={!path} onClick={() => viewRef.current && void undoAt(viewRef.current)} />
              <ToolButton label="Redo" disabled={!path} onClick={() => viewRef.current && void redoAt(viewRef.current)} />
              <span className="pt-editor-sep" aria-hidden="true" />
              <ToolButton label="Find…" disabled={!path} onClick={openFind} />
            </div>
            {!mobile && <span className="pt-editor-spacer" />}
            <div className="pt-editor-fields">
              <div className="pt-editor-field">
                {/* <label className="pt-editor-bar-label" htmlFor="ed-tb-lang">Lang:</label> */}
                <span className="pt-editor-popup pt-editor-popup-lang">
                  <select
                    id="ed-tb-lang"
                    value={language}
                    onChange={(e) => setLanguage(e.target.value)}
                    aria-label="Language"
                  >
                    {LANG_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                  </select>
                  <span className="pt-editor-well" aria-hidden="true"><i /></span>
                </span>
              </div>
              <div className="pt-editor-field">
                {/* <label className="pt-editor-bar-label" htmlFor="ed-tb-size">Size:</label> */}
                <span className="pt-editor-popup pt-editor-popup-size">
                  <select
                    id="ed-tb-size"
                    value={String(prefs.fontSize)}
                    onChange={(e) => updatePrefs({ fontSize: parseInt(e.target.value, 10) })}
                    aria-label="Font size"
                  >
                    {FONT_SIZES.map((n) => <option key={n} value={String(n)}>{n} px</option>)}
                  </select>
                  <span className="pt-editor-well" aria-hidden="true"><i /></span>
                </span>
              </div>
              <div className="pt-editor-field">
                <ToolCheckbox
                  id="ed-tb-wrap"
                  label="Wrap"
                  checked={prefs.wordWrap}
                  onChange={(v) => updatePrefs({ wordWrap: v })}
                />
              </div>
              <div className="pt-editor-field">
                <ToolCheckbox
                  id="ed-tb-preview"
                  label="Preview"
                  checked={prefs.showPreview}
                  onChange={(v) => updatePrefs({ showPreview: v })}
                />
              </div>
            </div>
          </div>
          )}

          {findOpen && (
            <div className="pt-editor-find">
              <label className="pt-editor-find-label" htmlFor="ed-find-text">Find</label>
              <input
                id="ed-find-text"
                ref={findInputRef}
                className="pt-editor-find-input"
                type="text"
                value={findQuery}
                placeholder="Search in document"
                spellCheck={false}
                onChange={(e) => setFindQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') { e.preventDefault(); doFindNext(); }
                  if (e.key === 'Escape') { e.preventDefault(); closeFind(); }
                }}
              />
              <ClassicyButton onClickFunc={doFindNext}>Find Next</ClassicyButton>
              <ClassicyButton onClickFunc={closeFind}>Close</ClassicyButton>
              <span className="pt-editor-spacer" />
              <span className="pt-editor-find-count">{findCountText}</span>
            </div>
          )}

          {replaceOpen && (
            <div className="pt-editor-find pt-editor-replace" role="region" aria-label="Replace">
              <div className="pt-editor-replace-row">
                <label className="pt-editor-find-label" htmlFor="ed-replace-find">Find</label>
                <input
                  id="ed-replace-find"
                  ref={replaceFindInputRef}
                  className="pt-editor-find-input"
                  type="text"
                  value={findQuery}
                  placeholder="Search in document"
                  spellCheck={false}
                  onChange={(e) => setFindQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') { e.preventDefault(); doFindNext(); }
                    if (e.key === 'Escape') { e.preventDefault(); closeFind(); }
                  }}
                />
                <ClassicyButton onClickFunc={doFindNext}>Find Next</ClassicyButton>
                <ClassicyButton onClickFunc={closeFind}>Close</ClassicyButton>
                <span className="pt-editor-spacer" />
                <span className="pt-editor-find-count">{findCountText}</span>
              </div>
              <div className="pt-editor-replace-row">
                <label className="pt-editor-find-label" htmlFor="ed-replace-with">Replace</label>
                <input
                  id="ed-replace-with"
                  ref={replaceWithInputRef}
                  className="pt-editor-find-input"
                  type="text"
                  value={replaceQuery}
                  placeholder="Replace with"
                  spellCheck={false}
                  onChange={(e) => setReplaceQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') { e.preventDefault(); doReplaceNext(); }
                    if (e.key === 'Escape') { e.preventDefault(); closeFind(); }
                  }}
                />
                <ClassicyButton onClickFunc={doReplaceNext}>Replace</ClassicyButton>
                <ClassicyButton onClickFunc={doReplaceAll}>Replace All</ClassicyButton>
                <span className="pt-editor-spacer" />
              </div>
            </div>
          )}

          <div className="pt-editor-surface">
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
              <ClassicySplitView direction={splitDirection} defaultSizes={mobile ? [60, 40] : [55, 45]} minPaneSize={mobile ? 120 : 200} className="wd-editor-body">
                {editorNode}
                <div className="wd-editor-preview" style={previewStyle}>
                  <ClassicyScrollArea className="wd-editor-preview-scroll">
                    {isMd ? (
                      <Suspense fallback={lazyFallback}>
                        <MarkdownPreview source={content} docPath={path || undefined} scope={`editor:${path || 'none'}`} />
                      </Suspense>
                    ) : (
                      <pre className="wd-editor-plain">{content}</pre>
                    )}
                  </ClassicyScrollArea>
                </div>
              </ClassicySplitView>
            ) : (
              <div className="wd-editor-body">{editorNode}</div>
            )}
          </div>

          <div className="pt-editor-status">
            {dirty && <span className="pt-editor-mod" title="Unsaved changes" aria-label="Unsaved changes" />}
            <span className="pt-editor-pos">{loading ? 'Loading…' : `Ln ${stats.line}, Col ${stats.col}`}</span>
            <span className="pt-editor-subtle">{langLabel}</span>
            <span className="pt-editor-spacer" />
            {path && <span className="pt-editor-subtle pt-editor-status-path" title={path}>{baseName(path)}</span>}
            <span className="pt-editor-subtle pt-editor-optional">{fmtBytes(stats.size)}</span>
            <span className="pt-editor-subtle pt-editor-optional">Spaces: 2</span>
            <span className="pt-editor-subtle pt-editor-optional">UTF-8</span>
            {savedAt && <span className="pt-editor-subtle">Saved {fmtTime(savedAt)}</span>}
            {draftError && <span className="pt-editor-error" title="Draft could not be cached">Draft Not Cached</span>}
            {error && <span className="pt-editor-error" title={error}>{error}</span>}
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
          scrollable={mobile}
          initialSize={mobile ? ['94%', 0] : [460, 0]}
          initialPosition={['center', 'center']}
          minimumSize={mobile ? [0, 0] : undefined}
          onCloseFunc={() => setOpenDialog(false)}
        >
          <ClassicyForm
            layout="dialog"
            className="pt-editor-dialog-form"
            onSubmitFunc={(e) => {
              e.preventDefault();
              doOpen();
            }}
          >
            <div className="pt-editor-path-field">
              <span className="pt-editor-path-label">File Path</span>
              <div className="pt-editor-path-row">
                <ClassicyInput
                  id="ed-open-path"
                  className="pt-editor-path-input"
                  placeholder="/etc/nginx/nginx.conf"
                  prefillValue={openInput}
                  onChangeFunc={(e) => setOpenInput(e.target.value)}
                />
                <ClassicyButton padding='xl' buttonType="button" onClickFunc={() => setPickerOpen(true)}>
                  Browse
                </ClassicyButton>
              </div>
            </div>
            {recent.length > 0 && (
              <div className="pt-editor-recent-field">
                <label className="pt-editor-path-label" htmlFor="ed-open-recent">
                  Recent Files
                </label>
                <ClassicyListBox
                  id="ed-open-recent"
                  className="pt-editor-recent"
                  options={recent.map((r) => ({ value: r, label: recentLabel(r, mobile ? 34 : 58) }))}
                  visibleRows={mobile ? 5 : 8}
                  onChangeFunc={(vals) => {
                    if (vals[0]) setOpenInput(vals[0]);
                  }}
                  onActivateFunc={(p) => {
                    setOpenInput(p);
                    void loadFile(p);
                  }}
                />
              </div>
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
          scrollable={mobile}
          initialSize={mobile ? ['94%', 0] : [560, 420]}
          initialPosition={['center', 'center']}
          minimumSize={mobile ? [0, 0] : undefined}
          onCloseFunc={() => setRecoverOpen(false)}
        >
          <ClassicyForm
            layout="dialog"
            className="pt-editor-dialog-form"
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
          scrollable={mobile}
          initialSize={mobile ? ['94%', '88%'] : [440, 0]}
          initialPosition={['center', 'center']}
          minimumSize={mobile ? [0, 0] : undefined}
          onCloseFunc={() => setSettingsOpen(false)}
        >
          <ClassicyForm
            layout="dialog"
            className="pt-editor-dialog-form"
            onSubmitFunc={(e) => {
              e.preventDefault();
              void submitSettings();
            }}
          >
            <ClassicyControlGroup label="Editor" layout="form">
              <ClassicyPopUpMenu
                id="ed-set-theme"
                label="Theme"
                labelPosition="left"
                labelSize="small"
                options={EDITOR_THEMES.map((t) => ({ value: t.id, label: t.label }))}
                selected={prefs.theme}
                disabled={draftsSaving}
                onChangeFunc={(e) => updatePrefs({ theme: e.target.value as EditorThemeId })}
              />
              <ClassicyPopUpMenu
                id="ed-set-fsize"
                label="Font Size"
                labelPosition="left"
                labelSize="small"
                options={FONT_SIZES.map((n) => ({ value: String(n), label: `${n}px` }))}
                selected={String(prefs.fontSize)}
                disabled={draftsSaving}
                onChangeFunc={(e) => updatePrefs({ fontSize: parseInt(e.target.value, 10) })}
              />
              <ClassicyComboBox
                id="ed-set-font"
                label="Font"
                labelPosition="left"
                labelSize="small"
                options={fontOptions}
                prefillValue={prefs.fontFamily}
                filter="contains"
                disabled={draftsSaving}
                onSelectFunc={(value) => updatePrefs({ fontFamily: pickEditorFont(value) })}
              />
              <ClassicyControlGroupFormRow>
                <ClassicyCheckbox
                  id="ed-set-wrap"
                  label="Word Wrap"
                  labelSize="small"
                  checked={prefs.wordWrap}
                  disabled={draftsSaving}
                  onClickFunc={(checked) => updatePrefs({ wordWrap: checked })}
                />
              </ClassicyControlGroupFormRow>
              <ClassicyControlGroupFormRow>
                <ClassicyCheckbox
                  id="ed-set-preview"
                  label="Show Preview"
                  labelSize="small"
                  checked={prefs.showPreview}
                  disabled={draftsSaving}
                  onClickFunc={(checked) => updatePrefs({ showPreview: checked })}
                />
              </ClassicyControlGroupFormRow>
            </ClassicyControlGroup>
            <ClassicyControlGroup label="Export (Pandoc)" layout="form">
              <ClassicyInput
                id="ed-set-pandoc-path"
                labelTitle="Pandoc Path"
                labelPosition="left"
                labelSize="small"
                placeholder="pandoc"
                prefillValue={exportPandocPath}
                disabled={draftsDisabled}
                onChangeFunc={(e) => setExportPandocPath(e.target.value)}
              />
              <ClassicyControlGroupFormRow>
                <SettingsHint>Empty = pandoc on PATH · Used by File &gt; Export…</SettingsHint>
              </ClassicyControlGroupFormRow>
              <ClassicyInput
                id="ed-set-export-timeout"
                labelTitle="Export Timeout (ms)"
                labelPosition="left"
                labelSize="small"
                prefillValue={exportTimeoutMs}
                disabled={draftsDisabled}
                onChangeFunc={(e) => updateExportTimeout(e.target.value)}
              />
              <ClassicyControlGroupFormRow>
                {draftsFieldErrors.exportTimeoutMs ? (
                  <SettingsError>{draftsFieldErrors.exportTimeoutMs}</SettingsError>
                ) : (
                  <SettingsHint>5000–600000 ms · Default 120000 · Takes Effect Immediately</SettingsHint>
                )}
              </ClassicyControlGroupFormRow>
            </ClassicyControlGroup>
            <ClassicyControlGroup label="Drafts" layout="form">
              {draftsState === 'loading' && (
                <ClassicyControlGroupFormRow>
                  <SettingsHint>Loading Drafts Configuration…</SettingsHint>
                </ClassicyControlGroupFormRow>
              )}
              {draftsState === 'error' && (
                <ClassicyControlGroupFormRow>
                  <SettingsError>{`Could Not Load Drafts Configuration: ${draftsLoadError}`}</SettingsError>
                </ClassicyControlGroupFormRow>
              )}
              <ClassicyInput
                id="ed-set-drafts-dir"
                labelTitle="Draft Folder"
                labelPosition="left"
                labelSize="small"
                placeholder="~/.watchdog-os/drafts"
                prefillValue={draftsForm.dir}
                disabled={draftsDisabled}
                onChangeFunc={(e) => updateDraftsField('dir', e.target.value)}
              />
              <ClassicyControlGroupFormRow>
                {draftsFieldErrors.dir ? (
                  <SettingsError>{draftsFieldErrors.dir}</SettingsError>
                ) : (
                  <SettingsHint>Empty = ~/.watchdog-os/drafts</SettingsHint>
                )}
              </ClassicyControlGroupFormRow>
              <ClassicyInput
                id="ed-set-drafts-max"
                labelTitle="Max Drafts"
                labelPosition="left"
                labelSize="small"
                prefillValue={draftsForm.maxEntries}
                disabled={draftsDisabled}
                onChangeFunc={(e) => updateDraftsField('maxEntries', e.target.value)}
              />
              <ClassicyControlGroupFormRow>
                {draftsFieldErrors.maxEntries ? (
                  <SettingsError>{draftsFieldErrors.maxEntries}</SettingsError>
                ) : (
                  <SettingsHint>1–500 · Default 50</SettingsHint>
                )}
              </ClassicyControlGroupFormRow>
              <ClassicyInput
                id="ed-set-drafts-retention"
                labelTitle="Retention Days"
                labelPosition="left"
                labelSize="small"
                prefillValue={draftsForm.retentionDays}
                disabled={draftsDisabled}
                onChangeFunc={(e) => updateDraftsField('retentionDays', e.target.value)}
              />
              <ClassicyControlGroupFormRow>
                {draftsFieldErrors.retentionDays ? (
                  <SettingsError>{draftsFieldErrors.retentionDays}</SettingsError>
                ) : (
                  <SettingsHint>1–3650 · Default 30</SettingsHint>
                )}
              </ClassicyControlGroupFormRow>
              <ClassicyControlGroupFormRow>
                <SettingsHint>Drafts Settings Are Saved To config.yaml</SettingsHint>
              </ClassicyControlGroupFormRow>
            </ClassicyControlGroup>
            {draftsSaveError && <SettingsError>{draftsSaveError}</SettingsError>}
            <SettingsRestartNotice fields={draftsRestartFields} />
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
              <ClassicyButton
                buttonType="button"
                disabled={draftsDoneDisabled}
                onClickFunc={() => setSettingsOpen(false)}
              >
                Cancel
              </ClassicyButton>
              <ClassicyButton isDefault buttonType="submit" disabled={draftsDoneDisabled}>
                Save
              </ClassicyButton>
            </ClassicyFormButtonRow>
          </ClassicyForm>
        </ClassicyWindow>
      )}

      {exportOpen && (
        <EditorExportDialog
          sourcePath={path}
          content={content}
          isMarkdown={isMd}
          onClose={() => setExportOpen(false)}
          onOpenSettings={() => setSettingsOpen(true)}
          onLogout={handleLogout}
        />
      )}

      {/* 文件选择器（与 Converter / Shortcuts 共用）：浏览 /api/fs 白名单目录 */}
      {pickerOpen && (
        <FsPickerDialog
          id="ed-file-picker"
          appId={EDITOR_APP_ID}
          title="Open File"
          icon={EDITOR_ICON}
          initialPath={openInput.trim() ? parentDir(openInput.trim()) : path ? parentDir(path) : ''}
          meta={(entry) => (entry.type === 'dir' ? 'Folder' : fmtBytes(entry.size))}
          initialSize={mobile ? ['94%', '80%'] : undefined}
          emptyText="This folder has no files."
          hint={(selected) =>
            selected
              ? `Selected: ${selected.name}`
              : 'Select a file to open. Double-click a folder to open it.'
          }
          onChoose={(entry) => {
            setPickerOpen(false);
            setOpenDialog(false);
            void loadFile(entry.path);
          }}
          onClose={() => setPickerOpen(false)}
        />
      )}

      {aboutWindow}
    </ClassicyApp>
  );
}
