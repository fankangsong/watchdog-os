import { useCallback, useMemo, useState } from 'react';
import {
  ClassicyAlert,
  ClassicyButton,
  ClassicyForm,
  ClassicyFormButtonRow,
  ClassicyInput,
  ClassicyListBox,
  ClassicyPopUpMenu,
  ClassicyTextEditor,
  ClassicyWindow,
  useClassicyFitsScrollBars,
} from '@classicy/classicy';
import editorIcon from '../assets/icons/editor.svg?no-inline';

type Doc = { name: string; text: string };
type FontSize = 'small' | 'medium' | 'large';

const APP_ID = 'uidev-editor.app';
const DOCS_KEY = 'uidev-editor-docs';

const FONT_SIZES = [
  { value: 'small', label: 'Small' },
  { value: 'medium', label: 'Medium' },
  { value: 'large', label: 'Large' },
];

const SAMPLES: Doc[] = [
  {
    name: 'Welcome.txt',
    text: `Welcome to Text Editor

This document window is built from Classicy components. The writing surface
is ClassicyTextEditor: a real textarea with the active appearance package's
scroll bars, focus ring and night colours.

Try it:
  - Type a few lines, then Save As…
  - Open… a sample document from the list
  - Find… a word and jump to the next match

Documents are kept in this browser's local storage; the guide never calls the
server.`,
  },
  {
    name: 'Notes.txt',
    text: `Notes — Platinum checklist

- Toolbar buttons change only while pressed; there is no hover state.
- The status line uses the small system font and keeps its own 1px rule.
- Check the seams at 1, 1.25, 1.5 and 2x.
- Keyboard focus draws a 2px ring; clicking does not leave one behind.`,
  },
];

/** 指南页不接后端：示例文档存在 localStorage，隐私模式下静默退化为内存态。 */
function readDocs(): Doc[] {
  try {
    const raw = localStorage.getItem(DOCS_KEY);
    if (!raw) return SAMPLES;
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return SAMPLES;
    const docs = parsed.filter(
      (d): d is Doc =>
        Boolean(d) && typeof d.name === 'string' && typeof d.text === 'string'
    );
    return docs.length > 0 ? docs : SAMPLES;
  } catch {
    return SAMPLES;
  }
}

/** 文本编辑器标本：工具栏 / 文本域 / 状态栏三段，另附打开、另存为与未保存确认。 */
export function TextEditorExample() {
  const [docs, setDocs] = useState<Doc[]>(readDocs);
  const [name, setName] = useState(() => docs[0]?.name ?? 'Untitled');
  const [text, setText] = useState(() => docs[0]?.text ?? '');
  // prefill 只在换文档时变化：ClassicyTextEditor 会在该 prop 变化时重置正文，
  // 逐字输入只更新 text，避免每次按键都把 caret 拉回开头。
  const [prefill, setPrefill] = useState(() => docs[0]?.text ?? '');
  const [baseline, setBaseline] = useState(() => docs[0]?.text ?? '');
  const [caret, setCaret] = useState(0);
  const [fontSize, setFontSize] = useState<FontSize>('medium');
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState('');
  const [findMessage, setFindMessage] = useState('');
  const [openDialog, setOpenDialog] = useState(false);
  const [selectedDoc, setSelectedDoc] = useState<string | null>(() => docs[0]?.name ?? null);
  const [saveDialog, setSaveDialog] = useState(false);
  const [saveName, setSaveName] = useState('');
  const [pendingAction, setPendingAction] = useState<'new' | 'open' | null>(null);
  const [notice, setNotice] = useState('');

  const fitsBars = useClassicyFitsScrollBars();
  const dirty = text !== baseline;

  const stats = useMemo(() => {
    const before = text.slice(0, caret);
    const line = before.split('\n').length;
    const col = before.length - before.lastIndexOf('\n');
    const trimmed = text.trim();
    return {
      line,
      col,
      words: trimmed ? trimmed.split(/\s+/).length : 0,
      chars: text.length,
    };
  }, [caret, text]);

  const persist = useCallback((next: Doc[]) => {
    setDocs(next);
    try {
      localStorage.setItem(DOCS_KEY, JSON.stringify(next));
    } catch {
      // 隐私模式 / 配额耗尽：本次会话仍可用内存态
    }
  }, []);

  const loadDoc = useCallback((doc: Doc) => {
    setName(doc.name);
    setText(doc.text);
    setPrefill(doc.text);
    setBaseline(doc.text);
    setCaret(0);
    setFindOpen(false);
    setFindQuery('');
    setFindMessage('');
    setNotice('');
  }, []);

  const createNew = useCallback(() => {
    setName('Untitled');
    setText('');
    setPrefill('');
    setBaseline('');
    setCaret(0);
    setFindOpen(false);
    setFindQuery('');
    setFindMessage('');
    setNotice('');
  }, []);

  const requestNew = useCallback(() => {
    if (dirty) setPendingAction('new');
    else createNew();
  }, [createNew, dirty]);

  const requestOpen = useCallback(() => {
    if (dirty) {
      setPendingAction('open');
      return;
    }
    setSelectedDoc(docs[0]?.name ?? null);
    setOpenDialog(true);
  }, [dirty, docs]);

  const openSelected = useCallback(() => {
    const doc = docs.find((d) => d.name === selectedDoc);
    if (!doc) return;
    loadDoc(doc);
    setOpenDialog(false);
  }, [docs, loadDoc, selectedDoc]);

  const saveDoc = useCallback(
    (rawName: string) => {
      const trimmed = rawName.trim();
      if (!trimmed) return;
      const index = docs.findIndex((d) => d.name === trimmed);
      const next = index >= 0
        ? docs.map((d, i) => (i === index ? { name: trimmed, text } : d))
        : [{ name: trimmed, text }, ...docs];
      persist(next);
      setName(trimmed);
      setBaseline(text);
      setSaveDialog(false);
      setNotice(`Saved ${trimmed}`);
    },
    [docs, persist, text]
  );

  const openSaveDialog = useCallback(() => {
    setSaveName(name);
    setSaveDialog(true);
  }, [name]);

  const findNext = useCallback(() => {
    const needle = findQuery.toLowerCase();
    if (!needle) {
      setFindMessage('Enter search text');
      return;
    }
    const hay = text.toLowerCase();
    const at = hay.indexOf(needle, caret + 1) >= 0
      ? hay.indexOf(needle, caret + 1)
      : hay.indexOf(needle);
    if (at < 0) {
      setFindMessage('No match');
      return;
    }
    const field = document.getElementById('guide-editor-text') as HTMLTextAreaElement | null;
    field?.focus();
    field?.setSelectionRange(at, at + needle.length);
    setCaret(at);
    setFindMessage('');
  }, [caret, findQuery, text]);

  const settlePending = useCallback(
    (discard: boolean) => {
      const action = pendingAction;
      setPendingAction(null);
      if (!discard || !action) return;
      if (action === 'new') {
        createNew();
        return;
      }
      setSelectedDoc(docs[0]?.name ?? null);
      setOpenDialog(true);
    },
    [createNew, docs, pendingAction]
  );

  return (
    <section className="pt-guide-page pt-guide-page-editor">
      <header className="pt-guide-head">
        <h1>Text Editor</h1>
        <p>Classicy 文本编辑器：工具栏、文档区、状态栏，以及打开 / 另存为 / 查找。</p>
      </header>

      <div className="pt-guide-editor">
        <div className="pt-guide-editor-toolbar" role="toolbar" aria-label="Text Editor">
          <ClassicyButton id="guide-editor-new" buttonSize="small" onClickFunc={requestNew}>
            New
          </ClassicyButton>
          <ClassicyButton id="guide-editor-open" buttonSize="small" onClickFunc={requestOpen}>
            Open…
          </ClassicyButton>
          <ClassicyButton id="guide-editor-save" buttonSize="small" onClickFunc={openSaveDialog}>
            Save As…
          </ClassicyButton>
          <span className="pt-guide-editor-sep" aria-hidden="true" />
          <ClassicyButton
            id="guide-editor-find"
            buttonSize="small"
            depressed={findOpen}
            onClickFunc={() => {
              setFindOpen((open) => !open);
              setFindMessage('');
            }}
          >
            Find…
          </ClassicyButton>
          <span className="pt-guide-spacer" />
          <div className="pt-guide-editor-size">
            <ClassicyPopUpMenu
              id="guide-editor-size"
              label="Size"
              labelPosition="left"
              labelSize="small"
              size="small"
              options={FONT_SIZES}
              selected={fontSize}
              onChangeFunc={(event) => setFontSize(event.target.value as FontSize)}
            />
          </div>
        </div>

        {findOpen && (
          <div className="pt-guide-editor-find">
            <ClassicyInput
              id="guide-editor-find-text"
              labelTitle="Find"
              labelPosition="left"
              labelSize="small"
              placeholder="Search in document"
              prefillValue={findQuery}
              analyticsPrivate
              onChangeFunc={(event) => {
                setFindQuery(event.target.value);
                setFindMessage('');
              }}
              onEnterFunc={findNext}
            />
            <ClassicyButton id="guide-editor-find-next" buttonSize="small" onClickFunc={findNext}>
              Find Next
            </ClassicyButton>
            <ClassicyButton
              id="guide-editor-find-close"
              buttonSize="small"
              onClickFunc={() => {
                setFindOpen(false);
                setFindQuery('');
                setFindMessage('');
              }}
            >
              Close
            </ClassicyButton>
            <span className="pt-guide-editor-find-count">
              {findMessage || (findQuery ? 'Enter Find Next' : 'No search')}
            </span>
          </div>
        )}

        <div className="pt-guide-editor-surface">
          <ClassicyTextEditor
            id="guide-editor-text"
            prefillValue={prefill}
            fontSize={fontSize}
            fitsScrollBars={fitsBars}
            onChangeFunc={(event) => {
              setText(event.target.value);
              setNotice('');
            }}
            onCaretSettled={setCaret}
            className="pt-guide-editor-input"
          />
        </div>

        <div className="pt-guide-editor-status">
          {dirty && (
            <span className="pt-guide-editor-dot" title="Unsaved changes" aria-label="Unsaved changes" />
          )}
          <span className="pt-guide-editor-pos">Ln {stats.line}, Col {stats.col}</span>
          <span className="pt-guide-editor-muted pt-guide-editor-optional">
            {stats.words} words · {stats.chars} chars
          </span>
          <span className="pt-guide-spacer" />
          <span className="pt-guide-editor-muted" title={name}>{name}</span>
          {notice && <span className="pt-guide-editor-muted">{notice}</span>}
        </div>
      </div>

      {openDialog && (
        <ClassicyWindow
          id="uidev-editor-open"
          appId={APP_ID}
          title="Open Text File"
          icon={editorIcon}
          modal
          closable
          zoomable={false}
          collapsable={false}
          resizable={false}
          scrollable={false}
          initialSize={[420, 320]}
          initialPosition={['center', 'center']}
          onCloseFunc={() => setOpenDialog(false)}
        >
          <ClassicyForm
            layout="dialog"
            onSubmitFunc={(event) => {
              event.preventDefault();
              openSelected();
            }}
          >
            <ClassicyListBox
              id="guide-editor-docs"
              label="Documents"
              options={docs.map((doc) => ({ value: doc.name, label: doc.name }))}
              selected={selectedDoc ? [selectedDoc] : []}
              onChangeFunc={(values) => setSelectedDoc(values[0] ?? null)}
              onActivateFunc={(value) => {
                const doc = docs.find((d) => d.name === value);
                if (!doc) return;
                loadDoc(doc);
                setOpenDialog(false);
              }}
              visibleRows={6}
            />
            <ClassicyFormButtonRow>
              <ClassicyButton onClickFunc={() => setOpenDialog(false)}>Cancel</ClassicyButton>
              <ClassicyButton isDefault buttonType="submit" disabled={!selectedDoc}>
                Open
              </ClassicyButton>
            </ClassicyFormButtonRow>
          </ClassicyForm>
        </ClassicyWindow>
      )}

      {saveDialog && (
        <ClassicyWindow
          id="uidev-editor-save"
          appId={APP_ID}
          title="Save As…"
          icon={editorIcon}
          modal
          closable
          zoomable={false}
          collapsable={false}
          resizable={false}
          scrollable={false}
          initialSize={[400, 180]}
          initialPosition={['center', 'center']}
          onCloseFunc={() => setSaveDialog(false)}
        >
          <ClassicyForm
            layout="dialog"
            onSubmitFunc={(event) => {
              event.preventDefault();
              saveDoc(saveName);
            }}
          >
            <ClassicyInput
              id="guide-editor-save-name"
              labelTitle="Name"
              labelPosition="left"
              labelSize="small"
              prefillValue={saveName}
              onChangeFunc={(event) => setSaveName(event.target.value)}
            />
            <ClassicyFormButtonRow>
              <ClassicyButton onClickFunc={() => setSaveDialog(false)}>Cancel</ClassicyButton>
              <ClassicyButton isDefault buttonType="submit" disabled={!saveName.trim()}>
                Save
              </ClassicyButton>
            </ClassicyFormButtonRow>
          </ClassicyForm>
        </ClassicyWindow>
      )}

      {pendingAction && (
        <ClassicyAlert
          id="uidev-editor-unsaved"
          appId={APP_ID}
          alertType="caution"
          label="Unsaved Changes"
          message={`“${name}” has unsaved changes. Discard them and continue?`}
          defaultButtonId="uidev-editor-keep"
          buttons={[
            {
              id: 'uidev-editor-keep',
              label: 'Cancel',
              role: 'cancel',
              onClick: () => settlePending(false),
            },
            {
              id: 'uidev-editor-discard',
              label: "Don't Save",
              onClick: () => settlePending(true),
            },
          ]}
        />
      )}
    </section>
  );
}
