window.BotRoom=(()=>{
  'use strict';
  const root=document.getElementById('view-bots');
  const $=s=>root.querySelector(s);
  const desk=()=>window.AgentDesk.roomData();
  const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const button=(act,label,key='',cls='')=>'<button type="button" class="'+cls+'" data-br="'+act+'" data-id="'+esc(key)+'">'+esc(label)+'</button>';
  const action=(act,label,key,bot='')=>'<button type="button" data-desk="'+act+'" data-key="'+esc(key)+'" data-bot="'+esc(bot)+'">'+esc(label)+'</button>';
  const labels={starting:'正在启动',running:'进行中',stopping:'正在停止',approval:'等你确认',reconciling:'结果待核实',completed:'已回复',interrupted:'已停止',failed:'执行失败',idle:'待开始'};
  const active=s=>['starting','running','stopping','approval','reconciling'].includes(s);
  const agent=id=>desk().bots.find(b=>b.id===id);
  const work=key=>desk().all.find(w=>w.key===key);
  const avatar=b=>window.AgentDesk.bird(b);
  const base=(location.protocol==='file:'?'http://localhost:41783':'')+'/bots/';
  const voice=window.BotVoice?.({root,warn,scope:()=>scope,room:()=>isHere()});
  const jobs=new Map(),drafts=new Map(),projectsInScope=new Set();
  let rooms=[],current,scope='',version=0,fetchId=0,appliedId=0,loaded=false,polling=false,catalog=[];
  async function request(name,body,stream=false){
    const response=await fetch(base+name,{cache:'no-store',...(body&&{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}),
      ...(!stream&&{signal:AbortSignal.timeout(30000)})});
    if(!response.ok){
      const data=await response.json().catch(()=>({}));
      throw Object.assign(Error(data.message||'Bot 服务暂不可用'),{status:response.status});
    }
    return stream?response:response.json();
  }
  const isHere=()=>shellState.view==='bots'&&current;
  window.addEventListener('DOMContentLoaded',()=>void refreshRooms(true).catch(()=>{}),{once:true});
  const keyFor=c=>c.projectId||[c.bot,c.mode,c.workProjectId||'',c.source?.key||''].join(':');
  function badge(id){
    const mine=rooms.filter(r=>r.bot===id);
    if(mine.some(r=>r.status==='approval'))return {state:'needs',text:'等你确认'};
    const entry=window.BotProfile?.get(id);
    if(entry&&!entry.config.enabled)return {state:'idle',text:'已停用'};
    if(mine.some(r=>active(r.status)))return {state:'running',text:'跟进中'};
    return null;
  }
  function errorHTML(e){
    const text=String(e?.message||e||'');
    return text.length>150||/^[{[]|\n\s*at /.test(text)?
      '<details><summary>操作未完成，查看错误详情</summary><pre>'+esc(text)+'</pre></details>':esc(text);
  }
  function warn(e){if($('.br-error'))$('.br-error').innerHTML=errorHTML(e);}
  const transient=e=>e instanceof TypeError||e?.name==='TimeoutError'||[408,502,503,504].includes(e?.status);
  const backoff=[1000,2000,4000,8000,16000];
  // Re-read confirmed state. Never replay a turn, approval or interruption.
  function reconnect(c){
    if(!c||c!==current||c.retryTimer||c.sending)return;
    c.loading=false;c.unavailable=true;
    const attempt=c.retryCount||0,stamp=version;
    if(attempt>=backoff.length){
      warn('自动重连 5/5 未成功，请检查网络后重试。');controls();return;
    }
    c.retryCount=attempt+1;
    warn('');
    c.retryTimer=setTimeout(()=>{
      c.retryTimer=null;
      if(c!==current||version!==stamp)return;
      c.loading=true;void load(stamp);
    },backoff[attempt]);
    controls();
  }
  function cancelRetry(c){
    if(!c)return;
    clearTimeout(c.retryTimer);c.retryTimer=null;c.retryCount=0;
  }
  window.addEventListener('online',()=>{
    const c=current;
    if(!c?.retryTimer||c.loading)return;
    clearTimeout(c.retryTimer);c.retryTimer=null;c.loading=true;void load(version);
  });
  function assigned(){
    const id=current.bot;
    return desk().all.filter(w=>projectsInScope.has(w.project)&&(w.owner?.id===id||desk().marks[w.key]?.participants?.includes(id)));
  }
  function description(w){
    const m=desk().marks[w.key];
    return m?.pending?'排队待核实':m?.queuedStamp===w.stamp?'已提交队列':w.failed?'执行失败':w.state==='idle'?(w.result?'已回复':'最近对话'):desk().statuses[w.state];
  }
  function sync(){
    if(!isHere()||!$('.br-list'))return;
    const b=agent(current.bot);
    if(!b)return;
    const picture=window.AgentDesk.avatars.resolve(b.avatar);
    const color=window.AgentDesk.avatars.color(b.avatar,b.avatarColor);
    const signature=picture.id+color;
    if(root.dataset.picture!==signature){
      root.dataset.picture=signature;
      for(const img of root.querySelectorAll('.br-intro > .ad-bird,.msg-avatar > .ad-bird')){
        img.src=picture.src;
        img.style.backgroundColor=color;
      }
    }
    root.setAttribute('aria-label',b.name+' · '+(current.mode==='assist'?'项目复核':'项目工作'));
    if(AgentDesk.inTinyChat())AgentDesk.showTinyChat(b);
    const picker=$('.br-project');
    if(picker&&!current.sending){
      const selected=picker.value||current.workProjectId;
      const projects=desk().projects.filter(p=>p.connected&&projectsInScope.has(p.id));
      const options='<option value="">选择项目</option>'+projects.map(p=>'<option value="'+esc(p.id)+'">'+esc(p.name)+'</option>').join('');
      if(picker.innerHTML!==options){
        picker.innerHTML=options;
        if(projects.some(p=>p.id===selected))picker.value=selected;
      }
      $('.br-target [data-desk=import]').hidden=projects.length>0;
    }
    const mine=rooms.filter(r=>r.bot===b.id);
    const others=assigned().filter(w=>!mine.some(r=>r.key===w.key||r.sourceKey===w.key));
    const rows=mine.map(r=>({id:r.projectId,title:r.name,group:r.group,role:r.mode==='assist'?'协助':'执行',state:r.status,
      label:labels[r.status],at:r.at,key:r.key,managed:true,sourceKey:r.sourceKey})).concat(others.map(w=>({
      id:w.key,key:w.key,title:w.title,group:w.group,role:w.owner?.id===b.id?'负责':'参与',state:w.state,label:description(w),at:w.updatedAt<1e11?w.updatedAt*1000:w.updatedAt
    })));
    const priority=row=>['approval','needs','failed'].includes(row.state)?2:active(row.state)?1:0;
    rows.sort((a,b)=>priority(b)-priority(a)||b.at-a.at);
    const query=$('.br-find').value.trim().toLowerCase();
    const visible=rows.filter(r=>(r.title+' '+r.group+' '+r.label).toLowerCase().includes(query));
    $('.br-count').textContent=new Set(rows.map(r=>r.sourceKey||r.key)).size;
    const html=visible.map(r=>'<div class="br-row" '+(current.projectId===r.id?'data-selected="yes"':'')+'>'+
      '<button type="button" data-br="'+(r.managed?'room':'detail')+'" data-id="'+esc(r.id)+'"><small>'+esc(r.group)+' · '+r.role+'</small>'+
      '<strong>'+esc(r.title)+'</strong><span class="br-state br-'+esc(r.state)+'">'+esc(r.label)+'</span></button>'+
      (work(r.key)?action('manage','管理',r.key):'')+'</div>').join('');
    const list=$('.br-list');
    const out=html||'<p class="br-muted">'+(query?'没有匹配的工作':'还没有工作。可以从已有对话交接，或选择项目开始新工作。')+'</p>';
    if(list.innerHTML!==out)list.innerHTML=out;
  }
  function drawImages(){
    $('.br-files').innerHTML=(current.images||[]).map((f,i)=>button('remove-image','移除 '+f.name,String(i))).join('');
  }
  function sent(c){
    c.images=(c.images||[]).filter(f=>!c.sentImages.includes(f));
    if(c===current)drawImages();
  }
  function remember(){
    voice?.cancel();
    cancelRetry(current);
    if(current&&$('.br-input'))drafts.set(keyFor(current),$('.br-input').value);
  }
  async function findRoom(key){
    await refreshRooms();
    const room=rooms.find(r=>r.key===key);
    if(!room)throw Error('这个工作当前不可用，请核对 Codex 账号及项目关联');
    return room;
  }
  function open(bot,source,mode='work',room){
    remember();
    if(!agent(bot)||!['work','assist'].includes(mode))return;
    current={...room,bot,mode,source,draftId:crypto.randomUUID()};
    if(source)current.workProjectId=source.project;
    setView('bots');
    AgentDesk.showTinyChat(agent(bot));
    if(root.dataset.token!==current.draftId)resume();
  }
  function resume(){
    if(!current){
      const bot=desk().bots[0];
      if(!bot){root.textContent='请从左栏选择 Bot';return;}
      current={bot:bot.id,mode:'work',draftId:crypto.randomUUID()};
    }
    if(root.dataset.token===current.draftId&&$('.br-input')){sync();return;}
    mount();
  }
  function switchTo(next){
    remember();current={...next,draftId:crypto.randomUUID()};mount();
  }
  function mount(){
    const c=current,b=agent(c.bot);
    if(!b)return;
    const newWork=c.mode==='work'&&!c.projectId&&!c.source;
    const source=c.source||work(c.sourceKey);
    const target=desk().projects.find(p=>p.id===c.workProjectId);
    const stamp=++version;
    root.dataset.token=c.draftId;
    root.classList.remove('br-show-list');
    root.innerHTML='<div class="br-layout"><main class="br-chat">'+
      '<div class="br-target">'+(newWork?'<label>执行项目 <select aria-label="执行项目" class="br-project"></select></label>'+action('import','导入项目',''):
        '<strong>'+esc((c.group||target?.name||'原项目')+' / '+(c.name||source?.title||''))+'</strong>')+
        (source?action('manage','原工作',source.key):'')+'</div>'+
      '<div class="br-scroll"><div class="br-feed chat-thread"></div><div class="br-live chat-thread" aria-live="polite"></div><div class="br-pulse chat-thread" hidden></div><div class="br-handoff"></div></div>'+
      '<div class="br-bottom"><div class="br-asks"></div><div class="br-reconnect" role="status" aria-live="polite" hidden></div><div role="alert" class="br-error"></div>'+
      '<div class="br-starters"><button type="button" class="br-sidebar" data-action="toggle-sidebar" aria-controls="sidebar">侧栏</button>'+
      button('list','工作列表','','br-mobile')+'<span class="br-progress" role="status"></span></div>'+
      '<div popover id="br-options" role="group" aria-label="工作与附件">'+button('choose','交接已有工作')+button('new','新建工作')+
      button('attach','添加图片')+'</div><input class="br-upload" hidden type="file" multiple accept="image/png,image/jpeg,image/webp,image/gif"><div class="br-files"></div>'+
      '<form class="br-compose"><textarea class="br-input" rows="1" maxlength="40000" aria-label="发给 '+esc(b.name)+'" placeholder="'+esc(c.mode==='assist'?'说明希望复核的内容…':'描述任务、交付物与验收条件…')+'"></textarea>'+
      '<div class="br-bar"><button type="button" class="br-more" popovertarget="br-options" title="工作与附件" aria-label="工作与附件"><svg aria-hidden="true"><use href="#i-plus"/></svg></button><select class="br-model" aria-label="模型"><option value="">Codex 默认模型</option></select>'+
      '<div class="br-actions"><div class="br-send"></div></div></div>'+
      (c.mode==='work'?'<label class="br-access">执行权限<select class="br-permission" aria-label="执行权限"><option value="read-only">只读</option><option value="workspace-write">可修改项目</option></select></label>':'')+
      '</form></div></main>'+
      '<aside class="br-aside"><div class="br-aside-top"><h3>我的工作 <span class="br-count"></span></h3>'+button('new','新建')+button('list','返回','','br-mobile')+'</div>'+
      '<input class="br-find" type="search" placeholder="搜索工作或项目" aria-label="搜索工作或项目"><div class="br-list"></div></aside></div>';
    const input=$('.br-input');
    const options=$('#br-options');
    if(c.mode!=='work')options.insertAdjacentHTML('beforeend','<small>当前权限 · 只读</small>');
    options.addEventListener('click',event=>{
      if(event.target.closest('button'))options.hidePopover();
    });
    voice?.mount(input);
    drawImages();
    $('.br-upload').onchange=async e=>{
      const files=[...e.target.files];e.target.value='';
      try{
        for(const file of files){
          if(c!==current)return;
          if(!/^image\/(png|jpeg|webp|gif)$/.test(file.type)||file.size>4400000||(c.images||[]).length>=8)
            throw Error('仅支持 PNG、JPEG、WebP、GIF，最多 8 张，总大小不超过 4 MB');
          const dataUrl=await new Promise((resolve,reject)=>{
            const reader=new FileReader();
            reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(Error('图片读取失败'));
            reader.readAsDataURL(file);
          });
          if(c!==current)return;
          if((c.images||[]).reduce((n,f)=>n+f.dataUrl.length,dataUrl.length)>6000000)throw Error('图片总大小超过限制');
          (c.images||=[]).push({dataUrl,name:file.name});drawImages();
        }
      }catch(err){if(c===current)warn(err);}
    };
    const intent=c.mode==='assist'?'请独立复核以下工作，列出风险、验证证据与下一步建议。':'请接手这项工作，核对项目现状后继续执行，汇报结果与待确认事项。';
    const previous=rooms.find(r=>r.key===source?.key)?.report||source?.text;
    input.value=drafts.get(keyFor(c))??(c.source?intent+'\n\n原工作：'+source.title+'\n最近摘要（仅作参考）：'+(previous||'暂无，请补充需要处理的文件或结果。'):'');
    input.onkeydown=e=>{
      if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing&&e.keyCode!==229){
        e.preventDefault();if(!$('.br-submit')?.disabled&&$('.br-submit'))$('.br-compose').requestSubmit();
      }
    };
    const picker=$('.br-project');
    if(picker)picker.onchange=()=>{c.workProjectId=picker.value;};
    $('.br-find').oninput=sync;
    $('.br-compose').onsubmit=e=>{e.preventDefault();void send();};
    sync();
    c.loading=true;
    if(!c.projectId)renderLog([],false);
    controls();
    void load(stamp);
    if(!catalog.length)request('models').then(r=>{catalog=r.data;if(stamp===version)models();}).catch(()=>{});
    else models();
  }
  function models(){
    $('.br-model').innerHTML='<option value="">Codex 默认模型</option>'+catalog.map(m=>'<option value="'+esc(m.id)+'">'+esc(m.name)+'</option>').join('');
  }
  const address=c=>new URLSearchParams({projectId:c.projectId,threadId:c.threadId});
  async function refreshRooms(open=false){
    const id=++fetchId;
    const response=await request(open?'list?open=1':'list');
    if(id<=appliedId)return;
    appliedId=id;
    projectsInScope.clear();
    for(const project of response.projects)projectsInScope.add(project);
    if(scope&&scope!==response.scope){
      voice?.cancel();
      window.BotProfile?.update(response);
      drafts.clear();catalog=[];jobs.clear();rooms=[];scope=response.scope;
      if(current){current=null;version++;root.replaceChildren();root.textContent='Codex 账号已变化，请从左栏重新选择 Bot。';}
      AgentDesk.paintBots();
      return;
    }
    scope=response.scope;rooms=response.rooms.filter(r=>['work','assist'].includes(r.mode));loaded=true;
    const previous=current&&window.BotProfile?.get(current.bot)?.config;
    window.BotProfile?.update(response);
    const next=current&&window.BotProfile?.get(current.bot)?.config;
    if(current&&(previous?.enabled!==next?.enabled||previous?.readOnly!==next?.readOnly))controls();
    AgentDesk.paintBots();sync();
  }
  async function readStatus(c){
    const timing=await request('timing?'+address(c));
    if(!Object.hasOwn(labels,timing?.status))throw Error('暂时无法核对这轮对话的状态，请稍后重试');
    return timing.status;
  }
  async function load(stamp){
    const c=current;
    try{
      await refreshRooms(true);
      if(stamp!==version)return;
      const recovered=c.recoverRun&&rooms.find(r=>r.runId===c.recoverRun&&r.bot===c.bot);
      const r=recovered||rooms.find(r=>r.projectId===c.projectId&&r.bot===c.bot&&r.mode===c.mode);
      if(recovered&&$('.br-input').value===c.prompt&&c.awaitingReceipt){
        $('.br-input').value='';drafts.delete(keyFor(c));sent(c);
      }
      if(r)Object.assign(c,r);
      else if(c.projectId||c.workProjectId&&!projectsInScope.has(c.workProjectId))throw Error('工作项目已断开或已切换账号，请重新选择');
      if(c.threadId){
        const result=await request('thread?'+address(c));
        if(stamp!==version)return;
        c.cursor=result.nextCursor;c.history=result.thread.messages||[];
        if(result.thread.activeRun){
          Object.assign(c,result.thread.activeRun);
          c.activity=activities[c.activityKind]||'';
          const live=jobs.get(c.runId);
          if(live)Object.assign(c,{parts:live.parts,activity:live.activity,started:live.started,observed:live.observed});
        }
        else if(active(c.status))c.status=await readStatus(c);
        if(stamp!==version)return;
        if(c.status==='approval')await approvals(c);
        else clearRequests(c);
      }
      if(stamp!==version)return;
      if(c.recoverRun&&!recovered&&c.awaitingReceipt&&c.retryCount<backoff.length){
        reconnect(c);return;
      }
      if(c.retryCount||c.recoverRun)warn(c.recoverRun&&!recovered?'未查到本次发送记录，请核对后再发送。':'');
      cancelRetry(c);c.recoverRun=null;c.awaitingReceipt=false;
      renderLog(c.history||[],true);
      sync();
      c.loading=false;c.unavailable=false;
    }catch(e){
      if(stamp!==version)return;
      if(transient(e)){reconnect(c);return;}
      cancelRetry(c);warn(e);c.unavailable=true;c.loading=false;
    }
    if(stamp===version)controls();
  }
  function row(role,content){
    if(role==='user')return '<div class="msg user br-message br-user"><div class="msg-body">'+content+'</div></div>';
    const b=agent(current.bot);
    return '<div class="msg ai br-message br-assistant"><span class="msg-avatar">'+avatar(b)+'</span>'+
      '<div class="msg-body"><div class="msg-meta"><b>'+esc(b.name)+'</b></div><div class="msg-text">'+content+'</div></div></div>';
  }
  const activities={command:'正在执行命令',file:'正在修改文件',mcp:'正在调用工具',tool:'正在调用工具',search:'正在搜索网页',
    reasoning:'正在思考',activity:'正在处理',plan:'正在更新计划',image:'正在处理图片',message:'正在回复'};
  const partsHTML=parts=>ContentUI.parts(parts,text=>mdToHtml(text));
  function message(m){
    if(m.role==='user')return row('user',esc(m.text)+messageFilesHTML(m));
    const html=partsHTML(m.parts)||
      (m.text?mdToHtml(m.text):'');
    const note=m.error?errorHTML(m.error):m.phase==='正在生成'?'':esc(m.phase);
    return html||note?row('assistant',html+(note?'<div class="br-muted">'+note+'</div>':'')):'';
  }
  function renderLog(history,scroll){
    const c=current,b=agent(c.bot);
    const html=history.map(m=>message(m)).join('');
    const intro=c.mode==='assist'?'只读复核在新的 Codex Work 中执行，保留原工作负责人。':
      c.source?'将下方摘要发送到同项目的新对话，并由 '+b.name+' 负责。请确认原工作已停下，再选择执行权限。':'选择项目后，这项工作将使用独立的 Codex 对话。请在发送前核对权限。';
    $('.br-live').replaceChildren();
    $('.br-feed').innerHTML=(c.cursor?button('earlier','查看更早的消息'):'')+(html||
      '<div class="br-intro">'+avatar(b)+'<h2>'+esc(c.mode==='assist'?'请 '+b.name+' 协助复核':'交给 '+b.name+' 的新工作')+'</h2><p>'+esc(intro)+'</p></div>');
    if(active(c.status)&&c.parts?.size)$('.br-live').innerHTML=message({parts:[...c.parts.values()]});
    if(scroll)bottom();
  }
  function bottom(){const el=$('.br-scroll');if(el)el.scrollTop=el.scrollHeight;}
  function progress(){
    const c=current,box=$('.br-pulse');
    if(!box||!c)return;
    const show=!c.unavailable&&!c.loading&&c.status!=='approval'&&
      (active(c.status)||c.sending&&!c.status);
    if(!show){box.hidden=true;return;}
    const now=Date.now();
    c.started ||= now;
    const elapsed=Math.max(0,Math.floor((now-c.started)/1000));
    const seconds=elapsed<60?elapsed+' 秒':Math.floor(elapsed/60)+' 分 '+elapsed%60+' 秒';
    const quiet=now-(c.observed||c.started)>30000;
    const label=c.status==='reconciling'?'连接待核对':c.status==='stopping'?'正在停止':
      !c.status?'正在提交':c.status==='starting'?'正在连接 Codex':c.activity||'正在思考';
    const scroll=$('.br-scroll'),stick=scroll.scrollHeight-scroll.scrollTop-scroll.clientHeight<80;
    if(!box.firstChild)box.innerHTML='<div><span class="br-pulse-label" role="status"></span><small></small></div>';
    box.hidden=false;
    const title=box.querySelector('span');
    if(title.textContent!==label)title.textContent=label;
    const steps=c.parts?[...c.parts.values()].filter(p=>['command','mcp','tool','search','file'].includes(p.kind)).length:0;
    box.querySelector('small').textContent=(quiet?'暂未收到新进展 · ':'')+(steps?'已完成 '+steps+' 步 · ':'')+seconds;
    if(stick)bottom();
  }
  setInterval(()=>{if(isHere()&&!document.hidden)progress();},1000);
  function controls(){
    const c=current;
    if(!c||!$('.br-send'))return;
    progress();
    const running=active(c.status)||c.sending;
    voice?.disable(!!(running||c.loading||c.unavailable||!scope));
    $('.br-progress').textContent=c.loading?'读取记录…':c.sending&&!active(c.status)?'正在提交…':
      c.status==='running'&&c.activity?c.activity:labels[c.status]||'';
    const notice=$('.br-reconnect'),retrying=c.retryCount&&(c.retryTimer||c.loading);
    notice.hidden=!retrying;
    notice.textContent=retrying?'正在重连 '+c.retryCount+'/5 · 恢复后自动核对对话':'';
    const label=c.mode==='work'?'发送工作':c.mode==='assist'?'发送复核':'发送';
    $('.br-send').innerHTML=retrying?'<button type="button" disabled>重连中</button>':c.unavailable?button('reload','重新连接'):running?
      (c.status==='reconciling'?button('reload','核对结果'):'')+
      (c.turnId&&c.status!=='stopping'?button('stop','停止')+(c.status==='running'?button('steer','立即补充'):''):''):
      '<button type="submit" class="br-submit" aria-label="'+label+'" title="'+label+'" '+(c.loading?'disabled':'')+'><svg aria-hidden="true"><use href="#i-arrow-up"/></svg></button>';
    $('.br-model').disabled=!!running;
    if($('.br-project'))$('.br-project').disabled=!!running;
    const config=window.BotProfile?.get(c.bot)?.config;
    if($('.br-permission')){
      if(config?.readOnly)$('.br-permission').value='read-only';
      $('.br-permission').disabled=!!running||!!config?.readOnly;
    }
    if(config?.enabled===false&&$('.br-submit')){$('.br-submit').disabled=true;$('.br-progress').textContent='已停用';}
  }
  function questionHTML(q,i){
    const options=q.isSecret?[]:q.options||[];
    return '<fieldset data-answer="'+esc(q.id)+'"><legend>'+esc(q.question||q.header||'请补充信息')+'</legend>'+
      options.map(o=>'<label><input type="radio" name="br-option-'+i+'" value="'+esc(o.label)+'"><span>'+esc(o.label)+
        (o.description?'<small>'+esc(o.description)+'</small>':'')+'</span></label>').join('')+
      (!options.length||q.isOther?'<input data-custom type="'+(q.isSecret?'password':'text')+'" autocomplete="off" maxlength="10000" aria-label="'+
        esc(q.question||q.header)+'" placeholder="'+(options.length?'其他回答':'输入回答')+'">':'')+'</fieldset>';
  }
  function requestHTML(a){
    const input=a.kind==='input';
    const heading={input:'需要你回答',command:'请求执行命令',file:'请求修改文件',permissions:'申请本轮权限'}[a.kind];
    const detail=[a.cwd,a.command,JSON.stringify(a.changes||a.permissions,null,2)].filter(Boolean).join('\n');
    const summary={command:'查看完整命令',file:'查看文件变更',permissions:'查看权限范围'}[a.kind];
    const paths=Array.isArray(a.changes)?a.changes.map(f=>f.path||f.file).filter(Boolean):[];
    const scope=paths.length?paths.join('、'):a.kind==='permissions'?
      [a.permissions?.network?.enabled&&'网络访问',a.permissions?.fileSystem&&'文件系统'].filter(Boolean).join('、'):
      a.cwd&&a.cwd.length<60?a.cwd:'';
    const body=input?(a.questions||[]).map(questionHTML).join(''):
      '<strong>'+esc(a.title)+'</strong>'+(scope?'<p>'+esc(scope)+'</p>':'')+
      (detail?'<details><summary>'+summary+'</summary><pre>'+esc(detail)+'</pre></details>':'');
    return '<section data-request="'+esc(a.id)+'" aria-label="'+heading+'"><header role="status">'+heading+'<span></span></header>'+
      '<div class="br-request-body">'+body+'</div><footer>'+button('stop','停止任务')+
      (input?button('answer','提交回答'):button('decline','拒绝')+button('accept',a.kind==='permissions'?'本轮允许':'允许本次'))+'</footer></section>';
  }
  function clearRequests(c){
    if(c!==current)return;
    c.requestSeq=(c.requestSeq||0)+1;
    $('.br-asks').replaceChildren();
  }
  async function approvals(c){
    const seq=c.requestSeq=(c.requestSeq||0)+1,run=c.runId;
    const r=await request('approvals?'+address(c));
    if(current!==c||seq!==c.requestSeq||c.runId!==run||!active(c.status)||c.status==='stopping')return;
    const pending=r.data.filter(a=>a.threadId===c.threadId&&(!a.turnId||!c.turnId||a.turnId===c.turnId));
    const a=pending[0],box=$('.br-asks');
    if(!a){
      clearRequests(c);
      if(c.status==='approval')box.innerHTML=button('reload','重新核对请求');
      controls();return;
    }
    c.turnId ||= a.turnId;
    c.status='approval';
    // Keep answers and expanded details intact when the same request is polled.
    if(box.firstElementChild?.dataset.request!==a.id){
      box.innerHTML=requestHTML(a);
      box.oninput=e=>{
        const group=e.target.closest('fieldset');
        if(!group)return;
        if($('.br-error').textContent==='请先回答所有问题')warn('');
        const other=group.querySelector('[data-custom]');
        if(other&&e.target!==other)other.value='';
        else if(other?.value)for(const radio of group.querySelectorAll('input:checked'))radio.checked=false;
      };
      // Ignore the second click of a double click across consecutive prompts.
      const delay=(c.guardUntil||0)-performance.now();
      if(delay>0){
        const decisions=box.querySelectorAll('button');
        decisions.forEach(b=>{b.disabled=true;});
        setTimeout(()=>decisions.forEach(b=>{b.disabled=false;}),delay);
      }
    }
    box.querySelector('header span').textContent=pending.length>1?'待处理 '+pending.length+' 项':'';
    controls();
  }

  function event(c,e){
    if(e.runId!==c.runId)return;
    c.observed=Date.now();
    if(e.threadId)c.threadId=e.threadId;
    if(e.turnId)c.turnId=e.turnId;
    if(e.type==='run.context'){c.status='starting';c.projectId=e.projectId;}
    if(e.type==='turn.started'&&c.status!=='approval')c.status='running';
    if(e.type==='local.progress')c.activity=e.label;
    if(e.type==='approval.requested'){c.status='approval';c.turnId ||= e.approval.turnId;}
    if(e.type==='approval.resolved')c.status='running';
    if(e.type==='turn.uncertain')c.status='reconciling';
    if(['turn.completed','turn.failed','turn.interrupted'].includes(e.type))c.status=e.type.slice(5);
    if(e.type==='approval.requested')void refreshRooms().catch(()=>{});
    const visible=current===c||current?.runId===c.runId&&!current.loading;
    if(visible&&c!==current)Object.assign(current,{status:c.status,turnId:c.turnId,observed:c.observed,parts:c.parts,started:c.started});
    if(!visible&&!e.type.startsWith('item.'))return;
    if(['turn.completed','turn.interrupted','turn.failed'].includes(e.type)){
      clearRequests(c);
      warn('');
    }
    if(e.type.startsWith('approval.')){
      if(e.type==='approval.resolved'&&$('.br-asks [data-request]')?.dataset.request===e.id)clearRequests(c);
      const target=current;
      void approvals(target).catch(err=>{if(target===current)warn(err);});
    }
    if(e.type==='run.context'){
      if($('.br-project'))$('.br-target').textContent='正在启动项目工作…';
      $('.br-input').value='';drafts.delete(keyFor(c));$('.br-intro')?.remove();
      $('.br-feed').insertAdjacentHTML('beforeend',row('user',esc(c.prompt)+messageFilesHTML({attachments:c.sentImages})));
      sent(c);
      $('.br-live').innerHTML='';bottom();
    }
    if(e.type.startsWith('item.')){
      const item=e.item;
      const kind=item.kind||({agent_message:'message',agentMessage:'message',reasoning:'reasoning',todo_list:'plan',command_execution:'command'})[item.type];
      c.activity=e.type==='item.completed'||item.type==='userMessage'?'正在思考':activities[kind]||'正在处理';
      if(visible){
        current.activity=c.activity;
        if(c.status==='running')$('.br-progress').textContent=c.activity;
        progress();
      }
      if(kind&&(e.type==='item.completed'||kind==='message'||kind==='plan')){
        c.parts.set(item.id,{...item,kind});
        if(!visible)return;
        const scroll=$('.br-scroll'),stick=scroll.scrollHeight-scroll.scrollTop-scroll.clientHeight<80;
        const live=$('.br-live'),opened=new Set([...live.querySelectorAll('details[open][data-work-part]')].map(d=>d.dataset.workPart));
        live.innerHTML=message({parts:[...c.parts.values()]});
        live.querySelectorAll('details[data-work-part]').forEach(d=>{d.open=opened.has(d.dataset.workPart);});
        if(stick)bottom();
      }
      return;
    }
    if(e.message||e.error)warn(e.message||e.error.message);
    controls();
  }
  async function send(){
    const c=current;
    if(!c||voice?.busy()||c.loading||c.unavailable||c.sending||active(c.status))return;
    const prompt=$('.br-input').value.trim();
    if(!prompt){$('.br-input').focus();return;}
    if(/\/#[-\w]{43}(?![-\w])/.test(prompt)){warn('请移除私人邀请链接后再发送');return;}
    const workProjectId=$('.br-project')?.value||c.workProjectId;
    if(!workProjectId){warn('请先选择执行项目');return;}
    const sandbox=$('.br-permission')?.value||'read-only';
    const runId=crypto.randomUUID();
    const body={runId,bot:c.bot,mode:c.mode,projectId:c.projectId,threadId:c.threadId,prompt,
      workProjectId,key:c.source?.key||c.sourceKey,stamp:c.source?.stamp,model:$('.br-model').value,sandbox,scope};
    const oldStatus=c.status;
    c.sentImages=[...(c.images||[])];
    body.images=c.sentImages.map(f=>f.dataUrl);
    Object.assign(c,{runId,prompt,sending:true,parts:new Map(),turnId:null,status:null,activity:'',started:Date.now(),observed:Date.now()});
    jobs.set(runId,c);warn('');controls();bottom();
    $('.br-input').readOnly=true;
    let accepted=false,uncertainTimer,lost=false,received=false;
    try{
      const response=await request('turn',body,true);
      if(!response.body||!response.headers.get('content-type')?.includes('text/event-stream'))throw new TypeError('未收到 Codex 运行回执');
      accepted=true;
      const reader=response.body.pipeThrough(new TextDecoderStream()).getReader();
      let chunk='';
      while(true){
        // The proxy emits a ping every 15 seconds, even while Codex is waiting.
        let watchdog;
        const {value,done}=await Promise.race([reader.read(),new Promise((_,reject)=>{
          watchdog=setTimeout(()=>{reject(new TypeError('连接超时'));void reader.cancel().catch(()=>{});},48000);
        })]).finally(()=>clearTimeout(watchdog));
        if(done)break;
        chunk+=value;
        const blocks=chunk.split('\n\n');chunk=blocks.pop();
        for(const block of blocks){
          const line=block.split('\n').find(s=>s.startsWith('data:'));
          if(!line||!block.startsWith('event: codex'))continue;
          const e=JSON.parse(line.slice(5));
          event(c,e);
          if(e.type==='run.context'){
            received=true;
            if(c===current)$('.br-input').readOnly=false;
            void AgentDesk.refresh();
            void refreshRooms().then(()=>{
              const saved=rooms.find(r=>r.runId===runId);
              if(saved)Object.assign(c,{projectId:saved.projectId,key:saved.key,group:saved.group,name:saved.name});
            }).catch(()=>{});
          }
          // Codex can announce idle just before delivering the final turn.
          if(e.type==='turn.uncertain'){
            clearTimeout(uncertainTimer);
            uncertainTimer=setTimeout(()=>reader.cancel().catch(()=>{}),3500);
          }else if(e.type.startsWith('turn.')||e.type==='approval.requested')clearTimeout(uncertainTimer);
        }
      }
      if(c.status!=='reconciling'&&(!c.status||active(c.status)))throw Error('连接中断，请核对执行记录');
    }catch(e){
      lost=accepted||transient(e);
      c.status=accepted?'reconciling':oldStatus;
      if(current===c){
        warn(e);
        if(lost){c.unavailable=true;c.recoverRun=runId;c.awaitingReceipt=!received;}
      }
    }finally{
      clearTimeout(uncertainTimer);
      if(!lost)await refreshRooms().catch(()=>{});
      jobs.delete(runId);c.sending=false;
      if(c===current){$('.br-input').readOnly=false;controls();}
      if(lost&&c===current){reconnect(c);return;}
      void AgentDesk.refresh();
      const r=rooms.find(r=>r.runId===runId);
      if(r&&current&&c!==current&&current.threadId===r.threadId&&!current.sending)void load(version);
      if(r&&c===current){
        Object.assign(c,r);
        if(c.mode==='work'&&!c.sourceKey){
          $('.br-target').textContent=(c.group||'项目')+' / '+c.name;
        }
        if(c.status==='completed'&&c.parts.size){
          $('.br-feed').insertAdjacentHTML('beforeend',message({parts:[...c.parts.values()]}));
          $('.br-live').innerHTML='';bottom();
        }else if(!active(c.status)){c.loading=true;controls();await load(version);}
        controls();
      }
    }
  }
  function choose(){
    const dialog=document.createElement('dialog');
    dialog.className='br-picker';
    dialog.innerHTML='<header><strong>交给 '+esc(agent(current.bot).name)+'</strong>'+button('close','关闭')+'</header>'+
      '<input type="search" aria-label="查找已有工作" placeholder="搜索项目或对话"><div></div>';
    root.append(dialog);
    const draw=()=>{
      const query=dialog.querySelector('input').value.toLowerCase().trim();
      const matches=desk().all.filter(w=>projectsInScope.has(w.project)&&!desk().marks[w.key]?.sourceKey&&(w.group+w.title).toLowerCase().includes(query));
      dialog.querySelector('div').innerHTML=matches.slice(0,80).map(w=>button('handoff',w.group+' / '+w.title,w.key)).join('')||'<p>没有匹配的工作</p>';
    };
    dialog.onclose=()=>dialog.remove();dialog.oninput=draw;draw();dialog.showModal();
  }
  async function click(el){
    const c=current,act=el.dataset.br,id=el.dataset.id;
    const r=rooms.find(r=>r.projectId===id);
    if(act==='new')return switchTo({mode:'work',bot:c.bot});
    if(act==='room'&&r)return switchTo(r);
    if(act==='attach')return $('.br-upload').click();
    if(act==='remove-image'){c.images?.splice(Number(id),1);drawImages();return;}
    if(act==='list'){root.classList.toggle('br-show-list');return;}
    if(act==='reload'){
      if(c.sending||c.loading)return;
      cancelRetry(c);c.loading=true;warn('');controls();
      return load(version);
    }
    if(act==='choose')return choose();
    if(act==='close')return el.closest('dialog').close();
    if(act==='handoff'||act==='detail'){
      el.closest('dialog')?.close();
      const w=work(id);
      if(!w)throw Error('工作已更新，请重选');
      return AgentDesk.inspect(w,agent(c.bot));
    }
    if(act==='earlier'){
      const d=await request('thread?'+address(c)+'&cursor='+encodeURIComponent(c.cursor));
      if(c!==current)return;
      const scroll=$('.br-scroll'),before=scroll.scrollHeight;
      c.history=[...d.thread.messages,...c.history];c.cursor=d.nextCursor;
      renderLog(c.history,false);scroll.scrollTop+=scroll.scrollHeight-before;
      return;
    }
    const ids={projectId:c.projectId,threadId:c.threadId,runId:c.runId,turnId:c.turnId};
    if(act==='stop'){
      await request('cancel',ids);
      if(c===current&&active(c.status)){c.status='stopping';clearRequests(c);controls();}
    }else if(act==='steer'){
      const prompt=$('.br-input').value.trim();
      if(/\/#[-\w]{43}/.test(prompt))throw Error('请在交接卡中接入邀请');
      if(!prompt)throw Error('输入要立即补充的内容');
      await request('steer',{...ids,prompt});
      if(c===current){$('.br-input').value='';$('.br-feed').insertAdjacentHTML('beforeend',row('user',esc(prompt)));}
    }else if(['accept','decline','answer'].includes(act)){
      const panel=el.closest('[data-request]'),answers=Object.create(null);
      if(!panel||panel.inert||c.status!=='approval')return;
      for(const field of panel.querySelectorAll('[data-answer]')){
        const input=field.querySelector('input:checked')||field.querySelector('[data-custom]');
        if(!input?.value.trim()){field.querySelector('input')?.focus();throw Error('请先回答所有问题');}
        answers[field.dataset.answer]=[input.value];
      }
      panel.inert=true;
      c.guardUntil=performance.now()+500;
      try{
        await request('approval',{...ids,id:panel.dataset.request,answers,decision:act});
        panel.remove();
        if(c===current&&c.runId===ids.runId&&active(c.status)){
          if(c.status==='approval'&&!$('.br-asks [data-request]'))c.status='running';
          controls();
          await approvals(c);
        }
      }catch(err){
        // A network failure may happen after the server consumed the decision.
        // Reconcile by reading only. Never repeat a decision automatically.
        if(c===current&&c.runId===ids.runId&&active(c.status))await approvals(c).catch(()=>{});
        if(panel.isConnected)throw err;
      }finally{panel.inert=false;}
    }
  }
  root.addEventListener('click',async e=>{
    const el=e.target.closest('[data-br]');if(!el||el.disabled)return;
    if(e.detail>1&&performance.now()<current?.guardUntil)return;
    const c=current;el.disabled=true;warn('');
    try{await click(el);}catch(err){if(c===current)warn(err);}finally{el.disabled=false;}
  });
  window.addEventListener('eggist-reset',()=>{
    voice?.cancel();
    cancelRetry(current);
    window.BotProfile?.update({scope:''});
    rooms=[];current=null;loaded=false;projectsInScope.clear();drafts.clear();catalog=[];appliedId=++fetchId;version++;root.replaceChildren();
    if(shellState.view==='bots')setView('home');
  });
  setInterval(async()=>{
    if(polling||document.hidden||(!isHere()&&!jobs.size&&!rooms.some(r=>active(r.status))))return;
    polling=true;
    const c=current,stamp=version;
    if(c?.unavailable||c?.loading){polling=false;return;}
    try{
      if(c&&isHere()&&!c.loading&&active(c.status)&&c.threadId){
        if(c.sending){
          if(c.status==='approval')await approvals(c);
        }else{
          const status=await readStatus(c);
          if(c===current&&status!==c.status)await load(stamp);
          else if(c===current&&status==='approval')await approvals(c);
        }
      }
      if(loaded)await refreshRooms();
    }catch(e){
      if(c&&c===current&&!c.unavailable&&!c.sending){
        if(transient(e))reconnect(c);else warn(e);
      }
    }finally{polling=false;}
  },5000);
  setInterval(()=>{if(loaded&&!polling&&(document.hidden||!isHere()))void refreshRooms().catch(()=>{});},30000);
  return {open,refreshRooms,request,controls,resume,sync,badge,findRoom,
    isBusy:()=>!!(voice?.busy()||current?.sending||jobs.size),
    handoffRoom:()=>({bot:isHere()?.bot,scope,project:current?.workProjectId})};
})();
