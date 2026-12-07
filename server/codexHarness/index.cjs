/* =========================================================
   Eggist · Codex 接入路由
     GET  /codex/health   探测本机 codex CLI 与认证状态
     POST /codex/turn     启动一轮 codex exec，SSE 回传 JSONL 事件
     POST /codex/cancel   终止指定 runId
   ========================================================= */
const crypto = require("crypto");
const { resolveCodex, startTurn, writePrompt, killTree, defaults, authState, listModels } = require("./codex.cjs");

const MAX_PROMPT = 60000;

function text(value, limit = 200) {
  return typeof value === "string" ? value.slice(0, limit) : "";
}

module.exports = function createCodexRoutes({ sendJson, readBody, corsHeaders }) {
  const windowRoutes = require('./window-routes.cjs')({ sendJson, readBody });
  const runs = new Map();
  const threads = new Map();
  let modelRequest = null;

  function release(runId, run) {
    if (runs.get(runId)?.child !== run?.child) return;
    runs.delete(runId);
    for (const id of run.threadIds || []) {
      if (threads.get(id) === runId) threads.delete(id);
    }
  }

  function health(force) {
    const info = resolveCodex(force);
    return {
      ok: info.found,
      codex: info,
      auth: authState(),
      defaults: defaults(),
      install: "npm i -g @openai/codex"
    };
  }

  async function handle(req, res, pathname) {
    if (pathname.startsWith('/codex/window/')) return windowRoutes.handle(req, res, pathname);
    if (req.method === "GET" && pathname === "/codex/models") {
      try {
        if (!modelRequest) modelRequest = listModels().finally(() => { modelRequest = null; });
        sendJson(res, 200, await modelRequest);
      } catch (error) {
        sendJson(res, 502, { message: error.message || "无法读取 Codex 模型列表" });
      }
      return true;
    }
    if (req.method === "GET" && pathname === "/codex/health") {
      sendJson(res, 200, health(true));
      return true;
    }

    if (req.method === "POST" && pathname === "/codex/cancel") {
      let body = {};
      try { body = await readBody(req); } catch (error) { body = {}; }
      const runId = text(body?.runId, 80);
      const run = runs.get(runId);
      if (run) {
        killTree(run.child);
        release(runId, run);
      }
      sendJson(res, 200, { ok: !!run, runId });
      return true;
    }

    if (req.method === "POST" && pathname === "/codex/turn") {
      let body;
      try { body = await readBody(req); }
      catch (error) { sendJson(res, 400, { code: 400, message: "请求格式无效" }); return true; }

      const prompt = typeof body?.prompt === "string" ? body.prompt.trim() : "";
      if (!prompt) { sendJson(res, 400, { code: 400, message: "缺少 prompt" }); return true; }
      if (prompt.length > MAX_PROMPT) { sendJson(res, 400, { code: 400, message: "内容过长，请拆分后再发送" }); return true; }

      const runId = /^[A-Za-z0-9_-]{6,80}$/.test(body?.runId || "") ? body.runId : crypto.randomUUID();
      const sessionId = typeof body?.threadId === "string" ? body.threadId : "";
      if (runs.has(runId) || (sessionId && threads.has(sessionId))) {
        sendJson(res, 409, { message: "该任务或会话已有运行中的请求，请等待完成后再发送" });
        return true;
      }
      const cwd = typeof body?.cwd === "string" ? body.cwd : "";
      const model = typeof body?.model === "string" ? body.model : "";
      const sandbox = typeof body?.sandbox === "string" ? body.sandbox : "";
      const threadIds = new Set(sessionId ? [sessionId] : []);

      res.writeHead(200, {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
        ...corsHeaders(req.headers.origin)
      });
      res.write(": connected\n\n");

      const send = (event) => {
        if (res.writableEnded || res.destroyed) return;
        if (event?.type === "thread.started" && typeof event.thread_id === "string") {
          const owner = threads.get(event.thread_id);
          if (owner && owner !== runId) {
            res.write("event: codex\ndata: " + JSON.stringify({ runId, type: "error", message: "该会话已有运行中的任务" }) + "\n\n");
            killTree(run.child); return;
          }
          threadIds.add(event.thread_id); threads.set(event.thread_id, runId);
        }
        try { res.write("event: codex\ndata: " + JSON.stringify({ runId, ...event }) + "\n\n"); }
        catch (error) { /* 连接已断开 */ }
      };

      const heartbeat = setInterval(() => {
        if (!res.writableEnded && !res.destroyed) res.write(": ping\n\n");
      }, 15000);
      heartbeat.unref?.();

      let run;
      try {
        run = startTurn({ sessionId, cwd, model, sandbox }, {
          onEvent: send,
          onExit: () => {
            clearInterval(heartbeat);
            if (!res.writableEnded && !res.destroyed) {
              res.write("event: done\ndata: " + JSON.stringify({ runId }) + "\n\n");
              res.end();
            }
            release(runId, { child: run?.child, threadIds });
          }
        });
      } catch (error) {
        clearInterval(heartbeat);
        send({ type: "error", message: error.message || "无法启动 codex" });
        if (!res.writableEnded) {
          res.write("event: done\ndata: " + JSON.stringify({ runId }) + "\n\n");
          res.end();
        }
        return true;
      }

      runs.set(runId, { child: run.child, res, threadIds });
      if (sessionId) threads.set(sessionId, runId);
      writePrompt(run.child, prompt);

      res.on("close", () => {
        clearInterval(heartbeat);
        release(runId, { child: run.child, threadIds });
        if (run.child.exitCode === null && !run.child.killed) killTree(run.child);
      });
      return true;
    }

    return false;
  }

  return { handle, health };
};
