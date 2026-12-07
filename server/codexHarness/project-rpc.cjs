'use strict';
const fs=require('node:fs'),path=require('node:path'),{spawn}=require('node:child_process');
const fail=(code,message)=>Object.assign(new Error(message),{code});
function runtimePath(env=process.env){
 for(const file of [env.EGGIST_CODEX_DESKTOP_RUNTIME,env.CODEX_APP_RUNTIME_CLI_PATH])if(file&&fs.existsSync(file))return file;
 const base=path.join(env.ProgramFiles||'C:/Program Files','WindowsApps');
 try{for(const name of fs.readdirSync(base).filter(x=>/^OpenAI\.Codex_/.test(x)).sort((a,b)=>b.localeCompare(a,undefined,{numeric:true}))){const p=path.join(base,name,'app/resources/codex.exe');if(fs.existsSync(p))return p;}}catch{}
 throw fail('DESKTOP_RUNTIME_MISSING','未找到官方 Codex 配套运行时，请打开官方客户端后重试');
}
function createProjectRpc({runtime,env=process.env,timeoutMs=15000}={}){
 let child,ready,sequence=0,closed=false;const pending=new Map();
 function stop(code='CATALOG_DISCONNECTED'){
  const old=child;child=null;ready=null;old?.kill();for(const p of pending.values()){clearTimeout(p.timer);p.reject(fail(code,'官方项目读取连接已断开，请刷新重试'));}pending.clear();
 }
 function send(method,params){return new Promise((resolve,reject)=>{
  const id='eggist-project-'+(++sequence),timer=setTimeout(()=>stop('CATALOG_TIMEOUT'),timeoutMs);timer.unref?.();pending.set(id,{resolve,reject,timer});
  child.stdin.write(JSON.stringify({id,method,params})+'\n',e=>{if(e)stop();});
 });}
 async function start(){
  if(closed)throw fail('CATALOG_CLOSED','项目读取已关闭');if(ready)return ready;
  const file=runtime||runtimePath(env);if(/\.(cmd|bat)$/i.test(file))throw fail('DESKTOP_RUNTIME_INVALID','请配置官方 codex.exe 运行时');
  const args=['app-server','--stdio'];child=spawn(/\.[cm]?js$/i.test(file)?process.execPath:file,/\.[cm]?js$/i.test(file)?[file,...args]:args,{env:{...env,NO_COLOR:'1'},windowsHide:true,stdio:['pipe','pipe','pipe']});
  const owner=child;let buffer='';child.stdin.on('error',()=>{if(child===owner)stop();});child.stderr.resume();
  child.on('error',()=>{if(child===owner)stop();});child.on('exit',()=>{if(child===owner)stop();});
  child.stdout.setEncoding('utf8');child.stdout.on('data',chunk=>{
   if(child!==owner)return;buffer+=chunk;if(buffer.length>16*1024*1024){stop('CATALOG_TOO_LARGE');return;}
   let at;while((at=buffer.indexOf('\n'))>=0){const line=buffer.slice(0,at);buffer=buffer.slice(at+1);let m;try{m=JSON.parse(line);}catch{continue;}
    if(m.method){if(m.id!==undefined)owner.stdin.write(JSON.stringify({id:m.id,error:{code:-32601,message:'Read-only project client'}})+'\n');continue;}
    const p=pending.get(m.id);if(!p)continue;pending.delete(m.id);clearTimeout(p.timer);
    if(m.error)p.reject(fail('CATALOG_RPC','官方项目接口暂不可用，请刷新重试'));else p.resolve(m.result);
   }
  });
  ready=send('initialize',{clientInfo:{name:'eggist_project_catalog',version:'0.1.0'},capabilities:{experimentalApi:true}}).then(()=>{if(child!==owner)throw fail('CATALOG_DISCONNECTED','官方项目读取已断开');owner.stdin.write(JSON.stringify({method:'initialized'})+'\n');}).catch(e=>{if(child===owner)stop();throw e;});return ready;
 }
 return {async call(method,params){if(!['project/list','thread/list','thread/read','thread/turns/list'].includes(method))throw fail('READ_ONLY_CATALOG','项目目录服务只允许读取');await start();return send(method,params);},close(){closed=true;stop();}};
}
module.exports={createProjectRpc,runtimePath};
