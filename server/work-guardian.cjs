'use strict';
const path=require('node:path');
const fs=require('node:fs');
const {createHash,randomUUID}=require('node:crypto');
const {scopeFor}=require('./bot-scope.cjs');
const {readSignals,conflict}=require('./guardian-signals.cjs');
const {normalized}=require('./codexHarness/project-store.cjs');
const norm=v=>normalized(v).replace(/^\\\\\?\\/,'');
const digest=parts=>createHash('sha256').update(JSON.stringify(parts)).digest('hex');
const interval=30000;
const waitingFreshness=2*60000,activeFreshness=10*60000;
function binding(desk,scope){
  const bots=desk.read().bots.filter(b=>/^egg\s*管家$/i.test(b.name));
  if(bots.length!==1)return;
  const bot=bots[0].id;
  const owner=desk.primary?.find(scope,bot),source=owner?.source;
  if(owner?.phase!=='ready'||!source?.projectId||!norm(source.cwd)||
    !/^eggist[ _-]*v2$/i.test(source.name.trim()))return;
  const profile=desk.profiles?.entry(scope,bot);
  if(!profile?.config.enabled||profile.deleted)return;
  return owner;
}
function belongs(t,owner){
  return t.id!==owner.id&&(t.projectId?t.projectId===owner.source.projectId:
    t.sourceId?t.sourceId===owner.source.projectId:norm(t.cwd)===norm(owner.source.cwd));
}
// One private execution set, independent of the user-facing waiting/running lanes.
function liveWorks(manager,activity,snapshot,owner,now=Date.now()){
  const live=new Map(),reserved=manager.primary.entries().ids;
  const waiting=new Set(snapshot.needs.map(w=>w.id));
  for(const {id} of [...snapshot.active,...snapshot.needs]){
    const t=activity.observed.get(id),e=t?.record?.event;
    if(!e?.turnId||e.state!=='running'||!belongs(t,owner)||!norm(t.cwd)||reserved.has(id))continue;
    const pending=waiting.has(id);
    if(pending){
      const since=t.flag==='waitingOnApproval'?t.since:e.askedAt||t.since;
      if(!(e.progressStart>since&&e.progressStart<=e.progressAt))continue;
    }
    const last=pending?e.progressAt:Math.max(e.progressAt||0,e.repliedAt||0,e.at);
    if(!Number.isFinite(last)||last>now||now-last>(pending?waitingFreshness:activeFreshness))continue;
    live.set(id,{...t,pending});
  }
  return live;
}
function location(hit){
  if(hit.kind==='target')return '双方计划修改同一文件中的同一函数';
  if(hit.kind==='intent')return hit.name+' 的需求方向相反';
  const name=/^[\w./\-\u4e00-\u9fa5]{1,120}$/.test(hit.name)?hit.name:'同一文件';
  return name+(hit.line?' 约第 '+hit.line+' 行重叠':' 有整文件变动');
}

class WorkGuardian{
  constructor(desk,activity){
    this.desk=desk;this.manager=desk.manager;this.activity=activity;
    this.cache=new Map();this.closed=false;
  }
  start(){
    // One local timer. The optional patrol never blocks these checks.
    this.timer=setInterval(()=>this.tick(),interval);
    this.timer.unref?.();
    this.initial=setTimeout(()=>this.tick(),800);
    this.initial.unref?.();
  }
  close(){
    this.closed=true;clearInterval(this.timer);clearTimeout(this.initial);
    this.patrol?.close();
    this.cache.clear();this.current=null;
  }
  tick(){
    if(this.closed)return;
    return this.pending??=this.check().catch(()=>{this.current=null;this.cache.clear();this.patrol?.cancel();})
      .finally(()=>{this.pending=null;});
  }
  view(snapshot){
    const current=this.current;
    if(!current||this.closed||Date.now()-current.at>interval*2.5)return;
    const {owner,alerts}=current;
    const active=liveWorks(this.manager,this.activity,snapshot,owner);
    const uncertain=new Set(snapshot.uncertain.map(w=>w.id));
    const ids=[];
    for(const t of this.activity.observed.values()){
      if(belongs(t,owner)&&!uncertain.has(t.id)&&(!active.has(t.id)||
        (t.record?.event?.turnId&&norm(t.cwd)&&!current.unreadable.has(t.id))))ids.push(t.id);
    }
    return {bot:owner.bot,ids:ids.sort(),patrol:this.patrol?.status,alerts:alerts.filter(a=>a.ids.every(id=>
      active.has(id)&&ids.includes(id)&&active.get(id).record.event.turnId===this.cache.get(id)?.turn))};
  }
  async check(){
    const {manager,activity,desk}=this;
    const disable=()=>{this.current=null;this.cache.clear();this.patrol?.cancel();};
    if(!manager.discovery||!desk.primary||!manager.primary.entries().rows.some(r=>r.phase==='ready'&&
      /^eggist[ _-]*v2$/i.test(r.source?.name?.trim())))return disable();
    const account=await manager.account(manager.discovery.client);
    const scope=scopeFor(manager,account),owner=binding(desk,scope);
    if(!owner||this.closed)return disable();
    if(this.current&&this.current.owner.scope!==scope)disable();
    const snapshot=await activity.snapshot();
    const live=liveWorks(manager,activity,snapshot,owner);
    for(const key of this.cache.keys())if(!live.has(key))this.cache.delete(key);
    const alerts=[],works=[],unreadable=new Set();
    for(const t of live.values()){
      const prior=this.cache.get(t.id);
      const signal=await readSignals(t,t.cwd,prior).catch(()=>null);
      if(!signal){this.cache.delete(t.id);unreadable.add(t.id);continue;}
      this.cache.set(t.id,signal);
      works.push({...t,signal});
    }
    // Earlier work has priority only for the overlapping section.
    works.sort((a,b)=>a.record.event.at-b.record.event.at||a.id.localeCompare(b.id));
    for(let i=0;i<works.length;i++)for(const other of works.slice(i+1)){
      const first=works[i];
      const hit=conflict(first.signal,other.signal);
      if(!hit||this.closed)continue;
      if(hit.kind!=='intent'&&norm(first.cwd)!==norm(other.cwd))continue;
      const pair=[first,other];
      const id=this.pairId(owner,pair);
      const reason=location(hit);
      const delivery=await this.coordinate(id,pair,reason,owner,account);
      if(!delivery)continue;
      alerts.push({id,ids:pair.map(w=>w.id),reason,delivery});
    }
    if(this.closed)return;
    // Retain an AI alert only for its original live pair. Local rules take priority.
    for(const previous of this.current?.alerts||[]){
      if(!previous.ai||alerts.some(a=>a.id===previous.id))continue;
      const pair=previous.ids.map(id=>works.find(w=>w.id===id));
      if(pair.every(Boolean)&&this.pairId(owner,pair)===previous.id)alerts.push(previous);
    }
    this.current={at:Date.now(),owner,alerts,unreadable};
    if(this.patrol){
      if(works.length<2)this.patrol.cancel();
      else void this.patrol.tick();
    }
  }
  pairId(owner,pair){
    return digest([owner.scope,owner.source.projectId,...pair.map(w=>[w.id,w.signal.turn])]);
  }
  async reportPatrol(pair,owner,account,reason){
    pair.sort((a,b)=>a.record.event.at-b.record.event.at||a.id.localeCompare(b.id));
    const id=this.pairId(owner,pair);
    const valid=()=>!this.closed&&this.current?.owner.id===owner.id&&this.current.owner.scope===owner.scope&&
      pair.every(w=>this.cache.get(w.id)?.turn===w.signal.turn)&&!this.current.alerts.some(a=>a.id===id);
    if(!valid()||!await this.stillActive(pair,owner,account))return;
    const delivery=await this.coordinate(id,pair,reason,owner,account,true);
    if(delivery&&valid())this.current.alerts.push({id,ids:pair.map(w=>w.id),reason,delivery,ai:true});
  }
  async stillActive(pair,owner,account,queue=false){
    const client=this.manager.discovery.client;
    if(this.closed||await this.manager.account(client)!==account||binding(this.desk,owner.scope)?.id!==owner.id)return false;
    const snapshot=await this.activity.snapshot(true);
    const live=liveWorks(this.manager,this.activity,snapshot,owner);
    for(const w of pair){
      const current=live.get(w.id);
      if(!current||current.record.event.turnId!==w.signal.turn||
         (queue&&(w.pending||current.pending)))return false;
    }
    return !this.closed;
  }
  async coordinate(id,pair,reason,owner,account,noQueue=false){
    const dir=path.join(this.manager.primary.dir,'guardian');
    const file=path.join(dir,id+'.json');
    // One claim per pair of turns, including across refresh, restart or two clients.
    // Only hashed identifiers and delivery states are kept on disk.
    if(!fs.existsSync(file)&&!await this.stillActive(pair,owner,account))return;
    try{
      fs.mkdirSync(dir,{recursive:true});
      if(!fs.lstatSync(dir).isDirectory())return ['failed','failed'];
      fs.writeFileSync(file,'[]',{flag:'wx'});
    }catch(e){
      if(e.code==='EEXIST'){
        try{
          const s=fs.lstatSync(file);
          if(s.isFile()&&s.nlink===1&&s.size<128){
            const previous=JSON.parse(fs.readFileSync(file,'utf8'));
            if(Array.isArray(previous)&&previous.length===2&&previous.every(x=>['sent','queued','failed'].includes(x)))return previous;
          }
        }catch{}
      }
      return ['failed','failed'];
    }
    const result=await Promise.all(pair.map(async(w,i)=>{
      const text='【EGG管家协调】与 Work '+pair[1-i].id+' 冲突，'+reason+'。'+
        (reason.includes('方向相反')?'请先保留争议部分，等待用户明确方向，其他部分照常推进。':
        i===0?'请先处理重叠部分，并保留另一方已有修改。':
        '请先做不重叠的部分，重读最新文件并与先开始的 Work 核对后再改重叠部分。')+
        '仅作冲突提醒，不新增任务或授权，无需回复。';
      const client=this.manager.discovery.client;
      try{
        if(this.closed||await this.manager.account(client)!==account||binding(this.desk,owner.scope)?.id!==owner.id)return 'failed';
        const input=[{type:'text',text,text_elements:[]}];
        try{
          const response=await client.call('turn/steer',{threadId:w.id,expectedTurnId:w.signal.turn,input},6000);
          return response?.turnId===w.signal.turn?'sent':'failed';
        }catch(e){
          // A separate desktop process can own the active turn. Do not retry
          // unknown delivery, resume a session, or create a replacement turn.
          if(noQueue||e.code==='TIMEOUT'||!(e.code===-32601||/not loaded|not found in memory|thread not found/i.test(e.message)))return 'failed';
          // Never enqueue a follow-up that could wake a blocked turn later.
          if(!await this.stillActive(pair,owner,account,true))return 'failed';
          const queued=await client.request('thread/queue/add',{threadId:w.id,clientUserMessageId:randomUUID(),input});
          return queued?.queuedSubmission?.id?'queued':'failed';
        }
      }catch{return 'failed';}
    }));
    try{
      const s=fs.lstatSync(file);
      if(s.isFile()&&s.nlink===1)fs.writeFileSync(file,JSON.stringify(result));
    }catch{}
    return result;
  }
}
module.exports={WorkGuardian,belongs,binding,liveWorks};
