const fs = require("node:fs");
const path = require("node:path");
const YAML = require("yaml");
const { pathToFileURL } = require("node:url");

/** Seed ENV defaults in the native editable layer; later UI edits remain authoritative. */
async function prepareProfile(home) {
  const boot = await import(pathToFileURL(require.resolve("@deepseek-ai/dsh-app-boot")).href);
  const profile = boot.loadProfile("dsh", "web", path.join(__dirname, "node_modules/@deepseek-ai/dsh/package.json"), home);
  const file = path.join(profile.dir, "cordis.patch.yml");
  const marker = path.join(home, "eggist-env-defaults.json");
  const defaults = {
    version: 2,
    model: process.env.DEEPSEEK_MODEL || "deepseek-flash",
    baseURL: process.env.DEEPSEEK_BASE_URL || "https://api.deepseek.com/v1",
    modelConfigured: !!process.env.DEEPSEEK_API_KEY,
    serpapiConfigured: !!process.env.SERPAPI_KEY,
    webKeyEnv: process.env.DEEPSEEK_WEB_API_KEY ? "DEEPSEEK_WEB_API_KEY" : "DEEPSEEK_API_KEY",
    webBaseURL: process.env.DEEPSEEK_WEB_BASE_URL || "https://api.deepseek.com/v1/tools"
  };
  let previous;
  try { previous = JSON.parse(fs.readFileSync(marker, "utf8")); } catch (error) { if (error.code !== "ENOENT") throw error; }
  if (JSON.stringify(previous) === JSON.stringify(defaults)) return;
  const document = YAML.parseDocument(fs.readFileSync(file, "utf8"), {
    customTags: [{ tag: "tag:yaml.org,2002:js", resolve: value => value }]
  });
  if (document.errors.length || !YAML.isSeq(document.contents)) throw new Error("原生配置文件须为有效的 YAML 列表");
  function configure(id, update) {
    let row = document.contents.items.findLast(item => YAML.isMap(item) && item.get("id") === id && !item.has("insert"));
    const existed = !!row;
    if (!row) { row = document.createNode({ id, config: {} }); document.add(row); }
    update(row, existed);
  }
  const modelChanged = !previous || previous.model !== defaults.model || previous.baseURL !== defaults.baseURL ||
    previous.modelConfigured !== defaults.modelConfigured;
  const searchChanged = !previous || previous.version !== defaults.version || previous.webKeyEnv !== defaults.webKeyEnv ||
    previous.webBaseURL !== defaults.webBaseURL || previous.serpapiConfigured !== defaults.serpapiConfigured;
  if (defaults.modelConfigured && modelChanged) {
    configure("llm-pi-ai", row => row.setIn(["config", "providers", "eggist-env"], document.createNode({
      api: "openai-completions", apiKeyEnv: "DEEPSEEK_API_KEY", baseURL: defaults.baseURL,
      models: [{ id: defaults.model, name: defaults.model, contextWindow: 65536, maxTokens: 8192 }]
    })));
    configure("agent-default-model", (row, existed) => {
      if (!existed || previous) row.set("config", document.createNode({ provider: "eggist-env", model: defaults.model }));
    });
  }
  if (searchChanged && (process.env.DEEPSEEK_WEB_API_KEY || process.env.DEEPSEEK_WEB_BASE_URL ||
      previous?.webKeyEnv === "DEEPSEEK_WEB_API_KEY" || previous?.webBaseURL && previous.webBaseURL !== defaults.webBaseURL)) {
    configure("web-deepseek-api", row => {
      row.setIn(["config", "apiKeyEnv"], defaults.webKeyEnv);
      row.setIn(["config", "baseURL"], defaults.webBaseURL);
    });
  }
  if (searchChanged) {
    configure("web", (row, existed) => {
      if (!existed || previous || defaults.serpapiConfigured || process.env.DEEPSEEK_WEB_API_KEY || process.env.DEEPSEEK_WEB_BASE_URL) {
        row.setIn(["config", "searchProvider"], defaults.serpapiConfigured ? "eggist-serpapi" : "deepseek-search-api");
      }
    });
  }
  const temporary = file + ".eggist-tmp";
  fs.writeFileSync(temporary, String(document));
  fs.renameSync(temporary, file);
  fs.writeFileSync(marker, JSON.stringify(defaults, null, 2));
}

module.exports = { prepareProfile };
