'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {randomUUID}=require('node:crypto');
const run=require('node:util').promisify(require('node:child_process').execFile);
const uuid=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const browsers={
 chrome:{match:/^ChromeHTML(?:\.|$)/i,name:'Chrome',pkg:'Google.Chrome',exe:'chrome.exe',sync:'chrome://settings/syncSetup',url:'https://www.google.com/chrome/'},
 edge:{match:/^MSEdgeHTM(?:\.|$)/i,name:'Edge',exe:'msedge.exe',sync:'edge://settings/profiles',url:'https://www.microsoft.com/edge/download'},
 firefox:{match:/^FirefoxURL(?:-|$)/i,name:'Firefox',pkg:'Mozilla.Firefox',exe:'firefox.exe',sync:'about:preferences#sync',url:'https://www.mozilla.org/firefox/new/'},
 brave:{match:/^BraveHTML(?:\.|$)/i,name:'Brave',pkg:'Brave.Brave',exe:'brave.exe',sync:'brave://settings/braveSync',url:'https://brave.com/download/'}
};
async function detectBrowser(execute=run){
 try{
  const {stdout}=await execute(path.win32.join(process.env.SystemRoot||'C:\\Windows','System32','reg.exe'),
   ['query','HKCU\\Software\\Microsoft\\Windows\\Shell\\Associations\\UrlAssociations\\https\\UserChoice','/v','ProgId'],{windowsHide:true,timeout:4000});
  const prog=/\bREG_SZ\s+(\S+)/i.exec(stdout)?.[1];
  return Object.keys(browsers).find(key=>browsers[key].match.test(prog))||'';
 }catch{return ''}
}
function free(dir){
 const s=fs.statfsSync(dir);
 return Math.floor(s.bavail*s.bsize/2**30*10)/10;
}
function capacity(dir){
 return {free:free(dir),ram:Math.floor(os.freemem()/2**30*10)/10,cpu:os.cpus().length};
}
function checkSpace({free,ram,cpu}){
 if(!(free>=64))throw Error('所选位置剩余 '+free+' GiB。新建预检要求至少 64 GiB，请换一个磁盘。');
 if(!(ram>=8&&cpu>=4))throw Error('新建需要至少 8 GiB 可用内存和 4 个逻辑处理器。');
}
// Only fixed public URLs and installer identifiers go into a guest-only launcher.
function launcher(key,share){
 if(!Object.hasOwn(browsers,key)||!/^Eggist-[a-f0-9]{16}$/.test(share))throw Error('请重新选择浏览器');
 const b=browsers[key];
 return [
  '@echo off','setlocal','if not exist "\\\\VBOXSVR\\'+share+'\\Start.cmd" exit /b 1',
  'if not exist "%ProgramFiles%\\Oracle\\VirtualBox Guest Additions\\VBoxControl.exe" exit /b 1',
  'cd /d "%SystemRoot%\\System32"',
  ...(b.pkg?[
   'for %%H in (HKCU HKLM) do reg.exe query "%%H\\Software\\Microsoft\\Windows\\CurrentVersion\\App Paths\\'+b.exe+'" >nul 2>&1 && goto ready',
   'winget.exe install --exact --id '+b.pkg+' --source winget',
   'if errorlevel 1 goto download'
  ]:[]),
  ':ready','start "" "'+b.exe+'" "'+b.sync+'" || goto download',
  'start "" "ms-settings:defaultapps"','exit /b 0',
  ':download','start "" "'+b.url+'"','echo Install the browser and run this file again.','pause'
 ].join('\r\n')+'\r\n';
}
function createManager({box,profile,measure=capacity,detect=detectBrowser}){
 const file=path.join(profile,'vm-desktop.json');
 function read(){
  try{const data=JSON.parse(fs.readFileSync(file,'utf8'));if(uuid.test(data.id))return data}catch{}
  return {};
 }
 function remember(id,verified=false){
  if(!uuid.test(id))throw Error('无效虚拟机');
  const tmp=file+'.tmp';
  fs.writeFileSync(tmp,JSON.stringify({id,verified:!!verified}));
  fs.renameSync(tmp,file);
 }
 async function status(){
  const key=await detect(),last=read(),host=measure(profile);
  let machines=[],issue='';
  if(box){
   try{
    machines=await box.list();
    const version=await box.call('--version');
    if(!/^7\.(?:[2-9]|\d{2,})\./.test(version))issue='新建需要 VirtualBox 7.2。';
   }catch{issue='无法读取 VirtualBox，请检查安装和权限。'}
  }else issue='未检测到 VirtualBox。请先安装 Windows 版 VirtualBox 7.2。';
  await Promise.all(machines.map(async m=>{
   try{m.state=/^VMState="([^"]+)"/m.exec(await box.call('showvminfo',m.id,'--machinereadable'))?.[1]||'unknown'}catch{m.state='unknown'}
  }));
  const selected=machines.find(m=>m.id===last.id);
  return {installed:!!box,machines,selected:selected?.id,verified:!!selected&&!!last.verified,issue,host,key,
   browsers:Object.entries(browsers).map(([value,b])=>({value,name:b.name}))};
 }
 async function create(dir,iso,confirm){
  dir=fs.realpathSync.native(dir);iso=fs.realpathSync.native(iso);
  if(!fs.statSync(dir).isDirectory()||!fs.statSync(iso).isFile()||!(/\.iso$/i.test(iso)))throw Error('请选择 Windows 11 ISO 和存放目录');
  if(!/^7\.(?:[2-9]|\d{2,})\./.test(await box.call('--version')))throw Error('新建需要 VirtualBox 7.2');
  const initial=measure(dir);checkSpace(initial);
  const id=randomUUID(),name='Eggist-'+id.slice(0,8),vdi=path.join(dir,name,'System.vdi');
  if(!await confirm(name,initial.free))return;
  checkSpace(measure(dir));
  const call=box.call;
  try{
   await call('createvm','--name',name,'--uuid',id,'--basefolder',dir,'--platform-architecture','x86','--ostype','Windows11_64','--register');
   remember(id);
   await call('modifyvm',id,'--memory','6144','--cpus','4','--ioapic','on','--firmware','efi','--tpm-type','2.0','--vram','128',
    '--graphicscontroller','vboxsvga','--mouse','usbtablet','--usb-xhci','on','--nic1','nat','--clipboard-mode','disabled',
    '--drag-and-drop','disabled','--boot1','dvd','--boot2','disk');
   for(const action of ['inituefivarstore','enrollmssignatures','enrollorclpk','secureboot']){
    await call('modifynvram',id,action,...(action==='secureboot'?['--enable']:[]));
   }
   await call('createmedium','disk','--filename',vdi,'--size','102400','--format','VDI','--variant','Standard');
   await call('storagectl',id,'--name','SATA','--add','sata','--controller','IntelAhci');
   for(const [port,type,medium] of [['0','hdd',vdi],['1','dvddrive',iso]]){
    await call('storageattach',id,'--storagectl','SATA','--port',port,'--device','0','--type',type,'--medium',medium);
   }
   await call('startvm',id,'--type','gui');
   return {id,name};
  }catch{throw Error(name+' 初始化中断。请在 VirtualBox 中核对已创建的磁盘和配置，未删除任何文件。')}
 }
 async function save(id){
  if(!uuid.test(id))throw Error('无效虚拟机');
  const info=await box.call('showvminfo',id,'--machinereadable');
  const dir=/^SnapFldr="(.+)"/m.exec(info)?.[1]?.replaceAll('\\\\','\\');
  const memory=Number(/^memory=(\d+)/m.exec(info)?.[1]);
  if(!dir||!memory)throw Error('无法确认保存位置和内存，请使用 VirtualBox 保存。');
  const location=fs.existsSync(dir)?dir:path.dirname(dir);
  if(measure(location).free<Math.ceil(memory/1024)+1)throw Error('快照盘空间不足，虚拟机仍在运行。');
  await box.call('controlvm',id,'savestate');
  if(!/^VMState="saved"/m.test(await box.call('showvminfo',id,'--machinereadable')))throw Error('请在 VirtualBox 核对保存结果');
 }
 async function migrate(id,key){
  if(!uuid.test(id)||!Object.hasOwn(browsers,key))throw Error('请选择浏览器');
  const dir=fs.mkdtempSync(path.join(profile,'vm-onboarding-'));
  let share;
  const file=path.join(dir,'Start.cmd');
  async function revoke(){
   if(share&&(await box.shares(id)).includes(share))await box.unshare(id,share);
   fs.rmSync(file,{force:true});
   fs.rmdirSync(dir);
  }
  try{
   share=await box.share(id,dir,false);
   fs.writeFileSync(file,launcher(key,share),'ascii');
   if(!(await box.shares(id)).includes(share))throw Error('无法核对共享');
   return {unc:'\\\\VBOXSVR\\'+share+'\\Start.cmd',revoke};
  }catch{await revoke().catch(()=>{});throw Error('创建迁移向导失败，请检查 VirtualBox 增强功能和临时共享。')}
 }
 return {status,create,save,read,remember,migrate,measure,
  fits(dir){try{checkSpace(measure(dir));return true}catch{return false}}
 };
}
module.exports={createManager,detectBrowser,launcher,checkSpace,browsers};
