'use strict';
const fs=require('node:fs/promises');
const path=require('node:path');
const os=require('node:os');
const {createHash}=require('node:crypto');
const {ProjectDiscovery}=require('./work-project-discovery.cjs');

const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const starts=new Set(['task_started','turn_started']);
const stops=new Set(['task_complete','task_failed','turn_aborted','turn_completed','turn_cancelled','thread_rolled_back']);
const minute=60000;
const clean=value=>typeof value==='string'?value.trim().slice(0,140):'';
// Restored Codex rows can use extended drive paths while new rows use C:\…
// Compare like forms without changing the path used for long-path file I/O.
function sessionPath(value){
  return process.platform==='win32'?value.replace(/^\\\\\?\\(?=[a-z]:\\)/i,''):value;
}
function directory(value){
  if(typeof value!=='string'||!path.isAbsolute(value))return '';
  const name=path.resolve(value);
  return process.platform==='win32'?name.replace(/^\\\\\?\\/,'').toLowerCase():name;
}

function projectLabel(t,projects,workspace=[],includeId=false){
  const label=(p,basis)=>({group:clean(p.name),basis,...(includeId?{sourceId:p.id}:{})});
  const exact=t.projectId&&projects.find(p=>p.id===t.projectId);
  if(exact)return label(exact,'project');
  const cwd=directory(t.cwd);
  const matches=!t.projectId&&cwd?projects.filter(p=>p.roots.some(r=>directory(r)===cwd)):[];
  if(matches.length===1)return label(matches[0],'directory');
  const roots=new Set(workspace.map(directory).filter(Boolean));
  if(roots.size&&roots.has(cwd)&&matches.length>1){
    const complete=matches.filter(p=>p.roots.length===roots.size&&
      new Set(p.roots.map(directory)).size===roots.size&&p.roots.every(r=>roots.has(directory(r))));
    if(complete.length===1)return label(complete[0],'directory');
  }
  return {group:clean(cwd&&path.basename(t.cwd))||'未归属项目',basis:'unknown',
    candidates:matches.slice(0,5).map(p=>clean(p.name))};
}

async function workspaceRoots(file,id){
  const stream=await fs.open(file,'r');
  try{
    const buf=Buffer.allocUnsafe(256*1024);
    const {bytesRead}=await stream.read(buf,0,buf.length,0);
    const end=buf.subarray(0,bytesRead).indexOf(10);
    if(end<0)return [];
    const record=JSON.parse(buf.toString('utf8',0,end));
    const roots=record.payload?.runtime_workspace_roots;
    return record.type==='session_meta'&&record.payload?.id===id&&Array.isArray(roots)?roots:[];
  }finally{await stream.close();}
}

// Resolve only metadata of a local rollout belonging to this exact Codex thread.
async function threadRoots(t,home=process.env.CODEX_HOME||path.join(os.homedir(),'.codex')){
  const file=t.path,dir=path.join(home,'sessions');
  if(!uuid.test(t.id)||typeof file!=='string'||!path.isAbsolute(file)||
    !path.basename(file).endsWith('-'+t.id+'.jsonl'))return [];
  const relative=path.relative(sessionPath(dir),sessionPath(file));
  if(path.isAbsolute(relative)||relative.startsWith('..'))return [];
  try{
    const [real,root]=await Promise.all([fs.realpath(file),fs.realpath(dir)]);
    if(!sessionPath(real).startsWith(sessionPath(root)+path.sep)||path.basename(real)!==path.basename(file)||
      !(await fs.stat(real)).isFile())return [];
    return await workspaceRoots(real,t.id);
  }catch{return [];}
}

function quotaSample(payload,at){
  const limit=payload?.rate_limits;
  if(limit?.limit_id!=='codex')return null;
  const window=limit.primary??limit.secondary;
  const used=window?.used_percent,minutes=window?.window_minutes,reset=window?.resets_at;
  if(!Number.isFinite(used)||used<0||used>100||!Number.isSafeInteger(minutes)||minutes<=0||
     !Number.isSafeInteger(reset)||reset*1000<=at)return null;
  return {usedPercent:Math.round(used),windowMinutes:minutes,resetAt:reset*1000,at};
}

// Retain only the header across blocks, even for multi-megabyte tool responses.
// A lifecycle tag quoted inside a message must never count as an event.
const eventHeader=/^\s*\{\s*"timestamp"\s*:\s*"([^"]+)"\s*,\s*"type"\s*:\s*"event_msg"\s*,\s*"payload"\s*:\s*\{\s*"type"\s*:\s*"([a-z_]+)"/;
// Scan backwards. A tool acknowledgement only means the question was delivered.
// Match the user's structured reply by call and question index, never by prose.
function inspectQuestion(line,scan){
  const head=line.subarray(0,256);
  if(!head.includes('"message"')&&!head.includes('"function_call"')&&!head.includes('"custom_tool_call"')&&
     !line.includes('request_user_input_async')&&!line.includes('send_user_message_question_reply')&&!line.includes('accepted'))return;
  const {closed}=scan;
  try{
    const {type,payload:p,timestamp}=JSON.parse(line.toString('utf8'));
    if(type!=='response_item')return;
    // In reverse order, look for execution after an assistant response to
    // a later user message. Time, read receipts and tool activity alone do not count.
    if(p.type==='custom_tool_call'||(p.type==='function_call'&&
       !['request_user_input_async','send_message_to_user_async'].includes(p.name))){
      scan.work=true;
    }else if(p.type==='message'&&p.role==='assistant'&&scan.work){
      if(p.content?.some(part=>part.type==='output_text'&&part.text?.trim()))scan.responded=true;
    }else if(p.type==='message'&&p.role==='user'){
      for(const part of p.content){
        if(part.type!=='input_text')continue;
        const match=part.text.trim().match(/^<send_user_message_question_reply>\s*([\s\S]+?)\s*<\/send_user_message_question_reply>$/);
        if(!match){
          const text=part.text.trim();
          if(scan.responded&&text&&!text.startsWith('<')&&!text.startsWith('# AGENTS.md'))scan.followUp=true;
          continue;
        }
        for(const reply of JSON.parse(match[1])){
          const [name,id,index]=JSON.parse(reply.questionItemId);
          if(name!=='request_user_input_async'||typeof id!=='string'||!Number.isInteger(index))continue;
          const key=id+':'+index,at=Date.parse(timestamp);
          if(!closed.has(key)&&Number.isFinite(at))closed.set(key,{at,followUp:scan.followUp});
        }
      }
    }else if(p.type==='function_call_output'){
      if(JSON.parse(p.output)?.accepted===false)closed.set(p.call_id,0);
    }else if(p.type==='function_call'&&p.name==='request_user_input_async'&&typeof p.call_id==='string'&&!closed.has(p.call_id)){
      const at=Date.parse(timestamp),questions=JSON.parse(p.arguments)?.questions;
      if(Number.isFinite(at)&&Array.isArray(questions)&&questions.length){
        const answers=questions.map((_,i)=>closed.get(p.call_id+':'+i)).filter(a=>a?.at>=at);
        const remaining=questions.length-answers.length;
        if(!remaining)return {repliedAt:Math.max(...answers.map(a=>a.at))};
        // Retire only a partial group superseded after its latest answer.
        // Preserve counts in case Codex still explicitly requests input.
        const resumedAfterInput=answers.length>0&&answers.every(a=>a.followUp);
        return {askedAt:at,questions:{remaining,total:questions.length},...(resumedAfterInput?{resumedAfterInput}:{})};
      }
    }
  }catch{} // Ignore incomplete records. Do not retain or log questions and answers.
}
async function lastTurn(file,size,threadId){
  const stream=await fs.open(file,'r');
  try{
    let pos=size,carry=Buffer.alloc(0),last=0,partial=true,turn=null,quota=null;
    const block=128*1024,scan={closed:new Map(),work:false,responded:false,followUp:false};
    let pendingQuestion,repliedAt,progress;
    while(pos>0&&size-pos<32*1024*1024){
      const length=Math.min(block,pos);
      pos-=length;
      const buf=Buffer.allocUnsafe(length);
      const {bytesRead}=await stream.read(buf,0,length,pos);
      if(bytesRead!==length)throw Error('会话已更新');
      const chunk=Buffer.concat([buf,carry]);
      let end=chunk.length;
      while(end>0){
        const i=chunk.lastIndexOf(10,end-1);
        if(i<0&&pos>0)break;
        const line=chunk.subarray(i+1,end);
        end=i;
        const tail=partial;
        partial=false;
        const prefix=line.subarray(0,180);
        if(!turn&&!pendingQuestion&&prefix.includes('response_item')){
          const question=inspectQuestion(line,scan);
          if(question?.askedAt)pendingQuestion=question;
          if(question?.repliedAt)repliedAt=Math.max(repliedAt||0,question.repliedAt);
          continue;
        }
        if(!line.length||!prefix.includes('event_msg'))continue;
        const header=line.subarray(0,512).toString('utf8').match(eventHeader);
        let at,kind,event;
        if(header&&!tail){
          at=Date.parse(header[1]);kind=header[2];
        }else{
          try{event=JSON.parse(line.toString('utf8'));}catch{continue;}
          if(event.type!=='event_msg')continue;
          at=Date.parse(event.timestamp);kind=event.payload?.type;
        }
        if(!Number.isFinite(at))continue;
        if(!last)last=at;
        // A delivered prompt, usage sample or pending command is not proof of execution.
        // Keep only timing from the newest successful action in this turn.
        if(!turn&&!progress&&threadId&&kind==='item_completed'&&
          (line.includes('"CommandExecution"')||line.includes('"FileChange"'))){
          try{
            const p=(event||JSON.parse(line.toString('utf8'))).payload;
            if(p.thread_id===threadId&&uuid.test(p.turn_id)&&p.item?.status==='completed'&&
               ['CommandExecution','FileChange'].includes(p.item.type)){
              progress={turn:p.turn_id,at,start:Number.isFinite(p.started_at_ms)?p.started_at_ms:at};
            }
          }catch{} // Partial records cannot establish progress.
        }
        if(!quota&&kind==='token_count'){
          try{quota=quotaSample((event||JSON.parse(line.toString('utf8'))).payload,at);}catch{}
        }
        if(!turn&&stops.has(kind)){
          let completed=false,outcome=kind==='task_failed'?'failed':
            kind==='turn_aborted'||kind==='turn_cancelled'?'stopped':undefined;
          if(kind==='task_complete'||kind==='turn_completed'){
            try{
              const body=(event||JSON.parse(line.toString('utf8'))).payload;
              completed=!body.error&&(!body.status||body.status==='completed');
              if(body.error||body.status==='failed')outcome='failed';
              else if(['cancelled','interrupted'].includes(body.status))outcome='stopped';
            }catch{} // A truncated result is terminal but cannot prove success.
          }
          turn={state:'ended',at,completed,...(outcome?{outcome}:{})};
        }
        if(starts.has(kind)){
          // Only an actual reply to a newer group can replace a retired one.
          if(!turn&&!event)try{event=JSON.parse(line.toString('utf8'));}catch{}
          const turnId=event?.payload?.turn_id;
          turn??={state:'running',at,last,...(uuid.test(turnId)?{turnId}:{}),...pendingQuestion,
            ...(progress&&progress.turn===turnId&&progress.at>=at?{progressAt:progress.at,progressStart:progress.start}:{}),
            ...(repliedAt&&(!pendingQuestion||pendingQuestion.resumedAfterInput)?{repliedAt}:{})};
          return {...turn,quota};
        }
        if(turn&&quota)return {...turn,quota};
      }
      carry=end>0?chunk.subarray(0,Math.min(end,64*1024)):Buffer.alloc(0);
    }
    return turn?{...turn,quota}:null;
  }finally{await stream.close();}
}

class CodexActivity{
  constructor(discovery=new ProjectDiscovery(),home=process.env.CODEX_HOME||path.join(os.homedir(),'.codex'),primary){
    this.primary=primary;
    this.discovery=discovery;
    this.root=path.join(home,'sessions');
    this.cache=new Map();
    this.older=new Map();
  }
  async event(t,root,now,includeOlder=false){
    const file=t.path;
    if(!root||typeof file!=='string'||!path.isAbsolute(file)||
      !path.basename(file).endsWith('-'+t.id+'.jsonl'))return null;
    const relative=path.relative(sessionPath(this.root),sessionPath(file));
    if(path.isAbsolute(relative)||relative.startsWith('..'))return null;
    const stat=await fs.stat(file);
    if(!stat.isFile()||(!includeOlder&&now-stat.mtimeMs>24*60*minute))return null;
    const cached=this.cache.get(t.id);
    const version=[file,stat.ino,stat.size,stat.mtimeMs].join(':');
    if(cached?.version===version)return cached.event;
    const real=await fs.realpath(file);
    if(!sessionPath(real).startsWith(sessionPath(root)+path.sep)||path.basename(real)!==path.basename(file))return null;
    const event=await lastTurn(real,stat.size,t.id);
    if((event?.state==='running'||event?.completed)&&!t.projectId){
      event.roots=cached?.event?.roots||await workspaceRoots(real,t.id).catch(()=>[]);
    }
    this.cache.set(t.id,{version,event,real,size:stat.size,ino:stat.ino});
    return event;
  }
  async catalog(){
    const threads=new Map(),pages=new Set(),unreadById={},revisions=new Map();
    let cursor;
    do{
      const result=await this.discovery.client.call('thread/list',{
        currentAccountOnly:true,archived:false,limit:100,sortKey:'recency_at',useStateDbOnly:true,
        modelProviders:[],sourceKinds:['vscode','cli','exec','appServer'],...(cursor?{cursor}:{})
      });
      for(const t of result.data){
        if(t.archived||t.ephemeral||t.parentThreadId||!uuid.test(t.id))continue;
        threads.set(t.id,t);
        // Absence is unknown, not a read receipt. Keep turn IDs and revisions private.
        const position=result.readStates?.[t.id]?.firstUnread;
        if(position===null)unreadById[t.id]=false;
        else if(position?.type==='turn'||position?.type==='threadStart'){
          unreadById[t.id]=true;
          const revision=result.readStates[t.id].revision;
          if(typeof revision==='string'&&revision)revisions.set(t.id,revision);
        }
      }
      cursor=result.nextCursor;
      if(cursor&&pages.has(cursor))throw Error('会话分页异常');
      pages.add(cursor);
    }while(cursor);
    return {threads,unreadById,revisions};
  }
  // Only acknowledge the exact revisions shown when the user clicked 全部已读.
  async readCompleted(entries){
    if(!Array.isArray(entries)||entries.length>100||entries.some(e=>!uuid.test(e?.id)||typeof e.token!=='string'))
      throw Error('已完成对话列表无效');
    const {threads,unreadById,revisions}=await this.catalog();
    const read=[];
    const reserved=this.primary?.entries().ids;
    for(const {id,token} of entries){
      if(reserved?.has(id))continue;
      const t=threads.get(id),expectedRevision=revisions.get(id);
      if(!t||t.status?.type==='active'||read.includes(id))continue;
      if(unreadById[id]===false){read.push(id);continue;}
      if(!expectedRevision||receiptToken(id,expectedRevision)!==token)continue;
      try{
        const result=await this.discovery.client.request('thread/readState/update',{
          threadId:id,operation:{type:'read'},expectedRevision
        });
        if(result?.readState?.firstUnread===null)read.push(id);
      }catch{/* Keep conflicts unread until a new explicit action. */}
    }
    this.result=null;
    return {read};
  }
  async completionWithoutFile(t,now){
    const saved=this.older.get(t.id);
    if(saved?.updatedAt===t.updatedAt&&saved.expires>now)return saved.event;
    // A missing rollout does not imply success. Ask for just the latest turn header.
    const result=await this.discovery.client.call('thread/turns/list',{
      threadId:t.id,limit:1,itemsView:'notLoaded',deferImages:true
    },5000).catch(()=>null);
    const last=result?.data?.[0];
    const at=(last?.completedAt||t.updatedAt)*1000;
    const outcome=last?.error||last?.status==='failed'?'failed':
      ['cancelled','interrupted'].includes(last?.status)?'stopped':undefined;
    const event=at>0&&at<=now+minute&&(last?.status==='completed'||outcome&&this.primary?.entries().ids.has(t.id))
      ?{state:'ended',completed:!outcome,at,...(outcome?{outcome}:{})}:null;
    this.older.set(t.id,{updatedAt:t.updatedAt,event,expires:now+(event?10:1)*minute});
    return event;
  }
  async scan(){
    // The account-scoped catalog is required even when account/read is unavailable.
    const {threads,unreadById,revisions}=await this.catalog();
    const receiptTokens=Object.fromEntries([...revisions].map(([id,rev])=>[id,receiptToken(id,rev)]));
    const now=Date.now();
    if(!this.projects||now-this.projectTime>minute){
      this.projects=await this.discovery.list().catch(()=>[]);
      this.projectTime=now;
    }
    const root=await fs.realpath(this.root).catch(()=>null);
    for(const id of this.cache.keys())if(!threads.has(id))this.cache.delete(id);
    for(const id of this.older.keys())if(!threads.has(id))this.older.delete(id);
    const active=[],ended=[],uncertain=[],completed=[],needs=[];
    let quota=null;
    let missing=0;
    const reserved=this.primary?.entries().ids;
    const queue=[...threads.values()];
    const observed=new Map();
    const inspect=async t=>{
      // Check older unread replies too. Keep them in this session after opening.
      const includeOlder=reserved?.has(t.id)||unreadById[t.id]===true||this.cache.get(t.id)?.keepOlder===true||
        (this.older.get(t.id)?.event&&this.older.get(t.id).updatedAt===t.updatedAt);
      let event=await this.event(t,root,now,includeOlder).catch(()=>null);
      const flags=t.status?.activeFlags||[];
      const flag=flags.includes('waitingOnApproval')?'waitingOnApproval':flags.find(f=>f==='waitingOnUserInput');
      if(!reserved?.has(t.id)&&!t.attachedToThreadId){
        const label=projectLabel(t,this.projects,event?.roots,true);
        // Native flags alone have no request timestamp. Require a later action
        // than the first observation of this flag on this particular turn.
        const prior=this.observed?.get(t.id);
        const since=flag&&prior?.flag===flag&&prior.record?.event?.turnId===event?.turnId?prior.since:now;
        observed.set(t.id,{id:t.id,cwd:t.cwd,projectId:t.projectId,sourceId:label.sourceId,
          flag,since,
          record:event?.state==='running'?this.cache.get(t.id):undefined});
      }
      if(event?.completed&&includeOlder)this.cache.get(t.id).keepOlder=true;
      const sample=event?.quota;
      if(sample&&sample.at<=now+minute&&now-sample.at<24*60*minute&&sample.resetAt>now&&sample.at>(quota?.at||0))quota=sample;
      if(flag||(event?.askedAt&&!event.resumedAfterInput)){
        const at=event?.askedAt||event?.at||t.updatedAt*1000;
        needs.push({id:t.id,title:clean(t.name)||'未命名对话',...projectLabel(t,this.projects,event?.roots,true),
          attention:flag||'waitingOnUserInput',at,
          ...(event?.questions&&flag!=='waitingOnApproval'?{questions:event.questions}:{})});
        return;
      }
      const direct=t.status?.type==='active';
      if(direct||event?.state==='running')this.older.delete(t.id);
      if(!direct&&!event&&includeOlder)event=await this.completionWithoutFile(t,now);
      if(!direct&&event?.state==='ended'){
        ended.push({id:t.id,at:event.at,...(reserved?.has(t.id)&&event.outcome?{outcome:event.outcome}:{})});
        if(event.completed&&(includeOlder||now-event.at<24*60*minute)&&event.at<=now+minute){
          completed.push({id:t.id,title:clean(t.name)||'未命名对话',...projectLabel(t,this.projects,event.roots,true),at:event.at});
        }
        return;
      }
      if(!direct&&!event){
        if(!reserved?.has(t.id)&&now-t.updatedAt*1000<10*minute)missing++;
        return;
      }
      const start=event?.state==='running'?event.at:undefined;
      const last=start?event.last:now;
      if(!direct&&(now-last>60*minute||last>now+minute))return;
      const row={id:t.id,title:clean(t.name)||'未命名对话',...projectLabel(t,this.projects,event?.roots,true),
        startedAt:start,updatedAt:start?last:t.updatedAt*1000,...(event?.repliedAt?{repliedAt:event.repliedAt}:
          event?.resumedAfterInput?{resumedAfterInput:true}:{})};
      if(!direct&&now-last>10*minute)uncertain.push(row);
      else active.push(row);
    };
    await Promise.all(Array.from({length:8},async()=>{while(queue.length)await inspect(queue.pop());}));
    active.sort((a,b)=>(b.startedAt||0)-(a.startedAt||0)||a.id.localeCompare(b.id));
    ended.sort((a,b)=>a.id.localeCompare(b.id));
    uncertain.sort((a,b)=>a.id.localeCompare(b.id));
    completed.sort((a,b)=>b.at-a.at||a.id.localeCompare(b.id));
    needs.sort((a,b)=>b.at-a.at||a.id.localeCompare(b.id));
    // Keep local log handles separate from all renderer and IPC payloads.
    this.observed=observed;
    return {activityVersion:4,active,needs,uncertain,ended,completed,unreadById,receiptTokens,quota,missing,checked:threads.size};
  }
  async snapshot(fresh=false){
    if(fresh&&this.pending)await this.pending;
    if(this.pending)return this.pending;
    if(!fresh&&this.result&&Date.now()-this.time<(this.result.needs.length?500:1500))return Promise.resolve(this.result);
    this.pending=this.scan().then(result=>{
      this.result=result;this.time=Date.now();return result;
    }).finally(()=>{this.pending=null;});
    return this.pending;
  }
}
function receiptToken(id,revision){
  return createHash('sha256').update(id+'\n'+revision).digest('hex');
}
module.exports={CodexActivity,lastTurn,projectLabel,threadRoots};

if(require.main===module&&process.send){
  const primary=new (require('./bot-primary.cjs').PrimaryIndex)(
    path.join(process.env.EGGIST_DATA_DIR||path.join(os.homedir(),'.eggist'),'bot-sessions'));
  const monitor=new CodexActivity(undefined,undefined,primary);
  process.on('disconnect',()=>{monitor.discovery.close();process.exit();});
  process.on('message',async request=>{
    if(request?.type==='read-completed'){
      const result=await monitor.readCompleted(request.entries).catch(()=>null);
      if(process.connected)process.send(result);
      return;
    }
    if(request!=='snapshot')return;
    const result=await monitor.snapshot().then(snapshot=>primary.project(snapshot)).catch(()=>null);
    if(process.connected)process.send(result);
  });
}
