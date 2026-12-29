"use strict";
const fs=require("node:fs"),os=require("node:os"),path=require("node:path"),zlib=require("node:zlib");
const {randomUUID}=require("node:crypto");
const {pipeline}=require("node:stream/promises");
const {Transform}=require("node:stream");
const {StringDecoder}=require("node:string_decoder");
const uuid=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const name=/^rollout-(\d{4})-(\d\d)-(\d\d)T\d\d-\d\d-\d\d-([a-f0-9-]{36})\.jsonl$/;
const jobs=new Map();
function relative(filename){
  const m=name.exec(filename);
  if(!m||!uuid.test(m[4]))throw Error("Codex 文件名无效");
  return ["sessions",...m.slice(1,4),filename].join("/");
}
function source(thread){
  const home=fs.realpathSync(process.env.CODEX_HOME||path.join(os.homedir(),".codex"));
  const roots=["sessions","archived_sessions"].map(k=>path.join(home,k));
  const valid=p=>roots.some(root=>{
    const rel=path.relative(root,p);
    return rel&&!rel.startsWith("..")&&!path.isAbsolute(rel);
  });
  function probe(p){
    if(!valid(p)||!fs.existsSync(p))return;
    const real=fs.realpathSync(p);
    if(valid(real)&&name.exec(path.basename(real).replace(/\.zst$/,""))?.[4]===thread.id && fs.statSync(real).isFile())return real;
  }
  if(thread.path&&typeof thread.path==="string"&&path.isAbsolute(thread.path)){
    const p=thread.path.replace(/\.zst$/,"");
    const hit=probe(p)||probe(p+".zst");
    if(hit)return hit;
  }
  for(const root of roots){
    if(!fs.existsSync(root)||fs.lstatSync(root).isSymbolicLink())continue;
    for(const f of fs.readdirSync(root,{recursive:true,withFileTypes:true})){
      if(f.isFile()&&f.name.includes(thread.id)){
        const hit=probe(path.join(f.parentPath,f.name));
        if(hit)return hit;
      }
    }
  }
  throw Error("本机未找到 Codex 会话原件");
}
function validate(line,id,first){
  const row=JSON.parse(line);
  if(!row?.timestamp||typeof row.type!=="string"||!row.payload||
     (first&&row.type!=="session_meta")||(row.type==="session_meta"&&row.payload.id!==id))
    throw Error("Codex 会话编号或事件格式不匹配");
}
function verify(file){
  const id=name.exec(path.basename(file))?.[4];let first=true;
  for(const line of require("./jsonl.cjs").lines(file)){validate(line,id,first);first=false;}
  if(first)throw Error("Codex 会话为空");
}
async function copy(dir,thread){
  const input=source(thread),before=fs.statSync(input);
  const relativePath=relative(path.basename(input).replace(/\.zst$/,""));
  const file=path.join(dir,relativePath),temp=file+"."+randomUUID()+".tmp";
  fs.mkdirSync(path.dirname(file),{recursive:true});
  if(!fs.realpathSync(path.dirname(file)).startsWith(fs.realpathSync(dir)+path.sep))throw Error("目标目录无效");
  const decoder=new StringDecoder("utf8");
  let tail="",first=true;
  const check=new Transform({
    transform(buf,enc,cb){
      try{
        const lines=(tail+decoder.write(buf)).split("\n");tail=lines.pop();
        for(const line of lines){validate(line,thread.id,first);first=false;}
        cb(null,buf);
      }catch(e){cb(e);}
    },
    flush(cb){cb(first||tail||decoder.end()?Error("Codex 仍在写入会话"):null);}
  });
  try{
    const filters=input.endsWith(".zst")?[zlib.createZstdDecompress()]:[];
    await pipeline(fs.createReadStream(input),...filters,check,fs.createWriteStream(temp,{flags:"wx",mode:0o600}));
    const after=fs.statSync(input);
    if(before.size!==after.size||before.mtimeMs!==after.mtimeMs)throw Error("Codex 会话已更新");
    fs.renameSync(temp,file);
    return relativePath;
  }finally{if(fs.existsSync(temp))fs.unlinkSync(temp);}
}
function capture(dir,thread){
  if(!uuid.test(thread?.id)||thread.ephemeral)return Promise.resolve(null);
  const key=path.resolve(dir)+":"+thread.id;
  const job=(jobs.get(key)||Promise.resolve()).then(async()=>{
    try{return await copy(dir,thread);}catch{
      // A terminal notification may arrive just before the final disk flush.
      await new Promise(resolve=>setTimeout(resolve,350));
      try{return await copy(dir,thread);}catch{return null;}
    }
  });
  jobs.set(key,job);
  return job.finally(()=>{if(jobs.get(key)===job)jobs.delete(key);});
}
function list(dir){
  const root=path.join(dir,"sessions");
  if(!fs.existsSync(root))return [];
  return fs.readdirSync(root,{recursive:true,withFileTypes:true}).filter(f=>f.isFile()&&name.test(f.name))
    .map(f=>relative(f.name)).sort().reverse();
}
module.exports={capture,relative,list,verify,busy:()=>jobs.size>0};
