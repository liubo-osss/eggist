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
const {configure}=require('../server/desktop-control.cjs');
const root=path.resolve(__dirname,'..');
const data=process.env.EGGIST_DATA_DIR||path.join(os.homedir(),'.eggist');
const base='http://127.0.0.1:'+(process.env.PORT||3001);
let win,child,closing=false,canClose=false;
let setupGeneration=0;
const credentials=createCredentialStore({safeStorage,dir:data});
const setupFile=path.join(data,'desktop-setup.json');
const controlFile=path.join(data,'desktop-control.enc');
const hadExistingData=fs.existsSync(path.join(data,'state.jsonl'))||fs.existsSync(path.join(data,'desktop.env'));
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
function get(url){return new Promise((resolve,reject)=>{const req=http.get(url,res=>{const chunks=[];res.on('data',c=>chunks.push(c));res.on('end',()=>resolve({status:res.statusCode,body:Buffer.concat(chunks)}));});req.setTimeout(1600,()=>req.destroy(Error('连接超时')));req.on('error',reject);});}
function hash(bytes){return crypto.createHash('sha256').update(bytes).digest('hex');}
async function compatible(){
  const res=await get(base+'/index.html');
  if(res.status!==200||hash(res.body)!==hash(fs.readFileSync(path.join(root,'index.html'))))throw Error('端口已被其他版本或程序占用，请先关闭旧服务再打开 Eggist。');
  const js=await get(base+'/content-ui.js');
  if(js.status!==200)throw Error('现有 Eggist 服务版本较旧，请先关闭旧服务。');
  const setup=await get(base+'/first-run.js');
  if(setup.status!==200||hash(setup.body)!==hash(fs.readFileSync(path.join(root,'first-run.js'))))throw Error('现有 Eggist 服务版本较旧，请先关闭旧服务。');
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
async function service(){
  let available=false;
  try{await get(base+'/health');available=true;}catch{}
  if(available){await compatible();return;}
  const node=app.isPackaged?path.join(process.resourcesPath,'runtime','node.exe'):'node.exe';
  fs.mkdirSync(data,{recursive:true});
  if(!safeStorage.isEncryptionAvailable())throw Error('系统加密不可用，无法启动安全配置服务');
  const token=crypto.randomBytes(32).toString('hex');
  const pipe=process.platform==='win32'?'\\\\.\\pipe\\eggist-'+crypto.randomBytes(24).toString('hex'):path.join(data,'eggist-'+crypto.randomBytes(12).toString('hex')+'.sock');
  const controlTemp=controlFile+'.'+crypto.randomUUID()+'.tmp';
  fs.writeFileSync(controlTemp,safeStorage.encryptString(JSON.stringify({pipe,token})),{flag:'wx',mode:0o600});fs.renameSync(controlTemp,controlFile);
  const log=fs.openSync(path.join(data,'desktop-service.log'),'a');
  child=spawn(node,[path.join(root,'server','proxy.js')],{cwd:root,env:{...environment(),EGGIST_CONTROL_PIPE:pipe,EGGIST_CONTROL_TOKEN:token},detached:true,windowsHide:true,stdio:['ignore',log,log]});
  child.unref();
  fs.closeSync(log);
  let failed;
  child.on('error',e=>{failed=e;});
  child.on('exit',code=>{if(code!==null)failed=Error('后台服务已退出，代码 '+code);if(win&&!closing)dialog.showMessageBox(win,{type:'error',message:'Eggist 后台服务已停止',detail:'请关闭客户端后重新打开。日志保存在 '+path.join(data,'desktop-service.log')});});
  for(let i=0;i<80;i++){
    if(failed)throw failed;
    try{await compatible();if(credentials.exists())await sendConfig(credentials.read());return;}catch(e){if(/占用|较旧|加密|配置超时/.test(e.message))throw e;}
    await new Promise(r=>setTimeout(r,150));
  }
  throw Error('后台服务启动超时，请查看 '+path.join(data,'desktop-service.log'));
}
function openExternal(url){try{if(['https:','http:','mailto:'].includes(new URL(url).protocol))shell.openExternal(url).catch(()=>{});}catch{}}
async function createWindow(){
  let saved={};try{saved=JSON.parse(fs.readFileSync(path.join(app.getPath('userData'),'window.json'),'utf8'));}catch{}
  const bounds=saved.bounds||{};
  const visible=Number.isFinite(bounds.x)&&Number.isFinite(bounds.y)&&screen.getAllDisplays().some(d=>bounds.x<d.workArea.x+d.workArea.width&&bounds.x+(bounds.width||1300)>d.workArea.x&&bounds.y<d.workArea.y+d.workArea.height&&bounds.y+80>d.workArea.y);
  win=new BrowserWindow({width:1300,height:860,minWidth:960,minHeight:640,...(visible?bounds:{}),show:false,title:'Eggist',icon:path.join(root,'desktop','eggist.ico'),backgroundColor:'#f5f5f7',autoHideMenuBar:true,webPreferences:{preload:path.join(__dirname,'preload.cjs'),nodeIntegration:false,contextIsolation:true,sandbox:true}});
  Menu.setApplicationMenu(null);
  win.webContents.session.setPermissionRequestHandler((_wc,permission,callback)=>callback(['clipboard-sanitized-write','fullscreen'].includes(permission)));
  win.webContents.setWindowOpenHandler(({url})=>{openExternal(url);return {action:'deny'};});
  win.webContents.on('will-navigate',(event,url)=>{if(new URL(url).origin!==base){event.preventDefault();openExternal(url);}});
  win.on('page-title-updated',event=>event.preventDefault());
  win.on('close',async event=>{
    if(!canClose){
      event.preventDefault();
      if(closing)return;
      closing=true;
      try{await Promise.race([win.webContents.executeJavaScript('typeof Store!=="undefined"?Store.flush():Promise.resolve()'),new Promise((_,reject)=>setTimeout(()=>reject(Error('保存超时')),5000))]);}
      catch(e){const choice=await dialog.showMessageBox(win,{type:'warning',message:'当前更改尚未确认保存到本地文件',detail:'可以返回窗口重试。'+e.message,buttons:['返回 Eggist','仍然关闭'],defaultId:0,cancelId:0});if(choice.response===0){closing=false;return;}}
      canClose=true;
      win.close();
      return;
    }
    fs.mkdirSync(app.getPath('userData'),{recursive:true});fs.writeFileSync(path.join(app.getPath('userData'),'window.json'),JSON.stringify({bounds:win.getNormalBounds(),maximized:win.isMaximized()}));
  });
  if(!fs.existsSync(path.join(data,'state.jsonl')))await win.webContents.session.clearCache();
  await win.loadURL(base+'/index.html');
  if(saved.maximized)win.maximize();
  win.show();
  // Opt-in local diagnostic used by the release smoke test. No model calls.
  if(process.env.EGGIST_DESKTOP_SMOKE){
    const result=await win.webContents.executeJavaScript('({title:document.title,ready:document.readyState,cards:document.querySelectorAll(".card").length,node:typeof require,projects:typeof Store!=="undefined"?Store.state.projects.length:null})');
    fs.writeFileSync(process.env.EGGIST_DESKTOP_SMOKE,JSON.stringify({pid:process.pid,backendPid:child?.pid,url:win.webContents.getURL(),...result}));
  }
}
if(!app.requestSingleInstanceLock()){app.quit();}else{
  app.on('second-instance',()=>{if(win){if(win.isMinimized())win.restore();win.show();win.focus();}});
  app.whenReady().then(async()=>{try{await service();await createWindow();}catch(e){dialog.showErrorBox('Eggist 无法启动',e.message);app.quit();}});
  app.on('window-all-closed',()=>app.quit());
  // The service stays available for browser sessions and running AI tasks.
  app.on('will-quit',()=>{closing=true;child?.unref();});
}
function validateSender(event){if(!win||event.sender!==win.webContents||event.senderFrame!==win.webContents.mainFrame||event.senderFrame.url!==base+'/index.html')throw Error('无法验证请求来源');}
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
