'use strict';
// Local status stays separate from Bot ownership and chat messages.
window.createBotWatch=({root,desk,work,agent,esc,request,state,openRoom,report})=>{
  const $=s=>root.querySelector(s);
  const status={idle:'未开始',completed:'已回复',failed:'执行失败',approval:'待确认',interrupted:'已停止',inProgress:'进行中'};
  const describe=w=>w.offline?'无法核对':status[w.state]||'待核对';
  const action=(op,label,key='',cls='')=>'<button type="button" class="'+cls+'" data-watch="'+op+'" data-id="'+esc(key)+'">'+esc(label)+'</button>';
  const format=at=>at?new Date(at).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',second:'2-digit'}):'等待检查';
  const count=g=>g?.alerts.filter(a=>!a.read).length||0;
  let groups=[],dialog,edit=false,seq=0,busy=false,failed=false,bot,revision;
  const group=id=>groups.find(g=>g.bot===id);
  function badge(id){
    const g=group(id),n=count(g);
    if(!g)return;
    if(failed||g.error)return {state:'needs',text:'监控待核对'};
    if(n)return {state:'needs',text:n+' 条监控提醒'};
    if(!g.paused)return {state:'',text:'监控 '+g.works.length+' 项'};
  }
  function paint(){
    const id=state().current?.bot,g=group(id),bar=$('.bw-bar');
    if(bar){
      const n=count(g);
      const label=g?g.paused?'监控暂停':'监控中 · '+g.works.length:'监控工作';
      const detail=failed||g?.error?'连接待核对':n?n+' 条新提醒':g?'查看动态':'选择 Work';
      bar.innerHTML='<button type="button" data-watch="open"><strong>'+label+'</strong><span class="'+(n||failed?'bw-notice':'')+'">'+detail+'</span></button>';
    }
    if(dialog?.open&&!edit&&!busy&&bot===id)draw();
  }
  function clear(){
    ++seq;groups=[];failed=false;dialog?.remove();dialog=null;paint();
  }
  async function refresh(body){
    if(!body&&busy)return;
    const id=++seq;
    try{
      const data=await request('watch',body);
      if(id!==seq)return;
      if(data.scope&&state().scope&&data.scope!==state().scope){clear();return;}
      for(const g of data.groups){
        const prev=group(g.bot),fresh=g.alerts.find(a=>!a.read&&!prev?.alerts.some(old=>old.id===a.id));
        if(prev&&fresh)toast((agent(g.bot)?.name||'Bot')+' · '+fresh.message.slice(0,105),'i-message');
      }
      const changed=failed||JSON.stringify(groups)!==JSON.stringify(data.groups);
      failed=false;groups=data.groups;
      if(changed||body){paint();if(desk().bots.length)AgentDesk.paintBots();}
    }catch(e){
      if(id===seq){failed=true;paint();}
      if(body)throw e;
    }
  }
  function picker(g){
    const {rooms,projects}=state();
    const selected=new Set(g?.works.map(w=>w.key));
    const available=desk().all.filter(w=>projects.has(w.project)&&!rooms.some(r=>r.mode==='assist'&&r.key===w.key));
    const rows=available.sort((a,b)=>Number(selected.has(b.key))-Number(selected.has(a.key))).map(w=>
      '<label class="bw-choice"><input type="checkbox" name="work" value="'+esc(w.key)+'" '+(selected.has(w.key)?'checked':'')+'>'+
      '<span><strong>'+esc(w.title)+'</strong><small>'+esc(w.group)+' · '+esc(w.owner?.name||'我')+'</small></span></label>').join('');
    return '<p>选择要一起跟踪的工作，原负责人保持不变。Eggist 本机服务运行时，每 10 秒检查一次，比较最近 30 分钟的文件补丁。</p>'+
      '<input type="search" class="bw-search" aria-label="筛选监控工作" placeholder="搜索工作、项目或负责人">'+
      '<div class="bw-options">'+(rows||'<p>请先导入有对话的 Codex 项目。</p>')+'</div>'+
      '<label class="bw-choice bw-auto"><input type="checkbox" name="auto" '+(g?.auto?'checked':'')+'><span><strong>每轮完成后自动只读复核</strong>'+
      '<small>将本轮需求、回复摘要、涉及的文件和冲突提示交给同项目的新 Codex 对话，会消耗额度。关闭时只做本地检查。</small></span></label>'+
      '<footer>'+(g?action('back','返回'):'')+action('save',g?.paused?'恢复监控':g?'保存选择':'开始监控','','bw-primary')+'</footer>';
  }
  function overview(g){
    const {rooms}=state();
    const rows=g.works.map(w=>{
      const local=work(w.key);
      return '<article><div><strong>'+esc(w.title)+'</strong><small>'+esc(w.group||'项目未连接')+' · '+esc(describe(w))+
        (w.files.length?' · '+w.files.length+' 个文件':'')+'</small>'+
        (w.files.length?'<small>'+esc(w.files.slice(-5).join('、'))+'</small>':'')+'</div>'+
        (local?action('manage','查看',w.key):'')+'</article>';
    }).join('');
    const alerts=g.alerts.map(a=>{
      const room=a.runId&&rooms.find(r=>r.runId===a.runId||r.projectId===a.room);
      const risk=['lines','file','failed','offline','reviewError'].includes(a.kind);
      return '<article class="'+(risk?'bw-risk ':'')+(a.read?'bw-read':'')+'"><div><small>'+(!a.read?'未读 · ':'')+esc(format(a.at))+'</small>'+
        '<strong>'+esc(a.message)+'</strong>'+(room?.report&&room.runId===a.runId?'<p>'+esc(room.report.slice(0,240))+'</p>':'')+'</div>'+
        (room?action('review','查看复核',room.projectId):a.keys.length>1?action('coordinate','协调',a.id):'')+'</article>';
    }).join('');
    const offline=failed||g.error||!g.checked||Date.now()-g.checked>45000;
    return '<div class="bw-tools"><span>'+esc(g.paused?'已暂停':offline?'尚未核对当前状态':'检查于 '+format(g.checked))+'</span>'+
      (g.paused?'':action('check','立即检查'))+action('edit',g.paused?'恢复监控':'调整工作')+'</div>'+
      '<h3>监控工作 · '+g.works.length+'<small>'+(g.auto?'完成后自动只读复核':'仅本地检查')+'</small></h3>'+rows+
      '<h3>监控记录 · '+g.alerts.length+(count(g)?action('read','全部已读'):'')+'</h3>'+
      (alerts||'<p>暂未发现需要提醒的变化。只对 Codex 能归属到 Work 的补丁检查重叠。</p>')+
      (g.failed?'<p>文件监听不可用，仍会核对 Codex 补丁。</p>':'')+
      (g.disk.length?'<h3>目录动态</h3><p>来自文件系统，可能包含其他编辑器的操作，无法单独据此判定负责人。</p>'+
        g.disk.map(d=>'<small>'+esc(format(d.at)+' · '+d.project+' / '+d.name)+'</small>').join(''):'')+
      '<footer>'+(g.paused?action('remove','移除监控和记录'):action('pause','暂停监控'))+action('report','生成汇总草稿','','bw-primary')+'</footer>';
  }
  function draw(){
    const g=group(bot);
    if(!g)edit=true;
    const before=dialog.querySelector('main')?.scrollTop||0;
    dialog.innerHTML='<header><h2>'+esc(agent(bot)?.name)+' · 工作监控</h2>'+action('close','关闭')+'</header>'+
      '<div role="alert"></div><main>'+(edit?picker(g):overview(g))+'</main>';
    if(!edit)dialog.querySelector('main').scrollTop=before;
    else{
      revision=g?.revision;
      dialog.querySelector('.bw-search').oninput=e=>{
        const query=e.target.value.trim().toLowerCase();
        for(const row of dialog.querySelectorAll('.bw-options label'))row.hidden=!row.textContent.toLowerCase().includes(query);
      };
    }
  }
  async function click(op,key){
    const {current,scope,rooms}=state();
    if(op==='open'){
      if(current.loading||current.unavailable||!scope)throw Error('请先连接 Bot');
      await refresh();
      if(state().current!==current)return;
      bot=key&&agent(key)?key:current.bot;edit=!group(bot);
      dialog=document.createElement('dialog');dialog.className='bw-dialog';dialog.setAttribute('aria-label','工作监控');
      root.append(dialog);dialog.onclose=e=>e.target.remove();draw();dialog.showModal();return;
    }
    const g=group(bot);
    if(op==='close')return dialog.close();
    if(op==='edit'||op==='back'){edit=op==='edit';draw();return;}
    if(op==='manage'){dialog.close();return AgentDesk.inspect(work(key));}
    if(op==='review'){dialog.close();return openRoom(rooms.find(r=>r.projectId===key));}
    if(op==='report'||op==='coordinate'){
      const alert=g.alerts.find(a=>a.id===key);
      const lines=g.works.filter(w=>!alert||alert.keys.includes(w.key)).map(w=>
        [w.group,w.title,describe(w),w.files.slice(-8).join('、')].filter(Boolean).join(' · '));
      const title=alert?'请针对以下冲突分别起草给各项工作的协调建议，待我确认。':'请汇总监控进度、冲突与待我决定的事项，区分历史记录和现状。';
      dialog.close();
      return report(bot,[title,'以下是监控快照，仅供参考。',...lines,...(alert?[alert]:g.alerts.slice(0,12)).map(a=>a.message)].join('\n'));
    }
    const body={action:op,scope,bot,revision:g?.revision};
    if(op==='save'){
      body.keys=[...dialog.querySelectorAll('[name=work]:checked')].map(el=>el.value);
      if(!body.keys.length||body.keys.length>20)throw Error('请选择 1 到 20 项工作');
      body.auto=dialog.querySelector('[name=auto]').checked;body.revision=revision;
    }
    if(op==='read')body.ids=g.alerts.map(a=>a.id);
    if(op==='remove'&&!confirm('移除这组监控和提醒记录？原工作和复核对话仍会保留。'))return;
    await refresh(body);
    if(!dialog?.open)return;
    if(op==='remove')return dialog.close();
    edit=false;draw();
  }
  root.addEventListener('click',async e=>{
    const el=e.target.closest('[data-watch]');if(!el||busy)return;
    busy=true;el.disabled=true;
    try{await click(el.dataset.watch,el.dataset.id);}
    catch(err){
      if(dialog?.open)dialog.querySelector('[role=alert]').textContent=err.message;
      else toast(err.message,'i-message');
    }finally{busy=false;el.disabled=false;}
  });
  setInterval(()=>{if(!document.hidden)void refresh();},7500);
  window.addEventListener('eggist-reset',clear);
  window.addEventListener('focus',()=>void refresh());
  return {badge,paint,refresh,clear,group};
};
