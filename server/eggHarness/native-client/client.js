window.__ModuleLoader__.load({
  id: "eggist-native-client",
  factory() {
    return {
      inject: ["sessions", "layout", "uiWorkspace"],
      apply(ctx) {
        if (window.parent === window) return;
        const parentOrigin = window.location.origin;
        const emit = message => window.parent.postMessage(message, parentOrigin);
        const originalFork = ctx.sessions.fork;
        const fork = function(input) {
          return originalFork.call(this, { ...input, onCreated(childId) {
            emit({ type: "egg-harness-fork", sessionId: childId,
              parentSessionId: input.sessionId, atSeq: input.atSeq });
            input.onCreated?.(childId);
          } });
        };
        ctx.sessions.fork = fork;
        const select = () => {
          const state = ctx.sessions.list.getSnapshot();
          const selected = Object.values(state.byId).find(row => (row.retainedBy?.mainView || 0) > 0);
          if (selected) emit({ type: "egg-harness-selected", sessionId: selected.id,
            panel: ctx.layout.panelInfo.getSnapshot().activePanelId });
        };
        let navigation = Promise.resolve();
        const receive = event => {
          if (event.source !== window.parent || event.origin !== parentOrigin) return;
          if (event.data?.type === "egg-harness-ping") {
            emit({ type: "egg-harness-ready" });
            return;
          }
          if (event.data?.type !== "egg-harness-navigate") return;
          navigation = navigation.then(async () => {
          const { sessionId, panel } = event.data;
          try {
            if (sessionId) {
              await ctx.sessions.refresh();
              await ctx.uiWorkspace.openSession(sessionId);
            }
            if (panel === "plugins" || panel === "schedules") ctx.layout.selectPanel(panel);
            if (panel === "chat") ctx.layout.selectPanel(null);
            if (panel === "settings") document.dispatchEvent(new KeyboardEvent("keydown", {
              key: ",", code: "Comma", ctrlKey: true, altKey: true, bubbles: true
            }));
            emit({ type: "egg-harness-navigated", requestId: event.data.requestId,
              panel: ctx.layout.panelInfo.getSnapshot().activePanelId });
          } catch (error) {
            emit({ type: "egg-harness-error", message: error.message });
          }
          });
        };
        window.addEventListener("message", receive);
        const off = ctx.sessions.list.subscribe(select);
        const offPanel = ctx.layout.panelInfo.subscribe(() => emit({ type: "egg-harness-panel",
          panel: ctx.layout.panelInfo.getSnapshot().activePanelId }));
        ctx.on("dispose", () => {
          off();
          offPanel();
          if (ctx.sessions.fork === fork) ctx.sessions.fork = originalFork;
          window.removeEventListener("message", receive);
        });
        emit({ type: "egg-harness-ready" });
        select();
      }
    };
  }
});
