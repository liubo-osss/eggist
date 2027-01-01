// A Work has one Codex identity. The Bot tree, projects, Home and inbox are projections.
window.AgentDesk = (() => {
  'use strict';
  const $=s=>document.querySelector(s);
  const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const icon=id=>'<svg aria-hidden="true"><use href="#i-'+id+'"/></svg>';
  const avatars={
    birds:[],
    resolve(id){
      if(id==='momo')id='02-cardinal';
      return this.birds.find(b=>b.id===id)||this.birds.find(b=>b.id==='03-blue-jay');
    },
    color(id,value){
      return typeof value==='string'&&/^#[0-9a-f]{6}$/i.test(value)?value:this.resolve(id).color;
    }
  };
  const bird=b=>'<img class="ad-bird" src="'+esc(avatars.resolve(b.avatar).src)+'" alt="" style="background-color:'+
    avatars.color(b.avatar,b.avatarColor)+'">';
  const btn=(action,id,label,cls='',title='',attrs='')=>'<button type="button" data-desk="'+action+'" data-key="'+esc(id)+'" class="'+cls+'" '+
    (title?'title="'+esc(title)+'" aria-label="'+esc(title)+'" ':'')+attrs+'>'+label+'</button>';
  const tool=(a,k,i,t)=>btn(a,k,icon(i),'ad-icon',t);
  const row=(a,k,i,t)=>btn(a,k,icon(i)+esc(t),'ad-option');
  const empty=t=>'<p class="ad-empty">'+esc(t)+'</p>';
  const statuses={needs:'等你确认',running:'进行中',waiting:'等待中',done:'已完成',idle:'最近对话'};
  const base=location.protocol==='file:'?'http://localhost:41783':'';
  const prefKey='eggist.agent-desk.v1';
  let prefs={};
  try{prefs=JSON.parse(localStorage.getItem(prefKey))||{};}catch{}
  function persist(){try{localStorage.setItem(prefKey,JSON.stringify(prefs));}catch{}}
  const isOpen=(key,fallback)=>prefs['fold:'+key]??fallback;
  let data={projects:[],bots:[],marks:{},homes:{}}, all=[],items=[],error='',messages=false,unreadOnly=false;
  let dialog,tiny=false,serial=0,initialized=false,filter='',busy=false,directory=false;
  let planning=false,previousView='home';
  function changeTab(key){
    if(key==='plan'&&(!window.AgentPlan||!getComputedStyle(document.documentElement).getPropertyValue('--eggist-planner'))){
      toast('工作区资源尚未就绪，请更新完整客户端后重试','i-message');return;
    }
    const leaving=planning;
    planning=key==='plan';
    messages=key==='1';
    if(planning&&!leaving){
      previousView=Store.state.view;
      Store.state.sidebarOpen=false;
      setView('home');
    }else if(!planning&&leaving&&Store.state.view==='home'&&previousView!=='home'){
      setView(previousView);
    }
    paint();
  }
  function syncPlan(){
    if(planning&&Store.state.view!=='home')planning=false;
    $('#sidebar').classList.toggle('ad-planning',planning);
    $('#view-home').classList.toggle('ad-planning',planning);
    if(data.revision&&!prefs.reviewSince){prefs.reviewSince=Date.now();persist()}
    const extra=[...visiting,...waiting];
    // Acceptance belongs to the workspace. Reading a message never accepts it.
    const reviews=new Map();
    if(planning&&data.revision){
      const running=new Set(extra.map(w=>w.id));
      for(const w of completedRows()){
        if(w.at<prefs.reviewSince||running.has(w.id)||prefs['accepted:'+w.id]>=w.at)continue;
        const mark=data.marks[w.key]||{};
        if(mark.state==='done'&&mark.stamp===w.stamp)continue;
        const receiver=mark.receiver||data.liveReceivers?.[w.id];
        if(receiver&&receiver!=='human:me')continue;
        const plan=data.plans?.find(p=>p.project===w.project);
        const task=plan?.tasks.find(t=>t.work===w.key);
        if(!receiver&&task&&plan.tasks.some(t=>t.deps.includes(task.id)&&t.state!==2))continue;
        const review={...w,state:'needs',reviewAt:w.at,attention:'acceptance'};
        if(w.external)extra.push(review);
        else reviews.set(w.key,review);
      }
    }
    window.AgentPlan?.sync(planning,tiny,data,all,error||activityWarning,extra,reviews);
  }
  let activity=null,activityRequest=null,activityWarning='',legacyService=false;
  let visiting=[],waiting=[],awayClicks=0,autoFolded=false,showHistory=false;
  let selectedKey='',readingDone=false;
  const settling=new Map();
  const scrollPositions=[0,0];
  const bot=id=>data.bots.find(b=>b.id===id);
  const project=id=>data.projects.find(p=>p.id===id);
  const work=id=>all.find(t=>t.key===id);
  const by=b=>b?'<span class="ad-by">'+bird(b)+'by '+esc(b.name)+'</span>':'';
  const age=at=>{
    if(!at)return '';
    const date=new Date(at<1e11?at*1000:at);
    const mins=Math.floor((Date.now()-date)/60000);
    return mins<1?'刚刚':mins<60?mins+' 分钟':mins<1440?Math.floor(mins/60)+' 小时':date.toLocaleDateString('zh-CN',{month:'numeric',day:'numeric'});
  };
  const status=w=>'<i class="ad-signal '+w.state+'" role="img" aria-label="'+statuses[w.state]+'"></i>';
  const readStamp=w=>w.attentionAt?w.attention+':'+w.attentionAt:w.stamp+w.state;
  const pendingWorks=()=>[...waiting,...all.filter(w=>w.state==='needs')].sort((a,b)=>
    (b.attentionAt||0)-(a.attentionAt||0)||b.updatedAt-a.updatedAt);
  // An open receipt is not an answer. A reply belongs only to the current
  // question or the continuing turn which received it.
  function replied(w){
    if(!Number.isFinite(w.repliedAt)||w.repliedAt<=0)return false;
    if(w.state==='needs')return w.attention==='waitingOnUserInput'&&w.repliedAt>=w.attentionAt;
    const start=w.startedAt<1e11?w.startedAt*1000:w.startedAt;
    return w.state==='running'&&(!start||w.repliedAt>=start);
  }
  function unread(w){
    if(replied(w))return false;
    if(w.state==='done'||(w.state==='idle'&&w.result)){
      const receipt=activity?.unreadById?.[w.id];
      if(typeof receipt==='boolean')return receipt;
    }
    return prefs['read:'+w.key]!==readStamp(w);
  }
  const needsLimit=5;
  function needsQueue(){
    const pending=pendingWorks();
    const fresh=pending.filter(unread);
    const requests=pending.filter(w=>w.attentionAt),others=pending.filter(w=>!w.attentionAt);
    const unseen=others.filter(unread),seen=others.filter(w=>!unread(w));
    const recent=(prefs.recentNeeds||[]).map(key=>seen.find(w=>w.key===key)).filter(Boolean);
    const rest=seen.filter(w=>!recent.includes(w));
    const space=Math.max(0,needsLimit-requests.length-unseen.length);
    // Keep the most recent clicks in the available slots, with the last click at the bottom.
    const visible=space?recent.slice(-space):[];
    // The board and the full list start with the exact order shown in Messages.
    const first=[...rest.slice(0,space-visible.length),...visible];
    const ordered=[...requests,...unseen,...first,...seen.filter(w=>!first.includes(w))];
    return {rows:ordered.slice(0,needsLimit),count:fresh.length,total:pending.length,all:ordered};
  }
  // Delay only a confirmed transition back to running. A new prompt or a
  // terminal event cancels the transition, even during the grace period.
  function settleRequests(next){
    const running=new Map(next.active.map(t=>[t.id,t]));
    for(const [id,entry] of settling){
      if(!running.has(id)||running.get(id).resumedAfterInput||next.needs?.some(t=>t.id===id)){
        clearTimeout(entry.timer);
        settling.delete(id);
      }
    }
    for(const request of activity?.needs||[]){
      const current=running.get(request.id);
      if(!current||current.resumedAfterInput||settling.has(request.id)||next.needs?.some(t=>t.id===request.id))continue;
      const elapsed=current.repliedAt>=request.at?Math.max(0,Date.now()-current.repliedAt):0;
      if(elapsed>=1500)continue;
      const timer=setTimeout(()=>{
        settling.delete(request.id);
        ingest(data);
      },1500-elapsed);
      settling.set(request.id,{request,timer});
    }
  }
  function ingest(snapshot){
    const previous=new Set(pendingWorks().filter(w=>w.attentionAt).map(w=>w.id+readStamp(w)));
    data=snapshot;
    const unique=new Map();
    const active=new Map(activity?.active.map(t=>[t.id,t]));
    const requests=new Map((activity?.needs||[]).map(t=>[t.id,t]));
    for(const [id,entry] of settling)requests.set(id,{...entry.request,repliedAt:active.get(id)?.repliedAt});
    for(const id of requests.keys())active.delete(id);
    const pending=t=>({live:true,state:'needs',attention:t.attention,attentionAt:t.at,repliedAt:t.repliedAt,questions:t.questions,
      updatedAt:Math.floor(t.at/1000),failed:false,result:false,text:'',reason:'',progress:''});
    const ended=new Map(activity?.ended.map(t=>[t.id,t.at]));
    const finished=new Map((activity?.completed||[]).map(t=>[t.id,t]));
    const uncertain=new Set(activity?.uncertain.map(t=>t.id));
    for(const p of data.projects){
      p.rows=[];
      for(const t of p.works){
        const mark=data.marks[t.key]||{};
        const state=mark.stamp===t.stamp && mark.state!=='auto'?mark.state:t.state;
        // Dictation in Codex produces the same user message as typing. It can
        // select an owner locally, never post a follow-up or grant permissions.
        const voice=p.connected && t.requestId && mark.requestId!==t.requestId &&
          data.bots.find(b=>b.name.replace(/\s/g,'').toLowerCase()===t.requestedBot);
        const w={...t,project:p.id,group:p.name,state,owner:voice||bot(mark.bot),reason:mark.stamp===t.stamp?mark.reason:''};
        if(p.connected){
          const current=active.get(t.id);
          const updated=t.updatedAt<1e11?t.updatedAt*1000:t.updatedAt;
          const newer=current?.startedAt>updated+1000;
          const request=requests.get(t.id);
          if(request){
            requests.delete(t.id);
            active.delete(t.id);
            Object.assign(w,pending(request),{title:request.title||t.title});
          }else if(current){
            active.delete(t.id);
            const resumed=t.attention==='waitingOnUserInput'&&current.resumedAfterInput;
            if(newer||state==='running'||(state==='idle'&&!t.attention)||(t.attention&&current.repliedAt)||resumed){
              Object.assign(w,{live:true,state:'running',startedAt:current.startedAt||t.startedAt,repliedAt:current.repliedAt,
                updatedAt:Math.floor(current.updatedAt/1000),failed:false,result:false,text:'',reason:'',
                progress:newer?'':t.progress,title:current.title||t.title});
            }
          }else if(finished.get(t.id)?.at>updated+1000&&!mark.state){
            Object.assign(w,{state:'idle',failed:false,text:'',reason:'',result:false});
          }else if(state==='running'&&(ended.get(t.id)>=updated-1000||uncertain.has(t.id))){
            w.state='idle';
          }
        }
        if(!unique.has(t.key)||p.connected)unique.set(t.key,w);
        p.rows.push(w);
      }
      p.rows.sort((a,b)=>Number(b.key===data.homes[p.id])-Number(a.key===data.homes[p.id]));
    }
    all=[...unique.values()].sort((a,b)=>b.updatedAt-a.updatedAt);
    visiting=[...active.values()].map(t=>({...t,key:t.id,live:true,external:true,state:'running',updatedAt:Math.floor(t.updatedAt/1000)}));
    waiting=[...requests.values()].map(t=>({...t,...pending(t),key:t.id,external:true}));
    items=[...waiting,...all.filter(w=>w.state!=='idle'||w.result)];
    const needs=pendingWorks();
    const arrived=needs.some(w=>w.attentionAt&&unread(w)&&!previous.has(w.id+readStamp(w)));
    const reopen=(autoFolded&&needs.some(unread))||(arrived&&!isOpen('lane:needs',true));
    if(arrived&&reopen){prefs['fold:lane:needs']=true;persist();}
    if(!needs.length||needs.some(unread)){awayClicks=0;autoFolded=false;}
    paint();
    if(reopen)slide($('#desk-focus .ad-lane.needs .ad-fold-body'),true);
    if(arrived&&!directory&&!messages)$('#desk-projects').scrollTo({top:0,behavior:reducedMotion()?'instant':'smooth'});
  }
  async function weeklyUsage(){
    // Use the bundled worker even when a previous proxy is still running.
    if(window.eggistDesk?.weeklyUsage)return window.eggistDesk.weeklyUsage();
    const response=await fetch(base+'/work-projects/usage',{cache:'no-store',signal:AbortSignal.timeout(60000)});
    if(!response.ok)throw Error('暂时无法读取 Codex 周额度');
    return response.json();
  }
  function refreshRecords(){
    return Promise.all([refresh(),refreshActivity(),window.AgentPlan?.refreshUsage?.()]);
  }
  function refreshActivity(){
    if(readingDone||(document.hidden&&!window.eggistDesk))return;
    // A manual refresh can overlap the activity poll. Wait for that same snapshot.
    return activityRequest??=loadActivity().finally(()=>{activityRequest=null;});
  }
  async function loadActivity(){
    let next=null,warning='';
    try{
      if(!legacyService){
        const response=await fetch(base+'/work-projects/activity',{signal:AbortSignal.timeout(30000),cache:'no-store'});
        if(response.status===404)legacyService=true;
        else if(!response.ok)throw Error();
        else {
          next=await response.json();
          // The running service can predate superseded prompts. Use the packaged
          // activity worker while existing Bot tasks stay on that service.
          if(window.eggistDesk?.activity&&((next.activityVersion??1)<4||!Array.isArray(next.needs)||
             !Array.isArray(next.completed)||!next.unreadById||!next.receiptTokens))legacyService=true;
        }
      }
      if(legacyService)next=await window.eggistDesk.activity();
      if(!Array.isArray(next?.active)||!Array.isArray(next.ended)||!Array.isArray(next.uncertain))throw Error();
    }catch{
      next=activity;
      warning=legacyService&&!window.eggistDesk?.activity?'请重启 Eggist 加载运行检测':'Codex 状态暂不可用';
    }
    const signature=value=>JSON.stringify(value,(key,v)=>key==='updatedAt'?undefined:v);
    if(readingDone||(warning===activityWarning&&signature(activity)===signature(next)))return;
    const positions=completionPositions();
    if(next)settleRequests(next);
    activity=next;
    activityWarning=warning;
    window.updateQuotaSample?.(activity?.quota);
    ingest(data);
    animateCompletions(positions);
  }
  // A live desktop service may predate the new asset routes. Its old Pico
  // endpoint serves a multiview SVG until the next service start.
  async function legacyBirds(){
    const response=await fetch(base+'/assets/pico.svg',{cache:'no-store'});
    const doc=new DOMParser().parseFromString(await response.text(),'image/svg+xml');
    return Array.from(doc.querySelectorAll('view[data-name]'),view=>({
      id:view.id,name:view.getAttribute('data-name'),color:view.getAttribute('data-color'),
      src:'./assets/pico.svg#'+view.id
    }));
  }
  async function api(body){
    const payload=body?.action==='bot'&&!data.birdAvatars
      ?{...body,avatar:body.avatar==='02-cardinal'?'momo':'pico'}:body;
    const res=await fetch(base+'/work-projects/desk'+(!body&&data.revision?'?revision='+encodeURIComponent(data.revision):''),
      {method:body?'POST':'GET',headers:body?{'Content-Type':'application/json'}:{},body:body?JSON.stringify({revision:data.revision,...payload}):undefined,
        signal:AbortSignal.timeout(body?90000:15000),cache:'no-store'});
    const result=await res.json();
    if(!res.ok)throw Error(result.message||'工作区读取失败');
    if(result.bots){
      const catalog=result.birdAvatars||(!avatars.birds.length?await legacyBirds():avatars.birds);
      if(!catalog.some(b=>b.id==='03-blue-jay')||catalog.some(b=>!/^\d{2}-[a-z0-9-]+$/.test(b.id)||
        !/^#[0-9a-f]{6}$/i.test(b.color)||![`./assets/birds/${b.id}.svg`,`./assets/pico.svg#${b.id}`].includes(b.src)))
        throw Error('头像资源未就绪');
      avatars.birds=catalog;
      if(body?.action==='bot'){
        const saved=result.bots.find(b=>body.bot?b.id===body.bot:b.name===body.name);
        if(saved){
          const key='avatar:'+saved.id;
          if(result.birdAvatars)delete prefs[key];
          else prefs[key]={avatar:body.avatar,avatarColor:body.avatarColor};
          persist();
        }
      }
      for(const b of result.bots){
        const local=prefs['avatar:'+b.id];
        if(local&&(b.avatar==='pico'||b.avatar==='momo')){
          b.avatar=avatars.resolve(local.avatar).id;
          b.avatarColor=avatars.color(b.avatar,local.avatarColor);
        }
      }
    }
    return result;
  }
  async function refresh(){
    const n=++serial;
    try{
      const result=await api();
      if(n!==serial)return;
      const recovered=!!error;
      error='';
      if(!result.unchanged)ingest(result);else if(recovered)paint();
    }catch(e){if(n===serial){error='暂时无法读取工作区，请检查本机服务';paint();}}
  }
  async function save(body){
    const result=await api(body);
    ++serial;
    error='';
    dialog.close();
    ingest(result);
  }
  function controls(){
    const count=items.filter(unread).length;
    $('#desk-tools').innerHTML=(data.account?btn('account','',myAvatar(data.account),'ad-self','我的账号 · '+(data.account.name||data.account.computerName)):'')+'<div class="ad-tabs">'+
      btn('tab','0','消息'+(count?'<i aria-label="'+count+' 条未读"></i>':''),'','','aria-pressed="'+!planning+'"')+
      btn('tab','plan','工作区','','','aria-pressed="'+planning+'"')+
      '</div>'+btn('tab','1',icon('bell'),'ad-icon',messages?'返回消息':'收件箱','aria-pressed="'+messages+'"')+
      tool('search','','search','搜索 Bot、项目与对话')+tool('tiny','',tiny?'arrows-diagonal':'arrows-diagonal-minimize-2',tiny?'展开窗口':'切换到 Tiny');
    $('#sidebar').classList.toggle('ad-inbox',messages);
    $('#desk-messages').hidden=!messages;
    syncPlan();
  }
  function workRow(w,side=false,botId=''){
    const main=!side&&data.homes[w.project]===w.key;
    const label=main?'主对话 · '+w.title:w.title;
    const attention=!side&&w.state==='needs';
    const note=w.reason||(w.failed?'执行失败，请检查对话':w.text||'在 Codex 中确认下一步');
    const assigned=!side&&w.owner;
    return '<div class="ad-work'+(attention?' ad-attention':'')+'" data-work="'+esc(w.key)+'">'+
      btn(botId?'botwork':'open',w.key,status(w)+'<span class="ad-title">'+esc(label)+'</span>','ad-thread',label+' · '+statuses[w.state]+(w.reason?' · '+w.reason:''),botId?'data-bot="'+esc(botId)+'"':'')+
      (assigned?btn('manage',w.key,by(w.owner),'ad-owner','交接或更改状态'):btn('manage',w.key,'<small>'+esc(attention?'等你确认':w.state==='waiting'?'等待中':age(w.updatedAt))+'</small>','ad-owner','管理工作'))+
      (attention?'<div class="ad-detail"><p>'+esc(note)+'</p>'+btn('open',w.key,'打开对话','ad-primary')+btn('manage',w.key,'交接','ad-link')+'</div>':'')+
      '</div>';
  }
  function botGroup(b,i){
    const list=all.filter(w=>w.owner===b), open=isOpen(b.id,i===0);
    const count=list.filter(w=>w.state==='needs').length;
    const main=work(b.home),notice=window.BotRoom?.badge(b.id);
    const chats=window.BotRoom?.sideChats(b.id)||[];
    const hasWorks=main||list.length||chats.length;
    const extra=chats.map(c=>btn('botchat',c.projectId,status(c)+'<span class="ad-title">'+esc(c.name)+'</span><small>'+age(c.at)+'</small>',
      'ad-thread',c.name,'data-bot="'+esc(b.id)+'"'+(c.selected?' aria-current="page"':''))).join('');
    const chat=main?btn('botwork',main.key,status(main)+'关联的原对话<small>'+age(main.updatedAt)+'</small>','ad-thread','','data-bot="'+esc(b.id)+'"'):'';
    return '<div class="ad-group" id="group-'+esc(b.id)+'"><div class="ad-head">'+
      btn(window.BotRoom?'bot':'profile',b.id,bird(b)+'<span class="ad-bot-identity"><strong>'+esc(b.name)+'</strong>'+(window.BotRoom?'<span>主对话'+(window.BotTeam?.primary()===b.id?' · 主智能体':'')+'</span>':'')+'</span>','ad-toggle ad-bot-open',(window.BotRoom?'打开主对话 · ':'设置 ')+b.name)+
      (hasWorks?btn('fold',b.id,icon('chevron-right'),'ad-toggle ad-bot-fold','展开或收起 '+b.name+' 的工作','aria-expanded="'+open+'"'):'')+
      (!count&&notice?.patrol?btn('patrol',b.id,esc(notice.text),'ad-patrol-alert','查看 '+b.name+' 的巡场提醒 · '+notice.text):
        '<small class="'+(count||notice?.state==='needs'?'ad-orange':'')+'">'+(count?count+' 项等你确认':notice?.text||(list.some(w=>w.state==='running')?'工作中':''))+'</small>')+
      tool('profile',b.id,'more','设置 '+b.name)+tool('botnew',b.id,'plus','与 '+b.name+' 新建对话')+'</div>'+
      (window.EggistA2A?.sidebar(b.id)||'')+
      (hasWorks&&open?'<div class="ad-indent ad-fold-body">'+extra+chat+
        list.filter(w=>w!==main).map(w=>workRow(w,true,b.id)).join('')+'</div>':'')+'</div>';
  }
  function group(p,i){
    const open=isOpen(p.id,i<2);
    const boards=Store.state.projects.filter(b=>b.board.cards.some(c=>c.type==='work-project'&&c.workProjectId===p.id));
    const limit=prefs['more:'+p.id]?Infinity:12;
    return '<div class="ad-group" id="group-'+esc(p.id)+'"><div class="ad-head">'+
      btn('fold',p.id,icon('folder')+'<strong>'+esc(p.name)+'</strong>'+icon('chevron-right'),'ad-toggle','','aria-expanded="'+open+'"')+
      tool('project',p.id,'more','管理 '+p.name)+tool('add',p.id,'plus','添加到 '+p.name)+'</div>'+
      (open?'<div class="ad-fold-body">'+(p.error?'<p class="ad-warning">'+esc(p.error)+'</p>':'')+
        boards.map(b=>row('board',b.id,'grid',b.name)).join('')+
        p.rows.slice(0,limit).map(w=>workRow(w)).join('')+
        (p.rows.length>limit?btn('more',p.id,'显示其余 '+(p.rows.length-limit)+' 条对话','ad-link'):'')+
        (!p.rows.length&&!boards.length?row('add',p.id,'plus','添加内容'):'')+'</div>':'')+'</div>';
  }
  function message(w){
    return btn(w.external?'live':'open',w.key,status(w)+'<span><strong>'+esc(w.title)+'</strong><small>'+esc(w.group)+' · '+
      esc(w.owner?.name||'我')+' · '+(w.state==='idle'?'有新回复':statuses[w.state])+'</small><span>'+esc(w.reason||w.text||'查看工作进展')+'</span></span><small>'+age(w.updatedAt)+'</small>',
      'ad-msg'+(unread(w)?' unread':''),'',(w.external?'data-live':'data-work')+'="'+esc(w.key)+'"');
  }
  function duration(start){
    const seconds=Math.floor((Date.now()-start)/1000);
    const pad=n=>String(n).padStart(2,'0');
    return (seconds>=3600?Math.floor(seconds/3600)+':':'')+pad(Math.floor(seconds/60)%60)+':'+pad(seconds%60);
  }
  function requestLabel(w){
    if(w.attention==='waitingOnApproval')return '等待授权';
    if(w.attention!=='waitingOnUserInput')return '';
    const {remaining,total}=w.questions||{};
    if(Number.isInteger(remaining)&&Number.isInteger(total)&&remaining>0&&remaining<total)
      return '待回复 '+remaining+'/'+total;
    return '等待回复';
  }
  function activityRow(w,layout){
    const card=layout==='board';
    const p=project(w.project),stale=w.uncertain||(!w.live&&(error||!p?.connected||p.error));
    const running=w.state==='running';
    const done=w.state==='done';
    const answered=replied(w);
    const read=done?completionRead(w):answered||(w.state==='needs'&&!unread(w));
    const reviewed=w.state==='needs'&&w.failed&&read;
    const acknowledged=answered||reviewed;
    const start=w.startedAt<1e11?w.startedAt*1000:w.startedAt;
    const clock=running&&!stale&&Number.isFinite(start)&&start>0&&start<=Date.now();
    const request=requestLabel(w);
    const action=w.state==='waiting'||w.state==='idle'?'等待执行':reviewed?'已查阅':answered?'已回复':w.failed?'执行失败':request||'待确认';
    const detail=done?(card?w.text:''):w.reason||(!running&&!w.failed?w.text:'');
    const ageLabel=!done&&!clock?age(w.updatedAt):'';
    const updated=/分钟|小时/.test(ageLabel)?ageLabel+'前':ageLabel;
    const progress=stale&&!done?'状态待核实':running?w.progress:'';
    const info=[!card&&progress,w.group,w.owner?.name,
      w.basis==='directory'?'按目录匹配':w.basis==='unknown'?'归属待确认':'',
      !card&&updated?updated+'更新':''].filter(Boolean).join(' · ');
    const when=done?new Date(w.updatedAt*1000):null;
    const finished=done?(when.toDateString()===new Date().toDateString()
      ?when.toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit'})
      :when.toLocaleDateString('zh-CN',{month:'numeric',day:'numeric',...(when.getFullYear()!==new Date().getFullYear()?{year:'numeric'}:{})})):'';
    const label=reviewed?'执行失败 · 已查阅':(answered||card&&w.state==='needs')?action:'';
    const receipt=acknowledged?'':read?'已读':done?'未读':'';
    const kind=request&&!acknowledged?' class="ad-awaiting"':'';
    const badge=done?(!read?'<span class="ad-new">未读</span>':''):running&&!answered?'':'<small'+kind+'>'+action+'</small>';
    const date=done?finished:card?updated:'';
    const time=clock?'<time data-start="'+start+'" aria-label="本轮运行时长">'+duration(start)+'</time>':date?'<time>'+date+'</time>':'';
    const summary=[card&&progress,detail].filter(Boolean).join(' · ');
    const note=summary?'<span class="ad-note">'+esc(summary)+'</span>':'';
    const meta='<span class="ad-meta">'+(card&&w.owner?bird(w.owner):'')+esc(info)+'</span>';
    return '<div class="ad-activity '+w.state+(stale?' stale':'')+(read?' ad-seen':'')+(acknowledged?' ad-acknowledged':'')+'" '+(w.external?'data-live':'data-work')+'="'+esc(w.key)+'">'+
      btn(w.external?'live': 'open',w.key,(done&&read?icon('check'):'')+'<span class="ad-line"><strong>'+esc(w.title)+'</strong>'+
        (card?'':badge)+time+'</span>'+
        (card?'<span class="ad-line ad-context">'+badge+note+'</span>':note)+meta,'ad-jump',
        [w.title,label,receipt,done?when.toLocaleString():card&&updated?updated+'更新':'',
          summary,info,w.candidates?.join(' / ')].filter(Boolean).join(' · '),w.key===selectedKey?'aria-current="true"':'')+
      (w.external?'':tool('manage',w.key,'more','管理工作 · '+w.title))+'</div>';
  }
  function lane(key,title,rows,extra='',count=rows.length){
    const open=isOpen('lane:'+key,true)&&!(key==='needs'&&autoFolded);
    return '<section class="ad-lane '+key+'"><header>'+
      btn('lane',key,icon('chevron-right')+title+'<b>'+count+(key==='done'?' 未读':'')+'</b>','ad-label',key!=='running'?title+' · '+count+' 条未读':'','aria-expanded="'+open+'"')+
      extra+'</header>'+(open?'<div class="ad-fold-body">'+rows.join('')+'</div>':'')+'</section>';
  }
  function needsLane(){
    const {rows,count,total}=needsQueue();
    return lane('needs','等我处理',rows.map(activityRow),
      total>needsLimit?btn('needs-all','','全部 '+total+' 条','ad-link'):'',count);
  }
  function runningQueue(){
    const tasks=[...all.filter(w=>w.state==='running'),...visiting].sort((a,b)=>b.updatedAt-a.updatedAt);
    const extra=activity?.uncertain||[];
    const rows=tasks.concat(extra.map(t=>({...t,key:t.id,state:'running',external:true,uncertain:true})));
    const notice=activityWarning?btn('retry-activity','',esc(activityWarning)+' · 重试','ad-link'):
      activity?.missing?empty(activity.missing+' 条近期对话暂时无法核实状态'):'';
    return {rows,notice,count:runningCount(tasks.length)};
  }
  function runningLane(){
    const {rows,notice,count}=runningQueue();
    return lane('running','正在工作',rows.map(activityRow).concat(notice),'',count);
  }
  // Show the full message queues. Reading a result and accepting it are independent.
  function kanban(limits,compact,projectId){
    const running=runningQueue(),needs=needsQueue().all;
    const pending=all.filter(w=>w.state==='waiting'||(w.state==='idle'&&!!w.stamp&&data.marks[w.key]?.queuedStamp===w.stamp));
    const queued=new Set(pending.map(w=>w.key));
    const done=completionQueue().rows.filter(w=>!queued.has(w.key));
    const groups=compact?[
      ['waiting','等待执行',pending],['running','正在执行',running.rows,running.notice],
      ['needs','等待人工介入',needs],['done','已完成',done]
    ]:[
      ['needs','等我处理',needs],['running','正在工作',running.rows,running.notice],['done','已结束',done]
    ];
    return groups.map(([id,title,items,notice])=>{
      const rows=projectId?items.filter(w=>w.project===projectId||w.sourceId&&w.sourceId===project(projectId)?.sourceId):items;
      const visible=rows.slice(0,limits[id]);
      return {id,title,notice,total:rows.length,more:rows.length-visible.length,
        cards:visible.map(w=>activityRow(w,'board')).join('')};
    });
  }
  function runningCount(n){
    return n||(!activity||activity.uncertain.length||activity.missing?'—':0);
  }
  const reducedMotion=()=>matchMedia('(prefers-reduced-motion: reduce)').matches;
  function slide(body,open){
    if(!body)return;
    const previous=body.getAnimations()[0];
    const height=previous?body.getBoundingClientRect().height:open?0:body.scrollHeight;
    const opacity=previous?Number(getComputedStyle(body).opacity):open?0:1;
    previous?.cancel();
    body.inert=!open;
    if(reducedMotion()||!body.scrollHeight){
      if(!open)body.remove();
      return;
    }
    const motion=body.animate([
      {height:height+'px',opacity,overflow:'hidden'},
      {height:(open?body.scrollHeight:0)+'px',opacity:open?1:0,overflow:'hidden'}
    ],{duration:open?260:300,fill:open?'none':'forwards',easing:'cubic-bezier(.25,.8,.25,1)'});
    if(!open)motion.onfinish=()=>{if(body.inert)body.remove();};
  }
  function toggleSection(button,automatic=false){
    const {key,desk}=button.dataset,section=button.closest('.ad-lane,.ad-group');
    const open=button.getAttribute('aria-expanded')!=='true';
    const lane=desk==='lane';
    if(lane&&key==='needs'){awayClicks=0;autoFolded=automatic;}
    if(!automatic){prefs['fold:'+(lane?'lane:':'')+key]=open;persist();}
    button.setAttribute('aria-expanded',String(open));
    let body=section.querySelector('.ad-fold-body');
    if(open&&!body){
      const source=document.createElement('template');
      source.innerHTML=lane?({needs:needsLane,running:runningLane,done:completedLane})[key]()
        :bot(key)?botGroup(bot(key)):group(project(key));
      body=source.content.querySelector('.ad-fold-body');
      section.append(body);
    }
    slide(body,open);
  }
  function countAwayClick(event){
    const target=event.target.closest('button,a,summary,[role=button],[data-action]');
    if(!target||!event.isTrusted||dialog.open||target.disabled)return;
    if(target.closest('.ad-lane.needs')||work(target.closest('[data-work]')?.dataset.work)?.state==='needs'){
      awayClicks=0;return;
    }
    if(autoFolded||!isOpen('lane:needs',true))return;
    const pending=pendingWorks();
    if(!pending.length||pending.some(w=>w.attentionAt||unread(w))){awayClicks=0;return;}
    if(++awayClicks<2)return;
    awayClicks=0;
    // Let the clicked control finish its navigation before moving the list.
    requestAnimationFrame(()=>{
      if(autoFolded||!isOpen('lane:needs',true)||pendingWorks().some(w=>w.attentionAt||unread(w)))return;
      const label=$('#desk-focus .ad-lane.needs .ad-label');
      if(label)toggleSection(label,true);
    });
  }
  function refreshNeeds(){
    const lane=$('#desk-focus .ad-lane.needs');
    if(!lane||directory||autoFolded)return;
    const motion=!messages&&!matchMedia('(prefers-reduced-motion: reduce)').matches;
    const positions=new Map();
    if(motion)for(const row of lane.querySelectorAll('[data-work]'))positions.set(row.dataset.work,row.offsetTop);
    const focused=lane.contains(document.activeElement)?document.activeElement.dataset.key:null;
    lane.outerHTML=needsLane();
    const next=$('#desk-focus .ad-lane.needs');
    if(focused) (next.querySelector('.ad-jump[data-key="'+CSS.escape(focused)+'"]')||next.querySelector('.ad-label')).focus({preventScroll:true});
    if(motion)for(const row of next.querySelectorAll('[data-work]')){
      const delta=positions.get(row.dataset.work)-row.offsetTop;
      if(delta)row.animate([{transform:'translateY('+delta+'px)'},{transform:'none'}],{duration:220,easing:'ease-out'});
    }
  }
  // Completion here means the last round finished normally. Never change Work acceptance.
  function completedRows(){
    const recent=new Map((activity?.completed||[]).map(t=>[t.id,t]));
    const stopped=new Set(activity?.ended.map(t=>t.id));
    const rows=[];
    for(const w of all){
      const end=recent.get(w.id);
      if(end&&project(w.project)?.connected)recent.delete(w.id);
      if(w.state==='running'||w.state==='waiting'||w.state==='needs'||w.failed)continue;
      const imported=w.state==='done'||(w.result&&!stopped.has(w.id));
      if(!imported&&!end)continue;
      const at=end?.at||(w.updatedAt<1e11?w.updatedAt*1000:w.updatedAt);
      if(!at)continue;
      rows.push({...w,state:'done',at,updatedAt:Math.floor(at/1000),
        messageRead:!unread(w)&&at<=(w.updatedAt<1e11?w.updatedAt*1000:w.updatedAt)+1000});
    }
    for(const t of recent.values()){
      rows.push({...t,key:t.id,live:true,external:true,state:'done',updatedAt:Math.floor(t.at/1000)});
    }
    return rows.sort((a,b)=>b.at-a.at);
  }
  function completionRead(w){
    const receipt=activity?.unreadById?.[w.id];
    if(typeof receipt==='boolean')return !receipt;
    return w.messageRead||prefs['done:'+w.id]===w.at;
  }
  function completionQueue(){
    // Keep completion order for all unread rows, even when Codex marks one unread again.
    const fresh=[],seen=[];
    for(const w of completedRows())(completionRead(w)?seen:fresh).push(w);
    const recent=new Map((prefs.openedDone||[]).map((id,index)=>[id,index]));
    const rank=w=>prefs['done:'+w.id]===w.at?(recent.get(w.id)??Infinity):Infinity;
    seen.sort((a,b)=>rank(a)-rank(b)||b.at-a.at);
    return {rows:fresh.concat(seen),count:fresh.length};
  }
  const doneSelector='#desk-focus .ad-lane.done .ad-activity';
  function completionPositions(){
    if(messages||directory||reducedMotion())return null;
    return new Map([...document.querySelectorAll(doneSelector)].map(row=>[row.dataset.work||row.dataset.live,row.offsetTop]));
  }
  function animateCompletions(positions){
    if(!positions?.size)return;
    for(const row of document.querySelectorAll(doneSelector)){
      const delta=positions.get(row.dataset.work||row.dataset.live)-row.offsetTop;
      if(delta&&Math.abs(delta)<400)row.animate([{transform:'translateY('+delta+'px)'},{transform:'none'}],{duration:260,easing:'ease-out'});
    }
  }
  function readCompletion(w){
    if(!w||!completedRows().some(t=>t.id===w.id&&t.at===w.at))return;
    const positions=completionPositions();
    // Immediate feedback after opening. The next Codex snapshot always wins.
    if(activity?.unreadById?.[w.id]===true)activity.unreadById[w.id]=false;
    prefs['done:'+w.id]=w.at;
    prefs.openedDone=[w.id,...(prefs.openedDone||[]).filter(id=>id!==w.id)].slice(0,500);
    persist();
    const lane=$('#desk-focus .ad-lane.done');
    if(lane&&!directory)lane.outerHTML=completedLane();
    animateCompletions(positions);
    if(Store.state.view==='home')home();
  }
  function completedLane(){
    const {rows,count}=completionQueue(),visible=rows.slice(0,5).map(activityRow);
    if(!rows.length)visible.push(empty('暂无已完成的对话'));
    if(rows.length>5){
      visible.push(btn('history','',icon('chevron-down')+(showHistory?'收起历史':'展开显示'),'ad-history-toggle','','aria-expanded="'+showHistory+'"'));
      if(showHistory)visible.push('<div class="ad-history">'+rows.slice(5).map(activityRow).join('')+'</div>');
    }
    const mark=btn('read-done','','全部已读','ad-link','将已完成对话全部标为已读（含历史，同步到 Codex）',count&&!readingDone?'':'disabled');
    return lane('done','已完成',visible,mark,count);
  }
  async function readDone(){
    const targets=completedRows().filter(w=>!completionRead(w));
    if(!targets.length||readingDone)return;
    readingDone=true;
    const synced=new Set();
    const remote=targets.filter(w=>activity?.unreadById?.[w.id]===true);
    const entries=remote.map(w=>({id:w.id,token:activity.receiptTokens?.[w.id]})).filter(e=>e.token);
    let failed=0;
    try{
      for(let i=0;i<entries.length;i+=100){
        const batch=entries.slice(i,i+100);
        let result;
        if(legacyService&&window.eggistDesk?.readCompleted){
          result=await window.eggistDesk.readCompleted(batch);
        }else{
          const response=await fetch(base+'/work-projects/read-completed',{method:'POST',
            headers:{'Content-Type':'application/json'},body:JSON.stringify({entries:batch}),signal:AbortSignal.timeout(30000)});
          if(!response.ok)break;
          result=await response.json();
        }
        for(const id of result.read)synced.add(id);
      }
    }catch{/* Never retry an ambiguous receipt update. */}
    finally{
      const current=new Map(completedRows().map(w=>[w.key,w]));
      for(const w of targets){
        if(current.get(w.key)?.at!==w.at)continue;
        if(remote.includes(w)&&!synced.has(w.id)){failed++;continue;}
        if(synced.has(w.id))activity.unreadById[w.id]=false;
        prefs['done:'+w.id]=w.at;
        const source=work(w.key);
        if(source)prefs['read:'+w.key]=readStamp(source);
      }
      readingDone=false;
      persist();paint();
    }
    if(failed)toast(entries.length<remote.length?'请重启 Eggist 加载已读同步':failed+' 条对话未同步，已保留未读');
    void refreshActivity();
  }
  function switchList(next){
    if(directory===next)return;
    const area=$('#desk-projects');
    scrollPositions[Number(directory)]=area.scrollTop;
    directory=next;
    boards();
    area.scrollTop=scrollPositions[Number(next)];
  }
  function boards(){
    if(!initialized)return;
    if(planning&&Store.state.view!=='home')controls();
    $('#desk-focus').hidden=directory;
    $('#desk-directory').hidden=!directory;
    $('#desk-legacy').hidden=!Store.state.projects.length;
    const warning=error?btn('retry','',esc(error)+' · 重试','ad-link'):'';
    if(directory){
      $('#desk-list').innerHTML='<header>'+btn('directory','',icon('chevron-right')+'返回工作列表','ad-link')+tool('import','','plus','从 Codex 导入项目')+'</header>'+
        warning+data.projects.map(group).join('')+(!data.projects.length&&!error?row('import','','folder','从 Codex 导入'):'');
      return;
    }
    $('#desk-list').replaceChildren();
    $('#desk-focus').innerHTML='<header class="ad-focus-head">工作动态'+
      btn('kanban','',icon('grid')+'看板','ad-link','打开工作看板')+'</header>'+warning+needsLane()+
      runningLane()+
      completedLane()+
      (!data.projects.length&&!error&&data.revision?row('import','','folder','从 Codex 导入项目'):'');
  }
  function paint(){
    window.BotRoom?.sync();
    controls();
    $('#desk-bots').innerHTML='<header>Bots'+(window.BotTeam?.entry()||'')+tool('profile','','plus','添加 Bot')+'</header>'+data.bots.filter(b=>!window.BotPatrol?.get(b.id)?.deleted).map(botGroup).join('');
    boards();
    $('#desk-messages').innerHTML='<header>'+btn('filter','',unreadOnly?'仅未读':'全部消息','ad-link')+
      btn('read','','全部已读','ad-link')+'</header>'+(items.filter(w=>!unreadOnly||unread(w)).map(message).join('')||empty('暂无'+(unreadOnly?'未读':'')+'消息'));
    if(Store.state.view==='home')home();
  }
  function home(){
    if(planning)return;
    const done=completedRows().filter(w=>Date.now()-w.at<=86400000),doneKeys=new Set(done.map(t=>t.key));
    const overview=[...waiting,...visiting,...done,...all.filter(t=>!doneKeys.has(t.key)&&t.state!=='done')].sort((a,b)=>b.updatedAt-a.updatedAt);
    const rows=overview.filter(w=>filter?w.state===filter:w.state!=='idle'||w.result);
    if(!filter)rows.sort((a,b)=>(b.state==='needs')-(a.state==='needs'));
    const count=s=>overview.filter(w=>w.state===s).length;
    const cards=['needs','running','waiting','done'].map(s=>btn('summary',s,status({state:s})+statuses[s]+'<b>'+(s==='running'?runningCount(count(s)):count(s))+'</b>','stat-card','','aria-pressed="'+(filter===s)+'"')).join('');
    const team=data.bots.filter(b=>!window.BotPatrol?.get(b.id)?.deleted).map(b=>{
      const work=all.filter(w=>w.owner===b);
      const current=work.find(w=>w.state==='needs')||work.find(w=>w.state==='running')||work[0];
      return btn('bot',b.id,bird(b)+'<span><strong>'+esc(b.name)+'</strong><small>'+esc(current?current.group+' · '+current.title:'还没有接手工作')+'</small></span>'+icon('chevron-right'),'ad-team');
    }).join('');
    const feed=rows.slice(0,30).map(w=>w.external?activityRow(w):'<div class="ad-event" data-work="'+esc(w.key)+'">'+
      btn('open',w.key,status(w)+'<span><strong>'+esc(w.title)+'</strong><small>'+esc(w.group)+' · '+esc(w.owner?.name||'我')+' · '+
      (w.state==='idle'?'收到回复':statuses[w.state])+'</small><span>'+esc(w.reason||w.text)+'</span></span><small>'+age(w.updatedAt)+'</small>','ad-msg')+
      tool('manage',w.key,'more','管理 '+w.title)+'</div>').join('');
    $('#home-inner').innerHTML='<div class="home-greet"><div><h1>工作概览</h1><p>'+esc(error||(!data.projects.length&&!visiting.length?'导入 Codex 项目，开始管理对话与分工。':
      count('needs')?'有 '+count('needs')+' 项工作等你确认。':'目前没有需要你确认的工作。'))+'</p></div>'+
      btn('import','',icon('plus')+'从 Codex 导入','ad-primary')+'</div>'+
      '<div class="stat-grid ad-stats">'+cards+'</div><div class="home-cols ad-columns"><section class="panel"><div class="panel-head"><b class="panel-title">'+
      (statuses[filter]||'工作动态')+'</b>'+btn(filter?'summary':'inbox','',filter?'显示全部':'查看消息','ad-link')+'</div>'+
      (feed||empty(filter?'暂无这类工作':'有新的回复、交接或待确认事项时，会显示在这里。'))+'</section>'+
      '<section class="panel"><div class="panel-head"><b class="panel-title">我的 Bots</b>'+tool('profile','','plus','添加 Bot')+'</div>'+team+'</section></div>';
  }

  function show(title,content){
    dialog.innerHTML='<header><strong>'+esc(title)+'</strong>'+tool('close','','x','关闭')+'</header>'+
      '<div class="ad-body">'+content+'</div><p class="ad-warning" role="alert"></p>';
    const left=$('#sidebar').getBoundingClientRect().right;
    dialog.style.setProperty('--drawer-x',Math.max(8,Math.min(left+4,innerWidth-358))+'px');
    if(!dialog.open)dialog.showModal();
    dialog.querySelector('.ad-body input,.ad-body textarea,.ad-body button')?.focus();
  }
  const select=(id,label,entries,value,placeholder)=>'<label>'+esc(label)+'<select id="ad-'+id+'">'+
    (placeholder?'<option value="">'+placeholder+'</option>':'')+entries.map(([k,v])=>'<option value="'+esc(k)+'" '+(k===value?'selected':'')+'>'+esc(v)+'</option>').join('')+'</select></label>';
  const field=(id,label,value,n,lines=0)=>'<label>'+esc(label)+(lines?'<textarea id="ad-'+id+'" rows="'+lines+'" maxlength="'+n+'">'+esc(value)+'</textarea>':
    '<input id="ad-'+id+'" maxlength="'+n+'" value="'+esc(value)+'">')+'</label>';
  const val=id=>$('#ad-'+id).value.trim();
  function avatarPicker(b){
    const selected=avatars.resolve(b?.avatar);
    const color=avatars.color(selected.id,b?.avatarColor);
    return '<fieldset class="ad-avatars"><legend>头像</legend><div class="ad-birds">'+
      avatars.birds.map(({id,name})=>'<label title="'+esc(name)+'">'+
        '<input type="radio" name="ad-avatar" value="'+id+'" aria-label="'+esc(name)+'" '+(id===selected.id?'checked':'')+'>'+
        bird({avatar:id,avatarColor:id===selected.id?color:undefined})+'</label>').join('')+
      '</div><div class="ad-palette"><output>'+esc(selected.name)+'</output>'+
      '<label>底色<input type="color" id="ad-avatar-color" value="'+color+'"></label>'+
      '<button type="button" class="ad-reset-color">恢复原色</button></div></fieldset>';
  }
  function bindAvatarPicker(){
    const group=dialog.querySelector('.ad-avatars'),color=$('#ad-avatar-color');
    function preview(reset){
      const selected=group.querySelector(':checked');
      const choice=avatars.resolve(selected.value);
      if(reset)color.value=choice.color;
      group.querySelector('output').value=choice.name;
      selected.nextElementSibling.style.backgroundColor=color.value;
    }
    group.addEventListener('input',e=>{
      if(e.target===color)return preview(false);
      for(const radio of group.querySelectorAll('input[type=radio]:not(:checked)'))
        radio.nextElementSibling.style.backgroundColor=avatars.resolve(radio.value).color;
      preview(true);
    });
    group.querySelector('.ad-reset-color').onclick=()=>preview(true);
  }
  function myAvatar(a){
    if(a?.photo)return '<img class="ad-photo" alt="" src="'+esc(a.photo)+'">';
    if(a?.avatar)return bird(a);
    return '<span class="ep-human">'+icon('user')+'</span>';
  }
  async function photoFromFile(file){
    if(!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size>10485760)
      throw Error('请选择不超过 10 MB 的 JPG、PNG 或 WebP 图片');
    const image=await createImageBitmap(file);
    try{
      const size=Math.min(image.width,image.height),canvas=document.createElement('canvas');
      canvas.width=canvas.height=160;
      const ctx=canvas.getContext('2d');
      ctx.fillStyle='#fff';ctx.fillRect(0,0,160,160);
      ctx.drawImage(image,(image.width-size)/2,(image.height-size)/2,size,size,0,0,160,160);
      return canvas.toDataURL('image/jpeg',.86);
    }finally{image.close()}
  }
  function account(){
    if(!data.account){fail(Error('请更新本机服务后再编辑账号'));return}
    const initial=data.account,revision=data.revision;
    const chosen={photo:initial.photo,avatar:initial.avatar};
    show('我的账号','<div class="ad-account"><div class="ad-me-head"><button type="button" class="ad-portrait" aria-label="更换头像"></button>'+
      '<div><strong>本机个人账号</strong><div><button type="button" class="ad-pick">上传头像</button>'+
      '<button type="button" class="ad-clear">恢复默认</button></div></div></div>'+
      '<input type="file" accept="image/jpeg,image/png,image/webp" id="ad-photo-file" hidden>'+
      '<div class="ad-me-birds">'+avatars.birds.map(b=>'<button type="button" aria-label="'+esc(b.name)+'" data-bird="'+esc(b.id)+'">'+bird({avatar:b.id})+'</button>').join('')+'</div>'+
      field('my-name','显示名称',initial.name,64)+
      field('salutation','Agent 对我的称呼',initial.salutation,24)+
      '<p class="ad-me-note">显示名称留空时使用电脑名。只有填写的称呼会用于后续 Agent 对话。</p>'+
      '<div class="ad-me-actions">'+(planning?btn('my-work','','我的任务','ad-link'):'')+btn('close','','取消','ad-link')+btn('save-account','','保存','ad-primary')+'</div></div>');
    const panel=dialog.querySelector('.ad-account'),file=panel.querySelector('#ad-photo-file');
    const saveButton=panel.querySelector('.ad-primary'),portrait=panel.querySelector('.ad-portrait');
    $('#ad-my-name').placeholder=initial.computerName;
    $('#ad-salutation').placeholder='填写你希望 Agent 使用的称呼';
    const warning=dialog.querySelector('.ad-warning');
    let version=0;
    function update(avatar,photo){
      version++;Object.assign(chosen,{avatar,photo});warning.textContent='';
      saveButton.disabled=false;portrait.innerHTML=myAvatar(chosen);
      for(const b of panel.querySelectorAll('[data-bird]'))b.setAttribute('aria-pressed',String(b.dataset.bird===avatar));
    }
    update(chosen.avatar,chosen.photo);
    for(const b of panel.querySelectorAll('[data-bird]'))b.onclick=()=>update(b.dataset.bird,'');
    panel.querySelector('.ad-clear').onclick=()=>update('','');
    portrait.onclick=panel.querySelector('.ad-pick').onclick=()=>file.click();
    file.onchange=async()=>{
      const image=file.files[0];if(!image)return;
      file.value='';const token=++version;saveButton.disabled=true;
      try{const photo=await photoFromFile(image);if(version===token)update('',photo)}
      catch(e){if(version===token){saveButton.disabled=false;warning.textContent=e.message||'无法读取图片，请重试'}}
    };
    saveButton.saveProfile=async()=>{
      await save({action:'account',revision,account:{...chosen,name:val('my-name'),salutation:val('salutation')}});
      toast('个人资料已保存','i-user');
    };
  }
  function profile(b,patrol=false){
    const settings=b&&window.BotPatrol;
    show(b?(patrol?b.name+' · 巡场提醒':'设置 '+b.name):'添加 Bot',(settings?'<details class="bp-identity"><summary>'+bird(b)+'<strong>'+esc(b.name)+'</strong><span>编辑资料</span></summary>':'')+field('name','名称',b?.name,24)+
      (b?.id&&window.EggistA2A?'<button type="button" class="ad-link" data-a2a="manage" data-bot="'+esc(b.id)+'">对外答疑 · 上线与管理</button>':'')+
      avatarPicker(b)+
      select('home','关联的 Codex 原对话（可选）',all.map(w=>[w.key,w.group+' / '+w.title]),b?.home,'不关联')+
      field('brief','职责与工作习惯',b?.brief,1800,5)+empty('点 Bot 的头像或名字回到主对话，点「＋」另开对话。新职责用于新会话和后续交接，已创建的线程保留原说明。')+
      btn('savebot',b?.id||'','保存','ad-primary')+(settings?'</details><div class="bp-panel"></div>':window.BotPatrol?.recycle(data.bots)||''));
    bindAvatarPicker();
    dialog.scrollTop=0;
    if(settings)window.BotPatrol.mount(dialog.querySelector('.bp-panel'),b,patrol);
  }
  function manage(w){
    const mark=data.marks[w.key]||{};
    const history=Array.isArray(mark.history)?mark.history:[];
    const captions={assign:'改派',queue:'排队',assist:'协助复核',review:'独立复核',takeover:'另开对话接手',start:'开始工作',checked:'核对队列',auto:'跟随 Codex',...statuses};
    const linked=all.filter(t=>data.marks[t.key]?.sourceKey===w.key);
    show(w.title,empty(w.group+' · '+statuses[w.state]+' · '+(w.owner?.name||'我'))+
      row('open',w.key,'arrow-up-right','在 Codex 打开')+
      (mark.managed?btn('managed',w.key,'继续 Codex 项目工作','ad-link'):'')+
      linked.map(t=>btn('managed',t.key,'Codex 项目对话 · '+esc(t.owner?.name||'Bot')+' · '+esc(t.title),'ad-link')).join('')+
      (mark.pending?empty('排队结果待核实，请先检查原对话。')+btn('checked',w.key,'已核对，解除发送锁','ad-link','','data-request="'+esc(mark.pending.requestId)+'"'):'')+
      (mark.queuedStamp===w.stamp?empty('已提交队列，尚未确认执行'):'')+
      (mark.sourceKey&&work(mark.sourceKey)?btn('manage',mark.sourceKey,'查看原工作','ad-link'):'')+
      (mark.participants?.length?empty('参与者 · '+mark.participants.map(id=>bot(id)?.name).filter(Boolean).join('、')):'')+
      '<h4>交接给</h4>'+data.bots.filter(b=>window.BotPatrol?.get(b.id)?.config.enabled!==false).map(b=>btn('handoff',w.key,bird(b)+esc(b.name)+(w.owner===b?icon('check'):''),'ad-option','','data-bot="'+esc(b.id)+'"')).join('')+
      (w.owner?row('self',w.key,'message','由我继续'):'')+
      select('state','工作状态',[['auto','跟随 Codex'],['needs','等你确认'],['waiting','等待中'],['done','已完成']],data.marks[w.key]?.stamp===w.stamp?data.marks[w.key]?.state:'auto')+
      field('reason','备注或等待原因',w.reason,160)+btn('status',w.key,'保存状态','ad-primary')+
      (history.length?'<h4>工作记录</h4>'+history.slice(-12).reverse().map(h=>empty(new Date(h.at).toLocaleString('zh-CN')+' · '+(captions[h.kind]||'更新')+' · '+(bot(h.bot)?.name||'我')+(h.detail?' · '+h.detail:''))).join(''):''));
  }
  function handoff(w,b){
    const message=['请以 '+b.name+' 的身份接手当前工作。',b.brief,'沿用本对话已确认的决定、文件和执行结果。请继续未完成的工作，遇到需要我决定的问题先停下确认。'].join('\n');
    show('交给 '+b.name,empty(w.group+' / '+w.title)+field('prompt','发送到原 Codex 对话的内容',message,4000,8)+
      empty('排队不会强制唤醒对话。若 Codex 没有自动继续，请到原对话查看。')+
      btn('queue',w.key,'确认排队','ad-primary','','data-bot="'+esc(b.id)+'"')+
      btn('assign',w.key,'只改负责人','ad-link','','data-bot="'+esc(b.id)+'"')+
      (window.BotRoom?btn('takeover',w.key,'另开项目对话接手，发送前核对摘要','ad-option','','data-bot="'+esc(b.id)+'"')+
        btn('assist',w.key,'独立只读协助，保留负责人','ad-option','','data-bot="'+esc(b.id)+'"'):'')+
      btn('copy',w.key,icon('message')+'复制交接内容并打开 Codex','ad-option','','data-bot="'+esc(b.id)+'"'));
  }
  function search(text){
    const match=s=>s.toLowerCase().includes(text.trim().toLowerCase());
    $('#ad-results').innerHTML=(!text&&!directory?row('directory','','folder','全部项目'):'')+
      data.bots.filter(b=>!window.BotPatrol?.get(b.id)?.deleted&&match(b.name)).map(b=>btn('bot',b.id,bird(b)+esc(b.name),'ad-option')).join('')+
      data.projects.filter(p=>match(p.name)).map(p=>row('locate',p.id,'folder',p.name)).join('')+
      all.filter(w=>match(w.title+' '+w.group)).slice(0,60).map(w=>workRow(w,true)).join('')||empty('没有匹配结果');
  }
  async function launch(p,w,prompt){
    const completion=w&&completedRows().find(row=>row.key===w.key);
    // A connected desktop row already carries its UUID. Only navigate here.
    // New chats, handoffs and uncertain bindings still use the server checks.
    const direct=window.eggistDesk && w && !prompt && p?.connected && !p.error &&
      !error && w.project===p.id && p.rows.includes(w) &&
      /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(w.id);
    const target=direct?w:await api({action:'open',project:p.id,key:w?.key});
    const url=new URL('codex://threads/'+(target.id||'new'));
    if(!target.id){
      if(!target.cwd)throw Error('未找到项目目录，请先刷新');
      url.searchParams.set('path',target.cwd);
      if(prompt)url.searchParams.set('prompt',prompt);
    }
    if(window.eggistDesk)await window.eggistDesk.open(url.href);
    else location.href=url.href;
    if(dialog.open)dialog.close();
    markOpened(w,work(w?.key));
    readCompletion(completion);
    controls();
  }
  function markOpened(w,current){
    if(w && current && unread(w) && readStamp(current)===readStamp(w)){
      prefs['read:'+w.key]=readStamp(w);
      const selector='['+(w.external?'data-live':'data-work')+'="'+CSS.escape(w.key)+'"]';
      if(w.state==='needs'){
        prefs.recentNeeds=[...(prefs.recentNeeds||[]).filter(key=>key!==w.key),w.key].slice(-needsLimit);
        const row=$('#desk-focus .ad-lane.needs '+selector);
        row?.classList.add('ad-seen');
        if(row&&!messages&&!directory&&!matchMedia('(prefers-reduced-motion: reduce)').matches)setTimeout(refreshNeeds,160);
        else refreshNeeds();
      }
      persist();
      const row=$('#desk-messages .ad-msg'+selector);
      if(unreadOnly && row){
        row.remove();
        if(!$('#desk-messages .ad-msg'))$('#desk-messages').insertAdjacentHTML('beforeend',empty('暂无未读消息'));
      }else row?.classList.remove('unread');
    }
  }
  let tinyOrigin;
  const inTinyChat=()=>tiny&&document.body.classList.contains('tiny-bot-open');
  function showTinyChat(b){
    if(!tiny)return;
    const title=$('#tiny-bot-name');
    if(title.textContent!==b.name)title.textContent=b.name;
    if(inTinyChat())return;
    tinyOrigin||={action:'bot',key:b.id};
    document.body.classList.add('tiny-bot-open');
    updateVisitButtons();
    $('#tiny-bot-nav [data-desk=bot-back]').focus({preventScroll:true});
  }
  function backToBots(){
    if(!inTinyChat())return;
    if($('#view-bots').classList.contains('br-show-list')){
      $('#view-bots').classList.remove('br-show-list');
      $('#view-bots .br-starters [data-br=list]')?.focus({preventScroll:true});
      return;
    }
    document.body.classList.remove('tiny-bot-open');
    updateVisitButtons();
    // A background refresh may have replaced the original button.
    const origin=[...document.querySelectorAll('#desk-bots [data-desk]')].find(el=>
      el.dataset.desk===tinyOrigin?.action&&el.dataset.key===tinyOrigin?.key);
    (origin||$('#desk-tools [data-desk=tiny]'))?.focus({preventScroll:true});
    tinyOrigin=null;
  }
  function applyTiny(value){
    if(value&&!tiny&&!directory&&!messages)$('#desk-projects').scrollTop=0;
    tiny=value;
    if(!tiny){
      tinyOrigin=null;
      document.body.classList.remove('tiny-bot-open');
      updateVisitButtons();
    }
    document.body.classList.toggle('is-tiny',value);
    controls();
  }
  async function changeTiny(value){
    if(window.eggistDesk)applyTiny(await window.eggistDesk.tiny(value));else applyTiny(value);
  }
  async function expand(){if(tiny)await changeTiny(false);}
  async function workspace(){
    dialog.close();
    await expand();
    Store.state.sidebarOpen=false;
    setView('work-projects');
  }
  async function importProjects(){
    await workspace();
    await WorkProjectsUI.importDialog();
  }
  function reveal(id){
    dialog.close();
    planning=false;
    messages=false;
    if(project(id))switchList(true);
    if(!tiny){
      Store.state.sidebarCollapsed=false;
      Store.state.sidebarOpen=matchMedia('(max-width:860px)').matches;
      renderSidebar();
    }
    prefs['fold:'+id]=true;
    persist();
    paint();
    const g=document.getElementById('group-'+id);
    g?.scrollIntoView({block:'nearest'});
    g?.querySelector('button')?.focus({preventScroll:true});
  }
  async function locate(id){
    await refresh();
    reveal(id);
    const p=project(id);
    if(p){
      const main=work(data.homes[id]);
      if(main)await launch(p,main);
      else if(!p.rows.length)drawer(p);
    }
  }
  function drawer(p){
    show('添加到 '+p.name,
      (p.connected?row('new',p.id,'message','新建 Codex 对话')+
        (!work(data.homes[p.id])?row('newmain',p.id,'folder','新建项目管理对话'):''):empty('关联 Codex 后可新建对话。'))+
      row('newboard',p.id,'grid','新建白板')+row('linkboard',p.id,'plus','关联已有白板'));
  }
  function projectSettings(p){
    show(p.name,select('main','项目管理 Agent · 主对话',p.rows.map(w=>[w.key,w.title]),data.homes[p.id],'暂不指定')+
      empty('主对话固定在项目第一行，负责跟进项目。可从已有对话中指定。')+
      btn('savehome',p.id,'保存','ad-primary')+row('add',p.id,'plus','添加内容')+row('work',p.id,'folder','在 WORK 中管理'));
  }
  function fail(e){
    if(dialog.open)dialog.querySelector('[role="alert"]').textContent=e.message;
    else toast(e.message,'i-message');
  }
  async function act(el){
    const {desk:a,key:k,bot:id}=el.dataset;
    const p=project(k),w=work(k),b=bot(k);
    const owner=action=>({action,project:w.project,key:k,bot:id||''});
    switch(a){
      case 'account':account();break;
      case 'my-work':dialog.close();window.AgentPlan.myWork();break;
      case 'kanban':window.AgentPlan?.openBoard();changeTab('plan');break;
      case 'save-account':await el.saveProfile();break;
      case 'tab': changeTab(k==='1'&&messages?'0':k);break;
      case 'inbox':
        planning=false;messages=true;unreadOnly=false;
        Store.state.sidebarOpen=true;Store.state.sidebarCollapsed=false;renderSidebar();paint();break;
      case 'filter':unreadOnly=!unreadOnly;paint();break;
      case 'read':items.forEach(w=>prefs['read:'+w.key]=readStamp(w));
        completedRows().forEach(w=>prefs['done:'+w.id]=w.at);persist();paint();break;
      case 'read-done':await readDone();break;
      case 'needs-all':show('全部待处理',needsQueue().all.map(activityRow).join(''));break;
      case 'summary':filter=k===filter?'':k;home();break;
      case 'directory':
        dialog.close();planning=false;messages=false;controls();switchList(!directory);
        $(directory?'#desk-list [data-desk=directory]':'#desk-focus .ad-label')?.focus({preventScroll:true});break;
      case 'lane':case 'fold':toggleSection(el);break;
      case 'history':{
        showHistory=!showHistory;
        el.setAttribute('aria-expanded',String(showHistory));
        el.lastChild.textContent=showHistory?'收起历史':'展开显示';
        let history=el.nextElementSibling;
        if(!history?.classList.contains('ad-history')){
          history=document.createElement('div');
          history.className='ad-history';
          history.innerHTML=completionQueue().rows.slice(5).map(activityRow).join('');
          el.after(history);
        }
        slide(history,showHistory);
        break;
      }
      case 'more':prefs['more:'+k]=true;persist();boards();break;
      case 'tiny':await changeTiny(!tiny);break;
      case 'bot-back':backToBots();break;
      case 'bot-expand':await expand();break;
      case 'close':dialog.close();break;
      case 'search':show('搜索',field('query','Bot、项目或对话','',120)+'<div id="ad-results"></div>');search('');break;
      case 'retry':await refresh();break;
      case 'retry-activity':await refreshActivity();break;
      case 'live':{
        const request=waiting.find(t=>t.id===k);
        if(!/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(k)||
          !request&&![...visiting,...(activity?.uncertain||[]),...(activity?.completed||[])].some(t=>t.id===k))throw Error('这条对话的运行状态已变化');
        const url='codex://threads/'+k;
        const completion=completedRows().find(row=>row.external&&row.id===k);
        if(window.eggistDesk)await window.eggistDesk.open(url);
        else location.href=url;
        if(request)markOpened(request,waiting.find(t=>t.id===k));
        readCompletion(completion);
        if(request||completion)controls();
        if(dialog.open)dialog.close();
        break;
      }
      case 'import':await importProjects();break;
      case 'botnew':
        prefs['fold:'+k]=true;persist();
        dialog.close();Store.state.sidebarOpen=false;
        window.BotRoom.open(k,null,'chat');break;
      case 'botchat':
        dialog.close();Store.state.sidebarOpen=false;
        window.BotRoom.open(id,null,'chat',{projectId:k});break;
      case 'patrol':profile(b,true);break;
      case 'profile':profile(b);break;
      case 'savebot':{
        const main=work(val('home'));
        const avatar=dialog.querySelector('[name="ad-avatar"]:checked').value;
        await save({action:'bot',bot:k,name:val('name'),avatar,avatarColor:val('avatar-color'),brief:val('brief'),key:main?.key,project:main?.project});break;
      }
      case 'botwork':
        dialog.close();Store.state.sidebarOpen=false;
        window.BotRoom.openWork(id,w);break;
      case 'managed':{
        const room=await window.BotRoom.findRoom(k);
        dialog.close();Store.state.sidebarOpen=false;
        window.BotRoom.open(room.bot,null,room.mode,room);break;
      }
      case 'bot':case 'assist':case 'takeover':
        if(!window.BotRoom){reveal(k);break;}
        dialog.close();Store.state.sidebarOpen=false;
        window.BotRoom.open(a==='bot'?k:id,a==='bot'?null:w,a==='takeover'?'work':a==='assist'?'assist':'home');break;
      case 'checked':await save({...owner('checked'),requestId:el.dataset.request});break;
      case 'locate':reveal(k);break;
      case 'project':projectSettings(p);break;
      case 'add':drawer(p);break;
      case 'new':await launch(p);break;
      case 'newmain':{
        await launch(p,null,'你是「'+p.name+'」的项目管理 Agent。请跟进目标、分工、待确认事项与阻塞原因。先与我确认项目范围。');
        toast('发送后同步项目，在「…」中指定这条主对话');break;
      }
      case 'savehome':await save({action:'home',project:k,key:val('main')});reveal(k);break;
      case 'work':await workspace();$('#view-work-projects .wp-row[data-project="'+CSS.escape(k)+'"]')?.scrollIntoView({block:'nearest'});break;
      case 'board':await expand();openProject(k,{mode:'board'});break;
      case 'newboard':await workspace();WorkProjectsUI.addBoard(p);break;
      case 'linkboard':await workspace();WorkProjectsUI.linkBoard(p);break;
      case 'manage':manage(w);break;
      case 'handoff':handoff(w,bot(id));break;
      case 'queue':await save({...owner('queue'),message:val('prompt')});toast('已提交到 Codex 队列');break;
      case 'self':case 'assign':await save(owner('assign'));break;
      case 'status':await save({...owner('state'),state:val('state'),reason:val('reason')});break;
      case 'copy':await navigator.clipboard.writeText(val('prompt'));await save(owner('assign'));toast('已复制，请在原对话粘贴发送');await launch(project(w.project),w);break;
      case 'open':await launch(project(w.project),w);break;
    }
  }
  function installDivider(){
    const split=$('#desk-sections'),bar=$('#desk-divider');
    const min=Number(bar.getAttribute('aria-valuemin')),max=Number(bar.getAttribute('aria-valuemax'));
    let current=30,drag=null;
    function apply(percent,save=false){
      current=Number.isFinite(percent)?Math.min(max,Math.max(min,percent)):30;
      split.style.setProperty('--bot-share',current+'%');
      bar.setAttribute('aria-valuenow',String(Math.round(current)));
      bar.setAttribute('aria-valuetext','Bots '+Math.round(current)+'%，工作列表 '+(100-Math.round(current))+'%');
      if(save){prefs.botShare=current;persist();}
    }
    apply(prefs.botShare);
    bar.addEventListener('pointerdown',e=>{
      if(e.button!==0||!e.isPrimary||drag)return;
      e.preventDefault();
      bar.setPointerCapture(e.pointerId);
      bar.classList.add('dragging');
      drag={id:e.pointerId,y:e.clientY,start:current,height:split.clientHeight};
    });
    bar.addEventListener('pointermove',e=>{
      if(drag?.id===e.pointerId&&drag.height)apply(drag.start+100*(e.clientY-drag.y)/drag.height);
    });
    function finish(e){
      if(drag?.id!==e.pointerId)return;
      const cancel=e.type==='pointercancel';
      apply(cancel?drag.start:current,!cancel);
      drag=null;
      bar.classList.remove('dragging');
    }
    for(const type of ['pointerup','pointercancel','lostpointercapture'])bar.addEventListener(type,finish);
    bar.addEventListener('dblclick',()=>apply(30,true));
    bar.addEventListener('keydown',e=>{
      const next={ArrowUp:current-2,ArrowDown:current+2,Home:min,End:max,Enter:30};
      if(!Object.hasOwn(next,e.key))return;
      e.preventDefault();e.stopPropagation();apply(next[e.key],true);
    });
    window.addEventListener('eggist-reset',()=>apply(30));
  }
  function init(){
    initialized=true;
    window.AgentPlan?.init({
      bird,save,refresh,refreshRecords,weeklyUsage,profile,importProjects,account,myAvatar,kanban,
      async accept(w,revision){
        if(!w.reviewAt||!completedRows().some(v=>v.id===w.id&&v.at===w.reviewAt))
          throw Error('工作状态已变化，请刷新后再验收');
        if(!w.external)await save({action:'state',revision,project:w.project,key:w.key,state:'done',reason:'本人已验收'});
        prefs['accepted:'+w.id]=w.reviewAt;persist();syncPlan();
      },
      live(key){return act({dataset:{desk:'live',key}}).catch(fail)},
      message(id,text,projectId){
        changeTab('0');Store.state.sidebarOpen=false;
        if(!text)return window.BotRoom.open(id);
        const linked=project(projectId)?.connected;
        window.BotRoom.open(id,null,linked?'work':'chat',linked?{workProjectId:projectId}:undefined);
        const field=$('#view-bots .br-input');
        if(field&&!field.value){
          field.value=text;field.dispatchEvent(new Event('input',{bubbles:true}));field.focus();
        }
        const picker=$('#view-bots .br-project');
        if(picker&&Array.from(picker.options).some(o=>o.value===projectId))picker.value=projectId;
      },
      inspect(key){const w=work(key);if(w)manage(w);else toast('对话已变化，请刷新','i-message');}
    });
    installDivider();
    $('#view-bots').insertAdjacentHTML('beforebegin','<nav id="tiny-bot-nav" aria-label="小窗对话">'+
      tool('bot-back','','chevron-right','返回上一页')+'<strong id="tiny-bot-name"></strong>'+
      tool('bot-expand','','arrows-diagonal','展开窗口')+'</nav>');
    dialog=document.createElement('dialog');
    dialog.id='desk-dialog';
    document.body.append(dialog);
    dialog.addEventListener('cancel',e=>{if(busy)e.preventDefault();});
    dialog.addEventListener('input',e=>{
      if(e.target.id==='ad-query')search(e.target.value);
    });
    document.addEventListener('contextmenu',e=>{
      const item=e.target.closest('[data-work]');
      if(item && work(item.dataset.work)){e.preventDefault();manage(work(item.dataset.work));}
    });
    document.addEventListener('click',countAwayClick,true);
    document.addEventListener('click',e=>{
      const jump=e.target.closest('.ad-jump');
      if(!jump&&!e.target.closest('button,a,[role=button],[data-nav],[data-action],input,textarea'))return;
      selectedKey=jump?.dataset.key||'';
      for(const el of document.querySelectorAll('.ad-jump[aria-current]'))el.removeAttribute('aria-current');
      if(jump)jump.setAttribute('aria-current','true');
    },true);
    document.addEventListener('click',async e=>{
      if(e.target===dialog && !busy){dialog.close();return;}
      if(tiny&&e.target.closest('.side-nav [data-nav],#project-list button'))void expand();
      const el=e.target.closest('[data-desk]');
      if(!el)return;
      if(el.dataset.desk==='open'||el.dataset.desk==='live'){
        e.preventDefault();
        try{await act(el);}catch(err){fail(err);}
        return;
      }
      if(busy)return;
      if(tiny&&!inTinyChat()&&el.closest('#desk-bots')&&['bot','botwork','botchat','botnew'].includes(el.dataset.desk))
        tinyOrigin={action:el.dataset.desk,key:el.dataset.key};
      e.preventDefault();
      busy=true;el.disabled=true;
      try{await act(el);}catch(err){fail(err);void refresh();}
      finally{busy=false;el.disabled=false;}
    });
    paint();
    if(window.eggistDesk){
      window.eggistDesk.onTiny(applyTiny);
      window.eggistDesk.tiny().then(applyTiny).catch(fail);
    }
    void refreshRecords();
    let lastCheck=0;
    setInterval(()=>{
      if(!activity?.needs?.length&&Date.now()-lastCheck<4900)return;
      lastCheck=Date.now();void refreshActivity();
    },1000);
    document.addEventListener('visibilitychange',refreshActivity);
    const poll=()=>{if(!document.hidden&&!busy&&!dialog.open)void refresh();};
    setInterval(poll,12000);
    setInterval(()=>{
      if(document.hidden||messages||(!planning&&directory))return;
      const root=planning?'#ep-pane .ep-canvas':'#desk-focus';
      for(const time of document.querySelectorAll(root+' time[data-start]'))time.textContent=duration(Number(time.dataset.start));
    },1000);
    let focusTimer;
    window.addEventListener('focus',()=>{
      clearTimeout(focusTimer);
      focusTimer=setTimeout(()=>{if(document.hasFocus()){poll();refreshActivity();}},350);
    });
    window.addEventListener('eggist-reset',()=>{
      document.body.classList.remove('tiny-bot-open');
      tinyOrigin=null;updateVisitButtons();
      prefs={};persist();void refresh();
    });
  }
  return {init,refresh,refreshRecords,bird,profile,avatars,home,boards,locate,expand,importProjects,inTinyChat,showTinyChat,backToBots,
    inspect:(w,b)=>b?handoff(w,b):manage(w),
    roomData:()=>({bots:data.bots,projects:data.projects,marks:data.marks,all,statuses}),paintBots:()=>{
      $('#desk-bots').innerHTML='<header>Bots'+(window.BotTeam?.entry()||'')+tool('profile','','plus','添加 Bot')+'</header>'+data.bots.filter(b=>!window.BotPatrol?.get(b.id)?.deleted).map(botGroup).join('');
    }};
})();
