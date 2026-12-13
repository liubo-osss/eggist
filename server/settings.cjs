"use strict";
const fs=require("node:fs"),path=require("node:path"),os=require("node:os"),{randomUUID,createHash}=require("node:crypto");
const files={state:"state.json",workProjects:"work-projects.json",workBoard:"work-board/projects-and-topics.json",projectAI:"project-ai/projects-and-topics.json",codeProjects:"codex-projects.json",chatProjects:"chat-projects.json",chatgpt:"chatgpt.json",codex:"codex.json"};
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
 readStore(key){const file=path.join(this.dir,files[key]);try{return JSON.parse(fs.readFileSync(file,"utf8"));}catch(e){if(e.code==="ENOENT")return null;throw bad("本机存档无法读取，已保留原文件",500);}}
 atomic(file,data){fs.mkdirSync(path.dirname(file),{recursive:true});const temp=file+"."+randomUUID()+".tmp";try{fs.writeFileSync(temp,JSON.stringify(data),"utf8");fs.renameSync(temp,file);}finally{if(fs.existsSync(temp))fs.unlinkSync(temp);}}
 writeStore(key,data){if(!Object.hasOwn(files,key))throw bad("未知存档");this.atomic(path.join(this.dir,files[key]),data);}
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
 snapshot(state){const stores=Object.fromEntries(Object.keys(files).map(k=>[k,this.readStore(k)]));if(state)stores.state=validateState(clean(state));stores.media=this.media.export();return stores;}
 revision(){return createHash("sha256").update(JSON.stringify(this.snapshot())).digest("hex");}
 counts(stores){
  const state=stores.state;return {projects:state?.projects?.length||0,usage:state?.usage?.activities?.length||0,notifications:state?.notifications?.length||0,workProjects:stores.workProjects?.projects?.length||0};
 }
 storage(){const stores=this.snapshot();return {bytes:Buffer.byteLength(JSON.stringify(stores)),revision:this.revision(),counts:this.counts(stores),exists:!!stores.state};}
 export(state){return {app:"Eggist",version:"0.9.4",schemaVersion:1,exportedAt:new Date().toISOString(),stores:this.snapshot(state)};}
 normalize(input){
  const value=clean(input);if(!value||value.app!=="Eggist")throw bad("这不是 Eggist 的存档文件（缺少 app 标记）。当前数据没有任何改动。");
  if(Buffer.byteLength(JSON.stringify(value))>MAX)throw bad("存档超过 256 MiB");
  let stores;
  if(value.schemaVersion===1&&value.stores&&typeof value.stores==="object")stores=value.stores;
  else if(value.dataVersion===2&&Array.isArray(value.projects))stores={state:{...value,savedAt:value.exportedAt||new Date().toISOString()}};
  else throw bad("不支持此存档版本");
  const out=Object.fromEntries(Object.keys(files).map(k=>[k,stores[k]??null]));out.media=this.media.validate(stores.media||[]);validateState(out.state);out.state={...emptyState(),...out.state};
  for(const key of ["workProjects","workBoard","projectAI"])if(out[key]!==null&&(!out[key]||typeof out[key]!=="object"||out[key].version!==1||!Array.isArray(out[key].projects)))throw bad("WORK 或 AI 存档结构无效");
  for(const key of ["workBoard","projectAI"])if(out[key]!==null&&(!out[key].threads||typeof out[key].threads!=="object"||Array.isArray(out[key].threads)))throw bad("工作会话索引无效");
  for(const key of ["codex","chatgpt"])if(out[key]!==null&&(typeof out[key]!=="object"||Array.isArray(out[key])))throw bad("会话存档结构无效");
  for(const key of ["codeProjects","chatProjects"])if(out[key]!==null){object(out[key],"项目目录");rows(out[key].projects,"项目目录",false);for(const p of out[key].projects)if(typeof p.id!=="string"||typeof p.name!=="string"||typeof p.cwd!=="string")throw bad("项目目录记录无效");}
  for(const key of ["codex","chatgpt"])if(out[key]!==null){const d=out[key];rows(d.pendingRuns,"待核对会话");for(const key of ["sessions","legacySessions"])if(d[key]!==undefined){rows(d[key],"历史会话");for(const session of d[key]){rows(session.messages,"历史消息");for(const m of session.messages||[])message(m);}}}
  return {stores:out,exportedAt:value.exportedAt||null,version:value.version||""};
 }
 preview(value,name){
  const parsed=this.normalize(value),token=randomUUID(),counts=this.counts(parsed.stores);
  this.previews.set(token,{...parsed,revision:this.revision(),expires:Date.now()+15*60000});
  return {token,counts,name:String(name||"save.json").slice(0,200),bytes:Buffer.byteLength(JSON.stringify(value)),exportedAt:parsed.exportedAt,version:parsed.version};
 }
 replace(stores,reason){
  if(this.busy())throw bad("当前仍有任务执行，请完成或停止后再替换存档",409);
  stores={...stores,state:{...stores.state,storageEpoch:randomUUID(),savedAt:new Date().toISOString()}};
  const old=this.snapshot(),folder=path.join(this.dir,"backups");fs.mkdirSync(folder,{recursive:true});
  const backup=path.join(folder,new Date().toISOString().replace(/[:.]/g,"-")+"-"+reason+"-"+randomUUID()+".json");
  this.atomic(backup,{app:"Eggist",schemaVersion:1,exportedAt:new Date().toISOString(),stores:old});
  try{this.media.import(stores.media||[]);for(const key of Object.keys(files)){let data=stores[key]??(["workProjects","codeProjects","chatProjects"].includes(key)?{version:1,projects:[]}:["workBoard","projectAI"].includes(key)?{version:1,projects:[],threads:{}}:{});if(["codex","chatgpt"].includes(key))data={...data,storageEpoch:stores.state.storageEpoch};this.writeStore(key,data);}}
  catch(e){this.media.write(Object.fromEntries((old.media||[]).map(r=>{const copy={...r};delete copy.data;return [r.id,copy];})));for(const key of Object.keys(files))this.writeStore(key,old[key]??(["workProjects","codeProjects","chatProjects"].includes(key)?{version:1,projects:[]}:["workBoard","projectAI"].includes(key)?{version:1,projects:[],threads:{}}:{}));throw bad("替换失败，已还原原存档："+e.message,500);}
  return {ok:true,state:stores.state,backupCreated:true};
 }
 confirm(token){const p=this.previews.get(token);if(!p||p.expires<Date.now())throw bad("预览已过期，请重新选择文件");if(p.revision!==this.revision())throw bad("本机数据已变化，请重新预览",409);const result=this.replace(p.stores,"before-import");this.previews.delete(token);return result;}
 clear(revision){if(revision!==this.revision())throw bad("本机数据已变化，请重新确认",409);return this.replace({state:emptyState(),workProjects:{version:1,projects:[]},codeProjects:{version:1,projects:[]},chatProjects:{version:1,projects:[]},workBoard:{version:1,projects:[],threads:{}},projectAI:{version:1,projects:[],threads:{}},chatgpt:{},codex:{}},"before-clear");}
}
function create({sendJson,readBody,...options}){
 const store=new SettingsStore(options);
 return {store,async handle(req,res,pathname){
  if(!pathname.startsWith("/settings/"))return false;
  if(!require("./codexHarness/index.cjs").isLocalRequest(req)){sendJson(res,403,{message:"请从本机 Eggist 页面访问设置"});return true;}
  try{
   if(Number(req.headers["content-length"]||0)>MAX+4096)throw bad("请求超过 256 MiB",413);
   const body=["POST","PUT"].includes(req.method)?await readBody(req):null;let result;
   if(pathname==="/settings/preferences"&&req.method==="GET")result=store.preferences();
   else if(pathname==="/settings/preferences"&&req.method==="PUT")result=store.preferences(body);
   else if(pathname==="/settings/storage"&&req.method==="GET")result=store.storage();
   else if(pathname==="/settings/export"&&req.method==="POST")result=store.export(body.state);
   else if(pathname==="/settings/import/inspect"&&req.method==="POST")result={counts:store.counts(store.normalize(body.archive).stores)};
   else if(pathname==="/settings/import/preview"&&req.method==="POST")result=store.preview(body.archive,body.name);
   else if(pathname==="/settings/import/confirm"&&req.method==="POST")result=store.confirm(body.token);
   else if(pathname==="/settings/clear"&&req.method==="POST")result=store.clear(body.revision);
   else{sendJson(res,404,{message:"未知设置接口"});return true;}
   sendJson(res,200,result);
  }catch(e){sendJson(res,e.httpStatus||500,{message:e.message});}
  return true;
 }};
}
module.exports=create;module.exports.SettingsStore=SettingsStore;module.exports.validateState=validateState;
