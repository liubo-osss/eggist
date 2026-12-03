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
  if (out.status !== 0) return null;
  const frontend = path.join(PROJECT_ROOT, "codex.js");
  const first = String(out.stdout || "").split(/\r?\n/).map(line => line.trim()).filter(Boolean)
    .find(candidate => path.resolve(candidate) !== frontend);
  if (!first) return null;
  // npm 全局安装会生成 codex.cmd；优先使用同一包内的 JS 入口，避免 cmd 转义问题。
  const shim = path.join(path.dirname(first), "node_modules", "@openai", "codex", "bin", "codex.js");
  return isFile(shim) ? shim : first;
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

  let found = "";
  if (process.env.CODEX_BIN) {
    const configured = path.resolve(process.env.CODEX_BIN);
    if (isFile(configured)) found = configured;
  }
  if (!found) found = fromPath() || "";
  if (!found) found = npmGlobalShim() || "";

  const info = { found: !!found, path: found || "", version: "", error: "" };
  if (found) {
    const out = runSync(found, ["--version"], 12000);
    const text = String((out.stdout || "") + (out.stderr || "")).trim();
    const match = text.match(/\b(\d+\.\d+\.\d+(?:[-+][\w.]+)?)\b/);
    /* 必须是 codex 自己的版本输出，避免误判成同名脚本或 node 版本。 */
    if (match && /\bcodex\b/i.test(text)) {
      info.version = match[1];
    } else {
      info.found = false;
      info.error = "找到的文件不是 codex CLI：" + found;
    }
  } else {
    info.error = "未找到 codex CLI，请先安装或在 server/.env 设置 CODEX_BIN";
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
  const options = ["--json", "--skip-git-repo-check", "--sandbox", sandbox, "--cd", cwd];
  if (model) options.push("--model", model);
  /* 提示词通过 stdin 传入（"-"），避免 Windows 命令行转义问题。
     --all 让 resume 不受当前目录过滤，切换目录后仍能续接同一会话。 */
  return sessionId ? ["exec", "resume", "--all", ...options, sessionId, "-"] : ["exec", ...options, "-"];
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
    if (event && (event.type === "error" || event.type === "turn.failed")) sawFailure = true;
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
    spawnSync("taskkill.exe", ["/pid", String(child.pid), "/t", "/f"], { windowsHide: true });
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

module.exports = { resolveCodex, startTurn, writePrompt, killTree, defaults, authState, normalizeCwd };
