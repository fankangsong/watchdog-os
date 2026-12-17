/* Files — behaviour of the static Platinum file manager.
   The in-page virtual filesystem stands in for /api/fs/*; everything else
   follows web/apps/FinderApp.tsx + FinderBrowser.tsx: roots list, back-only
   history, icons/list views, sorting, inline expansion, favorites sidebar
   and per-path folder windows (deduplicated), three equivalent operation
   routes (menu / context menu / shortcut), rubber-band selection, uploads,
   archive and print dialogs, preview windows and converter pick mode.
   Menus and dialogs use the shared platinum/menu.js + dialog.js. */
(function () {
  "use strict";
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const B = "\\";
  const P = (...xs) => xs.filter((x) => x !== undefined && x !== null && x !== "").join(B);
  const kOf = (p) => String(p || "").replace(/\//g, B).toLowerCase();
  const base = (p) => { const s = String(p || "").replace(/\//g, B); const i = s.lastIndexOf(B); return i < 0 ? s : s.slice(i + 1); };
  const parentOf = (p) => { const s = String(p || "").replace(/\//g, B); const i = s.lastIndexOf(B); return i < 0 ? "" : s.slice(0, i); };
  const joinPath = (p, n) => (p ? p + B + n : n);
  const isDir = (n) => !!n && n.kind === "dir";

  /* ---------- persistent demo state (no server in a static page) ---------- */
  const PREFS_KEY = "demo-fm-prefs";
  const FAV_KEY = "demo-fm-favorites";
  function loadJSON(key, fallback) {
    try { const v = JSON.parse(localStorage.getItem(key)); return v && typeof v === "object" ? v : fallback; }
    catch (_) { return fallback; }
  }
  const prefs = Object.assign({ viewMode: "icons", showHidden: false, showFavoritesSidebar: true }, loadJSON(PREFS_KEY, {}));
  let favorites = Array.isArray(loadJSON(FAV_KEY, [])) ? loadJSON(FAV_KEY, []) : [];
  function savePrefs() { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); }
  function saveFavorites() { localStorage.setItem(FAV_KEY, JSON.stringify(favorites)); emitFav(); }
  function emitFav() { window.dispatchEvent(new CustomEvent("fm-favorites-changed")); }
  window.addEventListener("storage", (e) => {
    if (e.key === FAV_KEY) { favorites = loadJSON(FAV_KEY, []); renderFavorites(); }
  });
  window.addEventListener("fm-favorites-changed", () => renderFavorites());

  /* ---------- virtual filesystem ---------- */
  const FS = new Map();
  const now = Date.now();
  const day = (d, h, m) => now - d * 86400000 + (h * 60 + m) * 60000;
  function put(path, kind, opts) {
    const n = Object.assign({
      path, name: base(path), kind, ext: "", size: 0, mtime: day(0, 9, 12),
      mode: kind === "dir" ? "drwxr-xr-x" : "-rw-r--r--", content: "",
      parentKey: kOf(parentOf(path)), key: kOf(path)
    }, opts || {});
    FS.set(n.key, n);
    return n;
  }
  const C = "C:", D = "D:";
  const U = P(C, "Users"), ME = P(U, "fanka");
  const DOCS = P(ME, "Documents"), PROJ = P(DOCS, "projects"), EXE = P(PROJ, "exe"), SRC = P(EXE, "src");
  const DOWN = P(ME, "Downloads"), PICS = P(ME, "Pictures");

  put(C, "root", { name: "C:", size: 0 }); put(D, "root", { name: "D:", size: 0 });
  put(P(C, "Users"), "dir"); put(P(C, "Program Files"), "dir"); put(P(C, "Windows"), "dir");
  put(P(C, "readme.txt"), "file", { ext: "txt", size: 412, content: "Files demo — a static Platinum file manager.\nDouble-click a folder to open it." });
  put(P(C, ".secrets"), "file", { ext: "", size: 88 });
  put(P(D, "Backups"), "dir"); put(P(D, "archive.tar.gz"), "file", { ext: "gz", size: 182041 });
  put(U, "dir"); put(P(U, "Public"), "dir"); put(ME, "dir");
  put(P(ME, "Desktop"), "dir"); put(DOCS, "dir"); put(DOWN, "dir"); put(PICS, "dir"); put(P(ME, "Music"), "dir");
  put(P(ME, ".gitconfig"), "file", { ext: "", size: 220 });
  put(P(ME, "readme.md"), "file", { ext: "md", size: 640, mtime: day(0, 10, 24), content:
    "#Welcome\n\nThis is a **Markdown** document opened by the Files demo.\n\n- Double-click to preview\n- Open with Editor for a code view\n\n`Use the menu, context menu or keys.`\n" });
  put(PROJ, "dir"); put(P(PROJ, "todo.txt"), "file", { ext: "txt", size: 128, content: "1. Sort the columns\n2. Try the rubber band\n" });
  put(EXE, "dir"); put(P(EXE, ".gitignore"), "file", { ext: "", size: 36 });
  put(P(EXE, "README.md"), "file", { ext: "md", size: 512, mtime: day(0, 11, 2), content:
    "# exe\n\nA Platinum-style desktop.\n\n## Build\n\n`npm run build`\n" });
  put(P(EXE, "package.json"), "file", { ext: "json", size: 284, mtime: day(1, 16, 40), content:
    '{\n  "name": "exe-demo",\n  "version": "2.0.0",\n  "private": true\n}\n' });
  put(SRC, "dir");
  put(P(SRC, "index.js"), "file", { ext: "js", size: 720, mtime: day(0, 9, 51), content:
    "// a small demo\nexport function main() {\n  console.log(\"Hello, Platinum!\");\n}\n" });
  put(P(SRC, "app.css"), "file", { ext: "css", size: 330, content: ".window { background: #ccc; }\n" });
  put(P(DOCS, "notes.md"), "file", { ext: "md", size: 310, content: "# Notes\n\nA note about the Files demo.\n" });
  put(P(DOCS, "report.docx"), "file", { ext: "docx", size: 24410 });
  put(P(DOCS, "budget.xlsx"), "file", { ext: "xlsx", size: 18230 });
  put(P(DOWN, "sample.zip"), "file", { ext: "zip", size: 90112 });
  put(P(DOWN, "manual.pdf"), "file", { ext: "pdf", size: 512000 });
  put(P(DOWN, "song.mp3"), "file", { ext: "mp3", size: 4200000 });
  put(P(DOWN, "movie.mp4"), "file", { ext: "mp4", size: 24000000 });
  put(P(DOWN, "setup.exe"), "file", { ext: "exe", size: 1440000 });
  put(P(PICS, "mac9.png"), "file", { ext: "png", size: 48210 });
  put(P(PICS, "wallpaper.jpg"), "file", { ext: "jpg", size: 121044 });
  put(P(PICS, "icons"), "dir");

  function childrenOf(path) { const k = path ? kOf(path) : ""; return [...FS.values()].filter((n) => n.parentKey === k); }
  function nodeOf(path) { return FS.get(kOf(path)) || null; }
  function exists(path) { return FS.has(kOf(path)); }
  function isArchive(n) { return !!n && /\.(zip|tar\.gz|tgz)$/i.test(n.name); }
  function isText(n) { return !!n && /\.(txt|md|js|css|json|html?|xml|yml|yaml|py|log|csv)$/i.test(n.name); }
  const KIND = {
    dir: "Folder", root: "Disk", txt: "Text Document", md: "Markdown Document", js: "JavaScript File",
    css: "CSS File", json: "JSON File", html: "HTML Document", xml: "XML Document", py: "Python File",
    pdf: "PDF Document", docx: "Word Document", xlsx: "Spreadsheet", zip: "ZIP Archive", gz: "Archive",
    png: "PNG Image", jpg: "JPEG Image", jpeg: "JPEG Image", gif: "GIF Image", svg: "SVG Image",
    mp3: "Audio", mp4: "Movie", exe: "Application", yml: "YAML File", yaml: "YAML File", log: "Log", csv: "Spreadsheet"
  };
  function kindOf(n) { return n.kind === "dir" || n.kind === "root" ? KIND[n.kind] : (KIND[n.ext.toLowerCase()] || "Document"); }
  function sizeText(n) { return isDir(n) || n.kind === "root" ? "—" : (n.size === 0 ? "zero K" : n.size < 1024 ? n.size + " bytes" : Math.round(n.size / 1024) + " K"); }
  function fmtDate(ms) {
    const d = new Date(ms), nowD = new Date(now);
    const h = String(d.getHours()).padStart(2, "0"), m = String(d.getMinutes()).padStart(2, "0");
    const same = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
    if (same(d, nowD)) return "Today, " + h + ":" + m;
    const y = new Date(now - 86400000);
    if (same(d, y)) return "Yesterday, " + h + ":" + m;
    const sameYear = d.getFullYear() === nowD.getFullYear();
    return (d.getMonth() + 1) + "/" + d.getDate() + (sameYear ? "" : "/" + d.getFullYear()) + " " + h + ":" + m;
  }
  function displayPath(p) { return p ? p + (p.endsWith(B) ? "" : B) : ""; }
  function uniqueName(dirPath, name) {
    if (!exists(joinPath(dirPath, name))) return name;
    const dot = name.lastIndexOf(".");
    const stem = dot > 0 ? name.slice(0, dot) : name, ext = dot > 0 ? name.slice(dot) : "";
    for (let i = 2; ; i++) {
      const cand = stem + (i === 2 ? " copy" : " copy " + i) + ext;
      if (!exists(joinPath(dirPath, cand))) return cand;
    }
  }
  function rebase(oldPath, newPath) {
    const ok = kOf(oldPath), list = [...FS.values()].filter((n) => n.key === ok || n.key.startsWith(ok + B));
    list.forEach((n) => {
      const suffix = n.key.slice(ok.length), np = newPath + suffix;
      FS.delete(n.key);
      n.path = np; n.key = kOf(np); n.parentKey = kOf(parentOf(np));
      if (!suffix) n.name = base(newPath);
      FS.set(n.key, n);
    });
    favorites = favorites.map((p) => (kOf(p) === ok ? newPath : (kOf(p).startsWith(ok + B) ? newPath + kOf(p).slice(ok.length) : p)));
    saveFavorites();
  }
  function cloneTree(srcPath, dstPath) {
    const src = nodeOf(srcPath), sk = kOf(srcPath);
    const all = [...FS.values()].filter((n) => n.key === sk || n.key.startsWith(sk + B));
    all.forEach((n) => {
      const suffix = n.key.slice(sk.length), np = dstPath + suffix;
      put(np, n.kind, { ext: n.ext, size: n.size, mtime: n.mtime, mode: n.mode, content: n.content });
    });
  }

  /* tiny crispEdges file icons: a document page with one glyph, or a folder */
  function icon(path, size) {
    const n = typeof path === "string" ? nodeOf(path) : path;
    const s = size || 32;
    const open = n && isDir(n) && expandedIcon(n.path);
    let inner;
    if (!n || n.kind === "dir" || n.kind === "root") {
      inner = '<path fill="#222244" d="M2 9h11v2H2zM3 11h26v18H3z"/><path fill="#6666aa" d="M3 11h26v3H3z"/><path fill="#ececfd" d="M4 15h24v13H4z"/><path fill="#000" d="M2 8h12v1H2zM2 9h1v20H2zM3 28h26v1H3zM28 9h1v20h-1z"/>';
    } else {
      const e = (n.ext || "").toLowerCase();
      const glyph = e === "txt" || e === "md" ? '<path fill="#808080" d="M9 10h14v1H9zM9 13h14v1H9zM9 16h14v1H9zM9 19h10v1H9z"/>'
        : e === "js" || e === "json" || e === "css" || e === "py" ? '<path fill="#333399" d="M10 10h12v1H10zM10 13h8v1h-8zM10 16h12v1H10zM10 19h6v1h-6z"/>'
        : e === "png" || e === "jpg" || e === "gif" || e === "svg" ? '<path fill="#1f9e33" d="M9 20h4v-4h3v-3h3v-3h3v13H9z"/><path fill="#333399" d="M10 12h3v3h-3z"/>'
        : e === "zip" || e === "gz" ? '<path fill="#666" d="M15 9h3v13h-3zM12 13h9v2h-9z"/>'
        : '<path fill="#808080" d="M9 10h14v1H9zM9 13h14v1H9zM9 16h9v1H9z"/>';
      inner = '<path fill="#fff" d="M7 4h14l5 5v19H7z"/><path fill="#000" d="M7 3h15v1H7zM6 4h1v24H6zM21 4h1v5h-1zM22 8h5v1h-5zM26 9h1v19h-1zM7 27h20v1H7z"/>' + glyph;
    }
    return '<svg width="' + s + '" height="' + s + '" viewBox="0 0 32 32" shape-rendering="crispEdges" aria-hidden="true">' + inner + "</svg>";
  }
  let _iconOpen = new Set();
  function expandedIcon(p) { return _iconOpen.has(kOf(p)); }

  /* ---------- windows ---------- */
  const MAIN_ID = "fm-main";
  const wins = new Map();
  let winSeq = 0, folderCascade = 0, previewSeq = 0;
  function newState(id, kind, path, opts) {
    return Object.assign({
      id, kind, path: path || "", selected: new Set(), anchor: null, expanded: new Set(),
      back: [], sort: { col: "name", dir: 1 }, view: prefs.viewMode, uploads: [], picking: false,
      zoom: 1, panX: 0, panY: 0, mdMode: "rendered"
    }, opts || {});
  }
  function winTitle(w) {
    const name = w.path ? base(w.path) : "";
    return (w.picking ? "Choose File · " : "") + "Files" + (name ? " · " + name : "");
  }
  function windowShell(w) {
    const el = document.createElement("div");
    el.className = "window app-window fm-win" + (w.id === MAIN_ID ? " front" : "");
    el.id = w.id; el.dataset.win = w.id;
    el.innerHTML =
      '<div class="titlebar"><button class="tbox close" type="button" aria-label="Close"></button>' +
      '<div class="stripe"></div><div class="title" data-role="title"></div><div class="stripe"></div>' +
      '<button class="tbox zoom" type="button" aria-label="Zoom"></button>' +
      '<button class="tbox shade" type="button" aria-label="Collapse"></button></div>' +
      '<div class="win-frame app-frame">' +
      (w.kind === "browser" ?
        '<div class="app-menubar" role="menubar">' +
        ["file", "edit", "view", "favorites", "help"].map((m) =>
          '<button class="menu-title" type="button" role="menuitem" aria-haspopup="menu" aria-expanded="false" data-menu="' + m + '">' +
          m[0].toUpperCase() + m.slice(1) + "</button>").join("") + "</div>" +
        '<div class="app-bar fm-toolbar">' +
        '<button class="ghost ico" type="button" data-act="toggle-sidebar" title="Show or hide the Favorites sidebar" aria-label="Sidebar">' + iconSidebar() + "</button>" +
        '<button class="ghost ico" type="button" data-act="back" title="Back (Command-[)" aria-label="Back">' + iconArrow() + "</button>" +
        '<button class="ghost ico" type="button" data-act="up" title="Up (Command-Up)" aria-label="Up">' + iconUp() + "</button>" +
        '<span class="bar-sep"></span><input type="text" class="fm-addr" data-role="addr" aria-label="Address" spellcheck="false">' +
        '<span class="sp"></span><span class="fm-pick-hint" data-role="pick-hint" hidden>Choose a file. Escape cancels.</span></div>' +
        '<div class="fm-body"><div class="fm-side" data-role="side"><div class="side-head">Favorites</div>' +
        '<div class="listbox fm-favlist" data-role="favlist" tabindex="0" role="listbox" aria-label="Favorites"></div></div>' +
        '<div class="fm-view" data-role="view" tabindex="0"></div></div>' :
        '<div class="pv-bar">' +
        '<button class="ghost ico" type="button" data-act="pv-out" title="Zoom Out" aria-label="Zoom Out">−</button>' +
        '<button class="ghost ico" type="button" data-act="pv-in" title="Zoom In" aria-label="Zoom In">+</button>' +
        '<button class="ghost" type="button" data-act="pv-fit">Fit</button>' +
        '<button class="ghost" type="button" data-act="pv-one">1:1</button>' +
        '<span class="sp"></span><span class="pv-label" data-role="pv-label"></span></div>' +
        '<div class="pv-body" data-role="pvbody" tabindex="0"></div>') +
      (w.kind === "browser" ? '<div class="fm-uploads" data-role="uploads" hidden></div>' : "") +
      '<svg class="grow-box" width="15" height="15" viewBox="0 0 15 15" shape-rendering="crispEdges" aria-hidden="true">' +
      '<rect width="15" height="15" fill="#ccc"/><path fill="#000" d="M0 0h15v1H0zM0 1h1v14H0z"/>' +
      '<path fill="#777" d="M10 5h1v1h-1zM9 6h1v1H9zM8 7h1v1H8zM7 8h1v1H7zM6 9h1v1H6zM12 7h1v1h-1zM11 8h1v1h-1z"/></svg>' +
      "</div>";
    return el;
  }
  function iconSidebar() { return '<svg width="14" height="14" viewBox="0 0 14 14" shape-rendering="crispEdges" aria-hidden="true"><path fill="currentColor" d="M1 1h12v1H1zM1 2h1v11H1zM3 2h1v4H3zM3 8h1v4H3zM5 2h8v1H5zM5 8h8v1H5z"/></svg>'; }
  function iconArrow() { return '<svg width="14" height="14" viewBox="0 0 14 14" shape-rendering="crispEdges" aria-hidden="true"><path fill="currentColor" d="M6 2h1v1H6zM5 3h1v1H5zM4 4h1v1H4zM3 5h1v1H3zM2 6h1v1H2zM1 7h1v1H1zM2 8h1v1H2zM3 9h1v1H3zM4 10h1v1H4zM5 11h1v1H5zM6 12h1v1H6z"/></svg>'; }
  function iconUp() { return '<svg width="14" height="14" viewBox="0 0 14 14" shape-rendering="crispEdges" aria-hidden="true"><path fill="currentColor" d="M7 1h1v1H7zM6 2h2v1H6zM5 3h3v1H5zM4 4h5v1H4zM3 5h7v1H3zM6 6h2v7H6z"/></svg>'; }
  function triSvg(open) {
    return '<svg viewBox="0 0 12 12" shape-rendering="crispEdges" aria-hidden="true">' +
      (open ? '<path fill="#000" d="M2 3h8v1H2zM3 4h6v1H3zM4 5h4v1H4zM5 6h2v1H5zM6 7h1v3H6z"/><path fill="#888" d="M2 10h8v1H2zM3 11h6v1H3z"/>'
            : '<path fill="#000" d="M4 2h1v1H4zM5 3h1v1H5zM6 4h1v1H6zM7 5h1v1H7zM8 6h1v1H8zM7 7h1v1H7zM6 8h1v1H6zM5 9h1v1H5zM4 10h1v1H4z"/><path fill="#bbb" d="M1 5h3v1H1zM2 6h2v1H2z"/>') + "</svg>";
  }

  function createBrowser(id, path, opts) {
    const w = newState(id, "browser", path, opts);
    const el = id === MAIN_ID ? $("#win-main") : windowShell(w);
    w.el = el;
    if (id !== MAIN_ID) {
      el.classList.add("sub-win");
      const c = folderCascade++ % 6;
      el.style.left = (140 + c * 26) + "px"; el.style.top = (70 + c * 26) + "px";
      el.style.width = "760px"; el.style.height = "540px";
      $("#fm-windows").appendChild(el);
    }
    wins.set(id, w);
    wireWindow(w);
    renderBrowser(w);
    return w;
  }
  function createPreview(path) {
    const existing = [...wins.values()].find((w) => w.kind === "preview" && kOf(w.path) === kOf(path));
    if (existing) { focusWin(existing); return existing; }
    const previews = [...wins.values()].filter((w) => w.kind === "preview");
    if (previews.length >= 3) { dialogAlert("Too Many Previews", "Close a preview window before opening another. Three may be open at once."); return null; }
    const id = "fm-pv-" + (++previewSeq);
    const w = newState(id, "preview", path);
    const el = windowShell(w);
    el.classList.add("preview-win", "sub-win");
    w.el = el;
    const c = previewSeq % 6;
    el.style.left = (170 + c * 26) + "px"; el.style.top = (90 + c * 26) + "px";
    $("#fm-windows").appendChild(el);
    wins.set(id, w); wireWindow(w); renderPreview(w); focusWin(w);
    return w;
  }
  function focusWin(w) {
    $$("#fm-windows .fm-win").forEach((e) => e.classList.remove("front"));
    $("#win-main").classList.remove("front");
    w.el.classList.add("front");
    activeWin = w.id;
  }
  let activeWin = MAIN_ID;

  /* ---------- browsing ---------- */
  function sortedEntries(w) {
    let list = childrenOf(w.path);
    if (!prefs.showHidden) list = list.filter((n) => !n.name.startsWith("."));
    const col = w.sort.col, dir = w.sort.dir;
    list.sort((a, b) => {
      if (col === "name" && isDir(a) !== isDir(b)) return isDir(a) ? -1 : 1;
      let x, y;
      if (col === "size") { x = isDir(a) ? -1 : a.size; y = isDir(b) ? -1 : b.size; }
      else if (col === "mtime") { x = a.mtime; y = b.mtime; }
      else if (col === "kind") { x = kindOf(a); y = kindOf(b); }
      else { x = a.name.toLowerCase(); y = b.name.toLowerCase(); }
      return (x < y ? -1 : x > y ? 1 : 0) * dir;
    });
    return list;
  }
  function flatEntries(w) {
    const out = [];
    function walk(list, depth) {
      list.forEach((n) => {
        out.push({ node: n, depth: depth });
        if (isDir(n) && w.expanded.has(kOf(n.path))) walk(childrenOf(n.path).filter((c) => prefs.showHidden || !c.name.startsWith(".")), depth + 1);
      });
    }
    walk(sortedEntries(w), 0);
    return out;
  }
  function navigate(w, path, push) {
    if (push && w.path && kOf(path) !== kOf(w.path)) { w.back.push(w.path); if (w.back.length > 30) w.back = w.back.slice(-30); }
    w.path = path; w.selected.clear(); w.anchor = null; w.expanded.clear();
    renderBrowser(w);
  }
  function goBack(w) { if (!w.back.length) return; navigate(w, w.back.pop(), false); }
  function goUp(w) { if (!w.path) return; navigate(w, parentOf(w.path), false); }
  function openEntry(w, n) {
    if (!n) return;
    if (isDir(n) || n.kind === "root") { navigate(w, n.path, true); return; }
    if (w.picking) {
      w.picking = false; renderBrowser(w);
      dialogAlert("File Chosen", "Selected: " + n.path + "\n(The Converter app would receive this path.)");
      return;
    }
    if (isText(n) || /\.(pdf|docx|png|jpe?g|gif|svg|mp3|mp4)$/i.test(n.name)) createPreview(n.path);
    else dialogAlert("Cannot Preview", "There is no preview for " + n.name + ".\nUse Download instead.");
  }

  /* ---------- rendering ---------- */
  function renderBrowser(w) {
    if (!w.el.isConnected) return;
    w.el.querySelector('[data-role="title"]').textContent = winTitle(w);
    const addr = w.el.querySelector('[data-role="addr"]');
    if (addr && document.activeElement !== addr) addr.value = displayPath(w.path);
    const pick = w.el.querySelector('[data-role="pick-hint"]'); if (pick) pick.hidden = !w.picking;
    w.el.classList.toggle("no-side", !prefs.showFavoritesSidebar || w.id !== MAIN_ID);
    const back = w.el.querySelector('[data-act="back"]'), up = w.el.querySelector('[data-act="up"]');
    if (back) back.disabled = !w.back.length;
    if (up) up.disabled = !w.path;
    const view = w.el.querySelector('[data-role="view"]');
    if (view) {
      const top = view.scrollTop, left = view.scrollLeft;
      renderView(w);
      view.scrollTop = top; view.scrollLeft = left;
    }
    renderFavorites(); renderUploads(w);
  }
  function renderView(w) {
    const view = w.el.querySelector('[data-role="view"]');
    if (!view) return;
    view.innerHTML = w.view === "icons" ? iconsHTML(w) : listHTML(w);
  }
  function iconsHTML(w) {
    const list = sortedEntries(w);
    return '<div class="fm-icons">' + list.map((n) =>
      '<div class="fm-item' + (w.selected.has(kOf(n.path)) ? " sel" : "") + (clipboard && clipboard.mode === "cut" && clipboard.paths.some((p) => kOf(p) === kOf(n.path)) ? " cut" : "") +
      '" data-path="' + esc(n.path) + '" tabindex="-1">' + icon(n, 32) + '<span class="nm">' + esc(n.name) + "</span></div>").join("") +
      '<div class="fm-band" hidden></div></div>';
  }
  function listHTML(w) {
    const cols = [["name", "Name"], ["size", "Size"], ["mtime", "Modified"], ["kind", "Kind"]];
    const head = cols.map(([id, label]) =>
      '<th class="c-' + id + (w.sort.col === id ? " sorted" : "") + '" data-col="' + id + '">' + label +
      (w.sort.col === id ? '<span class="arw">' + (w.sort.dir > 0 ? "▲" : "▼") + "</span>" : "") + "</th>").join("");
    const rows = flatEntries(w).map(({ node: n, depth }) => {
      const canExpand = isDir(n) && childrenOf(n.path).length > 0;
      const open = w.expanded.has(kOf(n.path));
      const name = '<span class="cell-name" style="padding-left:' + (depth * 24) + 'px">' +
        (canExpand ? '<span class="fm-tri" data-tri="' + esc(n.path) + '">' + triSvg(open) + "</span>" : '<span class="fm-tri"></span>') +
        icon(n, 16) + "<span>" + esc(n.name) + "</span></span>";
      return '<tr data-path="' + esc(n.path) + '" class="' + (w.selected.has(kOf(n.path)) ? "sel " : "") +
        (clipboard && clipboard.mode === "cut" && clipboard.paths.some((p) => kOf(p) === kOf(n.path)) ? "cut" : "") + '">' +
        '<td class="c-name">' + name + "</td><td class=\"c-size\">" + sizeText(n) + "</td>" +
        '<td class="c-date">' + fmtDate(n.mtime) + "</td><td class=\"c-kind\">" + kindOf(n) + "</td></tr>";
    }).join("");
    return '<table class="fm-tbl"><thead><tr>' + head + "</tr></thead><tbody>" + rows + "</tbody></table>";
  }
  function renderFavorites() {
    wins.forEach((w) => {
      if (w.kind !== "browser") return;
      const box = w.el.querySelector('[data-role="favlist"]');
      if (!box) return;
      box.innerHTML = favorites.map((p) =>
        '<div class="fav-item" role="option" data-path="' + esc(p) + '"><span class="fav-ico">' + icon(p, 16) +
        '</span><span class="fav-txt">' + esc(base(p) || p) + "</span></div>").join("");
    });
  }
  function renderUploads(w) {
    const box = w.el.querySelector('[data-role="uploads"]');
    if (!box) return;
    box.hidden = !w.uploads.length;
    box.innerHTML = w.uploads.map((u, i) =>
      '<div class="up-row" data-up="' + i + '"><span class="up-name">' + esc(u.name) + "</span>" +
      '<span class="up-bar"><i style="width:' + Math.round(u.pct) + '%"></i></span>' +
      '<span class="up-pct">' + (u.state === "waiting" ? "Waiting" : u.state === "done" ? "Done" : Math.round(u.pct) + "%") + "</span>" +
      (u.state === "done" || u.state === "stopped" ? '<span class="up-hold"></span>' :
        '<button class="ghost sm" type="button" data-act="up-stop" data-i="' + i + '">Stop</button>') + "</div>").join("");
  }

  /* ---------- selection ---------- */
  function pathsInOrder(w) { return flatEntries(w).map((e) => kOf(e.node.path)); }
  function setSelected(w, keys, anchor) { w.selected = new Set(keys); if (anchor !== undefined) w.anchor = anchor; renderView(w); }
  function clickSelect(w, path, e) {
    const order = pathsInOrder(w), k = kOf(path);
    if (e.shiftKey && w.anchor) {
      const a = order.indexOf(kOf(w.anchor)), b = order.indexOf(k);
      if (a >= 0 && b >= 0) { const lo = Math.min(a, b), hi = Math.max(a, b); setSelected(w, order.slice(lo, hi + 1)); return; }
    }
    if (e.ctrlKey || e.metaKey) {
      const s = new Set(w.selected); s.has(k) ? s.delete(k) : s.add(k);
      setSelected(w, [...s], path); return;
    }
    setSelected(w, [k], path);
  }
  function selectedNodes(w) { return [...w.selected].map((k) => FS.get(k)).filter(Boolean); }

  /* ---------- dialogs ---------- */
  function showDialog(html, opts) {
    opts = opts || {};
    return new Promise((resolve) => {
      const veil = document.createElement("div");
      veil.className = "veil on";
      veil.innerHTML = '<div class="dlg ' + (opts.cls || "") + '" role="dialog" aria-modal="true">' + html + "</div>";
      $("#fm-dialogs").appendChild(veil);
      function done(v) { if (!veil.isConnected) return; veil.remove(); resolve(v); }
      veil.addEventListener("pointerdown", (e) => { if (e.target === veil) done(opts.cancelValue === undefined ? null : opts.cancelValue); });
      veil.addEventListener("keydown", (e) => {
        if (e.key === "Escape" && !opts.noEsc) { e.preventDefault(); done(opts.cancelValue === undefined ? null : opts.cancelValue); }
      });
      if (opts.wire) opts.wire(veil, done);
      const f = veil.querySelector("[data-autofocus]");
      if (f) { f.focus(); if (f.select) f.select(); }
    });
  }
  function dialogAlert(title, msg) {
    return showDialog("<h2>" + esc(title) + '</h2><p class="note">' + esc(msg).replace(/\n/g, "<br>") +
      '</p><div class="btns"><button class="ghost default" type="button" data-d="ok" data-autofocus>OK</button></div>',
      { wire: (v, done) => v.querySelector('[data-d="ok"]').addEventListener("click", () => done(true)) });
  }
  function confirmDlg(title, msg, cancelDefault) {
    return showDialog("<h2>" + esc(title) + '</h2><p class="note">' + esc(msg) + "</p>" +
      '<div class="btns"><button class="ghost' + (cancelDefault ? " default" : "") + '" type="button" data-d="no" data-autofocus>Cancel</button>' +
      '<button class="ghost' + (cancelDefault ? "" : " default") + '" type="button" data-d="yes">OK</button></div>',
      { wire: (v, done) => { v.querySelector('[data-d="no"]').addEventListener("click", () => done(false)); v.querySelector('[data-d="yes"]').addEventListener("click", () => done(true)); } });
  }
  function promptDlg(title, label, initial) {
    return showDialog("<h2>" + esc(title) + '</h2><div class="fields"><label><span>' + esc(label) +
      '</span><input type="text" data-d="v" value="' + esc(initial || "") + '" data-autofocus></label></div>' +
      '<div class="err-note" data-d="err" hidden></div>' +
      '<div class="btns"><button class="ghost" type="button" data-d="no">Cancel</button>' +
      '<button class="ghost default" type="button" data-d="yes">OK</button></div>',
      { wire: (v, done) => {
        const input = v.querySelector('[data-d="v"]');
        const ok = () => { const val = input.value.trim(); if (!val || /[\\/]|^\.\.?$/.test(val)) {
          const err = v.querySelector('[data-d="err"]'); err.hidden = false; err.textContent = "Enter a name without path separators."; return; } done(val); };
        v.querySelector('[data-d="no"]').addEventListener("click", () => done(null));
        v.querySelector('[data-d="yes"]').addEventListener("click", ok);
        input.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); ok(); } });
      } });
  }
  function toast(msg) {
    let t = $("#fm-toast");
    if (!t) { t = document.createElement("div"); t.id = "fm-toast"; document.body.appendChild(t); }
    t.textContent = msg; t.classList.add("on");
    clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove("on"), 2200);
  }

  /* ---------- menus ---------- */
  let ctx = { win: MAIN_ID, paths: [] };
  const menuApi = {};
  let ctxMenu, favMenu;
  function row(label, act, opts) { return Object.assign({ label: label, act: act }, opts || {}); }
  function menuFor(w) {
    const sel = selectedNodes(w), one = sel.length === 1 ? sel[0] : null;
    const atRoot = !w.path;
    return {
      file: () => [
        row("New Folder…", () => newFolder(w), { dis: atRoot }),
        row("New Text File…", () => newTextFile(w), { dis: atRoot }),
        row("Upload File…", () => pickUpload(w), { dis: atRoot }),
        "-",
        row("Open with Editor", () => openInEditor(one), { dis: !one || !isText(one) }),
        row("Print…", () => printFile(one), { dis: !one || one.kind !== "file" }),
        row("Extract…", () => archiveDlg("extract", [one]), { dis: !one || !isArchive(one) }),
        row("Compress…", () => archiveDlg("compress", sel), { dis: !sel.length || atRoot }),
        "-",
        row("Get Info…", () => getInfo(one || nodeOf(w.path)), { dis: !one && atRoot })
      ],
      edit: () => [
        row("Cut", () => cutCopy(w, "cut"), { dis: !sel.length || atRoot }),
        row("Copy", () => cutCopy(w, "copy"), { dis: !sel.length || atRoot }),
        row("Paste", () => paste(w), { dis: !clipboard || !w.path || kOf(clipboard.from) === kOf(w.path) }),
        row("Select All", () => selectAll(w)),
        "-",
        row("Delete…", () => deleteItems(w, sel), { dis: !sel.length })
      ],
      view: () => [
        row("View as Icons", () => { prefs.viewMode = "icons"; savePrefs(); wins.forEach((x) => { if (x.kind === "browser") { x.view = "icons"; renderBrowser(x); } }); }, { check: w.view === "icons" }),
        row("View as List", () => { prefs.viewMode = "list"; savePrefs(); wins.forEach((x) => { if (x.kind === "browser") { x.view = "list"; renderBrowser(x); } }); }, { check: w.view === "list" }),
        "-",
        row("Show Hidden Files", () => { prefs.showHidden = !prefs.showHidden; savePrefs(); wins.forEach((x) => { if (x.kind === "browser") renderBrowser(x); }); }, { check: prefs.showHidden }),
        row("Refresh", () => renderBrowser(w))
      ],
      favorites: () => [
        row(prefs.showFavoritesSidebar ? "Hide Favorites Sidebar" : "Show Favorites Sidebar", () => toggleSidebar(), { dis: w.id !== MAIN_ID }),
        "-",
        ...(favorites.length ? favorites.map((p) => row(base(p) || p, () => openFolderWindow(p), { title: p })) : [row("No Favorites Yet", null, { dis: true })]),
        "-",
        row(w.path && favorites.some((p) => kOf(p) === kOf(w.path)) ? "Remove Current Folder" : "Add Current Folder",
          () => toggleFavorite([w.path]), { dis: !w.path })
      ],
      help: () => [
        row("Simulate Choose File…", () => { w.picking = !w.picking; renderBrowser(w); }, { check: w.picking }),
        row("Night Desk", () => { document.documentElement.classList.toggle("night"); }, { check: document.documentElement.classList.contains("night") }),
        "-",
        row("About Files", () => dialogAlert("About Files", "A static Platinum demo of the Files application.\nAll files live in this page."))
      ]
    };
  }
  function buildMenus() {
    $$(".menu-title").forEach((btn) => {
      const key = btn.dataset.menu, el = $("#menu-" + key);
      menuApi[key] = platinumMenu(el, {
        button: btn,
        fill: () => {
          const w = wins.get(activeWin) || wins.get(MAIN_ID);
          el.replaceChildren(...menuFor(w)[key]().map(platinumMenu.row));
        },
        opened: () => btn.classList.add("open"), closed: () => btn.classList.remove("open")
      });
    });
    ctxMenu = platinumMenu($("#menu-ctx"), {
      fill: () => {
        const w = wins.get(ctx.win) || wins.get(MAIN_ID);
        $("#menu-ctx").replaceChildren(...ctxRows(w).map(platinumMenu.row));
      }
    });
    favMenu = platinumMenu($("#menu-fav"), {});
  }
  function ctxRows(w) {
    if (ctx.paths.length) {
      const list = ctx.paths.map((p) => FS.get(kOf(p))).filter(Boolean);
      const one = list.length === 1 ? list[0] : null;
      return [
        ...(one ? [row(one.kind === "dir" || one.kind === "root" ? "Open" : "Open", () => openEntry(w, one))] : []),
        row("Open with Editor", () => openInEditor(one), { dis: !one || !isText(one) }),
        row("Download", () => download(list.filter((n) => n.kind === "file")), { dis: !list.some((n) => n.kind === "file") }),
        row("Print…", () => printFile(one), { dis: !one || one.kind !== "file" }),
        row("Extract…", () => archiveDlg("extract", [one]), { dis: !one || !isArchive(one) }),
        row("Compress…", () => archiveDlg("compress", list), { dis: !list.length }),
        "-",
        row("Cut", () => cutCopy(w, "cut")), row("Copy", () => cutCopy(w, "copy")),
        row(one && favorites.some((p) => kOf(p) === kOf(one.path)) ? "Remove from Favorites" : "Add to Favorites",
          () => toggleFavorite(list.filter((n) => isDir(n)).map((n) => n.path)), { dis: !list.some((n) => isDir(n)) }),
        "-",
        row("Get Info…", () => getInfo(one), { dis: !one }),
        row("Rename…", () => renameItem(w, one), { dis: !one }),
        row(list.length > 1 ? "Delete " + list.length + " Items…" : "Delete…", () => deleteItems(w, list))
      ];
    }
    return [
      row("New Folder…", () => newFolder(w), { dis: !w.path }),
      row("New Text File…", () => newTextFile(w), { dis: !w.path }),
      row("Upload File…", () => pickUpload(w), { dis: !w.path }),
      "-",
      row("Paste", () => paste(w), { dis: !clipboard || kOf(clipboard.from) === kOf(w.path) }),
      row(w.path && favorites.some((p) => kOf(p) === kOf(w.path)) ? "Remove Current Folder from Favorites" : "Add Current Folder to Favorites",
        () => toggleFavorite([w.path]), { dis: !w.path }),
      "-",
      row("Refresh", () => renderBrowser(w)),
      row("Open Parent Folder", () => goUp(w), { dis: !w.path })
    ];
  }
  function openContext(w, x, y, paths) {
    ctx = { win: w.id, paths: paths || [] };
    ctxMenu.at(x, y, { min: 190 });
  }

  /* ---------- file operations ---------- */
  let clipboard = null;
  function refreshAll() { wins.forEach((w) => { if (w.kind === "browser") renderBrowser(w); }); }
  function rebaseAll(oldPath, newPath) {
    rebase(oldPath, newPath);
    const ok = kOf(oldPath);
    wins.forEach((w) => {
      if (w.kind !== "browser") return;
      const nk = kOf(w.path);
      if (nk === ok || nk.startsWith(ok + B)) { w.path = newPath + nk.slice(ok.length); w.selected.clear(); w.back = []; renderBrowser(w); }
    });
  }
  function toggleSidebar() { prefs.showFavoritesSidebar = !prefs.showFavoritesSidebar; savePrefs(); refreshAll(); }
  async function toggleFavorite(paths) {
    const paths2 = [...new Set(paths.filter(Boolean))];
    if (!paths2.length) return;
    const allIn = paths2.every((p) => favorites.some((f) => kOf(f) === kOf(p)));
    if (allIn) {
      const ok = await confirmDlg("Remove Favorite", "Remove " + paths2.length + (paths2.length > 1 ? " folders" : " folder") + " from Favorites?", true);
      if (!ok) return;
      favorites = favorites.filter((f) => !paths2.some((p) => kOf(p) === kOf(f)));
    } else favorites = [...new Set([...favorites, ...paths2])].slice(0, 100);
    saveFavorites();
  }
  function safeId(s) { return "fm-folder-" + String(s).replace(/[^A-Za-z0-9]/g, (c) => "_" + c.charCodeAt(0).toString(36)); }
  function openFolderWindow(path) {
    const id = safeId(path);
    if (wins.has(id)) { focusWin(wins.get(id)); return; }
    createBrowser(id, path);
  }
  async function newFolder(w) {
    const name = await promptDlg("New Folder", "Name:", "untitled folder");
    if (!name) return;
    const p = joinPath(w.path, name);
    if (exists(p)) { dialogAlert("New Folder Failed", "An item named " + name + " already exists."); return; }
    put(p, "dir"); refreshAll();
  }
  async function newTextFile(w) {
    const name = await promptDlg("New Text File", "Name:", "untitled.txt");
    if (!name) return;
    const p = joinPath(w.path, name);
    if (exists(p)) { dialogAlert("New Text File Failed", "An item named " + name + " already exists (409)."); return; }
    put(p, "file", { ext: name.includes(".") ? name.split(".").pop().toLowerCase() : "", size: 0, content: "" });
    refreshAll();
  }
  async function renameItem(w, n) {
    if (!n || n.kind === "root") return;
    const name = await promptDlg("Rename", "New name:", n.name);
    if (!name || name === n.name) return;
    const p = joinPath(parentOf(n.path), name);
    if (exists(p)) { dialogAlert("Rename Failed", "An item named " + name + " already exists."); return; }
    const ext = name.includes(".") ? name.split(".").pop().toLowerCase() : "";
    rebaseAll(n.path, p);
    FS.get(kOf(p)).ext = ext;
    refreshAll();
  }
  async function deleteItems(w, list) {
    const items = [...new Map(list.map((n) => [kOf(n.path), n])).values()].filter((n) => n.kind !== "root");
    if (!items.length) return;
    const ok = await confirmDlg("Delete", items.length > 1 ? "Delete these " + items.length + " items? This cannot be undone." : "Delete “" + items[0].name + "”? This cannot be undone.", true);
    if (!ok) return;
    items.forEach((n) => {
      const k = kOf(n.path);
      [...FS.values()].forEach((x) => { if (x.key === k || x.key.startsWith(k + B)) FS.delete(x.key); });
      favorites = favorites.filter((f) => kOf(f) !== k && !kOf(f).startsWith(k + B));
    });
    saveFavorites();
    w.selected.clear(); refreshAll();
  }
  function cutCopy(w, mode) {
    const list = selectedNodes(w);
    if (!list.length) return;
    clipboard = { mode: mode, from: w.path, paths: list.map((n) => n.path) };
    refreshAll();
  }
  async function paste(w) {
    if (!clipboard || !w.path || kOf(clipboard.from) === kOf(w.path)) return;
    const dest = w.path, dk = kOf(dest), newPaths = [];
    for (const src of clipboard.paths) {
      const sk = kOf(src);
      if (dk === sk || dk.startsWith(sk + B)) { dialogAlert("Paste Failed", "Cannot paste a folder into itself."); return; }
      const target = joinPath(dest, uniqueName(dest, base(src)));
      if (clipboard.mode === "cut") { rebaseAll(src, target); }
      else cloneTree(src, target);
      newPaths.push(kOf(target));
    }
    if (clipboard.mode === "cut") clipboard = null;
    w.selected = new Set(newPaths);
    refreshAll();
  }
  function selectAll(w) { w.selected = new Set(pathsInOrder(w)); renderView(w); }
  function download(list) {
    list.forEach((n) => {
      const blob = new Blob([n.content || "(" + n.name + " — binary demo content)"], { type: "text/plain" });
      const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = n.name; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    });
    toast("Downloaded " + list.length + (list.length > 1 ? " files" : " file"));
  }
  async function getInfo(n) {
    if (!n) return;
    const rows = [["Kind", kindOf(n)], ["Size", sizeText(n)], ["Modified", fmtDate(n.mtime)],
      ["Permissions", n.mode], ["Path", n.path]];
    showDialog("<h2>" + esc(n.name) + "</h2><div class=\"prop\">" + rows.map(([k, v]) =>
      '<b>' + k + "</b><span" + (k === "Path" ? ' class="path"' : "") + ">" + esc(v) + "</span>").join("") +
      '</div><div class="note" data-d="copied" hidden>Copied ✓</div>' +
      '<div class="btns"><button class="ghost default" type="button" data-d="ok" data-autofocus>OK</button></div>',
      { wire: (v, done) => {
        v.querySelector('[data-d="ok"]').addEventListener("click", () => done(true));
        v.querySelector(".path").addEventListener("click", () => {
          const t = v.querySelector('[data-d="copied"]'); t.hidden = false;
          if (navigator.clipboard) navigator.clipboard.writeText(n.path).catch(() => {});
          setTimeout(() => { t.hidden = true; }, 1500);
        });
      } });
  }
  function printFile(n) {
    if (!n || n.kind !== "file") return;
    showDialog("<h2>Print “" + esc(n.name) + "”</h2><div class=\"fields\">" +
      '<label><span>Printer</span><select data-d="printer"><option>office-laser</option><option>studio-ink</option><option>PDF to file</option></select></label>' +
      '<label><span>Paper size</span><select data-d="paper"><option>Letter</option><option>A4</option><option>Legal</option></select></label>' +
      '<label><span>Color mode</span><select data-d="color"><option>Color</option><option>Black and White</option></select></label>' +
      '<label><span>Pages (e.g. 1-3,5)</span><input type="text" data-d="pages" value="All" data-autofocus></label></div>' +
      '<div class="err-note" data-d="err" hidden></div>' +
      '<div class="btns"><button class="ghost" type="button" data-d="no">Cancel</button>' +
      '<button class="ghost default" type="button" data-d="yes">Print</button></div>',
      { wire: (v, done) => {
        v.querySelector('[data-d="no"]').addEventListener("click", () => done(null));
        v.querySelector('[data-d="yes"]').addEventListener("click", () => {
          const pages = v.querySelector('[data-d="pages"]').value.trim();
          if (pages !== "All" && !/^\d+(-\d*)?(,\d+(-\d*)?)*$/.test(pages)) {
            const err = v.querySelector('[data-d="err"]'); err.hidden = false; err.textContent = "Use a page range such as 1-3,5."; return;
          }
          done({ printer: v.querySelector('[data-d="printer"]').value });
        });
      } }).then((r) => { if (r) toast("Print Job Submitted — " + r.printer); });
  }
  function openInEditor(n) {
    if (!n || !isText(n)) return;
    window.open("code-editor.html?file=" + encodeURIComponent(n.name), "_blank", "noopener");
    toast("Opened " + n.name + " in Code Editor");
  }

  /* ---------- archive (compress / extract), one request with progress frames ---------- */
  function archiveDlg(mode, list) {
    const items = [...new Map(list.map((n) => [kOf(n.path), n])).values()].filter(Boolean);
    const src = items[0];
    if (!src) return;
    const extract = mode === "extract";
    const suggested = extract ? src.name.replace(/\.(zip|tar\.gz|tgz)$/i, "") : base(src.name).replace(/\.[^.]+$/, "") + ".zip";
    const html = "<h2>" + (extract ? "Extract “" : "Compress ") + esc(src.name) + (extract ? "”" : (items.length > 1 ? " and " + (items.length - 1) + " more" : "")) + "</h2>" +
      '<div class="fields">' +
      (extract ? '<label><span>Extract to (folder)</span><input type="text" data-d="dest" value="' + esc(joinPath(parentOf(src.path), suggested)) + '" data-autofocus></label>'
        : '<label><span>Format</span><select data-d="fmt"><option>zip</option><option>tar.gz</option></select></label>' +
          '<label><span>Save As</span><input type="text" data-d="dest" value="' + esc(suggested) + '" data-autofocus></label>' +
          '<label><span>Where</span><input type="text" data-d="where" value="' + esc(parentOf(src.path)) + '"></label>') +
      '<label class="check"><input type="checkbox" data-d="fail"> Simulate a failure (error frame)</label></div>' +
      '<div class="stage" data-d="stage">Ready.</div>' +
      '<div class="progress-line"><span class="bar"><i data-d="bar" style="width:0%"></i></span><span class="pct" data-d="pct">0%</span></div>' +
      '<div class="err-note" data-d="err" hidden></div>' +
      '<div class="btns"><button class="ghost" type="button" data-d="no">Cancel</button>' +
      (extract ? '<button class="ghost" type="button" data-d="show" hidden>Show in Files</button>' : "") +
      '<button class="ghost default" type="button" data-d="yes">Start</button></div>';
    showDialog(html, { cls: "wide", wire: (v, done) => {
      const bar = v.querySelector('[data-d="bar"]'), pct = v.querySelector('[data-d="pct"]'), stage = v.querySelector('[data-d="stage"]'), err = v.querySelector('[data-d="err"]');
      let timer = 0, running = false;
      const stop = () => { clearInterval(timer); running = false; };
      v.querySelector('[data-d="no"]').addEventListener("click", () => { stop(); done(null); });
      v.addEventListener("keydown", (e) => { if (e.key === "Escape" && running) e.stopPropagation(); });
      v.querySelector('[data-d="yes"]').addEventListener("click", async () => {
        const dest = v.querySelector('[data-d="dest"]').value.trim();
        if (!dest || (/[\\/]/.test(base(dest)) && extract)) { err.hidden = false; err.textContent = "Enter a destination folder."; return; }
        const srcPath = extract ? dest : joinPath(v.querySelector('[data-d="where"]').value.trim(), dest);
        if (extract && exists(srcPath)) {
          const ok = await confirmDlg("Confirm Replace", "The folder " + base(srcPath) + " already exists. Replace it?", true);
          if (!ok) return;
        }
        err.hidden = true; running = true;
        const fail = v.querySelector('[data-d="fail"]').checked;
        let p = 0, step = 0;
        const stages = ["Reading…", "Counting items…", extract ? "Extracting…" : "Compressing…"];
        timer = setInterval(() => {
          step++;
          if (step === 2) stage.textContent = stages[1];
          if (step === 4) stage.textContent = stages[2] + " " + base(src.name);
          p = Math.min(100, p + 9 + Math.floor(Math.random() * 7));
          if (fail && p > 42) {
            stop(); err.hidden = false;
            err.innerHTML = "<b>EXTRACT_FAILED (simulated)</b><br>The archive could not be read. Check the file and try again.";
            stage.textContent = "Failed."; v.querySelector('[data-d="yes"]').textContent = "Try Again"; return;
          }
          bar.style.width = p + "%"; pct.textContent = p + "%";
          if (p >= 100) {
            stop(); stage.textContent = "Done.";
            if (extract) {
              [...FS.values()].filter((x) => x.key === kOf(srcPath) || x.key.startsWith(kOf(srcPath) + B)).forEach((x) => FS.delete(x.key));
              put(srcPath, "dir"); put(joinPath(srcPath, "README.txt"), "file", { ext: "txt", size: 212, content: "Extracted from " + src.name + "." });
              put(joinPath(srcPath, "src"), "dir");
              const show = v.querySelector('[data-d="show"]'); if (show) { show.hidden = false; show.addEventListener("click", () => { done(null); const m = wins.get(MAIN_ID); navigate(m, srcPath, true); focusWin(m); }); }
            } else {
              const ext = v.querySelector('[data-d="fmt"]').value;
              const name = dest.replace(/\.(zip|tar\.gz)$/i, "") + (ext === "zip" ? ".zip" : ".tar.gz");
              put(joinPath(parentOf(srcPath), name), "file", { ext: ext === "zip" ? "zip" : "gz", size: Math.round(src.size * .6) + 1024 });
              refreshAll();
            }
            v.querySelector('[data-d="yes"]').disabled = true;
          }
        }, 130);
      });
    } });
  }

  /* ---------- uploads (XHR-shaped progress, cancel, conflict, drag & drop) ---------- */
  function pickUpload(w) { const inp = $("#fm-file-input"); inp.value = ""; inp.click(); }
  function uploadFiles(w, files) {
    [...files].forEach((file) => {
      const target = joinPath(w.path, file.name);
      let overwrite = true;
      if (exists(target)) {
        // The real app asks before overwriting; the answer is awaited below.
        confirmDlg("Confirm Replace", "A file named " + file.name + " already exists. Replace it?", true).then((ok) => { if (ok) addUpload(w, file); });
      } else addUpload(w, file);
      void overwrite;
    });
  }
  function addUpload(w, file) {
    const t = { name: file.name, size: file.size, pct: 0, state: "waiting", timer: 0 };
    w.uploads.push(t); renderUploads(w);
    t.timer = setTimeout(() => {
      if (!w.el.isConnected) return;
      t.state = "going"; renderUploads(w);
      t.timer = setInterval(() => {
        t.pct = Math.min(100, t.pct + 8 + Math.random() * 14);
        renderUploads(w);
        if (t.pct >= 100) {
          clearInterval(t.timer); t.state = "done";
          const ext = file.name.includes(".") ? file.name.split(".").pop().toLowerCase() : "";
          const target = joinPath(w.path, file.name);
          if (!exists(target)) put(target, "file", { ext: ext, size: file.size, mtime: Date.now() });
          if (/\.(txt|md|js|css|json|html?|log|csv)$/i.test(file.name) && file.text) file.text().then((s) => { const n = nodeOf(target); if (n) n.content = s.slice(0, 200000); }).catch(() => {});
          refreshAll();
          setTimeout(() => { w.uploads = w.uploads.filter((x) => x !== t); renderUploads(w); }, 1200);
        }
      }, 140);
    }, 320);
  }
  function stopUpload(w, i) {
    const t = w.uploads[i]; if (!t) return;
    clearTimeout(t.timer); clearInterval(t.timer); t.state = "stopped";
    w.uploads.splice(i, 1); renderUploads(w);
  }

  /* ---------- previews ---------- */
  function imageSvg(name) {
    let h = 0; for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) | 0;
    const cols = ["#333399", "#cc3333", "#1f9e33", "#ccf", "#6666cc"];
    let bands = "";
    for (let i = 0; i < 7; i++) {
      const y = 30 + i * 38, hh = 12 + (Math.abs(h >> i) % 22);
      bands += '<rect x="40" y="' + y + '" width="' + (180 + (Math.abs(h >> (i + 3)) % 240)) + '" height="' + hh + '" fill="' + cols[i % cols.length] + '"/>';
    }
    return '<svg width="480" height="320" viewBox="0 0 480 320" shape-rendering="crispEdges">' +
      '<rect width="480" height="320" fill="#16162e"/>' + bands +
      '<rect x="40" y="30" width="400" height="260" fill="none" stroke="#808080"/>' +
      '<text x="52" y="56" fill="#eee" font-family="monospace" font-size="13">' + esc(base(name)) + "</text></svg>";
  }
  function tinyMarkdown(src) {
    const lines = esc(src).split("\n"); let out = "", inCode = false;
    lines.forEach((ln) => {
      if (/^```/.test(ln)) { out += inCode ? "</pre>" : "<pre>"; inCode = !inCode; return; }
      if (inCode) { out += ln + "\n"; return; }
      if (/^#\s/.test(ln)) out += "<h1>" + ln.replace(/^#\s/, "") + "</h1>";
      else if (/^##\s/.test(ln)) out += "<h2>" + ln.replace(/^##\s/, "") + "</h2>";
      else if (/^[-*]\s/.test(ln)) out += "<div>• " + ln.replace(/^[-*]\s/, "") + "</div>";
      else out += "<p>" + ln.replace(/\*\*(.+?)\*\*/g, "<b>$1</b>").replace(/`(.+?)`/g, "<code>$1</code>") + "</p>";
    });
    if (inCode) out += "</pre>";
    return out;
  }
  function applyPreview(w) {
    const body = w.el.querySelector('[data-role="pvbody"]');
    const label = w.el.querySelector('[data-role="pv-label"]');
    if (!body) return;
    if (label) label.textContent = Math.round(w.zoom * 100) + "%";
    if (w.isImage) {
      const svg = body.querySelector("svg");
      if (svg) { svg.style.transform = "translate(" + w.panX + "px," + w.panY + "px) scale(" + w.zoom + ")"; svg.style.fontSize = ""; }
    } else body.style.fontSize = Math.max(9, Math.min(24, 12 * w.zoom)) + "px";
  }
  function renderPreview(w) {
    const n = nodeOf(w.path);
    const body = w.el.querySelector('[data-role="pvbody"]');
    const bar = w.el.querySelector(".pv-bar");
    const old = bar.querySelector('[data-act="pv-md"]'); if (old) old.remove();
    w.el.querySelector('[data-role="title"]').textContent = (n ? n.name : "Preview") + " — Preview";
    w.isImage = false;
    if (!n) { body.className = "pv-body"; body.innerHTML = '<div class="pv-placeholder">The file is no longer available.</div>'; return; }
    if (/\.(png|jpe?g|gif|svg)$/i.test(n.name)) {
      w.isImage = true; body.className = "pv-body canvas"; body.innerHTML = imageSvg(n.name);
    } else if (/\.md$/i.test(n.name)) {
      body.className = "pv-body md";
      const b = document.createElement("button"); b.type = "button"; b.className = "ghost"; b.dataset.act = "pv-md";
      b.textContent = w.mdMode === "rendered" ? "Source" : "Rendered";
      bar.insertBefore(b, bar.querySelector(".sp"));
      body.innerHTML = w.mdMode === "rendered" ? tinyMarkdown(n.content) : '<pre>' + esc(n.content) + "</pre>";
    } else if (/\.pdf$/i.test(n.name)) {
      body.className = "pv-body"; body.innerHTML = '<div class="pv-placeholder"><b>PDF document</b><br>' + esc(n.name) + "<br>In the desktop this opens in the built-in PDF viewer.</div>";
    } else if (/\.docx$/i.test(n.name)) {
      body.className = "pv-body"; body.innerHTML = '<div class="pv-placeholder"><b>Word document</b><br>' + esc(n.name) + "<br>In the desktop this opens in DocxPreview.</div>";
    } else {
      body.className = "pv-body pre"; body.innerHTML = "<pre>" + esc(n.content || "(binary content)") + "</pre>";
    }
    applyPreview(w);
  }
  function setZoom(w, z) { w.zoom = Math.max(.05, Math.min(16, z)); applyPreview(w); }

  /* ---------- wiring ---------- */
  function wireWindow(w) {
    const el = w.el;
    el.addEventListener("pointerdown", () => { activeWin = w.id; });
    el.querySelector(".tbox.close").addEventListener("click", () => {
      if (w.kind === "browser" && w.picking) w.picking = false;
      wins.delete(w.id); el.remove();
      if (w.id === MAIN_ID) location.href = "index.html";
      activeWin = MAIN_ID;
    });
    el.querySelector(".tbox.zoom").addEventListener("click", () => el.classList.toggle("zoomed"));
    el.querySelector(".tbox.shade").addEventListener("click", () => el.classList.toggle("shaded"));
    el.addEventListener("click", (e) => {
      const act = e.target.closest("[data-act]");
      if (!act || !el.contains(act)) return;
      const a = act.dataset.act;
      if (a === "toggle-sidebar") toggleSidebar();
      else if (a === "back") goBack(w);
      else if (a === "up") goUp(w);
      else if (a === "up-stop") stopUpload(w, Number(act.dataset.i));
      else if (a === "pv-out") setZoom(w, w.zoom / 1.25);
      else if (a === "pv-in") setZoom(w, w.zoom * 1.25);
      else if (a === "pv-fit") { w.zoom = 1; w.panX = w.panY = 0; applyPreview(w); }
      else if (a === "pv-one") { w.zoom = 1; w.panX = w.panY = 0; applyPreview(w); }
      else if (a === "pv-md") { w.mdMode = w.mdMode === "rendered" ? "source" : "rendered"; renderPreview(w); }
    });
    if (w.kind !== "browser") {
      const body = el.querySelector('[data-role="pvbody"]');
      body.addEventListener("wheel", (e) => {
        if (!(e.ctrlKey || e.metaKey)) return;
        e.preventDefault(); setZoom(w, w.zoom * (e.deltaY < 0 ? 1.1 : .9));
      }, { passive: false });
      body.addEventListener("dblclick", () => { w.zoom = w.zoom === 1 ? 2 : 1; w.panX = w.panY = 0; applyPreview(w); });
      let pan = null;
      body.addEventListener("pointerdown", (e) => { if (w.isImage && w.zoom > 1) pan = { x: e.clientX, y: e.clientY, px: w.panX, py: w.panY }; });
      document.addEventListener("pointermove", (e) => {
        if (!pan || !el.isConnected) return; w.panX = pan.px + e.clientX - pan.x; w.panY = pan.py + e.clientY - pan.y; applyPreview(w);
      });
      document.addEventListener("pointerup", () => { pan = null; });
      return;
    }
    const addr = el.querySelector('[data-role="addr"]');
    addr.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); navigate(w, addr.value.trim(), true); addr.blur(); } });
    const fav = el.querySelector('[data-role="favlist"]');
    fav.addEventListener("click", (e) => { const item = e.target.closest(".fav-item"); if (item) navigate(w, item.dataset.path, true); });
    fav.addEventListener("contextmenu", (e) => {
      const item = e.target.closest(".fav-item"); e.preventDefault();
      const p = item ? item.dataset.path : w.path;
      favMenu.o.fill = () => $("#menu-fav").replaceChildren(...[
        row("Open", () => navigate(w, p, true), { dis: !p }),
        row("Open in New Window", () => openFolderWindow(p), { dis: !p }),
        row("Remove from Favorites…", () => toggleFavorite([p]))
      ].map(platinumMenu.row));
      favMenu.at(e.clientX, e.clientY, { min: 170 });
    });
    const view = el.querySelector('[data-role="view"]');
    view.addEventListener("click", (e) => {
      if (w._swallowClick) { w._swallowClick = false; return; }
      const tri = e.target.closest("[data-tri]");
      if (tri) {
        const k = kOf(tri.dataset.tri);
        w.expanded.has(k) ? w.expanded.delete(k) : w.expanded.add(k);
        _iconOpen = w.expanded; renderView(w); return;
      }
      const th = e.target.closest("th[data-col]");
      if (th) { const c = th.dataset.col; w.sort.dir = w.sort.col === c ? -w.sort.dir : 1; w.sort.col = c; renderView(w); return; }
      const item = e.target.closest("[data-path]");
      if (!item) { if (!w._banded) setSelected(w, []); return; }
      clickSelect(w, item.dataset.path, e);
      if (matchMedia("(pointer: coarse)").matches) {
        const k = kOf(item.dataset.path);
        if (w._tap && w._tap.k === k && Date.now() - w._tap.t < 350) { w._tap = null; openEntry(w, FS.get(k)); }
        else w._tap = { k: k, t: Date.now() };
      }
    });
    view.addEventListener("dblclick", (e) => {
      if (matchMedia("(pointer: coarse)").matches) return;
      const item = e.target.closest("[data-path]");
      if (item && !e.target.closest("[data-tri]")) openEntry(w, FS.get(kOf(item.dataset.path)));
    });
    view.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      const item = e.target.closest("[data-path]");
      let paths;
      if (item) {
        const k = kOf(item.dataset.path);
        paths = w.selected.has(k) ? [...w.selected] : [k];
        if (!w.selected.has(k)) setSelected(w, [k]);
      } else { paths = []; setSelected(w, []); }
      openContext(w, e.clientX, e.clientY, paths);
    });
    view.addEventListener("keydown", (e) => {
      if (!["ArrowDown", "ArrowUp", "Enter"].includes(e.key)) return;
      e.preventDefault();
      const order = pathsInOrder(w);
      if (e.key === "Enter") { const k = [...w.selected][0]; if (k) openEntry(w, FS.get(k)); return; }
      let i = order.indexOf([...w.selected][0]);
      i = e.key === "ArrowDown" ? Math.min(order.length - 1, i + 1) : Math.max(0, i - 1);
      if (order[i]) { setSelected(w, [order[i]], order[i]); view.querySelector('[data-path="' + CSS.escape(order[i]) + '"]')?.scrollIntoView({ block: "nearest" }); }
    });
    wireBand(w, view);
    const hasFiles = (e) => e.dataTransfer && [...(e.dataTransfer.types || [])].includes("Files");
    ["dragenter", "dragover"].forEach((ev) => el.addEventListener(ev, (e) => { if (hasFiles(e)) { e.preventDefault(); e.dataTransfer.dropEffect = "copy"; el.style.outline = "2px dotted #333399"; } }));
    ["dragleave", "dragend"].forEach((ev) => el.addEventListener(ev, () => { el.style.outline = ""; }));
    el.addEventListener("drop", (e) => { if (!hasFiles(e)) return; e.preventDefault(); el.style.outline = ""; uploadFiles(w, [...e.dataTransfer.files]); });
  }
  function wireBand(w, view) {
    let start = null, base = null, banding = false;
    el_listen(view, "pointerdown", (e) => {
      if (w.view !== "icons" || e.button !== 0) return;
      start = { x: e.clientX, y: e.clientY }; base = new Set(w.selected); banding = false;
    });
    document.addEventListener("pointermove", (e) => {
      if (!start || !view.isConnected) return;
      const dx = e.clientX - start.x, dy = e.clientY - start.y;
      if (!banding && Math.hypot(dx, dy) <= 4) return;
      banding = true; w._banded = true;
      const icons = view.querySelector(".fm-icons"); if (!icons) return;
      let band = icons.querySelector(".fm-band");
      if (!band) { band = document.createElement("div"); band.className = "fm-band"; icons.appendChild(band); }
      band.hidden = false;
      const vr = view.getBoundingClientRect();
      const x1 = Math.min(start.x, e.clientX), x2 = Math.max(start.x, e.clientX);
      const y1 = Math.min(start.y, e.clientY), y2 = Math.max(start.y, e.clientY);
      band.style.left = (x1 - vr.left + view.scrollLeft) + "px";
      band.style.top = (y1 - vr.top + view.scrollTop) + "px";
      band.style.width = (x2 - x1) + "px"; band.style.height = (y2 - y1) + "px";
      const hits = [...icons.querySelectorAll(".fm-item")].filter((it) => {
        const r = it.getBoundingClientRect();
        return !(r.right < x1 || r.left > x2 || r.bottom < y1 || r.top > y2);
      }).map((it) => kOf(it.dataset.path));
      let next;
      if (e.shiftKey) next = [...new Set([...base, ...hits])];
      else if (e.ctrlKey || e.metaKey) next = [...new Set([...base.filter((k) => !hits.includes(k)), ...hits.filter((k) => !base.has(k))])];
      else next = hits;
      const same = next.length === w.selected.size && next.every((k) => w.selected.has(k));
      if (!same) {
        w.selected = new Set(next);
        [...icons.querySelectorAll(".fm-item")].forEach((it) => it.classList.toggle("sel", w.selected.has(kOf(it.dataset.path))));
      }
    });
    document.addEventListener("pointerup", () => {
      if (banding) { const icons = view.querySelector(".fm-icons"), b = icons && icons.querySelector(".fm-band"); if (b) b.hidden = true; w._swallowClick = true; }
      start = null; banding = false;
      setTimeout(() => { w._banded = false; }, 0);
    });
    el_listen(view, "keydown", (e) => { if (e.key === "Escape" && banding) { w.selected = new Set(base); renderView(w); start = null; banding = false; } });
  }
  function el_listen(el, name, fn) { el.addEventListener(name, fn); }

  /* ---------- global shortcuts ---------- */
  document.addEventListener("keydown", (e) => {
    const w = wins.get(activeWin) || wins.get(MAIN_ID);
    if (!w) return;
    if (w.kind === "preview") {
      const k = e.key;
      if ((e.ctrlKey || e.metaKey) && ["+", "-", "0", "9"].includes(k)) {
        e.preventDefault();
        if (k === "+") setZoom(w, w.zoom * 1.25);
        else if (k === "-") setZoom(w, w.zoom / 1.25);
        else { w.zoom = k === "0" ? 1 : 2; w.panX = w.panY = 0; applyPreview(w); }
      }
      return;
    }
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || e.target.isContentEditable;
    if (typing) return;
    const mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
    if (mod && e.key === "[") { e.preventDefault(); goBack(w); }
    else if (mod && e.key === "ArrowUp") { e.preventDefault(); goUp(w); }
    else if (mod && k === "c") { e.preventDefault(); cutCopy(w, "copy"); }
    else if (mod && k === "x") { e.preventDefault(); cutCopy(w, "cut"); }
    else if (mod && k === "v") { e.preventDefault(); paste(w); }
    else if (mod && k === "a") { e.preventDefault(); selectAll(w); }
    else if ((mod && e.key === "Backspace") || e.key === "Delete") { e.preventDefault(); deleteItems(w, selectedNodes(w)); }
    else if (e.key === "Escape" && w.picking) { w.picking = false; renderBrowser(w); }
  });

  /* ---------- boot ---------- */
  buildMenus();
  createBrowser(MAIN_ID, "");
  $("#fm-file-input").addEventListener("change", (e) => {
    const w = wins.get(activeWin) || wins.get(MAIN_ID);
    if (w && w.kind === "browser") uploadFiles(w, [...e.target.files]);
    e.target.value = "";
  });
})();
