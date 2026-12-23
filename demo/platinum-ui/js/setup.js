/* Setup Assistant — 首次运行配置引导（静态 demo）。
   模拟 web 端向导：分步收集 ~/.watchdog-os/config.yaml 的 system 配置、校验、生成 JWT 密钥、
   Review 汇总与脱敏 YAML 预览，最后模拟「写入 config.yaml」；apps 默认值由服务端自动初始化。
   全部状态在当前页面，不发送网络请求。 */
(function () {
  "use strict";

  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => Array.prototype.slice.call((r || document).querySelectorAll(s));

  const STEPS = [
    { id: "start", name: "Start" },
    { id: "account", name: "Account" },
    { id: "security", name: "Security" },
    { id: "server", name: "Server" },
    { id: "review", name: "Review" }
  ];

  const DEFAULT_NOTES = {
    start: "Everything is stored in ~/.watchdog-os/config.yaml. App settings start with defaults and can be personalized later in each app.",
    account: "The access password is stored only in config.yaml on this machine.",
    security: "The JWT secret signs session cookies. Generate one or paste your own (at least 32 bytes).",
    server: "Changing the port, listen address, or base path requires restarting WatchDog OS after setup.",
    review: "Nothing is saved until you press Write Config."
  };

  const DURATIONS = {
    "3600": "1 hour", "43200": "12 hours", "86400": "1 day",
    "604800": "7 days", "2592000": "30 days"
  };

  // 启动时的默认监听参数：提交值与之一致时热切换，否则模拟 Restart required。
  const BOOT = { port: "3000", host: "0.0.0.0", basePath: "/" };

  // 10px 像素对勾（与 checkbox 的勾同形，换成 pass mark 的绿）。
  const CHECK_SVG = '<svg viewBox="0 0 10 10" width="10" height="10" shape-rendering="crispEdges" aria-hidden="true"><path fill="#1f9e33" d="M1 4h1v1H1zM2 5h1v1H2zM3 6h1v1H3zM4 7h1v1H4zM5 6h1v1H5zM6 5h1v1H6zM7 4h1v1H7zM8 3h1v1H8zM8 2h1v1H8zM2 4h1v1H2zM3 5h1v1H3zM4 6h1v1H4zM5 5h1v1H5zM6 4h1v1H6zM7 3h1v1H7z"/></svg>';

  const el = {
    win: $("#setup-win"),
    away: $("#setup-away"),
    awayTitle: $('[data-role="away-title"]'),
    awayMsg: $('[data-role="away-msg"]'),
    steps: $('[data-role="steps"]'),
    count: $('[data-role="count"]'),
    pages: $$(".setup-page"),
    note: $('[data-role="note"]'),
    back: $('[data-act="back"]'),
    next: $('[data-act="next"]'),
    password: $("#setup-password"),
    username: $("#setup-username"),
    jwt: $("#setup-jwt"),
    jwtState: $("#setup-jwt-state"),
    jwtExp: $("#setup-jwt-exp"),
    rememberExp: $("#setup-remember-exp"),
    cookieSecure: $("#setup-cookie-secure"),
    origins: $("#setup-origins"),
    port: $("#setup-port"),
    host: $("#setup-host"),
    base: $("#setup-base"),
    review: $('[data-role="review"]'),
    preview: $('[data-role="preview"]'),
    listen: $('[data-role="listen"]'),
    night: $('[data-role="night"]')
  };

  const state = {
    step: 0,
    mode: "form", // form | done | restart
    busy: false,
    generated: false,
    listen: null,
    note: { text: "", kind: "" }
  };
  let timer = null;

  // ---- helpers ------------------------------------------------------------
  function setNote(text, kind) {
    state.note = { text: text || "", kind: kind || "" };
  }
  function byteLen(s) { return new TextEncoder().encode(s).length; }
  function clearInvalid() {
    $$("input[aria-invalid]").forEach((i) => i.removeAttribute("aria-invalid"));
  }
  function clearNoteError() {
    if (state.note.kind === "err") setNote(DEFAULT_NOTES[STEPS[state.step].id], "");
  }
  function markInvalid(input) {
    input.setAttribute("aria-invalid", "true");
    return input;
  }
  function normBase(s) {
    let b = String(s || "").trim() || "/";
    if (!b.startsWith("/")) b = "/" + b;
    if (b.length > 1) b = b.replace(/\/+$/, "") || "/";
    return b;
  }
  function parseOrigins(raw) {
    const parts = String(raw || "").split(/[\n,]/).map((s) => s.trim()).filter(Boolean);
    const out = [];
    for (const item of parts) {
      const s = item.replace(/\/+$/, "").toLowerCase();
      try {
        const u = new URL(s);
        if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error("protocol");
        if (u.pathname !== "/" && u.pathname !== "") throw new Error("path");
        out.push(s);
      } catch {
        return { ok: false, msg: "Invalid origin: " + item + ". Use http:// or https:// with no path." };
      }
    }
    return { ok: true, list: Array.from(new Set(out)) };
  }

  // ---- render -------------------------------------------------------------
  function renderSteps() {
    const endMode = state.mode === "done" || state.mode === "restart";
    el.steps.replaceChildren.apply(el.steps, STEPS.map((s, i) => {
      const done = endMode || i < state.step;
      const cur = !endMode && i === state.step;
      const li = document.createElement("li");
      li.className = done ? "done" : cur ? "cur" : "todo";
      if (cur) li.setAttribute("aria-current", "step");

      const mark = document.createElement("span");
      mark.className = "mark";
      if (done) {
        mark.innerHTML = CHECK_SVG;
      } else if (cur) {
        const dot = document.createElement("i");
        dot.className = "dot";
        mark.appendChild(dot);
      }
      const name = document.createElement("span");
      name.textContent = s.name;
      li.append(mark, name);
      return li;
    }));
    if (state.mode === "done") {
      el.count.textContent = "Setup Complete";
    } else if (state.mode === "restart") {
      el.count.textContent = "Restart Required";
    } else {
      const cur = STEPS[state.step];
      el.count.textContent = "Step " + (state.step + 1) + " of " + STEPS.length + ": " + cur.name;
    }
  }

  function currentValues() {
    const password = el.password.value;
    const username = el.username.value.trim();
    const jwt = el.jwt.value.trim();
    const portRaw = el.port.value.trim();
    const hostRaw = el.host.value.trim();
    const baseRaw = el.base.value.trim();
    return {
      password: password,
      username: username,
      jwt: jwt,
      jwtBytes: byteLen(jwt),
      portRaw: portRaw,
      port: portRaw || BOOT.port,
      hostRaw: hostRaw,
      host: hostRaw || BOOT.host,
      baseRaw: baseRaw,
      base: baseRaw || BOOT.basePath,
      jwtExp: el.jwtExp.value,
      rememberExp: el.rememberExp.value,
      cookieSecure: el.cookieSecure.value,
      origins: parseOrigins(el.origins.value)
    };
  }

  function reviewRows() {
    const v = currentValues();
    const originText = v.origins.ok && v.origins.list.length
      ? v.origins.list.join(", ")
      : "Same origin only";
    return [
      { name: "Password", value: v.password ? "Set · " + v.password.length + " characters" : "Not set", bad: !v.password },
      { name: "User name", value: v.username || "Not set — password only", dim: !v.username },
      { name: "JWT secret", value: v.jwt ? (state.generated ? "Generated · 64 hex" : "Set · " + v.jwtBytes + " bytes") : "Not set", bad: !v.jwt },
      { name: "Session", value: DURATIONS[v.jwtExp] + " · remember " + DURATIONS[v.rememberExp] + " · cookie " + v.cookieSecure },
      { name: "Server", value: v.host + ":" + v.port + " · base " + v.base },
      { name: "Origins", value: originText, dim: !(v.origins.ok && v.origins.list.length) },
      { name: "Apps", value: "Defaults · personalize in each app later", dim: true }
    ];
  }

  // 脱敏后的 system 段 YAML 预览（与真实 Setup Assistant 的 reviewYaml 保持一致）。
  function yamlPreview() {
    const v = currentValues();
    const jwt = v.jwt ? v.jwt.slice(0, 8) + "..." + v.jwt.slice(-4) : "";
    const originLines = v.origins.ok && v.origins.list.length
      ? ["    publicOrigin:", ...v.origins.list.map((o) => "      - " + JSON.stringify(o))]
      : ["    publicOrigin: []"];
    const lines = [
      "system:",
      "  server:",
      "    port: " + (Number(v.port) || v.port),
      "    host: " + JSON.stringify(v.host),
      "    basePath: " + JSON.stringify(v.base || "/"),
      "  auth:",
      "    password: " + (v.password ? "********" : '""'),
      "    username: " + JSON.stringify(v.username),
      "    jwtSecret: " + (jwt ? JSON.stringify(jwt) : '""'),
      "    jwtExpiresIn: " + v.jwtExp,
      "    rememberExpiresIn: " + v.rememberExp,
      "    cookieSecure: " + v.cookieSecure,
      ...originLines,
      "# apps: defaults are initialized automatically; personalize them in each app Settings window."
    ];
    return lines.join("\n");
  }

  function renderReview() {
    el.review.replaceChildren.apply(el.review, reviewRows().map((r) => {
      const row = document.createElement("div");
      row.className = "setup-rrow";

      const mark = document.createElement("span");
      mark.className = "rmark";

      const name = document.createElement("span");
      name.className = "rname";
      name.textContent = r.name;

      const val = document.createElement("span");
      val.className = "rval" + (r.bad ? " bad" : r.dim ? " dim" : "");
      val.textContent = r.value;
      row.append(mark, name, val);
      return row;
    }));
    el.preview.textContent = yamlPreview();
  }

  function renderButtons() {
    const form = state.mode === "form";
    const last = state.step === STEPS.length - 1;
    el.back.hidden = !form;
    el.back.disabled = state.busy || state.step === 0;
    el.next.disabled = state.busy;
    if (state.mode === "done") el.next.textContent = "Continue to Login";
    else if (state.mode === "restart") el.next.textContent = "Reload";
    else if (state.busy) el.next.textContent = "Writing…";
    else el.next.textContent = last ? "Write Config" : "Continue";
  }

  function render() {
    const endMode = state.mode === "done" || state.mode === "restart";
    const id = endMode ? state.mode : STEPS[state.step].id;
    el.pages.forEach((p) => { p.hidden = p.dataset.step !== id; });
    renderSteps();
    renderButtons();
    if (state.mode === "form" && STEPS[state.step].id === "review") renderReview();
    if (state.mode === "restart" && state.listen) {
      const l = state.listen;
      el.listen.textContent = l.host + ":" + l.port + (l.basePath === "/" ? "/" : l.basePath);
    }
    el.note.textContent = state.note.text;
    el.note.className = "setup-note" + (state.note.kind ? " " + state.note.kind : "");
  }

  // ---- navigation ---------------------------------------------------------
  function setStep(i) {
    state.step = i;
    setNote(DEFAULT_NOTES[STEPS[i].id], "");
    clearInvalid();
    render();
    const page = el.pages.find((p) => p.dataset.step === STEPS[i].id);
    const target = page.querySelector("input[type=text], input[type=password], select") || el.next;
    target.focus({ preventScroll: true });
  }

  function validateStep(i) {
    const v = currentValues();
    if (i === 1) {
      if (!v.password.trim()) {
        return { field: markInvalid(el.password), msg: "Enter an access password to continue." };
      }
      if (v.username && !/^[A-Za-z0-9_.-]{1,64}$/.test(v.username)) {
        return { field: markInvalid(el.username), msg: "User name may only contain letters, digits, dot, underscore, and dash (max 64)." };
      }
    }
    if (i === 2) {
      if (!v.jwt) return { field: markInvalid(el.jwt), msg: "JWT secret is required — generate one or paste your own." };
      if (v.jwtBytes < 32) return { field: markInvalid(el.jwt), msg: "JWT secret must be at least 32 bytes." };
      if (!v.origins.ok) return { field: markInvalid(el.origins), msg: v.origins.msg };
    }
    if (i === 3) {
      if (!/^\d+$/.test(v.portRaw) || Number(v.portRaw) < 1 || Number(v.portRaw) > 65535) {
        return { field: markInvalid(el.port), msg: "Port must be a number from 1 to 65535." };
      }
      if (!v.hostRaw) {
        return { field: markInvalid(el.host), msg: "Listen address is required." };
      }
      if (v.baseRaw && (!v.baseRaw.startsWith("/") || /\s/.test(v.baseRaw))) {
        return { field: markInvalid(el.base), msg: "Base path must start with / (for example /tkp)." };
      }
    }
    return null;
  }

  function onNext() {
    if (state.busy) return;
    if (state.mode === "done" || state.mode === "restart") { finish(); return; }
    if (state.step === STEPS.length - 1) { apply(); return; }
    const err = validateStep(state.step);
    if (err) {
      setNote(err.msg, "err");
      render();
      err.field.focus({ preventScroll: true });
      return;
    }
    setStep(state.step + 1);
  }

  function onBack() {
    if (state.busy || state.mode !== "form" || state.step === 0) return;
    setStep(state.step - 1);
  }

  function apply() {
    state.busy = true;
    setNote("Writing configuration…", "");
    render();
    clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      state.busy = false;
      const v = currentValues();
      const base = normBase(v.base);
      const changed = v.host !== BOOT.host || v.port !== BOOT.port || base !== BOOT.basePath;
      state.listen = { host: v.host, port: v.port, basePath: base };
      if (changed) {
        state.mode = "restart";
        setNote("Configuration saved. Restart WatchDog OS to apply the new server settings.", "ok");
      } else {
        state.mode = "done";
        setNote("Configuration saved to ~/.watchdog-os/config.yaml.", "ok");
      }
      render();
      el.next.focus({ preventScroll: true });
    }, 700);
  }

  function finish() {
    if (state.busy) return;
    el.win.hidden = true;
    el.away.hidden = false;
    if (state.mode === "restart") {
      el.awayTitle.textContent = "Restart required";
      el.awayMsg.textContent = "Restart WatchDog OS with the new settings, then reload this page to sign in.";
    } else {
      el.awayTitle.textContent = "Setup complete";
      el.awayMsg.textContent = "config.yaml is written — you can sign in now.";
    }
    $('[data-act="reopen"]').focus({ preventScroll: true });
  }

  function resetAll(focusNext) {
    clearTimeout(timer);
    timer = null;
    state.step = 0;
    state.mode = "form";
    state.busy = false;
    state.generated = false;
    state.listen = null;
    setNote(DEFAULT_NOTES.start, "");

    el.password.value = "";
    el.username.value = "";
    el.jwt.value = "";
    el.jwtExp.value = "86400";
    el.rememberExp.value = "604800";
    el.cookieSecure.value = "auto";
    el.origins.value = "";
    el.port.value = "3000";
    el.host.value = "0.0.0.0";
    el.base.value = "/";
    el.jwtState.textContent = "Not set — generate one or paste your own.";
    clearInvalid();

    el.win.hidden = false;
    el.away.hidden = true;
    render();
    if (focusNext) el.next.focus({ preventScroll: true });
  }

  // ---- security helpers ---------------------------------------------------
  function updateJwtState() {
    const v = el.jwt.value.trim();
    if (!v) {
      el.jwtState.textContent = "Not set — generate one or paste your own.";
      return;
    }
    el.jwtState.textContent = state.generated
      ? "Generated · 64 hex characters"
      : "Custom secret · " + byteLen(v) + " bytes";
  }

  function generateSecret() {
    const bytes = new Uint8Array(32);
    crypto.getRandomValues(bytes);
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
    el.jwt.value = hex;
    el.jwt.removeAttribute("aria-invalid");
    state.generated = true;
    el.jwtState.textContent = "Generated · 64 hex characters";
    clearNoteError();
    render();
  }

  // ---- wiring -------------------------------------------------------------
  function wire() {
    document.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-act]");
      if (!btn) return;
      switch (btn.dataset.act) {
        case "back": onBack(); break;
        case "next": onNext(); break;
        case "generate": generateSecret(); break;
        case "reopen": resetAll(true); break;
        case "reset":
          el.night.checked = false;
          document.documentElement.classList.remove("night");
          resetAll(true);
          break;
      }
    });

    [el.password, el.username, el.origins].forEach((input) => {
      input.addEventListener("input", () => {
        input.removeAttribute("aria-invalid");
        clearNoteError();
        render();
      });
    });
    el.jwt.addEventListener("input", () => {
      state.generated = false;
      el.jwt.removeAttribute("aria-invalid");
      updateJwtState();
      clearNoteError();
      render();
    });
    [el.port, el.host, el.base].forEach((input) => {
      input.addEventListener("input", () => {
        input.removeAttribute("aria-invalid");
        clearNoteError();
        render();
      });
    });
    el.night.addEventListener("change", () => {
      document.documentElement.classList.toggle("night", el.night.checked);
    });

    document.addEventListener("keydown", (e) => {
      // 强制引导：窗口显示时 Esc 不关闭。
      if (el.win.hidden || e.key === "Escape") return;
      if (e.key !== "Enter") return;
      const t = e.target;
      if (t && (t.tagName === "BUTTON" || t.tagName === "SELECT" || t.tagName === "TEXTAREA")) return;
      e.preventDefault();
      onNext();
    });
  }

  wire();
  resetAll(false);
})();
