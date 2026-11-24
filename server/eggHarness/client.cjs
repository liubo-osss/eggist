const { spawn } = require("node:child_process");
const { mkdirSync, writeFileSync, rmSync } = require("node:fs");
const { join, resolve: resolvePath, sep } = require("node:path");
const { pathToFileURL } = require("node:url");
const { randomUUID } = require("node:crypto");
const { createInterface } = require("node:readline");

/** Run one isolated Harness agent and translate its live events for Eggist. */
async function askHarness(payload, { baseURL, apiKey, signal, onChunk, onStatus, search,
  webBaseURL = process.env.DEEPSEEK_WEB_BASE_URL || "https://api.deepseek.com/v1/tools",
  webApiKey = process.env.DEEPSEEK_WEB_API_KEY || (new URL(baseURL).hostname === "api.deepseek.com" ? apiKey : "") }) {
  signal?.throwIfAborted();
  const endpoint = new URL(baseURL);
  if (!["http:", "https:"].includes(endpoint.protocol) || endpoint.username || endpoint.password) throw new Error("模型地址须为有效的 HTTP(S) 地址");
  const id = randomUUID();
  const runtimeRoot = resolvePath(__dirname, ".runtime");
  const root = join(runtimeRoot, id);
  const profile = join(root, "profiles", "eggist");
  mkdirSync(profile, { recursive: true });
  writeFileSync(join(profile, "package.json"), JSON.stringify({ name: "eggist-profile", private: true, dsh: { profile: { bundles: [] } } }));
  const plugins = [
    ["llm", "dsh-llm"], ["session", "dsh-session"], ["projection", "dsh-session-projection"],
    ["prompt", "dsh-system-prompt", { includeHarnessIdentity: false, includeRuntimeContext: false, personaPrefix: "" }],
    ["tools", "dsh-tools"], ["executor", "dsh-tool-executor-native"], ["agents", "dsh-agent"],
    ["loop", "dsh-agent-loop", { agents: [] }],
    ["clock", "dsh-time-context", { timeZone: "Asia/Shanghai", refreshIntervalMs: 0 }],
    ["web", "dsh-web", { searchProvider: "deepseek-search-api", fetchProvider: "deepseek-fetch-api" }],
    ["native-web", "dsh-web-deepseek-api", { apiKeyEnv: "EGGIST_WEB_API_KEY", baseURL: webBaseURL, count: 6 }],
    ["adapter", "dsh-llm-pi-ai", { providers: { "eggist-gateway": {
      api: "openai-completions", baseURL, apiKeyEnv: "DEEPSEEK_API_KEY",
      defaultContextWindow: 65536, defaultMaxTokens: 4096,
      models: [{ id: payload.model, name: payload.model, contextWindow: 65536, maxTokens: 4096 }]
    } } }]
  ].map(([id, name, config]) => ({ id, name: "@deepseek-ai/" + name, ...(config ? { config } : {}) }));
  plugins.push({ id: "eggist-bridge", name: pathToFileURL(join(__dirname, "bridge.mjs")).href,
    inject: ["agents", "systemPrompt", "tools", "web"] });
  // Public configuration holds environment variable names, never credentials.
  writeFileSync(join(profile, "cordis.patch.yml"), JSON.stringify([{ insert: plugins }]));
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [join(__dirname, "node_modules/@deepseek-ai/dsh/lib/bin.js"), "--profile", "eggist"], {
      cwd: __dirname, windowsHide: true, stdio: ["pipe", "pipe", "pipe"],
      env: { ...process.env, DSH_HOME: root, DEEPSEEK_API_KEY: apiKey, EGGIST_WEB_API_KEY: webApiKey }
    });
    let terminal, failure, diagnostic = "";
    const work = new AbortController();
    const send = message => {
      if (!child.stdin.destroyed && !child.stdin.writableEnded && child.stdin.writable) child.stdin.write(JSON.stringify(message) + "\n");
    };
    child.stdin.on("error", error => { if (!failure && !terminal) failure = error; });
    let killTimer;
    const cancel = error => {
      failure = error;
      work.abort(error);
      send({ type: "cancel", id });
      clearTimeout(killTimer);
      killTimer = setTimeout(() => child.kill(), 1500);
    };
    const abort = () => cancel(signal.reason || new Error("已停止生成"));
    const timer = setTimeout(() => cancel(new Error("本轮生成超过 120 秒，可重试")), 120000);
    signal?.addEventListener("abort", abort, { once: true });
    if (signal?.aborted) abort();
    child.stderr.on("data", data => { diagnostic = (diagnostic + data.toString()).slice(-4000); });
    const lines = createInterface({ input: child.stdout });
    lines.on("line", line => {
      let message;
      try { message = JSON.parse(line); } catch { return; }
      if (message.type === "ready") {
        if (failure) { child.kill(); return; }
        send({ type: "run", id, payload, searchEnabled: !!search });
      }
      if (message.id !== id) return;
      if (message.type === "chunk") onChunk?.(message.data);
      if (message.type === "status") onStatus?.(message.data);
      if (message.type === "search") {
        Promise.resolve().then(() => search(message.query, work.signal)).then(
          data => { if (!failure && !terminal) send({ type: "search-result", id, callId: message.callId, data }); },
          () => { if (!failure && !terminal) send({ type: "search-result", id, callId: message.callId, error: "检索失败，请稍后重试" }); }
        );
      }
      if (message.type === "done") terminal = message.data;
      if (message.type === "error" && !failure) failure = new Error(String(message.message)
        .replaceAll(apiKey || "\0", "[redacted]").replaceAll(webApiKey || "\0", "[redacted]"));
      if (message.type === "done" || message.type === "error") {
        child.stdin.end();
        killTimer = setTimeout(() => child.kill(), 3000);
      }
    });
    child.on("error", error => { failure = error; });
    child.on("close", () => {
      clearTimeout(timer);
      clearTimeout(killTimer);
      signal?.removeEventListener("abort", abort);
      lines.close();
      work.abort();
      // Only this request's UUID directory is disposable.
      if (resolvePath(root).startsWith(runtimeRoot + sep)) rmSync(root, { recursive: true, force: true });
      if (failure) reject(failure);
      else if (terminal) resolve(terminal);
      else reject(new Error("Harness 启动失败或连接中断：" + diagnostic.replaceAll(apiKey || "\0", "[redacted]").slice(-1200)));
    });
  });
}

module.exports = { askHarness };
