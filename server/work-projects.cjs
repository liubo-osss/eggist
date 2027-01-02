"use strict";
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {createHash,randomUUID} = require("node:crypto");
const {AppServerClient} = require("./codexHarness/app-server-client.cjs");
const {normalized} = require("./codexHarness/project-store.cjs");
const {messagesFor} = require("./codexHarness/history.cjs");
const localRequest = require("./codexHarness/index.cjs").isLocalRequest;
const bad = (message,status=400)=>Object.assign(Error(message),{httpStatus:status});
const hash = value=>createHash("sha256").update(value).digest("hex");

const {ProjectDiscovery,desktopMembership}=require("./work-project-discovery.cjs");
const directory=require("./work-directory.cjs");
const HOST=hash(os.hostname()+":"+path.resolve(process.env.CODEX_HOME||path.join(os.homedir(),".codex")));
class WorkProjects {
  constructor({dir=process.env.EGGIST_DATA_DIR || path.join(os.homedir(),".eggist"),client=new AppServerClient(),discover,hints,codexHome,membership}={}) {
    this.file=path.join(dir,"work-projects.jsonl");this.client=client;this.pending=null;this.previews=new Map();
    this.codexHome=codexHome;
    this.membership=membership||(()=>hints?{hints:hints(),owners:new Map(),blocked:new Set()}:desktopMembership(codexHome));
    this.primary=new (require('./bot-primary.cjs').PrimaryIndex)(path.join(dir,'bot-sessions'));
    this.discovery=discover?null:new ProjectDiscovery();
    this.discover=discover||(()=>this.discovery.list());
  }
  hostIdentity(){return HOST;}
  read(ranges) {
    if(!fs.existsSync(this.file))return {version:1,projects:[]};
    const data=require("./jsonl.cjs").read(this.file,ranges);
    if(data.version!==1 || !Array.isArray(data.projects))throw bad("WORK 项目存档无法读取，已保留原文件",500);
    return data;
  }
  write(data) {
    require("./jsonl.cjs").write(this.file,data);
  }
  revision(){
    const stat=fs.statSync(this.file,{throwIfNoEntry:false,bigint:true});
    const native=this.primary.revision();
    return (stat?[stat.ino,stat.mtimeNs,stat.size].join(":"):"")+(native?'@'+native:'');
  }
  // Build once from the checksum-verified snapshot. Writers still read a private full copy.
  index(){
    const rev=this.revision();
    if(this.cachedIndex?.rev===rev)return this.cachedIndex.projects;
    const ranges=new WeakMap(),sources=new WeakMap();
    const {summarize}=require('./agent-desk.cjs');
    const projects=this.read(ranges).projects;
    const reserved=this.primary.entries().ids;
    projects.forEach((p,i)=>{
      for(const [id,t] of Object.entries(p.threads||{})){
        if(reserved.has(id)){delete p.threads[id];continue;}
        const field=t.messages?.length?'messages':'turns';
        const values=t[field]||[],range=ranges.get(values);
        sources.set(t,range&&!range.fragmented&&range.count===values.length?
          {range,field,path:JSON.stringify(['projects',String(i),'threads',id,field])}:{values,field});
        t.summary=summarize(t,p);
        t.synced=!!t.turns&&(t.projectionVersion===2||(!t.turns.length&&!!t.messages?.length));
        delete t.messages;delete t.turns;
      }
    });
    if(rev!==this.revision())throw bad('工作记录已更新，请刷新',409);
    this.cachedIndex={rev,projects,sources};
    return projects;
  }
  indexedMessages(thread){
    const {rev,sources}=this.cachedIndex;
    const source=sources.get(thread);
    if(!source||rev!==this.revision())throw bad('工作记录已更新，请刷新',409);
    const {range,field}=source,values=source.values||[];
    if(range){
      for(const line of require('./jsonl.cjs').lines(this.file,range.start,range.end)){
        const row=JSON.parse(line);
        if(row.path.pop()!==String(values.length)||JSON.stringify(row.path)!==source.path)
          throw bad('原工作记录已变化',409);
        values.push(row.value);
      }
      if(values.length!==range.count||rev!==this.revision())throw bad('原工作记录已变化',409);
    }
    return field==='messages'?values:messagesFor(values);
  }
  list() {
    return this.index().map(p=>({...p,threads:undefined,count:Object.keys(p.threads || {}).length}));
  }
  async account(client=this.client) {
    const {account}=await client.call("account/read",{});
    if(!account)throw bad("Codex 尚未登录，请在 Codex 中登录后重试",503);
    const identity=account.accountId || account.email;
    if(!identity)throw bad("无法确认当前 Codex 账号，暂不同步会话",503);
    return hash(identity);
  }
  async quota() {
    if(!this.quotaRequest){
      this.quotaRequest=this.readQuota().finally(()=>{this.quotaRequest=null;});
    }
    return this.quotaRequest;
  }
  async readQuota() {
    try {
      const result=await this.client.call("account/rateLimits/read",{excludeResetCreditDetails:true},12000);
      const snapshot=result?.rateLimitsByLimitId?.codex ?? result?.rateLimits;
      // Do not substitute a model-specific bucket or a different account's data.
      if(!snapshot || (snapshot.limitId && snapshot.limitId!=="codex"))return {usedPercent:null};
      const window=snapshot.primary ?? snapshot.secondary;
      const percent=window?.usedPercent, minutes=window?.windowDurationMins;
      if(!Number.isInteger(percent)||percent<0||percent>100)return {usedPercent:null};
      return {usedPercent:percent,windowMinutes:Number.isSafeInteger(minutes)&&minutes>0?minutes:null};
    }catch{
      return {usedPercent:null};
    }
  }
  async health() {
    try{await this.account();return {connected:true,version:this.client.runtime?.version || ""};}
    catch(e){return {connected:false,message:e.message};}
  }
  async threads({forUsage=false}={}) {
    const reserved=this.primary.entries().ids;
    const sourceKinds=["cli","vscode","exec","appServer"];
    if(forUsage)sourceKinds.push("subAgentThreadSpawn");
    const all=new Map();
    for(const archived of [false,true]){
      let cursor;const seen=new Set();
      do{
        const r=await this.client.call("thread/list",{limit:100,currentAccountOnly:true,archived,sortKey:"recency_at",useStateDbOnly:true,modelProviders:[],
          sourceKinds,...(cursor?{cursor}:{})});
        for(const t of r.data || [])if(!t.ephemeral && (forUsage||(!reserved.has(t.id)&&normalized(t.cwd))))all.set(t.id,{...t,archived});
        cursor=r.nextCursor;
        if(cursor && seen.has(cursor))throw bad("Codex 会话分页异常，请重试",502);
        seen.add(cursor);
      }while(cursor);
    }
    return [...all.values()];
  }
  async candidates() {
    const account=await this.account(),[projects,threads]=await Promise.all([this.discover(),this.threads()]),linked=this.index();
    if(this.discovery&&await this.account(this.discovery.client)!==account)throw bad("项目目录账号不一致，请重新连接",409);
    if(await this.account()!==account)throw bad("账号已切换，请重新读取",409);
    return {account,warning:"历史会话缺少项目归属时，需要预览确认。",projects:projects.map(p=>({
      ...p,threads:threads.filter(t=>t.projectId===p.id),key:hash(account+":"+HOST+":"+p.id),
      linked:linked.some(l=>l.account===account&&l.host===HOST&&l.sourceId===p.id&&l.connected)
    })),allThreads:threads};
  }
  async preview(keys,extraRoots={}) {
    if(!Array.isArray(keys)||!keys.length)throw bad("请选择项目");
    const c=await this.candidates(),chosen=c.projects.filter(p=>keys.includes(p.key));
    if(chosen.length!==new Set(keys).size)throw bad("项目列表已变化，请重新选择");
    const saved=this.index(),state=this.membership(),hints=state.hints;
    const resolve=directory.membership(c,directory.projectRows(this,c),state);
    const projects=chosen.map(p=>{
      const hint=hints.find(h=>h.id===p.id)||{};
      const extra=extraRoots[p.key]||[];
      if(!Array.isArray(extra)||extra.length>30||extra.some(r=>!normalized(r)))throw bad("历史目录必须是本机绝对路径");
      const roots=[...new Set([...p.roots,...(hint.roots||[]),...saved.filter(l=>l.account===c.account&&l.host===HOST&&l.sourceId===p.id).flatMap(l=>l.historicalRoots||[]),...extra])];
      const threads=c.allThreads.flatMap(t=>{
        const match=resolve(t);
        if(match.blocked||match.owner&&match.owner!==p.id)return [];
        if(!match.owner&&!match.options?.includes(p.id)&&!roots.some(r=>normalized(r)===normalized(t.cwd))&&!(hint.threadIds||[]).includes(t.id))return [];
        return [{...t,ambiguous:match.options?.length>1,catalogOnly:match.basis==='desktop'}];
      });
      const merges=saved.filter(l=>l.account===c.account&&(!l.host||l.host===HOST)&&(l.sourceId!==p.id||!l.host)&&
        (l.roots||[l.cwd]).some(r=>roots.some(x=>normalized(x)===normalized(r))));
      return {...p,historicalRoots:roots,threads:threads.map(t=>({...t,confirmed:t.projectId===p.id,locallyConfirmed:saved.some(l=>l.account===c.account&&l.host===HOST&&l.sourceId===p.id&&(l.confirmedThreadIds||[]).includes(t.id)),stored:saved.some(l=>l.account===c.account&&(!l.host||l.host===HOST)&&l.threads?.[t.id])})),
        merges:merges.map(l=>({id:l.id,name:l.name,cwd:l.cwd,count:Object.keys(l.threads||{}).length,unknownHost:!l.host}))};
    });
    const token=randomUUID(),snapshot={account:c.account,projects,expires:Date.now()+15*60000};
    for(const [k,v] of this.previews)if(v.expires<Date.now())this.previews.delete(k);
    if(this.previews.size>30)this.previews.delete(this.previews.keys().next().value);
    this.previews.set(token,snapshot);
    return {token,projects:projects.map(p=>({...p,threads:p.threads.map(t=>({id:t.id,title:t.name||t.preview||"未命名会话",cwd:t.cwd,archived:t.archived,confirmed:t.confirmed,ambiguous:t.ambiguous,catalogOnly:t.catalogOnly,locallyConfirmed:t.locallyConfirmed,stored:t.stored}))}))};
  }
  async turns(threadId) {
    let cursor;const chunks=[],seen=new Set();
    do{
      let r;
      for(let attempt=0;attempt<3;attempt++){
        try{
          r=await this.client.call("thread/turns/list",{threadId,limit:1,itemsView:"full",sortDirection:"asc",...(cursor?{cursor}:{})},60000);
          break;
        }catch(e){
          if(attempt===2||!(e.code==="TIMEOUT"||/连接已结束/.test(e.message)))throw e;
        }
      }
      chunks.push(...r.data || []);cursor=r.nextCursor;
      if(cursor && seen.has(cursor))throw bad("Codex 正文分页异常",502);
      seen.add(cursor);
    }while(cursor);
    return chunks;
  }
  // Load and commit once per refresh, even for a catalog with many projects.
  commitUpdates(updates) {
    if(!updates.length)return;
    const current=this.read();let changed=false;
    for(const {project,patch,threads} of updates){
      const target=current.projects.find(p=>p.id===project.id&&p.generation===project.generation);
      if(!target)continue;
      Object.assign(target,patch);
      if(threads)target.threads={...target.threads,...threads};
      changed=true;
    }
    if(changed)this.write(current);
  }
  async syncOne(project,candidate,account,updates) {
    if(project.account!==account)throw bad("Codex 账号已切换，保留原账号的本地存档");
    const threads={};let failure="";
    for(const t of candidate.threads){
      const old=project.threads?.[t.id];
      const complete=old&&old.updatedAt===t.updatedAt&&old.archived===t.archived&&old.status?.type!=='active'&&t.status?.type!=='active'&&old.synced;
      const native=typeof old?.rollout==='string'&&old.rollout.startsWith('sessions/')&&!old.rollout.includes('..')&&fs.existsSync(path.join(path.dirname(this.file),old.rollout));
      // Legacy non-UUID records cannot have a native rollout. Their complete
      // projection is sufficient until the source changes.
      if(complete&&(native||!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(t.id)))continue;
      try{
        const {thread}=await this.client.call("thread/read",{threadId:t.id,includeTurns:false});
        if((thread.projectId&&thread.projectId!==project.sourceId)||thread.id!==t.id || normalized(thread.cwd)!==normalized(t.cwd) || thread.ephemeral)throw bad("会话目录不匹配");
        const originalTurns=await this.turns(t.id);
        const mediaOptions={media:ref=>new (require("./content-media.cjs").MediaStore)(path.dirname(this.file)).resolve(ref,{owner:"work:"+t.id,roots:candidate.roots||[],trusted:true})};
        const turns=require("./codexHarness/history.cjs").compactTurns(originalTurns,mediaOptions);
        const rollout=await require("./rollouts.cjs").capture(path.dirname(this.file),thread);
        threads[t.id]={rollout,id:t.id,title:thread.name || t.name || t.preview || "未命名会话",cwd:t.cwd,
          updatedAt:t.updatedAt,status:t.status,archived:t.archived,turns,projectionVersion:2,messages:messagesFor(turns,mediaOptions)};
      }catch(e){failure="会话「"+(t.name||t.preview||t.id).slice(0,60)+"」未更新："+e.message;}
    }
    if(await this.account()!==account)throw bad("同步期间账号已切换，未写入本次结果",409);
    const patch={pendingCount:candidate.pendingCount||0,name:candidate.name,roots:candidate.roots,cwd:candidate.roots[0]||"",error:failure||candidate.conflict||""};
    if(!Object.keys(threads).length && Object.entries(patch).every(([k,v])=>JSON.stringify(project[k])===JSON.stringify(v)))return;
    patch.checkedAt=new Date().toISOString();
    if(!failure)patch.syncedAt=patch.checkedAt;
    const update={project,patch,threads};
    if(updates)updates.push(update);else this.commitUpdates([update]);
  }
  async refresh() {
    if(this.pending)return this.pending;
    this.pending=(async()=>{
      const c=await this.candidates(),updates=[];
      const resolve=directory.membership(c,directory.projectRows(this,c),this.membership());
      for(const p of this.index().filter(p=>p.connected)){
        const candidate=p.host===HOST&&c.projects.find(x=>x.id===p.sourceId);
        if(candidate){
          const confirmed=new Set(p.confirmedThreadIds||[]);
          const catalogOnly=new Set(p.catalogOnlyIds||[]);
          candidate.pendingCount=c.allThreads.filter(t=>{
            const match=resolve(t);
            return !t.projectId&&!confirmed.has(t.id)&&!match.blocked&&(!match.owner||match.basis==='directory'&&match.owner===p.sourceId)&&
              (p.historicalRoots||candidate.roots).some(r=>normalized(r)===normalized(t.cwd));
          }).length;
          const conflicts=c.allThreads.filter(t=>confirmed.has(t.id)&&t.projectId&&t.projectId!==p.sourceId);
          candidate.threads=c.allThreads.filter(t=>t.projectId===p.sourceId||(!t.projectId&&confirmed.has(t.id)&&!catalogOnly.has(t.id)&&resolve(t).owner===p.sourceId));
          if(conflicts.length)candidate.conflict="部分会话的官方归属已变化，已暂停这些会话的同步";
        }
        try{
          if(!candidate)throw bad(p.account!==c.account?"账号已切换，保留原账号存档":"项目尚未核对当前主机或当前不可见，请重新导入关联");
          await this.syncOne(p,candidate,c.account,updates);
        }catch(e){
          if(p.error!==e.message)updates.push({project:p,patch:{error:e.message}});
        }
      }
      if(updates.length&&await this.account()!==c.account)throw bad("同步期间账号已切换，未写入本次结果",409);
      this.commitUpdates(updates);
      return this.list();
    })().finally(()=>{this.pending=null;});
    return this.pending;
  }
  async import(keys,selection) {
    if(this.pending)await this.pending.catch(()=>{});
    const preview=selection&&this.previews.get(selection.token);
    if(!preview||preview.expires<Date.now())throw bad("请先预览会话，预览有效期为 15 分钟");
    const c=await this.candidates();
    if(c.account!==preview.account)throw bad("账号已切换，请重新预览",409);
    if(!Array.isArray(keys)||!keys.length||new Set(keys).size!==keys.length)throw bad("请选择项目");
    const resolve=directory.membership(c,directory.projectRows(this,c),this.membership());
    const choices=keys.map(key=>{
      const old=preview.projects.find(p=>p.key===key),now=c.projects.find(p=>p.key===key);
      if(!old||!now||JSON.stringify(old.roots)!==JSON.stringify(now.roots)||old.name!==now.name)throw bad("项目已变化，请重新预览",409);
      const ids=selection.threadIds?.[key]||[],mergeIds=selection.mergeIds?.[key]||[];
      if(!Array.isArray(ids)||!Array.isArray(mergeIds))throw bad("选择格式无效");
      const selected=old.threads.filter(t=>ids.includes(t.id)||t.confirmed);
      if(ids.some(id=>!old.threads.some(t=>t.id===id))||mergeIds.some(id=>!old.merges.some(m=>m.id===id)))throw bad("选择超出预览范围");
      for(const t of selected){
        const fresh=c.allThreads.find(x=>x.id===t.id);
        if(!fresh||(fresh.projectId&&fresh.projectId!==now.id)||normalized(fresh.cwd)!==normalized(t.cwd))throw bad("会话归属或目录已变化，请重新预览",409);
        const match=resolve(fresh);
        if(match.blocked||match.owner&&match.owner!==now.id||match.basis==='desktop'||match.options?.length>1&&!t.ambiguous)throw bad("会话归属已变化，请重新预览",409);
      }
      return {now,historicalRoots:old.historicalRoots,ids:selected.map(t=>t.id),mergeIds};
    });
    const data=this.read(),revision=this.revision(),claims=new Map();
    for(const {now,ids,mergeIds} of choices){
      for(const id of ids){
        if(claims.has(id)&&claims.get(id)!==now.id)throw bad("同一条会话被选入多个项目，请调整选择");
        claims.set(id,now.id);
        if(data.projects.some(p=>p.connected&&p.account===c.account&&p.host===HOST&&p.sourceId!==now.id&&!mergeIds.includes(p.id)&&(p.confirmedThreadIds||[]).includes(id)))throw bad("会话已关联其他项目，请先解除关联");
      }
    }
    if(choices.some(({now,ids})=>preview.projects.find(p=>p.id===now.id).threads.some(t=>t.ambiguous&&ids.includes(t.id))))throw bad("请在 AGENT 的待确认列表中选择归属");
    if(fs.existsSync(this.file))fs.copyFileSync(this.file,this.file+"."+Date.now()+"."+randomUUID()+".bak");
    for(const {now:p,historicalRoots,ids,mergeIds} of choices){
      let target=data.projects.find(x=>x.account===c.account&&x.host===HOST&&x.sourceId===p.id);
      if(!target){target={id:randomUUID(),threads:{},confirmedThreadIds:[]};data.projects.push(target);}
      for(const id of mergeIds){
        const old=data.projects.find(x=>x.id===id);
        if(!old||old.account!==c.account||(old.host&&old.host!==HOST))throw bad("旧关联已变化，请重新预览");
        Object.assign(target.threads,Object.fromEntries(Object.entries(old.threads||{}).filter(([id])=>!target.threads[id])));
        target.confirmedThreadIds.push(...Object.keys(old.threads||{}));
        data.projects=data.projects.filter(x=>x.id!==old.id);
      }
      target.confirmedThreadIds=[...new Set([...target.confirmedThreadIds,...ids])];
      Object.assign(target,{historicalRoots,name:p.name,roots:p.roots,cwd:p.roots[0]||"",sourceId:p.id,account:c.account,host:HOST,connected:true,generation:randomUUID()});
    }
    if(await this.account()!==c.account)throw bad("账号已切换，未写入结果",409);
    if(this.previews.get(selection.token)!==preview)throw bad("本地记录已变化，请重新预览",409);
    if(this.revision()!==revision)throw bad("存档已更新，请重新预览",409);
    this.write(data);this.previews.delete(selection.token);
    await this.refresh();return this.list();
  }
  projectFolders(roots,primary) {
    if(!Array.isArray(roots)||!roots.length||roots.length>30||roots.some(r=>!normalized(r)))throw bad("请选择 1 到 30 个本机文件夹");
    const unique=[...new Map(roots.map(r=>[normalized(r),path.resolve(r)])).values()];
    for(const r of unique)if(!fs.statSync(r,{throwIfNoEntry:false})?.isDirectory())throw bad("目录不存在，请重新选择文件夹");
    const main=primary||unique[0],index=unique.findIndex(r=>normalized(r)===normalized(main));
    if(index<0)throw bad("主工作目录必须在项目文件夹列表中");
    return [unique[index],...unique.filter((_,i)=>i!==index)];
  }
  create(name,cwd,roots,primary) {
    if(typeof name!=="string"||!name.trim()||name.length>120)throw bad("请填写项目名称");
    roots=this.projectFolders(roots||[cwd],primary);
    const data=this.read();
    if(data.projects.some(p=>normalized(p.cwd)===normalized(roots[0])))throw bad("这个主工作目录已经在 WORK 项目中");
    data.projects.push({id:randomUUID(),name:name.trim(),cwd:roots[0],roots,primaryRoot:roots[0],connected:false,generation:randomUUID(),threads:{}});
    data.lastPickerRoot=roots[0];this.write(data);return this.list();
  }
  update(id,name,roots,primary) {
    const data=this.read(),p=data.projects.find(p=>p.id===id);
    if(!p)throw bad("找不到项目",404);
    if(p.account||p.sourceId)throw bad("这是 Codex 导入项目，请在 Codex 修改其名称和目录");
    if(typeof name!=="string"||!name.trim()||name.length>120)throw bad("请填写项目名称");
    roots=this.projectFolders(roots,primary);
    if(data.projects.some(q=>q.id!==id&&normalized(q.cwd)===normalized(roots[0])))throw bad("这个主工作目录已经在 WORK 项目中");
    Object.assign(p,{name:name.trim(),roots,cwd:roots[0],primaryRoot:roots[0],generation:randomUUID()});
    data.lastPickerRoot=roots[0];this.write(data);this.previews.clear();return this.list();
  }
  disconnect(id) {
    const data=this.read(),p=data.projects.find(p=>p.id===id);
    if(!p)throw bad("找不到项目",404);
    p.connected=false;p.generation=randomUUID();p.error="";this.write(data);return this.list();
  }
  remove(id) {
    const data=this.read();
    if(!data.projects.some(p=>p.id===id))throw bad("找不到项目",404);
    data.projects=data.projects.filter(p=>p.id!==id);
    this.write(data);
    this.previews.clear();
    return this.list();
  }
}

module.exports=function({sendJson,readBody,picker=require("./folder-picker.cjs"),...options}){
  const manager=new WorkProjects(options),pickControllers=new Set();
  const usage=new (require('./work-usage.cjs').WorkUsage)(manager,options.codexHome);
  const desk=new (require('./agent-desk.cjs').AgentDesk)(manager);
  const activity=new (require('./codex-activity.cjs').CodexActivity)(manager.discovery,undefined,manager.primary);
  const guardian=new (require('./work-guardian.cjs').WorkGuardian)(desk,activity);
  guardian.patrol=new (require('./guardian-patrol.cjs').GuardianPatrol)(guardian);
  guardian.start();
  manager.isHandingOff=()=>desk.sending.size>0||!!guardian.pending||!!guardian.patrol.pending;
  const timer=setInterval(()=>{try{if(manager.list().some(p=>p.connected))manager.refresh().catch(()=>{});}catch{}},60000);timer.unref();
  return {manager,desk,close(){guardian.close();for(const controller of pickControllers)controller.abort();clearInterval(timer);manager.client.close();manager.discovery?.close();},async handle(req,res,pathname){
    if(!pathname.startsWith("/work-projects"))return false;
    if(!localRequest(req)){sendJson(res,403,{message:"请从本机 Eggist 页面访问 WORK 项目"});return true;}
    res.setHeader("Cache-Control","no-store");
    try{
      const body=req.method==="POST"?await readBody(req):{};
      let result;
      if(req.method==="GET"&&pathname==="/work-projects/activity"){
        res.setHeader('Cache-Control','no-store');
        const snapshot=manager.primary.project(await activity.snapshot());
        result={...snapshot,guardian:guardian.view(snapshot)};
      }
      else if(req.method==="POST"&&pathname==="/work-projects/read-completed"){
        if(req.headers['content-type']?.split(';')[0]!=='application/json'||!req.headers.origin)throw bad("请在本机页面确认操作",403);
        result=await activity.readCompleted(body.entries);
      }
      else if(req.method==="GET"&&pathname==="/work-projects/desk")result=desk.snapshot(new URL(req.url,"http://localhost").searchParams.get('revision'));
      else if(req.method==="POST"&&pathname==="/work-projects/desk"){
        if(req.headers['content-type']?.split(';')[0]!=='application/json'||!req.headers.origin)throw bad("请在本机页面确认操作",403);
        result=await desk.change(body);
      }
      else if(req.method==="GET"&&pathname==="/work-projects/quota")result=await manager.quota();
      else if(req.method==="GET"&&pathname==="/work-projects/usage"){
        try{
          const query=new URL(req.url||pathname,'http://localhost').searchParams;
          if(query.has('scope'))result={scope:(await usage.identity()).scope};
          else{
            const cached=query.has('refresh')?null:await usage.preview();
            if(query.has('warm')){
              if(!cached)void usage.snapshot().catch(()=>{});
              result={ready:!!cached};
            }else result=cached||await usage.snapshot();
          }
        }
        catch{throw bad("暂时无法读取本周账单，请检查 Codex 登录状态后重试",503);}
      }
      else if(req.method==="GET"&&pathname==="/work-projects/directory"){
        result=await directory.directory(manager);
        if(new URL(req.url,"http://localhost").searchParams.has('counts')){
          result={scope:result.scope,projects:result.projects.map(({sourceId,count,pending,stored,items})=>({sourceId,count,pending,stored,updatedAt:items[0]?.updatedAt||0}))};
        }
      }
      else if(req.method==="POST"&&["/work-projects/record","/work-projects/confirm"].includes(pathname)){
        if(!req.headers.origin||req.headers['content-type']?.split(';')[0]!=='application/json')throw bad('请在本机 AGENT 页面操作',403);
        result=await (pathname.endsWith('/record')?directory.read:directory.confirm)(manager,body);
      }
      else if(req.method==="GET"&&pathname==="/work-projects")result={projects:manager.list()};
      else if(req.method==="POST"&&pathname==="/work-projects/chat"){
        result=await require("./work-reader.cjs").query(manager,body);
      }
      else if(req.method==="POST"&&pathname==="/work-projects/pick-folders"){
        if(body.initial&&(!normalized(body.initial)||!fs.statSync(body.initial,{throwIfNoEntry:false})?.isDirectory()))throw bad("初始目录不存在");
        if(body.ownerToken&&!/^[a-f0-9]{32}$/.test(body.ownerToken))throw bad("窗口标识无效");
        const last=manager.read().lastPickerRoot;
        const initial=body.initial||(last&&fs.statSync(last,{throwIfNoEntry:false})?.isDirectory()?last:"");
        const controller=new AbortController();pickControllers.add(controller);
        const cancel=()=>{if(!res.writableEnded)controller.abort();};res.once("close",cancel);
        try{const roots=await picker({initial,ownerToken:body.ownerToken||"",signal:controller.signal});
          result={cancelled:!roots.length,roots:roots.length?manager.projectFolders(roots):[]};
        }finally{pickControllers.delete(controller);res.removeListener("close",cancel);}
      }
      else if(req.method==="GET"&&pathname==="/work-projects/health")result=await manager.health();
      else if(req.method==="GET"&&pathname==="/work-projects/candidates"){
        const c=await manager.candidates();result={warning:c.warning,projects:c.projects.map(p=>({key:p.key,name:p.name,roots:p.roots,count:p.threads.length,linked:p.linked,otherSource:p.metadata?.["codex.chatGptBacking"]==="true"}))};
      }else if(req.method==="GET"&&pathname==="/work-projects/archive"){
        const id=new URL(req.url,"http://localhost").searchParams.get("id");
        const current=manager.index().find(p=>p.id===id);
        if(!current||((current.account||current.sourceId)&&(current.host!==HOST||current.account!==await manager.account())))throw bad("找不到当前账号的项目",404);
        const p=manager.read().projects.find(p=>p.id===id);
        if(!p)throw bad("找不到项目",404);
        for(const reserved of manager.primary.entries().ids)delete p.threads[reserved];
        result={project:{...p,threads:Object.fromEntries(Object.entries(p.threads||{}).map(([id,t])=>[id,{...t,messages:t.turns?.length?messagesFor(t.turns,{media:ref=>{const cached=(t.messages||[]).flatMap(m=>[...(m.attachments||[]),...(m.parts||[]).filter(p=>p.image).map(p=>p.image)]).find(a=>a.resourceId&&ref.path&&a.sourcePath===ref.path);return cached||new (require("./content-media.cjs").MediaStore)(path.dirname(manager.file)).resolve(ref,{owner:"work:"+id});}}):t.messages}]))}};
      }else if(req.method==="POST"&&pathname==="/work-projects/preview")result=await manager.preview(body.keys,body.extraRoots);
      else if(req.method==="POST"&&pathname==="/work-projects/import")result={projects:await manager.import(body.keys,body)};
      else if(req.method==="POST"&&pathname==="/work-projects/refresh")result={projects:await manager.refresh()};
      else if(req.method==="POST"&&pathname==="/work-projects/create")result={projects:manager.create(body.name,body.cwd,body.roots,body.primaryRoot)};
      else if(req.method==="POST"&&pathname==="/work-projects/update")result={projects:manager.update(body.id,body.name,body.roots,body.primaryRoot)};
      else if(req.method==="POST"&&pathname==="/work-projects/disconnect")result={projects:manager.disconnect(body.id)};
      else if(req.method==="POST"&&pathname==="/work-projects/delete")result={projects:manager.remove(body.id)};
      else throw bad("未知 WORK 项目操作",404);
      sendJson(res,200,result);
    }catch(e){sendJson(res,e.httpStatus||500,{message:e.message});}
    return true;
  }};
};
module.exports.WorkProjects=WorkProjects;
