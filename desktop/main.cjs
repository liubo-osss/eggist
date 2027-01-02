'use strict';
const {app,BrowserWindow,Menu,dialog,shell,screen,ipcMain,safeStorage}=require('electron');
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const http=require('node:http');
const {spawn,execFile}=require('node:child_process');
const crypto=require('node:crypto');
const {createCredentialStore}=require('./credential-store.cjs');
const {validateApiKey}=require('./validate-api.cjs');
const {configure,serviceRevision}=require('../server/desktop-control.cjs');
const root=path.resolve(__dirname,'..');
const syncFrontend=require('./sync-frontend.cjs');
const data=process.env.EGGIST_DATA_DIR||path.join(os.homedir(),'.eggist');
const preferredPort=Number(process.env.PORT||41783);
const origin=port=>'http://127.0.0.1:'+port;
let base=origin(preferredPort);
let win,child,tinyWindow,closing=false,canClose=false;
let setupGeneration=0;
const credentials=createCredentialStore({safeStorage,dir:data});
const setupFile=path.join(data,'desktop-setup.json');
const controlFile=path.join(data,'desktop-control.enc');
const hadExistingData=['work-projects.jsonl','agent-desk.jsonl','bot-sessions/projects-and-topics.jsonl','state.jsonl','desktop.env'].some(name=>fs.existsSync(path.join(data,name)));
function checkCodex(){return new Promise((resolve,reject)=>{
 const node=app.isPackaged?path.join(process.resourcesPath,'runtime','node.exe'):'node.exe';
 execFile(node,[path.join(root,'server/codexHarness/setup-check-runner.cjs')],{cwd:root,env:environment(),windowsHide:true,timeout:45000,maxBuffer:65536},(error,stdout)=>{
  if(error)return reject(Error('Codex 检测失败，请重试'));
  try{resolve(JSON.parse(stdout));}catch{reject(Error('Codex 检测失败，请重试'));}
 });
});}
function sendConfig(key){
 if(!safeStorage.isEncryptionAvailable()||!fs.existsSync(controlFile))throw Error('当前后台需要更新，请在任务完成后关闭旧服务再重试。');
 let control;try{control=JSON.parse(safeStorage.decryptString(fs.readFileSync(controlFile)));}catch{throw Error('无法读取后台连接信息');}
 if(typeof control.pipe!=='string'||!/^[a-f0-9]{64}$/.test(control.token||''))throw Error('后台连接信息无效');
 return configure({...control,key});
}
app.setName('Eggist');
app.setPath('userData',process.env.EGGIST_DESKTOP_PROFILE||path.join(app.getPath('appData'),'Eggist'));
app.setAppUserModelId('com.eggist.desktop');
function get(url){return new Promise((resolve,reject)=>{const req=http.get(url,res=>{const chunks=[];res.on('data',c=>chunks.push(c));res.on('end',()=>resolve({status:res.statusCode,instanceId:res.headers['x-eggist-instance'],revision:res.headers['x-eggist-revision'],body:Buffer.concat(chunks)}));res.on('error',reject);});req.setTimeout(5000,()=>req.destroy(Error('连接超时')));req.on('error',reject);});}
function hash(bytes){return crypto.createHash('sha256').update(bytes).digest('hex');}
async function compatible(){
  const health=await get(base+'/health');
  if(health.status!==200||health.revision!==serviceRevision())
    throw Error('后台服务与当前版本不一致，请等待任务结束后重启 Eggist 后台服务。');
  const html=fs.readFileSync(path.join(root,'index.html'),'utf8');
  for(const name of ['index.html',...syncFrontend.dependencies(html)]){
    const response=await get(base+'/'+name);
    if(response.status!==200||hash(response.body)!==hash(fs.readFileSync(path.join(root,name))))
      throw Error('当前端口提供的是另一份界面文件，请在任务完成后关闭旧服务再试。');
  }
}
function environment(){
  const env={...process.env};
  const config=path.join(data,'desktop.env');
  if(fs.existsSync(config))for(const line of fs.readFileSync(config,'utf8').split(/\r?\n/)){
    const match=line.trim().match(/^([A-Z][A-Z0-9_]*)\s*=\s*(.*)$/);
    if(match&&/^(DEEPSEEK_|SERPAPI_)/.test(match[1])&&!(match[1] in env))env[match[1]]=match[2].replace(/^["']|["']$/g,'');
  }
  env.EGGIST_HOST='127.0.0.1';env.EGGIST_DATA_DIR=data;
  return env;
}
async function reuseService(){
  if(!fs.existsSync(controlFile))return false;
  let saved;
  try{saved=JSON.parse(safeStorage.decryptString(fs.readFileSync(controlFile)));}catch{return false;}
  if(!Number.isInteger(saved.port)||saved.port<1||saved.port>65535||!saved.instanceId)return false;
  const address=origin(saved.port);
  let response;
  try{response=await get(address+'/health');}
  catch(e){
    if(e.code==='ECONNREFUSED')return false;
    throw Error('上次的 Eggist 后台暂时没有响应，请稍后重试。');
  }
  if(response.instanceId!==saved.instanceId)return false;
  base=address;
  await compatible();
  if(syncFrontend())await compatible();
  return true;
}
async function service(){
  if(await reuseService())return;
  syncFrontend();
  const node=app.isPackaged?path.join(process.resourcesPath,'runtime','node.exe'):'node.exe';
  fs.mkdirSync(data,{recursive:true});
  if(!safeStorage.isEncryptionAvailable())throw Error('系统加密不可用，无法启动安全配置服务');
  const token=crypto.randomBytes(32).toString('hex');
  const pipe=process.platform==='win32'?'\\\\.\\pipe\\eggist-'+crypto.randomBytes(24).toString('hex'):path.join(data,'eggist-'+crypto.randomBytes(12).toString('hex')+'.sock');
  const log=fs.openSync(path.join(data,'desktop-service.log'),'a');
  child=spawn(node,[path.join(root,'server','proxy.js')],{cwd:root,env:{...environment(),PORT:String(preferredPort),EGGIST_CONTROL_PIPE:pipe,EGGIST_CONTROL_TOKEN:token},detached:true,windowsHide:true,stdio:['ignore',log,log,'ipc']});
  child.unref();
  fs.closeSync(log);
  let timer;
  try{
    const {port,instanceId}=await new Promise((resolve,reject)=>{
      timer=setTimeout(()=>reject(Error('后台服务启动超时，请查看 '+path.join(data,'desktop-service.log'))),30000);
      child.once('error',reject);
      child.once('exit',code=>{
        reject(Error('后台服务已退出，代码 '+code+'。日志位于 '+path.join(data,'desktop-service.log')));
        if(win&&!closing)dialog.showMessageBox(win,{type:'error',message:'Eggist 后台服务已停止',detail:'请关闭客户端后重新打开。日志保存在 '+path.join(data,'desktop-service.log')});
      });
      child.on('message',msg=>{
        if(msg?.type==='eggist-ready'&&Number.isInteger(msg.port)&&msg.instanceId)resolve(msg);
        if(msg?.type==='eggist-error')reject(Error('后台服务未能监听本机端口，错误 '+msg.code));
      });
    });
    if(child.connected)child.disconnect();
    base=origin(port);
    await compatible();
    const controlTemp=controlFile+'.'+crypto.randomUUID()+'.tmp';
    fs.writeFileSync(controlTemp,safeStorage.encryptString(JSON.stringify({pipe,token,port,instanceId})),{flag:'wx',mode:0o600});
    fs.renameSync(controlTemp,controlFile);
    if(credentials.exists())await sendConfig(credentials.read());
  }catch(e){
    if(child.pid&&child.exitCode===null)child.kill();
    throw e;
  }finally{
    clearTimeout(timer);
  }
}
function openExternal(url){try{if(['https:','http:','mailto:'].includes(new URL(url).protocol))shell.openExternal(url).catch(()=>{});}catch{}}
function installMenu(window){
  const contents=window.webContents;
  let refreshing=false;
  async function refresh(){
    if(refreshing||closing||contents.isDestroyed()||contents.isLoadingMainFrame())return;
    refreshing=true;
    let timer;
    try{
      if(closing||contents.isDestroyed())return;
      const reason=await Promise.race([
        contents.executeJavaScript('window.prepareEggistRefresh ? window.prepareEggistRefresh() : "界面尚未就绪，请稍后再试。"'),
        new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('保存超时，已保留当前页面。')),8000);})
      ]);
      if(reason)throw Error(reason);
      await compatible();
      if(closing||contents.isDestroyed())return;
      if(syncFrontend())await compatible();
      if(!closing&&!contents.isDestroyed())contents.reloadIgnoringCache();
    }catch(error){
      if(!closing&&!window.isDestroyed())await dialog.showMessageBox(window,{
        type:'warning',message:'暂未刷新 Eggist',detail:error.message,buttons:['返回 Eggist']
      });
    }finally{clearTimeout(timer);refreshing=false;}
  }
  contents.ipc.on('eggist-refresh',event=>{
    validateSender(event);
    void refresh();
  });
  contents.on('before-input-event',(event,input)=>{
    const shortcut=(input.key==='F5'&&!input.control)||(input.code==='KeyR'&&input.control);
    if(input.type==='keyDown'&&shortcut&&!input.alt&&!input.meta&&!input.shift&&!input.isComposing){
      event.preventDefault();
      if(!input.isAutoRepeat)void refresh();
    }
  });
}
async function createWindow(){
  let saved={};try{saved=JSON.parse(fs.readFileSync(path.join(app.getPath('userData'),'window.json'),'utf8'));}catch{}
  const bounds=saved.bounds||{};
  const visible=Number.isFinite(bounds.x)&&Number.isFinite(bounds.y)&&screen.getAllDisplays().some(d=>bounds.x<d.workArea.x+d.workArea.width&&bounds.x+(bounds.width||1300)>d.workArea.x&&bounds.y<d.workArea.y+d.workArea.height&&bounds.y+80>d.workArea.y);
  Menu.setApplicationMenu(null);
  win=new BrowserWindow({
    width:1300,height:860,minWidth:require('./tiny.cjs').narrow,minHeight:640,...(visible?bounds:{}),
    show:false,title:'Eggist',icon:path.join(root,'desktop','eggist.ico'),backgroundColor:'#ffffff',
    titleBarStyle:'hidden',titleBarOverlay:{color:'#ffffff',symbolColor:'#242428',height:36},
    webPreferences:{preload:path.join(__dirname,'preload.cjs'),nodeIntegration:false,contextIsolation:true,sandbox:true}
  });
  installMenu(win);
  tinyWindow=require('./tiny.cjs').install(win,screen,saved);
  const contents=win.webContents;
  const desktopPreview=require('./workspace-desktop.cjs').install(win,validateSender);
  let micUntil=0;
  ipcMain.handle('eggist-bot-mic',event=>{
    validateSender(event);
    if(!win.isVisible()||!win.isFocused())throw Error('请先切回 Eggist 窗口');
    micUntil=Date.now()+5000;
  });
  contents.once('destroyed',()=>ipcMain.removeHandler('eggist-bot-mic'));
  contents.session.setPermissionRequestHandler((wc,permission,callback,details)=>{
    if(permission==='display-capture'){
      return callback(wc===contents&&!wc.isDestroyed()&&wc.getURL()===base+'/index.html'&&
        details.isMainFrame&&details.requestingUrl===base+'/index.html'&&
        details.mediaTypes?.length===1&&details.mediaTypes[0]==='video'&&desktopPreview.consumePermission());
    }
    if(permission==='media'){
      const allowed=wc===contents&&!wc.isDestroyed()&&wc.getURL()===base+'/index.html'&&
        details.isMainFrame&&details.requestingUrl===base+'/index.html'&&
        details.mediaTypes?.length===1&&details.mediaTypes[0]==='audio'&&
        Date.now()<micUntil&&win.isFocused();
      micUntil=0;
      return callback(!!allowed);
    }
    const localNotification=permission==='notifications'&&wc===contents&&!wc.isDestroyed()&&
      wc.getURL().startsWith(base+'/')&&details.requestingUrl?.startsWith(base+'/')&&details.isMainFrame!==false;
    callback(!!localNotification||['clipboard-sanitized-write','fullscreen'].includes(permission));
  });
  win.webContents.setWindowOpenHandler(({url})=>{openExternal(url);return {action:'deny'};});
  win.webContents.on('will-navigate',(event,url)=>{if(new URL(url).origin!==base){event.preventDefault();openExternal(url);}});
  win.on('page-title-updated',event=>event.preventDefault());
  win.on('close',async event=>{
    if(!canClose){
      event.preventDefault();
      if(closing)return;
      closing=true;
      try{
        const busy=await Promise.race([win.webContents.executeJavaScript("window.BotRoom?.isBusy()"),
          new Promise((_,reject)=>setTimeout(()=>reject(Error('检查超时')),5000))]);
        if(busy)throw Error('语音输入或回复仍在处理中。');
      }catch(e){
        const choice=await dialog.showMessageBox(win,{type:'warning',message:'确定关闭 Eggist？',detail:e.message,buttons:['返回 Eggist','仍然关闭'],defaultId:0,cancelId:0});
        if(choice.response===0){closing=false;return;}
      }
      canClose=true;
      win.close();
      return;
    }
    fs.mkdirSync(app.getPath('userData'),{recursive:true});fs.writeFileSync(path.join(app.getPath('userData'),'window.json'),JSON.stringify(tinyWindow.save()));
  });
  if(!hadExistingData)await win.webContents.session.clearCache();
  await win.loadURL(base+'/index.html');
  if(saved.maximized)win.maximize();
  win.show();
  // Opt-in local diagnostic used by the release smoke test. No model calls.
  if(process.env.EGGIST_DESKTOP_SMOKE){
    const result=await win.webContents.executeJavaScript('({title:document.title,ready:document.readyState,view:document.body.dataset.view,node:typeof require,readyNav:!!document.querySelector("#desk-tools button")})');
    fs.writeFileSync(process.env.EGGIST_DESKTOP_SMOKE,JSON.stringify({pid:process.pid,backendPid:child?.pid,url:win.webContents.getURL(),...result}));
  }
}
if(!app.requestSingleInstanceLock()){app.quit();}else{
  app.on('second-instance',()=>{if(win){if(win.isMinimized())win.restore();win.show();win.focus();}});
  app.whenReady().then(async()=>{
    if(process.platform==='win32'){
      try{chatGPTLauncher.warm();}catch{ /* Retry on the first explicit navigation. */ }
    }
    try{await service();await createWindow();}catch(e){dialog.showErrorBox('Eggist 无法启动',e.message);app.quit();}
  });
  app.on('window-all-closed',()=>app.quit());
  // The service stays available for browser sessions and running AI tasks.
  app.on('will-quit',()=>{closing=true;chatGPTLauncher.close();child?.unref();});
}
ipcMain.handle('eggist-storage-folder',async(event,id)=>{
  validateSender(event);
  const response=await fetch(base+'/storage/list',{method:'POST',headers:{'Content-Type':'application/json',Origin:base},body:'{}'});
  const cwd=(await response.json()).projects?.find(p=>p.id===id)?.cwd;
  if(!cwd||!path.isAbsolute(cwd)||!fs.statSync(cwd,{throwIfNoEntry:false})?.isDirectory())throw Error('找不到项目目录');
  validateSender(event);
  const error=await shell.openPath(cwd);
  if(error)throw Error(error);
});
function validateSender(event){if(!win||event.sender!==win.webContents||event.senderFrame!==win.webContents.mainFrame||event.senderFrame.url!==base+'/index.html')throw Error('无法验证请求来源');}
// An earlier background service can still own ongoing work after a UI update.
// Older services may lack activity snapshots or the completed-read endpoint.
const activityRequest=deskReader('codex-activity.cjs','无法读取 Codex 实时状态');
const usageRequest=deskReader('work-usage.cjs','暂时无法读取本周账单',60000);
ipcMain.handle('eggist-weekly-usage',event=>{
  validateSender(event);
  return usageRequest('weekly-usage');
});
ipcMain.handle('eggist-activity',event=>{
  validateSender(event);
  return activityRequest('snapshot');
});
ipcMain.handle('eggist-read-completed',(event,entries)=>{
  validateSender(event);
  return activityRequest({type:'read-completed',entries});
});
// Separate queues keep billing reads from delaying message status updates.
function deskReader(script,message,timeout=30000){
  let child,pending;
  app.on('will-quit',()=>{if(child?.connected)child.disconnect();});
  return async function(request){
    while(pending)await pending.catch(()=>{});
    if(!child?.connected){
      child=require('node:child_process').fork(path.join(root,'server',script),[],{
        cwd:root,env:environment(),execArgv:[],windowsHide:true,stdio:['ignore','ignore','ignore','ipc'],
        execPath:app.isPackaged?path.join(process.resourcesPath,'runtime','node.exe'):'node.exe'
      });
    }
    const worker=child;
    pending=new Promise((resolve,reject)=>{
      const finish=result=>{
        clearTimeout(timer);
        worker.off('message',finish);worker.off('exit',fail);worker.off('error',fail);
        if(result)resolve(result);else reject(Error(message));
      };
      const fail=()=>finish(null);
      const timer=setTimeout(()=>{fail();if(worker.connected)worker.disconnect();},timeout);
      worker.once('message',finish);worker.once('exit',fail);worker.once('error',fail);
      worker.send(request,err=>{if(err)fail();});
    }).finally(()=>{pending=null;});
    return pending;
  };
}
ipcMain.handle('eggist-tiny',(event,value)=>{
 validateSender(event);
 return typeof value==='boolean'?tinyWindow.set(value):tinyWindow.get();
});
const {launcher:chatGPTLauncher,createTarget}=require('./chatgpt-target.cjs');
const chatGPTTarget=createTarget(app.getPath('userData'));
let hookSetupPending=false;
ipcMain.handle('eggist-bot-hook',async event=>{
 validateSender(event);
 if(hookSetupPending||!win.isVisible()||!win.isFocused()||!app.isPackaged||process.platform!=='win32')return 'unavailable';
 hookSetupPending=true;
 try{
  return await require('./bot-hook-setup.cjs').setup({
   home:path.resolve(process.env.CODEX_HOME||path.join(os.homedir(),'.codex')),
   runtime:path.join(process.resourcesPath,'runtime','node.exe'),
   confirm:async()=>{
    const choice=await dialog.showMessageBox(win,{
      type:'question',message:'允许 Eggist 添加 Bot 自动同步？',
      detail:'将在当前用户的 Codex hooks.json 中添加一条 UserPromptSubmit 钩子。已有文件会先备份。\n\n每次发消息时，本机脚本会检查对话和目录，仅向绑定的 Bot 提供职责和技能，不保存你的消息。\n\n接下来请在 Codex 设置 → Hooks 中审核并信任 bot-prompt-hook.cjs。',
      buttons:['允许并前往 Codex','暂不开启'],defaultId:1,cancelId:1
    });
    validateSender(event);
    return choice.response===0;
   },
   open:()=>chatGPTTarget.settings()
  });
 }finally{hookSetupPending=false;}
});
ipcMain.handle('eggist-chatgpt-target',(event,value)=>{
 validateSender(event);
 return chatGPTTarget.channel(value);
});
ipcMain.handle('eggist-codex-link',(event,url)=>{
 validateSender(event);
 if(process.platform==='win32')return chatGPTTarget.open(url);
 return shell.openExternal(require('./chatgpt-target.cjs').validateLink(url));
});
ipcMain.handle('eggist-setup',async(event,action,value)=>{
 validateSender(event);
 if(action==='status'){
  let state={};try{state=JSON.parse(fs.readFileSync(setupFile,'utf8'));}catch{}
  return {finished:!!state.finished,legacy:hadExistingData,configured:credentials.exists()};
 }
 if(action==='finish'){fs.mkdirSync(data,{recursive:true});fs.writeFileSync(setupFile,JSON.stringify({finished:true}));return {ok:true};}
 if(action==='cancel'){setupGeneration++;return {ok:true};}
 if(action==='codex')return checkCodex();
 if(action==='api'){
  const generation=++setupGeneration;
  const models=await validateApiKey(value);
  if(generation!==setupGeneration)throw Error('已取消配置');
  const previous=credentials.exists()?credentials.read():null;
  credentials.write(value);
  try{await sendConfig(value);}catch(e){if(previous)credentials.write(previous);else fs.unlinkSync(path.join(data,'api-key.enc'));throw e;}
  return {ok:true,models};
 }
 throw Error('未知操作');
});
