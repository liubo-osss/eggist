"use strict";
const fs=require("node:fs"),path=require("node:path"),{randomUUID}=require("node:crypto");
const {BusinessProjectStore}=require("./codexHarness/business-project-store.cjs");
const {AppServerClient}=require("./codexHarness/app-server-client.cjs");
const {normalized}=require("./codexHarness/project-store.cjs");
const createRoutes=require("./codexHarness/index.cjs");
const bad=message=>Object.assign(Error(message),{httpStatus:409});
async function resolveWorkTarget(manager,id,threadId,allowActive=false){
 const p=manager.read().projects.find(p=>p.id===id);
 if(!p)throw bad("请选择已导入的工作项目");
 if(!p.connected||!p.sourceId||!p.account)throw bad("项目尚未关联 Codex，请恢复关联");
 if(manager.hostIdentity&&p.host!==manager.hostIdentity())throw bad("该导入项目来自其他主机，请重新导入");
 if(await manager.account()!==p.account)throw bad("Codex 账号已切换");
 const source=(await manager.discover()).find(x=>x.id===p.sourceId);
 if(!source)throw bad("Codex 项目已不存在");
 const cwd=p.cwd;
 if(!source.roots.some(root=>normalized(root)===normalized(cwd)) || !fs.statSync(cwd,{throwIfNoEntry:false})?.isDirectory())throw bad("项目目录已变更或不可用，请同步项目");
 if(threadId){
  if(!(p.confirmedThreadIds||[]).includes(threadId)&&!p.threads?.[threadId])throw bad("会话归属尚未确认");
  const {thread}=await manager.client.call("thread/read",{threadId,includeTurns:false});
  if(thread?.id!==threadId||thread.projectId!==p.sourceId||normalized(thread.cwd)!==normalized(cwd)||thread.ephemeral||p.threads?.[threadId]?.archived)throw bad("会话归属或工作目录已变化");
  if(!allowActive&&!["idle","notLoaded"].includes(thread.status?.type))throw bad("该工作已被其他客户端占用");
 }
 if(await manager.account()!==p.account)throw bad("Codex 账号已切换");
 const fresh=manager.read().projects.find(x=>x.id===id);
 if(!fresh||fresh.generation!==p.generation||!fresh.connected)throw bad("项目关联已改变，请重试");
 return {...p,cwd:path.resolve(cwd)};
}
class WorkBoardStore extends BusinessProjectStore{
 constructor({manager,...opts}){
  super(opts);this.manager=manager;this.dir=path.join(path.dirname(this.dir),"work-board");this.file=path.join(this.dir,"projects-and-topics.jsonl");this.ownersDir=path.join(this.dir,"thread-owners");
 }
 async context(eggistProjectId,name,kind,workProjectId){
  if(!eggistProjectId||typeof eggistProjectId!=="string"||eggistProjectId.length>200)throw bad("白板项目编号无效");
  const target=await resolveWorkTarget(this.manager,workProjectId),data=this.read();
  let p=data.projects.find(x=>x.eggistProjectId===eggistProjectId&&x.workProjectId===target.id&&x.account===target.account&&x.generation===target.generation&&x.cwd===target.cwd);
  if(!p){p={id:"workctx_"+randomUUID(),eggistProjectId,workProjectId:target.id,name:target.name,kind:"work",sourceId:target.sourceId,account:target.account,cwd:target.cwd,generation:target.generation};data.projects.push(p);this.write(data);}
  if(p.sourceId!==target.sourceId||p.cwd!==target.cwd||p.generation!==target.generation)throw bad("执行项目配置已改变，请重新绑定工作");
  return p;
 }
 metricsRow(threadId,row){
  const copy={...row,threadId,workRuns:{...row.workRuns}};
  if(row.timing.owner!==this.owner&&["starting","running","approval","stopping","reconciling"].includes(row.timing.status)){
   for(const [id,run] of Object.entries(copy.workRuns))if(run.activeSince!==null&&Number.isFinite(run.activeSince))copy.workRuns[id]={...run,elapsedMs:run.elapsedMs+Math.max(0,(run.confirmedAt??run.activeSince)-run.activeSince),activeSince:null,status:"reconciling"};
  }
  return copy;
 }
 timing(projectId,threadId){
  const timing=super.timing(projectId,threadId),context=this.get(projectId),row=this.read().threads[threadId];
  const p=this.manager.read().projects.find(p=>p.id===context.workProjectId);
  const thread=p?.threads?.[threadId]||{id:threadId,turns:[]};
  const summary=require("./work-metrics.cjs").summarizeWork({threads:{[threadId]:thread}},[this.metricsRow(threadId,row)],this.now());
  return {...timing,elapsedMs:summary.elapsedMs,activeSince:null,coverage:summary.coverage};
 }
 async validate(project,threadId){
  const target=await resolveWorkTarget(this.manager,project.workProjectId,threadId);
  if(target.sourceId!==project.sourceId||target.account!==project.account||target.cwd!==project.cwd||target.generation!==project.generation)throw bad("执行项目已改变，请重新绑定工作");
 }
 async validateThread(project,thread){
  if(thread.projectId!==project.sourceId)throw bad("会话项目归属不符");
 }
 noteWork(context,threadId,prompt){
  const data=this.manager.read(),p=data.projects.find(p=>p.id===context.workProjectId),t=p?.threads?.[threadId];
  if(!t)return;if(!t.title||t.title==="新的工作")t.title=String(prompt).replace(/^白板参考材料：[\\s\\S]*?用户本轮请求：\\n/,"").slice(0,60)||t.title;t.updatedAt=Math.floor(Date.now()/1000);this.manager.write(data);
 }
 bindThread(projectId,threadId){
  super.bindThread(projectId,threadId);
  const context=this.get(projectId),data=this.manager.read(),p=data.projects.find(x=>x.id===context.workProjectId);
  if(!p||!p.connected||p.generation!==context.generation)throw bad("项目关联已改变");
  p.confirmedThreadIds=[...new Set([...(p.confirmedThreadIds||[]),threadId])];p.threads ||= {};
  p.threads[threadId] ||= {id:threadId,cwd:context.cwd,title:"新的工作",turns:[]};
  this.manager.write(data);
 }
 async attach(projectId,threadId){
  const p=this.get(projectId);await this.validate(p,threadId);
  const data=this.read();
  if(data.threads[threadId]&&data.threads[threadId].projectId!==p.id){
   const old=this.get(data.threads[threadId].projectId);
   if(old.workProjectId!==p.workProjectId||old.sourceId!==p.sourceId||old.account!==p.account||old.cwd!==p.cwd)throw bad("该会话已绑定其他项目");
   if(["starting","running","approval","stopping"].includes(data.threads[threadId].timing.status))throw bad("旧绑定仍有工作执行，请核对后重试");
   data.threads[threadId].projectId=p.id;this.write(data);
  }
  if(!data.threads[threadId])super.bindThread(p.id,threadId);
 }
 checkpoint(run,at){super.checkpoint(run,at);this.recordRun(run);}
 reconcile(projectId,threadId,turns){super.reconcile(projectId,threadId,turns);const t=this.read().threads[threadId];if(t?.timing?.turnId)this.recordRun({threadId,turnId:t.timing.turnId});}
 transition(run,status,options={}){
  super.transition(run,status,options);this.recordRun(run);
 }
 recordRun(run){
  const data=this.read(),thread=data.threads[run.threadId];
  if(!thread?.timing||!run.turnId)return;
  thread.workRuns ||= {};
  const prior=Object.values(thread.workRuns).filter(x=>x.turnId!==run.turnId).reduce((n,x)=>n+x.elapsedMs,0);
  thread.workRuns[run.turnId]={turnId:run.turnId,elapsedMs:Math.max(0,thread.timing.elapsedMs-prior),activeSince:thread.timing.activeSince,confirmedAt:thread.timing.confirmedAt,status:thread.timing.status};
  this.write(data);
 }
}
function create({manager,client=new AppServerClient(),...options}){
 const original=client.request.bind(client);
 client.request=(method,params,timeout)=>original(method,method==="initialize"?{...params,capabilities:{experimentalApi:true}}:params,timeout);
 const store=new WorkBoardStore({manager,...options});
 const routes=createRoutes({...options,client,projects:store,business:store,prefix:"/work-board/"});
 return {...routes,store,ownsThread:id=>store.ownsThread(id),async handle(req,res,pathname){
  if(!pathname.startsWith("/work-board/"))return false;
  if(!require("./codexHarness/index.cjs").isLocalRequest(req)){options.sendJson(res,403,{message:"请从本机页面访问"});return true;}
  try{
   if(pathname==="/work-board/attach"&&req.method==="POST"){
    const body=await options.readBody(req);await store.attach(body.projectId,body.threadId);options.sendJson(res,200,{ok:true});return true;
   }
   if(pathname==="/work-board/summary"&&req.method==="GET"){
    const id=new URL(req.url,"http://localhost").searchParams.get("id"),p=manager.read().projects.find(p=>p.id===id);
    if(!p)throw bad("找不到项目");
    const locals=Object.entries(store.read().threads).filter(([,t])=>store.get(t.projectId).workProjectId===id).map(([threadId,t])=>store.metricsRow(threadId,t));
    options.sendJson(res,200,require("./work-metrics.cjs").summarizeWork(p,locals,Date.now()));return true;
   }
   return await routes.handle(req,res,pathname);
  }catch(e){options.sendJson(res,e.httpStatus||500,{message:e.message});return true;}
 }};
}
module.exports=create;module.exports.resolveWorkTarget=resolveWorkTarget;module.exports.WorkBoardStore=WorkBoardStore;
