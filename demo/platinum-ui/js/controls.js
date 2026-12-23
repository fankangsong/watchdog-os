(function () {
  "use strict";
  const $ = s => document.querySelector(s);
  const $$ = s => [...document.querySelectorAll(s)];

  /* segmented control: the chosen segment stays pressed (.on) */
  $$(".seg button").forEach(b => b.addEventListener("click", () => {
    $$(".seg button").forEach(x => { x.classList.remove("on"); x.setAttribute("aria-pressed", "false"); });
    b.classList.add("on");
    b.setAttribute("aria-pressed", "true");
  }));

  /* two-click delete: .danger words, then .armed red face for 4 seconds */
  const dangerBtn = $("#danger-btn"), out = $("#btn-readout");
  let armTimer = 0;
  function resetDanger() {
    clearTimeout(armTimer);
    dangerBtn.classList.remove("armed");
    dangerBtn.classList.add("danger");
    dangerBtn.textContent = "Delete";
  }
  dangerBtn.addEventListener("click", () => {
    if (dangerBtn.classList.contains("armed")) {
      resetDanger();
      out.innerHTML = "Deleted <b>demo</b> — second click confirmed (nothing really removed).";
    } else {
      dangerBtn.classList.remove("danger");
      dangerBtn.classList.add("armed");
      dangerBtn.textContent = "Click Again";
      out.textContent = "Armed: click again within 4 seconds to confirm.";
      clearTimeout(armTimer);
      armTimer = setTimeout(resetDanger, 4000);
    }
  });

  /* combo button: body is a switch, arrow opens the shared menu under it */
  const combo = $("#combo"), cbody = $("#combo-body"), carrow = $("#combo-arrow");
  const cmenu = $("#combo-menu"), cout = $("#combo-readout");
  const comboMenu = platinumMenu(cmenu, {
    anchor: combo,
    opened() { carrow.classList.add("open"); carrow.setAttribute("aria-expanded", "true"); },
    closed() { carrow.classList.remove("open"); carrow.setAttribute("aria-expanded", "false"); },
    fill() {
      cmenu.replaceChildren(
        platinumMenu.row({ label: "Corkboard", check: true, act: () => { cout.textContent = "Corkboard view chosen."; } }),
        platinumMenu.row({ label: "List", act: () => { cout.textContent = "List view chosen."; } }),
        platinumMenu.row("-"),
        platinumMenu.row({ label: "New Note", act: () => { cout.textContent = "New Note chosen."; } }),
        platinumMenu.row({ label: "Delete Note", dis: true })
      );
    }
  });
  carrow.addEventListener("click", () => {
    if (comboMenu.isOpen) comboMenu.close(); else comboMenu.under(combo);
  });
  cbody.addEventListener("click", () => {
    if (comboMenu.isOpen) comboMenu.close();
    const on = cbody.classList.toggle("open");
    cout.textContent = on ? "Corkboard is on (the body stays pressed as a switch)." : "Corkboard is off.";
  });

  /* push button + shared Platinum menu (keyboard: arrows, Return, Escape) */
  const actionsBtn = $("#actions-btn"), actMenu = $("#actions-menu"), menuOut = $("#menu-readout");
  function picked(word) { menuOut.innerHTML = "Picked: <b>" + word + "</b>"; }
  platinumMenu(actMenu, {
    button: actionsBtn,
    fill() {
      actMenu.replaceChildren(
        platinumMenu.row({ label: "New Note", act: () => picked("New Note") }),
        platinumMenu.row({ label: "Open…", act: () => picked("Open…") }),
        platinumMenu.row({ label: "Duplicate", act: () => picked("Duplicate") }),
        platinumMenu.row("-"),
        platinumMenu.row({ label: "Move to Trash", act: () => picked("Move to Trash") }),
        platinumMenu.row("-"),
        platinumMenu.row({ label: "Show Info", dis: true, title: "Not available in this demo" }),
        platinumMenu.row({ label: "Corkboard", check: true, act: () => picked("Corkboard") })
      );
    }
  });

  /* menu with 16px icons and a check mark on the chosen row */
  const appsBtn = $("#apps-btn"), appsEl = $("#apps-menu");
  const apps = [
    { name: "Activity Monitor", icon: "activity.svg" },
    { name: "Analytics", icon: "analytics.svg" },
    { name: "Hub", icon: "hub.svg" },
    { name: "Darkroom", icon: "darkroom.svg" },
    { name: "Solana", icon: "solana.svg" }
  ];
  let currentApp = "Activity Monitor";
  function iconRow(name, icon, checked) {
    const frag = document.createDocumentFragment();
    const ico = document.createElement("span");
    ico.className = "dd-ico";
    const img = document.createElement("img");
    img.src = "img/icons/" + icon;
    img.alt = "";
    ico.append(img);
    frag.append(ico, document.createTextNode(name));
    return platinumMenu.row({ label: frag, check: checked });
  }
  platinumMenu(appsEl, {
    button: appsBtn,
    min: 190,
    current: () => {
      const chk = appsEl.querySelector(".dd-chk");
      return chk ? chk.closest(".dd-item") : null;
    },
    pick(row) {
      currentApp = [...row.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent).join("").trim();
      menuOut.innerHTML = "Chosen app: <b>" + currentApp + "</b>";
    },
    fill() {
      appsEl.replaceChildren(...apps.map(a => iconRow(a.name, a.icon, a.name === currentApp)));
    }
  });

  /* tabs */
  const tabs = $$(".tabbar .tab");
  function selectTab(tab) {
    tabs.forEach(t => {
      const on = t === tab;
      t.classList.toggle("active", on);
      t.setAttribute("aria-selected", on ? "true" : "false");
      t.tabIndex = on ? 0 : -1;
      document.getElementById(t.getAttribute("aria-controls")).hidden = !on;
    });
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

  /* list box: row selection and the scroll bar's thumb-merge classes */
  const list = $("#file-list"), listOut = $("#list-readout");
  list.addEventListener("click", e => {
    const tr = e.target.closest("tr");
    if (!tr || tr.closest("thead")) return;
    $$("#file-list tbody tr.sel").forEach(r => r.classList.remove("sel"));
    tr.classList.add("sel");
    listOut.innerHTML = "Selected: <b>" + tr.cells[0].textContent + "</b>";
  });
  const lb = $(".listbox");
  function syncScroll() {
    lb.classList.toggle("scrolled-y", lb.scrollTop > 0);
    lb.classList.toggle("at-y-end", Math.ceil(lb.scrollTop + lb.clientHeight) >= lb.scrollHeight - 1);
    lb.classList.toggle("scrolled-x", lb.scrollLeft > 0);
    lb.classList.toggle("at-x-end", Math.ceil(lb.scrollLeft + lb.clientWidth) >= lb.scrollWidth - 1);
  }
  lb.addEventListener("scroll", syncScroll, { passive: true });
  syncScroll();
})();
