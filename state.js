/* =========================================================
   state.js · 轻量状态层 + 本地持久化
   负责：项目数据、当前视图、选择、撤销栈
   ========================================================= */
const Store = (() => {
  const KEY = "eggist.local.v1";

  const state = {
    projects: DB.projects,
    activeProjectId: "p1",
    view: "workspace",           // workspace | home | results | history
    mode: "chat",                 // board | chat
    sidebarCollapsed: false,
    sidebarOpen: false,
    activeChatCardId: null,
    selectedCardIds: [],
    activeResultId: null,
    tool: "select",
    modelId: "deepseek-v4-flash",
    agentId: "explorer",
    newChatMode: false,
    inputMode: "new",            // new | continue | branch
    attachments: [],
    generating: false,
    cancelGeneration: false,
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
    return DB.models.find((m) => m.id === (id || state.modelId)) || DB.models[0];
  }
  function agent(id) {
    return DB.agents.find((a) => a.id === (id || state.agentId)) || DB.agents[0];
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
      if (typeof data.sidebarCollapsed === "boolean") state.sidebarCollapsed = data.sidebarCollapsed;
      if (data.usage) state.usage = data.usage;
      if (Array.isArray(data.notifications)) state.notifications = data.notifications;
      if (data.lastWebQuery) state.lastWebQuery = data.lastWebQuery;
    } catch (e) {
      console.warn("[Eggist] 本地数据读取失败，使用初始数据", e);
    }
  }
  function save() {
    try {
      const payload = {
        projects: state.projects,
        activeProjectId: state.activeProjectId,
        modelId: state.modelId,
        agentId: state.agentId,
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
      return false;
    }
  }
  function scheduleSave(onSaving) {
    if (onSaving) onSaving();
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      save();
      if (typeof window.__onSaved === "function") window.__onSaved();
    }, 320);
  }
  function reset() {
    try { localStorage.removeItem(KEY); } catch (e) { /* ignore */ }
    location.reload();
  }

  /* ---------- 撤销 / 重做（仅白板） ---------- */
  function pushHistory() {
    const p = project();
    if (!p || !p.board) return;
    const snap = JSON.stringify({ cards: p.board.cards, links: p.board.links });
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
      p.board.cards = data.cards || [];
      p.board.links = data.links || [];
      state.selectedCardIds = state.selectedCardIds.filter((id) => p.board.cards.some((c) => c.id === id));
      return true;
    } catch (e) {
      return false;
    }
  }
  function undo() {
    if (!history.undo.length) return false;
    const p = project();
    const current = JSON.stringify({ cards: p.board.cards, links: p.board.links });
    const snap = history.undo.pop();
    history.redo.push(current);
    return applySnapshot(snap);
  }
  function redo() {
    if (!history.redo.length) return false;
    const p = project();
    const current = JSON.stringify({ cards: p.board.cards, links: p.board.links });
    const snap = history.redo.pop();
    history.undo.push(current);
    return applySnapshot(snap);
  }
  function clearHistory() { history.undo.length = 0; history.redo.length = 0; }

  load();

  return {
    state, DB, KEY,
    project, card, model, agent, selectedCards, result,
    snapshotProjects, save, scheduleSave, reset,
    pushHistory, undo, redo, clearHistory
  };
})();
