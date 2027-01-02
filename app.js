/* 应用导航状态只跟随窗口，项目和会话由 Codex 工作区管理。 */
const shellState = { view:"home", sidebarOpen:false, sidebarCollapsed:false };

/* ---------------- 基础工具 ---------------- */
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
const icon = (name, cls = "") => '<svg' + (cls ? ' class="' + cls + '"' : '') + '><use href="#' + name + '"></use></svg>';

function esc(s) {
  return String(s == null ? "" : s)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
function mdToHtml(md) {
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

function setView(view) {
  if (!["home", "bots", "work-projects"].includes(view)) return;
  shellState.view = view;
  renderAll();
}

function renderSidebar() {
  $("#app").classList.toggle("sidebar-collapsed", !!shellState.sidebarCollapsed);
  $("#sidebar").classList.toggle("open", !!shellState.sidebarOpen);
  const expanded = matchMedia("(max-width: 860px)").matches ? shellState.sidebarOpen : !shellState.sidebarCollapsed;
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
    el.classList.toggle("active", shellState.view === nav);
  });

  window.AgentDesk?.boards();
}

function toggleSidebar() {
  if (document.body.classList.contains("is-tiny")) return window.AgentDesk.expand();
  if (matchMedia("(max-width: 860px)").matches) {
    shellState.sidebarOpen = !shellState.sidebarOpen;
  } else {
    shellState.sidebarCollapsed = !shellState.sidebarCollapsed;
    shellState.sidebarOpen = false;
  }
  renderSidebar();
}

/* 桌面窗口导航 */
const desktopVisits = [];
let visitIndex = -1;
function recordDesktopVisit() {
  const visit = shellState.view;
  if (desktopVisits[visitIndex] === visit) return;
  desktopVisits.splice(visitIndex + 1, Infinity, visit);
  if (desktopVisits.length > 100) desktopVisits.shift();
  visitIndex = desktopVisits.length - 1;
  updateVisitButtons();
}
function updateVisitButtons() {
  const overlay = window.AgentDesk?.inTinyChat?.() || $("#tiny-agent-layer")?.dataset.sheet === "storage";
  $("#desktop-back").disabled = !overlay && visitIndex <= 0;
  $("#desktop-forward").disabled = overlay || visitIndex >= desktopVisits.length - 1;
}
function navigateDesktop(step) {
  if ($("#tiny-agent-layer")?.dataset.sheet === "storage") {
    if (step < 0) AgentDesk.closeStorage();
    return;
  }
  if (window.AgentDesk?.inTinyChat?.()) {
    if (step < 0) AgentDesk.backToBots();
    return;
  }
  if (desktopVisits[visitIndex + step]) {
    visitIndex += step;
    shellState.sidebarOpen = false;
    setView(desktopVisits[visitIndex]);
  }
  updateVisitButtons();
}

function backToMessages() {
  if ($("#tiny-agent-layer").hidden) return;
  if ($("#tiny-agent-layer").dataset.sheet === "storage") return AgentDesk.closeStorage();
  if (desktopVisits[visitIndex - 1] === "home") navigateDesktop(-1);
  else setView("home");
}

function renderAll() {
  document.body.dataset.view = shellState.view;
  renderSidebar();
  $("#view-home").classList.toggle("active", shellState.view === "home");
  $("#view-bots")?.classList.toggle("active", shellState.view === "bots");
  if(shellState.view==="bots")window.BotRoom?.resume();
  $("#view-work-projects").classList.toggle("active", shellState.view === "work-projects");
  AgentDesk.syncTinyAgent();
  if(shellState.view === "work-projects") window.WorkProjectsUI?.open();
  AppPreferences.translateApp();
  if (shellState.view === "home") AgentDesk.home();
  if (window.eggistSetup) queueMicrotask(recordDesktopVisit);
}

/* 工作看板的平移和缩放 */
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

function messageFilesHTML(message) { return message.attachments?.length ? '<div class="message-files">'+ContentUI.attachments(message.attachments)+'</div>' : ''; }

function bindEvents() {
  document.addEventListener("click", e => {
    const el = e.target.closest?.("[data-action],[data-nav]");
    if (!el) return;
    if (el.dataset.nav) {
      e.preventDefault();
      if(el.dataset.nav==='home')AgentDesk.openStorage?.();
      shellState.sidebarOpen = false;
      setView(el.dataset.nav);
      return;
    }
    switch (el.dataset.action) {
      case "back-to-messages": backToMessages(); break;
      case "desktop-back": navigateDesktop(-1); break;
      case "desktop-forward": navigateDesktop(1); break;
      case "toggle-sidebar": toggleSidebar(); break;
      case "refresh-quota": void refreshCodexQuota({withRecords:true}); break;
      case "open-settings": AppSettings.open(); break;
    }
  });
  document.addEventListener("keydown", e => {
    if (e.defaultPrevented || e.isComposing || document.querySelector("dialog[open],:popover-open")) return;
    if (e.key === "Escape" && AgentDesk.inTinyChat()) {
      e.preventDefault();
      AgentDesk.backToBots();
    } else if (e.key === "Escape" && !$("#tiny-agent-layer").hidden) {
      e.preventDefault();
      backToMessages();
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "b") {
      e.preventDefault();
      toggleSidebar();
    }
  });
  matchMedia("(max-width: 860px)").addEventListener("change", renderSidebar);
}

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

async function boot() {
  await AppPreferences.hydrate();
  bindEvents();
  window.addEventListener("eggist-reset", () => {
    desktopVisits.length = 0;
    visitIndex = -1;
    setView("home");
  });
  if (window.eggistSetup) {
    window.prepareEggistRefresh = () => window.PersonalStorage?.isBusy?.()
      ? "个人存储正在处理对话，请完成后再刷新。" : window.BotRoom?.isBusy()
      ? "正在处理语音或生成回复，请等完成后再刷新。" : undefined;
  }
  window.AgentDesk.init();
  renderAll();
  void refreshCodexQuota();
  const checkQuota=()=>{if(!document.hidden && Date.now()-lastQuotaRead>=300000)void refreshCodexQuota();};
  window.addEventListener("focus",checkQuota);
  setInterval(checkQuota,300000);
  window.EggistFirstRun?.autoOpen();
}

boot();
