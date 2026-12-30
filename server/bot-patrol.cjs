'use strict';
const fs=require('node:fs'),path=require('node:path');
const {randomUUID,createHash}=require('node:crypto');
const {scopeFor}=require('./bot-watch.cjs');
const codec=require('./jsonl.cjs');
const hour=3600000,day=24*hour;
const hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const check=(ok,msg='Bot 设置无效')=>{if(!ok)throw Object.assign(Error(msg),{httpStatus:409});};
const defaults={enabled:true,readOnly:false,project:'',schedule:false,rate:'twice',weekdays:false,
  inactive:5,focus:'',night:false,soul:'',memory:'',skills:'',source:'recent',files:true,reminders:true,
  mute:false,approval:true,completed:true,failed:true};
function options(raw){
  const out={...defaults};
  for(const [k,v] of Object.entries(raw)){
    check(Object.hasOwn(defaults,k)&&typeof defaults[k]===typeof v);
    if(typeof v==='string')check(v.length<=({soul:3000,memory:8000,focus:500,skills:3000}[k]||200));
    out[k]=v;
  }
  check(['twice','dense','always','four','morning','orca'].includes(out.rate)&&
    [1,2,3,5,7,14,30].includes(out.inactive)&&['recent','mine','none'].includes(out.source));
  return out;
}
function validate(data){
  check(data?.version===1&&Array.isArray(data.entries),'巡场存档无效');
  const unique=new Set();
  for(const r of data.entries){
    check(/^[a-f0-9]{64}$/.test(r.scope)&&typeof r.bot==='string'&&typeof r.rev==='string'&&
      !unique.has(r.scope+r.bot)&&Array.isArray(r.items)&&Array.isArray(r.hidden)&&
      r.items.every(i=>typeof i.id==='string'&&typeof i.title==='string'&&typeof i.key==='string'&&typeof i.project==='string')&&
      (!r.digest||typeof r.digest==='string'));
    unique.add(r.scope+r.bot);
    check(!r.readIds||Array.isArray(r.readIds)&&r.readIds.every(x=>typeof x==='string'));
    check(!r.history||Array.isArray(r.history)&&r.history.length<=5&&r.history.every(v=>typeof v==='string'&&v.length<=8000));
    check(!r.snoozed||Array.isArray(r.snoozed)&&r.snoozed.every(x=>typeof x.id==='string'&&Number.isFinite(x.until)));
    check(Object.keys(defaults).every(k=>Object.hasOwn(r.config,k)));
    options(r.config);
  }
  return data;
}
function slots(c,now){
  const hours={twice:[12,20],dense:[8,10,12,14,16,18,20],always:Array.from({length:12},(_,i)=>2*i),
    four:[8,12,16,20],morning:[8],orca:[8,13]}[c.rate];
  const d=new Date(now);
  const result=[];
  for(let i=0;i<=3;i++){
    for(const h of hours){
      const t=new Date(d.getFullYear(),d.getMonth(),d.getDate()+i,h);
      if(!c.weekdays||![0,6].includes(t.getDay()))result.push(+t);
    }
  }
  return result;
}
function timing(r,now){
  const c=r.config;
  if(!c.enabled||!c.schedule||c.source==='none'||r.deleted)return {};
  const times=slots(c,now).filter(t=>t>r.since&&t>Math.max(r.last||0,r.attempt||0)&&t-(r.manual||0)>=hour);
  return {due:times.filter(t=>t<=now).at(-1),next:times.find(t=>t>now)};
}
function inspect(r,projects,desk,watched,now){
  const c=r.config,items=[],seen=new Set(),terms=c.focus.toLowerCase().split(/[\s,，、]+/).filter(Boolean);
  const selected=projects.filter(p=>!c.project||p.id===c.project&&p.generation===r.generation);
  check(c.source!=='none','请先打开近期 Work 连接器');
  check(selected.length&&selected.some(p=>!p.error),'没有可用的同步项目，请检查项目连接');
  let total=0,active=0;
  for(const p of selected){
    if(p.error)continue;
    for(const thread of Object.values(p.threads||{})){
      const t=thread.summary;
      if(thread.archived||!t||seen.has(t.key))continue;
      const mark=desk.marks[t.key]||{};
      const owner=t.requestId&&t.requestId!==mark.requestId&&desk.bots.find(b=>b.name.replace(/\s/g,'').toLowerCase()===t.requestedBot);
      const mine=(owner?.id||mark.bot)===r.bot||watched.has(t.key);
      if(c.source==='mine'&&!mine)continue;
      if(terms.length&&!terms.some(x=>(p.name+' '+t.title).toLowerCase().includes(x)))continue;
      const at=Number(t.updatedAt)*(t.updatedAt<1e11?1000:1);
      const age=now-at;
      if(!at||age>Math.max(7,c.inactive+2)*day)continue;
      seen.add(t.key);
      const state=mark.stamp===t.stamp&&mark.state&&mark.state!=='auto'?mark.state:t.state;
      total++;
      if(state==='running')active++;
      if(state==='done'||state==='running'&&!t.attention)continue;
      let why,priority;
      if(mark.pending){why='交接结果待核对';priority=0;}
      else if(t.attention==='waitingOnApproval'){why='等待你批准';priority=0;}
      else if(t.attention){why='等待你回答';priority=1;}
      else if(t.failed&&state==='needs'){why='执行失败，需检查原因';priority=2;}
      else if(state==='needs'){why='需要你处理';priority=1;}
      else if(age>=c.inactive*day&&(state==='waiting'||!t.result&&mine)){why='已超过 '+c.inactive+' 天没有进展';priority=3;}
      else continue;
      const id=hash([p.id,p.generation,t.key,t.stamp,why,mark.pending?.requestId]);
      if(!r.hidden.includes(id)&&!r.snoozed?.some(x=>x.id===id&&x.until>now))items.push({id,project:p.id,generation:p.generation,key:t.key,title:t.title,
        group:p.name,why,priority,at});
    }
  }
  items.sort((a,b)=>a.priority-b.priority||b.at-a.at);
  return {total,active,partial:selected.some(p=>p.error),items:items.slice(0,5)};
}
class Patrol{
  constructor(store,watch,busy){
    this.store=store;this.watch=watch;this.busy=busy;
    this.file=path.join(path.dirname(store.desk.file),codec.files.botPatrol);
    this.timer=setInterval(()=>this.tick().catch(()=>{}),30000);
    this.timer.unref();
  }
  close(){this.closed=true;clearInterval(this.timer);}
  read(){return fs.existsSync(this.file)?validate(codec.read(this.file)):{version:1,entries:[]};}
  save(d){codec.write(this.file,validate(d));}
  entry(scope,bot,data=this.read()){
    return data.entries.find(x=>x.scope===scope&&x.bot===bot)||
      {scope,bot,rev:'',config:{...defaults},since:0,hidden:[],items:[]};
  }
  // Only enroll Bots that already have a real conversation on this account.
  enroll(scope,rooms){
    const data=this.read();let changed=false;
    for(const room of rooms){
      if(!room.threadId||data.entries.some(r=>r.scope===scope&&r.bot===room.bot))continue;
      const r=this.entry(scope,room.bot,data);
      r.config.schedule=true;r.since=Date.now();r.rev=randomUUID();
      data.entries.push(r);changed=true;
    }
    if(changed)this.save(data);
  }
  require(account,bot){
    const r=this.entry(scopeFor(this.store.manager,account),bot);
    check(!r.deleted&&r.config.enabled,'Bot 已停用，请先在设置里启用');
    return r;
  }
  snapshot(scope,projects,bot){
    return this.read().entries.filter(r=>r.scope===scope&&(!bot||bot===r.bot)).map(r=>{
      const {soul,memory,skills,...publicConfig}=r.config;
      const allowed=i=>projects.some(p=>p.id===i.project&&p.generation===i.generation);
      return {bot:r.bot,rev:r.rev,deleted:!!r.deleted,config:bot?r.config:publicConfig,
        items:r.items.filter(allowed),last:r.last,next:timing(r,Date.now()).next,total:r.total,
        history:bot?r.history:undefined,error:r.error,digest:bot?r.digest:undefined,nightAt:r.nightAt,nightError:r.nightError,
        disconnected:!!r.config.project&&!allowed({project:r.config.project,generation:r.generation})};
    });
  }
  run(r,projects,now,night=false){
    const group=this.watch.read().groups.find(g=>g.scope===r.scope&&g.bot===r.bot&&!g.paused);
    const watched=new Set(group?.works.filter(w=>projects.some(p=>p.id===w.project&&p.generation===w.generation)).map(w=>w.key));
    const result=inspect(r,projects,this.store.desk.read(),watched,now);
    if(night){
      r.digest=new Date(now).toLocaleDateString('zh-CN')+' 巡场范围内有 '+result.total+' 项近期工作，'+result.active+' 项进行中，'+result.items.length+' 条待办建议。';
      r.nightAt=now;r.nightError='';return;
    }
    const read=new Set(r.readIds||r.items.filter(x=>x.read).map(x=>x.id));
    r.items=result.items.map(x=>({...x,read:read.has(x.id)}));
    r.last=now;r.total=result.total;r.error=result.partial?'部分项目同步失败，已跳过':'';
  }
  change(scope,projects,body){
    const d=this.read(),r=this.entry(scope,body.bot,d),now=Date.now();
    check(r.rev===body.rev,'设置或巡场结果已更新，请重新打开');
    const c=r.config;
    switch(body.action){
      case 'save':{
        check(!r.deleted);
        const next=options({...c,...body.config});
        if(next.enabled!==c.enabled||next.readOnly!==c.readOnly)check(!this.busy(),'有任务正在执行，请稍后调整权限或启停');
        const project=projects.find(p=>p.id===next.project);
        if(next.project&&next.project!==c.project)check(project,'项目已断开');
        if(next.project!==c.project)r.generation=project?.generation;
        if(['project','focus','inactive','source'].some(k=>next[k]!==c[k])){
          r.items=[];r.hidden=[];r.digest='';r.last=0;r.total=0;r.error='';r.nightError='';
        }
        if(['enabled','schedule','weekdays','rate','project','source'].some(k=>next[k]!==c[k]))r.since=now;
        if(next.night!==c.night||next.enabled!==c.enabled)r.nightSince=now;
        if(next.memory!==c.memory&&c.memory)r.history=[...(r.history||[]),c.memory].slice(-5);
        r.config=next;
        break;
      }
      case 'now':
        check(c.enabled&&!r.deleted,'请先启用 Bot');
        this.run(r,projects,now);r.manual=now;break;
      case 'tidy':
        check(c.enabled&&!r.deleted,'请先启用 Bot');this.run(r,projects,now,true);break;
      case 'undo':
        check(r.history?.length,'没有可恢复的版本');c.memory=r.history.pop();break;
      case 'forget':
        r.history=[];c.memory='';r.digest='';r.nightError='';break;
      case 'read':case 'dismiss':case 'snooze':{
        const item=r.items.find(x=>x.id===body.id);
        check(item,'建议已更新');
        if(body.action==='read'){
          item.read=true;r.readIds=[...new Set([...(r.readIds||[]),item.id])].slice(-500);
        }
        else {
          r.items=r.items.filter(x=>x!==item);
          if(body.action==='snooze')r.snoozed=[...(r.snoozed||[]).filter(x=>x.until>now),{id:item.id,until:now+day}].slice(-500);
          else r.hidden=[...r.hidden,item.id].slice(-500);
        }
        break;
      }
      case 'delete':
        check(!this.busy()&&!this.store.desk.sending?.size,'有任务正在执行，请稍后删除');
        check(this.store.desk.read().bots.some(b=>b.id!==r.bot&&!this.entry(scope,b.id,d).deleted),'至少保留一个 Bot');
        check(body.confirm===this.store.bot(r.bot).name,'请输入完整 Bot 名称');
        r.deleted=true;c.enabled=false;c.schedule=false;c.night=false;r.items=[];break;
      case 'restore':check(r.deleted);r.deleted=false;c.enabled=true;r.since=now;break;
      default:check(false);
    }
    if(!d.entries.includes(r))d.entries.push(r);
    r.rev=randomUUID();this.save(d);
  }
  due(r,now){
    if(r.deleted||!r.config.enabled||r.config.source==='none')return {};
    const date=new Date(now);
    const midnight=+new Date(date.getFullYear(),date.getMonth(),date.getDate());
    const night=r.config.night&&midnight>Math.max(r.nightSince||0,r.nightAt||0,r.nightAttempt||0);
    return {night,scan:timing(r,now).due>(r.attempt||0)};
  }
  async tick(now=Date.now()){
    if(this.pending||this.closed||!this.read().entries.some(r=>Object.values(this.due(r,now)).some(Boolean)))return;
    this.pending=true;
    try{
      const account=await this.store.scope(),m=this.store.manager,scope=scopeFor(m,account);
      if(this.closed)return;
      const d=this.read(),projects=m.index().filter(p=>p.connected&&p.host===m.hostIdentity()&&p.account===account);
      let dirty=false;
      for(const r of d.entries){
        if(r.scope!==scope||!this.store.desk.read().bots.some(b=>b.id===r.bot))continue;
        const {night,scan}=this.due(r,now);
        for(const task of [false,true]){
          if(!(task?night:scan))continue;
          try{this.run(r,projects,now,task);}
          catch{r[task?'nightError':'error']='无法检查近期工作，请检查同步和项目绑定';}
          r[task?'nightAttempt':'attempt']=now;
          dirty=true;r.rev=randomUUID();
        }
      }
      if(dirty)this.save(d);
    }finally{this.pending=false;}
  }
}
module.exports={Patrol,options,defaults,validate,inspect,timing,slots};
