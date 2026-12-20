/* CodeMirror 命令 / 搜索操作的按需入口。
 * 编辑器外壳（apps/editor/index.tsx）需要撤销/重做/查找/替换，但不应因此把整套
 * CodeMirror 核心（state/view/commands/search）静态拉进桌面首屏入口 chunk。
 * 这里用类型导入 + 动态 import 缓存：首次用户操作才下载，之后复用同一 Promise。
 * 与 CodeEditor.tsx 共享同一批 CodeMirror 模块，Vite 会合并到同一个懒加载 chunk。 */
import type { EditorView } from '@codemirror/view';

let commandsPromise: Promise<typeof import('@codemirror/commands')> | null = null;
let searchPromise: Promise<typeof import('@codemirror/search')> | null = null;

function commands(): Promise<typeof import('@codemirror/commands')> {
  return (commandsPromise ??= import('@codemirror/commands'));
}
function search(): Promise<typeof import('@codemirror/search')> {
  return (searchPromise ??= import('@codemirror/search'));
}

/** 撤销 / 重做 */
export async function undoAt(view: EditorView): Promise<void> {
  (await commands()).undo(view);
}
export async function redoAt(view: EditorView): Promise<void> {
  (await commands()).redo(view);
}

/** 同步查找查询串（高亮与查找/替换共用），供查询变化 / 换文档时调用 */
export async function setQuery(view: EditorView, term: string, replace: string): Promise<void> {
  const m = await search();
  view.dispatch({ effects: m.setSearchQuery.of(new m.SearchQuery({ search: term, replace })) });
}

/** 跳到下一处匹配 */
export async function findNext(view: EditorView, term: string, replace: string): Promise<void> {
  const m = await search();
  view.dispatch({ effects: m.setSearchQuery.of(new m.SearchQuery({ search: term, replace })) });
  view.focus();
  m.findNext(view);
}

/** 替换当前选区/下一处并跳到再下一处；选区已是匹配项时直接替换（避免跳过第一处） */
export async function replaceNext(view: EditorView, term: string, replace: string): Promise<void> {
  const m = await search();
  const query = new m.SearchQuery({ search: term, replace });
  if (!query.valid) return;
  view.dispatch({ effects: m.setSearchQuery.of(query) });
  view.focus();
  const sel = view.state.selection.main;
  let selectedIsMatch = false;
  if (sel.from !== sel.to) {
    const c = query.getCursor(view.state, sel.from, sel.to).next();
    selectedIsMatch = !c.done && c.value.from === sel.from && c.value.to === sel.to;
  }
  if (!selectedIsMatch && !m.findNext(view)) return;
  m.replaceNext(view);
}

/** 全部替换 */
export async function replaceAll(view: EditorView, term: string, replace: string): Promise<void> {
  const m = await search();
  view.dispatch({ effects: m.setSearchQuery.of(new m.SearchQuery({ search: term, replace })) });
  m.replaceAll(view);
  view.focus();
}
