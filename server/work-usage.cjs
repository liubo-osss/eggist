'use strict';
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {createHash,randomUUID}=require('node:crypto');
const digest=s=>createHash('sha256').update(s).digest('hex');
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
async function readUsage(file,size,thread,period,prior){
  const maxLine=65536,seen=new Set(prior?.seen);
  const samples=prior?.samples.slice()||[],events=prior?.events.slice()||[];
  let previous=prior?.previous??null,roots=prior?.roots||[],carry=null,oversized=false,futureAt=prior?.futureAt??Infinity;
  const startAt=prior?.offset||0;
  let offset=startAt,bytes=startAt;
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
    if(!Number.isFinite(at))return;
    if(at>period.asOf){futureAt=Math.min(futureAt,at);return;}
    if(thread.forkedFromId&&at<thread.createdAt*1000)return;
    if(row.type==='event_msg'&&p.type==='token_count'&&p.rate_limits?.limit_id==='codex'){
      for(const w of [p.rate_limits.primary,p.rate_limits.secondary]){
        if(![weekMinutes,300].includes(w?.window_minutes)||!safeNumber(w.resets_at)||!Number.isFinite(w.used_percent)||
          w.used_percent<0||w.used_percent>100)continue;
        const reset=w.resets_at*1000;
        if(reset>at&&reset-at<=w.window_minutes*60000+3600000)
          samples.push({at,reset,percent:w.used_percent,minutes:w.window_minutes});
      }
    }
    if(row.type==='token_usage_record'){
      // usage is per response. Turn/thread counters, cache hits and reasoning are already included.
      if(p.thread_id!==thread.id||!safeNumber(p.usage?.total_tokens))return;
      const key=digest(String(p.response_id||[p.turn_id,at,p.thread_token_usage?.total_tokens,p.usage.total_tokens].join(':'))).slice(0,32);
      if(!seen.has(key)){seen.add(key);events.push({at,tokens:p.usage.total_tokens});}
    }else if(row.type==='event_msg'&&p.type==='token_count'&&p.info){
      const total=p.info.total_token_usage?.total_tokens,last=p.info.last_token_usage?.total_tokens;
      if(!safeNumber(total)||total===previous)return;
      const diff=previous===null?0:Math.max(0,total-previous);
      previous=total;
      events.push({at,tokens:safeNumber(last)?last:diff,legacy:true});
    }
  }
  const input=fs.createReadStream(file,{highWaterMark:256*1024,start:startAt,end:size-1});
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
      carry=null;oversized=false;start=eol+1;offset=bytes+start;
    }
    bytes+=chunk.length;
  }
  if(carry&&!oversized)consume(carry);
  return {events,roots,futureAt,samples,offset,previous,seen:[...seen]};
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
function billsForCycles(window,asOf,records,threads,official,linked,settled=[]){
  const span=weekMinutes*60000,slop=5*60000;
  const current={...window,asOf};
  const periods=[current],short=[];
  const frozen=settled.filter(c=>c.endAt<=current.startAt+slop&&c.resetsAt<current.resetsAt-slop);
  const done=at=>frozen.some(c=>at>=c.startAt&&at<c.endAt);
  for(const record of records.values()){
    for(const sample of record?.samples||[]){
      if(sample.at<current.startAt&&done(sample.at))continue;
      if(sample.minutes===300){short.push(sample);continue}
      if(sample.at>=current.startAt||sample.reset>=current.resetsAt)continue;
      let cycle=periods.find(c=>Math.abs(c.resetsAt-sample.reset)<=slop);
      if(!cycle){
        cycle={startAt:sample.reset-span,resetsAt:sample.reset,asOf};
        periods.push(cycle);
      }
      if(cycle===current)continue;
      cycle.startAt=Math.min(cycle.startAt,sample.at);
      if(!cycle.sampleAt||sample.percent>cycle.usedPercent||
        (sample.percent===cycle.usedPercent&&sample.at<cycle.sampleAt)){
        cycle.usedPercent=sample.percent;
        cycle.sampleAt=sample.at;
      }
    }
  }
  periods.sort((a,b)=>b.startAt-a.startAt);
  // A five-hour window can straddle a quota week or a calendar month.
  // Keep separate peaks for each observed slice, without inventing a reset.
  const bursts=[];
  for(const s of short.sort((a,b)=>a.reset-b.reset||a.at-b.at)){
    const c=periods.find(p=>s.at>=p.startAt&&s.at<p.resetsAt);
    if(!c)continue;
    const last=bursts.at(-1);
    if(!last||s.reset-last.reset>slop){
      const start=s.reset-300*60000;
      if(last&&start<last.reset-slop)last.earlyAt=start;
      bursts.push({reset:s.reset,parts:new Map()});
    }
    const burst=bursts.at(-1),day=new Date(s.at);
    const key=c.resetsAt+':'+day.getFullYear()+':'+day.getMonth();
    const peak=burst.parts.get(key);
    if(!peak||s.percent>peak.usedPercent||s.percent===peak.usedPercent&&s.at<peak.at)
      burst.parts.set(key,{cycle:c,at:s.at,usedPercent:s.percent});
  }
  for(const {reset,parts,earlyAt} of bursts){
    for(const {cycle,at,usedPercent} of parts.values())
      (cycle.fiveHour??=[]).push({at,usedPercent,resetsAt:reset,earlyAt});
  }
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
    return {...c,...stats,hasRecords:!!c.sampleAt||!!c.fiveHour?.length||stats.totalTokens>0};
  }
  const history=periods.filter(c=>c!==current&&c.sampleAt<current.startAt).map(c=>{
    const next=periods[periods.indexOf(c)-1];
    const after=frozen.filter(old=>old.startAt>c.startAt).map(old=>old.startAt);
    return {...bill(c),endAt:Math.min(c.resetsAt,next?.startAt??current.startAt,...after)};
  });
  const retained=frozen.filter(old=>!history.some(c=>Math.abs(old.resetsAt-c.resetsAt)<=slop));
  return {...bill(current),history:[...retained,...history].sort((a,b)=>b.startAt-a.startAt)};
}

// Summary and scan positions are kept separate so the first paint does not
// deserialize the ledger. Neither file contains prompts or response text.
class UsageCache{
  constructor(dir,scope){
    this.dir=dir;
    this.scope=scope;
  }
  file(kind){return path.join(this.dir,this.scope+'-'+kind+'.json')}
  async read(kind){
    if(!this.dir)return;
    try{
      const data=JSON.parse(await fs.promises.readFile(this.file(kind),'utf8'));
      if(data.version===2&&data.scope===this.scope)return data;
    }catch{/* A damaged or interrupted write is a cache miss. */}
  }
  async write(kind,payload){
    if(!this.dir)return;
    await fs.promises.mkdir(this.dir,{recursive:true,mode:0o700});
    if((await fs.promises.lstat(this.dir)).isSymbolicLink())throw Error('缓存目录无效');
    const file=this.file(kind),tmp=file+'.'+randomUUID()+'.tmp';
    try{
      await fs.promises.writeFile(tmp,JSON.stringify({version:2,scope:this.scope,...payload}),{flag:'wx',mode:0o600});
      await fs.promises.rename(tmp,file);
    }finally{await fs.promises.unlink(tmp).catch(()=>{});}
  }
}

class WorkUsage{
  constructor(manager,home=process.env.CODEX_HOME||path.join(os.homedir(),'.codex'),clock=Date.now){
    this.manager=manager;
    this.roots=['sessions','archived_sessions'].map(folder=>path.resolve(home,folder));
    this.clock=clock;
    const dir=manager.file&&path.dirname(manager.file);
    // A derived local index belongs to Eggist, never to a Codex session directory.
    this.dir=dir&&path.resolve(dir)!==path.resolve(home)?path.join(dir,'usage-cache'):null;
    this.cache=new Map();
  }
  async identity(){
    const account=await this.manager.account();
    if(!account)throw unavailable('请先登录 Codex 账号');
    const scope=digest(JSON.stringify(['plain-jsonl-v3',account,this.manager.hostIdentity(),this.roots]));
    if(this.store?.scope!==scope){
      this.store=new UsageCache(this.dir,scope);
      this.cache=new Map();
      this.last=null;
      this.loaded=false;
    }
    return {account,scope,store:this.store};
  }
  async rootsInfo(){
    return Promise.all(this.roots.map(async dir=>({path:dir,real:await fs.promises.realpath(dir).catch(()=>null)})));
  }
  async locate(t,roots){
    if(!uuid.test(t.id)||typeof t.path!=='string'||!path.isAbsolute(t.path))return null;
    const file=t.path.replace(/\.zst$/,'');
    if(!path.basename(file).endsWith('-'+t.id+'.jsonl'))return null;
    const root=roots.find(r=>r.real&&inside(r.path,file));
    if(!root)return null;
    let real,compressed=false;
    try{real=await fs.promises.realpath(file);}
    catch(e){
      if(e.code!=='ENOENT')throw e;
      real=await fs.promises.realpath(file+'.zst');
      compressed=true;
    }
    if(!inside(root.real,real)||path.basename(real)!==path.basename(file)+(compressed?'.zst':''))return null;
    const stat=await fs.promises.stat(real);
    if(!stat.isFile())return null;
    return {real,compressed,stat};
  }
  async preview(){
    const {scope,store}=await this.identity();
    const saved=this.last??await store.read('summary');
    if(!saved?.bill||!Array.isArray(saved.files)||!Array.isArray(saved.excluded)||!Array.isArray(saved.bill.projects)||
       !Array.isArray(saved.bill.history)||saved.bill.scope!==scope||!safeNumber(saved.bill.resetsAt)||
       !safeNumber(saved.bill.asOf)||saved.bill.resetsAt<=this.clock()||saved.bill.asOf>this.clock())return null;
    // A cached number is only displayable while every contributing plaintext
    // file is still present. Never wait on discovery, rate limits or a scan.
    const roots=await this.rootsInfo();
    const valid=await Promise.all([...saved.files,...saved.excluded].map(async f=>{
      const hit=await this.locate(f,roots).catch(()=>null);
      if(f.compressed)return hit?.compressed;
      return hit&&!hit.compressed&&hit.stat.ino===f.ino&&hit.stat.size>=f.size&&
        (hit.stat.size>f.size||hit.stat.mtimeMs===f.mtime);
    }));
    if(!valid.every(Boolean)||store!==this.store||(await this.identity()).store!==store)return null;
    this.last=saved;
    return {...saved.bill,scope,cached:true};
  }
  async loadLedger(store){
    if(this.loaded)return;
    const cached=await store.read('ledger');
    if(store!==this.store)throw unavailable('Codex 账号已切换');
    if(Array.isArray(cached?.entries)){
      for(const entry of cached.entries){
        const result=entry?.result;
        if(!uuid.test(entry?.id)||!result||!Array.isArray(result.samples)||!Array.isArray(result.events)||
           !Array.isArray(result.seen)||!Array.isArray(result.roots))continue;
        result.futureAt??=Infinity;
        this.cache.set(entry.id,entry);
      }
    }
    this.loaded=true;
  }
  async snapshot(){
    const identity=await this.identity(),store=identity.store;
    if(!store.pending)store.pending=this.collect(identity).finally(()=>{store.pending=null;});
    return store.pending;
  }
  async read(t,period,roots,cache){
    const file=await this.locate(t,roots);
    if(!file)return null;
    if(file.compressed)return {compressed:true};
    const {real,stat}=file;
    const cached=cache.get(t.id);
    const same=cached&&cached.real===real&&cached.ino===stat.ino&&cached.birth===stat.birthtimeMs&&
      period.asOf<cached.result.futureAt&&cached.asOf<=period.asOf;
    if(same&&cached.size===stat.size&&cached.mtime===stat.mtimeMs)return cached.result;
    const prior=same&&cached.size<stat.size&&cached.result.offset>0?cached.result:null;
    const result=stat.size?await readUsage(real,stat.size,t,period,prior):
      {events:[],roots:[],futureAt:Infinity,samples:[],seen:[],offset:0};
    cache.set(t.id,{id:t.id,path:t.path,real,ino:stat.ino,birth:stat.birthtimeMs,
      size:stat.size,mtime:stat.mtimeMs,asOf:period.asOf,result});
    return result;
  }
  async collect({account,scope,store}){
    const m=this.manager;
    const [limits,all,official,saved]=await Promise.all([
      m.client.call('account/rateLimits/read',{excludeResetCreditDetails:true},15000),
      m.threads({forUsage:true}),m.discover(),this.last??store.read('summary'),this.loadLedger(store)
    ]);
    if(store!==this.store)throw unavailable('Codex 账号已切换');
    const asOf=this.clock(),window=weeklyWindow(limits,asOf);
    if(!window)throw unavailable('暂时无法读取 Codex 周额度，请稍后刷新');
    const period={...window,asOf};
    const linked=m.index().filter(p=>p.connected&&p.account===account&&p.host===m.hostIdentity());
    const roots=await this.rootsInfo();
    const threads=new Map(all.filter(t=>!t.ephemeral).map(t=>[t.id,t]));
    const recent=[...threads.values()];
    const results=new Map(),cache=new Map(this.cache),excluded=[];
    const coverage={compressed:0,unreadable:0,readable:0,months:{}};
    let cursor=0;
    await Promise.all(Array.from({length:8},async()=>{
      while(cursor<recent.length){
        const thread=recent[cursor++];
        const result=await this.read(thread,period,roots,cache).catch(()=>null);
        if(result&&!result.compressed){coverage.readable++;results.set(thread.id,result);continue}
        cache.delete(thread.id);
        const reason=result?.compressed?'compressed':'unreadable';
        if(result?.compressed)excluded.push({id:thread.id,path:thread.path,compressed:true});
        coverage[reason]++;
        const name=path.basename(typeof thread.path==='string'?thread.path:'');
        const stamp=/^rollout-(\d{4}-\d{2})-\d{2}T/.exec(name);
        const date=new Date(thread.updatedAt*1000);
        const month=stamp?.[1]||(!isNaN(date)?date.getFullYear()+'-'+String(date.getMonth()+1).padStart(2,'0'):null);
        if(month){
          const info=coverage.months[month]??={compressed:0,unreadable:0};
          info[reason]++;
        }
        if(!result)results.set(thread.id,null);
      }
    }));
    for(const id of cache.keys())if(!threads.has(id))cache.delete(id);
    if(await m.account()!==account||store!==this.store)throw unavailable('Codex 账号已切换，请重新读取账单');
    if(this.clock()>=window.resetsAt)throw unavailable('周额度已重置，请刷新账单');
    // Preserve completed bills only when their source set remains valid. A
    // moved/compressed/deleted log invalidates its old contribution immediately.
    const previous=saved?.bill;
    const priorIds=new Set(Array.isArray(saved?.files)?saved.files.map(f=>f.id):[]);
    const reusable=previous&&Array.isArray(previous.history)&&previous.scope===scope&&previous.coverage?.unreadable===0&&coverage.unreadable===0&&
      [...cache.values()].every(item=>priorIds.has(item.id)||(!item.result.samples.some(s=>s.at<window.startAt)&&!item.result.events.some(e=>e.at<window.startAt)))&&
      Array.isArray(saved.files)&&saved.files.every(f=>{
        const item=cache.get(f.id);
        return item&&item.ino===f.ino&&item.size>=f.size&&(item.size>f.size||item.mtime===f.mtime);
      });
    const settled=reusable?previous.history.filter(c=>c.hasRecords&&!c.missing):[];
    const bill={...billsForCycles(window,asOf,results,threads,official,linked,settled),coverage,scope};
    const files=[...cache.values()].map(({id,path,ino,size,mtime})=>({id,path,ino,size,mtime}));
    this.cache=cache;
    this.last=null;
    if(files.length&&coverage.unreadable===0&&(bill.hasRecords||bill.history.length)){
      this.last={bill,files,excluded};
      try{
        await store.write('ledger',{entries:[...cache.values()]});
        if(store===this.store)await store.write('summary',this.last);
      }catch{/* An unavailable cache must not suppress a verified live bill. */}
    }
    if(store!==this.store)throw unavailable('Codex 账号已切换');
    return bill;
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
