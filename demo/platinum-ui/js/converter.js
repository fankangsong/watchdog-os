/* Converter — static HEIC → JPEG demo. Behaviour mirrors web/apps/converter/:
   landing → pick a HEIC/HEIF → convert (HEIC decode is simulated) → save next
   to the original, with overwrite confirm and cancel. All state lives on this
   page; no server, no network. The shared platinum/menu.js and dialog.js
   blocks supply menu behaviour and the dialog Tab trap. */
(function () {
  "use strict";

  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => Array.prototype.slice.call((r || document).querySelectorAll(s));

  const ICON = "../../web/assets/icons/converter.svg";
  const PREFS_KEY = "pt-converter-prefs";

  // Sample "files" standing in for the Files window's pick mode.
  const PICKS = [
    { name: "IMG_2048.HEIC", path: "/Photos/IMG_2048.HEIC", size: 3_821_056, mtime: "Today, 9:41 AM", ok: true },
    { name: "IMG_2047.HEIF", path: "/Photos/IMG_2047.HEIF", size: 2_485_760, mtime: "Yesterday, 6:02 PM", ok: true },
    { name: "Portrait.HEIC", path: "/Photos/Portrait.HEIC", size: 5_996_544, mtime: "Nov 28, 4:03 PM", ok: true },
    { name: "notes.txt", path: "/Documents/notes.txt", size: 2048, mtime: "Nov 27, 11:40 PM", ok: false },
    { name: "screenshot.png", path: "/Desktop/screenshot.png", size: 684_000, mtime: "Nov 26, 8:21 AM", ok: false }
  ];
  const QUALITY = {
    high: { label: "High", value: 0.92 },
    medium: { label: "Medium", value: 0.8 },
    low: { label: "Low", value: 0.6 }
  };

  const el = {
    win: $("#win-main"),
    title: $('[data-role="title"]'),
    toolbar: $('[data-role="toolbar"]'),
    landing: $('[data-role="landing"]'),
    filewrap: $('[data-role="filewrap"]'),
    fileName: $('[data-role="file-name"]'),
    filePath: $('[data-role="file-path"]'),
    fileSub: $('[data-role="file-sub"]'),
    warn: $('[data-role="warn"]'),
    convert: $('[data-act="convert"]'),
    progress: $('[data-role="progress"]'),
    progressName: $('[data-role="progress-name"]'),
    statusLeft: $('[data-role="status-left"]'),
    statusRight: $('[data-role="status-right"]'),
    quality: $("#conv-quality"),
    pickVeil: $("#pick-veil"),
    pickList: $('[data-role="pick-list"]'),
    existsVeil: $("#exists-veil"),
    existsMsg: $('[data-role="exists-msg"]'),
    alertVeil: $("#alert-veil"),
    alertBody: $('[data-role="alert-body"]'),
    help: $("#win-help")
  };

  const state = {
    picked: null,          // PICKS entry or null
    quality: loadQuality(),
    job: null,             // file name while converting
    summary: null,         // { text, error }
    pickSel: 0,
    overwrite: false,      // set when the confirm's Overwrite is chosen
    simFail: false,        // Help → Simulate Failure
    timer: null
  };
  const api = {};          // menu instances

  function loadQuality() {
    try {
      const v = JSON.parse(localStorage.getItem(PREFS_KEY) || "{}").quality;
      return QUALITY[v] ? v : "high";
    } catch { return "high"; }
  }
  function saveQuality() {
    try { localStorage.setItem(PREFS_KEY, JSON.stringify({ quality: state.quality })); } catch {}
  }

  function fmtBytes(n) {
    if (n < 1024) return n + " bytes";
    if (n < 1024 * 1024) return Math.round(n / 1024) + " K";
    return (n / 1024 / 1024).toFixed(1) + " MB";
  }
  function isHeic(name) { return /\.(heic|heif)$/i.test(name || ""); }
  function jpgName(name) { return name.replace(/\.(heic|heif)$/i, ".jpg"); }
  function parentOf(p) { const i = p.lastIndexOf("/"); return i < 0 ? "" : p.slice(0, i); }
  function joinPath(dir, name) { return dir ? dir + "/" + name : name; }
  function canConvert() { return !!state.picked && state.picked.ok && isHeic(state.picked.name) && !state.job; }

  // ---- render ------------------------------------------------------------
  function render() {
    const p = state.picked;
    el.title.textContent = p ? "Converter · " + p.name : "Converter";
    el.toolbar.hidden = !p;
    el.landing.hidden = !!p || !!state.job;
    el.filewrap.hidden = !p || !!state.job;
    el.progress.hidden = !state.job;

    if (p) {
      el.fileName.textContent = p.name;
      el.filePath.textContent = p.path;
      el.fileSub.textContent = fmtBytes(p.size) + " · Modified " + p.mtime;
      el.warn.hidden = p.ok && isHeic(p.name);
      el.convert.disabled = !canConvert();
    }
    if (state.job) el.progressName.textContent = state.job;

    const left = state.job
      ? "Converting " + state.job + "…"
      : state.summary
        ? state.summary.text
        : p ? "Ready" : "No file selected";
    el.statusLeft.textContent = left;
    el.statusLeft.classList.toggle("err", !!(state.summary && state.summary.error));
    el.statusRight.textContent = "JPEG · " + QUALITY[state.quality].label;
    el.quality.value = state.quality;
    refreshMenus();
  }

  // ---- file picker -------------------------------------------------------
  function renderPickList() {
    el.pickList.replaceChildren.apply(el.pickList, PICKS.map((f, i) => {
      const row = document.createElement("div");
      row.className = "conv-pick-row" + (i === state.pickSel ? " sel" : "");
      row.setAttribute("role", "option");
      row.setAttribute("aria-selected", i === state.pickSel ? "true" : "false");
      row.dataset.i = String(i);
      const img = document.createElement("img");
      img.src = ICON; img.alt = ""; img.width = 16; img.height = 16;
      const nm = document.createElement("span");
      nm.className = "pnm"; nm.textContent = f.name;
      const kind = document.createElement("span");
      kind.className = "pkind";
      kind.textContent = isHeic(f.name) ? "HEIC picture" : "Not supported";
      row.append(img, nm, kind);
      return row;
    }));
  }
  function showVeil(v) { v.classList.add("on"); v.setAttribute("aria-hidden", "false"); }
  function hideVeil(v) { v.classList.remove("on"); v.setAttribute("aria-hidden", "true"); }
  function openPicker() {
    state.pickSel = 0;
    renderPickList();
    showVeil(el.pickVeil);
    el.pickList.focus();
  }
  function chooseAt(i) {
    state.picked = PICKS[i];
    state.summary = null;
    state.overwrite = false;
    hideVeil(el.pickVeil);
    render();
  }

  // ---- convert -----------------------------------------------------------
  function startConvert(overwrite) {
    if (!canConvert() && !overwrite) return;
    const p = state.picked;
    if (!p) return;
    const out = jpgName(p.name);

    if (overwrite !== true) {
      // A saved JPEG already exists for the first picture until overwritten.
      const existed = p.name === "IMG_2048.HEIC" && !state.overwrite;
      if (existed) {
        el.existsMsg.textContent = "“" + out + "” already exists in " + parentOf(p.path) + ". Overwrite it?";
        showVeil(el.existsVeil);
        return;
      }
    }

    state.job = out;
    state.summary = null;
    render();
    clearTimeout(state.timer);
    state.timer = setTimeout(() => {
      state.timer = null;
      const failed = state.simFail;
      state.simFail = false;
      state.job = null;
      if (failed) {
        state.summary = { text: "Conversion failed", error: true };
        el.alertBody.textContent = "Could not decode “" + p.name + "”. The picture may be damaged or use an unsupported HEIC profile.";
        render();
        showVeil(el.alertVeil);
      } else {
        state.overwrite = true;
        state.summary = { text: "Saved " + joinPath(parentOf(p.path), out), error: false };
        render();
      }
    }, 2600);
  }
  function cancelJob() {
    if (!state.job) return;
    clearTimeout(state.timer);
    state.timer = null;
    state.job = null;
    state.summary = { text: "Conversion canceled", error: false };
    render();
  }

  // ---- menus -------------------------------------------------------------
  function row(label, act, opts) { return Object.assign({ label: label, act: act }, opts || {}); }
  function menuFor(key) {
    const p = state.picked;
    if (key === "file") return [
      row("Choose File…", openPicker, { dis: !!state.job }),
      row("Convert…", () => startConvert(false), { dis: !canConvert() }),
      "-",
      row("Close Window", () => dispatchClose())
    ];
    return [
      row("Converter Help…", () => { el.help.hidden = false; }),
      row("Night Desk", () => document.documentElement.classList.toggle("night"),
        { check: document.documentElement.classList.contains("night") }),
      row("Simulate Failure", () => { state.simFail = true; },
        { check: state.simFail, dis: !p || !isHeic(p.name) || !p.ok }),
      "-",
      row("About Converter", () => {
        el.alertBody.textContent = "A static Platinum demo of the HEIC → JPEG converter. All files live in this page.";
        showVeil(el.alertVeil);
      })
    ];
  }
  function buildMenus() {
    $$(".menu-title").forEach(btn => {
      const key = btn.dataset.menu;
      const box = $("#menu-" + key);
      api[key] = platinumMenu(box, {
        button: btn,
        fill: () => box.replaceChildren.apply(box, menuFor(key).map(platinumMenu.row)),
        opened: () => btn.classList.add("open"),
        closed: () => btn.classList.remove("open")
      });
    });
  }
  function refreshMenus() { /* rows are rebuilt on open via fill(); nothing to cache */ }

  function dispatchClose() {
    // In the static demo a "close" returns to the index; keep it harmless here.
    el.win.classList.toggle("shaded");
  }

  // ---- wiring ------------------------------------------------------------
  function wire() {
    document.addEventListener("click", e => {
      const b = e.target.closest("[data-act]");
      if (b) {
        switch (b.dataset.act) {
          case "choose": openPicker(); break;
          case "convert": startConvert(false); break;
          case "cancel": cancelJob(); break;
          case "pick-cancel": hideVeil(el.pickVeil); break;
          case "pick-open": chooseAt(state.pickSel); break;
          case "exists-cancel": hideVeil(el.existsVeil); break;
          case "exists-ok":
            hideVeil(el.existsVeil);
            state.overwrite = true;
            startConvert(true);
            break;
          case "alert-ok": hideVeil(el.alertVeil); break;
          case "help-close": el.help.hidden = true; break;
        }
        return;
      }
      const tbox = e.target.closest(".tbox");
      if (tbox) {
        if (tbox.classList.contains("close")) el.win.classList.toggle("shaded");
        else if (tbox.classList.contains("zoom")) el.win.classList.toggle("zoomed");
        else if (tbox.classList.contains("shade")) el.win.classList.toggle("shaded");
        return;
      }
      const prow = e.target.closest(".conv-pick-row");
      if (prow) {
        state.pickSel = Number(prow.dataset.i);
        renderPickList();
      }
    });

    el.pickList.addEventListener("dblclick", e => {
      const prow = e.target.closest(".conv-pick-row");
      if (prow) chooseAt(Number(prow.dataset.i));
    });
    el.pickList.addEventListener("keydown", e => {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        const step = e.key === "ArrowDown" ? 1 : -1;
        state.pickSel = Math.max(0, Math.min(PICKS.length - 1, state.pickSel + step));
        renderPickList();
        const on = el.pickList.querySelector(".conv-pick-row.sel");
        if (on) on.scrollIntoView({ block: "nearest" });
      } else if (e.key === "Enter") {
        e.preventDefault();
        chooseAt(state.pickSel);
      }
    });
    el.quality.addEventListener("change", () => {
      state.quality = el.quality.value;
      saveQuality();
      render();
    });

    // Real shortcuts: ⌘O choose, ⌘E convert. Skip when typing. Menus/dialogs
    // own Escape (menu.js and dialog.js); handle only the shortcuts here.
    document.addEventListener("keydown", e => {
      const t = e.target;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
      const mod = e.metaKey || e.ctrlKey;
      if (!mod || e.altKey) return;
      if (e.key === "o" || e.key === "O") { e.preventDefault(); openPicker(); }
      else if (e.key === "e" || e.key === "E") { e.preventDefault(); startConvert(false); }
    });
  }

  buildMenus();
  wire();
  render();
})();
