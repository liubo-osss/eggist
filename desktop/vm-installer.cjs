'use strict';
const fs=require('node:fs'),path=require('node:path');
const run=require('node:util').promisify(require('node:child_process').execFile);
const version='7.2.24';
const installer='VirtualBox-'+version+'-175303-Win.exe';
const source='VirtualBox-'+version+'.tar.bz2';
// Official Oracle SHA256SUMS. Update both files together when changing versions.
const checksums={
 [installer]:'689ce8e01977ebbc083ff2b7ba330f827d96e4a2d571738ef7882edf2a454bb5',
 [source]:'5edaf2571f419052470d2884ec38896867300b6314b2acf752591854c07c82d8'
};
const wingetArgs=['install','--id','Oracle.VirtualBox','--exact','--source','winget','--silent','--no-upgrade','--disable-interactivity'];
const system=path.win32.join(process.env.SystemRoot||'C:\\Windows','System32');
const reg=path.win32.join(system,'reg.exe');
const options={windowsHide:true,timeout:7000,maxBuffer:1024*1024};
async function locate(execute=run,exists=fs.existsSync){
 const standard=path.win32.join(process.env.ProgramW6432||process.env.ProgramFiles||'C:\\Program Files','Oracle','VirtualBox','VBoxManage.exe');
 if(exists(standard))return standard;
 try{
  const {stdout}=await execute(reg,['query','HKLM\\SOFTWARE\\Oracle\\VirtualBox','/v','InstallDir','/reg:64'],options);
  const dir=/REG_SZ\s+([a-z]:\\[^\r\n]+)/i.exec(stdout)?.[1]?.trim();
  if(dir){
   const file=path.win32.join(dir,'VBoxManage.exe');
   if(exists(file))return file;
  }
 }catch{}
 return null;
}
// Optional distribution media sits next to Eggist.exe. Its contents cannot
// change the pinned filename, checksum, publisher or command-line arguments.
function componentDir(root){return path.join(root,'components','VirtualBox')}
function findComponent(resources=process.resourcesPath,exists=fs.existsSync){
 if(!resources)return null;
 const dir=componentDir(path.dirname(path.resolve(resources)));
 if(![installer,source,'COPYING.txt','NOTICE.txt'].every(name=>exists(path.join(dir,name))))return null;
 return {file:path.join(dir,installer),version};
}
// Do not probe a Windows App Execution Alias with existsSync. It may report false even for working aliases.
async function route({resources=process.resourcesPath,env=process.env,execute=run,exists=fs.existsSync,platform=process.platform,arch=process.arch}={}){
 if(platform!=='win32'||arch!=='x64'||/arm64/i.test(env.PROCESSOR_ARCHITEW6432||env.PROCESSOR_ARCHITECTURE||''))return {mode:'manual'};
 const bundled=findComponent(resources,exists);
 if(bundled){
  try{
   const {stdout}=await execute(reg,['query','HKLM\\SOFTWARE\\Microsoft\\VisualStudio\\14.0\\VC\\Runtimes\\x64','/v','Installed','/reg:64'],options);
   if(/REG_DWORD\s+0x1\b/i.test(stdout))return {mode:'bundle',file:bundled.file};
  }catch{}
 }
 if(env.LOCALAPPDATA&&path.win32.isAbsolute(env.LOCALAPPDATA)){
  const file=path.win32.join(env.LOCALAPPDATA,'Microsoft','WindowsApps','winget.exe');
  try{
   const {stdout}=await execute(file,['--version'],options);
   if(/^v?\d+\.\d+/i.test(stdout.trim()))return {mode:'winget',file};
  }catch{}
 }
 return {mode:'manual'};
}
// Keep the checked file open without write/delete sharing until the installer exits.
// Only the signed, pinned Oracle package requests elevation. No renderer-supplied paths or flags.
const offlineScript=[
 "$ErrorActionPreference='Stop'",
 // A parent running PowerShell 7 can leave Windows PowerShell 5.1 unable to
 // resolve its own Utility and Security modules. Limit this child to inbox modules.
 "$env:PSModulePath=[IO.Path]::Combine($PSHOME,'Modules')",
 "$p=$env:EGGIST_VBOX_INSTALLER",
 "[Console]::WriteLine('EGGIST_VBOX_CHECK')",
 "$f=[System.IO.File]::Open($p,'Open','Read','Read')",
 "try {",
 "if ((Get-FileHash -InputStream $f -Algorithm SHA256).Hash -ne '"+checksums[installer]+"') { exit 41 }",
 "$sig=Get-AuthenticodeSignature -LiteralPath $p",
 "if ($sig.Status -ne 'Valid' -or $sig.SignerCertificate.Subject -notmatch '(^|, )O=\"?Oracle (America, Inc\\.|Corporation|International Corporation)\"?(, |$)') { exit 41 }",
 "[Console]::WriteLine('EGGIST_VBOX_RUNAS')",
 "try { $proc=Start-Process -FilePath $p -WorkingDirectory ([IO.Path]::GetDirectoryName($p)) -ArgumentList '--silent -msiparams REBOOT=ReallySuppress' -Verb RunAs -Wait -PassThru }",
 "catch {",
 " $cause=$_.Exception",
 " while ($null -ne $cause) {",
 "  if ($cause.NativeErrorCode -eq 1223 -or ($cause.HResult -band 65535) -eq 1223) { exit 1223 }",
 "  if ($cause.NativeErrorCode -in 5,740 -or ($cause.HResult -band 65535) -in 5,740) { exit 5 }",
 "  $cause=$cause.InnerException",
 " }",
 " throw",
 "}",
 "[Console]::WriteLine('EGGIST_VBOX_EXIT')",
 "exit $proc.ExitCode",
 "} finally { $f.Dispose() }"
].join('\n');
function failure(err){
 const code=Number(err.code)>>>0;
 const output=String(err.stdout||'');
 const detail=code?'（0x'+code.toString(16).toUpperCase()+'）':'';
 if(code===41)return '独立组件的校验值或数字签名不匹配，已停止。请重新获取 VirtualBox 组件或从 Oracle 官网安装。';
 if([1223,0x800704c7].includes(code))return '已取消管理员授权。需要安装时，请再点击一键安装并在 Windows 提示中选择「是」。';
 if([1602,0x80070642].includes(code))return '已取消安装。准备好后可以再试。';
 if([3010,1641,0x80070bc2].includes(code))return '安装程序要求重启。请保存工作，重启 Windows 后再打开 Eggist。';
 if([112,0x80070070].includes(code))return '系统盘可用空间不足。请检查空间后再试。';
 if(err.killed)return '安装超时，结果暂未确认。请查看 Windows 安装窗口，结束后点击刷新。';
 if(output.includes('EGGIST_VBOX_EXIT'))return 'VirtualBox 安装程序已启动，但未成功完成'+detail+'。请在「查看随附组件」中打开安装程序查看详细提示。';
 if(output.includes('EGGIST_VBOX_CHECK')&&!output.includes('EGGIST_VBOX_RUNAS'))return '安装前校验未完成'+detail+'，尚未申请管理员权限。请检查安装包可读性和 Windows PowerShell 系统模块。';
 if([5,740,0x80070005,0x800702e4].includes(code))return 'Windows 未授予管理员权限'+detail+'。请使用有安装权限的账户确认系统提示，或联系管理员。';
 if(output.includes('EGGIST_VBOX_RUNAS'))return '已请求管理员权限，但 Windows 未能启动安装程序'+detail+'。请检查系统安装策略。';
 return '安装未完成'+detail+'。请检查系统安装设置，或从 Oracle 官网手动安装。';
}
function createInstaller({probe=route,execute=run,check,notify=()=>{}}){
 let active=false,message='';
 async function status(){
  if(active)return {mode:'busy'};
  const {mode}=await probe();
  return {mode:active?'busy':mode,message};
 }
 async function start(){
  if(active)throw Error('VirtualBox 正在安装，请勿重复点击。');
  active=true;message='';
  try{
   if((await check()).installed)return;
   const {mode,file}=await probe();
   if(mode==='manual'){message='未找到可用的 WinGet。请用下方官网入口安装基础版，然后刷新。';return}
   const opts={...options,timeout:20*60*1000,maxBuffer:8*1024*1024};
   try{
    if(mode==='bundle'){
     await execute(path.win32.join(system,'WindowsPowerShell','v1.0','powershell.exe'),
      ['-NoProfile','-NonInteractive','-Command',offlineScript],{...opts,env:{...process.env,EGGIST_VBOX_INSTALLER:file}});
    }else if(mode==='winget')await execute(file,wingetArgs,opts);
    else throw Error('unknown installer');
   }catch(err){message=failure(err);return}
   const result=await check();
   if(!result.installed)message='安装命令已结束，仍未找到 VirtualBox。请查看 Windows 安装提示，结束后点击刷新。';
   else if(result.issue)message=result.issue;
  }finally{active=false;notify()}
 }
 return {start,status,get active(){return active},get message(){return message}};
}
module.exports={createInstaller,locate,route,componentDir,findComponent,version,checksums,installer,source,offlineScript};
