/* =========================================================
   app.js · 渲染与交互
   ========================================================= */
const S = Store.state;

/* ---------------- 基础工具 ---------------- */
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
const icon = (name, cls = "") => '<svg' + (cls ? ' class="' + cls + '"' : '') + '><use href="#' + name + '"></use></svg>';

function esc(s) {
  return String(s == null ? "" : s)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
function nowTime() {
  const d = new Date();
  return String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0");
}
function fmtTokens(n) {
  if (n >= 1000000) return (n / 1000000).toFixed(1) + "M";
  if (n >= 1000) return (n / 1000).toFixed(1) + "K";
  return String(n);
}
function stripMd(s) {
  return String(s || "").replace(/[#>*`\-]/g, "").replace(/\n+/g, " ").trim();
}
function uid(prefix) {
  return prefix + "_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
}

/* 轻量 Markdown → HTML */
function mdToHtml(md) {
  const inline = (s) => esc(s)
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/`([^`]+)`/g, "<code>$1</code>");
  const lines = String(md || "").split(/\n/);
  let html = "";
  let listType = null;
  const closeList = () => {
    if (listType) { html += "</" + listType + ">"; listType = null; }
  };
  lines.forEach((raw) => {
    const line = raw.trim();
    if (!line) { closeList(); return; }
    if (/^###\s+/.test(line)) { closeList(); html += "<h3>" + inline(line.replace(/^###\s+/, "")) + "</h3>"; return; }
    if (/^##\s+/.test(line)) { closeList(); html += "<h2>" + inline(line.replace(/^##\s+/, "")) + "</h2>"; return; }
    if (/^#\s+/.test(line)) { closeList(); html += "<h1>" + inline(line.replace(/^#\s+/, "")) + "</h1>"; return; }
    if (/^>\s?/.test(line)) { closeList(); html += "<blockquote>" + inline(line.replace(/^>\s?/, "")) + "</blockquote>"; return; }
    if (/^[-*]\s+/.test(line)) {
      if (listType !== "ul") { closeList(); html += "<ul>"; listType = "ul"; }
      html += "<li>" + inline(line.replace(/^[-*]\s+/, "")) + "</li>"; return;
    }
    if (/^\d+\.\s+/.test(line)) {
      if (listType !== "ol") { closeList(); html += "<ol>"; listType = "ol"; }
      html += "<li>" + inline(line.replace(/^\d+\.\s+/, "")) + "</li>"; return;
    }
    closeList();
    html += "<p>" + inline(line) + "</p>";
  });
  closeList();
  return html;
}

/* ---------------- 浮层工具 ---------------- */
let toastTimer = null;
function toast(msg, ico = "i-check") {
  const root = $("#toast-root");
  const el = document.createElement("div");
  el.className = "toast";
  el.innerHTML = icon(ico) + "<span>" + esc(msg) + "</span>";
  root.appendChild(el);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.classList.add("out");
    setTimeout(() => el.remove(), 230);
  }, 2400);
}

function openModal(html, cls = "") {
  const root = $("#modal-root");
  root.innerHTML = '<div class="modal ' + cls + '">' + html + "</div>";
  root.classList.add("open");
  root.setAttribute("aria-hidden", "false");
  // 点击遮罩关闭
  root.onclick = (e) => { if (e.target === root) closeModal(); };
}
function closeModal() {
  const root = $("#modal-root");
  root.classList.remove("open");
  root.setAttribute("aria-hidden", "true");
  root.innerHTML = "";
  root.onclick = null;
}
function modalShell(title, desc, body, foot, cls = "") {
  return (
    '<div class="modal-head"><div><h2>' + title + "</h2>" +
    (desc ? "<p>" + desc + "</p>" : "") +
    '</div><button class="modal-close" data-action="close-modal" title="关闭">' + icon("i-x") + "</button></div>" +
    '<div class="modal-body">' + body + "</div>" +
    (foot ? '<div class="modal-foot">' + foot + "</div>" : "")
  );
}

let popoverAnchor = null;
function showPopover(anchor, html, width = 240) {
  const root = $("#popover-root");
  root.innerHTML = '<div class="popover" style="min-width:' + width + 'px">' + html + "</div>";
  root.classList.add("open");
  root.setAttribute("aria-hidden", "false");
  const rect = anchor.getBoundingClientRect();
  const pop = $(".popover", root);
  const ph = pop.offsetHeight || 200;
  let left = Math.min(rect.left, window.innerWidth - width - 16);
  let top = rect.bottom + 6;
  if (top + ph > window.innerHeight - 12) top = Math.max(12, rect.top - ph - 6);
  root.style.left = Math.max(10, left) + "px";
  root.style.top = top + "px";
  popoverAnchor = anchor;
  setTimeout(() => document.addEventListener("pointerdown", onPopoverOutside, true), 0);
}
function closePopover() {
  const root = $("#popover-root");
  root.classList.remove("open");
  root.setAttribute("aria-hidden", "true");
  root.innerHTML = "";
  popoverAnchor = null;
  document.removeEventListener("pointerdown", onPopoverOutside, true);
}
function onPopoverOutside(e) {
  if (!e.target.closest("#popover-root") && !e.target.closest("[data-action='pick-model'],[data-action='pick-agent'],[data-action='card-menu'],[data-action='node-mode'],[data-action='toggle-more-tools']")) {
    closePopover();
  }
}

/* ---------------- 视图切换 ---------------- */
function viewLabel() {
  if (S.view === "home") return "首页";
  if (S.view === "results") return "成果库";
  if (S.view === "history") return "聊天记录";
  return S.mode === "board" ? "白板" : "对话";
}

function setView(view) {
  S.view = view;
  if (view !== "workspace") S.rightPanel = null;
  renderAll();
  if (view === "workspace" && S.mode === "board") requestAnimationFrame(ensureBoardView);
}
function setMode(mode) {
  if (S.mode === mode) return;
  S.mode = mode;
  if (mode === "board") S.activeChatCardId = null;
  renderAll();
  if (mode === "board") requestAnimationFrame(ensureBoardView);
}
function openSection(section) {
  S.view = "workspace";
  if (section === "results") { S.view = "results"; renderAll(); return; }
  S.mode = section === "chat" ? "chat" : "board";
  if (section === "chat" && !S.activeChatCardId) {
    const p = Store.project();
    const first = (p.chats || []).find((h) => h.cardId && Store.card(h.cardId));
    if (first) S.activeChatCardId = first.cardId;
  }
  renderAll();
  if (S.mode === "board") requestAnimationFrame(ensureBoardView);
}
function openProject(id, opts = {}) {
  if (id !== S.activeProjectId) {
    S.activeProjectId = id;
    S.selectedCardIds = [];
    S.activeChatCardId = null;
    S.inputMode = "new";
    S.newChatMode = false;
    S.draft = "";
    Store.clearHistory();
  }
  S.view = "workspace";
  if (!opts.keepMode) S.mode = opts.mode || "board";
  renderAll();
  if (S.mode === "board") requestAnimationFrame(ensureBoardView);
}

/* ---------------- 侧边栏 ---------------- */
let openProjects = { p1: true };
function renderSidebar() {
  $("#app").classList.toggle("sidebar-collapsed", !!S.sidebarCollapsed);
  $("#sidebar").classList.toggle("open", !!S.sidebarOpen);

  // 顶部导航
  $$(".side-nav .nav-item").forEach((el) => {
    el.classList.toggle("active", el.dataset.nav === "home" ? S.view === "home" : S.view === "workspace");
  });

  const active = Store.project();
  const list = $("#project-list");
  list.innerHTML = S.projects.map((p) => {
    const isActive = p.id === S.activeProjectId;
    const open = openProjects[p.id] || isActive;
    const cards = p.board.cards.length;
    const chats = (p.chats || []).length;
    const results = (p.results || []).length;
    return (
      '<div class="project-item ' + (isActive ? "active " : "") + (open ? "open" : "") + '" data-project="' + p.id + '">' +
        '<div class="project-row" data-project-row="' + p.id + '">' +
          '<span class="p-ico">' + icon(p.icon || "i-folder") + "</span>" +
          '<span class="p-name">' + esc(p.name) + "</span>" +
          '<button class="icon-btn tiny" data-action="toggle-project" data-id="' + p.id + '" title="展开">' + icon("i-chevron-right", "p-chev") + "</button>" +
        "</div>" +
        '<div class="project-children">' +
          '<button class="project-child ' + (isActive && S.view === "workspace" && S.mode === "board" ? "active" : "") + '" data-section="board">' + icon("i-grid") + "<span>白板</span><span class=\"child-count\">" + cards + "</span></button>" +
          '<button class="project-child ' + (isActive && S.view === "workspace" && S.mode === "chat" ? "active" : "") + '" data-section="chat">' + icon("i-message") + "<span>对话</span><span class=\"child-count\">" + chats + "</span></button>" +
          '<button class="project-child ' + (isActive && S.view === "results" ? "active" : "") + '" data-section="results">' + icon("i-folder") + "<span>成果库</span><span class=\"child-count\">" + results + "</span></button>" +
        "</div>" +
      "</div>"
    );
  }).join("");

  $("#foot-usage").textContent = "今日 " + S.usage.today.rounds + " 轮 · " + fmtTokens(S.usage.today.tokens) + " tokens";
  $("#nav-badge-chat").textContent = String(active ? (active.chats || []).length : 0);
  updateNotifyDot();
}

function toggleProject(id) {
  openProjects[id] = !openProjects[id];
  renderSidebar();
}

/* ---------------- 顶栏 ---------------- */
function renderTopbar() {
  const p = Store.project();
  const isWorkspace = S.view === "workspace";
  $("#mode-switch").style.display = isWorkspace ? "flex" : "none";
  $$("#mode-switch .mode-btn").forEach((b) => b.classList.toggle("active", b.dataset.mode === S.mode));

  const crumb = $("#crumb");
  if (S.view === "home") {
    crumb.innerHTML = '<span class="brand-cn" style="font-size:14px">Eggist</span><span class="crumb-sep">/</span><span class="crumb-sub">首页</span>';
  } else {
    crumb.innerHTML =
      '<b>' + esc(p ? p.name : "项目") + "</b>" +
      '<span class="crumb-sep">/</span>' +
      '<span class="crumb-sub">' + viewLabel() + "</span>";
  }
}

function updateNotifyDot() {
  const has = S.notifications.some((n) => n.unread);
  $(".notify-btn").classList.toggle("has-dot", has);
}

/* ---------------- 工作台渲染 ---------------- */
function renderWorkspace() {
  const boardPane = $("#board-pane");
  const chatPane = $("#chat-pane");
  $("#view-workspace").classList.toggle("active", S.view === "workspace");
  boardPane.style.display = S.mode === "board" ? "block" : "none";
  chatPane.style.display = S.mode === "chat" ? "block" : "none";
  document.body.dataset.mode = S.mode;
  if (S.mode === "board") renderBoard();
  else renderChat();
}

function renderAll() {
  document.body.dataset.view = S.view;
  renderSidebar();
  renderTopbar();
  $("#view-home").classList.toggle("active", S.view === "home");
  $("#view-results").classList.toggle("active", S.view === "results");
  $("#view-history").classList.toggle("active", S.view === "history");
  $("#view-workspace").classList.toggle("active", S.view === "workspace");
  renderWorkspace();
  renderDock();
  renderRightPanel();
  if (S.view === "home") renderHome();
  if (S.view === "results") renderResults();
  if (S.view === "history") renderHistory();
}

/* ---------------- 白板：卡片 ---------------- */
const TYPE_META = {
  chat: { icon: "i-message", label: "对话集" },
  passage: { icon: "i-message", label: "对话片段" },
  agent: { icon: "i-lightbulb", label: "项目开罐器" },
  user: { icon: "i-user", label: "用户" },
  result: { icon: "i-file", label: "成果" },
  folder: { icon: "i-folder", label: "成果文件夹" },
  note: { icon: "i-sticky", label: "便签" },
  text: { icon: "i-type", label: "文本" },
  frame: { icon: "i-frame", label: "画框" },
  shape: { icon: "i-square", label: "形状" }
};

function cardIcon(c) {
  if (c.type === "agent") {
    const a = Store.agent(c.agent);
    return a ? a.icon : "i-lightbulb";
  }
  return (TYPE_META[c.type] || TYPE_META.chat).icon;
}

function cardHTML(c, idx) {
  const typeMeta = TYPE_META[c.type] || TYPE_META.chat;
  const agent = c.type === "agent" ? Store.agent(c.agent) : null;
  const model = Store.model(c.model || S.modelId);
  const selected = S.selectedCardIds.includes(c.id);
  const kicker = c.kicker || (agent ? agent.name : typeMeta.label);
  const hasMsgs = (c.messages || []).length > 0;
  const expand = c.expand || 0;

  let headRight = "";
  if (hasMsgs) {
    headRight += '<button class="card-expand lv' + expand + '" data-action="cycle-expand" data-id="' + c.id + '" title="展开 / 收起对话">' + icon("i-plus") + "</button>";
  }
  headRight += '<button class="card-menu-btn" data-action="card-menu" data-id="' + c.id + '" title="更多">' + icon("i-more") + "</button>";

  let body = "";
  if (c.type === "result") {
    const r = c.result || {};
    body =
      '<div class="result-thumb">' +
        '<span class="rt-sun"></span><span class="rt-hill"></span><span class="rt-hill two"></span><span class="rt-line"></span>' +
        '<span class="rt-label">' + esc(r.type || "调研文档") + "</span>" +
      "</div>" +
      '<div class="card-body"><h3 class="card-title">' + esc(c.title) + '</h3><p class="card-desc">' + esc(c.desc || "") + "</p></div>" +
      '<div class="result-actions">' +
        '<button class="ra-main" data-action="open-result" data-id="' + (r.refId || "") + '">' + icon("i-arrow-up-right") + "打开成果</button>" +
        '<button class="ra-icon" data-action="export-md" data-id="' + (r.refId || "") + '" title="导出 Markdown">' + icon("i-download") + "</button>" +
        '<button class="ra-icon" data-action="share" data-id="' + (r.refId || "") + '" title="分享">' + icon("i-share") + "</button>" +
      "</div>";
  } else if (c.type === "folder") {
    const f = c.folder || { count: 0, items: [] };
    body =
      '<div class="folder-stack">' +
        '<div class="folder-sheet"></div>' +
        '<div class="folder-sheet"></div>' +
        '<div class="folder-sheet"><b>' + esc((f.items && f.items[0]) || c.title) + "</b><i>" + esc((f.items && f.items[1]) || "共 " + f.count + " 份成果") + "</i></div>" +
      "</div>" +
      '<div class="card-body"><h3 class="card-title">' + esc(c.title) + '</h3><p class="card-desc">' + esc(c.desc || "") + "</p>" +
        '<div class="folder-count">' + icon("i-folder") + "共 " + f.count + " 份成果</div></div>";
  } else {
    const tags = (c.tags || []).map((t) =>
      '<span class="tag ' + (t.tone || "") + '">' + esc(t.text) + "</span>"
    ).join("");
    body =
      '<div class="card-body">' +
        '<h3 class="card-title">' + esc(c.title || "") + "</h3>" +
        (c.desc ? '<p class="card-desc">' + esc(c.desc) + "</p>" : "") +
        (tags ? '<div class="card-tags">' + tags + "</div>" : "") +
      "</div>";
  }

  let expandHTML = "";
  if (hasMsgs && expand > 0) {
    const msgs = c.messages || [];
    const lastUser = [...msgs].reverse().find((m) => m.role === "user");
    const lastAI = [...msgs].reverse().find((m) => m.role === "ai");
    if (expand === 1) {
      const ex = c.excerpt || {};
      expandHTML =
        '<div class="card-expand-area">' +
          '<span class="expand-label">近期对话</span>' +
          '<div class="mini-turn">' +
            (lastUser ? '<div class="mini-bubble">' + esc(lastUser.text.slice(0, 80)) + "</div>" : "") +
            (lastAI ? '<div class="mini-bubble ai">' + esc(stripMd(lastAI.text).slice(0, 96)) + "</div>" : "") +
          "</div>" +
          (ex.branchTitles && ex.branchTitles.length ? '<div class="branch-row">' + ex.branchTitles.map((b) => '<span class="branch-chip">' + icon("i-branch") + esc(b) + "</span>").join("") + "</div>" : "") +
          (ex.marked ? '<div class="hidden-block">' + icon("i-bookmark") + "<span>标记：" + esc(ex.marked) + "</span></div>" : "") +
          (ex.hidden ? '<div class="hidden-block">' + icon("i-layers") + '<span>从「' + esc(ex.hidden.from) + "」到「" + esc(ex.hidden.to) + "」的讨论 · " + ex.hidden.count + " 轮</span></div>" : "") +
        "</div>";
    } else {
      expandHTML =
        '<div class="card-expand-area">' +
          '<span class="expand-label">完整对话树</span>' +
          '<div class="tree-list">' +
            msgs.map((m) =>
              '<div class="tree-item ' + (m.role === "ai" ? "" : "mark") + '"><span class="tree-dot"></span><span><b>' +
              (m.role === "user" ? "你" : "AI") + "：</b>" + esc(stripMd(m.text).slice(0, 60)) + "</span></div>"
            ).join("") +
          "</div>" +
          (c.excerpt && c.excerpt.hidden ? '<div class="hidden-block">' + icon("i-layers") + '<span>另有 ' + c.excerpt.hidden.count + " 轮较早对话已折叠</span></div>" : "") +
        "</div>";
    }
  }

  let metaHTML = '<div class="card-meta">';
  const r = c.meta || {};
  if (r.rounds) metaHTML += '<span class="m-item">' + icon("i-message") + "对话 " + r.rounds + "</span>";
  if (r.branches) metaHTML += '<span class="m-item">' + icon("i-branch") + "分支 " + r.branches + "</span>";
  if (c.tokens) metaHTML += '<span class="m-item" title="累计 token">' + icon("i-bolt") + c.tokens.toLocaleString() + " tok</span>";
  if (c.type === "result" && c.result) metaHTML += '<span class="m-item">' + icon("i-file") + (c.result.words || 0) + " 字</span>";
  if (c.type === "folder" && c.folder) metaHTML += '<span class="m-item">' + icon("i-folder") + c.folder.count + " 份</span>";
  if (c.type === "note") metaHTML += '<span class="m-item">' + icon("i-sticky") + "可拖动</span>";
  metaHTML += '<span class="m-right"><span class="model-chip"><span class="mdot" style="background:' + model.color + '"></span>' + esc(model.short) + "</span></span></div>";

  const knobs = (c.type === "text" || c.type === "frame" || c.type === "shape") ? "" :
    '<button class="branch-knob top" data-action="branch-card" data-id="' + c.id + '" title="从上方创建分支">' + icon("i-branch") + "</button>" +
    '<button class="branch-knob bottom" data-action="branch-card" data-id="' + c.id + '" title="从下方创建分支">' + icon("i-branch") + "</button>" +
    '<span class="port left" data-port="left" data-id="' + c.id + '"></span>' +
    '<span class="port right" data-port="right" data-id="' + c.id + '"></span>';

  return (
    '<div class="card type-' + c.type + (c.mini ? " mini" : "") + (selected ? " selected" : "") + (c.thinking ? " thinking" : "") + '" ' +
      'data-card-id="' + c.id + '" style="left:' + c.x + "px;top:" + c.y + "px;width:" + (c.w || 250) + "px;--i:" + idx + '">' +
      '<div class="card-head">' +
        '<span class="card-type-ico">' + icon(cardIcon(c)) + "</span>" +
        '<span class="card-kicker">' + esc(kicker) + "</span>" +
        '<span class="card-head-actions">' + headRight + "</span>" +
      "</div>" +
      body + expandHTML + metaHTML + knobs +
    "</div>"
  );
}

function renderBoard() {
  const p = Store.project();
  if (!p) return;
  const layer = $("#cards-layer");
  const cards = p.board.cards || [];

  // 画布提示
  let hint = $("#canvas-hint");
  if (!hint) {
    hint = document.createElement("div");
    hint.className = "canvas-hint";
    hint.id = "canvas-hint";
    $("#board-pane").appendChild(hint);
  }
  if (S.tool !== "select") {
    const tips = {
      chat: "点击画布任意位置，创建一张对话卡片",
      sticky: "点击画布，放下一张便签",
      text: "点击画布，开始写一段文本",
      frame: "点击画布，框住一组卡片",
      shape: "点击画布，放一个形状",
      arrow: "拖动任意卡片到另一张卡片，建立连线",
      hand: "拖动以平移画布 · 滚轮平移 · Ctrl+滚轮缩放"
    };
    hint.innerHTML = icon("i-pointer") + "<span>" + (tips[S.tool] || "") + "</span>";
    hint.classList.add("show");
  } else {
    hint.classList.remove("show");
  }

  layer.innerHTML = cards.map((c, i) => cardHTML(c, i)).join("");
  $("#board-count").textContent = cards.length + " 张卡片";
  $("#board-canvas").className = "board-canvas tool-" + S.tool;

  // 画布视图
  ensureBoardView(true);
  applyBoardTransform();
  requestAnimationFrame(() => { updateLinks(); updateMinimap(); });
  renderSelectionBar();
}

function ensureBoardView(silent) {
  const p = Store.project();
  if (!p) return;
  if (p.board.view && !silent) return;
  if (!p.board.view) {
    const cards = p.board.cards || [];
    if (!cards.length) {
      p.board.view = { x: 80, y: 120, scale: 1 };
    } else {
      const canvas = $("#board-canvas");
      const vw = canvas.clientWidth || window.innerWidth;
      const vh = canvas.clientHeight || window.innerHeight;
      const minX = Math.min(...cards.map((c) => c.x));
      const minY = Math.min(...cards.map((c) => c.y));
      const maxX = Math.max(...cards.map((c) => c.x + (c.w || 250)));
      const els = $$(".card");
      let maxH = 0;
      els.forEach((el) => { maxH = Math.max(maxH, el.offsetHeight || 160); });
      const maxY = Math.max(...cards.map((c) => c.y)) + (maxH || 200);
      const bw = maxX - minX;
      const bh = maxY - minY;
      const scale = Math.min(1, Math.max(0.45, Math.min((vw - 120) / bw, (vh - 190) / bh)));
      p.board.view = {
        scale: Math.round(scale * 100) / 100,
        x: Math.round(60 - minX * scale),
        y: Math.round(80 - minY * scale)
      };
    }
  }
}

function applyBoardTransform() {
  const p = Store.project();
  if (!p || !p.board.view) return;
  const v = p.board.view;
  $("#board-world").style.transform = "translate(" + v.x + "px," + v.y + "px) scale(" + v.scale + ")";
  const pct = Math.round(v.scale * 100);
  const zv = $(".zoom-value");
  if (zv) zv.textContent = pct + "%";
  updateMinimap();
}

function getCardEl(id) {
  return $('#cards-layer .card[data-card-id="' + id + '"]');
}
function cardHeight(c, el) {
  if (el) return el.offsetHeight || 150;
  return 150;
}

function updateLinks() {
  const p = Store.project();
  if (!p) return;
  const group = $("#links-group");
  let html = "";
  (p.board.links || []).forEach((l) => {
    const a = Store.card(l.from);
    const b = Store.card(l.to);
    if (!a || !b) return;
    const aEl = getCardEl(a.id);
    const bEl = getCardEl(b.id);
    const ah = cardHeight(a, aEl);
    const bh = cardHeight(b, bEl);
    const x1 = a.x + (a.w || 250);
    const y1 = a.y + ah / 2;
    const x2 = b.x;
    const y2 = b.y + bh / 2;
    const dx = Math.max(40, Math.abs(x2 - x1) / 2);
    const path = "M" + x1 + " " + y1 + " C" + (x1 + dx) + " " + y1 + ", " + (x2 - dx) + " " + y2 + ", " + x2 + " " + y2;
    html += '<path class="link-path" d="' + path + '" marker-end="url(#arrow-head)"></path>';
  });
  group.innerHTML = html;
}

function updateMinimap() {
  const p = Store.project();
  const dots = $("#minimap-dots");
  const viewEl = $("#minimap-view");
  if (!p || !dots) return;
  const cards = p.board.cards || [];
  if (!cards.length) { dots.innerHTML = ""; viewEl.style.display = "none"; return; }
  const els = $$(".card");
  let ch = 150;
  els.forEach((el) => { ch = Math.max(ch, el.offsetHeight || 0); });
  const minX = Math.min(...cards.map((c) => c.x)) - 20;
  const minY = Math.min(...cards.map((c) => c.y)) - 20;
  const maxX = Math.max(...cards.map((c) => c.x + (c.w || 250))) + 20;
  const maxY = Math.max(...cards.map((c) => c.y + ch)) + 20;
  const W = 150, H = 94, pad = 6;
  const sx = (W - pad * 2) / Math.max(1, maxX - minX);
  const sy = (H - pad * 2) / Math.max(1, maxY - minY);
  const s = Math.min(sx, sy);
  dots.innerHTML = cards.map((c) => {
    const x = pad + (c.x - minX) * s;
    const y = pad + (c.y - minY) * s;
    const w = Math.max(5, (c.w || 250) * s);
    return '<span class="minimap-dot ' + c.type + '" style="left:' + x + "px;top:" + y + "px;width:" + w + 'px"></span>';
  }).join("");

  const canvas = $("#board-canvas");
  const v = p.board.view || { x: 0, y: 0, scale: 1 };
  const wx = -v.x / v.scale;
  const wy = -v.y / v.scale;
  const ww = canvas.clientWidth / v.scale;
  const wh = canvas.clientHeight / v.scale;
  viewEl.style.display = "block";
  viewEl.style.left = (pad + (wx - minX) * s) + "px";
  viewEl.style.top = (pad + (wy - minY) * s) + "px";
  viewEl.style.width = Math.max(8, ww * s) + "px";
  viewEl.style.height = Math.max(6, wh * s) + "px";
}

/* ---------------- 选择状态 ---------------- */
function updateCardSelection() {
  paintSelection();
  renderDock();
}
function paintSelection() {
  $$("#cards-layer .card").forEach((el) => {
    el.classList.toggle("selected", S.selectedCardIds.includes(el.dataset.cardId));
  });
  renderSelectionBar();
}

function renderSelectionBar() {
  const bar = $("#selection-bar");
  if (!bar) return;
  const n = S.selectedCardIds.length;
  if (!n || S.view !== "workspace" || S.mode !== "board") {
    bar.classList.remove("show");
    return;
  }
  const cards = Store.selectedCards();
  const hasChat = cards.some((c) => (c.messages || []).length || c.type === "result" || c.type === "folder" || c.type === "note");
  bar.innerHTML =
    '<span class="sel-count">已选 ' + n + " 张</span>" +
    '<button class="sel-btn primary" data-action="generate">' + icon("i-sparkles") + "<span>生成成果</span></button>" +
    '<button class="sel-btn" data-action="compare">' + icon("i-layers") + "<span>对比分析</span></button>" +
    '<button class="sel-btn" data-action="chat-from-selection">' + icon("i-message") + "<span>新对话</span></button>" +
    '<button class="sel-btn" data-action="delete-selected">' + icon("i-trash") + "<span>删除</span></button>" +
    '<button class="sel-close" data-action="clear-selection" title="取消选择">' + icon("i-x") + "</button>";
  bar.classList.add("show");
}

/* ---------------- 底部输入区 ---------------- */
function renderDock() {
  const dockWrap = $("#dock-wrap");
  const emptySlot = $("#empty-composer");
  const dock = emptySlot || $("#dock");
  if (!dock) return;
  if (dockWrap) {
    const homeMode = !!emptySlot && S.view === "workspace" && S.mode === "chat";
    dockWrap.style.display = homeMode ? "none" : "";
  }
  if (emptySlot) { const tail = $("#dock"); if (tail) tail.innerHTML = ""; }
  const oldInput = $("#dock-input");
  const hadFocus = oldInput && document.activeElement === oldInput;
  const selStart = hadFocus ? oldInput.selectionStart : null;
  const selEnd = hadFocus ? oldInput.selectionEnd : null;

  const model = Store.model(S.modelId);
  const agent = Store.agent(S.agentId);
  const selected = Store.selectedCards();
  const chatCard = S.mode === "chat" && S.activeChatCardId ? Store.card(S.activeChatCardId) : null;
  const nodeCard = (S.inputMode === "continue" || S.inputMode === "branch")
    ? (selected.length ? selected[0] : null)
    : null;

  const modeLabel = S.inputMode === "new" ? "新对话"
    : S.inputMode === "branch" ? "分支自：" + (nodeCard ? nodeCard.title : "未选择")
    : "继续：" + (nodeCard ? nodeCard.title : (chatCard ? chatCard.title : "未选择"));

  const attachHTML = S.attachments.length
    ? '<div class="attach-row">' + S.attachments.map((a, i) =>
        '<span class="attach-chip">' + icon("i-file") + esc(a.name) +
        '<button data-action="remove-attach" data-idx="' + i + '" title="移除">' + icon("i-x") + "</button></span>"
      ).join("") + "</div>"
    : "";

  const contextHTML = (S.inputMode !== "continue" && selected.length)
    ? '<div class="context-strip"><span class="expand-label" style="font-size:9px">上下文</span>' +
      selected.slice(0, 4).map((c) => '<span class="context-chip">' + icon("i-message") + esc(c.title.slice(0, 14)) + "</span>").join("") +
      (selected.length > 4 ? '<span class="context-chip">+' + (selected.length - 4) + "</span>" : "") + "</div>"
    : "";

  dock.innerHTML =
    attachHTML + contextHTML +
    '<div class="dock-top">' +
      '<button class="dock-attach" data-action="attach" title="添加附件 / 图片">' + icon("i-plus") + "</button>" +
      '<textarea class="dock-input" id="dock-input" rows="1" placeholder="' +
        (S.mode === "chat" && S.activeChatCardId ? "继续追问，或换一个模型验证…" : "今天我们要调研些什么？") +
      '">' + esc(S.draft || "") + "</textarea>" +
    "</div>" +
    '<div class="dock-bottom">' +
      '<button class="newchat-toggle ' + (S.inputMode === "new" ? "on" : "") + '" data-action="toggle-newchat" title="新对话节点">' +
        icon("i-plus") + "NewChat</button>" +
      '<button class="node-chip ' + (nodeCard ? "" : "off") + '" data-action="node-mode" title="选择对话节点">' +
        icon("i-branch") + '<span class="nc-text">' + esc(modeLabel) + "</span>" + icon("i-chevron-down") + "</button>" +
      '<span class="spacer"></span>' +
      '<button class="model-btn" data-action="pick-model" title="切换模型">' +
        '<span class="m-dot" style="background:' + model.color + '"></span><span class="m-name">' + esc(model.short) + "</span>" + icon("i-chevron-down") + "</button>" +
      '<button class="model-btn" data-action="pick-agent" title="选择智能体">' + icon(agent.icon) + '<span class="m-name">' + esc(agent.name) + "</span></button>" +
      '<button class="send-btn ' + (S.generating ? "generating" : "") + '" data-action="send" title="' +
        (S.generating ? "停止生成" : "发送 (Enter)") + '">' + icon(S.generating ? "i-stop" : "i-arrow-up") + "</button>" +
    "</div>" +
    '<div class="dock-hint">' + icon("i-lock") + "本地保存 · " +
      (S.generating ? '<span class="caret" style="color:var(--accent-ink)">正在生成</span>' : "Enter 发送 · Shift+Enter 换行 · 数据不上传云端") +
    "</div>";

  const input = $("#dock-input");
  if (input) {
    input.style.height = "auto";
    input.style.height = Math.min(132, input.scrollHeight || 28) + "px";
    if (hadFocus) {
      input.focus();
      try { input.setSelectionRange(selStart, selEnd); } catch (e) { /* ignore */ }
    }
  }
}

/* ---------------- 对话视图 ---------------- */
function renderChat() {
  const scroll = $("#chat-scroll");
  if (!scroll) return;
  const p = Store.project();
  let card = S.activeChatCardId ? Store.card(S.activeChatCardId) : null;
  if (S.activeChatCardId && !card) S.activeChatCardId = null;

  if (!card) {
    scroll.innerHTML =
      '<div class="chat-thread"><div class="chat-empty">' +
        '<span class="spark">' + icon("i-sparkles") + "</span>" +
        "<h1>今天，想探索什么？</h1>" +
        "<p>一个问题，一个想法，都可以从这里开始。</p>" +
        '<div class="empty-composer" id="empty-composer"></div>' +
        '<div class="quick-grid">' +
          DB.quickPrompts.map((q) =>
            '<button class="quick-card" data-action="quick" data-text="' + esc(q.title) + '">' +
              '<span class="q-ico">' + icon(q.icon) + "</span><b>" + esc(q.title) + "</b><i>" + esc(q.sub) + "</i></button>"
          ).join("") +
        "</div>" +
      "</div></div>";
    return;
  }

  const model = Store.model(card.model || S.modelId);
  const agent = card.agent ? Store.agent(card.agent) : null;
  const msgs = card.messages || [];
  scroll.innerHTML =
    '<div class="chat-thread">' +
      '<div class="chat-context-bar">' +
        '<button class="cc-back" data-action="to-board">' + icon("i-arrow") + "返回白板</button>" +
        '<span class="cc-title">' + esc(card.title) + "</span>" +
        '<span class="msg-model">' + esc(model.short) + "</span>" +
        (agent ? '<span class="tag agent">' + icon(agent.icon) + esc(agent.name) + "</span>" : "") +
        '<span style="margin-left:auto;font-size:10px;color:var(--ink-4)">' + msgs.length + " 条消息</span>" +
      "</div>" +
      msgs.map((m, i) => messageHTML(m, i, msgs.length)).join("") +
      (S.generating && S.generatingCardId === card.id
        ? '<div class="msg ai"><span class="msg-avatar">' + icon("i-bot") + '</span><div class="msg-body"><div class="msg-meta"><b>' +
          esc(agent ? agent.name : "Eggist") + "</b> 正在思考</div><div class=\"typing\"><i></i><i></i><i></i><span class=\"typing-label\">检索 · 阅读 · 归纳</span></div></div></div>"
        : "") +
      (card.thinking && !S.generating ? "" : "") +
    "</div>";
  requestAnimationFrame(() => {
    scroll.scrollTop = scroll.scrollHeight;
  });
}

function messageHTML(m, i, total) {
  if (m.role === "user") {
    return '<div class="msg user"><div class="msg-body">' + esc(m.text) + "</div></div>";
  }
  const model = Store.model(m.model || S.modelId);
  const open = i === total - 1;
  const steps = (m.steps && m.steps.length)
    ? '<div class="steps ' + (open ? "" : "collapsed") + '" data-steps="1">' +
        '<div class="steps-head" data-action="toggle-steps">' +
          icon("i-layers") +
          '<span class="sh-title">工作剪影 · ' + m.steps.length + " 步</span>" +
          '<span class="sh-status">' + icon("i-check") + "已完成</span>" +
          icon("i-chevron-down") +
        "</div>" +
        '<div class="steps-body">' +
          m.steps.map((st) =>
            '<div class="step-row ' + (st.done ? "done" : "") + '"><span class="st-ico">' + icon(st.icon || "i-check") + "</span><span><b>" +
            esc(st.label) + "</b>" + (st.detail ? " · " + esc(st.detail) : "") + "</span></div>"
          ).join("") +
        "</div>" +
      "</div>"
    : "";
  const sources = (m.sources && m.sources.length)
    ? '<div class="source-row">' + m.sources.map((id) => {
        const s = DB.webSources.find((x) => x.id === id);
        if (!s) return "";
        return '<button class="source-chip" data-action="open-web-source" data-id="' + s.id + '">' +
          '<span class="fav" style="background:' + s.color + '">' + esc(s.fav) + "</span>" + esc(s.domain) +
          icon("i-arrow-up-right") + "</button>";
      }).join("") + "</div>"
    : "";
  return (
    '<div class="msg ai">' +
      '<span class="msg-avatar">' + icon("i-bot") + "</span>" +
      '<div class="msg-body">' +
        '<div class="msg-meta"><b>Eggist</b><span class="msg-model">' + esc(model.short) + "</span><span>" + esc(m.time || "") + "</span></div>" +
        steps +
        '<div class="msg-text">' + mdToHtml(m.text) + "</div>" +
        sources +
        (m.sticker ? '<div class="sticker">' + m.sticker + "</div>" : "") +
      "</div>" +
    "</div>"
  );
}

/* ---------------- 右侧面板 ---------------- */
function renderRightPanel() {
  const panel = $("#right-panel");
  const kind = S.rightPanel;
  panel.classList.toggle("open", !!kind);
  panel.setAttribute("aria-hidden", kind ? "false" : "true");
  if (!kind) return;

  if (kind === "web") {
    $("#right-head").innerHTML =
      '<span class="rh-title">' + icon("i-globe") + "联网搜索</span>" +
      '<span class="rh-sub" style="color:var(--ink-4)">SerpAPI</span>' +
      '<button class="icon-btn tiny" data-action="close-right" title="关闭">' + icon("i-x") + "</button>";
    let body = '<div class="web-search-row">' +
      icon("i-search") +
      '<input id="web-search-input" placeholder="输入关键词搜索…" value="' + esc(S.lastWebQuery || "") + '" />' +
      '<button class="btn sm primary" data-action="web-search-submit" style="padding:0 12px">' + icon("i-search") + "</button>" +
      "</div>";
    if (S.webLoading) {
      body += '<div class="web-loading"><span class="gl-ring"></span><span>正在搜索「' + esc(S.lastWebQuery || "") + "」…</span></div>";
    } else if (S.webError) {
      body += '<div class="web-empty"><span class="es-ico">' + icon("i-x") + "</span><b>搜索失败</b><p>" + esc(S.webError) + "</p></div>";
    } else if (S.webResults && S.webResults.length) {
      body += '<div class="web-query-label">关键词「' + esc(S.lastWebQuery || "") + "」 · " + S.webResults.length + " 条结果</div>" +
        S.webResults.map((s) =>
          '<div class="web-result" data-action="open-web-source" data-id="' + esc(s.id) + '">' +
            '<div class="wr-top"><span class="fav" style="background:var(--accent)">' + esc((s.domain || "?").charAt(0).toUpperCase()) + '</span><span class="wr-domain">' + esc(s.domain || "") + '</span><span class="wr-go">' + icon("i-arrow-up-right") + "</span></div>" +
            '<div class="wr-title">' + esc(s.title || "") + "</div>" +
            '<div class="wr-snippet">' + esc(s.snippet || "") + "</div>" +
          "</div>"
        ).join("");
    } else {
      body += '<div class="web-empty"><span class="es-ico">' + icon("i-globe") + "</span><b>还没有搜索</b><p>输入关键词，获取真实联网结果。</p></div>";
    }
    $("#right-body").innerHTML = body;
    const inp = $("#web-search-input");
    if (inp) {
      inp.onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); doWebSearch(inp.value); } };
    }
  } else if (kind === "notify") {
    $("#right-head").innerHTML =
      '<span class="rh-title">' + icon("i-bell") + "通知</span>" +
      '<button class="btn sm ghost" data-action="read-all-notify" style="margin-left:auto">全部已读</button>' +
      '<button class="icon-btn tiny" data-action="close-right" title="关闭">' + icon("i-x") + "</button>";
    $("#right-body").innerHTML = S.notifications.length
      ? S.notifications.map((n) =>
          '<div class="notify-item ' + (n.unread ? "unread" : "") + '">' +
            '<span class="n-ico">' + icon(n.icon || "i-check") + "</span>" +
            '<span class="notify-main"><b>' + esc(n.title) + "</b><i>" + esc(n.desc) + "</i></span>" +
            '<span class="notify-time">' + esc(n.time) + "</span>" +
          "</div>"
        ).join("")
      : '<div class="right-empty">' + icon("i-bell") + "暂时没有新通知</div>";
  }
}
/* ---------------- 首页 ---------------- */
function coverStyle(cover) {
  switch (cover) {
    case "abstract":
      return "background:radial-gradient(circle at 22% 26%,rgba(255,255,255,.75) 0 14%,transparent 15%),radial-gradient(circle at 74% 70%,rgba(122,90,224,.35) 0 22%,transparent 23%),linear-gradient(120deg,#EFEAFB,#CBBDF2 45%,#F4E2B8)";
    case "portrait":
      return "background:radial-gradient(ellipse at 50% 34%,rgba(255,255,255,.5) 0 16%,transparent 17%),linear-gradient(160deg,#F3D9C6,#D8A98A 55%,#9E7A63)";
    case "grid":
      return "background:linear-gradient(rgba(30,28,24,.07) 1px,transparent 1px),linear-gradient(90deg,rgba(30,28,24,.07) 1px,transparent 1px),linear-gradient(140deg,#FBF7E8,#EDE5CC);background-size:18px 18px,18px 18px,auto";
    case "dark":
      return "background:radial-gradient(circle at 78% 22%,rgba(244,179,28,.5) 0 18%,transparent 19%),linear-gradient(150deg,#242A33,#10141A 65%)";
    default:
      return "background:radial-gradient(ellipse at 25% 80%,#8FA68C 0%,transparent 55%),radial-gradient(ellipse at 78% 86%,#6F8A72 0%,transparent 52%),linear-gradient(160deg,#DCE4D3,#AEBB9F)";
  }
}

function renderHome() {
  const u = S.usage;
  const t = u.today;
  const maxRounds = Math.max(...u.week.map((w) => w.rounds), 1);
  const hour = new Date().getHours();
  const greet = hour < 6 ? "夜深了，还在想问题" : hour < 11 ? "早上好，林深" : hour < 14 ? "中午好，林深" : hour < 19 ? "下午好，林深" : "晚上好，林深";
  const dateStr = new Date().toLocaleDateString("zh-CN", { year: "numeric", month: "long", day: "numeric", weekday: "long" });

  const stat = (ico, num, unit, label, delta) =>
    '<div class="stat-card"><span class="s-ico">' + icon(ico) + "</span>" +
    (delta ? '<span class="s-delta">' + delta + "</span>" : "") +
    '<div class="s-num">' + num + "<small>" + unit + "</small></div>" +
    '<div class="s-label">' + label + "</div></div>";

  $("#home-inner").innerHTML =
    '<div class="home-greet"><div><h1>' + greet + "</h1><p>这些是你最近在 Eggist 里留下的思路与成果。</p></div>" +
      '<span class="date-pill">' + icon("i-calendar") + dateStr + "</span></div>" +
    '<div class="stat-grid">' +
      stat("i-message", t.rounds, "轮", "今日对话轮次", "+" + u.delta.rounds + "%") +
      stat("i-file", t.results, "份", "今日产出成果", "+" + u.delta.results) +
      stat("i-coins", fmtTokens(t.tokens), "", "消耗 Token", "+" + u.delta.tokens + "%") +
      stat("i-flame", t.streak, "天", "连续调研", "保持") +
    "</div>" +
    '<div class="home-cols">' +
      '<div class="panel">' +
        '<div class="panel-head"><span class="panel-title">' + icon("i-chart") + "本周调研节奏</span><span class=\"panel-note\">按对话轮次统计</span></div>" +
        '<div class="chart">' +
          u.week.map((w) => {
            const h = Math.max(6, Math.round((w.rounds / maxRounds) * 100));
            return '<div class="chart-col"><div class="chart-bar-wrap"><div class="chart-bar ' + (w.day === "今天" ? "" : "muted") + '" style="height:' + h + '%" data-tip="' + w.rounds + " 轮 · " + w.results + ' 份成果"></div></div><span class="chart-day ' + (w.day === "今天" ? "today" : "") + '">' + w.label + "</span></div>";
          }).join("") +
        "</div>" +
        '<div class="legend"><span><i style="background:#F0AC0C"></i>对话轮次</span><span><i style="background:#E0DBCB"></i>其他日期</span><span style="margin-left:auto">本周合计 ' + u.week.reduce((a, b) => a + b.rounds, 0) + " 轮</span></div>" +
      "</div>" +
      '<div class="panel">' +
        '<div class="panel-head"><span class="panel-title">' + icon("i-clock") + "最近动态</span><span class=\"panel-note\">本地记录</span></div>" +
        '<div class="activity">' +
          u.activities.map((a) =>
            '<div class="activity-row"><span class="act-ico ' + a.tone + '">' + icon(a.icon) + "</span>" +
            '<span class="act-main"><b>' + esc(a.title) + "</b><i>" + esc(a.sub) + "</i></span>" +
            '<span class="act-time">' + esc(a.time) + "</span></div>"
          ).join("") +
        "</div>" +
        '<div class="profile-card"><span class="profile-avatar">' + esc(DB.user.avatarText) + "</span>" +
          '<span class="profile-main"><b>' + esc(DB.user.name) + "</b><i>" + esc(DB.user.role) + " · " + esc(DB.user.plan) + "</i></span>" +
          '<span class="profile-tag">LOCAL</span></div>' +
      "</div>" +
    "</div>";
}

/* ---------------- 成果库 ---------------- */
function renderResults() {
  const p = Store.project();
  const filters = ["全部", "调研文档", "竞品报告", "痛点观察", "IDEA", "PPT"];
  const all = p.results || [];
  const list = S.resultFilter === "全部" ? all : all.filter((r) => r.type === S.resultFilter);

  $("#results-inner").innerHTML =
    '<div class="page-head"><div><div class="page-eyebrow">Results · ' + esc(p.name) + '</div><h1 class="page-title">成果库</h1>' +
      '<p class="page-sub">从白板上的对话与卡片沉淀而来，共 ' + all.length + " 份成果。</p></div>" +
      '<button class="btn" data-action="back-to-board">' + icon("i-grid") + "回到白板</button></div>" +
    '<div class="results-toolbar">' +
      filters.map((f) => '<button class="filter-chip ' + (S.resultFilter === f ? "active" : "") + '" data-filter="' + f + '">' + f + "</button>").join("") +
      '<span style="margin-left:auto;font-size:10.5px;color:var(--ink-4)">共 ' + list.length + " 份</span>" +
    "</div>" +
    (list.length
      ? '<div class="results-grid">' + list.map((r, i) =>
          '<article class="result-item" data-result-id="' + r.id + '" style="--i:' + i + '">' +
            '<div class="ri-cover"><div class="cover-art" style="' + coverStyle(r.cover) + '"></div>' +
              '<span class="ri-type">' + esc(r.type) + "</span>" +
              '<button class="ri-star ' + (r.starred ? "on" : "") + '" data-action="star-result" data-id="' + r.id + '" title="收藏">' + icon("i-bookmark") + "</button></div>" +
            '<div class="ri-body"><h3>' + esc(r.title) + "</h3><p>" + esc(r.summary) + "</p>" +
              '<div class="ri-meta"><span>' + r.words + " 字</span><span class=\"dot\"></span><span>" + esc(r.updated) + '</span><span class="dot"></span><span>Markdown</span></div></div>' +
            '<div class="ri-actions"><button class="ri-btn" data-action="open-result" data-id="' + r.id + '">' + icon("i-arrow-up-right") + "打开</button>" +
              '<button class="ri-btn" data-action="export-md" data-id="' + r.id + '">' + icon("i-download") + "MD</button>" +
              '<span class="spacer"></span><button class="ri-btn" data-action="share" data-id="' + r.id + '">' + icon("i-share") + "分享</button></div>" +
          "</article>"
        ).join("") + "</div>"
      : '<div class="empty-state">' + '<span class="es-ico">' + icon("i-folder") + "</span>" +
        "<b>还没有这类成果</b><p>回到白板，框选几张对话卡片，点「生成成果」就能沉淀第一份调研文档。</p>" +
        '<button class="btn primary" data-action="back-to-board">' + icon("i-grid") + "去白板框选卡片</button></div>");
}

/* ---------------- 聊天记录 ---------------- */
function renderHistory() {
  const p = Store.project();
  const chats = p.chats || [];
  const groups = [];
  chats.forEach((c) => { if (!groups.includes(c.group)) groups.push(c.group); });

  $("#history-inner").innerHTML =
    '<div class="page-head"><div><div class="page-eyebrow">History · ' + esc(p.name) + '</div><h1 class="page-title">聊天记录</h1>' +
      '<p class="page-sub">每次分支都保留在对话树里，随时可以找回。</p></div>' +
      '<button class="btn" data-action="back-to-board">' + icon("i-grid") + "回到白板</button></div>" +
    (chats.length
      ? groups.map((g) =>
          '<div class="history-group-label">' + esc(g) + "</div>" +
          '<div class="history-list">' +
            chats.filter((c) => c.group === g).map((c) => {
              const model = Store.model(c.model);
              return '<button class="history-row" data-action="open-chat" data-id="' + c.id + '">' +
                '<span class="history-ico">' + icon("i-message") + "</span>" +
                '<span class="history-main"><b>' + esc(c.title) + "</b><i>" + esc(c.preview) +
                  '<span class="hdot"></span>' + esc(model.short) +
                  '<span class="hdot"></span>' + c.rounds + " 轮" +
                  (c.branches ? '<span class="hdot"></span>' + c.branches + " 分支" : "") + "</i></span>" +
                '<span class="history-stat">' + esc(c.updated) + "</span>" +
                '<span class="chev">' + icon("i-chevron-right") + "</span>" +
              "</button>";
            }).join("") +
          "</div>"
        ).join("")
      : '<div class="empty-state"><span class="es-ico">' + icon("i-message") + "</span><b>还没有聊天记录</b><p>在对话框里问出第一个问题，这里会自动出现可找回的对话。</p></div>");
}

/* ---------------- 工具与弹层 ---------------- */
function setTool(tool) {
  S.tool = tool;
  $$(".tool-btn[data-tool]").forEach((b) => b.classList.toggle("active", b.dataset.tool === tool));
  renderBoard();
}

function openNewProjectModal() {
  openModal(modalShell(
    "新建项目",
    "给项目起个名字，白板与成果都会归档在这里。",
    '<div class="field"><label>项目名称</label><input type="text" id="np-name" placeholder="例如：城市骑行调研" autofocus /></div>' +
    '<div class="field"><label>一句话描述（可选）</label><input type="text" id="np-desc" placeholder="想弄清楚什么？" /></div>',
    '<span class="spacer"></span><button class="btn" data-action="close-modal">取消</button>' +
    '<button class="btn primary" data-action="create-project">' + icon("i-plus") + "创建项目</button>"
  ));
  setTimeout(() => { const el = $("#np-name"); if (el) el.focus(); }, 40);
}

function openSettingsModal() {
  let size = "—";
  try {
    const raw = localStorage.getItem(Store.KEY) || "";
    size = (new Blob([raw]).size / 1024).toFixed(1) + " KB";
  } catch (e) { /* ignore */ }
  openModal(modalShell(
    "设置",
    "所有数据保存在这台设备上，不会上传云端。",
    '<div class="field"><label>本地存储</label><div style="display:flex;align-items:center;gap:10px;font-size:11.5px;color:var(--ink-3)">' +
      '<span class="tag live">' + icon("i-lock") + "已启用</span><span>当前占用 " + size + "</span>" +
      '</div></div>' +
    '<div class="field"><label>AI 服务</label><div id="ai-status" style="display:flex;align-items:center;gap:10px;font-size:11.5px;color:var(--ink-3)">' +
      icon("i-refresh") + "正在检测本地代理…" +
      '</div></div>' +
    '<div class="field"><label>快捷键</label><div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;font-size:10.5px;color:var(--ink-3)">' +
      ["Ctrl F 搜索 IDEA", "Ctrl B 收起项目栏", "Ctrl Z 撤销", "V / H / S / A 工具", "Enter 发送", "Esc 关闭浮层"].map((k) => '<span style="display:flex;gap:6px"><kbd style="font-family:var(--font-mono);border:1px solid var(--line);border-radius:4px;padding:0 4px;background:var(--surface-soft)">' + k.split(" ")[0] + "</kbd>" + k.slice(k.indexOf(" ") + 1) + "</span>").join("") +
    "</div></div>" +
    '<div class="field"><label>数据</label><div style="display:flex;gap:8px;flex-wrap:wrap">' +
      '<button class="btn sm" data-action="export-snapshot">' + icon("i-download") + "导出本地快照</button>" +
      '<button class="btn sm" data-action="reset-data" style="color:var(--red)">' + icon("i-trash") + "清空并重置演示</button>" +
    "</div></div>" +
    '<div style="display:flex;align-items:center;gap:8px;margin-top:18px;padding-top:14px;border-top:1px dashed var(--line);font-size:10px;color:var(--ink-4)">' +
      '<svg viewBox="0 0 48 56" style="width:18px;height:21px"><path d="M24 2C13 2 4.5 18.5 4.5 33.5 4.5 45 13 54 24 54s19.5-9 19.5-20.5C43.5 18.5 35 2 24 2Z" fill="#fff" stroke="#1E1C18" stroke-width="3.4"/><circle cx="24" cy="35" r="12.5" fill="#F4B31C"/><path d="M20.2 33.5v6M27.8 33.5v6" stroke="#1E1C18" stroke-width="3.2" stroke-linecap="round"/></svg>' +
      "<span>先有蛋 Eggist · v0.9.4 · 本地优先</span></div>",
    '<span class="spacer"></span><button class="btn primary" data-action="close-modal">完成</button>'
  ));

  /* 异步检测本地 AI 代理状态 */
  (async () => {
    const ok = await Api.checkProxy(true);
    const el = $("#ai-status");
    if (el) el.innerHTML = renderAiStatus(ok);
  })();
}

function renderAiStatus(ok) {
  const btn = '<button class="btn sm" data-action="recheck-proxy" style="margin-left:auto">' + icon("i-refresh") + "重新检测</button>";
  return ok
    ? '<span class="tag live">' + icon("i-check") + "本地代理在线 · 真实 DeepSeek</span>" + btn
    : '<span class="tag" style="color:var(--ink-3)">' + icon("i-x") + "代理未启动 · 使用本地演示模式</span>" + btn;
}

function openUpdatesModal() {
  openModal(modalShell(
    "查看更新",
    "Eggist 正在快速迭代，以下是你可能错过的变化。",
    '<div style="display:flex;flex-direction:column;gap:10px">' +
      DB.updates.map((u) =>
        '<div style="border:1px solid var(--line);border-radius:11px;padding:12px 13px;background:var(--surface-soft)">' +
          '<div style="display:flex;align-items:center;gap:8px;margin-bottom:4px"><b style="font-size:12px">' + esc(u.title) + '</b>' +
          '<span class="tag blue">' + esc(u.version) + '</span><span style="margin-left:auto;font-size:9.5px;color:var(--ink-4);font-family:var(--font-mono)">' + esc(u.date) + "</span></div>" +
          '<div style="font-size:10.5px;color:var(--ink-3);line-height:1.6">' + esc(u.desc) + "</div>" +
        "</div>"
      ).join("") +
    "</div>",
    '<span class="spacer"></span><button class="btn primary" data-action="close-modal">知道了</button>'
  ));
}

/* ---------------- 搜索 ---------------- */
function openSearch() {
  const overlay = $("#search-overlay");
  overlay.classList.add("open");
  overlay.setAttribute("aria-hidden", "false");
  overlay.innerHTML =
    '<div class="search-box">' +
      '<div class="search-input-row">' + icon("i-search") +
        '<input id="search-input" placeholder="搜索对话、卡片、成果…" autocomplete="off" />' +
        "<kbd>ESC</kbd></div>" +
      '<div class="search-results" id="search-results"></div>' +
      '<div class="search-foot"><span><kbd>↑</kbd><kbd>↓</kbd> 浏览</span><span><kbd>Enter</kbd> 打开</span><span style="margin-left:auto">在 ' + esc(Store.project().name) + " 中搜索</span></div>" +
    "</div>";
  renderSearchResults(S.searchQuery || "");
  setTimeout(() => { const el = $("#search-input"); if (el) el.focus(); }, 30);
  overlay.onclick = (e) => { if (e.target === overlay) closeSearch(); };
}
function closeSearch() {
  const overlay = $("#search-overlay");
  overlay.classList.remove("open");
  overlay.setAttribute("aria-hidden", "true");
  overlay.innerHTML = "";
  overlay.onclick = null;
}
function renderSearchResults(q) {
  const box = $("#search-results");
  if (!box) return;
  const p = Store.project();
  const query = q.trim().toLowerCase();
  const cardMatches = (p.board.cards || []).filter((c) => {
    if (!query) return true;
    return (c.title + " " + (c.desc || "") + " " + (c.messages || []).map((m) => m.text).join(" ")).toLowerCase().includes(query);
  }).slice(0, query ? 8 : 4);
  const resultMatches = (p.results || []).filter((r) => !query || (r.title + r.summary + r.body).toLowerCase().includes(query)).slice(0, query ? 6 : 3);
  const chatMatches = (p.chats || []).filter((h) => !query || (h.title + h.preview).toLowerCase().includes(query)).slice(0, query ? 6 : 3);

  const item = (kind, id, ico, title, sub) =>
    '<button class="search-item" data-jump="' + kind + '" data-id="' + id + '">' +
      '<span class="si-ico">' + icon(ico) + "</span>" +
      '<span class="si-main"><b>' + esc(title) + "</b><i>" + esc(sub) + "</i></span>" +
      '<span class="si-go">打开</span></button>';

  if (!query) {
    box.innerHTML =
      '<div class="search-group-label">最近卡片</div>' +
      cardMatches.map((c) => item("card", c.id, cardIcon(c), c.title, TYPE_META[c.type] ? TYPE_META[c.type].label : "卡片")).join("") +
      '<div class="search-group-label">成果</div>' +
      resultMatches.map((r) => item("result", r.id, "i-file", r.title, r.type + " · " + r.words + " 字")).join("");
    return;
  }
  if (!cardMatches.length && !resultMatches.length && !chatMatches.length) {
    box.innerHTML = '<div class="empty-state" style="border:0;background:transparent;padding:34px 20px">' +
      '<span class="es-ico">' + icon("i-search") + "</span><b>没有找到「" + esc(q) + "」</b>" +
      "<p>试试搜索「土楼」「成果」「分支」等关键词。</p></div>";
    return;
  }
  box.innerHTML =
    (cardMatches.length ? '<div class="search-group-label">白板卡片</div>' + cardMatches.map((c) => item("card", c.id, cardIcon(c), c.title, stripMd(c.desc || "").slice(0, 46))).join("") : "") +
    (resultMatches.length ? '<div class="search-group-label">成果</div>' + resultMatches.map((r) => item("result", r.id, "i-file", r.title, r.summary.slice(0, 46))).join("") : "") +
    (chatMatches.length ? '<div class="search-group-label">聊天记录</div>' + chatMatches.map((h) => item("chat", h.id, "i-message", h.title, h.preview.slice(0, 46))).join("") : "");
}

function jumpTo(kind, id) {
  if (kind === "card") {
    closeSearch();
    const card = Store.card(id);
    if (!card) { toast("这张卡片不在当前项目中"); return; }
    S.view = "workspace"; S.mode = "board"; S.selectedCardIds = [id];
    renderAll();
    requestAnimationFrame(() => centerCard(id));
    toast("已定位到卡片「" + card.title + "」", "i-search");
  } else if (kind === "result") {
    closeSearch();
    openResultPreview(id);
  } else if (kind === "chat") {
    const p = Store.project();
    const chat = (p.chats || []).find((h) => h.id === id);
    if (chat && chat.cardId && Store.card(chat.cardId)) {
      jumpTo("card", chat.cardId);
      setTimeout(() => {
        S.mode = "chat"; S.activeChatCardId = chat.cardId; S.inputMode = "continue";
        renderAll();
      }, 120);
    } else {
      closeSearch();
      toast("这条对话只保留了历史摘要", "i-clock");
    }
  }
}

function centerCard(id) {
  const p = Store.project();
  const card = Store.card(id);
  if (!p || !card || !p.board.view) return;
  const canvas = $("#board-canvas");
  const rect = canvas.getBoundingClientRect();
  const el = getCardEl(id);
  const h = el ? el.offsetHeight : 160;
  const v = p.board.view;
  v.scale = Math.max(v.scale, 0.8);
  v.x = rect.width / 2 - (card.x + (card.w || 250) / 2) * v.scale;
  v.y = rect.height / 2 - (card.y + h / 2) * v.scale;
  if (v.y < 70) v.y = 70;
  applyBoardTransform();
  Store.scheduleSave();
}

/* ---------------- 结果相关 ---------------- */
function openResultPreview(id) {
  const r = Store.result(id);
  if (!r) { toast("没有找到这份成果", "i-file"); return; }
  S.activeResultId = id;
  const body = r.body.replace(/^#\s+.*\n+/, "");
  openModal(modalShell(
    esc(r.title),
    r.type + " · " + r.words + " 字 · " + esc(r.updated),
    '<div class="result-doc">' + mdToHtml(body) + "</div>",
    '<button class="btn sm" data-action="star-result" data-id="' + r.id + '">' + icon("i-bookmark") + (r.starred ? "已收藏" : "收藏") + "</button>" +
    '<button class="btn sm" data-action="share" data-id="' + r.id + '">' + icon("i-share") + "分享</button>" +
    '<span class="spacer"></span>' +
    '<button class="btn sm" data-action="export-md" data-id="' + r.id + '">' + icon("i-download") + "Markdown</button>" +
    '<button class="btn sm primary" data-action="export-pdf" data-id="' + r.id + '">' + icon("i-presentation") + "导出 PDF</button>",
    "wide"
  ));
}

function downloadFile(filename, content, mime) {
  try {
    const blob = new Blob([content], { type: mime || "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 400);
    return true;
  } catch (e) {
    return false;
  }
}
function exportMarkdown(id) {
  const r = Store.result(id);
  if (!r) { toast("没有找到这份成果"); return; }
  const ok = downloadFile(r.title.replace(/[\\/:*?"<>|]/g, "-") + ".md", r.body, "text/markdown;charset=utf-8");
  toast(ok ? "Markdown 已开始下载" : "导出失败，请稍后再试", ok ? "i-download" : "i-x");
}
function exportPDF(id) {
  const r = Store.result(id);
  if (!r) { toast("没有找到这份成果"); return; }
  try {
    const w = window.open("", "_blank", "width=880,height=1000");
    if (!w) { toast("浏览器拦截了打印窗口，请允许弹窗", "i-x"); return; }
    w.document.write("<!DOCTYPE html><html lang='zh-CN'><head><meta charset='utf-8'><title>" + esc(r.title) +
      "</title><style>body{font-family:'PingFang SC','Microsoft YaHei',sans-serif;color:#1E1C18;max-width:720px;margin:48px auto;padding:0 28px;line-height:1.85;font-size:13px}h1{font-size:24px;margin-bottom:6px}h2{font-size:15px;margin-top:22px}h3{font-size:13.5px}blockquote{border-left:2px solid #F4B31C;background:#FFF7E0;margin:12px 0;padding:8px 12px;border-radius:0 6px 6px 0}li{margin:3px 0}@media print{body{margin:20px auto}}</style></head><body>" +
      mdToHtml(r.body) + "</body></html>");
    w.document.close();
    setTimeout(() => { try { w.focus(); w.print(); } catch (e) { /* ignore */ } }, 350);
    toast("已打开打印预览，可选择「另存为 PDF」", "i-presentation");
  } catch (e) {
    toast("当前环境不支持导出 PDF", "i-x");
  }
}
function shareResult(id) {
  const r = Store.result(id);
  if (!r) return;
  const link = "https://eggist.app/r/" + r.id;
  const done = () => toast("分享链接已复制：" + link, "i-link");
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(link).then(done).catch(() => toast("演示链接：" + link, "i-link"));
  } else {
    toast("演示链接：" + link, "i-link");
  }
}
function toggleStar(id) {
  const r = Store.result(id);
  if (!r) return;
  r.starred = !r.starred;
  Store.save();
  if (S.view === "results") renderResults();
  if ($("#modal-root").classList.contains("open") && S.activeResultId === id) openResultPreview(id);
  toast(r.starred ? "已收藏到成果库" : "已取消收藏", "i-bookmark");
}

/* ---------------- 生成成果 ---------------- */
function openGenerateModal() {
  const cards = Store.selectedCards();
  if (!cards.length) { toast("先框选或点选几张卡片", "i-pointer"); return; }
  S.genType = S.genType || "调研文档";
  const types = [
    { name: "调研文档", icon: "i-file", desc: "结构完整，可直接交付" },
    { name: "竞品报告", icon: "i-layers", desc: "横向对照与结论" },
    { name: "痛点观察", icon: "i-eye", desc: "从追问里提炼" },
    { name: "IDEA", icon: "i-lightbulb", desc: "收敛成机会点" },
    { name: "PPT", icon: "i-presentation", desc: "10 页评审提案" }
  ];
  openModal(modalShell(
    "把 " + cards.length + " 张卡片变成成果",
    "AI 会保留原始对话中的判断与证据，生成后可直接导出。",
    '<div class="selected-summary">' +
      cards.map((c) => '<span class="ss-chip">' + icon("i-message") + esc(c.title) + "</span>").join("") +
    "</div>" +
    '<div class="field"><label>成果类型</label><div class="gen-types">' +
      types.map((t) =>
        '<button class="gen-type ' + (S.genType === t.name ? "active" : "") + '" data-gen-type="' + t.name + '">' +
          '<span class="gt-ico">' + icon(t.icon) + "</span><span><b>" + t.name + "</b><i>" + t.desc + "</i></span></button>"
      ).join("") +
    "</div></div>" +
    '<div class="field"><label>成果标题</label><input type="text" id="gen-title" value="' + esc((cards[0].title || "未命名调研") + " · " + S.genType) + '" /></div>',
    '<span class="spacer"></span><button class="btn" data-action="close-modal">取消</button>' +
    '<button class="btn primary" data-action="gen-confirm">' + icon("i-sparkles") + "开始生成</button>"
  ));
}

async function runGenerate() {
  const titleEl = $("#gen-title");
  const title = titleEl ? titleEl.value.trim() : "";
  const type = S.genType || "调研文档";
  const cards = Store.selectedCards();
  if (!cards.length) { closeModal(); return; }
  const bodyEl = $("#modal-root .modal-body");
  if (bodyEl) {
    bodyEl.innerHTML =
      '<div class="gen-stream">' +
        '<div class="gs-head"><span class="gl-ring"></span><b>正在生成「' + esc(type) + '」</b><i>边写边预览，完成后自动归档</i></div>' +
        '<div class="gs-preview" id="gs-preview"></div>' +
      "</div>";
  }
  const foot = $("#modal-root .modal-foot");
  if (foot) foot.style.display = "none";

  const preview = $("#gs-preview");
  let tick = 0;
  let pending = "";
  const flush = () => {
    if (preview && pending) preview.innerHTML = mdToHtml(pending);
  };

  let res;
  try {
    res = await Api.generateResultStream({
      cards, type, title,
      onDelta: (full) => {
        pending = full;
        tick++;
        if (tick % 3 === 0) flush();
      }
    });
  } catch (e) { res = null; }
  flush();

  if (!res) {
    closeModal();
    toast("生成没有完成，请再试一次", "i-x");
    return;
  }
  const result = res.data;
  const p = Store.project();
  const maxX = Math.max(...cards.map((c) => c.x + (c.w || 250)));
  const avgY = Math.round(cards.reduce((a, c) => a + c.y, 0) / cards.length);
  Store.pushHistory();
  p.results.unshift(result);

  const card = {
    id: uid("c"), type: "result", x: maxX + 52, y: avgY, w: 252, expand: 0,
    kicker: "成果", title: result.title, desc: result.summary,
    meta: { rounds: 0, branches: 0 }, model: S.modelId,
    result: { type: result.type, refId: result.id, words: result.words, updated: "刚刚" },
    tokens: res.tokens || 0,
    messages: []
  };
  p.board.cards.push(card);
  cards.forEach((c) => p.board.links.push({ id: uid("l"), from: c.id, to: card.id }));
  S.selectedCardIds = [card.id];
  S.usage.today.results += 1;
  const wk = S.usage.week[S.usage.week.length - 1];
  wk.results += 1;
  p.updated = "刚刚";
  Store.save();
  closeModal();
  renderAll();
  toast("成果已生成，并归档到成果库", "i-sparkles");
}

/* =========================================================
   第三部分 · 交互
   ========================================================= */

/* ---------------- 坐标换算 ---------------- */
function toWorld(clientX, clientY) {
  const p = Store.project();
  const v = (p && p.board.view) || { x: 0, y: 0, scale: 1 };
  const rect = $("#board-canvas").getBoundingClientRect();
  return {
    x: (clientX - rect.left - v.x) / v.scale,
    y: (clientY - rect.top - v.y) / v.scale
  };
}
function canvasPoint(clientX, clientY) {
  const rect = $("#board-canvas").getBoundingClientRect();
  return { x: clientX - rect.left, y: clientY - rect.top };
}
function canvasCenterWorld() {
  const p = Store.project();
  const v = (p && p.board.view) || { x: 0, y: 0, scale: 1 };
  const rect = $("#board-canvas").getBoundingClientRect();
  return {
    x: (rect.width * 0.5 - v.x) / v.scale,
    y: (rect.height * 0.46 - v.y) / v.scale
  };
}
function focusDock() {
  setTimeout(() => {
    const el = $("#dock-input");
    if (el) el.focus();
  }, 80);
}

/* ---------------- 卡片增删改 ---------------- */
function syncChatEntry(card) {
  const p = Store.project();
  if (!p) return;
  p.chats = p.chats || [];
  let h = p.chats.find((x) => x.cardId === card.id);
  const lastAI = [...(card.messages || [])].reverse().find((m) => m.role === "ai");
  if (!h) {
    h = { id: uid("h"), cardId: card.id, title: card.title, preview: "", model: card.model, rounds: card.meta ? card.meta.rounds : 0, branches: 0, updated: "刚刚", group: "今天" };
    p.chats.unshift(h);
  }
  h.title = card.title;
  h.model = card.model || h.model;
  h.rounds = (card.meta && card.meta.rounds) || h.rounds;
  h.branches = (card.meta && card.meta.branches) || h.branches;
  h.updated = "刚刚";
  h.preview = lastAI ? stripMd(lastAI.text).slice(0, 52) : (card.desc || "刚创建，还没有回复").slice(0, 52);
}

function createChatCard(opts = {}) {
  const p = Store.project();
  if (!p) return null;
  const agent = Store.agent(S.agentId);
  const w = 268;
  let x, y;
  if (opts.from) {
    x = opts.from.x + (opts.from.w || 250) + 96;
    y = opts.from.y + (opts.dir === "top" ? -300 : 300);
  } else {
    const c = canvasCenterWorld();
    const n = p.board.cards.length;
    x = c.x - w / 2 + ((n % 3) - 1) * 34;
    y = c.y - 70 + ((n % 2) * 26);
  }
  const card = {
    id: uid("c"), type: "chat", x: Math.round(x), y: Math.round(y), w: w, expand: 0,
    kicker: agent.name, title: opts.title || "新的对话", desc: "", tags: [],
    meta: { rounds: 0, branches: 0 }, model: S.modelId, agent: S.agentId,
    messages: [], excerpt: { branchTitles: [] }
  };
  p.board.cards.push(card);
  if (opts.from) {
    p.board.links.push({ id: uid("l"), from: opts.from.id, to: card.id });
    opts.from.meta = opts.from.meta || { rounds: 0, branches: 0 };
    opts.from.meta.branches = (opts.from.meta.branches || 0) + 1;
    opts.from.excerpt = opts.from.excerpt || {};
    opts.from.excerpt.branchTitles = (opts.from.excerpt.branchTitles || []).concat(card.title);
  }
  S.selectedCardIds = [card.id];
  p.updated = "刚刚";
  return card;
}

function createBranchFrom(card, dir) {
  if (!card) return;
  Store.pushHistory();
  const nc = createChatCard({ from: card, dir: dir, title: "分支：" + (card.title || "未命名") });
  if (!nc) return;
  nc.desc = "从「" + card.title + "」长出的新分支，可以换一个模型继续验证。";
  nc.tags = [{ text: "分支", tone: "blue" }];
  nc.agent = card.agent || S.agentId;
  nc.kicker = Store.agent(nc.agent).name;
  S.inputMode = "continue";
  Store.save();
  renderAll();
  toast("已创建分支，可以直接在下方继续提问", "i-branch");
  focusDock();
}

function createToolCard(tool, clientX, clientY) {
  const p = Store.project();
  if (!p) return;
  const pt = toWorld(clientX, clientY);
  const agent = Store.agent(S.agentId);
  const base = {
    id: uid("c"), x: Math.round(pt.x), y: Math.round(pt.y), expand: 0,
    meta: { rounds: 0, branches: 0 }, model: S.modelId, messages: []
  };
  let card;
  if (tool === "chat") {
    card = Object.assign(base, { type: "chat", w: 268, kicker: agent.name, agent: S.agentId, title: "新的对话", desc: "在下方输入框提问，AI 的回答会挂在这个节点上。" });
  } else if (tool === "sticky") {
    card = Object.assign(base, { type: "note", w: 210, kicker: "便签", title: "新便签", desc: "记下此刻的想法，稍后可以框选它生成成果。" });
  } else if (tool === "text") {
    card = Object.assign(base, { type: "text", w: 260, kicker: "文本", title: "双击编辑这段文本" });
  } else if (tool === "frame") {
    card = Object.assign(base, { type: "frame", w: 430, kicker: "画框", title: "画框", desc: "把相关卡片拖进这个范围，框选后可以批量生成成果。" });
  } else {
    card = Object.assign(base, { type: "shape", w: 190, kicker: "形状", title: "想法" });
  }
  Store.pushHistory();
  p.board.cards.push(card);
  p.updated = "刚刚";
  S.selectedCardIds = [card.id];
  Store.save();
  S.tool = "select";
  $$(".tool-btn[data-tool]").forEach((b) => b.classList.toggle("active", b.dataset.tool === "select"));
  renderAll();
  requestAnimationFrame(() => { updateLinks(); updateMinimap(); });
  toast(tool === "chat" ? "对话卡片已就位，说说你想调研什么" : "已放下一张卡片", tool === "chat" ? "i-message" : "i-check");
  if (tool === "chat") focusDock();
}

function deleteById(id) {
  const p = Store.project();
  const c = Store.card(id);
  if (!p || !c) return;
  Store.pushHistory();
  p.board.cards = p.board.cards.filter((x) => x.id !== id);
  p.board.links = (p.board.links || []).filter((l) => l.from !== id && l.to !== id);
  S.selectedCardIds = S.selectedCardIds.filter((x) => x !== id);
  if (!S.selectedCardIds.length) S.inputMode = "new";
  p.updated = "刚刚";
  Store.save();
  renderAll();
  toast("已删除卡片「" + c.title + "」", "i-trash");
}
function deleteSelected() {
  const ids = S.selectedCardIds.slice();
  if (!ids.length) return;
  const p = Store.project();
  if (!p) return;
  Store.pushHistory();
  p.board.cards = p.board.cards.filter((c) => !ids.includes(c.id));
  p.board.links = (p.board.links || []).filter((l) => !ids.includes(l.from) && !ids.includes(l.to));
  S.selectedCardIds = [];
  S.inputMode = "new";
  p.updated = "刚刚";
  Store.save();
  renderAll();
  toast("已删除 " + ids.length + " 张卡片", "i-trash");
}
function duplicateCard(id) {
  const p = Store.project();
  const c = Store.card(id);
  if (!p || !c) return;
  Store.pushHistory();
  const copy = JSON.parse(JSON.stringify(c));
  copy.id = uid("c");
  copy.x = c.x + 34;
  copy.y = c.y + 34;
  copy.expand = 0;
  copy.title = c.title + "（副本）";
  p.board.cards.push(copy);
  S.selectedCardIds = [copy.id];
  p.updated = "刚刚";
  Store.save();
  renderAll();
  toast("已复制卡片", "i-copy");
}
function markCard(id) {
  const c = Store.card(id);
  if (!c) return;
  c.marked = !c.marked;
  c.excerpt = c.excerpt || {};
  c.excerpt.marked = c.marked ? (c.desc || c.title) : "";
  Store.save();
  renderAll();
  toast(c.marked ? "已标记为关键结论" : "已取消标记", "i-bookmark");
}
function cycleExpand(id) {
  const c = Store.card(id);
  if (!c) return;
  c.expand = ((c.expand || 0) + 1) % 3;
  Store.save();
  renderAll();
  requestAnimationFrame(() => { updateLinks(); updateMinimap(); });
}

/* ---------------- 发送与生成 ---------------- */
function sendMessage(override) {
  const input = $("#dock-input");
  const text = String(override != null ? override : (input ? input.value : S.draft || "") || "").trim();

  if (S.generating) {
    S.cancelGeneration = true;
    S.generating = false;
    S.genSeq = (S.genSeq || 0) + 1;
    const gc = S.generatingCardId ? Store.card(S.generatingCardId) : null;
    if (gc) gc.thinking = false;
    renderAll();
    toast("已停止生成", "i-stop");
    return;
  }
  if (!text) {
    toast("先写点什么，再发给 AI", "i-edit");
    if (input) input.focus();
    return;
  }
  if (!Store.project()) return;

  let target = null;

  if (S.mode === "chat") {
    target = S.activeChatCardId ? Store.card(S.activeChatCardId) : null;
    if (!target) {
      S.mode = "chat";
      target = createChatCard({ title: text.slice(0, 18) });
      S.activeChatCardId = target.id;
    }
  } else {
    const sel = Store.selectedCards();
    if ((S.inputMode === "continue" || S.inputMode === "branch") && sel.length) {
      if (S.inputMode === "branch") {
        Store.pushHistory();
        target = createChatCard({ from: sel[0], dir: "bottom", title: "分支：" + text.slice(0, 12) });
      } else {
        target = sel[0];
      }
    } else {
      target = createChatCard({ title: text.slice(0, 18) });
    }
  }
  if (!target) return;

  S.draft = "";
  S.attachments = [];
  S.newChatMode = false;
  S.inputMode = "continue";
  S.selectedCardIds = [target.id];
  if (S.mode === "chat") S.activeChatCardId = target.id;

  renderAll();
  runTurn(target, text);
}

async function runTurn(card, text) {
  const p = Store.project();
  if (!p || !card) return;

  Store.pushHistory();
  S.generating = true;
  S.cancelGeneration = false;
  S.genSeq = (S.genSeq || 0) + 1;
  const seq = S.genSeq;
  S.generatingCardId = card.id;
  card.thinking = true;
  card.messages = card.messages || [];
  card.messages.push({ role: "user", text: text, time: nowTime() });
  if (!card.title || card.title === "新的对话") card.title = text.slice(0, 20);
  syncChatEntry(card);
  Store.save();
  renderAll();
  scrollChatBottom();

  const model = Store.model(S.modelId);
  const agent = Store.agent(S.agentId);
  /* 先推入一条占位 AI 消息，用于流式渲染 */
  const aiMsg = {
    role: "ai", text: "", steps: [], sources: [], sticker: null,
    model: model.id, time: nowTime()
  };
  card.messages.push(aiMsg);

  let streamTick = 0;
  let res = null;
  try {
    res = await Api.askAI({
      prompt: text, model: model, agent: agent, contextCard: card,
      onDelta: (fullText) => {
        if (seq !== S.genSeq || S.cancelGeneration) return;
        aiMsg.text = fullText;
        /* 节流：每 3 帧刷一次，避免流式过程中卡顿 */
        streamTick++;
        if (streamTick % 3 === 0) {
          if (S.mode === "chat") renderChat();
          else { card.desc = stripMd(fullText).slice(0, 90); renderBoard(); }
          scrollChatBottom();
        }
      }
    });
  } catch (e) {
    res = null;
  }

  if (seq !== S.genSeq) return;
  if (S.cancelGeneration) {
    S.cancelGeneration = false;
    S.generating = false;
    card.thinking = false;
    /* 保留已生成的部分文本 */
    if (aiMsg.text) {
      aiMsg.steps = [{ icon: "i-stop", label: "已中断生成", detail: "用户停止", done: true }];
      aiMsg.sources = [];
      aiMsg.sticker = "⏸";
      card.desc = stripMd(aiMsg.text).slice(0, 90);
    } else {
      card.messages = card.messages.filter((m) => m !== aiMsg);
    }
    Store.save();
    renderAll();
    toast("已停止生成", "i-stop");
    return;
  }
  if (!res) {
    S.generating = false;
    card.thinking = false;
    card.messages = card.messages.filter((m) => m !== aiMsg);
    Store.save();
    renderAll();
    toast("这次生成没有完成，请再试一次", "i-x");
    return;
  }

  aiMsg.text = res.text;
  aiMsg.steps = res.steps;
  aiMsg.sources = res.sources;
  aiMsg.sticker = res.sticker;
  aiMsg.model = res.model;
  card.thinking = false;
  card.model = res.model || S.modelId;
  card.agent = res.agent || S.agentId;
  card.meta = card.meta || { rounds: 0, branches: 0 };
  card.meta.rounds = (card.meta.rounds || 0) + 1;
  card.tokens = (card.tokens || 0) + (res.tokens || 0);
  card.kicker = Store.agent(card.agent).name;
  card.desc = stripMd(res.text).slice(0, 90);

  const tokens = res.tokens || Math.round(String(res.text || "").length * 1.8);
  S.usage.today.rounds += 1;
  S.usage.today.tokens += tokens;
  const wk = S.usage.week[S.usage.week.length - 1];
  if (wk) { wk.rounds += 1; wk.tokens += tokens; }
  S.usage.activities.unshift({
    icon: "i-message", tone: "blue",
    title: "「" + String(card.title).slice(0, 18) + "」完成一轮对话",
    sub: agent.name + " · " + model.short, time: "刚刚"
  });
  if (S.usage.activities.length > 9) S.usage.activities.length = 9;

  S.generating = false;
  S.generatingCardId = null;
  syncChatEntry(card);
  p.updated = "刚刚";
  Store.save();
  renderAll();
  scrollChatBottom();
  flashSticker(res.sticker);
  toast("回复已生成，并挂回白板节点", "i-sparkles");
}

function scrollChatBottom() {
  const sc = $("#chat-scroll");
  if (sc) requestAnimationFrame(() => { sc.scrollTop = sc.scrollHeight; });
}
function flashSticker(ch) {
  if (!ch) return;
  const el = document.createElement("div");
  el.className = "sticker-flash";
  el.textContent = ch;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 1800);
}

/* ---------------- 指针交互 ---------------- */
function onCanvasPointerDown(e) {
  if (e.button === 2) return;
  const p = Store.project();
  if (!p) return;
  const cardEl = e.target.closest(".card");
  const portEl = e.target.closest(".port");
  const actionEl = e.target.closest("[data-action]");

  if (portEl && cardEl) {
    e.preventDefault();
    startLinkDrag(cardEl.dataset.cardId, e);
    return;
  }
  if (S.tool === "hand" || e.button === 1) {
    e.preventDefault();
    startPan(e);
    return;
  }
  if (cardEl) {
    if (actionEl) return;
    const id = cardEl.dataset.cardId;
    if (S.tool === "arrow") {
      e.preventDefault();
      startLinkDrag(id, e);
      return;
    }
    if (!S.selectedCardIds.includes(id)) {
      if (e.shiftKey) S.selectedCardIds.push(id);
      else S.selectedCardIds = [id];
    } else if (e.shiftKey) {
      S.selectedCardIds = S.selectedCardIds.filter((x) => x !== id);
    }
    if (!e.shiftKey && S.selectedCardIds.length === 1) S.inputMode = "continue";
    updateCardSelection();
    if (!e.shiftKey) startCardDrag(e);
    return;
  }

  if (S.tool === "chat" || S.tool === "sticky" || S.tool === "text" || S.tool === "frame" || S.tool === "shape") {
    e.preventDefault();
    createToolCard(S.tool, e.clientX, e.clientY);
    return;
  }
  if (S.tool === "select") {
    if (!e.shiftKey) {
      S.selectedCardIds = [];
      S.inputMode = "new";
      updateCardSelection();
    }
    startMarquee(e);
  } else {
    startPan(e);
  }
}

function startCardDrag(e) {
  const p = Store.project();
  const v = p.board.view || { x: 0, y: 0, scale: 1 };
  const startX = e.clientX, startY = e.clientY;
  const items = S.selectedCardIds.map((id) => {
    const c = Store.card(id);
    return c ? { c: c, el: getCardEl(id), x: c.x, y: c.y } : null;
  }).filter(Boolean);
  if (!items.length) return;
  let moved = false;

  const move = (ev) => {
    if (!moved && Math.hypot(ev.clientX - startX, ev.clientY - startY) > 3) {
      moved = true;
      Store.pushHistory();
      items.forEach((it) => { if (it.el) it.el.classList.add("dragging"); });
    }
    if (!moved) return;
    const dx = (ev.clientX - startX) / v.scale;
    const dy = (ev.clientY - startY) / v.scale;
    items.forEach((it) => {
      const nx = Math.round(it.x + dx);
      const ny = Math.round(it.y + dy);
      it.c.x = nx;
      it.c.y = ny;
      if (it.el) { it.el.style.left = nx + "px"; it.el.style.top = ny + "px"; }
    });
    updateLinks();
    updateMinimap();
  };
  const up = () => {
    document.removeEventListener("pointermove", move);
    document.removeEventListener("pointerup", up);
    items.forEach((it) => { if (it.el) it.el.classList.remove("dragging"); });
    if (moved) {
      p.updated = "刚刚";
      Store.scheduleSave();
      updateLinks();
      updateMinimap();
    }
  };
  document.addEventListener("pointermove", move);
  document.addEventListener("pointerup", up);
}

function startPan(e) {
  const p = Store.project();
  const v = p.board.view || { x: 0, y: 0, scale: 1 };
  const startX = e.clientX, startY = e.clientY;
  const ox = v.x, oy = v.y;
  const canvas = $("#board-canvas");
  canvas.classList.add("dragging");
  let moved = false;
  const move = (ev) => {
    moved = true;
    v.x = ox + (ev.clientX - startX);
    v.y = oy + (ev.clientY - startY);
    applyBoardTransform();
  };
  const up = () => {
    document.removeEventListener("pointermove", move);
    document.removeEventListener("pointerup", up);
    canvas.classList.remove("dragging");
    if (moved) Store.scheduleSave();
  };
  document.addEventListener("pointermove", move);
  document.addEventListener("pointerup", up);
}

function startMarquee(e) {
  const p = Store.project();
  const v = p.board.view || { x: 0, y: 0, scale: 1 };
  const canvas = $("#board-canvas");
  const start = canvasPoint(e.clientX, e.clientY);
  const el = document.createElement("div");
  el.className = "marquee";
  canvas.appendChild(el);
  let moved = false;

  const move = (ev) => {
    const cur = canvasPoint(ev.clientX, ev.clientY);
    const x = Math.min(start.x, cur.x);
    const y = Math.min(start.y, cur.y);
    const w = Math.abs(cur.x - start.x);
    const h = Math.abs(cur.y - start.y);
    if (w > 3 || h > 3) moved = true;
    el.style.left = x + "px";
    el.style.top = y + "px";
    el.style.width = w + "px";
    el.style.height = h + "px";

    const wx1 = (x - v.x) / v.scale;
    const wy1 = (y - v.y) / v.scale;
    const wx2 = (x + w - v.x) / v.scale;
    const wy2 = (y + h - v.y) / v.scale;
    const ids = p.board.cards.filter((c) => {
      const cel = getCardEl(c.id);
      const ch = cel ? cel.offsetHeight : 160;
      return c.x < wx2 && c.x + (c.w || 250) > wx1 && c.y < wy2 && c.y + ch > wy1;
    }).map((c) => c.id);
    S.selectedCardIds = e.shiftKey ? Array.from(new Set(S.selectedCardIds.concat(ids))) : ids;
    paintSelection();
  };
  const up = () => {
    document.removeEventListener("pointermove", move);
    document.removeEventListener("pointerup", up);
    el.remove();
    if (!moved) { S.selectedCardIds = []; updateCardSelection(); }
    else {
      S.inputMode = S.selectedCardIds.length === 1 ? "continue" : "new";
      renderDock();
    }
  };
  document.addEventListener("pointermove", move);
  document.addEventListener("pointerup", up);
}

function startLinkDrag(fromId, e) {
  const from = Store.card(fromId);
  if (!from) return;
  const group = $("#links-group");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("class", "link-temp");
  group.appendChild(path);
  const fromEl = getCardEl(fromId);
  const x1 = from.x + (from.w || 250);
  const y1 = from.y + cardHeight(from, fromEl) / 2;

  const move = (ev) => {
    const pt = toWorld(ev.clientX, ev.clientY);
    const dx = Math.max(40, Math.abs(pt.x - x1) / 2);
    path.setAttribute("d", "M" + x1 + " " + y1 + " C" + (x1 + dx) + " " + y1 + ", " + (pt.x - dx) + " " + pt.y + ", " + pt.x + " " + pt.y);
    $$("#cards-layer .card").forEach((el) => el.classList.remove("link-target"));
    const under = document.elementFromPoint(ev.clientX, ev.clientY);
    const t = under && under.closest ? under.closest(".card") : null;
    if (t && t.dataset.cardId !== fromId) t.classList.add("link-target");
  };
  const up = (ev) => {
    document.removeEventListener("pointermove", move);
    document.removeEventListener("pointerup", up);
    path.remove();
    $$("#cards-layer .card").forEach((el) => el.classList.remove("link-target"));
    const under = document.elementFromPoint(ev.clientX, ev.clientY);
    const t = under && under.closest ? under.closest(".card") : null;
    const toId = t ? t.dataset.cardId : null;
    const p = Store.project();
    if (!p) return;
    if (!toId || toId === fromId) return;
    if ((p.board.links || []).some((l) => l.from === fromId && l.to === toId)) {
      toast("这两张卡片已经连上了", "i-link");
      return;
    }
    Store.pushHistory();
    p.board.links.push({ id: uid("l"), from: fromId, to: toId });
    p.updated = "刚刚";
    Store.save();
    renderAll();
    toast("已建立连线", "i-link");
  };
  document.addEventListener("pointermove", move);
  document.addEventListener("pointerup", up);
}

function zoomAt(clientX, clientY, factor) {
  const p = Store.project();
  if (!p || !p.board.view) return;
  const v = p.board.view;
  const rect = $("#board-canvas").getBoundingClientRect();
  const cx = clientX - rect.left;
  const cy = clientY - rect.top;
  const ns = Math.min(2.2, Math.max(0.25, v.scale * factor));
  const wx = (cx - v.x) / v.scale;
  const wy = (cy - v.y) / v.scale;
  v.scale = Math.round(ns * 100) / 100;
  v.x = cx - wx * v.scale;
  v.y = cy - wy * v.scale;
  applyBoardTransform();
  Store.scheduleSave();
}
function zoomBy(factor) {
  const rect = $("#board-canvas").getBoundingClientRect();
  zoomAt(rect.left + rect.width / 2, rect.top + rect.height / 2, factor);
}
function resetZoom() {
  const p = Store.project();
  if (!p) return;
  p.board.view = null;
  ensureBoardView();
  applyBoardTransform();
  Store.save();
}

function onWheel(e) {
  if (S.view !== "workspace" || S.mode !== "board") return;
  if (e.target.closest && e.target.closest(".tree-list, .modal, .popover, .dock")) return;
  const p = Store.project();
  if (!p || !p.board.view) return;
  e.preventDefault();
  if (e.ctrlKey || e.metaKey) {
    zoomAt(e.clientX, e.clientY, Math.exp(-e.deltaY * 0.0016));
  } else {
    const v = p.board.view;
    v.x -= e.deltaX;
    v.y -= e.deltaY;
    applyBoardTransform();
    Store.scheduleSave();
  }
}

/* ---------------- 弹层：卡片 / 模型 / Agent / 节点 ---------------- */
function popItem(action, id, ico, title, sub, cls) {
  return '<button class="popover-item ' + (cls || "") + '" data-action="' + action + '" data-id="' + (id || "") + '">' +
    '<span class="pi-ico">' + icon(ico) + "</span>" +
    '<span class="pi-main"><b>' + esc(title) + "</b><i>" + esc(sub) + "</i></span></button>";
}

function openCardMenu(id, anchor) {
  const c = Store.card(id);
  if (!c) return;
  showPopover(anchor,
    '<div class="popover-label">卡片</div>' +
    popItem("open-card", id, "i-maximize", "打开卡片", "查看完整对话与工作剪影") +
    popItem("continue-card", id, "i-message", "继续对话", "在对话视图中继续追问") +
    popItem("branch-card", id, "i-branch", "创建分支", "从这张卡片长出新节点") +
    popItem("duplicate-card", id, "i-copy", "复制卡片", "保留一份副本") +
    popItem("mark-card", id, "i-bookmark", c.marked ? "取消标记" : "标记重点", c.marked ? "已标记" : "展开卡片时可见") +
    '<div class="popover-sep"></div>' +
    popItem("generate-one", id, "i-sparkles", "生成成果", "以这张卡片生成一份成果") +
    popItem("delete-card", id, "i-trash", "删除卡片", "可用 Ctrl+Z 撤销"),
    248
  );
}

function openModelPopover(anchor) {
  showPopover(anchor,
    '<div class="popover-label">模型</div>' +
    DB.models.map((m) =>
      '<button class="popover-item ' + (m.id === S.modelId ? "active" : "") + '" data-action="set-model" data-id="' + m.id + '">' +
        '<span class="pi-ico" style="background:' + m.color + '1f;color:' + m.color + '">' + esc(m.provider) + "</span>" +
        '<span class="pi-main"><b>' + esc(m.name) + "</b><i>" + esc(m.note) + "</i></span>" +
        (m.id === S.modelId ? icon("i-check", "pi-check") : "") +
      "</button>"
    ).join(""),
    258
  );
}

function openAgentPopover(anchor) {
  showPopover(anchor,
    '<div class="popover-label">智能体</div>' +
    DB.agents.map((a) =>
      '<button class="popover-item ' + (a.id === S.agentId ? "active" : "") + '" data-action="set-agent" data-id="' + a.id + '">' +
        '<span class="pi-ico" style="background:' + a.color + '1f;color:' + a.color + '">' + icon(a.icon) + "</span>" +
        '<span class="pi-main"><b>' + esc(a.name) + "</b><i>" + esc(a.note) + "</i></span>" +
        (a.id === S.agentId ? icon("i-check", "pi-check") : "") +
      "</button>"
    ).join(""),
    258
  );
}

function openNodeModePopover(anchor) {
  const p = Store.project();
  const sel = Store.selectedCards();
  const cards = (p.board.cards || []).filter((c) => (c.messages || []).length).slice(0, 6);
  showPopover(anchor,
    '<div class="popover-label">对话节点</div>' +
    popItem("set-input-mode", "new", "i-plus", "新对话", "在白板上新建一个独立节点") +
    popItem("set-input-mode", "continue", "i-message", "继续当前节点", sel.length ? "接在「" + sel[0].title + "」之后" : "先在白板上点选一张卡片") +
    popItem("set-input-mode", "branch", "i-branch", "新建分支", sel.length ? "从「" + sel[0].title + "」长出来" : "先在白板上点选一张卡片") +
    '<div class="popover-sep"></div><div class="popover-label">白板节点</div>' +
    (cards.length
      ? cards.map((c) =>
          '<button class="popover-item" data-action="pick-node" data-id="' + c.id + '">' +
            '<span class="pi-ico">' + icon(cardIcon(c)) + "</span>" +
            '<span class="pi-main"><b>' + esc(c.title) + "</b><i>" + esc((c.kicker || "节点") + " · " + ((c.messages || []).length) + " 条消息") + "</i></span>" +
          "</button>"
        ).join("")
      : '<div class="popover-label" style="text-transform:none;letter-spacing:0">白板上还没有对话节点</div>'),
    262
  );
}

/* ---------------- 卡片聚焦 / 对比 ---------------- */
function openCardFocus(id) {
  const c = Store.card(id);
  if (!c) return;
  S.selectedCardIds = [id];
  updateCardSelection();
  const msgs = c.messages || [];
  const body = msgs.length
    ? '<div class="chat-thread" style="gap:18px">' + msgs.map((m, i) => messageHTML(m, i, msgs.length)).join("") + "</div>"
    : '<div class="empty-state" style="border:0;background:transparent"><span class="es-ico">' + icon(cardIcon(c)) + "</span><b>" + esc(c.title) + "</b><p>" + esc(c.desc || "这张卡片还没有对话。") + "</p></div>";
  openModal(modalShell(
    esc(c.title),
    esc((c.kicker || (TYPE_META[c.type] || {}).label || "卡片") + " · " + (msgs.length ? msgs.length + " 条消息" : "暂无对话")),
    body,
    '<button class="btn sm" data-action="duplicate-card" data-id="' + c.id + '">' + icon("i-copy") + "复制</button>" +
    '<button class="btn sm" data-action="generate-one" data-id="' + c.id + '">' + icon("i-sparkles") + "生成成果</button>" +
    '<span class="spacer"></span>' +
    '<button class="btn sm" data-action="branch-card" data-id="' + c.id + '">' + icon("i-branch") + "分支</button>" +
    '<button class="btn sm primary" data-action="continue-card" data-id="' + c.id + '">' + icon("i-message") + "继续对话</button>",
    "wide tall"
  ));
}

async function compareSelection() {
  const cards = Store.selectedCards();
  if (cards.length < 2) {
    toast("至少选中两张卡片，才能做对比分析", "i-layers");
    return;
  }
  openModal(modalShell(
    "对比分析",
    "交给「批判者」交叉验证这 " + cards.length + " 张卡片，找出结论冲突与空白。",
    '<div class="selected-summary">' + cards.map((c) => '<span class="ss-chip">' + icon(cardIcon(c)) + esc(c.title) + "</span>").join("") + "</div>" +
    '<div id="compare-body"><div class="gen-loading"><span class="gl-ring"></span><b>正在交叉验证</b><i>对齐结论 · 找出冲突 · 给出判断</i></div></div>',
    '<span class="spacer"></span><button class="btn" data-action="close-modal">关闭</button>' +
    '<button class="btn primary" data-action="compare-to-result">' + icon("i-sparkles") + "生成对比成果</button>",
    "wide"
  ));

  let res = null;
  try {
    res = await Api.compareCards({ cards: cards });
  } catch (e) { res = null; }
  const body = $("#compare-body");
  if (!body) return;
  if (!res) {
    body.innerHTML = '<div class="empty-state" style="border:0;background:transparent"><b>对比没有完成</b><p>请稍后再试。</p></div>';
    return;
  }
  body.innerHTML =
    '<div class="result-doc">' + mdToHtml(res.text) + "</div>" +
    (res.sticker ? '<div class="sticker">' + res.sticker + "</div>" : "");
}

/* ---------------- 其他弹层 ---------------- */
function openUsageModal() {
  const u = S.usage;
  const t = u.today;
  const cell = (ico, num, unit, label) =>
    '<div class="stat-card"><span class="s-ico">' + icon(ico) + "</span>" +
    '<div class="s-num">' + num + "<small>" + unit + "</small></div>" +
    '<div class="s-label">' + label + "</div></div>";
  const rows = u.week.map((w) =>
    '<div class="usage-row" style="display:flex;align-items:center;gap:10px;padding:8px 4px;border-bottom:1px dashed var(--line);font-size:11px">' +
      '<span style="flex:0 0 52px;color:var(--ink-3)">' + esc(w.day) + "</span>" +
      '<span style="flex:0 0 40px;color:var(--ink-4)">' + esc(w.label) + "</span>" +
      '<span style="flex:1;display:flex;align-items:center;gap:6px"><i style="display:block;height:5px;border-radius:99px;background:var(--accent);width:' + Math.max(6, Math.round(w.rounds / 24 * 100)) + '%"></i></span>' +
      '<span style="flex:0 0 76px;text-align:right;font-family:var(--font-mono);color:var(--ink-3)">' + w.rounds + " 轮</span>" +
      '<span style="flex:0 0 72px;text-align:right;font-family:var(--font-mono);color:var(--ink-4)">' + fmtTokens(w.tokens) + "</span>" +
    "</div>"
  ).join("");
  openModal(modalShell(
    "用量日志",
    "统计来自本地记录，不会上传云端。",
    '<div class="stat-grid">' +
      cell("i-message", t.rounds, "轮", "今日对话") +
      cell("i-file", t.results, "份", "今日成果") +
      cell("i-coins", fmtTokens(t.tokens), "", "今日 Token") +
      cell("i-flame", t.streak, "天", "连续调研") +
    "</div>" +
    '<div class="field" style="margin-top:16px"><label>本周明细</label><div>' + rows + "</div></div>",
    '<span class="spacer"></span><button class="btn primary" data-action="close-modal">知道了</button>',
    "wide"
  ));
}

function doWebSearch(q) {
  const query = (q || "").trim();
  if (!query) return;
  S.lastWebQuery = query;
  S.webLoading = true;
  S.webError = null;
  renderRightPanel();
  Api.searchWeb(query).then((res) => {
    S.webLoading = false;
    if (res.code === 0) {
      S.webResults = res.data || [];
      S.webError = null;
    } else {
      S.webResults = [];
      S.webError = res.message || "搜索失败";
    }
    if (S.rightPanel === "web") renderRightPanel();
  });
}

function openWebSource(id) {
  /* 优先从真实搜索结果里找，其次回退到内置演示来源 */
  const real = (S.webResults || []).find((x) => x.id === id);
  if (real && real.link) {
    window.open(real.link, "_blank", "noopener,noreferrer");
    return;
  }
  const s = DB.webSources.find((x) => x.id === id);
  if (!s) { toast("这个来源已不在本次检索中", "i-globe"); return; }
  openModal(modalShell(
    esc(s.title),
    esc(s.domain) + " · 已读取",
    '<div class="result-doc"><p>' + esc(s.snippet) + "</p>" +
      "<blockquote>AI 已读取该网页，并把与当前问题相关的结论挂到了白板节点上。演示版本不打开外部网页。</blockquote></div>",
    '<span class="spacer"></span><button class="btn" data-action="close-modal">关闭</button>' +
    '<button class="btn primary" data-action="close-modal">' + icon("i-check") + "加入上下文</button>"
  ));
}

function openResetConfirm() {
  openModal(modalShell(
    "清空并重置演示",
    "这会删除本机上保存的全部项目、对话与成果。",
    '<div class="result-doc"><p>重置后，Eggist 会恢复为初始的演示数据。该操作不可撤销。</p>' +
      '<blockquote>如果你只是想重新看一遍初始状态，可以先导出本地快照。</blockquote></div>',
    '<span class="spacer"></span><button class="btn" data-action="close-modal">取消</button>' +
    '<button class="btn primary" data-action="reset-data-confirm" style="background:var(--red);border-color:var(--red)">' + icon("i-trash") + "确认清空</button>"
  ));
}

function exportSnapshot() {
  const payload = {
    app: "Eggist",
    version: "0.9.4",
    exportedAt: new Date().toISOString(),
    projects: Store.snapshotProjects(),
    usage: S.usage,
    notifications: S.notifications,
    modelId: S.modelId,
    agentId: S.agentId
  };
  const ok = downloadFile("eggist-snapshot-" + Date.now() + ".json", JSON.stringify(payload, null, 2), "application/json;charset=utf-8");
  toast(ok ? "本地快照已开始下载" : "导出失败，请稍后再试", ok ? "i-download" : "i-x");
}

/* ---------------- 文件附件 ---------------- */
function onFilesPicked(e) {
  const files = Array.from(e.target.files || []);
  files.forEach((f) => S.attachments.push({ name: f.name, size: f.size }));
  e.target.value = "";
  renderDock();
  if (files.length) toast("已添加 " + files.length + " 个附件（演示版不解析内容）", "i-paperclip");
}

/* ---------------- 动作分发 ---------------- */
function onClick(e) {
  if (!(e.target instanceof Element)) return;
  const actionEl = e.target.closest("[data-action]");
  if (actionEl) {
    e.preventDefault();
    handleAction(actionEl, e);
    return;
  }
  const jumpEl = e.target.closest("[data-jump]");
  if (jumpEl) {
    jumpTo(jumpEl.dataset.jump, jumpEl.dataset.id);
    return;
  }
  const navEl = e.target.closest("[data-nav]");
  if (navEl) {
    e.preventDefault();
    closePopover();
    S.sidebarOpen = false;
    setView(navEl.dataset.nav === "home" ? "home" : "workspace");
    return;
  }
  const modeEl = e.target.closest(".mode-btn[data-mode]");
  if (modeEl) { setMode(modeEl.dataset.mode); return; }
  const sectionEl = e.target.closest("[data-section]");
  if (sectionEl) {
    S.sidebarOpen = false;
    openSection(sectionEl.dataset.section);
    return;
  }
  const projectRow = e.target.closest("[data-project-row]");
  if (projectRow) {
    closePopover();
    S.sidebarOpen = false;
    if (projectRow.dataset.projectRow !== S.activeProjectId) openProject(projectRow.dataset.projectRow);
    else renderAll();
    return;
  }
  const toolEl = e.target.closest("[data-tool]");
  if (toolEl) { setTool(toolEl.dataset.tool); return; }
  const filterEl = e.target.closest("[data-filter]");
  if (filterEl) {
    S.resultFilter = filterEl.dataset.filter;
    renderResults();
    return;
  }
  const genTypeEl = e.target.closest("[data-gen-type]");
  if (genTypeEl) {
    S.genType = genTypeEl.dataset.genType;
    $$("#modal-root .gen-type").forEach((b) => b.classList.toggle("active", b.dataset.genType === S.genType));
    const titleEl = $("#gen-title");
    const cards = Store.selectedCards();
    if (titleEl && cards.length) titleEl.value = (cards[0].title || "未命名调研") + " · " + S.genType;
    return;
  }
  const resultEl = e.target.closest("[data-result-id]");
  if (resultEl) { openResultPreview(resultEl.dataset.resultId); return; }
  const folderEl = e.target.closest(".card.type-folder");
  if (folderEl) { openSection("results"); return; }
}

function handleAction(el) {
  const action = el.dataset.action;
  const id = el.dataset.id;
  const p = Store.project();

  switch (action) {
    /* 侧栏与导航 */
    case "toggle-sidebar":
      S.sidebarCollapsed = !S.sidebarCollapsed;
      S.sidebarOpen = false;
      renderSidebar();
      Store.save();
      break;
    case "new-project":
      openNewProjectModal();
      break;
    case "toggle-project":
      toggleProject(id);
      break;
    case "open-usage":
      openUsageModal();
      break;
    case "open-updates":
      openUpdatesModal();
      break;
    case "open-settings":
      openSettingsModal();
      break;
    case "recheck-proxy":
      Api.setProxyStatus(null);
      Api.checkProxy(true).then((ok) => {
        const el = $("#ai-status");
        if (el) el.innerHTML = renderAiStatus(ok);
        toast(ok ? "已连接真实 DeepSeek" : "代理未启动，已切换演示模式", ok ? "i-check" : "i-x");
      });
      break;

    /* 顶栏 */
    case "open-search":
      closePopover();
      openSearch();
      break;
    case "open-web":
      closePopover();
      S.rightPanel = S.rightPanel === "web" ? null : "web";
      if (S.rightPanel === "web") {
        const sel = Store.selectedCards();
        if (sel.length) S.lastWebQuery = sel[0].title;
        S.webLoading = true;
        S.webResults = S.webResults || [];
        S.webError = null;
        renderRightPanel();
        Api.searchWeb(S.lastWebQuery).then((res) => {
          S.webLoading = false;
          if (res.code === 0) {
            S.webResults = res.data || [];
            S.webError = null;
          } else {
            S.webResults = [];
            S.webError = res.message || "搜索失败";
          }
          if (S.rightPanel === "web") renderRightPanel();
        });
      }
      renderRightPanel();
      break;
    case "open-notify":
      closePopover();
      S.rightPanel = S.rightPanel === "notify" ? null : "notify";
      renderRightPanel();
      break;
    case "close-right":
      S.rightPanel = null;
      renderRightPanel();
      break;
    case "read-all-notify":
      S.notifications.forEach((n) => { n.unread = false; });
      updateNotifyDot();
      renderRightPanel();
      Store.save();
      toast("通知已全部标记为已读", "i-check");
      break;

    /* 白板视图 */
    case "zoom-in":
      zoomBy(1.15);
      break;
    case "zoom-out":
      zoomBy(1 / 1.15);
      break;
    case "zoom-reset":
      resetZoom();
      break;
    case "undo":
      if (Store.undo()) { Store.save(); renderAll(); toast("已撤销", "i-undo"); }
      else toast("没有可撤销的操作", "i-undo");
      break;
    case "redo":
      if (Store.redo()) { Store.save(); renderAll(); toast("已重做", "i-redo"); }
      else toast("没有可重做的操作", "i-redo");
      break;
    case "toggle-more-tools":
      showPopover(el,
        '<div class="popover-label">更多工具</div>' +
        popItem("tool-insert", "sticky", "i-sticky", "便签", "快速记下一句话") +
        popItem("tool-insert", "text", "i-type", "文本", "在白板上写一段说明") +
        popItem("tool-insert", "frame", "i-frame", "画框", "框住一组相关卡片") +
        '<div class="popover-sep"></div>' +
        popItem("open-web", "", "i-globe", "联网预览", "让 AI 读取网页并整理"),
        220
      );
      break;
    case "tool-insert": {
      const rect = $("#board-canvas").getBoundingClientRect();
      createToolCard(id, rect.left + rect.width / 2, rect.top + rect.height / 2);
      closePopover();
      break;
    }

    /* 卡片 */
    case "card-menu":
      closePopover();
      openCardMenu(id, el);
      break;
    case "cycle-expand":
      cycleExpand(id);
      break;
    case "branch-card": {
      const c = Store.card(id);
      const dir = el.classList.contains("top") ? "top" : "bottom";
      createBranchFrom(c, dir);
      break;
    }
    case "open-card":
      closePopover();
      openCardFocus(id);
      break;
    case "continue-card": {
      const c = Store.card(id);
      if (!c) break;
      closePopover();
      S.selectedCardIds = [id];
      S.activeChatCardId = c.id;
      S.inputMode = "continue";
      S.mode = "chat";
      S.view = "workspace";
      closeModal();
      renderAll();
      focusDock();
      break;
    }
    case "duplicate-card":
      dupAndRefresh(id);
      break;
    case "mark-card":
      closePopover();
      markCard(id);
      break;
    case "delete-card":
      closePopover();
      deleteById(id);
      break;
    case "generate-one":
      closePopover();
      S.selectedCardIds = id ? [id] : S.selectedCardIds;
      updateCardSelection();
      openGenerateModal();
      break;

    /* 选择栏 */
    case "generate":
      openGenerateModal();
      break;
    case "compare":
      compareSelection();
      break;
    case "compare-to-result":
      S.genType = "竞品报告";
      closeModal();
      setTimeout(openGenerateModal, 80);
      break;
    case "chat-from-selection": {
      const cards = Store.selectedCards();
      if (!cards.length) { toast("先点选几张卡片作为上下文", "i-pointer"); break; }
      const nc = createChatCard({ title: "关于「" + cards[0].title + "」的新对话" });
      S.activeChatCardId = nc.id;
      S.mode = "chat";
      S.view = "workspace";
      S.inputMode = "continue";
      Store.save();
      renderAll();
      focusDock();
      toast("已带着 " + cards.length + " 张卡片的上下文开始新对话", "i-message");
      break;
    }
    case "clear-selection":
      S.selectedCardIds = [];
      S.inputMode = "new";
      updateCardSelection();
      break;
    case "delete-selected":
      deleteSelected();
      break;

    /* 输入区 */
    case "send":
      sendMessage();
      break;
    case "attach":
      $("#file-input").click();
      break;
    case "remove-attach": {
      const idx = Number(el.dataset.idx != null ? el.dataset.idx : id);
      if (!isNaN(idx)) S.attachments.splice(idx, 1);
      renderDock();
      break;
    }
    case "toggle-newchat":
      S.inputMode = S.inputMode === "new" ? (Store.selectedCards().length ? "continue" : "new") : "new";
      S.newChatMode = S.inputMode === "new";
      renderDock();
      break;
    case "node-mode":
      closePopover();
      openNodeModePopover(el);
      break;
    case "set-input-mode": {
      if ((id === "continue" || id === "branch") && !Store.selectedCards().length) {
        toast("先在白板上点选一张卡片，再接上对话", "i-pointer");
        closePopover();
        break;
      }
      S.inputMode = id;
      closePopover();
      renderDock();
      focusDock();
      break;
    }
    case "pick-node": {
      S.selectedCardIds = [id];
      S.inputMode = "continue";
      closePopover();
      updateCardSelection();
      toast("已选择节点「" + (Store.card(id) || {}).title + "」", "i-message");
      focusDock();
      break;
    }
    case "pick-model":
      closePopover();
      openModelPopover(el);
      break;
    case "pick-agent":
      closePopover();
      openAgentPopover(el);
      break;
    case "set-model": {
      S.modelId = id;
      Store.save();
      closePopover();
      renderDock();
      renderBoard();
      toast("已切换模型：" + Store.model(id).name, "i-bot");
      break;
    }
    case "set-agent": {
      S.agentId = id;
      Store.save();
      closePopover();
      renderDock();
      toast("已切换智能体：" + Store.agent(id).name, "i-sparkles");
      break;
    }
    case "quick":
      quickStart(el.dataset.text || "");
      break;

    /* 对话 */
    case "toggle-steps": {
      const box = el.closest(".steps");
      if (box) box.classList.toggle("collapsed");
      break;
    }
    case "open-web-source":
      openWebSource(id);
      break;
    case "web-search-submit": {
      const inp = $("#web-search-input");
      doWebSearch(inp ? inp.value : "");
      break;
    }
    case "to-board":
    case "back-to-board":
      S.view = "workspace";
      S.mode = "board";
      renderAll();
      requestAnimationFrame(() => { applyBoardTransform(); updateLinks(); updateMinimap(); });
      break;
    case "open-chat":
      openChatById(id);
      break;

    /* 结果 */
    case "open-result":
      openResultPreview(id);
      break;
    case "export-md":
      exportMarkdown(id);
      break;
    case "export-pdf":
      exportPDF(id);
      break;
    case "share":
      shareResult(id);
      break;
    case "star-result":
      toggleStar(id);
      break;

    /* 弹层 */
    case "close-modal":
      closeModal();
      break;
    case "gen-confirm":
      runGenerate();
      break;
    case "create-project":
      createProjectFromModal();
      break;
    case "export-snapshot":
      exportSnapshot();
      break;
    case "reset-data":
      openResetConfirm();
      break;
    case "reset-data-confirm":
      Store.reset();
      break;

    default:
      break;
  }
}

function dupAndRefresh(id) {
  closePopover();
  closeModal();
  duplicateCard(id);
}

function quickStart(text) {
  if (!text) return;
  const p = Store.project();
  if (!p) return;
  S.mode = "chat";
  S.view = "workspace";
  const nc = createChatCard({ title: text.slice(0, 18) });
  S.activeChatCardId = nc.id;
  S.draft = text;
  renderAll();
  sendMessage(text);
}

function openChatById(id) {
  const p = Store.project();
  if (!p) return;
  const chat = (p.chats || []).find((h) => h.id === id);
  if (!chat) return;
  if (chat.cardId && Store.card(chat.cardId)) {
    S.view = "workspace";
    S.mode = "chat";
    S.activeChatCardId = chat.cardId;
    S.inputMode = "continue";
    S.selectedCardIds = [chat.cardId];
    renderAll();
    focusDock();
  } else {
    toast("这条对话只保留了历史摘要", "i-clock");
  }
}

async function createProjectFromModal() {
  const nameEl = $("#np-name");
  const descEl = $("#np-desc");
  const name = (nameEl ? nameEl.value : "").trim();
  if (!name) {
    toast("先给项目起个名字", "i-edit");
    if (nameEl) nameEl.focus();
    return;
  }
  let res = null;
  try { res = await Api.createProject(name); } catch (e) { res = null; }
  const np = res && res.data ? res.data : {
    id: uid("p"), name: name, desc: "从一句话开始，长出一张调研地图",
    icon: "i-folder", updated: "刚刚", board: { view: null, cards: [], links: [] }, chats: [], results: []
  };
  if (descEl && descEl.value.trim()) np.desc = descEl.value.trim();
  np.board = np.board || { view: null, cards: [], links: [] };
  np.board.cards = np.board.cards || [];
  np.board.links = np.board.links || [];
  np.chats = np.chats || [];
  np.results = np.results || [];
  S.projects.push(np);
  S.activeProjectId = np.id;
  openProjects[np.id] = true;
  closeModal();
  Store.save();
  openProject(np.id);
  toast("项目「" + np.name + "」已创建", "i-check");
}

/* ---------------- 输入 / 键盘 ---------------- */
function onInput(e) {
  const el = e.target;
  if (!el) return;
  if (el.id === "dock-input") {
    S.draft = el.value;
    el.style.height = "auto";
    el.style.height = Math.min(132, el.scrollHeight || 28) + "px";
    return;
  }
  if (el.id === "search-input") {
    S.searchQuery = el.value;
    renderSearchResults(el.value);
  }
}

function onKeyDown(e) {
  const tag = (e.target.tagName || "").toLowerCase();
  const typing = tag === "input" || tag === "textarea" || e.target.isContentEditable;
  const mod = e.ctrlKey || e.metaKey;

  if (e.key === "Escape") {
    if ($("#search-overlay").classList.contains("open")) { closeSearch(); return; }
    if ($("#modal-root").classList.contains("open")) { closeModal(); return; }
    closePopover();
    if (S.selectedCardIds.length) { S.selectedCardIds = []; updateCardSelection(); }
    return;
  }
  if (mod && e.key.toLowerCase() === "f") {
    e.preventDefault();
    openSearch();
    return;
  }
  if (mod && e.key.toLowerCase() === "b") {
    e.preventDefault();
    S.sidebarCollapsed = !S.sidebarCollapsed;
    renderSidebar();
    Store.save();
    return;
  }
  if (!typing && mod && e.key.toLowerCase() === "z") {
    e.preventDefault();
    if (e.shiftKey) {
      if (Store.redo()) { Store.save(); renderAll(); toast("已重做", "i-redo"); }
    } else if (Store.undo()) {
      Store.save();
      renderAll();
      toast("已撤销", "i-undo");
    }
    return;
  }
  if (!typing && mod && e.key.toLowerCase() === "y") {
    e.preventDefault();
    if (Store.redo()) { Store.save(); renderAll(); toast("已重做", "i-redo"); }
    return;
  }

  if (typing) {
    if (e.key === "Enter" && !e.shiftKey && e.target.id === "dock-input") {
      e.preventDefault();
      sendMessage();
      return;
    }
    if (e.key === "Enter" && e.target.id === "search-input") {
      const first = $("#search-results [data-jump]");
      if (first) first.click();
      return;
    }
    if (e.key === "Enter" && e.target.id === "np-name") {
      createProjectFromModal();
      return;
    }
    return;
  }

  if (e.key === "Delete" || e.key === "Backspace") {
    if (S.view === "workspace" && S.mode === "board" && S.selectedCardIds.length) {
      e.preventDefault();
      deleteSelected();
    }
    return;
  }
  if (S.view !== "workspace" || S.mode !== "board") return;
  const key = e.key.toLowerCase();
  if (key === "v") setTool("select");
  else if (key === "h") setTool("hand");
  else if (key === "s") setTool("sticky");
  else if (key === "a") setTool("arrow");
  else if (key === "c") setTool("chat");
  else if (key === "f") setTool("frame");
  else if (key === "r") setTool("shape");
  else if (key === "t") setTool("text");
}

/* ---------------- 启动 ---------------- */
function bindEvents() {
  document.addEventListener("click", onClick);
  document.addEventListener("input", onInput);
  document.addEventListener("keydown", onKeyDown);

  const canvas = $("#board-canvas");
  if (canvas) {
    canvas.addEventListener("pointerdown", onCanvasPointerDown);
    canvas.addEventListener("wheel", onWheel, { passive: false });
    canvas.addEventListener("contextmenu", (e) => {
      const cardEl = e.target.closest(".card");
      if (cardEl) { e.preventDefault(); openCardMenu(cardEl.dataset.cardId, cardEl); }
    });
    canvas.addEventListener("dblclick", (e) => {
      if (e.target.closest("[data-action]")) return;
      const cardEl = e.target.closest(".card");
      if (cardEl) openCardFocus(cardEl.dataset.cardId);
    });
  }
  const fileInput = $("#file-input");
  if (fileInput) fileInput.addEventListener("change", onFilesPicked);

  window.addEventListener("resize", () => {
    requestAnimationFrame(() => { updateLinks(); updateMinimap(); });
  });

  window.__onSaved = () => {
    const t = $("#save-text");
    if (t) t.textContent = "已保存到本地";
  };
}

function boot() {
  // 清理上次未完成的生成状态
  (S.projects || []).forEach((p) => {
    ((p.board && p.board.cards) || []).forEach((c) => { c.thinking = false; });
  });
  S.generating = false;
  bindEvents();
  renderAll();
  if (S.view === "workspace" && S.mode === "board") {
    requestAnimationFrame(() => {
      ensureBoardView();
      applyBoardTransform();
      updateLinks();
      updateMinimap();
    });
  }
  setTimeout(() => {
    toast("提示：框选卡片即可生成成果，Ctrl+F 随时找回 IDEA", "i-sparkles");
  }, 800);
}

boot();
