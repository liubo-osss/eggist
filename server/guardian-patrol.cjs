'use strict';
// Invoked by the existing local guardian. Never starts a timer or resumes a Work.
const fs=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {binding,liveWorks}=require('./work-guardian.cjs');
const {scopeFor}=require('./bot-scope.cjs');
const {speak}=require('./bot-team-model.cjs');
const {normalized}=require('./codexHarness/project-store.cjs');
const cooldown=10*60*1000;
const hash=value=>createHash('sha256').update(value).digest('hex');

function nextAllowed(file){
  if(!fs.existsSync(file))return 0;
  const s=fs.lstatSync(file);
  if(!s.isFile()||s.nlink!==1||s.size>32)throw Error('巡查时间记录异常');
  const last=Number(fs.readFileSync(file,'utf8'));
  if(!Number.isSafeInteger(last)||last<=0)throw Error('巡查时间记录异常');
  return last+cooldown;
}
// Serialize only the local claim. A failed or ambiguous dispatch still consumes its slot.
function claim(file,now){
  const dir=path.dirname(file);
  const lock=file+'.lock';
  fs.mkdirSync(dir,{recursive:true});
  if(!fs.lstatSync(dir).isDirectory())return false;
  let fd=fs.openSync(lock,'wx'),published=false;
  try{
    if(now<nextAllowed(file))return false;
    fs.writeFileSync(fd,String(now));
    fs.closeSync(fd);
    fd=null;
    fs.renameSync(lock,file);
    published=true;
    return true;
  }finally{
    if(fd!==null)fs.closeSync(fd);
    if(!published)fs.unlinkSync(lock);
  }
}

const schema={type:'object',additionalProperties:false,required:['conflicts'],properties:{
  conflicts:{type:'array',items:{type:'object',additionalProperties:false,required:['a','b'],
    properties:{a:{type:'integer'},b:{type:'integer'}}}}
}};
const instruction='你是 Eggist V2 的只读冲突巡查员。按 works 数组从 0 开始的序号返回最多三对明确冲突的 {a,b}。'+
  'intent 是功能与操作。仅当移除与保留的目标语义直接冲突，或同一文件紧邻改动且有相反意图时才报告。'+
  '文件标识相同、行号接近、纯等待或信息不足都不能单独作为依据。无冲突返回 {"conflicts":[]}。禁止调用工具、发送消息、执行操作或批准请求。';
function summary(w){
  return {waiting:w.pending,files:[...w.signal.files].slice(0,6).map(([name,f])=>({
    key:hash(normalized(w.cwd)+'/'+name).slice(0,12),whole:f.whole,lines:f.lines.slice(0,3)
  })),intent:[...w.signal.intent].slice(0,4)};
}
function evidence(a,b){
  for(const [x,left] of a.intent)for(const [y,right] of b.intent){
    if(!((left==='keep'&&right==='remove')||(left==='remove'&&right==='keep')))continue;
    // Only known feature names or equal opaque labels can support a semantic finding.
    if(x===y||(!x.includes(':')&&!y.includes(':')&&[...x].some((_,i)=>i&&y.includes(x.slice(i-1,i+1)))))
      return '关联功能的需求方向相反';
    for(const f of a.files)for(const g of b.files){
      if(f.key===g.key&&f.lines.some(([l,h])=>g.lines.some(([u,v])=>u<=h+3&&l<=v+3)))
        return '同一文件相邻区域的需求方向相反';
    }
  }
}

class GuardianPatrol{
  constructor(guardian,inspect,clock=Date.now,makeClient){
    this.guardian=guardian;
    this.inspect=inspect;
    this.makeClient=makeClient;
    this.clock=clock;
    this.next=0;
    this.status={state:'idle'};
  }
  cancel(){
    this.controller?.abort();
    this.status={state:'idle'};
  }
  close(){this.cancel();}
  tick(){
    if(this.pending)return this.pending;
    if(this.guardian.closed)return;
    this.controller=new AbortController();
    const {signal}=this.controller;
    this.pending=this.check(signal).catch(()=>{
      if(!signal.aborted)this.status={state:'unavailable'};
    }).finally(()=>{this.pending=null;this.controller=null;});
    return this.pending;
  }
  async check(signal){
    const g=this.guardian,{manager,activity,desk,current}=g;
    if(!current||this.clock()-current.at>75000)return;
    const {owner}=current;
    const dir=path.join(manager.primary.dir,'guardian');
    const file=path.join(dir,hash(JSON.stringify([owner.scope,owner.source.projectId]))+'.patrol');
    // Starting a turn, reading a message or answering a question alone is not execution.
    const eligible=snapshot=>[...liveWorks(manager,activity,snapshot,owner,this.clock()).values()].filter(w=>{
      const e=w.record.event;
      return e.progressAt&&this.clock()-e.progressAt<=120000&&g.cache.get(w.id)?.turn===e.turnId&&
        !g.current?.unreadable.has(w.id);
    });
    const first=eligible(await activity.snapshot());
    if(first.length<2||g.closed||signal.aborted)return this.cancel();
    this.next=nextAllowed(file);
    if(this.clock()<this.next){this.status={state:'cooldown',next:this.next};return;}
    const account=await manager.account(manager.discovery.client);
    if(scopeFor(manager,account)!==owner.scope)return;
    const turns=new Map(first.map(w=>[w.id,w.record.event.turnId]));
    const verify=async()=>{
      const live=eligible(await activity.snapshot(true)).filter(w=>turns.get(w.id)===w.record.event.turnId);
      const bound=binding(desk,owner.scope);
      if(g.closed||signal.aborted||g.current?.owner.scope!==owner.scope||live.length<2||bound?.id!==owner.id||
         bound.source.projectId!==owner.source.projectId||this.clock()-g.current.at>75000)return [];
      return live;
    };
    const pairSet=(await verify()).slice(0,12).map(w=>({...w,signal:g.cache.get(w.id)}));
    if(pairSet.length<2)return this.cancel();
    const works=pairSet.map(summary);
    const beforeStart=async()=>{
      const live=await verify();
      if(pairSet.some(w=>!live.some(t=>t.id===w.id))||signal.aborted){
        this.cancel();
        return false;
      }
      const now=this.clock();
      if(!claim(file,now))return false;
      this.next=now+cooldown;
      this.status={state:'checking',next:this.next};
      return true;
    };
    let result;
    if(this.inspect){
      if(!await beforeStart())return;
      result=await this.inspect({threadId:owner.id,works,effort:'low',instruction});
    }else{
      const timer=setTimeout(()=>{this.status={state:'unavailable'};this.controller?.abort();},60000);
      try{
        const raw=await speak({store:{manager,homeDir:()=>path.join(dir,'text-only')},account,
          persona:instruction,context:{works},progress:()=>{},signal,patrol:{beforeStart,schema},
          client:this.makeClient?.()});
        result=JSON.parse(raw);
      }finally{clearTimeout(timer);}
    }
    if(signal.aborted||g.closed)return;
    if(!Array.isArray(result?.conflicts))throw Error('巡查结果无效');
    this.status={state:'cooldown',next:this.next};
    for(const item of result.conflicts.slice(0,3)){
      const {a,b}=item||{};
      if(a===b||![a,b].every(n=>Number.isInteger(n)&&n>=0&&n<works.length))continue;
      const reason=evidence(works[a],works[b]);
      if(!reason||signal.aborted)continue;
      const pair=[pairSet[a],pairSet[b]];
      const fresh=await verify();
      if(pair.some(w=>!fresh.some(t=>t.id===w.id)||g.cache.get(w.id)?.turn!==w.signal.turn))continue;
      if(reason!==evidence(...pair.map(w=>summary({...w,signal:g.cache.get(w.id)}))))continue;
      await g.reportPatrol(pair,owner,account,reason);
    }
  }
}
module.exports={GuardianPatrol};
