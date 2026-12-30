"use strict";
// Eggist projections only. Codex rollout files never pass through this codec.
const fs=require("node:fs"),path=require("node:path");
const {randomUUID,createHash}=require("node:crypto");
const files={agentDesk:"agent-desk.jsonl",state:"state.jsonl",workProjects:"work-projects.jsonl",workBoard:"work-board/projects-and-topics.jsonl",projectAI:"project-ai/projects-and-topics.jsonl",codeProjects:"codex-projects.jsonl",chatProjects:"chat-projects.jsonl",chatgpt:"chatgpt.jsonl",codex:"codex.jsonl",media:"media/index.jsonl"};
files.botSessions="bot-sessions/projects-and-topics.jsonl";
files.botPatrol="bot-sessions/patrol.jsonl";
files.botWatch="bot-sessions/watch.jsonl";
const maps=new Set(["threads","drafts","workHistory"]);
const lists=new Set(["projects","cards","links","messages","turns","sessions","legacySessions","notifications","results","chats","pendingRuns"]);
function* records(data,keys=[],media=false){
  const base={},children=[];
  for(const [key,value] of Object.entries(data)){
    if(value && (media || (lists.has(key)&&Array.isArray(value)) || (maps.has(key)&&typeof value==="object") || key==="board" && typeof value==="object")){
      if(!media)base[key]=Array.isArray(value)?[]:{};
      if(key==="board")children.push([value,[...keys,key]]);
      else if(media)children.push([value,[key]]);
      else for(const [id,item] of Object.entries(value))children.push([item,[...keys,key,id]]);
    }else base[key]=value;
  }
  yield {path:keys,value:base};
  for(const [item,k] of children){
    if(k.length<10 && item && typeof item==="object"&&!Array.isArray(item) && !["turns","messages"].includes(k.at(-2)))yield* records(item,k);
    else yield {path:k,value:item};
  }
}
function write(file,data){
  const tmp=file+"."+randomUUID()+".tmp",digest=createHash("sha256");
  fs.mkdirSync(path.dirname(file),{recursive:true});
  const fd=fs.openSync(tmp,"wx",0o600);
  try{
    try{
      let count=0,chunk="";
      for(const row of records(data,[],path.basename(file)==="index.jsonl")){
        chunk+=JSON.stringify(row)+"\n";count++;
        if(chunk.length>=262144){digest.update(chunk);fs.writeFileSync(fd,chunk);chunk="";}
      }
      digest.update(chunk);
      fs.writeFileSync(fd,chunk+JSON.stringify({format:"eggist/1",count,sha256:digest.digest("hex")})+"\n");
      fs.fsyncSync(fd);
    }finally{fs.closeSync(fd);}
    fs.renameSync(tmp,file);
  }finally{if(fs.existsSync(tmp))fs.unlinkSync(tmp);}
}
function* lines(file,start=0,end=Infinity){
  const fd=fs.openSync(file,"r"),buf=Buffer.alloc(256*1024);
  const decoder=new (require("node:string_decoder").StringDecoder)("utf8");
  let tail="";
  try{
    let size;
    while(start<end&&(size=fs.readSync(fd,buf,0,Math.min(buf.length,end-start),start))){
      start+=size;
      const parts=(tail+decoder.write(buf.subarray(0,size))).split("\n");
      tail=parts.pop();
      yield* parts;
    }
    if(tail||decoder.end()||(end!==Infinity&&start!==end))throw Error("JSONL 行不完整");
  }finally{fs.closeSync(fd);}
}
function read(file,ranges){
  const digest=createHash("sha256");
  let root,count=0,done=false,offset=0;
  const invalid=()=>{throw Error("Eggist JSONL 损坏或不完整，已保留原文件");};
  for(const line of lines(file)){
    if(done)invalid();
    const r=JSON.parse(line);
    if(r.format==="eggist/1"){
      if(!count||r.count!==count||r.sha256!==digest.digest("hex"))invalid();
      done=true;continue;
    }
    const bytes=ranges?Buffer.from(line):line;
    digest.update(bytes).update("\n");
    const start=offset;
    offset+=bytes.length+1;
    const keys=r.path;
    if(!Array.isArray(keys)||keys.length>16||keys.some(k=>typeof k!=="string"||["__proto__","prototype","constructor"].includes(k))||!Object.hasOwn(r,"value"))invalid();
    if(!count++){
      if(keys.length||!r.value||typeof r.value!=="object"||Array.isArray(r.value))invalid();
      root=r.value;continue;
    }
    if(!keys.length)invalid();
    const last=keys.pop();let parent=root;
    for(const k of keys){
      if(!Object.hasOwn(parent,k)||!parent[k]||typeof parent[k]!=="object")invalid();
      parent=parent[k];
    }
    if(Array.isArray(parent)?last!==String(parent.length):Object.hasOwn(parent,last)&&!(last==="board"&&Object.keys(parent[last]).length===0))invalid();
    if(ranges&&Array.isArray(parent)&&['messages','turns'].includes(keys.at(-1))){
      let range=ranges.get(parent);
      if(!range)ranges.set(parent,range={start,end:start,count:0});
      if(range.end!==start)range.fragmented=true;
      range.end=offset;range.count++;
    }
    parent[last]=r.value;
  }
  if(!done)invalid();
  return root;
}
module.exports={files,read,write,lines};
