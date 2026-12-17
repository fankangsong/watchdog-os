/* Chat — a static demo of web/apps/ChatApp.tsx's behaviour.
   Every feature of the app is here (sessions, streaming, reasoning and tool
   timelines, background runs, slash skills, model choices, token counts,
   usage dashboard, confirmation alerts, copy), but the backend is replaced
   by sample data and a scripted SSE stream in this file: no request leaves
   the page. The Platinum menus, dialogs and window chrome are the shared
   blocks; this script keeps only what is this app's own. */
(function () {
  "use strict";
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const delay = (ms) => new Promise((res) => setTimeout(res, ms));
  const uid = () => `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]
  ));
  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  };
  const setState = (node, html) => { node.innerHTML = html; };

  /* ---------- the small pure helpers ChatApp uses ---------- */
  const STEP_CLIP = 2000;
  function clip(s) { return s.length > STEP_CLIP ? s.slice(0, STEP_CLIP) + "…" : s; }
  function stringifyClip(v) {
    if (v === undefined || v === null) return undefined;
    let s;
    if (typeof v === "string") s = v;
    else { try { s = JSON.stringify(v); } catch { s = String(v); } }
    return s ? clip(s) : undefined;
  }
  function pickStr(d, keys) {
    for (const k of keys) {
      const v = d[k];
      if (typeof v === "string" && v) return v;
      if (v !== undefined && v !== null && typeof v !== "string") return v;
    }
    return undefined;
  }
  function stepStatus(d) {
    const raw = [d.status, d.state, d.phase].find((v) => typeof v === "string");
    if (!raw) return "running";
    const s = raw.toLowerCase();
    if (/error|fail/.test(s)) return "error";
    if (/done|complete|finish|success|ok|end/.test(s)) return "done";
    return "running";
  }
  function toolName(d) {
    const tool = [d.tool, d.name, d.tool_name, d.id].find((v) => typeof v === "string" && v);
    const emoji = typeof d.emoji === "string" && d.emoji ? d.emoji : undefined;
    const label = typeof d.label === "string" && d.label ? `· ${d.label}` : undefined;
    return [emoji, tool || "Tool", label].filter(Boolean).join(" ");
  }
  function toolLabel(d) {
    const n = toolName(d);
    return n === "Tool" ? "Running Tool…" : `Running Tool: ${n}…`;
  }
  function upsertStep(steps, incoming) {
    const last = steps[steps.length - 1];
    if (last && last.key === incoming.key) {
      const merged = { ...last };
      if (incoming.status !== "running") {
        merged.status = incoming.status;
        merged.endedAt = incoming.endedAt ?? Date.now();
      }
      if (incoming.args !== undefined) merged.args = incoming.args;
      if (incoming.result !== undefined) merged.result = incoming.result;
      if (incoming.detail !== undefined) merged.detail = incoming.detail;
      return [...steps.slice(0, -1), merged];
    }
    const closed = last && last.status === "running"
      ? [...steps.slice(0, -1), { ...last, status: "done", endedAt: Date.now() }]
      : steps;
    return [...closed, incoming];
  }
  function closeRunning(steps, status) {
    const now = Date.now();
    return steps.map((s) => s.status === "running" ? { ...s, status, endedAt: s.endedAt ?? now } : s);
  }
  function fmtChatTime(at) {
    if (!at) return "";
    const d = new Date(at);
    const hm = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
    if (d.toDateString() === new Date().toDateString()) return hm;
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")} ${hm}`;
  }
  function sessionUnits(label) {
    let units = 0;
    for (const ch of label) units += (ch.codePointAt(0) || 0) >= 0x2e80 ? 2 : 1;
    return units;
  }
  function truncateSessionLabel(label, maxUnits = 30) {
    if (sessionUnits(label) <= maxUnits) return label;
    let units = 0, out = "";
    for (const ch of label) {
      const w = (ch.codePointAt(0) || 0) >= 0x2e80 ? 2 : 1;
      if (units + w > maxUnits - 2) break;
      units += w; out += ch;
    }
    return `${out.trimEnd()}…`;
  }
  function filterSlashSkills(skills, query) {
    const q = query.trim().toLowerCase();
    return q ? skills.filter((s) => s.name.toLowerCase().includes(q) || s.description.toLowerCase().includes(q)) : skills;
  }
  function reconcileRun(bubbles, run, sessionId, registry, bump) {
    if (!run) return bubbles;
    const userIdx = bubbles.findIndex((b) => b.role === "user" && b.content.trim() === run.userBubble.content.trim());
    if (run.running) {
      return userIdx >= 0 ? [...bubbles, run.aiBubble] : [...bubbles, run.userBubble, run.aiBubble];
    }
    registry.delete(sessionId);
    bump();
    return userIdx >= 0 ? bubbles : [...bubbles, run.userBubble, run.aiBubble];
  }

  /* ---------- MarkdownPreview, small and safe: escape first, then wrap ---------- */
  function inlineMd(src) {
    let t = esc(src);
    t = t.replace(/`([^`]+)`/g, (_, c) => `<code>${c}</code>`);
    t = t.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
    t = t.replace(/(^|[^*])\*([^*]+)\*/g, "$1<em>$2</em>");
    t = t.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g,
      '<a href="$2" target="_blank" rel="noopener">$1</a>');
    return t;
  }
  function markdown(src) {
    const lines = String(src).replace(/\r\n?/g, "\n").split("\n");
    const out = [];
    let list = null, code = false, buf = [];
    const closeList = () => { if (list) { out.push(`</${list}>`); list = null; } };
    for (const line of lines) {
      if (/^```/.test(line)) {
        if (code) { out.push(`<pre><code>${esc(buf.join("\n"))}</code></pre>`); buf = []; code = false; }
        else { closeList(); code = true; }
        continue;
      }
      if (code) { buf.push(line); continue; }
      if (!line.trim()) { closeList(); continue; }
      let m;
      if ((m = /^(#{1,6})\s+(.*)$/.exec(line))) {
        closeList(); out.push(`<h${m[1].length}>${inlineMd(m[2])}</h${m[1].length}>`); continue;
      }
      if (/^\s*[-*+]\s+/.test(line)) {
        if (list !== "ul") { closeList(); out.push("<ul>"); list = "ul"; }
        out.push(`<li>${inlineMd(line.replace(/^\s*[-*+]\s+/, ""))}</li>`); continue;
      }
      if (/^\s*\d+[.)]\s+/.test(line)) {
        if (list !== "ol") { closeList(); out.push("<ol>"); list = "ol"; }
        out.push(`<li>${inlineMd(line.replace(/^\s*\d+[.)]\s+/, ""))}</li>`); continue;
      }
      if (/^>\s?/.test(line)) {
        closeList(); out.push(`<blockquote>${inlineMd(line.replace(/^>\s?/, ""))}</blockquote>`); continue;
      }
      if (/^(---+|\*\*\*+)$/.test(line.trim())) { closeList(); out.push("<hr>"); continue; }
      closeList(); out.push(`<p>${inlineMd(line)}</p>`);
    }
    closeList();
    if (code) out.push(`<pre><code>${esc(buf.join("\n"))}</code></pre>`);
    return out.join("");
  }

  /* ---------- sample data: the stands-in for /api/chat/* ---------- */
  const now = Date.now();
  const SAMPLE_SESSIONS = [
    { id: "s-1", title: "Fix The Build", updatedAt: now - 1000 * 60 * 12, messageCount: 8, inputTokens: 18340, outputTokens: 4210, model: "glm-5.3-flash" },
    { id: "s-2", title: "Weekend Trip Plan", updatedAt: now - 1000 * 60 * 60 * 5, messageCount: 14, inputTokens: 9205, outputTokens: 3302, model: "glm-5.3-flash" },
    { id: "s-3", title: "大阪の旅行計画と食べ物のメモ", updatedAt: now - 1000 * 60 * 60 * 26, messageCount: 6, inputTokens: 6120, outputTokens: 1880, model: "deepseek-reasoner" },
    { id: "s-4", title: "Notes On The Platinum Guide", updatedAt: now - 1000 * 60 * 60 * 24 * 4, messageCount: 21, inputTokens: 28540, outputTokens: 7710, model: "glm-5.3-flash" }
  ];
  const SAMPLE_HISTORY = {
    "s-1": [
      { role: "user", content: "The build fails with a type error in ChatApp. Can you look?", at: now - 1000 * 60 * 14 },
      { role: "assistant", content: "Sure. The error comes from a message union that lost its `role` field. Here is the short version:\n\n1. Keep `role` on every bubble.\n2. Filter error bubbles out of the next request.", at: now - 1000 * 60 * 13 }
    ],
    "s-2": [
      { role: "user", content: "Plan a weekend by the sea.", at: now - 1000 * 60 * 60 * 5 },
      { role: "assistant", content: "**Saturday**\n\n- Train at 9, arrive before noon\n- Walk the harbour, lunch by the water\n\n**Sunday**\n\n- The lighthouse in the morning\n- Back before dark", at: now - 1000 * 60 * 60 * 5 + 60000 }
    ],
    "s-3": [
      { role: "user", content: "大阪の旅程を短くまとめて。", at: now - 1000 * 60 * 60 * 26 },
      { role: "assistant", content: "大阪は2日でも十分楽しめます。\n\n- 1日目：道頓堀と心斎橋\n- 2日目：大阪城と天王寺", at: now - 1000 * 60 * 60 * 26 + 40000 }
    ],
    "s-4": [
      { role: "user", content: "What are the three greys for secondary text?", at: now - 1000 * 60 * 60 * 24 * 4 },
      { role: "assistant", content: "`#555` for words there to be read, `#777` for words you may pass over, `#999` for the faintest 10px bits beside them.", at: now - 1000 * 60 * 60 * 24 * 4 + 30000 }
    ]
  };
  const SAMPLE_SKILLS = [
    { name: "explain", description: "Explain a concept clearly, step by step", category: "general" },
    { name: "review", description: "Review code for bugs and rough edges", category: "code" },
    { name: "translate", description: "Translate the text that follows", category: "writing" },
    { name: "summarize", description: "Summarize a document in a few lines", category: "writing" },
    { name: "terminal", description: "Run a shell command in the workspace", category: "tools" },
    { name: "outline", description: "Turn notes into a short outline", category: "writing" }
  ];
  const SAMPLE_MODELS = {
    model: "glm-5.3-flash", provider: "zai",
    providers: [
      { slug: "zai", name: "Z.ai", isCurrent: true, models: ["glm-5.3-flash", "glm-5.3"], capabilities: { "glm-5.3-flash": { reasoning: true, fast: true }, "glm-5.3": { reasoning: true } } },
      { slug: "deepseek", name: "DeepSeek", isCurrent: false, models: ["deepseek-chat", "deepseek-reasoner"], capabilities: { "deepseek-reasoner": { reasoning: true } } },
      { slug: "openai", name: "OpenAI", isCurrent: false, models: ["gpt-5.1", "gpt-5.1-mini"], capabilities: { "gpt-5.1": { reasoning: true } } }
    ]
  };
  const EFFORTS = ["none", "minimal", "low", "medium", "high", "xhigh", "max", "ultra"];
  const SAMPLE_DEEPSEEK = {
    is_available: true,
    balance_infos: [
      { currency: "CNY", total_balance: "128.40", granted_balance: "10.00", topped_up_balance: "118.40" },
      { currency: "USD", total_balance: "6.20", granted_balance: "2.00", topped_up_balance: "4.20" }
    ]
  };
  const SAMPLE_BIGMODEL = {
    success: true,
    data: { balance: 86.32, availableBalance: 80.12, rechargeAmount: 100, giveAmount: 5, totalSpendAmount: 24.88, frozenBalance: 6.2 }
  };

  /* Demo-only switches: a static page cannot make the backend unavailable,
     refuse a delete or leave a key unconfigured, so the Demo menu does it. */
  const demo = { statusDown: false, sessionsError: false, forceError: false, forceDeleteError: false, usageError: false, usageDisabled: false };

  /* ---------- state, mirroring ChatApp ---------- */
  const S = {
    phase: "loading", detail: "",
    serverSessions: [], sessionsLoading: false, sessionsError: null,
    currentId: null, currentIdRef: null,
    messages: [], historyLoading: false,
    input: "", sidebarOpen: true,
    usageBySession: new Map(),
    skills: [], slashOpen: false, slashQuery: "", slashIndex: 0, skillsLoadedAt: 0,
    modelOptions: { model: "", provider: "", providers: [] }, selectedModel: null, reasoningEffort: "",
    runs: new Map(), viewRunKey: null, viewRunKeyRef: null,
    loadSeq: 0, thinkSec: 0,
    usageOpen: false, dsUsage: { status: "loading" }, bmUsage: { status: "loading" }, usageAt: 0,
    stick: true, alert: null,
    sessions: null, copyMenu: null, modelMenu: null, effortMenu: null
  };
  try { S.sidebarOpen = localStorage.getItem("watchdog-chat-sidebar") !== "hidden"; } catch { /* private mode */ }
  function persistSidebar() {
    try { localStorage.setItem("watchdog-chat-sidebar", S.sidebarOpen ? "open" : "hidden"); } catch { /* ignore */ }
  }
  function applyCurrentId(id) { S.currentIdRef = id; S.currentId = id; }
  function applyViewRunKey(k) { S.viewRunKeyRef = k; S.viewRunKey = k; }
  function currentRun() {
    const key = S.currentId ?? S.viewRunKey;
    return key ? (S.runs.get(key) || null) : null;
  }
  function selectedSession() { return S.serverSessions.find((s) => s.id === S.currentId) || null; }
  function runningIds() {
    const set = new Set();
    S.runs.forEach((r) => { if (r.running && r.sessionId) set.add(r.sessionId); });
    return set;
  }

  /* ---------- scripted stream, standing in for streamChat's SSE frames ---------- */
  function scriptedEvents(text, fail) {
    if (fail) return [
      { t: 700, fn: (h) => h.onError?.(new Error("Upstream returned 503: the model is overloaded. Try again.")) }
    ];
    const skill = /^\/(\S+)/.exec(text)?.[1] || "";
    const reply = [
      "Sure — here is a short **Platinum** answer:\n\n",
      "1. Sessions live on the server, not in this page.\n",
      "2. Replies stream token by token, including tool progress.\n\n",
      "```js\nconsole.log('hello from Hermes');\n```\n\n",
      "The scale follows the HIG: 12px type, 20px controls.\n\n",
      skill ? `The /${skill} skill keeps the reply on one topic.\n` : "Switch sessions any time — the stream keeps running.\n",
      "See the [design guide](https://example.com/platinum) for the full rules.\n"
    ];
    const events = [
      { t: 140, fn: (h) => h.onReasoning?.("The person wants a short answer. I will check the local date, read one file, then answer in Platinum's voice.\n") },
      { t: 170, fn: (h) => h.onToolProgress?.({ type: "hermes.tool.progress", emoji: "💻", tool: "terminal", label: "date", status: "running", args: { command: "date" } }) },
      { t: 640, fn: (h) => h.onToolProgress?.({ type: "hermes.tool.progress", emoji: "💻", tool: "terminal", label: "date", status: "done", result: "Fri Dec 18 01:04:22 2026" }) },
      { t: 170, fn: (h) => h.onToolCall?.([{ index: 0, id: "call_1", name: "read_file", arguments: '{"path":"notes.md"}' }]) },
      { t: 150, fn: (h) => h.onEvent?.({ type: "hermes.skill.used", skill: skill || "none", note: "example of an unknown event" }, "hermes.skill.used") }
    ];
    for (const chunk of reply) events.push({ t: 190, fn: (h) => h.onDelta?.(chunk) });
    events.push({ t: 130, fn: (h) => h.onUsage?.({ promptTokens: 1180 + textLength(text), completionTokens: 164, totalTokens: 1344 + textLength(text) }) });
    events.push({ t: 70, fn: (h) => h.onDone?.() });
    return events;
  }
  function textLength(s) { return Math.min(400, s.length); }
  async function mockStreamChat(opts) {
    const w = makeWaiter(opts.signal);
    if (!opts.sessionId) opts.onSessionId?.("sess-" + Date.now().toString(36));
    const last = opts.messages && opts.messages[opts.messages.length - 1];
    const willFail = demo.forceError;
    if (willFail) demo.forceError = false; // one-shot, like "fail the next turn"
    for (const e of scriptedEvents(last ? last.content : "", willFail)) {
      await w.wait(e.t);
      if (w.cancelled) { opts.onDone?.(); return; }
      (e.fn || e)(opts);
    }
    await w.wait(50);
    opts.onDone?.();
  }
  /* A waiter whose timers are released on abort, so Stop ends the stream at
     once and the callback chain stops where a real SSE would. */
  function makeWaiter(signal) {
    let cancelled = false;
    const pending = new Set();
    if (signal) signal.addEventListener("abort", () => {
      cancelled = true;
      for (const rec of [...pending]) { clearTimeout(rec.t); rec.done(); }
      pending.clear();
    }, { once: true });
    return {
      get cancelled() { return cancelled; },
      wait(ms) {
        return new Promise((done) => {
          if (cancelled) return done();
          const rec = { t: 0, done };
          rec.t = setTimeout(() => { pending.delete(rec); done(); }, ms);
          pending.add(rec);
        });
      }
    };
  }

  /* ---------- rendering ---------- */
  function renderDisabled() {
    const ready = S.phase === "ready";
    $("#chat-disabled").hidden = ready;
    $("#chat-root").hidden = !ready;
    if (ready) return;
    $("#chat-disabled-lead").textContent = S.phase === "loading"
      ? "Connecting To Hermes…" : "Hermes Is Disabled Or Unreachable";
    const tip = $("#chat-disabled-tip");
    tip.hidden = S.phase !== "unavailable";
    tip.textContent = S.detail ? `${S.detail}\nMake Sure The Server .env Enables The Chat Proxy (HERMES_ENABLED=true), Then Retry.` : "";
    tip.style.whiteSpace = "pre-line";
    $("#btn-retry-status").hidden = S.phase !== "unavailable";
  }

  function renderSessions() {
    const host = $("#sessions-host");
    host.replaceChildren();
    const count = $("#side-count");
    count.hidden = !(!S.sessionsLoading && !S.sessionsError && S.serverSessions.length > 0);
    count.textContent = String(S.serverSessions.length);

    const setButtons = () => {
      const sel = selectedSession();
      for (const id of ["#btn-delete", "#btn-tool-del"]) {
        const b = $(id);
        b.disabled = !sel;
        b.title = sel ? `Delete “${sel.title || sel.id}”` : "Select A Session To Delete";
      }
    };

    if (S.sessionsLoading) {
      host.append(el("div", "wd-chat-sess-empty", "Loading…"));
      setButtons(); return;
    }
    if (S.sessionsError) {
      const box = el("div", "wd-chat-sess-empty");
      box.append(document.createTextNode(S.sessionsError), document.createElement("br"));
      const retry = el("button", "ghost", "Retry");
      retry.type = "button";
      retry.addEventListener("click", () => void loadSessions());
      box.append(retry);
      host.append(box); setButtons(); return;
    }
    if (!S.serverSessions.length) {
      host.append(el("div", "wd-chat-sess-empty", "No Sessions Yet."));
      setButtons(); return;
    }
    const list = el("div", "listbox wd-chat-session-list");
    list.id = "session-list";
    list.tabIndex = 0;
    list.setAttribute("role", "listbox");
    list.setAttribute("aria-label", "Sessions");
    const running = runningIds();
    for (const s of S.serverSessions) {
      const row = el("div", "sitem" + (s.id === S.currentId ? " sel" : ""));
      row.setAttribute("role", "option");
      row.setAttribute("aria-selected", s.id === S.currentId ? "true" : "false");
      row.dataset.id = s.id;
      row.textContent = truncateSessionLabel(running.has(s.id) ? `● ${s.title || s.id}` : (s.title || s.id));
      row.title = s.title || s.id;
      row.addEventListener("click", () => void switchSession(s.id));
      list.append(row);
    }
    host.append(list);
    list.addEventListener("keydown", (e) => {
      if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
      e.preventDefault();
      const rows = [...list.querySelectorAll(".sitem")];
      const i = rows.findIndex((r) => r.classList.contains("sel"));
      const next = rows[i + (e.key === "ArrowDown" ? 1 : -1)];
      if (next && next.dataset.id) void switchSession(next.dataset.id);
    });
    setButtons();
  }

  function disclosure(summaryText, bodyNodes, extraClass) {
    const d = el("details", "wd-chat-disclosure" + (extraClass ? " " + extraClass : ""));
    const sum = el("summary", "", summaryText);
    d.append(sum);
    for (const n of bodyNodes) d.append(n);
    return d;
  }
  function pre(label, text) {
    const frag = document.createDocumentFragment();
    frag.append(el("div", "wd-chat-tools-detail-label", label), el("pre", "", text));
    return frag;
  }
  function toolTimeline(steps, live) {
    const running = steps.some((s) => s.status === "running");
    const list = el("div", "wd-chat-tools-list");
    steps.forEach((s, i) => {
      // A 12px slot carries a breathing lamp, the checkbox's pixel check or
      // a cross in the error ink — no font-dependent glyph for a finished step.
      const row = el("div", `wd-chat-tools-step ${s.status}` + (i === steps.length - 1 ? " last" : ""));
      row.append(el("span", "wd-chat-tools-mark"));
      row.append(el("span", "wd-chat-tools-step-name", s.name));
      const dur = s.status !== "running" && s.endedAt
        ? `${Math.max(1, Math.round((s.endedAt - s.startedAt) / 100) / 10)}s` : undefined;
      row.append(el("span", "wd-chat-tools-step-state",
        s.status === "running" ? "Running…" : s.status === "error" ? "Error" : dur || "Done"));
      list.append(row);
      if (s.args || s.result || s.detail) {
        const parts = [];
        if (s.args) parts.push(pre("Arguments", s.args));
        if (s.result) parts.push(pre("Result", s.result));
        if (s.detail) parts.push(pre("Event", s.detail));
        list.append(disclosure("Details", parts, "wd-chat-tools-detail"));
      }
    });
    return disclosure(`Tool Calls · ${steps.length}${running && live ? " · Running" : ""}`, [list], "wd-chat-tools-block");
  }
  function bubbleNode(b) {
    const run = currentRun();
    const active = run && run.aiBubble.id === b.id;
    const row = el("div", `wd-chat-row ${b.role}`);
    if (b.at) row.append(el("div", "wd-chat-time", fmtChatTime(b.at)));
    if (b.tool) row.append(el("div", "wd-chat-tool", b.tool));
    if (b.reasoning) {
      row.append(disclosure("Reasoning", [el("div", "wd-chat-reasoning-body", b.reasoning)], "wd-chat-reasoning"));
    }
    if (b.tools && b.tools.length) {
      row.append(toolTimeline(b.tools, !!(active && run && run.running)));
    }
    if (b.error) {
      row.append(el("div", "wd-chat-err", `Failed To Send: ${b.error}`));
    } else if (b.role === "user") {
      row.append(el("div", "wd-chat-user-text", b.content));
    } else if (b.content) {
      const body = el("div", "md");
      setState(body, markdown(b.content));
      row.append(body);
    } else if (active && run && run.thinkStart !== null) {
      // A barber pole says "at work, no progress to count": the well Apple's
      // Software Update draws, with a live lamp beside the elapsed seconds.
      const think = el("div", "wd-chat-thinking");
      think.append(el("div", "wd-chat-barber"));
      const line = el("div", "wd-chat-thinking-line");
      line.append(el("span", "wd-chat-live-dot"));
      line.append(el("span", "wd-chat-thinking-title", `Thinking · ${S.thinkSec}s Elapsed`));
      line.append(el("span", "wd-chat-cursor"));
      think.append(line);
      if (run.thinkTool) think.append(el("div", "wd-chat-thinking-tool", run.thinkTool));
      row.append(think);
    } else if (active && run && run.running) {
      row.append(el("span", "wd-chat-cursor"));
    }
    return row;
  }
  function renderMessages() {
    const list = $("#msg-list");
    const scroll = $("#msg-scroll");
    const stick = S.stick;
    list.replaceChildren();
    if (S.historyLoading) list.append(el("div", "wd-chat-empty", "Loading Conversation…"));
    else if (!S.messages.length) list.append(el("div", "wd-chat-empty", "Start A Conversation With Hermes."));
    for (const b of S.messages) list.append(bubbleNode(b));
    if (stick) requestAnimationFrame(() => { scroll.scrollTop = scroll.scrollHeight; });
  }
  function renderToolbar() {
    const run = currentRun();
    const streaming = !!(run && run.running);
    const toggle = $("#btn-toggle-side");
    toggle.title = S.sidebarOpen ? "Hide Sessions Sidebar" : "Show Sessions Sidebar";
    toggle.setAttribute("aria-label", toggle.title);
    toggle.classList.toggle("open", !S.sidebarOpen);
    $("#toolbar-newdel").hidden = S.sidebarOpen;
    $("#btn-model").innerHTML = "";
    $("#btn-model").append(document.createTextNode(`Model: ${S.selectedModel?.model || S.modelOptions.model || "—"}`), el("i", "pop-tri"));
    $("#btn-effort").innerHTML = "";
    $("#btn-effort").append(document.createTextNode(`Thinking: ${S.reasoningEffort || "Default"}`), el("i", "pop-tri"));
    $("#btn-send").hidden = streaming;
    $("#btn-stop").hidden = !streaming;
    $("#run-dot").hidden = ![...S.runs.values()].some((r) => r.running && r.sessionId !== S.currentId);
  }
  function renderInput() {
    const ta = $("#chat-input");
    if (ta.value !== S.input) {
      const at = document.activeElement === ta;
      const pos = at ? ta.selectionStart : S.input.length;
      ta.value = S.input;
      if (at) ta.setSelectionRange(pos, pos);
    }
    ta.style.height = "auto";
    // The field is border-box: its client box is two pixels shorter than the
    // box itself. Give those two back, or a one-line field grows a bar that
    // fits no extra text (the fitField rule in docs/platinum.md).
    ta.style.height = Math.min(ta.scrollHeight + 2, 120) + "px";
    ta.disabled = !!currentRun()?.running || S.historyLoading || S.phase !== "ready";
    const streaming = !!currentRun()?.running;
    $("#chat-ph").hidden = !!S.input;
    $("#chat-ph").textContent = streaming
      ? "Replying…" : "Message Hermes… Enter to send · Shift+Enter newline · / for skills";
    $("#btn-send").disabled = !S.input.trim() || S.historyLoading || streaming;

    const slash = $("#slash");
    slash.hidden = !S.slashOpen;
    if (S.slashOpen) {
      const list = $("#slash-list");
      const matches = S.slashOpen ? filterSlashSkills(S.skills, S.slashQuery) : [];
      list.replaceChildren();
      if (!matches.length) {
        list.append(el("div", "sitem wd-chat-slash-empty", "No Skills Available"));
      } else {
        matches.forEach((s, i) => {
          const row = el("div", "sitem" + (i === S.slashIndex ? " sel" : ""));
          row.setAttribute("role", "option");
          row.setAttribute("aria-selected", i === S.slashIndex ? "true" : "false");
          row.append(el("span", "cat", s.category), el("span", "name", `/${s.name}`), el("span", "desc", s.description));
          row.addEventListener("mousedown", (e) => e.preventDefault());
          row.addEventListener("click", () => acceptSkill(s));
          list.append(row);
        });
      }
    }
  }
  function renderStatus() {
    const bar = $("#chat-status");
    bar.replaceChildren();
    const cur = S.serverSessions.find((s) => s.id === S.currentId) || null;
    const ctx = S.currentId ? S.usageBySession.get(S.currentId) : undefined;
    const stats = [
      { label: "input_tokens", value: cur?.inputTokens, title: "Server session — cumulative input tokens" },
      { label: "output_tokens", value: cur?.outputTokens, title: "Server session — cumulative output tokens" },
      { label: "prompt_tokens", value: ctx?.promptTokens, title: "Latest turn — prompt tokens (current context size)" }
    ];
    for (const s of stats) {
      if (s.value === undefined) continue;
      const wrap = el("span", "wd-chat-status-stat");
      wrap.title = s.title;
      wrap.append(el("span", "wd-chat-status-label", s.label), el("span", "wd-chat-status-value", String(s.value)));
      bar.append(wrap);
    }
    bar.append(el("span", "sp"));
    const link = el("a", "", "← All demos");
    link.href = "index.html";
    bar.append(link);
  }
  function renderUsage() {
    const at = $("#usage-updated");
    at.textContent = S.usageAt ? `Updated ${new Date(S.usageAt).toLocaleTimeString()}` : "";
    const ds = $("#usage-deepseek"), bm = $("#usage-bigmodel");
    ds.replaceChildren(); bm.replaceChildren();
    const state = (c) => {
      if (c.status === "loading") return el("div", "wd-usage-state", "Loading…");
      if (c.status === "error") return el("div", "wd-usage-state err", c.disabled ? "Not configured" : (c.error || "Unavailable"));
      return null;
    };
    const dsState = state(S.dsUsage);
    if (dsState) ds.append(dsState);
    else if (S.dsUsage.data) {
      const d = S.dsUsage.data;
      ds.append(el("div", `wd-usage-avail ${d.is_available ? "ok" : "bad"}`, d.is_available ? "Available" : "Insufficient balance"));
      for (const b of (d.balance_infos || [])) {
        const box = el("div", "wd-usage-balance");
        const line = el("div", "wd-usage-balance-line");
        line.append(el("span", "wd-usage-currency", b.currency), el("span", "wd-usage-total", b.total_balance));
        box.append(line, el("div", "wd-usage-sub", `Granted ${b.granted_balance} · Topped up ${b.topped_up_balance}`));
        ds.append(box);
      }
    }
    const bmState = state(S.bmUsage);
    if (bmState) bm.append(bmState);
    else {
      const b = S.bmUsage.data;
      if (b && b.success === false) bm.append(el("div", "wd-usage-state err", b.msg || "Upstream error"));
      else if (!b || !b.data) bm.append(el("div", "wd-usage-state", "No balance data"));
      else {
        const a = b.data;
        const fmt = (n) => typeof n === "number" ? n.toFixed(2) : "—";
        const box = el("div", "wd-usage-balance");
        const line = el("div", "wd-usage-balance-line");
        line.append(el("span", "wd-usage-currency", "CNY"), el("span", "wd-usage-total", fmt(a.availableBalance ?? a.balance)));
        box.append(line, el("div", "wd-usage-sub", `Available · Balance ${fmt(a.balance)}`));
        bm.append(box);
        bm.append(el("div", "wd-usage-sub", `Recharged ${fmt(a.rechargeAmount)} · Granted ${fmt(a.giveAmount)} · Spent ${fmt(a.totalSpendAmount)}`));
        if (a.frozenBalance > 0) bm.append(el("div", "wd-usage-sub", `Frozen ${fmt(a.frozenBalance)}`));
      }
    }
  }
  function renderAll() {
    renderDisabled();
    if (S.phase === "ready") {
      renderSessions(); renderMessages(); renderToolbar(); renderInput(); renderStatus();
      syncThinkTimer();
    }
    renderUsage();
  }
  function bump() { renderAll(); }

  /* ---------- thinking stopwatch ---------- */
  let thinkTimer = 0;
  function syncThinkTimer() {
    const run = currentRun();
    if (run && run.thinkStart !== null) {
      S.thinkSec = Math.floor((Date.now() - run.thinkStart) / 1000);
      if (!thinkTimer) thinkTimer = setInterval(() => {
        const r = currentRun();
        if (!r || r.thinkStart === null) { clearInterval(thinkTimer); thinkTimer = 0; return; }
        const sec = Math.floor((Date.now() - r.thinkStart) / 1000);
        if (sec !== S.thinkSec) { S.thinkSec = sec; renderMessages(); }
      }, 1000);
    } else if (thinkTimer) { clearInterval(thinkTimer); thinkTimer = 0; }
  }

  /* ---------- mock API ---------- */
  async function loadStatus() {
    S.phase = "loading"; S.detail = ""; renderDisabled();
    await delay(260);
    if (demo.statusDown) {
      S.phase = "unavailable";
      S.detail = "Hermes Chat Proxy Is Not Enabled On The Server";
    } else { S.phase = "ready"; }
    renderAll();
    if (S.phase === "ready") { void loadSessions(); void loadModelOptions(); }
  }
  async function loadSessions(silent = false) {
    if (!silent) S.sessionsLoading = true;
    S.sessionsError = null;
    renderSessions();
    await delay(320);
    try {
      if (demo.sessionsError) throw new Error("The session index could not be read.");
      S.serverSessions = SAMPLE_SESSIONS.map((s) => ({ ...s }));
    } catch (e) { S.sessionsError = e instanceof Error ? e.message : String(e); }
    finally { S.sessionsLoading = false; renderSessions(); renderStatus(); }
  }
  async function loadSkills(force = false) {
    const t = Date.now();
    if (!force && S.skillsLoadedAt && t - S.skillsLoadedAt < 5 * 60 * 1000) return;
    S.skillsLoadedAt = t;
    await delay(140);
    S.skills = SAMPLE_SKILLS.map((s) => ({ ...s }));
    if (S.slashOpen) renderInput();
  }
  async function loadModelOptions() {
    await delay(180);
    S.modelOptions = JSON.parse(JSON.stringify(SAMPLE_MODELS));
    if (!S.selectedModel && S.modelOptions.model) {
      S.selectedModel = { model: S.modelOptions.model, provider: S.modelOptions.provider };
    }
    renderToolbar();
  }
  async function fetchHistory(id) {
    await delay(280);
    return (SAMPLE_HISTORY[id] || []).map((b) => ({ ...b, at: b.at || 0 }));
  }
  async function deleteSession(id) {
    await delay(240);
    if (demo.forceDeleteError) throw new Error("The daemon refused to delete that session.");
  }
  async function loadUsage() {
    S.usageAt = Date.now();
    S.dsUsage = { status: "loading" };
    S.bmUsage = { status: "loading" };
    renderUsage();
    const [ds, bm] = await Promise.all([
      (async () => {
        await delay(360);
        if (demo.usageError) return { status: "error", error: "DeepSeek is answering with HTTP 502." };
        if (demo.usageDisabled) return { status: "error", disabled: true };
        return { status: "ok", data: JSON.parse(JSON.stringify(SAMPLE_DEEPSEEK)) };
      })(),
      (async () => {
        await delay(430);
        if (demo.usageError) return { status: "error", error: "BigModel is answering with HTTP 502." };
        if (demo.usageDisabled) return { status: "error", disabled: true };
        return { status: "ok", data: JSON.parse(JSON.stringify(SAMPLE_BIGMODEL)) };
      })()
    ]);
    S.dsUsage = ds; S.bmUsage = bm;
    renderUsage();
  }

  /* ---------- actions ---------- */
  async function switchSession(id) {
    if (id === S.currentIdRef) return;
    applyViewRunKey(null);
    const seq = ++S.loadSeq;
    applyCurrentId(id);
    S.messages = []; S.historyLoading = true; S.input = ""; S.slashOpen = false; S.stick = true;
    const run = S.runs.get(id) || null;
    renderAll();
    try {
      const bubbles = (await fetchHistory(id)).map((b) => ({ ...b, id: uid() }));
      if (S.loadSeq !== seq) return;
      S.messages = reconcileRun(bubbles, run, id, S.runs, bump);
    } catch (e) {
      if (S.loadSeq !== seq) return;
      showAlert("stop", "Load failed", e instanceof Error ? e.message : String(e),
        [{ id: "ok", label: "OK", role: "default" }]);
      applyCurrentId(null);
    } finally {
      if (S.loadSeq === seq) { S.historyLoading = false; renderAll(); }
    }
  }
  function newSession() {
    applyCurrentId(null);
    applyViewRunKey(null);
    S.messages = []; S.input = ""; S.slashOpen = false; S.slashQuery = ""; S.stick = true;
    renderAll();
    $("#chat-input").focus();
  }
  async function doDelete(s) {
    try {
      await deleteSession(s.id);
      S.serverSessions = S.serverSessions.filter((x) => x.id !== s.id);
      const run = S.runs.get(s.id);
      if (run) {
        if (run.running) run.controller.abort();
        S.runs.delete(s.id);
        bump();
      }
      if (s.id === S.currentIdRef) { applyCurrentId(null); S.messages = []; }
      renderAll();
    } catch (e) {
      showAlert("stop", "Delete failed", e instanceof Error ? e.message : String(e),
        [{ id: "ok", label: "OK", role: "default" }]);
    }
  }
  function requestDelete(s) {
    showAlert("caution", `Delete “${s.title}”?`,
      "The Conversation History On The Server Will Be Permanently Deleted. This Cannot Be Undone.",
      [
        { id: "cancel", label: "Cancel", role: "cancel" },
        { id: "ok", label: "Delete", role: "normal", act: () => void doDelete(s) }
      ], "cancel");
  }
  function acceptSkill(skill) {
    S.input = `/${skill.name} `;
    S.slashOpen = false; S.slashQuery = ""; S.slashIndex = 0;
    renderInput();
    requestAnimationFrame(() => $("#chat-input").focus());
  }
  function onInputChange(v) {
    S.input = v;
    const m = /^\/(\S*)$/.exec(v);
    if (m) {
      S.slashOpen = true; S.slashQuery = m[1];
      void loadSkills();
    } else { S.slashOpen = false; S.slashQuery = ""; }
    renderInput();
  }
  /* The hermes transcript keeps the finished turn; mirror it in the sample
     history so switching back after a completed run shows the same reply. */
  function rememberTurn(run) {
    if (!run.sessionId) return;
    const history = SAMPLE_HISTORY[run.sessionId] || (SAMPLE_HISTORY[run.sessionId] = []);
    const hasUser = history.some((b) => b.role === "user" && b.content === run.userBubble.content);
    if (!hasUser) history.push({ role: "user", content: run.userBubble.content, at: run.userBubble.at });
    if (run.aiBubble.content && !history.some((b) => b.role === "assistant" && b.content === run.aiBubble.content)) {
      history.push({ role: "assistant", content: run.aiBubble.content, at: run.aiBubble.at });
    }
  }
  function send() {
    const text = S.input.trim();
    const viewKey = S.currentId ?? S.viewRunKey;
    if (!text || S.historyLoading || S.phase !== "ready") return;
    if (viewKey && S.runs.get(viewKey)?.running) return;

    const apiMessages = [
      ...S.messages.filter((b) => !b.error && b.content).map((b) => ({ role: b.role, content: b.content })),
      { role: "user", content: text }
    ];
    const t = Date.now();
    const userBubble = { id: uid(), role: "user", content: text, at: t };
    const aiBubble = { id: uid(), role: "assistant", content: "", at: t };
    S.messages.push(userBubble, aiBubble);
    S.input = ""; S.slashOpen = false; S.slashQuery = "";
    S.stick = true;

    const ac = new AbortController();
    const isTemp = S.currentId === null;
    const key = isTemp ? `tmp:${aiBubble.id}` : S.currentId;
    const run = {
      key, sessionId: isTemp ? null : S.currentId,
      userBubble, aiBubble, controller: ac, running: true,
      thinkStart: Date.now(), thinkTool: ""
    };
    S.runs.set(key, run);
    if (isTemp) applyViewRunKey(key);
    renderAll();

    const aiId = aiBubble.id;
    const isLive = () => (S.currentIdRef ?? S.viewRunKeyRef) === run.key;
    const commit = (patch) => {
      run.aiBubble = { ...run.aiBubble, ...patch };
      if (isLive()) {
        const b = S.messages.find((x) => x.id === aiId);
        if (b) Object.assign(b, patch);
      }
      renderMessages(); renderToolbar(); renderInput(); renderStatus();
    };
    let tools = [];
    void mockStreamChat({
      messages: apiMessages,
      signal: ac.signal,
      sessionId: run.sessionId || undefined,
      model: S.selectedModel?.model || undefined,
      provider: S.selectedModel?.provider || undefined,
      reasoningEffort: S.reasoningEffort || undefined,
      onSessionId: (sid) => {
        if (run.sessionId === sid) return;
        const followed = S.viewRunKeyRef === run.key;
        S.runs.delete(run.key);
        run.key = sid; run.sessionId = sid;
        S.runs.set(sid, run);
        // The server would now list this transcript; add it to the sample
        // index so switching away and back behaves the same way here.
        if (!SAMPLE_SESSIONS.some((s) => s.id === sid)) {
          SAMPLE_SESSIONS.unshift({
            id: sid, title: text.slice(0, 32) || "Untitled", updatedAt: Date.now(),
            messageCount: 2, inputTokens: 0, outputTokens: 0
          });
        }
        if (followed) { applyViewRunKey(sid); applyCurrentId(sid); void loadSessions(true); }
        renderSessions(); renderStatus();
      },
      onDelta: (chunk) => {
        if (run.thinkStart !== null) { run.thinkStart = null; run.thinkTool = ""; }
        commit({ content: run.aiBubble.content + chunk });
      },
      onReasoning: (chunk) => commit({ reasoning: (run.aiBubble.reasoning || "") + chunk }),
      onToolProgress: (d) => {
        const label = toolLabel(d);
        if (run.thinkStart !== null) run.thinkTool = label;
        const status = stepStatus(d);
        const id = typeof d.toolCallId === "string" && d.toolCallId ? d.toolCallId : undefined;
        const name = toolName(d);
        tools = upsertStep(tools, {
          key: `tool:${id || name}`, kind: "tool", name, status,
          startedAt: Date.now(), endedAt: status !== "running" ? Date.now() : undefined,
          args: stringifyClip(pickStr(d, ["args", "arguments", "input", "params"])),
          result: stringifyClip(pickStr(d, ["result", "output", "response", "message"]))
        });
        commit({ tool: label, tools: [...tools] });
      },
      onToolCall: (calls) => {
        const t2 = Date.now();
        for (const c of calls) {
          tools = upsertStep(tools, {
            key: `call:${c.index}`, kind: "call",
            name: c.name || c.id || `Call #${c.index}`, status: "running",
            startedAt: t2, args: c.arguments || undefined
          });
        }
        commit({ tools: [...tools] });
      },
      onEvent: (d, evName) => {
        const type = typeof d.type === "string" ? d.type : evName;
        if (typeof type !== "string" || type === "hermes.tool.progress") return;
        const status = stepStatus(d);
        tools = upsertStep(tools, {
          key: `event:${type}`, kind: "event", name: type, status,
          startedAt: Date.now(), endedAt: status !== "running" ? Date.now() : undefined,
          args: stringifyClip(pickStr(d, ["args", "arguments", "input", "params"])),
          result: stringifyClip(pickStr(d, ["result", "output", "response", "message"])),
          detail: stringifyClip(d)
        });
        commit({ tools: [...tools] });
      },
      onUsage: (u) => {
        S.usageBySession.set(run.sessionId || run.key, u);
        renderStatus();
      },
      onDone: () => {
        tools = closeRunning(tools, "done");
        commit({ tool: undefined, tools: [...tools] });
        run.running = false;
        run.thinkStart = null;
        rememberTurn(run);
        if (isLive()) S.runs.delete(run.key);
        renderAll();
        void loadSessions(true);
      },
      onError: (e) => {
        tools = closeRunning(tools, "error");
        commit({ tool: undefined, error: e.message, tools: [...tools] });
        run.running = false;
        run.thinkStart = null;
        rememberTurn(run);
        if (isLive()) S.runs.delete(run.key);
        renderAll();
        void loadSessions(true);
      }
    });
  }
  function stop() {
    const key = S.currentIdRef ?? S.viewRunKeyRef;
    const r = key ? S.runs.get(key) : null;
    if (r && r.running) r.controller.abort();
  }
  function onKeyDown(e) {
    if (e.target.tagName !== "TEXTAREA") return;
    const matches = S.slashOpen ? filterSlashSkills(S.skills, S.slashQuery) : [];
    if (S.slashOpen) {
      if (e.key === "Escape") { e.preventDefault(); S.slashOpen = false; renderInput(); return; }
      if (matches.length) {
        if (e.key === "ArrowDown") {
          e.preventDefault(); S.slashIndex = (S.slashIndex + 1) % matches.length; renderInput(); return;
        }
        if (e.key === "ArrowUp") {
          e.preventDefault(); S.slashIndex = (S.slashIndex - 1 + matches.length) % matches.length; renderInput(); return;
        }
        if ((e.key === "Enter" || e.key === "Tab") && !e.isComposing) {
          e.preventDefault(); acceptSkill(matches[S.slashIndex] || matches[0]); return;
        }
      }
    }
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
      e.preventDefault(); send();
    }
  }

  /* ---------- copy from the message area ---------- */
  function chatSelectionText() {
    const sel = window.getSelection();
    const host = $("#msg-wrap");
    if (!sel || sel.isCollapsed || !sel.anchorNode || !sel.focusNode) return null;
    if (!host.contains(sel.anchorNode) || !host.contains(sel.focusNode)) return null;
    return sel.toString();
  }
  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      void navigator.clipboard.writeText(text).catch(() => { try { document.execCommand("copy"); } catch {} });
    } else { try { document.execCommand("copy"); } catch {} }
  }
  function editCopy() {
    const text = chatSelectionText();
    if (text === null) {
      const ta = $("#chat-input");
      ta.focus();
      try { document.execCommand("copy"); } catch {}
      return;
    }
    copyText(text);
  }

  /* ---------- alerts ---------- */
  function showAlert(type, label, message, buttons, defaultButtonId) {
    const veil = $("#alert-veil");
    const ico = $("#alert-ico");
    setState(ico, type === "caution"
      ? '<path fill="#000" d="M15 2h2v2h-2zM14 4h4v2h-4zM13 6h6v2h-6zM12 8h8v2h-8zM11 10h10v2H11zM10 12h12v2H10zM9 14h14v2H9zM8 16h16v2H8zM7 18h18v2H7zM6 20h20v2H6zM5 22h22v3H5z"/><path fill="#ffcc00" d="M15 5h2v2h-2zM14 7h4v2h-4zM13 9h6v2h-6zM12 11h8v2h-8zM11 13h10v2H11zM10 15h12v2H10zM9 17h14v2H9zM8 19h16v2H8zM7 21h18v2H7z"/><path fill="#000" d="M15 9h2v7h-2zM15 18h2v2h-2z"/>'
      : '<path fill="#000" d="M11 4h10v2H11zM9 6h14v2H9zM7 8h18v2H7zM5 10h22v12H5zM7 22h18v2H7z"/><path fill="#cc3333" d="M10 5h12v2H10zM8 7h16v2H8zM6 9h20v11H6zM8 20h16v2H8z"/><path fill="#fff" d="M13 11h6v3h-6zM10 15h12v3H10z"/>');
    $("#alert-label").textContent = label;
    $("#alert-msg").textContent = message || "";
    const row = $("#alert-btns");
    row.replaceChildren();
    for (const b of buttons) {
      const node = el("button", "ghost" + (b.id === (defaultButtonId || "") ? " default" : ""), b.label);
      node.type = "button";
      node.dataset.id = b.id;
      node.addEventListener("click", () => {
        hideVeil(veil);
        if (b.act) b.act();
      });
      row.append(node);
    }
    veil.classList.add("on");
    const focusId = defaultButtonId || (buttons.find((b) => b.role === "cancel") || buttons[0]).id;
    const focus = row.querySelector(`[data-id="${focusId}"]`);
    if (focus) focus.focus();
  }
  function showVeil(sel, focusSel) {
    const v = $(sel);
    v.classList.add("on");
    const f = focusSel && v.querySelector(focusSel);
    if (f) f.focus();
  }
  function hideVeil(v) { v.classList.remove("on"); }

  /* ---------- menus ---------- */
  function toggleNight() {
    const on = document.documentElement.classList.toggle("night");
    return on;
  }
  const menuDefs = {
    chat: () => [
      { label: "About Chat…", act: () => showVeil("#about-veil", "#about-ok") },
      "-",
      { label: "New Chat", act: newSession },
      { label: "Close", act: () => { location.href = "index.html"; } }
    ],
    edit: () => [
      { label: "Undo", act: () => { $("#chat-input").focus(); try { document.execCommand("undo"); } catch {} } },
      { label: "Redo", act: () => { $("#chat-input").focus(); try { document.execCommand("redo"); } catch {} } },
      "-",
      { label: "Cut", act: () => { $("#chat-input").focus(); try { document.execCommand("cut"); } catch {} } },
      { label: "Copy", title: "⌘C", act: editCopy },
      "-",
      { label: "Select All", act: () => { const ta = $("#chat-input"); ta.focus(); ta.select(); } }
    ],
    view: () => [
      { label: "Dashboard…", act: openUsage },
      { label: "Sessions Sidebar", check: S.sidebarOpen, act: toggleSidebar },
      "-",
      { label: "Night", check: document.documentElement.classList.contains("night"), act: toggleNight }
    ],
    demo: () => [
      { label: "Connection Offline", check: demo.statusDown, act: () => { demo.statusDown = !demo.statusDown; void loadStatus(); } },
      { label: "Fail Session Loads", check: demo.sessionsError, act: () => { demo.sessionsError = !demo.sessionsError; void loadSessions(); } },
      { label: "Fail The Next Send", check: demo.forceError, act: () => { demo.forceError = !demo.forceError; } },
      { label: "Refuse Deletes", check: demo.forceDeleteError, act: () => { demo.forceDeleteError = !demo.forceDeleteError; } },
      "-",
      { label: "Usage Not Configured", check: demo.usageDisabled, act: () => { demo.usageDisabled = !demo.usageDisabled; if (!$("#win-usage").hidden) void loadUsage(); } },
      { label: "Usage Upstream Error", check: demo.usageError, act: () => { demo.usageError = !demo.usageError; if (!$("#win-usage").hidden) void loadUsage(); } },
      "-",
      { label: "Reset Sample Data", act: () => location.reload() }
    ],
    help: () => [
      { label: "About Chat…", act: () => showVeil("#about-veil", "#about-ok") },
      { label: "Platinum Demo Index", act: () => { location.href = "index.html"; } }
    ]
  };
  for (const key of Object.keys(menuDefs)) {
    const btn = $(`.menu-title[data-menu="${key}"]`);
    const node = $(`#menu-${key}`);
    platinumMenu(node, {
      button: btn,
      fill: () => node.replaceChildren(...menuDefs[key]().map(platinumMenu.row)),
      opened: () => btn.classList.add("open"),
      closed: () => btn.classList.remove("open")
    });
  }

  const modelMenu = platinumMenu($("#menu-model"), {
    button: $("#btn-model"),
    fill: () => {
      const node = $("#menu-model");
      const currentModel = S.selectedModel?.model || S.modelOptions.model;
      const currentProvider = S.selectedModel?.provider || S.modelOptions.provider;
      if (!S.modelOptions.providers.length) {
        node.replaceChildren(platinumMenu.row({ label: "No Models Available", dis: true }));
        return;
      }
      const rows = [];
      for (const p of S.modelOptions.providers) {
        for (const m of p.models) {
          rows.push(platinumMenu.row({
            label: `${p.name} · ${m}${p.capabilities?.[m]?.reasoning ? " (R)" : ""}`,
            check: currentModel === m && currentProvider === p.slug,
            act: () => { S.selectedModel = { model: m, provider: p.slug }; renderToolbar(); }
          }));
        }
      }
      node.replaceChildren(...rows);
    }
  });
  const effortMenu = platinumMenu($("#menu-effort"), {
    button: $("#btn-effort"),
    fill: () => {
      const node = $("#menu-effort");
      node.replaceChildren(...["", ...EFFORTS].map((v) => platinumMenu.row({
        label: v || "Default (Server)", check: S.reasoningEffort === v,
        act: () => { S.reasoningEffort = v; renderToolbar(); }
      })));
    }
  });
  void modelMenu; void effortMenu;
  const copyMenu = platinumMenu($("#menu-copy"), { keys: false });
  S.copyMenu = copyMenu;

  function toggleSidebar() {
    S.sidebarOpen = !S.sidebarOpen;
    persistSidebar();
    $("#chat-side").hidden = !S.sidebarOpen;
    renderToolbar();
  }
  $("#chat-side").hidden = !S.sidebarOpen;

  /* ---------- usage window ---------- */
  function openUsage() {
    S.usageOpen = true;
    $("#win-usage").hidden = false;
    void loadUsage();
  }
  function closeUsage() { S.usageOpen = false; $("#win-usage").hidden = true; }

  /* ---------- wiring ---------- */
  $("#btn-retry-status").addEventListener("click", () => void loadStatus());
  $("#btn-new").addEventListener("click", newSession);
  $("#btn-tool-new").addEventListener("click", newSession);
  const del = () => { const s = selectedSession(); if (s) requestDelete(s); };
  $("#btn-delete").addEventListener("click", del);
  $("#btn-tool-del").addEventListener("click", del);
  $("#btn-toggle-side").addEventListener("click", toggleSidebar);
  $("#btn-send").addEventListener("click", send);
  $("#btn-stop").addEventListener("click", stop);
  $("#chat-input").addEventListener("input", (e) => onInputChange(e.target.value));
  $("#composer").addEventListener("keydown", onKeyDown);
  $("#msg-scroll").addEventListener("scroll", () => {
    const el2 = $("#msg-scroll");
    S.stick = el2.scrollHeight - el2.scrollTop - el2.clientHeight < 40;
  });
  $("#msg-wrap").addEventListener("contextmenu", (e) => {
    e.preventDefault();
    const text = chatSelectionText();
    if (!text) return;
    $("#menu-copy").replaceChildren(platinumMenu.row({
      label: "Copy", title: "⌘C", act: () => copyText(text)
    }));
    S.copyMenu.at(e.clientX, e.clientY);
  });
  $("#about-ok").addEventListener("click", () => hideVeil($("#about-veil")));
  $$(".veil").forEach((v) => v.addEventListener("pointerdown", (e) => {
    if (e.target === v && v.id !== "alert-veil") hideVeil(v);
  }));
  document.addEventListener("keydown", (e) => {
    const veil = $(".veil.on");
    if (!veil) return;
    if (e.key === "Escape") {
      e.preventDefault();
      if (veil.id === "alert-veil") {
        const buttons = [...$("#alert-btns").children];
        const cancel = buttons.find((b) => b.dataset.id === "cancel") || buttons[0];
        hideVeil(veil); if (cancel) cancel.click();
      } else hideVeil(veil);
    } else if (e.key === "Enter" && veil.id === "alert-veil" && e.target.tagName !== "BUTTON") {
      e.preventDefault();
      const def = $("#alert-btns .default") || $("#alert-btns button:first-child");
      if (def) def.click();
    }
  }, true);

  $("#btn-usage-refresh").addEventListener("click", () => void loadUsage());
  const usageWin = $("#win-usage");
  usageWin.querySelector(".tbox.close").addEventListener("click", closeUsage);
  usageWin.querySelector(".tbox.zoom").addEventListener("click", () => usageWin.classList.toggle("zoomed"));
  usageWin.querySelector(".tbox.shade").addEventListener("click", () => usageWin.classList.toggle("shaded"));

  const win = $("#win-chat");
  win.querySelector(".tbox.close").addEventListener("click", () => { location.href = "index.html"; });
  win.querySelector(".tbox.zoom").addEventListener("click", () => win.classList.toggle("zoomed"));
  win.querySelector(".tbox.shade").addEventListener("click", () => win.classList.toggle("shaded"));
  window.addEventListener("resize", () => renderInput());

  renderAll();
  void loadStatus();
})();
