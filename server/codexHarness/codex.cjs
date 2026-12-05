/* =========================================================
   Eggist · Codex CLI 桥接（零依赖）
   职责：
     1. 在本机定位用户的 codex CLI
     2. 以 `codex exec --json` 启动一轮任务，把 JSONL 事件回传
     3. 通过 `codex exec resume <threadId>` 续接同一会话
   ========================================================= */
const { spawn, spawnSync } = require("child_process");
const { StringDecoder } = require("string_decoder");
const fs = require("fs");
const os = require("os");
const path = require("path");

const IS_WIN = process.platform === "win32";
const SANDBOXES = new Set(["read-only", "workspace-write", "danger-full-access"]);
const PROJECT_ROOT = path.resolve(__dirname, "..", "..");
const STDERR_LIMIT = 16 * 1024;

let cachedInfo = null;

function childEnv() {
  const env = {
    ...process.env,
    NO_COLOR: "1",
    TERM: "dumb",
    // 让 codex 在非交互环境下不要尝试打开编辑器或分页器
    PAGER: "cat",
    GIT_PAGER: "cat"
  };
  for (const key of ["OPENAI_API_KEY", "CODEX_HOME", "CODEX_BIN", "CODEX_MODEL", "CODEX_CWD"]) {
    if (!env[key]) delete env[key];
  }
  return env;
}

/* ---------- 进程启动方式 ---------- */
function quoteCmdArg(value) {
  return '"' + String(value).replace(/"/g, '""') + '"';
}

/* .js 用 node 启动；.cmd/.bat 走 cmd.exe；其余直接 spawn。 */
function spawnSpecFor(file, args) {
  if (/\.(c|m)?js$/i.test(file)) {
    return { file: process.execPath, args: [file, ...args], options: {} };
  }
  if (IS_WIN && /\.(cmd|bat)$/i.test(file)) {
    const line = [file, ...args].map(quoteCmdArg).join(" ");
    return {
      file: process.env.ComSpec || "cmd.exe",
      args: ["/d", "/s", "/c", line],
      options: { windowsVerbatimArguments: true }
    };
  }
  return { file, args, options: {} };
}

function isFile(value) {
  try {
    return !!value && fs.statSync(value).isFile();
  } catch (error) {
    return false;
  }
}

function runSync(file, args, timeout = 10000) {
  const spec = spawnSpecFor(file, args);
  return spawnSync(spec.file, spec.args, {
    encoding: "utf8",
    timeout,
    env: childEnv(),
    windowsHide: true,
    ...spec.options
  });
}

function fromPath() {
  /* 只匹配可执行文件。`where codex` 会命中项目里的 codex.js（PATHEXT 含 .JS），必须排除。 */
  const out = IS_WIN
    ? runSync("where.exe", ["codex.exe", "codex.cmd", "codex.bat"], 6000)
    : runSync("which", ["codex"], 6000);
  const frontend = path.join(PROJECT_ROOT, "codex.js");
  const candidates = String(out.stdout || "").split(/\r?\n/).map(line => line.trim()).filter(Boolean)
    .filter(candidate => path.resolve(candidate) !== frontend && isFile(candidate));
  // npm 全局安装会生成 codex.cmd；优先使用同一包内的 JS 入口，避免 cmd 转义问题。
  return candidates.map(candidate => {
    const shim = path.join(path.dirname(candidate), "node_modules", "@openai", "codex", "bin", "codex.js");
    return /\.(cmd|bat)$/i.test(candidate) && isFile(shim) ? shim : candidate;
  });
}

function npmGlobalShim() {
  const roots = [
    process.env.APPDATA ? path.join(process.env.APPDATA, "npm") : "",
    process.env.ProgramFiles ? path.join(process.env.ProgramFiles, "nodejs") : "",
    process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, "Programs", "nodejs") : ""
  ].filter(Boolean);
  for (const root of roots) {
    const shim = path.join(root, "node_modules", "@openai", "codex", "bin", "codex.js");
    if (isFile(shim)) return shim;
  }
  const out = runSync(IS_WIN ? "npm.cmd" : "npm", ["root", "-g"], 8000);
  if (out.status === 0) {
    const root = String(out.stdout || "").trim().split(/\r?\n/)[0];
    const shim = path.join(root, "@openai", "codex", "bin", "codex.js");
    if (isFile(shim)) return shim;
  }
  return null;
}

function resolveCodex(force = false) {
  if (!force && cachedInfo && Date.now() - cachedInfo.at < 5000) return cachedInfo.info;

  let candidates = [];
  if (process.env.CODEX_BIN) {
    const configured = path.resolve(process.env.CODEX_BIN);
    if (isFile(configured)) candidates = [configured];
  }
  if (!candidates.length) candidates = fromPath();
  if (!candidates.length) { const shim = npmGlobalShim(); if (shim) candidates.push(shim); }
  let info = { found: false, path: "", version: "", error: "未找到 codex CLI，请先安装或在 server/.env 设置 CODEX_BIN" };
  for (const found of new Set(candidates)) {
    const out = runSync(found, ["--version"], 12000);
    const text = String((out.stdout || "") + (out.stderr || "")).trim();
    const match = text.match(/\b(\d+\.\d+\.\d+(?:[-+][\w.]+)?)\b/);
    /* 必须是 codex 自己的版本输出，避免误判成同名脚本或 node 版本。 */
    if (out.status === 0 && match && /\bcodex\b/i.test(text)) {
      const parts = version => version.split(/[.\-+]/).slice(0, 3).map(Number);
      const version = match[1];
      const current = parts(info.version || "0.0.0"), next = parts(version);
      const newer = next[0] > current[0] || (next[0] === current[0] && (next[1] > current[1] || (next[1] === current[1] && next[2] > current[2])));
      if (!info.found || newer) info = { found: true, path: found, version, error: "" };
    } else if (!info.found) {
      info.error = "找到的文件不是可运行的 codex CLI：" + found;
    }
  }

  cachedInfo = { at: Date.now(), info };
  return info;
}

/* ---------- 参数归一化 ---------- */
function normalizeSandbox(value) {
  const fallback = SANDBOXES.has(process.env.CODEX_SANDBOX) ? process.env.CODEX_SANDBOX : "workspace-write";
  return SANDBOXES.has(value) ? value : fallback;
}

function normalizeModel(value) {
  if (typeof value === "string" && /^[\w.\-:\/]{1,80}$/.test(value.trim())) return value.trim();
  return typeof process.env.CODEX_MODEL === "string" ? process.env.CODEX_MODEL.trim() : "";
}

function normalizeCwd(value) {
  const fallback = process.env.CODEX_CWD ? path.resolve(process.env.CODEX_CWD) : PROJECT_ROOT;
  const target = typeof value === "string" && value.trim() ? path.resolve(value.trim()) : fallback;
  try {
    return fs.statSync(target).isDirectory() ? target : fallback;
  } catch (error) {
    return fallback;
  }
}

function normalizeSessionId(value) {
  return typeof value === "string" && /^[A-Za-z0-9_-]{8,128}$/.test(value) ? value : "";
}

function turnArgs({ sessionId, cwd, model, sandbox }) {
  const globalOptions = ["--sandbox", sandbox, "--cd", cwd];
  const options = ["--json", "--skip-git-repo-check"];
  if (model) options.push("--model", model);
  /* 提示词通过 stdin 传入（"-"），避免 Windows 命令行转义问题。
     --all 让 resume 不受当前目录过滤，切换目录后仍能续接同一会话。 */
  return [...globalOptions, ...(sessionId ? ["exec", "resume", "--all", ...options, sessionId, "-"] : ["exec", ...options, "-"])];
}

/* 使用与任务相同的 CLI/账号查询目录，避免把其他版本的本地缓存当作可用模型。 */
function listModels() {
  const info = resolveCodex();
  if (!info.found) return Promise.reject(new Error(info.error));
  return new Promise((resolve, reject) => {
    const spec = spawnSpecFor(info.path, ["app-server"]);
    const child = spawn(spec.file, spec.args, {
      cwd: PROJECT_ROOT, env: childEnv(), windowsHide: true,
      stdio: ["pipe", "pipe", "pipe"], ...spec.options
    });
    let buffer = "", finished = false, nextId = 2, pendingId = 0;
    const models = new Map(), cursors = new Set();
    const timer = setTimeout(() => finish(new Error("读取模型列表超时，请稍后刷新")), 20000);
    function finish(error) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      killTree(child);
      if (error) reject(error);
      else {
        const data = [...models.values()];
        if (!data.length) reject(new Error("当前 CLI 未返回可选模型，请检查登录状态或更新 CLI"));
        else resolve({ data, defaultModel: data.find(m => m.isDefault)?.id || data[0].id });
      }
    }
    function send(message) {
      if (!finished) child.stdin.write(JSON.stringify(message) + "\n");
    }
    function page(cursor) {
      pendingId = nextId++;
      send({ id: pendingId, method: "model/list", params: { limit: 100, includeHidden: false, ...(cursor ? { cursor } : {}) } });
    }
    child.stdin.on("error", () => {});
    child.stderr.on("data", () => {});
    child.on("error", error => finish(new Error("无法启动模型探测：" + error.message)));
    child.on("close", () => { if (!finished) finish(new Error("模型探测进程提前退出，请检查 CLI 和登录状态")); });
    const decoder = new StringDecoder("utf8");
    child.stdout.on("data", chunk => {
      buffer += decoder.write(chunk);
      if (buffer.length > 4 * 1024 * 1024) return finish(new Error("模型目录响应过大"));
      let index;
      while (!finished && (index = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, index); buffer = buffer.slice(index + 1);
        let message;
        try { message = JSON.parse(line); } catch { continue; }
        if (message.id !== 1 && message.id !== pendingId) continue;
        if (message.error) return finish(new Error(message.error.message || "Codex 无法读取模型目录"));
        if (message.id === 1) {
          send({ method: "initialized" }); page();
        } else {
          if (!Array.isArray(message.result?.data)) return finish(new Error("Codex 返回的模型目录格式无效"));
          for (const model of message.result.data) {
            const id = model.model || model.id;
            if (model.hidden || typeof id !== "string" || !/^[\w.\-:\/]{1,80}$/.test(id)) continue;
            models.set(id, { id, name: typeof model.displayName === "string" ? model.displayName : id, isDefault: !!model.isDefault });
          }
          const cursor = message.result.nextCursor;
          if (!cursor) return finish();
          if (cursors.has(cursor) || cursors.size >= 20) return finish(new Error("模型目录分页异常"));
          cursors.add(cursor); page(cursor);
        }
      }
    });
    send({ id: 1, method: "initialize", params: { clientInfo: { name: "eggist_model_picker", version: "1.0" } } });
  });
}

/* ---------- 启动一轮 ---------- */
function startTurn({ sessionId, cwd, model, sandbox }, { onEvent, onExit } = {}) {
  const info = resolveCodex();
  if (!info.found) throw new Error(info.error || "未找到 codex CLI");

  const settings = {
    sessionId: normalizeSessionId(sessionId),
    cwd: normalizeCwd(cwd),
    model: normalizeModel(model),
    sandbox: normalizeSandbox(sandbox)
  };
  const spec = spawnSpecFor(info.path, turnArgs(settings));
  const child = spawn(spec.file, spec.args, {
    cwd: settings.cwd,
    env: childEnv(),
    windowsHide: true,
    stdio: ["pipe", "pipe", "pipe"],
    ...spec.options
  });

  const decoder = new StringDecoder("utf8");
  let buffer = "";
  let stderr = "";
  let finished = false;
  let sawFailure = false;

  const emit = (event) => {
    if (finished) return;
    const notice = /Skill descriptions were shortened|Model metadata for .+ not found.*fallback metadata|reconnecting|falling back/i.test(event?.message || "");
    if (event && (event.type === "turn.failed" || (event.type === "error" && !notice))) sawFailure = true;
    try { onEvent?.(event); } catch (error) { /* 忽略下游写入失败 */ }
  };

  const readLine = (line) => {
    const text = line.trim();
    if (!text || text[0] !== "{") return;
    try { emit(JSON.parse(text)); } catch (error) { /* 非 JSON 行忽略 */ }
  };

  child.stdout.on("data", (chunk) => {
    buffer += decoder.write(chunk);
    let newline;
    while ((newline = buffer.indexOf("\n")) >= 0) {
      readLine(buffer.slice(0, newline));
      buffer = buffer.slice(newline + 1);
    }
  });

  child.stderr.on("data", (chunk) => {
    stderr += chunk.toString("utf8");
    if (stderr.length > STDERR_LIMIT) stderr = stderr.slice(-STDERR_LIMIT);
  });

  child.on("error", (error) => {
    emit({ type: "error", message: "启动 codex 失败：" + error.message });
  });

  child.on("close", (code, signal) => {
    if (finished) return;
    buffer += decoder.end();
    if (buffer.trim()) readLine(buffer);
    if (code !== 0 && !sawFailure) {
      const tail = stderr.split(/\r?\n/).filter(line => line.trim() && !line.includes(" INFO ")).slice(-6).join("\n");
      emit({ type: "error", message: tail || ("codex 退出码 " + code + (signal ? "（" + signal + "）" : "")) });
    }
    finished = true;
    try { onExit?.({ code, signal, stderr }); } catch (error) { /* 忽略 */ }
  });

  child.stdin.on("error", () => { /* 子进程提前退出时忽略 EPIPE */ });

  return { child, settings };
}

function writePrompt(child, prompt) {
  try {
    child.stdin.write(prompt);
    child.stdin.end();
  } catch (error) { /* 忽略 */ }
}

function killTree(child) {
  if (!child || child.killed || !child.pid) return;
  if (IS_WIN) {
    const result = spawnSync("taskkill.exe", ["/pid", String(child.pid), "/t", "/f"], { windowsHide: true, timeout: 5000 });
    if (result.status !== 0) { try { child.kill(); } catch {} }
    return;
  }
  try { child.kill("SIGTERM"); } catch (error) { /* 忽略 */ }
}

function defaults() {
  return {
    cwd: normalizeCwd(""),
    model: normalizeModel(""),
    sandbox: normalizeSandbox("")
  };
}

function authState() {
  const home = process.env.CODEX_HOME || path.join(os.homedir(), ".codex");
  let chatgpt = false;
  let storedKey = false;
  try {
    const auth = JSON.parse(fs.readFileSync(path.join(home, "auth.json"), "utf8"));
    storedKey = !!auth?.OPENAI_API_KEY;
    chatgpt = auth?.auth_mode === "chatgpt" || !!auth?.tokens?.access_token;
  } catch (error) { /* 未登录或文件不存在 */ }
  return { apiKey: !!process.env.OPENAI_API_KEY || storedKey, chatgpt };
}

module.exports = { resolveCodex, startTurn, writePrompt, killTree, defaults, authState, normalizeCwd, listModels };
