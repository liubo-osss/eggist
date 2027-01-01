'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {randomUUID,createHash} = require('node:crypto');
const {promisify} = require('node:util');
const execFile = promisify(require('node:child_process').execFile);
const codec = require('./jsonl.cjs');
const avatars = require('../assets/birds/catalog.js');
const {workLog}=require('./agent-plan.cjs');
const {normalized} = require('./codexHarness/project-store.cjs');
const {resolveRuntime,command} = require('./codexHarness/runtime.cjs');

const defaults = () => ({
  version:1, revision:0, homes:{}, marks:{},
  bots:[
    {id:'pico',name:'Pico',avatar:avatars.resolve('pico').id,brief:'负责实现与验证。沿用已确认的方案，完成后汇报改动和验证结果。'},
    {id:'momo',name:'Momo',avatar:avatars.resolve('momo').id,brief:'负责审查与验收。先核对需求和已有结果，指出风险并提出下一步建议。'}
  ]
});
const check = (ok,message,status=400) => { if(!ok) throw Object.assign(Error(message),{httpStatus:status}); };
const digest = s => createHash('sha256').update(s).digest('hex');
const clip = (s,n) => typeof s==='string' ? s.trim().slice(0,n) : '';
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function accountProfile(input){
  const {name='',salutation='',photo='',avatar=''}=input;
  check(typeof name==='string'&&name.length<=64&&!/[\p{Cc}\p{Cf}]/u.test(name),'请填写不超过 64 个字符的单行名称');
  check(typeof salutation==='string'&&/^[\p{L}\p{N}\p{M} .·_'-]{0,24}$/u.test(salutation),'称呼仅支持中英文、数字、空格和常用姓名符号，最多 24 个字符');
  check(typeof avatar==='string'&&(!avatar||avatars.birds.some(b=>b.id===avatar)),'请选择有效头像');
  check(typeof photo==='string'&&(!photo||(!avatar&&photo.length<=65536&&
    /^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]+=*$/.test(photo)&&
    Buffer.from(photo.split(',')[1],'base64').readUInt16BE(0)===0xffd8)),'头像格式或大小无效，请重新选择');
  return {name:name.trim(),salutation:salutation.trim(),avatar,photo};
}
function record(mark,kind,bot,detail=''){
  mark.history=[...(Array.isArray(mark.history)?mark.history:[]),{at:Date.now(),kind,bot,detail:clip(detail,260)}];
}

function validate(data) {
  const map=v=>v && typeof v==='object' && !Array.isArray(v);
  const valid=data?.version===1 && Number.isSafeInteger(data.revision) && map(data.homes) && map(data.marks) &&
    Array.isArray(data.bots) && data.bots.length<=50 && data.bots.every(b=>
      typeof b?.id==='string' && /^[\w-]+$/.test(b.id) && clip(b.name,24) && clip(b.brief,1800)) &&
    Object.values(data.marks).every(m=>map(m) && (!m.state||['auto','needs','waiting','done'].includes(m.state)) &&
      (!m.participants||Array.isArray(m.participants)&&m.participants.every(id=>typeof id==='string')) &&
      (!m.history||Array.isArray(m.history)&&m.history.every(map)) &&
      (!m.pending||map(m.pending)&&typeof m.pending.requestId==='string'));
  check(valid,'Bot 设置格式无效，已保留原文件');
  return data;
}

function summarize(t,p) {
  const turn=t.turns?.at(-1), messages=t.messages||[];
  const last=messages.at(-1);
  // Preserve the last explicit handoff through follow-up turns without
  // interpreting assistant output, pasted documents or arbitrary prose.
  let requestId, requestedBot;
  for(let i=messages.length-1;i>=0;i--){
    const m=messages[i];
    if(m.role!=='user'||!m.text||m.text.length>80)continue;
    const match=/^(?:让(.{1,24}?)(?:来)?继续|交给(.{1,24})接管)$/.exec(m.text.replace(/[\s，。！!]/g,'').toLowerCase());
    if(match){
      requestId=m.id||m.turnId;
      requestedBot=match[1]||match[2];
      break;
    }
  }
  const result=last?.role==='assistant' && last.parts?.findLast(i=>i.kind==='message');
  const busy=t.status?.type==='active' || turn?.status==='inProgress';
  const needs=t.status?.activeFlags?.find(f=>['waitingOnApproval','waitingOnUserInput'].includes(f));
  const activeItem=turn?.status==='inProgress' && turn.items?.findLast(item=>item.status==='inProgress');
  const progress=activeItem && new Map([
    ['commandExecution','执行命令'],['fileChange','修改文件'],['webSearch','搜索网页'],
    ['imageGeneration','生成图片'],['mcpToolCall','调用工具'],['dynamicToolCall','调用工具']
  ]).get(activeItem.type);
  const state=needs||turn?.status==='failed'?'needs':busy?'running':'idle';
  const text=clip(result?.text||last?.text||last?.error,200);
  const stamp=digest(JSON.stringify([t.updatedAt,turn?.id,turn?.status,state,last?.id,text]));
  return {id:t.id,key:digest(JSON.stringify([p.host,p.account,t.id])),title:clip(t.title,140)||'未命名对话',
    updatedAt:t.updatedAt,state,text,stamp,requestedBot,requestId,workLog:workLog(t),
    attention:needs,progress:progress||undefined,startedAt:turn?.status==='inProgress' ? turn.startedAt : undefined,
    result:!!result && turn?.status==='completed',failed:turn?.status==='failed'};
}

// Only enqueue after an explicit confirmation. Never resume or acquire a Codex session.
async function enqueue(id,message) {
  const runtime=resolveRuntime();
  check(runtime.found && !/\.(cmd|bat)$/i.test(runtime.path),'此版本无法安全排队，请复制交接内容到 Codex。');
  const spec=command(runtime.path,['queue','--thread',id,'--message',message]);
  try {
    await execFile(spec.file,spec.args,{windowsHide:true,timeout:20000,maxBuffer:65536});
  } catch {
    throw Object.assign(Error('未能确认排队结果，请先检查 Codex。若没有收到，可复制交接内容手动发送。'),{httpStatus:502});
  }
}

class AgentDesk {
  constructor(manager,submit=enqueue) {
    this.manager=manager;
    this.file=path.join(path.dirname(manager.file),'agent-desk.jsonl');
    this.submit=submit;
    this.sending=new Set();
  }
  read() {
    const data=fs.existsSync(this.file)?codec.read(this.file):defaults();
    return validate(data);
  }
  recordBotThread(key,bot,sourceKey,title,mode){
    const d=this.read(),mark=d.marks[key]??={};
    mark.bot=bot;mark.managed=true;
    if(sourceKey){
      mark.sourceKey=sourceKey;
      const source=d.marks[sourceKey]??={};
      // Capture the sender before takeover replaces the source's current owner.
      mark.sourceBot=source.bot||'';
      if(source.receiver===bot)delete source.receiver;
      if(mode==='assist'){
        source.participants=[...new Set([...(source.participants||[]),bot])];
        record(source,'assist',bot,title);
      }else{
        source.bot=bot;
        source.requestId=this.projects().flatMap(p=>p.works).find(w=>w.key===sourceKey)?.requestId;
        record(source,'takeover',bot,title);
      }
    }
    record(mark,mode==='assist'?'review':'start',bot,title);
    d.revision++;
    codec.write(this.file,d);
  }
  async send(w,message,requestId,account){
    const client=this.manager.discovery?.client;
    if(client&&this.submit===enqueue){
      await client.connect();
      check(await this.manager.account(client)===account,'排队账号已变化，请重新连接',409);
      try{
        const result=await client.request('thread/queue/add',{threadId:w.id,clientUserMessageId:requestId,
          input:[{type:'text',text:message,text_elements:[]}]});
        check(result.queuedSubmission?.id,'请到原对话核实排队结果',502);
        return result.queuedSubmission.id;
      }catch(e){
        // A timeout may mean the message already arrived. Only fall back for a missing method.
        if(e.code!==-32601)throw e;
      }
    }
    await this.submit(w.id,message);
    return null;
  }
  projects() {
    const rev=this.manager.revision();
    if(this.cache?.rev!==rev){
      const projects=(this.manager.index?.()||this.manager.read().projects).map(p=>({
        id:p.id,name:p.name,sourceId:p.sourceId,cwd:p.primaryRoot||p.cwd,error:p.error,
        connected:!!p.connected && p.host===this.manager.hostIdentity(),
        works:Object.values(p.threads||{}).filter(t=>!t.archived).map(t=>this.manager.index?t.summary:summarize(t,p))
          .sort((a,b)=>b.updatedAt-a.updatedAt)
      }));
      this.cache={rev,projects};
    }
    return this.cache.projects;
  }
  snapshot(known) {
    const data=this.read(), projects=this.projects();
    const revision=this.cache.rev+'-'+data.revision;
    if(known===revision)return {unchanged:true};
    const computerName=require('node:os').hostname()||'我的电脑';
    const account={...accountProfile(data.account||{}),computerName};
    return {...data,account,autoLink:data.autoLink!==false,revision,projects,birdAvatars:avatars.birds};
  }
  async verify(project,work,queue=false) {
    const {manager}=this;
    const rev=this.cache.rev;
    const p=manager.read().projects.find(p=>p.id===project.id);
    check(p?.connected && p.host===manager.hostIdentity() && p.account===await manager.account(),'请重新连接原 Codex 账号并刷新项目',409);
    if(work){
      const t=p.threads[work.id];
      check(t && !t.archived && uuid.test(t.id),'只能打开当前项目中有效的 Codex 对话');
      const {thread}=await manager.client.call('thread/read',{threadId:t.id,includeTurns:false});
      check(thread?.id===t.id && !thread.archived && !thread.ephemeral && normalized(thread.cwd)===normalized(t.cwd) &&
        (thread.projectId ? thread.projectId===p.sourceId : p.confirmedThreadIds?.includes(t.id)),
        '对话归属已变化，请重新同步',409);
      if(queue)check(thread.updatedAt===t.updatedAt,'对话有新进展，请刷新后重新确认交接',409);
    }
    // The revision covers account, project binding and generation. Do not
    // reparse every archived conversation just to check for a concurrent edit.
    check(manager.revision()===rev,'项目已更新，请重试',409);
  }
  async change(b) {
    const d=this.read(),p=this.projects().find(x=>x.id===b.project);
    const w=p?.works.find(x=>x.key===b.key);
    const bot=d.bots.find(x=>x.id===b.bot);
    let origin,editedBot;
    if(b.action==='open'){
      check(p && (!b.key || w),'找不到项目或对话');
      await this.verify(p,w);
      return {id:w?.id,cwd:p.cwd};
    }
    check(b.revision===this.cache.rev+'-'+d.revision,'工作区已更新，请刷新后重试',409);
    if(b.action==='account'){
      check(b.account&&typeof b.account==='object'&&!Array.isArray(b.account),'账号资料无效');
      d.account=accountProfile(b.account);
    } else if(b.action==='auto-link'){
      check(typeof b.enabled==='boolean','自动关联设置无效');
      d.autoLink=b.enabled;
    } else if(b.action==='receiver'){
      check(b.receiver===''||b.receiver==='human:me'||d.bots.some(x=>x.id===b.receiver),'下一位接手人无效');
      const task=d.plans?.find(plan=>plan.project===b.project)?.tasks.find(t=>t.id===b.task);
      if(b.live){
        // This local routing preference has no permission to submit a turn.
        check(typeof b.live==='string'&&uuid.test(b.live)&&!b.key&&!b.task,'实时工作标识无效');
        const pending=d.liveReceivers??={};
        if(b.receiver)pending[b.live]=b.receiver;
        else delete pending[b.live];
      }else{
        check(b.key?w&&!b.task:task&&!task.work,'找不到这项工作');
        const target=w?(d.marks[w.key]??={}):task;
        if(w&&d.liveReceivers)delete d.liveReceivers[w.id];
        if(b.receiver)target.receiver=b.receiver;
        else delete target.receiver;
      }
    } else if(b.action==='plan'){
      require('./agent-plan.cjs').updatePlan(d,p,b);
    } else if(b.action==='bot'){
      check(!b.bot||bot,'找不到 Bot');
      const name=clip(b.name,24),brief=clip(b.brief,1800);
      check(name && !d.bots.some(x=>x!==bot && x.name.toLowerCase()===name.toLowerCase()),'请输入不重复的 Bot 名称');
      check(brief,'请填写 Bot 的职责');
      check(bot||d.bots.length<50,'最多添加 50 个 Bot');
      check(bot||b.origin,'请绑定 Codex 项目或已有 Work');
      check(bot||b.key===undefined,'请通过 Codex 主 Work 绑定');
      const home=bot?.home||'';
      const avatar=avatars.resolve(b.avatar??bot?.avatar).id;
      const priorColor=avatar===avatars.resolve(bot?.avatar).id?bot?.avatarColor:undefined;
      const item={name,brief,home,avatar,avatarColor:avatars.color(avatar,b.avatarColor??priorColor)};
      if(b.origin!==undefined){
        check(!bot&&!b.key&&this.primary,'只能在添加 Bot 时选择主 Work 的来源');
        origin=await this.primary.prepare(b.origin);
        check(b.revision===this.manager.revision()+'-'+this.read().revision,'工作区已更新，请刷新后重试',409);
      }
      editedBot=bot?.id||randomUUID();
      if(bot)Object.assign(bot,item);else d.bots.push({id:editedBot,...item});
    } else if(b.action==='home'){
      check(p && (!b.key||w),'请选择本项目的对话');
      if(w)d.homes[p.id]=w.key;else delete d.homes[p.id];
    } else {
      check(w,'找不到这条对话');
      const mark=d.marks[w.key]??={};
      check(!this.sending.has(w.key),'正在提交交接，请稍候',409);
      if(b.action==='assign'){
        check(bot||b.bot==='','找不到 Bot');
        if(mark.receiver===b.bot)delete mark.receiver;
        if(d.liveReceivers?.[w.id]===b.bot)delete d.liveReceivers[w.id];
        mark.bot=b.bot;
        mark.requestId=w.requestId;
        record(mark,'assign',b.bot);
      } else if(b.action==='state'){
        check(['needs','waiting','done','auto'].includes(b.state),'请选择工作状态');
        mark.state=b.state;
        if(b.state==='done')delete mark.receiver;
        if(b.state==='done'&&d.liveReceivers)delete d.liveReceivers[w.id];
        mark.stamp=w.stamp;
        mark.reason=clip(b.reason,160);
        record(mark,b.state,mark.bot,mark.reason);
      } else if(b.action==='queue'){
        const message=clip(b.message,4000);
        check(message && bot && b.message===message,'请核对交接内容与 Bot');
        const ticket=digest(w.stamp+message);
        check(mark.ticket!==ticket,'同一条交接已经排队，请等待同步',409);
        check(!mark.pending,'上次排队结果尚待核对，请先查看原对话',409);
        this.sending.add(w.key);
        try{
          await this.verify(p,w,true);
          const policy=this.profiles?.require(this.manager.index().find(x=>x.id===p.id)?.account,bot.id);
          check(!policy?.config.readOnly,'只读 Bot 不可向原工作排队');
          check(this.read().revision===d.revision,'交接内容已变化，请重试',409);
          const requestId=randomUUID();
          mark.pending={requestId,bot:bot.id,at:Date.now(),ticket};
          d.revision++;
          codec.write(this.file,d);
          let queuedId;
          try{queuedId=await this.send(w,message,requestId,this.manager.read().projects.find(x=>x.id===p.id)?.account);}
          catch{check(false,'未能确认排队结果，请先检查原对话，避免重复发送',502);}
          // Other projects can change while the CLI is running.
          const next=this.read();
          const current=next.marks[w.key];
          check(current?.pending?.requestId===requestId,'请到原对话核实排队结果',409);
          delete current.pending;
          if(current.receiver===bot.id)delete current.receiver;
          Object.assign(current,{bot:bot.id,requestId:w.requestId,ticket,queuedId,queuedStamp:w.stamp});
          record(current,'queue',bot.id,message);
          next.revision++;
          codec.write(this.file,next);
          return this.snapshot();
        } finally { this.sending.delete(w.key); }
      } else if(b.action==='checked'){
        check(mark.pending&&mark.pending.requestId===b.requestId,'排队记录已变化',409);
        record(mark,'checked',mark.pending.bot);
        delete mark.pending;
      } else check(false,'未知操作');
    }
    d.revision++;
    // No await between the revision check, reservation and desk write. Only
    // create a native Work after the Bot has a durable identity.
    const reserved=origin&&this.primary.save(origin.scope,editedBot,undefined,origin.row);
    try{codec.write(this.file,d);}
    catch(error){
      if(reserved)this.primary.save(origin.scope,editedBot,reserved,null);
      throw error;
    }
    if(!editedBot||!this.primary)return this.snapshot();
    let warnings=[];
    try{
      if(origin?.row.phase==='planned'){
        const result=await this.primary.open(origin.account,origin.scope,editedBot);
        warnings=result.warnings;
      }else warnings=this.primary.sync({bot:editedBot});
    }catch(e){
      warnings=[e.httpStatus?e.message:origin?.row.phase==='planned'?'已保存 Bot，请检查 Codex 后点击它继续创建主 Work':'已保存 Bot，配置同步未完成，请重新打开 Bot'];
    }
    return {...this.snapshot(),botNotice:warnings[0]};
  }
}
module.exports={AgentDesk,summarize,validate};
