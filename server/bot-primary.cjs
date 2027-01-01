'use strict';
const fs=require('node:fs');
const path=require('node:path');
const codec=require('./jsonl.cjs');
const {scopeFor}=require('./bot-scope.cjs');
const workspace=require('./bot-workspace.cjs');
const {secret}=require('./bot-memory.cjs');
const sources=require('./bot-sources.cjs');
const {matches}=sources;
const {AppServerClient}=require('./codexHarness/app-server-client.cjs');
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
function check(ok,msg,status=409){
  if(!ok)throw Object.assign(Error(msg),{httpStatus:status});
}
// The sidebar receives only user-authored text. In particular, a structured
// approval reply can contain private answers and is never a prompt preview.
function userPrompt(item){
  if(item?.type!=='userMessage'||!Array.isArray(item.content))return '';
  const text=item.content.filter(c=>['text','inputText'].includes(c?.type)&&typeof c.text==='string')
    .map(c=>{
      const s=c.text.trim();
      if(/^# (Files mentioned by the user|Response annotations):/i.test(s)){
        const start=/^## My request:[ \t]*\r?$/m.exec(s);
        return start?s.slice(start.index+start[0].length).trim():'';
      }
      return s;
    }).filter(s=>s&&!/^(?:# AGENTS\.md instructions for |<(?:environment_context|user_instructions|developer_instructions|permissions instructions|app-context|skill|system-reminder|codex_delegation|response-annotations)\b)/i.test(s))
    .join('\n').trim();
  if(!text||/<send_user_message_question_reply\b|\/#[-\w]{43}(?![-\w])/i.test(text)||secret(text))return '';
  return text.length>16000?text.slice(0,16000)+'…':text;
}
function validate(d){
  const slots=new Set(),threads=new Set();
  check(d?.version===1&&Array.isArray(d.bindings)&&d.bindings.every(r=>{
    if(!r||!/^[0-9a-f]{64}$/.test(r.scope)||!/^[\w-]+$/.test(r.bot)||
      !sources.valid(r.source)||!['planned','starting','naming','ready'].includes(r.phase))return false;
    const slot=r.scope+':'+r.bot;
    if(slots.has(slot))return false;
    slots.add(slot);
    if(r.source?.mode==='inherit'&&r.phase!=='ready')return false;
    if(r.phase==='planned')return !r.id&&r.source?.mode==='project';
    if(r.phase==='starting')return !r.id;
    if(!uuid.test(r.id)||threads.has(r.id))return false;
    threads.add(r.id);
    return true;
  }),'主 Work 绑定异常，已保留存档，请检查后重试');
  return d;
}

// Only native, dedicated thread IDs are reserved. Project assignments, legacy
// Bot rooms, similar titles and other threads in the same directory stay put.
class PrimaryIndex{
  constructor(dir){
    this.dir=dir;
    this.file=path.join(dir,'primary.jsonl');
  }
  revision(){
    const s=fs.statSync(this.file,{throwIfNoEntry:false,bigint:true});
    return s?[s.ino,s.mtimeNs,s.size].join(':'):'';
  }
  entries(){
    const rev=this.revision();
    if(!this.cache||rev!==this.cache.rev){
      const rows=rev?validate(codec.read(this.file)).bindings:[];
      this.cache={rev,rows,ids:new Map(rows.filter(r=>r.id).map(r=>[r.id,r.bot]))};
    }
    return this.cache;
  }
  // Split a fresh view, never mutate the activity cache or change read receipts.
  project(snapshot){
    const {ids,rows}=this.entries();
    if(!ids.size)return snapshot;
    const scopes=new Map(rows.map(r=>[r.id,r.scope]));
    const result={...snapshot},states=new Map();
    for(const field of ['ended','completed','uncertain','active','needs']){
      result[field]=(snapshot[field]||[]).filter(t=>{
        const bot=ids.get(t.id);
        if(!bot)return true;
        const state=field==='needs'?'needs':field==='active'?'running':field==='completed'?'done':
          field==='ended'&&['failed','stopped'].includes(t.outcome)?t.outcome:field;
        states.set(t.id,{bot,id:t.id,scope:scopes.get(t.id),state,attention:t.attention,at:t.at,startedAt:t.startedAt,
          unread:snapshot.unreadById?.[t.id]===true});
        return false;
      });
    }
    for(const field of ['receiptTokens','unreadById']){
      if(!snapshot[field])continue;
      result[field]={...snapshot[field]};
      for(const id of ids.keys())delete result[field][id];
    }
    result.botActivity=[...states.values()];
    return result;
  }
}
class BotPrimary extends PrimaryIndex{
  constructor(store,team,makeClient=()=>new AppServerClient({experimentalApi:true})){
    super(store.dir);
    this.store=store;this.team=team;this.makeClient=makeClient;
    this.inflight=new Map();
  }
  get busy(){return this.inflight.size>0;}
  find(scope,bot){
    return this.entries().rows.find(x=>x.scope===scope&&x.bot===bot);
  }
  info(scope,bot){
    const r=this.find(scope,bot);
    return {bound:r?.phase==='ready',directory:workspace.directory(this.dir,scope,bot),
      ...(r?.source?{mode:r.source.mode,projectName:r.source.name,cwd:r.source.cwd}:{}),
      ...(!r&&this.foreign(scope,bot)?{locked:true}:{})};
  }
  foreign(scope,bot){
    return this.entries().rows.some(r=>r.bot===bot&&r.scope!==scope&&r.source);
  }
  options(account,scope,selection){
    return sources.catalog(this,account,scope,selection);
  }
  async prepare(input){
    check(input&&['project','inherit'].includes(input.mode)&&typeof input.project==='string'&&
      /^[a-f0-9]{64}$/.test(input.project)&&Object.keys(input).every(k=>['mode','scope','project','work'].includes(k))&&
      (input.mode==='inherit'?typeof input.work==='string'&&/^[a-f0-9]{64}$/.test(input.work):input.work===undefined),
      '请选择有效的项目和 Work',400);
    const account=await this.store.scope(),scope=scopeFor(this.store.manager,account);
    check(scope===input.scope,'账号已切换，请重新选择项目');
    const ref=await this.options(account,scope,input);
    const row=input.mode==='inherit'?{phase:'ready',...ref}:{phase:'planned',source:ref};
    return {scope,account,row};
  }
  // Publish a small immutable view for the next submit. Refreshing a profile
  // never needs a writer on the user's native Codex thread.
  sync({bot,scope}={}){
    const rows=this.entries().rows.filter(r=>r.phase==='ready'&&(!bot||bot===r.bot)&&(!scope||scope===r.scope));
    if(!rows.length)return [];
    const skills=new Map(),warnings=new Set();
    for(const r of rows){
      const profile=this.store.bot(r.bot),entry=this.store.profiles.entry(r.scope,r.bot);
      if(!skills.has(r.scope))skills.set(r.scope,this.team.read(r.scope).skills);
      const list=skills.get(r.scope);
      if(!entry.deleted&&entry.config.enabled!==false){
        for(const w of workspace.ensure(this.dir,r.scope,profile,entry.config,list).warnings)warnings.add(w);
      }
      workspace.capture(this.dir,r,profile,entry,list);
    }
    return [...warnings];
  }
  async prompts(account,scope,bot,cursor){
    const store=this.store,r=this.find(scope,bot);
    check(scopeFor(store.manager,account)===scope&&r?.phase==='ready','主 Work 尚未就绪');
    check(cursor==null||typeof cursor==='string'&&cursor.length>0&&cursor.length<=4096,'无效的历史位置',400);
    store.bot(bot);
    store.profiles.require(account,bot);
    const {thread}=await store.client.call('thread/read',{threadId:r.id,includeTurns:false});
    check(matches(thread,r.id,workspace.directory(this.dir,scope,bot),r.source),'主 Work 已归档或位置改变');
    const page=await store.client.call('thread/turns/list',{threadId:r.id,sortDirection:'desc',limit:16,
      itemsView:'summary',deferImages:true,...(cursor?{cursor}:{})});
    check(await store.scope()===account&&scopeFor(store.manager,account)===scope&&this.find(scope,bot)?.id===r.id,'账号或绑定已变化，请重新打开');
    store.profiles.require(account,bot);
    const prompts=[];
    for(const turn of page.data||[]){
      for(let i=(turn.items?.length||0)-1;i>=0;i--){
        const item=turn.items[i],text=userPrompt(item);
        if(!text)continue;
        const at=item.startedAtMs||turn.startedAt*1000||turn.completedAt*1000;
        prompts.push({key:item.id||turn.id+'-'+i,text,at:Number.isSafeInteger(at)&&at>0?at:null});
      }
    }
    return {scope,bot,prompts,nextCursor:page.nextCursor&&page.nextCursor!==cursor?page.nextCursor:null};
  }
  save(scope,bot,previous,next){
    const rows=this.entries().rows;
    const current=this.find(scope,bot);
    check(current?.phase===previous?.phase&&current?.id===previous?.id,'主 Work 绑定已变更，请重试');
    const bindings=rows.filter(r=>r!==current);
    if(next)bindings.push({scope,bot,...(current?.source?{source:current.source}:{}),...next});
    codec.write(this.file,validate({version:1,bindings}));
    this.cache=null;
    return this.find(scope,bot);
  }
  open(account,scope,bot){
    check(typeof bot==='string'&&scopeFor(this.store.manager,account)===scope,'账号已切换，请重新选择 Bot');
    const key=scope+':'+bot;
    if(!this.inflight.has(key)){
      this.inflight.set(key,this.resolve(account,scope,bot).finally(()=>this.inflight.delete(key)));
    }
    return this.inflight.get(key);
  }
  async resolve(account,scope,bot){
    const store=this.store;
    const verify=async(client=store.client)=>{
      check(await store.manager.account(client)===account&&scopeFor(store.manager,account)===scope,'账号已切换，请刷新后再打开');
      return store.profiles.require(account,bot);
    };
    const profile=store.bot(bot);
    const {config}=await verify();
    let binding=this.find(scope,bot);
    check(binding||!this.foreign(scope,bot),'此 Bot 已绑定另一账号的项目，请切回原 Codex 账号');
    check(binding?.phase!=='starting','上次创建结果尚未确认。请先检查 Codex，已暂停重复创建。');
    const source=binding?.source,skills=this.team.read(scope).skills;
    if(binding?.phase==='planned'){
      const project=(await store.manager.discover()).find(p=>p.id===source.projectId);
      check(project?.roots.some(root=>path.resolve(root)===path.resolve(source.cwd))&&
        (await fs.promises.stat(source.cwd).catch(()=>null))?.isDirectory(),'原项目或目录已变化，未创建 Work');
    }
    const {directory,warnings}=workspace.ensure(this.dir,scope,profile,config,skills);
    if(!binding||binding.phase==='planned'||binding.phase==='naming'){
      // This short-lived client never resumes or sends a turn. The desktop
      // must be the sole writer by the time the deep link is handed back.
      const client=this.makeClient();
      let acquired;
      try{
        await verify(client);
        if(!binding||binding.phase==='planned'){
          binding=this.save(scope,bot,binding,{phase:'starting'});
          let thread;
          try{
            ({thread}=await client.call('thread/start',{cwd:source?.cwd||directory,ephemeral:false,
              ...(source?{projectId:source.projectId}:{}),
              ...(config.readOnly?{sandbox:'read-only'}:{})}));
          }catch(e){
            // Only a definite rejection can safely release a reservation.
            if(Number.isInteger(e.code))this.save(scope,bot,binding,source?{phase:'planned'}:null);
            throw Error('Codex 未确认主 Work 创建结果，请检查本机 Codex 后再试');
          }
          acquired=thread?.id;
          check(matches(thread,acquired,directory,source),'无法确认新主 Work 的项目或目录，已停止跳转');
          binding=this.save(scope,bot,binding,{phase:'naming',id:acquired});
        }else{
          const {thread}=await client.call('thread/read',{threadId:binding.id,includeTurns:false});
          check(matches(thread,binding.id,directory,source),'主 Work 已归档或位置改变，绑定已保留');
        }
        // Naming materializes the empty thread. Empty threads can be absent
        // from thread/list until the user sends their first message.
        await client.call('thread/name/set',{threadId:binding.id,name:profile.name});
      }finally{
        if(acquired)await client.call('thread/unsubscribe',{threadId:acquired},3000).catch(()=>{});
        client.close();
      }
    }
    const {thread}=await store.client.call('thread/read',{threadId:binding.id,includeTurns:false})
      .catch(()=>{throw Error('暂时无法读取原主 Work，请检查 Codex 账号及归档。已保留绑定。');});
    check(matches(thread,binding.id,directory,source),'主 Work 已归档或位置改变，绑定已保留');
    const latest=await verify();
    if(binding.phase==='naming')binding=this.save(scope,bot,binding,{phase:'ready',id:binding.id});
    check(this.find(scope,bot)?.id===binding.id,'主 Work 已变化，请重新打开');
    workspace.capture(this.dir,binding,store.bot(bot),latest,this.team.read(scope).skills);
    return {bot,scope,threadId:binding.id,warnings};
  }
}
module.exports={BotPrimary,PrimaryIndex};
