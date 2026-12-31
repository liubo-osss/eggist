/* =========================================================
   app.js · 渲染与交互
   ========================================================= */
const S = Store.state;
const chatTurns = new Map();
const chatQueues = new Map();
let boardDragSession = null;
let boardRenderPending = false;

function deferBoardPaintDuringDrag() {
  if (!boardDragSession) return false;
  if (boardDragSession.project !== Store.project() || S.view !== 'workspace' || S.mode === 'chat') {
    boardDragSession.finish();
    return false;
  }
  boardRenderPending = true;
  return true;
}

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
function boardAnswerPreview(text) {
  const characters = Array.from(stripMd(text));
  return characters.slice(0, 20).join("") + (characters.length > 20 ? "…" : "");
}
function uid(prefix) {
  return prefix + "_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
}

/* Project business integration owns its controls and storage. */
const businessCatalogs = new Map();
const composerMotions = new WeakMap();
let projectPicker, businessPaintFrame;
const businessPaintQueue = new Map();
const businessAI = window.ProjectAI?.create({
  contains: (p, c) => S.projects.includes(p) && p.board.cards.includes(c),
  onChange(p, card) {
    const final = card.finalTurn || (p.board.finalTurn?.cardId===card.id ? p.board.finalTurn : null);
    const pending = card.messages?.findLast(m => m.pending);
    if (final?.cardId === card.id && final.awaitingReply && pending && pending.id !== final.afterMessageId) setBoardFinalReply(p, card, pending);
    for (const m of card.messages||[]) if(m.projectAI&&m.titleAutoEligible&&!m.pending) scheduleReplySummary(p,card,m);
    syncChatEntry(card, p);
    Store.scheduleSave();
    businessPaintQueue.set(p.id + ":" + card.id, {p, card});
    if (businessPaintFrame) return;
    businessPaintFrame = requestAnimationFrame(() => {
      businessPaintFrame = null;
      for (const {p, card} of businessPaintQueue.values()) {
        if (Store.project() !== p || S.view !== "workspace" || !p.board.cards.includes(card)) continue;
        renderSidebar();
        const node = getCardEl(card.id);
        if (card.type === "work" && node) {
          node.dataset.workStatus = card.aiStatus || "idle";
          node.querySelector(".pa-orbit")?.classList.toggle("is-running", card.aiStatus === "running");
          const label = node.querySelector(".pa-work-head>span:nth-child(2)");
          if (label) label.textContent = businessStatus(card);
          const title = node.querySelector(".pa-work-title"); if (title) title.textContent = card.title;
          const item = node.querySelector(".pa-work-item>span:last-child");
          if (item) item.textContent = card.aiItem ? ProjectAI.itemSummary(card.aiItem) : businessStatus(card);
        } else if (S.mode !== "chat") renderBoard();
        if (S.mode !== "board" && S.activeChatCardId === card.id) renderChat();
        updateSendAvailability();
      }
      businessPaintQueue.clear(); updateBusinessTimes();
    });
  }
});
function businessStatus(card) {
  return ({idle:"尚未开始",starting:"正在连接",running:"进行中",approval:"等待审批",stopping:"正在停止",reconciling:"正在核对",completed:"已完成",failed:"执行失败",interrupted:"已停止"})[card.aiStatus] || "尚未开始";
}
function businessSelection() {
  return S.aiSelection || {kind:"chat",provider:"deepseek",modelId:S.modelId,effort:null};
}
function rememberBusinessSelection(selection) {
  S.aiSelection = {...selection};
  const p = Store.project(); if (p) {p.aiSelection = {...selection};(p.composerSelections ||= {})[selection.kind]={...selection};}
  if(selection.kind==="work")WorkBoard.configureComposer({modelId:selection.modelId,effort:selection.effort});
  if (selection.provider === "deepseek") S.modelId = selection.modelId;
  Store.save();
}
function businessCatalog(p = Store.project(), kind = businessSelection().kind) {
  if(kind==="work")return WorkBoard.composerCatalog(p);
  return businessCatalogs.get(p?.id + ":" + kind);
}
function refreshBusinessModels(p = Store.project(), kind = businessSelection().kind, force = false) {
  if (!p || !businessAI) return;
  if(kind==="work"){
    const id=WorkBoard.composerConfig(p).workProjectId;
    return WorkBoard.refreshComposerContext(p,force).then(data=>{
      if(!data||Store.project()!==p||businessSelection().kind!=="work"||WorkBoard.composerConfig(p).workProjectId!==id)return;
      const current=businessSelection(),valid=data.models.data.some(m=>m.id===current.modelId);
      rememberBusinessSelection(ProjectModelPicker.normalizeSelection(valid?current:{...current,modelId:"",effort:null},data.models,S.availableModels));
    }).catch(()=>{}).finally(()=>{
      if(Store.project()!==p||businessSelection().kind!=="work"||WorkBoard.composerConfig(p).workProjectId!==id)return;
      projectPicker?.update({selection:businessSelection(),models:businessCatalog()?.models||{data:[]},deepseekModels:S.availableModels});updateBusinessPermission();updateSendAvailability();
    });
  }
  const key = p.id + ":" + kind, old = businessCatalogs.get(key);
  if (old?.pending || (!force && old && Date.now() - old.at < 30000)) return old?.pending;
  const entry = {at:Date.now(), models:old?.models || {data:[]}};
  businessCatalogs.set(key,entry);
  entry.pending = businessAI.context(p,kind,force).then(data => {
    Object.assign(entry, data); delete entry.error;
    if (Store.project() === p && businessSelection().kind === kind) {
      let selection = businessSelection();
      if (selection.provider === "chatgpt" && !selection.modelId) {
        const preset = ProjectModelPicker.buildPresets(data.models)[0];
        selection = {...selection,...preset};
      }
      rememberBusinessSelection(ProjectModelPicker.normalizeSelection(selection, data.models, S.availableModels));
    }
  }).catch(error => {entry.error = error.message;}).finally(() => {
    delete entry.pending;
    if (Store.project() === p && S.view === "workspace" && businessSelection().kind === kind) {
      projectPicker?.update({selection:businessSelection(),models:entry.models,deepseekModels:S.availableModels});
      updateBusinessPermission();
    }
  });
  return entry.pending;
}
function updateBusinessTimes() {
  for (const el of document.querySelectorAll('#view-workspace [data-topic-time]')) {
    const card = Store.card(el.dataset.topicTime); if (card) el.textContent = ProjectAI.formatTime(card.aiTiming);
  }
}
function finishComposerMotion(dock) {
  const motion=composerMotions.get(dock);if(!motion)return;
  composerMotions.delete(dock);motion.height.cancel();motion.ghost?.remove();
  dock.style.overflow=motion.overflow;
  dock.removeEventListener('pointerdown',motion.interrupt,true);
  dock.removeEventListener('focusin',motion.interrupt,true);
}
function captureComposerMotion() {
  const dock=document.querySelector('#view-workspace .unified-composer:has(#dock-input)');
  if(!dock||typeof dock.animate!=='function'||matchMedia('(prefers-reduced-motion: reduce)').matches||!dock.getBoundingClientRect().height)return null;
  const footer=dock.querySelector('.dock-work-footer');
  return {dock,height:dock.getBoundingClientRect().height,footer:footer&&!footer.hidden?footer.cloneNode(true):null};
}
function playComposerMotion(before) {
  if(!before)return;
  const dock=before.dock;if(!dock.isConnected)return;
  const height=dock.getBoundingClientRect().height;
  if(Math.abs(height-before.height)<1)return;
  const overflow=dock.style.overflow;dock.style.overflow='hidden';
  const transition=dock.animate([{height:before.height+'px'},{height:height+'px'}],{duration:260,easing:'cubic-bezier(.22,1,.36,1)'});
  const motion={height:transition,overflow,ghost:null,interrupt:()=>finishComposerMotion(dock)};
  composerMotions.set(dock,motion);
  const footer=dock.querySelector('.dock-work-footer');
  if(footer&&!footer.hidden)footer.animate([{opacity:0,transform:'translateY(4px)'},{opacity:1,transform:'translateY(0)'}],{duration:190,delay:45,easing:'ease-out',fill:'backwards'});
  else if(before.footer){
    const ghost=before.footer;ghost.setAttribute('aria-hidden','true');ghost.inert=true;
    ghost.querySelectorAll('[id]').forEach(el=>el.removeAttribute('id'));
    Object.assign(ghost.style,{position:'absolute',left:'0',right:'0',bottom:'0',margin:'0',pointerEvents:'none'});
    ghost.dataset.composerExit='';dock.append(ghost);motion.ghost=ghost;
    ghost.animate([{opacity:1,transform:'translateY(0)'},{opacity:0,transform:'translateY(3px)'}],{duration:120,easing:'ease-out',fill:'forwards'});
  }
  dock.addEventListener('pointerdown',motion.interrupt,true);dock.addEventListener('focusin',motion.interrupt,true);
  transition.onfinish=()=>{if(composerMotions.get(dock)===motion)finishComposerMotion(dock);};
}
function switchBusinessKind(kind) {
  const p=Store.project(),current=businessSelection();if(!p)return;
  const before=current.kind!==kind?captureComposerMotion():null;
  if(current.kind!==kind)(p.composerSelections ||= {})[current.kind]={...current};
  const cfg=WorkBoard.composerConfig(p),models=businessCatalog(p,kind)?.models||{data:[]};
  const selection=kind==="work"?{kind,provider:"chatgpt",modelId:cfg.modelId||"",effort:cfg.effort||null}:
    p.composerSelections?.chat||{kind:"chat",provider:"deepseek",modelId:S.modelId,effort:null};
  rememberBusinessSelection(ProjectModelPicker.normalizeSelection(selection,models,S.availableModels));
  renderDock();playComposerMotion(before);
  refreshBusinessModels(p,kind);
}
function updateBusinessPermission() {
  const select=$("#project-ai-permission");if(!select)return;
  const work=businessSelection().kind==="work",dock=select.closest('.unified-composer'),cfg=WorkBoard.composerConfig(),catalog=businessCatalog();
  if(dock)dock.dataset.businessKind=work?'work':'chat';
  const footer=dock?.querySelector('.dock-work-footer');if(footer)footer.hidden=!work;
  const modes=catalog?.health?.allowedSandboxModes || ["read-only"];
  const html=modes.map(mode=>'<option value="'+esc(mode)+'">'+(mode==="workspace-write"?'项目内修改':'只读')+'</option>').join('');
  if(select.innerHTML!==html)select.innerHTML=html;
  select.value=modes.includes(cfg.sandbox)?cfg.sandbox:(catalog?.health?.defaults?.sandbox||modes[0]);
  if(work&&catalog?.health&&cfg.sandbox!==select.value)WorkBoard.configureComposer({sandbox:select.value});
  const project=dock?.querySelector('.dock-project');
  if(project){project.querySelector('span').textContent=cfg.name||catalog?.project?.name||"选择项目";project.title=cfg.cwd||catalog?.project?.cwd||"选择已导入的工作项目";}
  const input=dock?.querySelector('.dock-input');if(input)input.placeholder=work?"描述这项工作…":composerCard()?"继续追问，或换一个模型验证…":"今天我们要调研些什么？";
  const error=dock?.querySelector('.pa-model-error');if(error){error.textContent=catalog?.error||'';error.hidden=!catalog?.error;}
}
function createWorkCard(opts = {}) {
  WorkBoard.openWorkPicker({point:opts.point,sourceIds:opts.from?[opts.from.id]:[]});return null;
}
function legacyCreateWorkCard(opts = {}) {
  const source = opts.from;
  const card = createChatCard({point:opts.point, title:opts.title || "新的 Work"});
  if (!card) return null;
  Object.assign(card,{type:"work",w:284,chatThread:false,kicker:"Work",aiStatus:"idle",model:"",aiTiming:{elapsedMs:0,activeSince:null}});
  if (source) card.boardContext = [source.title,source.desc,...(source.messages || []).map(m => m.text)].filter(Boolean).join("\n\n");
  const previous = businessSelection();
  rememberBusinessSelection({kind:"work",provider:"chatgpt",modelId:previous.provider === "chatgpt" ? previous.modelId : "",effort:previous.provider === "chatgpt" ? previous.effort : null});
  syncChatEntry(card); Store.save(); refreshBusinessModels(Store.project(),"work");
  return card;
}
function newWorkFromSelection() {
  const sources=boardContextCards();closeModal();closePopover();WorkBoard.openWorkPicker({sourceIds:sources.map(c=>c.id)});return;
}
function legacyNewWorkFromSelection() {
  const cards = boardContextCards();
  Store.pushHistory();
  const card = createWorkCard({from:cards[0],title:cards[0] ? "关于「"+cards[0].title+"」的 Work" : "新的 Work"});
  if (card && cards.length > 1) card.boardContext = cards.map(c => [c.title,c.desc,...(c.messages || []).map(m=>m.text)].filter(Boolean).join("\n")).join("\n\n");
  closeModal(); closePopover(); renderAll(); focusDock();
}
async function sendBusinessTurn(card,p,text,attachments,selection,useDraft) {
  const originalDraft = S.draft, originalAttachments = S.attachments;
  const sentDraftVersion=card.composerDraft?.version || 0;
  const inheritedImages = !card.aiBinding?.threadId && card.branchFrom ? branchDisplayMessages(card).filter(m => !(card.messages || []).includes(m)).flatMap(m => m.attachments || []).filter(a => a.type === 'image') : [];

  if (card.type !== "work") {
    const previous = card.finalTurn || (p.board.finalTurn?.cardId===card.id ? p.board.finalTurn : null);
    writeTopicFinalTurn(p,card,{cardId:card.id,text,awaitingReply:true,afterMessageId:card.messages?.at(-1)?.id,
      anchorMessageId:previous?.cardId === card.id && !previous.messageId ? previous.anchorMessageId : boardContinuationAnchor(card)});
  }
  renderAll();
  try {await businessAI.send(card,p,text,attachments,{inheritedImages,...selection,sandbox:p.aiSandbox,onAccepted() {
    const unchanged=(card.composerDraft?.version || 0)===sentDraftVersion &&
      (!card.composerDraft || (card.composerDraft.text===originalDraft && JSON.stringify(card.composerDraft.attachments)===JSON.stringify(originalAttachments)));
    if (useDraft && unchanged) {card.composerDraft={text:'',attachments:[],version:sentDraftVersion+1};Store.scheduleSave();}
    if (useDraft && unchanged && Store.project() === p && composerCard() === card && S.draft === originalDraft && JSON.stringify(S.attachments)===JSON.stringify(originalAttachments)) {
      S.draft="";S.attachments=[];Store.saveDraft();
      const input=$("#dock-input");if(input){input.value="";input.style.height="28px";}
      $(".attach-row",$("#view-workspace"))?.remove();updateSendAvailability();
    }
  }});}
  catch (error) {
    toast(error.message,"i-x");
  }
}

/* 轻量 Markdown → HTML */
function mdToHtml(md,workLookup) {
  const template = document.createElement('template');
  template.innerHTML = marked.parse(String(md || ''), {gfm:true,breaks:false,async:false});
  const allowed = new Set(['P','BR','STRONG','EM','DEL','CODE','PRE','BLOCKQUOTE','UL','OL','LI',
    'H1','H2','H3','H4','H5','H6','HR','A','IMG','TABLE','THEAD','TBODY','TR','TH','TD']);
  for (const el of [...template.content.querySelectorAll('*')]) {
    if(el.tagName==='IMG'){const wrap=document.createElement('span');wrap.innerHTML=ContentUI.imageHTML({url:el.getAttribute('src'),name:el.getAttribute('alt')||'回复图片'});el.replaceWith(...wrap.childNodes);continue;}
    if (!allowed.has(el.tagName)) {
      if (['SCRIPT','STYLE','IFRAME','OBJECT','SVG','MATH'].includes(el.tagName)) el.remove();
      else el.replaceWith(...el.childNodes);
      continue;
    }
    const href = el.tagName === 'A' ? el.getAttribute('href') : null;
    const start = el.tagName === 'OL' ? el.getAttribute('start') : null;
    for (const attr of [...el.attributes]) el.removeAttribute(attr.name);
    if (href && /^(https?:|mailto:)/i.test(href)) {
      el.setAttribute('href',href);el.setAttribute('target','_blank');el.setAttribute('rel','noopener noreferrer');
      el.setAttribute('title',href);
      if (/^https?:\/\//i.test(el.textContent.trim())) {
        try {el.textContent = new URL(href).hostname.replace(/^www\./,'');} catch {}
      }
    }
    if (start && /^\d+$/.test(start)) el.setAttribute('start',start);
  }
  if(workLookup)window.WorkReader?.linkSources?.(template.content,workLookup);
  return template.innerHTML;
}

/* ---------------- 浮层工具 ---------------- */
function toast(msg, ico = "i-check") {
  const root = $("#toast-root");
  const el = document.createElement("div");
  el.className = "toast";
  el.innerHTML = icon(ico) + "<span>" + esc(msg) + "</span>";
  while (root.childElementCount >= 2) root.firstElementChild.remove();
  root.appendChild(el);
  setTimeout(() => {
    el.classList.add("out");
    setTimeout(() => el.remove(), 230);
  }, 2400);
}

function openModal(html, cls = "") {
  const root = $("#modal-root");
  delete root.dataset.workTaskId;
  root.innerHTML = '<div class="modal ' + cls + '">' + html + "</div>";
  root.classList.add("open");
  root.setAttribute("aria-hidden", "false");
  // 点击遮罩关闭
  root.onclick = (e) => { if (e.target === root) closeModal(); };
}
function closeModal() {
  const root = $("#modal-root");
  delete root.dataset.workTaskId;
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
  root.innerHTML = '<div class="popover" style="min-width:min(' + width + 'px, calc(100vw - 26px))">' + html + "</div>";
  root.style.left = "10px";
  root.classList.add("open");
  root.setAttribute("aria-hidden", "false");
  const rect = anchor.getBoundingClientRect();
  const pop = $(".popover", root);
  const ph = pop.offsetHeight || 200;
  const left = Math.min(rect.left, window.innerWidth - pop.offsetWidth - 16);
  let top = rect.bottom + 6;
  if (top + ph > window.innerHeight - 12) top = Math.max(12, rect.top - ph - 6);
  root.style.left = Math.max(10, left) + "px";
  root.style.top = top + "px";
  popoverAnchor = anchor;
  setTimeout(() => {
    if (popoverAnchor === anchor) document.addEventListener("pointerdown", onPopoverOutside, true);
  }, 0);
}
function closePopover(restoreFocus = false) {
  const root = $("#popover-root");
  const anchor = popoverAnchor;
  root.classList.remove("open");
  root.setAttribute("aria-hidden", "true");
  root.innerHTML = "";
  popoverAnchor = null;
  document.removeEventListener("pointerdown", onPopoverOutside, true);
  if (anchor?.dataset.action === "reaction-message") {
    anchor.setAttribute("aria-expanded", "false");
    if (restoreFocus) anchor.focus({preventScroll:true});
  }
  if (anchor?.dataset.action === "node-mode") {
    anchor.setAttribute("aria-expanded", "false");
    if (restoreFocus) anchor.focus({ preventScroll: true });
  }
}
function onPopoverOutside(e) {
  if (!e.target.closest("#popover-root") && !e.target.closest("[data-action='pick-model'],[data-action='card-menu'],[data-action='node-mode'],[data-action='toggle-more-tools']")) {
    closePopover();
  }
}

/* ---------------- 视图切换 ---------------- */
function viewLabel() {
  if (S.view === "home") return "首页";
  if (S.view === "results") return "成果库";
  if (S.view === "history") return "聊天记录";
  return S.mode === "split" ? "双栏" : S.mode === "board" ? "白板" : "对话";
}

function setView(view) {
  if (S.view === "workspace" && view !== "workspace") rememberBoardVisit();
  S.view = view;
  if (view !== "workspace") S.rightPanel = null;
  renderAll();
  if (view === "workspace" && S.mode === "board") requestAnimationFrame(ensureBoardView);
}
let workspaceMotion;
let lastChatPosition;
let chatEndingPosition;

function setMode(mode, endingMessageId) {
  if(mode!==S.mode)WhiteboardObjects.cancelResize();
  const previous = S.mode;
  const pendingChatPosition = workspaceMotion?.position;
  // Finish the previous layout before measuring: rapid reversals must not use
  // an intermediate animated width as their next coordinate reference.
  finishWorkspaceMotion(false);
  boardFocusAnimation?.cancel();
  const preserveBoardCenter = S.view === "workspace" &&
    ((previous === "board" && mode === "split") || (previous === "split" && mode === "board"));
  const oldCanvas = preserveBoardCenter ? $("#board-canvas").getBoundingClientRect() : null;
  const oldView = preserveBoardCenter && {...Store.project().board.view};
  const workspace = $("#view-workspace");
  const canAnimate = S.view === "workspace" && mode !== previous &&
    (mode === "split" || previous === "split") &&
    typeof workspace.animate === "function" && !matchMedia("(prefers-reduced-motion: reduce)").matches;
  const before = canAnimate ? workspaceRects() : null;
  if (S.view === "workspace" && previous !== "board") {
    const scroll = $("#chat-scroll");
    const position = pendingChatPosition;
    lastChatPosition = position && !position.alignEnd && position.thread === scroll.dataset.thread
      ? position : readChatPosition();
  }
  const target = composerCard();
  if(WorkBoard.detailCard())WorkBoard.selectionChanged();
  if (mode === "board" && S.mode !== "board" && target && !S.selectedCardIds.length && !S.selectedMessageRefs?.length) setCardSelection([target.id]);
  if (mode !== "board" && S.mode === "board" && target && !Store.card(S.activeChatCardId)?.workVersion) S.activeChatCardId = target.id;
  S.view = "workspace";
  S.mode = mode;
  chatEndingPosition = endingMessageId ? {
    thread: S.activeProjectId + ":" + S.activeChatCardId, messageId: endingMessageId, alignEnd: true
  } : null;
  const position = chatEndingPosition || lastChatPosition;
  if (before) workspaceMotion = { mode, outgoing: mode === "split" ? null : mode === "chat" ? "board" : "chat", animations: [], position };
  renderAll({ keepChat: previous !== "board" && mode !== "board" });
  if (oldCanvas && oldView) {
    const canvas = $("#board-canvas").getBoundingClientRect();
    const view = Store.project().board.view;
    view.x = oldView.x + (canvas.width - oldCanvas.width) / 2;
    view.y = oldView.y + (canvas.height - oldCanvas.height) / 2;
    applyBoardTransform();
    updateLinks();
    Store.scheduleSave();
  }
  if (mode !== "board" && !chatEndingPosition) restoreChatPosition(position);
  if (before) animateWorkspace(before, previous);
}

function workspaceRects() {
  const area = $("#view-workspace").getBoundingClientRect();
  const rects = {};
  for (const id of ["board-pane", "chat-pane", "board-world", "chat-scroll", "dock-wrap", "topbar"]) {
    const el = document.getElementById(id);
    const rect = el.getBoundingClientRect();
    if (el.getClientRects().length) rects[id] = {
      left: rect.left - area.left, width: rect.width, top: rect.top - area.top
    };
  }
  return rects;
}

function syncWorkspacePanes() {
  for (const mode of ["board", "chat"]) {
    const pane = $("#" + mode + "-pane");
    pane.inert = S.mode !== "split" && S.mode !== mode;
    pane.hidden = pane.inert && workspaceMotion?.outgoing !== mode;
    if (mode === "board") pane.classList.toggle("split-board", S.mode === "split" || workspaceMotion?.outgoing === "board");
  }
}

function finishWorkspaceMotion(restore = true) {
  if (!workspaceMotion) return;
  const { animations, position, correctDraft, focusPreview } = workspaceMotion;
  workspaceMotion = null;
  delete $("#view-workspace").dataset.front;
  $("#board-pane").style.removeProperty("--motion-board-inset");
  $("#chat-pane").style.removeProperty("--motion-chat-width");
  for (const animation of animations) animation.cancel();
  syncWorkspacePanes();
  if (restore && S.view === "workspace" && S.mode !== "board") restoreChatPosition(position);
  if (restore && correctDraft) correctBoardView(true, focusPreview && boardMessageEl(focusPreview.cardId,focusPreview.messageId));
  updateMinimap();
}

function animateWorkspace(before, previous) {
  const motion = workspaceMotion;
  const workspace = $("#view-workspace");
  const after = workspaceRects();
  const add = (id, frames) => {
    motion.animations.push(document.getElementById(id).animate(frames, {
      duration: 500, easing: "cubic-bezier(.22,.68,.25,1)", fill: "both"
    }));
  };
  const move = (id, start, end) => {
    if (start.left === end.left && start.width === end.width) return;
    add(id, [start, end].map(box => ({ left: box.left + "px", width: box.width + "px", right: "auto" })));
  };
  const fullWidth = workspace.clientWidth;
  const slidePane = (id, start, endLeft) => {
    const frame = { left: start.left + "px", width: start.width + "px", right: "auto" };
    add(id, [
      { ...frame, translate: "0px" },
      { ...frame, translate: (endLeft - start.left) + "px" }
    ]);
  };
  const board = after["board-pane"];
  const chat = after["chat-pane"];
  const fromBoard = before["board-pane"];
  const fromChat = before["chat-pane"];
  const towardSplit = S.mode === "split";
  workspace.dataset.front = towardSplit ? (previous === "board" ? "chat" : "board") : motion.outgoing;

  if (towardSplit && previous === "board") {
    // Keep the full canvas underneath until the conversation covers its left side.
    const start = fromBoard || board;
    const inset = board.left - start.left;
    const held = { left: start.left + "px", width: (fullWidth - start.left) + "px", right: "auto" };
    $("#board-pane").style.setProperty("--motion-board-inset", inset + "px");
    add("board-pane", [held, held]);
    const oldWorld = before["board-world"];
    const newWorld = after["board-world"];
    if (oldWorld && newWorld) {
      add("board-world", [
        { translate: (oldWorld.left - newWorld.left + inset) + "px " + (oldWorld.top - newWorld.top) + "px" },
        { translate: inset + "px 0px" }
      ]);
    }
  } else if (S.mode === "board") {
    const oldWorld = before["board-world"];
    const newWorld = after["board-world"];
    if (oldWorld && newWorld) {
      add("board-world", [
        { translate: (oldWorld.left - newWorld.left) + "px " + (oldWorld.top - newWorld.top) + "px" },
        { translate: "0px 0px" }
      ]);
    }
  } else if (towardSplit) {
    slidePane("board-pane", { left: fromBoard?.left ?? fullWidth, width: board.width }, board.left);
  } else if (fromBoard) {
    slidePane("board-pane", fromBoard, fullWidth);
  }
  if (S.mode === "chat" || (towardSplit && previous === "chat")) {
    // The chat background spans the workspace while the foreground board moves.
    const full = { left: "0px", width: fullWidth + "px", right: "auto" };
    if (towardSplit) add("chat-pane", [full, full]);
    const fromScroll = before["chat-scroll"];
    if (fromScroll) move("chat-scroll", { left: 0, width: fromScroll.width }, { left: 0, width: after["chat-scroll"].width });
  } else if (towardSplit) {
    const left = fromChat ? fromChat.left + fromChat.width - chat.width : -chat.width;
    slidePane("chat-pane", { left, width: chat.width }, chat.left);
  } else if (fromChat) {
    const scrollWidth = before["chat-scroll"]?.width ?? fromChat.width;
    const width = Math.min(fromChat.width, scrollWidth);
    $("#chat-pane").style.setProperty("--motion-chat-width", scrollWidth + "px");
    slidePane("chat-pane", { left: fromChat.left, width }, -width);
  }

  const oldDock = before["dock-wrap"];
  const newDock = after["dock-wrap"];
  if (oldDock && newDock && (oldDock.left !== newDock.left || oldDock.width !== newDock.width)) {
    add("dock-wrap", [oldDock, newDock].map(box => ({
      left: (box.left + box.width / 2) + "px", width: box.width + "px"
    })));
  }
  move("topbar", before.topbar, after.topbar);
  if (S.mode !== "board") restoreChatPosition(motion.position);
  Promise.allSettled(motion.animations.map(animation => animation.finished)).then(() => {
    if (workspaceMotion === motion) finishWorkspaceMotion();
  });
}
function openSection(section) {
  if (section === "results") { setMode("board"); return; }
  if (section === "chat" && !S.activeChatCardId) {
    const p = Store.project();
    const first = (p?.chats || []).find((h) => h.cardId && Store.card(h.cardId));
    if (first) {
      S.activeChatCardId = first.cardId;
      if (!composerCard()) selectComposerCard(Store.card(first.cardId));
    }
  }
  setMode(section === "chat" ? "chat" : "board");
}
const projectSessions = new Map();
function rememberBoardVisit() {
  const p = S.projects.find(project => project.id === S.activeProjectId);
  if (!p) return;
  p.lastBoardVisit = Date.now();
  const chat = Store.card(S.activeChatCardId);
  if (chat && isConversationCard(chat)) p.lastBoardChatId = chat.id;
  Store.scheduleSave();
}
function activateProject(id) {
  finishWorkspaceMotion();
  if (S.view === "workspace" && id !== S.activeProjectId) rememberBoardVisit();
  openProjects[id] = true;
  openChatLists[id] = true;
  if (id !== S.activeProjectId) {
    projectSessions.set(S.activeProjectId, {
      activeChatCardId: S.activeChatCardId, selectedCardIds: S.selectedCardIds.slice(), selectedMessageId: S.selectedMessageId,
      inputMode: S.inputMode, inputCardId: S.inputCardId
    });
    S.activeProjectId = id;
    S.aiSelection = Store.project()?.aiSelection || {kind:"chat",provider:"deepseek",modelId:S.modelId,effort:null};
    const last = projectSessions.get(id);
    S.activeChatCardId = Store.card(last?.activeChatCardId)?.id || null;
    setCardSelection((last?.selectedCardIds || []).filter(cardId => Store.card(cardId)));
    S.selectedMessageId = S.selectedCardIds.some(cardId =>
      Store.card(cardId).messages?.some(m => m.id === last?.selectedMessageId)) ? last.selectedMessageId : null;
    if (Store.card(last?.inputCardId)) setComposerTarget(last.inputMode, last.inputCardId);
    else setComposerTarget("new");
    restoreTopicDraft(composerCard());
    Store.clearHistory();
  }
}
function openProject(id, opts = {}) {
  activateProject(id);
  S.view = "workspace";
  if (!opts.keepMode) S.mode = opts.mode || "board";
  if (opts.workProject) {
    delete S.workPickerPending;
    S.rightPanel = null;
    S.sidebarOpen = false;
    S.selectedMessageId = null;
    setCardSelection([]);
    const p = Store.project();
    const chat = [S.activeChatCardId,p.lastBoardChatId,S.inputCardId,...(p.chats||[]).map(h => h.cardId)]
      .map(id => Store.card(id)).find(c => c && isConversationCard(c));
    S.activeChatCardId = chat?.id || null;
    if (chat && S.inputCardId !== chat.id) selectComposerCard(chat,{openFinal:false});
    if (!chat && composerCard()?.workVersion) { setComposerTarget("new"); restoreTopicDraft(null); }
  }
  renderAll();
  if (opts.workProject) focusWorkProject(opts.workProject);
  if (S.mode === "board") requestAnimationFrame(ensureBoardView);
}

// Work projects use the same board cards as the picker, without starting a Work.
function workProjectPoint(canvas, view) {
  const area = canvas.getBoundingClientRect();
  const occupied = $$("#cards-layer .card, #cards-layer .board-thread").filter(visibleBoardElement)
    .map(el => el.getBoundingClientRect());
  const scale = view.scale > 0 ? view.scale : 1;
  const left = area.left + (area.width - 196 * scale) / 2;
  const top = area.top + (area.height - 360 * scale) / 2;
  // Scan outward from the viewport center, reserving room for the expanded card.
  for (let ring = 0; ring <= 12; ring++) {
    for (let dx = -ring; dx <= ring; dx++) {
      for (let i = 0; i <= 2*ring; i++) {
        const dy = i % 2 ? -(i+1)/2 : i/2;
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue;
        const x = left + dx * 252 * scale, y = top + dy * 420 * scale;
        if (occupied.every(r => x + 220*scale < r.left || x - 24*scale > r.right ||
            y + 384*scale < r.top || y - 24*scale > r.bottom)) {
          return {x:(x - area.left - view.x)/scale, y:(y - area.top - view.y)/scale};
        }
      }
    }
  }
  const right = occupied.reduce((x,r) => Math.max(x,r.right),area.right);
  return {x:(right - area.left - view.x)/scale + 48, y:(top - area.top - view.y)/scale};
}
function focusWorkProject(record) {
  const p = Store.project(), canvas = $("#board-canvas"), world = $("#board-world");
  boardFocusAnimation?.cancel();
  const findCard = () => p.board.cards.find(c => c.type === "work-project" && c.workProjectId === record.id);
  if (!findCard()) {
    const point = workProjectPoint(canvas,p.board.view);
    if (!Store.commitBoard(draft => WorkBoard.model.projectCard(draft,record,point),p.id)) {
      toast("未能保存白板关联，请检查本地存储", "i-x");
      setView("work-projects");
      return;
    }
  }
  const card = findCard();
  setCardSelection([card.id]);
  WorkBoard.selectionChanged();
  renderBoard();
  const from = world.style.transform;
  const height = Math.max(350,getCardEl(card.id)?.offsetHeight || 0);
  const scale = Math.max(.25,Math.min(1,(canvas.clientWidth-48)/card.w,(canvas.clientHeight-136)/height));
  p.board.view = {
    scale,
    x:canvas.clientWidth/2 - (card.x + card.w/2)*scale,
    y:(canvas.clientHeight-40)/2 - (card.y + height/2)*scale
  };
  applyBoardTransform();
  if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
    boardFocusAnimation = world.animate([{transform:from},{transform:world.style.transform}],
      {duration:340,easing:"cubic-bezier(.22,1,.36,1)"});
  }
  WorkBoard.refreshSummary(record.id);
  rememberBoardVisit();
  Store.save();
}

/* ---------------- 侧边栏 ---------------- */
let openProjects = { p1: true };
const openChatLists = Object.create(null);
function renderSidebar() {
  $("#app").classList.toggle("sidebar-collapsed", !!S.sidebarCollapsed);
  $("#sidebar").classList.toggle("open", !!S.sidebarOpen);
  const expanded = matchMedia("(max-width: 860px)").matches ? S.sidebarOpen : !S.sidebarCollapsed;
  $(".sidebar-open-button").setAttribute("aria-expanded", String(expanded));
  if (window.eggistSetup) {
    const button = $("#desktop-sidebar");
    const label = expanded ? "收起侧栏" : "展开侧栏";
    button.setAttribute("aria-expanded", String(expanded));
    button.setAttribute("aria-label", label);
    button.title = label + " (Ctrl+B)";
  }

  // 顶部导航
  $$(".side-nav .nav-item").forEach((el) => {
    const nav = el.dataset.nav;
    el.classList.toggle("active", S.view === nav);
  });

  const active = Store.project();
  const list = $("#project-list");
  list.innerHTML = S.projects.map((p) => {
    const isActive = p.id === S.activeProjectId;
    const open = openProjects[p.id] ?? isActive;
    const chatsOpen = openChatLists[p.id] ?? true;
    const threadRows = isActive && open ? (p.chats || []).filter(h => h.cardId && Store.card(h.cardId)).map(h =>
      '<button class="project-thread' + (S.activeChatCardId === h.cardId ? " active" : "") +
      '" data-action="select-chat" data-id="' + esc(h.id) + '" title="' + esc(h.title) + '">' +
      icon(Store.card(h.cardId)?.type === "work" ? "i-bolt" : "i-message") + '<span>' + esc(h.title) + "</span></button>").join("") : "";
    const workRows=isActive&&open?WorkBoard.sidebarHTML(p):"";
    return (
      '<div class="project-item ' + (isActive ? "active " : "") + (open ? "open" : "") + '" data-project="' + p.id + '">' +
        '<button type="button" class="project-row" data-project-row="' + p.id + '" aria-expanded="' + open + '">' +
          '<span class="p-ico">' + icon("i-folder") + "</span>" +
          '<span class="p-name">' + esc(p.name) + "</span>" +
        "</button>" +
        '<div class="project-children">' +
          '<button class="project-child ' + (isActive && S.view === "workspace" && S.mode === "board" ? "active" : "") + '" data-section="board">' + icon("i-grid") + "<span>白板</span></button>" +
          '<div class="project-chat-row"><button class="project-child ' + (isActive && S.view === "workspace" && S.mode === "chat" ? "active" : "") + '" data-section="chat" aria-expanded="' + chatsOpen + '" aria-controls="project-threads-' + esc(p.id) + '">' + icon("i-message") + "<span>对话</span></button>" +
          '<button class="icon-btn tiny" data-action="new-chat" data-id="' + esc(p.id) + '" title="新建对话" aria-label="新建对话">' + icon("i-plus") + "</button></div>" +
          '<div class="project-threads" id="project-threads-' + esc(p.id) + '"' + (chatsOpen ? "" : " hidden") + '>' + threadRows + workRows + "</div>" +
        "</div>" +
      "</div>"
    );
  }).join("");

  $("#nav-badge-chat").textContent = String(active ? (active.chats || []).length : 0);
  window.AgentDesk?.boards();
}

function toggleProject(id) {
  openProjects[id] = !(openProjects[id] ?? (id === S.activeProjectId));
  if (openProjects[id]) openChatLists[id] = true;
  renderSidebar();
}

function toggleSidebar() {
  if (document.body.classList.contains("is-tiny")) return window.AgentDesk.expand();
  finishWorkspaceMotion();
  if (matchMedia("(max-width: 860px)").matches) {
    S.sidebarOpen = !S.sidebarOpen;
  } else {
    S.sidebarCollapsed = !S.sidebarCollapsed;
    S.sidebarOpen = false;
    Store.save();
  }
  renderSidebar();
  scheduleSelectionToolbar();
}

/* ---------------- 顶栏 ---------------- */
// 只记窗口内的访问位置，不保存内容，也不使用白板的撤销栈。
const desktopVisits = [];
let visitIndex = -1;
function recordDesktopVisit() {
  const visit = {view:S.view};
  if (S.view === "workspace") {
    visit.project = S.activeProjectId;
    visit.mode = S.mode;
    if (S.mode !== "board") visit.chat = S.activeChatCardId || null;
  }
  const current = desktopVisits[visitIndex];
  if (current && current.view === visit.view && current.project === visit.project &&
      current.mode === visit.mode && current.chat === visit.chat) return;
  desktopVisits.splice(visitIndex + 1, Infinity, visit);
  if (desktopVisits.length > 100) desktopVisits.shift();
  visitIndex = desktopVisits.length - 1;
  updateVisitButtons();
}
function updateVisitButtons() {
  const tinyChat = window.AgentDesk?.inTinyChat?.();
  $("#desktop-back").disabled = !tinyChat && visitIndex <= 0;
  $("#desktop-forward").disabled = tinyChat || visitIndex >= desktopVisits.length - 1;
}
function navigateDesktop(step) {
  closePopover();
  if (window.AgentDesk?.inTinyChat?.()) {
    if (step < 0) AgentDesk.backToBots();
    return;
  }
  while (desktopVisits[visitIndex + step]) {
    const target = desktopVisits[visitIndex + step];
    const project = S.projects.find(p => p.id === target.project);
    if (target.view === "workspace" && (!project || (target.chat && !project.board.cards.some(c => c.id === target.chat)))) {
      // 项目或对话可能已被删除。
      desktopVisits.splice(visitIndex + step, 1);
      if (step < 0) visitIndex--;
      continue;
    }
    visitIndex += step;
    S.sidebarOpen = false;
    S.rightPanel = null;
    if (target.view === "workspace") {
      activateProject(target.project);
      S.mode = target.mode;
      if (target.mode !== "board") {
        const card = Store.card(target.chat);
        S.activeChatCardId = target.chat;
        S.selectedMessageId = null;
        setCardSelection(card ? [card.id] : []);
        if (card && S.inputCardId !== card.id) selectComposerCard(card);
        if (!card && S.inputCardId) {
          setComposerTarget("new");
          restoreTopicDraft(null);
        }
      }
    }
    setView(target.view);
    break;
  }
  updateVisitButtons();
}

function renderTopbar() {
  const p = Store.project();
  const isWorkspace = S.view === "workspace";
  $("#mode-switch").style.display = isWorkspace ? "flex" : "none";
  $$(".mode-switch .mode-btn").forEach(b => {
    const current = S.mode === "split" ? (b.closest(".mode-switch").dataset.pane || "chat") : S.mode;
    b.classList.toggle("active", b.dataset.mode === current);
    b.setAttribute("aria-selected", String(b.dataset.mode === current));
  });
  const split = $('[data-action="toggle-split"]');
  split.hidden = !isWorkspace || S.mode === "split";
  const label = S.mode === "board" ? "打开双栏，显示对话" : "打开双栏，显示白板";
  split.title = label;
  split.setAttribute("aria-label", label);
  split.querySelector("use").setAttribute("href", S.mode === "board" ? "#i-message" : "#i-grid");
  $('[data-action="exit-split-chat"]').hidden = !isWorkspace || S.mode !== "split";

  const crumb = $("#crumb");
  if (S.view === "home") {
    crumb.innerHTML = window.eggistSetup ? "" : '<span class="brand-cn">Eggist</span><span class="crumb-sep">/</span><span class="crumb-sub">首页</span>';
  } else if (S.view === "bots") {
    crumb.textContent = "工作台 / Bots";
  } else if (S.view === "work-projects") {
    crumb.textContent = "工作台 / WORK 项目";
  } else {
    crumb.innerHTML =
      '<b>' + esc(p ? p.name : "项目") + "</b>" +
      '<span class="crumb-sep">/</span>' +
      '<span class="crumb-sub">' + viewLabel() + "</span>";
  }
}

/* ---------------- 工作台渲染 ---------------- */
function renderWorkspace(keepChat) {
  if (S.view !== "workspace" || (workspaceMotion && workspaceMotion.mode !== S.mode)) finishWorkspaceMotion(false);
  $("#view-workspace").classList.toggle("active", S.view === "workspace");
  syncWorkspacePanes();
  document.body.dataset.mode = S.mode;
  if (S.mode !== "chat") renderBoard();
  const thread = S.activeChatCardId ? S.activeProjectId + ":" + S.activeChatCardId : "";
  if (chatEndingPosition && (S.view !== "workspace" || S.mode !== "split" || chatEndingPosition.thread !== thread)) {
    chatEndingPosition = null;
  }
  if (S.mode !== "board") {
    const scroll = $("#chat-scroll");
    if (!keepChat || scroll.dataset.thread !== thread) renderChat();
  }
}

function renderAll({ keepChat = false } = {}) {
  document.body.classList.toggle("wb-active",S.view==="workspace"&&S.mode!=="chat"&&!!Store.selectedCards().find(c=>c.workVersion));
  if(S.view==="workspace")queueMicrotask(()=>WorkBoard.resumePicker());
  pruneTasks();
  for (const card of Store.project()?.board.cards || []) {
    if (!card.titleManual && card.branchFrom && card.title?.startsWith('白板参考材料：')) {
      card.title = (Store.card(card.branchFrom.cardId)?.title || '对话') + '分支';
      syncChatEntry(card);
      Store.scheduleSave();
    }
  }
  WhiteboardObjects.trackWorkspace();
  if (!WhiteboardObjects.finishEdit(false)) return;
  if (S.inputCardId && !composerCard()) setComposerTarget("new");
  const input = document.activeElement;
  const selection = input?.id === "dock-input" ? [input.selectionStart, input.selectionEnd] : null;
  document.body.dataset.view = S.view;
  renderSidebar();
  renderTopbar();
  $("#view-home").classList.toggle("active", S.view === "home");
  $("#view-bots")?.classList.toggle("active", S.view === "bots");
  if(S.view==="bots")window.BotRoom?.resume();
  $("#view-results").classList.toggle("active", S.view === "results");
  $("#view-history").classList.toggle("active", S.view === "history");
  $("#view-work-projects").classList.toggle("active", S.view === "work-projects");
  if(S.view === "work-projects") window.WorkProjectsUI?.open();
  $("#view-workspace").classList.toggle("active", S.view === "workspace");
  renderWorkspace(keepChat);
  renderDock(selection);
  WorkBoard.afterPaint();
  renderRightPanel();
  AppPreferences.translateApp();
  restoreChatPosition(chatEndingPosition);
  if (S.view === "home") renderHome();
  if (S.view === "history") renderHistory();
  // 一次点击可能先切项目再打开对话，只记录最终位置。
  if (window.eggistSetup) queueMicrotask(recordDesktopVisit);
}

const summaryJobs = new Map();
let cancelLinkGesture = null;
function emojiEntry(id) {
  return typeof FluentEmoji === "undefined" ? null : FluentEmoji.emoji.find(e => e.id === id);
}
function emojiImage(id, cls = "") {
  const e = emojiEntry(id);
  return e ? '<img class="fluent-emoji ' + cls + '" src="./assets/emoji/fluent/' + esc(e.file) + '?v=' + esc(FluentEmoji.style.toLowerCase() + '-' + FluentEmoji.commit.slice(0,8)) + '" alt="' + esc(e.name) + '" loading="lazy" decoding="async" draggable="false">' : '';
}
const DEFAULT_BOOKMARK = "__bookmark";
function bookmarkGlyph(reaction) {
  return icon("i-pinned", "bookmark-pin") + icon("i-circle-dot", "bookmark-dot") +
    '<span class="bookmark-emoji">' + emojiImage(reaction) + '</span>';
}
function reactionControl(message) {
  if (message.pending) return "";
  const saved = message.reaction ? (message.reaction === DEFAULT_BOOKMARK ? "default" : "emoji") : "";
  const label = saved ? "已收藏 · 点击更换表情或取消收藏" : "收藏回复 · 双击选择表情";
  return '<button class="message-reaction' + (saved ? ' has-reaction' : '') + '" data-action="reaction-message" data-bookmark="' + saved +
    '" aria-pressed="' + !!saved + '" aria-haspopup="dialog" aria-expanded="false" aria-label="' + label + '" title="' + label + '">' +
    bookmarkGlyph(message.reaction) + '</button>';
}
function clickMessageBookmark(el, event) {
  const cardId = el.closest("[data-thread-id]")?.dataset.threadId;
  const messageId = el.closest("[data-message-id]")?.dataset.messageId;
  const message = Store.card(cardId)?.messages?.find(m => m.id === messageId);
  if (!message || message.pending) return;
  // A double-click is a save followed by a click on the newly saved marker.
  if (message.reaction || event?.key === "ArrowDown") {
    openReactionPicker(el, cardId, messageId);
    if (!event?.detail) $("#popover-root .emoji-option")?.focus({preventScroll:true});
    return;
  }
  saveReaction(S.activeProjectId, cardId, messageId, DEFAULT_BOOKMARK);
}

function animateBookmark(button, previous, pinTransform) {
  if (!button || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const dot = $(".bookmark-dot", button);
  const face = $(".bookmark-emoji", button);
  if (!previous && button.dataset.bookmark === "default") {
    // A save moves the reply into .board-saved. Continue from the old pin's pose.
    $(".bookmark-pin", button).animate([
      {transform:pinTransform, opacity:1, easing:"ease-out"},
      {transform:"translate(6px,-7px) rotate(45deg) scale(1.2)", opacity:1, offset:.36, easing:"ease-in"},
      {transform:"translate(-1px,1px) rotate(45deg) scale(.93)", opacity:1, offset:.81, easing:"ease-out"},
      {transform:"rotate(45deg) scale(.25)", opacity:0}
    ], 220);
    dot.animate([
      {transform:"scale(.15)", opacity:0},
      {transform:"scale(1.22)", opacity:1, offset:.55},
      {transform:"scale(.94)", offset:.8},
      {transform:"scale(1)"}
    ], {delay:168, duration:212, fill:"backwards", easing:"ease-out"});
    button.classList.add("bookmark-impact");
    return;
  }
  const incoming = button.dataset.bookmark === "emoji" ? face : dot;
  const outgoing = previous === DEFAULT_BOOKMARK ? dot : previous ? face.cloneNode(false) : null;
  if (outgoing) {
    if (outgoing !== dot) {
      outgoing.innerHTML = emojiImage(previous);
      button.append(outgoing);
    }
    const shrink = outgoing.animate([{transform:"scale(1)",opacity:1},{transform:"scale(.4)",opacity:0}], 95);
    if (outgoing !== dot) shrink.onfinish = () => outgoing.remove();
  }
  incoming.animate([
    {transform:"scale(.38) rotate(-12deg)",opacity:0},
    {transform:"scale(1.12) rotate(4deg)",opacity:1,offset:.66},
    {transform:"scale(1)"}
  ], {delay:outgoing ? 65 : 0, duration:220, fill:"backwards", easing:"ease-out"});
}
function openReactionPicker(anchor, cardId, messageId = "") {
  const projectId = S.activeProjectId;
  const card = Store.card(cardId);
  const target = messageId ? card?.messages?.find(m => m.id === messageId) : card;
  if (!target || typeof FluentEmoji === "undefined") return;
  const attrs = ' data-id="' + esc(cardId) + '" data-project="' + esc(projectId) + '" data-message="' + esc(messageId) + '"';
  const item = id => {
    const e = emojiEntry(id); if (!e) return "";
    return '<button class="emoji-option" data-action="choose-reaction"' + attrs + ' data-reaction="' + esc(id) + '" aria-label="' +
      esc(e.name) + '" title="' + esc(e.name) + '" aria-pressed="' + (target.reaction === id) + '">' + emojiImage(id) + '</button>';
  };
  const positionAnchor = anchor.closest("#popover-root") ? getCardEl(cardId) : anchor;
  const defaultOption = messageId ? '<button class="emoji-option bookmark-default" data-action="choose-reaction"' + attrs +
    ' data-reaction="' + DEFAULT_BOOKMARK + '" aria-label="默认收藏" title="默认收藏" aria-pressed="' + (target.reaction === DEFAULT_BOOKMARK) + '">' + icon("i-circle-dot") + '</button>' : '';
  showPopover(positionAnchor, '<div class="emoji-picker' + (messageId ? ' bookmark-picker' : '') + '" role="dialog" aria-label="' +
    (messageId ? '选择收藏样式' : '选择表情') + '"><div class="emoji-common">' + defaultOption + FluentEmoji.common.map(item).join("") +
    '<button class="emoji-option emoji-more" data-action="more-reactions" aria-label="更多表情" aria-expanded="false">' + icon("i-plus") + '</button></div>' +
    '<div class="emoji-expanded" role="group" aria-label="更多微软表情" hidden>' + FluentEmoji.emoji.filter(e => !FluentEmoji.common.includes(e.id)).map(e => item(e.id)).join("") + '</div>' +
    (target.reaction ? '<button class="emoji-clear" data-action="choose-reaction"' + attrs + '>' + (messageId ? '取消收藏' : '清除表情') + '</button>' : '') + '</div>', messageId ? 364 : 324);
  if (messageId) positionAnchor.setAttribute("aria-expanded", "true");
}
function saveReaction(projectId, cardId, messageId, reaction, animate = true) {
  if (reaction && !(messageId && reaction === DEFAULT_BOOKMARK) && !emojiEntry(reaction)) return;
  const p = S.projects.find(p => p.id === projectId);
  const source = p?.board.cards.find(c => c.id === cardId);
  const target = messageId ? source?.messages?.find(m => m.id === messageId) : source;
  if (!target) return;
  const button = messageId && Store.project() === p && boardMessageEl(cardId, messageId)?.querySelector(".message-reaction");
  const previous = target.reaction;
  if (messageId && previous === reaction) { closePopover(true); return; }
  const restoreFocus = button && (button === document.activeElement || document.activeElement?.closest(".bookmark-picker"));
  const pinTransform = button && !previous ? getComputedStyle($(".bookmark-pin", button)).transform : "none";
  if (!Store.commitBoard(project => {
    const card = project.board.cards.find(c => c.id === cardId);
    const target = messageId ? card.messages.find(m => m.id === messageId) : card;
    if (messageId && reaction && button) rememberBoardMessagePosition(source, target);
    if (reaction) target.reaction = reaction; else delete target.reaction;
  }, projectId)) {
    if (Store.project() === p) renderBoard();
    return;
  }
  closePopover();
  if (Store.project() === p) {
    renderBoard();
    if (messageId) {
      const next = boardMessageEl(cardId, messageId)?.querySelector(".message-reaction");
      if (reaction && animate) animateBookmark(next, previous, pinTransform);
      if (restoreFocus) next?.focus({preventScroll:true});
    }
  }
}
function prepareReplyTitle(card,message) {
  if(message.role==="user"||message.summaryManual||message.pending||message.error)return;
  if(TitleRules.placeholder(message.summary)){
    const local=TitleRules.source(card,message);message.summary=local.title;message.summaryOrigin=local.source;
  }
}
function scheduleReplySummary(p, card, message) {
  if (message.summaryManual || !message.text?.trim() || message.pending || message.error || message.demo) return Promise.resolve();
  const user=TitleRules.promptFor(card,message),prompt=user?.text||"",text=message.text;
  const version=JSON.stringify([prompt,text]);
  if(message.summarySourceVersion===version)return Promise.resolve();
  const key=p.id+":"+card.id+":"+message.id;
  if(summaryJobs.has(key))return summaryJobs.get(key);
  prepareReplyTitle(card,message);
  if(TitleRules.local(prompt).source==="prompt"){message.summary=prompt.trim();message.summaryOrigin="prompt";}
  const current=()=>{
    const target=S.projects.find(x=>x.id===p.id)?.board.cards.find(c=>c.id===card.id)?.messages?.find(m=>m.id===message.id);
    const c=S.projects.find(x=>x.id===p.id)?.board.cards.find(c=>c.id===card.id);
    return target&&!target.summaryManual&&!target.pending&&!target.error&&target.text===text&&(TitleRules.promptFor(c,target)?.text||"")===prompt?target:null;
  };
  const paint=()=>{
    if(Store.project()!==p)return;
    for(const el of boardThreadEl(card.id)?.querySelectorAll("[data-message-id]")||[]){
      if(el.dataset.messageId!==message.id||ContentUI.isEditing(card.id,message.id))continue;
      const title=el.querySelector(".board-message-title");if(title)title.textContent=current()?.summary||message.summary;
    }
  };
  message.summarySourceVersion=version;Store.save();paint();
  if(TitleRules.local(prompt).source==="prompt")return Promise.resolve();
  const job=fetch((location.protocol==="file:"?"http://localhost:41783":"")+"/title/summary",{
    method:"POST",headers:{"Content-Type":"application/json"},signal:AbortSignal.timeout(24000),
    body:JSON.stringify({provider:message.projectAI||card.aiBinding?"chatgpt":"deepseek",prompt,reply:text})
  }).then(async r=>{if(!r.ok)throw Error("标题生成暂不可用");return r.json()})
  .then(result=>{
    const target=current();if(!target)return;const title=TitleRules.clean(result.summary);
    if(title&&!TitleRules.placeholder(title)){target.summary=title;target.summaryOrigin=result.source;target.summaryModel=result.model;}
    target.summaryStatus="ready";Store.save();paint();
  }).catch(()=>{const target=current();if(target){target.summaryStatus="local";Store.save();paint();}})
  .finally(()=>summaryJobs.delete(key));
  summaryJobs.set(key,job);return job;
}

function cancelBoardTool() {
  cancelLinkGesture?.();
  WhiteboardObjects.cancelResize();
  setTool("select");
}

/* ---------------- 白板：卡片 ---------------- */
const TYPE_META = {
  work: { icon: "i-bolt", label: "Work" },
  chat: { icon: "i-message", label: "对话集" },
  passage: { icon: "i-message", label: "对话片段" },
  user: { icon: "i-user", label: "用户" },
  result: { icon: "i-egg-cracked", label: "成果" },
  folder: { icon: "i-folder", label: "成果文件夹" },
  note: { icon: "i-sticky", label: "便签" },
  text: { icon: "i-type", label: "文本" },
  frame: { icon: "i-frame", label: "画框" },
  shape: { icon: "i-square", label: "形状" }
};

function cardIcon(c) {
  return (TYPE_META[c.type] || TYPE_META.chat).icon;
}

function cardHTML(c, idx) {
  if (c.type==="work-project" || c.type==="work") return WorkBoard.html(c);
  if (WhiteboardObjects.isObject(c)) return WhiteboardObjects.html(c);
  if (c.type === "work") return ProjectAI.workCardHTML(c, S.selectedCardIds.includes(c.id), icon);
  if (c.type === "result" || c.type === "folder") return "";
  const threaded = isConversationCard(c);
  const typeMeta = TYPE_META[c.type] || TYPE_META.chat;
  const model = Store.model(c.model || S.modelId);
  const selected = S.selectedCardIds.includes(c.id);
  if (threaded) {
    const rounds = (c.messages || []).filter(m => m.role === "user").length || c.meta?.rounds || 0;
    const branches = boardBranches(c).length || c.meta?.branches || 0;
    return '<div class="card type-chat thread-card' + (selected ? ' selected' : '') + '" data-card-id="' + esc(c.id) +
      '" style="left:' + c.x + 'px;top:' + c.y + 'px;width:217px;--i:' + idx + '">' +
      '<div class="thread-card-head"><span>对话 ' + rounds + '</span><span>分支 ' + branches + '</span>' +
      '<button class="card-menu-btn" data-action="card-menu" data-id="' + esc(c.id) + '" title="更多" aria-label="' + esc(c.title) + '更多操作">' + icon('i-more') + '</button></div>' +
      (c.reaction ? '<button class="thread-card-emoji" data-action="reaction-card" data-id="' + esc(c.id) + '" aria-label="更换话题表情">' + emojiImage(c.reaction) + '</button>' :
        '<button class="thread-card-emoji empty" data-action="reaction-card" data-id="' + esc(c.id) + '" aria-label="为话题添加表情">' + icon('i-plus') + '</button>') +
      '<h3 class="thread-card-title">' + esc(c.title || '新的对话') + '</h3>' +
      '<p class="thread-card-hint">选中卡片，在下方开始对话</p>' +
      '<span class="port left" data-port="left" data-id="' + esc(c.id) + '"></span>' +
      '<span class="port right" data-port="right" data-id="' + esc(c.id) + '"></span></div>';
  }
  const kicker = c.kicker || typeMeta.label;
  const hasMsgs = (c.messages || []).length > 0;
  const lastAnswer = (c.messages || []).findLast(m => m.role === "ai" || m.role === "assistant");
  const description = lastAnswer ? boardAnswerPreview(lastAnswer.text) : c.desc;
  const expand = c.expand || 0;

  let headRight = "";
  if (hasMsgs && !threaded) {
    headRight += '<button class="card-expand lv' + expand + '" data-action="cycle-expand" data-id="' + c.id + '" title="展开 / 收起对话">' + icon("i-plus") + "</button>";
  }
  if (c.reaction) headRight += '<button class="generic-card-reaction" data-action="reaction-card" data-id="' + esc(c.id) + '" aria-label="更换或清除卡片表情">' + emojiImage(c.reaction) + "</button>";
  headRight += '<button class="card-menu-btn" data-action="card-menu" data-id="' + c.id + '" title="更多">' + icon("i-more") + "</button>";

  const tags = (c.tags || []).map(t => '<span class="tag ' + (t.tone || '') + '">' + esc(t.text) + '</span>').join('');
  const body = '<div class="card-body"><h3 class="card-title">' + esc(c.title || '') + '</h3>' +
    (description ? '<p class="card-desc">' + esc(description) + '</p>' : '') +
    (tags ? '<div class="card-tags">' + tags + '</div>' : '') + '</div>';

  let expandHTML = "";
  if (hasMsgs && expand > 0 && !threaded) {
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
            (lastAI ? '<div class="mini-bubble ai">' + esc(boardAnswerPreview(lastAI.text)) + "</div>" : "") +
          "</div>" +
          (ex.branchTitles && ex.branchTitles.length ? '<div class="branch-row">' + ex.branchTitles.map((b) => '<span class="branch-chip">' + icon("i-branch") + esc(b) + "</span>").join("") + "</div>" : "") +
          (ex.marked ? '<div class="hidden-block"><span>' + esc(ex.marked) + "</span></div>" : "") +
          (ex.hidden ? '<div class="hidden-block">' + icon("i-layers") + '<span>从「' + esc(ex.hidden.from) + "」到「" + esc(ex.hidden.to) + "」的讨论 · " + ex.hidden.count + " 轮</span></div>" : "") +
        "</div>";
    } else {
      expandHTML =
        '<div class="card-expand-area">' +
          '<span class="expand-label">完整对话树</span>' +
          '<div class="tree-list">' +
            msgs.map((m) =>
              '<div class="tree-item ' + (m.role === "ai" ? "" : "mark") + '"><span class="tree-dot"></span><span><b>' +
              (m.role === "user" ? "你" : "AI") + "：</b>" + esc(m.role === "user" ? stripMd(m.text).slice(0, 60) : boardAnswerPreview(m.text)) + "</span></div>"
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
    (threaded ? "" :
      '<button class="branch-knob top" data-action="branch-card" data-id="' + c.id + '" title="从上方创建分支">' + icon("i-branch") + "</button>" +
      '<button class="branch-knob bottom" data-action="branch-card" data-id="' + c.id + '" title="从下方创建分支">' + icon("i-branch") + "</button>") +
    '<span class="port left" data-port="left" data-id="' + c.id + '"></span>' +
    '<span class="port right" data-port="right" data-id="' + c.id + '"></span>';
  const fold = threaded ? '<button class="thread-toggle" data-action="fold-thread" data-id="' + esc(c.id) +
    '" aria-expanded="' + !c.threadClosed + '" aria-label="' + (c.threadClosed ? "展开对话" : "收起对话") + '">' +
    icon(c.threadClosed ? "i-chevron-right" : "i-chevron-down") + "</button>" : "";

  return (
    '<div class="card type-' + c.type + (c.mini ? " mini" : "") + (selected ? " selected" : "") + (c.thinking ? " thinking" : "") +
      (c.threadClosed ? " thread-closed" : "") + '" ' +
      'data-card-id="' + c.id + '" style="left:' + c.x + "px;top:" + c.y + "px;width:" + (c.w || 250) + "px;--i:" + idx + '">' +
      '<div class="card-head">' +
        '<span class="card-type-ico">' + icon(cardIcon(c)) + "</span>" +
        '<span class="card-kicker">' + esc(kicker) + "</span>" +
        '<span class="card-head-actions">' + headRight + "</span>" +
      "</div>" +
      body + expandHTML + metaHTML + knobs + fold +
    "</div>"
  );
}

function renderBoardTool() {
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
      work: "点击画布，创建一个 Work 工作话题",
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
  $("#board-canvas").className = "board-canvas tool-" + S.tool;
}

function composerCard() {
  return Store.card(S.inputCardId);
}

function setComposerTarget(mode, cardId = null) {
  S.inputMode = mode;
  S.inputCardId = cardId;
}

function restoreTopicDraft(card) {
  const draft=card?.composerDraft;
  S.draft=draft?.text || '';
  S.attachments=JSON.parse(JSON.stringify(draft?.attachments || []));
  Store.saveDraft(false);
}

function rememberVisibleFinalTurn(p) {
  const final=p.board.finalTurn,card=p.board.cards.find(c=>c.id===final?.cardId);
  if (card) {
    card.finalTurn=final;
    if (!card.composerDraft && !final.messageId) card.composerDraft={text:final.text||'',attachments:[]};
  }
}

function writeTopicFinalTurn(p,card,turn,show = !p.board.finalTurn || p.board.finalTurn.cardId===card.id) {
  rememberVisibleFinalTurn(p);
  card.finalTurn=turn;
  if (show) p.board.finalTurn=turn;
}

function openTopicFinalTurn(card) {
  const p=Store.project();
  if (!p || !card || card.type==='work' || !isConversationCard(card) || WhiteboardObjects.isObject(card)) return;
  rememberVisibleFinalTurn(p);
  if (!card.finalTurn) {
    const sources=new Set(boardBranches(card).map(c=>c.branchFrom.messageId));
    const latest=(card.messages || []).findLast(m=>(m.role==='ai'||m.role==='assistant')&&!m.reaction&&!sources.has(m.id));
    card.finalTurn=latest && !card.composerDraft?.text ? {cardId:card.id,messageId:latest.id,anchorMessageId:boardContinuationAnchor(card)} :
      {cardId:card.id,text:card.composerDraft?.text||'',anchorMessageId:boardContinuationAnchor(card)};
  }
  p.board.finalTurn=card.finalTurn;
  Store.scheduleSave();
}

function ensureVisibleFinalTurn(p) {
  const final=p.board.finalTurn;
  if (!final) return;
  const card=p.board.cards.find(c=>c.id===final.cardId);
  if (!card || card.type==='work') {
    p.board.finalTurn=null;
    const replacement=p.board.cards.find(c=>c.finalTurn && c.type!=='work') || p.board.cards.find(c=>c.type==='chat');
    if (replacement) openTopicFinalTurn(replacement);
    return;
  }
  const reply=card.messages?.find(m=>m.id===final.messageId);
  if (final.messageId && (!reply || reply.reaction || boardBranches(card).some(c=>c.branchFrom.messageId===reply.id))) {
    p.board.finalTurn={cardId:card.id,text:card.composerDraft?.text||'',anchorMessageId:reply?.id || boardContinuationAnchor(card)};
  }
  rememberVisibleFinalTurn(p);
}

function selectComposerCard(card, {openFinal = true, restoreDraft = true} = {}) {
  if(card?.workVersion){WorkBoard.select(card);return;}
  if (card?.aiBinding || card?.type === "work") {
    const kind = card.type === "work" ? "work" : "chat";
    const last = businessSelection();
    S.aiSelection = {kind,provider:"chatgpt",modelId:card.aiBinding?.model || card.model || (last.provider === "chatgpt" ? last.modelId : ""),effort:card.aiEffort || (last.provider === "chatgpt" ? last.effort : null)};
  } else if (card?.messages?.length && !card.aiBinding) {
    S.aiSelection = {kind:"chat",provider:"deepseek",modelId:card.model || S.modelId,effort:null};
  } else if(card?.type==="chat") {
    S.aiSelection={...(Store.project()?.composerSelections?.chat||{provider:"deepseek",modelId:S.modelId,effort:null}),kind:"chat"};
  }
  const mode = card?.messages?.length ? "continue" : card?.branchFrom ? "branch" : "new";
  setComposerTarget(mode, card?.id);
  if (openFinal) openTopicFinalTurn(card);
  if (restoreDraft) restoreTopicDraft(card);
  else {S.draft='';S.attachments=[];Store.saveDraft(false);}
}

function selectBoardComposerCard() {
  if(S.selectedCardIds.some(id=>{const c=Store.card(id);return c?.type==="work"||c?.type==="work-project";}))return;
  if (S.mode !== "board") return;
  const refs = S.selectedMessageRefs || [];
  const selected = S.selectedCardIds.length === 1 && !refs.length ? Store.card(S.selectedCardIds[0]) :
    !S.selectedCardIds.length && refs.length === 1 ? Store.card(refs[0].cardId) : null;
  if (WhiteboardObjects.isObject(selected)) {selectComposerCard(null);return;}
  const saved=refs.length===1 && !!boardMessageEl(refs[0].cardId,refs[0].messageId)?.closest('.board-saved');
  const node= saved && isBoardNodeCard(selected,refs[0].messageId);
  selectComposerCard(selected,{openFinal:!saved||node,restoreDraft:!saved||node});
}

function selectedBoardComposer() {
  const card = composerCard();
  const refs = S.selectedMessageRefs || [];
  return card && ((S.selectedCardIds.length === 1 && !refs.length && S.selectedCardIds[0] === card.id) ||
    (!S.selectedCardIds.length && refs.length === 1 && refs[0].cardId === card.id)) ? card : null;
}

function updateBoardDraft(activate = false) {
  if(businessSelection().kind==="work")return null;
  const p = Store.project();
  const card = selectedBoardComposer();
  if (activate && card && card.type!=='work' && isConversationCard(card)) {
    const current = card.finalTurn || (p.board.finalTurn?.cardId===card.id ? p.board.finalTurn : null);
    if (p.board.finalTurn?.cardId!==card.id || current?.cardId !== card.id || current.messageId || current.text !== S.draft) {
      writeTopicFinalTurn(p,card,{cardId:card.id, text:S.draft,
        anchorMessageId:current?.cardId === card.id && !current.messageId ? current.anchorMessageId : boardContinuationAnchor(card)},true);
      updateFoldedBranches();
      paintSelection();
      Store.scheduleSave();
    }
  }
  return $('.board-final .board-draft');
}

function setBoardFinalReply(p, card, reply) {
  if (!reply || card.type === "work") return;
  const previous = card.finalTurn || (p.board.finalTurn?.cardId===card.id ? p.board.finalTurn : null);
  writeTopicFinalTurn(p,card,{cardId:card.id, messageId:reply.id,
    anchorMessageId:previous?.cardId === card.id && !previous.messageId ? previous.anchorMessageId : boardContinuationAnchor(card),
    boardX:previous?.cardId === card.id ? previous.boardX || 0 : 0,
    boardY:previous?.cardId === card.id ? previous.boardY || 0 : 0});
}

function boardContinuationAnchor(card) {
  const sources = new Set(boardBranches(card).map(branch => branch.branchFrom.messageId));
  const saved = (card.messages || []).filter(message => message.reaction || sources.has(message.id));
  const selected = S.selectedMessageRefs?.find(ref => ref.cardId === card.id && saved.some(message => message.id === ref.messageId));
  return selected?.messageId || saved.at(-1)?.id || null;
}

function positionBoardFinalTurn(p) {
  const final = p.board.finalTurn;
  const thread = final && boardThreadEl(final.cardId);
  const node = thread?.querySelector('.board-final');
  if (!node || !node.getClientRects().length) return;
  const source = final.anchorMessageId ? boardMessageEl(final.cardId, final.anchorMessageId) :
    [...thread.querySelectorAll('.board-saved > .board-message')].at(-1);
  node.style.translate = '0px 0px';
  if (!source || source.closest('.board-final')) return;
  const scale = p.board.view?.scale || 1;
  const anchor = source.getBoundingClientRect();
  const target = node.getBoundingClientRect();
  const dx = (anchor.left + anchor.width / 2 - target.left - target.width / 2) / scale;
  const dy = (anchor.bottom - target.top) / scale + 50;
  node.style.translate = dx + 'px ' + dy + 'px';
}

const INPUT_MODE_LABELS = { continue: "继续当前对话", new: "NewCHAT", branch: "新分支" };

function boardMessageHTML(message) {
  const user = message.role === "user";
  const selected = (S.selectedMessageRefs || []).some(ref => ref.messageId === message.id);
  const model = Store.model(message.model);
  const thinking = message.pending && !message.text && !!message.reasoning;
  const text = user ? message.text : stripMd(message.text || (thinking ? message.reasoning : ""));
  return '<article tabindex="0" class="board-message ' + (user ? 'user' : 'ai') + (selected ? ' selected' : '') + (message.reaction ? ' has-reaction' : '') +
    '" data-message-id="' + esc(message.id) + '"' + (message.pending ? ' data-board-stream' : '') +
    ' style="translate:' + (Number(message.boardX) || 0) + 'px ' + (Number(message.boardY) || 0) + 'px">' +
    reactionControl(message) +
    (user ? '' : '<div class="board-model"><span class="board-model-icon">' + modelLogo(message.model) + '</span><span class="board-message-model">' +
      esc(message.demo ? "演示回复" : model.name || model.short) + '</span></div>' +
      '<h3 class="board-message-title">' + esc(message.summary || (message.pending ? "正在回复…" : message.error ? "回复未完成" : message.summaryStatus === "pending" ? "正在生成总结…" : message.summaryStatus === "failed" ? "总结暂不可用" : TitleRules.source(Store.project()?.board.cards.find(c=>c.messages?.some(m=>m.id===message.id))||{},message).title)) + '</h3>') +
    (!user && message.pending ? '<span class="board-reason"' + (thinking ? '' : ' hidden') + '>思考中</span>' : '') +
    '<p>' + esc(text || (message.pending ? '正在生成…' : message.error || (user ? '附件提问' : '暂无正文'))) + '</p>' +
    messageFilesHTML(message) +
    (message.error ? '<button class="btn sm" data-action="retry-turn" data-id="' + esc(message.id) + '">重试</button>' : '') +
    (user || message.pending || message.error ? '' : ['left','right'].map(side =>
      '<button class="message-branch ' + side + '" data-action="branch-message" aria-label="从此回复新建分支"></button>').join('')) +
    '</article>';
}

function hiddenBoardMessages(card) {
  const messages = card.messages || [];
  if (card.threadClosed) return messages;
  if (card.historyOpen) return [];
  if (card.forceHistoryFold) return messages;
  const starts = [];
  messages.forEach((m, index) => { if (m.role === "user") starts.push(index); });
  const start = starts.length > 2 ? starts.at(-2) : 0;
  return messages.slice(0, start);
}

function boardBranches(card) {
  return Store.project().board.cards.filter(c => c.branchFrom?.cardId === card.id)
    .sort((a, b) => a.branchOrder - b.branchOrder);
}

function isBoardNodeCard(card,messageId) {
  return !!card && !!messageId && boardBranches(card).some(branch=>branch.branchFrom.messageId===messageId);
}

function branchName(order) {
  let suffix = "";
  for (let n = order; n > 0; n = Math.floor((n - 1) / 26)) {
    suffix = String.fromCharCode(65 + (n - 1) % 26) + suffix;
  }
  return "分支 " + suffix;
}

function branchIsFolded(branch, parent) {
  return false;
}

function foldedBoardBranches(card) {
  return boardBranches(card).filter(branch => branchIsFolded(branch, card));
}

function boardThreadContents(card, folded) {
  const p = Store.project();
  const final = p.board.finalTurn;
  const sources = new Set(boardBranches(card).map(branch => branch.branchFrom.messageId));
  const saved = (card.messages || []).filter(m => m.reaction || sources.has(m.id));
  let html = saved.map(m => '<div class="board-saved" data-saved-id="' + esc(m.id) + '">' + boardMessageHTML(m) + '</div>').join('');
  if (final?.cardId !== card.id) return html;
  const reply = card.messages?.find(m => m.id === final.messageId);
  if (final.messageId && !reply) return html;
  if (saved.includes(reply)) return html;
  let content;
  if (reply && !reply.pending) {
    content = boardMessageHTML({...reply, boardX:reply.boardX ?? final.boardX, boardY:reply.boardY ?? final.boardY});
  } else {
    const prompt = reply && card.messages.find(m => m.id === reply.replyTo);
    content = '<aside tabindex="0" data-message-id="' + esc(final.messageId || 'draft:' + card.id) + '" class="board-draft' + (reply?.pending ? ' thinking' : '') + '" style="translate:' + (final.boardX || 0) + 'px ' + (final.boardY || 0) + 'px"><p>' +
      esc(prompt?.text || final.text || ((prompt?.attachments?.length || card.composerDraft?.attachments?.length) ? '附件提问' : '在下方输入，开始对话')) + '</p>' + (reply?.pending ? '<span class="board-thinking" aria-label="思考中"></span>' : '') + '</aside>';
  }
  return html + '<div class="board-final" data-final-card="' + esc(card.id) + '">' + content + '</div>';
}

function boardThreadEl(id) {
  return $('#cards-layer [data-thread-id="' + CSS.escape(id) + '"]');
}

function positionBoardThread(card) {
  const thread = boardThreadEl(card.id);
  const root = getCardEl(card.id);
  if (!thread || !root) return;
  thread.style.left = card.x + "px";
  thread.style.top = card.y + root.offsetHeight + 50 + "px";
}

function boardMessageEl(cardId, messageId) {
  return boardThreadEl(cardId)?.querySelector('[data-message-id="' + CSS.escape(messageId || "") + '"]');
}

function placeBoardBranches(p) {
  for (const card of p.board.cards) {
    const root = getCardEl(card.id), thread = boardThreadEl(card.id);
    if (root) root.hidden = false;
    if (thread) thread.hidden = false;
    positionBoardThread(card);
  }
  // Saved replies retain world bases; linked dragging applies one shared offset.
  const world = $('#board-world').getBoundingClientRect();
  const scale = p.board.view?.scale || 1;
  const saved = [...document.querySelectorAll('#cards-layer .board-saved')].map(wrapper => {
    const thread = wrapper.closest('[data-thread-id]');
    const card = Store.card(thread.dataset.threadId);
    const node = wrapper.querySelector('.board-message');
    const message = card?.messages?.find(m => m.id === node?.dataset.messageId);
    if (!message) return null;
    if (!message.boardPosition) {
      const rect = node.getBoundingClientRect();
      message.boardPosition = {x:(rect.left-world.left)/scale-(Number(message.boardX)||0),
        y:(rect.top-world.top)/scale-(Number(message.boardY)||0)};
    }
    return {wrapper,thread,message};
  }).filter(Boolean);
  for (const {wrapper,thread,message} of saved) {
    Object.assign(wrapper.style,{position:'absolute',left:(message.boardPosition.x-thread.offsetLeft)+'px',
      top:(message.boardPosition.y-thread.offsetTop)+'px'});
  }
  positionBoardFinalTurn(p);
}

function rememberBoardMessagePosition(card, message) {
  if (!card) return;
  if (message.boardPosition) return;
  const node = boardMessageEl(card.id,message.id);
  if (!node || !node.getClientRects().length) return;
  const rect = node.getBoundingClientRect(), world = $('#board-world').getBoundingClientRect();
  const scale = Store.project().board.view?.scale || 1;
  message.boardPosition = {x:(rect.left-world.left)/scale-(Number(message.boardX)||0),
    y:(rect.top-world.top)/scale-(Number(message.boardY)||0)};
}

function updateFoldedBranches() {
  if (S.mode === "chat") return;
  if (deferBoardPaintDuringDrag()) return;
  ensureVisibleFinalTurn(Store.project());
  for (const thread of $$("#cards-layer [data-thread-id]")) {
    const card = Store.card(thread.dataset.threadId);
    if (!card) continue;
    const html = boardThreadContents(card, []);
    if (thread._contents !== html) {
      thread.innerHTML = html;
      thread._contents = html;
    }
  }
  placeBoardBranches(Store.project());
  updateLinks();
}

function renderBoard() {
  if (deferBoardPaintDuringDrag()) return;
  WhiteboardObjects.trackWorkspace();
  if (!WhiteboardObjects.finishEdit(false)) return;
  const p = Store.project();
  if (!p) return;
  ensureVisibleFinalTurn(p);
  const layer = $("#cards-layer");
  WorkBoard.beforePaint();
  const balls=new Map([...layer.querySelectorAll(".wb-work agent-ball")].map(el=>[el.closest("[data-card-id]").dataset.cardId,el]));
  const cards = (p.board.cards || []).filter(c=>!["result","folder"].includes(c.type));
  renderBoardTool();
  layer.innerHTML = cards.map((c, i) => {
    for (const m of c.messages||[]) {const before=m.summary;prepareReplyTitle(c,m);if(before!==m.summary)Store.scheduleSave();}
    const root = cardHTML(c, i);
    if (!isConversationCard(c) || WhiteboardObjects.isObject(c)) return root;
    const folded = foldedBoardBranches(c);
    return root + '<section class="board-thread" data-thread-id="' + esc(c.id) +
      '" style="width:217px">' + boardThreadContents(c, folded) + "</section>";
  }).join("");
  for(const [id,ball] of balls){const slot=layer.querySelector('[data-card-id="'+id+'"] agent-ball');if(slot){ball.state=slot.state;slot.replaceWith(ball);}}
  WorkBoard.afterPaint();
  // Measure replies and Final Turn only after the current view scale is applied.
  ensureBoardView(true);
  applyBoardTransform();
  placeBoardBranches(p);
  updateBoardDraft();
  $("#board-count").textContent = cards.length + " 张卡片";

  // 画布视图
  requestAnimationFrame(() => { updateLinks(); updateMinimap(); });
  paintSelection();
}

function ensureBoardView(silent) {
  const p = Store.project();
  if (!p) return;
  if (p.board.view && !silent) return;
  if (!p.board.view) {
    const cards = (p.board.cards || []).filter(c=>!["result","folder"].includes(c.type));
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

// The project whiteboard and the work board share gestures, never a saved view.
const BoardViewport = {
  apply(world, v) {
    world.style.transform = "translate(" + v.x + "px," + v.y + "px) scale(" + v.scale + ")";
  },
  pan(e, canvas, v, draw, finish) {
    e.preventDefault();
    const {clientX, clientY, pointerId} = e;
    const ox = v.x, oy = v.y;
    let moved = false;
    const move = ev => {
      if (ev.pointerId !== pointerId) return;
      moved = true;
      v.x = ox + ev.clientX - clientX;
      v.y = oy + ev.clientY - clientY;
      draw();
    };
    const up = ev => {
      if (ev?.pointerId != null && ev.pointerId !== pointerId) return;
      document.removeEventListener("pointermove", move);
      document.removeEventListener("pointerup", up);
      document.removeEventListener("pointercancel", up);
      canvas.removeEventListener("lostpointercapture", up);
      window.removeEventListener("blur", up);
      if (canvas.hasPointerCapture(pointerId)) canvas.releasePointerCapture(pointerId);
      canvas.classList.remove("dragging");
      finish(moved);
    };
    canvas.classList.add("dragging");
    try { canvas.setPointerCapture(pointerId); } catch {}
    document.addEventListener("pointermove", move);
    document.addEventListener("pointerup", up);
    document.addEventListener("pointercancel", up);
    canvas.addEventListener("lostpointercapture", up);
    window.addEventListener("blur", up);
    return up;
  },
  zoom(canvas, v, clientX, clientY, factor) {
    const rect = canvas.getBoundingClientRect();
    const cx = clientX - rect.left, cy = clientY - rect.top;
    const wx = (cx - v.x) / v.scale, wy = (cy - v.y) / v.scale;
    v.scale = Math.round(Math.min(2.2, Math.max(0.25, v.scale * factor)) * 100) / 100;
    v.x = cx - wx * v.scale;
    v.y = cy - wy * v.scale;
  },
  wheel(e, canvas, v) {
    e.preventDefault();
    if (e.ctrlKey || e.metaKey) {
      this.zoom(canvas, v, e.clientX, e.clientY, Math.exp(-e.deltaY * 0.0016));
    } else {
      v.x -= e.deltaX;
      v.y -= e.deltaY;
    }
  }
};

function applyBoardTransform() {
  scheduleSelectionToolbar();
  const p = Store.project();
  if (!p || !p.board.view) return;
  const v = p.board.view;
  BoardViewport.apply($("#board-world"), v);
  $("#board-world").style.setProperty('--wb-inverse-scale',1/v.scale);
  const pct = Math.round(v.scale * 100);
  const zv = $(".zoom-value");
  if (zv) zv.textContent = pct + "%";
  updateMinimap();
}

function getCardEl(id) {
  return $('#cards-layer .card[data-card-id="' + CSS.escape(id) + '"]');
}
function cardHeight(c, el) {
  if (el) return el.offsetHeight || 150;
  return 150;
}

function updateLinks() {
  scheduleSelectionToolbar();
  const p = Store.project();
  if (!p) return;
  const group = $("#links-group");
  const origin = $("#board-world").getBoundingClientRect();
  const scale = p.board.view?.scale || 1;
  const bounds = (el) => {
    const r = el.getBoundingClientRect();
    return { x: (r.left - origin.left) / scale, y: (r.top - origin.top) / scale, w: r.width / scale, h: r.height / scale };
  };
  const highlightedTurns = new Set();
  const highlightedBranches = new Set();
  const highlightedSources = new Set();
  const markPath = (cardId, messageId, visited = new Set()) => {
    if (visited.has(cardId)) return;
    visited.add(cardId);
    const card = Store.card(cardId);
    if (!card) return;
    const nodes = [...(boardThreadEl(cardId)?.querySelectorAll('.board-saved > .board-message,.board-final > .board-message,.board-final > .board-draft') || [])];
    const end = messageId ? nodes.findIndex(node => node.dataset.messageId === messageId) : nodes.length - 1;
    for (const node of nodes.slice(0, end + 1)) highlightedTurns.add(node);
    if (card.branchFrom) {
      highlightedBranches.add(card.id);
      markPath(card.branchFrom.cardId, card.branchFrom.messageId, visited);
    }
  };
  for (const item of linkedBoardSelection()) markPath(item.cardId, item.messageId);
  let html = "";
  (p.board.links || []).forEach((l) => {
    const a = Store.card(l.from);
    const b = Store.card(l.to);
    if (!a || !b) return;
    const aEl = getCardEl(a.id);
    const bEl = getCardEl(b.id);
    if (aEl?.hidden || bEl?.hidden) return;
    const ah = cardHeight(a, aEl);
    const bh = cardHeight(b, bEl);
    const message = b.branchFrom?.cardId === a.id && boardMessageEl(a.id, b.branchFrom.messageId);
    const source = message ? bounds(message) : aEl ? bounds(aEl) : { x: a.x, y: a.y, w: a.w || 250, h: ah };
    const target = bEl ? bounds(bEl) : { x: b.x, y: b.y, h: bh };
    const rightward = target.x >= source.x + source.w / 2;
    const x1 = rightward ? source.x + source.w : source.x;
    const y1 = source.y + source.h / 2;
    const x2 = rightward ? target.x : target.x + target.w;
    const y2 = target.y + target.h / 2;
    const dx = Math.max(40, Math.abs(x2 - x1) / 2);
    const direction = rightward ? 1 : -1;
    const path = "M" + x1 + " " + y1 + " C" + (x1 + direction * dx) + " " + y1 + ", " + (x2 - direction * dx) + " " + y2 + ", " + x2 + " " + y2;
    const selectedBranch = highlightedBranches.has(b.id) || (!b.branchFrom && (S.selectedCardIds.includes(a.id) || S.selectedCardIds.includes(b.id)));
    if (message && selectedBranch) highlightedSources.add(message);
    html += '<path class="link-path' + (selectedBranch ? " selected" : "") + '" d="' + path +
      '" data-branch-link="' + esc(b.id) + '"></path>';
  });
  for (const list of $$("#cards-layer .board-thread:not([hidden])")) {
    const root = getCardEl(list.dataset.threadId);
    if (!root) continue;
    const index = list.querySelector(".branch-index");
    if (index) {
      const anchor = bounds(list.querySelector('[data-action="toggle-history"]') || root);
      const destination = bounds(index);
      const x1 = anchor.x + anchor.w, y1 = anchor.y + anchor.h / 2;
      const x2 = destination.x, y2 = destination.y + Math.min(destination.h / 2, 17);
      const mid = (x1 + x2) / 2;
      html += '<path class="link-path" data-branch-index-link d="M' + x1 + ' ' + y1 + ' C' + mid + ' ' + y1 + ',' +
        mid + ' ' + y2 + ',' + x2 + ' ' + y2 + '"></path>';
    }
    let from = bounds(root);
    for (const child of list.querySelectorAll('.board-saved > .board-message,.board-final > .board-message,.board-final > .board-draft')) {
      if (child.closest('.board-final') && p.board.finalTurn?.anchorMessageId) {
        const anchor = boardMessageEl(list.dataset.threadId, p.board.finalTurn.anchorMessageId);
        if (anchor && anchor !== child) from = bounds(anchor);
      }
      const to = bounds(child);
      const x1 = from.x + from.w / 2, x2 = to.x + to.w / 2;
      const y1 = from.y + from.h, y2 = to.y;
      const mid = (y1 + y2) / 2;
      const path = Math.abs(x1 - x2) < 0.5 ? 'M' + x1 + ' ' + y1 + ' L' + x2 + ' ' + y2 :
        'M' + x1 + ' ' + y1 + ' C' + x1 + ' ' + mid + ',' + x2 + ' ' + mid + ',' + x2 + ' ' + y2;
      html += '<path class="link-path' + (highlightedTurns.has(child) ? ' selected' : '') +
        '" data-turn-link d="' + path + '"></path>';
      from = to;
    }
  }
  group.innerHTML = html;
  $$("#cards-layer .board-message").forEach(el => el.classList.toggle("branch-path-source", highlightedSources.has(el)));
}

function updateMinimap() {
  const p = Store.project();
  const dots = $("#minimap-dots");
  const viewEl = $("#minimap-view");
  if (!p || !dots) return;
  const preview = $('#cards-layer .wb-object[data-resizing="true"]');
  const cards = (p.board.cards || []).map(c => c.id === preview?.dataset.cardId ?
    {...c, x:preview.offsetLeft, y:preview.offsetTop, w:preview.offsetWidth} : c);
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
function setCardSelection(ids) {
  S.selectedCardIds = ids;
  S.selectedMessageRefs = [];
  return ids;
}
function visibleBoardElement(el) {
  return !!el && el.getClientRects().length > 0 && el.getBoundingClientRect().width > 0;
}
function allBoardSelectionItems() {
  const items = [];
  for (const c of Store.project()?.board.cards || []) {
    const el = getCardEl(c.id);
    if (visibleBoardElement(el)) items.push({kind:"card",cardId:c.id,el});
    for (const node of boardThreadEl(c.id)?.querySelectorAll(".board-message[data-message-id],.board-draft[data-message-id]") || []) {
      if (visibleBoardElement(node)) items.push({kind:"message",cardId:c.id,messageId:node.dataset.messageId,el:node});
    }
  }
  return items;
}
function setBoardSelection(ids, refs, focus = null) {
  S.selectedCardIds = [...new Set(ids)].filter(id => Store.card(id));
  const covered = new Set(S.selectedCardIds);
  const seen = new Set();
  S.selectedMessageRefs = refs.filter(ref => {
    const key = ref.cardId + ":" + ref.messageId;
    if (covered.has(ref.cardId) || seen.has(key) || !(Store.card(ref.cardId)?.messages?.some(m=>m.id===ref.messageId) || (Store.project().board.finalTurn?.cardId === ref.cardId && ref.messageId === "draft:" + ref.cardId))) return false;
    seen.add(key); return true;
  }).map(ref=>({cardId:ref.cardId,messageId:ref.messageId}));
  S.selectedMessageId = focus || (S.selectedMessageRefs.length === 1 ? S.selectedMessageRefs[0].messageId : null);
}
function boardSelectionItems() {
  if (boardDragSession) return boardDragSession.selection;
  const all = allBoardSelectionItems();
  const available = new Set(all.filter(i=>i.kind==="message").map(i=>i.cardId+":"+i.messageId));
  const before=S.selectedMessageRefs || [],refs=before.filter(ref=>available.has(ref.cardId+":"+ref.messageId));
  const focus=before.some(ref=>ref.messageId===S.selectedMessageId)&&!refs.some(ref=>ref.messageId===S.selectedMessageId)?null:S.selectedMessageId;
  setBoardSelection(S.selectedCardIds, refs, focus);
  return linkedBoardSelection(all);
}
// Keep explicit selection as the user's intent; expand the same graph for paint and drag.
function linkedBoardSelection(all = null) {
  if (!all && boardDragSession) return boardDragSession.selection;
  all ||= allBoardSelectionItems();
  const cards = new Set(S.selectedCardIds);
  const key = (cardId,messageId) => cardId+":"+messageId;
  const messages = new Set((S.selectedMessageRefs || []).map(ref=>key(ref.cardId,ref.messageId)));
  const p = Store.project();
  let changed = true;
  while (changed) {
    changed = false;
    for (const card of p.board.cards) {
      if (card.branchFrom && messages.has(key(card.branchFrom.cardId,card.branchFrom.messageId)) && !cards.has(card.id)) {
        cards.add(card.id); changed = true;
      }
      let downstream = cards.has(card.id);
      for (const message of card.messages || []) {
        const id = key(card.id,message.id);
        if (messages.has(id)) downstream = true;
        if (downstream && !messages.has(id)) { messages.add(id); changed = true; }
      }
      const final = p.board.finalTurn;
      if (final?.cardId === card.id && (cards.has(card.id) || (final.anchorMessageId ? messages.has(key(card.id,final.anchorMessageId)) : downstream))) {
        for (const item of all.filter(i=>i.cardId===card.id && i.el.closest('.board-final'))) {
          const id = key(card.id,item.messageId);
          if (!messages.has(id)) { messages.add(id); changed = true; }
        }
      }
    }
  }
  return all.filter(item=>item.kind==='card' ? cards.has(item.cardId) : messages.has(key(item.cardId,item.messageId)));
}
function boardContextCards() {
  const cards = Store.selectedCards().slice();
  const covered = new Set(S.selectedCardIds);
  for (const ref of S.selectedMessageRefs || []) {
    if (covered.has(ref.cardId)) continue;
    const c=Store.card(ref.cardId);
    const final=Store.project().board.finalTurn;
    const message=c?.messages?.find(m=>m.id===ref.messageId) || (final?.cardId === ref.cardId && ref.messageId === "draft:" + ref.cardId ? {role:"user",text:final.text} : null);
    if (message) cards.push({...c,title:message.text?.slice(0,40)||"选中消息",desc:message.text||"",messages:[message]});
  }
  return cards;
}
function guardMessageObjectAction() {
  if (!S.selectedMessageRefs?.length) return false;
  toast("请选中对话顶部卡片后操作整段对话", "i-pointer");
  return true;
}
let selectionToolbarFrame = 0;
let selectionToolbarResizeObserver;
let selectionToolbarViewportObserver;
let selectionToolbarObserved = [];
function scheduleSelectionToolbar() {
  if (selectionToolbarFrame) return;
  selectionToolbarFrame = requestAnimationFrame(() => {
    selectionToolbarFrame = 0;
    positionSelectionToolbar();
  });
}
function positionToolbarMenus(bar,bounds) {
  for(const menu of bar.querySelectorAll('.wb-toolbar-menu:not([hidden])')){
    const available=bounds.right-bounds.left;
    menu.style.maxWidth=available+'px';menu.style.maxHeight=(bounds.bottom-bounds.top)+'px';menu.style.overflow='auto';
    if(menu.classList.contains('wb-palette'))menu.style.gridTemplateColumns='repeat('+Math.max(1,Math.min(10,Math.floor((available-26+7)/31)))+',24px)';
    const b=bar.getBoundingClientRect(),width=menu.offsetWidth,height=menu.offsetHeight;
    const x=Math.max(bounds.left,Math.min(bounds.right-width,b.left));
    const y=b.bottom+8+height<=bounds.bottom?b.bottom+8:Math.max(bounds.top,b.top-height-8);
    Object.assign(menu.style,{position:'fixed',left:x+'px',top:y+'px',bottom:'auto',right:'auto',margin:'0'});
  }
}
function closeFloatingToolbarMenus(bar) {
  bar.querySelectorAll('.wb-toolbar-menu').forEach(menu=>{if(menu.matches(':popover-open'))menu.hidePopover();menu.hidden=true;});
  bar.querySelectorAll('[aria-expanded="true"]').forEach(button=>button.setAttribute('aria-expanded','false'));
}
function positionSelectionToolbar() {
  if (boardDragSession?.dragging) return;
  const bars = [$("#object-toolbar"), $("#selection-bar")].filter(Boolean);
  const bar = bars.find(el=>el.id==="object-toolbar" ? !el.hidden : el.classList.contains("show"));
  const hide = el => {
    el.dataset.offscreen="true";
    closeFloatingToolbarMenus(el);
  };
  if (!bar || S.view!=="workspace" || S.mode==="chat" || S.tool!=="select") {bars.forEach(hide);return;}
  bars.filter(el=>el!==bar).forEach(hide);
  const pane=$("#board-pane"), canvas=$("#board-canvas");
  const area=canvas.getBoundingClientRect(), host=pane.getBoundingClientRect();
  const bounds={left:Math.max(area.left,host.left)+8,right:Math.min(area.right,host.right)-8,
    top:Math.max(area.top,host.top)+8,bottom:Math.min(area.bottom,host.bottom)-8};
  const intersects=(a,b)=>a.left<b.right&&a.right>b.left&&a.top<b.bottom&&a.bottom>b.top;
  const items=boardSelectionItems();
  const rects=items.map(item=>item.el.getBoundingClientRect()).filter(b=>intersects(b,bounds));
  if(!rects.length || bounds.right<=bounds.left || bounds.bottom<=bounds.top) {hide(bar);return;}
  const anchor={left:Math.min(...rects.map(b=>b.left)),right:Math.max(...rects.map(b=>b.right)),
    top:Math.min(...rects.map(b=>b.top)),bottom:Math.max(...rects.map(b=>b.bottom))};
  bar.dataset.offscreen="false";
  const controls=pane.querySelector('.board-controls');
  if(bar.dataset.inline==='true' && bar.parentElement===controls && area.height<280){
    positionToolbarMenus(bar,bounds);return;
  }
  if(bar.parentElement!==pane)pane.appendChild(bar);
  bar.dataset.inline='false';
  Object.assign(bar.style,{position:"absolute",bottom:"auto",right:"auto",transform:"none",maxWidth:(bounds.right-bounds.left)+"px"});
  const width=bar.offsetWidth,height=bar.offsetHeight;
  const clamp=(v,min,max)=>Math.max(min,Math.min(Math.max(min,max),v));
  const x=clamp((anchor.left+anchor.right-width)/2,bounds.left,bounds.right-width);
  const clearance=16;
  const above=anchor.top-clearance-height, below=anchor.bottom+clearance;
  let y=above>=bounds.top ? above : below+height<=bounds.bottom ? below :
    anchor.top-bounds.top>bounds.bottom-anchor.bottom ? bounds.top : bounds.bottom-height;
  y=clamp(y,bounds.top,bounds.bottom-height);
  bar.style.left=(x-host.left)+"px";bar.style.top=(y-host.top)+"px";
  bar.dataset.menuSide=y+height+110>bounds.bottom ? "above" : "below";
  positionToolbarMenus(bar,bounds);
  if(selectionToolbarResizeObserver){
    const observed=[bar,...items.map(item=>item.el)];
    if(observed.length!==selectionToolbarObserved.length||observed.some((el,i)=>el!==selectionToolbarObserved[i])){
      selectionToolbarResizeObserver.disconnect();observed.forEach(el=>selectionToolbarResizeObserver.observe(el));selectionToolbarObserved=observed;
    }
  }
}
function updateCardSelection() {
  WorkBoard.selectionChanged();
  updateFoldedBranches();
  paintSelection();
  renderDock();
  updateBoardDraft();
}
function paintSelection() {
  const selected = new Set(boardSelectionItems().map(item=>item.el));
  $$("#cards-layer .card").forEach((el) => {
    el.classList.toggle("selected", selected.has(el));
  });
  $$("#cards-layer .board-message[data-message-id],#cards-layer .board-draft[data-message-id]").forEach(el => {
    el.classList.toggle("selected", selected.has(el));
  });
  const final = Store.project()?.board.finalTurn;
  const target = selectedBoardComposer();
  $$(".board-final").forEach(el => {
    const active = target?.id === final?.cardId;
    el.classList.toggle("active", active);
    el.classList.toggle("inactive", !active);
  });
  renderSelectionBar();
}

function renderSelectionBar() {
  scheduleSelectionToolbar();
  WhiteboardObjects.renderToolbar();
  const bar = $("#selection-bar");
  if (!bar) return;
  const n = boardSelectionItems().length;
  if (n === 1 && WhiteboardObjects.isObject(Store.card(S.selectedCardIds[0]))) {
    bar.classList.remove("show");
    bar.replaceChildren();
    return;
  }
  if (!n || S.view !== "workspace" || S.mode === "chat") {
    bar.classList.remove("show");
    return;
  }
  const cards = boardContextCards();
  const imageOnly = cards.every(c => c.type === "image");
  const modelAttrs = imageOnly ? ' disabled title="当前不支持将白板图片发送给模型"' : '';
  const hasChat = cards.some((c) => (c.messages || []).length || c.type === "result" || c.type === "folder" || c.type === "note");
  bar.innerHTML =
    '<span class="sel-count">已选 ' + n + " 张</span>" +
    '<button class="sel-btn primary" data-action="generate"' + modelAttrs + '>' + icon("i-egg-cracked") + "<span>新 Work</span></button>" +
    '<button class="sel-btn" data-action="chat-from-selection"' + modelAttrs + '>' + icon("i-message") + "<span>新 Chat</span></button>" +
    '<button class="sel-btn" data-action="delete-selected"' + (S.selectedMessageRefs.length ? ' disabled title="请选中对话顶部卡片后操作整段对话"' : '') + '>' + icon("i-trash") + "<span>删除</span></button>" +
    '<button class="sel-close" data-action="clear-selection" title="取消选择">' + icon("i-x") + "</button>";
  bar.classList.add("show");
}

/* ---------------- 底部输入区 ---------------- */
function renderDock(selection) {
  S.generating = composerBusy();
  const modeHadFocus = document.activeElement?.closest('.dock-attach, .composer-mode-option');
  if (popoverAnchor?.dataset.action === "node-mode") closePopover();
  const dockWrap = $("#dock-wrap");
  const emptySlot = S.view === "workspace" && S.mode !== "board" ? $("#empty-composer") : null;
  const dock = emptySlot || $("#dock");
  if (!dock) return;
  finishComposerMotion(dock);
  if (dockWrap) {
    dockWrap.style.display = emptySlot ? "none" : "";
  }
  const oldInput = $("#dock-input");
  const hadFocus = oldInput && document.activeElement === oldInput;
  if (!selection && hadFocus) selection = [oldInput.selectionStart, oldInput.selectionEnd];
  const inactiveDock = emptySlot ? $("#dock") : $("#empty-composer");
  if (inactiveDock) inactiveDock.replaceChildren();
  dock.classList.add('unified-composer');dock.dataset.businessKind=businessSelection().kind;

  const model = Store.model(S.modelId);
  const selected = Store.selectedCards();
  const chatCard = S.mode !== "board" && S.activeChatCardId ? Store.card(S.activeChatCardId) : null;
  const nodeCard = composerCard();

  const attachHTML = S.attachments.length
    ? '<div class="attach-row">' + S.attachments.map((a, i) =>
        '<span class="attach-chip' + (a.type === 'image' ? ' image-attachment' : '') + '">' + (attachmentImage(a) || icon("i-file") + esc(a.name)) +
        '<button data-action="remove-attach" data-idx="' + i + '" title="移除">' + icon("i-x") + "</button></span>"
      ).join("") + "</div>"
    : "";

  const contextHTML = (!nodeCard && selected.length > 1)
    ? '<div class="context-strip"><span class="expand-label">上下文</span>' +
      selected.slice(0, 4).map((c) => '<span class="context-chip">' + icon("i-message") + esc(c.title.slice(0, 14)) + "</span>").join("") +
      (selected.length > 4 ? '<span class="context-chip">+' + (selected.length - 4) + "</span>" : "") + "</div>"
    : "";

  dock.innerHTML =
    attachHTML + contextHTML +
    '<div class="dock-top">' +
      '<textarea class="dock-input" id="dock-input" rows="1" placeholder="' +
        (chatCard ? "继续追问，或换一个模型验证…" : "今天我们要调研些什么？") +
        '"></textarea>' +
    "</div>" +
    '<div class="dock-bottom">' +
      '<button type="button" class="dock-attach" data-action="node-mode" data-input-mode="' + S.inputMode +
        '" title="附件与发送选项" aria-label="附件与发送选项" aria-expanded="false" aria-controls="popover-root">' + icon('i-plus') + '</button>' +
      '<span class="spacer"></span>' +
      '<span class="project-picker-host" id="project-model-picker"></span>' +
      '<button class="send-btn ' + (S.generating ? "generating" : "") + '" data-action="send" title="' +
        (S.generating ? "停止生成" : "发送 (Enter)") + '"' +
        (composerCanSend() ? "" : " disabled") + ">" +
        icon(S.generating ? "i-stop" : "i-arrow-up") + "</button>" +
      (S.generating ? '<button class="btn sm" data-action="stop-chat" title="只停止当前对话">停止</button>' : '') +
      ((chatQueues.get(nodeCard) || []).length ? '<span class="task-queue-status">' + chatQueues.get(nodeCard).length + ' 条等待中</span>' : '') +
    "</div>" +
    '<div class="dock-work-footer"'+(businessSelection().kind==='work'?'':' hidden')+'><label class="work-permission-wrap">'+icon('i-lock')+
      '<select class="pa-permission" id="project-ai-permission" aria-label="Work 执行权限"></select>'+icon('i-chevron-down')+'</label>'+
      '<button type="button" class="dock-project" data-action="choose-work-project" aria-label="选择工作项目">'+icon('i-folder')+'<span>选择项目</span>'+icon('i-chevron-down')+'</button></div>'+
    '<div class="pa-model-error" role="status" hidden></div>';

  projectPicker?.destroy();
  if (window.ProjectModelPicker) {
    projectPicker = ProjectModelPicker.mount($("#project-model-picker"), {selection:businessSelection(), models:businessCatalog()?.models || {data:[]},deepseekModels:S.availableModels,
      onChange(next) {rememberBusinessSelection(next);refreshBusinessModels(Store.project(),next.kind);updateBusinessPermission();}});
    const permission = $("#project-ai-permission");
    permission?.addEventListener("change", () => {WorkBoard.configureComposer({sandbox:permission.value});updateBusinessPermission();});
    refreshBusinessModels();
  }
  updateBusinessPermission();

  const input = $("#dock-input");
  if (input) {
    input.value = S.draft;
    input.style.height = "auto";
    input.style.height = Math.min(132, input.scrollHeight || 28) + "px";
    if (selection && S.view === "workspace") {
      input.focus({ preventScroll: true });
      input.setSelectionRange(...selection);
    }
  }
  if (modeHadFocus && S.view === "workspace") $(".dock-attach", dock).focus({ preventScroll: true });
  updateSendAvailability();
}

function composerBusy() {
  return businessSelection().kind==='work'?WorkBoard.isComposerBusy():!!currentChatJob()||!!businessAI?.isBusy(composerCard());
}
function composerCanSend() {
  if(businessSelection().kind==='work')return WorkBoard.isComposerBusy()||(!S.readingAttachments&&!!WorkBoard.composerConfig().workProjectId&&ProjectModelPicker.isSelectionAvailable(businessSelection(),businessCatalog()?.models,[])&&!!(S.draft.trim()||S.attachments.length));
  return composerBusy() || (!S.readingAttachments && !!(S.draft.trim() || S.attachments.length));
}

function updateSendAvailability() {
  const send = $('[data-action="send"]');
  if (send) {
    const busy = composerBusy();
    const hasDraft = !!(S.draft.trim() || S.attachments.length);
    const stopping = busy && !hasDraft;
    send.disabled = !!S.readingAttachments || !composerCanSend();
    send.classList.toggle("generating", stopping);
    send.title = stopping ? "停止生成" : busy ? "当前话题仍在执行" : "发送 (Enter)";
    send.innerHTML = icon(stopping ? "i-stop" : "i-arrow-up");
    send.setAttribute('aria-label',stopping?'停止当前'+(businessSelection().kind==='work'?'工作':'对话'):businessSelection().kind==='work'?'开始工作':'发送');
  }
}

function modelLogo(modelId) {
  const provider = /deepseek/i.test(modelId || '') ? 'deepseek' : 'openai';
  return '<img class="model-logo" src="./assets/models/' + provider + '.svg" alt="' + (provider === 'openai' ? 'OpenAI' : 'DeepSeek') + '" />';
}

function cleanBranchText(text) {
  const marker = '用户本轮请求：';
  return text?.startsWith('白板参考材料：') && text.includes(marker) ? text.slice(text.lastIndexOf(marker) + marker.length).trim() : text || '';
}

function branchDisplayMessages(card, visited = new Set()) {
  if (!card || visited.has(card.id)) return [];
  visited.add(card.id);
  const parent = card.branchFrom && Store.card(card.branchFrom.cardId);
  const messages = parent ? branchDisplayMessages(parent, visited) : [];
  const index = messages.findIndex(m => m.id === card.branchFrom?.messageId);
  return (index >= 0 ? messages.slice(0, index + 1) : []).concat(card.messages || []);
}

function attachmentImage(file) {
  return typeof ContentUI!=='undefined' && file.type==='image' ? ContentUI.imageHTML(file) : file.type === 'image' && /^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(file.dataUrl || '')
    ? '<img class="attachment-image" src="' + file.dataUrl + '" alt="' + esc(file.name) + '" />' : '';
}

function messageFilesHTML(message) { return message.attachments?.length ? '<div class="message-files">'+ContentUI.attachments(message.attachments)+'</div>' : ''; }

/* ---------------- 对话视图 ---------------- */
function chatAtBottom(scroll) {
  return scroll.scrollHeight - scroll.clientHeight - scroll.scrollTop < 32;
}

function readChatPosition() {
  const scroll = $("#chat-scroll");
  const thread = scroll.dataset.thread;
  if (!thread || !scroll.clientHeight) return null;
  if (chatAtBottom(scroll)) return { thread, bottom: true };
  const top = scroll.getBoundingClientRect().top;
  const header = $("#topbar").offsetHeight;
  const message = $$("[data-message-id]", scroll).find(el => el.getBoundingClientRect().bottom > top + header);
  return {
    thread, messageId: message?.dataset.messageId, offset: message?.getBoundingClientRect().top - top,
    scrollTop: scroll.scrollTop
  };
}

function restoreChatPosition(position) {
  const scroll = $("#chat-scroll");
  if (!position || position.thread !== scroll.dataset.thread || !scroll.clientHeight) return;
  if (position.alignEnd && position !== chatEndingPosition) return;
  if (position.bottom) {
    scroll.scrollTop = scroll.scrollHeight;
    return;
  }
  const message = position.messageId && $('[data-message-id="' + CSS.escape(position.messageId) + '"]', scroll);
  if (message && position.alignEnd) {
    const dockTop = $("#dock-wrap").getBoundingClientRect().top;
    const readingTop = Math.max(scroll.getBoundingClientRect().top, $("#topbar").getBoundingClientRect().bottom);
    if (dockTop <= readingTop) return;
    const endingLine = dockTop - (dockTop - readingTop) * 0.0225;
    scroll.scrollTop += message.getBoundingClientRect().bottom - endingLine;
  } else if (message) {
    scroll.scrollTop += message.getBoundingClientRect().top - scroll.getBoundingClientRect().top - position.offset;
  } else if (position.scrollTop != null) {
    scroll.scrollTop = position.scrollTop;
  }
}

function renderChat() {
  const scroll = $("#chat-scroll");
  if (!scroll) return;
  const p = Store.project();
  let card = S.activeChatCardId ? Store.card(S.activeChatCardId) : null;
  if (S.activeChatCardId && !card) S.activeChatCardId = null;
  if(card?.type==="work"){WorkBoard.renderDetail(card);return;}
  delete scroll.dataset.workDetail;
  const threadKey = card ? p.id + ":" + card.id : "";
  if (scroll.dataset.thread === threadKey && scroll.contains(document.activeElement) && document.activeElement.matches('input,select,textarea') && document.activeElement.closest('.pa-approval')) return;
  const openParts = new Set([...scroll.querySelectorAll('details[data-part-id][open]')].map(el=>el.dataset.partId));
  const follow = scroll.dataset.thread !== threadKey || chatAtBottom(scroll);
  const previousTop = scroll.scrollTop;
  scroll.dataset.thread = threadKey;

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
  const msgs = branchDisplayMessages(card);
  scroll.innerHTML =
    '<div class="chat-thread">' +
      (card.aiBinding || card.type === "work" ? ProjectAI.controlsHTML(card,icon) : "") +
      msgs.map(m => messageHTML(m)).join("") +
    "</div>";
  scroll.scrollTop = follow ? scroll.scrollHeight : previousTop;
  for (const part of scroll.querySelectorAll('details[data-part-id]')) if (openParts.has(part.dataset.partId)) part.open=true;
}

function messageHTML(m) {
  if (m.role === "user") {
    return '<div class="msg user" data-message-id="' + esc(m.id || "") + '"><div class="msg-body">' + esc(cleanBranchText(m.text)) + messageFilesHTML(m) + "</div></div>";
  }
  const model = m.projectAI && !m.model ? {name:"ChatGPT",short:"ChatGPT"} : Store.model(m.model || S.modelId);
  const streaming = m.pending;
  const prose = text => mdToHtml(text,m.workLookup);
  const sources = (m.sources || []).flatMap(source => {
    const link = typeof source === "string" ? source : source?.url || source?.link;
    if (typeof link !== "string" || !/^https?:\/\//i.test(link)) return [];
    try {
      const url = new URL(link);
      return ['<a class="source-chip" href="' + esc(url.href) + '" target="_blank" rel="noopener noreferrer">' +
        esc(source?.title || url.hostname) + icon("i-arrow-up-right") + "</a>"];
    } catch (error) {
      return [];
    }
  });
  const thinking = '<details class="msg-reason"' + (m.reasoning ? "" : " hidden") + '><summary>模型思考</summary><div>' +
    esc(m.reasoning || "") + "</div></details>";
  const failure = m.error ? '<div class="reply-failure">' + esc(m.error) +
    ' <button class="btn sm" data-action="retry-turn" data-id="' + esc(m.id) + '">重试</button></div>' : "";
  return (
    '<div class="msg ai" data-message-id="' + esc(m.id || "") + '"' + (streaming ? ' data-stream-reply' : '') + '>' +
      '<span class="msg-avatar">' + modelLogo(m.model) + "</span>" +
      '<div class="msg-body">' +
        '<div class="msg-meta"><b>' + esc(m.demo ? "演示回复" : model.name || model.short) + '</b><span class="msg-model">' +
        '' + "</span><span>" + esc(m.time || "") + "</span></div>" +
        (m.projectAI ? '' : thinking) +
        '<div class="msg-text">' + (m.parts?.length ? ProjectAI.partsHTML(m.parts,prose) : streaming && !m.text ? (m.queued ? "等待前一条消息完成…" : "正在生成…") : prose(m.text)) + "</div>" +
        (sources.length ? '<div class="source-row">' + sources.join("") + "</div>" : "") +
        failure +
        (m.sticker ? '<div class="sticker">' + esc(m.sticker) + "</div>" : "") +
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
  panel.inert = !kind;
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
  window.AgentDesk.home();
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
  if (tool !== "text") WhiteboardObjects.cancelCreate();
  S.tool = tool;
  $$(".tool-btn[data-tool]").forEach((b) => b.classList.toggle("active", b.dataset.tool === tool));
  renderBoardTool();
  WhiteboardObjects.renderToolbar();
}

function openNewProjectModal() {
  openModal(modalShell(
    "新建项目",
    "给项目起个名字，白板与对话都会归档在这里。",
    '<div class="field"><label>项目名称</label><input type="text" id="np-name" placeholder="例如：城市骑行调研" autofocus /></div>' +
    '<div class="field"><label>一句话描述（可选）</label><input type="text" id="np-desc" placeholder="想弄清楚什么？" /></div>',
    '<span class="spacer"></span><button class="btn" data-action="close-modal">取消</button>' +
    '<button class="btn primary" data-action="create-project">' + icon("i-plus") + "创建项目</button>"
  ));
  setTimeout(() => { const el = $("#np-name"); if (el) el.focus(); }, 40);
}

function openSettingsModal() {AppSettings.open();}
function legacySettingsModal() {
  let size = "—";
  try {
    const raw = localStorage.getItem(Store.KEY) || "";
    size = (new Blob([raw]).size / 1024).toFixed(1) + " KB";
  } catch (e) { /* ignore */ }
  openModal(modalShell(
    "设置",
    "项目保存在本机。发送时，对话内容和选中的附件会交给所选模型处理。",
    '<div class="field"><label>本地存储</label><div class="text-meta" style="display:flex;align-items:center;gap:10px;color:var(--ink-3)">' +
      '<span class="tag live">' + icon("i-lock") + "已启用</span><span>当前占用 " + size + "</span>" +
      '</div></div>' +
    '<div class="field"><label>AI 服务</label><div id="ai-status" class="model-status">' +
      icon("i-refresh") + "正在检测本地代理…" +
      '</div></div>' +
    '<div class="field"><label>数据</label><div style="display:flex;gap:8px;flex-wrap:wrap">' +
      '<button class="btn sm" data-action="export-snapshot">' + icon("i-download") + "导出本地快照</button>" +
      '<button class="btn sm" data-action="reset-data" style="color:var(--red)">' + icon("i-trash") + "清空并重置演示</button>" +
    "</div></div>" +
    '<div class="text-meta" style="display:flex;align-items:center;gap:8px;margin-top:18px;padding-top:14px;border-top:1px dashed var(--line);color:var(--ink-4)">' +
      '<svg data-brand-logo width="18" height="21" viewBox="0 0 48 56" aria-hidden="true">            <path class="egg-shell" d="M24 2C13 2 4.5 18.5 4.5 33.5 4.5 45 13 54 24 54s19.5-9 19.5-20.5C43.5 18.5 35 2 24 2Z"/>            <circle class="egg-yolk" cx="24" cy="35" r="12.5"/>            <path class="egg-eye" d="M20.2 33.5v6"/><path class="egg-eye" d="M27.8 33.5v6"/>          </svg>' +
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
  const label = S.availableModels.length ? "可用模型 " + S.availableModels.length :
    S.modelStatus === "checking" ? "正在检测模型" : "未检测到可用模型";
  const models = S.availableModels.length ? '<div class="model-status-list">' +
    S.availableModels.map(model => '<span class="tag">' + esc(model.name) + "</span>").join("") + "</div>" : "";
  return '<span class="tag ' + (ok ? "live" : "") + '">' + icon(ok ? "i-check" : "i-x") + esc(label) + "</span>" + btn + models;
}

function openUpdatesModal() {
  openModal(modalShell(
    "查看更新",
    "Eggist 正在快速迭代，以下是你可能错过的变化。",
    '<div style="display:flex;flex-direction:column;gap:10px">' +
      DB.updates.map((u) =>
        '<div style="border:1px solid var(--line);border-radius:11px;padding:12px 13px;background:var(--surface-soft)">' +
          '<div class="text-meta" style="display:flex;align-items:center;gap:8px;margin-bottom:4px"><b>' + esc(u.title) + '</b>' +
          '<span class="tag blue">' + esc(u.version) + '</span><span style="margin-left:auto;color:var(--ink-4);font-family:var(--font-mono)">' + esc(u.date) + "</span></div>" +
          '<div class="text-meta" style="color:var(--ink-3);line-height:1.6">' + esc(u.desc) + "</div>" +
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
  $(".search-pill").setAttribute("aria-expanded", "true");
  overlay.innerHTML =
    '<div class="search-box">' +
      '<div class="search-input-row">' + icon("i-search") +
        '<input id="search-input" placeholder="搜索对话、卡片、Work…" autocomplete="off" />' +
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
  $(".search-pill").setAttribute("aria-expanded", "false");
  overlay.innerHTML = "";
  overlay.onclick = null;
}
function renderSearchResults(q) {
  const box = $("#search-results");
  if (!box) return;
  const p = Store.project();
  const query = q.trim().toLowerCase();
  const cardMatches = (p.board.cards || []).filter((c) => {
    if (["result", "folder"].includes(c.type)) return false;
    if (!query) return true;
    return (c.title + " " + (c.desc || "") + " " + (c.messages || []).map((m) => m.text).join(" ")).toLowerCase().includes(query);
  }).slice(0, query ? 8 : 4);
  const resultMatches = [];
  const chatMatches = (p.chats || []).filter((h) => !query || (h.title + h.preview).toLowerCase().includes(query)).slice(0, query ? 6 : 3);

  const item = (kind, id, ico, title, sub) =>
    '<button class="search-item" data-jump="' + kind + '" data-id="' + id + '">' +
      '<span class="si-ico">' + icon(ico) + "</span>" +
      '<span class="si-main"><b>' + esc(title) + "</b><i>" + esc(sub) + "</i></span>" +
      '<span class="si-go">打开</span></button>';

  if (!query) {
    box.innerHTML =
      '<div class="search-group-label">最近卡片</div>' +
      cardMatches.map((c) => item("card", c.id, cardIcon(c), c.title, TYPE_META[c.type] ? TYPE_META[c.type].label : "卡片")).join("");
    return;
  }
  if (!cardMatches.length && !resultMatches.length && !chatMatches.length) {
    box.innerHTML = '<div class="empty-state" style="border:0;background:transparent;padding:34px 20px">' +
      '<span class="es-ico">' + icon("i-search") + "</span><b>没有找到「" + esc(q) + "」</b>" +
      "<p>试试搜索话题名称、Work 或分支。</p></div>";
    return;
  }
  box.innerHTML =
    (cardMatches.length ? '<div class="search-group-label">白板卡片</div>' + cardMatches.map((c) => item("card", c.id, cardIcon(c), c.title, stripMd(c.desc || "").slice(0, 46))).join("") : "") +
    (chatMatches.length ? '<div class="search-group-label">聊天记录</div>' + chatMatches.map((h) => item("chat", h.id, "i-message", h.title, h.preview.slice(0, 46))).join("") : "");
}

function jumpTo(kind, id) {
  if (kind === "card") {
    closeSearch();
    const card = Store.card(id);
    if (!card) { toast("这张卡片不在当前项目中"); return; }
    S.view = "workspace"; S.mode = "board"; setCardSelection([id]);
    S.selectedMessageId = null;
    selectBoardComposerCard();
    renderAll();
    requestAnimationFrame(() => centerCard(id));
    toast("已定位到卡片「" + card.title + "」", "i-search");
  } else if (kind === "result") {
    closeSearch();
    setMode("board");
  } else if (kind === "chat") {
    closeSearch();
    openChatById(id);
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
  const canvas = $("#board-canvas").getBoundingClientRect();
  const workspace = $("#view-workspace").getBoundingClientRect();
  const width = canvas.width || workspace.width * (window.innerWidth <= 650 ? 0.4 : 0.45);
  const height = canvas.height || workspace.height;
  return {
    x: (width * 0.5 - v.x) / v.scale,
    y: (height * 0.33 - v.y) / v.scale
  };
}
function focusDock() {
  const projectId=S.activeProjectId,cardId=S.inputCardId;
  setTimeout(() => {
    if(S.view!=="workspace" || S.activeProjectId!==projectId || S.inputCardId!==cardId || document.activeElement?.closest('.project-model-picker, .pa-approval, #modal-root'))return;
    const el = $("#dock-input");
    if (el) el.focus();
  }, 80);
}

/* ---------------- 卡片增删改 ---------------- */
function syncChatEntry(card, p = Store.project()) {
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
  if(!opts.from&&!opts.useSelection&&AppPreferences.get().defaultChatModel){S.modelId=AppPreferences.get().defaultChatModel;rememberBusinessSelection(AppPreferences.defaultChatSelection(businessSelection()));}
  const p = Store.project();
  if (!p) return null;
  const w = 217;
  let x, y;
  if (opts.point) {
    ({ x, y } = opts.point);
  } else if (opts.from) {
    x = opts.from.x + (getCardEl(opts.from.id)?.offsetWidth || opts.from.w || 250) + 96;
    y = opts.from.y + (opts.dir === "top" ? -300 : 300);
  } else {
    const c = canvasCenterWorld();
    const gap = 56;
    x = c.x - w / 2;
    y = c.y - 70;
    for (const other of p.board.cards.slice().sort((a, b) => a.x - b.x)) {
      const right = other.x + (getCardEl(other.id)?.offsetWidth || other.w || 250);
      const height = (getCardEl(other.id)?.offsetHeight || 150) + (boardThreadEl(other.id)?.offsetHeight || 0);
      if (y < other.y + height + gap && y + 150 + gap > other.y &&
          x < right + gap && x + w + gap > other.x) x = right + gap;
    }
  }
  const card = {
    id: uid("c"), type: "chat", x: Math.round(x), y: Math.round(y), w: w, expand: 0,
    kicker: "对话", title: opts.title || "新的对话", desc: opts.title ? "" : "选中卡片，在下方开始对话", tags: [],
    meta: { rounds: 0, branches: 0 }, model: S.modelId,
    messages: [], chatThread: true, excerpt: { branchTitles: [] }
  };
  p.board.cards.push(card);
  if (opts.from) {
    p.board.links.push({ id: uid("l"), from: opts.from.id, to: card.id });
    opts.from.meta = opts.from.meta || { rounds: 0, branches: 0 };
    opts.from.meta.branches = (opts.from.meta.branches || 0) + 1;
    opts.from.excerpt = opts.from.excerpt || {};
    opts.from.excerpt.branchTitles = (opts.from.excerpt.branchTitles || []).concat(card.title);
  }
  setCardSelection([card.id]);
  S.selectedMessageId = null;
  setComposerTarget("new", card.id);
  syncChatEntry(card, p);
  p.updated = "刚刚";
  return card;
}

function isBranchReply(message) {
  return (message.role === "ai" || message.role === "assistant") && !message.pending && !message.error;
}

function createBranchFrom(card, dir, messageId) {
  if (!card) return;
  const source = messageId
    ? (card.messages || []).find(m => m.id === messageId && isBranchReply(m))
    : (card.messages || []).findLast(isBranchReply);
  if (messageId && !source) return;
  Store.pushHistory();
  if (source) rememberBoardMessagePosition(card,source);
  const sourceNode = source && boardMessageEl(card.id,source.id);
  const sourceRect = sourceNode?.getBoundingClientRect();
  const worldRect = $('#board-world').getBoundingClientRect();
  const scale = Store.project().board.view?.scale || 1;
  const order = (boardBranches(card).at(-1)?.branchOrder || 0) + 1;
  const nc = createChatCard({ from: card, dir, title: source ? branchName(order) : "分支：" + (card.title || "未命名") });
  if (!nc) return;
  if (source) {
    card.chatThread = true;
    nc.branchFrom = { cardId: card.id, messageId: source.id };
    nc.branchOrder = order;
    if (sourceRect) {
      nc.x = Math.round((sourceRect.right-worldRect.left)/scale+64);
      nc.y = Math.round((sourceRect.top-worldRect.top)/scale);
    }
    nc.title = (card.title || "对话") + "分支";
    ensureVisibleFinalTurn(Store.project());
  }
  nc.desc = "从「" + card.title + "」长出的新分支，可以换一个模型继续验证。";
  nc.tags = [{ text: "分支", tone: "blue" }];
  nc.kicker = "对话";
  selectComposerCard(nc);
  if (S.mode !== "board") S.activeChatCardId = nc.id;
  Store.save();
  renderAll();
  toast("已创建分支，可以直接在下方继续提问", "i-branch");
  focusDock();
}

function createToolCard(tool, clientX, clientY) {
  const p = Store.project();
  if (!p) return;
  const pt = toWorld(clientX, clientY);
  if (tool === "sticky" || tool === "text") {
    WhiteboardObjects.create(tool === "sticky" ? "note" : "text", pt);
    return;
  }
  const base = {
    id: uid("c"), x: Math.round(pt.x), y: Math.round(pt.y), expand: 0,
    meta: { rounds: 0, branches: 0 }, model: S.modelId, messages: []
  };
  let card;
  Store.pushHistory();
  if (tool === "chat") {
    rememberBusinessSelection({...businessSelection(),kind:"chat"});
    card = createChatCard({ point: pt });
  } else if (tool === "sticky") {
    card = Object.assign(base, { type: "note", w: 210, kicker: "便签", title: "新便签", desc: "记下此刻的想法，稍后可以选中它创建 Work。" });
  } else if (tool === "text") {
    card = Object.assign(base, { type: "text", w: 260, kicker: "文本", title: "双击编辑这段文本" });
  } else if (tool === "frame") {
    card = Object.assign(base, { type: "frame", w: 430, kicker: "画框", title: "画框", desc: "把相关卡片拖进这个范围，框选后可以创建 Work。" });
  } else {
    card = Object.assign(base, { type: "shape", w: 190, kicker: "形状", title: "想法" });
  }
  if (tool !== "chat") p.board.cards.push(card);
  p.updated = "刚刚";
  setCardSelection([card.id]);
  if (tool === 'chat') selectComposerCard(card);
  if (tool === "chat" && S.mode !== "board") S.activeChatCardId = card.id;
  else if (tool !== "chat") selectBoardComposerCard();
  Store.save();
  S.tool = "select";
  $$(".tool-btn[data-tool]").forEach((b) => b.classList.toggle("active", b.dataset.tool === "select"));
  renderAll();
  requestAnimationFrame(() => { updateLinks(); updateMinimap(); });
  toast(tool === "chat" ? "对话卡片已就位，说说你想调研什么" : "已放下一张卡片", tool === "chat" ? "i-message" : "i-check");
  if (tool === "chat") focusDock();
}

function deleteById(id) {
  if (guardMessageObjectAction()) return;
  const p = Store.project();
  const c = Store.card(id);
  if (!p || !c) return;
  removeBoardCards(p, [id]);
  toast("已删除卡片「" + c.title + "」", "i-trash");
}
function deleteSelected() {
  if (guardMessageObjectAction()) return;
  const ids = S.selectedCardIds.slice();
  if (!ids.length) return;
  const p = Store.project();
  if (!p) return;
  const count = removeBoardCards(p, ids);
  toast("已删除 " + count + " 张卡片", "i-trash");
}
function removeBoardCards(p, ids) {
  const group = new Set(chatGroupIds(ids));
  Store.pushHistory();
  p.board.cards = p.board.cards.filter(c => !group.has(c.id));
  p.board.links = (p.board.links || []).filter(l => !group.has(l.from) && !group.has(l.to));
  p.chats = (p.chats || []).filter(h => !group.has(h.cardId));
  pruneTasks();
  setCardSelection(S.selectedCardIds.filter(id => !group.has(id)));
  if (group.has(S.activeChatCardId)) S.activeChatCardId = null;
  if (!S.selectedCardIds.length) {
    S.selectedMessageId = null;
  }
  p.updated = "刚刚";
  Store.save();
  renderAll();
  return group.size;
}
function duplicateCard(id) {
  if (guardMessageObjectAction()) return;
  const p = Store.project();
  const c = Store.card(id);
  if (!p || !c) return;
  if (c.aiBinding || c.type === "work") {toast("工作话题保留唯一绑定，请新建话题或使用分支","i-message");return;}
  Store.pushHistory();
  const copy = JSON.parse(JSON.stringify(c));
  copy.id = uid("c");
  const copiedIds = new Map((copy.messages || []).map(m => [m.id, uid("m")]));
  for (const message of copy.messages || []) {
    message.id = copiedIds.get(message.id);
    if (message.replyTo) message.replyTo = copiedIds.get(message.replyTo);
  }
  if (copy.finalTurn) {
    copy.finalTurn.cardId=copy.id;
    if (copy.finalTurn.messageId) copy.finalTurn.messageId=copiedIds.get(copy.finalTurn.messageId);
    if (copy.finalTurn.anchorMessageId) copy.finalTurn.anchorMessageId=copiedIds.get(copy.finalTurn.anchorMessageId);
  }
  Store.recoverInterruptedReplies(copy);
  delete copy.branchFrom;
  delete copy.branchClosed;
  delete copy.branchOrder;
  delete copy.branchManual;
  copy.x = c.x + 34;
  copy.y = c.y + 34;
  copy.expand = 0;
  copy.title = c.title + "（副本）";
  p.board.cards.push(copy);
  setCardSelection([copy.id]);
  S.selectedMessageId = null;
  selectBoardComposerCard();
  p.updated = "刚刚";
  Store.save();
  renderAll();
  toast("已复制卡片", "i-copy");
}
function cycleExpand(id) {
  const c = Store.card(id);
  if (!c) return;
  c.expand = ((c.expand || 0) + 1) % 3;
  Store.save();
  renderAll();
  requestAnimationFrame(() => { updateLinks(); updateMinimap(); });
}

function chatGroupIds(ids) {
  const group = new Set(ids);
  const queue = [...ids];
  while (queue.length) {
    const card = Store.card(queue.shift());
    if (!card) continue;
    for (const branch of boardBranches(card)) {
      if (group.has(branch.id)) continue;
      group.add(branch.id);
      queue.push(branch.id);
    }
  }
  return [...group];
}

function isConversationCard(card) {
  if (card.type === "work") return false;
  return card.type === "chat" || card.chatThread || !!card.messages?.length;
}

function openBoardCard(cardId, messageId = null) {
  const card = Store.card(cardId);
  if(card?.type==="work"){WorkBoard.openDetails(card.id);return;}
  if(card?.type==="work-project"){WorkBoard.select(card);return;}
  if (!card) return;
  if (card.type === "work") {
    setCardSelection([cardId]);S.selectedMessageId=null;S.activeChatCardId=cardId;selectComposerCard(card);setMode("split");
    correctBoardView();
    businessAI.sync(card,Store.project()).catch(error=>toast(error.message,"i-x"));
    requestAnimationFrame(()=>{const scroll=$("#chat-scroll");scroll.scrollTop=scroll.scrollHeight;});return;
  }
  if (!isConversationCard(card)) {
    openCardDetails(card);
    return;
  }

  const messages = card.messages || [];
  const index = messageId ? messages.findIndex(message => message.id === messageId) : -1;
  if (messageId && index < 0) return;
  let ending = index < 0 ? messages.at(-1) : messages[index];
  if (ending?.role === "user" && index >= 0) {
    for (let i = index + 1; i < messages.length; i++) {
      const reply = messages[i];
      if (reply.role === "user") break;
      if ((reply.role === "ai" || reply.role === "assistant") && (!reply.replyTo || reply.replyTo === messageId)) {
        ending = reply;
      }
    }
  }
  if(messageId)setBoardSelection([], [{cardId,messageId}],messageId);
  else {setCardSelection([cardId]);S.selectedMessageId=null;}
  S.activeChatCardId = cardId;
  const saved=messageId && !!boardMessageEl(cardId,messageId)?.closest('.board-saved');
  const node=saved && isBoardNodeCard(card,messageId);
  selectComposerCard(card,{openFinal:!saved||node,restoreDraft:!saved||node});
  setMode("split", ending?.id);
  correctBoardView();
}

let boardFocusAnimation;
function correctBoardView(animate = true, preview = null) {
  if (S.mode === "chat" || S.view !== "workspace") return;
  const card = selectedBoardComposer();
  const view = Store.project()?.board.view;
  const el = card && (boardMessageEl(card.id, S.selectedMessageId) || getCardEl(card.id));
  if (!view || !el || !el.getClientRects().length) return;
  // A draft in another conversation must never redirect this selection's view.
  if (preview?.closest('[data-thread-id]')?.dataset.threadId !== card.id) preview = null;
  if (workspaceMotion?.animations.length) {
    workspaceMotion.correctDraft = true;
    workspaceMotion.focusPreview = preview ? {cardId:card.id,messageId:preview.dataset.messageId} : null;
    return;
  }
  const area = $("#board-canvas").getBoundingClientRect();
  const bounds = el.getBoundingClientRect();
  const draft = preview?.getClientRects().length ? preview.getBoundingClientRect() : bounds;
  const world = $("#board-world");
  const from = getComputedStyle(world).transform;
  const visual = new DOMMatrixReadOnly(from);
  // The outer red boundary triggers correction; the inner green boundary
  // stops it. Both use the visible canvas short side, independent of zoom.
  const shortSide = Math.min(area.width,area.height);
  const shift = (lo, hi, draftLo, draftHi, min, max, offset) => {
    const size=max-min,red=shortSide*.14,green=shortSide*.23;
    let start=Math.min(lo,draftLo)+offset,end=Math.max(hi,draftHi)+offset;
    if (start>=min+red && end<=max-red) return 0;
    // A long thread cannot fit as a whole; keep the actual focused turn safe.
    if (end-start>size-2*green) { start=draftLo+offset; end=draftHi+offset; }
    if (start>=min+red && end<=max-red) return 0;
    if (end-start>size) {
      if (start<=min && end>=max) return 0;
      return start>min ? min-start : max-end;
    }
    const margin=Math.min(green,Math.max(0,(size-(end-start))/2));
    if (start<min+red) return min+margin-start;
    if (end>max-red) return max-margin-end;
    return 0;
  };
  const dx=shift(bounds.left,bounds.right,draft.left,draft.right,area.left,area.right,view.x-visual.e);
  const dy=shift(bounds.top,bounds.bottom,draft.top,draft.bottom,area.top,area.bottom,view.y-visual.f);
  if (!dx && !dy) return;
  boardFocusAnimation?.cancel();
  view.x += dx;
  view.y += dy;
  applyBoardTransform();
  if (animate && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
    boardFocusAnimation = world.animate([{ transform: from }, { transform: world.style.transform }], { duration: 220, easing: "ease-out" });
  }
  Store.scheduleSave();
}

/* ---------------- 发送与生成 ---------------- */
function sendMessage(override) {
  const input = $("#dock-input");
  const useDraft = override == null;
  const text = String(useDraft ? (input?.value ?? S.draft) : override).trim();
  const attachments = useDraft ? S.attachments.slice() : [];

  if (useDraft && S.readingAttachments) return;
  if (!text && !attachments.length) {
    toast("先写点什么，再发给 AI", "i-edit");
    if (input) input.focus();
    return;
  }
  if (!Store.project()) return;
  const project = Store.project(), selectedAI = {...businessSelection()};
  if(selectedAI.kind==="work"){WorkBoard.sendFromComposer(text,attachments,selectedAI,useDraft).catch(error=>toast(error.message,"i-x"));return;}
  if (selectedAI.provider === "deepseek" && !ProjectModelPicker.isSelectionAvailable(selectedAI,businessCatalog()?.models,S.availableModels)) {
    toast("所选 Deepseek 模型当前不可用，请重新选择模型","i-x");return;
  }
  const chosenModel=selectedAI.provider==="deepseek"?S.availableModels.find(m=>m.id===selectedAI.modelId):businessCatalog()?.models?.data?.find(m=>m.id===selectedAI.modelId);
  if(attachments.some(a=>a.type==="image")&&chosenModel?.inputModalities&&!chosenModel.inputModalities.includes("image")){toast("当前模型不支持图片，请切换模型，附件已保留");return;}
  const title = (text || attachments[0]?.name || "新的对话").slice(0, 20);
  let target = useDraft ? composerCard() : null;
  if (target && ((target.type === "work" ? "work" : "chat") !== selectedAI.kind ||
      (target.aiBinding ? "chatgpt" : target.messages?.length ? "deepseek" : selectedAI.provider) !== selectedAI.provider)) {
    target = null;
  }
  if (!target && useDraft && S.inputMode !== "new" && !composerCard()) {
    toast("当前发送目标不可用，请重新选择", "i-message");
    return;
  }
  if (!target) {
    Store.pushHistory();
    target = selectedAI.kind === "work" ? createWorkCard({title}) : createChatCard({ title,useSelection:true });
  }
  if (!target) return;

  setComposerTarget("continue", target.id);
  setCardSelection([target.id]);
  openTopicFinalTurn(target);
  if (S.mode !== "board") S.activeChatCardId = target.id;

  if (selectedAI.provider === "chatgpt" || selectedAI.kind === "work") {
    if (target.branchFrom && !target.aiBinding && !target.boardContext) target.boardContext=chatHistory(project,target,0).map(m=>m.role+": "+(Array.isArray(m.content)?m.content.filter(block=>block.type==="text").map(block=>block.text).join("\n"):m.content)).join("\n\n");
    sendBusinessTurn(target,project,text,attachments,selectedAI,useDraft);
  } else {
    S.modelId = selectedAI.modelId || S.modelId;
    runTurn(target, text, null, attachments, useDraft);
  }
}

function currentChatJob() {
  return chatTurns.get(composerCard()) || null;
}

function liveChatJob(job) {
  return S.projects.includes(job.p) && job.p.board.cards.includes(job.card) &&
    job.card.messages.includes(job.ai) && job.card.messages.includes(job.user);
}

function pruneTasks() {
  for (const [card, queue] of chatQueues) {
    const keep = queue.filter(job => {
      if (liveChatJob(job)) return true;
      job.controller.abort(); job.resolve?.(); return false;
    });
    if (keep.length) chatQueues.set(card, keep); else chatQueues.delete(card);
  }
  for (const [card, job] of chatTurns) {
    if (liveChatJob(job)) continue;
    chatTurns.delete(card); job.controller.abort(); job.resolve?.();
    if (chatQueues.has(card)) queueMicrotask(() => { startNextChat(card); renderAll(); });
  }

}

function startNextChat(card) {
  if (chatTurns.has(card)) return;
  const queue = chatQueues.get(card);
  const job = queue?.shift();
  if (!queue?.length) chatQueues.delete(card);
  if (!job) return;
  if (!liveChatJob(job)) { job.resolve?.(); startNextChat(card); return; }
  chatTurns.set(card, job);
  card.thinking = true;
  delete job.ai.queued;
  executeChat(job);
}

function messageContent(message) {
  return [message.text, ...(message.attachments || []).filter(file => file.type !== "image").map(file => "附件「" + file.name + "」\n" + file.text)]
    .filter(Boolean).join("\n\n");
}

function chatHistory(p, card, before) {
  const sections = [card.messages.slice(0, before)];
  const visited = new Set([card.id]);
  let branch = card.branchFrom;
  while (branch && !visited.has(branch.cardId)) {
    const parent = p.board.cards.find(c => c.id === branch.cardId);
    const end = parent?.messages?.findIndex(m => m.id === branch.messageId) ?? -1;
    if (end < 0) break;
    sections.unshift(parent.messages.slice(0, end + 1));
    visited.add(parent.id);
    branch = parent.branchFrom;
  }
  const history = sections.flat()
    .filter(m => !m.pending && !m.error && ["user", "ai", "assistant"].includes(m.role))
    .map(m => ({ role: m.role === "user" ? "user" : "assistant", content: (m.attachments || []).some(a => a.type === "image") ? [{type:"text",text:messageContent(m) || "图片"},...(m.attachments || []).filter(a=>a.type === "image").map(a=>({type:"image_url",image_url:{url:a.dataUrl||a.url}}))] : messageContent(m) }))
    .filter(m => m.content);
  if (card.boardContext) history.unshift({role:"user", content:"用户选中的白板参考材料：\n" + card.boardContext});
  return history;
}

async function runTurn(card, text, retry, attachments = [], consumeDraft = false) {
  const p = Store.project();
  if (!p || !card || !p.board.cards.includes(card)) return;
  if (retry && (chatTurns.get(card)?.ai === retry || (chatQueues.get(card) || []).some(job => job.ai === retry))) return;
  const model = { ...Store.model(S.modelId) };
  const controller = new AbortController();
  const user = retry
    ? card.messages.find(m => m.id === retry.replyTo && m.role === "user")
    : { id: uid("m"), role: "user", text, attachments, time: nowTime() };
  if (!user) return;

  chatEndingPosition = null;
  card.chatThread = true;
  delete card.forceHistoryFold;
  card.messages = card.messages || [];
  const ai = retry || { id: uid("m"), role: "ai", replyTo: user.id };
  if (!retry) card.messages.push(user, ai);
  setBoardFinalReply(p, card, ai);
  if (consumeDraft) {
    S.draft = "";
    S.attachments = [];
  }
  Object.assign(ai, {
    text: "", reasoning: "", sources: [], sticker: null, pending: true, queued: true,
    model: model.id, time: nowTime(), replyVersion: uid("reply")
  });
  delete ai.error;
  if(!ai.summaryManual)delete ai.summary;
  if(!ai.summaryManual)delete ai.summaryStatus;
  delete ai.summarySourceVersion;

  const job = { p, card, ai, user, controller, model, retry: !!retry };
  ContentUI.persist(user.attachments,p.id+':'+card.id).then(list=>{if(p.board.cards.includes(card)){user.attachments=list;Store.scheduleSave();}}).catch(()=>{});
  const done = new Promise(resolve => { job.resolve = resolve; });
  const queue = chatQueues.get(card) || [];
  queue.push(job); chatQueues.set(card, queue);
  card.thinking = true;
  if (S.mode !== "chat") S.selectedMessageId = ai.id;
  if (!card.titleManual && (!card.title || card.title === "新的对话")) card.title = (text || user.attachments?.[0]?.name || "新的对话").slice(0, 20);
  syncChatEntry(card, p);
  const saved = Store.save();
  if (consumeDraft && saved) Store.saveDraft();
  job.draftNeedsSave = consumeDraft && !saved;
  startNextChat(card);
  renderAll();
  if (text && !retry) correctBoardView();
  return done;
}

async function executeChat(job) {
  const { p, card, ai, user, controller, model } = job;
  const history = chatHistory(p, card, card.messages.indexOf(user));
  let frame = 0;
  try {
    const lookup=await window.WorkReader?.context(user.text||"",card.messages.slice(0,card.messages.indexOf(user)),controller.signal);
    if(controller.signal.aborted || !liveChatJob(job))return finishTurn(job,null,"已停止");
    delete ai.workLookup;
    if(lookup){
      ai.workLookup=lookup.info;
      history.push({role:"user",content:lookup.evidence});
    }
    const result = await Api.askAI({
      prompt: messageContent(user), images:await Promise.all((user.attachments || []).filter(a => a.type === "image").map(a => ContentUI.modelUrl(a))), model, history, signal: controller.signal, requireService:true,
      onDelta: (fullText, reasoning) => {
        if (chatTurns.get(card) !== job || !liveChatJob(job)) return;
        ai.text = fullText;
        ai.reasoning = reasoning || "";
        if (!frame) frame = requestAnimationFrame(() => {
          frame = 0;
          if (chatTurns.get(card) === job && liveChatJob(job) && Store.project() === p) updateStreamingReply(card, ai);
        });
      }
    });
    finishTurn(job, result);
  } catch (error) {
    finishTurn(job, null, error.message || "这次生成未完成，可重试");
  } finally {
    if (frame) cancelAnimationFrame(frame);
  }
}

function finishTurn(job, result, error) {
  if (chatTurns.get(job.card) !== job) return;
  chatTurns.delete(job.card);
  job.resolve?.();
  queueMicrotask(() => { startNextChat(job.card); renderAll(); });
  const { p, card, ai, model } = job;
  if (!liveChatJob(job)) { pruneTasks(); renderAll(); return; }
  card.thinking = false;
  delete ai.pending;
  delete ai.queued;
  if (!result) {
    ai.error = error;
    if (Store.save() && job.draftNeedsSave) Store.saveDraft();
    renderAll();
    toast(error, "i-stop");
    return;
  }
  Object.assign(ai, {
    text: result.text, reasoning: result.reasoning || "", sources: result.sources || [],
    sticker: result.sticker || null, model: result.model || model.id,
    demo: !!result.demo
  });
  card.model = ai.model;
  card.meta = card.meta || { rounds: 0, branches: 0 };
  card.meta.rounds = (card.messages || []).filter(m => (m.role === "ai" || m.role === "assistant") && !m.pending && !m.error && m.text).length;
  const tokens = result.tokens || Math.round(String(result.text || "").length * 1.8);
  card.tokens = (card.tokens || 0) + tokens;
  card.kicker = "对话";
  card.desc = stripMd(result.text).slice(0, 90);

  S.usage.today.rounds += 1;
  S.usage.today.tokens += tokens;
  const wk = S.usage.week.at(-1);
  if (wk) { wk.rounds += 1; wk.tokens += tokens; }
  S.usage.activities.unshift({
    icon: "i-message", tone: "blue",
    title: "「" + String(card.title).slice(0, 18) + "」完成一轮对话",
    sub: model.short, time: "刚刚"
  });
  if (S.usage.activities.length > 9) S.usage.activities.length = 9;

  syncChatEntry(card, p);
  p.updated = "刚刚";
  if (Store.save() && job.draftNeedsSave) Store.saveDraft();
  renderAll();
  if (!ai.demo) scheduleReplySummary(p, card, ai);
  if (Store.project() === p) {
    flashSticker(result.sticker);
  }
}

function stopTurn(job = currentChatJob()) {
  if (!job) return;
  job.controller.abort();
  finishTurn(job, null, "已停止生成，可重试");
}

function applyBoardHistory(action) {
  if (!Store[action]()) return false;
  pruneTasks();
  Store.save();
  Store.saveDraft(false);
  renderAll();
  return true;
}

function updateStreamingReply(card, message) {
  const scroll = $("#chat-scroll");
  const reply = S.activeChatCardId === card.id && scroll.querySelector('[data-message-id="' + message.id + '"] .msg-text');
  if (reply) {
    const follow = chatAtBottom(scroll);
    reply.innerHTML = message.text ? mdToHtml(message.text,message.workLookup) : "正在生成…";
    const thinking = reply.parentElement.querySelector(".msg-reason");
    if (thinking && message.reasoning) {
      thinking.hidden = false;
      thinking.querySelector("div").textContent = message.reasoning;
    }
    if (chatEndingPosition) restoreChatPosition(chatEndingPosition);
    else if (follow) scroll.scrollTop = scroll.scrollHeight;
  }
  updateFoldedBranches();
  const streamingCard = boardThreadEl(card.id)?.querySelector('[data-message-id="' + message.id + '"][data-board-stream]');
  if (streamingCard) {
    streamingCard.querySelector("p").textContent = stripMd(message.text || message.reasoning) || "正在生成…";
    streamingCard.querySelector(".board-reason").hidden = !!message.text || !message.reasoning;
    updateLinks();
  }
  const body = getCardEl(card.id)?.querySelector(".card-body");
  if (body) {
    let desc = body.querySelector(".card-desc");
    if (!desc) {
      desc = document.createElement("p");
      desc.className = "card-desc";
      body.querySelector(".card-title").after(desc);
    }
    desc.textContent = boardAnswerPreview(message.text);
    placeBoardBranches(Store.project());
    updateLinks();
  }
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
  if (WhiteboardObjects.pointerDown(e)) return;
  const cardEl = e.target.closest(".card");
  const portEl = e.target.closest(".port");
  const actionEl = e.target.closest("[data-action]");

  finishWorkspaceMotion();
  boardFocusAnimation?.cancel();
  if (S.tool === "hand" || e.button === 1) {
    e.preventDefault();
    startPan(e);
    return;
  }
  if(e.target.closest("[data-wb],.wb-result,.wb-approval,input,textarea,select"))return;
  if (portEl && cardEl) {
    e.preventDefault();
    startLinkDrag(cardEl.dataset.cardId, e);
    return;
  }
  if (actionEl) return;
  if (S.tool === "work") {
    e.preventDefault();Store.pushHistory();createWorkCard({point:toWorld(e.clientX,e.clientY)});setTool("select");renderAll();focusDock();
    return;
  }
  const messageEl = e.target.closest(".board-message,.board-draft");
  if (messageEl) {
    e.preventDefault();
    focusBoardTarget(messageEl);
    const ref = {cardId:messageEl.closest("[data-thread-id]").dataset.threadId,messageId:messageEl.dataset.messageId};
    const refs = S.selectedMessageRefs || [];
    const selected = refs.some(r=>r.cardId===ref.cardId && r.messageId===ref.messageId);
    if (e.shiftKey) setBoardSelection(S.selectedCardIds,selected ? refs.filter(r=>r.cardId!==ref.cardId || r.messageId!==ref.messageId) : refs.concat(ref));
    else if (!selected) setBoardSelection([], [ref], ref.messageId);
    selectBoardComposerCard();
    updateCardSelection();
    if (!e.shiftKey) startCardDrag(e);
    return;
  }
  if (cardEl) {
    e.preventDefault();
    focusBoardTarget(cardEl);
    const id = cardEl.dataset.cardId;
    S.selectedMessageId = null;
    if (S.tool === "arrow") {
      e.preventDefault();
      startLinkDrag(id, e);
      return;
    }
    if (!S.selectedCardIds.includes(id)) {
      if (e.shiftKey) setBoardSelection(S.selectedCardIds.concat(id),S.selectedMessageRefs || []);
      else setCardSelection([id]);
    } else if (e.shiftKey) {
      setBoardSelection(S.selectedCardIds.filter((x) => x !== id),S.selectedMessageRefs || []);
    }
    selectBoardComposerCard();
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
    e.preventDefault();
    focusBoardTarget($("#board-canvas"));
    const textSelection = window.getSelection();
    if (textSelection?.anchorNode && $("#board-canvas").contains(textSelection.anchorNode)) textSelection.removeAllRanges();
    startMarquee(e);
  } else {
    startPan(e);
  }
}

function focusBoardTarget(el) {
  if(!el.hasAttribute('tabindex'))el.tabIndex=-1;
  el.focus({preventScroll:true});
}
function startCardDrag(e) {
  boardDragSession?.finish();
  const p = Store.project();
  const scale = p.board.view?.scale || 1;
  const startX = e.clientX, startY = e.clientY;
  // Freeze the complete deduplicated group before moving. Never derive a child's
  // next position from its parent's already-updated coordinates.
  placeBoardBranches(p);
  const selection = boardSelectionItems();
  const items = selection.filter(it=>it.kind==='card').map(it=>{
    const c=Store.card(it.cardId);
    const thread=boardThreadEl(c.id);
    return {c,el:it.el,x:c.x,y:c.y,thread,threadY:parseFloat(thread?.style.top)||0,
      saved:[...(thread?.querySelectorAll('.board-saved') || [])].map(el=>({el,x:parseFloat(el.style.left)||0,y:parseFloat(el.style.top)||0}))};
  });
  const selectedElements = new Set(selection.map(it=>it.el));
  const messages = selection.filter(it=>it.kind==='message').map(it=>{
    const final = it.el.closest('.board-final');
    if (final) {
      const anchorId = p.board.finalTurn?.anchorMessageId;
      const anchor = anchorId ? boardMessageEl(it.cardId,anchorId) : [...(boardThreadEl(it.cardId)?.querySelectorAll('.board-saved > .board-message') || [])].at(-1);
      // Final Turn already follows this moving anchor; applying an offset too
      // would move it twice. Without a reply anchor it follows its root thread.
      if (selectedElements.has(anchor) || (!anchor && items.some(item=>item.c.id===it.cardId))) return null;
    }
    const m=it.el.matches('.board-draft') ? p.board.finalTurn : Store.card(it.cardId)?.messages?.find(m=>m.id===it.messageId);
    return m ? {cardId:it.cardId,messageId:it.messageId,draft:it.el.matches('.board-draft'),el:it.el,x:Number(m.boardX)||0,y:Number(m.boardY)||0} : null;
  }).filter(Boolean);
  if (!items.length && !messages.length) return;
  const capture = $('#board-canvas');
  let moved = false, frame = 0, latestX = startX, latestY = startY;
  const apply = () => {
    frame = 0;
    if (!moved || Store.project() !== p || S.view !== 'workspace') return;
    const dx = (latestX - startX) / scale, dy = (latestY - startY) / scale;
    for (const it of items) {
      it.c.x = it.x + dx; it.c.y = it.y + dy;
      if (it.c.workVersion) it.c.workManual=true;
      if (it.c.branchFrom) it.c.branchManual = true;
      if (it.el) { it.el.style.left=it.c.x+'px'; it.el.style.top=it.c.y+'px'; }
      if (it.thread) {
        it.thread.style.left=it.c.x+'px'; it.thread.style.top=(it.threadY+dy)+'px';
      }
    }
    for (const it of messages) {
      // History synchronization replaces message objects. Resolve the live
      // object by ID rather than writing coordinates into an obsolete copy.
      const m=it.draft ? p.board.finalTurn : Store.card(it.cardId)?.messages?.find(m=>m.id===it.messageId);
      if (!m || it.draft && m.cardId!==it.cardId) continue;
      m.boardX=it.x+dx; m.boardY=it.y+dy;
      it.el.style.translate=m.boardX+'px '+m.boardY+'px';
    }
    // Saved replies use absolute world bases. Rebase their wrappers after moving
    // their thread, without reading layout or changing their own offsets again.
    for (const it of items) {
      for (const saved of it.saved) {
        saved.el.style.left=(saved.x-dx)+'px'; saved.el.style.top=(saved.y-dy)+'px';
      }
    }
    positionBoardFinalTurn(p);
    updateLinks(); updateMinimap(); scheduleSelectionToolbar();
  };
  const move = ev => {
    if (Store.project() !== p || S.view !== 'workspace' || S.mode === 'chat') { up(); return; }
    latestX=ev.clientX; latestY=ev.clientY;
    if (!moved && Math.hypot(latestX-startX,latestY-startY)>3) {
      Store.pushHistory(); moved=true;
      boardDragSession.dragging=true;
      $('#board-pane').dataset.selectionDragging='true';
      $$('#selection-bar,#object-toolbar').forEach(closeFloatingToolbarMenus);
      items.forEach(it=>it.el?.classList.add('dragging'));
      // Capture only real drags so stationary clicks/double-clicks retain their
      // original target, while an outside release still ends this session.
      try { capture.setPointerCapture(e.pointerId); } catch {}
    }
    if (moved && !frame) frame=requestAnimationFrame(apply);
  };
  const up = ev => {
    if (ev?.type==='pointerup') move(ev);
    if (frame) cancelAnimationFrame(frame);
    apply();
    document.removeEventListener('pointermove',move);
    document.removeEventListener('pointerup',up);
    document.removeEventListener('pointercancel',up);
    capture.removeEventListener('lostpointercapture',up);
    window.removeEventListener('blur',up);
    if (capture.hasPointerCapture(e.pointerId)) capture.releasePointerCapture(e.pointerId);
    items.forEach(it=>it.el?.classList.remove('dragging'));
    boardDragSession = null;
    if (moved) { p.updated='刚刚'; Store.scheduleSave(); }
    // Coalesce any number of backend paints into one after releasing the group.
    const repaint=boardRenderPending;
    boardRenderPending=false;
    if (repaint && S.view==='workspace' && S.mode!=='chat') renderBoard();
    positionSelectionToolbar();
    delete $('#board-pane').dataset.selectionDragging;
    scheduleSelectionToolbar();
  };
  boardDragSession = {project:p,selection,finish:up};
  document.addEventListener('pointermove',move);
  document.addEventListener('pointerup',up);
  document.addEventListener('pointercancel',up);
  capture.addEventListener('lostpointercapture',up);
  window.addEventListener('blur',up);
}

function startMessageDrag(e, message, el) {
  const scale = Store.project().board.view?.scale || 1;
  const ox = Number(message.boardX) || 0, oy = Number(message.boardY) || 0;
  let moved = false;
  const move = (ev) => {
    const dx = ev.clientX - e.clientX, dy = ev.clientY - e.clientY;
    if (!moved) {
      if (Math.hypot(dx, dy) <= 3) return;
      Store.pushHistory();
      moved = true;
    }
    message.boardX = Math.round(ox + dx / scale);
    message.boardY = Math.round(oy + dy / scale);
    el.style.translate = message.boardX + "px " + message.boardY + "px";
    updateLinks();
  };
  const end = () => {
    document.removeEventListener("pointermove", move);
    document.removeEventListener("pointerup", end);
    document.removeEventListener("pointercancel", end);
    if (moved) Store.scheduleSave();
  };
  document.addEventListener("pointermove", move);
  document.addEventListener("pointerup", end);
  document.addEventListener("pointercancel", end);
}

function startPan(e) {
  const p = Store.project();
  const v = p.board.view || { x: 0, y: 0, scale: 1 };
  BoardViewport.pan(e, $("#board-canvas"), v, applyBoardTransform, moved => {
    if (moved) Store.scheduleSave();
  });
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
  const initialIds = S.selectedCardIds.slice(), initialRefs = (S.selectedMessageRefs || []).slice();
  const initialFocus = S.selectedMessageId;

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

    if (!moved) return;
    const left=Math.min(e.clientX,ev.clientX),right=Math.max(e.clientX,ev.clientX);
    const top=Math.min(e.clientY,ev.clientY),bottom=Math.max(e.clientY,ev.clientY);
    const hit=allBoardSelectionItems().filter(item=>{
      const b=item.el.getBoundingClientRect();
      return b.left<right && b.right>left && b.top<bottom && b.bottom>top;
    });
    const ids=hit.filter(it=>it.kind==="card").map(it=>it.cardId);
    const refs=hit.filter(it=>it.kind==="message").map(({cardId,messageId})=>({cardId,messageId}));
    setBoardSelection(e.shiftKey ? initialIds.concat(ids) : ids,e.shiftKey ? initialRefs.concat(refs) : refs);
    paintSelection();
  };
  const up = (ev) => {
    document.removeEventListener("pointermove", move);
    document.removeEventListener("pointerup", up);
    document.removeEventListener("pointercancel", up);
    el.remove();
    if (ev.type === "pointercancel") setBoardSelection(initialIds,initialRefs,initialFocus);
    else if (!moved && !e.shiftKey) {setCardSelection([]);S.selectedMessageId=null;}
    selectBoardComposerCard();
    updateCardSelection();
  };
  document.addEventListener("pointermove", move);
  document.addEventListener("pointerup", up);
  document.addEventListener("pointercancel", up);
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
    cleanup();
    if (ev.type === "pointercancel") return;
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
  const cleanup = () => {
    document.removeEventListener("pointermove", move);
    document.removeEventListener("pointerup", up);
    document.removeEventListener("pointercancel", up);
    cancelLinkGesture = null;
    path.remove();
    $$("#cards-layer .card").forEach((el) => el.classList.remove("link-target"));
  };
  cancelLinkGesture = cleanup;
  document.addEventListener("pointermove", move);
  document.addEventListener("pointerup", up);
  document.addEventListener("pointercancel", up);
}

function zoomAt(clientX, clientY, factor) {
  const p = Store.project();
  if (!p || !p.board.view) return;
  BoardViewport.zoom($("#board-canvas"), p.board.view, clientX, clientY, factor);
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
  if (S.view !== "workspace" || S.mode === "chat") return;
  if (e.target.closest && e.target.closest(".tree-list, .modal, .popover, .dock")) return;
  const p = Store.project();
  if (!p || !p.board.view) return;
  finishWorkspaceMotion();
  boardFocusAnimation?.cancel();
  BoardViewport.wheel(e, $("#board-canvas"), p.board.view);
  applyBoardTransform();
  Store.scheduleSave();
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
  if(c.type==="work"||c.type==="work-project"){WorkBoard.select(c);return;}
  if (c.type === "work") {
    showPopover(anchor,'<div class="popover-label">Work</div>'+popItem("open-card",id,"i-maximize","查看工作话题","定位最新工作情况")+
      popItem("rename-business-topic",id,"i-edit","重命名话题","同步更新白板与左栏")+popItem("delete-card",id,"i-trash","移除卡片","保留后端话题记录"),248);return;
  }
  if (WhiteboardObjects.isObject(c)) {
    showPopover(anchor,
      '<div class="popover-label">白板对象</div>' + popItem('rename-card',id,'i-edit','重命名标题','手动标题不会被自动覆盖') +
      (c.type !== "image" ? popItem("edit-whiteboard", id, "i-type", "编辑文字", "在白板上直接编辑") : '') +
      (c.messages?.length ? popItem("open-card", id, "i-message", "查看历史对话", "保留旧对象附带的对话记录") : '') +
      popItem("duplicate-card", id, "i-copy", "复制", "保留内容和样式") +
      (c.type !== "image" ? popItem("generate-one", id, "i-egg-cracked", "新 Work", "使用对象文字") : '') +
      popItem("delete-card", id, "i-trash", "删除", "可撤销"), 248);
    return;
  }
  showPopover(anchor,
    '<div class="popover-label">卡片</div>' + popItem('rename-card',id,'i-edit','重命名标题','手动标题不会被自动覆盖') +
    (c.branchFrom ? popItem("collapse-branch", id, "i-layers", "收起分支", "放回分支列表") : "") +
    popItem("open-card", id, "i-maximize", "打开卡片", isConversationCard(c) ? "在双栏查看对话" : "查看卡片详情") +
    popItem("continue-card", id, "i-message", "继续对话", "在对话视图中继续追问") +
    popItem("branch-card", id, "i-branch", "创建分支", "从这张卡片长出新节点") +
    (c.aiBinding ? popItem("rename-business-topic",id,"i-edit","重命名话题","同步更新白板与左栏") : popItem("duplicate-card", id, "i-copy", "复制卡片", "保留一份副本")) +
    popItem("reaction-card", id, "i-sparkles", c.reaction ? "更换表情" : "添加表情", "在白板标记这张卡片") +
    '<div class="popover-sep"></div>' +
    popItem("generate-one", id, "i-egg-cracked", "新 Work", "引用这张卡片创建 Work") +
    popItem("delete-card", id, "i-trash", "删除卡片", "可用 Ctrl+Z 撤销"),
    248
  );
}

function openModelPopover(anchor) {
  const options = S.availableModels;
  const empty = S.modelStatus === "checking" ? "正在检测模型…" :
    S.modelStatus === "offline" ? "模型代理离线，当前可使用演示回复" :
    S.modelStatus === "error" ? "模型检测失败，可在设置中重试" : "上游未返回可用模型";
  showPopover(anchor,
    '<div class="popover-label">模型</div>' +
    (options.length ? options.map((m) =>
      '<button class="popover-item ' + (m.id === S.modelId ? "active" : "") + '" data-action="set-model" data-id="' + esc(m.id) + '">' +
        '<span class="pi-ico" style="background:' + m.color + '1f;color:' + m.color + '">' + esc(m.provider) + "</span>" +
        '<span class="pi-main"><b>' + esc(m.name) + "</b><i>" + esc(m.note) + "</i></span>" +
        (m.id === S.modelId ? icon("i-check", "pi-check") : "") +
      "</button>"
    ).join("") : '<div class="popover-label">' + esc(empty) + "</div>"),
    258
  );
}

let modelRequest = 0;
async function refreshAvailableModels() {
  const request = ++modelRequest;
  const result = await Api.listModels();
  if (request !== modelRequest) return;
  S.modelStatus = result.status;
  const seen = new Set();
  S.availableModels = result.data.flatMap(entry => {
    if (typeof entry?.id !== "string" || !entry.id || seen.has(entry.id)) return [];
    seen.add(entry.id);
    const known = Store.DB.models.find(m => m.id === entry.id);
    const name = typeof entry.name === "string" ? entry.name : entry.id;
    return [{ color: "#4848f3", provider: "AI", ...known, ...entry, id: entry.id, short: name, name, note: entry.inputModalities?entry.inputModalities.includes("image")?"支持图片输入":"仅文本输入":"图片输入能力未确认" }];
  });
  if (S.availableModels.length && !S.availableModels.some(m => m.id === S.modelId)) {
    S.modelId = S.availableModels.find(m => m.id === result.model)?.id || S.availableModels[0].id;
  }
  const label = $('[data-action="pick-model"] .m-name');
  if (label) label.textContent = S.availableModels.length ? Store.model().short : "模型";
  const status = $("#ai-status");
  if (status) status.innerHTML = renderAiStatus(S.availableModels.length > 0);
  projectPicker?.update({selection:businessSelection(),models:businessCatalog()?.models || {data:[]},deepseekModels:S.availableModels});
}

function openNodeModePopover(anchor) {
  const target = composerCard();
  const preparedBranch = S.inputMode === "branch" ? target : null;
  const origin = preparedBranch?.branchFrom;
  const visibleCard = S.mode === "board"
    ? (S.selectedCardIds.length === 1 ? Store.card(S.selectedCardIds[0]) : null)
    : Store.card(S.activeChatCardId);
  const current = origin ? Store.card(origin.cardId) : target?.messages?.length ? target : visibleCard;
  const replies = current?.messages?.filter(isBranchReply) || [];
  const selectedReplyId = origin?.messageId || S.selectedMessageId;
  const selectedReply = replies.find(reply => reply.id === selectedReplyId);
  const reply = selectedReply || (origin ? null : replies.at(-1));
  const resumeCard = S.inputMode === "continue" ? target : current?.messages?.length ? current : null;
  const replyLabel = reply ? `「${current.title}」的第 ${replies.indexOf(reply) + 1} 条 AI 回复` : "";
  const options = [
    { mode: "continue", cardId: resumeCard?.id, enabled: !!resumeCard,
      description: resumeCard ? "继续「" + resumeCard.title + "」的对话" : "先打开或选中已有对话" },
    { mode: "new", enabled: true, description: "开启一段独立对话" },
    { mode: "branch", cardId: reply ? current.id : null, messageId: reply?.id, enabled: !!reply || !!preparedBranch,
      description: reply ? "从" + replyLabel + "创建分支" : preparedBranch ? "开始「" + preparedBranch.title + "」" : "当前对话需要一条已完成的 AI 回复" }
  ];
  const items = options.map(({ mode, cardId, messageId, enabled, description }) =>
    '<button type="button" class="popover-item composer-mode-option" data-action="set-input-mode" data-id="' + mode +
    '" data-input-mode="' + mode + '" data-card-id="' + esc(cardId || "") + '" data-message-id="' + esc(messageId || "") +
    '" aria-pressed="' + (S.inputMode === mode) + '"' + (enabled ? "" : " disabled") + '>' +
    '<span class="mode-dot" aria-hidden="true"></span><span class="pi-main"><b>' + INPUT_MODE_LABELS[mode] +
    '</b><i>' + esc(description) + '</i></span></button>').join("");
  const work = businessSelection().kind === 'work';
  const attach = '<button type="button" class="popover-item" data-action="attach">' + icon('i-file') + '添加图片或文件</button>';
  const toggle = '<button type="button" class="popover-item" data-action="switch-business-kind">' +
    (work ? icon('i-message') + '切换到对话模式' : icon('i-bolt') + '切换到工作模式') + '</button>';
  showPopover(anchor, '<div class="composer-options">' + attach + toggle +
    (work ? '' : '<div role="group" aria-label="发送方式">' + items + '</div>') + '</div>', 254);
  anchor.setAttribute("aria-expanded", "true");
  $('#popover-root [data-action="attach"]')?.focus({ preventScroll: true });
}

/* ---------------- 卡片聚焦 / 对比 ---------------- */
function openCardDetails(c) {
  setCardSelection([c.id]);
  S.selectedMessageId = null;
  selectBoardComposerCard();
  updateCardSelection();
  const body = '<div class="empty-state" style="border:0;background:transparent"><span class="es-ico">' + icon(cardIcon(c)) + "</span><b>" + esc(c.title) + "</b><p>" + esc(c.desc || "这张卡片还没有对话。") + "</p></div>";
  openModal(modalShell(
    esc(c.title),
    esc((c.kicker || (TYPE_META[c.type] || {}).label || "卡片") + " · 暂无对话"),
    body,
    '<button class="btn sm" data-action="duplicate-card" data-id="' + c.id + '">' + icon("i-copy") + "复制</button>" +
    '<button class="btn sm" data-action="generate-one" data-id="' + c.id + '">' + icon("i-egg-cracked") + "新 Work</button>" +
    '<span class="spacer"></span>' +
    '<button class="btn sm" data-action="branch-card" data-id="' + c.id + '">' + icon("i-branch") + "分支</button>" +
    '<button class="btn sm primary" data-action="continue-card" data-id="' + c.id + '">' + icon("i-message") + "继续对话</button>",
    "wide"
  ));
}

async function compareSelection() {
  const cards = WhiteboardObjects.modelCards(boardContextCards());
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
    '<button class="btn primary" data-action="compare-to-result">' + icon("i-bolt") + "交给 Work</button>",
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
    '<div class="usage-row text-meta" style="display:flex;align-items:center;gap:10px;padding:8px 4px;border-bottom:1px dashed var(--line)">' +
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
    dataVersion: 2,
    migrationBackup: Store.originalData(),
    projects: Store.snapshotProjects(),
    usage: S.usage,
    notifications: S.notifications,
    modelId: S.modelId
  };
  const ok = downloadFile("eggist-snapshot-" + Date.now() + ".json", JSON.stringify(payload, null, 2), "application/json;charset=utf-8");
  toast(ok ? "本地快照已开始下载" : "导出失败，请稍后再试", ok ? "i-download" : "i-x");
}

/* ---------------- 文件附件 ---------------- */
const ATTACHMENT_LIMIT = 10 * 1024 * 1024;
async function onFilesPicked(e) {
  const files = Array.from(e.target.files || []);
  e.target.value = '';
  await addChatAttachments(files);
}
async function addChatAttachments(files) {
  if (!files.length || S.readingAttachments) return;
  const additions = [];
  const attachmentProject=S.activeProjectId,attachmentCard=S.inputCardId;
  S.readingAttachments = true;
  updateSendAvailability();
  try {
    for (const file of files) {
      if ([...S.attachments,...additions].reduce((sum, item) => sum + item.size, 0) + file.size > ATTACHMENT_LIMIT) {
        toast('附件总大小最多 10 MB', 'i-x'); continue;
      }
      if (/^image\/(png|jpeg|webp|gif)$/.test(file.type)) {
        const dataUrl = await new Promise((resolve, reject) => {
          const reader = new FileReader();reader.onload = () => resolve(reader.result);reader.onerror = reject;reader.readAsDataURL(file);
        });
        additions.push({type:'image',name:file.name || '剪贴板图片.png',size:file.size,dataUrl});
      } else if (/\.(txt|md|markdown|csv|json)$/i.test(file.name)) {
        const text = new TextDecoder('utf-8', {fatal:true}).decode(await file.arrayBuffer());
        if (text.trim()) additions.push({name:file.name,size:file.size,text});
      } else toast('支持 PNG、JPEG、WebP、GIF 和文本文件', 'i-x');
    }
    if(attachmentProject!==S.activeProjectId||attachmentCard!==S.inputCardId){toast('话题已切换，请在目标话题重新添加附件');return;}
    if (additions.length) {
      Store.pushHistory();
      S.attachments.push(...additions);
      Store.saveDraft();
    }
  } catch (error) { toast('附件读取失败，请重新添加', 'i-x'); }
  finally { S.readingAttachments = false;renderDock(); }
}

/* ---------------- 动作分发 ---------------- */
function onClick(e) {
  if (!(e.target instanceof Element)) return;
  const businessAction=e.target.closest("[data-project-ai-action]");
  if (businessAction) {
    e.preventDefault();
    const card=Store.card(businessAction.dataset.projectAiCard),p=Store.project();if(!card)return;
    const action=businessAction.dataset.projectAiAction;
    if (action==="rename") {
      if(S.mode==="chat")setMode("board");ContentUI.edit(card,null,p);return;
    }
    let answer;
    if (action==="answer") {
      const form=businessAction.closest('.pa-approval'),fields=[...form.querySelectorAll('[data-ai-question]')];
      if(fields.some(field=>!field.reportValidity()))return;
      answer={answers:Object.fromEntries(fields.map(field=>[field.dataset.aiQuestion,{answers:[field.value]}]))};
    }
    const task=action==="approve"||action==="answer"?businessAI.approve(card,p,businessAction.dataset.approvalId,answer||businessAction.dataset.decision):action==="stop"?businessAI.stop(card,p):businessAI.sync(card,p);
    task.catch(error=>toast(error.message,"i-x"));return;
  }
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
    const nav = navEl.dataset.nav;
    setView(nav);
    return;
  }
  const modeEl = e.target.closest(".mode-btn[data-mode]");
  if (modeEl) {
    const mode = modeEl.dataset.mode;
    if (mode !== S.mode && !(S.mode === "split" && modeEl.classList.contains("active"))) setMode(mode);
    return;
  }
  const sectionEl = e.target.closest("[data-section]");
  if (sectionEl) {
    S.sidebarOpen = false;
    const projectId = sectionEl.closest("[data-project]")?.dataset.project;
    if (sectionEl.dataset.section === "chat" && projectId) {
      openChatLists[projectId] = projectId === S.activeProjectId ? !(openChatLists[projectId] ?? true) : true;
    }
    if (projectId && projectId !== S.activeProjectId) openProject(projectId);
    openSection(sectionEl.dataset.section);
    return;
  }
  const projectRow = e.target.closest("[data-project-row]");
  if (projectRow) {
    closePopover();
    S.sidebarOpen = false;
    if (projectRow.dataset.projectRow !== S.activeProjectId) openProject(projectRow.dataset.projectRow);
    else toggleProject(S.activeProjectId);
    return;
  }
  const toolEl = e.target.closest("[data-tool]");
  if (toolEl) { setTool(toolEl.dataset.tool); return; }
  const filterEl = e.target.closest("[data-filter]");
  if (filterEl) {
    S.resultFilter = filterEl.dataset.filter;
    setMode("board");
    return;
  }
  const genTypeEl = e.target.closest("[data-gen-type]");
  if (genTypeEl) {
    S.genType = genTypeEl.dataset.genType;
    $$("#modal-root .gen-type").forEach((b) => b.classList.toggle("active", b.dataset.genType === S.genType));
    const titleEl = $("#gen-title");
    const cards = S.genCards || boardContextCards();
    if (titleEl && cards.length) titleEl.value = (cards[0].title || "未命名调研") + " · " + S.genType;
    return;
  }
  const folderEl = e.target.closest(".card.type-folder");
  if (folderEl) { openSection("results"); return; }
}

function handleAction(el, event) {
  const action = el.dataset.action;
  const id = el.dataset.id;
  const p = Store.project();

  switch (action) {
    case "switch-business-kind": {
      closePopover(true);
      switchBusinessKind(businessSelection().kind==='work'?'chat':'work');
      break;
    }
    case "choose-work-project":
      closePopover();WorkBoard.openWorkPicker({forComposer:true});break;
    case "rename-business-topic": {
      closePopover();const card=Store.card(id);if(!card)break;
      if(S.mode==="chat")setMode("board");ContentUI.edit(card,null,p);break;
    }
    case "save-business-title": {
      const project=S.projects.find(p=>p.id===el.dataset.project),card=project?.board.cards.find(c=>c.id===id),title=$("#business-topic-title")?.value;
      if(card&&title?.trim())businessAI.rename(card,project,title).then(closeModal).catch(error=>toast(error.message,"i-x"));
      break;
    }
    case "edit-whiteboard":
      closePopover();
      WhiteboardObjects.beginEdit(id);
      break;
    /* 侧栏与导航 */
    case "desktop-back":
    case "desktop-forward":
      navigateDesktop(action === "desktop-back" ? -1 : 1);
      break;
    case "toggle-sidebar":
      toggleSidebar();
      break;
    case "new-project":
      window.AgentDesk.importProjects();
      break;
    case "new-chat": {
      rememberBusinessSelection({...businessSelection(),kind:"chat"});
      openProjects[id] = true;
      openChatLists[id] = true;
      if (id !== S.activeProjectId) openProject(id, { mode: "chat" });
      Store.pushHistory();
      const card = createChatCard();
      if (!card) break;
      selectComposerCard(card);
      S.activeChatCardId = card.id;
      Store.save();
      setMode("chat");
      focusDock();
      break;
    }
    case "toggle-project":
      toggleProject(id);
      break;
    case "toggle-chats":
      openChatLists[id] = !(openChatLists[id] ?? true);
      renderSidebar();
      break;
    case "open-usage":
      openUsageModal();
      break;
    case "open-updates":
      openUpdatesModal();
      break;
    case "refresh-quota":
      void refreshCodexQuota({withRecords:true});
      break;
    case "open-settings":
      openSettingsModal();
      break;
    case "recheck-proxy":
      Api.setProxyStatus(null);
      refreshAvailableModels();
      Api.checkProxy(true).then((ok) => {
        const el = $("#ai-status");
        if (el) el.innerHTML = renderAiStatus(ok);
        toast(ok ? "模型代理可用" : "未检测到模型服务，当前可使用演示模式", ok ? "i-check" : "i-x");
      });
      break;

    /* 顶栏 */
    case "open-search":
      closePopover();
      openSearch();
      break;
    case "toggle-split":
      setMode("split");
      break;
    case "exit-split-board":
      setMode("board");
      break;
    case "exit-split-chat":
      setMode("chat");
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
      if (applyBoardHistory("undo")) toast("已撤销", "i-undo");
      else toast("没有可撤销的操作", "i-undo");
      break;
    case "redo":
      if (applyBoardHistory("redo")) toast("已重做", "i-redo");
      else toast("没有可重做的操作", "i-redo");
      break;
    case "toggle-more-tools":
      showPopover(el,
        '<div class="popover-label">更多工具</div>' +
        popItem("tool-insert", "sticky", "i-sticky", "便签", "快速记下一句话") +
        popItem("tool-insert", "text", "i-type", "文本", "在白板上写一段说明") +
        popItem("tool-insert", "frame", "i-frame", "画框", "框住一组相关卡片") +
        popItem("tool-insert", "shape", "i-square", "形状", "放置一张形状卡片") +
        popItem("tool-select", "arrow", "i-arrow-up-right", "连线", "在两张卡片之间建立连线") +
        '<div class="popover-sep"></div>' +
        popItem("open-web", "", "i-globe", "联网预览", "让 AI 读取网页并整理"),
        220
      );
      break;
    case "tool-select":
      closePopover();
      setTool(id);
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
    case "fold-thread": {
      const card = Store.card(id);
      if (!card) break;
      Store.pushHistory();
      card.threadClosed = !card.threadClosed;
      if (!card.threadClosed) {
        const group = chatGroupIds([id]);
        for (const memberId of group) {
          const member = Store.card(memberId);
          member.historyOpen = false;
          member.forceHistoryFold = true;
          for (const m of member.messages || []) { delete m.boardX; delete m.boardY; }
          if (member !== card) {
            member.branchManual = false;
            member.branchClosed = true;
          }
        }
      }
      Store.save();
      renderBoard();
      break;
    }
    case "toggle-history":
    case "toggle-branch": {
      const card = Store.card(id);
      if (!card) break;
      Store.pushHistory();
      if (action === "toggle-history") card.historyOpen = !card.historyOpen;
      else card.branchClosed = false;
      Store.save();
      renderBoard();
      break;
    }
    case "collapse-branch": {
      const card = Store.card(id);
      if (!card?.branchFrom) break;
      closePopover();
      Store.pushHistory();
      card.branchClosed = true;
      Store.save();
      renderBoard();
      break;
    }
    case "branch-message": {
      const message = el.closest("[data-message-id]");
      const cardId = message?.closest("[data-thread-id]")?.dataset.threadId;
      if (cardId) createBranchFrom(Store.card(cardId), "right", message.dataset.messageId);
      break;
    }
    case "branch-card": {
      const c = Store.card(id);
      const dir = el.classList.contains("top") ? "top" : "bottom";
      createBranchFrom(c, dir);
      break;
    }
    case "open-card":
      closePopover();
      openBoardCard(id);
      break;
    case "continue-card": {
      const c = Store.card(id);
      if (!c) break;
      closePopover();
      setCardSelection([id]);
      S.selectedMessageId = null;
      S.activeChatCardId = c.id;
      selectComposerCard(c);
      closeModal();
      setMode("chat");
      focusDock();
      break;
    }
    case "duplicate-card":
      dupAndRefresh(id);
      break;
    case "delete-card":
      closePopover();
      deleteById(id);
      break;
    case "generate-one":
      closePopover();
      if (id) {
        setCardSelection([id]);
        S.selectedMessageId = null;
        selectBoardComposerCard();
      }
      updateCardSelection();
      newWorkFromSelection();
      break;

    /* 选择栏 */
    case "generate":
      newWorkFromSelection();
      break;
    case "compare":
      compareSelection();
      break;
    case "compare-to-result":
      S.genType = "竞品报告";
      closeModal();
      newWorkFromSelection();
      break;
    case "chat-from-selection": {
      const cards = WhiteboardObjects.modelCards(boardContextCards());
      if (!cards.length) { toast("先点选几张卡片作为上下文", "i-pointer"); break; }
      const nc = createChatCard({ title: "关于「" + cards[0].title + "」的新对话" });
      selectComposerCard(nc);
      nc.boardContext = cards.map(c => [c.title, c.desc, ...(c.messages || []).map(m => m.text)].filter(Boolean).join("\n")).join("\n\n");
      S.activeChatCardId = nc.id;
      Store.save();
      setMode("chat");
      focusDock();
      toast("已带着 " + cards.length + " 张卡片的上下文开始新对话", "i-message");
      break;
    }
    case "clear-selection":
      setCardSelection([]);
      S.selectedMessageId = null;
      selectBoardComposerCard();
      updateCardSelection();
      break;
    case "delete-selected":
      deleteSelected();
      break;

    /* 输入区 */
    case "send":
      if (businessSelection().kind==='work'&&WorkBoard.isComposerBusy()&&!S.draft.trim()&&!S.attachments.length) WorkBoard.stopComposer().catch(error=>toast(error.message,"i-x"));
      else if (businessAI?.isBusy(composerCard()) && businessSelection().kind!=='work' && !S.draft.trim() && !S.attachments.length) businessAI.stop(composerCard(),p).catch(error=>toast(error.message,"i-x"));
      else if (currentChatJob() && !S.draft.trim() && !S.attachments.length) stopTurn();
      else sendMessage();
      break;
    case "stop-chat":
      if(businessSelection().kind==='work')WorkBoard.stopComposer().catch(error=>toast(error.message,"i-x"));
      else if(businessAI?.isBusy(composerCard()))businessAI.stop(composerCard(),p).catch(error=>toast(error.message,"i-x"));
      else stopTurn();
      break;
    case "retry-turn": {
      const threadId = el.closest("[data-thread-id]")?.dataset.threadId || S.activeChatCardId;
      const card = Store.card(threadId);
      const reply = card?.messages?.find(m => m.id === id && m.error);
      const question = reply && ((reply.turnId && card.messages.find(m => m.role === "user" && m.turnId === reply.turnId)) ||
        card.messages.find(m => m.role === "user" && m.id === reply.replyTo));
      if (question) {
        if(card.aiBinding)sendBusinessTurn(card,p,question.text,question.attachments||[],{kind:card.aiBinding.kind,provider:"chatgpt",modelId:card.model,effort:card.aiEffort},false);
        else runTurn(card, question.text, reply);
      } else {
        toast("未能找到这条回复对应的提问，请重新输入后发送", "i-message");
      }
      break;
    }
    case "attach":
      closePopover(true);
      $("#file-input").click();
      break;
    case "remove-attach": {
      const idx = Number(el.dataset.idx != null ? el.dataset.idx : id);
      if (Number.isInteger(idx) && idx >= 0 && idx < S.attachments.length) {
        Store.pushHistory();
        S.attachments.splice(idx, 1);
        Store.saveDraft();
      }
      renderDock();
      break;
    }
    case "node-mode":
      if (popoverAnchor === el) closePopover(true);
      else {
        closePopover();
        openNodeModePopover(el);
      }
      break;
    case "set-input-mode": {
      const target = Store.card(el.dataset.cardId);
      closePopover(true);
      if (id === S.inputMode || el.disabled) break;
      if (id === "new") {
        if (S.mode === "board" && composerCard()) S.activeChatCardId = S.inputCardId;
        setComposerTarget("new");
      } else if (!target) {
        break;
      } else if (id === "branch") {
        createBranchFrom(target, "right", el.dataset.messageId);
        break;
      } else {
        setComposerTarget("continue", target.id);
        setCardSelection([target.id]);
        S.selectedMessageId = null;
        if (S.mode !== "board") S.activeChatCardId = target.id;
      }
      renderAll();
      focusDock();
      break;
    }
    case "pick-model":
      closePopover();
      openModelPopover(el);
      break;
    case "set-model": {
      if (!S.availableModels.some(m => m.id === id)) break;
      S.modelId = id;
      Store.save();
      closePopover();
      renderDock();
      renderBoard();
      toast("已切换模型：" + Store.model(id).name, "i-bot");
      break;
    }
    case "reaction-message": {
      clickMessageBookmark(el, event);
      break;
    }
    case "reaction-card":
      openReactionPicker(el, id);
      break;
    case "choose-reaction":
      saveReaction(el.dataset.project, id, el.dataset.message, el.dataset.reaction || "");
      break;
    case "more-reactions": {
      const panel = $(".emoji-expanded");
      panel.hidden = !panel.hidden; el.setAttribute("aria-expanded", !panel.hidden);
      // Clamp the expanded picker after its height changes.
      const root = $("#popover-root");
      root.style.top = Math.max(12, Math.min(parseFloat(root.style.top), innerHeight - root.offsetHeight - 12)) + "px";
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
      setMode("board");
      break;
    case "open-chat":
      openChatById(id);
      break;
    case "select-chat":
      if (!el.classList.contains("active") || S.view !== "workspace" || S.inputCardId !== S.activeChatCardId ||
          (S.mode === "board" && !S.selectedCardIds.includes(S.activeChatCardId))) {
        openChatById(id, S.view === "workspace" ? S.mode : "chat");
      }
      break;

    /* 弹层 */
    case "close-modal":
      closeModal();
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
  if (!text || !Store.project()) return;
  S.mode = "chat";
  S.view = "workspace";
  sendMessage(text);
}

function openChatById(id, mode = "chat") {
  const p = Store.project();
  if (!p) return;
  const chat = (p.chats || []).find((h) => h.id === id);
  if (!chat) return;
  if (chat.cardId && Store.card(chat.cardId)) {
    S.activeChatCardId = chat.cardId;
    selectComposerCard(Store.card(chat.cardId));
    setCardSelection([chat.cardId]);
    S.selectedMessageId = null;
    setMode(mode);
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
  openProjects[np.id] = true;
  closeModal();
  openProject(np.id);
  Store.save();
  toast("项目「" + np.name + "」已创建", "i-check");
}

/* ---------------- 输入 / 键盘 ---------------- */
function onInput(e) {
  const el = e.target;
  if (!el) return;
  if (el.id === "dock-input") {
    Store.pushHistory(e.inputType === "insertText" || e.inputType === "insertCompositionText" ? "composer-text" : null);
    S.draft = el.value;
    Store.saveDraft();
    el.style.height = "auto";
    el.style.height = Math.min(132, el.scrollHeight || 28) + "px";
    updateSendAvailability();
    const preview = updateBoardDraft(true);
    if (preview) correctBoardView(true, preview);
    return;
  }
  if (el.id === "search-input") {
    S.searchQuery = el.value;
    renderSearchResults(el.value);
  }
}

function onKeyDown(e) {
  if(document.querySelector('#desk-dialog[open]'))return;
  if(document.querySelector(".egg-settings[open]"))return;
  if (e.target.closest?.('.project-model-picker')) return;
  if (e.defaultPrevented) return;
  const bookmark = e.target.closest?.('[data-action="reaction-message"]');
  if (bookmark && e.key === "ArrowDown") {
    e.preventDefault();
    clickMessageBookmark(bookmark, e);
    return;
  }
  const tag = (e.target.tagName || "").toLowerCase();
  const typing = tag === "input" || tag === "textarea" || e.target.isContentEditable;
  const mod = e.ctrlKey || e.metaKey;

  if (e.key === "Escape") {
    if (S.view === "workspace" && S.mode !== "chat" && S.tool !== "select" && S.tool !== "hand") {
      e.preventDefault(); cancelBoardTool(); return;
    }
    if ($("#search-overlay").classList.contains("open")) { closeSearch(); return; }
    if ($("#modal-root").classList.contains("open")) { closeModal(); return; }
    if (window.AgentDesk?.inTinyChat?.() && !e.isComposing && !document.querySelector("dialog[open],:popover-open")) {
      e.preventDefault();
      AgentDesk.backToBots();
      return;
    }
      if (["node-mode", "reaction-message"].includes(popoverAnchor?.dataset.action)) { closePopover(true); return; }
    closePopover();
    if (S.selectedCardIds.length || S.selectedMessageRefs?.length) {
      setCardSelection([]);
      S.selectedMessageId = null;
      selectBoardComposerCard();
      updateCardSelection();
    }
    return;
  }
  if (mod && e.key.toLowerCase() === "f") {
    e.preventDefault();
    openSearch();
    return;
  }
  if (mod && e.key.toLowerCase() === "b") {
    e.preventDefault();
    toggleSidebar();
    return;
  }
  if (mod && (e.key.toLowerCase() === 'z' || e.key.toLowerCase() === 'y') &&
      (!typing || e.target.id === 'dock-input' || e.target.closest?.('#dock,#empty-composer'))) {
    if (e.isComposing) return;
    e.preventDefault();
    const action = e.shiftKey || e.key.toLowerCase() === 'y' ? 'redo' : 'undo';
    const focused = e.target.id === 'dock-input';
    if (applyBoardHistory(action) && focused) {
      const input = $('#dock-input');
      input?.focus({preventScroll:true});
      input?.setSelectionRange(input.value.length,input.value.length);
    }
    return;
  }

  if (typing) {
    if (e.key === "Enter" && !e.shiftKey && e.target.id === "dock-input") {
      if (e.isComposing || e.keyCode === 229) return;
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
    if (S.view === "workspace" && S.mode !== "chat" && (S.selectedCardIds.length || S.selectedMessageRefs?.length)) {
      e.preventDefault();
      deleteSelected();
    }
    return;
  }
  if (S.view !== "workspace" || S.mode === "chat") return;
  const key = e.key.toLowerCase();
  if (key === "v") setTool("select");
  else if (key === "h") setTool("hand");
  else if (key === "s") setTool("sticky");
  else if (key === "a") setTool("arrow");
  else if (key === "c") setTool("chat");
  else if (key === "w") setTool("work");
  else if (key === "f") setTool("frame");
  else if (key === "r") setTool("shape");
  else if (key === "t") setTool("text");
}

function bindSplitDivider() {
  const bar = $("#split-divider");
  const main = $("#main");
  const chat = $("#chat-pane");
  const board = $("#board-pane");
  const key = "eggist.split.chatRatio";
  let ratio = null, drag = null;
  try {
    const saved = Number(localStorage.getItem(key));
    if (saved > 0 && saved < 1) ratio = saved;
  } catch { /* 本地存储不可用时仍可在窗口内调整。 */ }

  // 只限制当前窗口的实际宽度，窗口变宽后仍使用原来的比例。
  function limits(width) {
    return [Math.min(360, width * .5), width - Math.min(310, width * .35)];
  }
  function layout() {
    const width = main.clientWidth;
    if (!width) return;
    const [min, max] = limits(width);
    if (ratio === null) main.style.removeProperty("--board-width");
    else {
      const left = Math.max(min, Math.min(max, width * ratio));
      main.style.setProperty("--board-width", (100 - left / width * 100) + "%");
    }
    bar.setAttribute("aria-valuemin", Math.round(min / width * 100));
    bar.setAttribute("aria-valuemax", Math.round(max / width * 100));
  }
  layout();
  new ResizeObserver(layout).observe(main);
  new ResizeObserver(() => {
    if (S.mode === "split" && chat.clientWidth)
      bar.setAttribute("aria-valuenow", Math.round(chat.clientWidth / main.clientWidth * 100));
  }).observe(chat);

  function resize(left, position) {
    const width = main.clientWidth;
    const [min, max] = limits(width);
    const before = board.getBoundingClientRect().width;
    ratio = left === null ? null : Math.max(min, Math.min(max, left)) / width;
    layout();
    // 与切换双栏时一致，仅移动视口，保留白板中心和对话阅读位置。
    const view = Store.project()?.board.view;
    if (view) {
      view.x += (board.getBoundingClientRect().width - before) / 2;
      applyBoardTransform();
    }
    restoreChatPosition(position);
  }
  function commit() {
    try {
      if (ratio === null) localStorage.removeItem(key);
      else localStorage.setItem(key, String(ratio));
    } catch { /* 仅保留当前窗口的设置。 */ }
    if (S.mode === "split") correctBoardView(false, $(".board-draft"));
    Store.scheduleSave();
  }
  function begin() {
    finishWorkspaceMotion();
    boardFocusAnimation?.cancel();
    return chatEndingPosition || readChatPosition();
  }
  bar.addEventListener("pointerdown", e => {
    if (e.button !== 0 || drag) return;
    const position = begin();
    drag = {id:e.pointerId, offset:e.clientX - chat.getBoundingClientRect().right, position, moved:false};
    bar.setPointerCapture(e.pointerId);
    bar.classList.add("dragging");
  });
  bar.addEventListener("pointermove", e => {
    if (drag?.id !== e.pointerId || S.mode !== "split") return;
    drag.moved = true;
    resize(e.clientX - main.getBoundingClientRect().left - drag.offset, drag.position);
  });
  function finish() {
    if (!drag) return;
    const {moved} = drag;
    drag = null;
    bar.classList.remove("dragging");
    if (moved) commit();
  }
  bar.addEventListener("lostpointercapture", finish);
  window.addEventListener("blur", finish);
  bar.addEventListener("dblclick", () => { resize(null, begin()); commit(); });
  bar.addEventListener("keydown", e => {
    if (!["ArrowLeft", "ArrowRight", "Home", "End", "Enter"].includes(e.key)) return;
    e.preventDefault();
    e.stopPropagation();
    const position = begin();
    const step = e.shiftKey ? 48 : 12;
    const targets = {ArrowLeft:chat.clientWidth-step, ArrowRight:chat.clientWidth+step,
      Home:0, End:main.clientWidth, Enter:null};
    resize(targets[e.key], position);
    commit();
  });
}

/* ---------------- 启动 ---------------- */
function bindEvents() {
  bindSplitDivider();
  document.addEventListener("click", onClick);
  document.addEventListener("dblclick", e => {
    const tab = e.target.closest(".mode-btn.active");
    if (S.mode === "split" && tab) setMode(tab.dataset.mode);
  });
  document.addEventListener("input", onInput);
  document.addEventListener("keydown", onKeyDown);
  $("#project-list").addEventListener("dblclick", e => {
    const row = e.target.closest('[data-action="select-chat"]');
    if (row?.classList.contains("active") && S.activeChatCardId === selectedBoardComposer()?.id) correctBoardView();
  });
  const dockWrap = $("#dock-wrap");
  const scroll = $("#chat-scroll");
  const releaseChatPosition = () => {
    chatEndingPosition = null;
    if (workspaceMotion) workspaceMotion.position = null;
  };
  scroll.addEventListener("wheel", releaseChatPosition, { passive: true });
  scroll.addEventListener("touchmove", releaseChatPosition, { passive: true });
  scroll.addEventListener("pointerdown", e => {
    if (e.target === scroll) releaseChatPosition();
  });
  scroll.addEventListener("keydown", e => {
    if (["ArrowDown", "ArrowUp", "PageDown", "PageUp", "Home", "End", " "].includes(e.key)) releaseChatPosition();
  });
  new ResizeObserver(() => {
    if (workspaceMotion && S.mode !== "board") restoreChatPosition(workspaceMotion.position);
    else restoreChatPosition(chatEndingPosition);
  }).observe(scroll);
  new ResizeObserver(() => {
    const follow = chatAtBottom(scroll);
    $("#view-workspace").style.setProperty("--composer-reserve", dockWrap.offsetHeight + 38 + "px");
    if (chatEndingPosition) restoreChatPosition(chatEndingPosition);
    else if (follow) scroll.scrollTop = scroll.scrollHeight;
  }).observe(dockWrap);

  const canvas = $("#board-canvas");
  if (canvas) {
    canvas.addEventListener("pointerdown", onCanvasPointerDown);
    canvas.addEventListener("wheel", onWheel, { passive: false });
    canvas.addEventListener("contextmenu", (e) => {
      if (S.tool !== "select" && S.tool !== "hand") { e.preventDefault(); cancelBoardTool(); return; }
      const cardEl = e.target.closest(".card");
      if (cardEl) { e.preventDefault(); openCardMenu(cardEl.dataset.cardId, cardEl); }
    });
    canvas.addEventListener("dblclick", (e) => {
      if (e.target.isContentEditable) return;
      if (S.tool === "hand" || S.tool === "arrow" || S.tool === "work" ||
          e.target.closest("[data-action], .port")) return;
      const message = e.target.closest(".board-message[data-message-id]");
      if (message) {
        openBoardCard(message.closest("[data-thread-id]").dataset.threadId, message.dataset.messageId);
        return;
      }
      const cardEl = e.target.closest(".card");
      if (cardEl && WhiteboardObjects.isObject(Store.card(cardEl.dataset.cardId))) {
        e.preventDefault();
        WhiteboardObjects.beginEdit(cardEl.dataset.cardId);
        return;
      }
      if (cardEl) openBoardCard(cardEl.dataset.cardId);
    });
  }
  document.addEventListener('paste', e => {
    if (!e.target.closest?.('#dock,#empty-composer')) return;
    const files = [...(e.clipboardData?.files || [])];
    if (files.length) {e.preventDefault();addChatAttachments(files);}
  });
  document.addEventListener('dragover', e => {
    if (e.target.closest?.('#dock,#empty-composer') && e.dataTransfer.types.includes('Files')) e.preventDefault();
  });
  document.addEventListener('drop', e => {
    if (!e.target.closest?.('#dock,#empty-composer')) return;
    const files = [...(e.dataTransfer?.files || [])];
    if (files.length) {e.preventDefault();e.stopPropagation();addChatAttachments(files);}
  });
  const fileInput = $("#file-input");
  if (fileInput) fileInput.addEventListener("change", onFilesPicked);

  window.addEventListener("resize", () => {
    requestAnimationFrame(() => {
      if (document.body.classList.contains("is-tiny")) return;
      finishWorkspaceMotion();
      if (S.mode === "split") correctBoardView(false, $(".board-draft"));
      updateLinks();
      updateMinimap();
    });
  });

  window.__onSaved = () => {
    const t = $("#save-text");
    if (t) t.textContent = "已保存到本地";
  };
}

window.addEventListener("eggist-preferences",()=>{if(!composerCard()&&AppPreferences.get().defaultChatModel)rememberBusinessSelection(AppPreferences.defaultChatSelection(businessSelection()));});
let lastQuotaRead=0,quotaSample=null,onlineQuota=null;
function updateQuotaSample(sample){
  quotaSample=sample||null;
  renderCodexQuota();
}
function renderCodexQuota(){
  const reading=$("#codex-quota"),output=$("#quota-percent"),now=Date.now();
  const english=AppPreferences.language()==="en";
  const recent=quotaSample&&quotaSample.resetAt>now&&now-quotaSample.at<86400000&&quotaSample.at<=now+60000;
  const sample=recent&&(!onlineQuota||quotaSample.at>onlineQuota.at)?quotaSample:onlineQuota;
  if(!sample||!Number.isInteger(sample.usedPercent)||sample.usedPercent<0||sample.usedPercent>100){
    output.textContent="—";
    delete reading.dataset.source;
    reading.title=english?"No recent Codex usage. Check the connection and refresh.":"暂无有效用量记录，请检查 Codex 连接后刷新";
    return;
  }
  const {usedPercent,windowMinutes}=sample;
  const local=sample===quotaSample;
  reading.dataset.source=local?"session":"online";
  output.textContent=usedPercent+"%";
  const unit=windowMinutes%1440===0?1440:windowMinutes%60===0?60:1;
  const suffix=english?({1440:"d",60:"h",1:"min"})[unit]:({1440:" 天",60:" 小时",1:" 分钟"})[unit];
  const source=local?(english?"Session record":"会话记录"):(english?"Online":"在线查询");
  reading.title="Codex"+(windowMinutes?" · "+windowMinutes/unit+suffix:"")+" · "+
    (english?"Used ":"已用 ")+output.textContent+" · "+source+" "+new Date(sample.at).toLocaleString();
}
async function refreshCodexQuota({withRecords=false}={}) {
  const button=$("#refresh-quota");
  if(button.disabled)return;
  button.disabled=true;
  try {
    await Promise.all([readCodexQuota(),withRecords && window.AgentDesk.refreshRecords()]);
  } finally {
    button.disabled=false;
  }
}
async function readCodexQuota() {
  const reading=$("#codex-quota");
  reading.setAttribute("aria-busy","true");
  try {
    const base=location.protocol==="file:"?"http://localhost:41783":"";
    const response=await fetch(base+"/work-projects/quota",{cache:"no-store",signal:AbortSignal.timeout(16000)});
    if(!response.ok)throw Error();
    const {usedPercent,windowMinutes}=await response.json();
    if(!Number.isInteger(usedPercent)||usedPercent<0||usedPercent>100)throw Error();
    onlineQuota={usedPercent,windowMinutes,at:Date.now()};
  } catch {
    onlineQuota=null;
  } finally {
    renderCodexQuota();
    lastQuotaRead=Date.now();
    reading.removeAttribute("aria-busy");
  }
}

const refreshKey = "eggist.desktop.refresh";
async function prepareDesktopRefresh() {
  if (Store.migrationBlocked()) return "请先导出旧数据备份，再刷新。";
  if (S.readingAttachments || chatTurns.size || chatQueues.size || composerBusy())
    return "正在处理附件或生成回复，请等完成后再刷新。";
  if (document.activeElement?.isContentEditable) document.activeElement.blur();
  await Store.flush();
  if (S.view === "workspace") {
    sessionStorage.setItem(refreshKey, JSON.stringify({
      project:S.activeProjectId, mode:S.mode, chat:S.activeChatCardId,
      input:S.inputCardId, inputMode:S.inputMode, selected:S.selectedCardIds
    }));
  } else sessionStorage.removeItem(refreshKey);
}
function restoreRefreshContext() {
  const raw = sessionStorage.getItem(refreshKey);
  if (!raw) return;
  sessionStorage.removeItem(refreshKey);
  const context = JSON.parse(raw);
  if (context.project !== S.activeProjectId || !["board","chat","split"].includes(context.mode)) return;
  S.mode = context.mode;
  if (Store.card(context.chat)) S.activeChatCardId = context.chat;
  if (Store.card(context.input)) setComposerTarget(context.inputMode, context.input);
  S.selectedCardIds = context.selected.filter(id => Store.card(id));
}
async function boot() {
  await AppPreferences.hydrate();
  // 优先读取用户本地文件（~/.eggist/state.jsonl），失败时回退 localStorage。
  try { await Store.hydrateFromDisk(); } catch (error) { console.warn("[Eggist] 本地文件读取失败", error); }
  window.addEventListener("eggist-reset", () => {
    desktopVisits.length = 0;
    visitIndex = -1;
    businessAI?.clear();
    const tasks = [...chatTurns.values(), ...[...chatQueues.values()].flat(), ];
    chatTurns.clear(); chatQueues.clear();
    tasks.forEach(job => { job.controller.abort(); job.resolve?.(); });
  });
  // 清理上次未完成的生成状态
  (S.projects || []).forEach((p) => {
    ((p.board && p.board.cards) || []).forEach(Store.recoverInterruptedReplies);
  });
  S.generating = false;
  bindEvents();
  WhiteboardObjects.init();
  if (window.eggistSetup) {
    const logo = new Image();
    logo.alt = "";
    logo.draggable = false;
    logo.src = "./assets/brand/eggist-logo@4x.png";
    $(".sidebar-head .brand-mark").replaceChildren(logo);
    try { restoreRefreshContext(); } catch (error) { console.warn("无法恢复刷新前的视图", error); }
  }
  selectionToolbarResizeObserver = new ResizeObserver(scheduleSelectionToolbar);
  selectionToolbarViewportObserver = new ResizeObserver(scheduleSelectionToolbar);
  selectionToolbarViewportObserver.observe($("#board-pane"));selectionToolbarViewportObserver.observe($("#board-canvas"));
  new MutationObserver(scheduleSelectionToolbar).observe($("#cards-layer"), {subtree:true,childList:true,attributes:true,characterData:true});
  window.addEventListener("resize",scheduleSelectionToolbar);
  window.AgentDesk.init();
  $("#board-pane .board-controls").addEventListener('scroll',scheduleSelectionToolbar,{passive:true});
  renderAll();
  refreshAvailableModels();
  void refreshCodexQuota();
  const checkQuota=()=>{if(!document.hidden && Date.now()-lastQuotaRead>=300000)void refreshCodexQuota();};
  window.addEventListener("focus",checkQuota);
  setInterval(checkQuota,300000);
  window.EggistFirstRun?.autoOpen();
  WorkBoard.restore();
  if (window.eggistSetup) window.prepareEggistRefresh = prepareDesktopRefresh;
  for (const p of S.projects) for (const card of p.board.cards) if (card.aiBinding?.threadId || card.aiBinding?.runId) businessAI.sync(card,p).catch(()=>{});
  setInterval(() => {
    updateBusinessTimes();
    if (document.hidden || S.view !== "workspace") return;
    const p=Store.project();
    for (const card of p?.board.cards || []) if ((card.aiBinding?.threadId || card.aiBinding?.runId) && (card.aiBinding.runId || card.aiStatus==="reconciling" || S.activeChatCardId===card.id)) businessAI.sync(card,p).catch(()=>{});
  },2000);
  if (Store.migrationBlocked()) {
    const status = $("#save-text");
    if (status) status.textContent = "旧数据备份失败：请先在设置中导出快照";
    toast("旧数据备份失败，已保留原存档。请在设置中导出快照后释放存储空间", "i-x");
  }
  if (S.view === "workspace" && S.mode === "board") {
    requestAnimationFrame(() => {
      ensureBoardView();
      applyBoardTransform();
      updateLinks();
      updateMinimap();
    });
  }
  setTimeout(() => {
    if (S.view === "workspace" && S.mode === "board" && !document.body.classList.contains("is-tiny") &&
        !S.draft && !document.querySelector(".unified-composer:focus-within") && !popoverAnchor)
      toast("提示：选中卡片即可创建 Work，Ctrl+F 随时找回 IDEA", "i-sparkles");
  }, 800);
}

boot();
