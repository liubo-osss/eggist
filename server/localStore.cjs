/* =========================================================
   Eggist · 本地文件存储
     GET /storage/state   读取项目/对话数据
     PUT /storage/state   写入项目/对话数据
     GET /storage/codex   读取 Codex 面板会话
     PUT /storage/codex   写入 Codex 面板会话
   文件位置：EGGIST_DATA_DIR 或 ~/.eggist/
   ========================================================= */
const fs = require("fs");
const os = require("os");
const path = require("path");

const STORES = new Set(["state", "codex", "chatgpt"]);
const MAX_BYTES = 256 * 1024 * 1024;

module.exports = function createLocalStore({ sendJson, readBody }) {
  const dir = process.env.EGGIST_DATA_DIR
    ? path.resolve(process.env.EGGIST_DATA_DIR)
    : path.join(os.homedir(), ".eggist");

  function fileFor(name) {
    return path.join(dir, name + ".json");
  }

  function read(name) {
    try {
      return JSON.parse(fs.readFileSync(fileFor(name), "utf8"));
    } catch (error) {
      if (name !== "state" && error.code !== "ENOENT") throw new Error((name === "chatgpt" ? "ChatGPT" : "Codex") + " 记录无法读取，已保留原文件");
      return null;
    }
  }

  function write(name, data) {
    fs.mkdirSync(dir, { recursive: true });
    const target = fileFor(name);
    if (name !== "state" && fs.existsSync(target)) {
      const old = read(name);
      const backup = path.join(dir, "codex.v1.backup.json");
      if (name === "codex" && data.schemaVersion === 2 && old?.schemaVersion !== 2 && !fs.existsSync(backup))
        fs.copyFileSync(target, backup, fs.constants.COPYFILE_EXCL);
    }
    const temp = target + ".tmp";
    fs.writeFileSync(temp, JSON.stringify(data), "utf8");
    fs.renameSync(temp, target);
  }

  async function handle(req, res, pathname) {
    const match = /^\/storage\/([a-z0-9_-]+)$/.exec(pathname);
    if (!match) return false;
    const name = match[1];
    if (!STORES.has(name)) {
      sendJson(res, 404, { code: 404, message: "未知存储：" + name });
      return true;
    }

    if (req.method === "GET") {
      try {
        const data = read(name);
        sendJson(res, 200, { ok: true, exists: data !== null, path: fileFor(name), data });
      } catch (error) {
        sendJson(res, 500, { ok: false, message: error.message });
      }
      return true;
    }

    if (req.method === "PUT") {
      const declared = Number(req.headers["content-length"] || 0);
      if (declared > MAX_BYTES) {
        sendJson(res, 413, { code: 413, message: "数据超过 256MiB，已拒绝写入" });
        return true;
      }
      let body;
      try {
        body = await readBody(req);
      } catch (error) {
        sendJson(res, 400, { code: 400, message: "JSON 解析失败" });
        return true;
      }
      const payload = body && typeof body === "object" && Object.hasOwn(body, "data") ? body.data : body;
      if (!payload || typeof payload !== "object") {
        sendJson(res, 400, { code: 400, message: "数据格式无效" });
        return true;
      }
      try {
        const text = JSON.stringify(payload);
        if (Buffer.byteLength(text, "utf8") > MAX_BYTES) {
          sendJson(res, 413, { code: 413, message: "数据超过 256MiB，已拒绝写入" });
          return true;
        }
        {const current=read("state");if(current?.storageEpoch&&payload.storageEpoch!==current.storageEpoch){sendJson(res,409,{message:"存档已被导入或清空，请刷新页面后继续"});return true;}}
        write(name, payload);
      } catch (error) {
        sendJson(res, 500, { code: 500, message: "写入失败：" + error.message });
        return true;
      }
      sendJson(res, 200, { ok: true, savedAt: new Date().toISOString(), path: fileFor(name) });
      return true;
    }

    sendJson(res, 405, { code: 405, message: "Method Not Allowed" });
    return true;
  }

  return { handle, dir };
};
