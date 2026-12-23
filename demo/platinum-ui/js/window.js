/* Window Layout — behaviour for the static Platinum demo: a small library of
   notes that drives the sidebar, toolbar, canvas, Inspector and status line.
   The data lives in this page; nothing here talks to a server. All visual
   rules stay in css/window.css. */
(function () {
  "use strict";
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]
  ));

  const NOTEBOOKS = ["Field Journal", "Sketches", "Reading", "Archive"];
  const TAGS = ["Field", "Idea", "Task", "Ref"];
  const TAG_CLASS = { Field: "tag-field", Idea: "tag-idea", Task: "tag-task", Ref: "tag-ref" };
  const SORT_LABEL = { newest: "Newest first", oldest: "Oldest first", title: "Title A–Z" };
  const DEFAULT_SIDE_W = 184, MIN_SIDE_W = 140, MAX_SIDE_W = 280;
  const DEFAULT_INSP_W = 224, MIN_INSP_W = 190, MAX_INSP_W = 320;

  /* Ten sample notes: 4 Field Journal, 2 Sketches, 2 Reading, 2 Archive;
     3 starred; Field 3, Idea 2, Task 2, Ref 3. */
  const NOTES = [
    {
      id: "fn-01", title: "Tide tables for the north cove",
      excerpt: "High water at 06:42 and 19:08; the second buoy has drifted about forty metres east.",
      notebook: "Field Journal", tag: "Field", date: "Dec 18",
      updated: "2026-12-18T16:32:00", created: "Dec 12, 9:14 AM", modified: "Dec 18, 4:32 PM",
      words: 184, starred: true
    },
    {
      id: "fn-02", title: "Sketch: harbour wall at dusk",
      excerpt: "Ink wash and graphite; keep the lantern reflection in the lower left quadrant.",
      notebook: "Sketches", tag: "Field", date: "Dec 18",
      updated: "2026-12-18T11:05:00", created: "Dec 16, 2:20 PM", modified: "Dec 18, 11:05 AM",
      words: 64, starred: false
    },
    {
      id: "fn-03", title: "Reading notes — The Craftsman",
      excerpt: "Chapter three: the rhythm of the workshop and why tools disappear in skilled hands.",
      notebook: "Reading", tag: "Ref", date: "Dec 17",
      updated: "2026-12-17T20:15:00", created: "Dec 10, 6:02 PM", modified: "Dec 17, 8:15 PM",
      words: 312, starred: false
    },
    {
      id: "fn-04", title: "Packing list for the weekend",
      excerpt: "Boots, tide chart, two rolls of film, thermos, the small tripod and the repair kit.",
      notebook: "Field Journal", tag: "Task", date: "Dec 17",
      updated: "2026-12-17T08:40:00", created: "Dec 17, 8:12 AM", modified: "Dec 17, 8:40 AM",
      words: 58, starred: true
    },
    {
      id: "fn-05", title: "Interface sketch — three panes",
      excerpt: "A narrow library on the left, paper in the middle, and properties tucked away on the right.",
      notebook: "Sketches", tag: "Idea", date: "Dec 16",
      updated: "2026-12-16T15:22:00", created: "Dec 16, 11:00 AM", modified: "Dec 16, 3:22 PM",
      words: 96, starred: false
    },
    {
      id: "fn-06", title: "Interview: the lighthouse keeper",
      excerpt: "Forty years on the rock; he still winds the clockwork by hand every Sunday evening.",
      notebook: "Field Journal", tag: "Field", date: "Dec 15",
      updated: "2026-12-15T17:48:00", created: "Dec 15, 10:30 AM", modified: "Dec 15, 5:48 PM",
      words: 420, starred: true
    },
    {
      id: "fn-07", title: "Old ferry timetable",
      excerpt: "Winter crossings leave at 07:10, 11:30 and 16:50; Sunday adds a late boat.",
      notebook: "Archive", tag: "Ref", date: "Dec 12",
      updated: "2026-12-12T09:25:00", created: "Nov 30, 4:45 PM", modified: "Dec 12, 9:25 AM",
      words: 72, starred: false
    },
    {
      id: "fn-08", title: "Fix the broken fence latch",
      excerpt: "Replace the hinge pin, file the catch plate, then test it twice in the rain.",
      notebook: "Field Journal", tag: "Task", date: "Dec 11",
      updated: "2026-12-11T18:03:00", created: "Dec 11, 5:50 PM", modified: "Dec 11, 6:03 PM",
      words: 41, starred: false
    },
    {
      id: "fn-09", title: "Colour swatches from the cliff walk",
      excerpt: "Wet slate, lichen grey, sea green and a thin band of rust at the tide line.",
      notebook: "Archive", tag: "Idea", date: "Dec 9",
      updated: "2026-12-09T13:10:00", created: "Dec 8, 9:05 AM", modified: "Dec 9, 1:10 PM",
      words: 53, starred: false
    },
    {
      id: "fn-10", title: "Reading notes — A Field Guide to Tides",
      excerpt: "Slack water, spring and neap cycles, and why the wind can override the printed table.",
      notebook: "Reading", tag: "Ref", date: "Nov 28",
      updated: "2026-11-28T10:40:00", created: "Nov 27, 3:30 PM", modified: "Nov 28, 10:40 AM",
      words: 142, starred: false
    }
  ];

  const S = {
    notes: NOTES.map((n) => ({ ...n })),
    filter: { kind: "all", value: "" },
    query: "",
    sort: "newest",
    view: "list",
    selectedId: "fn-01",
    sideOpen: true,
    inspOpen: true,
    sideW: DEFAULT_SIDE_W,
    inspW: DEFAULT_INSP_W,
    nextId: 11
  };
  let visible = [];

  /* ---------- element handles ---------------------------------------------- */
  const win = $("#win-wl");
  const sideEl = $("#wl-side");
  const inspEl = $("#wl-insp");
  const sideList = $("#wl-side-list");
  const sideTotal = $("#wl-side-total");
  const mainTitle = $("#wl-main-title");
  const mainCount = $("#wl-main-count");
  const mainHint = $("#wl-main-hint");
  const mainBody = $("#wl-main-body");
  const listEl = $("#wl-list");
  const cardsEl = $("#wl-cards");
  const emptyEl = $("#wl-empty");
  const emptyTitle = $("#wl-empty-title");
  const emptyText = $("#wl-empty-text");
  const inspScroll = $("#wl-insp-scroll");
  const inspEmpty = $("#wl-insp-empty");
  const inspBody = $("#wl-insp-body");
  const inspName = $("#wl-insp-name");
  const inspSub = $("#wl-insp-sub");
  const inspTitle = $("#wl-insp-title");
  const inspNotebook = $("#wl-insp-notebook");
  const inspTag = $("#wl-insp-tag");
  const inspStar = $("#wl-insp-star");
  const inspCreated = $("#wl-insp-created");
  const inspModified = $("#wl-insp-modified");
  const inspWords = $("#wl-insp-words");
  const inspNoteId = $("#wl-insp-note-id");
  const searchInput = $("#wl-search");
  const searchClear = $("#wl-search-clear");
  const sortSel = $("#wl-sort");
  const viewBtns = $$("#wl-view-seg button");
  const toggleSideBtn = $("#wl-toggle-side");
  const toggleInspBtn = $("#wl-toggle-insp");
  const nightChk = $("#wl-night");
  const statusMsg = $("#wl-status-msg");
  const statusSel = $("#wl-status-sel");
  const statusCount = $("#wl-status-count");
  const mqNarrow = window.matchMedia("(max-width: 720px)");
  const activeViewEl = () => (S.view === "list" ? listEl : cardsEl);

  /* ---------- small helpers ------------------------------------------------ */
  const displayTitle = (n) => (n.title || "").trim() || "Untitled Note";
  const noteCount = (n) => n + (n === 1 ? " note" : " notes");
  const matchCount = (n) => n + (n === 1 ? " match" : " matches");
  const filterKey = (f) => f.kind + ":" + (f.value || "");
  const selectedNote = () => S.notes.find((n) => n.id === S.selectedId) || null;

  const GLYPH = {
    all: '<svg width="12" height="12" viewBox="0 0 12 12" shape-rendering="crispEdges" aria-hidden="true"><path fill="currentColor" fill-rule="evenodd" d="M2 1h8v10H2zM3 2h6v8H3z"/><path fill="currentColor" d="M4 4h4v1H4zM4 6h4v1H4zM4 8h2v1H4z"/></svg>',
    starred: '<svg width="12" height="12" viewBox="0 0 12 12" shape-rendering="crispEdges" aria-hidden="true"><path fill="currentColor" d="M5 1h2v1H5zM5 2h2v1H5zM3 3h6v1H3zM1 4h10v1H1zM2 5h8v1H2zM3 6h6v1H3zM4 7h4v1H4zM3 8h2v1H3zM7 8h2v1H7zM2 9h2v1H2zM8 9h2v1H8zM1 10h2v1H1zM9 10h2v1H9z"/></svg>',
    notebook: '<svg width="12" height="12" viewBox="0 0 12 12" shape-rendering="crispEdges" aria-hidden="true"><path fill="currentColor" d="M1 2h4v2H1zM5 3h1v1H5zM6 3h5v1H6zM1 4h10v6H1z"/></svg>'
  };

  /* ---------- filtering and sorting ---------------------------------------- */
  function matchesFilter(n) {
    const f = S.filter;
    if (f.kind === "starred") return !!n.starred;
    if (f.kind === "notebook") return n.notebook === f.value;
    if (f.kind === "tag") return n.tag === f.value;
    return true;
  }
  function filterTitle() {
    const f = S.filter;
    if (f.kind === "starred") return "Starred";
    if (f.kind === "notebook") return f.value;
    if (f.kind === "tag") return "Tagged " + f.value;
    return "All Notes";
  }
  function countFor(f) {
    if (f.kind === "starred") return S.notes.filter((n) => n.starred).length;
    if (f.kind === "notebook") return S.notes.filter((n) => n.notebook === f.value).length;
    if (f.kind === "tag") return S.notes.filter((n) => n.tag === f.value).length;
    return S.notes.length;
  }
  function computeVisible() {
    const words = S.query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    visible = S.notes.filter((n) => {
      if (!matchesFilter(n)) return false;
      if (!words.length) return true;
      const hay = [n.title, n.excerpt, n.notebook, n.tag].join(" ").toLowerCase();
      return words.every((w) => hay.includes(w));
    }).sort((a, b) => {
      if (S.sort === "title") return displayTitle(a).localeCompare(displayTitle(b)) || a.id.localeCompare(b.id);
      const delta = (Date.parse(a.updated) || 0) - (Date.parse(b.updated) || 0);
      if (delta !== 0) return S.sort === "oldest" ? delta : -delta;
      return a.id.localeCompare(b.id);
    });
    const ids = new Set(visible.map((n) => n.id));
    if (S.selectedId && !ids.has(S.selectedId)) S.selectedId = null;
  }

  /* ---------- rendering ----------------------------------------------------- */
  function renderSidebar() {
    const groups = [
      { key: "library", title: "Library", items: [
        { kind: "all", value: "", label: "All Notes" },
        { kind: "starred", value: "", label: "Starred" }
      ] },
      { key: "notebooks", title: "Notebooks", items: NOTEBOOKS.map((v) => ({ kind: "notebook", value: v, label: v })) },
      { key: "tags", title: "Tags", items: TAGS.map((v) => ({ kind: "tag", value: v, label: v })) }
    ];
    const current = filterKey(S.filter);
    let html = "";
    groups.forEach((g) => {
      const hid = "wl-grp-" + g.key;
      html += `<div class="wl-group" role="group" aria-labelledby="${hid}">`;
      html += `<h3 class="wl-group-title" id="${hid}">${g.title}</h3>`;
      g.items.forEach((f) => {
        const on = filterKey(f) === current;
        const lead = f.kind === "tag"
          ? `<i class="wl-tag-sq ${TAG_CLASS[f.value]}" aria-hidden="true"></i>`
          : GLYPH[f.kind];
        html += `<button type="button" class="wl-side-row${on ? " sel" : ""}" aria-pressed="${on}" ` +
          `data-kind="${f.kind}" data-value="${esc(f.value)}">${lead}` +
          `<span class="wl-row-label">${esc(f.label)}</span>` +
          `<span class="wl-count">${countFor(f)}</span></button>`;
      });
      html += `</div>`;
    });
    sideList.innerHTML = html;
    sideTotal.textContent = noteCount(S.notes.length);
  }

  function rowHTML(n, tabbable) {
    const on = n.id === S.selectedId;
    return `<button type="button" class="wl-row${on ? " sel" : ""}" role="option" aria-selected="${on}" ` +
      `data-id="${n.id}" tabindex="${tabbable ? 0 : -1}">` +
      `<span class="wl-row-main"><span class="wl-row-title">${esc(displayTitle(n))}</span>` +
      `<span class="wl-row-excerpt">${esc(n.excerpt)}</span></span>` +
      `<span class="wl-row-meta"><span class="wl-row-date">${esc(n.date)}</span>` +
      `<span class="wl-row-tag"><i class="wl-tag-sq ${TAG_CLASS[n.tag] || ""}" aria-hidden="true"></i>${esc(n.tag)}</span>` +
      `</span></button>`;
  }
  function cardHTML(n, tabbable) {
    const on = n.id === S.selectedId;
    return `<button type="button" class="wl-card${on ? " sel" : ""}" role="option" aria-selected="${on}" ` +
      `data-id="${n.id}" tabindex="${tabbable ? 0 : -1}">` +
      `<span class="wl-card-title">${esc(displayTitle(n))}</span>` +
      `<span class="wl-card-excerpt">${esc(n.excerpt)}</span>` +
      `<span class="wl-card-meta"><span class="wl-card-date">${esc(n.date)}</span>` +
      `<span class="wl-card-tag"><i class="wl-tag-sq ${TAG_CLASS[n.tag] || ""}" aria-hidden="true"></i>${esc(n.tag)}</span>` +
      `</span></button>`;
  }

  function renderMain() {
    const q = S.query.trim();
    const count = visible.length;
    mainTitle.textContent = q ? "Search Results" : filterTitle();
    mainCount.textContent = noteCount(count);
    mainHint.textContent = q ? `for “${q}”` : SORT_LABEL[S.sort];

    const hasItems = count > 0;
    emptyEl.hidden = hasItems;
    listEl.hidden = !hasItems || S.view !== "list";
    cardsEl.hidden = !hasItems || S.view !== "cards";
    if (!hasItems) {
      listEl.innerHTML = "";
      cardsEl.innerHTML = "";
      emptyTitle.textContent = q ? "No Notes Found" : "No Notes Here";
      emptyText.textContent = q
        ? "Try another word or clear the search field."
        : "Create a new note to get started.";
      return;
    }
    const selectedVisible = S.selectedId && visible.some((n) => n.id === S.selectedId);
    const focusId = selectedVisible ? S.selectedId : visible[0].id;
    listEl.innerHTML = visible.map((n) => rowHTML(n, n.id === focusId)).join("");
    cardsEl.innerHTML = visible.map((n) => cardHTML(n, n.id === focusId)).join("");
  }

  function updateInspectorPreview(n) {
    inspName.textContent = displayTitle(n);
    inspSub.textContent = n.notebook + " · " + n.date;
  }
  function renderInspector() {
    const n = selectedNote();
    if (!n) {
      inspEmpty.hidden = false;
      inspBody.hidden = true;
      return;
    }
    inspEmpty.hidden = true;
    inspBody.hidden = false;
    updateInspectorPreview(n);
    inspTitle.value = n.title;
    inspNotebook.value = n.notebook;
    inspTag.value = n.tag;
    inspStar.checked = !!n.starred;
    inspCreated.textContent = n.created;
    inspModified.textContent = n.modified;
    inspWords.textContent = String(n.words);
    inspNoteId.textContent = n.id;
  }

  function updateStatus() {
    const n = selectedNote();
    const q = S.query.trim();
    if (n) statusMsg.textContent = "Selected: " + displayTitle(n);
    else if (q) statusMsg.textContent = visible.length ? matchCount(visible.length) : "No matches";
    else statusMsg.textContent = "Ready";
    statusSel.textContent = n ? "1 selected" : "No selection";
    statusCount.textContent = noteCount(visible.length);
  }

  /* ---------- scroll bars: keep the thumb-merge classes in step ------------- */
  function syncScrollbar(el) {
    if (!el) return;
    el.classList.toggle("scrolled-y", el.scrollTop > 0);
    el.classList.toggle("at-y-end", Math.ceil(el.scrollTop + el.clientHeight) >= el.scrollHeight - 1);
    el.classList.toggle("scrolled-x", el.scrollLeft > 0);
    el.classList.toggle("at-x-end", Math.ceil(el.scrollLeft + el.clientWidth) >= el.scrollWidth - 1);
  }
  const SCROLLERS = [sideList, mainBody, inspScroll];
  function syncScrollbars() { SCROLLERS.forEach(syncScrollbar); }
  SCROLLERS.forEach((el) => el.addEventListener("scroll", () => syncScrollbar(el), { passive: true }));

  /* ---------- refresh paths ------------------------------------------------- */
  function refresh(opts = {}) {
    computeVisible();
    if (opts.sidebar !== false) renderSidebar();
    renderMain();
    renderInspector();
    updateStatus();
    requestAnimationFrame(syncScrollbars);
  }

  function updateSelectionUI() {
    $$(".wl-row, .wl-card", mainBody).forEach((el) => {
      const on = el.dataset.id === S.selectedId;
      el.classList.toggle("sel", on);
      el.setAttribute("aria-selected", on ? "true" : "false");
      el.tabIndex = -1;
    });
    const view = activeViewEl();
    let target = S.selectedId ? view.querySelector(`[data-id="${S.selectedId}"]`) : null;
    if (!target) target = view.querySelector("[data-id]");
    if (target) target.tabIndex = 0;
  }

  function selectNote(id) {
    const next = id && S.notes.some((n) => n.id === id) ? id : null;
    if (next === S.selectedId) return;
    S.selectedId = next;
    updateSelectionUI();
    renderInspector();
    updateStatus();
  }

  /* ---------- toolbar: search, view, sort, new note, night ----------------- */
  function setQuery(value) {
    searchInput.value = value;
    S.query = value;
    searchClear.hidden = value.length === 0;
    refresh({ sidebar: false });
    mainBody.scrollTop = 0;
  }
  searchInput.addEventListener("input", () => setQuery(searchInput.value));
  searchInput.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && searchInput.value) {
      e.preventDefault();
      setQuery("");
    }
  });
  searchClear.addEventListener("mousedown", (e) => e.preventDefault());
  searchClear.addEventListener("click", () => {
    setQuery("");
    searchInput.focus();
  });

  function setView(view) {
    if (S.view === view) return;
    S.view = view;
    viewBtns.forEach((b) => {
      const on = b.dataset.view === view;
      b.classList.toggle("on", on);
      b.setAttribute("aria-pressed", on ? "true" : "false");
    });
    mainBody.scrollTop = 0;
    renderMain();
    updateStatus();
    requestAnimationFrame(syncScrollbars);
  }
  viewBtns.forEach((btn, i, arr) => {
    btn.addEventListener("click", () => setView(btn.dataset.view));
    btn.addEventListener("keydown", (e) => {
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      e.preventDefault();
      const n = arr[(i + (e.key === "ArrowRight" ? 1 : -1) + arr.length) % arr.length];
      n.focus();
      n.click();
    });
  });

  sortSel.addEventListener("change", () => {
    S.sort = sortSel.value;
    computeVisible();
    renderMain();
    updateStatus();
    mainBody.scrollTop = 0;
    requestAnimationFrame(syncScrollbars);
  });

  $("#wl-new").addEventListener("click", () => {
    const f = S.filter;
    const latest = Math.max(Date.now(), ...S.notes.map((n) => Date.parse(n.updated) || 0));
    const note = {
      id: "fn-" + String(S.nextId++).padStart(2, "0"),
      title: "Untitled Note",
      excerpt: "New note — start writing in the inspector.",
      notebook: f.kind === "notebook" ? f.value : "Field Journal",
      tag: f.kind === "tag" ? f.value : "Idea",
      date: "Just now",
      updated: new Date(latest + 60000).toISOString(),
      created: "Just now",
      modified: "Just now",
      words: 3,
      starred: f.kind === "starred"
    };
    S.notes.push(note);
    S.selectedId = note.id;
    searchInput.value = "";
    S.query = "";
    searchClear.hidden = true;
    refresh();
    mainBody.scrollTop = 0;
    const target = activeViewEl().querySelector(`[data-id="${note.id}"]`);
    if (target) target.scrollIntoView({ block: "nearest" });
    if (S.inspOpen && !mqNarrow.matches) {
      inspTitle.focus();
      inspTitle.select();
    }
  });

  function setNight(on) {
    document.documentElement.classList.toggle("night", !!on);
  }
  nightChk.addEventListener("change", () => setNight(nightChk.checked));

  /* ---------- sidebar filter rows ------------------------------------------ */
  sideList.addEventListener("click", (e) => {
    const btn = e.target.closest(".wl-side-row");
    if (!btn) return;
    const next = { kind: btn.dataset.kind, value: btn.dataset.value || "" };
    if (filterKey(next) === filterKey(S.filter)) return;
    const hadFocus = sideList.contains(document.activeElement);
    S.filter = next;
    mainBody.scrollTop = 0;
    refresh();
    if (mqNarrow.matches) {
      setSideOpen(false);
      toggleSideBtn.focus();
      return;
    }
    if (hadFocus) {
      const sel = sideList.querySelector(".wl-side-row.sel");
      if (sel) sel.focus();
    }
  });

  /* ---------- canvas: select, deselect, arrow keys -------------------------- */
  mainBody.addEventListener("click", (e) => {
    const item = e.target.closest("[data-id]");
    if (item) selectNote(item.dataset.id);
    else selectNote(null);
  });
  mainBody.addEventListener("keydown", (e) => {
    const view = activeViewEl();
    const items = $$("[data-id]", view);
    if (!items.length) return;
    const cur = e.target.closest("[data-id]");
    const idx = cur ? items.indexOf(cur) : -1;
    let next = idx;
    if (e.key === "ArrowDown") next = idx < 0 ? 0 : Math.min(items.length - 1, idx + 1);
    else if (e.key === "ArrowUp") next = idx < 0 ? 0 : Math.max(0, idx - 1);
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = items.length - 1;
    else return;
    e.preventDefault();
    const target = items[next];
    if (!target) return;
    selectNote(target.dataset.id);
    target.focus();
  });

  /* ---------- Inspector fields --------------------------------------------- */
  inspTitle.addEventListener("input", () => {
    const n = selectedNote();
    if (!n) return;
    n.title = inspTitle.value;
    const label = displayTitle(n);
    updateInspectorPreview(n);
    $$(".wl-row, .wl-card", mainBody).forEach((el) => {
      if (el.dataset.id !== n.id) return;
      const t = el.querySelector(".wl-row-title, .wl-card-title");
      if (t) t.textContent = label;
    });
    updateStatus();
  });

  function afterMetaChange() {
    const focusInInsp = inspScroll.contains(document.activeElement);
    computeVisible();
    renderSidebar();
    renderMain();
    if (selectedNote()) {
      updateInspectorPreview(selectedNote());
    } else {
      renderInspector();
      if (focusInInsp) {
        const row = activeViewEl().querySelector("[data-id]");
        if (row) row.focus();
      }
    }
    updateStatus();
    requestAnimationFrame(syncScrollbars);
  }
  inspNotebook.addEventListener("change", () => {
    const n = selectedNote();
    if (!n) return;
    n.notebook = inspNotebook.value;
    afterMetaChange();
  });
  inspTag.addEventListener("change", () => {
    const n = selectedNote();
    if (!n) return;
    n.tag = inspTag.value;
    afterMetaChange();
  });
  inspStar.addEventListener("change", () => {
    const n = selectedNote();
    if (!n) return;
    n.starred = inspStar.checked;
    afterMetaChange();
  });

  /* ---------- panel visibility --------------------------------------------- */
  function setSideOpen(open) {
    S.sideOpen = !!open;
    sideEl.hidden = !S.sideOpen;
    toggleSideBtn.setAttribute("aria-pressed", String(S.sideOpen));
    const label = S.sideOpen ? "Hide Sidebar" : "Show Sidebar";
    toggleSideBtn.setAttribute("aria-label", label);
    toggleSideBtn.title = label;
    requestAnimationFrame(syncScrollbars);
  }
  function setInspOpen(open) {
    S.inspOpen = !!open;
    inspEl.hidden = !S.inspOpen;
    toggleInspBtn.setAttribute("aria-pressed", String(S.inspOpen));
    const label = S.inspOpen ? "Hide Inspector" : "Show Inspector";
    toggleInspBtn.setAttribute("aria-label", label);
    toggleInspBtn.title = label;
    if (S.inspOpen) renderInspector();
    requestAnimationFrame(syncScrollbars);
  }
  toggleSideBtn.addEventListener("click", () => {
    const open = !S.sideOpen;
    if (open && mqNarrow.matches) setInspOpen(false);
    setSideOpen(open);
  });
  toggleInspBtn.addEventListener("click", () => {
    const open = !S.inspOpen;
    if (open && mqNarrow.matches) setSideOpen(false);
    setInspOpen(open);
  });
  $("#wl-side-close").addEventListener("click", () => {
    setSideOpen(false);
    toggleSideBtn.focus();
  });
  $("#wl-insp-close").addEventListener("click", () => {
    setInspOpen(false);
    toggleInspBtn.focus();
  });

  /* ---------- draggable dividers (pointer + keyboard, double-click resets) -- */
  function setPanelWidth(which, width) {
    if (which === "side") {
      S.sideW = Math.max(MIN_SIDE_W, Math.min(MAX_SIDE_W, Math.round(width)));
      win.style.setProperty("--wl-side-w", S.sideW + "px");
      const grip = $('.wl-grip[data-resize="side"]');
      grip.setAttribute("aria-valuenow", String(S.sideW));
    } else {
      S.inspW = Math.max(MIN_INSP_W, Math.min(MAX_INSP_W, Math.round(width)));
      win.style.setProperty("--wl-insp-w", S.inspW + "px");
      const grip = $('.wl-grip[data-resize="insp"]');
      grip.setAttribute("aria-valuenow", String(S.inspW));
    }
    syncScrollbars();
  }
  let drag = null;
  function endDrag(e) {
    if (!drag || (e && e.pointerId !== drag.pointerId)) return;
    try { drag.grip.releasePointerCapture(drag.pointerId); } catch (_) { /* already gone */ }
    drag = null;
    document.documentElement.classList.remove("wl-resizing");
  }
  $$(".wl-grip").forEach((grip) => {
    const which = grip.dataset.resize;
    grip.addEventListener("pointerdown", (e) => {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      e.preventDefault();
      drag = {
        grip, which, pointerId: e.pointerId, startX: e.clientX,
        startW: which === "side" ? S.sideW : S.inspW
      };
      grip.setPointerCapture(e.pointerId);
      grip.focus({ preventScroll: true });
      document.documentElement.classList.add("wl-resizing");
    });
    grip.addEventListener("pointermove", (e) => {
      if (!drag || drag.pointerId !== e.pointerId || drag.grip !== grip) return;
      const dx = e.clientX - drag.startX;
      setPanelWidth(which, drag.which === "side" ? drag.startW + dx : drag.startW - dx);
    });
    grip.addEventListener("pointerup", endDrag);
    grip.addEventListener("pointercancel", endDrag);
    grip.addEventListener("lostpointercapture", endDrag);
    grip.addEventListener("dblclick", () => {
      setPanelWidth(which, which === "side" ? DEFAULT_SIDE_W : DEFAULT_INSP_W);
    });
    grip.addEventListener("keydown", (e) => {
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      e.preventDefault();
      const step = e.key === "ArrowRight" ? 16 : -16;
      const cur = which === "side" ? S.sideW : S.inspW;
      setPanelWidth(which, which === "side" ? cur + step : cur - step);
    });
  });

  /* ---------- narrow windows: both side panels start closed ---------------- */
  function applyNarrowState(matches) {
    setSideOpen(!matches);
    setInspOpen(!matches);
  }
  mqNarrow.addEventListener("change", (e) => applyNarrowState(e.matches));

  /* ---------- title-bar boxes ---------------------------------------------- */
  win.querySelector(".tbox.close").addEventListener("click", () => { location.href = "index.html"; });
  win.querySelector(".tbox.zoom").addEventListener("click", () => {
    win.classList.toggle("zoomed");
    requestAnimationFrame(syncScrollbars);
  });
  win.querySelector(".tbox.shade").addEventListener("click", () => {
    win.classList.toggle("shaded");
    requestAnimationFrame(syncScrollbars);
  });

  /* ---------- start --------------------------------------------------------- */
  win.style.setProperty("--wl-side-w", S.sideW + "px");
  win.style.setProperty("--wl-insp-w", S.inspW + "px");
  searchClear.hidden = true;
  refresh();
  applyNarrowState(mqNarrow.matches);
  syncScrollbars();
  window.addEventListener("resize", () => requestAnimationFrame(syncScrollbars));
})();
