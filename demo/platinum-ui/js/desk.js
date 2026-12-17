(function () {
  "use strict";
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];

  /* ---------- clock ---------- */
  const clock = $("#clock");
  function tick() {
    clock.textContent = new Date().toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  }
  tick();
  setInterval(tick, 1000);

  /* ---------- windows: front, drag, close, zoom, shade ---------- */
  const desktop = $("#desktop");
  const wins = $$(".window", desktop);
  let zTop = 10;

  function bringToFront(win) {
    if (!win || win.hidden) return;
    wins.forEach(w => w.classList.remove("front"));
    win.classList.add("front");
    win.style.zIndex = String(++zTop);
  }
  function showWin(id) {
    const w = document.getElementById(id);
    if (!w) return;
    w.hidden = false;
    bringToFront(w);
  }
  function closeFront() {
    const w = wins.find(x => x.classList.contains("front") && !x.hidden);
    if (w) $(".tbox.close", w).click();
  }

  wins.forEach(win => {
    win.addEventListener("pointerdown", () => bringToFront(win), true);

    const bar = $(".titlebar", win);
    bar.addEventListener("pointerdown", e => {
      if (e.target.closest(".tbox, button")) return;
      bringToFront(win);
      const r = win.getBoundingClientRect(), dr = desktop.getBoundingClientRect();
      const ox = e.clientX - r.left, oy = e.clientY - r.top;
      const move = ev => {
        const maxL = Math.max(0, window.innerWidth - win.offsetWidth);
        const maxT = Math.max(0, window.innerHeight - 20 - 24);
        win.style.left = Math.min(maxL, Math.max(0, ev.clientX - dr.left - ox)) + "px";
        win.style.top = Math.min(maxT, Math.max(0, ev.clientY - dr.top - oy)) + "px";
      };
      const up = () => {
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
        window.removeEventListener("pointercancel", up);
      };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
      window.addEventListener("pointercancel", up);
      e.preventDefault();
    });

    $(".tbox.close", win).addEventListener("click", () => {
      win.hidden = true;
      win.classList.remove("front");
      const next = wins.filter(w => !w.hidden)
        .sort((a, b) => (parseInt(b.style.zIndex) || 10) - (parseInt(a.style.zIndex) || 10))[0];
      if (next) bringToFront(next);
    });
    $(".tbox.shade", win).addEventListener("click", () => win.classList.toggle("shaded"));
    $(".tbox.zoom", win).addEventListener("click", () => {
      if (win.classList.contains("zoomed")) {
        win.style.left = win.dataset.left;
        win.style.top = win.dataset.top;
        win.style.width = win.dataset.width;
        win.classList.remove("zoomed");
      } else {
        win.dataset.left = win.style.left;
        win.dataset.top = win.style.top;
        win.dataset.width = win.style.width;
        win.style.left = "12px";
        win.style.top = "12px";
        win.style.width = (window.innerWidth - 24) + "px";
        win.classList.add("zoomed");
      }
      renderMini();
    });
  });

  function clampWindows() {
    wins.forEach(w => {
      if (w.hidden) return;
      const maxL = Math.max(0, window.innerWidth - w.offsetWidth);
      const left = parseFloat(w.style.left) || 0;
      if (left > maxL) w.style.left = maxL + "px";
      const maxT = Math.max(0, window.innerHeight - 20 - 24);
      const top = parseFloat(w.style.top) || 0;
      if (top > maxT) w.style.top = maxT + "px";
    });
  }

  /* ---------- miniature meters and history (Activity Monitor sampling) ---------- */
  const LCD = "#16162e", UNLIT = "#2a2a52", GREEN = "#33cc66", AMBER = "#ffcc33", RED = "#ff4433";
  const HEAT = ["#3d3dad", "#3366dd", "#2a9fd6", "#33cc99", "#66cc33", "#ffcc33", "#ff8833", "#ff4433"];
  const dpr = () => window.devicePixelRatio || 1;
  const scale = () => Math.max(1, Math.round(2 * dpr()));
  const cssOf = art => Math.ceil(art * scale() / dpr() * 64) / 64;
  const vu = f => f < 0.6 ? GREEN : f < 0.85 ? AMBER : RED;
  const clamp01 = v => Math.min(1, Math.max(0, v));

  function size(cv, aw, ah) {
    const s = scale();
    cv.width = aw * s;
    cv.height = ah * s;
    cv.style.width = cssOf(aw) + "px";
    cv.style.height = cssOf(ah) + "px";
    const c = cv.getContext("2d");
    c.setTransform(s, 0, 0, s, 0, 0);
    c.imageSmoothingEnabled = false;
    cv.aw = aw;
    cv.ah = ah;
    return c;
  }
  function drawMeter(cv, frac) {
    const cssW = cv.parentElement.clientWidth;
    if (!cssW) return;
    const aw = Math.max(8, Math.floor(cssW * dpr() / scale()));
    const ah = 5;
    const c = size(cv, aw, ah);
    c.fillStyle = LCD;
    c.fillRect(0, 0, aw, ah);
    const n = Math.max(1, Math.floor((aw - 1) / 3));
    let lit = Math.round(clamp01(frac) * n);
    if (frac > 0.005 && lit === 0) lit = 1;
    for (let k = 0; k < n; k++) {
      c.fillStyle = k < lit ? vu(k / n) : UNLIT;
      c.fillRect(1 + 3 * k, 1, 2, ah - 2);
    }
  }
  function drawHistory(cv, ah, phase) {
    const cssW = cv.parentElement.clientWidth;
    if (!cssW) return;
    const aw = Math.max(8, Math.floor(cssW * dpr() / scale()));
    const c = size(cv, aw, ah);
    c.fillStyle = LCD;
    c.fillRect(0, 0, aw, ah);
    for (let x = 0; x < aw; x++) {
      const t = x / (aw - 1);
      const v = clamp01((46 + 24 * Math.sin(t * 8 + phase) + 12 * Math.sin(t * 21 + phase * 2.3)) / 100);
      const h = Math.max(1, Math.round(v * ah));
      c.fillStyle = HEAT[Math.min(HEAT.length - 1, Math.floor(v * HEAT.length))];
      c.fillRect(x, ah - h, 1, h);
    }
  }
  function drawCSChart() {
    const cv = $("#cs-mon canvas");
    const d = dpr();
    cv.width = Math.round(32 * d);
    cv.height = Math.round(14 * d);
    const c = cv.getContext("2d");
    c.setTransform(d, 0, 0, d, 0, 0);
    c.fillStyle = "#fff";
    c.fillRect(0, 0, 32, 14);
    for (let x = 0; x < 32; x++) {
      const t = x / 31;
      const v = clamp01((46 + 24 * Math.sin(t * 8 + miniPhase) + 12 * Math.sin(t * 21 + miniPhase * 2.3)) / 100);
      const h = Math.max(1, Math.round(v * 11));
      c.fillStyle = HEAT[Math.min(HEAT.length - 1, Math.floor(v * HEAT.length))];
      c.fillRect(x + 1, 13 - h, 1, h);
    }
  }

  let miniPhase = 0.6;
  const mini = { cpu: 0.42, mem: 0.68, disk: 0.54 };
  function renderMini() {
    const cvs = $$("#win-monitor canvas.meter");
    const vals = [mini.cpu, mini.mem, mini.disk];
    cvs.forEach((cv, i) => {
      drawMeter(cv, vals[i]);
      const v = cv.closest(".mfig").querySelector(".v");
      if (v) v.textContent = Math.round(vals[i] * 100) + "%";
    });
    const hist = $("#mini-hist");
    if (hist && hist.parentElement.clientWidth) drawHistory(hist, 14, miniPhase);
    drawCSChart();
    const csTxt = $("#cs-mon .cs-txt");
    if (csTxt) csTxt.textContent = Math.round(mini.cpu * 100) + "%";
  }
  function refreshMonitor() {
    miniPhase += 0.73;
    mini.cpu = clamp01(0.42 + 0.10 * Math.sin(miniPhase * 1.7));
    mini.mem = clamp01(0.68 + 0.05 * Math.sin(miniPhase * 1.1 + 1));
    mini.disk = 0.54;
    renderMini();
    const upd = $("#mini-updated");
    if (upd) upd.textContent = "4 cores · updated now";
  }

  /* ---------- menus on the menu bar ---------- */
  const menuDefs = {
    apple: () => [
      { label: "About This Demo", act: () => showWin("win-welcome") },
      { label: "System Monitor", act: () => showWin("win-monitor") },
      "-",
      { label: "Virtual Machines", act: () => showWin("win-vms") },
      "-",
      { label: "Demo Index", act: () => { location.href = "index.html"; } }
    ],
    file: () => [
      { label: "New VM…", act: addVM },
      "-",
      { label: "Close Window", act: closeFront },
      "-",
      { label: "Refresh", act: refreshMonitor }
    ],
    windows: () => [
      { label: "Virtual Machines", check: !$("#win-vms").hidden, act: () => showWin("win-vms") },
      { label: "System Monitor", check: !$("#win-monitor").hidden, act: () => showWin("win-monitor") },
      { label: "Welcome", check: !$("#win-welcome").hidden, act: () => showWin("win-welcome") },
      "-",
      { label: "Show Desktop", act: toggleDesk }
    ],
    special: () => [
      { label: "Empty Trash…", dis: true },
      "-",
      { label: "Mac OS 9", check: true },
      { label: "Mac OS X", dis: true },
      { label: "Solaris", dis: true },
      "-",
      { label: "Join a Hub…", dis: true },
      "-",
      { label: "CDE Look", dis: true }
    ],
    help: () => [
      { label: "Welcome…", act: () => showWin("win-welcome") },
      "-",
      { label: "Controls Demo", act: () => { location.href = "controls.html"; } },
      { label: "Dialogs Demo", act: () => { location.href = "dialogs.html"; } },
      { label: "Monitor Demo", act: () => { location.href = "monitor.html"; } },
      "-",
      { label: "Demo Index", act: () => { location.href = "index.html"; } }
    ]
  };
  $$(".menu[data-menu]").forEach(title => {
    const name = title.dataset.menu;
    const el = document.createElement("div");
    el.className = "dropdown menubar";
    el.hidden = true;
    el.setAttribute("role", "menu");
    document.body.append(el);
    const api = platinumMenu(el, {
      fill() { el.replaceChildren(...menuDefs[name]().map(platinumMenu.row)); },
      opened() { title.classList.add("open"); },
      closed() { title.classList.remove("open"); }
    });
    title.addEventListener("click", () => {
      if (api.isOpen) { api.close(); return; }
      const r = title.getBoundingClientRect();
      api.at(r.left, 20, { anchor: title });
    });
  });

  /* ---------- menu bar right: Show Desktop / Show All Windows ---------- */
  const showdeskBtn = $("#showdesk-btn"), showallBtn = $("#showall-btn");
  function toggleDesk() {
    const on = document.body.classList.toggle("showdesk");
    showdeskBtn.classList.toggle("on", on);
  }
  showdeskBtn.addEventListener("click", toggleDesk);

  let allSaved = null;
  function toggleShowAll() {
    if (allSaved) {
      allSaved.forEach(s => { s.win.style.left = s.left; s.win.style.top = s.top; s.win.style.width = s.width; });
      allSaved = null;
      showallBtn.classList.remove("on");
      return;
    }
    const vis = wins.filter(w => !w.hidden);
    if (!vis.length) return;
    allSaved = vis.map(w => ({ win: w, left: w.style.left, top: w.style.top, width: w.style.width }));
    const cols = Math.min(vis.length, Math.ceil(Math.sqrt(vis.length)));
    const rows = Math.ceil(vis.length / cols);
    const W = window.innerWidth, H = window.innerHeight - 20 - 28;
    const gap = 16;
    const cw = Math.floor((W - gap * (cols + 1)) / cols);
    const ch = Math.floor((H - gap * (rows + 1)) / rows);
    vis.forEach((w, i) => {
      const c = i % cols, r = Math.floor(i / cols);
      w.style.left = (gap + c * (cw + gap)) + "px";
      w.style.top = (gap + r * (ch + gap)) + "px";
      w.style.width = Math.max(260, cw) + "px";
      if (w.classList.contains("shaded")) w.classList.remove("shaded");
    });
    showallBtn.classList.add("on");
    renderMini();
  }
  showallBtn.addEventListener("click", toggleShowAll);
  window.addEventListener("keydown", e => {
    if (e.key === "Escape" && allSaved) toggleShowAll();
    if (e.key === "Escape" && document.body.classList.contains("showdesk")) toggleDesk();
  });

  /* ---------- Control Strip ---------- */
  const cstrip = $("#cstrip"), tab = $("#cs-tab");
  tab.addEventListener("click", () => cstrip.classList.toggle("collapsed"));
  tab.addEventListener("pointerdown", () => tab.classList.add("down"));
  window.addEventListener("pointerup", () => tab.classList.remove("down"));
  $("#cs-mon").addEventListener("click", () => showWin("win-monitor"));

  const lookBtn = $("#cs-look"), lookIco = $("#look-ico");
  const looks = {
    light: { label: "Light", icon: "img/icons/look-sun.svg" },
    dark: { label: "Dark", icon: "img/icons/look-moon.svg" },
    auto: { label: "Auto", icon: "img/icons/look-auto.svg" }
  };
  let look = "auto";
  const lookEl = document.createElement("div");
  lookEl.className = "dropdown";
  lookEl.hidden = true;
  lookEl.setAttribute("role", "menu");
  document.body.append(lookEl);
  const lookMenu = platinumMenu(lookEl, {
    fill() {
      lookEl.replaceChildren(...Object.entries(looks).map(([k, v]) =>
        platinumMenu.row({ label: v.label, check: k === look, act: () => {
          look = k;
          lookIco.src = v.icon;
          lookBtn.title = "Appearance — " + v.label;
        } })
      ));
    },
    opened() { lookBtn.classList.add("down"); },
    closed() { lookBtn.classList.remove("down"); }
  });
  lookBtn.addEventListener("click", () => {
    if (lookMenu.isOpen) { lookMenu.close(); return; }
    const r = lookBtn.getBoundingClientRect();
    lookMenu.at(r.left, r.top, { anchor: lookBtn });
  });

  /* ---------- desktop icons ---------- */
  $$(".dicon").forEach(ic => {
    ic.addEventListener("pointerdown", e => {
      e.stopPropagation();
      $$(".dicon.sel").forEach(x => x.classList.remove("sel"));
      ic.classList.add("sel");
    });
    ic.addEventListener("dblclick", () => {
      const id = ic.dataset.win;
      if (id) showWin(id);
    });
  });
  desktop.addEventListener("pointerdown", e => {
    if (allSaved) { toggleShowAll(); }
    if (!e.target.closest(".window, .dicon, #cstrip")) {
      $$(".dicon.sel").forEach(x => x.classList.remove("sel"));
    }
  });

  /* ---------- Virtual Machines window ---------- */
  const vmRows = $("#vm-rows"), vmCount = $("#vm-count");
  let vmSeq = 2;
  function updateVMCount() {
    const n = vmRows.children.length;
    vmCount.textContent = n + (n === 1 ? " item" : " items");
  }
  function addVM() {
    vmSeq++;
    const tr = document.createElement("tr");
    tr.innerHTML =
      '<td>vm-' + vmSeq + '</td>' +
      '<td><span class="st-dot"></span><span class="st-txt">running</span></td>' +
      '<td>2 cpu · 2048 MB · 20 GB</td>' +
      '<td>172.30.0.' + (vmSeq + 1) + '</td>' +
      '<td class="acts"><button class="ghost sm" type="button" data-stop>Stop</button><button class="ghost sm danger" type="button" data-del>Delete</button></td>';
    vmRows.append(tr);
    updateVMCount();
    showWin("win-vms");
  }
  vmRows.addEventListener("click", e => {
    const stop = e.target.closest("[data-stop]");
    if (stop) {
      const tr = stop.closest("tr");
      const dot = tr.querySelector(".st-dot"), txt = tr.querySelector(".st-txt");
      const running = !dot.classList.contains("off");
      dot.classList.toggle("off", running);
      txt.textContent = running ? "stopped" : "running";
      stop.textContent = running ? "Start" : "Stop";
      return;
    }
    const del = e.target.closest("[data-del]");
    if (del) {
      del.closest("tr").remove();
      updateVMCount();
    }
  });
  $("#new-vm").addEventListener("click", addVM);
  $("#refresh-vms").addEventListener("click", refreshMonitor);

  /* welcome window buttons + mini monitor link */
  $("#welcome-ok").addEventListener("click", () => {
    const w = $("#win-welcome");
    w.hidden = true;
    w.classList.remove("front");
    const next = wins.filter(x => !x.hidden).sort((a, b) => (parseInt(b.style.zIndex) || 10) - (parseInt(a.style.zIndex) || 10))[0];
    if (next) bringToFront(next);
  });
  $("#welcome-monitor").addEventListener("click", () => {
    $("#win-welcome").hidden = true;
    showWin("win-monitor");
  });
  $("#open-monitor-page").addEventListener("click", () => { location.href = "monitor.html"; });
  $("#search-btn").addEventListener("click", () => {});

  /* ---------- boot ---------- */
  window.addEventListener("resize", () => { clampWindows(); renderMini(); });
  clampWindows();
  renderMini();
})();
