/* =========================================================
   Eggist · 本地 DeepSeek 代理（零依赖）
   职责：
     1. API Key 仅存在服务端（.env），前端永远拿不到
     2. 解决浏览器直连 DeepSeek 的 CORS 问题
     3. 提供 /chat、/chat/stream、/chat/json、/health
   启动：node proxy.js   （默认监听 3001）
   ========================================================= */
const http = require("http");
const https = require("https");
const fs = require("fs");
const path = require("path");

/* ---------- 读取 .env ---------- */
function loadEnv() {
  const envPath = path.join(__dirname, ".env");
  if (!fs.existsSync(envPath)) return;
  const raw = fs.readFileSync(envPath, "utf8");
  raw.split(/\r?\n/).forEach((line) => {
    line = line.trim();
    if (!line || line.startsWith("#")) return;
    const eq = line.indexOf("=");
    if (eq < 0) return;
    const k = line.slice(0, eq).trim();
    const v = line.slice(eq + 1).trim().replace(/^["']|["']$/g, "");
    if (k && !(k in process.env)) process.env[k] = v;
  });
}
loadEnv();

const PORT = parseInt(process.env.PORT || "3001", 10);
const API_KEY = process.env.DEEPSEEK_API_KEY || "";
const BASE_URL = process.env.DEEPSEEK_BASE_URL || "https://api.deepseek.com/v1";
const DEFAULT_MODEL = process.env.DEEPSEEK_MODEL || "deepseek-chat";
const SERPAPI_KEY = process.env.SERPAPI_KEY || "";

/* ---------- 工具 ---------- */
function corsHeaders(origin) {
  return {
    "Access-Control-Allow-Origin": origin && origin !== "null" ? origin : "*",
    "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "86400"
  };
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    ...corsHeaders(res._reqOrigin)
  });
  res.end(body);
}

/* ---------- 静态文件服务（托管前端，便于公网同源访问） ---------- */
const STATIC_ROOT = path.join(__dirname, "..");
const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".map": "application/json"
};

function serveStatic(res, pathname) {
  let rel = pathname === "/" ? "/index.html" : pathname;
  /* 防止路径穿越 */
  rel = rel.replace(/\0/g, "").replace(/\.\./g, "");
  const filePath = path.join(STATIC_ROOT, rel);
  fs.readFile(filePath, (err, data) => {
    if (err) {
      sendJson(res, 404, { code: 404, message: "Not Found" });
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    const noCache = [".html", ".js", ".css"].includes(ext);
    res.writeHead(200, {
      "Content-Type": MIME[ext] || "application/octet-stream",
      "Cache-Control": noCache ? "no-cache, no-store, must-revalidate" : "public, max-age=3600"
    });
    res.end(data);
  });
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      try {
        const text = Buffer.concat(chunks).toString("utf8");
        resolve(text ? JSON.parse(text) : {});
      } catch (e) {
        reject(new Error("JSON 解析失败"));
      }
    });
    req.on("error", reject);
  });
}

/* ---------- 转发到 DeepSeek ---------- */
function callDeepSeek(payload, stream, onChunk) {
  return new Promise((resolve, reject) => {
    const url = new URL(BASE_URL + "/chat/completions");
    const data = JSON.stringify(payload);
    const req = https.request(
      {
        hostname: url.hostname,
        port: url.port || 443,
        path: url.pathname,
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": "Bearer " + API_KEY,
          "Content-Length": Buffer.byteLength(data)
        },
        timeout: 120000
      },
      (resp) => {
        if (resp.statusCode !== 200) {
          let errBody = "";
          resp.on("data", (c) => (errBody += c));
          resp.on("end", () => {
            const err = new Error("DeepSeek " + resp.statusCode);
            err.status = resp.statusCode;
            err.body = errBody;
            reject(err);
          });
          return;
        }
        if (!stream) {
          const chunks = [];
          resp.on("data", (c) => chunks.push(c));
          resp.on("end", () => {
            try {
              resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
            } catch (e) {
              reject(e);
            }
          });
        } else {
          let buf = "";
          resp.on("data", (chunk) => {
            buf += chunk.toString("utf8");
            let nl;
            while ((nl = buf.indexOf("\n")) >= 0) {
              const line = buf.slice(0, nl).trim();
              buf = buf.slice(nl + 1);
              if (!line.startsWith("data:")) continue;
              const payload = line.slice(5).trim();
              if (payload === "[DONE]") {
                onChunk && onChunk(null);
                return;
              }
              try {
                const obj = JSON.parse(payload);
                const delta = obj.choices && obj.choices[0] && obj.choices[0].delta;
                if (delta && delta.content) onChunk && onChunk(delta.content);
              } catch (e) { /* 忽略不完整片段 */ }
            }
          });
          resp.on("end", () => resolve(null));
        }
      }
    );
    req.on("error", reject);
    req.on("timeout", () => { req.destroy(new Error("上游超时")); });
    req.write(data);
    req.end();
  });
}

/* ---------- 转发到 SerpAPI（Google 搜索） ---------- */
function callSerpAPI(query, num) {
  return new Promise((resolve, reject) => {
    const params = new URLSearchParams({
      engine: "google",
      q: query,
      api_key: SERPAPI_KEY,
      num: String(num || 6),
      hl: "zh-cn",
      gl: "cn"
    });
    const url = new URL("https://serpapi.com/search.json?" + params.toString());
    const req = https.request(
      {
        hostname: url.hostname,
        port: url.port || 443,
        path: url.pathname + url.search,
        method: "GET",
        headers: { "Accept": "application/json" },
        timeout: 20000
      },
      (resp) => {
        if (resp.statusCode !== 200) {
          let errBody = "";
          resp.on("data", (c) => (errBody += c));
          resp.on("end", () => {
            const err = new Error("SerpAPI " + resp.statusCode);
            err.status = resp.statusCode;
            err.body = errBody;
            reject(err);
          });
          return;
        }
        const chunks = [];
        resp.on("data", (c) => chunks.push(c));
        resp.on("end", () => {
          try {
            resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
          } catch (e) { reject(e); }
        });
      }
    );
    req.on("error", reject);
    req.on("timeout", () => { req.destroy(new Error("搜索超时")); });
    req.end();
  });
}

/* ---------- 请求处理 ---------- */
const server = http.createServer(async (req, res) => {
  res._reqOrigin = req.headers.origin;

  if (req.method === "OPTIONS") {
    res.writeHead(204, corsHeaders(req.headers.origin));
    res.end();
    return;
  }

  const url = new URL(req.url, "http://localhost");
  const pathname = url.pathname;

  if (req.method === "GET" && pathname === "/health") {
    sendJson(res, 200, {
      ok: !!API_KEY,
      model: DEFAULT_MODEL,
      base: BASE_URL,
      keyMasked: API_KEY ? API_KEY.slice(0, 4) + "…" + API_KEY.slice(-4) : null,
      search: !!SERPAPI_KEY,
      searchKeyMasked: SERPAPI_KEY ? SERPAPI_KEY.slice(0, 4) + "…" + SERPAPI_KEY.slice(-4) : null
    });
    return;
  }

  if (req.method === "POST" && pathname === "/search") {
    if (!SERPAPI_KEY) {
      sendJson(res, 503, { code: 503, message: "代理未配置 SERPAPI_KEY，无法进行真实搜索" });
      return;
    }
    let body;
    try { body = await readBody(req); }
    catch (e) { sendJson(res, 400, { code: 400, message: e.message }); return; }
    const query = (body.query || "").trim();
    if (!query) { sendJson(res, 400, { code: 400, message: "缺少 query 参数" }); return; }
    try {
      const data = await callSerpAPI(query, body.num || 6);
      const results = (data.organic_results || []).map((r) => ({
        id: "w_" + (r.position || Math.random().toString(36).slice(2, 6)),
        title: r.title || "",
        link: r.link || "",
        domain: r.source || (r.link ? new URL(r.link).hostname : ""),
        snippet: r.snippet || "",
        favicon: r.favicon || ""
      }));
      sendJson(res, 200, {
        code: 0,
        query,
        total: data.search_information && data.search_information.total_results ? data.search_information.total_results : results.length,
        data: results
      });
    } catch (e) {
      const status = e.status || 502;
      let message = e.message;
      if (status === 401) message = "SerpAPI Key 无效";
      else if (status === 429) message = "搜索请求过于频繁，请稍后再试";
      sendJson(res, status, { code: status, message });
    }
    return;
  }

  if (req.method !== "POST" || !["/chat", "/chat/stream", "/chat/json"].includes(pathname)) {
    /* GET 请求走静态文件服务，便于公网同源访问前端 */
    if (req.method === "GET") {
      serveStatic(res, pathname);
      return;
    }
    sendJson(res, 404, { code: 404, message: "Not Found" });
    return;
  }

  if (!API_KEY) {
    sendJson(res, 500, { code: 500, message: "代理未配置 DEEPSEEK_API_KEY" });
    return;
  }

  let body;
  try {
    body = await readBody(req);
  } catch (e) {
    sendJson(res, 400, { code: 400, message: e.message });
    return;
  }

  const model = body.model || DEFAULT_MODEL;
  const messages = body.messages || [];
  const stream = pathname === "/chat/stream";
  const jsonMode = pathname === "/chat/json";

  const payload = {
    model,
    messages,
    temperature: typeof body.temperature === "number" ? body.temperature : 0.6,
    max_tokens: typeof body.max_tokens === "number" ? body.max_tokens : 4096,
    stream
  };
  if (jsonMode) payload.response_format = { type: "json_object" };

  try {
    if (stream) {
      res.writeHead(200, {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
        ...corsHeaders(req.headers.origin)
      });
      res.write("event: start\ndata: {}\n\n");
      await callDeepSeek(payload, true, (chunk) => {
        if (chunk === null) {
          res.write("event: done\ndata: {}\n\n");
        } else {
          res.write("data: " + JSON.stringify({ delta: chunk }) + "\n\n");
        }
      });
      res.end();
    } else {
      const result = await callDeepSeek(payload, false);
      const choice = result.choices && result.choices[0];
      const content = choice ? choice.message.content : "";
      sendJson(res, 200, {
        text: content,
        model: result.model || model,
        usage: result.usage || {}
      });
    }
  } catch (e) {
    const status = e.status || 502;
    let message = e.message;
    if (status === 401 || status === 403) message = "API Key 无效或无权限";
    else if (status === 429) message = "请求过于频繁，请稍后再试";
    else if (status === 400) message = "请求参数错误：" + (e.body || "").slice(0, 200);
    sendJson(res, status, { code: status, message });
  }
});

server.listen(PORT, () => {
  console.log("[Eggist Proxy] listening on http://localhost:" + PORT);
  console.log("[Eggist Proxy] model:", DEFAULT_MODEL);
  console.log("[Eggist Proxy] key:", API_KEY ? API_KEY.slice(0, 4) + "…" + API_KEY.slice(-4) : "MISSING");
});
