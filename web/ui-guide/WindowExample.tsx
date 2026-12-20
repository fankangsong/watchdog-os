import { useMemo, useState } from 'react';
import {
  ClassicyBevelButton,
  ClassicyButton,
  ClassicyButtonBar,
  ClassicyCheckbox,
  ClassicyControlGroup,
  ClassicyControlGroupFormRow,
  ClassicyInput,
  ClassicyListBox,
  ClassicyPopUpMenu,
  ClassicyScrollArea,
} from '@classicy/classicy';
import sidebarIcon from '../assets/icons/fm-sidebar.svg?no-inline';
import bottomIcon from '../assets/icons/fm-viewlist.svg?no-inline';
import inspectorIcon from '../assets/icons/fm-actual.svg?no-inline';
import noteIcon from '../assets/icons/fm-fav.svg?no-inline';

const VIEW_OPTIONS = [
  { value: 'list', label: 'List' },
  { value: 'cards', label: 'Cards' },
];

const SORT_OPTIONS = [
  { value: 'name', label: 'Newest First' },
  { value: 'notebook', label: 'Notebook' },
];

const NOTEBOOK_OPTIONS = [
  { value: 'started', label: 'Getting Started' },
  { value: 'reference', label: 'Reference' },
  { value: 'tips', label: 'Tips' },
];

const BOTTOM_TABS = [
  { value: 'notes', label: 'Notes' },
  { value: 'activity', label: 'Activity' },
  { value: 'console', label: 'Console' },
];

const NOTES = [
  { value: 'welcome', label: 'Tide tables for the north cove', notebook: 'Field Journal', tag: 'Field', date: 'Dec 18' },
  { value: 'layout', label: 'Window layout — four zones', notebook: 'Reference', tag: 'Ref', date: 'Dec 18' },
  { value: 'controls', label: 'Control list for the week', notebook: 'Field Journal', tag: 'Task', date: 'Dec 17' },
  { value: 'shortcuts', label: 'Keyboard shortcuts', notebook: 'Tips', tag: 'Idea', date: 'Dec 16' },
];

/** 左侧边栏选项：分组标题用 disabled 行（不可选，仅作标题），其余为过滤项。 */
const LIBRARY_OPTIONS = [
  { value: 'all', label: 'All Notes' },
  { value: 'starred', label: 'Starred' },
  { value: 'h-notebooks', label: 'NOTEBOOKS', disabled: true },
  { value: 'Field Journal', label: 'Field Journal', depth: 1 },
  { value: 'Reference', label: 'Reference', depth: 1 },
  { value: 'Tips', label: 'Tips', depth: 1 },
  { value: 'h-tags', label: 'TAGS', disabled: true },
  { value: 'Field', label: 'Field', depth: 1 },
  { value: 'Ref', label: 'Ref', depth: 1 },
  { value: 'Task', label: 'Task', depth: 1 },
  { value: 'Idea', label: 'Idea', depth: 1 },
];

const STARRED: Record<string, boolean> = { welcome: true, layout: false, controls: true, shortcuts: false };

/** 四区布局并补上 devtools 式底部面板：
 * 工具栏（左操作区 / 右面板开关）→ 左侧 Library / 中间主区 / 右侧 Inspector
 * → 底部带切换按钮的面板 → 状态栏。 */
export function WindowExample() {
  const [view, setView] = useState('list');
  const [sort, setSort] = useState('name');
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<string[]>(['all']);
  const [showSidebar, setShowSidebar] = useState(true);
  const [showInspector, setShowInspector] = useState(true);
  const [showBottom, setShowBottom] = useState(true);
  const [bottomTab, setBottomTab] = useState('notes');
  const [selected, setSelected] = useState<string[]>(['welcome']);

  const visibleNotes = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const active = filter[0] ?? 'all';
    return NOTES.filter((note) => {
      const byFilter =
        active === 'all' ||
        (active === 'starred' && STARRED[note.value]) ||
        note.notebook === active ||
        note.tag === active;
      return byFilter && (!needle || note.label.toLowerCase().includes(needle));
    }).sort((a, b) =>
      sort === 'notebook'
        ? a.notebook.localeCompare(b.notebook) || a.label.localeCompare(b.label)
        : b.date.localeCompare(a.date)
    );
  }, [filter, query, sort]);

  const activeNote = NOTES.find((note) => note.value === selected[0]);

  return (
    <section className="pt-guide-page">
      <header className="pt-guide-head">
        <h1>Window</h1>
        <p>窗口布局示例：工具栏、边栏、主区、信息面板与底部可切换面板。</p>
      </header>

      <div className="pt-guide-window-demo">
        {/* 顶部工具栏：左操作区、右面板开关图标按钮 */}
        <header className="pt-guide-wl-toolbar">
          <div className="pt-guide-wl-toolbar-actions">
            <ClassicyButton id="guide-wl-new" buttonSize="small">New Note</ClassicyButton>
            <ClassicyButtonBar
              label="视图"
              options={VIEW_OPTIONS}
              value={view}
              onChangeFunc={setView}
            />
            <ClassicyPopUpMenu
              id="guide-wl-sort"
              label="Sort"
              labelPosition="left"
              labelSize="small"
              size="small"
              options={SORT_OPTIONS}
              selected={sort}
              onChangeFunc={(event) => setSort(event.target.value)}
            />
            <ClassicyInput
              id="guide-wl-search"
              labelTitle="Search"
              labelPosition="left"
              labelSize="small"
              placeholder="Find notes"
              prefillValue={query}
              onChangeFunc={(event) => setQuery(event.target.value)}
            />
          </div>
          <span className="pt-guide-spacer" />
          <div className="pt-guide-wl-toolbar-toggles">
            <ClassicyBevelButton
              id="guide-wl-toggle-side"
              mode="toggle"
              icon={sidebarIcon}
              iconAlt="Toggle sidebar"
              iconSmall
              on={showSidebar}
              controlled
              onChangeFunc={setShowSidebar}
            />
            <ClassicyBevelButton
              id="guide-wl-toggle-bottom"
              mode="toggle"
              icon={bottomIcon}
              iconAlt="Toggle bottom panel"
              iconSmall
              on={showBottom}
              controlled
              onChangeFunc={setShowBottom}
            />
            <ClassicyBevelButton
              id="guide-wl-toggle-insp"
              mode="toggle"
              icon={inspectorIcon}
              iconAlt="Toggle inspector"
              iconSmall
              on={showInspector}
              controlled
              onChangeFunc={setShowInspector}
            />
          </div>
        </header>

        {/* 主体：左 Library / 中主区 / 右 Inspector */}
        <div className="pt-guide-wl-body">
          {showSidebar && (
            <aside className="pt-guide-wl-side">
              <div className="pt-guide-wl-panel-head">
                <span>Library</span>
                <span className="pt-guide-wl-count">{NOTES.length} notes</span>
              </div>
              <ClassicyScrollArea className="pt-guide-wl-scroll">
                <ClassicyListBox
                  id="guide-wl-library"
                  options={LIBRARY_OPTIONS}
                  selected={filter}
                  onChangeFunc={setFilter}
                  visibleRows={12}
                />
              </ClassicyScrollArea>
            </aside>
          )}

          <main className="pt-guide-wl-main">
            <div className="pt-guide-wl-main-head">
              <h2>{filter[0] && filter[0] !== 'all' && filter[0] !== 'starred' ? filter[0] : 'All Notes'}</h2>
              <span className="pt-guide-wl-count">{visibleNotes.length} notes</span>
            </div>
            {visibleNotes.length === 0 ? (
              <p className="pt-guide-empty">No notes match this search.</p>
            ) : view === 'list' ? (
              <ClassicyListBox
                id="guide-wl-notes"
                options={visibleNotes.map((note) => ({ value: note.value, label: note.label }))}
                selected={selected}
                onChangeFunc={setSelected}
                visibleRows={10}
              />
            ) : (
              <div className="pt-guide-wl-cards">
                {visibleNotes.map((note) => (
                  <div key={note.value} className="pt-guide-wl-card">
                    <ClassicyButton
                      id={`guide-wl-card-${note.value}`}
                      buttonSize="small"
                      depressed={selected.includes(note.value)}
                      onClickFunc={() => setSelected([note.value])}
                    >
                      {note.label}
                    </ClassicyButton>
                    <span className="pt-guide-wl-card-note">{note.notebook} · {note.date}</span>
                  </div>
                ))}
              </div>
            )}
          </main>

          {showInspector && (
            <aside className="pt-guide-wl-insp">
              <div className="pt-guide-wl-panel-head">
                <span>Inspector</span>
              </div>
              <ClassicyScrollArea className="pt-guide-wl-scroll">
                <div className="pt-guide-wl-insp-title">
                  <img src={noteIcon} alt="" className="pt-guide-wl-insp-icon" />
                  <span>{activeNote?.label ?? 'No selection'}</span>
                  <span className="pt-guide-wl-count">{activeNote?.notebook} · {activeNote?.date}</span>
                </div>
                <ClassicyControlGroup label="Note" layout="form" variant="secondary">
                  <ClassicyInput
                    id="guide-wl-insp-title"
                    labelTitle="Title"
                    labelPosition="left"
                    labelSize="small"
                    prefillValue={activeNote?.label ?? ''}
                  />
                  <ClassicyPopUpMenu
                    id="guide-wl-insp-notebook"
                    label="Notebook"
                    labelPosition="left"
                    labelSize="small"
                    size="small"
                    options={NOTEBOOK_OPTIONS}
                    selected={activeNote?.notebook === 'Field Journal' ? 'started' : activeNote?.notebook === 'Reference' ? 'reference' : 'tips'}
                  />
                  <ClassicyPopUpMenu
                    id="guide-wl-insp-tag"
                    label="Tag"
                    labelPosition="left"
                    labelSize="small"
                    size="small"
                    options={[
                      { value: 'Field', label: 'Field' },
                      { value: 'Ref', label: 'Ref' },
                      { value: 'Task', label: 'Task' },
                      { value: 'Idea', label: 'Idea' },
                    ]}
                    selected={activeNote?.tag ?? 'Field'}
                  />
                  <ClassicyControlGroupFormRow>
                    <ClassicyCheckbox
                      id="guide-wl-insp-starred"
                      label="Starred"
                      labelSize="small"
                      checked={Boolean(activeNote && STARRED[activeNote.value])}
                    />
                  </ClassicyControlGroupFormRow>
                </ClassicyControlGroup>
                <ClassicyControlGroup label="Details" layout="form" variant="secondary">
                  <div className="pt-guide-kv pt-guide-wl-details">
                    <div className="pt-guide-kv-row"><span>Created</span><span>Dec 18, 9:14 AM</span></div>
                    <div className="pt-guide-kv-row"><span>Modified</span><span>Dec 18, 4:32 PM</span></div>
                    <div className="pt-guide-kv-row"><span>Words</span><span>184</span></div>
                    <div className="pt-guide-kv-row"><span>Note ID</span><span>fn-01</span></div>
                  </div>
                </ClassicyControlGroup>
              </ClassicyScrollArea>
            </aside>
          )}
        </div>

        {/* 底部面板：devtools 式，按钮切换内容 */}
        {showBottom && (
          <section className="pt-guide-wl-bottom">
            <div className="pt-guide-wl-bottom-bar">
              <ClassicyButtonBar
                label="底部面板"
                options={BOTTOM_TABS}
                value={bottomTab}
                onChangeFunc={setBottomTab}
              />
              <span className="pt-guide-spacer" />
              <span className="pt-guide-wl-count">{activeNote ? activeNote.label : 'No selection'}</span>
            </div>
            <ClassicyScrollArea className="pt-guide-wl-bottom-content">
              {bottomTab === 'notes' && (
                <div className="pt-guide-kv">
                  <div className="pt-guide-kv-row"><span>Title</span><span>{activeNote?.label ?? '—'}</span></div>
                  <div className="pt-guide-kv-row"><span>Notebook</span><span>{activeNote?.notebook ?? '—'}</span></div>
                  <div className="pt-guide-kv-row"><span>Tag</span><span>{activeNote?.tag ?? '—'}</span></div>
                </div>
              )}
              {bottomTab === 'activity' && (
                <div className="pt-guide-kv">
                  <div className="pt-guide-kv-row"><span>Selected</span><span>{activeNote?.label ?? '—'}</span></div>
                  <div className="pt-guide-kv-row"><span>Visible</span><span>{visibleNotes.length} notes</span></div>
                  <div className="pt-guide-kv-row"><span>View</span><span>{view === 'list' ? 'List' : 'Cards'}</span></div>
                </div>
              )}
              {bottomTab === 'console' && (
                <div className="pt-guide-kv">
                  <div className="pt-guide-kv-row"><span>Info</span><span>Window layout example ready.</span></div>
                  <div className="pt-guide-kv-row"><span>Info</span><span>Panel toggles use ClassicyBevelButton.</span></div>
                </div>
              )}
            </ClassicyScrollArea>
          </section>
        )}

        <footer className="pt-guide-wl-statusbar">
          <span>Selected: {activeNote?.label ?? 'none'}</span>
          <span className="pt-guide-spacer" />
          <span>{selected.length} selected</span>
          <span>{visibleNotes.length} notes</span>
        </footer>
      </div>
    </section>
  );
}
