const { spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { randomBytes } = require("node:crypto");

let running;
let starting;
const bridgeToken = randomBytes(32).toString("hex");

/** Start the complete native Web profile once and retain its authenticated local URL. */
function ensureHost() {
  if (running?.child.exitCode === null && !running.child.killed) return Promise.resolve(running);
  if (starting) return starting;
  starting = start().finally(() => { starting = null; });
  return starting;
}

async function start() {
  const home = path.resolve(process.env.EGGIST_HARNESS_HOME || path.join(__dirname, ".data"));
  fs.mkdirSync(home, { recursive: true });
  await require("./profile.cjs").prepareProfile(home);
  const overlay = [];
  if (process.env.SERPAPI_KEY) overlay.push({ insert: [{ id: "eggist-serpapi",
    name: pathToFileURL(path.join(__dirname, "native-client/search-provider.mjs")).href }] });
  const plugin = path.join(__dirname, "integration/host-plugin.mjs");
  if (fs.existsSync(plugin)) overlay.push({ insert: [{ id: "eggist-integration", name: pathToFileURL(plugin).href }] });
  overlay.push({ insert: [{ id: "eggist-native-client", name: pathToFileURL(path.join(__dirname, "native-client/host.mjs")).href }] });
  const overlayPath = path.join(home, "eggist-overlay.json");
  fs.writeFileSync(overlayPath, JSON.stringify(overlay, null, 2));
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(__dirname, "node_modules/@deepseek-ai/dsh/lib/bin.js"),
      "--profile", "web", "--patch", overlayPath, "--no-open", "--host", "127.0.0.1", "--port", "0"], {
      cwd: __dirname, windowsHide: true, stdio: ["pipe", "pipe", "pipe"],
      env: { ...process.env, DSH_HOME: home, EGGIST_HARNESS_HOME: home, EGGIST_BRIDGE_TOKEN: bridgeToken }
    });
    let output = "", errors = "", settled = false;
    const timer = setTimeout(() => { child.kill(); reject(new Error("Harness 完整服务启动超时")); }, 60000);
    child.stdout.on("data", chunk => {
      output = (output + chunk.toString()).slice(-16000);
      const match = output.match(/http:\/\/127\.0\.0\.1:\d+\/[^\s\u001b]*/);
      if (!match || settled) return;
      const launchUrl = match[0];
      const origin = new URL(launchUrl).origin;
      settled = true;
      clearTimeout(timer);
      running = { child, origin, launchUrl, home, bridgeToken };
      resolve(running);
    });
    child.stderr.on("data", chunk => {
      const value = chunk.toString();
      errors = (errors + value).slice(-10000);
      if (process.env.EGGIST_HARNESS_DEBUG === "1" && value.includes("Eggist bridge request failed")) {
        console.error(value.replace(/https?:\/\/[^\s]+/g, "[endpoint]"));
      }
    });
    child.on("error", error => { clearTimeout(timer); if (!settled) reject(error); });
    child.on("close", code => {
      clearTimeout(timer);
      if (running?.child === child) running = null;
      if (settled && code && errors) {
        let diagnostic = errors;
        for (const [name, value] of Object.entries(process.env)) {
          if (/KEY|TOKEN|SECRET/i.test(name) && value) diagnostic = diagnostic.replaceAll(value, "[redacted]");
        }
        console.error("[EggHarness] Host exited:", code, diagnostic.slice(-4000));
      }
      if (!settled) {
        const key = process.env.DEEPSEEK_API_KEY;
        reject(new Error("Harness 完整服务启动失败（" + code + "）：" + errors.replaceAll(key || "\0", "[redacted]").slice(-6500)));
      }
    });
  });
}

/** Stop the owned child, allowing profile persistence to flush before forceful termination. */
async function stopHost() {
  if (starting) await starting.catch(() => {});
  const host = running;
  if (!host) return;
  running = null;
  await new Promise(resolve => {
    const force = setTimeout(() => host.child.kill(), 5000);
    host.child.once("close", () => { clearTimeout(force); resolve(); });
    host.child.stdin.end("eggist-shutdown\n");
  });
}

module.exports = { ensureHost, stopHost };
