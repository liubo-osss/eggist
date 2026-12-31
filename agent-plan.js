// Planning is an explicit projection of the current desk. Work execution stays in BotRoom.
window.AgentPlan=(()=>{
'use strict';
const root=document.createElement('section'),rail=document.createElement('section');
root.id='ep-pane';rail.id='ep-rail';
root.innerHTML='<div class="studio"></div><dialog id="ep-dialog"></dialog><div id="ep-status" role="status"></div>';
const $=s=>root.querySelector(s),pop=$('#ep-dialog');
let bridge,data,works=[],tasks=[],agents=[],projects=[],projectIds=[],currentId='',active=false,
    editing=false,waitingSync=false,revision='',lastStamp='',timer;
const names=['待我处理','进行中','已完成','等待中','未开始','已结束','有记录','已中断'];
const human={id:'human:me',name:'我',human:true,role:'人类 · 授权、答复与验收'};
let reviews=new Map();
let extraWork=[],flows=[],timeSpan=14,anchor=null;
const dots=['#ec9721','#4072f5','#12af7b','#929aa9','#a9b4ce','#229981','#8391a8','#ad809f'];
let automatic=true,observed=[],autoCount=0,loadError='';
const safe=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const icon=name=>'<svg class="ico" aria-hidden="true"><use href="#i-'+name+'"/></svg>';
function btn(action,html,cls='',title='',extra=''){
 return '<button type="button" data-ep="'+safe(action)+'" class="'+cls+'" '+(title?'title="'+safe(title)+'" aria-label="'+safe(title)+'"':'')+' '+extra+'>'+html+'</button>';
}
const ib=(action,name,title)=>btn(action,icon(name),'icon',title);
const count=n=>'<span class="count">'+n+'</span>';
const cut=(s,c='')=>'<span class="cut '+c+'">'+safe(s)+'</span>';
const dot=color=>'<i class="dot" style="--color:'+color+'"></i>';
const face=(i,size=32)=>'<span class="face'+(agents[i].virtual?' ep-virtual':'')+'" style="--size:'+size+'px">'+
 (agents[i].human?bridge.myAvatar(data.account):agents[i].child?icon('branch'):agents[i].virtual?
  '<span class="ep-workface">'+safe(Array.from(agents[i].name)[0]||'W')+'</span>':bridge.bird(agents[i]))+'</span>';
const who=i=>'<span class="who">'+face(i,23)+cut(agents[i].name)+'</span>';
const seg=(items,value,title)=>'<div class="seg" role="group" aria-label="'+title+'">'+items.map(([id,s])=>btn(id,s,'','','aria-pressed="'+(id===value)+'"')).join('')+'</div>';
const viewSwitcher=()=>seg([['global','全局'],['gantt','甘特图'],['board','看板'],['billing','账单']],mode,'工作区视图');
const heading=(title,context,action='')=>'<header class="head"><div class="flex ep-title"><h1>'+title+'</h1>'+context+'</div>'+
 viewSwitcher()+action+'</header>';
const sendTask=()=>btn('new',icon('plus')+'派发任务','primary');
const label=(title,html)=>'<label>'+safe(title)+html+'</label>';
const options=(items,value)=>items.map((v,i)=>'<option value="'+i+'" '+(i===value?'selected':'')+'>'+safe(v)+'</option>').join('');
const select=(name,items,v)=>'<select required name="'+name+'">'+options(items,v)+'</select>';
function toast(msg){
 clearTimeout(timer);$('#ep-status').textContent=msg;
 timer=setTimeout(()=>$('#ep-status').textContent='',3000);
}
let memberBack=null;
function modal(title,content,kind='',close='close'){
 if(!pop.open||kind==='member')memberBack=null;
 else if(pop.classList.contains('member')){
  const body=pop.querySelector('[data-member]');
  memberBack={index:Number(body.dataset.member),scroll:body.scrollTop,action:document.activeElement?.dataset.ep};
 }
 pop.className=memberBack?'member-step':kind;
 pop.setAttribute('closedby',kind==='member'?'any':'closerequest');
 pop.setAttribute('aria-label',title);
 pop.innerHTML='<div class="split dhead"><h2>'+safe(title)+'</h2>'+ib(close,'x','关闭')+'</div>'+content;
 if(!pop.open)pop.showModal();
 else if(memberBack||kind==='member')pop.querySelector('.dhead button').focus({preventScroll:true});
 pop.scrollTop=0;
}
function form(key,title,fields,action,cancel='close'){
 modal(title,'<form class="content" data-form="'+key+'">'+fields+'<div role="alert"></div><div class="actions">'+btn(cancel,'取消','outline')+'<button class="primary">'+action+'</button></div></form>','',cancel);
 pop.querySelector('input,textarea,select')?.focus();
}
function init(api){
 bridge=api;
 document.querySelector('#desk-tools').after(rail);
 document.querySelector('#view-home').append(root);
 root.hidden=rail.hidden=true;
}
function sync(show,tiny,snapshot,all,error,extra=[],pending=new Map()){
 active=show;
 if(!show){
  billing.stop();stopPan?.();
  if(pop.open)pop.close();
  root.hidden=rail.hidden=true;
  resizeStudio.disconnect();lastStamp='';return;
 }
 const compact=tiny||matchMedia('(max-width:860px)').matches;
 const parent=document.querySelector(tiny?'#sidebar':'#view-home');
 if(root.parentNode!==parent){
  if(tiny)rail.after(root);else parent.append(root);
 }
 root.hidden=false;rail.hidden=compact;
 data=snapshot;reviews=pending;works=all.map(w=>reviews.get(w.key)||w);loadError=error;extraWork=extra;
 if(editing||pop.open||drag||stopPan){waitingSync=true;return}
 const stamp=JSON.stringify([tiny,compact,snapshot.revision,error,new Date().toDateString(),[...works,...extra].map(w=>[w.key,w.state,w.attention,w.reviewAt,w.startedAt,w.owner?.id,w.sourceId,w.title]),snapshot.bots.map(b=>window.BotPatrol?.get(b.id)?.deleted)]);
 if(stamp===lastStamp){
  if(mode==='board')paintColumns();
  return;
 }
 lastStamp=stamp;
 if(!data.revision){
  $('.studio').innerHTML='<div class="empty">'+safe(error||'正在读取工作区…')+btn('retry','刷新','link')+'</div>';
  return;
 }
 load();
}
function localDay(at){
 const d=new Date(at);
 return (Date.UTC(d.getFullYear(),d.getMonth(),d.getDate())-base)/dayMs;
}
function intervals(w){
 const raw=w.workLog?.spans||[];
 const spans=raw.map(([a,b])=>[localDay(a),localDay(b)]);
 if(!spans.length&&w.updatedAt){
  const n=localDay(w.updatedAt<1e11?w.updatedAt*1000:w.updatedAt);
  if(Number.isFinite(n))spans.push([n,n]);
 }
 if(w.state==='running'){
  const start=w.startedAt?localDay(w.startedAt<1e11?w.startedAt*1000:w.startedAt):0;
  spans.push([Math.min(start,0),0]);
 }
 const merged=[];
 for(const s of spans.sort((a,b)=>a[0]-b[0])){
  const prior=merged.at(-1);
  if(prior&&s[0]<=prior[1]+1)prior[1]=Math.max(prior[1],s[1]);
  else merged.push(s);
 }
 return merged;
}
function actualState(w){
 if(w.state==='running')return 1;
 if(w.state==='needs'||w.failed)return 0;
 if(w.state==='waiting')return 3;
 if(w.state==='done')return 2;
 if(w.workLog?.status==='interrupted')return 7;
 return w.workLog?.status==='completed'||w.result?5:6;
}
function projectHistory(records){
 // Automatic rows are views, never submitted to the manual plan endpoint.
 const byKey=new Map(tasks.filter(t=>t.work).map(t=>[t.work,t]));
 const agentIndex=new Map(agents.map((b,i)=>[b.id,i]));
 function actor(id,name,role,child=false){
  if(!agentIndex.has(id)){
   agentIndex.set(id,agents.length);
   agents.push({id,name,role,virtual:true,child});
  }
  return agentIndex.get(id);
 }
 function owner(w){
  const b=agentIndex.get(w.owner?.id);
  return b??actor('work:'+w.key,w.title||'未命名对话','Work · '+(w.group||projects[project]));
 }
 for(const w of records){
  if(byKey.has(w.key))continue;
  const spans=intervals(w),id=tasks.length;
  const t={id,p:project,auto:true,work:w.key,live:w,title:w.title,a:owner(w),s:actualState(w),
   start:spans[0]?.[0],end:spans.at(-1)?.[1],spans,steps:'',deps:[],output:w.title.slice(0,6)};
  tasks.push(t);byKey.set(w.key,t);autoCount++;
 }
 const seen=new Set();
 function relate(from,to,kind,src,dst,at,child){
  if(from==null||to==null||from===to||!src||!dst)return;
  const key=JSON.stringify([from,to,kind,src.work,dst.work,at]);
  if(seen.has(key))return;
  seen.add(key);observed.push({from,to,kind,src,dst,at,child});
 }
 for(const w of records){
  const t=byKey.get(w.key),mark=data.marks[w.key]||{};
  const source=byKey.get(mark.sourceKey);
  if(source?.live&&mark.history?.[0]?.kind!=='review'){
   const prior=mark.sourceBot===undefined?owner(source.live):owner({...source.live,owner:{id:mark.sourceBot}});
   relate(prior,owner(w),'关联交接',source,t,mark.history?.[0]?.at);
  }
  let prev;
  for(const event of mark.history||[]){
   const next=agentIndex.get(event.bot);
   if(event.kind==='assist')relate(prev??owner(w),next,'协助复核',t,t,event.at);
   if(['start','review','assign','takeover','queue'].includes(event.kind)){
    relate(prev,next,'转交',t,t,event.at);prev=next;
   }
  }
  for(const id of mark.participants||[]){
   if(!mark.history?.some(e=>e.kind==='assist'&&e.bot===id))relate(owner(w),agentIndex.get(id),'参与复核',t,t);
  }
  const fallback=['running','waiting'].includes(w.state)&&!after(t.id).some(v=>v.s!==2);
  const target=needsHuman(w)?human.id:workReceiver(w)||(fallback?human.id:null);
  if(target)relate(owner(w),agentIndex.get(target),w.reviewAt?'待验收':needsHuman(w)?'等待确认':
   target===human.id?'人类验收':'计划交接',t,t,w.attentionAt||w.reviewAt);
  for(const child of w.workLog?.children||[]){
   const index=actor('child:'+child.id,child.name||'子 Agent','Codex 子 Agent',true);
   relate(owner(w),index,'子任务',t,t,child.start,child);
  }
 }
}
function workReceiver(w){
 return data.marks[w.key]?.receiver||data.liveReceivers?.[w.id];
}
function liveProject(w){
 const matches=data.projects.filter(p=>p.connected&&(w.sourceId?p.sourceId===w.sourceId:p.name===w.group));
 return matches.length===1&&w.basis!=='unknown'?matches[0].id:'live:'+(w.sourceId||w.group);
}
function hasCollaboration(p){
 return p.works.some(w=>w.workLog?.children.length||data.marks[w.key]?.participants?.length);
}
function load(){
 const now=new Date();base=Date.UTC(now.getFullYear(),now.getMonth(),now.getDate());
 revision=data.revision;
 automatic=data.autoLink!==false;observed=[];autoCount=0;
 projects=data.projects.map(p=>p.name).concat('个人计划');
 projectIds=data.projects.map(p=>p.id).concat('personal');
 human.name=data.account?.name||data.account?.computerName||'我';
 agents=data.bots.map(b=>({...b,role:b.brief,deleted:!!window.BotPatrol?.get(b.id)?.deleted})).concat(human);
 if(!currentId&&automatic)currentId=data.projects.find(hasCollaboration)?.id||'';
 project=Math.max(0,projectIds.indexOf(currentId));
 currentId=projectIds[project];focusMark=-1;
 const rows=data.plans?.find(p=>p.project===currentId)?.tasks||[];
 const ids=new Map(rows.map((t,i)=>[t.id,i]));
 const live=new Map((data.projects[project]?.rows||works.filter(w=>w.project===currentId)).map(w=>[w.key,reviews.get(w.key)||w]));
 for(const w of extraWork)if(liveProject(w)===currentId)live.set(w.key,w);
 tasks=rows.map((v,id)=>{
  const w=live.get(v.work);
  // A reply alone is not acceptance. Require an explicit completion mark.
  const s=w?({running:1,needs:0,done:2,waiting:3,idle:w.result?5:v.state}[w.state]??v.state):v.state;
  const owner=w?.owner?.id||v.bot;
  const a=agents.findIndex(b=>b.id===owner);
  return {...v,id,uid:v.id,p:project,a:a<0?0:a,s,steps:'',live:w,
   start:offset(v.start),end:offset(v.end),deps:v.deps.map(d=>ids.get(d)),output:v.title.slice(0,6)};
 });
 if(automatic&&currentId!=='personal')projectHistory([...live.values()]);
 for(const t of tasks.filter(t=>!t.live&&!t.mark&&t.s!==2)){
  const fallback=[1,3].includes(t.s)&&!after(t.id).some(v=>v.s!==2);
  const to=agents.findIndex(b=>b.id===(t.receiver||(fallback?human.id:null)));
  if(to>=0&&to!==t.a)observed.push({from:t.a,to,kind:agents[to].human?'人类验收':'计划交接',src:t,dst:t});
 }
 render();
}
function render(reset=false){
 const pane=$('.studio'),x=$('.chartwrap')?.scrollLeft||0,y=$('.body')?.scrollTop||0;
 const nav=(action,html,on=false)=>btn(action,html,'row'+(on?' active':''));
 rail.innerHTML='<div class="split group">协作成员'+ib('agent','plus','添加 Agent')+'</div>'+
 agents.map((b,i)=>b.deleted||b.virtual?'':nav(b.human?'account':'person:'+i,face(i,32)+'<span class="fill">'+cut(b.name)+cut(b.human?'我的账号 · 人类验收':b.role,'sub')+'</span>'+count(memberTasks(i).filter(t=>![2,5,7].includes(t.s)).length))).join('')+
 '<div class="split group">项目'+ib('import','plus','导入项目')+'</div>'+
 projects.map((p,i)=>nav('project:'+i,icon('project-solid')+cut(p,'fill')+(automatic&&data.projects[i]?
  (hasCollaboration(data.projects[i])?'<span class="ep-collab" title="有 Agent 协作记录">'+icon('branch')+'</span>':'')+count(data.projects[i].works.length+extraWork.filter(w=>liveProject(w)===data.projects[i].id).length):''),mode==='billing'?billing.isSelected(projectIds[i]):mode==='gantt'&&i===project)).join('');
 if(mode==='billing'){
  if(!$('.ep-bill')||reset){pane.innerHTML=studio();billing.show()}
  else billing.resume();
 }else{
  billing.stop();
  if(mode!=='board'||!$('.ep-canvas'))pane.innerHTML=studio();
 }
 if(mode==='board')paintColumns();
 observeStudio();
 if($('.chartwrap'))$('.chartwrap').scrollLeft=reset?0:x;
 $('.body').scrollTop=reset?0:y;
}
function changeProject(i){currentId=projectIds[i];anchor=null;mode='gantt';load();$('.body').scrollTop=0;if($('.chartwrap'))$('.chartwrap').scrollLeft=0}
function serialize(t){
 return {id:t.uid,bot:agents[t.a].id,title:t.title,note:t.note,mark:t.mark,work:t.work,
  state:t.state,start:iso(t.start),end:iso(t.end),deps:t.deps.map(d=>tasks[d].uid)};
}
async function commit(rows,enabled,change){
 if(editing)return;
 editing=true;
 const submit=pop.open&&pop.querySelector('form .primary');
 if(submit)submit.disabled=true;
 try{
  if(change?.review)await bridge.accept(change.review,revision);
  else await bridge.save(change?{...change,revision}:enabled===undefined?{action:'plan',project:currentId,revision,tasks:rows.filter(t=>!t.auto).map(serialize)}:
   {action:'auto-link',revision,enabled});
  pop.close();waitingSync=false;if(active){load();toast(change?.review?'已验收本轮成果':change?'接手安排已保存':enabled===undefined?'计划已保存':enabled?'已自动关联所有项目的 Work':'已隐藏自动记录，保留手动计划')}
 }catch(error){
  if(!pop.open)modal('保存失败','<div class="content"><div role="alert"></div>'+btn('close','返回','outline')+'</div>');
  (pop.querySelector('[role=alert]')||pop.appendChild(document.createElement('p'))).textContent=error.message;
  if(submit)submit.disabled=false;
  await bridge.refresh();
 }finally{editing=false}
}

let project=0, mode='gantt';
const dayMs=86400000;
let base;
const day=n=>new Date(base+n*dayMs),iso=n=>day(n).toISOString().slice(0,10),offset=s=>(Date.parse(s)-base)/dayMs;
const date=n=>(day(n).getUTCMonth()+1)+'/'+day(n).getUTCDate();
const range=t=>t.start==null?'无时间记录':date(t.start)+(t.end===t.start?'':' – '+date(t.end));
const planTasks=()=>tasks.filter(t=>t.p===project).sort((a,b)=>Number(!!a.auto)-Number(!!b.auto)||
 (a.auto?b.end-a.end:a.start-b.start)||a.id-b.id);
const after=id=>tasks.filter(t=>t.deps.includes(id));
function ancestors(id,seen=new Set()){
 for(const d of tasks[id].deps)if(!seen.has(d)){seen.add(d);ancestors(d,seen)}
 return seen;
}
function links(){
 const edges=[];
 for(const event of observed){
  let edge=edges.find(e=>e.from===event.from&&e.to===event.to);
  if(!edge){edge={from:event.from,to:event.to,pairs:[],events:[]};edges.push(edge)}
  edge.events.push(event);
 }
 for(const t of planTasks())for(const id of t.deps){
  const src=tasks[id];
  if(src.a===t.a)continue;
  let e=edges.find(v=>v.from===src.a&&v.to===t.a);
  if(!e){e={from:src.a,to:t.a,pairs:[],events:[]};edges.push(e)}
  e.pairs.push([src,t]);
 }
 return edges;
}
let focusMark=-1;
function milestones(list){
 const rows=list.filter(t=>t.mark).map(t=>{
  const deps=[...ancestors(t.id)].map(id=>tasks[id]);
  const done=deps.filter(v=>v.s===2).length;
  return '<div class="split milestoneRow">'+btn('task:'+t.id,'<i class="diamond"></i>'+cut(t.title)+'<small>'+date(t.end)+'</small>','small')+
   '<span class="sub">前置任务已完成 '+done+' / '+deps.length+'</span>'+
   btn('highlight:'+t.id,focusMark===t.id?'显示全部':'查看依赖','outline small')+'</div>';
 });
 return '<section class="panel"><div class="split panelhead"><h2>里程碑</h2>'+btn('milestone',icon('plus')+'添加里程碑','link')+'</div>'+(rows.join('')||'<p class="empty">还没有里程碑。</p>')+'</section>';
}
function needsHuman(w){
 return w?.state==='needs'&&(!w.failed||!!w.attention);
}
function memberName(id){
 return agents.find(b=>b.id===id)?.name||(id?'原成员':'未命名对话');
}
function projectFlows(){
 const byKey=new Map(works.map(w=>[w.key,w])),groups=new Map();
 flows=[];
 function add(id,name,w,t,plans){
  const state=w?.state||({1:'running',3:'waiting'}[t?.state]);
  if(!['running','waiting'].includes(state)&&!needsHuman(w))return;
  const p=data.projects.find(v=>v.id===id);
  if(w&&!w.live&&state==='running'&&(!p?.connected||p.error))return;
  const mark=data.marks[w?.key]||{},source=byKey.get(mark.sourceKey);
  const steps=(mark.history||[]).filter(e=>['assign','start','review','takeover','queue'].includes(e.kind));
  const current=w?.owner?.id||t?.bot,previous=steps.slice().reverse().find(e=>e.bot!==current);
  const parents=plans.filter(v=>t?.deps.includes(v.id));
  const successors=plans.filter(v=>v.deps.includes(t?.id)&&v.state!==2).sort((a,b)=>a.start.localeCompare(b.start));
  const planned=w?workReceiver(w):t?.receiver;
  const needs=needsHuman(w);
  const next=needs?[human.id]:planned?[planned]:successors.length?successors.map(v=>v.bot):[human.id];
  const currentName=current?memberName(current):w?.title||'未命名对话';
  const yesterday=w&&!w.workLog?.estimated&&intervals(w).some(([a,b])=>a<=-1&&b>=-1);
  const oldEvent=steps.some(e=>e.at&&localDay(e.at)===-1);
  const sender=mark.sourceBot??source?.owner?.id;
  const before=previous?.bot?memberName(previous.bot):source?(sender?memberName(sender):source.title):
   parents.length?parents.map(v=>memberName(v.bot)).join('、'):currentName;
  const origin=previous?name+' · 原负责人':source?source.group:mark.sourceKey?'来源项目未同步':parents.length?'前置任务':name+' · 本项目';
  const reason=needs?(w.reviewAt?'等待验收':w.attention==='waitingOnApproval'?'等待授权':w.attention==='waitingOnUserInput'?'等待回复':'等待确认'):
   state==='running'?'进行中':'等待中';
  const due=needs?'现在需要你处理':planned?(planned===human.id?'完成后由你验收':'已指定 · 时间待定'):successors.length?
   (successors[0].start===iso(1)?'明天计划接手':'计划 '+successors[0].start):'默认由你验收';
  const row={id,name,w,t,state,needs,currentName,reason,origin,before,next:[...new Set(next)],due,
    past:oldEvent?'昨天有交接记录':yesterday?'昨天有执行记录':t&&t.start<=iso(-1)&&t.end>=iso(-1)?'昨天有计划':'昨天无记录',index:flows.length};
  flows.push(row);
  if(!groups.has(id))groups.set(id,{id,name,rows:[]});
  groups.get(id).rows.push(row);
 }
 for(const [i,id] of projectIds.entries()){
  const plans=data.plans?.find(p=>p.project===id)?.tasks||[];
  for(const w of works.filter(w=>w.project===id)){
   const linked=plans.find(t=>t.work===w.key);
   if(automatic||linked)add(id,projects[i],w,linked,plans);
  }
  for(const t of plans)if(!t.work)add(id,projects[i],null,t,plans);
 }
 if(automatic)for(const w of extraWork){
  const id=liveProject(w);
  add(id,w.group||'未归属项目',w,null,[]);
 }
 return [...groups.values()].sort((a,b)=>Number(b.rows.some(r=>r.needs))-Number(a.rows.some(r=>r.needs)));
}
function globalView(){
 const groups=projectFlows(),running=flows.filter(f=>f.state==='running').length;
 const header=heading('全局交接','<small>'+groups.length+' 个项目</small>',ib('retry','refresh','刷新工作记录'));
 const days=['昨天','今天','明天'].map((s,i)=>'<div><strong>'+s+'</strong> '+date(i-1)+'<small>'+['交接来源','当前工作 / 负责人','下一位接手人'][i]+'</small></div>').join('');
 function flow(r){
  const title=r.w?.title||r.t.title;
  const receiver=r.next.map(memberName).join('、');
  const next='<b>'+(r.next.includes(human.id)?face(agents.indexOf(human),22):'')+safe(receiver)+'</b><small>'+safe(r.due)+'</small>'+
   (r.w?.reviewAt?btn('review:'+r.index,'验收','outline'):'');
  const now='<b>'+safe(r.currentName)+'</b><small>'+dot(r.state==='running'?dots[1]:dots[0])+r.reason+'</small>';
  const showTitle=r.currentName!==title;
  return '<div class="ep-flow">'+(showTitle?'<div class="ep-work">'+
   btn('flow:'+r.index,cut(title,'fill')+icon('chevron-right'),'ep-open',title)+'</div>':'')+
   '<div class="ep-days"><div><b>'+safe(r.before)+'</b><small>'+safe(r.origin)+'</small><small>'+r.past+'</small></div>'+
   (showTitle?'<div class="ep-now">'+now+'</div>':btn('flow:'+r.index,now,'ep-now ep-open',title))+
   (r.needs?'<div class="ep-await">'+next+'</div>':
    btn('receiver:'+r.index,next,'ep-next','安排下一位接手人 · '+title))+'</div></div>';
 }
 return header+'<div class="split ep-auto"><div class="flex"><b>'+running+' 项进行中</b><small>'+ (flows.length-running)+' 项等待中 · '+flows.filter(f=>f.needs).length+' 项等我处理</small></div></div>'+
  (!automatic?'<div class="ep-warning">自动关联已关闭，仅展示已关联的计划。'+btn('auto','开启自动关联','link')+'</div>':'')+
  (loadError?'<div class="ep-warning">同步暂不可用，显示上次记录。</div>':'')+
  '<div class="scroll fill body ep-world"><div class="ep-days ep-dates">'+days+'</div>'+
  (groups.map(g=>{
   const index=projectIds.indexOf(g.id);
   return '<section class="panel ep-project"><div class="split ep-projectname">'+
    (index<0?cut(g.name):btn('project:'+index,icon('project-solid')+cut(g.name)+icon('chevron-right'),'link','查看 '+g.name+' 项目泳道'))+count(g.rows.length)+'</div>'+
    g.rows.sort((a,b)=>Number(b.needs)-Number(a.needs)).map(flow).join('')+'</section>';
  }).join('')||'<div class="empty">暂无进行中或等待中的项目</div>')+
  '<small>来源按交接记录或任务依赖显示。未排期的接手人仅表示下一步，不代表明天一定执行。</small></div>';
}
function receiverForm(id,w,t){
 const selected=w?workReceiver(w):t?.receiver;
 const choices=agents.filter(a=>!a.virtual&&!a.deleted).map(a=>'<option value="'+safe(a.id)+'" '+(a.id===selected?'selected':'')+'>'+safe(a.name)+(a.human?' · 人类':'')+'</option>').join('');
 form('receiver','安排下一位接手人','<b>'+safe(w?.title||t.title)+'</b>'+
  label('下一位接手人','<select name="receiver"><option value="">自动 · 优先计划依赖，否则由我验收</option>'+choices+'</select>')+
  '<small>仅记录交接安排，不发送消息或代替你审批。</small>','保存安排');
 const formEl=pop.querySelector('form');
 formEl.dataset.project=id;formEl.dataset.live=w?.external?w.id:'';formEl.dataset.key=w?.external?'':w?.key||'';formEl.dataset.task=w?'':t.uid||t.id;
}
// Both entry points use this in-memory camera. Never store it on a project's board.
const wideCamera={x:0,y:0,scale:1},narrowCamera={...wideCamera};
const boardLimits={needs:30,running:30,done:30};
let boardCamera=wideCamera,stopPan=null,pinnedLane=0;
function boardView(){
 return '<div class="body fill ep-canvas" tabindex="0" role="region" aria-label="工作看板，全部项目，按住鼠标中键拖动或用方向键平移">'+
  '<div class="ep-board-tools">'+viewSwitcher()+'</div>'+
  '<div class="ep-columns"></div>'+
  '<div class="ep-zoom" role="group" aria-label="看板视角">'+ib('board-out','zoom-out','缩小看板')+
  btn('board-reset','100%','small','重置看板视角')+ib('board-in','zoom-in','放大看板')+'</div>'+
  '<div class="ep-pager" role="group" aria-label="切换工作列">'+ib('board-prev','chevron-right','上一列')+
  '<span></span>'+ib('board-next','chevron-right','下一列')+'</div>'+
  '<span class="ep-hint">中键拖动 · Ctrl + 滚轮缩放</span></div>'+
  '<div class="ep-board-warning ep-warning" role="status" hidden></div>';
}
function paintColumns(){
 const world=$('.ep-columns');if(!world)return;
 const warning=$('.ep-board-warning');
 warning.hidden=!loadError;warning.textContent=loadError;
 const empty={needs:'暂无待处理的工作',running:'暂无正在进行的工作',done:'暂无已结束的工作'};
 for(const {id,title,total,cards,more,notice} of bridge.kanban(boardLimits)){
  let column=world.querySelector('[data-lane="'+id+'"]');
  if(!column){
   column=document.createElement('section');
   column.dataset.lane=id;column.setAttribute('aria-label',title);world.append(column);
  }
  const html='<h2>'+dot('var(--tone)')+title+count(total)+'</h2>'+
   (cards||(!notice?'<p class="ep-quiet">'+empty[id]+'</p>':''))+(notice||'')+
   (more?btn('board-more:'+id,'显示更多 · 还有 '+more+' 项','link'):'');
  if(column.lastHTML===html)continue;
  const target=column.contains(document.activeElement)?document.activeElement.dataset:null;
  column.innerHTML=html;column.lastHTML=html;
  if(target?.desk)column.querySelector('[data-desk="'+target.desk+'"][data-key="'+CSS.escape(target.key)+'"]')?.focus({preventScroll:true});
 }
}
function laneStep(){
 const [first,next]=$('.ep-columns').children;
 return next.offsetLeft-first.offsetLeft;
}
function activeLane(){
 const mid=$('.ep-canvas').clientWidth/2;
 return Math.max(0,Math.min(2,Math.round(((mid-boardCamera.x)/boardCamera.scale-mid)/laneStep())));
}
// A paged view expands from the chosen lane to the whole board. Manual
// pan and zoom release that alignment until the next page change or reset.
function drawBoard(lane=null){
 const canvas=$('.ep-canvas');if(!canvas)return;
 if(boardCamera===narrowCamera){
  pinnedLane=lane;
  const step=laneStep(),fit=2*step+$('.ep-columns').firstElementChild.offsetWidth+24;
  if(lane!==null){
   const progress=Math.min(1,Math.max(0,(canvas.clientWidth-360)/Math.max(1,fit-360)));
   boardCamera.x=-step*(lane+(1-lane)*progress);
  }
  $('.ep-pager').style.visibility=lane!==null&&canvas.clientWidth>=fit?'hidden':'';
 }
 const {x,y,scale}=boardCamera;
 BoardViewport.apply($('.ep-columns'),boardCamera);
 canvas.style.backgroundPosition=x+'px '+y+'px';
 canvas.style.backgroundSize=(20*scale)+'px '+(20*scale)+'px';
 $('[data-ep=board-reset]').textContent=Math.round(scale*100)+'%';
 if(boardCamera===narrowCamera){
  const index=lane??activeLane();
  $('.ep-pager span').textContent=(index+1)+' / 3';
  $('[data-ep=board-prev]').disabled=index===0;
  $('[data-ep=board-next]').disabled=index===2;
 }
}
function zoomBoard(cmd){
 let lane=null;
 if(cmd==='board-reset'||cmd==='board-prev'||cmd==='board-next'){
  lane=cmd==='board-reset'?0:(pinnedLane??activeLane())+(cmd==='board-next'?1:-1);
  Object.assign(boardCamera,{x:0,y:0,scale:1});
 }
 else{
  const canvas=$('.ep-canvas'),r=canvas.getBoundingClientRect();
  // On a small screen, zooming out from an end lane should reveal its neighbors.
  const compact=boardCamera===narrowCamera&&(cmd==='board-out'?boardCamera.scale<=1:boardCamera.scale<1);
  const x=compact?r.left+r.width*activeLane()/2:r.left+r.width/2;
  const y=boardCamera===narrowCamera?$('.ep-board-tools').getBoundingClientRect().bottom+12:r.top+r.height/2;
  BoardViewport.zoom(canvas,boardCamera,x,y,cmd==='board-in'?1.2:1/1.2);
 }
 drawBoard(lane);
}
root.addEventListener('pointerdown',e=>{
 const canvas=e.target.closest('.ep-canvas');
 if(!canvas||stopPan||e.target.closest('.ep-board-tools,.ep-zoom,.ep-pager'))return;
 if(e.button!==1&&(e.button!==0||e.target.closest('button')))return;
 stopPan=BoardViewport.pan(e,canvas,boardCamera,drawBoard,()=>{
  stopPan=null;
  if(waitingSync&&active&&!pop.open){waitingSync=false;load()}
 });
});
root.addEventListener('wheel',e=>{
 const canvas=e.target.closest('.ep-canvas');if(!canvas)return;
 if(stopPan){e.preventDefault();return}
 BoardViewport.wheel(e,canvas,boardCamera);drawBoard();
},{passive:false});
root.addEventListener('keydown',e=>{
 if(!e.target.closest('.ep-canvas')||e.target.closest('.ep-board-tools')||e.ctrlKey||e.metaKey||e.altKey)return;
 if(e.key==='Home'){e.preventDefault();zoomBoard('board-reset');return}
 const step={ArrowLeft:[80,0],ArrowRight:[-80,0],ArrowUp:[0,80],ArrowDown:[0,-80]}[e.key];
 if(!step)return;
 e.preventDefault();boardCamera.x+=step[0];boardCamera.y+=step[1];drawBoard();
});
root.addEventListener('focusin',e=>{
 if(!e.target.closest('.ep-columns')||!e.target.matches(':focus-visible'))return;
 const r=e.target.getBoundingClientRect(),c=$('.ep-canvas').getBoundingClientRect();
 const dx=Math.max(0,c.left+8-r.left)+Math.min(0,c.right-8-r.right);
 const dy=Math.max(0,$('.ep-board-tools').getBoundingClientRect().bottom+8-r.top)+Math.min(0,c.bottom-56-r.bottom);
 if(dx||dy){boardCamera.x+=dx;boardCamera.y+=dy;drawBoard()}
});
// The account meter is official. Project and Work shares use one common
// denominator, including unassigned conversations, across the same quota week.
const billing=(()=>{
 let bill=null,selected,pendingProject,loading=null,failed=false,nextRead,columns=0;
 const visible=()=>active&&mode==='billing'&&!!$('.ep-bill');
 const key=p=>p.sourceId??'';
 const number=n=>n.toLocaleString('en-US');
 const pct=n=>n>0&&n<.01?'&lt;0.01%':Number(n.toFixed(2))+'%';
 const share=n=>bill.totalTokens?n/bill.totalTokens:0;
 // Round for display only. Distribute the last hundredths by largest
 // remainder so the displayed children reconcile with their parent.
 function allocate(rows,points){
  if(!bill.totalTokens)return;
  const fractions=rows.filter(row=>row.tokens>0).map(row=>{
   const amount=share(row.tokens)*bill.usedPercent*100;
   row.points=Math.floor(amount);
   points-=row.points;
   return {row,remainder:amount-row.points};
  }).sort((a,b)=>b.remainder-a.remainder);
  for(const {row} of fractions)if(points>0){row.points++;points--}
 }
 function portion(row){
  if(!bill.totalTokens)return '—';
  if(!row.points&&row.tokens&&bill.usedPercent)return '&lt;0.01%';
  return pct((row.points||0)/100);
 }
 const date=(ms,withDay=true)=>{
  const d=new Date(ms);
  return (withDay?d.getMonth()+1+'/'+d.getDate()+' ':'')+d.toTimeString().slice(0,5);
 };
 const billSize=()=>$('.studio').clientWidth<600?2:3;
 const meter=(n,total)=>'<span class="ep-bill-meter" aria-hidden="true"><i style="width:'+(total?100*n/total:0)+'%"></i></span>';
 const raw=n=>'<span class="ep-bill-tokens">'+number(n)+' <span>Token</span></span>';
 function summary(){
  const {usedPercent:used,startAt,resetsAt,totalTokens,missing}=bill;
  return '<div class="ep-bill-summary">'+
   '<div class="ep-bill-ring" style="--used:'+used+'%" role="img" aria-label="本周已用 '+used+'%"><div><strong>'+pct(used)+'</strong><span>本周已用</span></div></div>'+
   '<div class="ep-bill-stats"><div class="ep-bill-label">Codex 周额度 <span>剩余 '+pct(100-used)+'</span></div>'+
   '<strong class="ep-bill-total">'+number(totalTokens)+' <span>本机 Token</span></strong>'+
   '<span class="ep-bill-period" title="'+date(startAt)+' 至 '+date(resetsAt)+'">'+date(startAt).split(' ')[0]+' – '+date(resetsAt)+' 重置</span></div></div>'+
   '<details class="ep-bill-notes"><summary>统计说明</summary><p>账期为 '+date(startAt)+' 至 '+date(resetsAt)+'，按本地时间显示。周额度由 Codex 提供，Token 统计来自当前账号在本机的同期记录，包含归档对话。子任务合并到所属 Work。</p>'+
   '<p>周额度分摊 = 本周已用百分比 × 该项 Token ÷ 本机总 Token。百分比保留至多两位小数，尾差按小数余数从大到小分配。模型、缓存和其他设备用量会影响实际消耗。项目按已确认的归属或唯一匹配的目录分组，其余列入「未归属」。</p></details>'+
   (missing?'<p class="ep-bill-warning">有 '+missing+' 条对话的本机记录无法读取，未计入 Token 和分摊。</p>':'');
 }
 function projectCard(p,index){
  const current=selected===key(p),activeCount=p.works.filter(w=>w.tokens>0).length;
  return btn('bill-project:'+index,
   '<span class="ep-bill-name">'+icon('project-solid')+cut(p.name)+'</span>'+
   '<span class="ep-bill-value">'+portion(p)+'</span>'+raw(p.tokens)+meter(share(p.tokens)*bill.usedPercent,100)+
   '<span class="ep-bill-caption">'+activeCount+' 条 Work</span>',
   'ep-bill-project','','aria-pressed="'+current+'" title="'+safe(p.name)+' · '+number(p.tokens)+' Token"');
 }
 function workCard(w,p){
  const title=safe(w.title);
  return '<article class="ep-bill-work"><h3 title="'+title+'">'+title+'</h3>'+
   '<div class="ep-bill-metrics"><b class="ep-bill-value">'+portion(w)+'</b>'+raw(w.tokens)+'</div>'+
   meter(w.tokens,p.tokens)+'<span class="ep-bill-caption">'+(p.tokens?'占项目 '+pct(w.tokens/p.tokens*100):'本周无用量')+(w.archived?' · 已归档':'')+'</span></article>';
 }
 function breakdown(){
  const list=bill.projects;
  if(!list.length)return '<div class="empty">本周还没有可统计的 Work</div>';
  if(pendingProject){selected=list.find(p=>p.linkedId===pendingProject)?.sourceId;pendingProject=null}
  const i=Math.max(0,list.findIndex(p=>key(p)===selected)),p=list[i];
  selected=key(p);
  const start=i-i%columns,shown=list.slice(start,start+columns);
  const step=(at,title,back)=>btn('bill-project:'+at,icon('chevron-right'),'icon'+(back?' ep-bill-back':''),title,at<0||at>=list.length?'disabled':'');
  const selector='<label class="ep-bill-picker">'+cut('全部项目 · '+list.length)+icon('chevron-down')+
   '<select aria-label="选择账单项目" data-bill-picker>'+options(list.map(g=>g.name+' · '+number(g.tokens)+' Token'),i)+'</select></label>';
  const activeWorks=p.works.filter(w=>w.tokens>0),idle=p.works.filter(w=>!w.tokens);
  return '<div class="ep-bill-heading"><h2>项目分摊</h2><div class="flex">'+selector+
   (list.length>columns?step(start-columns,'上一组项目',true)+step(start+columns,'下一组项目',false):'')+'</div></div>'+
   '<div class="ep-bill-projects" style="--count:'+shown.length+'">'+shown.map((g,n)=>projectCard(g,start+n)).join('')+'</div>'+
   '<section class="ep-bill-breakdown"><div class="ep-bill-heading"><h2>'+cut(p.name)+'<span>Work · '+activeWorks.length+'</span></h2><small>周额度分摊</small></div>'+
   (activeWorks.length?'<div class="ep-bill-grid">'+activeWorks.map(w=>workCard(w,p)).join('')+'</div>':'<div class="empty">这个项目本周暂无用量</div>')+
   (idle.length?'<details class="ep-bill-inactive"><summary>本周无用量的 Work（'+idle.length+'）</summary><div class="ep-bill-grid">'+idle.map(w=>workCard(w,p)).join('')+'</div></details>':'')+'</section>';
 }
 function paint(){
  if(!visible())return;
  const body=$('.ep-bill'),refresh=$('[data-ep="bill-refresh"]');
  const open=body.querySelector('.ep-bill-notes[open]'),inactive=body.querySelector('.ep-bill-inactive[open]');
  const y=body.scrollTop;
  columns=billSize();
  body.setAttribute('aria-busy',String(!!loading));refresh.disabled=!!loading;
  $('.ep-bill-time').textContent=loading?'读取中…':bill?date(bill.asOf,false)+' 更新':'';
  body.innerHTML=bill?'<div class="ep-bill-inner">'+summary()+breakdown()+'</div>':
    failed?'<div class="empty" role="alert">暂时无法读取本周账单，请检查 Codex 登录状态后重试。<div class="flex">'+btn('bill-refresh','重新读取','outline')+'</div></div>':
    '<div class="empty" role="status">正在读取本周额度和 Work 用量…</div>';
  if(open&&$('.ep-bill-notes'))$('.ep-bill-notes').open=true;
  if(inactive&&$('.ep-bill-inactive'))$('.ep-bill-inactive').open=true;
  body.scrollTop=y;
  rail.querySelectorAll('[data-ep^="project:"]').forEach((el,i)=>el.classList.toggle('active',isSelected(projectIds[i])));
 }
 function isSelected(id){return !!id&&(pendingProject?pendingProject===id:bill?.projects.some(p=>p.linkedId===id&&key(p)===selected))}
 function selectProject(i,focus=true){
  const p=bill?.projects[i];
  if(!p)return;
  selected=key(p);
  $('.ep-bill-inactive')?.removeAttribute('open');
  paint();
  if(focus)$('.ep-bill-project[aria-pressed=true]')?.focus({preventScroll:true});
  else $('.ep-bill').scrollTop=0;
 }
 function stop(){clearTimeout(nextRead);nextRead=null}
 function refresh(){
  if(!visible()||loading)return loading;
  stop();failed=false;
  if(bill?.resetsAt<=Date.now())bill=null;
  loading=Promise.resolve().then(()=>bridge.weeklyUsage()).then(result=>{
   if(!result||!Array.isArray(result.projects)||!Number.isFinite(result.usedPercent)||result.resetsAt<=Date.now())throw Error('invalid week');
   if(bill?.startAt!==result.startAt)selected=undefined;
   bill=result;
   allocate(bill.projects,Math.round(bill.usedPercent*100));
   for(const p of bill.projects)allocate(p.works,p.points||0);
  }).catch(()=>{bill=null;failed=true}).finally(()=>{
   loading=null;paint();
   if(visible()&&bill)nextRead=setTimeout(()=>{if(!document.hidden)refresh()},Math.min(120000,Math.max(500,bill.resetsAt-Date.now()+100)));
  });
  paint();
  return loading;
 }
 function show(){
  if(!visible())return;
  paint();
  if(!bill||Date.now()-bill.asOf>=60000||Date.now()>=bill.resetsAt)refresh();
  else if(!loading){stop();nextRead=setTimeout(refresh,Math.min(60000,bill.resetsAt-Date.now()+100))}
 }
 document.addEventListener('visibilitychange',()=>{if(visible())document.hidden?stop():show()});
 const observer=new ResizeObserver(()=>{if(visible()&&columns!==billSize())paint()});
 observer.observe($('.studio'));
 return {refresh,show,stop,resume(){if(!nextRead&&!loading&&!failed)show()},isSelected,selectProject,selectLinked(id){
  if(id==='personal')return false;
  if(loading&&!bill){pendingProject=id;paint();return true}
  const i=bill?.projects.findIndex(p=>p.linkedId===id)??-1;
  if(i<0)return false;
  selectProject(i,false);return true;
 },view:()=>heading('用量账单','', '<div class="flex"><small class="ep-bill-time"></small>'+ib('bill-refresh','refresh','刷新账单')+'</div>')+
   '<div class="body ep-bill" aria-label="本周用量"></div>'};
})();

function studio(){
 if(mode==='billing')return billing.view();
 if(mode==='global')return globalView();
 if(mode==='board')return boardView();
 const list=planTasks();
 const bar=currentId==='personal'?'':'<div class="split ep-auto"><div class="flex">'+
  btn('auto', '<i></i>', 'ep-switch','自动关联所有项目的 Work','role="switch" aria-checked="'+automatic+'"')+
  '<b>自动关联</b><small>'+(automatic?autoCount+' 条 Work · '+observed.length+' 条协作记录':'仅显示手动计划')+'</small></div>'+
  ib('retry','refresh','刷新工作记录')+'</div>'+
  (loadError||data.projects[project]?.error?'<p class="ep-warning">同步暂不可用，显示最近保存的记录。</p>':'');
 const choices=projects.map((s,i)=>automatic&&data.projects[i]&&hasCollaboration(data.projects[i])?s+' · 有协作':s);
 const picker='<label class="chip flex">'+cut(projects[project])+icon('chevron-down')+'<select aria-label="当前项目" data-ep-project>'+options(choices,project)+'</select></label>';
 const head=heading('协作计划',picker,sendTask());
 const gantt='<section class="panel ep-swim"><div class="split panelhead"><div class="flex"><h2>项目泳道</h2><small class="range"></small></div><div class="flex chartcontrols">'+
 btn('today','今天','outline')+seg([['week','7 天'],['fortnight','14 天'],['fit','全部']],timeSpan===7?'week':timeSpan===14?'fortnight':'fit','时间范围')+
 btn('connect',icon('link')+'建立依赖','outline')+btn('milestone','里程碑','outline')+'</div></div><div class="chartwrap"></div>'+
 '<div class="split chartfoot"><div class="flex">'+dot('#229981')+'已结束'+dot('#4072f5')+'进行中'+dot('#ec9721')+'待确认 <i class="diamond"></i>里程碑</div><span class="guide">圆点为单日记录，计划条可拖动</span></div></section>';
 const empty='<div class="empty"><h3>开始安排项目</h3><p>选择负责人和日期，或关联已有 Work，在甘特图中安排任务和前置依赖。</p><div class=flex>'+sendTask()+btn('agent','添加 Agent','outline')+btn('import','导入项目','outline')+'</div></div>';
 return head+bar+'<div class="scroll fill body">'+(list.length?gantt+milestones(list):empty)+'</div>';
}
function arrow(id,color){
 return '<defs><marker id="'+id+'" markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto"><path d="M0 0 L6 3 L0 6Z" fill="'+color+'"/></marker></defs>';
}
function line(path,color,id,extra=''){
 return '<path d="'+path+'" fill="none" stroke="'+color+'" stroke-linejoin="round" stroke-width="1.55" marker-end="url(#'+id+')" '+extra+'/>';
}
function timeline(){
 const box=$('.chartwrap');if(!box||!box.clientWidth)return;
 const list=planTasks(),all=list.map(t=>({t,a:t.a,s:t.s,spans:t.auto?t.spans:[[t.start,t.end]],title:t.title}));
 // A child lane represents its own activity, never the entire parent duration.
 for(const e of observed){
  if(e.child){
   const child=e.child,spans=intervals({workLog:{spans:child.spans|| (child.start?[[child.start,child.start]]:[])}});
   all.push({t:e.src,a:e.to,title:e.src.title,s:child.last==='completed'?5:child.last==='interrupted'?7:6,spans,sub:true});
  }else if(['等待确认','待验收'].includes(e.kind)&&e.to!==e.src.a){
   all.push({t:e.src,a:e.to,title:(e.src.live.reviewAt?'验收 · ':e.src.live.attention==='waitingOnApproval'?'授权 · ':'确认 · ')+e.src.title,s:0,spans:[[0,0]],sub:true});
  }
 }
 const dates=all.flatMap(r=>r.spans).flat(),last=dates.length?Math.max(...dates):0;
 const first=dates.length?Math.min(...dates):0;
 const hi=timeSpan?(anchor??(last<1-timeSpan?last:Math.max(0,Math.min(last,Math.floor(timeSpan/2))))):Math.max(last,0);
 const lo=timeSpan?hi-timeSpan+1:Math.min(first,hi-6),days=hi-lo+1;
 const groups=new Map();
 for(const item of all){
  if(item.spans.length&&!item.spans.some(([a,b])=>a<=hi&&b>=lo))continue;
  if(!groups.has(item.a))groups.set(item.a,[]);
  groups.get(item.a).push(item);
 }
 const visible=[...groups.values()].flat(),col=box.clientWidth<440?78:box.clientWidth<700?121:161;
 const width=box.clientWidth-col,unit=width/days,h=62;
 const step=Math.max(1,Math.ceil((days>20?46:26)/unit));
 const highlighted=focusMark>=0?ancestors(focusMark).add(focusMark):null;
 $('.range').textContent=date(lo)+' – '+date(hi);
 let ticks='',cols='',rows='',bars='',svg=arrow('next','#a5b3d0');
 for(let n=lo;n<=hi;n++){
  const d=day(n),k=d.getUTCDay(),today=n===0,rest=k===0||k===6;
  const pos=unit*(n-lo+.5);
  if(today||rest||k===1)cols+='<i class="datecol '+(today?'today':rest?'rest':'')+'" style="left:'+unit*(n-lo)+'px;width:'+unit+'px"></i>';
  const min=days>20?22:10;
  if(!today&&((n-lo)%step||pos<min||width-pos<min||(lo<=0&&hi>=0&&Math.abs(n)*unit<min*2)))continue;
  ticks+='<span class="day'+(today?' today':'')+'" style="left:'+Math.max(min,Math.min(width-min,pos))+'px" title="'+iso(n)+'"><small>'+(today?'今':'日一二三四五六'[k])+'</small>'+(days>20?date(n):d.getUTCDate())+'</span>';
 }
 for(const [a,items] of groups){
  rows+=btn('person:'+a,face(a,28)+'<span>'+cut(agents[a].name)+'<small>'+items.length+' 项</small></span>','ep-owner',agents[a].name,
   'data-owner="'+a+'" style="height:'+items.length*h+'px"');
 }
 visible.forEach(({t,a,title,s,spans,sub},j)=>{
  const record=t.auto||sub,action='task:'+t.id;
  const label=title+' · '+agents[a].name+' · '+names[s];
  const segments=spans.map(([start,end])=>{
   if(start>hi||end<lo)return '';
   const x=(Math.max(lo,start)-lo)*unit,span=(Math.min(end,hi)-Math.max(start,lo)+1)*unit;
   const point=record&&start===end;
   const size=point?Math.min(12,Math.max(5,unit*.78)):Math.max(4,span-Math.min(6,unit*.15));
   const l=Math.max(0,Math.min(width-size,x+(span-size)/2));
   return btn(record?action:'plan:'+t.id,t.mark?'<i class="diamond"></i>':'',
    'bar'+(record?' ep-record':'')+(point?' ep-point':'')+(t.mark?' milestone':'')+(s===2?' done':''),
    label+' · '+range({start,end}),(record?'':'data-drag="'+t.id+'" data-unit="'+unit+'" ')+
    'style="left:'+l+'px;width:'+size+'px;--fill:'+dots[s]+'"');
  }).join('');
  const firstSpan=spans.find(([a,b])=>a<=hi&&b>=lo);
  const left=Math.max(0,Math.min(width*.36,firstSpan?(firstSpan[0]-lo)*unit:0));
  const muted=highlighted&&!highlighted.has(t.id)?' muted':'';
  bars+='<div class="track'+muted+(groups.get(a)[0]===visible[j]?' ep-first':'')+'" data-owner="'+a+'">'+
   btn(action,cut(title,'fill')+'<small>'+(!spans.length?'无时间记录':t.mark?'里程碑':names[s])+'</small>','ep-track-title',label,'style="left:'+left+'px"')+segments+'</div>';
  if(record)return;
  for(const id of t.deps){
   const from=tasks[id],r=visible.findIndex(v=>!v.sub&&v.t===from);
   if(r<0||from.end<lo||t.start>hi)continue;
   const sx=(from.end-lo+1)*unit-4,sy=(r+1)*h-15,ey=(j+1)*h-15,ex=(t.start-lo)*unit+1;
   svg+=line('M'+sx+' '+sy+' H'+(sx+ex)/2+' V'+ey+' H'+ex,'#a5b3d0','next',muted?'opacity=".15"':'');
  }
 });
 const page=(id,text)=>btn(id,icon('chevron-right'),'icon',text,'data-end="'+hi+'"');
 const nav=timeSpan?page('earlier','上一段')+page('later','下一段'):'成员';
 const skipped=all.length-visible.length;
 box.innerHTML='<div class="gantt" style="grid-template-columns:'+col+'px minmax(0,1fr);--h:'+h+'px"><div class="labels"><div class="cap flex">'+nav+'</div>'+rows+'</div>'+
  '<div class="schedule">'+cols+'<div class="days">'+ticks+'</div>'+bars+'<svg class="roads" style="top:52px;height:'+h*visible.length+'px">'+svg+'</svg></div></div>'+
  (skipped?btn('fit',visible.length?'另有 '+skipped+' 项在此时段外 · 查看全部':'这段时间暂无记录 · 查看全部','link ep-more'):'');
}
function resizeView(){
 if(mode!=='board'){timeline();return}
 const pager=$('.ep-pager');if(!pager)return;
 boardCamera=pager.offsetWidth?narrowCamera:wideCamera;
 drawBoard(pinnedLane);
}
const resizeStudio=new ResizeObserver(resizeView);
function observeStudio(){
 resizeStudio.disconnect();
 if($('.chartwrap,.ep-canvas')){resizeView();resizeStudio.observe($('.studio'))}
}
function edgeDetail(i){
 const edge=links()[i];
 modal('交接关系','<div class="content edgeinfo"><div class="split">'+who(edge.from)+icon('arrow')+who(edge.to)+'</div>'+
 edge.events.map(v=>'<div class="info"><strong>'+v.kind+'</strong><small>'+(v.at?new Date(v.at).toLocaleString():'来自工作记录')+
 (v.child?' · '+v.child.events+' 次活动':'')+'</small>'+taskButton(v.src)+(v.dst!==v.src?taskButton(v.dst):'')+'</div>').join('')+
 edge.pairs.map(([a,b])=>'<div class="info"><small>前置任务</small>'+taskButton(a)+'<small>接手任务</small>'+taskButton(b)+btn('plan:'+b.id,'编辑依赖与日期','outline')+'</div>').join('')+
 '<small>协作记录来自实际工作。计划依赖单独管理，不会自动触发任务。</small></div>');
}
function taskButton(t){return btn('task:'+t.id,face(t.a,22)+cut(t.title,'fill')+icon('chevron-right'),'row small')}
function memberTasks(i){
 const rows=new Set(planTasks().filter(t=>t.a===i));
 for(const v of observed){
  if(v.from===i)rows.add(v.src);
  if(v.to===i)rows.add(v.dst);
 }
 return [...rows];
}
function person(i){
 const list=memberTasks(i),real=!agents[i].virtual&&!agents[i].deleted&&!agents[i].human;
 const edges=links().map((e,j)=>[e,j]).filter(([e])=>e.from===i||e.to===i);
 const actions=real?btn('connect','建立依赖','outline')+btn('delegate:'+i,'派发任务','primary'):
  agents[i].human?btn('delegate:'+i,'安排给我','primary'):'';
 const relations=edges.map(([e,j])=>btn('edge:'+j,who(e.from)+icon('arrow')+who(e.to),'row')).join('');
 modal('成员协作','<div class="content edgeinfo" data-member="'+i+'"><div class="flex member-profile">'+face(i,48)+
  '<div class="fill"><strong>'+safe(agents[i].name)+'</strong><p class="sub">'+safe(agents[i].role)+'</p></div>'+
  (real?ib('chat:a'+i,'message','发消息'):'')+'</div>'+
  (relations?'<div><h3>协作关系</h3>'+relations+'</div>':'')+
  (list.length?'<div><h3>项目任务</h3>'+list.map(taskButton).join('')+'</div>':'')+
  (!relations&&!list.length?'<p class="sub">该成员在当前项目中暂无任务或交接记录。</p>':'')+'</div>'+
  (actions?'<div class="actions">'+actions+'</div>':''),'member');
}
function returnToMember(){
 const {index,scroll,action}=memberBack;
 person(index);
 pop.querySelector('[data-member]').scrollTop=scroll;
 if(action)pop.querySelector('[data-ep="'+CSS.escape(action)+'"]')?.focus({preventScroll:true});
}
function planSummary(t){
 return '<div class="plan-row"><div class="split"><b class="flex">'+icon('calendar')+range(t)+'</b>'+btn('plan:'+t.id,t.s===2?'查看计划':'调整计划','link')+'</div>'+
 (t.deps.length?'<small>前置任务</small>'+t.deps.map(id=>taskButton(tasks[id])).join(''):'')+
 (after(t.id).length?'<small>后续任务</small>'+after(t.id).map(taskButton).join(''):'')+'</div>';
}
const dateField=(name,title,n)=>label(title,'<input name="'+name+'" type="date" required min="2000-01-01" max="2099-12-31" value="'+iso(n)+'">');
function plan(t,shift=0,extra=-1){
 if(t.s===2){modal('已完成的计划','<div class="content"><h3>'+safe(t.title)+'</h3><p>'+range(t)+'</p><div><small>前置任务</small>'+ (t.deps.map(id=>taskButton(tasks[id])).join('')||'<p>无</p>')+'</div><div><small>后续任务</small>'+(after(t.id).map(taskButton).join('')||'<p>无</p>')+'</div>'+taskButton(t)+'</div>');return}
 const choices=tasks.filter(v=>!v.auto&&v.p===t.p&&v!==t&&!ancestors(v.id).has(t.id));
 form('plan:'+t.id,t.mark?'调整里程碑':'调整计划','<div class="split">'+cut(t.title,'fill')+who(t.a)+'</div><div class="dates">'+
 dateField('start',t.mark?'日期':'开始日期',t.start+shift)+(t.mark?'':dateField('end','结束日期',t.end+shift))+'</div>'+
 '<div><b>前置任务</b><div class="checklist">'+(choices.map(v=>'<label class="tick"><input type="checkbox" name="dep" value="'+v.id+'" '+(t.deps.includes(v.id)||extra===v.id?'checked':'')+'>'+face(v.a,20)+cut(v.title,'fill')+'<small>'+date(v.end)+' 完成</small></label>').join('')||'<small>没有可用的前置任务</small>')+'</div></div><div class="proposal" aria-live="polite"></div>','应用计划');
 previewPlan(t);
}
function previewPlan(t){
 const f=pop.querySelector('form'),d=new FormData(f),deps=d.getAll('dep').map(Number);
 const start=offset(d.get('start')),end=t.mark?start:offset(d.get('end'));
 function error(text){$('.proposal').className='proposal error';$('.proposal').textContent=text;f.querySelector('.primary').disabled=true;return null}
 if(!Number.isFinite(start)||!Number.isFinite(end)||end<start)return error('结束日期不能早于开始日期。');
 if(start<offset('2000-01-01')||end>offset('2099-12-31'))return error('请检查计划年份。');
 const changed=new Map([[t.id,{...t,start,end,deps}]]);
 function schedule(task){
  const v=changed.get(task.id)||task;
  const limit=Math.max(...v.deps.map(d=>(changed.get(d)||tasks[d]).end+1));
  if(v.start>=limit)return;
  if(v.s===2)throw Error('无法顺延已完成的任务。');
  const item={...v,start:limit,end:v.end+limit-v.start};
  if(item.end>offset('2099-12-31'))throw Error('顺延后的年份超出范围。');
  changed.set(task.id,item);
 }
 try{
  const done=new Set();
  function visit(v){
   if(done.has(v.id))return;
   done.add(v.id);
   for(const dep of v.deps)visit(changed.get(dep)||tasks[dep]);
   schedule(v);
  }
  for(const task of tasks.filter(a=>!a.auto&&a.p===t.p))visit(changed.get(task.id)||task);
 }catch(err){return error(err.message)}
 const result=[...changed.values()],first=result[0];
 const dates=tasks.filter(task=>!task.auto).map(task=>changed.get(task.id)||task);
 if(Math.max(...dates.map(v=>v.end))-Math.min(...dates.map(v=>v.start))>732)return error('项目计划跨度不能超过两年。');
 $('.proposal').className='proposal';
 $('.proposal').innerHTML=(first.start>start?'已按前置任务的结束时间顺延。<br>':'')+
 '<b>计划日期　'+range(first)+'</b><br>'+(result.length>1?'将顺延 '+(result.length-1)+' 项后续计划':'其他任务日期不变')+
 result.slice(1).map(v=>'<div class="split">'+cut(v.title,'fill')+'<small>'+range(tasks[v.id])+' → '+range(v)+'</small></div>').join('');
 f.querySelector('.primary').disabled=false;return result;
}
function connect(){
 const list=planTasks().filter(t=>!t.auto);
 const targets=list.filter(t=>t.s!==2&&available(t).length);
 function available(t){return list.filter(v=>v!==t&&!t.deps.includes(v.id)&&!ancestors(v.id).has(t.id))}
 if(!targets.length){modal('建立依赖','<div class="content">请先在这个项目里添加可关联的任务。'+sendTask()+'</div>');return}
 const opts=rows=>rows.map(t=>'<option value="'+t.id+'">'+safe(agents[t.a].name+' · '+t.title)+'</option>').join('');
 form('connect','建立任务依赖',label('接手任务','<select name="dest">'+opts(targets)+'</select>')+label('需要等哪项任务完成','<select name="source"></select>')+'<small>跨成员依赖会显示为协作连线。可能造成循环的任务已排除。</small>','预览计划');
 const dest=pop.querySelector('[name=dest]');
 const refresh=()=>pop.querySelector('[name=source]').innerHTML=opts(available(tasks[+dest.value]));
 dest.onchange=refresh;refresh();
}
let drag=null;
root.addEventListener('pointerdown',e=>{
 const el=e.target.closest('[data-drag]');if(!el||e.button!==0||tasks[el.dataset.drag].s===2)return;
 el.setPointerCapture(e.pointerId);drag={el,x:e.clientX,shift:0};
});
root.addEventListener('pointermove',e=>{
 if(!drag)return;
 const {el,x}=drag;
 drag.shift=Math.round((e.clientX-x)/Number(el.dataset.unit));
 el.style.transform='translateX('+drag.shift*el.dataset.unit+'px)';
 el.classList.toggle('dragging',!!drag.shift);
});
function endDrag(cancel){
 if(!drag)return;
 const {el,shift}=drag;drag=null;
 el.classList.remove('dragging');el.style.transform='';
 if(shift&&!cancel){
  el.dataset.suppress='1';setTimeout(()=>delete el.dataset.suppress,250);
  plan(tasks[el.dataset.drag],shift);
 }
}
root.addEventListener('pointerup',()=>endDrag(false));
root.addEventListener('pointercancel',()=>endDrag(true));
function editTask(t,owner,mark=false){
 const choices=agents.map((b,i)=>!b.virtual&&(!b.deleted||t?.a===i)?'<option value="'+i+'" '+(i===(t?.a??owner)?'selected':'')+'>'+safe(b.name)+'</option>':'').join('');
 if(!choices){modal('添加成员','<div class="content">先添加一位 Agent。'+btn('agent','添加 Agent','primary')+'</div>');return}
 const assigned=new Set(tasks.filter(v=>v!==t&&!v.auto).map(v=>v.work));
 const available=works.filter(w=>w.project===currentId&&!assigned.has(w.key));
 const source=mark?'':label('关联已有 Work（可选）','<select name="work"><option value="">独立计划</option>'+
  (t?.work&&!t.live?'<option selected value="'+safe(t.work)+'">原 Work 暂不可用</option>':'')+
  available.map(w=>'<option value="'+safe(w.key)+'" '+(w.key===t?.work?'selected':'')+'>'+safe(w.title)+'</option>').join('')+'</select>');
 form(t?'edit:'+t.id:mark?'milestone':'new',t?'编辑计划':mark?'添加里程碑':'派发任务',
  '<small>'+safe(projects[project])+'</small>'+source+
  label(mark?'里程碑名称':'任务名称','<input required name="title" maxlength="140" value="'+safe(t?.title)+'">')+
  label('计划负责人','<select required name="a">'+choices+'</select>')+
  (t?'':'<div class="dates">'+dateField('start',mark?'验收日期':'开始日期',mark?7:0)+(mark?'':dateField('end','结束日期',1))+'</div>')+
  label('交付要求','<textarea rows="3" maxlength="2000" name="note">'+safe(t?.note)+'</textarea>')+
  '<small>保存到工作区后，可在任务详情中交给 Agent。关联 Work 时跟随现有负责人和状态，不自动发送消息。</small>','保存计划');
 const f=pop.querySelector('form');
 if(f.elements.work){
  const pick=()=>{
   const w=available.find(v=>v.key===f.elements.work.value),i=agents.findIndex(b=>b.id===w?.owner?.id&&!b.deleted);
   if(w&&!f.elements.title.value.trim())f.elements.title.value=w.title.slice(0,140);
   f.elements.a.disabled=i>=0;
   if(i>=0)f.elements.a.value=String(i);
  };
  f.elements.work.onchange=pick;pick();
 }
}
function reviewWork(w){
 if(!w?.reviewAt)return;
 form('accept','验收工作','<h3>'+safe(w.title)+'</h3><small>'+safe(w.group)+' · '+new Date(w.reviewAt).toLocaleString()+'</small>'+
  (w.text?'<p>'+safe(w.text)+'</p>':'')+btn('inspectReview','查看原工作','link')+
  '<small>只确认这一轮工作已通过验收，不会授权新操作。</small>','确认验收');
 pop.querySelector('form').workToAccept=w;
}
function nextAction(t){
 if(needsHuman(t.live))return '<div class="ep-human-note ep-review">等待 '+safe(human.name)+(t.live.reviewAt?' 验收'+btn('reviewTask:'+t.id,'验收','outline'):' 确认')+'</div>';
 if(t.s===2||t.work&&!t.live)return '';
 const receiver=t.live?workReceiver(t.live):t.receiver;
 const following=after(t.id).filter(v=>v.s!==2);
 return btn('next:'+t.id,receiver?'下一位 · '+safe(memberName(receiver)):following.length?'下一位 · '+safe(following.map(v=>agents[v.a].name).join('、')):'默认验收 · '+safe(human.name),'outline');
}
function detail(t){
 if(t.auto){
  const log=t.live.workLog,spans=log?.spans||[];
  const time=ms=>new Date(ms).toLocaleString('zh-CN',{hour12:false});
  const history=log&&!log.estimated?'<details><summary>执行记录 · '+spans.length+' 轮</summary>'+
   spans.slice().reverse().map(([a,b])=>'<p>'+time(a)+(b>a?' – '+time(b):'')+'</p>').join('')+'</details>':
   '<small>缺少执行时间，仅显示最近更新日期。</small>';
  const related=links().map((edge,i)=>edge.events.some(v=>v.src===t||v.dst===t)?
   btn('edge:'+i,who(edge.from)+icon('arrow')+who(edge.to),'row'):'').join('');
  return modal('Work 记录','<div class="content edgeinfo"><div class="split">'+who(t.a)+
   '<span class="status">'+dot(dots[t.s])+names[t.s]+'</span></div><h2>'+safe(t.title)+'</h2>'+
   '<div class="info"><b>自动关联 · '+range(t)+'</b>'+history+'</div>'+
   (related?'<div><h3>相关协作</h3>'+related+'</div>':'')+
   '<small>记录随 Work 同步。加入计划可设置负责人和依赖，不会发送消息。</small>'+
   nextAction(t)+'<div class="actions">'+(t.live.external?btn('inspect:'+t.id,'打开实时工作','primary'):btn('schedule:'+t.id,'加入计划','outline')+btn('inspect:'+t.id,'打开与交接','primary'))+'</div></div>','drawer');
 }
 const blocked=t.deps.filter(id=>tasks[id].s!==2);
 const stateOptions=[4,1,3,2].map(s=>'<option value="'+s+'" '+(s===t.state?'selected':'')+((s===1||s===2)&&blocked.length?'disabled':'')+'>'+names[s]+'</option>').join('');
 const work=t.live?'<div class="info"><b>关联 Work</b><p>'+safe(t.live.title)+'</p><p class="sub">'+safe(t.live.reason||t.live.progress||t.live.text)+'</p>'+btn('inspect:'+t.id,'打开与交接','link')+'</div>':
  '<div class="split">'+label('计划状态','<select name="state">'+stateOptions+'</select>')+
  (agents[t.a].human?'<small>由你处理</small>':btn('draft:'+t.id,'交给 Agent','outline','',''+(blocked.length||agents[t.a].deleted?'disabled':'')))+'</div>';
 modal('任务详情','<form class="content" data-form="status:'+t.id+'"><div class="split">'+who(t.a)+'<span class="status">'+dot(dots[t.s])+names[t.s]+'</span></div>'+
 '<h2>'+safe(t.title)+'</h2><p>'+safe(t.note)+'</p>'+planSummary(t)+
 (blocked.length?'<p class="sub">还有 '+blocked.length+' 项前置任务未完成。</p>':'')+
 (t.work&&!t.live?'<p role="alert">原 Work 暂不可用，已保留计划。</p>':'')+work+nextAction(t)+
 '<div role="alert"></div><div class="actions">'+btn('remove:'+t.id,'移除计划','outline')+btn('edit:'+t.id,'编辑','outline')+(t.live?'':'<button class="primary">保存状态</button>')+'</div></form>','drawer');
}
function dispatch(t){
 if(agents[t.a].human||agents[t.a].virtual)return;
 const text=[t.title,t.note,'计划日期：'+iso(t.start)+' 至 '+iso(t.end),'项目：'+projects[project]].filter(Boolean).join('\n');
 pop.close();bridge.message(agents[t.a].id,text,currentId);
}
function action(e){
 const b=e.target.closest('[data-ep]');if(!b||editing)return;
 e.preventDefault();
 const [cmd,id]=b.dataset.ep.split(':'),i=Number(id),t=tasks[i];
 switch(cmd){
  case 'close':if(memberBack)returnToMember();else pop.close();break;
  case 'retry':bridge.refreshRecords();break;
  case 'auto':commit([],!automatic);break;
  case 'schedule':{
   editTask(null,agents[t.a].virtual?undefined:t.a);
   const select=pop.querySelector('[name=work]');
   if(select){select.value=t.work;select.onchange()}
   break;
  }
  case 'agent':pop.close();bridge.profile();break;
  case 'account':pop.close();bridge.account();break;
  case 'review':reviewWork(flows[i].w);break;
  case 'reviewTask':reviewWork(t.live);break;
  case 'inspectReview':{
   const w=pop.querySelector('form').workToAccept;
   pop.close();if(w.external)bridge.live(w.id);else bridge.inspect(w.key);
   break;
  }
  case 'import':bridge.importProjects();break;
  case 'bill-refresh':billing.refresh();break;
  case 'bill-project':billing.selectProject(i);break;
  case 'project':
   if(mode!=='billing'||!billing.selectLinked(projectIds[i]))changeProject(i);
   break;
  case 'global':case 'gantt':case 'board':case 'billing':
   mode=cmd;render(true);
   $('[aria-label="工作区视图"] [aria-pressed=true]').focus({preventScroll:true});break;
  case 'board-in':case 'board-out':case 'board-reset':case 'board-prev':case 'board-next':zoomBoard(cmd);break;
  case 'board-more':boardLimits[id]+=30;paintColumns();break;
  case 'flow':{
   const r=flows[i];
   if(r.w?.external)bridge.live(r.w.id);
   else if(r.w)bridge.inspect(r.w.key);
   else {changeProject(projectIds.indexOf(r.id));detail(tasks.find(v=>v.uid===r.t.id))}
   break;
  }
  case 'receiver':{const r=flows[i];receiverForm(r.id,r.w,r.t);break}
  case 'next':receiverForm(currentId,t.live,t);break;
  case 'highlight':focusMark=focusMark===i?-1:i;if(focusMark>=0)timeSpan=0;render();break;
  case 'edge':edgeDetail(i);break;
  case 'person':person(i);break;
  case 'connect':connect();break;
  case 'new':case 'delegate':editTask(null,i);break;
  case 'edit':editTask(t,t.a,t.mark);break;
  case 'milestone':editTask(null,0,true);break;
  case 'plan':if(!b.dataset.suppress)plan(t);break;
  case 'task':detail(t);break;
  case 'remove':
   if(after(i).length)modal('暂时不能移除','<div class="content">请先解除后续任务的依赖。'+after(i).map(taskButton).join('')+'</div>');
   else form('remove:'+i,'移除计划','<p>移除「'+safe(t.title)+'」的排期。保留原 Work 和对话。</p>','确认移除','task:'+i);
   break;
  case 'draft':dispatch(t);break;
  case 'chat':pop.close();bridge.message(agents[Number(id.slice(1))].id);break;
  case 'inspect':pop.close();if(t.live?.external)bridge.live(t.live.id);else bridge.inspect(t.work);break;
  case 'week':case 'fortnight':case 'fit':timeSpan={week:7,fortnight:14,fit:0}[cmd];anchor=null;render();break;
  case 'today':timeSpan=timeSpan||14;anchor=Math.floor(timeSpan/2);render();break;
  case 'earlier':case 'later':anchor=Number(b.dataset.end)+(cmd==='earlier'?-1:1)*timeSpan;timeline();break;
 }
}
rail.addEventListener('click',action);
root.addEventListener('click',action);
pop.addEventListener('cancel',e=>{
 if(editing||memberBack)e.preventDefault();
 if(!editing&&memberBack)returnToMember();
});
pop.addEventListener('close',()=>{
 if(waitingSync&&!editing&&active&&!pop.open){waitingSync=false;load()}
});
pop.addEventListener('input',e=>{
 e.target.setCustomValidity('');
 if(e.target.form?.dataset.form?.startsWith('plan:'))previewPlan(tasks[Number(e.target.form.dataset.form.split(':')[1])]);
});
root.addEventListener('change',e=>{
 if(e.target.hasAttribute('data-ep-project'))changeProject(+e.target.value);
 if(e.target.hasAttribute('data-bill-picker'))billing.selectProject(+e.target.value);
});
pop.addEventListener('submit',e=>{
 e.preventDefault();if(editing)return;
 const f=e.target,d=Object.fromEntries(new FormData(f)),[cmd,id]=f.dataset.form.split(':'),t=tasks[Number(id)];
 if(cmd==='accept')return commit([],undefined,{review:f.workToAccept});
 if(cmd==='receiver')return commit([],undefined,{action:'receiver',project:f.dataset.project,key:f.dataset.key,task:f.dataset.task,live:f.dataset.live,receiver:d.receiver});
 if(cmd==='connect'){plan(tasks[+d.dest],0,+d.source);return}
 if(cmd==='plan'){
  const changes=previewPlan(t);if(!changes)return;
  const rows=tasks.slice();
  for(const v of changes)rows[v.id]=v;
  return commit(rows);
 }
 if(cmd==='remove')return commit(tasks.filter(v=>v!==t));
 if(cmd==='status'){
  if(!t.live&&[1,2,3,4].includes(+d.state))return commit(tasks.map(v=>v===t?{...v,state:+d.state}:v));
  return;
 }
 if(d.end&&d.end<d.start){f.elements.end.setCustomValidity('结束日期不能早于开始日期');f.elements.end.reportValidity();return}
 const v={...t,uid:t?.uid||crypto.randomUUID(),title:d.title.trim(),a:+f.elements.a.value,note:d.note.trim(),work:d.work||'',mark:t?.mark??(cmd==='milestone'),deps:t?.deps||[],state:t?.state??4,
  start:t?t.start:offset(d.start),end:t?t.end:offset(d.end||d.start)};
 return commit(t?tasks.map(item=>item===t?v:item):[...tasks,v]);
});
return {init,sync,refreshUsage:billing.refresh,openBoard(){mode='board'},myWork(){if(active)person(agents.indexOf(human))}};
})();
