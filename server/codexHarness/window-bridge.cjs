'use strict';
const {randomUUID}=require('node:crypto');
const fail=(code,message)=>Object.assign(new Error(message),{code});
function createWindowBridge({driver,catalog,pollMs=100}={}){
 driver ||= require('./window-driver.cjs').createUiaDriver();
 const official=()=>catalog||(catalog=require('./project-catalog.cjs').createProjectCatalog());
 const pendingAssociations=new Map();
 const threadKey=(p,t)=>p+':'+t;
 const liveCaptures=new Map();
 const captureKey=(projectId,threadId,userId)=>projectId+':'+threadId+':'+userId;
 function mergeSeen(previous,visible,merge=(a,b)=>b){
  const result=structuredClone(previous||[]);
  for(let i=0;i<visible.length;i++){
   const value=visible[i],at=result.findIndex(x=>x.id===value.id);
   if(at>=0){result[at]=merge(result[at],structuredClone(value));continue;}
   const next=visible.slice(i+1).map(x=>result.findIndex(y=>y.id===x.id)).find(n=>n>=0);
   result.splice(next===undefined?result.length:next,0,structuredClone(value));
  }
  return result;
 }
 function captureLive(){
  if(!current.projectId||!current.threadId||!current.liveNativeUserId||!current.liveUserCanonicalId)return;
  const key=captureKey(current.projectId,current.threadId,current.liveUserCanonicalId),old=liveCaptures.get(key);
  const start=current.messages.findIndex(m=>m.role==='user'&&m.id===current.liveNativeUserId);
  if(start<0&&!old)return;
  let end=current.messages.findIndex((m,i)=>i>start&&m.role==='user');if(end<0)end=current.messages.length;
  const visible=(start>=0?current.messages.slice(start+1,end):current.messages.filter(m=>old.messages.some(x=>x.id===m.id))).filter(m=>m.role==='assistant'&&m.blocks.some(b=>b.text||b.rows?.length));if(!visible.length)return;
  const messages=mergeSeen(old?.messages,visible,(a,b)=>({...b,blocks:mergeSeen(a.blocks,b.blocks)}));
  const value={projectId:current.projectId,threadId:current.threadId,userId:current.liveUserCanonicalId,messages,interrupted:old?.interrupted||false};
  value.bytes=Buffer.byteLength(JSON.stringify(value));if(value.bytes>32*1024*1024)return;
  liveCaptures.delete(key);liveCaptures.set(key,value);let bytes=[...liveCaptures.values()].reduce((n,c)=>n+c.bytes,0);
  while(liveCaptures.size>64||bytes>32*1024*1024){const first=liveCaptures.keys().next().value;bytes-=liveCaptures.get(first).bytes;liveCaptures.delete(first);}
 }
 async function historyWithCaptures(projectId,threadId){
  const h=await official().history(projectId,threadId);
  associatePending(h,projectId,threadId);
  for(const [key,c] of liveCaptures){if(c.projectId!==projectId||c.threadId!==threadId)continue;const at=h.messages.findIndex(m=>m.role==='user'&&m.id===c.userId);if(at<0)continue;let end=h.messages.findIndex((m,i)=>i>at&&m.role==='user');if(end<0)end=h.messages.length;
   if(h.messages.slice(at+1,end).some(m=>m.role==='assistant')){liveCaptures.delete(key);continue;}
   const stopped=c.interrupted||(h.latestTurn&&c.userId.startsWith(h.latestTurn.id+':')&&['interrupted','failed'].includes(h.latestTurn.status));
   if(stopped)h.messages.splice(end,0,...c.messages.map(m=>({...structuredClone(m),id:'live-capture:'+c.userId+':'+m.id,format:'window',persisted:false,source:'official-window',interrupted:true})));
  }
  return h;
 }
 let previousThreads=new Set(),pendingFirstText='',pendingFirstNativeId='';
 function mapLiveUser(h,canonicalId,nativeId){
  if(!canonicalId||!nativeId||!h.messages.some(m=>m.role==='user'&&m.id===canonicalId))return;
  current.liveNativeUserId=nativeId;current.liveUserCanonicalId=canonicalId;
 }
 function associatePending(h,projectId,threadId){
  const key=threadKey(projectId,threadId),p=pendingAssociations.get(key);if(!p)return;
  const matches=h.messages.filter(m=>m.role==='user'&&!p.oldIds.has(m.id)&&(m.logicalText??m.text)===p.text);
  if(matches.length===1){pendingAssociations.delete(key);if(current.connected&&current.projectId===projectId&&current.threadId===threadId){current.historyPending=false;if(p.identity===current.identity&&p.nativeId)mapLiveUser(h,matches[0].id,p.nativeId);captureLive();publish();}}
 }
 let version=0,current={connected:false,binding:'',revision:0,version:0,messages:[],draft:'',running:false},tail=Promise.resolve(),timer,idleTimer,closed=false;
 const listeners=new Map(),operations=new Map();
 const serial=fn=>{const result=tail.then(()=>{if(closed)throw fail('DRIVER_CLOSED','桥接已关闭');return fn();});tail=result.catch(()=>{});return result;};
 const publish=()=>{current.version=++version;const value=structuredClone(current);for(const [listener,binding] of listeners){try{if(binding===current.binding)listener(value);else{listener({connected:false,binding,version,messages:[],draft:'',error:{code:'TARGET_CHANGED',message:'连接已更新，请重新连接'}});listeners.delete(listener);}}catch{}}};
 function revoke(code,message){if(current.connected){pendingFirstText='';pendingFirstNativeId='';current={connected:false,binding:current.binding,revision:current.revision,version,messages:[],draft:'',running:false,error:{code,message}};publish();}}
 function accept(snapshot,{allowIdentity=false}={}){
  if(current.connected && snapshot.identity!==current.identity && !allowIdentity){revoke('TARGET_CHANGED','官方聊天已切换，请重新连接');throw fail('TARGET_CHANGED','官方聊天已切换，请重新连接');}
  const revision=current.revision+(snapshot.draft!==current.draft?1:0);
  const {partial,confirmedSend,sentFromIdentity,requiresCanonicalConfirmation,...data}=snapshot;
  const next={...current,...data,messages:partial?current.messages:snapshot.messages,connected:true,revision,error:null};
  if(current.projectId){if(snapshot.projectName!==current.projectName){revoke('TARGET_CHANGED','官方项目已变化，请重新连接');throw fail('TARGET_CHANGED','官方项目已变化，请重新连接');}next.title=snapshot.chatTitle||current.projectName;if(current.mappingPending){next.canWrite=false;next.readOnlyReason='已发送，正在确认官方聊天归属，请稍候';}}
  if(JSON.stringify({...next,captureMs:0})!==JSON.stringify({...current,captureMs:0})){current=next;captureLive();publish();}else{current=next;captureLive();}
  return structuredClone(current);
 }
 async function checked(binding,revision,{read=true,write=true}={}){
  if(!current.connected)throw fail(current.error?.code||'NOT_CONNECTED',current.error?.message||'请先连接官方窗口');
  if(binding!==current.binding)throw fail('TARGET_CHANGED','连接已更新，请重新连接');
  if(read)accept(await driver.call('snapshot',{windowId:current.windowId,light:true}));
  if(revision!==undefined && revision!==current.revision)throw fail('DRAFT_CONFLICT','草稿已变化，请检查两端内容后重试');
  if(write&&current.canWrite===false)throw fail('READ_ONLY_TARGET',current.readOnlyReason||'当前聊天仅可读取，请在官方端打开已有聊天');
 }
 async function resolveFirstThread(){
  if(!current.mappingPending)return;
  const candidates=(await official().threads(current.projectId)).filter(t=>!previousThreads.has(t.id));
  const confirmed=[];for(const t of candidates){const h=await official().history(current.projectId,t.id),u=h.messages.find(m=>m.role==='user');if((u?.logicalText??u?.text)===pendingFirstText)confirmed.push(t);}
  if(confirmed.length===1&&await verifyCandidate(confirmed[0],current)){current.threadId=confirmed[0].id;current.mappingPending=false;current.canWrite=true;current.readOnlyReason='';const h=await official().history(current.projectId,current.threadId);mapLiveUser(h,h.messages.find(m=>m.role==='user')?.id,pendingFirstNativeId);pendingFirstText='';pendingFirstNativeId='';publish();}
 }
 async function verifyCandidate(candidate,snapshot){
  try{
   const all=await official().threads(snapshot.projectId||current.projectId);if(all.filter(t=>t.title===candidate.title).length!==1)return false;
   const v=await driver.call('verifyThread',{windowId:snapshot.windowId,identity:snapshot.identity,projectName:snapshot.projectName,threadId:candidate.id,chatTitle:candidate.title});
   return v.identity===snapshot.identity&&v.documentKey===snapshot.documentKey&&v.projectName===snapshot.projectName&&v.verifiedThreadId===candidate.id&&v.targetKind==='thread';
  }catch{return false;}
 }
 async function refreshNow(){if(!current.connected)return structuredClone(current);try{accept(await driver.call('snapshot',{windowId:current.windowId}));if(current.mappingPending)await resolveFirstThread().catch(()=>{});const p=pendingAssociations.get(threadKey(current.projectId,current.threadId));if(p){try{associatePending(await official().history(p.projectId,p.threadId),p.projectId,p.threadId);}catch{}}return structuredClone(current);}catch(e){revoke(e.code||'UIA_ERROR',e.message);throw e;}}
 function schedule(){if(!pollMs||closed)return;timer=setTimeout(()=>{if(!current.connected||!listeners.size){schedule();return;}serial(refreshNow).catch(()=>{}).finally(schedule);},pollMs);timer.unref?.();}
 driver.on?.('disconnect',e=>revoke(e.code||'DRIVER_EXIT',e.message));schedule();
 const service={
  status:()=>structuredClone(current),
  subscribe(fn,binding=current.binding){
   if(!binding||binding!==current.binding)throw fail('TARGET_CHANGED','连接已更新，请重新连接');clearTimeout(idleTimer);listeners.set(fn,binding);
   return ()=>{listeners.delete(fn);if(!listeners.size){const old=current.binding;idleTimer=setTimeout(()=>{if(!listeners.size&&current.binding===old)service.detach({binding:old}).then(()=>driver.suspend?.()).catch(()=>{});},30000);idleTimer.unref?.();}};
  },
  refresh:()=>serial(refreshNow),
  projects:()=>official().projects(),threads:projectId=>official().threads(projectId),history:historyWithCaptures,
  attach:({windowId,projectId,threadId}={})=>serial(async()=>{
   let s,context={};
   if(projectId){
    const project=await official().project(projectId),projects=await official().projects();
    if(projects.filter(p=>p.name===project.name).length!==1)throw fail('PROJECT_AMBIGUOUS','官方有同名项目，请先重命名后连接');
    const threads=await official().threads(projectId);previousThreads=new Set(threads.map(t=>t.id));let chatTitle='';
    if(threadId){const h=await official().history(projectId,threadId);chatTitle=h.thread.title;}
    s=await driver.call(threadId?'openThread':'openProject',{windowId,projectName:project.name,threadId,chatTitle});
    if(s.projectName!==project.name||(threadId&&s.verifiedThreadId!==threadId)||(!threadId&&s.targetKind!=='new'))throw fail('PROJECT_UNCONFIRMED','官方尚未确认目标项目与聊天');
    context={projectId,threadId:threadId||'',projectName:project.name,mappingPending:false,historyPending:pendingAssociations.has(threadKey(projectId,threadId))};
   }else s=await driver.call('snapshot',{windowId,resetContext:true});
   operations.clear();clearTimeout(idleTimer);pendingFirstText='';pendingFirstNativeId='';
   current={connected:false,binding:randomUUID(),revision:0,version,messages:[],draft:'',running:false,...context};return accept(s,{allowIdentity:true});
  }),
  detach:args=>serial(async()=>{if(args?.binding!==current.binding)throw fail('TARGET_CHANGED','连接已更新');current={connected:false,binding:'',revision:0,version,messages:[],draft:'',running:false,error:null};publish();driver.suspend?.();return structuredClone(current);}),
  draft:args=>serial(async()=>{
   if(typeof args.text!=='string'||args.text.length>60000)throw fail('INVALID_TEXT','草稿不能超过 60000 个字符');
   if(!Number.isSafeInteger(args.revision)||args.revision<0)throw fail('INVALID_REVISION','缺少有效草稿版本');
   // The native draft transaction already checks live target identity and expected
   // text immediately before writing. A separate history read adds a full UI scan.
   await checked(args.binding,args.revision,{read:false});
   try{const s=await driver.call('draft',{windowId:current.windowId,identity:current.identity,expected:current.draft,text:args.text});return accept(s);}
   catch(e){if(e.code==='DRAFT_CONFLICT'){try{await refreshNow();}catch{}}else revoke(e.code||'UIA_ERROR',e.message);throw e;}
  }),
  send(args){
   if(!/^[\w-]{1,128}$/.test(args.operationId||''))return Promise.reject(fail('INVALID_OPERATION','发送操作编号无效'));
   const key=args.binding+':'+args.operationId;
   if(operations.has(key)){const op=operations.get(key);if(op.promise)return op.promise;if(op.error)return Promise.reject(fail(op.error.code,op.error.message));return current.binding===args.binding?Promise.resolve(structuredClone(current)):Promise.reject(fail('TARGET_CHANGED','连接已更新'));}
   if(operations.size>=256)return Promise.reject(fail('OPERATION_LIMIT','请重新连接后继续发送'));
   const operation={promise:null,error:null};operations.set(key,operation);
   const result=serial(async()=>{
    if(!Number.isSafeInteger(args.revision)||args.revision<0)throw fail('INVALID_REVISION','缺少有效草稿版本');
    await checked(args.binding,args.revision);
    if(current.projectId&&pendingAssociations.has(threadKey(current.projectId,current.threadId)))throw fail('HISTORY_PENDING','上一条消息正在等待官方记录确认，草稿已保留，请稍候');
    if(pendingAssociations.size>=64)throw fail('PENDING_LIMIT','待确认的消息较多，请先核实已有记录');
    if(typeof args.expectedText!=='string'||args.expectedText!==current.draft)throw fail('DRAFT_CONFLICT','官方草稿与所见文字不一致，消息没有发送');
    if(current.running)throw fail('BUSY','官方正在生成，请等待或停止后再发送');
    if(!current.draft.trim())throw fail('EMPTY_DRAFT','请输入消息');
    const target=current.identity,before=current;
    let oldUserIds=null;try{if(before.projectId&&before.threadId)oldUserIds=new Set((await official().history(before.projectId,before.threadId)).messages.filter(m=>m.role==='user').map(m=>m.id));}catch{throw fail('HISTORY_UNAVAILABLE','暂时无法核实官方记录，消息尚未发送，请稍后再试');}
    try{
     const snapshot=await driver.call('send',{windowId:current.windowId,identity:target,expected:args.expectedText});let canonicalThread='',canonicalUserId='',canonicalHistory=null;
     if(snapshot.requiresCanonicalConfirmation){
      if(!before.projectId||snapshot.sentFromIdentity!==target||snapshot.projectName!==before.projectName||snapshot.documentKey!==before.documentKey)throw fail('SEND_UNCERTAIN','需要在官方端核实发送结果');
      for(let attempt=0;attempt<6;attempt++){
       if(before.threadId){const h=await official().history(before.projectId,before.threadId),matches=h.messages.filter(m=>m.role==='user'&&!oldUserIds.has(m.id)&&(m.logicalText??m.text)===args.expectedText);if(matches.length===1){canonicalThread=before.threadId;canonicalUserId=matches[0].id;canonicalHistory=h;break;}}
       else {const candidates=(await official().threads(before.projectId)).filter(t=>!previousThreads.has(t.id)),matches=[];for(const t of candidates){const h=await official().history(before.projectId,t.id),u=h.messages.find(m=>m.role==='user');if((u?.logicalText??u?.text)===args.expectedText)matches.push({...t,userId:u.id,history:h});}if(matches.length===1&&await verifyCandidate(matches[0],snapshot)){canonicalThread=matches[0].id;canonicalUserId=matches[0].userId;canonicalHistory=matches[0].history;break;}}
       await new Promise(r=>setTimeout(r,100));
      }
      if(!canonicalThread)throw fail('SEND_UNCERTAIN','官方已出现新消息，但持久记录尚未确认，请勿重发');
     }
     const first=!!before.projectId&&!before.threadId&&before.targetKind==='new'&&(snapshot.confirmedSend===true||!!canonicalThread)&&snapshot.sentFromIdentity===target&&snapshot.projectName===before.projectName&&snapshot.documentKey===before.documentKey&&!!snapshot.anchor&&(!!canonicalThread||snapshot.messages?.some(m=>m.role==='user'&&m.blocks?.some(b=>b.text===args.expectedText)));
     if(snapshot.identity!==target&&!first)throw fail('SEND_UNCERTAIN','发送后的聊天身份无法确认');
     const nativeUserId=snapshot.submittedUserId||(snapshot.confirmedSend?snapshot.messages?.filter(m=>m.role==='user').at(-1)?.id:null);
     if(first){current.mappingPending=true;pendingFirstText=args.expectedText;pendingFirstNativeId=nativeUserId;}
     accept(snapshot,{allowIdentity:first});
     if(first&&canonicalThread){current.threadId=canonicalThread;current.mappingPending=false;current.canWrite=true;current.readOnlyReason='';pendingFirstText='';pendingFirstNativeId='';}
     if(canonicalThread){mapLiveUser(canonicalHistory,canonicalUserId,nativeUserId);publish();}
     else if(first)await resolveFirstThread().catch(()=>{});
     else if(before.projectId){pendingAssociations.set(threadKey(before.projectId,before.threadId),{projectId:before.projectId,threadId:before.threadId,identity:current.identity,nativeId:nativeUserId,text:args.expectedText,oldIds:oldUserIds});current.historyPending=true;try{associatePending(await official().history(before.projectId,before.threadId),before.projectId,before.threadId);}catch{}if(current.historyPending)publish();}
     return structuredClone(current);
    }
    catch(e){
     if(['DRAFT_CONFLICT','EMPTY_DRAFT','BUSY','SEND_UNAVAILABLE','TARGET_CHANGED','READ_ONLY_TARGET'].includes(e.code)){if(e.code==='TARGET_CHANGED')revoke(e.code,e.message);throw e;}
     const uncertain=fail('SEND_UNCERTAIN','消息可能已经发送，请在官方窗口核实，不要重复发送');revoke(uncertain.code,uncertain.message);throw uncertain;
    }
   });
   operation.promise=result;result.then(()=>{operation.promise=null;},e=>{operation.promise=null;operation.error={code:e.code||'SEND_UNCERTAIN',message:e.message};});return result;
  },
  stop:args=>serial(async()=>{await checked(args.binding,undefined,{write:false});captureLive();const result=accept(await driver.call('stop',{windowId:current.windowId,identity:current.identity}));const capture=liveCaptures.get(captureKey(current.projectId,current.threadId,current.liveUserCanonicalId));if(capture&&result.stopRequested)capture.interrupted=true;return result;}),
  close(){closed=true;clearTimeout(timer);clearTimeout(idleTimer);listeners.clear();pendingAssociations.clear();liveCaptures.clear();driver.close();catalog?.close?.();}
 };
 return service;
}
module.exports={createWindowBridge};
