'use strict';
const fs=require('node:fs'),path=require('node:path');
const {randomUUID:uid,createHash}=require('node:crypto');
const codec=require('./jsonl.cjs');
const {scopeFor}=require('./bot-watch.cjs');
const {secret}=require('./bot-memory.cjs');
const {speak}=require('./bot-team-model.cjs');
const check=(v,msg='请检查表单内容')=>{if(!v)throw Object.assign(Error(msg),{httpStatus:409});};
const clean=(v,n)=>{check(typeof v==='string'&&v.trim()&&v.length<=n&&!v.includes('\0'),'请填写内容，最多 '+n+' 字');
  check(!/\/#[-\w]{43}(?![-\w])/.test(v)&&!secret(v),'请先移除口令、令牌或邀请链接');return v.trim();};
const hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const roles=[
  {id:'role:pro',name:'支持者',avatar:'10-hoopoe',brief:'找出最有价值的机会，提出最强可行方案、依据与小规模验证方式，回应上一轮质疑。'},
  {id:'role:con',name:'批判者',avatar:'04-lovebird',brief:'针对上一位的具体主张给出最关键的反例、隐含成本、失败条件以及改进方案。不要为了反对而反对。'}
];
const recap='你是本次主持人。综合各方意见，给出明确建议、仍有分歧的原因和下一步验证办法。只在必要时提出一个要用户决定的问题。';
const triggers=['manual','daily','twice','dense','failed','done','needs'];
function slot(kind,clock,time){
  const d=new Date(time);
  if(kind==='dense')return Math.floor(time/7200000);
  if(kind==='twice')d.setHours(d.getHours()>=20?20:d.getHours()>=12?12:-4,0,0,0);
  else if(kind==='daily'){
    d.setHours(...clock.split(':').map(Number),0,0);
    if(+d>time)d.setDate(d.getDate()-1);
  }else return 0;
  return +d;
}
function plan(group,people,primary,prompt,onlySummary,replyTo){
  const members=group.members.map(id=>people.find(b=>b.id===id));
  check(members.every(Boolean),'成员已停用，请先修改群成员');
  const host=people.find(b=>b.id===primary);
  const chair=host||members[0];
  if(onlySummary)return [{id:chair.id,summary:true}];
  const names=[...new Set([...members.map(x=>x.name),'所有人','全体','everyone'])].sort((a,b)=>b.length-a.length);
  const targets=new Set();
  for(const hit of prompt.matchAll(/(?:^|[\s，。,:：、])@/g)){
    const rest=prompt.slice(hit.index+hit[0].length);
    const name=names.find(x=>rest.startsWith(x));
    check(name,'没有找到被提及的成员，请点选群成员');targets.add(name);
  }
  if(!targets.size&&replyTo&&replyTo!=='user'){
    check(group.members.includes(replyTo)||replyTo===chair.id,'该成员已离开，请取消引用');
    return [{id:replyTo,round:1}];
  }
  if(!targets.size&&!group.rounds)return [{id:chair.id,route:true}];
  const directed=targets.size&&!['everyone','所有人','全体'].some(x=>targets.has(x));
  const speakers=directed?[...targets].map(n=>members.find(b=>b.name===n)):members;
  const queue=[];
  for(let round=1;round<=(directed?1:group.rounds||1);round++)for(const b of speakers)queue.push({id:b.id,round});
  if(!directed&&group.recap)queue.push({id:chair.id,summary:true});
  return queue;
}
class Team {
  constructor(store,model=speak){
    this.store=store;this.model=model;this.jobs=new Map();
    this.timer=setInterval(()=>this.tick().catch(()=>{}),30000);this.timer.unref();
  }
  close(){this.closed=true;clearInterval(this.timer);for(const job of this.jobs.values())job.control.abort();}
  get busy(){return !!this.jobs.size;}
  file(scope){check(/^[a-f0-9]{64}$/.test(scope));return path.join(this.store.dir,'team',scope+'.jsonl');}
  read(scope){
    const f=this.file(scope);
    const d=fs.existsSync(f)?codec.read(f):{version:1,scope,primary:'',groups:[],skills:[],runs:[],ignored:[]};
    check(d.version===1&&d.scope===scope,'群聊存档版本不匹配');
    for(const r of d.runs)if(r.status==='running'&&!this.jobs.has(r.id))r.status='interrupted';
    return d;
  }
  save(d){codec.write(this.file(d.scope),d);}
  roster(scope){
    const patrol=this.store.patrol,db=patrol.read(),desk=this.store.desk.read();
    const bots=desk.bots.map(b=>({...b,entry:patrol.entry(scope,b.id,db)})).filter(b=>!b.entry.deleted&&b.entry.config.enabled);
    return {bots,people:[...bots,...roles],desk};
  }
  projects(account){
    const m=this.store.manager;
    return m.index().filter(p=>p.connected&&!p.error&&p.host===m.hostIdentity()&&p.account===account);
  }
  works(account,bot,desk){
    const c=bot.entry.config;
    if(c.source==='none')return [];
    const out=[];
    for(const p of this.projects(account)){
      if(c.project&&(p.id!==c.project||p.generation!==bot.entry.generation))continue;
      for(const t of Object.values(p.threads||{})){
        const s=t.summary;
        if(!s||t.archived||!s.title||secret(s.title)||secret(p.name))continue;
        if(c.source==='mine'&&desk.marks?.[s.key]?.bot!==bot.id)continue;
        const state=s.attention?'needs':s.failed?'failed':s.result&&s.state==='idle'?'done':s.state;
        out.push({key:hash([p.id,p.generation,s.key]),event:hash([p.id,p.generation,s.key,s.stamp,state]),
          title:s.title.slice(0,150),project:p.name,state,at:Number(s.updatedAt)*(s.updatedAt<1e11?1000:1)||0});
      }
    }
    return out.filter(w=>w.at>=Date.now()-14*86400000||w.state==='running').sort((a,b)=>b.at-a.at).slice(0,100);
  }
  overview(d,roster,account){
    const {bots}=roster;
    const primary=bots.find(b=>b.id===d.primary);
    const alerts=new Map();
    if(primary){
      const projects=this.projects(account);
      for(const b of bots)for(const item of b.entry.items){
        if(item.read||!projects.some(p=>p.id===item.project&&p.generation===item.generation))continue;
        if(!alerts.has(item.id))alerts.set(item.id,{id:item.id,title:item.title,why:item.why,group:item.group,from:[]});
        alerts.get(item.id).from.push(b.name);
      }
    }
    const offers=[];
    const offer=(key,name,reason,trigger,steps)=>{
      if(!d.ignored.includes(key)&&!d.skills.some(x=>x.offer===key))offers.push({key,name,reason,trigger,steps});
    };
    if(primary&&primary.entry.config.source!=='none'){
      const works=this.works(account,primary,roster.desk);
      const failures=works.filter(x=>x.state==='failed').length;
      if(failures)offer('fail','失败复盘',failures+' 个 Work 出现过失败，今后再发生时可以自动整理。','failed','列出新增失败的 Work，以及优先检查顺序。区分已知信息和待确认的原因。');
      if(works.length>=2)offer('digest','工作简报','近 14 天有 '+works.length+' 个 Work，可在中午和晚上汇总最近 20 项。','twice','按等待我决定、进行中、已完成分组。优先列出需要我处理的三件事。');
    }
    const last=d.groups.find(g=>g.messages.filter(x=>x.by==='user').length>=2);
    if(primary&&last)offer('review','双向评审','「'+last.name+'」已经有多轮讨论，可以把评审方法留作下次使用。','manual','先说明方案的主要收益，再提出有依据的反对意见，最后给出一个可验证的决定和验证办法。');
    return {alerts:[...alerts.values()],offers};
  }
  view(scope,account,brief=false){
    const d=this.read(scope),{bots,desk}=this.roster(scope);
    const {alerts,offers}=this.overview(d,{bots,desk},account);
    const live=d.runs.filter(r=>r.status==='running');
    const counts={active:live.length,unread:d.runs.filter(r=>!r.read&&r.status!=='running').length,suggested:offers.length,alerts:alerts.length};
    const primary=bots.some(b=>b.id===d.primary)?d.primary:'';
    if(brief)return {scope,primary,counts};
    return {scope,primary,counts,alerts,offers,bots:bots.map(({id,name,avatar})=>({id,name,avatar})),roles,
      skills:d.skills.map(({seen,...s})=>s),groups:d.groups,runs:d.runs.map(r=>({...r,...this.jobs.get(r.id)?.progress}))};
  }
  preview(account,key){
    for(const p of this.projects(account)){
      const thread=Object.values(p.threads||{}).find(t=>!t.archived&&t.summary?.key===key);
      if(!thread)continue;
      const parts=this.store.manager.indexedMessages(thread).filter(m=>m.role==='assistant'&&!m.phase)
        .flatMap(m=>m.parts||[]).filter(x=>x.kind==='message'&&x.phase!=='commentary'&&x.text);
      const value=parts.at(-1)?.text;
      check(value,'该 Work 暂无已同步的回复');
      return clean('「'+thread.summary.title+'」\n'+value.slice(0,2400),2800);
    }
    check(false,'找不到已连接的 Work');
  }
  mutate(scope,account,b){
    const d=this.read(scope),roster=this.roster(scope),{bots,people,desk}=roster;
    const requireBot=id=>{const bot=bots.find(x=>x.id===id);check(bot,'请选择已启用的 Bot');return bot;};
    const group=d.groups.find(x=>x.id===b.id);
    const skill=d.skills.find(x=>x.id===b.id);
    const run=d.runs.find(x=>x.id===b.id);
    const locked=id=>d.runs.some(r=>r.target===id&&r.status==='running');
    switch(b.action){
      case 'primary':
        if(b.id!=='')requireBot(b.id);
        d.primary=b.id;break;
      case 'dismiss':
        check(this.overview(d,roster,account).offers.some(o=>o.key===b.id));d.ignored.push(b.id);break;
      case 'group': {
        check(b.id?group&&!locked(b.id):d.groups.length<40,'讨论进行中或群聊数量已达上限');
        check(Array.isArray(b.members)&&b.members.length>=2&&b.members.length<=6&&new Set(b.members).size===b.members.length,'请选择 2 至 6 位成员');
        const names=b.members.map(id=>people.find(p=>p.id===id)?.name);
        check(names.every(Boolean)&&new Set(names).size===names.length,'请使用不同名字的有效成员');
        check([0,1,2,3].includes(b.rounds));
        const fields={name:clean(b.name,50),members:b.members,rounds:b.rounds,recap:b.recap===true};
        if(group)Object.assign(group,fields);
        else d.groups.unshift({id:uid(),...fields,messages:[]});
        break;
      }
      case 'send': case 'summary':{
        check(group,'请选择群聊');
        check(!locked(b.id),'已有讨论在进行，请使用补充');
        const summary=b.action==='summary';
        check(!summary||group.messages.length,'还没有讨论内容');
        const prompt=summary?'请总结目前的讨论。':clean(b.text,8000);
        const quote=group.messages.find(m=>m.id===b.reply);
        check(!b.reply||quote,'引用的内容已变化');
        const queue=plan(group,people,d.primary,prompt,summary,quote?.by);
        const selected=d.skills.find(x=>x.id===b.skill);
        check(!b.skill||selected,'技能已删除');
        if(!summary)group.messages.push({id:uid(),by:'user',text:prompt,at:Date.now(),quote:quote&&{name:quote.name||'我',text:quote.text.slice(0,600)},skill:selected?.name});
        return this.launch(d,account,group,queue,{prompt,steps:selected?.steps,quote:quote?.text?.slice(0,600)});
      }
      case 'add':{
        check(group&&locked(group.id),'这轮已经结束，请重新发送');
        const message=clean(b.text,8000);
        const current=d.runs.find(x=>x.target===group.id&&x.status==='running');
        const job=this.jobs.get(current.id);
        check(job&&!job.control.signal.aborted,'这轮已停止');
        check((current.added||0)<4,'本轮补充已达上限，请稍后再发');
        current.added=(current.added||0)+1;
        group.messages.push({id:uid(),by:'user',text:message,at:Date.now()});
        if(job.queue.length===job.step+1&&!job.queue[job.step].route)job.queue.push({...job.queue.at(-1)});
        break;
      }
      case 'skill':{
        check(b.id?skill&&!locked(b.id):d.skills.length<60,'技能运行中或数量已达上限');
        const bot=requireBot(b.bot);
        check(triggers.includes(b.trigger)&&/^([01]\d|2[0-3]):[0-5]\d$/.test(b.time));
        const enabled=b.enabled===true&&b.trigger!=='manual';
        const offer=this.overview(d,roster,account).offers.find(o=>o.key===b.offer);
        check(!b.offer||offer,'这条建议已被处理');
        const source=b.source===true||['needs','done','failed'].includes(b.trigger);
        check(!source||bot.entry.config.source!=='none','请先启用该 Bot 的近期 Work 连接器');
        const fields={name:clean(b.name,50),steps:clean(b.steps,4000),bot:b.bot,trigger:b.trigger,time:b.time,source,enabled,
          slot:slot(b.trigger,b.time,Date.now()),seen:enabled&&source?this.works(account,bot,desk).map(x=>x.event):[]};
        if(skill)Object.assign(skill,fields);
        else d.skills.unshift({id:uid(),...fields,offer:offer?.key});
        break;
      }
      case 'run':{
        check(skill&&!locked(skill.id),'该技能不存在或正在运行');
        const bot=requireBot(skill.bot);
        check(!skill.source||bot.entry.config.source!=='none','工作连接器已关闭');
        return this.launch(d,account,skill,[{id:bot.id}],{prompt:b.text?clean(b.text,8000):'按技能要求执行一次。',steps:skill.steps,
          works:skill.source?this.works(account,bot,desk).slice(0,20):undefined});
      }
      case 'remove':
        check((skill||group)&&!locked(b.id),'请先停止运行');
        d.groups=d.groups.filter(g=>g!==group);d.skills=d.skills.filter(s=>s!==skill);
        d.runs=d.runs.filter(r=>r.target!==b.id);break;
      case 'stop':
        check(run&&this.jobs.has(run.id),'这轮已经结束');
        this.jobs.get(run.id).control.abort();return;
      case 'read':
        for(const r of d.runs)if(r.status!=='running'&&(!b.id||b.id===r.target))r.read=true;break;
      default:check(false,'未知操作');
    }
    this.save(d);
  }
  launch(d,account,target,queue,input,auto=false){
    check(!this.closed&&this.jobs.size<3,'已有三个任务运行，请稍后再试');
    const r={id:uid(),target:target.id,name:target.name,kind:target.messages?'group':'skill',auto,at:Date.now(),status:'running'};
    d.runs=[r,...d.runs.filter(x=>x.status==='running'),...d.runs.filter(x=>x.status!=='running').slice(0,117)];
    this.save(d);
    const job={control:new AbortController(),step:0,queue,progress:{speaker:'连接中',step:1,total:queue.length}};
    this.jobs.set(r.id,job);
    job.finished=this.execute(d.scope,account,r.id,job,input).catch(()=>{}).finally(()=>this.jobs.delete(r.id));
  }
  async execute(scope,account,id,job,input){
    const {control,queue}=job;
    const verify=async()=>{
      control.signal.throwIfAborted();
      check(await this.store.scope()===account&&scopeFor(this.store.manager,account)===scope,'账号已切换');
      control.signal.throwIfAborted();
    };
    const current=()=>{
      const d=this.read(scope),r=d.runs.find(x=>x.id===id);
      check(r,'运行记录未找到');
      const group=d.groups.find(g=>g.id===r.target);
      return {d,r,group};
    };
    try{
      for(;job.step<queue.length;job.step++){
        await verify();
        const {group}=current(),part=queue[job.step];
        const {people}=this.roster(scope);
        const person=people.find(x=>x.id===part.id);
        check(person,'成员已停用');
        job.progress={speaker:person.name,step:job.step+1,total:queue.length,since:Date.now(),summary:part.summary};
        const history=group?.messages.slice(-20).map(m=>({speaker:m.name||'用户',text:m.text.slice(0,1800),quote:m.quote}));
        if(part.route){
          job.progress.routing=true;
          const members=group.members.map(id=>people.find(p=>p.id===id));
          check(members.every(Boolean),'成员已停用');
          const candidates=members.map((b,i)=>({number:i+1,name:b.name,role:b.brief?.slice(0,300)}));
          const result=await this.model({store:this.store,account,signal:control.signal,progress:()=>{},
            persona:person.name+'，你负责分工。选择适合问题的 1 到 3 位候选成员，按发言顺序仅返回 JSON 数组，例如 [{"number":2,"task":"评估成本"}]。一人足够时不必多人参与。不要回答问题。',
            context:{...input,candidates,history}});
          await verify();
          let decisions;
          try{decisions=JSON.parse(result.slice(result.indexOf('['),result.lastIndexOf(']')+1));}catch{}
          check(Array.isArray(decisions)&&decisions.length>=1&&decisions.length<=3,'未能确认分工，请点名或切换轮次');
          const picks=new Set();
          for(const item of decisions){
            const b=members[item?.number-1];
            check(b&&Number.isInteger(item.number)&&!picks.has(b.id),'未能确认分工，请点名或切换轮次');
            picks.add(b.id);queue.push({id:b.id,round:1,task:clean(item.task,400)});
          }
          if(group.recap&&picks.size>1)queue.push({id:part.id,summary:true});
          const now=current();
          now.group.messages.push({id:uid(),by:person.id,name:person.name,at:Date.now(),route:true,
            text:queue.filter(x=>x.task).map(x=>people.find(p=>p.id===x.id).name+' · '+x.task).join('\n')});
          this.save(now.d);
          continue;
        }
        const persona=[person.name,person.brief,part.summary?recap:person.entry?.config.soul,
          part.summary?'':person.entry?.config.skills,part.round?'第 '+part.round+' 轮':''].filter(Boolean).join('\n');
        const text=await this.model({store:this.store,account,persona,signal:control.signal,
          context:{...input,history,assignment:part.task,round:part.round,summary:!!part.summary,latest:history?.findLast(m=>m.speaker==='用户')?.text},
          progress:text=>{job.progress.partial=text;}});
        await verify();
        check(this.roster(scope).people.some(x=>x.id===part.id),'成员已停用');
        const now=current();
        if(now.group)now.group.messages.push({id:uid(),by:person.id,name:person.name,at:Date.now(),text,round:part.round,summary:part.summary});
        now.r.output=text;
        if(job.step===queue.length-1){now.r.status='done';now.r.end=Date.now();}
        this.save(now.d);
      }
    }catch(e){
      const {d,r}=current();
      r.status=control.signal.aborted?'stopped':'failed';r.end=Date.now();
      if(r.status==='failed')r.error=e.httpStatus?e.message:/超时/.test(e.message)?'等待超时，请重试':'未能完成本轮，请检查 Codex 登录和连接后重试';
      this.save(d);
    }
  }
  async tick(now=Date.now()){
    if(this.closed||this.ticking||this.busy||!fs.existsSync(path.join(this.store.dir,'team')))return;
    this.ticking=true;
    try{
      const account=await this.store.scope(),scope=scopeFor(this.store.manager,account);
      if(this.closed||this.busy)return;
      const d=this.read(scope);
      if(!d.skills.some(s=>s.enabled))return;
      const {bots,desk}=this.roster(scope);
      for(const s of d.skills.filter(s=>s.enabled)){
        const bot=bots.find(b=>b.id===s.bot);
        if(!bot||s.source&&bot.entry.config.source==='none')continue;
        const works=s.source?this.works(account,bot,desk):[];
        let batch=works;
        if(['failed','done','needs'].includes(s.trigger)){
          batch=works.filter(x=>x.state===s.trigger&&!s.seen.includes(x.event));
          if(!batch.length)continue;
          s.seen=[...batch.slice(0,20).map(x=>x.event),...s.seen].slice(0,500);
        }else{
          const next=slot(s.trigger,s.time,now);
          if(next<=s.slot)continue;
          s.slot=next;
        }
        // Persist checkpoint and run together. Never replay an interrupted paid operation on restart.
        this.launch(d,account,s,[{id:s.bot}],{steps:s.steps,prompt:'按已保存的技能整理一份结果。',works:batch.slice(0,20)},true);
        break;
      }
    }finally{this.ticking=false;}
  }
}
module.exports={Team,slot,plan};
