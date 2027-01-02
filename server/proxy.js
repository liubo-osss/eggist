/* Eggist 本机服务，托管应用、Codex 工作区和模型连接检测。 */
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

const PORT = parseInt(process.env.PORT || "41783", 10);
const desktopService = !!(process.send && process.env.EGGIST_CONTROL_PIPE);
const instanceId = desktopService ? require('node:crypto').randomUUID() : null;
const revision = desktopService ? require('./desktop-control.cjs').serviceRevision() : null;
const HOST = process.env.EGGIST_HOST || "127.0.0.1";
let API_KEY = process.env.DEEPSEEK_API_KEY || "";
let BASE_URL = process.env.DEEPSEEK_BASE_URL || "https://api.deepseek.com/v1";
const DEFAULT_MODEL = process.env.DEEPSEEK_MODEL ||
  (/^https:\/\/api\.deepseek\.com(?:[/:]|$)/i.test(BASE_URL) ? "deepseek-flash" : "deepseek-chat");
let preferredModel = DEFAULT_MODEL;
require('./desktop-control.cjs').startControl({pipe:process.env.EGGIST_CONTROL_PIPE,token:process.env.EGGIST_CONTROL_TOKEN,apply:key=>{API_KEY=key;BASE_URL='https://api.deepseek.com/v1';preferredModel='deepseek-flash';}});
delete process.env.EGGIST_CONTROL_PIPE;delete process.env.EGGIST_CONTROL_TOKEN;
// Only the parent that created this service can use its private IPC channel.
if (process.send) process.on('message',message=>{
  if(message?.type!=='eggist-configure' || typeof message.id!=='string' || typeof message.key!=='string' || !message.key || /[\r\n]/.test(message.key))return;
  API_KEY=message.key;BASE_URL='https://api.deepseek.com/v1';preferredModel='deepseek-flash';
  process.send?.({type:'eggist-configured',id:message.id});
});

/* ---------- 工具 ---------- */
function corsHeaders(origin) {
  return {
    "Access-Control-Allow-Origin": origin && origin !== "null" ? origin : "*",
    "Access-Control-Allow-Methods": "GET,POST,PUT,OPTIONS",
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
const PUBLIC_FILES = new Map([
  ["/index.html", "text/html; charset=utf-8"],
  ["/styles.css", "text/css; charset=utf-8"],
  ["/settings.css", "text/css; charset=utf-8"],
  ["/settings.js", "application/javascript; charset=utf-8"],
  ["/first-run.js", "application/javascript; charset=utf-8"],
  ["/first-run.css", "text/css; charset=utf-8"],
  ["/work-projects.css", "text/css; charset=utf-8"],
  ["/work-projects.js", "application/javascript; charset=utf-8"],
  ...["/content-ui.js", "/app.js"].map(file => [file, "application/javascript; charset=utf-8"])
]);
for (const name of ["eggist-logo.png", "eggist-logo@1.5x.png", "eggist-logo@2x.png", "eggist-logo@3x.png", "eggist-logo@4x.png"]) {
  PUBLIC_FILES.set("/assets/brand/" + name, "image/png");
}
for (const name of ['openai.svg', 'deepseek.svg']) PUBLIC_FILES.set('/assets/models/' + name, 'image/svg+xml');
PUBLIC_FILES.set("/assets/vendor/marked.min.js", "application/javascript; charset=utf-8");
for(const name of ['assets/vendor/fflate-0.8.3.js','project-zip.js','personal-storage.js'])
  PUBLIC_FILES.set('/'+name, 'application/javascript; charset=utf-8');
PUBLIC_FILES.set('/personal-storage.css','text/css; charset=utf-8');
PUBLIC_FILES.set("/agent-desk.js", "application/javascript; charset=utf-8");
PUBLIC_FILES.set("/agent-plan.js", "application/javascript; charset=utf-8");
PUBLIC_FILES.set("/agent-plan.css", "text/css; charset=utf-8");
PUBLIC_FILES.set("/workspace-desktop.js", "application/javascript; charset=utf-8");
PUBLIC_FILES.set("/workspace-desktop.css", "text/css; charset=utf-8");
PUBLIC_FILES.set("/agent-desk.css", "text/css; charset=utf-8");
PUBLIC_FILES.set("/bot-profile.js", "application/javascript; charset=utf-8");
PUBLIC_FILES.set("/bot-profile.css", "text/css; charset=utf-8");
PUBLIC_FILES.set("/bot-room.js", "application/javascript; charset=utf-8");
PUBLIC_FILES.set("/bot-team.js", "application/javascript; charset=utf-8");
PUBLIC_FILES.set("/bot-team.css", "text/css; charset=utf-8");
PUBLIC_FILES.set("/bot-voice.js", "application/javascript; charset=utf-8");
PUBLIC_FILES.set("/bot-voice-worklet.js", "application/javascript; charset=utf-8");
PUBLIC_FILES.set("/bot-room.css", "text/css; charset=utf-8");
for(const bird of require('../assets/birds/catalog.js').birds)PUBLIC_FILES.set(bird.src.slice(1),'image/svg+xml');
function serveStatic(res, pathname) {
  const file = pathname === "/" ? "/index.html" : pathname;
  if (!PUBLIC_FILES.has(file)) {
    sendJson(res, 404, { code: 404, message: "Not Found" });
    return;
  }
  fs.readFile(path.join(STATIC_ROOT, file.slice(1)), (err, data) => {
    if (err) {
      sendJson(res, 404, { code: 404, message: "Not Found" });
      return;
    }
    res.writeHead(200, {
      "Content-Type": PUBLIC_FILES.get(file),
      "Cache-Control": "no-cache, no-store, must-revalidate"
    });
    res.end(data);
  });
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];let size=0;
    req.on("data", (c) => {size+=c.length;if(size>256*1024*1024){reject(Error("请求超过 256 MiB"));req.destroy();return;}chunks.push(c);});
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

/* 仅在设置里检测已配置的模型服务。 */
function listModels() {
  return new Promise((resolve, reject) => {
    const url = new URL(BASE_URL.replace(/\/+$/, "") + "/models");
    const transport = url.protocol === "http:" ? http : https;
    const request = transport.get(url, {headers:{Authorization:"Bearer " + API_KEY}, timeout:4500}, response => {
      const chunks = [];
      response.on("error", reject);
      response.on("aborted", () => reject(new Error("上游连接中断")));
      response.on("data", chunk => chunks.push(chunk));
      response.on("end", () => {
        if (response.statusCode !== 200) return reject(new Error("模型检测失败"));
        try { resolve(JSON.parse(Buffer.concat(chunks).toString("utf8"))); }
        catch (error) { reject(error); }
      });
    });
    request.on("error", reject);
    request.on("timeout", () => request.destroy(new Error("上游请求超时")));
  });
}

/* ---------- Codex 接入路由 ---------- */
const {isLocalRequest} = require("./codexHarness/index.cjs");
const workProjects = require("./work-projects.cjs")({sendJson,readBody});
const personalStorage = new (require('./personal-storage.cjs').Storage)(workProjects.manager);
const botSessions = require("./bot-sessions.cjs")({sendJson,readBody,desk:workProjects.desk});
const settings = require("./settings.cjs")({sendJson,readBody,busy:()=>personalStorage.busy||botSessions.isBusy?.()||!!workProjects.manager.pending||workProjects.manager.isHandingOff()});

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
  if(pathname.startsWith('/storage/'))return personalStorage.handle(req,res,pathname,{readBody,sendJson});
  if(pathname==='/a2a-local/open'||pathname==='/a2a-local/revoke'){
    if(req.method!=='POST'||!isLocalRequest(req)||!req.headers.origin||req.headers['content-type']!=='application/json')
      return sendJson(res,403,{message:'只允许从本机 Eggist 打开交接'});
    try{
      const body=await readBody(req)
      if(body.bot)return sendJson(res,410,{message:'请使用 Codex Work'});
      const local=await require('./a2a/bridge.cjs')()
      if(pathname==='/a2a-local/revoke'){
        const reply=await fetch(local+'/revoke',{method:'POST',headers:{'Content-Type':'application/json',Origin:local},body:'{}',redirect:'error',signal:AbortSignal.timeout(5000)})
        if(!reply.ok||(await reply.json()).online!==false)throw Error('撤销失败')
        return sendJson(res,200,{offline:true})
      }
      return sendJson(res,200,{url:local})
    }
    catch{return sendJson(res,503,{message:'请检查本机交接服务和 41790 端口'});}
  }
  if(pathname.startsWith("/media/")){
    if(!isLocalRequest(req)&&!(req.headers.origin==="null"&&["127.0.0.1","::1","::ffff:127.0.0.1"].includes(req.socket.remoteAddress)&&/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(req.headers.host||""))){sendJson(res,403,{message:"请从本机访问图片"});return;}
    try{
      const media=new (require("./content-media.cjs").MediaStore)();
      if(pathname==="/media/upload"&&req.method==="POST"){const body=await readBody(req);sendJson(res,200,media.put(body.data,body.name,String(body.owner||"local")));return;}
      const id=pathname.slice(7),record=/^[a-f0-9]{64}$/.test(id)?media.read()[id]:null;
      if(!record||record.token!==url.searchParams.get("token")){sendJson(res,404,{message:"图片不存在或访问凭据无效"});return;}
      res.writeHead(200,{"Content-Type":record.mime,"X-Content-Type-Options":"nosniff","Cache-Control":"private, max-age=86400",...corsHeaders(req.headers.origin)});
      fs.createReadStream(path.join(media.dir,id)).pipe(res);return;
    }catch(e){sendJson(res,400,{message:e.message});return;}
  }
  if(pathname.startsWith("/settings/")){await settings.handle(req,res,pathname);return;}
  if(pathname.startsWith("/bots/")) {await botSessions.handle(req,res,pathname);return;}
  if(pathname==="/work-projects"||pathname.startsWith("/work-projects/")) {await workProjects.handle(req,res,pathname);return;}

  if (req.method === "GET" && pathname === "/health") {
    if(instanceId){
      res.setHeader("X-Eggist-Instance",instanceId);
      res.setHeader("X-Eggist-Revision",revision);
    }
    sendJson(res, 200, {
      ok: !!API_KEY,
      model: preferredModel
    });
    return;
  }

  if (req.method === "GET" && pathname === "/models") {
    if (!API_KEY) {
      sendJson(res, 503, { message: "代理未配置模型" });
      return;
    }
    try {
      const models = await listModels();
      if (!Array.isArray(models.data)) throw new Error("上游模型列表无效");
      const data = models.data.filter(m => typeof m?.id === "string" && m.id &&
        (!m.input_modalities || m.input_modalities.includes("text")) &&
        (!m.output_modalities || m.output_modalities.includes("text")))
        .map(m => ({ id: m.id, name: m.name || m.id,...(Array.isArray(m.input_modalities)&&{inputModalities:m.input_modalities}) }));
      preferredModel = data.find(m => m.id === DEFAULT_MODEL)?.id || data[0]?.id || DEFAULT_MODEL;
      sendJson(res, 200, { model: preferredModel, data });
    } catch (error) {
      sendJson(res, 502, { message: "无法检测上游模型" });
    }
    return;
  }

  if (req.method === "GET") return serveStatic(res, pathname);
  sendJson(res, 404, { code: 404, message: "Not Found" });
});

// Let the OS choose a free port atomically if the desktop's preferred one
// is occupied. Never notify the parent until this server actually owns it.
let fallback=false;
server.on('error',error=>{
  if(desktopService && !fallback && ['EADDRINUSE','EACCES'].includes(error.code)){
    fallback=true;
    server.listen({port:0,host:HOST});
    return;
  }
  console.error('[Eggist Proxy] listen failed',error.code);
  if(process.connected)process.send({type:'eggist-error',code:error.code});
  process.exitCode=1;
  setImmediate(()=>process.exit(1));
});
server.once('listening',()=>{
  const port=server.address().port;
  if(desktopService && process.connected)process.send({type:'eggist-ready',port,instanceId});
  console.log("[Eggist Proxy] listening on http://" + HOST + ":" + port);
  console.log("[Eggist Proxy] model:", DEFAULT_MODEL);
  console.log("[Eggist Proxy] configured:", !!API_KEY);
  console.log("[Eggist Proxy] data:", settings.store.dir);
});
server.listen({port:PORT,host:HOST});
