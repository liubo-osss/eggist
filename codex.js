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
    health: null,
    healthError: "",
    healthLoading: false,
    localSavedAt: 0,
    models: [], modelDefault: "", modelsLoading: false, modelsError: ""
  };
  let root = null;
  let autoScroll = true;
  let saveTimer = 0;
  const runs = new Map();
  const queues = new Map();

  /* ---------------- 持久化 ---------------- */
  function load() {
    try {
      const raw = localStorage.getItem(KEY);
      const data = raw ? JSON.parse(raw) : null;
      if (data && Array.isArray(data.sessions)) {
        state.sessions = data.sessions.filter(s => s && typeof s.id === "string");
        state.sessions.forEach(session => (session.messages || []).forEach(message => {
          if (message.pending) { message.pending = false; message.error = "上次任务已中断，请重新发送"; }
          delete message.queued;
        }));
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
    const previous = activeSession();
    if (previous) previous.draft = q("#codex-input")?.value || "";
    const defaults = state.health?.defaults || {};
    const session = {
      id: uid("cx"),
      threadId: "",
      title: "新会话",
      cwd: patch.cwd ?? previous?.cwd ?? defaults.cwd ?? "",
      model: patch.model ?? previous?.model ?? state.modelDefault ?? defaults.model ?? "",
      sandbox: patch.sandbox ?? previous?.sandbox ?? defaults.sandbox ?? "workspace-write",
      createdAt: Date.now(),
      messages: [], draft: ""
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
    if (id === state.activeId) return;
    const previous = activeSession();
    if (previous) previous.draft = q("#codex-input")?.value || "";
    state.activeId = id;
    autoScroll = true;
    save();
    render();
  }

  function deleteSession(id) {
    const session = state.sessions.find(s => s.id === id);
    queues.delete(session);
    stop(session);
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
      if (data.ok) await refreshModels();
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

  async function refreshModels() {
    if (state.modelsLoading) return;
    state.modelsLoading = true;
    state.modelsError = "";
    renderHeader(true); renderComposer();
    try {
      const response = await fetch(PROXY_URL + "/codex/models", { cache: "no-store", signal: AbortSignal.timeout(30000) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || "无法读取模型列表");
      const seen = new Set();
      state.models = (Array.isArray(data.data) ? data.data : []).filter(model => {
        if (typeof model?.id !== "string" || seen.has(model.id)) return false;
        seen.add(model.id); return true;
      });
      if (!state.models.length) throw new Error("当前 CLI 未返回可选模型");
      state.modelDefault = state.models.find(m => m.id === data.defaultModel)?.id || state.models[0].id;
      state.sessions.forEach(session => { if (!session.model) session.model = state.modelDefault; });
      save();
    } catch (error) {
      state.modelsError = error.message || "模型列表读取失败，请刷新重试";
    }
    state.modelsLoading = false;
    renderHeader(true); renderComposer();
  }

  function modelReady(session = activeSession()) {
    return !state.modelsLoading && !state.modelsError && state.models.some(model => model.id === session?.model);
  }

  /* ---------------- 发送 ---------------- */
  async function send() {
    const session = ensureSession();
    const input = q("#codex-input");
    const prompt = (input?.value || "").trim();
    if (!prompt) return;
    if (!healthOk()) {
      toast("codex 尚未就绪，请查看右侧提示", "i-x");
      refreshHealth();
      return;
    }
    if (!modelReady(session)) {
      toast(state.modelsError || "请先在右上角选择可用模型", "i-x");
      return;
    }

    const message = {
      id: uid("m"), role: "assistant", parts: [], text: "", usage: null,
      error: "", pending: true, queued: true, at: Date.now()
    };
    session.messages.push({ id: uid("m"), role: "user", text: prompt, at: Date.now() }, message);
    if (!session.title || session.title === "新会话") {
      session.title = prompt.replace(/\s+/g, " ").slice(0, 30);
    }
    if (input) { input.value = ""; input.style.height = ""; }
    session.draft = "";
    const job = { session, message, prompt, runId: uid("run"), controller: new AbortController(),
      cwd: session.cwd, model: session.model, sandbox: session.sandbox };
    const queue = queues.get(session) || [];
    queue.push(job); queues.set(session, queue);
    autoScroll = true;
    save();
    startNext(session);
    render();
  }

  function startNext(session) {
    if (!state.sessions.includes(session) || runs.has(session)) return;
    const queue = queues.get(session);
    const job = queue?.shift();
    if (!queue?.length) queues.delete(session);
    if (!job) return;
    runs.set(session, job); delete job.message.queued;
    execute(job);
  }

  async function execute(job) {
    const { session, message, prompt, runId, controller } = job;
    try {
      const response = await fetch(PROXY_URL + "/codex/turn", {
        method: "POST",
        signal: controller.signal,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          runId,
          prompt,
          threadId: session.threadId,
          cwd: job.cwd,
          model: job.model,
          sandbox: job.sandbox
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
      if (runs.get(session) === job && state.sessions.includes(session)) {
        fail(message, controller.signal.aborted ? "已停止" : "连接中断：" + (error.message || error));
      }
    } finally {
      finish(message, session);
    }
  }

  function fail(message, text) {
    message.error = text;
    message.pending = false;
    save();
    render();
  }

  async function readStream(response, session, message) {
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let terminal = false;
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (runs.get(session)?.message !== message || !state.sessions.includes(session) || runs.get(session).controller.signal.aborted) return;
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
          if (event === "done") {
            if (!terminal && !message.error) fail(message, "任务连接提前结束，请重新发送");
            return;
          }
          if (payload.type === "turn.completed" || payload.type === "turn.failed") terminal = true;
          applyEvent(session, message, payload);
        }
        if (done) {
          if (!terminal && !message.error) fail(message, "任务连接提前结束，请重新发送");
          return;
        }
      }
    } finally {
      await reader.cancel().catch(() => {});
      reader.releaseLock();
    }
  }

  function finish(message, session) {
    if (runs.get(session)?.message !== message) return;
    message.pending = false;
    delete message.queued;
    runs.delete(session);
    save();
    render();
    queueMicrotask(() => { startNext(session); render(); });
  }

  async function stop(session = activeSession()) {
    const job = runs.get(session);
    if (!job || job.stopping) return;
    job.stopping = true;
    const { runId, message } = job;
    message.error = message.error || "已停止";
    save();
    render();
    if (runId) {
      try {
        await fetch(PROXY_URL + "/codex/cancel", {
          method: "POST",
          signal: AbortSignal.timeout(8000),
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ runId })
        });
      } catch (error) { /* 本地进程可能已退出 */ }
    }
    job.controller.abort();
    finish(message, session);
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
        save();
        break;
      case "error":
        if (/^reconnecting/i.test(event.message || "")) break;
        if (isNotice(event.message)) {
          message.notices = [...new Set([...(message.notices || []), event.message])];
          break;
        }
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
    window.WindowMirror?.mount(root, PROXY_URL);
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
          '<span class="codex-session-meta">' + (runs.has(session) ? '运行中 · ' : '') + ((queues.get(session) || []).length ? queues.get(session).length + ' 条等待 · ' : '') + count + ' 轮 · ' + timeLabel(session.createdAt) + '</span>' +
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

  function renderHeader(force = false) {
    const head = q("#codex-head");
    if (!head) return;
    const editing = head.contains(document.activeElement) && document.activeElement.matches('input[data-codex-field="cwd"]') ? document.activeElement : null;
    if (editing && !force) return;
    const draft = editing ? { value: editing.value, start: editing.selectionStart, end: editing.selectionEnd } : null;
    const session = activeSession();
    if (!session) { head.innerHTML = ""; return; }
    head.innerHTML =
      '<div class="codex-head-main">' +
        '<div class="codex-title">' + esc(session.title || "新会话") + '</div>' +
        '<div class="codex-sub">' + esc(session.cwd || "未设置工作目录") + '</div>' +
      '</div>' +
      '<div class="codex-fields">' +
        '<label class="codex-field"><span>目录</span><input data-codex-field="cwd" value="' + esc(session.cwd) + '" placeholder="项目路径" spellcheck="false"></label>' +
        '<div class="codex-model-field"><label class="codex-field"><span>模型</span><select aria-label="模型" data-codex-field="model"' +
          (state.modelsLoading || state.modelsError ? ' disabled' : '') + '>' +
          (!session.model ? '<option value="">' + (state.modelsLoading ? '正在读取模型…' : '请选择模型') + '</option>' : '') +
          (session.model && !state.models.some(m => m.id === session.model) ? '<option value="' + esc(session.model) + '" selected disabled>' + esc(session.model) + '（当前目录未列出）</option>' : '') +
          state.models.map(model => '<option value="' + esc(model.id) + '"' + (session.model === model.id ? ' selected' : '') + '>' +
            esc(model.name || model.id) + (model.id === state.modelDefault ? '（推荐）' : '') + '</option>').join('') +
          '</select></label><button type="button" class="codex-link" data-codex-action="models"' + (state.modelsLoading ? ' disabled' : '') + '>刷新模型</button>' +
          (state.modelsError ? '<span class="codex-model-error" role="status">' + esc(state.modelsError) + '</span>' : '') + '</div>' +
        '<label class="codex-field"><span>沙箱</span><select data-codex-field="sandbox">' +
          SANDBOX_OPTIONS.map(([value, label]) => '<option value="' + value + '"' + (session.sandbox === value ? " selected" : "") + '>' + label + '</option>').join("") +
        '</select></label>' +
      '</div>';
    if (draft) {
      const input = q('[data-codex-field="cwd"]', head);
      input.value = draft.value; input.focus({ preventScroll: true }); input.setSelectionRange(draft.start, draft.end);
    }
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
    const session = activeSession();
    const running = runs.has(session);
    const stopButton = q('[data-codex-action="stop"]');
    const sendButton = q('#codex-composer button[type="submit"]');
    if (stopButton) stopButton.hidden = !running;
    if (sendButton) { sendButton.disabled = !modelReady(); sendButton.textContent = running ? "加入队列" : "发送"; }
    const input = q("#codex-input");
    if (input) { input.disabled = false; input.value = session?.draft || ""; }
    if (root) root.classList.toggle("is-running", running);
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
    if (message.pending) footer.push('<span class="codex-pending"><span class="codex-spinner"></span>' + (message.queued ? '等待前一项任务完成…' : '运行中…') + '</span>');
    if (message.usage) {
      const up = message.usage.input_tokens ?? 0;
      const down = message.usage.output_tokens ?? 0;
      footer.push('<span class="codex-usage">↑ ' + fmt(up) + ' · ↓ ' + fmt(down) + '</span>');
    }
    return '<div class="codex-turn assistant' + (message.error ? " has-error" : "") + '">' +
      (parts || '<div class="codex-part-msg codex-muted">' + (message.pending ? "等待 Codex 返回…" : "（无输出）") + '</div>') +
      (message.notices || []).map(noticeHTML).join("") +
      (message.error ? (isNotice(message.error) ? noticeHTML(message.error) : failureHTML(message.error)) : "") +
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
        return isNotice(part.text) ? noticeHTML(part.text) : failureHTML(part.text || "执行失败");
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
  function isNotice(text) {
    return /Skill descriptions were shortened|Model metadata for .+ not found.*fallback metadata/i.test(text || "");
  }
  function noticeHTML(text) {
    const label = /Skill descriptions were shortened/i.test(text) ? "技能说明已缩短，任务仍可继续。" : "模型信息不完整，CLI 将使用备用信息继续执行。";
    return '<details class="codex-notice"><summary>' + label + '</summary><pre>' + esc(text) + '</pre></details>';
  }
  function failureHTML(raw) {
    let detail = typeof raw === "string" ? raw : stringify(raw);
    try { const parsed = JSON.parse(detail); detail = parsed.error?.message || parsed.message || detail; } catch {}
    let label = detail;
    if (/model_not_found|model_not_in_accessible_catalog|model.+not supported|model.+not found/i.test(raw)) {
      label = "当前登录方式或 CLI 无法使用这个模型，请刷新右上角模型列表并重新选择。";
    } else if (/unexpected argument/i.test(detail)) {
      label = "Codex 启动参数与当前 CLI 版本不兼容，请检查版本或联系维护者。";
    } else if (/timed? out|timeout/i.test(detail)) {
      label = "连接模型服务超时，请检查网络或代理后重试。";
    }
    return '<div class="codex-error">' + icon("i-x") + '<div><span>' + esc(label) + '</span>' +
      (label !== raw ? '<details><summary>错误详情</summary><pre>' + esc(raw) + '</pre></details>' : '') + '</div></div>';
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
        else if (name === "models") refreshModels();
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
      const session = activeSession(); if (session) { session.draft = input.value; saveSoon(); }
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
    window.addEventListener("eggist-reset", () => {
      queues.clear();
      for (const job of runs.values()) { job.controller.abort(); }
      runs.clear();
    });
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
