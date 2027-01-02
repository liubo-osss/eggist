"use strict";
// Application archive. Each file is carried in bounded chunks, never as one JSON string.
const fs=require("node:fs"),path=require("node:path"),{createHash,randomUUID}=require("node:crypto");
const {once}=require("node:events");
const {files}=require("./jsonl.cjs"),rollouts=require("./rollouts.cjs");
const sha=()=>createHash("sha256");
const known=new Set(Object.values(files));
const isMedia=k=>/^media\/[0-9a-f]{64}$/.test(k);
function valid(k){
  if(typeof k!=="string")return false;
  if(known.has(k)||isMedia(k))return true;
  return k.startsWith("sessions/") && rollouts.relative(path.basename(k))===k;
}
function inventory(dir){
  const keys=[...known,...rollouts.list(dir)];
  const media=path.join(dir,"media");
  if(fs.existsSync(media))for(const name of fs.readdirSync(media))if(isMedia("media/"+name))keys.push("media/"+name);
  const data=[];
  for(const k of keys.sort()){
    const p=path.join(dir,k),stat=fs.lstatSync(p,{throwIfNoEntry:false});
    if(!stat)continue;
    if(!stat.isFile()||fs.realpathSync(p)!==path.join(fs.realpathSync(dir),k))throw Error("存档路径异常");
    data.push({k,size:stat.size,modified:stat.mtimeMs,ino:stat.ino});
  }
  return {data,revision:sha().update(JSON.stringify(data)).digest("hex"),bytes:data.reduce((n,f)=>n+f.size,0)};
}
async function download(dir,res,emptyStateFile){
  const {data,revision}=inventory(dir);
  // Earlier readers require a state entry even for Codex-only archives.
  if(!data.some(f=>f.k===files.state)){
    if(!emptyStateFile)throw Error("缺少存档兼容信息");
    data.push({k:files.state,size:fs.statSync(emptyStateFile).size,source:emptyStateFile});
  }
  const digest=sha();
  const emit=async row=>{
    const line=JSON.stringify(row)+"\n";digest.update(line);
    if(res.destroyed)throw Error("下载已中断");
    if(!res.write(line))await once(res,"drain",{signal:AbortSignal.timeout(30000)});
  };
  res.writeHead(200,{"Content-Type":"application/x-ndjson","Content-Disposition":'attachment; filename="eggist-'+new Date().toISOString().slice(0,10)+'.jsonl"',"Cache-Control":"no-store"});
  await emit({app:"Eggist",schemaVersion:2,exportedAt:new Date().toISOString(),files:data.length});
  for(const {k,size,source} of data){
    await emit({file:k,size});
    for await(const b of fs.createReadStream(source||path.join(dir,k),{highWaterMark:384*1024}))await emit({chunk:b.toString("base64")});
  }
  if(inventory(dir).revision!==revision)throw Error("导出期间存档已更新，请重试");
  res.end(JSON.stringify({sha256:digest.digest("hex")})+"\n");
}
async function receive(req,stage){
  let header,fd,remaining=0,done=false,tail="";
  const seen=new Set(),digest=sha();
  const check=ok=>{if(!ok)throw Error("Eggist JSONL 存档不完整或格式无效");};
  const close=()=>{if(fd!==undefined){fs.closeSync(fd);fd=undefined;}};
  try{
    req.setEncoding("utf8");
    for await(const chunk of req){
      const lines=(tail+chunk).split("\n");tail=lines.pop();check(tail.length<600000);
      for(const line of lines){
        check(!done&&line.length<600000);
        const r=JSON.parse(line);
        if(!header){
          check(r.app==="Eggist"&&r.schemaVersion===2&&Number.isSafeInteger(r.files)&&r.files>0&&r.files<=100000);
          header=r;
        }else if(Object.hasOwn(r,"file")){
          check(remaining===0&&seen.size<header.files&&valid(r.file)&&!seen.has(r.file)&&Number.isSafeInteger(r.size)&&r.size>0);
          close();seen.add(r.file);
          const p=path.join(stage,r.file);fs.mkdirSync(path.dirname(p),{recursive:true});
          fd=fs.openSync(p,"wx",0o600);remaining=r.size;
        }else if(typeof r.chunk==="string"){
          const b=Buffer.from(r.chunk,"base64");
          check(fd!==undefined&&b.length&&b.length<=remaining&&b.toString("base64")===r.chunk);
          fs.writeFileSync(fd,b);remaining-=b.length;
        }else{
          check(!remaining&&seen.size===header.files&&seen.has(files.state)&&r.sha256===digest.digest("hex"));
          done=true;continue;
        }
        digest.update(line).update("\n");
      }
    }
    check(done&&!tail);close();
    for(const k of seen)if(k.startsWith("sessions/"))rollouts.verify(path.join(stage,k));
    return header;
  }finally{close();}
}
// Keep workspaces, credentials and preferences out of replacement transactions.
const slots=[...known].filter(k=>k!==files.media).concat(["media","sessions","bot-sessions/memory","work-board/thread-owners","project-ai/thread-owners"]);
function install(dir,stage,reason){
  const dest=path.join(dir,"backups",Date.now()+"-"+reason+"-"+randomUUID());
  fs.mkdirSync(dest,{recursive:true});
  const moves=[];
  function move(from,to){
    if(!fs.existsSync(from))return;
    fs.mkdirSync(path.dirname(to),{recursive:true});
    fs.renameSync(from,to);moves.push([from,to]);
  }
  try{
    for(const k of slots){
      move(path.join(dir,k),path.join(dest,k));
      move(path.join(stage,k),path.join(dir,k));
    }
  }catch(e){
    for(const [from,to] of moves.reverse())fs.renameSync(to,from);
    throw Error("替换失败，已还原原存档："+e.message);
  }
}
module.exports={inventory,download,receive,install};
