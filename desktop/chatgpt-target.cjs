'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const childProcess=require('node:child_process');
const packages=Object.freeze({stable:'OpenAI.Codex_2p2nqsd0c76g0',beta:'OpenAI.CodexBeta_2p2nqsd0c76g0'});

// Both packages claim codex://. Ask Windows to activate exactly one package.
// The script is constant. Neither a prompt nor a project path enters the command line.
const script=String.raw`
$ErrorActionPreference='Stop'
$fast=$false
try {Add-Type -Path $env:EGGIST_LINK_SOURCE; $fast=$true} catch {}
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null=[Windows.System.Launcher,Windows.System,ContentType=WindowsRuntime]
$null=[Windows.System.LauncherOptions,Windows.System,ContentType=WindowsRuntime]
$manager=[Windows.Management.Deployment.PackageManager,Windows.Management.Deployment,ContentType=WindowsRuntime]::new()
$method=[System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.GetParameters().Length -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq ('IAsyncOperation'+[char]96+'1')
} | Select-Object -First 1
$wait=$method.MakeGenericMethod([bool])
$targets=@{}
foreach($family in @('OpenAI.Codex_2p2nqsd0c76g0','OpenAI.CodexBeta_2p2nqsd0c76g0')){
  $options=[Windows.System.LauncherOptions]::new()
  $options.TargetApplicationPackageFamilyName=$family
  $options.DisplayApplicationPicker=$false
  $targets[$family]=$options
}
while($null -ne ($line=[Console]::ReadLine())){
  $id,$family,$link=$line.Split([char]9)
  $result=4
  try{
    $uri=[Uri]$link
    if($targets.ContainsKey($family) -and $uri.Scheme -eq 'codex' -and ($uri.Host -eq 'threads' -or $link -ceq 'codex://settings')){
      if($fast -and $uri.Host -eq 'threads' -and [EggistThreadLink]::Navigate($family,$link)){$result=0}
      elseif(-not @($manager.FindPackagesForUser('',$family)).Count){$result=3}
      else{
        $op=[Windows.System.Launcher]::LaunchUriAsync($uri,$targets[$family])
        if($wait.Invoke($null,@($op)).GetAwaiter().GetResult()){$result=0}
      }
    }
  }catch{}
  [Console]::WriteLine("$id $result")
}
`;

function validateLink(input){
  const invalid=()=>{throw Error('无效的 Codex 链接');};
  if(typeof input!=='string'||input.length>32768)invalid();
  let u;
  try{u=new URL(input);}catch{invalid();}
  if(u.protocol!=='codex:' || u.host!=='threads' || u.username || u.password || u.hash ||
    !/^\/(new|[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12})$/i.test(u.pathname) ||
    (u.pathname!=='/new'&&u.search) || [...u.searchParams.keys()].some(k=>!['path','prompt'].includes(k)))invalid();
  return u.href;
}
// Keep the WinRT bridge ready before the first click. A failed request is
// never replayed: Windows may have activated the app before the pipe closed.
function createLauncher(spawn=childProcess.spawn){
  let bridge,sequence=0;
  function stop(proc){
    if(!proc || proc!==bridge)return;
    bridge=null;
    for(const finish of proc.pending.values())finish(4);
    proc.kill();
  }
  function warm(){
    if(bridge)return bridge;
    const executable=path.join(process.env.SystemRoot||'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe');
    const args=['-NoLogo','-NoProfile','-NonInteractive','-WindowStyle','Hidden','-Command',script];
    const proc=spawn(executable,args,{windowsHide:true,stdio:['pipe','pipe','ignore'],
      env:{...process.env,EGGIST_LINK_SOURCE:path.join(__dirname,'EggistThreadLink.cs'),EGGIST_UI_PID:String(process.pid)}});
    bridge=proc;
    proc.pending=new Map();
    const fail=()=>stop(proc);
    proc.once('error',fail);
    proc.once('exit',fail);
    proc.stdin.on('error',fail);
    proc.stdout.on('error',fail);
    const lines=require('node:readline').createInterface({input:proc.stdout});
    lines.on('close',fail);
    lines.on('line',line=>{
      const [id,status]=line.split(' ');
      if(/^[034]$/.test(status))proc.pending.get(id)?.(Number(status));
    });
    return proc;
  }
  function open(href,channel){
    const label=channel==='stable'?'ChatGPT 正式版':'ChatGPT Beta 版';
    return new Promise((resolve,reject)=>{
      const proc=warm(),id=String(++sequence);
      const timer=setTimeout(()=>stop(proc),8000);
      proc.pending.set(id,code=>{
        clearTimeout(timer);
        proc.pending.delete(id);
        if(code===0)resolve();
        else reject(Error((code===3?'未安装':'无法打开')+label+'，请检查「设置 → ChatGPT 打开方式」。'));
      });
      proc.stdin.write(id+'\t'+packages[channel]+'\t'+href+'\n');
    });
  }
  return {warm,open,close:()=>stop(bridge)};
}
const launcher=createLauncher();

function createTarget(profile,launch=(url,channel)=>launcher.open(url,channel)){
  const file=path.join(profile,'chatgpt-target.json');
  function channel(value){
    if(value===undefined){
      try{
        const saved=JSON.parse(fs.readFileSync(file,'utf8'));
        return saved?.channel==='beta'?'beta':'stable';
      }catch(e){
        if(e.code==='ENOENT'||e instanceof SyntaxError)return 'stable';
        throw Error('无法读取 ChatGPT 打开方式');
      }
    }
    if(typeof value!=='string'||!Object.hasOwn(packages,value))throw Error('无效的 ChatGPT 版本');
    fs.mkdirSync(profile,{recursive:true});
    const tmp=file+'.'+randomUUID()+'.tmp';
    fs.writeFileSync(tmp,JSON.stringify({channel:value}),{flag:'wx',mode:0o600});
    fs.renameSync(tmp,file);
    return value;
  }
  return {channel,open:input=>launch(validateLink(input),channel()),settings:()=>launch('codex://settings',channel())};
}
module.exports={createTarget,validateLink,createLauncher,launcher};
