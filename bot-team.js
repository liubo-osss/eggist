'use strict';
window.BotTeam=(()=>{
  const el=document.createElement('dialog');
  el.id='egg-team';el.setAttribute('aria-label','Bot 群聊与自动化');
  document.body.append(el);
  const $=s=>el.querySelector(s);
  const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const button=(action,text,id='',cls='')=>'<button type="button" class="'+cls+'" data-team="'+action+'" data-id="'+esc(id)+'">'+esc(text)+'</button>';
  const opt=(id,label,current)=>'<option value="'+esc(id)+'"'+(id===current?' selected':'')+'>'+esc(label)+'</option>';
  const check=v=>v?' checked':'';
  const time=t=>new Date(t).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'});
  const names={manual:'仅手动',daily:'每天定时',twice:'每天 12 点和 20 点',dense:'每两小时整点',failed:'Work 执行失败',needs:'Work 等待处理',done:'Work 完成'};
  const status={running:'进行中',failed:'未完成',stopped:'已停止',done:'已完成',interrupted:'服务中断'};
  let data,meta={},tab='groups',id='',seed,epoch=0,pending=false,polling=false,loaded=false;
  const drafts=new Map(),quotes=new Map();
  const group=()=>data.groups.find(g=>g.id===id);
  const people=()=>[...data.bots,...data.roles];
  const who=k=>people().find(b=>b.id===k);
  const name=k=>who(k)?.name||'已停用';
  const face=k=>{
    const b=who(k);
    if(b?.avatar&&AgentDesk.avatars.birds.length)return AgentDesk.bird(b);
    return '<span class="et-face '+(k==='role:con'?'et-con':'')+'">'+esc(b?.name?.[0]||'·')+'</span>';
  };
  const runFor=k=>data.runs.find(r=>r.target===k);
  const badge=n=>n?'<b class="et-dot">'+Math.min(n,99)+'</b>':'';
  const entry=()=>'<button type="button" class="et-entry" data-team-open><svg aria-hidden="true"><use href="#i-message"/></svg>群聊'+badge(meta.counts?.unread||meta.counts?.active||meta.counts?.suggested)+'</button>';
  function sync(d){
    if(meta.scope&&meta.scope!==d.scope){drafts.clear();quotes.clear();data=null;seed=null;id='';tab='groups';if(el.open)el.close();}
    const next={scope:d.scope,counts:d.counts,primary:d.primary};
    if(JSON.stringify(next)!==JSON.stringify(meta)){
      const old=meta.primary;meta=next;
      if((old||'')!==meta.primary&&document.querySelector('#desk-bots [data-team-open]'))AgentDesk.paintBots();
      else{const btn=document.querySelector('[data-team-open]');if(btn)btn.outerHTML=entry();}
    }
  }
  function error(e){
    if(!el.open)return;
    const note=$('.et-error');
    if(note)note.textContent=e.message||'暂时无法连接，请稍后重试';
  }
  async function call(body){
    const result=await BotRoom.request('team',body&&{...body,scope:data.scope});
    sync(result);data=result;return result;
  }
  const main={groups:'群聊',lead:'主智能体',skills:'技能',history:'记录'};
  const trail=[];
  function nav(next,key='',preset,returning=false){
    if(main[next])trail.length=0;
    else if(!returning){
      if(next==='chat'&&tab==='edit'){
        // Saving a new room replaces the form. Editing returns to its room.
        if(trail.at(-1)?.tab==='chat')trail.pop();
      }else trail.push({tab,id,seed,scroll:$('.et-body')?.scrollTop});
    }
    epoch++;tab=next;id=key;seed=preset;draw();
    $(main[tab]&&!returning?'nav .et-on':'[data-team=back]')?.focus({preventScroll:true});
  }
  function back(){
    if(!loaded||main[tab]||!trail.length)return el.close();
    const prev=trail.pop();
    nav(prev.tab,prev.id,prev.seed,true);
    if(prev.scroll&&$('.et-body'))$('.et-body').scrollTop=prev.scroll;
  }
  const hint=text=>'<p class="et-hint">'+esc(text)+'</p>';
  function groups(){
    const p=data.primary;
    return '<div class="et-row"><h3>我的群聊</h3>'+button('new','新建群聊','','et-gold')+'</div>'+
    data.groups.map(g=>{
      const last=g.messages.at(-1),r=runFor(g.id);
      return '<button class="et-room" data-team="chat" data-id="'+g.id+'"><span class="et-stack">'+g.members.slice(0,2).map(face).join('')+
        '</span><span><strong>'+esc(g.name)+'</strong><small>'+esc(r?.status==='running'?r.speaker+' 正在发言':last?(last.name||'我')+' · '+last.text:g.members.map(name).join('、'))+'</small></span>'+
        badge(data.runs.filter(r=>r.target===g.id&&!r.read&&r.status!=='running').length)+'</button>';
    }).join('')+
    '<section class="et-preset"><div class="et-row"><div class="et-stack">'+data.roles.map(b=>face(b.id)).join('')+'</div><strong>支持者 × 批判者</strong></div>'+
    hint('给出一个问题。支持者先提方案，批判者找风险，再由'+(p?name(p):'首位成员')+'总结分歧和下一步。')+
    button('debate','创建辩论群','','et-black')+'</section>'+
    '<section class="et-card"><div class="et-row"><strong>'+(p?esc(name(p))+' · 主智能体':'选择主智能体')+'</strong>'+button('lead',p?'管理':'选择')+'</div>'+
    hint('主持群聊，并从近期工作中提出建议。')+'</section>';
  }
  function editGroup(){
    const g=group()||{members:data.roles.map(x=>x.id),recap:true,rounds:0};
    const ordered=[...g.members.map(who).filter(Boolean),...people().filter(p=>!g.members.includes(p.id))];
    return '<form data-kind="group"><label>群名称<input required name="name" maxlength="50" value="'+esc(g.name||'')+'" placeholder="例如，产品评审"></label>'+
      '<h3>选择 2 至 6 位成员</h3>'+ordered.map(b=>'<label class="et-choice">'+face(b.id)+esc(b.name)+(b.brief?' · 群内角色':'')+
        '<input type="checkbox" name="members" value="'+esc(b.id)+'"'+check(g.members.includes(b.id))+'></label>').join('')+
      '<label>每次讨论<select name="rounds">'+opt(0,'智能分工 · 主持人选人',g.rounds)+[1,2,3].map(n=>opt(n,n+' 轮',g.rounds)).join('')+'</select></label>'+
      '<label class="et-choice">请'+esc(data.primary?name(data.primary):'首位成员')+'总结<input type="checkbox" name="recap"'+check(g.recap)+'></label>'+
      hint('每位成员每轮调用一次 Codex，总结另计。智能分工会由主持人先选 1 至 3 人并派发任务。新成员可参考群内历史，私聊和记忆不会自动带入。')+
      '<div class="et-row">'+(id?button('remove','删除群聊',id,'et-danger'):'')+'<button class="et-gold">保存群聊</button></div></form>';
  }
  function lead(){
    return '<form data-kind="primary"><h3>主智能体</h3>'+hint('作为所有群聊的默认主持人，开启总结时能看到讨论内容。也可以选择只由群成员讨论。')+
      '<div class="et-row"><select name="bot" aria-label="主智能体">'+opt('','由群内首位成员主持',data.primary)+data.bots.map(b=>opt(b.id,b.name,data.primary)).join('')+
      '</select><button class="et-gold">保存</button></div></form>'+
      '<h3>主动建议 '+badge(data.offers.length)+'</h3>'+
      (data.offers.map(o=>'<section class="et-card"><strong>'+esc(o.name)+'</strong>'+hint(o.reason)+
        '<div class="et-row">'+button('dismiss','忽略',o.key)+button('offer','查看并调整',o.key,'et-black')+'</div></section>').join('')||
        hint(data.primary?'暂无新建议。出现重复讨论、近期工作或失败时会在这里提示。':'选定主智能体后可接收建议。'));
  }
  function skills(){
    return '<div class="et-row"><h3>我的技能</h3>'+button('editSkill','新建技能','','et-gold')+'</div>'+
      hint('技能可以在群里复用，也能交给一个 Bot 定时执行。')+
      data.skills.map(s=>{
        const r=runFor(s.id);
        return '<section class="et-card"><div class="et-row">'+face(s.bot)+'<strong>'+esc(s.name)+'</strong>'+button('editSkill','编辑',s.id)+'</div>'+
          hint(name(s.bot)+' · '+names[s.trigger]+(s.trigger==='daily'?' '+s.time:'')+(s.trigger!=='manual'?(s.enabled?' · 已开启':' · 已暂停'):'')+(r?' · 上次'+status[r.status]:''))+
          '<div class="et-row">'+(s.trigger==='manual'?'':button('toggle',s.enabled?'暂停':'启用',s.id))+button('test','试运行',s.id,'et-black')+'</div></section>';
      }).join('')+
      '<section class="et-preset"><strong>从工作简报开始</strong>'+hint('试着用工作标题和状态，生成一份今天最值得关注的事项清单。')+button('digest','使用模板')+'</section>';
  }
  function editSkill(){
    const s=seed||data.skills.find(x=>x.id===id)||{};
    return '<form data-kind="skill"><label>技能名称<input required name="name" maxlength="50" value="'+esc(s.name)+'"></label>'+
      '<label>执行步骤<textarea required name="steps" maxlength="4000" rows="5" placeholder="要检查什么，如何判断，结果如何呈现">'+esc(s.steps)+'</textarea></label>'+
      '<label>执行成员<select required name="bot">'+data.bots.map(b=>opt(b.id,b.name,s.bot||data.primary)).join('')+'</select></label>'+
      '<label>运行方式<select name="trigger">'+Object.entries(names).map(([k,v])=>opt(k,v,s.trigger)).join('')+'</select></label>'+
      '<label data-clock>本地时间<input name="time" type="time" required value="'+esc(s.time||'12:00')+'"></label>'+
      '<label class="et-choice">附带近期 Work 标题和状态<input type="checkbox" name="source"'+check(s.source)+'></label>'+
      '<label class="et-choice" data-enable>开启自动运行<input type="checkbox" name="enabled"'+check(s.enabled)+'></label>'+
      hint('使用本机 Codex 额度，仅生成文字。服务运行时按本地时间或同步到的新变化触发。不会替你批准、改文件或发消息。')+
      '<div class="et-row">'+(id?button('remove','删除技能',id,'et-danger'):'')+'<button class="et-gold">保存技能</button></div></form>';
  }
  function changes(){
    const f=$('form[data-kind=skill]');if(!f)return;
    const k=f.elements.trigger.value;
    $('[data-clock]').hidden=k!=='daily';$('[data-enable]').hidden=k==='manual';
    f.elements.source.disabled=['failed','needs','done'].includes(k);
    if(f.elements.source.disabled)f.elements.source.checked=true;
  }
  function live(r){
    return '<div class="et-live" role="status"><span class="et-pulse"></span>'+esc(r.speaker||'正在连接')+' · '+(r.routing?'正在安排分工':r.summary?'正在总结':r.partial?'正在回复':'正在准备回复')+' '+(r.step||1)+' / '+(r.total||1)+' <small data-start="'+(r.since||r.at)+'"></small>'+
      (r.partial?'<p>'+esc(r.partial)+'</p>':'')+'</div>';
  }
  function history(){
    return '<div class="et-row"><h3>运行记录</h3>'+button('read','全部已读')+'</div>'+
    (data.runs.map(r=>'<section class="et-card"><div class="et-row"><strong>'+esc(r.name)+'</strong>'+esc(status[r.status])+'</div>'+
      hint(time(r.at)+(r.auto?' · 自动触发':r.kind==='skill'?' · 试运行':' · 群聊'))+
      (r.status==='running'?live(r)+button('stop','停止',r.id):r.error?hint(r.error):'')+
      (r.kind==='group'?button('chat','回到群聊',r.target):'<div class="et-output">'+esc(r.output)+'</div>')+'</section>').join('')||hint('试运行或开始讨论后，结果会出现在这里。'));
  }
  function feed(){
    const g=group(),r=runFor(id);
    const messages=g.messages.map(m=>{
      const own=m.by==='user';
      return '<article class="'+(own?'et-own':m.summary?'et-summary':'')+'">'+(own?'':face(m.by))+
        '<div><div class="et-author"><strong>'+esc(m.name||'我')+'</strong>'+(m.route?'分工':m.summary?'总结':m.round?'第 '+m.round+' 轮':esc(m.skill))+
        '<small>'+time(m.at)+'</small>'+button('quote',own?'引用':'回复',m.id)+'</div>'+
        (m.quote?'<blockquote>'+esc(m.quote.name+' · '+m.quote.text)+'</blockquote>':'')+
        '<div class="et-text">'+esc(m.text)+'</div></div></article>';
    }).join('');
    return (messages||'<section class="et-start"><div class="et-stack">'+g.members.map(face).join('')+'</div><h3>'+esc(g.name)+'</h3>'+
      hint('说出一个问题，或点名字单独提问。回复某条发言时由那位成员作答。')+button('sample','试试一个讨论题')+'</section>')+
      (r?.status==='running'?live(r):r&&r.status!=='done'?hint(r.error||status[r.status])+button('retry','重新编辑'):'');
  }
  function room(){
    const g=group(),r=runFor(id),busy=r?.status==='running';
    const works=AgentDesk.roomData().all||[];
    return '<div class="et-members">'+g.members.map(k=>button('mention','@'+name(k),k)).join('')+button('mention','@全体','all')+'</div>'+
      '<div class="et-stream">'+feed()+'</div><form class="et-compose" data-kind="send">'+
      '<div class="et-tools"><select aria-label="引用 Work" data-work>'+opt('','引用 Work')+works.slice(0,250).map(w=>opt(w.key,w.group+' / '+w.title)).join('')+'</select>'+
      (!busy?'<select aria-label="使用技能" name="skill">'+opt('','使用技能')+data.skills.map(s=>opt(s.id,s.name,drafts.get(id)?.skill)).join('')+'</select>'+(g.messages.length?button('summary','总结')+button('saveMethod','存为技能'):''):'')+'</div>'+
      '<div class="et-quote"></div><textarea name="text" rows="2" required maxlength="8000" placeholder="'+(busy?'补充给下一位发言者':'发消息，或 @ 一位成员')+'">'+esc(drafts.get(id)?.text)+'</textarea>'+
      '<div class="et-row"><small>'+(busy?'补充将从下一次回复生效':(g.rounds?g.rounds+' 轮':'智能分工')+((g.recap||!g.rounds)?' · '+esc(name(data.primary||g.members[0]))+'主持':'')+' · 只读')+'</small>'+
      (busy?button('stop','停止',r.id):'')+'<button class="et-gold">'+(busy?'补充':'发送')+'</button></div></form>';
  }
  function quote(){
    const q=quotes.get(id);
    $('.et-quote').innerHTML=q?'<span>'+esc((q.name||'我')+' · '+q.text.slice(0,60))+'</span>'+button('unquote','取消'):'';
  }
  function draw(){
    if(!el.open||!data)return;
    if(tab==='chat'&&!group()){tab='groups';id='';trail.length=0;}
    const title=main[tab]?'Bot 群聊':tab==='chat'?group().name:tab==='edit'?'群聊设置':tab==='test'?'试运行':'技能设置';
    const pages={groups,lead,skills,history,chat:room,edit:editGroup,skill:editSkill,test:()=>'<form data-kind="run"><h3>'+esc(data.skills.find(s=>s.id===id)?.name)+'</h3><label>补充材料（可选）<textarea name="text" maxlength="8000" rows="6"></textarea></label>'+hint('将调用一次 Codex，结果保存在运行记录。')+'<button class="et-gold">开始试运行</button></form>'};
    el.innerHTML='<header>'+button('back','返回')+'<strong>'+esc(title)+'</strong>'+
      (tab==='chat'?button('edit','设置'):'')+button('close','关闭')+'</header>'+
      (main[tab]?'<nav>'+Object.entries(main).map(([k,v])=>button(k,v+(k==='lead'&&data.offers.length?' · '+data.offers.length:k==='history'&&data.counts.unread?' · '+data.counts.unread:''),'',k===tab?'et-on':'')).join('')+'</nav>':'')+
      '<div class="et-error" role="alert"></div><div class="'+(tab==='chat'?'et-chat':'et-body')+'">'+pages[tab]()+'</div>';
    changes();
    if(tab==='chat'){quote();const stream=$('.et-stream');stream.scrollTop=stream.scrollHeight;}
  }
  async function change(body,next,key){
    if(pending)return;
    const prev=epoch;pending=true;
    try{
      const result=await call(body);
      if(prev!==epoch)return;
      if(['send','add'].includes(body.action)){drafts.delete(id);quotes.delete(id);}
      if(next)nav(next,key==='created'?result.groups[0].id:key);
      else draw();
    }finally{pending=false;}
  }
  function put(text,append=false){
    const box=$('.et-compose textarea');
    box.value=(append?box.value:'')+text;box.dispatchEvent(new Event('input',{bubbles:true}));box.focus();
  }
  async function act(a,k){
    if(a==='close')return el.close();
    if(a==='back')return back();
    if(a==='retryLoad')return open();
    if(pending)return;
    if(['groups','lead','skills','history','chat'].includes(a)){
      nav(a,k);
      if(a==='chat'&&data.runs.some(r=>r.target===k&&r.status!=='running'&&!r.read))await change({action:'read',id:k});
      return;
    }
    const s=data.skills.find(s=>s.id===k);
    switch(a){
      case 'new':return nav('edit');
      case 'edit':return nav('edit',id);
      case 'debate':return change({action:'group',name:'支持者与批判者',members:data.roles.map(b=>b.id),rounds:1,recap:true},'chat','created');
      case 'sample':return put('我们要不要先做一个最小版本，让 10 位用户试用？请评估收益、风险和停止条件。');
      case 'mention':return put('@'+(k==='all'?'全体':name(k))+' '+$('.et-compose textarea').value);
      case 'quote':quotes.set(id,group().messages.find(m=>m.id===k));quote();return $('.et-compose textarea').focus();
      case 'unquote':quotes.delete(id);return quote();
      case 'summary':return change({action:a,id});
      case 'saveMethod':{
        const g=group();
        const roles=g.members.map(k=>name(k)+' · '+(who(k)?.brief||'结合职责提出意见'));
        return nav('skill','',{name:(g.name+'评审').slice(0,50),steps:'围绕用户提供的材料，按以下分工逐项检查。\n'+roles.join('\n')+'\n汇总已达成的共识、仍有分歧的问题和可验证的下一步。',source:false,trigger:'manual'});
      }
      case 'retry':return put(group().messages.findLast(m=>m.by==='user')?.text||'');
      case 'editSkill':return nav('skill',k);
      case 'test':return nav('test',k);
      case 'digest':return nav('skill','',{name:'工作简报',steps:'按需要我处理、进行中、已完成汇总，列出优先级最高的三件事。',source:true,trigger:'twice'});
      case 'offer':{
        const o=data.offers.find(o=>o.key===k);
        return nav('skill','',{...o,source:o.trigger!=='manual',offer:k});
      }
      case 'toggle':return change({...s,action:'skill',offer:undefined,enabled:!s.enabled});
      case 'remove':if(!confirm('删除这项内容和相关记录？删除后无法恢复。'))return;
        return change({action:a,id:k},tab==='edit'?'groups':'skills');
      case 'stop':case 'read':case 'dismiss':return change({action:a,id:k});
    }
  }
  el.addEventListener('click',e=>{
    const btn=e.target.closest('[data-team]');
    if(btn)act(btn.dataset.team,btn.dataset.id).catch(error);
  });
  el.addEventListener('input',e=>{
    const f=e.target.closest('.et-compose');
    if(f)drafts.set(id,{text:f.elements.text.value,skill:f.elements.skill?.value});
  });
  el.addEventListener('change',async e=>{
    changes();
    if(!e.target.matches('[data-work]')||!e.target.value)return;
    const key=e.target.value,prev=epoch;e.target.value='';
    try{
      const r=await BotRoom.request('team?'+new URLSearchParams({scope:data.scope,preview:key}));
      if(prev===epoch&&r.scope===data.scope){put('\n'+r.text+'\n',true);$('.et-error').textContent='已放入草稿，检查内容后再发送。';}
    }catch(e){error(e);}
  });
  el.addEventListener('keydown',e=>{
    if(e.target.matches('.et-compose textarea')&&e.key==='Enter'&&!e.isComposing&&!e.shiftKey&&!e.ctrlKey){
      e.preventDefault();e.target.form.requestSubmit();
    }
  });
  el.addEventListener('submit',e=>{
    e.preventDefault();
    if(pending)return;
    const f=e.target,form=new FormData(f),kind=f.dataset.kind;
    const body={action:kind,...Object.fromEntries(form),id};
    if(kind==='primary')body.id=body.bot;
    if(kind==='group')Object.assign(body,{members:form.getAll('members'),rounds:Number(body.rounds),recap:form.has('recap')});
    if(kind==='skill')Object.assign(body,{source:f.elements.source.checked,enabled:form.has('enabled'),offer:seed?.offer});
    if(kind==='send'){
      body.action=runFor(id)?.status==='running'?'add':'send';body.reply=quotes.get(id)?.id;
      $('.et-error').textContent='正在发送…';
    }
    change(body,({group:'chat',skill:'skills',run:'history'})[kind],kind==='group'?(id||'created'):'').catch(error);
  });
  async function open(){
    const n=++epoch;
    if(!el.open)el.showModal();
    loaded=false;trail.length=0;
    el.innerHTML='<header>'+button('back','返回')+'<strong>Bot 群聊</strong>'+button('close','关闭')+'</header><div class="et-error" role="alert">正在连接…</div>'+button('retryLoad','重新连接');
    $('[data-team=back]').focus();
    try{await call();if(epoch===n){loaded=true;nav('groups');}}catch(e){error(e);}
  }
  document.addEventListener('click',e=>{if(e.target.closest('[data-team-open]'))void open();});
  el.addEventListener('cancel',e=>{e.preventDefault();back();});
  el.addEventListener('keydown',e=>{
    if(e.key==='Escape')e.stopPropagation();
    if(e.altKey&&e.key==='ArrowLeft'){e.preventDefault();e.stopPropagation();if(!e.repeat)back();}
  });
  el.addEventListener('close',()=>{
    if(el.open)return;
    epoch++;loaded=false;trail.length=0;el.replaceChildren();
    document.querySelector('[data-team-open]')?.focus({preventScroll:true});
  });
  async function refresh(){
    if(polling||pending||document.hidden)return;
    polling=true;
    const n=epoch;
    try{
      if(!el.open){
        const d=await BotRoom.request('team?brief=1');if(n===epoch&&!el.open)sync(d);return;
      }
      if(!loaded)return;
      const d=await BotRoom.request('team');
      if(n!==epoch||pending)return;
      const old=data,wasRunning=runFor(id)?.status==='running';
      sync(d);if(n!==epoch||!el.open)return;
      data=d;
      if(tab==='chat'&&group()&&wasRunning===(runFor(id)?.status==='running')){
        const stream=$('.et-stream'),bottom=stream.scrollHeight-stream.scrollTop-stream.clientHeight<65;
        if(JSON.stringify(old.runs)!==JSON.stringify(d.runs)||old.groups.find(g=>g.id===id)?.messages.length!==group().messages.length){
          stream.innerHTML=feed();if(bottom)stream.scrollTop=stream.scrollHeight;
        }
      }else if(tab==='chat'||['history','groups','lead','skills'].includes(tab)&&!el.querySelector('select:focus')&&JSON.stringify(old.runs)!==JSON.stringify(d.runs)){
        const y=$('.et-body')?.scrollTop,focused=document.activeElement?.matches('.et-compose textarea');
        draw();if(y&&$('.et-body'))$('.et-body').scrollTop=y;if(focused)$('.et-compose textarea')?.focus();
      }
    }catch(e){error(e);}finally{polling=false;}
  }
  let seconds=0;
  setInterval(()=>{
    const spin=$('[data-start]');if(spin)spin.textContent=Math.max(0,Math.floor((Date.now()-Number(spin.dataset.start))/1000))+' 秒';
    seconds++;
    if(seconds===2||seconds%(meta.counts?.active?(el.open?1:5):el.open?10:30)===0)void refresh();
  },1000);
  return {entry,primary:()=>meta.primary};
})();
