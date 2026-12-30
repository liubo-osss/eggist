'use strict';
window.BotPatrol=(()=>{
  const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const icon=id=>'<svg aria-hidden="true"><use href="#i-'+id+'"/></svg>';
  let scope='',entries=new Map();
  const get=id=>entries.get(id);
  const date=t=>t?new Date(t).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'}):'暂无';
  const button=(op,label,id='')=>'<button type="button" data-bp="'+op+'" data-item="'+esc(id)+'">'+label+'</button>';
  const hint=str=>'<p class="bp-hint">'+esc(str)+'</p>';
  const block=(title,rows)=>'<h4>'+title+'</h4><div class="bp-group">'+rows+'</div>';
  const row=(name,end,glyph='',desc='')=>'<div class="bp-row">'+(glyph?icon(glyph):'')+'<span>'+name+(desc?hint(desc):'')+'</span>'+end+'</div>';
  const fold=(label,value,body,glyph='',key='')=>'<details data-bp-section="'+key+'"><summary>'+row(label,'<small>'+esc(value)+'</small>'+icon('chevron-right'),glyph)+'</summary><div class="bp-detail">'+body+'</div></details>';
  const rates={twice:'每天两次 · 12、20 点',dense:'每两小时 · 08 至 20 点',always:'每两小时 · 全天',four:'每四小时 · 08 至 20 点',morning:'每天 08 点',orca:'每天 08、13 点'};
  const sources={recent:'近期 Work',mine:'负责和监控的 Work',none:'无'};
  function notify(bot,event,text){
    const cfg=get(bot)?.config;
    if(cfg&&(cfg.mute||!cfg.enabled||cfg[event]===false||event==='interrupted'&&!cfg.failed))return;
    if((document.hidden||!document.hasFocus())&&window.Notification?.permission==='granted'){
      try{new Notification('Eggist',{body:text,tag:'bot-'+bot+event});return;}catch{}
    }
    let list=document.querySelector('.bt-notice');
    if(!list){list=document.createElement('div');list.className='bt-notice';list.setAttribute('role','status');document.body.append(list);}
    const item=document.createElement('button');
    item.type='button';item.textContent=text;item.onclick=()=>item.remove();list.append(item);
    if(list.childElementCount>4)list.firstElementChild.remove();
    setTimeout(()=>item.remove(),9000);
  }
  function update(response){
    const old=entries;
    entries=new Map((response.patrol||[]).map(e=>[e.bot,e]));
    if(scope&&scope!==response.scope){
      document.querySelector('#desk-dialog:has(.bp-panel)')?.close();
      document.querySelector('.bt-notice')?.remove();
    }
    const announced=new Set();
    if(scope===response.scope)for(const [bot,r] of entries){
      const fresh=r.items.filter(x=>!x.read&&!announced.has(x.id)&&!old.get(bot)?.items.some(y=>y.id===x.id));
      if(r.config.enabled&&!r.config.mute)for(const item of fresh)announced.add(item.id);
      if(fresh.length)notify(bot,'patrol',(AgentDesk.roomData().bots.find(b=>b.id===bot)?.name||'Bot')+' · 巡场发现 '+fresh.length+' 项需要处理');
    }
    scope=response.scope;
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
      await BotRoom.request('patrol',{bot,scope,action:'restore',rev:get(bot).rev});
      el.closest('dialog').close();await BotRoom.refreshRooms();await AgentDesk.refresh();
    }catch(err){document.querySelector('#desk-dialog .ad-warning').textContent=err.message;}
  });
  async function mount(panel,b,patrol){
    const dialog=panel.closest('dialog'),bot=b.id;
    let profile,projects,busy=false,account;
    const warning=msg=>{if(panel.isConnected)dialog.querySelector('.ad-warning').textContent=msg;};
    function draw(){
      const r=profile,c=r.config;
      const opened=[...panel.querySelectorAll('details[open]')].map(el=>el.dataset.bpSection);
      const toggle=(k,name,glyph='',desc='')=>row(name,'<input type="checkbox" role="switch" aria-label="'+name+'" data-setting="'+k+'" '+(c[k]?'checked':'')+'>',glyph,desc);
      const select=(k,title,list)=>'<select data-setting="'+k+'" aria-label="'+title+'">'+Object.entries(list).map(([id,label])=>
        '<option value="'+esc(id)+'" '+(String(c[k])===id?'selected':'')+'>'+esc(label)+'</option>').join('')+'</select>';
      const area=(k,label,max,desc)=>hint(desc)+'<textarea aria-label="'+label+'" data-text="'+k+'" rows="4" maxlength="'+max+'">'+esc(c[k])+'</textarea>'+button('save','保存'+label,k);
      const items=r.items.map((x,i)=>'<article '+(i>2?'class="bp-extra"':'')+'><b>'+esc(x.title)+'</b>'+hint(x.group+' · '+x.why)+button('read',x.read?'再次查看':'查看工作',x.id)+button('snooze','稍后一天',x.id)+button('dismiss','忽略',x.id)+'</article>').join('');
      const plan=select('rate','巡场频率',rates)+toggle('weekdays','仅工作日')+
        hint('按本机时间检查近期 Work。服务恢复后仅补查当天最近一次，只有需要你处理的新变化才提醒。')+
        hint('上次 '+date(r.last)+(r.last?' · 检查了 '+r.total+' 项':'')+'　下次 '+date(r.next))+
        (r.error?hint(r.error):'')+button('now','立即巡场')+
        (items||hint(r.last?'没有需要处理的变化':'尚未巡场'))+(r.items.length>3?button('more','显示全部 '+r.items.length+' 项'):'')+
        area('focus','关注词',500,'可选，按项目名或标题筛选。多个词用空格分隔，命中任意一个即可。');
      const projectOptions={'':'不绑定（独立 Bot）',...Object.fromEntries(projects.map(p=>[p.id,p.name]))};
      if(r.disconnected)projectOptions[c.project]='已断开，请重新绑定';
      const summary=Object.keys({files:1,reminders:1}).filter(k=>c[k]).length;
      const a2a=b.id==='momo'&&window.EggistA2A?'<button type="button" data-a2a="manage">管理 Momo 访客邀请</button>':'';
      panel.innerHTML=block('智能体',
        fold('智能体','Codex',hint('通过本机 Codex App Server 运行。模型可在各对话底部选择。'),'bot','agent')+
        row('权限',select('readOnly','权限',{false:'与聊天相同',true:'始终只读'}),'settings')+
        fold('电脑',/Win/i.test(navigator.platform)?'本地 Windows':'本机',hint('使用当前设备和登录账号。自动巡场需要本机 Eggist 服务运行。'),'user','host')+
        toggle('enabled','已启用','',c.enabled?'':'保留历史，暂停新任务和后台计划'))+
        block('项目',row('绑定项目',select('project','绑定项目',projectOptions),'folder')+hint('限定巡场范围，并作为新建工作的默认项目。主聊天和工作讨论保持独立只读。'))+
        block('计划','<div class="bp-split">'+fold('巡视',c.rate==='twice'?'12、20 点':rates[c.rate].split(' · ')[0],plan,'eye','plan')+
        toggle('schedule','自动巡场')+'</div>'+toggle('night','记忆维护','clock','每晚零点更新工作统计，保留手写记忆'))+
        block('事项',row('多久算长期无活动',select('inactive','长期无活动',Object.fromEntries([1,2,3,5,7,14,30].map(n=>[n,n+' 天']))),'clock'))+
        block('灵魂与记忆',fold('灵魂',c.soul?'已设置':'沿用职责',area('soul','灵魂',3000,'为新会话补充性格、语气和工作偏好。'),'bot','soul')+
        fold('记忆',(Number(!!c.memory)+Number(!!r.digest))+' 份',area('memory','记忆',8000,'仅写入你希望此 Bot 在新会话中使用的长期事实。保留最近五个旧版本。')+(r.history?.length?button('undo','恢复上一版'):'')+button('forget','清除全部记忆')+button('tidy','立即维护')+
          hint(r.nightError||r.digest||'尚无夜间摘要'),'folder','memory'))+
        block('访问权限',fold('连接器',sources[c.source],select('source','连接器',sources)+hint('只读本机已同步的项目索引。选择「无」暂停巡视和记忆维护。'),'folder','source')+
        fold('谁可以提问','仅你',hint('只有本机用户能操作真实 Bot。访客在独立空间提问，无法读取这里的项目和记忆。')+a2a,'user','audience')+
        fold('工具',summary+' 个',toggle('files','本机文件库与文档')+toggle('reminders','定时提醒')+hint('控制此 Bot 的对话工具菜单，已创建的提醒仍会生效。'),'settings','tools')+
        fold('技能',c.skills?'已设置':'无',area('skills','技能',3000,'为新会话保存可复用的工作步骤，例如审查清单。不会安装或运行外部脚本。'),'bot','skills')+
        fold('分享','',hint('导出名称、头像和职责。请先检查职责中是否含有私人信息。不会附带对话、记忆、项目或访问权限。')+button('share','导出 Bot 模板')+a2a,'share','share'))+
        block('通知',toggle('mute','静音通知','bell','关闭横幅和系统通知，保留未读标记')+toggle('approval','需要权限')+
          toggle('completed','任务完成')+toggle('failed','无法完成')+
          (window.Notification?.permission==='default'?button('notifications','允许系统通知'):hint(window.Notification?.permission==='granted'?'应用在后台时使用系统通知':'当前使用应用内通知')))+
        '<div class="bp-danger">'+fold('删除 Bot…','',hint('从本账号移除并暂停计划，保留历史和原工作。可从添加 Bot 页面恢复。输入完整名称确认。')+
          '<input aria-label="确认删除名称" placeholder="'+esc(b.name)+'">'+button('delete','确认删除'),'trash','delete')+'</div>';
      for(const d of panel.querySelectorAll('details'))d.open=opened.includes(d.dataset.bpSection);
      if(patrol){
        const plan=panel.querySelector('[data-bp-section=plan]');plan.open=true;
        plan.scrollIntoView({block:'center'});patrol=false;
      }
    }
    async function submit(action,params={}){
      if(busy||account!==scope)return;
      busy=true;
      warning('');
      const inputs=[...panel.querySelectorAll('[data-text]')].filter(t=>t.value!==profile.config[t.dataset.text]&&!Object.hasOwn(params.config||{},t.dataset.text)&&!(t.dataset.text==='memory'&&['forget','undo'].includes(action)));
      const scroll=dialog.scrollTop;
      panel.inert=true;
      try{
        const data=await BotRoom.request('patrol',{bot,scope:account,action,rev:profile.rev,...params});
        if(account!==scope||!panel.isConnected)return;
        profile=data.profile;projects=data.projects;
        if(action==='delete'){dialog.close();AgentDesk.backToBots();}
        else{
          draw();
          for(const t of inputs)panel.querySelector('[data-text='+t.dataset.text+']').value=t.value;
          dialog.scrollTop=scroll;
        }
        await BotRoom.refreshRooms();BotRoom.controls();
        if(Store.state.view==='home')AgentDesk.home();
        if(action==='delete'){if(Store.state.view==='bots')setView('home');return;}
        if(action==='read'){
          const item=profile.items.find(x=>x.id===params.id);
          const w=AgentDesk.roomData().all.find(x=>x.key===item?.key&&x.project===item.project);
          if(!w)throw Error('工作已变化，请重新巡场');
          dialog.close();BotRoom.openWork(bot,w);
        }
      }catch(e){
        warning(e.message);
        for(const input of panel.querySelectorAll('[data-setting]')){
          const value=profile.config[input.dataset.setting];
          if(input.type==='checkbox')input.checked=value;else input.value=String(value);
        }
      }finally{busy=false;panel.inert=false;}
    }
    panel.onchange=e=>{
      const t=e.target,k=t.dataset.setting;
      if(!k)return;
      const v=t.type==='checkbox'?t.checked:k==='inactive'?Number(t.value):k==='readOnly'?t.value==='true':t.value;
      void submit('save',{config:{[k]:v}});
    };
    panel.onclick=async e=>{
      const el=e.target.closest('[data-bp]');
      if(!el)return;
      const {bp:op,item:id}=el.dataset;
      if(op==='more'){el.remove();panel.querySelectorAll('.bp-extra').forEach(x=>x.classList.remove('bp-extra'));return;}
      if(op==='share'){
        const {name,avatar,avatarColor,brief}=b;
        const url=URL.createObjectURL(new Blob([JSON.stringify({name,avatar,avatarColor,brief},null,2)],{type:'application/json'}));
        const a=document.createElement('a');a.href=url;a.download='Eggist-bot.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),60000);return;
      }
      if(op==='notifications'){await Notification.requestPermission();el.textContent=Notification.permission==='granted'?'已允许系统通知':'系统通知未开启';return;}
      if(op==='forget'&&!window.confirm('清除这位 Bot 的记忆、历史版本和统计摘要？已有聊天记录会保留。'))return;
      if(op==='save')return submit('save',{config:{[id]:panel.querySelector('[data-text='+id+']').value}});
      if(op==='delete')return submit('delete',{confirm:panel.querySelector('.bp-danger input').value});
      return submit(op,{id});
    };
    panel.innerHTML=hint('读取本机设置…');
    try{
      if(!scope)await BotRoom.refreshRooms();
      if(!scope)throw Error('请等待本机账号连接后重试');
      account=scope;
      const data=await BotRoom.request('patrol?'+new URLSearchParams({scope,bot}));
      if(!panel.isConnected||account!==scope)return;
      profile=data.profile;projects=data.projects;draw();
    }catch(e){panel.innerHTML=hint(e.message)+button('retry','重试');panel.onclick=()=>mount(panel,b,patrol);}
  }
  return {mount,update,get,notify,recycle};
})();
