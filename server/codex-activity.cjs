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
function directory(value){
  if(typeof value!=='string'||!path.isAbsolute(value))return '';
  const name=path.resolve(value);
  return process.platform==='win32'?name.replace(/^\\\\\?\\/,'').toLowerCase():name;
}

function projectLabel(t,projects,workspace=[]){
  const exact=t.projectId&&projects.find(p=>p.id===t.projectId);
  if(exact)return {group:clean(exact.name),basis:'project'};
  const cwd=directory(t.cwd);
  const matches=!t.projectId&&cwd?projects.filter(p=>p.roots.some(r=>directory(r)===cwd)):[];
  if(matches.length===1)return {group:clean(matches[0].name),basis:'directory'};
  const roots=new Set(workspace.map(directory).filter(Boolean));
  if(roots.size&&roots.has(cwd)&&matches.length>1){
    const complete=matches.filter(p=>p.roots.length===roots.size&&
      new Set(p.roots.map(directory)).size===roots.size&&p.roots.every(r=>roots.has(directory(r))));
    if(complete.length===1)return {group:clean(complete[0].name),basis:'directory'};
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
function inspectQuestion(line,closed){
  if(!line.includes('request_user_input_async')&&!line.includes('send_user_message_question_reply')&&!line.includes('accepted'))return;
  try{
    const {type,payload:p,timestamp}=JSON.parse(line.toString('utf8'));
    if(type!=='response_item')return;
    if(p.type==='message'&&p.role==='user'){
      for(const part of p.content){
        if(part.type!=='input_text')continue;
        const match=part.text.trim().match(/^<send_user_message_question_reply>\s*([\s\S]+?)\s*<\/send_user_message_question_reply>$/);
        if(!match)continue;
        for(const reply of JSON.parse(match[1])){
          const [name,id,index]=JSON.parse(reply.questionItemId);
          if(name==='request_user_input_async'&&typeof id==='string'&&Number.isInteger(index))closed.set(id+':'+index,Date.parse(timestamp));
        }
      }
    }else if(p.type==='function_call_output'){
      if(JSON.parse(p.output)?.accepted===false)closed.set(p.call_id,0);
    }else if(p.type==='function_call'&&p.name==='request_user_input_async'&&typeof p.call_id==='string'&&!closed.has(p.call_id)){
      const at=Date.parse(timestamp),questions=JSON.parse(p.arguments)?.questions;
      if(Number.isFinite(at)&&Array.isArray(questions)&&questions.length){
        const answers=questions.map((_,i)=>closed.get(p.call_id+':'+i));
        return answers.every(Number.isFinite)?{repliedAt:Math.max(...answers)}:{askedAt:at};
      }
    }
  }catch{} // Ignore incomplete records. Do not retain or log questions and answers.
}
async function lastTurn(file,size){
  const stream=await fs.open(file,'r');
  try{
    let pos=size,carry=Buffer.alloc(0),last=0,partial=true,turn=null,quota=null;
    const block=128*1024,closed=new Map();
    let askedAt,repliedAt;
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
        if(!turn&&!askedAt&&prefix.includes('response_item')){
          const question=inspectQuestion(line,closed);
          askedAt=question?.askedAt;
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
        if(!quota&&kind==='token_count'){
          try{quota=quotaSample((event||JSON.parse(line.toString('utf8'))).payload,at);}catch{}
        }
        if(!turn&&stops.has(kind)){
          let completed=false;
          if(kind==='task_complete'||kind==='turn_completed'){
            try{
              const body=(event||JSON.parse(line.toString('utf8'))).payload;
              completed=!body.error&&(!body.status||body.status==='completed');
            }catch{} // A truncated result is terminal but cannot prove success.
          }
          turn={state:'ended',at,completed};
        }
        if(starts.has(kind)){
          turn??={state:'running',at,last,...(askedAt?{askedAt}:repliedAt?{repliedAt}:{})};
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
  constructor(discovery=new ProjectDiscovery(),home=process.env.CODEX_HOME||path.join(os.homedir(),'.codex')){
    this.discovery=discovery;
    this.root=path.join(home,'sessions');
    this.cache=new Map();
    this.older=new Map();
  }
  async event(t,root,now,includeOlder=false){
    const file=t.path;
    if(!root||typeof file!=='string'||!path.isAbsolute(file)||
      !path.basename(file).endsWith('-'+t.id+'.jsonl'))return null;
    const relative=path.relative(this.root,file);
    if(path.isAbsolute(relative)||relative.startsWith('..'))return null;
    const stat=await fs.stat(file);
    if(!stat.isFile()||(!includeOlder&&now-stat.mtimeMs>24*60*minute))return null;
    const cached=this.cache.get(t.id);
    const version=[file,stat.ino,stat.size,stat.mtimeMs].join(':');
    if(cached?.version===version)return cached.event;
    const real=await fs.realpath(file);
    if(!real.startsWith(root+path.sep)||path.basename(real)!==path.basename(file))return null;
    const event=await lastTurn(real,stat.size);
    if((event?.state==='running'||event?.completed)&&!t.projectId){
      event.roots=cached?.event?.roots||await workspaceRoots(real,t.id).catch(()=>[]);
    }
    this.cache.set(t.id,{version,event});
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
    for(const {id,token} of entries){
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
    const event=last?.status==='completed'&&!last.error&&at>0&&at<=now+minute
      ?{state:'ended',completed:true,at}:null;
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
    const queue=[...threads.values()];
    const inspect=async t=>{
      // Check older unread replies too. Keep them in this session after opening.
      const includeOlder=unreadById[t.id]===true||this.cache.get(t.id)?.keepOlder===true||
        (this.older.get(t.id)?.event&&this.older.get(t.id).updatedAt===t.updatedAt);
      let event=await this.event(t,root,now,includeOlder).catch(()=>null);
      if(event?.completed&&includeOlder)this.cache.get(t.id).keepOlder=true;
      const sample=event?.quota;
      if(sample&&sample.at<=now+minute&&now-sample.at<24*60*minute&&sample.resetAt>now&&sample.at>(quota?.at||0))quota=sample;
      const flag=t.status?.activeFlags?.find(f=>['waitingOnApproval','waitingOnUserInput'].includes(f));
      if(flag||event?.askedAt){
        const at=event?.askedAt||event?.at||t.updatedAt*1000;
        needs.push({id:t.id,title:clean(t.name)||'未命名对话',...projectLabel(t,this.projects,event?.roots),
          attention:flag||'waitingOnUserInput',at});
        return;
      }
      const direct=t.status?.type==='active';
      if(direct||event?.state==='running')this.older.delete(t.id);
      if(!direct&&!event&&includeOlder)event=await this.completionWithoutFile(t,now);
      if(!direct&&event?.state==='ended'){
        ended.push({id:t.id,at:event.at});
        if(event.completed&&(includeOlder||now-event.at<24*60*minute)&&event.at<=now+minute){
          completed.push({id:t.id,title:clean(t.name)||'未命名对话',...projectLabel(t,this.projects,event.roots),at:event.at});
        }
        return;
      }
      if(!direct&&!event){
        if(now-t.updatedAt*1000<10*minute)missing++;
        return;
      }
      const start=event?.state==='running'?event.at:undefined;
      const last=start?event.last:now;
      if(!direct&&(now-last>60*minute||last>now+minute))return;
      const row={id:t.id,title:clean(t.name)||'未命名对话',...projectLabel(t,this.projects,event?.roots),
        startedAt:start,updatedAt:start?last:t.updatedAt*1000,...(event?.repliedAt?{repliedAt:event.repliedAt}:{})};
      if(!direct&&now-last>10*minute)uncertain.push(row);
      else active.push(row);
    };
    await Promise.all(Array.from({length:8},async()=>{while(queue.length)await inspect(queue.pop());}));
    active.sort((a,b)=>(b.startedAt||0)-(a.startedAt||0)||a.id.localeCompare(b.id));
    ended.sort((a,b)=>a.id.localeCompare(b.id));
    uncertain.sort((a,b)=>a.id.localeCompare(b.id));
    completed.sort((a,b)=>b.at-a.at||a.id.localeCompare(b.id));
    needs.sort((a,b)=>b.at-a.at||a.id.localeCompare(b.id));
    return {active,needs,uncertain,ended,completed,unreadById,receiptTokens,quota,missing,checked:threads.size};
  }
  snapshot(){
    if(this.pending)return this.pending;
    if(this.result&&Date.now()-this.time<(this.result.needs.length?500:1500))return Promise.resolve(this.result);
    this.pending=this.scan().then(result=>{
      this.result=result;this.time=Date.now();return result;
    }).finally(()=>{this.pending=null;});
    return this.pending;
  }
}
function receiptToken(id,revision){
  return createHash('sha256').update(id+'\n'+revision).digest('hex');
}
module.exports={CodexActivity,lastTurn,projectLabel};

if(require.main===module&&process.send){
  const monitor=new CodexActivity();
  process.on('disconnect',()=>{monitor.discovery.close();process.exit();});
  process.on('message',async request=>{
    if(request?.type==='read-completed'){
      const result=await monitor.readCompleted(request.entries).catch(()=>null);
      if(process.connected)process.send(result);
      return;
    }
    if(request!=='snapshot')return;
    const result=await monitor.snapshot().catch(()=>null);
    if(process.connected)process.send(result);
  });
}
