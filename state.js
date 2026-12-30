/* =========================================================
   state.js · 轻量状态层 + 本地持久化
   负责：项目数据、当前视图、选择、撤销栈
   ========================================================= */
const Store = (() => {
  // Retire legacy browser mirrors before a fresh database can be hydrated.
  try { for(const k of Object.keys(localStorage))if(/^eggist\.(local\.|composer-draft\.|codex\.v|chatgpt\.v)/.test(k))localStorage.removeItem(k); } catch {}
  const KEY = "eggist.jsonl.state";
  const DRAFT_KEY = "eggist.jsonl.draft";
  const BACKUP_KEY = "eggist.jsonl.backup";
  let migrationBlocked = false;
  let originalData = null;

  const state = {
    projects: [],
    activeProjectId: null,
    view: "home",                // workspace | home | results | history
    mode: "chat",                 // board | chat | split
    sidebarCollapsed: false,
    sidebarOpen: false,
    activeChatCardId: null,
    selectedCardIds: [],
    selectedMessageRefs: [],
    activeResultId: null,
    tool: "select",
    modelId: "deepseek-v4-flash",
    availableModels: [],
    modelStatus: "checking",
    inputMode: "new",            // new | continue | branch
    inputCardId: null,
    draft: "",
    selectedMessageId: null,
    attachments: [],
    generating: false,
    rightPanel: null,            // null | web | notify | search
    resultFilter: "全部",
    searchQuery: "",
    lastWebQuery: "",
    notifications: [],
    usage: {today:{rounds:0,results:0,tokens:0,streak:0},delta:{rounds:0,results:0,tokens:0,streak:0},week:[],activities:[]},
    toastSeed: 0
  };

  const history = { undo: [], redo: [] };
  const MAX_HISTORY = 30;
  let saveTimer = null;

  function project() {
    return state.projects.find((p) => p.id === state.activeProjectId) || state.projects[0];
  }
  function card(id) {
    const p = project();
    return p ? (p.board.cards || []).find((c) => c.id === id) : null;
  }
  function model(id) {
    const key = id || state.modelId;
    return state.availableModels.find(m => m.id === key) || DB.models.find(m => m.id === key) ||
      { id: key, name: key, short: key, color: "#4848f3", provider: "AI" };
  }
  function selectedCards() {
    const p = project();
    if (!p) return [];
    return state.selectedCardIds.map((id) => (p.board.cards || []).find((c) => c.id === id)).filter(Boolean);
  }
  function result(id) {
    const p = project();
    return p ? (p.results || []).find((r) => r.id === id) : null;
  }

  /* ---------- 持久化 ---------- */
  function snapshotProjects() {
    return JSON.parse(JSON.stringify(state.projects));
  }
  function ensureMessageIds(p) {
    const seen = new Set();
    for (const c of p.board.cards) {
      (c.messages || []).forEach((message, index) => {
        if (!message.id || seen.has(message.id)) {
          const base = c.id + "-message-" + (index + 1);
          let id = base;
          let suffix = 1;
          while (seen.has(id)) id = base + "-" + suffix++;
          message.id = id;
        }
        seen.add(message.id);
      });
    }
  }
  function recoverInterruptedReplies(card) {
    if (card.aiBinding) {
      if (card.aiTiming) {
        const timing = card.aiTiming;
        if (Number.isFinite(timing.activeSince)) timing.elapsedMs = (Number(timing.elapsedMs)||0) + Math.max(0,(Number.isFinite(timing.observedAt)?timing.observedAt:timing.activeSince)-timing.activeSince);
        timing.activeSince = null;
        timing.status = "reconciling";
      }
      card.aiStatus = "reconciling";
      card.thinking = false;
      return;
    }
    card.thinking = false;
    if (card.workStatus === "running") { card.workStatus = "interrupted"; card.desc = "上次生成已中断，请重新创建 Work"; }
    for (const message of card.messages || []) {
      delete message.queued;
      if (message.summaryStatus === "pending") message.summaryStatus = "failed";
      if (!message.pending) continue;
      delete message.pending;
      message.error = "上次生成未完成，可重试";
    }
  }
  function migrateProject(p) {
    for (const c of p.board.cards) {
      if (c.type === "agent" || c.agent) {
        if (c.type === "agent") c.type = "chat";
        c.kicker = "对话";
      }
      delete c.agent;
      if (c.marked && !c.reaction) c.reaction = "thinking-face";
      delete c.marked;
      for (const m of c.messages || []) {
        if (m.bookmarked && !m.reaction) m.reaction = "thinking-face";
        for (const key of ["bookmarked", "agent", "agentName", "agentIcon"]) delete m[key];
        if (m.summaryStatus === "pending") m.summaryStatus = "failed";
      }
    }
  }
  function applyData(data) {
    state.workRecent=data.workRecent||{};
    state.storageEpoch=data.storageEpoch||null;
    if (Array.isArray(data.projects)) state.projects = data.projects;
    if (data.activeProjectId && state.projects.some((p) => p.id === data.activeProjectId)) {
      state.activeProjectId = data.activeProjectId;
    }
    if (data.modelId) state.modelId = data.modelId;
    if (data.aiSelection) state.aiSelection = data.aiSelection;
    if (typeof data.sidebarCollapsed === "boolean") state.sidebarCollapsed = data.sidebarCollapsed;
    if (data.usage) state.usage = data.usage;
    if (Array.isArray(data.notifications)) state.notifications = data.notifications;
    if (data.lastWebQuery) state.lastWebQuery = data.lastWebQuery;
  }

  function removeDemoProjects() {
    const demos = {p1:'地图类调研',p2:'AI 唠嗑平台',p3:'旅行灵感库'};
    const removed = state.projects.filter(p => demos[p.id] === p.name);
    if (!removed.length) return false;
    try {
      const key = 'eggist.local.backup.before-iteration3-project-cleanup';
      const backup = JSON.parse(localStorage.getItem(key) || '{"snapshots":[]}');
      const snapshot = JSON.stringify(removed);
      if (!backup.snapshots.some(item => JSON.stringify(item) === snapshot)) backup.snapshots.push(removed);
      localStorage.setItem(key, JSON.stringify(backup));
    } catch (error) {
      console.warn('[Eggist] 示例项目备份失败，已保留项目', error);
      return false;
    }
    state.projects = state.projects.filter(p => !removed.includes(p));
    if (!state.projects.length) state.projects.push({id:'project-default',name:'我的项目',desc:'',icon:'i-folder',
      board:{view:null,cards:[],links:[]},chats:[],results:[]});
    if (!state.projects.some(p => p.id === state.activeProjectId)) state.activeProjectId = state.projects[0].id;
    return true;
  }

  function normalizeProjects() {
    const cleaned = removeDemoProjects();
    if (!state.projects.some(p => p.id === state.activeProjectId)) state.activeProjectId = state.projects[0]?.id || null;
    state.projects.forEach(migrateProject);
    state.projects.forEach(ensureMessageIds);
    state.projects.forEach(p => p.board.cards.forEach(c => WhiteboardObjects.normalize(c)));
    state.projects.forEach(p => {
      const final=p.board.finalTurn,card=p.board.cards.find(c=>c.id===final?.cardId);
      if (card) {
        card.finalTurn=final;
        if (!card.composerDraft && !final.messageId) card.composerDraft={text:final.text||'',attachments:[]};
      }
    });
    if (cleaned) save();
  }

  function load() {
    try {
      const raw = localStorage.getItem(KEY);
      if (!raw) return;
      const data = JSON.parse(raw);
      if (!data) return;
      if (data.dataVersion !== 2) {
        originalData = raw;
        try {
          const previous = localStorage.getItem(BACKUP_KEY);
          if (!previous) localStorage.setItem(BACKUP_KEY, raw);
          else if (previous !== raw) {
            // A rollback/import can introduce another legacy configuration. Keep
            // every distinct original, including the earlier protected backup.
            const parsed = JSON.parse(previous);
            const backups = parsed?.format === "eggist-migration-backups" && Array.isArray(parsed.backups)
              ? parsed.backups : [previous];
            if (!backups.includes(raw)) localStorage.setItem(BACKUP_KEY, JSON.stringify({ format: "eggist-migration-backups", backups: [...backups, raw] }));
          }
        } catch (error) {
          migrationBlocked = true;
          console.warn("[Eggist] 旧数据备份失败，已暂停覆盖存档", error);
        }
      }
      applyData(data);
    } catch (e) {
      console.warn("[Eggist] 本地数据读取失败，使用初始数据", e);
    }
  }
  function makePayload(projects = state.projects) {
    return {
      dataVersion: 2,
      storageEpoch:state.storageEpoch,
      projects,
      activeProjectId: state.activeProjectId,
      modelId: state.modelId,
      aiSelection: state.aiSelection,
      workRecent:state.workRecent,
      sidebarCollapsed: state.sidebarCollapsed,
      usage: state.usage,
      notifications: state.notifications,
      lastWebQuery: state.lastWebQuery,
      savedAt: new Date().toISOString()
    };
  }

  function save(projects = state.projects) {
    try {
      if (migrationBlocked) throw new Error("请先导出旧数据备份并释放存储空间，再重新打开页面");
      const payload = makePayload(projects);
      localStorage.setItem(KEY, JSON.stringify(payload));
      pushToDisk(payload);
      if (typeof window !== "undefined" && typeof window.__onSaved === "function") window.__onSaved();
      return true;
    } catch (e) {
      pushToDisk(makePayload(projects));
      console.warn("[Eggist] 本地保存失败", e);
      if (typeof window !== "undefined" && typeof window.__onSaveFailed === "function") window.__onSaveFailed();
      return false;
    }
  }
  function scheduleSave(onSaving) {
    if (onSaving) onSaving();
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      save();
    }, 320);
  }
  function storageUrl(name) {
    const base = typeof location !== "undefined" && location.protocol === "file:"
      ? "http://localhost:41783" : "";
    return base + "/storage/" + name;
  }
  let diskTimer = null;
  function pushToDisk(payload = makePayload()) {
    clearTimeout(diskTimer);
    diskTimer = setTimeout(() => {
      try {
        fetch(storageUrl("state"), {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ data: payload })
        }).then(response=>{if(response.ok&&typeof window!=="undefined")window.dispatchEvent(new Event("eggist-disk-saved"));}).catch(() => {});
      } catch (error) { /* 代理未启动时退回 localStorage */ }
    }, 500);
  }
  async function hydrateFromDisk() {
    let disk = null;
    try {
      const response = await fetch(storageUrl("state"), { cache: "no-store" });
      if (!response.ok) return false;
      disk = (await response.json())?.data;
    } catch (error) {
      return false;
    }
    if (!disk || !Array.isArray(disk.projects)) {
      // 本地文件还没有存档：把当前 localStorage 数据写过去。
      pushToDisk(makePayload());
      return false;
    }
    let localSavedAt = 0;
    try {
      localSavedAt = Date.parse(JSON.parse(localStorage.getItem(KEY) || "{}").savedAt || 0) || 0;
    } catch (error) { localSavedAt = 0; }
    const diskSavedAt = Date.parse(disk.savedAt || 0) || 0;
    if (localSavedAt && diskSavedAt && diskSavedAt < localSavedAt && (!disk.storageEpoch || disk.storageEpoch===state.storageEpoch)) {
      pushToDisk(makePayload());
      return false;
    }
    applyData(disk);
    normalizeProjects();
    try { localStorage.setItem(KEY, JSON.stringify(makePayload())); } catch (error) { /* 空间不足时仍可用文件存储 */ }
    return true;
  }
  function loadDraft() {
    try {
      const draft = JSON.parse(localStorage.getItem(DRAFT_KEY));
      if (!draft) return;
      if (typeof draft.text === "string") state.draft = draft.text;
      if (Array.isArray(draft.attachments)) {
        state.attachments = draft.attachments.filter(file =>
          typeof file?.name === "string" && Number.isFinite(file.size) && file.size >= 0 && (typeof file.text === "string" || (file.type === "image" && /^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(file.dataUrl || ""))));
      }
    } catch (e) {
      console.warn("[Eggist] 草稿读取失败", e);
    }
  }
  function saveDraft(bind = true) {
    state.composerDraftRevision=(state.composerDraftRevision||0)+1;
    const card=bind && state.aiSelection?.kind!=="work" && project()?.board.cards.find(c=>c.id===state.inputCardId);
    if (card) {
      card.composerDraft={text:state.draft,attachments:JSON.parse(JSON.stringify(state.attachments)),version:(card.composerDraft?.version||0)+1};
      scheduleSave();
    }
    try {
      if (state.draft || state.attachments.length) {
        localStorage.setItem(DRAFT_KEY, JSON.stringify({ text: state.draft, attachments: state.attachments }));
      } else {
        localStorage.removeItem(DRAFT_KEY);
      }
    } catch (e) {
      console.warn("[Eggist] 草稿保存失败", e);
    }
  }
  async function flush() {
    clearTimeout(saveTimer);clearTimeout(diskTimer);
    const payload=makePayload();try{localStorage.setItem(KEY,JSON.stringify(payload));}catch{}
    const response=await fetch(storageUrl("state"),{method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify({data:payload})});
    if(!response.ok)throw Error("无法保存当前存档，尚未替换任何数据");
    return payload;
  }
  function prepareSnapshot(payload){
    const copy=JSON.parse(JSON.stringify(payload));
    if(!Array.isArray(copy.projects))throw Error("项目数据格式无效");
    for(const p of copy.projects){migrateProject(p);ensureMessageIds(p);for(const c of p.board.cards)WhiteboardObjects.normalize(c);}
    return copy;
  }
  function replaceSnapshot(payload) {
    clearTimeout(saveTimer);clearTimeout(diskTimer);
    const clone=prepareSnapshot(payload);
    try{localStorage.setItem(KEY,JSON.stringify(clone));localStorage.removeItem(DRAFT_KEY);}catch{}
    migrationBlocked=false;originalData=null;applyData(clone);
    state.selectedCardIds=[];state.selectedMessageRefs=[];state.activeChatCardId=null;
    state.inputMode="new";state.inputCardId=null;state.draft="";state.attachments=[];state.generating=false;
    normalizeProjects();clearHistory();
  }
  function reset() {
    if (typeof window !== "undefined" && typeof window.dispatchEvent === "function" && typeof Event === "function") window.dispatchEvent(new Event("eggist-reset"));
    try {
      localStorage.removeItem(KEY);
      localStorage.removeItem(DRAFT_KEY);
      localStorage.removeItem(BACKUP_KEY);
    } catch (e) { /* ignore */ }
    location.reload();
  }

  /* ---------- 撤销 / 重做 ---------- */
  function snapshotBoard(p) {
    return JSON.stringify({ cards: p.board.cards, links: p.board.links, chats: p.chats || [],
      finalTurn:p.board.finalTurn || null, composer:{draft:state.draft,attachments:state.attachments,
        inputCardId:state.inputCardId,inputMode:state.inputMode} });
  }
  let lastHistoryGroup = null;
  let lastHistoryTime = 0;
  function pushHistory(group = null) {
    const p = project();
    if (!p || !p.board) return;
    const time = Date.now();
    const merge = group && group === lastHistoryGroup && time - lastHistoryTime < 700 && !history.redo.length;
    lastHistoryGroup = group;
    lastHistoryTime = time;
    if (merge) return;
    const snap = snapshotBoard(p);
    if (history.undo[history.undo.length - 1] === snap) return;
    history.undo.push(snap);
    if (history.undo.length > MAX_HISTORY) history.undo.shift();
    history.redo.length = 0;
  }
  function applySnapshot(snap) {
    const p = project();
    if (!p) return false;
    try {
      const data = JSON.parse(snap);
      const liveCards = new Map(p.board.cards.map(c => [c.id, c]));
      const liveChats = p.chats || [];
      p.board.cards = (data.cards || []).map(snapshot => {
        const current = liveCards.get(snapshot.id);
        if (!current) {
          recoverInterruptedReplies(snapshot);
          return snapshot;
        }
        const oldMessages = new Map((snapshot.messages || []).map(m => [m.id, m]));
        if(current.workVersion){snapshot.work=current.work;snapshot.workVersion=current.workVersion;snapshot.title=current.title;}
        if (current.aiBinding) {
          for (const key of ["aiBinding", "aiTiming", "aiStatus", "aiItem", "aiEffort", "aiApprovals", "aiSyncError", "model", "title", "desc", "type"]) {
            if (Object.hasOwn(current, key)) snapshot[key] = current[key];
          }
        }
        const messages = current.messages || [];
        for (const message of messages) {
          const old = oldMessages.get(message.id);
          if (!old) continue;
          if(message.summaryManual||old.summaryManual){
            for(const key of ["summary","summaryManual","summaryStatus","summaryOrigin","summaryModel","summarySourceVersion"]){
              if(Object.hasOwn(old,key))message[key]=old[key];else delete message[key];
            }
          }
          for (const key of ["boardX", "boardY", "boardPosition", "reaction"]) {
            if (Object.hasOwn(old, key)) message[key] = old[key];
            else delete message[key];
          }
        }
        if (messages.length) {
          for (const key of ["title", "desc", "kicker", "model", "tokens", "chatThread", "thinking"]) {
            if (Object.hasOwn(current, key)) snapshot[key] = current[key];
          }
          if (current.meta?.rounds != null) snapshot.meta = { ...snapshot.meta, rounds: current.meta.rounds };
        }
        if (current.workTaskId && current.workTaskId === snapshot.workTaskId) {
          for (const key of ["workTaskId", "workStatus", "title", "desc", "result", "tokens", "model"]) {
            if (Object.hasOwn(current, key)) snapshot[key] = current[key];
          }
        }
        for (const key of Object.keys(current)) {
          if (key !== "messages" && !Object.hasOwn(snapshot, key)) delete current[key];
        }
        return Object.assign(current, snapshot, { messages });
      });
      p.board.links = data.links || [];
      p.board.finalTurn = data.finalTurn || null;
      if (data.composer) {
        state.draft = data.composer.draft || '';
        state.attachments = data.composer.attachments || [];
        state.inputCardId = p.board.cards.some(c => c.id === data.composer.inputCardId) ? data.composer.inputCardId : null;
        state.inputMode = state.inputCardId ? data.composer.inputMode : 'new';
      }
      const ids = new Set(p.board.cards.map(c => c.id));
      const history = new Map([...liveChats, ...(data.chats || [])].reverse()
        .filter(h => !h.cardId || ids.has(h.cardId)).map(h => [h.id, h]));
      const order = new Set([...liveChats, ...(data.chats || [])].map(h => h.id));
      p.chats = [...order].map(id => history.get(id)).filter(Boolean);
      ensureMessageIds(p);
      state.selectedCardIds = state.selectedCardIds.filter((id) => p.board.cards.some((c) => c.id === id));
      return true;
    } catch (e) {
      return false;
    }
  }
  function undo() {
    lastHistoryGroup = null;
    if (!history.undo.length) return false;
    const p = project();
    const current = snapshotBoard(p);
    const snap = history.undo.pop();
    history.redo.push(current);
    return applySnapshot(snap);
  }
  function redo() {
    lastHistoryGroup = null;
    if (!history.redo.length) return false;
    const p = project();
    const current = snapshotBoard(p);
    const snap = history.redo.pop();
    history.undo.push(current);
    return applySnapshot(snap);
  }
  function clearHistory() { lastHistoryGroup = null; history.undo.length = 0; history.redo.length = 0; }

  // Reconcile successful board transactions in place so live streamed replies
  // retain their card/message identities. Failed writes never touch live data.
  function reconcile(current, next) {
    if (Array.isArray(next)) {
      const list = Array.isArray(current) ? current : [];
      const byId = new Map(list.filter(v => v && typeof v === "object" && v.id).map(v => [v.id, v]));
      const values = next.map((value, index) => reconcile(value?.id ? byId.get(value.id) : list[index], value));
      list.splice(0, list.length, ...values);
      return list;
    }
    if (next && typeof next === "object") {
      const obj = current && typeof current === "object" && !Array.isArray(current) ? current : {};
      for (const key of Object.keys(obj)) if (!Object.hasOwn(next, key)) delete obj[key];
      for (const key of Object.keys(next)) {
        if (["__proto__", "constructor", "prototype"].includes(key)) continue;
        obj[key] = reconcile(obj[key], next[key]);
      }
      return obj;
    }
    return next;
  }
  function commitBoard(change, projectId = state.activeProjectId) {
    const p = state.projects.find(p => p.id === projectId);
    if (!p) return false;
    lastHistoryGroup = null;
    clearTimeout(saveTimer);
    const before = snapshotBoard(p);
    const draft = JSON.parse(JSON.stringify(p));
    change(draft);
    draft.updated = "刚刚";
    if (!save(state.projects.map(project => project === p ? draft : project))) return false;
    reconcile(p.board, draft.board);
    p.chats = reconcile(p.chats, draft.chats);
    p.updated = draft.updated;
    if (p === project()) {
      if (history.undo.at(-1) !== before) history.undo.push(before);
      if (history.undo.length > MAX_HISTORY) history.undo.shift();
      history.redo.length = 0;
    }
    return true;
  }

  load();
  loadDraft();
  normalizeProjects();

  return {
    state, DB, KEY,
    project, card, model, selectedCards, result,
    migrationBlocked: () => migrationBlocked,
    originalData: () => originalData || localStorage.getItem(BACKUP_KEY),
    snapshotProjects, recoverInterruptedReplies, save, scheduleSave, saveDraft, reset,
    hydrateFromDisk,flush,replaceSnapshot,prepareSnapshot,
    pushHistory, undo, redo, clearHistory, commitBoard
  };
})();
