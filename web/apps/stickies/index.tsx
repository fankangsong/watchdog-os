import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import './styles.css';
import './commands';
import {
  ClassicyAlert,
  ClassicyApp,
  dispatch,
  useAppManager,
  useClassicyAboutMenu,
  useClassicyEditMenu,
  type ClassicyMenuItem,
} from '@classicy/classicy';
import { Unauthorized } from '../../api';
import {
  createNote,
  deleteNote,
  fetchNotes,
  updateNote,
  type NotePatchPayload,
} from './api';
import {
  APP_ID,
  APP_NAME,
  DEFAULT_NOTE_SIZE,
  ICON,
  MAIN_WIN_ID,
  SAVE_DEBOUNCE_MS,
  nextNotePosition,
  noteSummary,
  type Note,
} from './lib';
import { ManagerWindow, type ManagerNotice } from './components/ManagerWindow';
import { PinnedNoteWindow } from './components/PinnedNoteWindow';

function sortByUpdated(notes: Note[]): Note[] {
  return [...notes].sort((a, b) => b.updatedAt - a.updatedAt || b.createdAt - a.createdAt);
}

export function StickiesApp({ onLogout }: { onLogout?: () => void }) {
  const [notes, setNotes] = useState<Note[]>([]);
  const notesRef = useRef<Note[]>([]);
  notesRef.current = notes;

  const [loaded, setLoaded] = useState(false);
  const [managerOpen, setManagerOpen] = useState(false);
  const [quitSession, setQuitSession] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<Note | null>(null);
  const [notice, setNotice] = useState<ManagerNotice>({ text: 'Ready', tone: 'muted' });

  const internalOpenCountRef = useRef(0);
  const hostOpen = useAppManager((s) => Boolean(s.System.Manager.Applications.apps[APP_ID]?.open));
  // 选择器必须返回原始值（不可每次新建对象），否则触发 zustand getSnapshot 无限重渲染
  const openManagerCount = useAppManager(
    (s) => (s.System.Manager.Applications.apps[APP_ID]?.data?.openManagerCount as number | undefined) ?? 0
  );
  const newPinnedCount = useAppManager(
    (s) => (s.System.Manager.Applications.apps[APP_ID]?.data?.newPinnedCount as number | undefined) ?? 0
  );

  const dirtyRef = useRef<Map<string, { content: string }>>(new Map());
  const timersRef = useRef<Map<string, number>>(new Map());
  const patchQueuesRef = useRef<Map<string, Promise<void>>>(new Map());

  const { aboutMenuItem, aboutWindow } = useClassicyAboutMenu(APP_ID, APP_NAME, ICON);
  const editMenu = useClassicyEditMenu(APP_ID);

  const handleAuthError = useCallback(
    (e: unknown) => {
      if (e instanceof Unauthorized) {
        onLogout?.();
        return true;
      }
      return false;
    },
    [onLogout]
  );

  const persistPatch = useCallback(
    async (id: string, patch: NotePatchPayload): Promise<void> => {
      const prevTask = patchQueuesRef.current.get(id) ?? Promise.resolve();
      const nextTask = prevTask
        .then(async () => {
          const { note: saved } = await updateNote(id, patch);
          setNotes((prev) =>
            prev.map((n) => {
              if (n.id !== id) return n;
              const next = { ...n };
              if ('pinned' in patch) next.pinned = saved.pinned;
              if ('alwaysOnTop' in patch) next.alwaysOnTop = saved.alwaysOnTop;
              if ('color' in patch) next.color = saved.color;
              if ('position' in patch) next.position = saved.position;
              if ('size' in patch) next.size = saved.size;
              if (!dirtyRef.current.has(id)) {
                next.content = saved.content;
                next.updatedAt = saved.updatedAt;
              }
              return next;
            })
          );
        })
        .catch((e: unknown) => {
          if (handleAuthError(e)) return;
          setNotice({ text: `Save failed: ${(e as Error).message}`, tone: 'bad' });
        })
        .finally(() => {
          if (patchQueuesRef.current.get(id) === nextTask) {
            patchQueuesRef.current.delete(id);
          }
        });
      patchQueuesRef.current.set(id, nextTask);
      return nextTask;
    },
    [handleAuthError]
  );

  const sendContentPatch = useCallback(
    (id: string, content: string) => {
      void (async () => {
        try {
          const { note: saved } = await updateNote(id, { content });
          setNotes((prev) =>
            prev.map((n) => {
              if (n.id !== id) return n;
              const pending = dirtyRef.current.get(id);
              if (pending && pending.content !== content) return n;
              return { ...n, content: saved.content, updatedAt: saved.updatedAt };
            })
          );
          setNotice((cur) => (cur.tone === 'bad' ? cur : { text: 'Saved', tone: 'muted' }));
        } catch (e) {
          if (handleAuthError(e)) return;
          setNotice({ text: `Save failed: ${(e as Error).message}`, tone: 'bad' });
        }
      })();
    },
    [handleAuthError]
  );

  const flushNote = useCallback(
    (id: string) => {
      const timer = timersRef.current.get(id);
      if (timer !== undefined) {
        window.clearTimeout(timer);
        timersRef.current.delete(id);
      }
      const dirty = dirtyRef.current.get(id);
      if (!dirty) return;
      dirtyRef.current.delete(id);
      sendContentPatch(id, dirty.content);
    },
    [sendContentPatch]
  );

  const handleContentInput = useCallback(
    (id: string, content: string) => {
      setNotes((prev) => prev.map((n) => (n.id === id ? { ...n, content } : n)));
      dirtyRef.current.set(id, { content });
      const oldTimer = timersRef.current.get(id);
      if (oldTimer !== undefined) window.clearTimeout(oldTimer);
      timersRef.current.set(
        id,
        window.setTimeout(() => {
          timersRef.current.delete(id);
          flushNote(id);
        }, SAVE_DEBOUNCE_MS)
      );
    },
    [flushNote]
  );

  const handleBlurSave = useCallback(
    (id: string) => {
      if (dirtyRef.current.has(id)) flushNote(id);
    },
    [flushNote]
  );

  const handleSavePatch = useCallback(
    (id: string, patch: Record<string, unknown>) => {
      const nextPatch = patch as NotePatchPayload;
      setNotes((prev) => prev.map((n) => (n.id === id ? { ...n, ...nextPatch } : n)));
      if (!('content' in nextPatch)) void persistPatch(id, nextPatch);
    },
    [persistPatch]
  );

  const openHostWithoutManager = useCallback(() => {
    internalOpenCountRef.current += 1;
    dispatch({ type: 'ClassicyAppOpen', app: { id: APP_ID, name: APP_NAME, icon: ICON } });
  }, []);

  const openManager = useCallback(() => {
    setQuitSession(false);
    setManagerOpen(true);
    internalOpenCountRef.current += 1;
    dispatch({ type: 'ClassicyAppOpen', app: { id: APP_ID, name: APP_NAME, icon: ICON } });
    const storeWindow = useAppManager.getState().System.Manager.Applications.apps[APP_ID]?.windows?.[MAIN_WIN_ID];
    if (storeWindow) {
      dispatch({
        type: 'ClassicyWindowOpen',
        app: { id: APP_ID },
        window: { id: MAIN_WIN_ID },
      });
      dispatch({
        type: 'ClassicyWindowFocus',
        app: { id: APP_ID },
        window: { id: MAIN_WIN_ID },
      });
    }
  }, []);

  const handleQuit = useCallback(() => {
    for (const id of [...dirtyRef.current.keys()]) flushNote(id);
    setManagerOpen(false);
    setQuitSession(true);
    dispatch({ type: 'ClassicyAppClose', app: { id: APP_ID } });
  }, [flushNote]);

  const handleCloseManager = useCallback(() => {
    for (const id of [...dirtyRef.current.keys()]) flushNote(id);
    setManagerOpen(false);
  }, [flushNote]);

  const handleNewNote = useCallback(
    async (pinned: boolean) => {
      try {
        const position = nextNotePosition(notesRef.current.filter((n) => n.pinned).length);
        const { note } = await createNote({
          pinned,
          position,
          size: DEFAULT_NOTE_SIZE,
        });
        setNotes((prev) => [note, ...prev.filter((n) => n.id !== note.id)]);
        setSelectedId(note.id);
        if (pinned) {
          setQuitSession(false);
          openHostWithoutManager();
          setNotice({ text: 'Note pinned to desktop', tone: 'muted' });
        } else {
          openManager();
          setNotice({ text: 'Note created', tone: 'muted' });
        }
      } catch (e) {
        if (handleAuthError(e)) return;
        setNotice({ text: `Could not create note: ${(e as Error).message}`, tone: 'bad' });
      }
    },
    [handleAuthError, openHostWithoutManager, openManager]
  );

  const handleTogglePin = useCallback(
    async (id: string) => {
      const target = notesRef.current.find((n) => n.id === id);
      if (!target) return;
      const nextPinned = !target.pinned;
      setNotes((prev) => prev.map((n) => (n.id === id ? { ...n, pinned: nextPinned } : n)));
      if (nextPinned) {
        setQuitSession(false);
        openHostWithoutManager();
      }
      await persistPatch(id, { pinned: nextPinned });
    },
    [openHostWithoutManager, persistPatch]
  );

  const handleClosePinned = useCallback(
    (id: string) => {
      setNotes((prev) => prev.map((n) => (n.id === id ? { ...n, pinned: false } : n)));
      void persistPatch(id, { pinned: false });
    },
    [persistPatch]
  );

  const confirmDelete = useCallback(
    async (note: Note) => {
      setPendingDelete(null);
      const timer = timersRef.current.get(note.id);
      if (timer !== undefined) window.clearTimeout(timer);
      timersRef.current.delete(note.id);
      dirtyRef.current.delete(note.id);
      setNotes((prev) => prev.filter((n) => n.id !== note.id));
      if (selectedId === note.id) setSelectedId(null);
      try {
        await deleteNote(note.id);
        setNotice({ text: 'Note deleted', tone: 'muted' });
      } catch (e) {
        if (handleAuthError(e)) return;
        setNotice({ text: `Delete failed: ${(e as Error).message}`, tone: 'bad' });
        setNotes((prev) => sortByUpdated([...prev, note]));
      }
    },
    [handleAuthError, selectedId]
  );

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const { notes: list } = await fetchNotes();
        if (cancelled) return;
        setNotes(list);
        setLoaded(true);
        if (list.some((n) => n.pinned)) {
          openHostWithoutManager();
        }
      } catch (e) {
        if (cancelled) return;
        if (handleAuthError(e)) return;
        setNotice({ text: `Load failed: ${(e as Error).message}`, tone: 'bad' });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [handleAuthError, openHostWithoutManager]);

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      for (const t of timers.values()) window.clearTimeout(t);
    };
  }, []);

  const prevHostOpenRef = useRef(hostOpen);
  useEffect(() => {
    const wasOpen = prevHostOpenRef.current;
    prevHostOpenRef.current = hostOpen;
    if (hostOpen && !wasOpen) {
      if (internalOpenCountRef.current > 0) {
        internalOpenCountRef.current -= 1;
      } else {
        setQuitSession(false);
        setManagerOpen(true);
      }
    } else if (!hostOpen && wasOpen) {
      internalOpenCountRef.current = 0;
      setManagerOpen(false);
    }
  }, [hostOpen]);

  const handleReopen = useCallback(() => {
    openManager();
  }, [openManager]);

  const handledOpenCmdRef = useRef(openManagerCount);
  useEffect(() => {
    if (openManagerCount === handledOpenCmdRef.current) return;
    handledOpenCmdRef.current = openManagerCount;
    openManager();
  }, [openManagerCount, openManager]);

  const handledNewPinnedRef = useRef(newPinnedCount);
  useEffect(() => {
    if (newPinnedCount === handledNewPinnedRef.current) return;
    handledNewPinnedRef.current = newPinnedCount;
    void handleNewNote(true);
  }, [newPinnedCount, handleNewNote]);

  const pinnedNotes = useMemo(() => notes.filter((n) => n.pinned), [notes]);

  const windowlessMenu = useMemo<ClassicyMenuItem[]>(
    () => [
      {
        id: 'stickies-windowless-file',
        title: 'File',
        menuChildren: [
          {
            id: 'stickies-wl-open-manager',
            title: 'Open Stickies',
            keyboardShortcut: '⌘O',
            onClickFunc: openManager,
          },
          {
            id: 'stickies-wl-new',
            title: 'New Note',
            keyboardShortcut: '⌘N',
            onClickFunc: () => void handleNewNote(false),
          },
          {
            id: 'stickies-wl-new-pinned',
            title: 'New Desktop Note',
            keyboardShortcut: '⇧⌘N',
            onClickFunc: () => void handleNewNote(true),
          },
          { id: 'spacer' },
          {
            id: 'stickies-wl-quit',
            title: 'Quit',
            keyboardShortcut: '⌥Q',
            onClickFunc: handleQuit,
          },
        ],
      },
    ],
    [handleNewNote, handleQuit, openManager]
  );

  const showPinnedWindows = loaded && !quitSession;

  return (
    <>
      <ClassicyApp
        id={APP_ID}
        name={APP_NAME}
        icon={ICON}
        defaultWindow={MAIN_WIN_ID}
        showDesktopIcon={false}
        showInApplicationsFolder={true}
        windowlessMenu={windowlessMenu}
        onReopen={handleReopen}
        quitMenuItem={false}
      >
        {managerOpen && (
          <ManagerWindow
            notes={notes}
            selectedId={selectedId}
            onSelect={setSelectedId}
            onNewNote={(pinned) => void handleNewNote(pinned)}
            onTogglePin={(id) => void handleTogglePin(id)}
            onSavePatch={handleSavePatch}
            onContentInput={handleContentInput}
            onBlurSave={handleBlurSave}
            onRequestDelete={setPendingDelete}
            onCloseManager={handleCloseManager}
            onQuit={handleQuit}
            notice={notice}
            aboutMenuItem={aboutMenuItem}
            editMenu={editMenu}
          />
        )}
        {showPinnedWindows &&
          pinnedNotes.map((note) => (
            <PinnedNoteWindow
              key={note.id}
              note={note}
              onSavePatch={handleSavePatch}
              onContentInput={handleContentInput}
              onCloseNote={handleClosePinned}
            />
          ))}
      </ClassicyApp>

      {aboutWindow}

      {pendingDelete && (
        <ClassicyAlert
          id="stickies-delete-alert"
          appId={APP_ID}
          alertType="caution"
          label={`Delete “${noteSummary(pendingDelete.content)}”?`}
          message="This permanently deletes the note. To keep the note and only remove it from the desktop, use Unpin instead."
          defaultButtonId="stickies-delete-cancel"
          buttons={[
            {
              id: 'stickies-delete-cancel',
              label: 'Cancel',
              role: 'cancel',
              onClick: () => setPendingDelete(null),
            },
            {
              id: 'stickies-delete-confirm',
              label: 'Delete',
              role: 'default',
              onClick: () => void confirmDelete(pendingDelete),
            },
          ]}
        />
      )}
    </>
  );
}
