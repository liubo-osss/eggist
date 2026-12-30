(function(root){
 "use strict";
 const uid=()=> "wb_"+(root.crypto?.randomUUID?.()||Date.now().toString(36)+Math.random().toString(36).slice(2));
 const model={
  rememberWork(p,c){if(!c.workVersion||c.work?.status!=="completed")return;p.workHistory ||= {};p.workHistory[c.id]=JSON.parse(JSON.stringify(c));},
  workEntries(p){const entries=new Map(Object.entries(p.workHistory||{}));for(const c of p.board.cards)if(c.workVersion&&(c.work?.completedTurnId||entries.has(c.id)))entries.set(c.id,c);return [...entries.values()].sort((a,b)=>(b.work?.completedAt||0)-(a.work?.completedAt||0));},
  projectCard(p,record,point={x:80,y:100}){
   let c=p.board.cards.find(c=>c.type==="work-project"&&c.workProjectId===record.id);
   if(!c){c={id:uid(),type:"work-project",workProjectId:record.id,title:record.name,x:point.x,y:point.y,w:196};p.board.cards.push(c);}
   return c;
  },
  newWork(p,parent,thread){
   if(thread){const prior=p.board.cards.find(c=>c.type==="work"&&c.workProjectId===parent.workProjectId&&c.work?.threadId===thread.id);if(prior)return prior;}
   const siblings=p.board.cards.filter(c=>c.type==="work"&&c.parentWorkId===parent.id);
   const c={id:uid(),type:"work",workVersion:1,workProjectId:parent.workProjectId,parentWorkId:parent.id,title:thread?.title||"新的 Work",x:parent.x+281,y:parent.y+siblings.length*109,w:316,
    work:{platform:root.AppPreferences?.get().defaultAgent||"chatgpt",draft:"",status:"idle",threadId:thread?.id||null,items:{},approvals:[],result:"",restored:!!thread}};
   p.board.cards.push(c);p.board.links.push({id:uid(),from:parent.id,to:c.id});return c;
  }
 };
 if(!root.document){root.WorkBoard={model};return;}
 const $=s=>document.querySelector(s),all=s=>[...document.querySelectorAll(s)];
 const esc=s=>String(s??"").replace(/[&<>"']/g,x=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[x]));
 const base=location.protocol==="file:"?"http://localhost:41783":"";
 const api=async(route,body)=>{const r=await fetch(base+"/work-board/"+route,{method:body?"POST":"GET",headers:body?{"Content-Type":"application/json"}:{},body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(30000),cache:"no-store"});const d=await r.json();if(!r.ok)throw Object.assign(Error(d.message||"无法连接工作项目"),{httpStatus:r.status});return d;};
 const jobs=new Map(),summaries=new Map(),catalogs=new Map(),syncing=new Set(),intent=new Set(),composerSubmissions=new Map();
 let picker=null,pickerPoint=null,pickerSources=[],pickerForComposer=false,pickerOwner=null,busyPicker=false,lastUsage={},paintPending=false;
 const current=()=>Store.project(),selected=()=>Store.state.selectedCardIds.length===1?Store.card(Store.state.selectedCardIds[0]):null;
 const live=(p,c)=>Store.state.projects.includes(p)&&p.board.cards.includes(c);
 const save=()=>{for(const p of Store.state.projects)for(const c of p.board.cards)model.rememberWork(p,c);Store.scheduleSave();};
 const time=ms=>ms==null?"—":Math.floor(ms/60000)+"min "+Math.floor(ms/1000)%60+"s";
 const ico=name=>'<svg aria-hidden="true"><use href="#'+name+'"/></svg>';
 function paint(){
  if(paintPending)return;paintPending=true;
  requestAnimationFrame(()=>{paintPending=false;if(Store.state.view==="workspace"){if(typeof renderBoard==="function"&&Store.state.mode!=="chat")renderBoard();if(detailCard())renderDetail();afterPaint();if(typeof renderSidebar==="function")renderSidebar();if(typeof updateBusinessPermission==="function")updateBusinessPermission();if(typeof updateSendAvailability==="function")updateSendAvailability();}});
 }
 function error(e){if(typeof toast==="function")toast(e.message||String(e),"i-x");}
 function select(c,focus=false){
  setCardSelection([c.id]);selectionChanged();if((c.workVersion||c.type==="work-project")&&typeof businessSelection==="function"&&businessSelection().kind!=="work")activateComposer(c);if(c.workVersion)intent.add(c.id);
  paint();save();
  if(focus)setTimeout(()=>document.querySelector("#dock-input")?.focus(),40);
 }
 async function refreshSummary(id,flash=false){
  try{
   const fresh=await api("summary?id="+encodeURIComponent(id)),old=summaries.get(id);
   fresh.countFlash=flash&&old&&fresh.workCount>old.workCount?Date.now()+1500:old?.countFlash||0;
   summaries.set(id,fresh);paint();
  }catch(e){const old=summaries.get(id)||{};summaries.set(id,{...old,error:e.message});paint();}
 }
 async function context(c,p=current()){
  const key=p.id+":"+c.workProjectId;
  const d=await api("context?"+new URLSearchParams({eggistProjectId:p.id,name:p.name||"白板",kind:"work",workProjectId:c.workProjectId}));
  catalogs.set(key,{...d,at:Date.now()});return d;
 }
 async function openWorkPicker(opts={}){
  if(busyPicker)return;
  pickerPoint=opts.point||{x:80,y:100};pickerSources=opts.sourceIds||[];pickerForComposer=!!opts.forComposer;pickerOwner=current();
  if(picker?.open){picker.close();picker.remove();}
  picker=document.createElement("dialog");picker.className="wb-picker";picker.setAttribute("aria-label","选择工作项目");
  picker.innerHTML='<div class="wb-picker-head">选择工作项目<button type="button" class="wb-close" aria-label="关闭">'+ico('i-x')+'</button></div><input type="search" aria-label="查找项目" placeholder="查找项目…"><div class="wb-project-choices" role="list"></div><button type="button" class="wb-manage">'+ico("i-folder")+"新建项目 / 管理导入</button>";
  document.body.append(picker);picker.showModal();
  picker.querySelector(".wb-close").onclick=()=>picker.close();
  picker.querySelector(".wb-manage").onclick=()=>{picker.close();Store.state.workPickerPending={point:pickerPoint,sourceIds:pickerSources,forComposer:pickerForComposer,search:picker.querySelector("input").value};document.querySelector('[data-nav="work-projects"]').click();};
  const list=picker.querySelector(".wb-project-choices"),search=picker.querySelector("input");search.value=opts.search||"";
  list.textContent="正在读取已导入的项目…";let records=[];
  const render=()=>{
   const q=search.value.trim().toLowerCase();list.replaceChildren();
   for(const p of records.filter(p=>(p.name+" "+p.cwd).toLowerCase().includes(q)).sort((a,b)=>(lastUsage[b.id]||0)-(lastUsage[a.id]||0))){
    const b=document.createElement("button");b.type="button";b.className="wb-choice";
    b.innerHTML=ico("i-folder")+'<span><strong>'+esc(p.name)+'</strong><small>'+esc(p.cwd)+'</small>'+(lastUsage[p.id]?'<small>最近使用</small>':'')+'</span>';
    b.onclick=async()=>{if(busyPicker)return;busyPicker=true;b.disabled=true;try{await selectWorkProject(p);}catch(e){error(e);}finally{busyPicker=false;b.disabled=false;}};
    list.append(b);
   }
   if(!list.childElementCount)list.textContent=q?"没有匹配的项目":"尚无可用项目，请先在 WORK 中导入 Codex 项目。";
  };
  search.oninput=render;search.onkeydown=e=>{if(e.key==="Enter"){e.preventDefault();list.querySelector("button")?.click();}};
  try{
   const r=await fetch(base+"/work-projects",{cache:"no-store"});if(!r.ok)throw Error("无法读取项目");const d=await r.json();
   const a=await fetch(base+"/work-projects/health",{cache:"no-store"});const health=await a.json();if(!health.connected)throw Error(health.message||"请连接本机 Codex");
   records=d.projects.filter(p=>p.connected&&p.sourceId&&p.account);render();
  }catch(e){list.textContent=e.message+"。可到 WORK 管理恢复连接。";}
 }
 async function selectWorkProject(record){
  const owner=picker?.open?pickerOwner:current(),forComposer=!!(picker?.open&&pickerForComposer);
  if(typeof record==="string"){
   const r=await fetch(base+"/work-projects");record=(await r.json()).projects.find(p=>p.id===record);
   if(!record)throw Error("项目已不可用");
  }
  // Resolve the selected identity before any card or thread is created.
  const data=await api("context?"+new URLSearchParams({eggistProjectId:owner.id,name:owner.name||"白板",kind:"work",workProjectId:record.id}));
  if(current()!==owner)throw Error("白板项目已切换，请重新选择工作项目");
  catalogs.set(owner.id+":"+record.id,{...data,at:Date.now()});
  if(forComposer){
   const prior=owner.workComposer||{};
   owner.workComposer={...prior,cardId:prior.workProjectId===record.id?prior.cardId:null,workProjectId:record.id,name:record.name,cwd:record.cwd};
   lastUsage[record.id]=Date.now();Store.state.workRecent=lastUsage;picker.close();
   if(typeof switchBusinessKind==="function")switchBusinessKind("work");save();return null;
  }
  Store.pushHistory();const c=model.projectCard(current(),record,pickerPoint);
  c.workSourceIds=[...pickerSources];lastUsage[record.id]=Date.now();Store.state.workRecent=lastUsage;
  picker?.close();if(Store.state.mode==="chat")setMode("board");select(c);refreshSummary(record.id);
  return c;
 }
 function openWork(workProjectId,threadId){
  const p=current(),parent=p.board.cards.find(c=>c.type==="work-project"&&c.workProjectId===workProjectId);
  if(!parent)return;
  const thread=threadId?summaries.get(workProjectId)?.recent?.find(t=>t.id===threadId):null;
  Store.pushHistory();const c=model.newWork(p,parent,thread);
  if(!thread&&parent.workSourceIds?.length){c.boardContext=parent.workSourceIds.map(id=>p.board.cards.find(x=>x.id===id)).filter(Boolean).map(x=>[x.title,x.desc,...(x.messages||[]).map(m=>m.text)].filter(Boolean).join("\n")).join("\n\n");parent.workSourceIds=[];}
  select(c,true);if(thread)sync(c,p).catch(error);return c;
 }
 async function sync(c,p=current()){
  if((!c.work?.threadId&&!c.work?.runId)||syncing.has(c)||jobs.has(c))return;
  syncing.add(c);
  try{
   let w=c.work;const ctx=await context(c,p);w.projectId=ctx.project.id;
   if(!w.threadId&&w.runId){try{const receipt=await api("run?"+new URLSearchParams({projectId:w.projectId,runId:w.runId}));w.threadId=receipt.threadId;if(!w.threadId){w.status="reconciling";save();return;}}catch(e){if(e.httpStatus===404){delete w.runId;w.status="idle";w.error="上次请求未提交，草稿已保留";save();paint();return;}w.status="reconciling";throw e;}}
   if(w.restored){await api("attach",{projectId:w.projectId,threadId:w.threadId});w.restored=false;}
   const q=new URLSearchParams({projectId:w.projectId,threadId:w.threadId});
   const history=await api("thread?"+q);let cursor=history.nextCursor;const seen=new Set(),messages=[...(history.thread?.messages||[])];
   while(cursor){if(seen.has(cursor))throw Error("工作历史分页异常");seen.add(cursor);const next=await api("thread?"+q+"&cursor="+encodeURIComponent(cursor));messages.unshift(...(next.thread?.messages||[]));cursor=next.nextCursor;}
   const [timing,approvals]=await Promise.all([api("timing?"+q),api("approvals?"+q)]);
   if(!live(p,c)||jobs.has(c)||c.work.threadId!==w.threadId)return;
   // Viewing a completed result may replace the state while these reads await.
   w=c.work;
   const latest=messages.filter(m=>m.role==="assistant").at(-1),completed=latest&&!latest.phase&&!latest.error;
   w.result=latest?.parts?.filter(x=>x.kind==="message").map(x=>x.text||"").join("\n\n")||w.result;
   w.timing={...timing,receivedAt:Date.now()};
   w.status=timing.status==="idle"&&completed?"completed":timing.status;
   if(completed&&["completed","idle"].includes(w.status))w.completedTurnId=latest.turnId;
   w.approvals=approvals.data||[];
   if(history.thread?.activeRun){w.runId=history.thread.activeRun.runId;w.status=history.thread.activeRun.status||w.status;}
   else if(!["starting","running","approval","stopping","reconciling"].includes(w.status))delete w.runId;
   w.history=messages;w.animation=WorkBoardState.animationFor(w);delete w.error;save();paint();refreshSummary(c.workProjectId);
  }catch(e){if(live(p,c)){c.work.error=e.message;if(["starting","running","approval","stopping"].includes(c.work.status))c.work.status="reconciling";paint();save();}throw e;}
  finally{syncing.delete(c);}
 }
 async function send(c,onAccepted){
  if(!c?.workVersion||(jobs.has(c)&&!jobs.get(c).signal.aborted)||c.work.runId)return;
  const p=current(),w={...c.work,attachments:(c.work.attachments||[]).slice()},prompt=w.draft.trim();if(!prompt&&!w.attachments?.length)return;
  const controller=new AbortController();jobs.set(c,controller);
  try{
   const d=await context(c);if(!live(p,c)||controller.signal.aborted)return;
   if(w.restored){await api("attach",{projectId:d.project.id,threadId:w.threadId});w.restored=false;}
   if(controller.signal.aborted)return;
   const modelId=w.model||d.models.defaultModel,chosen=d.models.data.find(m=>m.id===modelId);if(!chosen)throw Error("请选择可用模型");
   if(w.effort&&!ProjectModelPicker.isSelectionAvailable({kind:"work",provider:"chatgpt",modelId,effort:w.effort},d.models,[]))throw Error("所选推理强度当前不可用，请重新选择");
   if(w.attachments?.some(a=>a.type==="image"||a.dataUrl||a.resourceId)&&chosen.inputModalities&&!chosen.inputModalities.includes("image"))throw Error("当前模型不支持图片，请切换模型，附件已保留");
   const files=w.attachments||[];
   const images=await Promise.all(files.filter(a=>a.dataUrl||a.resourceId).map(a=>ContentUI.modelUrl(a)));
   if(controller.signal.aborted||!live(p,c))return;
   const runId=uid();c.work={...w,projectId:d.project.id,runId,currentPrompt:prompt,status:"starting",items:{},approvals:[],result:"",error:"",draft:w.draft};
   delete c.work.viewedTurnId;delete c.work.turnId;if(!w.threadId&&!c.titleManual)c.title=prompt.slice(0,60)||c.title;save();paint();
   const seed=!w.threadId&&c.boardContext?"白板参考材料：\n"+c.boardContext+"\n\n":"";
   const input=seed+prompt+files.filter(a=>a.text).map(a=>"\n\n附件「"+a.name+"」\n"+a.text).join("");
   const r=await fetch(base+"/work-board/turn",{method:"POST",headers:{"Content-Type":"application/json"},signal:controller.signal,body:JSON.stringify({projectId:d.project.id,threadId:w.threadId||undefined,runId,prompt:input||"请查看图片",model:modelId,...(w.effort?{effort:w.effort}:{}),sandbox:w.sandbox||d.health?.defaults?.sandbox||"read-only",images})});
   if(!r.ok){const message=await r.json().catch(()=>({}));delete c.work.runId;throw Error(message.message||"工作尚未启动");}
   let terminal=false,accepted=false;
   await ProjectAI.readEvents(r,e=>{
    if(!live(p,c))return;
    if(e.type==="run.context"){accepted=true;
     if(!(c.work.history||[]).some(m=>m.id===runId))c.work.history=[...(c.work.history||[]),{id:runId,role:"user",text:prompt,attachments:files,turnId:null}];if(c.work.draft===prompt)c.work.draft="";c.work.attachments=(c.work.attachments||[]).filter(a=>!files.includes(a));onAccepted?.();}
    c.work=WorkBoardState.reduceWork(c.work,e);
    if(["turn.completed","turn.failed","turn.interrupted"].includes(e.type)){terminal=true;delete c.work.runId;}
    save();paint();
   });
   if(!terminal){c.work.status="reconciling";c.work.error="连接已结束，正在核对工作状态";}
   if(!accepted)c.work.draft=prompt;
  }catch(e){if(!controller.signal.aborted){if(live(p,c)){c.work.error=e.message;c.work.status=c.work.runId?"reconciling":"failed";save();paint();}error(e);}}
  finally{if(jobs.get(c)===controller){jobs.delete(c);if(live(p,c)&&c.work.threadId)sync(c,p).catch(()=>{});}refreshSummary(c.workProjectId,true);}
 }
 function sidebarHTML(p){
  return model.workEntries(p).map(c=>'<button type="button" class="project-thread wb-history-row'+(Store.state.activeChatCardId===c.id?' active':'')+'" data-wb="history" data-id="'+esc(c.id)+'" data-wb-project="'+esc(p.id)+'" title="'+esc(c.title)+'">'+ico("i-bolt")+'<span>'+esc(c.title)+'</span><small>WORK</small>'+(c.work.completedTurnId!==c.work.seenTurnId?'<i class="wb-history-unread" aria-label="完成未读"></i>':'')+'</button>').join("");
 }
 function detailCard(){
  if(Store.state.view!=="workspace"||Store.state.mode==="board")return null;
  const c=Store.card(Store.state.activeChatCardId);
  return c?.type==="work"?c:null;
 }
 function composerTarget(p=current()){
  const target=p?.workComposer,c=p?.board.cards.find(c=>c.id===target?.cardId);
  return c?.workVersion&&c.workProjectId===target.workProjectId?c:null;
 }
 function openDetails(id,projectId=current()?.id){
  if(projectId!==Store.state.activeProjectId)openProject(projectId,{keepMode:true});
  const p=current();let c=Store.card(id);
  if(!c){const entry=p.workHistory?.[id];if(!entry)return;c=JSON.parse(JSON.stringify(entry));p.board.cards.push(c);const parent=p.board.cards.find(x=>x.id===c.parentWorkId);if(parent&&!p.board.links.some(l=>l.from===parent.id&&l.to===c.id))p.board.links.push({id:uid(),from:parent.id,to:c.id});}
  select(c);Store.state.activeChatCardId=c.id;Store.state.selectedMessageId=null;
  setMode("split");Store.state.activeChatCardId=c.id;renderDetail(c);
  if(c.workVersion)sync(c,p).catch(error);save();
 }
 function detailPart(part){
  if(typeof ContentUI!=="undefined")return ContentUI.part(part,mdToHtml);
  if(part.kind==="message")return '<div class="wb-detail-markdown">'+mdToHtml(part.text||"")+'</div>';
  if(part.kind==="reasoning")return part.text?'<details data-work-part="'+esc(part.id)+'"><summary>思考摘要</summary><div>'+esc(part.text)+'</div></details>':"";
  const name=({command:"执行命令",file:"文件变更",mcp:"工具调用",search:"网页搜索",plan:"工作计划"})[part.kind]||"工作步骤";
  const title=part.command||part.tool||part.query||part.text||"";
  const output=part.output||part.result||(part.changes?JSON.stringify(part.changes,null,2):"");
  return '<details data-work-part="'+esc(part.id)+'"><summary>'+esc(name)+'</summary><pre>'+esc(title)+'</pre>'+(output?'<pre>'+esc(typeof output==="string"?output:JSON.stringify(output,null,2))+'</pre>':'')+'</details>';
 }
 const currentPart=item=>({...item,kind:item.kind||({agent_message:"message",agentMessage:"message",reasoning:"reasoning",commandExecution:"command",command_execution:"command",fileChange:"file",file_change:"file",mcpToolCall:"mcp",mcp_tool_call:"mcp",webSearch:"search",web_search:"search",todo_list:"plan",plan:"plan"})[item.type]||item.type,output:item.aggregated_output||item.output});
 const detailParts=list=>typeof ContentUI!=="undefined"&&ContentUI.parts?ContentUI.parts(list,mdToHtml):list.map(detailPart).join("");
 function renderDetail(c=detailCard()){
  const scroll=$("#chat-scroll");if(!scroll||!c)return false;
  const key=current().id+":"+c.id,changed=scroll.dataset.workDetail!==key;
  const follow=changed||scroll.scrollHeight-scroll.scrollTop-scroll.clientHeight<70;
  const previous=scroll.scrollTop,opened=new Set([...scroll.querySelectorAll('details[data-work-part][open]')].map(d=>d.dataset.workPart));
  const input=document.activeElement,editing=scroll.contains(input)&&input.matches("input,textarea,select");
  if(editing&&!changed)return true;
  const w=c.work||{},history=w.history||c.messages||[],animation=c.workVersion?WorkBoardState.animationFor(w):null;
  const historyHTML=history.map(m=>'<section class="wb-detail-message '+(m.role==="user"?'is-user':'is-agent')+'" data-work-message="'+esc(m.id||m.turnId||"")+'"><div class="wb-detail-author">'+(m.role==="user"?"你":"WORK")+'</div>'+(m.role==="user"?'<div class="wb-detail-user">'+esc(m.text||"")+ContentUI.attachments(m.attachments)+'</div>':detailParts(m.parts||[])+(!m.parts?.length?'<div class="wb-detail-markdown">'+mdToHtml(m.text||"")+'</div>':""))+(m.phase?'<small>'+esc(m.phase)+'</small>':'')+'</section>').join("");
  const lastTurn=history.at(-1)?.turnId;
  const hasCurrent=Object.keys(w.items||{}).length&&(lastTurn!==w.turnId||w.runId);
  const liveHTML=hasCurrent?'<section class="wb-detail-message is-agent" data-work-live><div class="wb-detail-author">WORK · 当前工作</div>'+detailParts(Object.values(w.items||{}).map(currentPart))+'</section>':"";
  const fallback=!history.length&&!liveHTML&&w.result?'<section class="wb-detail-message is-agent"><div class="wb-detail-author">WORK</div><div class="wb-detail-markdown">'+mdToHtml(w.result)+'</div></section>':"";
  const template=document.createElement("template");template.innerHTML=html(c,true);
  const controls=[...template.content.querySelectorAll(".wb-approval,.wb-actions")].map(el=>el.outerHTML).join("");
  const oldBall=scroll.querySelector(".wb-detail-ball agent-ball");
  scroll.dataset.thread=key;scroll.dataset.workDetail=key;
  scroll.innerHTML='<article class="wb-detail" data-work-detail="'+esc(c.id)+'"><header class="wb-detail-head"><div><small>WORK</small><h1>'+esc(c.title)+'</h1><p>'+esc(WorkBoardState.statusText(w))+' · '+esc(time(w.timing?w.timing.elapsedMs:null))+'</p></div><div class="wb-detail-ball">'+(animation?'<agent-ball skin="openai" state="'+animation+'"></agent-ball>':'<img class="wb-static-ball" src="./assets/models/openai.svg" alt="OpenAI">')+'</div></header><div class="wb-detail-history">'+historyHTML+liveHTML+fallback+(!historyHTML&&!liveHTML&&!fallback?'<p class="wb-detail-empty">'+esc(w.status==="idle"?"在下方输入这项工作的内容":"正在读取工作内容…")+'</p>':'')+'</div><div class="wb-detail-controls">'+controls+'</div>'+(w.error?'<p class="wb-error">'+esc(w.error)+'</p>':'')+'</article>';
  const newBall=scroll.querySelector(".wb-detail-ball agent-ball");if(oldBall&&newBall){oldBall.state=newBall.state;newBall.replaceWith(oldBall);}
  for(const d of scroll.querySelectorAll("[data-work-part]"))d.open=opened.has(d.dataset.workPart);
  scroll.scrollTop=follow?scroll.scrollHeight:previous;
  return true;
 }

 function html(c,forceActive=false){
  const active=forceActive||Store.state.selectedCardIds.length===1&&Store.state.selectedCardIds[0]===c.id;
  const style='left:'+c.x+'px;top:'+c.y+'px;width:'+c.w+'px';
  if(c.type==="work"&&!c.workVersion){const result=c.messages?.filter(m=>m.role==="ai"||m.role==="assistant").at(-1)?.text||c.result||c.desc||"";return '<div class="card wb-work wb-legacy'+(active?' selected':'')+'" data-card-id="'+c.id+'" style="'+style+'"><h3>'+esc(c.title||"旧版 Work")+'</h3><div class="wb-work-meta">请重新选择工作项目</div><div class="wb-ball"><img class="wb-static-ball" src="./assets/models/openai.svg" alt="OpenAI"></div>'+(active?'<div class="wb-content"><details class="wb-result"><summary>查看原有记录</summary><div>'+mdToHtml(result)+'</div></details><button type="button" data-wb="rebind" data-id="'+c.id+'">选择项目，开始新工作</button></div>':'')+'</div>';}
  if(c.type==="work-project"){
   const s=summaries.get(c.workProjectId),minutes=s?.elapsedMs==null?null:Math.floor(s.elapsedMs/60000);
   const digits=minutes==null?'<b>—</b>':'<b>'+Math.floor(minutes/60)+'</b><small>h</small><b>'+minutes%60+'</b><small>min</small>';
   return '<div class="card wb-project'+(active?' selected':'')+'" data-card-id="'+c.id+'" style="'+style+'"><div class="wb-hours'+(s?.active?' growing':'')+'" title="'+esc(s?.coverage==="partial"?"仅统计可核实记录":"累计执行时间")+'">'+digits+'</div><h3>'+ico("i-folder")+'<span>'+esc(c.title)+'</span></h3><div class="wb-total'+(Date.now()<s?.countFlash?' growing':'')+'">'+(s?s.workCount:"—")+' <small>WORK</small></div>'+(s?.coverage==="partial"?'<small class="wb-coverage">仅统计可核实记录</small>':'')+(active?'<div class="wb-recents"><button type="button" data-wb="new" data-id="'+c.id+'">'+ico("i-plus")+' New Work</button><small>继续最近的工作</small>'+(s?.recent||[]).filter(t=>!t.archived).slice(0,3).map(t=>'<button type="button" data-wb="recent" data-id="'+c.id+'" data-thread="'+esc(t.id)+'">'+ico("i-message")+'<span>'+esc(t.title)+'</span></button>').join('')+'</div>':'')+(s?.error?'<small class="wb-error">'+esc(s.error)+'</small>':'')+'</div>';
  }
  const w=c.work||{},unread=w.status==="completed"&&w.completedTurnId&&w.completedTurnId!==w.seenTurnId;
  const state=WorkBoardState.statusText(w),animation=WorkBoardState.animationFor(w);
  const animated=!!animation;
  const ball=animated?'<agent-ball skin="openai" state="'+animation+'"></agent-ball>':'<img src="./assets/models/openai.svg" alt="OpenAI" class="wb-static-ball">';
  const body=w.status==="idle"?w.draft:w.status==="completed"?w.result:w.error||w.result||state;
  const busy=!!w.runId;
  return '<div class="card type-work wb-work'+(active?' selected':'')+(!unread&&w.status==="completed"?' wb-read':'')+'" data-card-id="'+c.id+'" style="'+style+'">'+(unread?'<span class="wb-unread" aria-label="完成未读"></span>':'')+'<h3 title="'+esc(c.title)+'">'+esc(c.title)+'</h3><div class="wb-work-meta"><time>'+esc(time(w.timing?w.timing.elapsedMs:(w.status==="idle"?0:null)))+'</time><span>'+esc(state)+'</span></div><div class="wb-ball">'+ball+'</div>'+(active?'<div class="wb-content">'+(body?'<div class="wb-preview">'+esc(body)+'</div>':'')+(w.status==="completed"?'<details class="wb-result"><summary>查看完整结果</summary><div>'+mdToHtml(w.result||"本轮已完成，暂无文字结果")+'</div></details>':'')+
    (w.approvals||[]).map(a=>'<div class="wb-approval" data-approval="'+esc(a.id)+'"><strong>'+esc(a.title||"需要你的确认")+'</strong>'+(a.command||a.changes||a.permissions?'<details><summary>查看请求详情</summary><pre>'+esc([a.cwd,a.command,JSON.stringify(a.changes||a.permissions,null,2)].filter(Boolean).join('\n'))+'</pre></details>':'')+(a.kind==="input"?(a.questions||[]).map(q=>'<label>'+esc(q.question||q.header||q.id)+'<input data-question="'+esc(q.id)+'" type="'+(q.isSecret?'password':'text')+'" placeholder="'+esc((q.options||[]).map(o=>o.label).join(" / "))+'"></label>').join('')+'<button type="button" data-wb="answer" data-id="'+c.id+'">提交回答</button>':'<button type="button" data-wb="accept" data-id="'+c.id+'">允许本次</button><button type="button" data-wb="decline" data-id="'+c.id+'">拒绝</button>')+'</div>').join('')+
    '<div class="wb-actions"><button type="button" data-wb="sync" data-id="'+c.id+'">'+ico("i-refresh")+'刷新</button>'+(busy?'<button type="button" data-wb="stop" data-id="'+c.id+'">停止</button>':'')+'<button type="button" data-wb="remove" data-id="'+c.id+'">移出白板</button></div></div>':'')+'</div>';
 }
 function afterPaint(){
  selectionChanged();restoreUI();
  const c=detailCard()?.workVersion?detailCard():selected(),on=Store.state.view==="workspace"&&!!c?.workVersion;
  document.body.classList.toggle("wb-detail-active",!!detailCard());
  document.body.classList.toggle("wb-active",!!on);
  const p=current();if(!p)return;
  for(const c of p.board.cards)if(c.workVersion){const n=document.querySelector('[data-card-id="'+c.id+'"]');if(n)n.style.background=c.work.status==="completed"&&c.work.completedTurnId===c.work.seenTurnId&&!Store.state.selectedCardIds.includes(c.id)?"#ffffff80":"";}
  for(const parent of p.board.cards.filter(c=>c.type==="work-project")){
   const node=document.querySelector('[data-card-id="'+parent.id+'"]');if(!node)continue;
   let y=parent.y;
   for(const child of p.board.cards.filter(c=>c.parentWorkId===parent.id)){
    const n=document.querySelector('[data-card-id="'+child.id+'"]');
    if(n&&!child.workManual){child.y=y;n.style.top=y+"px";y+=n.offsetHeight+21;}
   }
  }
  if(on)maybeSeen(c);
 }
 function maybeSeen(c){
  const w=c.work;if(!intent.has(c.id)||document.hidden||w.status!=="completed"||(w.completedTurnId===w.seenTurnId||w.viewedTurnId===w.completedTurnId))return;
  const panel=detailCard()===c;
  const el=panel?document.querySelector('[data-work-detail="'+c.id+'"] .wb-detail-history'):document.querySelector('[data-card-id="'+c.id+'"] .wb-result'),r=el?.getBoundingClientRect(),area=$(panel?"#chat-scroll":"#board-canvas")?.getBoundingClientRect();
  if(!r||!area||r.bottom<area.top||r.top>area.bottom||r.left>area.right||r.right<area.left)return;
  requestAnimationFrame(()=>{if(!intent.has(c.id)||(selected()!==c&&detailCard()!==c)||document.hidden)return;c.work=WorkBoardState.reduceWork(c.work,{type:"viewed",turnId:w.completedTurnId});save();});
 }
 function composerConfig(p=current()){return p?(p.workComposer||={}):{};}
 function composerCatalog(p=current()){
  const cfg=composerConfig(p);return cfg.workProjectId?catalogs.get(p.id+":"+cfg.workProjectId):null;
 }
 function configureComposer(options,p=current()){
  const cfg=composerConfig(p),c=composerTarget(p);
  if(Object.hasOwn(options,"modelId")){cfg.modelId=options.modelId;if(c)c.work.model=options.modelId;}
  if(Object.hasOwn(options,"effort")){cfg.effort=options.effort;if(c)c.work.effort=options.effort;}
  if(Object.hasOwn(options,"sandbox")){cfg.sandbox=options.sandbox;if(c)c.work.sandbox=options.sandbox;}
  save();return cfg;
 }
 function activateComposer(c){
  const p=current();if(!p||(!c?.workVersion&&c?.type!=="work-project"))return;
  const prior=composerConfig(p),same=prior.workProjectId===c.workProjectId,parent=p.board.cards.find(x=>x.id===c.parentWorkId);
  p.workComposer={...(same?prior:{}),cardId:c.workVersion?c.id:null,workProjectId:c.workProjectId,name:parent?.title||(c.type==="work-project"?c.title:prior.name),cwd:same?prior.cwd:null,
   modelId:c.work?.model||(same?prior.modelId:""),effort:c.work?.effort||(same?prior.effort:null),sandbox:c.work?.sandbox||(same?prior.sandbox:null)};
  // Import a legacy unsent Work draft once, without replacing an active shared draft.
  if(c.workVersion&&!c.work.composerMigrated&&!Store.state.draft&&!Store.state.attachments.length){
   Store.state.draft=c.work.draft||"";Store.state.attachments=(c.work.attachments||[]).map(a=>({...a,size:a.size||0,...(a.dataUrl?{type:"image"}:{})}));c.work.composerMigrated=true;Store.saveDraft(false);
  }
  if(c.workVersion)c.work.composerMigrated=true;
  if(typeof switchBusinessKind==="function")switchBusinessKind("work");save();
 }
 function refreshComposerContext(p=current(),force=false){
  const cfg=composerConfig(p),id=cfg.workProjectId;if(!id)return Promise.resolve(null);
  const key=p.id+":"+id,old=catalogs.get(key);if(old?.pending)return old.pending;
  if(!force&&old?.at&&Date.now()-old.at<30000)return old.error?Promise.reject(Error(old.error)):Promise.resolve(old);
  const entry={...old,at:Date.now()};catalogs.set(key,entry);
  entry.pending=context({workProjectId:id},p).then(data=>{const liveCfg=composerConfig(p);if(liveCfg.workProjectId===id){liveCfg.name=data.project.name||liveCfg.name;liveCfg.cwd=data.project.cwd;}return data;}).catch(e=>{entry.error=e.message;entry.models={data:[]};catalogs.set(key,entry);throw e;}).finally(()=>delete entry.pending);
  return entry.pending;
 }
 function composerSubmissionKey(p=current()){const cfg=composerConfig(p);return p?.id+":"+cfg.workProjectId+":"+(cfg.cardId||"new");}
 function isComposerBusy(){const c=composerTarget();return composerSubmissions.has(composerSubmissionKey())||!!c&&((jobs.has(c)&&!jobs.get(c).signal.aborted)||!!c.work.runId);}
 async function stopComposer(){
  const key=composerSubmissionKey(),pending=composerSubmissions.get(key);if(pending){pending.cancelled=true;composerSubmissions.delete(key);}
  const c=composerTarget();if(!c?.work.runId){jobs.get(c)?.abort();if(typeof updateSendAvailability==="function")updateSendAvailability();return;}
  await api("cancel",{projectId:c.work.projectId,threadId:c.work.threadId,runId:c.work.runId});c.work.status="stopping";paint();
 }
 async function sendFromComposer(text,attachments,selection,useDraft=true){
  const p=current();if(isComposerBusy()){error(Error("当前工作仍在执行，请等待或停止后继续"));return;}
  const key=composerSubmissionKey(p),submission={cancelled:false};composerSubmissions.set(key,submission);
  try{return await submitFromComposer(text,attachments,selection,useDraft,key,submission);}
  finally{if(composerSubmissions.get(key)===submission)composerSubmissions.delete(key);if(typeof updateSendAvailability==="function")updateSendAvailability();}
 }
 async function submitFromComposer(text,attachments,selection,useDraft,key,submission){
  const p=current();let cfg=composerConfig(p);if(!cfg.workProjectId){openWorkPicker({forComposer:true});return;}
  const projectId=cfg.workProjectId,cardId=cfg.cardId||null;
  const revision=Store.state.composerDraftRevision||0,originalText=Store.state.draft,originalFiles=JSON.stringify(Store.state.attachments);
  let data;try{data=await refreshComposerContext(p);}catch(e){error(e);return;}
  if(submission.cancelled)return;
  if(current()!==p||composerConfig(p).workProjectId!==projectId||(composerConfig(p).cardId||null)!==cardId){error(Error("发送目标已切换，草稿已保留，请在当前话题重新发送"));return;}
  cfg=composerConfig(p);
  const chosen={...selection,kind:"work",provider:"chatgpt"};
  if(!ProjectModelPicker.isSelectionAvailable(chosen,data.models,[])){error(Error("请选择可用的工作模型与推理强度"));return;}
  let c=composerTarget(p);
  if(!c){
   Store.pushHistory();const parent=model.projectCard(p,{id:cfg.workProjectId,name:cfg.name||data.project.name});c=model.newWork(p,parent);cfg.cardId=c.id;setCardSelection([c.id]);
   // Mark the explicit new target before selection notifications run.
   previousComposerSelection=p.id+":"+Store.state.selectedCardIds.join(",");
  }
  configureComposer({modelId:chosen.modelId,effort:chosen.effort,sandbox:cfg.sandbox||data.health?.defaults?.sandbox||"read-only"},p);
  c.work.draft=text;c.work.attachments=attachments.slice();save();
  // From this point the per-card run lock owns the request, so other Work targets remain usable.
  if(composerSubmissions.get(key)===submission)composerSubmissions.delete(key);
  await send(c,()=>{
   if(!useDraft||current()!==p||(Store.state.composerDraftRevision||0)!==revision||Store.state.draft!==originalText||JSON.stringify(Store.state.attachments)!==originalFiles)return;
   Store.state.draft="";Store.state.attachments=[];Store.saveDraft(false);if(typeof renderDock==="function")renderDock();
  });
 }
 document.addEventListener("click",e=>{
  const b=e.target.closest("[data-wb]");if(!b)return;e.preventDefault();e.stopPropagation();
  if(b.dataset.wb==="history"){openDetails(b.dataset.id,b.dataset.wbProject);return;}
  const c=Store.card(b.dataset.id);if(!c)return;
  (async()=>{
   if(b.dataset.wb==="rebind")return openWorkPicker({sourceIds:[c.id],point:{x:c.x+370,y:c.y}});
   if(b.dataset.wb==="new")return openWork(c.workProjectId);
   if(b.dataset.wb==="recent")return openWork(c.workProjectId,b.dataset.thread);
   if(b.dataset.wb==="sync")return sync(c);
   if(b.dataset.wb==="remove"){if(c.work.runId&&!confirm("工作仍会继续执行。将这张卡移出白板？"))return;Store.pushHistory();current().board.cards=current().board.cards.filter(x=>x!==c);current().board.links=current().board.links.filter(x=>x.from!==c.id&&x.to!==c.id);setCardSelection([]);paint();save();return;}
   const w=c.work;
   if(b.dataset.wb==="stop"){await api("cancel",{projectId:w.projectId,threadId:w.threadId,runId:w.runId});w.status="stopping";paint();return;}
   const a=b.closest("[data-approval]");if(a){
    const body={projectId:w.projectId,threadId:w.threadId,id:a.dataset.approval};
    if(b.dataset.wb==="answer"){body.answers={};for(const input of a.querySelectorAll("[data-question]"))body.answers[input.dataset.question]={answers:[input.value]};}
    else body.decision=b.dataset.wb==="accept"?"accept":"decline";
    await api("approval",body);sync(c).catch(error);
   }
  })().catch(error);
 },true);
 const uiState=new Map();
 function beforePaint(){
  for(const el of all(".wb-work")){
   const active=document.activeElement;
   uiState.set(el.dataset.cardId,{details:[...el.querySelectorAll("details")].map(d=>({open:d.open,scroll:d.querySelector("div")?.scrollTop||0})),inputs:[...el.querySelectorAll("[data-question]")].map(input=>({id:input.dataset.question,value:input.value,focused:active===input,start:input.selectionStart,end:input.selectionEnd}))});
  }
 }
 function restoreUI(){
  for(const el of all(".wb-work")){
   const state=uiState.get(el.dataset.cardId);if(!state)continue;
   [...el.querySelectorAll("details")].forEach((d,i)=>{if(state.details[i]){d.open=state.details[i].open;const body=d.querySelector("div");if(body)body.scrollTop=state.details[i].scroll;}});
   for(const input of el.querySelectorAll("[data-question]")){
    const item=state.inputs.find(x=>x.id===input.dataset.question);if(item){input.value=item.value;if(item.focused){input.focus({preventScroll:true});input.setSelectionRange(item.start,item.end);}}
   }
  }
 }
 let pointerStart=null,previousSelection="",previousComposerSelection="";
 document.addEventListener("pointerdown",e=>{const card=e.target.closest(".wb-work,.wb-project");if(card&&!e.shiftKey&&!e.target.closest("button,input,textarea,select,.wb-content"))pointerStart={x:e.clientX,y:e.clientY,id:card.dataset.cardId};else pointerStart=null;},true);
 document.addEventListener("pointerup",e=>{if(pointerStart&&Math.hypot(e.clientX-pointerStart.x,e.clientY-pointerStart.y)<4){const c=Store.card(pointerStart.id);if(c?.workVersion)intent.add(c.id);if((c?.workVersion||c?.type==="work-project")&&typeof businessSelection==="function"&&businessSelection().kind!=="work")activateComposer(c);paint();}pointerStart=null;},true);
 function selectionChanged(){const composerKey=Store.state.activeProjectId+":"+Store.state.selectedCardIds.join(",");if(composerKey!==previousComposerSelection){previousComposerSelection=composerKey;const target=selected();if(target?.workVersion||target?.type==="work-project")activateComposer(target);}const key=Store.state.activeProjectId+":"+Store.state.selectedCardIds.join(",")+":"+Store.state.mode;for(const p of Store.state.projects)for(const c of p.board.cards)if(c.workVersion&&!Store.state.selectedCardIds.includes(c.id)&&intent.has(c.id)){c.work=WorkBoardState.reduceWork(c.work,{type:"deselected"});intent.delete(c.id);save();}if(previousSelection!==key){previousSelection=key;paint();}}
 document.addEventListener("visibilitychange",()=>{if(!document.hidden&&selected()?.workVersion)maybeSeen(selected());});
 setInterval(()=>{
  for(const p of Store.state.projects)for(const c of p.board.cards)if(c.workVersion&&(c.work.threadId||c.work.runId)&&(!jobs.has(c)||["running","approval","stopping"].includes(c.work.status))){
   if(jobs.has(c)){const w=c.work;api("timing?"+new URLSearchParams({projectId:w.projectId,threadId:w.threadId})).then(t=>{if(live(p,c)&&c.work.threadId===w.threadId){c.work.timing={...t,receivedAt:Date.now()};save();}}).catch(()=>{});}
   else if(["starting","running","approval","stopping","reconciling"].includes(c.work.status))sync(c,p).catch(()=>{});
  }
  if(Store.state.view==="workspace"&&Store.state.mode!=="chat"){
   for(const c of current()?.board.cards||[])if(c.type==="work-project")refreshSummary(c.workProjectId);
   for(const c of current()?.board.cards||[])if(c.workVersion){const el=document.querySelector('[data-card-id="'+c.id+'"] time');if(el)el.textContent=time(c.work.timing?c.work.timing.elapsedMs:0);}
  }
 },3000);
 root.WorkBoard={model,composerTarget,composerConfig,composerCatalog,configureComposer,refreshComposerContext,isComposerBusy,stopComposer,sendFromComposer,html,sidebarHTML,openDetails,renderDetail,detailCard,beforePaint,afterPaint,selectionChanged,openWorkPicker,selectWorkProject,openWork,select,sync,send,refreshSummary,restore(){lastUsage=Store.state.workRecent||{};for(const p of Store.state.projects)for(const c of p.board.cards)if(c.workVersion&&(c.work.threadId||c.work.runId))sync(c,p).catch(()=>{});},resumePicker(){if(Store.state.workPickerPending&&Store.state.view==="workspace"){const opts=Store.state.workPickerPending;delete Store.state.workPickerPending;openWorkPicker(opts);}}};
})(globalThis);
