'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {execFile}=require('node:child_process');
const {promisify}=require('node:util');
const run=promisify(execFile);
const uuid=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const shareName=/^Eggist-[0-9a-f]{16}$/;

function sharedFolders(info){
 const result=[];
 for(const [,name] of info.matchAll(/^SharedFolderName\w*Mapping\d+="([^"]+)"\r?$/gm)){
  if(shareName.test(name))result.push(name);
 }
 return result;
}

function registered(text){
 const items=[];
 for(const line of text.split(/\r?\n/)){
  const m=/^"(.+)" \{([\da-f-]+)\}$/i.exec(line.trim());
  if(m&&uuid.test(m[2])&&m[1]!=='<inaccessible>')items.push({name:m[1],id:m[2]});
 }
 return items;
}
function virtualBox(executable,execute=run){
 async function call(...args){
  const {stdout}=await execute(executable,args,{windowsHide:true,timeout:args[2]==='screenshotpng'?5000:['startvm','controlvm','createmedium'].includes(args[0])?120000:12000,maxBuffer:1024*1024});
  return stdout;
 }
 function state(info){return /^VMState="([^"]+)"/m.exec(info)?.[1]}
 return {
  call,
  async list(){return registered(await call('list','vms'))},
  async shares(id){
   if(!uuid.test(id))throw Error('虚拟机编号无效');
   return sharedFolders(await call('showvminfo',id,'--machinereadable'));
  },
  async share(id,dir,writable){
   if(!uuid.test(id)||!path.isAbsolute(dir))throw Error('共享目标无效');
   const name='Eggist-'+require('node:crypto').randomBytes(8).toString('hex');
   await call('sharedfolder','add',id,'--name',name,'--hostpath',dir,'--transient','--automount',...(writable?[]:['--readonly']));
   return name;
  },
  async unshare(id,name){
   if(!uuid.test(id)||!shareName.test(name))throw Error('共享目标无效');
   await call('sharedfolder','remove',id,'--name',name,'--transient');
  },
  async connect(id,confirm,mode='headless'){
   if(!uuid.test(id))throw Error('虚拟机编号无效');
   const found=(await this.list()).find(x=>x.id===id);
   if(!found)throw Error('虚拟机已移除，请重新选择');
   const status=state(await call('showvminfo',id,'--machinereadable'));
   const boot=['poweroff','saved'].includes(status);
   if(!boot&&status!=='running')throw Error('请先在 VirtualBox 中恢复或启动此虚拟机');
   if(!await confirm(found.name,boot))return null;
   if(boot)await call('startvm',id,'--type',mode);
   return {...found,boot};
  },
  async frame(id){
   if(!uuid.test(id))throw Error('虚拟机编号无效');
   const dir=await fs.promises.mkdtemp(path.join(os.tmpdir(),'eggist-view-'));
   const file=path.join(dir,'frame.png');
   try{
    await call('controlvm',id,'screenshotpng',file,'0');
    const {size}=await fs.promises.stat(file);
    if(size<24||size>32*1024*1024)throw Error('无效画面');
    const bytes=await fs.promises.readFile(file);
    if(bytes.readUInt32BE(0)!==0x89504e47)throw Error('无效画面');
    return 'data:image/png;base64,'+bytes.toString('base64');
   }finally{
    await fs.promises.unlink(file).catch(()=>{});
    await fs.promises.rmdir(dir).catch(()=>{});
   }
  }
 };
}

function install(win,validate){
 const {app,desktopCapturer,dialog,ipcMain}=require('electron');
 const contents=win.webContents,session=contents.session,channel='eggist-workspace-desktop';
 const {locate,createInstaller,findComponent}=require('./vm-installer.cjs');
 let exe=null,box=null;
 const light=require('./light-session.cjs').createSession();
 let bound=null,pending=null,busy=false,reading=false,generation=0,permitUntil=0;
 let offered=new Map();
 let selected=null;
 const {createCatalog,serve}=require('./app-desktops.cjs');
 const catalog=createCatalog(windows,removed=>{
  if(removed&&selected===removed)disconnect();
  if(!contents.isDestroyed())contents.send('eggist-desktops-changed',removed);
 });
 const profile=app.getPath('userData');
 const {createManager,browsers}=require('./vm-manager.cjs');
 let manager=createManager({profile,box});
 let vmTask=require('./vm-input.cjs').session({box});
 async function refreshBox(){
  if(bound||process.platform!=='win32')return;
  const found=await locate();
  if(!bound&&exe!==found){
   exe=found;
   box=exe?virtualBox(exe):null;
   manager=createManager({profile,box});
   vmTask=require('./vm-input.cjs').session({box});
  }
 }
 async function checkBox(){await refreshBox();return manager.status()}
 const installer=createInstaller({check:checkBox,notify(){
  if(!contents.isDestroyed())contents.send('eggist-desktops-changed',null);
 }});
 async function vmStatus(){
  const info=installer.active?await manager.status():await checkBox();
  info.setup=installer.active||!info.installed?await installer.status():{mode:'installed',message:installer.message};
  info.setup.componentVersion=findComponent()?.version||'';
  return info;
 }
 let guide=null,saving=false;
 const creator=require('./vm-create.cjs').creation({get manager(){return manager},profile,
  confirm:(...args)=>confirm(...args),
  async pick(title,iso){
   const result=await dialog.showOpenDialog(win,{title,properties:iso?['openFile']:['openDirectory','createDirectory'],
    ...(iso?{filters:[{name:'Windows 11 x64',extensions:['iso']}]}:{})});
   return result.canceled?null:result.filePaths[0];
  }
 });
 const stopSkill=serve(profile,{async dispatch(q){
  if(q?.op==='vm-status')return vmStatus();
  if(q?.op!=='vm-create')return catalog.dispatch(q);
  if(busy||bound||selected)throw Error('请先在 Eggist 断开当前桌面或等待操作完成');
  busy=true;
  try{
   await refreshBox();
   const result=await creator.start({fromSkill:true,valid:()=>!contents.isDestroyed()});
   return result||{state:'cancelled'};
  }finally{
   busy=false;
   if(!contents.isDestroyed())contents.send('eggist-desktops-changed',null);
  }
 }});
 function revokeGuide(){
  const old=guide;guide=null;
  if(old)old.revoke().catch(()=>console.warn('请在 VirtualBox 检查迁移共享'));
 }
 function disconnect(){
  vmTask.cancel();revokeGuide();generation++;bound=null;pending=null;selected=null;permitUntil=0;offered.clear();light.reset();catalog.stop();
 }
 // Only a user-picked application window can be streamed. Never capture a monitor or audio.
 session.setDisplayMediaRequestHandler((req,done)=>{
  const source=pending;
  pending=null;
  if(!source||source.until<Date.now()||req.frame!==contents.mainFrame||!req.userGesture||!req.videoRequested||req.audioRequested||!win.isFocused())return done({});
  if(!catalog.has(source.desktop))return done({});
  catalog.activate(source.desktop);
  light.bind(source.window.id);
  done({video:source.window});
 });
 async function windows(){
  const own=win.getMediaSourceId().split(':')[1];
  return (await desktopCapturer.getSources({types:['window'],thumbnailSize:{width:0,height:0}}))
    .filter(w=>w.id.startsWith('window:')&&w.id.split(':')[1]!==own&&w.name.trim());
 }
 const confirm=async(message,detail,button)=>(await dialog.showMessageBox(win,{type:'question',message,detail,buttons:[button,'取消'],cancelId:1,defaultId:1})).response===0;
 ipcMain.handle(channel,async(event,action,id)=>{
  validate(event);
  if(action==='disconnect'){disconnect();return}
  if(action==='cancel-task'){vmTask.cancel();light.cancel();return}
  if(action==='vm-status')return vmStatus();
  if(['vm-plan','vm-approve','vm-next'].includes(action)){
   const vm=bound;
   const active=()=>vm&&vm===bound&&!busy&&vm.control&&!guide&&win.isFocused()&&win.isVisible()&&!win.isMinimized();
   if(!active()||id?.id!==vm.id)throw Error('请在 Eggist 恢复虚拟机后操作');
   if(action==='vm-approve')return vmTask.approve(vm.id,active);
   return vmTask.propose(vm.id,action==='vm-plan'?id.goal:undefined);
  }
  if(bound&&['next-step','plan','approve','window-controls','window','open-desktop'].includes(action))throw Error('请先断开虚拟机');
  if(action==='desktops')return catalog.rows();
  if(action==='window-controls')return light.count();
  if(action==='next-step')return light.propose({img:id?.img});
  if(action==='plan'||action==='approve'){
   if(!win.isFocused()||!win.isVisible()||win.isMinimized())throw Error('请返回 Eggist 后重试');
   if(action==='approve')return light.approve();
   if(typeof id?.goal!=='string')throw Error('需要任务说明');
   return light.propose({goal:id.goal,img:id.img});
  }
  if(action==='frame'){
   if(saving||!bound||bound.id!==id||reading||!win.isVisible()||win.isMinimized())return null;
   reading=true;
   const current=bound;
   try{
    const frame=await box.frame(id);
    return current===bound?frame:null;
   }catch{throw Error('无法读取虚拟机画面，请检查运行状态')}
   finally{reading=false}
  }
  if(!win.isFocused()||busy)throw Error('请返回 Eggist 后重试');
  if(action==='vm-component'){
   const component=findComponent();
   if(!component)throw Error('独立组件已移走，请点击刷新。');
   require('electron').shell.showItemInFolder(component.file);
   return;
  }
  if(action==='vm-oracle'||action==='vm-windows'){
   return require('electron').shell.openExternal(action==='vm-oracle'?'https://www.oracle.com/virtualization/technologies/vm/downloads/virtualbox-downloads.html':'https://www.microsoft.com/zh-cn/software-download/windows11');
  }
  if(action==='home'){win.minimize();return}
  if(action==='remove-desktop')return catalog.remove(id);
  busy=true;
  const ticket=generation;
  try{
   if(action==='vm-install'){
    if(bound||selected||id!==undefined||!win.isVisible()||win.isMinimized())throw Error('请在虚拟机管理页安装。');
    return await installer.start();
   }
   if(action==='vm-create'||action==='vm-custom'){
    if(bound||selected)throw Error('请先断开当前桌面');
    await refreshBox();
    return await creator.start({choose:action==='vm-custom',valid:()=>ticket===generation});
   }
   if(action==='list'){
    const machines=box?await box.list().catch(()=>null):[];
    const choices=await windows().catch(()=>null);
    if(ticket===generation)offered=new Map(choices?.map(w=>[w.id,w.name]));
    return {installed:!!box,machines,windows:choices?.map(({id,name})=>({id,name}))??null};
   }
   if(action==='window'||action==='open-desktop'){
    const choices=await windows();
    if(ticket!==generation)return null;
    let source,task='';
    if(action==='open-desktop'){
     ({source,task}=catalog.resolve(id,choices));
     selected=id;
    }else{
     source=choices.find(w=>w.id===id);
     if(!source||offered.get(id)!==source.name)throw Error('窗口已变化，请重新选择');
     selected=catalog.add(source).id;
    }
    offered.clear();
    // getDisplayMedia is requested on a separate explicit click after the list is displayed.
    if(ticket!==generation)return null;
    permitUntil=Date.now()+4000;
    pending={window:source,until:permitUntil,desktop:selected};
    return {name:source.name,desktop:selected,task};
   }
   if((action==='vm'||action==='vm-login')&&box){
    if(bound||selected||pending)throw Error('请先断开当前桌面');
    const manual=action==='vm-login';
    const machine=await box.connect(id,async(name,boot)=>{
     const ok=await confirm(boot?(manual?'打开虚拟机安装和登录窗口？':'启动或恢复虚拟机？'):'连接正在运行的虚拟机？',
      name+'\n'+(manual?'由你完成登录验证，暂停 GPT 输入。':'GPT 仅可操作无界面虚拟机，每步需确认。')+'断开预览后仍会运行。','连接');
     return ok&&ticket===generation;
    },manual?'gui':'headless').catch(e=>{throw Error(e.code?'VirtualBox 连接失败，请检查虚拟机状态':e.message)});
    if(ticket!==generation||!machine)return null;
    const last=manager.read();
    manager.remember(id,last.id===id&&last.verified);
    light.reset();
    const headless=machine.boot||/^SessionName="headless"/im.test(await box.call('showvminfo',id,'--machinereadable'));
    if(ticket!==generation)return null;
    bound={...machine,control:!manual&&headless};
    return {name:machine.name,control:bound.control,manual,headless:!machine.boot&&headless};
   }
   if(action==='vm-save'&&box&&bound?.id===id){
    if(guide)throw Error('请先结束账户迁移');
    if(!await confirm('保存并暂停 '+bound.name+'？','将虚拟机内存保存到磁盘，下次可继续。已授权的文件夹请先核对。','保存并暂停')||ticket!==generation)return;
    saving=true;vmTask.cancel();
    try{
     await manager.save(id);
     if(ticket===generation)disconnect();
     return true;
    }catch(e){throw Error(e.code?'保存未确认，请在 VirtualBox 核对状态。':e.message)}
    finally{saving=false}
   }
   if(action==='vm-migrate'&&box&&bound&&bound.id===id?.id&&!bound.control&&!guide&&Object.hasOwn(browsers,id.key)){
    if(!await confirm('在 '+bound.name+' 中配置 '+browsers[id.key].name+'？',
     '将只读共享一个安装向导。请在虚拟机运行，完成浏览器安装、默认应用选择和官方同步验证。不会读取本机密码、Cookie 或令牌。','生成向导')||ticket!==generation)return;
    const next=await manager.migrate(id.id,id.key);
    if(ticket!==generation){await next.revoke();return}
    guide=next;
    return guide.unc;
   }
   if(action==='vm-finish'&&guide&&bound?.id===id?.id){
    const old=guide;await old.revoke();
    if(ticket!==generation)return;
    guide=null;
    if(id.verified===true)manager.remember(id.id,true);
    return true;
   }
   if(action==='folders'&&box&&bound&&bound.id===id){
    const target=bound;
    const names=await box.shares(id);
    if(ticket!==generation)return;
    const menu=await dialog.showMessageBox(win,{type:'question',message:'共享本机文件夹给 '+target.name,
     detail:'需要安装 VirtualBox 增强功能。共享会持续到虚拟机关机或主动撤销，关闭预览不会撤销。\n当前 Eggist 临时共享 '+names.length+' 项。',
     buttons:['选择文件夹','取消',...(names.length?['撤销全部临时共享']:[])],cancelId:1,defaultId:1});
    if(ticket!==generation||menu.response===1)return;
    if(menu.response===2){
     for(const name of names)await box.unshare(id,name);
     return '已撤销此虚拟机的 Eggist 临时共享';
    }
    const pick=await dialog.showOpenDialog(win,{title:'选择允许 GPT 访问的本机文件夹',properties:['openDirectory','multiSelections']});
    if(pick.canceled||ticket!==generation||!pick.filePaths.length)return;
    const dirs=[...new Set(pick.filePaths.map(p=>fs.realpathSync.native(p)))];
    const appRoot=path.resolve(__dirname,'..');
    const guarded=[appRoot,path.resolve(appRoot,'../EggistUI'),path.resolve(appRoot,'../EggistUI-next')];
    const contains=(root,item)=>{const rel=path.relative(root,item);return !path.isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+path.sep)};
    const canWrite=dirs.every(dir=>!guarded.some(root=>contains(root,dir)||contains(dir,root)));
    const choice=await dialog.showMessageBox(win,{type:'warning',message:'允许 '+target.name+' 访问这些文件夹及子目录？',
     detail:dirs.join('\n')+'\n\n'+(canWrite?'读写权限允许修改或删除原文件。':'所选范围包含应用目录，仅可只读共享。')+'撤销不能收回已经读取的内容。',
     buttons:['只读','取消',...(canWrite?['允许读写']:[])],defaultId:1,cancelId:1});
    if(choice.response===1||ticket!==generation)return;
    const added=[];
    try{
     for(const dir of dirs){
      if(ticket!==generation||fs.realpathSync.native(dir)!==dir)throw Error('目标已变化');
      added.push(await box.share(id,dir,canWrite&&choice.response===2));
     }
     const confirmed=await box.shares(id);
     if(ticket!==generation||!added.every(name=>confirmed.includes(name)))throw Error('无法验证共享');
    }catch{
     await Promise.allSettled(added.map(name=>box.unshare(id,name)));
     throw Error('共享未完成，请在 VirtualBox 核对临时共享');
    }
    return '已共享 '+dirs.length+' 个文件夹（'+(choice.response===2?'读写':'只读')+'），可在「文件夹」中撤销';
   }
   throw Error('无法使用此桌面来源');
  }finally{busy=false}
 });
 contents.on('did-start-navigation',(_event,_url,inPlace,main)=>{if(main&&!inPlace)disconnect()});
 contents.once('destroyed',()=>{stopSkill();disconnect();ipcMain.removeHandler(channel);session.setDisplayMediaRequestHandler(null)});
 return {consumePermission(){
  const allowed=win.isFocused()&&Date.now()<permitUntil;
  permitUntil=0;
  return allowed;
 }};
}
module.exports={install,registered,virtualBox};
