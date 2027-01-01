'use strict';
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {projectLabel}=require('./codex-activity.cjs');

const weekMinutes=7*24*60;
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const safeNumber=value=>Number.isSafeInteger(value)&&value>=0;
const label=value=>typeof value==='string'?value.trim().slice(0,180):'';
const unavailable=message=>Object.assign(Error(message),{httpStatus:503});

function weeklyWindow(result,now){
  const bucket=result?.rateLimitsByLimitId?.codex??result?.rateLimits;
  if(!bucket||bucket.limitId&&bucket.limitId!=='codex')return null;
  for(const w of [bucket.primary,bucket.secondary]){
    if(w?.windowDurationMins!==weekMinutes||!Number.isFinite(w.usedPercent)||w.usedPercent<0||
      w.usedPercent>100||!safeNumber(w.resetsAt))continue;
    const resetsAt=w.resetsAt*1000,startAt=resetsAt-weekMinutes*60000;
    if(startAt<=now&&now<resetsAt)return {usedPercent:w.usedPercent,startAt,resetsAt};
  }
  return null;
}

// Skip large message/image lines without ever buffering a whole conversation.
async function readUsage(file,size,thread,period){
  const maxLine=65536,seen=new Set();
  const samples=[],events=[];
  let previous=null,roots=[],carry=null,oversized=false,futureAt=Infinity;
  function consume(line){
    if(!line.length||line.length>maxLine)return;
    const prefix=line.subarray(0,200);
    if(!prefix.includes('"token_usage_record"')&&!prefix.includes('"token_count"')&&!prefix.includes('"session_meta"'))return;
    let row;
    try{row=JSON.parse(line.toString('utf8'));}catch{return;}
    const p=row?.payload;
    if(!p)return;
    if(row.type==='session_meta'){
      if(p.id===thread.id&&Array.isArray(p.runtime_workspace_roots))roots=p.runtime_workspace_roots.filter(r=>typeof r==='string').slice(0,64);
      return;
    }
    const at=Date.parse(row.timestamp);
    if(!Number.isFinite(at)||at>=period.resetsAt)return;
    if(at>period.asOf){futureAt=Math.min(futureAt,at);return;}
    if(thread.forkedFromId&&at<thread.createdAt*1000)return;
    if(row.type==='event_msg'&&p.type==='token_count'&&p.rate_limits?.limit_id==='codex'){
      for(const w of [p.rate_limits.primary,p.rate_limits.secondary]){
        if(w?.window_minutes!==weekMinutes||!safeNumber(w.resets_at)||!Number.isFinite(w.used_percent)||
          w.used_percent<0||w.used_percent>100)continue;
        const reset=w.resets_at*1000;
        if(reset>at&&reset-at<=weekMinutes*60000+3600000)samples.push({at,reset,percent:w.used_percent});
      }
    }
    if(row.type==='token_usage_record'){
      // usage is per response. Turn/thread counters, cache hits and reasoning are already included.
      if(p.thread_id!==thread.id||!safeNumber(p.usage?.total_tokens))return;
      const key=p.response_id||[p.turn_id,at,p.thread_token_usage?.total_tokens,p.usage.total_tokens].join(':');
      if(!seen.has(key)){seen.add(key);events.push({at,tokens:p.usage.total_tokens});}
    }else if(row.type==='event_msg'&&p.type==='token_count'&&p.info){
      const total=p.info.total_token_usage?.total_tokens,last=p.info.last_token_usage?.total_tokens;
      if(!safeNumber(total)||total===previous)return;
      const diff=previous===null?0:Math.max(0,total-previous);
      previous=total;
      events.push({at,tokens:safeNumber(last)?last:diff,legacy:true});
    }
  }
  const input=fs.createReadStream(file,{highWaterMark:256*1024,end:size-1});
  for await(const chunk of input){
    let start=0;
    while(start<chunk.length){
      const eol=chunk.indexOf(10,start);
      const part=chunk.subarray(start,eol<0?chunk.length:eol);
      if(!oversized&&(carry?.length||0)+part.length<=maxLine){
        const line=carry?Buffer.concat([carry,part]):part;
        if(eol<0)carry=Buffer.from(line);
        else consume(line);
      }else oversized=true;
      if(eol<0)break;
      carry=null;oversized=false;start=eol+1;
    }
  }
  if(carry&&!oversized)consume(carry);
  return {events,roots,futureAt,samples};
}

function inside(dir,file){
  const normalize=s=>process.platform==='win32'?s.replace(/^\\\\\?\\(?=[a-z]:\\)/i,''):s;
  const rel=path.relative(normalize(dir),normalize(file));
  return !!rel&&!rel.startsWith('..')&&!path.isAbsolute(rel);
}

function groupUsage(threads,results,official,linked){
  const projects=new Map(),known=new Map(),members=new Map(),groups=new Map();
  for(const p of official)if(p.id)projects.set(p.id,{...p,roots:p.roots||[]});
  for(const p of linked){
    if(!p.sourceId)continue;
    const source=projects.get(p.sourceId);
    projects.set(p.sourceId,{id:p.sourceId,name:p.name||source?.name,roots:source?.roots||p.roots||[],linkedId:p.id});
    for(const [id,work] of Object.entries(p.threads||{})){
      if(!members.has(id))members.set(id,[]);
      members.get(id).push({project:p,work,confirmed:p.confirmedThreadIds?.includes(id)});
    }
  }
  const choices=[...projects.values()];
  // The project list is ordered by recency and can change on every read.
  // Number matching names by ID so their labels survive a change in ranking.
  const names=new Map();
  for(const item of choices){
    const name=label(item.name)||'未命名项目';
    if(!names.has(name))names.set(name,[]);
    names.get(name).push(item.id);
  }
  for(const ids of names.values())ids.sort();
  function displayName(item){
    if(!item)return '未归属';
    const name=label(item.name)||'未命名项目',ids=names.get(name);
    return ids.length>1?name+'（'+(ids.indexOf(item.id)+1)+'）':name;
  }
  function group(sourceId){
    const project=projects.get(sourceId);
    if(!groups.has(sourceId))groups.set(sourceId,{sourceId,linkedId:project?.linkedId||null,
      name:displayName(project),tokens:0,works:[]});
    return groups.get(sourceId);
  }
  for(const p of linked)if(p.sourceId)group(p.sourceId);
  function parentOf(t){
    const visited=new Set();
    while(t&&!visited.has(t.id)){
      visited.add(t.id);
      const parent=threads.get(t.parentThreadId||t.source?.subAgent?.thread_spawn?.parent_thread_id);
      if(!parent)break;
      t=parent;
    }
    return t;
  }
  function addWork(t,tokens,roots){
    const root=parentOf(t);
    const item=known.get(root.id);
    if(item){item.tokens+=tokens;return;}
    const matches=members.get(root.id)||[],confirmed=matches.filter(m=>m.confirmed);
    const local=confirmed.length===1?confirmed[0]:matches.length===1?matches[0]:null;
    const sourceId=root.projectId?(projects.has(root.projectId)?root.projectId:null):
      local?.project.sourceId||projectLabel(root,choices,results.get(root.id)?.roots||roots,true).sourceId||null;
    const saved=matches.find(m=>m.project.sourceId===sourceId)?.work;
    const work={id:root.id,title:label(saved?.summary?.title)||label(saved?.title)||label(root.name)||'未命名对话',tokens,archived:!!root.archived};
    known.set(root.id,work);
    group(sourceId).works.push(work);
  }
  let missing=0;
  for(const [id,result] of results){
    if(!result){missing++;continue;}
    if(result.tokens)addWork(threads.get(id),result.tokens,result.roots);
  }
  // Keep imported, inactive Work visible so the list can be reconciled with each project.
  for(const [id] of members){
    const t=threads.get(id);
    if(t&&!known.has(id)&&!t.archived&&results.get(id)!==null)addWork(t,0,[]);
  }
  const list=[...groups.values()];
  for(const p of list){
    p.tokens=p.works.reduce((n,w)=>n+w.tokens,0);
    p.works.sort((a,b)=>b.tokens-a.tokens||a.title.localeCompare(b.title,'zh'));
  }
  list.sort((a,b)=>b.tokens-a.tokens||a.name.localeCompare(b.name,'zh'));
  return {totalTokens:list.reduce((n,p)=>n+p.tokens,0),missing,projects:list};
}

// Each recorded quota reset identifies a cycle. A plan change or an early
// reset can start a new cycle before the previous advertised reset time.
function billsForCycles(window,asOf,records,threads,official,linked){
  const span=weekMinutes*60000,slop=5*60000;
  const current={...window,asOf};
  const periods=[current];
  for(const record of records.values()){
    for(const sample of record?.samples||[]){
      if(sample.at>=current.startAt||sample.reset>=current.resetsAt)continue;
      let cycle=periods.find(c=>Math.abs(c.resetsAt-sample.reset)<=slop);
      if(!cycle){
        cycle={startAt:sample.reset-span,resetsAt:sample.reset,asOf};
        periods.push(cycle);
      }
      if(cycle===current)continue;
      cycle.startAt=Math.min(cycle.startAt,sample.at);
      if(!cycle.sampleAt||sample.at>cycle.sampleAt||
        (sample.at===cycle.sampleAt&&sample.percent>cycle.usedPercent)){
        cycle.usedPercent=sample.percent;
        cycle.sampleAt=sample.at;
      }
    }
  }
  periods.sort((a,b)=>b.startAt-a.startAt);
  const byPeriod=new Map(periods.map(c=>[c,new Map()]));
  for(const [id,record] of records){
    const thread=threads.get(id);
    if(!record){
      const updated=thread.updatedAt*1000;
      const c=periods.find(p=>updated+999>=p.startAt&&updated<p.resetsAt);
      if(c)byPeriod.get(c).set(id,null);
      continue;
    }
    const sums=new Map();
    // Assign once, newest matching window first, even when reset dates
    // overlap. Never count both per-response and legacy cumulative records.
    for(const event of record.events){
      const c=periods.find(p=>event.at>=p.startAt&&event.at<p.resetsAt);
      if(!c)continue;
      if(!sums.has(c))sums.set(c,{direct:null,legacy:0});
      const sum=sums.get(c);
      if(event.legacy)sum.legacy+=event.tokens;
      else sum.direct=(sum.direct??0)+event.tokens;
    }
    for(const [c,sum] of sums)byPeriod.get(c).set(id,{tokens:sum.direct??sum.legacy,roots:record.roots});
  }
  function bill(c){
    const stats=groupUsage(threads,byPeriod.get(c),official,linked);
    if(c!==current){
      stats.projects=stats.projects.filter(p=>p.tokens>0);
      for(const p of stats.projects)p.works=p.works.filter(w=>w.tokens>0);
    }
    return {...c,...stats};
  }
  const history=periods.filter(c=>c!==current&&c.sampleAt<current.startAt).map(c=>{
    const next=periods[periods.indexOf(c)-1];
    return {...bill(c),endAt:Math.min(c.resetsAt,next?.startAt??current.startAt)};
  });
  return {...bill(current),history};
}

class WorkUsage{
  constructor(manager,home=process.env.CODEX_HOME||path.join(os.homedir(),'.codex'),clock=Date.now){
    this.manager=manager;
    this.roots=['sessions','archived_sessions'].map(folder=>path.resolve(home,folder));
    this.clock=clock;
    this.cache=new Map();
  }
  snapshot(){
    if(!this.pending)this.pending=this.collect().finally(()=>{this.pending=null;});
    return this.pending;
  }
  async read(t,period,roots){
    const file=t.path;
    if(!uuid.test(t.id)||typeof file!=='string'||!path.isAbsolute(file)||!path.basename(file).endsWith('-'+t.id+'.jsonl'))return null;
    const root=roots.find(r=>r.real&&inside(r.path,file));
    if(!root)return null;
    const real=await fs.promises.realpath(file);
    if(!inside(root.real,real)||path.basename(real)!==path.basename(file))return null;
    const stat=await fs.promises.stat(real);
    if(!stat.isFile())return null;
    const version=[period.startAt,real,stat.ino,stat.size,stat.mtimeMs].join(':');
    const cached=this.cache.get(t.id);
    if(cached?.version===version&&period.asOf<cached.result.futureAt)return cached.result;
    const result=stat.size?await readUsage(real,stat.size,t,period):{events:[],roots:[],futureAt:Infinity,samples:[]};
    // A running Work can append while the snapshot is being built.
    if(stat.mtimeMs<=period.asOf)this.cache.set(t.id,{version,result});
    return result;
  }
  async collect(){
    const m=this.manager,account=await m.account();
    if(!account)throw unavailable('请先登录 Codex 账号');
    if(this.account!==account){this.cache.clear();this.account=account;}
    const [limits,all,official]=await Promise.all([
      m.client.call('account/rateLimits/read',{excludeResetCreditDetails:true},15000),
      m.threads({forUsage:true}),m.discover()
    ]);
    const asOf=this.clock(),window=weeklyWindow(limits,asOf);
    if(!window)throw unavailable('暂时无法读取 Codex 周额度，请稍后刷新');
    const period={...window,asOf};
    const linked=m.index().filter(p=>p.connected&&p.account===account&&p.host===m.hostIdentity());
    const roots=await Promise.all(this.roots.map(async dir=>({path:dir,real:await fs.promises.realpath(dir).catch(()=>null)})));
    const threads=new Map(all.filter(t=>!t.ephemeral).map(t=>[t.id,t]));
    const recent=[...threads.values()];
    const results=new Map();
    let cursor=0;
    await Promise.all(Array.from({length:4},async()=>{
      while(cursor<recent.length){
        const thread=recent[cursor++];
        results.set(thread.id,await this.read(thread,period,roots).catch(()=>null));
      }
    }));
    for(const id of this.cache.keys())if(!results.has(id))this.cache.delete(id);
    if(await m.account()!==account)throw unavailable('Codex 账号已切换，请重新读取账单');
    if(this.clock()>=window.resetsAt)throw unavailable('周额度已重置，请刷新账单');
    return billsForCycles(window,asOf,results,threads,official,linked);
  }
}
module.exports={WorkUsage,weeklyWindow};

// A running local proxy may predate the billing route. Keep this read-only
// desktop fallback independent of message polling and the background service.
if(require.main===module&&process.send){
  const {WorkProjects}=require('./work-projects.cjs');
  const {ProjectDiscovery}=require('./work-project-discovery.cjs');
  const discovery=new ProjectDiscovery();
  const manager=new WorkProjects({client:discovery.client,discover:()=>discovery.list()});
  const usage=new WorkUsage(manager);
  process.on('message',async request=>{
    if(request!=='weekly-usage')return;
    const result=await usage.snapshot().catch(()=>null);
    if(process.connected)process.send(result);
  });
  process.on('disconnect',()=>{discovery.close();process.exit();});
}
