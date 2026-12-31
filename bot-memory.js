'use strict';
window.BotMemoryPage=({panel,b,account,valid,onChange,maintenance=false})=>{
  const dialog=panel.closest('dialog'),header=dialog.querySelector('header'),body=panel.closest('.ad-body');
  const title=header.querySelector('strong'),prevTitle=title.textContent,top=dialog.scrollTop;
  const page=document.createElement('section'),back=document.createElement('button');
  const icon=id=>'<svg aria-hidden="true"><use href="#i-'+id+'"/></svg>';
  const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const cmd=(op,text,id='',cls='')=>'<button type="button" class="'+cls+'" data-bm="'+op+'" data-ref="'+esc(id)+'">'+text+'</button>';
  const when=at=>at?new Date(at).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'}):'迁移记录';
  const bot=b.id;
  page.className='bm-page';back.className='bm-back';back.type='button';back.setAttribute('aria-label','返回 Bot 设置');
  back.innerHTML=icon('chevron-right');title.textContent=b.name+' / 记忆';header.prepend(back);
  dialog.classList.add('bm-open');body.after(page);dialog.scrollTop=0;
  const warning=dialog.querySelector('.ad-warning');
  warning.textContent='';
  let state,tab='facts',timer,busy=false,editor=null,menu=-1,confirm='',raw='',draft='',disposed=false;
  const active=()=>!disposed&&page.isConnected&&dialog.open&&valid();
  const close=()=>{
    clearTimeout(timer);disposed=true;
    if(!page.isConnected)return;
    page.remove();back.remove();title.textContent=prevTitle;dialog.classList.remove('bm-open');
    warning.textContent='';dialog.scrollTop=top;
    dialog.removeEventListener('close',close);dialog.removeEventListener('cancel',cancel);
    if(state)onChange(state);
  };
  const cancel=e=>{e.preventDefault();if(editor!==null||confirm||raw){editor=null;confirm='';raw='';draft='';draw();}else close();};
  dialog.addEventListener('close',close,{once:true});dialog.addEventListener('cancel',cancel);
  back.onclick=()=>{if(raw){raw='';draw();return;}close();};
  function form(){
    return '<div class="bm-form"><textarea aria-label="记忆内容" maxlength="1500" rows="3" placeholder="例如，周报优先用中文，先写结论。">'+esc(draft)+'</textarea>'+
      '<div>'+cmd('cancel','取消')+cmd('save',editor==='add'?'记住':'保存','','bm-primary')+'</div></div>';
  }
  function ask(text,action,id='',ok='确认'){
    return '<div class="bm-confirm"><p>'+esc(text)+'</p>'+cmd('cancel','取消')+cmd(action,ok,id,'bm-primary')+'</div>';
  }
  function plan(){
    return '<details class="bm-plan" '+(maintenance?'open':'')+'><summary>'+icon('clock')+'记忆维护<small>'+
      (state.busy?'正在整理…':state.auto?'每晚':'手动')+'</small>'+icon('chevron-right')+'</summary>'+
      '<div class="bm-plan-body"><label>每晚自动整理<input type="checkbox" role="switch" aria-label="每晚自动整理" '+(state.auto?'checked':'')+'></label>'+
      '<p>零点后本机服务空闲时，Codex 会读取这位 Bot 近期的本地对话和记忆，提炼长期事实。使用当前账号额度。</p>'+
      (state.last?'<p>上次整理 · '+when(state.last)+'<br>'+esc(state.summary)+'</p>':'')+
      (state.error?'<p class="bm-error">'+esc(state.error)+'</p>':'')+
      (state.busy?'<p role="status">正在整理，关闭页面后仍会继续。</p>':cmd('tidy','立即整理','','bm-primary'))+
      (confirm==='tidy'?ask('将近期对话与记忆交给当前 Codex 账号整理，可能消耗额度。','run','','开始整理'):'')+
      (confirm==='auto'?ask('允许本机服务每晚使用 Codex 整理这位 Bot 的记忆？','auto','','开启'):'')+
      '</div></details>';
  }
  function fact(f){
    if(editor===f.line)return '<article>'+form()+'</article>';
    const id=f.line;
    return '<article><div class="bm-line"><div>'+esc(f.text)+'</div><button type="button" data-bm="menu" data-ref="'+id+'" aria-label="记忆选项" aria-expanded="'+(menu===id)+'">'+icon('more')+'</button></div>'+
      '<small>'+esc([f.date,f.source].filter(Boolean).join(' · ')||'旧版记忆')+'</small>'+
      (menu===id?'<div class="bm-actions">'+cmd('edit',icon('edit')+'编辑',id)+cmd('remove',icon('trash')+'忘记',id,'bm-red')+'</div>':'')+
      (confirm==='remove'+id?ask('从当前记忆移除，仍可在历史记录中撤销。','forget',id,'忘记'):'')+'</article>';
  }
  function facts(){
    const n=state.lines,limit=state.limit;
    return (editor==='add'?form():cmd('add',icon('plus')+'记住新的内容…','','bm-add'))+
      '<div class="bm-file">'+cmd('file','MEMORY.md '+icon('chevron-right'),'MEMORY.md')+
      '<small>'+n+' / '+limit+' 行</small><meter min="0" max="'+limit+'" value="'+Math.min(n,limit)+'"></meter></div>'+
      (n>limit?'<p>启动会话时最多载入前 '+limit+' 行，后续内容仍保存在文件中。</p>':'')+
      (state.facts.length?'<div class="bm-group">'+state.facts.map(fact).join('')+'</div>':
        '<div class="bm-empty">还没有记忆<p>你也可以在聊天里说「记住：周报用中文」。</p></div>')+
      Object.keys(state.topics).map(name=>cmd('file',icon('folder')+'memory/'+esc(name)+'.md'+icon('chevron-right'),name,'bm-topic')).join('');
  }
  function history(){
    if(!state.history.length)return '<div class="bm-empty">还没有记忆变更</div>';
    return '<div class="bm-group">'+state.history.map(h=>'<article><div class="bm-line"><b>'+esc(h.who)+'</b><small>'+when(h.at)+'</small></div>'+
      h.removed.map(t=>'<p class="bm-removed">− '+esc(t)+'</p>').join('')+
      h.added.map(t=>'<p>＋ '+esc(t)+'</p>').join('')+
      (h.undone?'<small>已撤销</small>':confirm==='undo'+h.id?ask('仅撤销这一次修改，保留其他记忆。','undo',h.id,'撤销'):cmd('revert','撤销这次修改',h.id,'bm-link'))+'</article>').join('')+'</div>';
  }
  function draw(){
    if(!active())return;
    const tabs='<div class="bm-tabs">'+cmd('facts','它知道的事 <em>'+state.facts.length+'</em>','',tab==='facts'?'bm-on':'')+
      cmd('history','历史记录','',tab==='history'?'bm-on':'')+'</div>';
    if(raw){
      page.innerHTML='<div class="bm-line"><b>'+esc(raw==='MEMORY.md'?raw:raw+'.md')+'</b>'+cmd('export','导出文件','','bm-link')+'</div><pre></pre>';
      page.querySelector('pre').textContent=raw==='MEMORY.md'?state.markdown:state.topics[raw];
      return;
    }
    page.innerHTML=tabs+(maintenance?plan():'')+(tab==='facts'?facts():history())+(!maintenance?plan():'')+
      (state.warning?'<p class="bm-error">'+esc(state.warning)+'</p>':'')+
      (state.markdown||state.history.length||Object.keys(state.topics).length?
        confirm==='clear'?ask('永久清除当前记忆、主题和变更历史。原对话会保留。','purge','','确认清除'):cmd('clear','清除全部记忆','','bm-red bm-clear'):'');
    const t=page.querySelector('textarea');
    if(t){t.focus();t.setSelectionRange(t.value.length,t.value.length);}
  }
  async function request(action,params={}){
    if(busy||!active())return;
    clearTimeout(timer);busy=true;warning.textContent='';
    if(action)page.inert=true;
    try{
      const updated=await BotRoom.request(action?'memory':'memory?'+new URLSearchParams({scope:account,bot}),
        action?{scope:account,bot,rev:state.rev,action,...params}:undefined);
      if(!active()||updated.scope!==account)return;
      const changed=action||!state||state.rev!==updated.rev||state.busy!==updated.busy;
      state=updated;
      if(action){confirm='';editor=null;draft='';menu=-1;}
      if(changed)draw();
    }catch(err){
      if(!active())return;
      warning.textContent=err.message;
      if(!state)page.innerHTML=cmd('retry','重试');
    }finally{
      busy=false;page.inert=false;
      if(active()&&state?.busy)timer=setTimeout(()=>request(),1500);
    }
  }
  page.oninput=e=>{if(e.target.matches('textarea'))draft=e.target.value;};
  page.onchange=e=>{
    if(!e.target.matches('input[role=switch]'))return;
    maintenance=true;
    if(e.target.checked){confirm='auto';draw();}else void request('auto',{enabled:false});
  };
  page.onclick=e=>{
    const el=e.target.closest('[data-bm]');
    if(!el||busy)return;
    const op=el.dataset.bm,id=el.dataset.ref,line=Number(id),f=state?.facts.find(t=>t.line===line);
    if(op==='save'){
      if(editor==='add')return request('add',{text:draft});
      return request('edit',{line:editor,previous:state.facts.find(t=>t.line===editor).text,text:draft});
    }
    if(op==='forget')return request('forget',{line,previous:f.text});
    if(op==='undo')return request('undo',{id});
    if(op==='purge')return request('clear',{confirm:true});
    if(op==='auto')return request('auto',{enabled:true});
    if(op==='run')return request('tidy');
    if(op==='retry')return request();
    if(op==='export'){
      const url=URL.createObjectURL(new Blob([page.querySelector('pre').textContent],{type:'text/markdown;charset=utf-8'}));
      const a=document.createElement('a');a.href=url;a.download=raw==='MEMORY.md'?raw:raw+'.md';a.click();
      setTimeout(()=>URL.revokeObjectURL(url),60000);return;
    }
    if(editor!==null&&draft.trim()&&op!=='cancel'&&!window.confirm('放弃还没保存的记忆？'))return;
    confirm='';draft='';editor=null;warning.textContent='';
    menu=op==='menu'&&menu!==line?line:-1;
    if(op==='facts'||op==='history'){tab=op;maintenance=false;dialog.scrollTop=0;}
    if(op==='add')editor='add';
    if(op==='edit'){editor=line;draft=f.text;}
    if(op==='remove')confirm='remove'+line;
    if(op==='revert')confirm='undo'+id;
    if(op==='file'){raw=id;dialog.scrollTop=0;}
    if(op==='clear')confirm='clear';
    if(op==='tidy'){confirm='tidy';maintenance=true;dialog.scrollTop=0;}
    draw();
  };
  page.innerHTML='<p>读取本机记忆…</p>';
  void request();
};
