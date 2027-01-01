'use strict';
window.BotProfile=(()=>{
  const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const icon=id=>'<svg aria-hidden="true"><use href="#i-'+id+'"/></svg>';
  let scope='',entries=new Map();
  const get=id=>entries.get(id);
  const button=(op,label,id='')=>'<button type="button" data-bp="'+op+'" data-item="'+esc(id)+'">'+label+'</button>';
  const hint=str=>'<p class="bp-hint">'+esc(str)+'</p>';
  const block=(title,rows)=>'<h4>'+title+'</h4><div class="bp-group">'+rows+'</div>';
  const row=(name,end,glyph='',desc='')=>'<div class="bp-row">'+(glyph?icon(glyph):'')+'<span>'+name+(desc?hint(desc):'')+'</span>'+end+'</div>';
  const fold=(label,value,body,glyph='',key='')=>'<details data-bp-section="'+key+'"><summary>'+row(label,'<small>'+esc(value)+'</small>'+icon('chevron-right'),glyph)+'</summary><div class="bp-detail">'+body+'</div></details>';

  function update(response){
    if(scope&&scope!==response.scope)document.querySelector('#desk-dialog:has(.bp-panel)')?.close();
    scope=response.scope;
    entries=new Map((response.profiles||[]).map(r=>[r.bot,r]));
  }
  function recycle(bots){
    const removed=bots.filter(b=>get(b.id)?.deleted);
    return removed.length?'<div class="bp-recycle"><h4>已删除的 Bot</h4>'+removed.map(b=>button('restore','恢复 '+esc(b.name),b.id)).join('')+'</div>':'';
  }
  document.addEventListener('click',async e=>{
    const el=e.target.closest('.bp-recycle [data-bp=restore]');
    if(!el)return;
    const bot=el.dataset.item;
    try{
      await BotRoom.request('profile',{bot,scope,action:'restore',rev:get(bot).rev});
      el.closest('dialog').close();await BotRoom.refreshRooms();await AgentDesk.refresh();
    }catch(err){document.querySelector('#desk-dialog .ad-warning').textContent=err.message;}
  });
  async function mount(panel,b){
    const dialog=panel.closest('dialog'),bot=b.id;
    let profile,primary,busy=false,account;
    const warning=msg=>{if(panel.isConnected)dialog.querySelector('.ad-warning').textContent=msg;};
    function draw(){

      const c=profile.config;
      const opened=[...panel.querySelectorAll('details[open]')].map(el=>el.dataset.bpSection);
      const area=(k,label)=>'<textarea aria-label="'+label+'" data-text="'+k+'" rows="4" maxlength="3000">'+esc(c[k])+'</textarea>'+button('save','保存'+label,k);
      const source=primary?.locked?'请切回绑定时的 Codex 账号':primary?.mode?
        (primary.mode==='inherit'?'已有 Work':'项目')+' · '+primary.projectName:primary?.bound?'已绑定独立 Work':'首次打开时创建';
      panel.innerHTML=block('Codex',fold('主 Work',source,
        hint(primary?.cwd||primary?.directory||'')+hint('模型和执行权限由 Codex 管理。'),'sparkles','primary')+
        fold('工作偏好',c.soul?'已设置':'沿用职责',area('soul','工作偏好'),'user','soul')+
        fold('常用技能',c.skills?'已设置':'未设置',area('skills','常用技能'),'bolt','skills')+
        (!c.enabled?button('enable','恢复使用'):'') )+
        '<div class="bp-danger">'+fold('删除 Bot…','',hint('从本账号移除，保留 Codex 对话和历史。可从添加 Bot 页面恢复。输入完整名称确认。')+
          '<input aria-label="确认删除名称" placeholder="'+esc(b.name)+'">'+button('delete','确认删除'),'trash','delete')+'</div>';
      for(const d of panel.querySelectorAll('details'))d.open=opened.includes(d.dataset.bpSection);
    }
    async function submit(action,params={}){
      if(busy||account!==scope)return;
      busy=true;
      warning('');
      const inputs=[...panel.querySelectorAll('[data-text]')].filter(t=>t.value!==profile.config[t.dataset.text]&&!Object.hasOwn(params.config||{},t.dataset.text));
      const scroll=dialog.scrollTop;
      panel.inert=true;
      try{
        const data=await BotRoom.request('profile',{bot,scope:account,action,rev:profile.rev,...params});
        if(account!==scope||!panel.isConnected)return;
        profile=data.profile;
        if(action==='delete'){dialog.close();AgentDesk.backToBots();}
        else{
          draw();
          for(const t of inputs)panel.querySelector('[data-text='+t.dataset.text+']').value=t.value;
          dialog.scrollTop=scroll;
        }
        await BotRoom.refreshRooms();BotRoom.controls();
        if(Store.state.view==='home')AgentDesk.home();
        if(action==='delete'){if(Store.state.view==='bots')setView('home');return;}
      }catch(e){
        warning(e.message);

      }finally{busy=false;panel.inert=false;}
    }
    panel.onclick=async e=>{
      const el=e.target.closest('[data-bp]');
      if(!el)return;
      const {bp:op,item:id}=el.dataset;
      if(op==='enable')return submit('save',{config:{enabled:true}});
      if(op==='save')return submit('save',{config:{[id]:panel.querySelector('[data-text='+id+']').value}});
      if(op==='delete')return submit('delete',{confirm:panel.querySelector('.bp-danger input').value});
      return submit(op,{id});
    };
    panel.innerHTML=hint('读取本机设置…');
    try{
      if(!scope)await BotRoom.refreshRooms();
      if(!scope)throw Error('请等待本机账号连接后重试');
      account=scope;
      const data=await BotRoom.request('profile?'+new URLSearchParams({scope,bot}));
      if(!panel.isConnected||account!==scope)return;
      profile=data.profile;primary=data.primary;draw();
    }catch(e){panel.innerHTML=hint(e.message)+button('retry','重试');panel.onclick=()=>mount(panel,b);}
  }
  return {mount,update,get,recycle};
})();
