const http = require("node:http");
const net = require("node:net");
const fs = require("node:fs");
const path = require("node:path");
const { ensureHost } = require("./host.cjs");

function localOrigin(req) {
  const origin = new URL("http://" + req.headers.host);
  if (!["localhost", "127.0.0.1", "[::1]"].includes(origin.hostname)) throw new Error("原生工作台仅接受本机访问");
  if (req.headers.origin && new URL(req.headers.origin).origin !== origin.origin) throw new Error("请求来源与工作台不一致");
  return origin.origin;
}

/** Mount the complete native application under the Eggist origin. */
async function handle(req, res, pathname) {
  if (!pathname.startsWith("/harness") && !pathname.startsWith("/egg-harness/")) return false;
  try {
    const origin = localOrigin(req);
    const host = await ensureHost();
    if (pathname === "/egg-harness/backup" && req.method === "POST") {
      let text = "";
      for await (const chunk of req) {
        text += chunk;
        if (Buffer.byteLength(text) > 8 * 1024 * 1024) throw new Error("旧数据备份超过大小限制");
      }
      JSON.parse(text);
      const destination = path.join(host.home, "eggist-browser-backup.json");
      try { fs.writeFileSync(destination, text, { flag: "wx" }); } catch (error) { if (error.code !== "EEXIST") throw error; }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end('{"saved":true}');
    } else if (pathname === "/egg-harness/host") {
      const launch = new URL(host.launchUrl);
      res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
      res.end(JSON.stringify({ launchUrl: origin + "/harness/" + launch.search + launch.hash }));
    } else if (pathname.startsWith("/egg-harness/bridge/")) {
      const suffix = req.url.slice("/egg-harness/bridge".length);
      const headers = { authorization: "Bearer " + host.bridgeToken, "content-type": "application/json" };
      relay(req, res, host.origin + "/eggist-bridge" + suffix, headers);
    } else if (pathname === "/harness") {
      res.writeHead(302, { Location: "/harness/" });
      res.end();
    } else {
      relay(req, res, host.origin + req.url.slice("/harness".length), { ...req.headers });
    }
  } catch (error) {
    if (!res.headersSent) res.writeHead(503, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ message: error.message }));
  }
  return true;
}

function relay(req, res, url, headers) {
  const upstream = http.request(url, { method: req.method, headers, agent: false }, response => {
    const output = { ...response.headers };
    if (output["set-cookie"]) output["set-cookie"] = output["set-cookie"].map(cookie => cookie.replace(/Path=\//i, "Path=/harness/"));
    if (output.location?.startsWith("/") && !output.location.startsWith("/harness/")) output.location = "/harness" + output.location;
    res.writeHead(response.statusCode, output);
    response.pipe(res);
  });
  upstream.on("error", error => {
    console.error("[EggHarness] proxy connection:", new URL(req.url, "http://localhost").pathname, error.code);
    if (!res.headersSent) res.writeHead(502);
    res.end("原生服务连接中断");
  });
  res.on("close", () => { if (!res.writableEnded) upstream.destroy(); });
  req.pipe(upstream);
}

/** Forward native authenticated WebSocket frames without translating their event protocol. */
async function upgrade(req, socket, head) {
  if (!req.url.startsWith("/harness/")) { socket.destroy(); return; }
  try {
    localOrigin(req);
    const host = await ensureHost();
    const target = new URL(host.origin);
    const upstream = net.connect(Number(target.port), target.hostname);
    upstream.on("error", () => socket.destroy());
    socket.on("error", () => upstream.destroy());
    upstream.on("connect", () => {
      upstream.write(req.method + " " + req.url.slice("/harness".length) + " HTTP/1.1\r\n" +
        Object.entries(req.headers).map(([key, value]) => key + ": " + value).join("\r\n") + "\r\n\r\n");
      if (head.length) upstream.write(head);
      socket.pipe(upstream).pipe(socket);
    });
    socket.on("close", () => upstream.destroy());
  } catch { socket.destroy(); }
}
module.exports = { handle, upgrade };
