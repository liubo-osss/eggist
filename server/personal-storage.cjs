'use strict';
const fs=require('node:fs'),path=require('node:path');
const {createHash,randomUUID}=require('node:crypto');
const {messagesFor}=require('./codexHarness/history.cjs');
const {isLocalRequest}=require('./codexHarness/index.cjs');
const vault=require('./work-vault.cjs');
const sha=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const idPattern=/^[a-f0-9-]{36}$/;
function check(ok,message,status=400){if(!ok)throw Object.assign(Error(message),{httpStatus:status})}
function atomic(file,data){
  const temp=file+'.'+randomUUID()+'.tmp';
  fs.writeFileSync(temp,JSON.stringify(data),{flag:'wx',mode:0o600});
  fs.renameSync(temp,file);
}
const samePath=(a,b)=>!!a&&!!b&&!path.relative(a,b);
function plain(messages){
  return messages.map(m=>({role:m.role,text:m.text||m.parts?.filter(p=>p.kind==='message').map(p=>p.text).join('\n\n')||m.phase||''}))
    .filter(m=>m.text&&['user','assistant'].includes(m.role));
}
const textOf=turns=>plain(messagesFor(turns));
const keyOf=c=>c.native?.digest||sha(c.messages);
const snapshot=rows=>sha(rows.map(t=>[t.id,t.projectId,t.updatedAt,t.archived,t.status?.type==='active']).sort((a,b)=>a[0].localeCompare(b[0])));
function validChat(c){
  check(typeof c?.title==='string'&&c.title.trim()&&c.title.length<=4096&&Array.isArray(c.messages),'对话格式无效');
  const messages=c.messages.map(m=>{
    check(['user','assistant'].includes(m?.role)&&typeof m.text==='string'&&m.text.length,'消息格式无效');
    return {role:m.role,text:m.text};
  });
  const out={title:c.title,messages};
  if(c.native){
    const {threadId,turns,digest,archived}=c.native;
    check(idPattern.test(threadId)&&Array.isArray(turns)&&turns.length&&turns.every(t=>Array.isArray(t.items))&&
      digest===sha(turns)&&sha(textOf(turns))===sha(messages),'完整会话校验失败，已停止导入');
    out.native={threadId,turns,digest,archived:!!archived};
  }else check(messages.length,'空对话无法导入');
  return out;
}
function stageText(dir,c){
  check(c.messages.length&&c.messages.length%2===0&&c.messages.every((m,i)=>m.role===(i%2?'assistant':'user')),
    '文本导入只接受完整的用户、助手问答。原包仍保存在本机。');
  const id=randomUUID(),stamp=new Date().toISOString();
  const file=path.join(dir,'rollout-'+stamp.slice(0,19).replaceAll(':','-')+'-'+id+'.jsonl');
  const lines=[],push=(type,payload)=>lines.push(JSON.stringify({timestamp:stamp,type,payload}));
  push('session_meta',{id,timestamp:stamp,cwd:dir,originator:'eggist',cli_version:'0.180.0',source:'cli',model_provider:'openai'});
  for(let i=0;i<c.messages.length;i+=2){
    const turn_id=randomUUID(),user=c.messages[i].text,answer=c.messages[i+1].text;
    push('event_msg',{type:'task_started',turn_id});
    push('event_msg',{type:'user_message',message:user,images:[],local_images:[],text_elements:[]});
    push('response_item',{type:'message',role:'user',content:[{type:'input_text',text:user}]});
    push('response_item',{type:'message',role:'assistant',content:[{type:'output_text',text:answer}],phase:'final_answer'});
    push('event_msg',{type:'agent_message',message:answer,phase:'final_answer'});
    push('event_msg',{type:'task_complete',turn_id,last_agent_message:answer});
  }
  fs.writeFileSync(file,lines.join('\n')+'\n',{flag:'wx',mode:0o600});
  return {threadId:id,path:file};
}
async function forkSource(dir,thread,archived){
  if(!archived)return {threadId:thread.id};
  // Codex refuses direct forks from archived sessions. Only legacy rollouts
  // can be read from a private copy. Never move or unarchive the original.
  check(thread.historyMode==='legacy','分页归档会话需在 Codex 取消归档后再载入，完整包已保留',409);
  const home=fs.realpathSync(process.env.CODEX_HOME||path.join(require('node:os').homedir(),'.codex'));
  const src=fs.realpathSync(thread.path),name=path.basename(src);
  check(samePath(path.dirname(src),path.join(home,'archived_sessions'))&&
    name.startsWith('rollout-')&&name.endsWith('-'+thread.id+'.jsonl'),'无法核对本机归档路径',409);
  const dest=path.join(dir,'rollout-'+new Date().toISOString().slice(0,19).replaceAll(':','-')+'-'+randomUUID()+'.jsonl');
  await fs.promises.copyFile(src,dest,fs.constants.COPYFILE_EXCL);
  try{
    // Forked legacy files can contain additional session_meta records from their ancestors.
    const lines=require('node:readline').createInterface({input:fs.createReadStream(dest),crlfDelay:Infinity});
    let first;
    try{for await(const line of lines){first=JSON.parse(line);break}}
    finally{lines.close();lines.input.destroy()}
    check(first?.type==='session_meta'&&first.payload?.id===thread.id,'归档来源不一致',409);
    return {threadId:thread.id,path:dest};
  }catch(e){fs.rmSync(dest,{force:true});throw e}
}
class Storage{
  constructor(manager){
    this.m=manager;
    this.root=path.join(path.dirname(manager.file),'personal-storage');
    this.tokens=new Map();
    this.busy=false;
  }
  async identity(){
    const account=await this.m.account();
    const dir=path.join(this.root,sha([account,this.m.hostIdentity()]));
    return {account,dir};
  }
  async guard(ctx){
    check(await this.m.account()===ctx.account,'账号已切换，请重新打开个人存储',409);
  }
  async guardWriter(ctx){
    await this.guard(ctx);
    check(await this.m.account(this.m.discovery.client)===ctx.account,'Codex 写入连接的账号已变化，请重新连接',409);
  }
  entries(ctx){
    const all=new Map();
    for(const p of this.m.index()){
      if(p.account!==ctx.account||p.host!==this.m.hostIdentity()||!p.sourceId)continue;
      const threads=Object.values(p.threads).map(t=>({id:t.id,title:t.title,updatedAt:t.updatedAt,archived:!!t.archived}));
      all.set(p.sourceId,{id:p.sourceId,name:p.name,cwd:p.cwd,roots:p.roots,connected:p.connected,threads,error:p.error});
    }
    for(const r of this.records(ctx,'placed')){
      if(!r.verified)continue;
      const p=all.get(r.projectId)||{id:r.projectId,name:r.name,cwd:r.cwd,roots:[r.cwd],threads:[],connected:true};
      if(!p.threads.some(t=>t.id===r.threadId))p.threads.push({id:r.threadId,title:r.title,updatedAt:r.time,archived:r.archived,restored:true});
      all.set(p.id,p);
    }
    return all;
  }
  records(ctx,prefix){
    if(!fs.existsSync(ctx.dir))return [];
    return fs.readdirSync(ctx.dir).filter(n=>n.startsWith(prefix+'-')&&n.endsWith('.json')).map(n=>JSON.parse(fs.readFileSync(path.join(ctx.dir,n),'utf8')));
  }
  overview(ctx){
    const projects=[...this.entries(ctx).values()];
    const archive=vault.overview(this.m,path.basename(ctx.dir),projects);
    for(const p of projects)p.threads.sort((a,b)=>b.updatedAt-a.updatedAt);
    projects.sort((a,b)=>(b.threads[0]?.updatedAt||0)-(a.threads[0]?.updatedAt||0));
    return {projects,archive,pending:this.records(ctx,'pending').map(r=>({id:r.id,name:r.name,count:r.count,time:r.time})),scope:path.basename(ctx.dir)};
  }
  async original(ctx,id,archived=false){
    const {thread}=await this.m.client.call('thread/read',{threadId:id,includeTurns:false});
    check(thread.id===id&&!thread.ephemeral&&thread.status?.type!=='active','会话仍在运行或不可用，请稍后重试',409);
    const turns=await this.m.turns(id);
    check(turns.length&&!turns.some(t=>t.status==='inProgress'),'会话未完整载入，请稍后重试',409);
    const {thread:after}=await this.m.client.call('thread/read',{threadId:id,includeTurns:false});
    check(after.updatedAt===thread.updatedAt&&after.status?.type!=='active','读取期间会话发生变化，请重新导出',409);
    return {thread,chat:{title:thread.name||thread.preview?.slice(0,140)||'未命名会话',messages:textOf(turns),
      native:{threadId:id,turns,archived,digest:sha(turns)}}};
  }
  async export(ctx,{id,ids}){
    const p=this.overview(ctx).projects.find(p=>p.id===id);
    check(p,'未找到当前账号的项目',404);
    const live=await this.m.threads(),lookup=new Map(live.map(t=>[t.id,t]));
    const known=new Map(p.threads.map(t=>[t.id,t]));
    for(const t of live)if(t.projectId===id&&p.connected)known.set(t.id,t);
    const selected=ids||[...known.keys()];
    check(Array.isArray(selected)&&selected.length&&new Set(selected).size===selected.length&&selected.every(t=>known.has(t)),'请检查所选会话');
    const chats=[];
    for(const key of selected){
      const t=lookup.get(key);
      check(t&&(!t.projectId||t.projectId===id),'存在无法核对的会话，已停止导出，没有跳过缺失记录',409);
      const {chat,thread}=await this.original(ctx,key,t.archived);
      check(!thread.projectId||thread.projectId===id,'会话归属已变化，请刷新',409);
      if(!thread.name&&known.get(key).title)chat.title=known.get(key).title;
      chats.push(chat);
    }
    const current=await this.m.threads();
    const now=new Map(current.map(t=>[t.id,t]));
    check(selected.every(k=>now.has(k)&&['updatedAt','archived','projectId'].every(f=>now.get(k)[f]===lookup.get(k)[f]))&&
      (ids||!current.some(t=>p.connected&&t.projectId===id&&!known.has(t.id))),'项目在导出期间发生变化，请重试',409);
    await this.guard(ctx);
    const pkg={app:'EggistChat',version:1,name:p.name,chats};
    check(Buffer.byteLength(JSON.stringify(pkg))<120*1024*1024,'本次导出较大，请分批选择对话');
    return pkg;
  }
  local(ctx,{id,threadId}){
    const p=this.entries(ctx).get(id);
    check(p?.threads.some(t=>t.id===threadId),'该项目中没有这条对话',404);
    const t=this.m.index().find(p=>p.account===ctx.account&&p.host===this.m.hostIdentity()&&p.sourceId===id)?.threads[threadId];
    if(t)return {messages:plain(this.m.indexedMessages(t))};
    const record=this.records(ctx,'placed').find(r=>r.verified&&r.threadId===threadId&&r.projectId===id);
    check(record,'找不到本机记录',404);
    return {messages:this.load(ctx,record.packageId).chats[record.index].messages};
  }
  load(ctx,id){
    check(/^[0-9a-f]{64}$/.test(id),'存档标识无效');
    const pkg=JSON.parse(fs.readFileSync(path.join(ctx.dir,id+'.json'),'utf8'));
    check(sha(pkg)===id,'本机快照校验失败');
    return pkg;
  }
  save(ctx,pkg){
    check(pkg?.app==='EggistChat'&&pkg.version===1&&Array.isArray(pkg.chats)&&pkg.chats.length&&pkg.chats.length<=10000,'不支持的对话包');
    const data={app:'EggistChat',version:1,name:String(pkg.name||'外部导入').slice(0,160),chats:pkg.chats.map(validChat)};
    const id=sha(data);
    fs.mkdirSync(ctx.dir,{recursive:true,mode:0o700});
    const file=path.join(ctx.dir,id+'.json');
    if(!fs.existsSync(file))atomic(file,data);
    this.load(ctx,id);
    atomic(path.join(ctx.dir,'pending-'+id+'.json'),{id,name:data.name,count:data.chats.length,time:Date.now()});
    return {id};
  }
  async rpc(method,params){
    const c=this.m.discovery.client;
    await c.connect();
    return c.request(method,params,90000);
  }
  async destinations(ctx){
    const projects=await this.m.discover();
    await this.guardWriter(ctx);
    return projects.filter(p=>p.roots.length&&p.metadata?.['codex.chatGptBacking']!=='true').map(p=>({id:p.id,name:p.name,cwd:p.roots[0]}));
  }
  async prepare(ctx,body){
    const pkg=this.load(ctx,body.id);
    const projects=await this.destinations(ctx);
    const live=await this.m.threads(),byId=new Map(live.map(t=>[t.id,t]));
    let target=projects.find(p=>p.id===body.targetId);
    if(body.create){
      const name=String(body.name||'').trim();
      check(/^[^\x00-\x1f<>:"/\\|?*]{1,80}$/.test(name)&&!/[. ]$/.test(name)&&!/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(name),'请输入有效的新项目名称');
      const base=projects.find(p=>p.id===body.parentId);
      check(base,'请选择用作位置参考的项目');
      const cwd=path.join(path.dirname(base.cwd),name);
      const key=sha([ctx.account,cwd.toLowerCase(),body.id]);
      const receipt=path.join(ctx.dir,'created-'+key+'.json');
      const existing=fs.existsSync(receipt)?JSON.parse(fs.readFileSync(receipt,'utf8')):null;
      target=existing&&projects.find(p=>p.id===existing.id&&p.name===name&&samePath(p.cwd,cwd));
      if(!target){
        check(!existing&&!projects.some(p=>p.name.toLowerCase()===name.toLowerCase()||samePath(p.cwd,cwd))&&!fs.existsSync(cwd),
          '项目名或目录已存在，请另取名称或选择已存在的目标项目',409);
        target={name,cwd,key,receipt,parentId:base.id};
      }
    }
    check(target,'没有可用的目标项目');
    const existing=this.entries(ctx).get(target.id);
    const known=new Set(existing?.threads.map(t=>t.id));
    const dest=new Set();
    const sources=new Map();
    const read=async t=>{
      if(!sources.has(t.id))sources.set(t.id,await this.original(ctx,t.id,t.archived));
      return sources.get(t.id).chat;
    };
    const members=target.id?live.filter(t=>t.projectId===target.id||known.has(t.id)):[];
    if(target.id){
      for(const t of members){
        check(!t.projectId||t.projectId===target.id,'目标项目中有会话已移动，请先同步',409);
        const c=await read(t);
        dest.add(c.native.digest);dest.add(sha(c.messages));
      }
    }
    const steps=[];
    for(const [index,c] of pkg.chats.entries()){
      const key=keyOf(c),id=c.native?.threadId;
      const receipt=target.id&&path.join(ctx.dir,'placed-'+sha([target.id,key])+'.json');
      const prior=receipt&&fs.existsSync(receipt)&&JSON.parse(fs.readFileSync(receipt,'utf8'));
      // A fork may be visible in the list before metadata, title and history have been verified.
      const duplicate=dest.has(key)&&(!prior||prior.verified===true);
      check(!id||!known.has(id)||duplicate||prior,'目标中的源会话已更新或不可用，请先同步并重新导出',409);
      if(!duplicate&&id){
        const t=byId.get(id);
        check(t,'源会话不在当前账号。已保存完整包，可另选纯文本方式导入。',409);
        const source=await read(t);
        check(source.native.digest===key,'源会话和包里的历史不一致，未写入。请重新导出或另选纯文本方式。',409);
        check(!t.archived||sources.get(id).thread.historyMode==='legacy'||prior?.threadId,
          '请先在 Codex 取消该分页会话的归档，再载入完整历史。原包已保存。',409);
      }
      if(!duplicate&&!id)check(c.messages.length%2===0&&c.messages.every((m,i)=>m.role===(i%2?'assistant':'user')),
        '文本包需按用户和助手交替排列为完整问答。原包已保留。');
      steps.push({index,key,duplicate});dest.add(key);
    }
    await this.guard(ctx);
    const token=randomUUID();
    for(const [k,v] of this.tokens)if(v.until<Date.now())this.tokens.delete(k);
    if(this.tokens.size>=32)this.tokens.delete(this.tokens.keys().next().value);
    this.tokens.set(token,{account:ctx.account,packageId:body.id,target,steps,known,snapshot:snapshot(members),until:Date.now()+900000});
    return {token,name:target.name,cwd:target.cwd,create:!target.id,items:steps.map(s=>({title:pkg.chats[s.index].title,skip:s.duplicate}))};
  }
  async restoreOne(ctx,plan,step,chat){
    const {target,packageId}=plan;
    const file=path.join(ctx.dir,'placed-'+sha([target.id,step.key])+'.json');
    const prior=fs.existsSync(file)&&JSON.parse(fs.readFileSync(file,'utf8'));
    const entry=prior||{projectId:target.id,name:target.name,cwd:target.cwd,packageId,index:step.index,
      title:chat.title,archived:!!chat.native?.archived,time:Math.floor(Date.now()/1000)};
    check(!prior||prior.threadId,'上次创建结果待核对，已阻止重复创建',409);
    if(!prior){
      let source;
      if(chat.native){
        const t=await this.original(ctx,chat.native.threadId);
        check(t.chat.native.digest===step.key,'原会话已更新，请重新导出',409);
        const listed=(await this.m.threads()).find(x=>x.id===chat.native.threadId);
        check(listed,'源会话已不可用，请重新核对',409);
        source=await forkSource(ctx.dir,t.thread,listed.archived);
      }else source=stageText(ctx.dir,chat);
      try{
        await this.guardWriter(ctx);
        fs.writeFileSync(file,JSON.stringify(entry),{flag:'wx',mode:0o600});
        const {thread}=await this.rpc('thread/fork',{...source,cwd:target.cwd,ephemeral:false,excludeTurns:true,
          attachToSource:false,sandbox:'read-only',approvalPolicy:'never'});
        check(idPattern.test(thread.id)&&thread.id!==source.threadId,'新会话编号无效');
        entry.threadId=thread.id;
        atomic(file,entry);
      }finally{if(source.path)fs.rmSync(source.path,{force:true})}
    }
    const threadId=entry.threadId;
    if(!entry.verified){
      await this.guardWriter(ctx);
      if(prior){
        const {thread}=await this.m.client.call('thread/read',{threadId,includeTurns:false});
        check(samePath(thread.cwd,target.cwd)&&(!thread.projectId||thread.projectId===target.id),'待核对会话已移动，已停止重试',409);
      }
      await this.rpc('thread/metadata/update',{threadId,projectId:target.id});
      await this.rpc('thread/name/set',{threadId,name:chat.title});
      if(entry.archived&&!(await this.m.threads()).some(t=>t.id===threadId&&t.archived))await this.rpc('thread/archive',{threadId});
    }
    const {thread,chat:actual}=await this.original(ctx,threadId);
    check(thread.projectId===target.id&&samePath(thread.cwd,target.cwd)&&thread.name===chat.title,'项目、目录或标题未通过回读核对',409);
    check(chat.native?actual.native.digest===step.key:sha(actual.messages)===step.key,'回读历史与存档不同，已保留原件和新会话编号，未标记完成',409);
    const listed=(await this.m.threads()).find(t=>t.id===threadId);
    check(listed?.projectId===target.id&&listed.archived===entry.archived,'Codex 列表尚未核对成功，请稍后重试',409);
    await this.guard(ctx);
    entry.verified=true;
    atomic(file,entry);
    return {threadId,turns:actual.native.turns.length,items:actual.native.turns.reduce((n,t)=>n+t.items.length,0),digest:actual.native.digest};
  }
  async commit(ctx,token){
    const plan=this.tokens.get(token);
    check(plan&&plan.account===ctx.account&&plan.until>Date.now(),'预览已失效，请重新核对',409);
    check(!this.busy,'还有一项导入正在执行，请稍后重试',409);
    this.tokens.delete(token);
    this.busy=true;
    try{
      const {packageId,target,steps}=plan,pkg=this.load(ctx,packageId);
      const live=await this.destinations(ctx);
      if(target.id){
        const members=(await this.m.threads()).filter(t=>t.projectId===target.id||plan.known.has(t.id));
        check(snapshot(members)===plan.snapshot,'核对期间目标项目有变化，请重新预览',409);
      }
      if(!target.id){
        check(live.some(p=>p.id===target.parentId&&samePath(path.dirname(p.cwd),path.dirname(target.cwd)))&&
          !live.some(p=>p.name===target.name||samePath(p.cwd,target.cwd))&&!fs.existsSync(target.cwd),'目录或项目已变化，请重新预览',409);
        fs.mkdirSync(target.cwd);
        const {project}=await this.rpc('project/create',{name:target.name,roots:[{path:target.cwd}],idempotencyKey:target.key});
        check(project.id&&project.name===target.name&&samePath(project.roots?.[0]?.path,target.cwd),'新项目创建结果未能核对');
        target.id=project.id;
        atomic(target.receipt,{id:target.id});
      }
      const bound=(await this.destinations(ctx)).find(p=>p.id===target.id);
      check(bound&&bound.name===target.name&&samePath(bound.cwd,target.cwd),'目标项目已变动，请重新预览',409);
      const results=[];
      for(const step of steps){
        if(step.duplicate){results.push({skipped:true});continue}
        try{results.push(await this.restoreOne(ctx,plan,step,pkg.chats[step.index]))}
        catch(e){results.push({error:e.message,index:step.index});break}
      }
      const complete=results.length===steps.length&&!results.some(r=>r.error);
      if(complete)fs.rmSync(path.join(ctx.dir,'pending-'+packageId+'.json'),{force:true});
      return {complete,results,projectId:target.id,name:target.name,total:steps.length};
    }finally{this.busy=false}
  }
  async handle(req,res,pathname,{sendJson,readBody}){
    res.setHeader('Cache-Control','no-store');
    try{
      check(isLocalRequest(req)&&req.method==='POST'&&req.headers.origin&&req.headers['content-type']==='application/json','只允许本机个人存储页面操作',403);
      const body=await readBody(req),ctx=await this.identity();
      if(pathname!=='/storage/list')check(body.scope===path.basename(ctx.dir),'当前账号已变化，请重新加载',409);
      let result;
      switch(pathname){
        case '/storage/list':result=this.overview(ctx);break;
        case '/storage/targets':result=await this.destinations(ctx);break;
        case '/storage/export':result=await this.export(ctx,body);break;
        case '/storage/read':
          result=body.vault?await vault.page(this.m,body.scope,ctx.account,body.id,body.threadId,body.cursor):this.local(ctx,body);break;
        case '/storage/archive/download':
          await vault.download(this.m,body.scope,ctx.account,body,res);return;
        case '/storage/archive/continue':
          check(!this.busy&&body.confirm===true,'请先确认本机归档操作或等待当前任务完成',409);
          this.busy=true;
          try{result=await vault.save(this.m,{scope:body.scope,limit:10})}finally{this.busy=false}
          break;
        case '/storage/save':result=this.save(ctx,body.pkg);break;
        case '/storage/pending':result=this.load(ctx,body.id);break;
        case '/storage/plan':result=await this.prepare(ctx,body);break;
        case '/storage/commit':result=await this.commit(ctx,body.token);break;
        default:throw Object.assign(Error('未知存储操作'),{httpStatus:404});
      }
      sendJson(res,200,result);
    }catch(e){if(!res.headersSent)sendJson(res,e.httpStatus||500,{message:e.message})}
  }
}
module.exports={Storage,sha,validChat};
