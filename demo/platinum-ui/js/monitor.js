(function () {
  "use strict";
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];

  /* ---------- range data shown by the Live / 5 Min / 1 Hour segments ---------- */
  const RANGES = {
    live: {
      phase: 0.6, cpu: 0.42, mem: 0.68, swap: 0.12, disk: 0.54, temp: 51,
      cores: [0.58, 0.34, 0.71, 0.22], memParts: [0.12, 0.22, 0.46, 0.32],
      cpuDelta: "4 cores · load 0.42", memDelta: "11.1 of 16 GB", swapDelta: "1.9 of 16 GB", diskDelta: "432 of 800 GB",
      load: "4 cores · load average 0.42 0.38 0.31",
      memSub: "11.1 of 16 GB used · 1.2 GB cached",
      histSub: "last 60 seconds · newest at the right",
      axis: ["60 s ago", "30 s", "now"],
      statusLeft: "Updated just now"
    },
    "5m": {
      phase: 2.1, cpu: 0.56, mem: 0.71, swap: 0.14, disk: 0.54, temp: 58,
      cores: [0.64, 0.52, 0.78, 0.39], memParts: [0.14, 0.24, 0.49, 0.29],
      cpuDelta: "4 cores · load 0.96", memDelta: "11.4 of 16 GB", swapDelta: "2.2 of 16 GB", diskDelta: "432 of 800 GB",
      load: "4 cores · load average 0.96 0.74 0.58",
      memSub: "11.4 of 16 GB used · 1.1 GB cached",
      histSub: "last 5 minutes · 10 s a column",
      axis: ["5 min ago", "2.5 min", "now"],
      statusLeft: "Updated 12 s ago"
    },
    "1h": {
      phase: 4.3, cpu: 0.63, mem: 0.74, swap: 0.16, disk: 0.54, temp: 64,
      cores: [0.72, 0.55, 0.83, 0.48], memParts: [0.16, 0.26, 0.50, 0.26],
      cpuDelta: "4 cores · load 1.42", memDelta: "11.8 of 16 GB", swapDelta: "2.6 of 16 GB", diskDelta: "432 of 800 GB",
      load: "4 cores · load average 1.42 1.10 0.84",
      memSub: "11.8 of 16 GB used · 0.9 GB cached",
      histSub: "last hour · 2 min a column",
      axis: ["1 hour ago", "30 min", "now"],
      statusLeft: "Updated 3 min ago"
    }
  };
  const STORE_FRACS = [0.54, 0.72, 0.31];
  let currentRange = "live";

  /* ---------- colours and canvas helpers (Activity Monitor's sampling) ---------- */
  const LCD = "#16162e", UNLIT = "#2a2a52";
  const GREEN = "#33cc66", AMBER = "#ffcc33", RED = "#ff4433";
  const HEAT = ["#3d3dad", "#3366dd", "#2a9fd6", "#33cc99", "#66cc33", "#ffcc33", "#ff8833", "#ff4433"];
  const dpr = () => window.devicePixelRatio || 1;
  const scale = () => Math.max(1, Math.round(2 * dpr()));
  const cssOf = art => Math.ceil(art * scale() / dpr() * 64) / 64;
  const vu = f => f < 0.6 ? GREEN : f < 0.85 ? AMBER : RED;
  const clamp01 = v => Math.min(1, Math.max(0, v));
  const pct = v => Math.round(v * 100) + "%";

  function size(cv, aw, ah) {
    const s = scale();
    cv.width = aw * s;
    cv.height = ah * s;
    cv.style.width = cssOf(aw) + "px";
    cv.style.height = cssOf(ah) + "px";
    const c = cv.getContext("2d");
    c.setTransform(s, 0, 0, s, 0, 0);
    c.imageSmoothingEnabled = false;
    return c;
  }

  /* a meter: a row of 2px segments lit from the left; green, amber past 60%, red past 85% */
  function drawMeter(cv, frac) {
    let aw, ah;
    if (cv.id === "cpu-big" || cv.id === "mem-big") {
      aw = 120; ah = 22;
    } else {
      const w = cv.parentElement.clientWidth;
      if (!w) return;
      aw = Math.max(8, Math.floor(w * dpr() / scale()));
      ah = 5;
    }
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

  /* a figure over time: a column a sample, newest at the right, on the heat ramp */
  function drawHistory(cv, st) {
    const w = cv.parentElement.clientWidth;
    if (!w) return;
    const aw = Math.max(8, Math.floor(w * dpr() / scale()));
    const ah = 40;
    const c = size(cv, aw, ah);
    c.fillStyle = LCD;
    c.fillRect(0, 0, aw, ah);
    for (let x = 0; x < aw; x++) {
      const t = x / (aw - 1);
      const v = clamp01(st.cpu + 0.22 * Math.sin(t * 8 + st.phase) + 0.10 * Math.sin(t * 21 + st.phase * 2.3) + 0.05 * Math.sin(t * 47 + st.phase));
      const h = Math.max(1, Math.round(v * ah));
      c.fillStyle = HEAT[Math.min(HEAT.length - 1, Math.floor(v * HEAT.length))];
      c.fillRect(x, ah - h, 1, h);
    }
  }

  function setText(id, s) {
    const el = document.getElementById(id);
    if (el) el.textContent = s;
  }
  function setFig(cv, frac) {
    const v = cv.closest(".fig");
    const out = v ? v.querySelector(".v") : null;
    if (out) out.textContent = pct(frac);
  }

  /* ---------- render everything from the current range ---------- */
  function renderAll() {
    const st = RANGES[currentRange];
    setText("t-cpu", pct(st.cpu));
    setText("t-cpu-d", st.cpuDelta);
    setText("t-mem", pct(st.mem));
    setText("t-mem-d", st.memDelta);
    setText("t-swap", pct(st.swap));
    setText("t-swap-d", st.swapDelta);
    setText("t-disk", pct(st.disk));
    setText("t-disk-d", st.diskDelta);
    setText("t-temp", st.temp + "°C");
    setText("cpu-sub", st.load);
    setText("cpu-big-v", pct(st.cpu));
    setText("mem-sub", st.memSub);
    setText("mem-big-v", pct(st.mem));
    setText("hist-sub", st.histSub);
    setText("hist-big", pct(st.cpu));
    setText("axis-0", st.axis[0]);
    setText("axis-1", st.axis[1]);
    setText("axis-2", st.axis[2]);
    setText("status-left", st.statusLeft);

    const cpuBig = $("#cpu-big"), memBig = $("#mem-big");
    if (cpuBig) drawMeter(cpuBig, st.cpu);
    if (memBig) drawMeter(memBig, st.mem);
    $$("#pane-overview .core-m").forEach((cv, i) => {
      const f = st.cores[i] || 0;
      setFig(cv, f);
      drawMeter(cv, f);
    });
    $$("#pane-overview .memp-m").forEach((cv, i) => {
      const f = st.memParts[i] || 0;
      setFig(cv, f);
      drawMeter(cv, f);
    });
    $$("#pane-storage .store-m").forEach((cv, i) => {
      if (cv.closest(".tabpanel").hidden) return;
      drawMeter(cv, STORE_FRACS[i] || 0);
    });
    const hist = $("#cpu-hist");
    if (hist && !hist.closest(".tabpanel").hidden) drawHistory(hist, st);
  }
  let raf = 0;
  function scheduleRender() {
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(renderAll);
  }
  window.addEventListener("resize", scheduleRender);

  /* ---------- range segments ---------- */
  $$("#range button").forEach(b => b.addEventListener("click", () => {
    currentRange = b.dataset.range;
    $$("#range button").forEach(x => {
      const on = x === b;
      x.classList.toggle("on", on);
      x.setAttribute("aria-pressed", on ? "true" : "false");
    });
    renderAll();
  }));

  /* ---------- tabs (Overview / Processes / Storage) ---------- */
  const tabs = $$(".app-tabs .tabbar .tab");
  function selectTab(tab) {
    tabs.forEach(t => {
      const on = t === tab;
      t.classList.toggle("active", on);
      t.setAttribute("aria-selected", on ? "true" : "false");
      t.tabIndex = on ? 0 : -1;
      document.getElementById(t.getAttribute("aria-controls")).hidden = !on;
    });
    scheduleRender();
  }
  tabs.forEach((t, i) => {
    t.addEventListener("click", () => selectTab(t));
    t.addEventListener("keydown", e => {
      if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
      e.preventDefault();
      const n = tabs[(i + (e.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length];
      n.focus();
      selectTab(n);
    });
  });

  /* ---------- Processes pane ---------- */
  const procTable = $("#proc-table"), procSum = $("#proc-sum"), procOut = $("#proc-out"), endBtn = $("#end-proc");
  let armed = false, armTimer = 0;
  function updateProcSum() {
    const rows = $$("#proc-table tbody tr");
    const running = rows.filter(r => r.cells[5].textContent.trim() === "running").length;
    procSum.textContent = rows.length + " processes · " + running + " running";
  }
  function resetArm() {
    armed = false;
    clearTimeout(armTimer);
    endBtn.classList.remove("armed");
    endBtn.textContent = "End Process…";
  }
  function selectProc(tr) {
    $$("#proc-table tbody tr.sel").forEach(r => r.classList.remove("sel"));
    tr.classList.add("sel");
    procOut.textContent = "Selected: " + tr.cells[0].textContent + " (pid " + tr.cells[1].textContent + ")";
  }
  procTable.addEventListener("click", e => {
    const tr = e.target.closest("tbody tr");
    if (!tr) return;
    resetArm();
    selectProc(tr);
  });
  $("#inspect-proc").addEventListener("click", () => {
    const tr = $("#proc-table tbody tr.sel");
    if (!tr) return;
    procOut.textContent = tr.cells[0].textContent + ": " + tr.cells[3].textContent + " CPU · " +
      tr.cells[4].textContent + " memory · " + tr.cells[5].textContent + " · user " + tr.cells[2].textContent;
  });
  endBtn.addEventListener("click", () => {
    const tr = $("#proc-table tbody tr.sel");
    if (!tr) return;
    if (!armed) {
      armed = true;
      endBtn.classList.add("armed");
      endBtn.textContent = "Click Again";
      procOut.textContent = "End " + tr.cells[0].textContent + " (pid " + tr.cells[1].textContent + ")? Click End Process again.";
      armTimer = setTimeout(resetArm, 4000);
      return;
    }
    const name = tr.cells[0].textContent, pid = tr.cells[1].textContent;
    const next = tr.nextElementSibling || tr.previousElementSibling;
    tr.remove();
    resetArm();
    updateProcSum();
    if (next) {
      selectProc(next);
      procOut.textContent = "Ended " + name + " (pid " + pid + "). Selected: " + next.cells[0].textContent + " (pid " + next.cells[1].textContent + ")";
    } else {
      procOut.textContent = "Ended " + name + " (pid " + pid + ").";
    }
  });

  /* ---------- Storage pane ---------- */
  const storeTable = $("#store-table");
  storeTable.addEventListener("click", e => {
    const tr = e.target.closest("tbody tr");
    if (!tr) return;
    $$("#store-table tbody tr.sel").forEach(r => r.classList.remove("sel"));
    tr.classList.add("sel");
  });

  /* ---------- night switch (Appearance: day and night) ---------- */
  const nightToggle = $("#night-toggle");
  nightToggle.addEventListener("change", () => {
    document.documentElement.classList.toggle("night", nightToggle.checked);
    scheduleRender();
  });

  /* ---------- title bar boxes ---------- */
  const win = $("#win-monitor");
  win.querySelector(".tbox.close").addEventListener("click", () => { location.href = "index.html"; });
  win.querySelector(".tbox.zoom").addEventListener("click", () => {
    win.classList.toggle("zoomed");
    scheduleRender();
  });
  win.querySelector(".tbox.shade").addEventListener("click", () => {
    win.classList.toggle("shaded");
    scheduleRender();
  });

  /* ---------- boot ---------- */
  updateProcSum();
  renderAll();
})();
