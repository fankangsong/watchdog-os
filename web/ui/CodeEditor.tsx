// CodeMirror 6 封装：按扩展名动态加载语言高亮、社区主题切换、字号字体、撤销重做。
// 文件管理器（只读预览）与文本编辑器（完整编辑）共用。
import { useEffect, useRef } from 'react';
import './CodeEditor.css';
import { Compartment, EditorState, RangeSetBuilder, Transaction } from '@codemirror/state';
import type { Extension } from '@codemirror/state';
import {
  Decoration,
  EditorView,
  ViewPlugin,
  drawSelection,
  dropCursor,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  keymap,
  lineNumbers,
  rectangularSelection,
  type DecorationSet,
  type ViewUpdate,
  crosshairCursor,
} from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import {
  bracketMatching,
  defaultHighlightStyle,
  foldGutter,
  foldKeymap,
  indentOnInput,
  indentUnit,
  LanguageSupport,
  syntaxHighlighting,
  StreamLanguage,
} from '@codemirror/language';
import type { StreamParser } from '@codemirror/language';
import { highlightSelectionMatches, search, SearchQuery, searchKeymap } from '@codemirror/search';
import {
  autocompletion,
  closeBrackets,
  closeBracketsKeymap,
  completionKeymap,
} from '@codemirror/autocomplete';

// 开源社区主题（@uiw/codemirror-theme-*）
import { dracula } from '@uiw/codemirror-theme-dracula';
import { githubDark, githubLight } from '@uiw/codemirror-theme-github';
import { vscodeDark } from '@uiw/codemirror-theme-vscode';
import { DEFAULT_EDITOR_FONT } from '../common/stores/editorThemes';
import { withCjkFallback } from '../utils/fontStacks';

export type EditorThemeId = 'dracula' | 'githubDark' | 'githubLight' | 'vscodeDark';

/** 主题 / 字体清单与偏好逻辑共用同一份白名单（见 editorThemes.ts），此处只保留渲染用映射 */
const DARK_THEMES: ReadonlySet<EditorThemeId> = new Set(['dracula', 'githubDark', 'vscodeDark']);

// @uiw 主题包导出形态不一（Extension 或工厂函数），统一适配
const THEME_RAW: Record<EditorThemeId, unknown> = { dracula, githubDark, githubLight, vscodeDark };

function asExtension(v: unknown): Extension {
  return (typeof v === 'function' ? (v as () => Extension)() : v) as Extension;
}

const DEFAULT_FONT = DEFAULT_EDITOR_FONT;

/* 扩展名 → 语言包 key；语言包按需动态 import，避免全部打进主包 */
const EXT_LANG: Record<string, string> = {
  js: 'javascript', mjs: 'javascript', cjs: 'javascript', jsx: 'jsx',
  ts: 'typescript', mts: 'typescript', cts: 'typescript', tsx: 'tsx',
  json: 'json', jsonc: 'json', map: 'json',
  md: 'markdown', markdown: 'markdown',
  py: 'python', pyw: 'python',
  html: 'html', htm: 'html',
  css: 'css', scss: 'css', less: 'css',
  xml: 'xml', xsl: 'xml', xslt: 'xml', plist: 'xml', svg: 'xml',
  sql: 'sql',
  yml: 'yaml', yaml: 'yaml',
  c: 'c', h: 'c',
  cpp: 'cpp', cc: 'cpp', cxx: 'cpp', 'c++': 'cpp', hpp: 'cpp', hh: 'cpp', hxx: 'cpp',
  cs: 'csharp',
  java: 'java',
  go: 'go',
  rs: 'rust',
  kt: 'kotlin', kts: 'kotlin',
  swift: 'swift',
  rb: 'ruby',
  sh: 'shell', bash: 'shell', zsh: 'shell',
  lua: 'lua',
  ps1: 'powershell', psm1: 'powershell', psd1: 'powershell',
  toml: 'toml',
  scala: 'scala', sc: 'scala',
  dart: 'dart',
  r: 'r',
  pl: 'perl', pm: 'perl',
};

type LegacyModule = Record<string, StreamParser<unknown>>;

/** 把 legacy-modes 的 StreamParser 包成按需加载的 LanguageSupport */
function legacyLanguage(load: () => Promise<unknown>, name: string): () => Promise<LanguageSupport> {
  return () =>
    load().then((mod) => {
      const parser = (mod as unknown as LegacyModule)[name];
      return new LanguageSupport(StreamLanguage.define(parser));
    });
}

const LANG_LOADERS: Record<string, () => Promise<LanguageSupport>> = {
  javascript: () => import('@codemirror/lang-javascript').then((m) => m.javascript()),
  jsx: () => import('@codemirror/lang-javascript').then((m) => m.javascript({ jsx: true })),
  typescript: () => import('@codemirror/lang-javascript').then((m) => m.javascript({ typescript: true })),
  tsx: () => import('@codemirror/lang-javascript').then((m) => m.javascript({ typescript: true, jsx: true })),
  json: () => import('@codemirror/lang-json').then((m) => m.json()),
  // markdown 支持围栏代码块内嵌语言高亮（language-data 按需加载）
  markdown: () =>
    Promise.all([import('@codemirror/lang-markdown'), import('@codemirror/language-data')]).then(
      ([m, l]) => m.markdown({ codeLanguages: l.languages })
    ),
  python: () => import('@codemirror/lang-python').then((m) => m.python()),
  html: () => import('@codemirror/lang-html').then((m) => m.html()),
  css: () => import('@codemirror/lang-css').then((m) => m.css()),
  xml: () => import('@codemirror/lang-xml').then((m) => m.xml()),
  sql: () => import('@codemirror/lang-sql').then((m) => m.sql()),
  yaml: () => import('@codemirror/lang-yaml').then((m) => m.yaml()),
  c: legacyLanguage(() => import('@codemirror/legacy-modes/mode/clike'), 'c'),
  cpp: legacyLanguage(() => import('@codemirror/legacy-modes/mode/clike'), 'cpp'),
  csharp: legacyLanguage(() => import('@codemirror/legacy-modes/mode/clike'), 'csharp'),
  java: legacyLanguage(() => import('@codemirror/legacy-modes/mode/clike'), 'java'),
  kotlin: legacyLanguage(() => import('@codemirror/legacy-modes/mode/clike'), 'kotlin'),
  scala: legacyLanguage(() => import('@codemirror/legacy-modes/mode/clike'), 'scala'),
  dart: legacyLanguage(() => import('@codemirror/legacy-modes/mode/clike'), 'dart'),
  go: legacyLanguage(() => import('@codemirror/legacy-modes/mode/go'), 'go'),
  rust: legacyLanguage(() => import('@codemirror/legacy-modes/mode/rust'), 'rust'),
  swift: legacyLanguage(() => import('@codemirror/legacy-modes/mode/swift'), 'swift'),
  ruby: legacyLanguage(() => import('@codemirror/legacy-modes/mode/ruby'), 'ruby'),
  shell: legacyLanguage(() => import('@codemirror/legacy-modes/mode/shell'), 'shell'),
  lua: legacyLanguage(() => import('@codemirror/legacy-modes/mode/lua'), 'lua'),
  powershell: legacyLanguage(() => import('@codemirror/legacy-modes/mode/powershell'), 'powerShell'),
  dockerfile: legacyLanguage(() => import('@codemirror/legacy-modes/mode/dockerfile'), 'dockerFile'),
  toml: legacyLanguage(() => import('@codemirror/legacy-modes/mode/toml'), 'toml'),
  r: legacyLanguage(() => import('@codemirror/legacy-modes/mode/r'), 'r'),
  perl: legacyLanguage(() => import('@codemirror/legacy-modes/mode/perl'), 'perl'),
};

/** 依据文件路径推断语言包 key（无扩展名/未知类型返回 null，按纯文本处理） */
export function langKeyForPath(p: string): string | null {
  const slash = Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\'));
  const name = p.slice(slash + 1).toLowerCase();
  if (name === 'dockerfile' || name === 'containerfile' || name.startsWith('dockerfile.')) return 'dockerfile';
  const dot = p.lastIndexOf('.');
  if (dot === -1 || dot <= slash) return null;
  return EXT_LANG[p.slice(dot + 1).toLowerCase()] ?? null;
}

function themeExtension(id: EditorThemeId): Extension {
  return [asExtension(THEME_RAW[id]), EditorView.darkTheme.of(DARK_THEMES.has(id))];
}

function fontExtension(fontSize: number, fontFamily?: string): Extension {
  /* 选中的字体栈来自白名单（≤64 字符，含 'monospace' 等值），不改动其存储值；
     仅在渲染时补中文回落，保证中文注释/字符串有字形且跨平台一致。 */
  const stack = withCjkFallback(fontFamily || DEFAULT_FONT);
  return EditorView.theme({
    '&': { fontSize: `${fontSize}px`, height: '100%' },
    // 社区主题给 .cm-scroller 写了更高特异性的字体规则，这里多带一级确保所选字体生效
    '&.cm-editor .cm-scroller.cm-scroller': { fontFamily: stack, lineHeight: '1.55' },
    '&.cm-editor .cm-gutters.cm-gutters': { fontFamily: stack },
  });
}

function readOnlyExtension(ro: boolean): Extension {
  return [EditorState.readOnly.of(ro), EditorView.editable.of(!ro)];
}

/* 查找条高亮：CM 原生搜索高亮只在自带面板打开时绘制，
   本编辑器用自绘查找条，故按查询串在可见区间直接画装饰。 */
const findMark = Decoration.mark({ class: 'cm-pt-find' });

function findHighlight(query: string): Extension {
  if (!query) return [];
  const q = new SearchQuery({ search: query });
  if (!q.valid) return [];
  return ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      constructor(view: EditorView) { this.decorations = this.build(view); }
      update(u: ViewUpdate) {
        if (u.docChanged || u.selectionSet || u.viewportChanged) this.decorations = this.build(u.view);
      }
      build(view: EditorView): DecorationSet {
        const cursor = q.getCursor(view.state);
        const found: Array<{ from: number; to: number }> = [];
        for (let m = cursor.next(); !m.done; m = cursor.next()) {
          const lastTo = found.length ? found[found.length - 1].to : 0;
          if (m.value.from >= lastTo) found.push(m.value);
        }
        const builder = new RangeSetBuilder<Decoration>();
        for (const r of found) builder.add(r.from, r.to, findMark);
        return builder.finish();
      }
    },
    { decorations: (v) => v.decorations }
  );
}

export interface CodeEditorProps {
  /** 文件路径：决定语言高亮 */
  path?: string;
  /** 工具栏手动选择的语言 key；空值 = 按 path 推断（保持原有行为） */
  language?: string | null;
  value: string;
  onChange?: (value: string) => void;
  theme?: EditorThemeId;
  fontSize?: number;
  fontFamily?: string;
  readOnly?: boolean;
  /** 自动换行：长行折行适应宽度，不出现横向滚动条 */
  wordWrap?: boolean;
  /** 工具栏查找条的查询串，用于绘制匹配高亮 */
  findQuery?: string;
  className?: string;
  /** 暴露 EditorView（父组件实现撤销/重做按钮） */
  onReady?: (view: EditorView) => void;
  /** 光标/文档统计（状态栏） */
  onStats?: (stats: { line: number; col: number; size: number }) => void;
}

export function CodeEditor({
  path,
  language,
  value,
  onChange,
  theme = 'dracula',
  fontSize = 14,
  fontFamily,
  readOnly = false,
  wordWrap = false,
  findQuery = '',
  className,
  onReady,
  onStats,
}: CodeEditorProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const themeCpt = useRef(new Compartment());
  const fontCpt = useRef(new Compartment());
  const roCpt = useRef(new Compartment());
  const langCpt = useRef(new Compartment());
  const wrapCpt = useRef(new Compartment());
  const findCpt = useRef(new Compartment());
  const cbs = useRef({ onChange, onStats, onReady });
  cbs.current = { onChange, onStats, onReady };

  // 挂载：创建 EditorView（仅一次）
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const view = new EditorView({
      state: EditorState.create({
        doc: value,
        extensions: [
          lineNumbers(),
          highlightActiveLineGutter(),
          highlightSpecialChars(),
          history(),
          foldGutter(),
          drawSelection(),
          dropCursor(),
          EditorState.allowMultipleSelections.of(true),
          indentOnInput(),
          indentUnit.of('  '),
          syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
          bracketMatching(),
          closeBrackets(),
          autocompletion(),
          rectangularSelection(),
          crosshairCursor(),
          highlightActiveLine(),
          highlightSelectionMatches(),
          search({ top: true }),
          keymap.of([
            ...closeBracketsKeymap,
            ...defaultKeymap,
            ...searchKeymap,
            ...historyKeymap,
            ...foldKeymap,
            ...completionKeymap,
            indentWithTab,
          ]),
          themeCpt.current.of(themeExtension(theme)),
          fontCpt.current.of(fontExtension(fontSize, fontFamily)),
          roCpt.current.of(readOnlyExtension(readOnly)),
          wrapCpt.current.of(wordWrap ? EditorView.lineWrapping : []),
          findCpt.current.of(findHighlight(findQuery)),
          langCpt.current.of([]),
          EditorView.updateListener.of((u) => {
            if (u.docChanged) cbs.current.onChange?.(u.state.doc.toString());
            if (u.docChanged || u.selectionSet) {
              const sel = u.state.selection.main;
              const line = u.state.doc.lineAt(sel.head);
              cbs.current.onStats?.({
                line: line.number,
                col: sel.head - line.from + 1,
                size: u.state.doc.length,
              });
            }
          }),
        ],
      }),
      parent: host,
    });
    viewRef.current = view;
    cbs.current.onReady?.(view);
    // 初次挂载也要报一次统计：否则刚打开文件直到第一次点击/输入前状态栏都是 0 字节
    cbs.current.onStats?.({ line: 1, col: 1, size: view.state.doc.length });
    return () => {
      view.destroy();
      viewRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 外部 value 同步（输入触发的回写值与文档一致时跳过，避免光标跳动）。
  // 必须排除在撤销栈之外：整篇 dispatch 若入栈，「打开文件后按一次 Ctrl+Z」会把文档还原成
  // 挂载时的空串（空态先以 '' 建 doc），既造成假脏标记又会让自动草稿把空文件写盘。
  // 跨文档切换由父组件传 key 重建 EditorState 兜底（否则撤销会跨文档串味）。
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const cur = view.state.doc.toString();
    if (cur !== value) {
      view.dispatch({
        changes: { from: 0, to: cur.length, insert: value },
        annotations: Transaction.addToHistory.of(false),
      });
    }
  }, [value]);

  useEffect(() => {
    viewRef.current?.dispatch({ effects: themeCpt.current.reconfigure(themeExtension(theme)) });
  }, [theme]);

  useEffect(() => {
    viewRef.current?.dispatch({
      effects: fontCpt.current.reconfigure(fontExtension(fontSize, fontFamily)),
    });
  }, [fontSize, fontFamily]);

  useEffect(() => {
    viewRef.current?.dispatch({ effects: roCpt.current.reconfigure(readOnlyExtension(readOnly)) });
  }, [readOnly]);

  // 自动换行开关动态切换
  useEffect(() => {
    viewRef.current?.dispatch({
      effects: wrapCpt.current.reconfigure(wordWrap ? EditorView.lineWrapping : []),
    });
  }, [wordWrap]);

  useEffect(() => {
    viewRef.current?.dispatch({ effects: findCpt.current.reconfigure(findHighlight(findQuery)) });
  }, [findQuery]);

  // 语言包按 path 动态加载（并发竞态防护：仅应用最后一次请求结果）
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const key = language ?? (path ? langKeyForPath(path) : null);
    const loader = key ? LANG_LOADERS[key] : undefined;
    if (!loader) {
      view.dispatch({ effects: langCpt.current.reconfigure([]) });
      return;
    }
    let cancelled = false;
    loader()
      .then((support) => {
        if (!cancelled) view.dispatch({ effects: langCpt.current.reconfigure(support) });
      })
      .catch(() => {
        // 语言包加载失败：退回纯文本，不阻塞编辑
      });
    return () => {
      cancelled = true;
    };
  }, [path, language]);

  return <div ref={hostRef} className={className ? `wd-code-editor ${className}` : 'wd-code-editor'} />;
}
