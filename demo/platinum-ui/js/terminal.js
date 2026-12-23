(function () {
  "use strict";
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const reduce = matchMedia("(prefers-reduced-motion: reduce)");

  const win = $("#win-term"), input = $("#term-cmd");
  const inputLine = input.closest(".tinput"), scroll = $("#term-scroll");
  const title = $("#term-title"), hint = $("#term-hint");
  const sessCol = $("#sess-col"), sessList = $("#sess-list"), sessStrip = $("#sess-strip");
  const held = $("#held-row"), insertBtn = $("#held-insert"), ring = $("#drop-ring");
  const fig = $("#term-figures"), lineCount = $("#term-linecount");

  const S = {
    agent: true, phone: false, longStatus: false, drop: false, held: false,
    online: false, current: 0, history: [], historyAt: -1, draft: ""
  };
  const SHORT_STATUS = "80×24 · tmux 3.5a · utf-8";
  const LONG_STATUS = "80×24 · tmux 3.5a · utf-8 · zsh 5.9 · 0.12s · 12d 4h";
  const prompt = '<span class="p">fanka@spark</span><span class="c">:</span><span class="d">~/watchdog-os</span><span class="c">$ </span>';

  function say(text) { hint.textContent = text; }
  function syncLineCount() {
    const n = $$(".tline", scroll).filter(l => l !== inputLine).length;
    lineCount.textContent = n + (n === 1 ? " line" : " lines");
  }
  function setTitle(sub) {
    const t = "Terminal 2" + (sub ? " — " + sub : "");
    title.textContent = t.length > 80 ? t.slice(0, 79) + "…" : t;
    title.title = title.textContent;
  }
  function addLine(html) {
    const d = document.createElement("div");
    d.className = "tline";
    d.innerHTML = html;
    inputLine.parentElement.insertBefore(d, inputLine);
    syncLineCount();
    return d;
  }
  function toTail() { scroll.scrollTop = scroll.scrollHeight; }
  function clearScreen() {
    clearHits();
    $$(".tline", scroll).forEach(l => { if (l !== inputLine) l.remove(); });
    syncLineCount();
  }

  /* ---------- a small, self-contained shell ----------------------------- */
  function run(raw) {
    const cmd = raw.trim();
    if (!cmd) { addLine(prompt); toTail(); return; }
    S.history.push(cmd); S.historyAt = -1; S.draft = "";
    addLine(prompt + '<span class="cmd">' + esc(cmd) + "</span>");
    const [name, ...args] = cmd.split(/\s+/);
    const rest = cmd.slice(name.length).trim();
    switch (name) {
      case "help":
        addLine('<span class="b">help  ls  pwd  whoami  date  echo  title  tmux  status  open  clear</span>');
        addLine('<span class="dim">title &lt;text&gt; sets the window\'s subtitle; drag the screen to send wheel notches to tmux.</span>');
        break;
      case "ls":
        addLine('<span class="b">README.md</span>  <span class="b">platinum.md</span>  index.html');
        break;
      case "pwd": addLine("/Users/fanka/watchdog-os/docs/platinum-ui"); break;
      case "whoami": addLine("fanka"); break;
      case "date": addLine(esc(new Date().toString())); break;
      case "echo": addLine(esc(rest)); break;
      case "title":
        setTitle(rest); addLine('<span class="dim">title → ' + esc(rest || "(none)") + "</span>");
        break;
      case "tmux":
        addLine("build: 1 windows (attached)  review: 1 windows  staging: 3 windows");
        break;
      case "status":
        addLine('<span class="dim">connected</span> · 80×24 · tmux 3.5a · utf-8');
        break;
      case "open":
        showHeld(true); addLine('<span class="dim">' + esc(rest || "drop") +
          " landed while the link was down — it is in the held row.</span>");
        break;
      case "clear": clearScreen(); break;
      default:
        addLine('<span class="err">zsh: command not found: ' + esc(name) + "</span>");
    }
    toTail();
  }
  input.addEventListener("keydown", e => {
    if (e.key === "Enter") { e.preventDefault(); run(input.value); input.value = ""; return; }
    if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      if (!S.history.length) return;
      e.preventDefault();
      if (S.historyAt === -1) S.draft = input.value;
      S.historyAt = e.key === "ArrowUp"
        ? Math.min(S.history.length - 1, S.historyAt + 1)
        : Math.max(-1, S.historyAt - 1);
      input.value = S.historyAt === -1 ? S.draft : S.history[S.history.length - 1 - S.historyAt];
      input.setSelectionRange(input.value.length, input.value.length);
    }
  });

  /* ---------- the Demo menu: states a static page cannot reach ---------- */
  const demoMenu = platinumMenu($("#menu-demo"), {
    button: $("#btn-demo"),
    opened: () => $("#btn-demo").classList.add("open"),
    closed: () => $("#btn-demo").classList.remove("open"),
    fill: () => $("#menu-demo").replaceChildren(
      platinumMenu.row({ label: "Agent Sessions", check: S.agent, act: () => setAgent(!S.agent) }),
      platinumMenu.row({ label: "Phone Key Row", check: S.phone, act: () => setPhone(!S.phone) }),
      platinumMenu.row({ label: "Drop Target Ring", check: S.drop, act: () => setDrop(!S.drop) }),
      "-",
      platinumMenu.row({ label: "Long Status Figures", check: S.longStatus, act: () => setLongStatus(!S.longStatus) }),
      platinumMenu.row({ label: "Held Drop Row", check: S.held, act: () => showHeld(!S.held) }),
      platinumMenu.row({ label: S.online ? "Drop Link (go offline)" : "Reconnect Link",
        dis: !S.held, act: () => setOnline(!S.online) }),
      "-",
      platinumMenu.row({ label: "Clear Screen", act: () => { clearScreen(); say("Screen cleared."); } })
    )
  });
  void demoMenu;

  function setAgent(on) {
    S.agent = on;
    sessCol.hidden = !on;
    setTitle(on ? ($(".sess-row.sel")?.dataset.title || "") : "");
    say(on ? "Session column beside the terminal." : "Plain terminal: no session column, no prompt to type a path into.");
  }
  function setPhone(on) {
    S.phone = on;
    document.body.classList.toggle("phone-mode", on);
    buildTabs(); retimeGlide();
    say(on ? "Phone form: sessions become tabs, the key row comes up under the screen." : "Desk form.");
  }
  function setDrop(on) { S.drop = on; ring.classList.toggle("on", on); say(on ? "Drop ring on: a 2px highlight inset over the screen." : "Drop ring off."); }
  function showHeld(on) {
    S.held = on;
    held.hidden = !on;
    say(on ? (S.online ? "Held row: Insert is ready." : "Held row: Insert is dead until the link is back.") : "Held row put away.");
  }
  function setOnline(on) {
    S.online = on;
    insertBtn.disabled = !on;
    if (on) say("Link back: Insert is live."); else say("Link down: drops are held until it returns.");
  }
  function setLongStatus(on) {
    S.longStatus = on;
    fig.textContent = on ? LONG_STATUS : SHORT_STATUS;
    requestAnimationFrame(retimeGlide);
    say(on ? "Status figures are wider than their room: they glide in a clip." : "Status figures fit: no transform at all.");
  }

  /* ---------- sessions: selection and New -------------------------------- */
  function selectSession(row) {
    $$(".sess-row", sessList).forEach(r => {
      const on = r === row;
      r.classList.toggle("sel", on);
      r.setAttribute("aria-selected", on ? "true" : "false");
    });
    S.current = $$(".sess-row", sessList).indexOf(row);
    if (S.agent) setTitle(row.dataset.title);
    buildTabs();
  }
  sessList.addEventListener("click", e => {
    const row = e.target.closest(".sess-row");
    if (row) selectSession(row);
  });
  sessList.addEventListener("keydown", e => {
    const rows = $$(".sess-row", sessList);
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const d = e.key === "ArrowDown" ? 1 : -1;
    selectSession(rows[(S.current + d + rows.length) % rows.length]);
  });
  $("#btn-new").addEventListener("click", () => {
    const row = document.createElement("div");
    row.className = "sess-row";
    row.setAttribute("role", "option");
    row.setAttribute("aria-selected", "false");
    row.dataset.title = "untitled session";
    row.innerHTML = '<span class="mark" aria-hidden="true"></span><span class="sess-title">untitled session</span><span class="sess-meta">now</span>';
    sessList.prepend(row);
    selectSession(row);
    sessList.scrollTop = 0;
    say("New session at the top of the list.");
  });
  function buildTabs() {
    if (!document.body.classList.contains("phone-mode") && !document.body.classList.contains("narrow")) return;
    sessStrip.replaceChildren(...$$(".sess-row", sessList).map(row => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "sess-tab" + (row.classList.contains("sel") ? " on" : "");
      b.textContent = row.dataset.title;
      b.addEventListener("click", () => selectSession(row));
      return b;
    }));
    const on = sessStrip.querySelector(".sess-tab.on");
    if (on) on.scrollIntoView({ block: "nearest", inline: "nearest" });
  }

  /* ---------- the session column's 6px grip ----------------------------- */
  const grip = $("#sess-grip");
  grip.addEventListener("pointerdown", e => {
    e.preventDefault();
    const x0 = e.clientX;
    let w = parseFloat(getComputedStyle(win).getPropertyValue("--sess-w")) || 160;
    grip.setPointerCapture(e.pointerId);
    const move = ev => {
      w = Math.min(280, Math.max(122, w + (ev.clientX - x0)));
      win.style.setProperty("--sess-w", w + "px");
      sessCol.classList.toggle("tight", w < 153);
    };
    const up = () => { grip.removeEventListener("pointermove", move); grip.removeEventListener("pointerup", up); };
    grip.addEventListener("pointermove", move);
    grip.addEventListener("pointerup", up);
  });

  /* ---------- phone keys: press keeps the keyboard and the caret -------- */
  $("#keyrow").addEventListener("pointerdown", e => { if (e.target.closest("button")) e.preventDefault(); });
  $("#keyrow").addEventListener("click", e => {
    const b = e.target.closest("button[data-key]");
    if (!b) return;
    const key = b.dataset.key;
    if (key === "Escape") { input.value = ""; say("Escape in the terminal."); }
    else if (key === "Tab") { input.value += "    "; input.focus(); }
    else if (key === "ShiftTab") { input.value = input.value.replace(/ {1,4}$/, ""); input.focus(); }
    else {
      const at = input.selectionStart ?? input.value.length;
      if (key === "ArrowLeft") input.setSelectionRange(Math.max(0, at - 1), Math.max(0, at - 1));
      else if (key === "ArrowRight") input.setSelectionRange(Math.min(input.value.length, at + 1), Math.min(input.value.length, at + 1));
      else input.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
      input.focus();
    }
  });

  /* ---------- a finger drag on tmux is wheel notches, one per cell ------ */
  const screen = $("#term-screen");
  let drag = null, glideRaf = 0, velocity = 0, lastT = 0;
  screen.addEventListener("pointerdown", e => {
    if (e.pointerType === "mouse" || e.target.closest("input")) return;
    e.preventDefault();
    screen.setPointerCapture(e.pointerId);
    drag = { y: e.clientY, t: performance.now() };
    velocity = 0; cancelAnimationFrame(glideRaf);
  });
  screen.addEventListener("pointermove", e => {
    if (!drag) return;
    e.preventDefault();
    const now = performance.now(), dy = drag.y - e.clientY;
    const dt = Math.max(1, now - drag.t);
    if (Math.abs(dy) >= 15) {
      const notches = Math.trunc(dy / 15);
      scroll.scrollTop += notches * 15;
      drag.y -= notches * 15;
    }
    velocity = dy / dt; lastT = now; drag.t = now;
  });
  function endDrag() {
    if (!drag) return;
    drag = null;
    if (Math.abs(velocity) < .05 || reduce.matches) return;
    let v = velocity;
    let t = lastT;
    const step = ts => {
      const dt = Math.min(32, ts - t); t = ts;
      scroll.scrollTop += v * dt;
      v *= Math.pow(.995, dt);
      if (Math.abs(v) > .02) glideRaf = requestAnimationFrame(step);
    };
    glideRaf = requestAnimationFrame(step);
  }
  screen.addEventListener("pointerup", endDrag);
  screen.addEventListener("pointercancel", endDrag);

  /* ---------- find in the screen: a pop-over under the Search button --- */
  const searchPop = $("#search-pop"), searchInput = $("#search-input");
  const searchCount = $("#search-count");
  let hits = [], hitAt = -1;

  function clearHits() {
    hits.forEach(m => { if (m.isConnected) m.replaceWith(document.createTextNode(m.textContent)); });
    hits = []; hitAt = -1;
    scroll.normalize();
    searchCount.classList.remove("none");
    searchCount.textContent = "Type to find text on the screen.";
  }
  function showHit(i) {
    if (!hits.length) return;
    hitAt = (i + hits.length) % hits.length;
    hits.forEach((m, n) => m.classList.toggle("cur", n === hitAt));
    searchCount.classList.remove("none");
    searchCount.textContent = (hitAt + 1) + " of " + hits.length + " matches";
    const r = hits[hitAt].getBoundingClientRect();
    const box = scroll.getBoundingClientRect();
    scroll.scrollTop += r.top - box.top - (box.height - r.height) / 2;
  }
  function findHits() {
    clearHits();
    const q = searchInput.value.trim();
    if (!q) return;
    const needle = q.toLowerCase();
    const walker = document.createTreeWalker(scroll, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        const host = node.parentElement;
        if (!host || host.closest(".tinput") || !node.nodeValue.toLowerCase().includes(needle))
          return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      }
    });
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    nodes.forEach(node => {
      const text = node.nodeValue, low = text.toLowerCase(), frag = document.createDocumentFragment();
      let from = 0, at;
      while ((at = low.indexOf(needle, from)) !== -1) {
        if (at > from) frag.append(document.createTextNode(text.slice(from, at)));
        const mark = document.createElement("mark");
        mark.className = "term-hit";
        mark.textContent = text.slice(at, at + q.length);
        frag.append(mark);
        hits.push(mark);
        from = at + q.length;
      }
      if (from < text.length) frag.append(document.createTextNode(text.slice(from)));
      node.replaceWith(frag);
    });
    if (!hits.length) {
      searchCount.textContent = "No matches for “" + q + "”.";
      searchCount.classList.add("none");
      return;
    }
    showHit(0);
  }
  function closeSearch() {
    searchPop.hidden = true;
    $("#btn-search").classList.remove("open");
    $("#btn-search").setAttribute("aria-expanded", "false");
    clearHits();
  }
  $("#btn-search").addEventListener("click", () => {
    if (!searchPop.hidden) { closeSearch(); return; }
    closeSettings(); platinumMenu.close();
    searchPop.hidden = false;
    $("#btn-search").classList.add("open");
    $("#btn-search").setAttribute("aria-expanded", "true");
    searchInput.focus(); searchInput.select();
  });
  searchInput.addEventListener("input", findHits);
  searchInput.addEventListener("keydown", e => {
    if (e.key !== "Enter") return;
    e.preventDefault(); e.stopPropagation();
    if (hits.length) showHit(hitAt + 1); else findHits();
  });
  $("#search-find").addEventListener("click", () => { if (hits.length) showHit(hitAt + 1); else findHits(); });
  $("#search-next").addEventListener("click", () => showHit(hitAt + 1));
  $("#search-prev").addEventListener("click", () => showHit(hitAt - 1));

  /* ---------- settings: the screen's type, caret, copy and motion ------ */
  const settingsWin = $("#settings-window"), settingsBtn = $("#btn-settings");
  const TERM_FONTS = {
    meslo: '"MesloLGS NF", "Monaco", ui-monospace, SFMono-Regular, Menlo, monospace, "exe Terminal Symbols"',
    monaco: '"Monaco", ui-monospace, SFMono-Regular, Menlo, monospace, "exe Terminal Symbols"',
    menlo: '"Menlo", "Monaco", ui-monospace, monospace, "exe Terminal Symbols"',
    consolas: '"Consolas", "Courier New", ui-monospace, monospace, "exe Terminal Symbols"',
    courier: '"Courier New", ui-monospace, monospace, "exe Terminal Symbols"'
  };
  const DEFAULTS = { size: 12, font: "meslo", copy: false, cursor: "#ffffff", bar: false, motion: false };
  const cfg = { ...DEFAULTS };

  function applySettings() {
    screen.style.setProperty("--term-fs", cfg.size + "px");
    screen.style.setProperty("--term-lh", (cfg.size + 3) + "px");
    screen.style.setProperty("--term-font", TERM_FONTS[cfg.font]);
    screen.style.setProperty("--term-caret", cfg.cursor);
    scroll.classList.toggle("show-bar", cfg.bar);
    document.body.classList.toggle("reduce-motion", cfg.motion);
    $("#set-size-num").textContent = cfg.size + " px";
    $("#set-font").value = cfg.font;
    $("#set-copy").checked = cfg.copy;
    $("#set-scrollbar").checked = cfg.bar;
    $("#set-motion").checked = cfg.motion;
    $$("#set-cursor button").forEach(b => {
      const on = b.dataset.color.toLowerCase() === cfg.cursor.toLowerCase();
      b.classList.toggle("on", on);
      b.setAttribute("aria-pressed", String(on));
    });
    requestAnimationFrame(retimeGlide);
  }
  function placeSettings() {
    const r = win.getBoundingClientRect();
    const w = settingsWin.offsetWidth, h = settingsWin.offsetHeight;
    settingsWin.style.left = Math.max(8, Math.min(r.right - w - 12, innerWidth - w - 8)) + "px";
    settingsWin.style.top = Math.max(8, Math.min(r.top + 28, innerHeight - h - 8)) + "px";
  }
  function clampSettings() {
    if (settingsWin.hidden) return;
    const r = settingsWin.getBoundingClientRect();
    settingsWin.style.left = Math.max(8, Math.min(r.left, innerWidth - r.width - 8)) + "px";
    settingsWin.style.top = Math.max(8, Math.min(r.top, innerHeight - r.height - 8)) + "px";
  }
  function closeSettings() {
    settingsWin.hidden = true;
    settingsBtn.classList.remove("open");
    settingsBtn.setAttribute("aria-expanded", "false");
    win.classList.add("front");
  }
  settingsBtn.addEventListener("click", () => {
    if (!settingsWin.hidden) { closeSettings(); return; }
    closeSearch(); platinumMenu.close();
    settingsWin.hidden = false;
    placeSettings();
    settingsBtn.classList.add("open");
    settingsBtn.setAttribute("aria-expanded", "true");
    win.classList.remove("front");
    $("#set-font").focus();
  });
  $(".tbox.close", settingsWin).addEventListener("click", () => closeSettings());
  const setBar = $(".titlebar", settingsWin);
  setBar.addEventListener("pointerdown", e => {
    if (e.target.closest(".tbox")) return;
    e.preventDefault();
    const r = settingsWin.getBoundingClientRect();
    const x0 = e.clientX, y0 = e.clientY, l0 = r.left, t0 = r.top;
    setBar.setPointerCapture(e.pointerId);
    const move = ev => {
      settingsWin.style.left = Math.max(8, Math.min(l0 + ev.clientX - x0, innerWidth - r.width - 8)) + "px";
      settingsWin.style.top = Math.max(8, Math.min(t0 + ev.clientY - y0, innerHeight - r.height - 8)) + "px";
    };
    const up = () => {
      setBar.removeEventListener("pointermove", move);
      setBar.removeEventListener("pointerup", up);
      setBar.removeEventListener("pointercancel", up);
    };
    setBar.addEventListener("pointermove", move);
    setBar.addEventListener("pointerup", up);
    setBar.addEventListener("pointercancel", up);
  });
  $("#set-size-down").addEventListener("click", () => {
    cfg.size = Math.max(10, cfg.size - 1); applySettings(); say("Font size " + cfg.size + "px.");
  });
  $("#set-size-up").addEventListener("click", () => {
    cfg.size = Math.min(20, cfg.size + 1); applySettings(); say("Font size " + cfg.size + "px.");
  });
  $("#set-font").addEventListener("change", e => {
    cfg.font = e.target.value; applySettings(); say("Terminal font: " + e.target.selectedOptions[0].textContent + ".");
  });
  $("#set-copy").addEventListener("change", e => {
    cfg.copy = e.target.checked; say(cfg.copy ? "Selected screen text is copied." : "Selection no longer copies.");
  });
  $("#set-scrollbar").addEventListener("change", e => {
    cfg.bar = e.target.checked; applySettings(); say(cfg.bar ? "Screen scroll bar shown." : "Screen scroll bar hidden.");
  });
  $("#set-motion").addEventListener("change", e => {
    cfg.motion = e.target.checked; applySettings(); say(cfg.motion ? "Animations reduced." : "Animations restored.");
  });
  $("#set-cursor").addEventListener("click", e => {
    const b = e.target.closest("button[data-color]");
    if (!b) return;
    cfg.cursor = b.dataset.color; applySettings(); say("Cursor colour: " + b.title + ".");
  });
  $("#set-reset").addEventListener("click", () => {
    Object.assign(cfg, DEFAULTS); applySettings(); say("Settings reset to defaults.");
  });
  $("#set-done").addEventListener("click", () => { closeSettings(); say("Settings applied."); });

  screen.addEventListener("mouseup", () => {
    if (!cfg.copy) return;
    const sel = getSelection(), text = sel && sel.toString().trim();
    if (!text || !sel.anchorNode || !screen.contains(sel.anchorNode)) return;
    if (!navigator.clipboard?.writeText) { say("Copy is not available on this page."); return; }
    navigator.clipboard.writeText(text)
      .then(() => say("Copied " + text.length + " characters."))
      .catch(() => say("Copy is not available on this page."));
  });

  document.addEventListener("pointerdown", e => {
    if (!searchPop.hidden && !e.target.closest(".search-wrap")) closeSearch();
  }, true);
  document.addEventListener("keydown", e => {
    if (e.key !== "Escape") return;
    if (!searchPop.hidden) { closeSearch(); e.stopPropagation(); }
    else if (!settingsWin.hidden) { closeSettings(); e.stopPropagation(); }
  }, true);

  /* ---------- status figures: clip, whole-device-pixel glide ------------ */
  let glideAnim = null, glideDist = 0;
  function retimeGlide() {
    const over = Math.ceil(fig.scrollWidth - fig.parentElement.clientWidth);
    const dpr = window.devicePixelRatio || 1;
    const dist = over > 0 ? Math.ceil(over * dpr) / dpr : 0;
    if (!dist || reduce.matches || document.body.classList.contains("reduce-motion")) {
      if (glideAnim) { glideAnim.cancel(); glideAnim = null; }
      return;
    }
    const t = dist / 20, D = 6 + 2 * t;
    const frames = [
      { transform: "translateX(0)", offset: 0 },
      { transform: "translateX(0)", offset: 3 / D },
      { transform: "translateX(" + (-dist) + "px)", offset: (3 + t) / D },
      { transform: "translateX(" + (-dist) + "px)", offset: (6 + t) / D },
      { transform: "translateX(0)", offset: 1 }
    ];
    if (glideAnim && Math.abs(glideDist - dist) < 1) {
      glideAnim.effect.setKeyframes(frames);            // retime, never restart
      glideAnim.effect.updateTiming({ duration: D * 1000 });
    } else {
      if (glideAnim) glideAnim.cancel();
      glideAnim = fig.animate(frames, { duration: D * 1000, iterations: Infinity, easing: "linear" });
    }
    glideDist = dist;
  }
  window.addEventListener("resize", () => {
    clampSettings();
    clearTimeout(resizeTimer); resizeTimer = setTimeout(retimeGlide, 80);
  });
  let resizeTimer = 0;
  if (document.fonts) document.fonts.ready.then(retimeGlide);
  reduce.addEventListener?.("change", retimeGlide);

  /* ---------- title-bar boxes and the grow box -------------------------- */
  $(".tbox.close", win).addEventListener("click", () => { location.href = "index.html"; });
  $(".tbox.zoom", win).addEventListener("click", () => {
    win.classList.toggle("zoomed");
    requestAnimationFrame(retimeGlide);
  });
  $(".tbox.shade", win).addEventListener("click", () => win.classList.toggle("shaded"));

  const grow = $("#grow-box");
  grow.addEventListener("pointerdown", e => {
    e.preventDefault();
    grow.setPointerCapture(e.pointerId);
    grow._start = { x: e.clientX, y: e.clientY,
      w: win.offsetWidth, h: parseFloat(getComputedStyle(win).getPropertyValue("--term-h")) || 420 };
  });
  grow.addEventListener("pointermove", e => {
    const s = grow._start;
    if (!s) return;
    const w = Math.max(360, Math.min(window.innerWidth - 24, s.w + e.clientX - s.x));
    const h = Math.max(200, Math.min(window.innerHeight - 160, s.h + e.clientY - s.y));
    win.style.width = w + "px";
    win.style.setProperty("--term-h", h + "px");
    requestAnimationFrame(retimeGlide);
  });
  grow.addEventListener("pointerup", () => { grow._start = null; });
  grow.addEventListener("keydown", e => {
    const d = { ArrowLeft: [-20, 0], ArrowRight: [20, 0], ArrowUp: [0, -20], ArrowDown: [0, 20] }[e.key];
    if (!d) return;
    e.preventDefault();
    win.style.width = Math.max(360, win.offsetWidth + d[0]) + "px";
    const h = parseFloat(getComputedStyle(win).getPropertyValue("--term-h")) || 420;
    win.style.setProperty("--term-h", Math.max(200, h + d[1]) + "px");
    grow.setAttribute("aria-valuenow", String(Math.round(win.offsetWidth)));
    requestAnimationFrame(retimeGlide);
  });

  $("#night-toggle").addEventListener("change", e => {
    document.documentElement.classList.toggle("night", e.target.checked);
  });
  insertBtn.addEventListener("click", () => { say("Inserted /Users/fanka/Documents/platinum-notes.txt"); showHeld(false); });
  $("#held-discard").addEventListener("click", () => { say("Dropped path discarded."); showHeld(false); });
  $("#held-view").addEventListener("click", () => { addLine('<span class="dim">--- platinum-notes.txt ---</span>'); toTail(); });

  /* ---------- boot ------------------------------------------------------- */
  const narrow = matchMedia("(max-width: 560px)");
  const syncNarrow = () => { document.body.classList.toggle("narrow", narrow.matches); buildTabs(); retimeGlide(); };
  narrow.addEventListener?.("change", syncNarrow);
  setTitle($(".sess-row.sel").dataset.title);
  applySettings();
  syncLineCount();
  syncNarrow();
  requestAnimationFrame(retimeGlide);
})();
