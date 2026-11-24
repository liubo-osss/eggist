/* Native Harness presentation and persistent whiteboard/session binding. */
window.EggHarness = (() => {
  let enabled = false, frame, frameReady = false, panel = null, lastPanel = null, selectedSession = null, pendingSelection = null;
  let importing = new Map(), synchronizing = false, turn = null, renderQueued = false;
  const nativeParents = new Map();
  let navigationPending = null;
  let starting = false, bootTimer, pingTimer, syncTimer;

  function openChat() {
    panel = null;
    lastPanel = null;
    selectedSession = null;
  }
  const output = document.createElement("div");
  output.className = "native-harness-surface";
  output.hidden = true;
  output.innerHTML = '<div class="native-harness-loading">正在启动原生会话系统…</div>';
  const loading = output.firstElementChild;
  document.getElementById("chat-pane").append(output);

  async function request(route, data, timeout = 30000) {
    const response = await fetch("/egg-harness/" + route, {
      signal: AbortSignal.timeout(timeout),
      ...(data === undefined ? {} : {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data)
      })
    });
    const value = await response.json();
    if (!response.ok) throw new Error(value.message || value.error || "原生会话请求失败");
    return value;
  }

  function clearBootTimers() {
    clearTimeout(bootTimer);
    clearInterval(pingTimer);
  }

  function startupFailure(message) {
    clearBootTimers();
    clearInterval(syncTimer);
    syncTimer = null;
    loading.hidden = false;
    const box = document.createElement("div");
    box.className = "native-harness-error";
    const text = document.createElement("span");
    text.setAttribute("role", "alert");
    text.textContent = message;
    const retry = document.createElement("button");
    retry.type = "button";
    retry.className = "btn";
    retry.textContent = "重新连接";
    retry.addEventListener("click", initialize);
    box.append(text, retry);
    loading.replaceChildren(box);
  }

  async function ensureCard(project, card) {
    const key = project.id + ":" + card.id;
    if (card.harnessSessionId) return card.harnessSessionId;
    if (importing.has(key)) return importing.get(key);
    const work = (async () => {
      const parent = card.branchFrom && project.board.cards.find(item => item.id === card.branchFrom.cardId);
      if (parent) await ensureCard(project, parent);
      const history = chatHistory(project, card, 0);
      const result = await request("bridge/import", {
        projectId: project.id, cardId: card.id, title: card.title,
        messages: card.messages || [], history,
        parentSessionId: parent?.harnessSessionId, parentMessageId: card.branchFrom?.messageId
      });
      card.harnessSessionId = result.sessionId;
      card.harnessMessageMap = result.messageMap || {};
      if (!project.board.cards.includes(card)) {
        await request("bridge/detach", { projectId: project.id, cardId: card.id, sessionId: result.sessionId });
      }
      Store.save();
      return result.sessionId;
    })().finally(() => importing.delete(key));
    importing.set(key, work);
    return work;
  }

  function applySession(project, card, record) {
    const mapping = { ...record.messageMap, ...card.harnessMessageMap };
    const reverse = new Map(Object.entries(mapping).map(([oldId, target]) => [target.id, oldId]));
    const existing = new Map((card.messages || []).map(message => [message.harnessMessageId || message.id, message]));
    card.messages = (record.messages || []).filter(message => !message.inherited).map(message => {
      const old = existing.get(message.id);
      const id = reverse.get(message.id) || old?.id || message.id;
      return { ...old, ...message, attachments: old?.attachments || message.attachments,
        pending: Boolean(message.pending), error: message.error,
        id, role: message.role === "assistant" ? "ai" : message.role,
        harnessMessageId: message.id, replyTo: reverse.get(message.replyTo) || message.replyTo };
    });
    card.harnessMessageMap = mapping;
    card.thinking = !!record.running;
    card.chatThread = true;
    if (record.title) card.title = record.title;
    card.meta = { ...card.meta, rounds: card.messages.filter(message => message.role === "user").length };
    const last = card.messages.findLast(message => message.role === "ai" && message.text);
    if (last) card.desc = stripMd(last.text).slice(0, 90);
    syncChatEntry(card, project);
  }

  function queueRender() {
    if (renderQueued) return;
    renderQueued = true;
    requestAnimationFrame(() => { renderQueued = false; renderAll(); });
  }

  async function synchronize() {
    if (!enabled || synchronizing || document.hidden) return;
    synchronizing = true;
    try {
      const project = Store.project();
      for (const [cardId, entry] of Object.entries(project.harnessDetached || {})) {
        const restored = project.board.cards.find(card => card.id === cardId);
        if (restored?.harnessSessionId) {
          await request("bridge/adopt", { projectId: project.id, cardId, sessionId: restored.harnessSessionId });
          delete project.harnessDetached[cardId];
          Store.save();
        } else if (!entry.synced) {
          await request("bridge/detach", { projectId: project.id, cardId, sessionId: entry.sessionId });
          entry.synced = true;
          Store.save();
        }
      }
      const result = await request("bridge/bindings?projectId=" + encodeURIComponent(project.id));
      if (project !== Store.project()) return;
      let changed = false;
      for (const record of result.bindings || []) {
        if (project !== Store.project()) return;
        if (Object.entries(project.harnessDetached || {}).some(([id, entry]) =>
          id === record.cardId || entry.sessionId === record.sessionId)) continue;
        let card = S.projects.flatMap(item => item.board.cards).find(item => item.harnessSessionId === record.sessionId);
        if (!card && record.bound && record.projectId === project.id) {
          card = project.board.cards.find(item => item.id === record.cardId);
          if (card && !card.harnessSessionId) { card.harnessSessionId = record.sessionId; changed = true; }
        }
        if (!card) {
          card = createChatCard({ id: record.projectId ? record.cardId : undefined, title: record.title || "原生对话" });
          card.harnessSessionId = record.sessionId;
          changed = true;
          const nativeParent = nativeParents.get(record.sessionId);
          if (nativeParent) {
            record.parentSessionId = nativeParent.parentSessionId;
            const parent = project.board.cards.find(item => item.harnessSessionId === record.parentSessionId);
            record.parentMessageId = parent?.messages?.findLast(item =>
              item.atSeq < record.inheritedEventCount)?.harnessMessageId;
          }
          if (record.parentSessionId) {
            const parent = project.board.cards.find(item => item.harnessSessionId === record.parentSessionId);
            if (parent) {
              const source = parent.messages?.find(item => item.harnessMessageId === record.parentMessageId || item.id === record.parentMessageId) ||
                parent.messages?.findLast(item => item.role === "ai");
              card.branchFrom = { cardId: parent.id, messageId: source?.id };
              card.branchOrder = boardBranches(parent).length + 1;
              project.board.links.push({ id: uid("l"), from: parent.id, to: card.id });
            }
          }
        }
        if (!project.board.cards.includes(card)) continue;
        if (!record.bound || nativeParents.has(record.sessionId)) {
          const nativeParent = nativeParents.get(record.sessionId);
          const adopted = await request("bridge/adopt", { projectId: project.id, cardId: card.id, sessionId: record.sessionId,
            parentSessionId: nativeParent?.parentSessionId || record.parentSessionId || undefined,
            parentMessageId: nativeParent ? undefined : record.parentMessageId || undefined,
            atSeq: nativeParent?.atSeq });
          if (project !== Store.project()) { Store.save(); return; }
          record.messageMap = { ...record.messageMap, ...adopted.messageMap };
          nativeParents.delete(record.sessionId);
        }
        if (pendingSelection === record.sessionId && selectedSession === record.sessionId && S.mode !== "board") {
          S.activeChatCardId = card.id;
          setComposerTarget("continue", card.id);
          S.selectedCardIds = [card.id];
          pendingSelection = null;
        }
        const before = JSON.stringify({ messages: card.messages, title: card.title, thinking: card.thinking });
        applySession(project, card, record);
        changed ||= before !== JSON.stringify({ messages: card.messages, title: card.title, thinking: card.thinking });
      }
      if (changed) { Store.save(); queueRender(); }
    } catch (error) {
      loading.textContent = error.message;
    } finally { synchronizing = false; }
  }

  function navigate(message) {
    if (!frameReady) return;
    const requestId = uid("navigation");
    navigationPending = requestId;
    frame.contentWindow.postMessage({ type: "egg-harness-navigate", requestId, ...message }, location.origin);
  }

  async function showCurrent() {
    if (!enabled || !frameReady || S.view !== "workspace" || S.mode === "board") return;
    if (panel) {
      if (lastPanel !== panel) { lastPanel = panel; navigate({ panel }); }
      return;
    }
    lastPanel = null;
    let card = Store.card(S.activeChatCardId) || composerCard();
    if (!card) {
      card = createChatCard({ title: "新的对话" });
      S.activeChatCardId = card.id;
      setComposerTarget("continue", card.id);
      Store.save();
      renderSidebar();
    }
    const project = Store.project();
    const sessionId = await ensureCard(project, card);
    if (panel) return;
    if (project !== Store.project() || card.id !== S.activeChatCardId && composerCard() !== card) return;
    if (selectedSession !== sessionId) {
      selectedSession = sessionId;
      navigate({ sessionId, panel: "chat" });
    }
  }

  function render() {
    if (!enabled) return;
    document.body.classList.add("native-harness");
    output.hidden = S.view !== "workspace" || S.mode === "board";
    if (S.mode === "board" && panel) openChat();
    showCurrent().catch(error => { loading.hidden = false; loading.textContent = error.message; });
  }

  async function openPanel(value) {
    if (!enabled) return false;
    panel = value;
    lastPanel = null;
    S.view = "workspace";
    S.mode = "chat";
    renderAll();
    return true;
  }

  async function runTurn(card, text, retry, attachments, consumeDraft) {
    if (turn) return;
    const project = Store.project();
    const current = { project, card, cancelled: false, sessionId: null };
    turn = current;
    S.generating = true;
    card.thinking = true;
    try {
      current.sessionId = await ensureCard(project, card);
      if (current.cancelled) return;
      if (consumeDraft) { S.draft = ""; S.attachments = []; Store.saveDraft(); }
      await request("bridge/prompt", { sessionId: current.sessionId, text,
        attachments, requestId: uid("request") });
      do {
        const record = await request("bridge/session?sessionId=" + encodeURIComponent(current.sessionId));
        applySession(project, card, record);
        Store.save();
        queueRender();
        if (!record.running) break;
        await new Promise(resolve => setTimeout(resolve, 500));
      } while (!current.cancelled);
    } catch (error) {
      toast(error.message, "i-stop");
    } finally {
      card.thinking = false;
      if (turn === current) { turn = null; S.generating = false; }
      Store.save();
      queueRender();
    }
  }

  function stopTurn() {
    if (!turn) return;
    turn.cancelled = true;
    if (turn.sessionId) request("bridge/cancel", { sessionId: turn.sessionId }).catch(error => toast(error.message, "i-stop"));
  }

  function detachCards(project, cards) {
    if (!enabled) return;
    project.harnessDetached ||= {};
    for (const card of cards) {
      if (!card.harnessSessionId && !importing.has(project.id + ":" + card.id)) continue;
      project.harnessDetached[card.id] = { sessionId: card.harnessSessionId, synced: false };
      if (turn?.card === card) stopTurn();
    }
  }

  window.addEventListener("message", event => {
    if (!frame || event.source !== frame.contentWindow || event.origin !== location.origin) return;
    const message = event.data;
    if (message?.type === "egg-harness-ready") {
      if (frameReady) return;
      clearBootTimers();
      frameReady = true;
      lastPanel = null;
      selectedSession = null;
      loading.hidden = true;
      if (!syncTimer) syncTimer = setInterval(synchronize, 2000);
      showCurrent().catch(error => startupFailure("对话记录载入失败：" + error.message));
    }
    if (message?.type === "egg-harness-error") toast(message.message, "i-stop");
    if (message?.type === "egg-harness-fork") {
      nativeParents.set(message.sessionId, message);
    }
    if (message?.type === "egg-harness-panel" && !navigationPending) {
      panel = message.panel || null;
      lastPanel = panel;
    }
    if (message?.type === "egg-harness-navigated" && message.requestId === navigationPending) {
      navigationPending = null;
      panel = message.panel || null;
      lastPanel = panel;
    }
    if (message?.type === "egg-harness-selected" && S.view === "workspace" && S.mode !== "board" && message.sessionId !== selectedSession) {
      selectedSession = message.sessionId;
      const owner = S.projects.find(project => project.board.cards.some(item => item.harnessSessionId === selectedSession));
      const card = owner?.board.cards.find(item => item.harnessSessionId === selectedSession);
      if (card) {
        pendingSelection = null;
        if (owner !== Store.project()) {
          openProject(owner.id, { mode: "chat", cardId: card.id });
          selectedSession = message.sessionId;
        }
        S.activeChatCardId = card.id;
        setComposerTarget("continue", card.id);
        S.selectedCardIds = [card.id];
        Store.save();
        renderSidebar();
      } else { pendingSelection = message.sessionId; synchronize(); }
    }
  });

  async function initialize() {
    if (location.protocol === "file:" || starting) return;
    starting = true;
    frameReady = false;
    navigationPending = null;
    clearBootTimers();
    clearInterval(syncTimer);
    syncTimer = null;
    frame?.remove();
    frame = null;
    loading.hidden = false;
    loading.textContent = "正在连接本机会话服务…";
    try {
      const health = await fetch("/health", { signal: AbortSignal.timeout(10000) }).then(response => response.json());
      if (!health.nativeHost) return;
      enabled = true;
      render();
      loading.textContent = "正在启动原生会话服务…";
      const backup = localStorage.getItem(Store.KEY) || JSON.stringify({ projects: Store.snapshotProjects() });
      const backupResponse = await fetch("/egg-harness/backup", { method: "POST", headers: { "Content-Type": "application/json" },
        body: backup, signal: AbortSignal.timeout(75000) });
      if (!backupResponse.ok) throw new Error("旧数据备份失败，请先导出白板快照");
      const host = await request("host", undefined, 75000);
      loading.textContent = "正在加载原生对话界面…";
      frame = document.createElement("iframe");
      frame.className = "native-harness-frame";
      frame.title = "Harness 原生对话与管理";
      const ping = () => {
        if (!frameReady) frame?.contentWindow?.postMessage({ type: "egg-harness-ping" }, location.origin);
      };
      frame.addEventListener("load", ping);
      frame.addEventListener("error", () => startupFailure("对话页面加载失败，请重新连接。"));
      frame.src = host.launchUrl;
      output.append(frame);
      pingTimer = setInterval(ping, 1000);
      bootTimer = setTimeout(() => {
        if (!frameReady) startupFailure("对话界面未能完成启动，请重新连接。白板和对话记录会保留。");
      }, 30000);
    } catch (error) {
      startupFailure(error.name === "TimeoutError" ? "连接超时，请确认本机服务正在运行后重新连接。" : error.message);
    } finally { starting = false; }
  }
  document.addEventListener("click", event => {
    const button = event.target.closest("[data-native-panel]");
    if (button && enabled) openPanel(button.dataset.nativePanel);
  });
  initialize();
  return { get enabled() { return enabled; }, get managerOpen() { return !!panel; },
    render, openPanel, openChat, detachCards, runTurn, stopTurn, ensureCard, synchronize };
})();
