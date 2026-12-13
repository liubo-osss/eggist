(function () {
  "use strict";
  function createWorkspace(mode, root, switchWorkspace) {
  const isChat = mode === "chatgpt", label = isChat ? "ChatGPT" : "Codex";
  const KEY = isChat ? "eggist.chatgpt.v1" : "eggist.codex.v2", OLD_KEY = "eggist.codex.v1", BACKUP_KEY = "eggist.codex.v1.backup";
  const BASE = location.protocol === "file:" ? "http://localhost:3001" : "";
  const R = window.CodexRenderer, esc = R.escape;
  const icon = name => '<svg aria-hidden="true"><use href="#' + name + '"></use></svg>';
  const uid = () => "run_" + (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
  const q = selector => root?.querySelector(selector);
  const jobs = new Map(), history = new Map(), stoppingRuns = new Set();
  let started = false, refreshRequest, listRequest, nextListAt=0, saveTimer, paintFrame;
  let composing = false, followLatest = true, lastTranscript = "", lastThreads = "", selectionEpoch = 0;
  let savedScroll = null;
  const state = {
    projects:[], projectId:"", threadId:"", localId:"", threads:[], extraThreads:[], threadsCursor:null, loadedThreadPages:false,
    models:[], model:"", sandbox:"read-only", health:null, approvals:[], drafts:{},
    preferences:{}, legacy:[], legacySnapshot:null, filter:"", message:"", syncError:"",
    loading:true, railOpen:false, settingsFor:"", settingsLoading:false, allowedSandboxModes:["read-only","workspace-write"]
  };
  const draftKey = (projectId = state.projectId, threadId = state.threadId, localId = state.localId) => projectId + ":" + (threadId || (localId ? "local:" + localId : "new"));
  const directoryKey = cwd => String(cwd || "").replace(/\\/g,"/").replace(/\/+$/,"").toLowerCase();
  const project = () => state.projects.find(item=>item.id === state.projectId);
  const visible = () => root.isConnected && root.parentElement?.classList.contains("active") && !document.hidden;
  const endpoint = route => isChat ? route.replace(/^\/codex\//,"/codex/chat/").replace(/^\/storage\/codex$/, "/storage/chatgpt") : route;
  const currentJob = () => [...jobs.values()].find(job => job.projectId === state.projectId &&
    (job.threadId ? job.threadId === state.threadId : !state.threadId && (job.sourceLegacyId ? job.sourceLegacyId === state.localId : !state.localId)));
  const currentHistory = () => history.get(state.threadId);
  const localSession = () => state.legacy.find(item=>item.id === state.localId);

  async function api(route, options = {}) {
    const response = await fetch(BASE + endpoint(route), {cache:"no-store",signal:AbortSignal.timeout(25000),...options,
      headers:{"Content-Type":"application/json",...options.headers}});
    const body = await response.json().catch(()=>({}));
    if (!response.ok) throw new Error(body.message || body.error?.message || "请求失败，请稍后重试");
    return body;
  }

  function loadSnapshot(data) {
    if(data?.storageEpoch&&typeof Store!=="undefined"&&data.storageEpoch!==Store.state.storageEpoch)return;
    if (!data || typeof data !== "object") return;
    const saved = data.schemaVersion === 2;
    if (saved) {
      state.projectId ||= data.projectId || "";
      state.threadId ||= data.threadId || "";
      state.localId ||= data.localId || "";
      for (const [key,value] of Object.entries(data.drafts || {})) {
        if (typeof value?.text === "string" && (value.at || 0) > (state.drafts[key]?.at || 0)) state.drafts[key] = value;
      }
      state.preferences = {...data.preferences,...state.preferences};
      for (const record of data.pendingRuns || []) {
        if (typeof record?.runId !== "string" || !record.projectId || jobs.has(record.runId)) continue;
        jobs.set(record.runId,{...record,restored:true,uncertain:true,
          message:{id:record.runId + ":recovered",role:"assistant",parts:[],pending:true,phase:"正在核对上次任务状态…"}});
      }
    }
    const sessions = saved ? data.legacySessions || data.sessions : data.sessions;
    if (Array.isArray(sessions)) {
      const records = new Map(state.legacy.map(item=>[item.id,item]));
      for (const session of sessions) {
        if (typeof session?.id !== "string") continue;
        const previous = records.get(session.id);
        if (!previous || (session.messages?.length || 0) > (previous.messages?.length || 0)) records.set(session.id,session);
      }
      state.legacy = [...records.values()];
      if (!saved) state.legacySnapshot ||= data;
    }
  }

  function loadLocal() {
    for (const key of (isChat ? [KEY] : [KEY,OLD_KEY])) {
      try {
        const raw = localStorage.getItem(key);
        if (!raw) continue;
        if (key === OLD_KEY && !localStorage.getItem(BACKUP_KEY)) localStorage.setItem(BACKUP_KEY,raw);
        loadSnapshot(JSON.parse(raw));
      } catch { state.message = "一份本地记录无法读取，原始内容已保留。"; }
    }
  }

  function snapshot() {
    return {schemaVersion:2,storageEpoch:typeof Store!=="undefined"?Store.state.storageEpoch:null,savedAt:new Date().toISOString(),projectId:state.projectId,threadId:state.threadId,localId:state.localId,
      drafts:state.drafts,preferences:state.preferences,legacySessions:state.legacy,
      sessions:state.legacy,legacySnapshot:state.legacySnapshot,
      pendingRuns:[...jobs.values()].filter(job=>!job.canonical && (!job.terminal || job.uncertain)).map(job=>({
        runId:job.runId,projectId:job.projectId,threadId:job.threadId,turnId:job.turnId,
        draftKey:job.draftKey,prompt:job.prompt,confirmed:!!job.confirmed,sourceLegacyId:job.sourceLegacyId
      }))};
  }

  function save() {
    const saveEpoch=selectionEpoch;
    try {
      const stored = JSON.parse(localStorage.getItem(KEY) || "null");
      for (const [key,value] of Object.entries(stored?.drafts || {})) {
        if ((value?.at || 0) > (state.drafts[key]?.at || 0)) state.drafts[key] = value;
      }
      localStorage.setItem(KEY,JSON.stringify(snapshot()));
    } catch { state.message = "本地保存暂时失败，正在保留当前输入。"; }
    clearTimeout(saveTimer);
    saveTimer = setTimeout(async()=>{
      try {
        if(saveEpoch!==selectionEpoch)return;
        const disk = (await api("/storage/codex")).data;
        if(saveEpoch!==selectionEpoch)return;
        if (disk?.schemaVersion === 2) {
          for (const [key,value] of Object.entries(disk.drafts || {})) {
            if ((value?.at || 0) > (state.drafts[key]?.at || 0)) state.drafts[key] = value;
          }
        }
        await api("/storage/codex",{method:"PUT",body:JSON.stringify({data:snapshot()})});
      } catch { /* Drafts remain in local storage while the service is disconnected. */ }
    },450);
  }

  function setDraft(text, key = draftKey()) { state.drafts[key] = {...state.drafts[key],text,at:Date.now()};save(); }
  function readDraft() { return state.drafts[draftKey()]?.text || ""; }
  function setMessage(message) { state.message = message || "";renderStatus(); }

  function shell() {
    if (q(".cx-shell")) return;
    root.innerHTML = '<div class="cx-shell">' +
      '<aside class="cx-rail" aria-label="' + label + ' 项目与会话"><div class="cx-surface-row"><select id="codex-surface" aria-label="选择工作区">' +
      '<option value="codex">Codex</option><option value="chatgpt">ChatGPT</option></select></div><div class="cx-project-row"><div class="cx-project-select">' +
      icon("i-folder") + '<select id="codex-project-select" aria-label="选择项目"></select></div>' +
      '<button class="cx-icon-button" type="button" data-action="add-project" aria-label="添加项目">' + icon("i-plus") + '</button></div>' +
      '<button type="button" class="cx-new-chat" data-action="new">' + icon("i-plus") + '<span>新建聊天</span></button>' +
      '<label class="cx-filter">' + icon("i-search") + '<input id="codex-filter" type="search" placeholder="查找会话" aria-label="查找会话"></label>' +
      '<div id="codex-sessions" class="cx-sessions" aria-label="会话列表"></div>' +
      '<div class="cx-rail-foot"><div id="codex-health"></div><button class="cx-icon-button" type="button" data-action="refresh" aria-label="重新连接">' +
      icon("i-refresh") + '</button></div></aside>' +
      '<div class="cx-main"><header class="cx-header"><button class="cx-icon-button cx-navigation" type="button" data-action="toggle-rail" aria-label="展开会话导航">' +
      icon("i-panel-left") + '</button><div class="cx-heading"><h1 id="codex-title">新聊天</h1><div id="codex-directory"></div></div>' +
      '<details class="cx-menu"><summary aria-label="会话操作">' + icon("i-more") + '</summary><div class="cx-menu-content">' +
      '<button type="button" data-action="rename">' + icon("i-edit") + '重命名</button>' +
      '<button type="button" data-action="fork">' + icon("i-branch") + '创建分支</button>' +
      '<button type="button" data-action="archive">' + icon("i-layers") + '归档会话</button></div></details></header>' +
      '<div id="codex-status" class="cx-status" role="status" aria-live="polite"></div>' +
      '<div id="codex-transcript" class="cx-transcript" aria-label="聊天记录"><div class="cx-reading"></div></div>' +
      '<div class="cx-bottom"><button type="button" id="codex-latest" class="cx-latest" data-action="latest" hidden>回到最新消息 ↓</button>' +
      '<div id="codex-approvals" class="cx-approvals" aria-live="polite"></div>' +
      '<form id="codex-composer" class="cx-composer"><textarea id="codex-input" aria-label="' + (isChat ? '给 ChatGPT 的消息' : '给 Codex 的任务') + '" placeholder="' + (isChat ? '有什么想聊的？' : '描述你想完成的事…') + '" rows="2"></textarea>' +
      '<div class="cx-composer-toolbar"><div class="cx-settings"><label><span class="cx-sr">模型</span><select id="codex-model" aria-label="模型"></select></label>' +
      '<label><span class="cx-sr">执行权限</span><select id="codex-permission" aria-label="执行权限">' +
      '<option value="read-only">只读</option><option value="workspace-write">项目内编辑</option></select></label></div>' +
      '<div class="cx-submit-actions"><button type="button" class="cx-steer" data-action="steer" hidden>补充指令</button>' +
      '<button type="button" class="cx-send is-stop" data-action="stop" aria-label="停止生成" hidden>' + icon("i-stop") + '</button>' +
      '<button type="submit" class="cx-send" aria-label="发送">' + icon("i-arrow-up") + '</button></div></div></form>' +
      '<div class="cx-composer-note"><span id="codex-run-status">Enter 发送 · Shift+Enter 换行</span><span>' + label + '</span></div></div></div></div>' +
      '<dialog id="codex-dialog" class="cx-dialog"></dialog>';
    q("#codex-surface").value = mode;
    root.addEventListener("click",onClick);
    root.addEventListener("change",onChange);
    root.addEventListener("input",event=>{
      if (event.target.id === "codex-input") { setDraft(event.target.value);resizeInput();renderComposer(); }
      if (event.target.id === "codex-filter") { state.filter = event.target.value;renderThreads(); }
    });
    root.addEventListener("compositionstart",()=>{composing = true;});
    root.addEventListener("compositionend",()=>{composing = false;});
    q("#codex-composer").addEventListener("submit",event=>{event.preventDefault();send();});
    q("#codex-input").addEventListener("keydown",event=>{
      if (event.key === "Enter" && !event.shiftKey && !event.isComposing && !composing && event.keyCode !== 229) {
        event.preventDefault();
        if (!currentJob() && !currentHistory()?.activeRun) send();
      }
    });
    q("#codex-transcript").addEventListener("scroll",()=>{
      if (!root.isConnected) return;
      const node = q("#codex-transcript");
      followLatest = node.scrollHeight - node.scrollTop - node.clientHeight < 100;
      q("#codex-latest").hidden = followLatest;
    },{passive:true});
  }

  function renderProjects() {
    const select = q("#codex-project-select");
    const html = state.projects.length ? state.projects.map(item=>'<option value="' + esc(item.id) + '">' + esc(item.name) + "</option>").join("") :
      '<option value="">选择一个项目</option>';
    if (select.innerHTML !== html) select.innerHTML = html;
    select.value = state.projectId;
  }
  function titleFor(thread) { return thread?.title || thread?.name || "未命名会话"; }
  function threadStatus(thread) {
    const type = typeof thread.status === "string" ? thread.status : thread.status?.type;
    return ["active","inProgress"].includes(type) ? "正在运行" : "";
  }
  function renderThreads() {
    const list = q("#codex-sessions"), filter = state.filter.trim().toLocaleLowerCase();
    const rows = state.threads.filter(item=>titleFor(item).toLocaleLowerCase().includes(filter));
    let html = rows.map(item=>'<button type="button" class="cx-session' + (item.id === state.threadId ? " is-selected" : "") +
      '" data-thread="' + esc(item.id) + '" aria-current="' + (item.id === state.threadId ? "true" : "false") + '">' +
      '<span class="cx-session-title">' + esc(titleFor(item)) + '</span>' +
      (state.approvals.some(approval=>approval.threadId === item.id) ? '<span class="cx-session-state">需要你的确认</span>' :
        threadStatus(item) ? '<span class="cx-session-state"><span class="cx-pulse"></span>' + threadStatus(item) + "</span>" : "") + "</button>").join("");
    if (!html) html = '<div class="cx-rail-empty">' + (state.loading ? "正在加载会话…" : filter ? "没有匹配的会话" : "从一条新聊天开始") + "</div>";
    if (state.threadsCursor) html += '<button type="button" class="cx-load" data-action="more-threads">加载更多会话</button>';
    const saved = state.legacy.filter(item=>!item.threadId && (!item.cwd || directoryKey(item.cwd) === directoryKey(project()?.cwd)) &&
      (item.messages?.length || item.draft) && (item.title || "").toLocaleLowerCase().includes(filter));
    if (saved.length) html += '<div class="cx-local-label">本地旧记录</div>' + saved.map(item=>
      '<button class="cx-session' + (item.id === state.localId ? " is-selected" : "") + '" type="button" data-local="' + esc(item.id) +
      '"><span class="cx-session-title">' + esc(item.title || "未命名记录") + "</span></button>").join("");
    if (lastThreads !== html) {
      const focusedId = document.activeElement?.dataset.thread;
      list.innerHTML = html;lastThreads = html;
      if (focusedId) [...list.querySelectorAll("[data-thread]")].find(node=>node.dataset.thread === focusedId)?.focus({preventScroll:true});
    }
  }

  function renderHeader() {
    const current = state.threads.find(item=>item.id === state.threadId);
    q("#codex-title").textContent = state.localId ? localSession()?.title || "本地记录" :
      state.threadId ? currentHistory()?.title || titleFor(current) : "新聊天";
    q("#codex-directory").textContent = (isChat ? project()?.name : project()?.cwd) || "添加项目后开始";
    for (const action of ["rename","fork","archive"]) q('[data-action="' + action + '"]').disabled = !state.threadId || !!currentJob();
    q(".cx-shell").classList.toggle("is-rail-open",state.railOpen);
  }
  function renderStatus() {
    if (!root) return;
    const status = q("#codex-status"), message = state.message || state.syncError;
    status.textContent = message;status.hidden = !message;status.classList.toggle("is-error",!!state.syncError);
    const info = state.health;
    const text = !info ? "正在连接…" : !info.ok ? info.codex?.error || "连接不可用" :
      info.auth?.chatgpt || info.auth?.apiKey ? "已连接" : "Codex 需要登录";
    const html = '<span class="cx-connection-dot' + (info?.ok ? " is-online" : "") + '"></span><span>' + esc(text) +
      (info?.ok && info.codex?.version ? '<small>' + esc(info.codex.version) + "</small>" : "") + "</span>";
    if (q("#codex-health").innerHTML !== html) q("#codex-health").innerHTML = html;
  }
  function messagesForView() {
    if (state.localId) return localSession()?.messages || [];
    const saved = currentHistory();
    let messages = [...(saved?.older || []),...(saved?.messages || [])];
    const job = currentJob();
    if (job && !job.canonical) {
      if (job.turnId) messages = messages.filter(message=>message.turnId !== job.turnId);
      if (!job.restored || job.turnId) messages.push({id:job.runId + ":user",role:"user",text:job.prompt,turnId:job.turnId});
      messages.push(job.message);
    }
    return messages;
  }
  function renderTranscript() {
    const body = q("#codex-transcript"), reading = q(".cx-reading"), saved = currentHistory(), messages = messagesForView();
    let html = saved?.nextCursor ? '<button class="cx-load" type="button" data-action="older">加载更早的消息</button>' : "";
    if (state.localId) html += '<div class="cx-history-note">这是保留的本地记录，尚无官方聊天编号。继续时会创建新聊天，并在输入区带入可编辑的文字上下文。' +
      '<button type="button" class="cx-text-button" data-action="continue-local">用这份记录新建聊天</button></div>';
    if (messages.length) html += messages.map(R.message).join("");
    else html += '<div class="cx-empty">' + icon("i-sparkles") + '<h2>' + (state.threadId ? "正在读取聊天" : isChat ? "今天想聊些什么？" : "开始一项工作") +
      '</h2><p>' + (state.threadId ? "正在加载已保存的内容。" : project() ? isChat ? "在「" + esc(project().name) + "」中开启一段聊天。" : "在 " + esc(project().name) + " 中，和 Codex 一起完成任务。" : "添加项目，将聊天与工作目录放在一起。") + "</p></div>";
    const signature = (state.localId || state.threadId || state.projectId) + html;
    if (signature === lastTranscript) return;
    const selection = window.getSelection();
    if (selection && !selection.isCollapsed && body.contains(selection.anchorNode)) return;
    const expanded = new Map([...reading.querySelectorAll("[data-part-key]")].map(node=>[node.dataset.partKey,node.open]));
    const previousHeight = body.scrollHeight, previousTop = body.scrollTop;
    reading.innerHTML = html;
    for (const node of reading.querySelectorAll("[data-part-key]")) if (expanded.has(node.dataset.partKey)) node.open = expanded.get(node.dataset.partKey);
    lastTranscript = signature;
    if (saved?.prepend) { body.scrollTop = previousTop + body.scrollHeight - previousHeight;saved.prepend = false; }
    else body.scrollTop = followLatest ? body.scrollHeight : previousTop;
    q("#codex-latest").hidden = followLatest;
  }
  function renderComposer() {
    const input = q("#codex-input"), key = draftKey();
    if (input.dataset.draftKey !== key) { input.dataset.draftKey = key;input.value = readDraft();resizeInput(); }
    const models = q("#codex-model");
    const modelAvailable = state.models.some(model=>model.id === state.model);
    const options = (state.model && !modelAvailable ? '<option value="' + esc(state.model) + '" disabled>' + esc(state.model) + " · 不可用</option>" : "") +
      state.models.map(model=>'<option value="' + esc(model.id) + '">' + esc(model.name || model.id) + "</option>").join("");
    if (models.innerHTML !== options) models.innerHTML = options;
    models.value = state.model;
    const permission = q("#codex-permission");
    const permissionLabels = {"read-only":"只读","workspace-write":"项目内编辑","danger-full-access":"完全访问"};
    const modes = state.allowedSandboxModes;
    const permissionsHtml = (modes.includes(state.sandbox) ? "" : '<option value="' + esc(state.sandbox) + '" disabled>权限已受限制</option>') +
      modes.map(mode=>'<option value="' + esc(mode) + '">' + esc(permissionLabels[mode] || mode) + "</option>").join("");
    if (permission.innerHTML !== permissionsHtml) permission.innerHTML = permissionsHtml;
    permission.value = state.sandbox;
    const job = currentJob(), active = job || currentHistory()?.activeRun;
    const running = !!active && (!job?.terminal || job?.uncertain);
    q('#codex-composer button[type="submit"]').hidden = running;
    q('#codex-composer button[type="submit"]').disabled = !project() || !state.health?.ok || state.settingsLoading ||
      state.settingsFor !== state.projectId || !modelAvailable || !modes.includes(state.sandbox) || (!!state.localId && !state.drafts[key]?.continuation) || !!job || !input.value.trim();
    const stop = q('[data-action="stop"]');
    stop.hidden = !running;stop.disabled = !!job?.stopping || stoppingRuns.has(active?.runId) || !active?.runId;
    const steerButton = q('[data-action="steer"]');
    steerButton.hidden = !running;steerButton.disabled = !active?.turnId || !input.value.trim();
    q("#codex-run-status").textContent = job?.stopping || stoppingRuns.has(active?.runId) ? "正在等待停止确认…" :
      state.settingsLoading ? "正在读取项目设置…" : job?.terminal || job?.uncertain ? "正在核对已保存的结果…" : running ?
      "Codex 正在工作，可以补充指令" : state.localId ? "旧记录已保留" : "Enter 发送 · Shift+Enter 换行";
    input.disabled = (!!state.localId && !state.drafts[key]?.continuation) || !project();models.disabled = running;q("#codex-permission").disabled = running;
  }
  function renderApprovals() {
    const html = state.approvals.filter(item=>item.threadId === state.threadId).map(approval=>
      '<section class="cx-approval" data-approval="' + esc(approval.id) + '"><div class="cx-approval-title">' + icon("i-lock") +
      '<strong>' + esc(approval.title || "Codex 需要你的确认") + "</strong></div>" +
      (approval.command ? '<pre class="cx-approval-command">' + esc(approval.command) + "</pre>" : "") +
      (approval.changes?.length ? "<div>" + approval.changes.map(change=>"<code>" + esc(change.path || change.file || change) + "</code>").join("<br>") + "</div>" : "") +
      (approval.questions?.length ? '<form data-answers="' + esc(approval.id) + '">' + approval.questions.map(question=>
        '<label class="cx-question"><span>' + esc(question.question || question.header || question.id) + '</span><input data-question="' +
        esc(question.id) + '" required autocomplete="off"></label>').join("") + '<button class="cx-button primary" type="button" data-action="answer" data-id="' +
        esc(approval.id) + '">提交回答</button></form>' : '<div class="cx-approval-actions"><button type="button" class="cx-button" data-action="approval" data-id="' +
        esc(approval.id) + '" data-decision="decline">拒绝</button><button type="button" class="cx-button primary" data-action="approval" data-id="' +
        esc(approval.id) + '" data-decision="accept">允许本次</button></div>') + "</section>").join("");
    const container = q("#codex-approvals");
    if (container.dataset.signature !== html && !container.contains(document.activeElement)) {
      container.innerHTML = html;container.dataset.signature = html;
    }
  }
  function render() {
    shell();renderProjects();renderThreads();renderHeader();renderStatus();renderTranscript();renderComposer();renderApprovals();
  }
  function resizeInput() {
    const input = q("#codex-input");
    if (!input) return;
    input.style.height = "auto";input.style.height = Math.min(220,Math.max(64,input.scrollHeight)) + "px";
  }
  function applyPreferences() {
    const saved = state.preferences[state.projectId] || {}, configured = saved.model || state.health?.defaults?.model;
    state.model = saved.model || (state.models.some(model=>model.id === configured) ? configured :
      state.models.find(model=>model.isDefault)?.id || state.models[0]?.id || "");
    state.sandbox = saved.sandbox || state.health?.defaults?.sandbox || "read-only";
  }
  async function loadProjectSettings(id) {
    if (!id) return;
    state.settingsLoading = true;
    renderComposer();
    try {
      const health = await api("/codex/health?projectId=" + encodeURIComponent(id));
      if (state.projectId !== id) return;
      state.health = health;
      const allowed = health.allowedSandboxModes || health.requirements?.allowedSandboxModes;
      state.allowedSandboxModes = Array.isArray(allowed) ? allowed : ["read-only","workspace-write"];
      reconcileRunning(health.running);
      applyPreferences();state.settingsFor = id;
    } catch (error) { if (state.projectId === id) setMessage(error.message); }
    finally { if (state.projectId === id) {state.settingsLoading = false;renderComposer();} }
  }
  function reconcileRunning(running) {
    for (const active of running || []) {
      const job = jobs.get(active.runId);
      if (!job) continue;
      const oldThreadId = job.threadId;
      job.threadId = active.threadId || job.threadId;
      job.turnId = active.turnId || job.turnId;
      job.uncertain = ["unknown","reconciling"].includes(active.status);
      job.message.phase = job.uncertain ? "正在核对上次任务状态…" : "Codex 正在工作…";
      if (!oldThreadId && job.threadId && state.projectId === job.projectId && !state.threadId && (!state.localId || state.localId===job.sourceLegacyId)) {
        state.threadId = job.threadId;state.localId="";
        const previous = state.drafts[job.draftKey];
        if (previous && !state.drafts[draftKey()]) state.drafts[draftKey()] = {...previous};
        save();
      }
    }
  }
  function migrateDrafts() {
    for (const session of state.legacy) {
      const owner = state.projects.find(item=>directoryKey(item.cwd) === directoryKey(session.cwd));
      if (!owner || !session.draft) continue;
      const key = draftKey(owner.id,session.threadId || "",session.threadId ? "" : session.id);
      if (!state.drafts[key]) state.drafts[key] = {text:session.draft,at:1};
    }
  }
  function reconcile(thread) {
    if (!thread?.id) return;
    const old = history.get(thread.id), turnIds = new Set((thread.turns || []).map(turn=>turn.id));
    if (old?.activeRun?.runId && !thread.activeRun) stoppingRuns.delete(old.activeRun.runId);
    history.set(thread.id,{...thread,older:(old?.older || []).filter(message=>!turnIds.has(message.turnId)),
      hasOlder:!!old?.hasOlder,nextCursor:old?.hasOlder ? old.nextCursor : thread.nextCursor || null});
    for (const job of jobs.values()) {
      if (job.threadId !== thread.id) continue;
      if (!job.turnId && thread.activeRun?.runId === job.runId) job.turnId = thread.activeRun.turnId;
      if (!job.turnId) continue;
      const turn = thread.turns?.find(item=>item.id === job.turnId);
      if (turn && !["inProgress","active"].includes(turn.status)) {
        job.canonical = true;job.terminal = true;job.message.pending = false;jobs.delete(job.runId);stoppingRuns.delete(job.runId);save();
      } else if (job.restored || job.uncertain) {
        const canonical = (thread.messages || []).filter(message=>message.turnId === job.turnId && message.role === "assistant");
        if (canonical.length) job.message.parts = canonical.flatMap(message=>message.parts || []);
      }
    }
  }

  function syncThreads(id) {
    if(listRequest || !id || !visible() || Date.now()<nextListAt)return;
    nextListAt=Date.now()+5000;
    listRequest=api("/codex/threads?projectId=" + encodeURIComponent(id)).then(list=>{
      if(state.projectId!==id)return;
      const primary=list.data || [],primaryIds=new Set(primary.map(thread=>thread.id));
      state.threads=[...primary,...state.extraThreads.filter(thread=>!primaryIds.has(thread.id))];
      if(!state.loadedThreadPages)state.threadsCursor=list.nextCursor || null;
      renderThreads();renderHeader();
    }).catch(error=>{if(state.projectId===id)setMessage(error.message);}).finally(()=>{listRequest=null;});
  }

  async function sync() {
    if (!visible() || refreshRequest) return;
    const selectedProject = state.projectId, selectedThread = state.threadId;
    refreshRequest = (async()=>{
      try {
        const [catalog,approvals] = await Promise.all([api("/codex/projects"),api("/codex/approvals")]);
        state.projects = Array.isArray(catalog.data) ? catalog.data : [];
        state.approvals = Array.isArray(approvals.data) ? approvals.data : [];
        if (!state.projects.some(item=>item.id === state.projectId)) {
          state.projectId = state.projects[0]?.id || "";state.threadId = "";applyPreferences();
        }
        if (state.projectId && state.settingsFor !== state.projectId && !state.settingsLoading) loadProjectSettings(state.projectId);
        migrateDrafts();
        if (state.projectId) {
          const id = state.projectId;
          if ([...jobs.values()].some(job=>job.projectId === id && !job.threadId && (job.uncertain || job.restored))) {
            const health = await api("/codex/health?projectId=" + encodeURIComponent(id));
            if (state.projectId !== id) return;
            reconcileRunning(health.running);
          }
          syncThreads(id);
          if (state.threadId && !state.localId) {
            const threadId = state.threadId;
            const result = await api("/codex/thread?projectId=" + encodeURIComponent(id) + "&threadId=" + encodeURIComponent(threadId));
            if (state.projectId !== id || state.threadId !== threadId) return;
            if (result.thread) {
              reconcile({...result.thread,nextCursor:result.nextCursor || null,activeRun:result.thread.activeRun || result.activeRun});
              state.threads = state.threads.map(thread=>thread.id === threadId ? {...thread,title:result.thread.title || titleFor(thread)} : thread);
            }
          }
        }
        state.syncError = "";
      } catch (error) { state.syncError = error.message || "历史更新失败，正在保留上次记录"; }
      finally { state.loading = false;render(); }
    })().finally(()=>{
      refreshRequest = null;
      if (state.projectId !== selectedProject || state.threadId !== selectedThread) sync();
    });
    return refreshRequest;
  }
  async function connect() {
    nextListAt=0;
    try {
      const [health,models] = await Promise.all([api("/codex/health"),api("/codex/models")]);
      state.health = health;state.models = (Array.isArray(models.data) ? models.data : []).map(item=>({...item,isDefault:item.isDefault || item.id === models.defaultModel}));
      applyPreferences();state.message = "";
    } catch (error) { state.health = {ok:false,codex:{error:error.message}};state.message = error.message; }
    render();await sync();
  }
  function selectProject(id) {
    nextListAt=0;
    selectionEpoch++;
    state.projectId = id;state.threadId = "";state.localId = "";state.threads = [];state.extraThreads = [];state.threadsCursor = null;state.loadedThreadPages = false;
    state.message = "";state.filter = "";state.railOpen = false;followLatest = true;q("#codex-filter").value = "";
    state.settingsFor = "";state.settingsLoading = false;
    applyPreferences();save();render();loadProjectSettings(id);sync();
  }
  function selectThread(id) {
    selectionEpoch++;
    state.threadId = id;state.localId = "";state.message = "";state.railOpen = false;followLatest = true;
    save();render();sync();
  }
  function newChat() {
    selectionEpoch++;
    state.threadId = "";state.localId = "";state.message = "";state.railOpen = false;followLatest = true;
    save();render();q("#codex-input")?.focus();
  }
  function continueLocal() {
    const record=localSession();
    if(!record || currentJob())return;
    const key=draftKey();
    if(!state.drafts[key]?.continuation){
      const content=(record.messages || []).map(message=>{
        const text=message.role==="user"?message.text:(message.parts || []).filter(part=>part.kind==="message").map(part=>part.text || "").join("\n\n");
        return text ? (message.role==="user"?"用户：":"助手：")+text : "";
      }).filter(Boolean).join("\n\n");
      const recent=content.length>45000?"（以下仅包含最近的文字片段，完整原记录仍保留。）\n"+content.slice(-45000):content;
      state.drafts[key]={text:"请参考以下 Eggist 本地旧聊天的文字记录继续。\n\n"+recent+"\n\n接下来的任务：\n"+(state.drafts[key]?.text || record.draft || ""),at:Date.now(),continuation:true};
      save();
    }
    q("#codex-input").dataset.draftKey="";renderComposer();q("#codex-input").focus();
  }
  function paint() {
    if (!paintFrame) paintFrame = requestAnimationFrame(()=>{paintFrame = null;renderTranscript();renderComposer();renderApprovals();});
  }
  function updateItem(job,event) {
    const item = event.item;
    if (!item || typeof item.id !== "string") return;
    const kinds = {image:'image',activity:'activity',plan:'plan',agent_message:"message",reasoning:"reasoning",command_execution:"command",file_change:"file",todo_list:"todo",mcp_tool_call:"mcp",web_search:"search"};
    const kind = kinds[item.type] || item.kind || "message";
    let part = job.message.parts.find(part=>part.id === item.id);
    if (!part) { part = {id:item.id,kind};job.message.parts.push(part); }
    part.kind = kind;
    for (const key of ["text","command","status","changes","items","query","args","result","server","tool","image","viewed","failure","label","results","content"]) if (item[key] !== undefined) part[key] = item[key];
    if(item.arguments!==undefined)part.args=item.arguments;
    if (item.aggregated_output !== undefined) part.output = item.aggregated_output;
    if (item.output !== undefined) part.output = item.output;
    if (Number.isInteger(item.exit_code)) part.exitCode = item.exit_code;
    if (Number.isInteger(item.exitCode)) part.exitCode = item.exitCode;
    part.done = event.type === "item.completed";
  }
  function applyEvent(job,event) {
    if (event.runId && event.runId !== job.runId) return;
    if (event.type === "run.context") {
      job.threadId = event.threadId;
      if(job.sourceLegacyId){
        const original=state.legacy.find(record=>record.id===job.sourceLegacyId);
        if(original)original.continuedThreadId=job.threadId;
      }
      if (!state.threadId && state.projectId === job.projectId && (!state.localId || state.localId===job.sourceLegacyId) && job.selectionEpoch === selectionEpoch) {
        const previous = state.drafts[job.draftKey];
        state.threadId = job.threadId;state.localId="";
        if (previous) state.drafts[draftKey()] = {...previous};
        state.threads.unshift({id:job.threadId,title:job.prompt.replace(/\s+/g," ").slice(0,48),cwd:event.cwd});
      }
      save();
    } else if (event.type === "turn.started") {
      job.turnId = event.turnId;job.threadId ||= event.threadId;job.confirmed = true;
      for (const key of [job.draftKey,draftKey(job.projectId,job.threadId)]) {
        if (state.drafts[key]?.text === job.prompt) state.drafts[key] = {text:"",at:Date.now()};
      }
      if (state.threadId === job.threadId) { q("#codex-input").dataset.draftKey = "";renderComposer(); }
      save();
    } else if (["item.updated","item.started","item.completed"].includes(event.type)) updateItem(job,event);
    else if (event.type === "approval.requested" && event.approval) state.approvals = [...state.approvals.filter(item=>item.id !== event.approval.id),event.approval];
    else if (event.type === "turn.uncertain") {
      job.turnId ||= event.turnId || "";
      job.uncertain = true;job.message.pending = false;
      job.message.phase = "发送结果待核对，正在读取最新历史…";
      if (event.message) job.message.error = R.errorText(event.message);
      const key = draftKey(job.projectId,job.threadId);
      if (!state.drafts[key]?.text) {
        setDraft(job.prompt,key);
        if (key === draftKey()) q("#codex-input").dataset.draftKey = "";
      }
      save();
    }
    else if (["turn.completed","turn.interrupted","turn.failed","turn.cancelledBeforeStart"].includes(event.type)) {
      job.terminal = true;job.uncertain = false;job.message.pending = false;
      job.message.phase = event.type === "turn.interrupted" ? "已停止" : event.type === "turn.failed" ? "执行失败" : "";
      if (event.error || event.message) job.message.error = R.errorText(event.error || event.message);
      if (!job.confirmed) { jobs.delete(job.runId);setMessage(job.message.error || "消息尚未提交，输入已保留。"); }
      save();sync();
    }
    renderHeader();paint();
  }
  async function send() {
    const prompt = q("#codex-input").value;
    if (!prompt.trim() || !project() || (state.localId && !state.drafts[draftKey()]?.continuation) || currentJob() || currentHistory()?.activeRun) return;
    const job = {runId:uid(),projectId:state.projectId,threadId:state.threadId,turnId:"",draftKey:draftKey(),prompt,selectionEpoch,sourceLegacyId:state.localId,
      message:{id:uid(),role:"assistant",parts:[],pending:true},controller:new AbortController()};
    jobs.set(job.runId,job);state.message = "";followLatest = true;save();render();
    try {
      const response = await fetch(BASE + endpoint("/codex/turn"),{method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({projectId:job.projectId,threadId:job.threadId,runId:job.runId,prompt,
          ...state.preferences[state.projectId]}),signal:job.controller.signal});
      if (!response.ok || !response.body) {
        const data = await response.json().catch(()=>({}));
        throw Object.assign(new Error(data.message || "发送失败，输入已保留。"),{notSubmitted:!response.ok});
      }
      job.transportAccepted = true;
      const reader = response.body.getReader(), decoder = new TextDecoder();
      let buffer = "";
      while (true) {
        const chunk = await reader.read();
        buffer += decoder.decode(chunk.value || new Uint8Array(),{stream:!chunk.done}).replace(/\r\n/g,"\n");
        let end;
        while ((end = buffer.indexOf("\n\n")) >= 0) {
          const block = buffer.slice(0,end);buffer = buffer.slice(end + 2);
          if (/^event:\s*done$/m.test(block)) continue;
          const text = block.split("\n").filter(line=>line.startsWith("data:")).map(line=>line.slice(5).trimStart()).join("\n");
          if (!text) continue;
          let event;
          try { event = JSON.parse(text); } catch { continue; }
          applyEvent(job,event);
        }
        if (chunk.done) break;
      }
      if (!job.terminal && !job.uncertain) throw new Error("连接已结束，发送结果待核对。请先查看最新历史。");
    } catch (error) {
      if (!job.canonical && !job.terminal) {
        job.uncertain = !error.notSubmitted;
        job.terminal = true;job.message.pending = false;job.message.error = error.message;
        if (!job.uncertain) { jobs.delete(job.runId);setMessage(error.message); }
        else if (!readDraft()) { setDraft(job.prompt,draftKey(job.projectId,job.threadId));q("#codex-input").dataset.draftKey = ""; }
        save();
      }
    } finally { render();sync(); }
  }
  async function cancel() {
    const active = currentJob() || currentHistory()?.activeRun;
    if (!active?.runId) return;
    stoppingRuns.add(active.runId);
    if (currentJob()) currentJob().stopping = true;
    renderComposer();
    try {
      const result = await api("/codex/cancel",{method:"POST",body:JSON.stringify({runId:active.runId})});
      if (!result.ok) throw new Error("停止请求尚未确认，请查看最新任务状态。");
    } catch (error) { stoppingRuns.delete(active.runId);if (currentJob()) currentJob().stopping = false;setMessage(error.message);renderComposer(); }
  }
  async function steer() {
    const active = currentJob() || currentHistory()?.activeRun, prompt = q("#codex-input").value, key=draftKey();
    if (!active?.turnId || !prompt.trim()) return;
    try {
      await api("/codex/steer",{method:"POST",body:JSON.stringify({projectId:state.projectId,threadId:state.threadId,turnId:active.turnId,prompt})});
      if(state.drafts[key]?.text===prompt){
        setDraft("",key);
        if(draftKey()===key){q("#codex-input").value="";resizeInput();}
      }
      setMessage("补充指令已提交");sync();
    } catch (error) { setMessage(error.message); }
  }
  async function older() {
    const saved = currentHistory(), id = state.threadId;
    if (!saved?.nextCursor) return;
    try {
      const data = await api("/codex/thread?projectId=" + encodeURIComponent(state.projectId) + "&threadId=" + encodeURIComponent(id) + "&cursor=" + encodeURIComponent(saved.nextCursor));
      if (id !== state.threadId) return;
      saved.older = [...new Map([...(data.thread?.messages || []),...(saved.older || [])].map(message=>[message.id,message])).values()];
      saved.nextCursor = data.nextCursor || null;saved.hasOlder = true;saved.prepend = true;renderTranscript();
    } catch (error) { setMessage(error.message); }
  }
  async function moreThreads() {
    if (!state.threadsCursor) return;
    const projectId=state.projectId;
    try {
      const data = await api("/codex/threads?projectId=" + encodeURIComponent(projectId) + "&cursor=" + encodeURIComponent(state.threadsCursor));
      if(state.projectId!==projectId)return;
      state.extraThreads = [...new Map([...state.extraThreads,...(data.data || [])].map(thread=>[thread.id,thread])).values()];
      state.threads = [...new Map([...state.threads,...(data.data || [])].map(thread=>[thread.id,thread])).values()];
      state.threadsCursor = data.nextCursor || null;state.loadedThreadPages = true;renderThreads();
    } catch (error) { setMessage(error.message); }
  }
  function dialog(kind) {
    const modal = q("#codex-dialog"), create = kind === "project";
    modal.innerHTML = '<form method="dialog"><div class="cx-dialog-head"><h2>' + (create ? "添加项目" : "重命名会话") +
      '</h2><button type="button" class="cx-icon-button" data-action="close-dialog" aria-label="关闭">' + icon("i-x") + '</button></div>' +
      '<label class="cx-dialog-field"><span>' + (create ? "项目名称" : "会话名称") + '</span><input name="name" required maxlength="120" value="' +
      esc(create ? "" : currentHistory()?.title || titleFor(state.threads.find(item=>item.id === state.threadId))) + '"></label>' +
      (create && !isChat ? '<label class="cx-dialog-field"><span>工作目录</span><input name="cwd" required placeholder="例如 D:\\Projects\\MyProject" autocomplete="off"></label>' : "") +
      '<div class="cx-dialog-error" role="status"></div><div class="cx-dialog-actions"><button type="button" class="cx-button" data-action="close-dialog">取消</button>' +
      '<button class="cx-button primary" type="submit">' + (create ? "添加项目" : "保存") + "</button></div></form>";
    modal.querySelector("form").addEventListener("submit",async event=>{
      event.preventDefault();
      const form = event.target, submit = form.querySelector('[type="submit"]');
      submit.disabled = true;
      try {
        const name = form.elements.name.value.trim();
        if (create) {
          const result = await api("/codex/projects",{method:"POST",body:JSON.stringify({name,...(!isChat && {cwd:form.elements.cwd.value.trim()})})});
          state.projects.push(result.project);modal.close();selectProject(result.project.id);
        } else {
          await api("/codex/thread",{method:"PATCH",body:JSON.stringify({projectId:state.projectId,threadId:state.threadId,title:name})});
          modal.close();sync();
        }
      } catch (error) { form.querySelector(".cx-dialog-error").textContent = error.message; }
      finally { submit.disabled = false; }
    });
    modal.showModal();
  }
  async function approval(button) {
    button.disabled = true;
    try {
      let body = {id:button.dataset.id,decision:button.dataset.decision};
      if (button.dataset.action === "answer") {
        const form = button.closest("form");
        if (!form.reportValidity()) return;
        body = {id:button.dataset.id,answers:Object.fromEntries([...form.querySelectorAll("[data-question]")].map(input=>[input.dataset.question,{answers:[input.value]}]))};
      }
      await api("/codex/approval",{method:"POST",body:JSON.stringify(body)});
      state.approvals = state.approvals.filter(item=>item.id !== button.dataset.id);renderApprovals();sync();
    } catch (error) { setMessage(error.message); }
    finally { button.disabled = false; }
  }
  async function copy(text) {
    try { await navigator.clipboard.writeText(text);setMessage("已复制");setTimeout(()=>{if (state.message === "已复制") setMessage("");},1500); }
    catch { setMessage("复制失败，可以选中文字后复制。"); }
  }
  async function onClick(event) {
    const thread = event.target.closest("[data-thread]");
    if (thread) { selectThread(thread.dataset.thread);return; }
    const local = event.target.closest("[data-local]");
    if (local) { selectionEpoch++;state.localId = local.dataset.local;state.threadId = "";followLatest = true;render();return; }
    const message = event.target.closest("[data-copy-message]");
    if (message) {
      const record = messagesForView().find(item=>item.id === message.dataset.copyMessage);
      copy((record?.parts || []).filter(part=>part.kind === "message").map(part=>part.text).join("\n\n"));return;
    }
    const code = event.target.closest('[data-codex-action="copy-code"]');
    if (code) { copy(code.closest(".cx-code").querySelector("code").textContent);return; }
    const button = event.target.closest("[data-action]");
    if (!button) return;
    event.stopPropagation();
    const action = button.dataset.action;
    if (action === "new") newChat();
    else if (action === "toggle-rail") { state.railOpen = !state.railOpen;renderHeader(); }
    else if (action === "refresh") { state.message = "";connect(); }
    else if (action === "add-project") dialog("project");
    else if (action === "rename") dialog("rename");
    else if (action === "close-dialog") q("#codex-dialog").close();
    else if (action === "stop") cancel();
    else if (action === "steer") steer();
    else if (action === "older") older();
    else if (action === "more-threads") moreThreads();
    else if (action === "continue-local") continueLocal();
    else if (action === "approval" || action === "answer") approval(button);
    else if (action === "latest") { followLatest = true;q("#codex-transcript").scrollTop = q("#codex-transcript").scrollHeight;q("#codex-latest").hidden = true; }
    else if (action === "fork" || action === "archive") {
      if (!state.threadId) return;
      button.disabled = true;
      try {
        const result = await api("/codex/thread/" + action,{method:"POST",body:JSON.stringify({projectId:state.projectId,threadId:state.threadId})});
        if (action === "fork" && result.thread?.id) selectThread(result.thread.id);
        else newChat();
        sync();
      } catch (error) { setMessage(error.message); }
      finally { button.disabled = false;q(".cx-menu").open = false; }
    }
  }
  function onChange(event) {
    if (event.target.id === "codex-surface") { switchWorkspace(event.target.value);return; }
    if (event.target.id === "codex-project-select") selectProject(event.target.value);
    if (event.target.id === "codex-model" || event.target.id === "codex-permission") {
      const preference = state.preferences[state.projectId] ||= {};
      if (event.target.id === "codex-model") preference.model = state.model = event.target.value;
      else preference.sandbox = state.sandbox = event.target.value;
      save();renderComposer();
    }
  }
  async function init() {
    if (started) return;
    started = true;loadLocal();render();
    try { loadSnapshot((await api("/storage/codex")).data); } catch {}
    try {
      const catalog=await api("/codex/projects"),known=new Set((catalog.data || []).map(item=>directoryKey(item.cwd)));
      for(const session of state.legacy){
        const key=directoryKey(session.cwd);
        if(!key || known.has(key))continue;
        known.add(key);
        try { await api("/codex/projects",{method:"POST",body:JSON.stringify({name:session.projectName || session.cwd.split(/[\\/]/).filter(Boolean).pop(),cwd:session.cwd})}); }
        catch { state.message="部分旧记录的目录暂不可用，原始记录已保留。"; }
      }
    }catch { /* Retain local records until the backend becomes available. */ }
    render();await connect();
    setInterval(sync,1000);
    document.addEventListener("visibilitychange",()=>{if (!document.hidden) sync();});
    window.addEventListener("storage",event=>{
      if (event.key !== KEY || !event.newValue) return;
      try {
        const saved = JSON.parse(event.newValue), activeKey = draftKey(), editing = document.activeElement === q("#codex-input");
        for (const [key,value] of Object.entries(saved.drafts || {})) {
          if (editing && key === activeKey) continue;
          if ((value?.at || 0) > (state.drafts[key]?.at || 0)) state.drafts[key] = value;
        }
        if (!editing) { q("#codex-input").dataset.draftKey = "";renderComposer(); }
      } catch {}
    });
    window.addEventListener("eggist-reset",()=>{
      clearTimeout(saveTimer);selectionEpoch++;history.clear();state.drafts={};state.preferences={};state.legacy=[];state.legacySnapshot=null;
      state.threadId="";state.localId="";state.threads=[];state.extraThreads=[];state.message="";
      localStorage.removeItem(KEY);
      api("/storage/codex").then(result=>{loadSnapshot(result.data);connect();}).catch(()=>connect());
    });
  }
  return {root,deactivate(){
    const transcript = q("#codex-transcript");
    if (transcript) savedScroll = {top:transcript.scrollTop,follow:transcript.scrollHeight-transcript.scrollTop-transcript.clientHeight<100};
  },render(){
    render();resizeInput();
    if (savedScroll !== null) {
      const transcript = q("#codex-transcript");
      followLatest = savedScroll.follow;
      transcript.scrollTop = followLatest ? transcript.scrollHeight : savedScroll.top;savedScroll = null;
      q("#codex-latest").hidden = followLatest;
    }
    if (!started) init();else sync();
  }};
  }

  const MODE_KEY = "eggist.codex.surface", workspaces = new Map();
  let activeMode = "codex", mountedWorkspace;
  try { if (localStorage.getItem(MODE_KEY) === "chatgpt") activeMode = "chatgpt"; } catch {}
  function switchWorkspace(mode) {
    if (!["codex","chatgpt"].includes(mode)) return;
    activeMode = mode;
    try { localStorage.setItem(MODE_KEY,mode); } catch {}
    renderActive();
  }
  function renderActive() {
    const host = document.getElementById("view-codex");
    if (!host) return;
    if (!workspaces.has(activeMode)) {
      const panel = document.createElement("div");
      panel.className = "cx-panel";panel.dataset.workspace = activeMode;
      workspaces.set(activeMode,createWorkspace(activeMode,panel,switchWorkspace));
    }
    const workspace = workspaces.get(activeMode);
    if (host.firstElementChild !== workspace.root) {
      mountedWorkspace?.deactivate();host.replaceChildren(workspace.root);mountedWorkspace = workspace;
    }
    workspace.render();
    if (host.classList.contains("active")) {
      const crumb = document.querySelector("#crumb .crumb-sub");
      if (crumb) crumb.textContent = activeMode === "chatgpt" ? "ChatGPT" : "Codex";
    }
  }
  const init = renderActive;
  window.CodexUI = {render:renderActive,init,mode:()=>activeMode === "chatgpt" ? "ChatGPT" : "Codex"};
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded",init);
  else init();
})();
