"use strict";
const fs=require("node:fs"),path=require("node:path"),os=require("node:os"),{randomUUID,createHash}=require("node:crypto");
const jsonl=require("./jsonl.cjs"),archive=require("./archive.cjs"),rollouts=require("./rollouts.cjs");
const files=Object.fromEntries(Object.entries(jsonl.files).filter(([k])=>k!=="media"));
const MAX=256*1024*1024;
const bad=(message,httpStatus=400)=>Object.assign(Error(message),{httpStatus});
const emptyState=()=>({dataVersion:2,projects:[],activeProjectId:null,notifications:[],usage:{today:{rounds:0,results:0,tokens:0,streak:0},delta:{rounds:0,results:0,tokens:0,streak:0},week:[],activities:[]},savedAt:new Date().toISOString()});
function object(value,label){if(!value||typeof value!=="object"||Array.isArray(value))throw bad(label+"结构无效");}
function rows(value,label,optional=true){if(value===undefined&&optional)return; if(!Array.isArray(value))throw bad(label+"结构无效");for(const row of value)object(row,label);}
function optionalString(value,label){if(value!==undefined&&value!==null&&typeof value!=="string")throw bad(label+"格式无效");}
function message(row){
 object(row,"消息");if(typeof row.role!=="string")throw bad("消息角色无效");optionalString(row.text,"消息内容");
 rows(row.parts,"消息段落");for(const part of row.parts||[]){optionalString(part.text,"段落内容");rows(part.changes,"文件改动");rows(part.items,"计划步骤");}
 if(row.sources!==undefined&&!Array.isArray(row.sources))throw bad("消息来源结构无效");optionalString(row.id,"消息编号");
 rows(row.attachments,"消息附件");for(const a of row.attachments||[]){optionalString(a.name,"附件名称");optionalString(a.dataUrl,"附件图片");}
}
function card(c){
 object(c,"卡片");if(typeof c.id!=="string"||typeof c.type!=="string"||!Number.isFinite(c.x)||!Number.isFinite(c.y))throw bad("卡片格式或位置无效");
 optionalString(c.title,"卡片标题");optionalString(c.desc,"卡片摘要");rows(c.messages,"卡片消息");for(const m of c.messages||[])message(m);
 rows(c.tags,"卡片标签");
 if(c.workVersion){
  object(c.work,"工作状态");optionalString(c.work.result,"工作结果");optionalString(c.work.draft,"工作草稿");
  rows(c.work.history,"工作历史");for(const m of c.work.history||[])message(m);
  rows(c.work.approvals,"工作审批");for(const a of c.work.approvals||[]){rows(a.questions,"审批问题");for(const q of a.questions||[])rows(q.options,"回答选项");}
  if(c.work.items!==undefined){object(c.work.items,"工作步骤");for(const item of Object.values(c.work.items))object(item,"工作步骤");}
 }
}
function validateState(data){
 if(!data||data.dataVersion!==2||!Array.isArray(data.projects))throw bad("存档的数据版本或项目结构无效");
 const ids=new Set();
 for(const p of data.projects){
  object(p,"项目");if(typeof p.id!=="string"||!p.id||ids.has(p.id)||typeof p.name!=="string")throw bad("项目编号或名称无效");ids.add(p.id);
  if(!p.board||!Array.isArray(p.board.cards)||!Array.isArray(p.board.links))throw bad("项目卡片结构无效");
  const cards=new Set();for(const c of p.board.cards){card(c);if(cards.has(c.id))throw bad("卡片编号重复");cards.add(c.id);}
  for(const link of p.board.links){object(link,"连线");if(typeof link.from!=="string"||typeof link.to!=="string")throw bad("连线格式无效");}
  if(p.board.view){object(p.board.view,"白板视图");for(const key of ["x","y","scale"])if(!Number.isFinite(p.board.view[key]))throw bad("白板视图格式无效");}
  rows(p.chats,"项目历史");rows(p.results,"成果");if(p.workHistory!==undefined){object(p.workHistory,"工作历史索引");for(const c of Object.values(p.workHistory))card(c);}
 }
 rows(data.notifications,"通知");
 if(data.usage!==undefined){object(data.usage,"用量");if(data.usage.today!==undefined)object(data.usage.today,"今日用量");rows(data.usage.activities,"用量记录");rows(data.usage.week,"每周用量");}
 return data;
}
function clean(value,depth=0){
 if(depth>80)throw bad("存档嵌套层级过深");
 if(Array.isArray(value))return value.map(x=>clean(x,depth+1));
 if(value&&typeof value==="object"){const out={};for(const [k,v]of Object.entries(value)){if(["__proto__","prototype","constructor"].includes(k))throw bad("存档包含不支持的字段");out[k]=clean(v,depth+1);}return out;}
 return value;
}
class SettingsStore{
 constructor({dir=process.env.EGGIST_DATA_DIR||path.join(os.homedir(),".eggist"),busy=()=>false}={}){this.dir=dir;this.media=new (require("./content-media.cjs").MediaStore)(dir);this.busy=busy;this.previews=new Map();}
 readStore(key){const file=path.join(this.dir,files[key]);try{return jsonl.read(file);}catch(e){if(e.code==="ENOENT")return null;throw bad("本机存档无法读取，已保留原文件",500);}}
 atomic(file,data){fs.mkdirSync(path.dirname(file),{recursive:true});const temp=file+"."+randomUUID()+".tmp";try{fs.writeFileSync(temp,JSON.stringify(data),"utf8");fs.renameSync(temp,file);}finally{if(fs.existsSync(temp))fs.unlinkSync(temp);}}
 writeStore(key,data){if(!Object.hasOwn(files,key))throw bad("未知存档");jsonl.write(path.join(this.dir,files[key]),data);}
 preferences(update){
  const file=path.join(this.dir,"settings.json");let old={language:"system",defaultChatModel:"",defaultAgent:"chatgpt"};
  try{old={...old,...JSON.parse(fs.readFileSync(file,"utf8"))};}catch(e){if(e.code!=="ENOENT")throw bad("偏好设置无法读取",500);}
  if(update){
   const next={...old};
   for(const [key,value]of Object.entries(update)){
    if(key==="language"&&["system","zh-CN","en"].includes(value))next[key]=value;
    else if(key==="defaultAgent"&&["chatgpt","codex"].includes(value))next[key]=value;
    else if(key==="defaultChatModel"&&typeof value==="string"&&value.length<=200)next[key]=value;
    else throw bad("偏好设置值无效");
   }
   this.atomic(file,next);return next;
  }return old;
 }
 revision(){return archive.inventory(this.dir).revision;}
 counts(stores){
  const state=stores.state;return {projects:state?.projects?.length||0,usage:state?.usage?.activities?.length||0,notifications:state?.notifications?.length||0,workProjects:stores.workProjects?.projects?.length||0};
 }
 storage(){
  const {bytes,revision}=archive.inventory(this.dir),state=this.readStore("state");
  const sessions=rollouts.list(this.dir).map(k=>path.basename(k));
  return {bytes,revision,counts:this.counts({state,workProjects:this.readStore("workProjects")}),exists:bytes>0,sessions};
 }
 validate(out){
  validateState(clean(out.state));
  if(out.agentDesk!=null)require('./agent-desk.cjs').validate(out.agentDesk);
  if(out.botSessions!=null)require('./bot-sessions.cjs').validateArchive(out.botSessions);
  if(out.botPatrol!=null)require('./bot-profile.cjs').validate(out.botPatrol);
  if(out.botWatch!=null)require('./bot-scope.cjs').validate(out.botWatch);
  for(const key of ["workProjects","workBoard","projectAI"])if(out[key]!==null&&(!out[key]||typeof out[key]!=="object"||out[key].version!==1||!Array.isArray(out[key].projects)))throw bad("WORK 或 AI 存档结构无效");
  for(const key of ["workBoard","projectAI"])if(out[key]!==null&&(!out[key].threads||typeof out[key].threads!=="object"||Array.isArray(out[key].threads)))throw bad("工作会话索引无效");
  for(const key of ["codex","chatgpt"])if(out[key]!==null&&(typeof out[key]!=="object"||Array.isArray(out[key])))throw bad("会话存档结构无效");
  for(const key of ["codeProjects","chatProjects"])if(out[key]!==null){object(out[key],"项目目录");rows(out[key].projects,"项目目录",false);for(const p of out[key].projects)if(typeof p.id!=="string"||typeof p.name!=="string"||typeof p.cwd!=="string")throw bad("项目目录记录无效");}
  for(const key of ["codex","chatgpt"])if(out[key]!==null){const d=out[key];rows(d.pendingRuns,"待核对会话");for(const key of ["sessions","legacySessions"])if(d[key]!==undefined){rows(d[key],"历史会话");for(const session of d[key]){rows(session.messages,"历史消息");for(const m of session.messages||[])message(m);}}}
 }
 stage(){
  fs.mkdirSync(this.dir,{recursive:true});
  return fs.mkdtempSync(path.join(this.dir,".preview-"));
 }
 discard(stage){
  if(path.dirname(stage)!==this.dir||!/^\.preview-[a-zA-Z0-9]{6}$/.test(path.basename(stage)))throw Error("预览目录无效");
  fs.rmSync(stage,{recursive:true,force:true});
 }
 async upload(req){
  const stage=this.stage();
  try{
   const header=await archive.receive(req,stage);
   return this.inspect(stage,header);
  }catch(e){this.discard(stage);throw e;}
 }
 inspect(stage,header){
  const next=new SettingsStore({dir:stage});
  const stores=Object.fromEntries(Object.keys(files).map(k=>[k,next.readStore(k)]));
  this.validate(stores);
  const media=next.media.read(),actual=fs.existsSync(next.media.dir)?fs.readdirSync(next.media.dir).filter(x=>x!=="index.jsonl"):[];
  if(actual.length!==Object.keys(media).length)throw bad("图片数量不匹配");
  for(const id of actual){
   if(!/^[a-f0-9]{64}$/.test(id)||media[id]?.id!==id)throw bad("图片清单无效");
   next.media.validate([{...media[id],data:fs.readFileSync(path.join(next.media.dir,id)).toString("base64")}]);
  }
  const token=randomUUID(),counts=this.counts(stores);
  const timer=setTimeout(()=>{if(this.previews.delete(token))this.discard(stage);},900000);
  timer.unref();
  this.previews.set(token,{stage,timer,revision:this.revision(),source:next.revision(),expires:Date.now()+900000});
  return {token,counts,exportedAt:header.exportedAt,version:"JSONL 2",state:stores.state};
 }
 replace(stage,reason){
  if(this.busy()||rollouts.busy())throw bad("当前仍有任务执行，请完成或停止后再替换存档",409);
  const next=new SettingsStore({dir:stage}),epoch=randomUUID();
  const state={...emptyState(),...next.readStore("state"),storageEpoch:epoch,savedAt:new Date().toISOString()};
  next.writeStore("state",state);
  // A restored backup cannot grant permission to start new Codex turns.
  const patrol=next.readStore("botPatrol");
  if(patrol){
   for(const row of patrol.entries){row.config.schedule=false;row.config.night=false;if(row.book){row.book.auto=false;row.book.rev=randomUUID();}row.rev=randomUUID();}
   next.writeStore("botPatrol",patrol);
  }
  const watch=next.readStore("botWatch");
  if(watch){
   for(const group of watch.groups){group.paused=true;group.auto=false;group.revision=randomUUID();}
   next.writeStore("botWatch",watch);
  }
  for(const key of ["codex","chatgpt"])next.writeStore(key,{...next.readStore(key),storageEpoch:epoch});
  for(const key of ["workBoard","projectAI","botSessions"]){
   const threads=next.readStore(key)?.threads||{};
   const dir=path.join(stage,path.dirname(files[key]),"thread-owners");
   fs.mkdirSync(dir,{recursive:true});
   for(const id of Object.keys(threads))fs.writeFileSync(path.join(dir,createHash("sha256").update(id).digest("hex")),"",{flag:"wx"});
  }
  archive.install(this.dir,stage,reason);
  return {ok:true,state,backupCreated:true};
 }
 confirm(token){
  const p=this.previews.get(token);
  if(!p||p.expires<Date.now())throw bad("预览已过期，请重新选择文件");
  if(p.revision!==this.revision()||p.source!==archive.inventory(p.stage).revision)throw bad("本机数据已变化，请重新预览",409);
  const result=this.replace(p.stage,"before-import");
  this.previews.delete(token);clearTimeout(p.timer);this.discard(p.stage);return result;
 }
 clear(revision){
  if(revision!==this.revision())throw bad("本机数据已变化，请重新确认",409);
  const stage=this.stage();
  try{
   const next=new SettingsStore({dir:stage});
   for(const k of ["workProjects","codeProjects","chatProjects","workBoard","projectAI"])
    next.writeStore(k,{version:1,projects:[],...(["workBoard","projectAI"].includes(k)?{threads:{}}:{})});
   return this.replace(stage,"before-clear");
  }finally{this.discard(stage);}
 }
}
function create({sendJson,readBody,...options}){
 const store=new SettingsStore(options);
 return {store,async handle(req,res,pathname){
  if(!pathname.startsWith("/settings/"))return false;
  if(!require("./codexHarness/index.cjs").isLocalRequest(req)){sendJson(res,403,{message:"请从本机 Eggist 页面访问设置"});return true;}
  try{
   if(req.method==="POST"&&pathname==="/settings/export"){
    if(rollouts.busy())throw bad("会话正在归档，请稍后重试",409);
    if(fs.existsSync(path.join(store.dir,files.state))){await archive.download(store.dir,res);return true;}
    // Only the export gets an empty compatibility entry. Never initialize a local project.
    const stage=store.stage();
    try{
      const file=path.join(stage,files.state);
      jsonl.write(file,emptyState());
      await archive.download(store.dir,res,file);
    }finally{store.discard(stage);}
    return true;
   }
   if(req.method==="GET"&&pathname.startsWith("/settings/session/")){
    const name=pathname.slice("/settings/session/".length),key=rollouts.relative(name);
    if(!rollouts.list(store.dir).includes(key))throw bad("会话不存在",404);
    const file=path.join(store.dir,key);
    if(fs.realpathSync(file)!==path.join(fs.realpathSync(store.dir),key))throw bad("会话路径异常");
    res.writeHead(200,{"Content-Type":"application/x-ndjson","Cache-Control":"no-store","Content-Disposition":'attachment; filename="'+name+'"'});
    await require("node:stream/promises").pipeline(fs.createReadStream(file),res);return true;
   }
   if(req.method==="POST"&&pathname==="/settings/import/preview"){
    sendJson(res,200,await store.upload(req));return true;
   }
   if(Number(req.headers["content-length"]||0)>MAX+4096)throw bad("请求超过 256 MiB",413);
   const body=["POST","PUT"].includes(req.method)?await readBody(req):null;let result;
   if(pathname==="/settings/preferences"&&req.method==="GET")result=store.preferences();
   else if(pathname==="/settings/preferences"&&req.method==="PUT")result=store.preferences(body);
   else if(pathname==="/settings/storage"&&req.method==="GET")result=store.storage();
   else if(pathname==="/settings/import/confirm"&&req.method==="POST")result=store.confirm(body.token);
   else if(pathname==="/settings/clear"&&req.method==="POST")result=store.clear(body.revision);
   else{sendJson(res,404,{message:"未知设置接口"});return true;}
   sendJson(res,200,result);
  }catch(e){if(res.headersSent){res.destroy();return true;}sendJson(res,e.httpStatus||500,{message:e.message});}
  return true;
 }};
}
module.exports=create;module.exports.SettingsStore=SettingsStore;module.exports.validateState=validateState;
