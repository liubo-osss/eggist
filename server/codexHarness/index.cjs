/* =========================================================
   Eggist · Codex 接入路由
     GET  /codex/health   探测本机 codex CLI 与认证状态
     POST /codex/turn     启动一轮 codex exec，SSE 回传 JSONL 事件
     POST /codex/cancel   终止指定 runId
   ========================================================= */
const crypto = require("crypto");
const { resolveCodex, startTurn, writePrompt, killTree, defaults, authState } = require("./codex.cjs");

const MAX_PROMPT = 60000;

function text(value, limit = 200) {
  return typeof value === "string" ? value.slice(0, limit) : "";
}

module.exports = function createCodexRoutes({ sendJson, readBody, corsHeaders }) {
  const runs = new Map();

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
        runs.delete(runId);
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
      const cwd = typeof body?.cwd === "string" ? body.cwd : "";
      const model = typeof body?.model === "string" ? body.model : "";
      const sandbox = typeof body?.sandbox === "string" ? body.sandbox : "";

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
            runs.delete(runId);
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

      runs.set(runId, { child: run.child, res });
      writePrompt(run.child, prompt);

      res.on("close", () => {
        clearInterval(heartbeat);
        if (runs.has(runId)) {
          runs.delete(runId);
          killTree(run.child);
        }
      });
      return true;
    }

    return false;
  }

  return { handle, health };
};
