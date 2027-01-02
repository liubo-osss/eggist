'use strict';
window.createWorkspaceDesktop=function(){
 const native=window.eggistDesk?.workspaceDesktop;
 const desktopName='GPT 的桌面（测试版）';
 let vmInfo=null,vmSeq=0;
 let pane,stream,timer,unsubscribe,revision=0,epoch=0,source=null,live=false,job=0,working=false;
 const get=s=>pane.querySelector(s);
 const by=key=>get('[data-screen="'+key+'"]');
 const button=(id,text,cls='outline')=>'<button type="button" data-screen="'+id+'" class="'+cls+'">'+text+'</button>';
 function view(){
  return '<div class="body scroll ep-desktops">'+
   '<div class="ed-switch" aria-label="选择桌面" role="group">'+
   '<button type="button" data-screen="home"><span class="ed-tile ed-local"></span><span><b>我的桌面</b><small>返回本机工作</small></span></button>'+
   '<button type="button" data-screen="gpt"><span class="ed-tile ed-ai"><img src="./assets/models/openai.svg" alt=""></span><span><b>'+desktopName+'</b><small class="ed-state">未连接</small></span></button></div>'+
   '<div class="ed-shelf" hidden><div class="ed-list" aria-label="应用桌面"></div>'+button('add','添加应用')+'</div>'+
   '<section class="ed-stage" aria-label="'+desktopName+'预览">'+
   '<div class="ed-bar"><div class="flex"><i class="dot"></i><b>'+desktopName+'</b><small class="ed-name cut"></small></div>'+
    '<div class="ed-actions">'+button('save-vm','保存并暂停')+button('folders','文件夹')+button('pip','小窗')+button('full','全屏查看')+button('back','返回我的桌面')+'</div></div>'+
   '<div class="ed-frame"><video muted autoplay playsinline hidden></video><img class="ed-shot" alt="GPT 桌面画面" hidden>'+
   '<div class="ed-welcome"><h2>连接应用窗口</h2><p></p><div class="ed-actions">'+button('quick-create','创建虚拟机','primary')+button('manage','虚拟机管理')+button('connect','连接应用')+'</div></div>'+
   '<div class="ed-vms" hidden><h3>虚拟机管理</h3>'+
    '<div class="ed-install" hidden><small>第 1 步 · 安装虚拟机软件</small><b></b><p></p>'+
     '<div class="ed-actions">'+button('vm-install','一键安装 VirtualBox','primary')+button('vm-oracle','官网手动安装','link')+'</div>'+
     '<div class="ed-install-result" role="status" aria-live="polite"></div></div>'+
    '<p class="ed-host"></p>'+
    '<div class="ed-pool" hidden><select aria-label="我的虚拟机"></select><small></small><div class="ed-actions">'+button('resume','启动或恢复','primary')+button('login','登录与同步')+'</div></div>'+
    '<div class="ed-actions">'+button('create','创建虚拟机','primary')+button('custom','更换位置或镜像')+button('refresh','刷新')+button('return','返回')+'</div><div class="ed-actions ed-help">'+button('vm-component','查看组件文件','link')+button('vm-windows','获取 Windows 镜像','link')+'</div></div>'+
   '<div class="ed-picker" hidden><label>画面来源<select aria-label="画面来源"></select></label><p></p><div class="ed-actions">'+button('cancel','取消')+button('use','连接','primary')+'</div></div></div>'+
   '<div class="ed-migration" hidden><div class="ed-config"><small>在虚拟机内安装 Windows 和 VirtualBox 增强功能。重启后，在这里配置浏览器。</small><div class="ed-actions"><select aria-label="同步浏览器"></select>'+button('sync','配置浏览器与同步','primary')+'</div></div>'+
    '<div class="ed-verify" hidden><p>在虚拟机的「此电脑」打开新挂载的 Eggist 盘，双击 Start.cmd，或在虚拟机中运行下方路径。按提示安装、设为默认，在浏览器中登录并开启同步。网页和其他应用按需扫码或验证。</p><code></code><div class="ed-actions">'+button('verified','我已完成验证','primary')+button('later','稍后再做')+'</div></div></div>'+
   '<div class="ed-task" hidden><div class="ed-entry"><input aria-label="给 GPT 的任务" maxlength="3000" placeholder="让 GPT 在这个窗口做什么？">'+button('ask','交给 GPT','primary')+'</div>'+
    '<div class="ed-decision" aria-live="polite" hidden><span></span><div class="ed-actions">'+button('abort','停止任务')+button('approve','确认执行','primary')+'</div></div>'+
    '<small>提交会将当前画面和控件信息发送给 Codex。每步须确认，请避开密码和私人信息。</small></div>'+
   '<div class="ed-foot"><span role="status"></span>'+button('stop','断开连接','link')+'</div></section></div>';
 }
 function mount(el){
  if(pane===el)return;
  stop();pane=el;
  pane.onclick=e=>{
   const control=e.target.closest('[data-screen]');
   const action=control?.dataset.screen;
   if(!action)return;
   const current=pane;
   handle(action,control.dataset.desktop).catch(err=>{if(pane===current)note(clean(err))});
  };
  state('idle');
  if(native){
   unsubscribe=window.eggistDesk.onDesktopsChanged?.(removed=>{
    if(pane!==el)return;
    if(pane.dataset.state==='manage')manage();
    if(removed&&source?.desktop===removed){release();state('idle');note('应用桌面已移除，原应用仍在运行。')}
    refreshList();
   });
   refreshList();
  }
 }
 async function refreshList(){
  const n=++revision;
  let rows;
  try{rows=await native('desktops')}catch{return}
  if(!pane||n!==revision)return;
  const list=get('.ed-list'),scroll=list.scrollLeft;
  get('.ed-shelf').hidden=!rows.length;
  list.replaceChildren(...rows.map(row=>{
   const entry=document.createElement('div'),open=document.createElement('button'),remove=document.createElement('button');
   const name=document.createElement('b'),hint=document.createElement('small');
   name.textContent=row.name;
   hint.textContent=[row.status==='live'?'预览中':'',row.agent?'来自 '+row.agent:'',row.hasTask?'任务草稿':'',row.title!==row.name?row.title:''].filter(Boolean).join(' · ')||'点击预览';
   entry.className='ed-item';
   open.type=remove.type='button';
   open.title=row.title;open.dataset.screen='open';open.dataset.desktop=row.id;
   open.setAttribute('aria-pressed',String(row.status==='live'));
   open.append(name,hint);
   remove.textContent='移除';remove.setAttribute('aria-label','移除桌面 '+row.name);
   remove.dataset.screen='remove';remove.dataset.desktop=row.id;
   entry.append(open,remove);return entry;
  }));
  list.scrollLeft=scroll;
 }
 function note(text){get('.ed-foot [role=status]').textContent=text}
 function clean(err){return (err?.message||'操作未完成').split('Error: ').at(-1).slice(0,200)}
 function state(mode,reason){
  live=mode==='live';
  pane.dataset.state=mode;
  const selecting=mode==='pick',busy=mode==='wait';
  const fs=document.fullscreenElement===get('.ed-stage');
  get('.ed-state').textContent=({manage:'虚拟机管理',idle:'未连接',pick:'选择来源',wait:'正在连接',live:'实时预览',lost:'已中断'})[mode];
  const label=source?.count===0?' · 当前未识别到控件':source?.count>0?' · '+source.count+' 个控件':'';
  get('.ed-name').textContent=(source?.name||'')+label;
  get('video').hidden=!live||!stream;
  get('.ed-shot').hidden=!live||!!stream;
  const managing=mode==='manage',manual=live&&source.kind==='vm'&&!source.control;
  get('.ed-vms').hidden=!managing;
  get('.ed-welcome').hidden=live||selecting||managing;
  get('.ed-migration').hidden=!manual||source.headless;
  by('folders').disabled=manual&&!get('.ed-verify').hidden;
  by('save-vm').hidden=!live||source.kind!=='vm'||fs;
  by('quick-create').hidden=by('manage').hidden=!native||busy;
  get('.ed-task').hidden=!native||!live||manual||source?.previewOnly;
  get('.ed-picker').hidden=!selecting;
  get('h2').textContent=busy?'正在连接…':mode==='lost'?'画面已中断':native?'为 GPT 准备独立桌面':'连接应用窗口';
  get('.ed-welcome p').textContent=reason||(busy?'正在等待第一帧画面。':native?'在虚拟机里运行任务，保留应用和登录环境。也可以单独连接本机应用窗口。':'请选择一个应用窗口进行预览。');
  by('connect').hidden=busy;
  by('add').disabled=selecting||busy;
  by('gpt').disabled=selecting||busy||managing;
  by('stop').hidden=!live&&!busy;
  by('full').hidden=!live||fs;
  by('back').hidden=!fs;
  by('pip').hidden=!live||fs||!stream||!document.pictureInPictureEnabled;
  by('folders').hidden=!live||fs||source?.kind!=='vm';
  by('ask').disabled=source?.kind!=='vm'&&source?.count===undefined;
  if(fs)return note('按 Esc 返回工作区。');
  if(managing)return note('Codex 与 Eggist 创建的虚拟机都在这里。');
  if(!live)return note('仅预览时画面留在本机。');
  if(source.kind==='window'){
   if(source.previewOnly)return note('此窗口暂时仅支持预览。');
   if(source.count===0)return note('可让 GPT 查看画面。请将应用恢复到正常大小后重新连接。');
   return note(source.count?'应用可能弹窗或自行切换焦点。仅支持可识别的控件。':'正在本机检查可操作控件…');
  }
  note(manual&&source.headless?'请先保存并暂停，再选「登录与同步」打开窗口。':manual?'由你在虚拟机窗口操作，登录期间 GPT 已停用。':'只向无界面虚拟机发送操作。断开预览后仍会运行。');
 }
 function release(){
  ++epoch;++vmSeq;clearTimeout(timer);
  if(!pane)return;
  ++job;working=false;
  get('.ed-entry input').value='';
  get('.ed-decision span').textContent='';get('.ed-decision').hidden=true;get('.ed-entry').hidden=false;
  if(document.fullscreenElement===get('.ed-stage'))document.exitFullscreen().catch(()=>{});
  if(document.pictureInPictureElement===get('video'))document.exitPictureInPicture().catch(()=>{});
  for(const track of stream?.getTracks()||[])track.stop();
  if(source&&native)native('disconnect').catch(()=>{});
  source=null;stream=null;live=false;
  get('video').srcObject=null;get('.ed-shot').removeAttribute('src');
  get('.ed-picker select').replaceChildren();
  get('.ed-config').hidden=false;get('.ed-verify').hidden=true;get('.ed-verify code').textContent='';
 }
 function stop(){
  if(!pane)return;
  ++revision;unsubscribe?.();unsubscribe=null;
  release();pane.onclick=null;pane=null;
 }
 function lost(message){
  release();state('lost',message);
 }
 function installPanel(info){
  const setup=info.setup||{},running=setup.mode==='busy',manual=setup.mode==='manual'||!!info.installed;
  const panel=get('.ed-install'),button=by('vm-install');
  by('vm-component').hidden=running||!setup.componentVersion;
  by('vm-component').textContent='查看随附组件 · VirtualBox '+(setup.componentVersion||'');
  panel.hidden=!running&&!info.issue;
  if(panel.hidden)return;
  get('.ed-install b').textContent=running?'正在安装 VirtualBox…':info.installed?'检查已有的 VirtualBox':'先安装 VirtualBox 基础版';
  const how=setup.mode==='bundle'?'已找到随附的独立安装包，无需下载。Eggist 会校验文件和 Oracle 签名。':'由 Windows 包管理器下载、校验并安装 VirtualBox 和必要的运行库。';
  get('.ed-install p').textContent=running?'正在校验并启动安装。若 Windows 弹出管理员授权提示，请核对发布者后选择「是」。安装结束后会自动检测。':
   info.installed?info.issue:manual?'未找到可用的自动安装方式。请在 Oracle 官网选择 Windows 基础版，安装后点击刷新。':
   how+'安装时会自动申请管理员权限，网络可能短暂中断。';
  button.hidden=manual&&!running;
  button.disabled=running;
  button.textContent=running?'正在安装…':'一键安装 VirtualBox';
  by('vm-oracle').hidden=running;
  get('.ed-install-result').textContent=running?'':setup.message||'';
 }
 async function installBox(){
  const seq=epoch;
  installPanel({setup:{mode:'busy'}});
  try{await native('vm-install')}
  catch(err){if(pane&&seq===epoch&&pane.dataset.state==='manage')return manage(clean(err))}
  if(pane&&seq===epoch&&pane.dataset.state==='manage')return manage();
 }
 async function manage(message){
  const n=++vmSeq;
  state('manage');
  const host=get('.ed-host'),pool=get('.ed-pool'),select=get('.ed-pool select');
  if(!vmInfo)get('.ed-install').hidden=true;
  pool.hidden=true;host.textContent='正在检查 VirtualBox 和可用空间…';
  by('create').disabled=by('custom').disabled=true;
  try{
   const info=await native('vm-status');
   if(!pane||n!==vmSeq)return;
   vmInfo=info;
   const browser=info.browsers.find(b=>b.value===info.key)?.name;
   const enough=info.host.ram>=8&&info.host.cpu>=4;
   installPanel(info);
   const installing=info.setup?.mode==='busy';
   host.textContent=[info.issue||installing?'第 2 步 · 创建 Windows 虚拟机':'VirtualBox 已就绪',
    '默认浏览器 '+(browser||'待选择')+' · 可用内存 '+info.host.ram+' GiB · 用户目录剩余 '+info.host.free+' GiB',
    !enough?'可用内存需达到 8 GiB，逻辑处理器至少 4 个。':'',
    '创建时需要 Windows 11 x64 镜像和至少 64 GiB 可用空间，可选择其他磁盘。'].filter(Boolean).join('\n');
   by('create').disabled=by('custom').disabled=!!info.issue||!enough||installing;
   by('create').hidden=!!info.issue||installing;
   by('vm-windows').hidden=installing;
   by('custom').hidden=!!info.issue||!info.machines.length;
   select.replaceChildren(...info.machines.map(m=>new Option(m.name,m.id)));
   pool.hidden=!info.machines.length;
   if(info.selected)select.value=info.selected;
   select.onchange=()=>{
    const m=info.machines.find(m=>m.id===select.value);
    if(!m)return;
    const current=m.id===info.selected;
    const status=({running:'运行中',saved:'已保存',poweroff:'已关机',paused:'已暂停，请在 VirtualBox 恢复'})[m.state]||'请在 VirtualBox 检查状态';
    const desc=current&&info.verified?' · 已手动确认同步':'';
    get('.ed-pool small').textContent=status+desc+'。首次请选「登录与同步」，完成后保存并暂停。';
    by('resume').disabled=by('login').disabled=!['running','saved','poweroff'].includes(m.state);
    by('resume').textContent=m.state==='running'?'连接预览':m.state==='saved'?'恢复桌面':'启动桌面';
   };
   select.onchange();
   if(message)note(message);
   else if(!info.issue&&info.setup?.message)note(info.setup.message);
  }catch(e){if(pane&&n===vmSeq)host.textContent=clean(e)}
 }
 async function createVM(custom){
  const seq=++epoch;++vmSeq;
  state('wait','正在准备虚拟机，请在对话框中确认配置。');
  source={kind:'creating'};
  try{
   const vm=await native(custom?'vm-custom':'vm-create');
   if(seq!==epoch)return;
   source=null;
   return manage(vm?'已启动 '+vm.name+'。请在虚拟机窗口完成 Windows 安装。':'已取消创建。');
  }catch(e){if(seq===epoch){source=null;return manage(clean(e))}}
 }
 async function choose(){
  if(!native)return connect('window');
  const seq=++epoch;
  state('wait','正在查找可用的桌面…');
  try{
   const list=await native('list');
   if(seq!==epoch)return;
   const select=get('.ed-picker select');select.replaceChildren();
   for(const [type,label,items] of [['window','已打开的窗口',list.windows]]){
    if(!items?.length)continue;
    const group=document.createElement('optgroup');group.label=label;
    for(const item of items){
     const option=new Option(item.name,item.id);
     option.dataset.kind=type;group.append(option);
    }
    select.append(group);
   }
   if(!select.options.length)return lost('未找到可用窗口。请先打开要连接的应用，再重试。');
   const placeholder=new Option('请选择画面来源','',true,true);
   placeholder.disabled=true;
   select.prepend(placeholder);select.selectedIndex=0;
   const hint=get('.ed-picker p');
   select.onchange=()=>{
    by('use').disabled=!select.value;
    if(!select.value){
     hint.textContent='选择要连接的应用窗口。桌面列表会保留到退出 Eggist。';
     return;
    }
    hint.textContent=select.selectedOptions[0]?.dataset.kind==='vm'?'可以启动已关闭的虚拟机。画面将按秒刷新。':
      '仅连接所选窗口。可操作的控件由应用提供，未适配的窗口只能预览。';
   };
   select.onchange();state('pick');select.focus();
  }catch{if(seq===epoch)lost('读取桌面列表失败，请返回 Eggist 后重试。')}
 }
 async function frames(seq){
  if(seq!==epoch)return;
  if(!document.hidden){
   try{
    const frame=await native('frame',source.id);
    if(seq!==epoch)return;
    if(frame){
     const image=get('.ed-shot');
     image.src=frame;
     await image.decode();
     if(seq!==epoch)return;
     if(!live)state('live');
     get('.ed-name').textContent=source.name+' · '+new Date().toLocaleTimeString();
    }
   }catch{if(seq===epoch)lost('读取失败，请检查虚拟机是否仍在运行。');return}
  }
  if(seq===epoch)timer=setTimeout(()=>frames(seq),850);
 }
 async function connect(kind,id){
  const seq=++epoch;
  const saved=kind==='open-desktop',vm=kind==='vm'||kind==='vm-login';
  source={kind:vm?'vm':saved?'window':kind,id,desktop:saved?id:null};state('wait');
  try{
   if(native){
    const info=await native(kind,id);
    if(seq!==epoch)return;
    if(!info){release();state('idle');return}
    source.name=info.name;source.desktop=info.desktop;
    if(info.task)get('.ed-entry input').value=info.task;
    if(vm){
     source.control=info.control;source.headless=info.headless;
     const browser=get('.ed-config select');
     browser.replaceChildren(...vmInfo.browsers.map(b=>new Option(b.name,b.value)));
     if(vmInfo.key)browser.value=vmInfo.key;
     return frames(seq);
    }
   }
   const media=await navigator.mediaDevices.getDisplayMedia({
    video:{displaySurface:'window',frameRate:{ideal:24,max:30}},audio:false,
    selfBrowserSurface:'exclude',monitorTypeSurfaces:'exclude',surfaceSwitching:'exclude'
   });
   if(seq!==epoch){media.getTracks().forEach(t=>t.stop());return}
   stream=media;
   const track=media.getVideoTracks()[0];
   if(track.getSettings().displaySurface!=='window')return lost('请选择窗口，不要选择整个屏幕或浏览器标签页。');
   source.name=source.name||track.label;
   track.onended=()=>{if(seq===epoch)lost('来源窗口已关闭或已停止共享。')};
   track.onmute=()=>{if(seq===epoch)lost('画面不可用，请恢复来源窗口后重新连接。')};
   const video=get('video');
   video.muted=true;video.srcObject=media;
   timer=setTimeout(()=>{if(seq===epoch&&!live)lost('等待画面超时，请检查来源窗口。')},12000);
   await video.play();
   if(seq===epoch)clearTimeout(timer);
   if(seq===epoch)state('live');
   if(seq===epoch&&native){
    try{
     const count=await native('window-controls');
     if(seq===epoch){source.count=count;state('live')}
    }catch{if(seq===epoch&&!working){source.previewOnly=true;state('live')}}
   }
  }catch(e){
   if(seq===epoch)lost(vm?clean(e):saved&&e.message?.includes('原窗口')?'窗口已关闭或标题已改变，请移除后重新连接。':e.name==='NotAllowedError'?'未获得窗口共享许可，请选择要查看的窗口。':'连接失败，请检查桌面来源并重试。');
  }
 }
 function image(){
  const video=get('video'),canvas=document.createElement('canvas');
  if(!video.videoWidth||video.readyState<2)throw Error('请等待窗口画面就绪');
  const k=Math.min(1,1320/video.videoWidth,950/video.videoHeight);
  canvas.width=video.videoWidth*k;canvas.height=video.videoHeight*k;
  canvas.getContext('2d').drawImage(video,0,0,canvas.width,canvas.height);
  return canvas.toDataURL('image/jpeg',.76);
 }
 function decision(text,approve=false){
  get('.ed-entry').hidden=working;
  get('.ed-decision').hidden=false;get('.ed-decision span').textContent=text;
  by('approve').hidden=!approve;by('abort').hidden=!working;
 }
 function finish(text){
  ++job;working=false;decision(text);
  native('cancel-task').catch(()=>{});
 }
 async function step(approve){
  if(!live||!native||working!==approve)return;
  const goal=get('.ed-entry input').value.trim();
  if(!goal&&!approve){get('.ed-entry input').focus();return}
  const n=++job;
  working=true;
  try{
   if(approve){
    decision('正在执行已确认的操作…');
    if(source.kind==='vm')await native('vm-approve',{id:source.id});else await native('approve');
    await new Promise(r=>setTimeout(r,950));
    if(n!==job)return;
   }
   decision('GPT 正在查看画面…');
   const a=source.kind==='vm'?await native(approve?'vm-next':'vm-plan',{id:source.id,goal}):await native(approve?'next-step':'plan',{goal:approve?undefined:goal,img:image()});
   if(n!==job)return;
   if(a.kind==='blocked'||a.kind==='done')return finish((a.kind==='done'?'GPT 回复 · ':'需要协助 · ')+a.note);
   const verb={enter:'按 Enter',tab:'按 Tab',escape:'按 Esc',up:'上滚',down:'下滚',type:source.kind==='vm'?'键入':'替换输入框内容',click:'点击',select:'选择'}[a.kind];
   decision(a.note+'\n'+verb+(a.label?'「'+a.label+'」':'')+(a.text?' → '+a.text:''),true);
  }catch(e){if(n===job)finish(clean(e))}
 }
 async function handle(cmd,id){
  if(['open','add','remove'].includes(cmd)){
   if(working)return note('请先完成或停止当前任务。');
   if(pane.dataset.state==='wait')return;
   if(cmd==='remove')return native('remove-desktop',id);
   if(cmd==='open'&&source?.desktop===id&&live)return get('.ed-stage').requestFullscreen();
   release();
   return cmd==='open'?connect('open-desktop',id):choose();
  }
  switch(cmd){
   case 'vm-install':return installBox();
   case 'manage':case 'refresh':return manage();
   case 'return':release();state('idle');return;
   case 'vm-component':case 'vm-oracle':case 'vm-windows':return native(cmd);
   case 'quick-create':case 'create':case 'custom':return createVM(cmd==='custom');
   case 'login':case 'resume':return connect(cmd==='login'?'vm-login':'vm',get('.ed-pool select').value);
   case 'save-vm':{
    if(working)return note('请先停止 GPT 任务。');
    const seq=epoch;
    if(await native('vm-save',source.id)&&seq===epoch){release();return manage('已保存并暂停，下次可直接恢复。')}
    return;
   }
   case 'sync':{
    const seq=epoch;
    const unc=await native('vm-migrate',{id:source.id,key:get('.ed-config select').value});
    if(!unc||seq!==epoch)return;
    get('.ed-verify code').textContent=unc;
    by('folders').disabled=true;
    get('.ed-config').hidden=true;get('.ed-verify').hidden=false;
    return;
   }
   case 'verified':case 'later':{
    const seq=epoch;
    if(await native('vm-finish',{id:source.id,verified:cmd==='verified'})&&seq===epoch){
     by('folders').disabled=false;
     get('.ed-verify code').textContent='';get('.ed-config').hidden=false;get('.ed-verify').hidden=true;
     note('已撤销迁移共享。请保存并暂停，再恢复桌面交给 GPT。');
    }
    return;
   }
   case 'ask':return step(false);
   case 'approve':return step(true);
   case 'abort':return finish('任务已停止。已发出的动作请核对结果。');
   case 'connect':return choose();
   case 'gpt':
    if(!live)return native?manage():choose();
   case 'full':return get('.ed-stage').requestFullscreen();
   case 'pip':return document.pictureInPictureElement?document.exitPictureInPicture():get('video').requestPictureInPicture();
   case 'folders':{
    const seq=epoch;
    try{
     const result=await native('folders',source.id);
     if(result&&seq===epoch)note(result);
    }catch{if(seq===epoch)note('操作未确认，请在 VirtualBox 核对临时共享。')}
    return;
   }
   case 'cancel':case 'stop':release();state('idle');return;
   case 'back':case 'home':
    if(document.fullscreenElement)await document.exitFullscreen();
    if(native)return native('home');
    note('当前为浏览器版，请切回本机应用。');return;
   case 'use':{
    const option=get('.ed-picker select').selectedOptions[0];
    if(option)return connect(option.dataset.kind,option.value);
   }
  }
 }
 document.addEventListener('keydown',e=>{
  if(e.key==='Escape'&&pane&&document.fullscreenElement===get('.ed-stage')){
   e.preventDefault();e.stopPropagation();document.exitFullscreen().catch(()=>{});
  }
 },true);
 document.addEventListener('fullscreenchange',()=>{if(pane)state(pane.dataset.state,get('.ed-welcome p').textContent)});
 window.addEventListener('pagehide',stop);
 return {view,mount,stop};
};
