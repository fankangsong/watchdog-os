/* Code Editor — behaviour for the static Platinum demo.
   No build step, no CDN: the code field is a textarea over a highlighted
   mirror, kept in step by identical padding, font and line height. The
   File/Edit/View/Help menus, the dialogs and their Tab trap are the shared
   blocks in platinum/menu.js and platinum/dialog.js, never copied here. */
(function () {
  "use strict";
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const input = $("#code-input");
  const hl = $("#code-hl");
  const area = $("#code-area");
  const langSel = $("#lang");
  const sizeSel = $("#fontsize");
  const wrapChk = $("#wrap");
  const nightChk = $("#night");
  const findBar = $("#find-bar");
  const findTextEl = $("#find-text");
  const findCount = $("#find-count");
  const stPos = $("#st-pos");
  const stLang = $("#st-lang");
  const stFile = $("#st-file");
  const modDot = $("#mod-dot");
  const winTitle = $("#win-title");

  /* ---------- language rules: small, honest colouring for the sample files ---------- */
  const JS_WORDS = ("const let var function return if else for while do switch case break continue " +
    "class extends new import export from default async await try catch finally throw typeof " +
    "instanceof delete in of this super true false null undefined void yield static get set").split(" ");
  const TS_WORDS = JS_WORDS.concat("interface type enum readonly implements public private protected declare as keyof namespace abstract satisfies".split(" "));
  const PY_WORDS = ("def class return if elif else for while in not and or import from as with try except finally " +
    "raise pass break continue lambda yield global nonlocal assert del is None True False self").split(" ");
  const CSS_WORDS = "important media supports keyframes from to import charset".split(" ");
  const LANGS = {
    javascript: { label: "JavaScript", line: ["//"], block: [["/*", "*/"]], quotes: ["\"", "'", "`"], words: JS_WORDS },
    typescript: { label: "TypeScript", line: ["//"], block: [["/*", "*/"]], quotes: ["\"", "'", "`"], words: TS_WORDS },
    python: { label: "Python", line: ["#"], block: [['"""', '"""'], ["'''", "'''"]], triple: true, quotes: ["\"", "'"], words: PY_WORDS },
    html: { label: "HTML", block: [["<!--", "-->"]], quotes: ["\"", "'"], tagMode: true },
    css: { label: "CSS", block: [["/*", "*/"]], quotes: ["\"", "'"], words: CSS_WORDS, propMode: true, hex: true },
    json: { label: "JSON", quotes: ["\""], words: ["true", "false", "null"], jsonMode: true },
    markdown: { label: "Markdown", mdMode: true },
    text: { label: "Plain Text" }
  };
  const langKey = () => LANGS[langSel.value] ? langSel.value : "text";
  const langForPath = (p) => {
    const m = /\.(js|mjs|cjs|jsx|ts|mts|tsx|py|html?|css|json|md|markdown)$/i.exec(p || "");
    if (!m) return "text";
    const e = m[1].toLowerCase();
    if (e === "jsx" || e === "mjs" || e === "cjs") return "javascript";
    if (e === "mts" || e === "cts" || e === "tsx") return "typescript";
    if (e === "htm") return "html";
    if (e === "markdown") return "markdown";
    return e;
  };

  /* ---------- sample documents kept in this page (the demo has no host FS) ---------- */
  const SAMPLES = [
    { name: "hello.js", lang: "javascript", text: input.value },
    { name: "styles.css", lang: "css", text: [
      "/* The Platinum tokens, written as a style sheet. */",
      ":root {",
      "  --black: #262626;",
      "  --g300: #ddd;",
      "  --hl: #333399;",
      "}",
      "",
      ".window {",
      "  background: var(--g300);",
      "  border: 1px solid var(--black);",
      "  box-shadow: 2px 2px 0 var(--black);",
      "}"
    ].join("\n") },
    { name: "index.html", lang: "html", text: [
      "<!-- A window, the way the desk writes it. -->",
      "<div class=\"window\">",
      "  <div class=\"titlebar\">",
      "    <div class=\"title\">Code Editor</div>",
      "  </div>",
      "  <div class=\"win-frame\">",
      "    <p>Hello, Platinum!</p>",
      "  </div>",
      "</div>"
    ].join("\n") },
    { name: "config.json", lang: "json", text: [
      "{",
      "  \"look\": \"Platinum\",",
      "  \"scheme\": \"auto\",",
      "  \"wrap\": false,",
      "  \"fontSize\": 12,",
      "  \"recent\": [\"hello.js\", \"styles.css\"]",
      "}"
    ].join("\n") },
    { name: "setup.py", lang: "python", text: [
      "# A small installer, Python style.",
      "from pathlib import Path",
      "",
      "def install(target):",
      "    path = Path(target)",
      "    if not path.exists():",
      "        path.mkdir(parents=True)",
      "    print(f\"Ready: {path}\")",
      "    return True",
      "",
      "install(\"./build\")"
    ].join("\n") },
    { name: "README.md", lang: "markdown", text: [
      "# Code Editor",
      "",
      "A Platinum-style text editor for **code**.",
      "",
      "- Line numbers stay with their line when Wrap is on",
      "- Language colouring follows the desk's own ink",
      "- Files here are samples kept in the page",
      "",
      "> This is a static design demo."
    ].join("\n") }
  ];

  /* ---------- highlighting ---------- */
  const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const isWord = (c) => !!c && /[A-Za-z0-9_$]/.test(c);
  function special(c, cfg) {
    if (c === undefined) return true;
    if (/[A-Za-z0-9_$"'`/#<>=:-]/.test(c)) return true;
    return !!(cfg.hex && c === "#");
  }

  /* marks is a Uint8Array of characters to wrap in <mark class="find">. */
  function marked(s, start, marks) {
    if (!marks) return esc(s);
    let out = "", i = 0;
    while (i < s.length) {
      const on = marks[start + i] === 1;
      let j = i + 1;
      while (j < s.length && (marks[start + j] === 1) === on) j++;
      const piece = esc(s.slice(i, j));
      out += on ? '<mark class="find">' + piece + "</mark>" : piece;
      i = j;
    }
    return out;
  }
  /* A newline is emitted outside any span, so splitting the result by \n
     always gives one valid fragment per visual line. */
  function emit(text, cls, start, marks) {
    const pieces = text.split("\n");
    let out = "", pos = start;
    pieces.forEach((piece, k) => {
      if (k) out += "\n";
      if (piece) {
        const body = marked(piece, pos, marks);
        out += cls ? '<span class="' + cls + '">' + body + "</span>" : body;
      }
      pos += piece.length + 1;
    });
    return out;
  }

  function scan(src, cfg, marks) {
    let i = 0, out = "";
    const n = src.length;
    while (i < n) {
      const c = src[i];
      let done = false;
      // line comments
      for (const p of cfg.line || []) {
        if (src.startsWith(p, i)) {
          let j = src.indexOf("\n", i);
          if (j < 0) j = n;
          out += emit(src.slice(i, j), "tok-com", i, marks);
          i = j; done = true; break;
        }
      }
      if (done) continue;
      // block comments
      for (const pair of cfg.block || []) {
        if (src.startsWith(pair[0], i)) {
          let j = src.indexOf(pair[1], i + pair[0].length);
          j = j < 0 ? n : j + pair[1].length;
          out += emit(src.slice(i, j), "tok-com", i, marks);
          i = j; done = true; break;
        }
      }
      if (done) continue;
      // strings, triple quoted first where the language has them
      let quote = null, qlen = 0;
      for (const q of cfg.quotes || []) {
        const len = cfg.triple && src.startsWith(q.repeat(3), i) ? 3 : 1;
        if (src.startsWith(q.repeat(len), i)) { quote = q; qlen = len; break; }
      }
      if (quote) {
        let j = i + qlen;
        while (j < n) {
          if (src[j] === "\\") { j += 2; continue; }
          if (src.startsWith(quote.repeat(qlen), j)) { j += qlen; break; }
          j++;
        }
        out += emit(src.slice(i, Math.min(j, n)), "tok-str", i, marks);
        i = Math.min(j, n); continue;
      }
      // a CSS hex colour
      if (cfg.hex && c === "#") {
        const h = /^#[0-9a-fA-F]{3,8}\b/.exec(src.slice(i));
        if (h) { out += emit(h[0], "tok-num", i, marks); i += h[0].length; continue; }
      }
      // HTML tags and attributes
      if (cfg.tagMode) {
        if (c === "<" && /[A-Za-z!/]/.test(src[i + 1] || "")) {
          let j = i + 1;
          if (src[j] === "/") j++;
          while (j < n && /[\w:-]/.test(src[j])) j++;
          out += emit(src.slice(i, j), "tok-tag", i, marks);
          i = j; continue;
        }
        if (c === ">") { out += emit(">", "tok-tag", i, marks); i++; continue; }
        const att = /^[\w:-]+(?==)/.exec(src.slice(i));
        if (att) { out += emit(att[0], "tok-att", i, marks); i += att[0].length; continue; }
      }
      // a property name / JSON key: a word followed by a colon
      if (cfg.propMode || cfg.jsonMode) {
        const w = /^[\w$-]+/.exec(src.slice(i));
        if (w && /^\s*:/.test(src.slice(i + w[0].length))) {
          out += emit(w[0], cfg.jsonMode ? "tok-str" : "tok-prop", i, marks);
          i += w[0].length; continue;
        }
      }
      // numbers
      if (/[0-9]/.test(c) && !(i > 0 && isWord(src[i - 1]))) {
        const num = /^(?:0[xX][0-9a-fA-F]+|\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/.exec(src.slice(i));
        out += emit(num[0], "tok-num", i, marks);
        i += num[0].length; continue;
      }
      // identifiers and keywords
      const word = /^[A-Za-z_$][\w$]*/.exec(src.slice(i));
      if (word) {
        const cls = cfg.words && cfg.words.indexOf(word[0]) >= 0 ? "tok-kw" : "";
        out += emit(word[0], cls, i, marks);
        i += word[0].length; continue;
      }
      // plain run up to the next token start
      let j = i + 1;
      while (j < n && !special(src[j], cfg)) j++;
      out += emit(src.slice(i, j), "", i, marks);
      i = j;
    }
    return out;
  }

  function markdown(src, marks) {
    let offset = 0;
    return src.split("\n").map((line) => {
      const start = offset;
      offset += line.length + 1;
      if (/^#{1,6}\s/.test(line)) return '<span class="tok-head">' + marked(line, start, marks) + "</span>";
      let out = "", i = 0;
      while (i < line.length) {
        if (line[i] === "`") {
          const j = line.indexOf("`", i + 1);
          if (j > i) {
            out += '<span class="tok-str">' + marked(line.slice(i, j + 1), start + i, marks) + "</span>";
            i = j + 1; continue;
          }
        }
        if (line[i] === "*" && line[i + 1] === "*") {
          const j = line.indexOf("**", i + 2);
          if (j > i) {
            out += marked(line.slice(i, j + 2), start + i, marks);
            i = j + 2; continue;
          }
        }
        out += marked(line[i], start + i, marks);
        i++;
      }
      return out;
    }).join("\n");
  }

  function findMarks(src, query) {
    if (!query) return { arr: null, count: 0 };
    const arr = new Uint8Array(src.length);
    const hay = src.toLowerCase(), needle = query.toLowerCase();
    let from = 0, count = 0;
    while (needle && from <= hay.length) {
      const at = hay.indexOf(needle, from);
      if (at < 0) break;
      for (let k = at; k < at + needle.length; k++) arr[k] = 1;
      count++; from = at + needle.length;
    }
    return { arr, count };
  }

  /* ---------- editor state ---------- */
  const doc = { name: "hello.js", saved: input.value };
  let hist = [input.value], hi = 0, histTimer = 0;

  function render() {
    const src = input.value;
    const q = findTextEl.value.trim();
    const found = findMarks(src, q);
    const cfg = LANGS[langKey()];
    const html = cfg.mdMode ? markdown(src, found.arr) : scan(src, cfg, found.arr);
    hl.innerHTML = html.split("\n").map((line) => '<span class="ln">' + (line || "&#8203;") + "</span>").join("");
    stLang.textContent = cfg.label;
    const dirty = src !== doc.saved;
    modDot.hidden = !dirty;
    if (q) findCount.textContent = found.count ? found.count + (found.count === 1 ? " match" : " matches") : "No match";
    else findCount.textContent = "No search";
    updatePos();
    syncScroll();
  }
  function updatePos() {
    const before = input.value.slice(0, input.selectionStart).split("\n");
    stPos.textContent = "Ln " + before.length + ", Col " + (before[before.length - 1].length + 1);
  }
  function syncScroll() {
    hl.style.transform = "translate(" + -input.scrollLeft + "px," + -input.scrollTop + "px)";
  }
  function pushHistory() {
    clearTimeout(histTimer);
    const v = input.value;
    if (hist[hi] === v) return;
    hist = hist.slice(0, hi + 1);
    hist.push(v); hi = hist.length - 1;
  }
  function setDoc(text, name, lang, keepSaved) {
    pushHistory();
    input.value = text;
    input.setSelectionRange(0, 0);
    doc.name = name || "Untitled.txt";
    if (lang) langSel.value = lang;
    else langSel.value = langForPath(doc.name);
    if (!keepSaved) doc.saved = text;
    stFile.textContent = doc.name;
    winTitle.textContent = doc.name + " — Code Editor";
    input.scrollTop = input.scrollLeft = 0;
    render();
    pushHistory();
  }
  function undo() {
    pushHistory();
    if (hi <= 0) return;
    hi--; input.value = hist[hi]; render();
  }
  function redo() {
    if (hi >= hist.length - 1) return;
    hi++; input.value = hist[hi]; render();
  }
  function save() {
    doc.saved = input.value;
    modDot.hidden = true;
    stFile.textContent = doc.name;
  }
  function newDoc() { setDoc("", "Untitled.txt", "text"); }

  /* ---------- input events ---------- */
  input.addEventListener("input", () => {
    render();
    clearTimeout(histTimer);
    histTimer = setTimeout(pushHistory, 350);
  });
  ["click", "keyup", "select"].forEach((ev) => input.addEventListener(ev, updatePos));
  input.addEventListener("scroll", syncScroll);
  langSel.addEventListener("change", render);
  sizeSel.addEventListener("change", () => {
    const px = Number(sizeSel.value);
    area.style.setProperty("--code-size", px + "px");
    area.style.setProperty("--code-lh", Math.round(px * 1.5) + "px");
    syncScroll();
  });
  wrapChk.addEventListener("change", applyWrap);
  function applyWrap() {
    area.classList.toggle("wrap", wrapChk.checked);
    input.wrap = wrapChk.checked ? "soft" : "off";
    render();
  }
  nightChk.addEventListener("change", applyNight);
  function applyNight() {
    document.documentElement.classList.toggle("night", nightChk.checked);
  }

  /* ---------- the find strip ---------- */
  function showFind() {
    findBar.hidden = false;
    findTextEl.focus();
    findTextEl.select();
  }
  function closeFind() {
    findBar.hidden = true;
    render();
  }
  function findNext() {
    const q = findTextEl.value.trim();
    if (!q) return showFind();
    const src = input.value, hay = src.toLowerCase(), needle = q.toLowerCase();
    let at = hay.indexOf(needle, input.selectionEnd);
    if (at < 0) at = hay.indexOf(needle, 0);
    if (at < 0) { findCount.textContent = "No match"; return; }
    input.focus();
    input.setSelectionRange(at, at + needle.length);
    const line = src.slice(0, at).split("\n").length;
    const lh = parseFloat(getComputedStyle(input).lineHeight) || 18;
    input.scrollTop = Math.max(0, (line - 3) * lh);
    syncScroll(); updatePos();
    findCount.textContent = "Line " + line;
  }
  $("#btn-find").addEventListener("click", showFind);
  $("#btn-find-next").addEventListener("click", findNext);
  $("#btn-find-close").addEventListener("click", closeFind);
  findTextEl.addEventListener("input", render);
  findTextEl.addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); findNext(); }
    if (e.key === "Escape") { e.preventDefault(); closeFind(); }
  });
  input.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f") { e.preventDefault(); showFind(); }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") { e.preventDefault(); save(); }
    if (e.key === "Tab" && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      const a = input.selectionStart, b = input.selectionEnd;
      input.setRangeText("  ", a, b, "end");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    }
  });

  /* ---------- dialogs ---------- */
  function showVeil(sel, focusSel) {
    const v = $(sel);
    v.classList.add("on");
    const f = focusSel && v.querySelector(focusSel);
    if (f) f.focus();
  }
  function hideVeil(v) { v.classList.remove("on"); }
  $$(".veil").forEach((v) => v.addEventListener("pointerdown", (e) => {
    if (e.target === v) hideVeil(v);
  }));
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    const v = $(".veil.on");
    if (v) { e.preventDefault(); hideVeil(v); }
  });

  const fileList = $("#file-list");
  let picked = 0;
  function drawFiles() {
    fileList.replaceChildren(...SAMPLES.map((s, i) => {
      const row = document.createElement("div");
      row.className = "fitem" + (i === picked ? " sel" : "");
      row.dataset.index = String(i);
      row.setAttribute("role", "option");
      row.setAttribute("aria-selected", i === picked ? "true" : "false");
      const name = document.createElement("span");
      name.textContent = s.name;
      const ext = document.createElement("span");
      ext.className = "ext";
      ext.textContent = LANGS[s.lang].label;
      row.append(name, ext);
      return row;
    }));
  }
  function pickFile(i) {
    picked = Math.max(0, Math.min(SAMPLES.length - 1, i));
    drawFiles();
    const row = fileList.children[picked];
    if (row) row.scrollIntoView({ block: "nearest" });
  }
  fileList.addEventListener("click", (e) => {
    const row = e.target.closest(".fitem");
    if (row) pickFile(Number(row.dataset.index));
  });
  fileList.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown") { e.preventDefault(); pickFile(picked + 1); }
    if (e.key === "ArrowUp") { e.preventDefault(); pickFile(picked - 1); }
    if (e.key === "Enter") { e.preventDefault(); okOpen(); }
  });
  function openDialog() {
    const cur = SAMPLES.findIndex((s) => s.name === doc.name);
    pickFile(cur < 0 ? 0 : cur);
    showVeil("#open-veil", "#file-list");
  }
  function okOpen() {
    const s = SAMPLES[picked];
    hideVeil($("#open-veil"));
    setDoc(s.text, s.name, s.lang);
  }
  $("#open-ok").addEventListener("click", okOpen);
  $("#open-cancel").addEventListener("click", () => hideVeil($("#open-veil")));
  $("#btn-open").addEventListener("click", openDialog);

  function saveAsDialog() {
    $("#save-name").value = doc.name;
    showVeil("#save-veil", "#save-name");
    $("#save-name").select();
  }
  function okSaveAs() {
    const name = $("#save-name").value.trim() || doc.name;
    hideVeil($("#save-veil"));
    doc.name = name;
    langSel.value = langForPath(name);
    save();
    stFile.textContent = doc.name;
    winTitle.textContent = doc.name + " — Code Editor";
    render();
  }
  $("#save-ok").addEventListener("click", okSaveAs);
  $("#save-cancel").addEventListener("click", () => hideVeil($("#save-veil")));
  $("#save-name").addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); okSaveAs(); }
  });
  $("#btn-save").addEventListener("click", save);
  $("#save-veil .dlg").addEventListener("keydown", (e) => {
    if (e.key === "Enter" && e.target.id !== "save-name") { e.preventDefault(); okSaveAs(); }
  });

  function showAbout() { showVeil("#about-veil", "#about-ok"); }
  $("#about-ok").addEventListener("click", () => hideVeil($("#about-veil")));
  $("#btn-new").addEventListener("click", newDoc);
  $("#btn-undo").addEventListener("click", undo);
  $("#btn-redo").addEventListener("click", redo);

  /* ---------- the shared Platinum menus ---------- */
  const menuDefs = {
    file: () => [
      { label: "New", act: newDoc },
      { label: "Open…", act: openDialog },
      "-",
      { label: "Save", act: save },
      { label: "Save As…", act: saveAsDialog },
      "-",
      { label: "Close", act: () => { location.href = "index.html"; } }
    ],
    edit: () => [
      { label: "Undo", dis: hi <= 0, act: undo },
      { label: "Redo", dis: hi >= hist.length - 1, act: redo },
      "-",
      { label: "Find…", act: showFind },
      { label: "Find Next", dis: !findTextEl.value.trim(), act: findNext },
      "-",
      { label: "Select All", act: () => { input.focus(); input.select(); } }
    ],
    view: () => [
      { label: "Word Wrap", check: wrapChk.checked, act: () => { wrapChk.checked = !wrapChk.checked; applyWrap(); } },
      { label: "Line Numbers", check: !area.classList.contains("no-num"), act: () => {
        area.classList.toggle("no-num");
        render();
      } },
      { label: "Night", check: nightChk.checked, act: () => { nightChk.checked = !nightChk.checked; applyNight(); } },
      "-",
      ...[11, 12, 14, 16].map((px) => ({
        label: px + " px", check: Number(sizeSel.value) === px,
        act: () => { sizeSel.value = String(px); sizeSel.dispatchEvent(new Event("change")); }
      }))
    ],
    help: () => [
      { label: "About Code Editor…", act: showAbout }
    ]
  };
  const menuTitles = {};
  $$(".menu-title").forEach((btn) => {
    const key = btn.dataset.menu;
    menuTitles[key] = btn;
    const el = $("#menu-" + key);
    platinumMenu(el, {
      button: btn,
      fill: () => el.replaceChildren(...menuDefs[key]().map(platinumMenu.row)),
      opened: () => btn.classList.add("open"),
      closed: () => btn.classList.remove("open")
    });
  });

  /* ---------- title-bar boxes ---------- */
  const win = $("#win-editor");
  win.querySelector(".tbox.close").addEventListener("click", () => { location.href = "index.html"; });
  win.querySelector(".tbox.zoom").addEventListener("click", () => { win.classList.toggle("zoomed"); });
  win.querySelector(".tbox.shade").addEventListener("click", () => { win.classList.toggle("shaded"); });
  window.addEventListener("resize", syncScroll);

  stFile.textContent = doc.name;
  winTitle.textContent = doc.name + " — Code Editor";
  render();
})();
