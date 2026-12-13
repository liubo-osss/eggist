"use strict";

const fs = require("node:fs");
const path = require("node:path");
const {spawn, spawnSync} = require("node:child_process");

const ROOT = path.resolve(__dirname,"../..");
let cached;

function environment() {
  const env = {...process.env,NO_COLOR:"1",PAGER:"cat",GIT_PAGER:"cat"};
  for (const name of ["OPENAI_API_KEY","CODEX_HOME"]) if (!env[name]) delete env[name];
  for (const name of Object.keys(env)) if (name.startsWith("EGGIST_CODEX_SHARED_")) delete env[name];
  return env;
}

function fileExists(file) {
  try {return fs.statSync(file).isFile();} catch {return false;}
}

function command(file,args) {
  if (/\.(?:c|m)?js$/i.test(file)) return {file:process.execPath,args:[file,...args]};
  if (/\.(?:cmd|bat)$/i.test(file) && process.platform==="win32") {
    const line=[file,...args].map(value=>'"'+String(value).replace(/"/g,'""')+'"').join(" ");
    return {file:process.env.ComSpec || "cmd.exe",args:["/d","/s","/c",line],windowsVerbatimArguments:true};
  }
  return {file,args};
}

function inspect(file) {
  if (!fileExists(file)) return null;
  const spec=command(file,["--version"]);
  const result=spawnSync(spec.file,spec.args,{encoding:"utf8",timeout:10000,windowsHide:true,env:environment(),
    windowsVerbatimArguments:spec.windowsVerbatimArguments});
  const text=String(result.stdout || "")+String(result.stderr || "");
  const version=/\bcodex(?:-cli)?\s+(\d+\.\d+\.\d+(?:[-+][\w.]+)?)/i.exec(text)?.[1];
  return result.status===0 && version ? {found:true,path:file,version,error:""} : null;
}

function desktopCandidates() {
  if (process.platform!=="win32") return [];
  const candidates=[];
  try {
    const root=path.join(process.env.ProgramFiles || "C:/Program Files","WindowsApps");
    for (const name of fs.readdirSync(root).filter(name=>name.startsWith("OpenAI.Codex_")).sort((a,b)=>b.localeCompare(a,undefined,{numeric:true}))) {
      candidates.push(path.join(root,name,"app","resources","codex.exe"));
    }
  } catch {}
  if (candidates.some(fileExists)) return candidates;
  const result=spawnSync("powershell.exe",["-NoLogo","-NoProfile","-NonInteractive","-WindowStyle","Hidden","-Command",
    "Get-AppxPackage -Name OpenAI.Codex | Sort-Object Version -Descending | Select-Object -First 1 -ExpandProperty InstallLocation"
  ],{encoding:"utf8",windowsHide:true,timeout:10000});
  const location=String(result.stdout || "").trim();
  if (result.status===0 && path.isAbsolute(location)) candidates.push(path.join(location,"app","resources","codex.exe"));
  return candidates;
}

function resolveRuntime({refresh=false}={}) {
  const explicit=process.env.CODEX_BIN || process.env.CODEX_APP_RUNTIME_CLI_PATH;
  if (!refresh && cached && cached.override===explicit && fileExists(cached.info.path)) return cached.info;
  if (explicit) {
    const info=inspect(path.resolve(explicit)) || {found:false,path:path.resolve(explicit),version:"",error:"配置的 Codex App Server 运行时无法启动"};
    cached={override:explicit,info};return info;
  }
  const candidates=desktopCandidates();
  const result=process.platform==="win32"
    ? spawnSync("where.exe",["codex.exe","codex.cmd","codex.bat"],{encoding:"utf8",windowsHide:true,timeout:6000})
    : spawnSync("which",["codex"],{encoding:"utf8",timeout:6000});
  for (const entry of String(result.stdout || "").split(/\r?\n/).filter(Boolean)) {
    const shim=path.join(path.dirname(entry),"node_modules","@openai","codex","bin","codex.js");
    candidates.push(/\.(?:cmd|bat)$/i.test(entry) && fileExists(shim) ? shim : entry.trim());
  }
  const found=[...new Set(candidates)].map(inspect).filter(Boolean).sort((a,b)=>
    b.version.localeCompare(a.version,undefined,{numeric:true}));
  const info=found[0] || {found:false,path:"",version:"",error:"未找到可用的 Codex App Server，请安装官方 Codex 或设置 CODEX_BIN"};
  cached={override:explicit,info};return info;
}

function launch(runtime,cwd=ROOT) {
  if (!runtime.found) throw Error(runtime.error);
  if (process.platform==="win32" && process.env.CODEX_WINDOWS_REGISTERED_CORE==="1") {
    return require("./windows-host.cjs").launchPackaged(runtime.path,cwd,environment());
  }
  const spec=command(runtime.path,["app-server","--listen","stdio://"]);
  return spawn(spec.file,spec.args,{cwd,env:environment(),windowsHide:true,stdio:["pipe","pipe","pipe"],
    windowsVerbatimArguments:spec.windowsVerbatimArguments});
}

module.exports={resolveRuntime,launch,ROOT,command};
