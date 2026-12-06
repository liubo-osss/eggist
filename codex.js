/* =========================================================
   codex.js · 本地 Codex CLI 会话面板
   调用链：页面 → server/proxy.js (/codex/turn) → codex exec --json
   事件：thread.started / item.* / turn.completed / turn.failed
   ========================================================= */
(function () {
  "use strict";

  const KEY = "eggist.codex.v1";
  const MAX_SESSIONS = 30;
  const MAX_MESSAGES = 40;
  const MAX_TEXT = 20000;
  const MAX_OUTPUT = 12000;
  const PROXY_URL = location.protocol === "file:" ? "http://localhost:3001" : "";
  const SANDBOX_OPTIONS = [
    ["workspace-write", "workspace-write（可改本项目）"],
    ["read-only", "read-only（只读）"],
    ["danger-full-access", "danger-full-access（无沙箱）"]
  ];

  const q = (sel, root = document) => root.querySelector(sel);
  const qa = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const uid = (prefix) => prefix + "_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const clip = (value, limit) => typeof value === "string" && value.length > limit
    ? value.slice(0, limit) + "\n…（已截断）" : value;

  const state = {
    sessions: [],
    activeId: "",
    running: false,
    runId: "",
    health: null,
    healthError: "",
    healthLoading: false,
    localSavedAt: 0
  };
  let root = null;
  let autoScroll = true;
  let saveTimer = 0;

  /* ---------------- 持久化 ---------------- */
  function load() {
    try {
      const raw = localStorage.getItem(KEY);
      const data = raw ? JSON.parse(raw) : null;
      if (data && Array.isArray(data.sessions)) {
        state.sessions = data.sessions.filter(s => s && typeof s.id === "string");
        state.activeId = data.activeId || state.sessions[0]?.id || "";
        state.localSavedAt = Date.parse(data.savedAt || 0) || 0;
      }
    } catch (error) {
      console.warn("[Eggist] Codex 会话读取失败", error);
    }
  }

  function snapshot() {
    return {
      savedAt: new Date().toISOString(),
      activeId: state.activeId,
      sessions: state.sessions.slice(0, MAX_SESSIONS).map(session => ({
        ...session,
        messages: (session.messages || []).slice(-MAX_MESSAGES).map(message => ({
          ...message,
          parts: (message.parts || []).map(part => ({
            ...part,
            text: clip(part.text, MAX_TEXT),
            output: clip(part.output, MAX_OUTPUT),
            result: clip(part.result, MAX_OUTPUT)
          }))
        }))
      }))
    };
  }

  let diskTimer = 0;
  function save() {
    const data = snapshot();
    try { localStorage.setItem(KEY, JSON.stringify(data)); }
    catch (error) { console.warn("[Eggist] Codex 会话保存失败", error); }
    pushToDisk(data);
  }

  function pushToDisk(data = snapshot()) {
    clearTimeout(diskTimer);
    diskTimer = setTimeout(() => {
      try {
        fetch(PROXY_URL + "/storage/codex", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ data })
        }).catch(() => {});
      } catch (error) { /* 代理未启动时保留 localStorage */ }
    }, 700);
  }

  async function hydrateFromDisk() {
    let disk = null;
    try {
      const response = await fetch(PROXY_URL + "/storage/codex", { cache: "no-store" });
      if (!response.ok) return false;
      disk = (await response.json())?.data;
    } catch (error) {
      return false;
    }
    if (!disk || !Array.isArray(disk.sessions) || !disk.sessions.length) {
      pushToDisk();
      return false;
    }
    const diskSavedAt = Date.parse(disk.savedAt || 0) || 0;
    if (state.localSavedAt && diskSavedAt && diskSavedAt < state.localSavedAt) {
      pushToDisk();
      return false;
    }
    state.sessions = disk.sessions.filter(s => s && typeof s.id === "string");
    state.activeId = disk.activeId || state.sessions[0]?.id || "";
    try { localStorage.setItem(KEY, JSON.stringify(disk)); } catch (error) { /* 忽略 */ }
    return true;
  }
  function saveSoon() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(save, 400);
  }

  /* ---------------- 会话 ---------------- */
  function activeSession() {
    return state.sessions.find(session => session.id === state.activeId) || null;
  }

  function newSession(patch = {}) {
    if (state.running) { toast("当前任务还在运行，先停止再新建会话", "i-stop"); return null; }
    const previous = activeSession();
    const defaults = state.health?.defaults || {};
    const session = {
      id: uid("cx"),
      threadId: "",
      title: "新会话",
      cwd: patch.cwd ?? previous?.cwd ?? defaults.cwd ?? "",
      model: patch.model ?? previous?.model ?? defaults.model ?? "",
      sandbox: patch.sandbox ?? previous?.sandbox ?? defaults.sandbox ?? "workspace-write",
      createdAt: Date.now(),
      messages: []
    };
    state.sessions.unshift(session);
    state.activeId = session.id;
    autoScroll = true;
    save();
    render();
    return session;
  }

  function ensureSession() {
    if (!activeSession()) newSession();
    return activeSession();
  }

  function selectSession(id) {
    if (state.running) { toast("当前任务还在运行，先停止再切换会话", "i-stop"); return; }
    if (id === state.activeId) return;
    state.activeId = id;
    autoScroll = true;
    save();
    render();
  }

  function deleteSession(id) {
    if (state.running && id === state.activeId) { toast("当前任务还在运行，先停止再删除", "i-stop"); return; }
    state.sessions = state.sessions.filter(session => session.id !== id);
    if (state.activeId === id) state.activeId = state.sessions[0]?.id || "";
    save();
    render();
  }

  /* ---------------- 健康检查 ---------------- */
  async function refreshHealth() {
    state.healthLoading = true;
    renderRail();
    try {
      const response = await fetch(PROXY_URL + "/codex/health", { cache: "no-store" });
      const data = await response.json();
      state.health = data;
      state.healthError = "";
      const session = activeSession();
      if (session && !session.cwd && data?.defaults?.cwd) session.cwd = data.defaults.cwd;
      if (session && !session.sandbox && data?.defaults?.sandbox) session.sandbox = data.defaults.sandbox;
    } catch (error) {
      state.health = null;
      state.healthError = "无法连接本地代理，请先运行 node server/proxy.js";
    }
    state.healthLoading = false;
    render();
  }

  function healthOk() {
    return !!state.health?.ok;
  }

  /* ---------------- 发送 ---------------- */
  async function send() {
    if (state.running) return;
    const session = ensureSession();
    const input = q("#codex-input");
    const prompt = (input?.value || "").trim();
    if (!prompt) return;
    if (!healthOk()) {
      toast("codex 尚未就绪，请查看右侧提示", "i-x");
      refreshHealth();
      return;
    }

    const message = {
      id: uid("m"), role: "assistant", parts: [], text: "", usage: null,
      error: "", pending: true, at: Date.now()
    };
    session.messages.push({ id: uid("m"), role: "user", text: prompt, at: Date.now() }, message);
    if (!session.title || session.title === "新会话") {
      session.title = prompt.replace(/\s+/g, " ").slice(0, 30);
    }
    if (input) { input.value = ""; input.style.height = ""; }
    state.running = true;
    state.runId = uid("run");
    autoScroll = true;
    save();
    render();

    try {
      const response = await fetch(PROXY_URL + "/codex/turn", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          runId: state.runId,
          prompt,
          threadId: session.threadId,
          cwd: session.cwd,
          model: session.model,
          sandbox: session.sandbox
        })
      });
      if (!response.ok || !response.body) {
        let detail = "";
        try { detail = (await response.json()).message || ""; } catch (error) { /* ignore */ }
        fail(message, detail || ("请求失败：" + response.status));
        return;
      }
      await readStream(response, session, message);
    } catch (error) {
      fail(message, "无法连接本地代理：" + (error.message || error));
    }
  }

  function fail(message, text) {
    message.error = text;
    message.pending = false;
    state.running = false;
    state.runId = "";
    save();
    render();
  }

  async function readStream(response, session, message) {
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    try {
      while (true) {
        const { value, done } = await reader.read();
        buffer += decoder.decode(value, { stream: !done });
        let separator;
        while ((separator = /\r?\n\r?\n/.exec(buffer))) {
          const raw = buffer.slice(0, separator.index);
          buffer = buffer.slice(separator.index + separator[0].length);
          const lines = raw.split(/\r?\n/);
          const event = lines.find(line => line.startsWith("event:"))?.slice(6).trim();
          const data = lines.filter(line => line.startsWith("data:")).map(line => line.slice(5).trimStart()).join("\n");
          if (!data) continue;
          let payload;
          try { payload = JSON.parse(data); } catch (error) { continue; }
          if (event === "done") { finish(message); return; }
          applyEvent(session, message, payload);
        }
        if (done) { finish(message); return; }
      }
    } finally {
      await reader.cancel().catch(() => {});
      reader.releaseLock();
    }
  }

  function finish(message) {
    message.pending = false;
    state.running = false;
    state.runId = "";
    save();
    render();
  }

  async function stop() {
    if (!state.running) return;
    const runId = state.runId;
    state.running = false;
    state.runId = "";
    const session = activeSession();
    const message = session?.messages?.[session.messages.length - 1];
    if (message?.role === "assistant") {
      message.pending = false;
      message.error = message.error || "已停止";
    }
    save();
    render();
    if (runId) {
      try {
        await fetch(PROXY_URL + "/codex/cancel", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ runId })
        });
      } catch (error) { /* 本地进程可能已退出 */ }
    }
  }

  /* ---------------- 事件归约 ---------------- */
  function mapKind(type) {
    switch (type) {
      case "reasoning": return "reasoning";
      case "agent_message":
      case "assistant_message": return "message";
      case "command_execution":
      case "exec": return "command";
      case "file_change":
      case "patch": return "file";
      case "mcp_tool_call": return "mcp";
      case "web_search": return "search";
      case "todo_list": return "todo";
      case "error": return "error";
      default: return "unknown";
    }
  }

  function applyEvent(session, message, event) {
    switch (event.type) {
      case "thread.started":
        if (event.thread_id) session.threadId = event.thread_id;
        break;
      case "item.started":
      case "item.updated":
      case "item.completed": {
        const item = event.item || {};
        // WebSocket 降级等过程性提示不算失败，避免刷红。
        if (item.type === "error" && /falling back|reconnecting/i.test(item.message || "")) break;
        const id = item.id || item.item_id || uid("item");
        let part = message.parts.find(entry => entry.id === id);
        if (!part) {
          part = { id, kind: mapKind(item.type) };
          message.parts.push(part);
        }
        mergeItem(part, item, event.type);
        break;
      }
      case "turn.completed":
        if (event.usage) message.usage = event.usage;
        break;
      case "turn.failed":
        message.error = event.error?.message || event.message || "本轮执行失败";
        message.pending = false;
        state.running = false;
        state.runId = "";
        save();
        break;
      case "error":
        if (/^reconnecting/i.test(event.message || "")) break;
        message.error = event.message || "codex 返回错误";
        break;
      default:
        break;
    }
    saveSoon();
    renderTranscript();
    renderRail();
    renderComposer();
  }

  function mergeItem(part, item, stage) {
    if (typeof item.text === "string") part.text = item.text;
    if (typeof item.command === "string") part.command = item.command;
    if (typeof item.aggregated_output === "string") part.output = item.aggregated_output;
    if (item.exit_code != null) part.exitCode = item.exit_code;
    if (item.status) part.status = item.status;
    if (Array.isArray(item.changes)) part.changes = item.changes;
    if (typeof item.query === "string") part.query = item.query;
    if (Array.isArray(item.items)) part.items = item.items;
    if (item.arguments != null) part.args = item.arguments;
    if (item.result != null) part.result = item.result;
    if (typeof item.server === "string") part.server = item.server;
    if (typeof item.tool === "string") part.tool = item.tool;
    if (typeof item.message === "string" && !part.text) part.text = item.message;
    if (stage === "item.completed") part.done = true;
  }

  /* ---------------- 渲染 ---------------- */
  function ensureShell() {
    if (!root) root = q("#view-codex");
    if (!root) return false;
    if (q("#codex-shell", root)) return true;
    root.innerHTML =
      '<div class="codex-shell" id="codex-shell">' +
        '<aside class="codex-rail">' +
          '<div class="codex-rail-head">' +
            '<div class="codex-brand"><span class="codex-dot"></span><span>Codex</span></div>' +
            '<button type="button" class="codex-mini-btn" data-codex-action="new" title="新建会话">' + icon("i-plus") + '</button>' +
          '</div>' +
          '<div class="codex-sessions" id="codex-sessions"></div>' +
          '<div class="codex-rail-foot" id="codex-health"></div>' +
        '</aside>' +
        '<div class="codex-main">' +
          '<header class="codex-head" id="codex-head"></header>' +
          '<div class="codex-transcript" id="codex-transcript"></div>' +
          '<form class="codex-composer" id="codex-composer">' +
            '<textarea id="codex-input" rows="1" spellcheck="false" placeholder="给 Codex 一项任务…"></textarea>' +
            '<div class="codex-composer-bar">' +
              '<span class="codex-hint">Enter 发送 · Shift+Enter 换行</span>' +
              '<div class="codex-composer-actions">' +
                '<button type="button" class="codex-btn ghost" data-codex-action="stop" hidden>停止</button>' +
                '<button type="submit" class="codex-btn primary">发送</button>' +
              '</div>' +
            '</div>' +
          '</form>' +
        '</div>' +
      '</div>';
    bind();
    return true;
  }

  function render() {
    if (!ensureShell()) return;
    renderRail();
    renderHeader();
    renderTranscript();
    renderComposer();
  }

  function renderRail() {
    const list = q("#codex-sessions");
    if (!list) return;
    if (!state.sessions.length) {
      list.innerHTML = '<div class="codex-rail-empty">还没有会话</div>';
    } else {
      list.innerHTML = state.sessions.map(session => {
        const count = (session.messages || []).filter(message => message.role === "user").length;
        const active = session.id === state.activeId ? " active" : "";
        return '<button type="button" class="codex-session' + active + '" data-codex-session="' + esc(session.id) + '">' +
          '<span class="codex-session-title">' + esc(session.title || "新会话") + '</span>' +
          '<span class="codex-session-meta">' + count + ' 轮 · ' + timeLabel(session.createdAt) + '</span>' +
          (session.id === state.activeId ? '<span class="codex-session-del" data-codex-action="delete" data-id="' + esc(session.id) + '" title="删除会话">' + icon("i-trash") + '</span>' : '') +
        '</button>';
      }).join("");
    }
    const health = q("#codex-health");
    if (!health) return;
    if (state.healthError) {
      health.innerHTML = '<span class="codex-status bad">' + icon("i-x") + esc(state.healthError) + '</span>';
    } else if (state.healthLoading || !state.health) {
      health.innerHTML = '<span class="codex-status">' + icon("i-refresh") + '正在探测 codex…</span>';
    } else if (!state.health.codex?.found) {
      health.innerHTML = '<span class="codex-status bad">' + icon("i-x") + '未找到 codex CLI</span>' +
        '<button type="button" class="codex-link" data-codex-action="health">重新探测</button>';
    } else {
      const auth = state.health.auth || {};
      const authed = auth.apiKey || auth.chatgpt;
      health.innerHTML = '<span class="codex-status ok"><span class="codex-dot"></span>' + esc(state.health.codex.version || "codex") + '</span>' +
        '<span class="codex-status ' + (authed ? "ok" : "warn") + '">' + (authed ? (auth.apiKey ? "API Key" : "ChatGPT 登录") : "未认证") + '</span>' +
        '<button type="button" class="codex-link" data-codex-action="health">刷新</button>';
    }
  }

  function renderHeader() {
    const head = q("#codex-head");
    if (!head) return;
    if (head.contains(document.activeElement)) return;
    const session = activeSession();
    if (!session) { head.innerHTML = ""; return; }
    head.innerHTML =
      '<div class="codex-head-main">' +
        '<div class="codex-title">' + esc(session.title || "新会话") + '</div>' +
        '<div class="codex-sub">' + esc(session.cwd || "未设置工作目录") + '</div>' +
      '</div>' +
      '<div class="codex-fields">' +
        '<label class="codex-field"><span>目录</span><input data-codex-field="cwd" value="' + esc(session.cwd) + '" placeholder="项目路径" spellcheck="false"></label>' +
        '<label class="codex-field"><span>模型</span><input data-codex-field="model" value="' + esc(session.model) + '" placeholder="默认" spellcheck="false"></label>' +
        '<label class="codex-field"><span>沙箱</span><select data-codex-field="sandbox">' +
          SANDBOX_OPTIONS.map(([value, label]) => '<option value="' + value + '"' + (session.sandbox === value ? " selected" : "") + '>' + label + '</option>').join("") +
        '</select></label>' +
      '</div>';
  }

  function renderTranscript() {
    const body = q("#codex-transcript");
    if (!body) return;
    const session = activeSession();
    if (!session) { body.innerHTML = ""; return; }
    const atBottom = autoScroll || body.scrollHeight - body.scrollTop - body.clientHeight < 90;
    body.innerHTML = healthBannerHTML() + (session.messages.length
      ? session.messages.map(messageHTML).join("")
      : emptyHTML());
    if (atBottom) body.scrollTop = body.scrollHeight;
  }

  function renderComposer() {
    const stopButton = q('[data-codex-action="stop"]');
    const sendButton = q('#codex-composer button[type="submit"]');
    if (stopButton) stopButton.hidden = !state.running;
    if (sendButton) sendButton.disabled = state.running;
    const input = q("#codex-input");
    if (input) input.disabled = false;
    if (root) root.classList.toggle("is-running", state.running);
  }

  function healthBannerHTML() {
    if (state.healthError) {
      return '<div class="codex-banner bad"><b>连不上本地代理</b><span>' + esc(state.healthError) + '</span></div>';
    }
    if (!state.health || state.healthLoading) return "";
    const codex = state.health.codex || {};
    if (!codex.found) {
      return '<div class="codex-banner bad"><b>没有找到 codex CLI</b>' +
        '<span>在终端执行 <code>npm i -g @openai/codex</code>，或在 <code>server/.env</code> 里设置 <code>CODEX_BIN</code> 指向已安装的 codex。</span>' +
        (codex.error ? '<span class="codex-banner-detail">' + esc(codex.error) + '</span>' : '') +
        '</div>';
    }
    const auth = state.health.auth || {};
    if (!auth.apiKey && !auth.chatgpt) {
      return '<div class="codex-banner warn"><b>codex 还没有认证</b>' +
        '<span>在 <code>server/.env</code> 配置 <code>OPENAI_API_KEY</code>，或先在本机执行 <code>codex login</code>。</span></div>';
    }
    return "";
  }

  function emptyHTML() {
    return '<div class="codex-empty">' +
      '<div class="codex-empty-mark">&gt;_</div>' +
      '<h2>在本机运行 Codex</h2>' +
      '<p>这里直接调用你电脑上的 codex CLI，使用它自己的模型、沙箱和会话记录。输出、命令、diff 都会原样回到这个面板。</p>' +
      '<ul>' +
        '<li>在输入框里描述任务，Enter 发送；Codex 会自动读写当前目录。</li>' +
        '<li>目录默认是本项目根目录，可在右上角修改。</li>' +
        '<li>同一会话会通过 <code>codex exec resume</code> 续接，上下文不丢。</li>' +
      '</ul>' +
    '</div>';
  }

  function messageHTML(message) {
    if (message.role === "user") {
      return '<div class="codex-turn user"><span class="codex-caret">›</span><div class="codex-user-text">' +
        esc(message.text).replace(/\n/g, "<br>") + '</div></div>';
    }
    const parts = (message.parts || []).map(partHTML).join("");
    const footer = [];
    if (message.pending) footer.push('<span class="codex-pending"><span class="codex-spinner"></span>运行中…</span>');
    if (message.usage) {
      const up = message.usage.input_tokens ?? 0;
      const down = message.usage.output_tokens ?? 0;
      footer.push('<span class="codex-usage">↑ ' + fmt(up) + ' · ↓ ' + fmt(down) + '</span>');
    }
    return '<div class="codex-turn assistant' + (message.error ? " has-error" : "") + '">' +
      (parts || '<div class="codex-part-msg codex-muted">' + (message.pending ? "等待 Codex 返回…" : "（无输出）") + '</div>') +
      (message.error ? '<div class="codex-error">' + icon("i-x") + '<span>' + esc(message.error) + '</span></div>' : "") +
      (footer.length ? '<div class="codex-turn-foot">' + footer.join("") + '</div>' : "") +
    '</div>';
  }

  function partHTML(part) {
    switch (part.kind) {
      case "message":
        return '<div class="codex-part-msg">' + (part.text ? mdToHtml(part.text) : "") + '</div>';
      case "reasoning":
        return '<details class="codex-part-reason"' + (part.done ? "" : " open") + '><summary>' + icon("i-sparkles") +
          '<span>思考</span></summary><div class="codex-reason-body">' + esc(part.text || "").replace(/\n/g, "<br>") + '</div></details>';
      case "command":
        return commandHTML(part);
      case "file":
        return fileHTML(part);
      case "mcp":
        return '<details class="codex-part-tool"><summary>' + icon("i-layers") + '<span>' +
          esc((part.server ? part.server + " · " : "") + (part.tool || "工具调用")) + '</span></summary>' +
          '<pre class="codex-pre">' + esc(stringify(part.args)) + '</pre>' +
          (part.result != null ? '<pre class="codex-pre">' + esc(stringify(part.result)) + '</pre>' : '') +
        '</details>';
      case "search":
        return '<div class="codex-part-search">' + icon("i-globe") + '<span>搜索：' + esc(part.query || "") + '</span></div>';
      case "todo":
        return '<div class="codex-part-todo">' + icon("i-list") +
          '<ul>' + (part.items || []).map(item => '<li class="' + (item.completed ? "done" : "") + '">' +
            (item.completed ? "✓" : "○") + ' ' + esc(item.text || item.step || "") + '</li>').join("") + '</ul></div>';
      case "error":
        return '<div class="codex-error">' + icon("i-x") + '<span>' + esc(part.text || "执行失败") + '</span></div>';
      case "unknown":
        return part.text ? '<div class="codex-part-msg">' + mdToHtml(part.text) + '</div>' : "";
      default:
        return "";
    }
  }

  function commandHTML(part) {
    const status = part.status || (part.done ? "completed" : "in_progress");
    const failed = part.exitCode != null && part.exitCode !== 0;
    const badge = part.exitCode != null
      ? '<span class="codex-badge ' + (failed ? "bad" : "ok") + '">退出 ' + part.exitCode + '</span>'
      : '<span class="codex-badge">' + (status === "in_progress" ? "运行中" : status) + '</span>';
    return '<details class="codex-part-cmd"' + (status === "in_progress" || failed ? " open" : "") + '>' +
      '<summary><span class="codex-prompt">$</span><code>' + esc(part.command || "") + '</code>' + badge + '</summary>' +
      (part.output ? '<pre class="codex-pre">' + esc(part.output) + '</pre>' : "") +
    '</details>';
  }

  function fileHTML(part) {
    const changes = part.changes || [];
    const rows = changes.map(change => {
      const changeType = typeof change.kind === "string" ? change.kind : change.kind?.type || "update";
      return '<li><span class="codex-file-kind ' + esc(changeType) + '">' + esc(changeType) + '</span>' +
        '<code>' + esc(change.path || change.file || "") + '</code>' +
        (change.diff ? '<pre class="codex-diff">' + diffHTML(change.diff) + '</pre>' : "") + '</li>';
    }).join("");
    return '<div class="codex-part-file"><div class="codex-file-head">' + icon("i-file") +
      '<span>修改 ' + changes.length + ' 个文件</span></div><ul>' + rows + '</ul></div>';
  }

  function diffHTML(diff) {
    return String(diff).split(/\r?\n/).map(line => {
      const cls = line.startsWith("+") && !line.startsWith("+++") ? "add"
        : line.startsWith("-") && !line.startsWith("---") ? "del"
        : line.startsWith("@@") ? "hunk" : "";
      return '<span class="codex-diff-line ' + cls + '">' + esc(line) + '</span>';
    }).join("");
  }

  function stringify(value) {
    if (value == null) return "";
    if (typeof value === "string") return value;
    try { return JSON.stringify(value, null, 2); } catch (error) { return String(value); }
  }
  function fmt(n) {
    if (n >= 1000000) return (n / 1000000).toFixed(1) + "M";
    if (n >= 1000) return (n / 1000).toFixed(1) + "K";
    return String(n);
  }
  function timeLabel(value) {
    const date = new Date(value || Date.now());
    return String(date.getMonth() + 1).padStart(2, "0") + "/" + String(date.getDate()).padStart(2, "0") + " " +
      String(date.getHours()).padStart(2, "0") + ":" + String(date.getMinutes()).padStart(2, "0");
  }

  /* ---------------- 交互 ---------------- */
  function bind() {
    if (!root) return;

    root.addEventListener("click", (event) => {
      const sessionButton = event.target.closest("[data-codex-session]");
      const action = event.target.closest("[data-codex-action]");
      if (action) {
        event.preventDefault();
        event.stopPropagation();
        const name = action.dataset.codexAction;
        if (name === "new") newSession();
        else if (name === "stop") stop();
        else if (name === "delete") deleteSession(action.dataset.id);
        else if (name === "health") refreshHealth();
        return;
      }
      if (sessionButton) {
        event.preventDefault();
        selectSession(sessionButton.dataset.codexSession);
      }
    });

    root.addEventListener("change", (event) => {
      const field = event.target.closest("[data-codex-field]");
      if (!field) return;
      const session = activeSession();
      if (!session) return;
      const key = field.dataset.codexField;
      if (key === "sandbox" || key === "cwd" || key === "model") {
        session[key] = field.value;
        if (key === "cwd" && field.value.trim() && !session.title) session.title = "新会话";
        save();
        renderHeader();
        renderComposer();
      }
    });

    root.addEventListener("submit", (event) => {
      if (event.target.id !== "codex-composer") return;
      event.preventDefault();
      send();
    });

    root.addEventListener("keydown", (event) => {
      const input = event.target.closest("#codex-input");
      if (!input) return;
      if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        send();
      }
    });

    root.addEventListener("input", (event) => {
      const input = event.target.closest("#codex-input");
      if (!input) return;
      input.style.height = "auto";
      input.style.height = Math.min(220, input.scrollHeight) + "px";
    });

    const transcript = q("#codex-transcript");
    transcript.addEventListener("scroll", () => {
      autoScroll = transcript.scrollHeight - transcript.scrollTop - transcript.clientHeight < 90;
    }, { passive: true });
  }

  /* ---------------- 入口 ---------------- */
  async function init() {
    load();
    await hydrateFromDisk();
    if (!activeSession()) {
      // 先建一个空会话，避免首屏空白；目录等健康检查回来后再补。
      const session = {
        id: uid("cx"), threadId: "", title: "新会话", cwd: "", model: "", sandbox: "workspace-write",
        createdAt: Date.now(), messages: []
      };
      state.sessions.unshift(session);
      state.activeId = session.id;
      save();
    }
    refreshHealth();
  }

  window.CodexUI = {
    render() {
      render();
      if (!state.health && !state.healthLoading && !state.healthError) refreshHealth();
    },
    init
  };

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
