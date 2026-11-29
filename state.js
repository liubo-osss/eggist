/* =========================================================
   state.js · 轻量状态层 + 本地持久化
   负责：项目数据、当前视图、选择、撤销栈
   ========================================================= */
const Store = (() => {
  const KEY = "eggist.local.v1";
  const DRAFT_KEY = "eggist.composer-draft.v1";

  const state = {
    projects: DB.projects,
    activeProjectId: "p1",
    view: "workspace",           // workspace | home | results | history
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
    agentId: "explorer",
    agentOverrides: [],
    inputMode: "new",            // new | continue | branch
    inputCardId: null,
    draft: "",
    selectedMessageId: null,
    attachments: [],
    generating: false,
    rightPanel: null,            // null | web | notify | search
    resultFilter: "全部",
    searchQuery: "",
    lastWebQuery: "福建土楼 土地制度 宗族",
    notifications: JSON.parse(JSON.stringify(DB.notifications)),
    usage: JSON.parse(JSON.stringify(DB.usage)),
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
  function agent(id) {
    const key = id || state.agentId;
    return state.agentOverrides.find(a => a.id === key) || DB.agents.find(a => a.id === key) || DB.agents[0];
  }
  function agents() {
    const defaults = new Set(DB.agents.map(a => a.id));
    return [...DB.agents.map(a => agent(a.id)), ...state.agentOverrides.filter(a => !defaults.has(a.id))];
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
        if (message.role === "ai" && !message.agent && c.agent) message.agent = c.agent;
      });
    }
  }
  function recoverInterruptedReplies(card) {
    card.thinking = false;
    for (const message of card.messages || []) {
      if (!message.pending) continue;
      delete message.pending;
      message.error = "上次生成未完成，可重试";
    }
  }
  function load() {
    try {
      const raw = localStorage.getItem(KEY);
      if (!raw) return;
      const data = JSON.parse(raw);
      if (!data) return;
      if (Array.isArray(data.projects) && data.projects.length) state.projects = data.projects;
      if (data.activeProjectId && state.projects.some((p) => p.id === data.activeProjectId)) {
        state.activeProjectId = data.activeProjectId;
      }
      if (data.modelId) state.modelId = data.modelId;
      if (data.agentId) state.agentId = data.agentId;
      if (Array.isArray(data.agentOverrides)) state.agentOverrides = data.agentOverrides.filter(a =>
        typeof a?.id === "string" && typeof a.name === "string" && typeof a.systemPrompt === "string");
      if (typeof data.sidebarCollapsed === "boolean") state.sidebarCollapsed = data.sidebarCollapsed;
      if (data.usage) state.usage = data.usage;
      if (Array.isArray(data.notifications)) state.notifications = data.notifications;
      if (data.lastWebQuery) state.lastWebQuery = data.lastWebQuery;
    } catch (e) {
      console.warn("[Eggist] 本地数据读取失败，使用初始数据", e);
    }
  }
  function save(projects = state.projects) {
    try {
      const payload = {
        projects,
        activeProjectId: state.activeProjectId,
        modelId: state.modelId,
        agentId: state.agentId,
        agentOverrides: state.agentOverrides,
        sidebarCollapsed: state.sidebarCollapsed,
        usage: state.usage,
        notifications: state.notifications,
        lastWebQuery: state.lastWebQuery,
        savedAt: new Date().toISOString()
      };
      localStorage.setItem(KEY, JSON.stringify(payload));
      if (typeof window !== "undefined" && typeof window.__onSaved === "function") window.__onSaved();
      return true;
    } catch (e) {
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
  function loadDraft() {
    try {
      const draft = JSON.parse(localStorage.getItem(DRAFT_KEY));
      if (!draft) return;
      if (typeof draft.text === "string") state.draft = draft.text;
      if (Array.isArray(draft.attachments)) {
        state.attachments = draft.attachments.filter(file =>
          typeof file?.name === "string" && Number.isFinite(file.size) && file.size >= 0 && typeof file.text === "string");
      }
    } catch (e) {
      console.warn("[Eggist] 草稿读取失败", e);
    }
  }
  function saveDraft() {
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
  function reset() {
    try {
      localStorage.removeItem(KEY);
      localStorage.removeItem(DRAFT_KEY);
    } catch (e) { /* ignore */ }
    location.reload();
  }

  /* ---------- 撤销 / 重做（仅白板） ---------- */
  function snapshotBoard(p) {
    return JSON.stringify({ cards: p.board.cards, links: p.board.links, chats: p.chats || [] });
  }
  function pushHistory() {
    const p = project();
    if (!p || !p.board) return;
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
        const messages = current.messages || [];
        for (const message of messages) {
          const old = oldMessages.get(message.id);
          if (!old) continue;
          for (const key of ["boardX", "boardY", "bookmarked"]) {
            if (Object.hasOwn(old, key)) message[key] = old[key];
            else delete message[key];
          }
        }
        if (messages.length) {
          for (const key of ["title", "desc", "agent", "kicker", "model", "tokens", "chatThread", "thinking"]) {
            if (Object.hasOwn(current, key)) snapshot[key] = current[key];
          }
          if (current.meta?.rounds != null) snapshot.meta = { ...snapshot.meta, rounds: current.meta.rounds };
        }
        for (const key of Object.keys(current)) {
          if (key !== "messages" && !Object.hasOwn(snapshot, key)) delete current[key];
        }
        return Object.assign(current, snapshot, { messages });
      });
      p.board.links = data.links || [];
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
    if (!history.undo.length) return false;
    const p = project();
    const current = snapshotBoard(p);
    const snap = history.undo.pop();
    history.redo.push(current);
    return applySnapshot(snap);
  }
  function redo() {
    if (!history.redo.length) return false;
    const p = project();
    const current = snapshotBoard(p);
    const snap = history.redo.pop();
    history.undo.push(current);
    return applySnapshot(snap);
  }
  function clearHistory() { history.undo.length = 0; history.redo.length = 0; }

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
  state.projects.forEach(ensureMessageIds);
  state.projects.forEach(p => p.board.cards.forEach(c => WhiteboardObjects.normalize(c)));

  return {
    state, DB, KEY,
    project, card, model, agent, agents, selectedCards, result,
    snapshotProjects, recoverInterruptedReplies, save, scheduleSave, saveDraft, reset,
    pushHistory, undo, redo, clearHistory, commitBoard
  };
})();
