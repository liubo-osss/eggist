'use strict'
const path=require('node:path')
const {spawn}=require('node:child_process')
// Keep the v1 host and its existing invitations alive during an upgrade.
const base='http://127.0.0.1:41790'
let opening
async function running(){
 try{
  const r=await fetch(base+'/health',{redirect:'error',signal:AbortSignal.timeout(1200)})
  if((await r.json()).service==='eggist-agents-local-v2')return true
 }catch(e){if(e.cause?.code==='ECONNREFUSED')return false}
 throw Error('本机交接端口被占用')
}
async function start(){
 if(await running())return base
 const env=Object.fromEntries(Object.entries(process.env).filter(([name])=>/^(PATH|SYSTEMROOT|WINDIR|TEMP|TMP|USERPROFILE|APPDATA|LOCALAPPDATA|PROGRAMDATA|HOMEDRIVE|HOMEPATH|ProgramFiles(\(x86\))?|CODEX_HOME|EGGIST_A2A_PROJECT|EGGIST_OLLAMA_PORT|EGGIST_OLLAMA_MODEL|EGGIST_CLOUDFLARED)$/i.test(name)))
 const child=spawn(process.execPath,[path.join(__dirname,'start.cjs')],{env:{...env,EGGIST_A2A_PORT:'41790'},cwd:__dirname,windowsHide:true,detached:true,stdio:'ignore'})
 let failed=false
 child.on('error',()=>{failed=true})
 child.unref()
 for(let i=0;i<32&&!failed;i++){
  await new Promise(r=>setTimeout(r,150))
  if(await running())return base
 }
 throw Error('本机交接服务未能启动')
}
module.exports=()=>opening||=start().finally(()=>{opening=null})
