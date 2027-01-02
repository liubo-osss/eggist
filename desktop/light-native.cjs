'use strict';
const {execFile}=require('node:child_process');
const path=require('node:path');
// Only a selected application window can be queried. No global keys, cursor, focus or fallback.
const script=String.raw`
$ErrorActionPreference='Stop'
[Console]::InputEncoding=[Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
Add-Type -TypeDefinition @'
${require('node:fs').readFileSync(path.join(__dirname,'DesktopAutomation.cs'),'utf8')}
'@
$uia=[DesktopAutomation]::new($true)
$r=[Console]::In.ReadToEnd() | ConvertFrom-Json
$w=$uia.Window([IntPtr][Int64]$r.handle)
$p=Get-Process -Id $w.ProcessId
if($p.ProcessName -notmatch '^(WeChat|Weixin|QQ|QQNT|LetsVPN|LetsPRO|WorkBuddyAI-app|WorkBuddy|Workrady|Figma|Confluence|Slack|Notepad|Feishu|Lark|DingTalk)$'){throw 'unsupported'}
$doc=$p.Id.ToString()+'-'+$p.StartTime.Ticks.ToString()+'-'+$w.Name
if($r.action -and $r.action.doc -cne $doc){throw 'stale'}
$box=$w.Bounds()
if($box[0] -ge $box[2] -or $w.IsOffscreen){throw 'hidden'}
$verified=@{}
function Test-Owner([int]$processId) {
 if($processId -eq $p.Id){return $true}
 if(!$verified.ContainsKey($processId)){
  $other=Get-Process -Id $processId -ErrorAction SilentlyContinue
  $verified[$processId]=[bool]($other.Path -and $p.Path -eq $other.Path -and $other.SessionId -eq $p.SessionId)
 }
 return $verified[$processId]
}
function Assert-BackgroundWindow {
 $focused=$uia.FocusedProcess()
 if(!$focused -or (Test-Owner $focused)){throw 'busy'}
}
if($r.action){Assert-BackgroundWindow}
$q=[Collections.Generic.Queue[object]]::new()
$q.Enqueue($w)
$rows=[Collections.Generic.List[object]]::new()
$visited=0
while($q.Count -and $visited -lt 650 -and $rows.Count -lt 80){
 $e=$q.Dequeue()
 $visited++
 $c=$e
 if($c.IsPassword -or !(Test-Owner $c.ProcessId)){continue}
 $child=$uia.Walk($e,$true)
 while($null -ne $child -and $q.Count -lt 650){$q.Enqueue($child);$child=$uia.Walk($child,$false)}
 if(!$c.IsEnabled -or $c.IsOffscreen){continue}
 $rect=$c.Bounds()
 if($rect[2]-$rect[0] -lt 3 -or $rect[3]-$rect[1] -lt 3){continue}
 $x=[int](($rect[0]+$rect[2])/2)
 $y=[int](($rect[1]+$rect[3])/2)
 if($x -lt $box[0] -or $x -gt $box[2] -or $y -lt $box[1] -or $y -gt $box[3]){continue}
 $label=([string]$c.Name).Trim()
 if($label.Length -gt 100){$label=$label.Substring(0,100)}
 $kind=$e.Identify()
 if(!$kind -or (!$label -and $kind -ne 'type') -or ($kind -eq 'type' -and $label -match '密码|验证码|password|otp|one-time')){continue}
 $id=$e.ProcessId.ToString()+':'+$e.Id
 $row=@{id=$id;label=$label;kind=$kind;x=$x;y=$y}
 if($r.action -and $r.action.id -ceq $id){
  $t=$r.action.target
  if($t.kind -cne $kind -or $t.label -cne $label -or $t.x -ne $x -or $t.y -ne $y -or $doc -cne ($p.Id.ToString()+'-'+$p.StartTime.Ticks.ToString()+'-'+$w.Name)){throw 'changed'}
  Assert-BackgroundWindow
  $e.Execute([string]$r.action.text)
  Start-Sleep -Milliseconds 120
  Assert-BackgroundWindow
  '{"ok":true}'
  exit 0
 }
 $rows.Add($row)
}
if($r.action){throw 'missing'}
@{doc=$doc;controls=$rows.ToArray();ready=$true;origin=$p.ProcessName} | ConvertTo-Json -Compress -Depth 4
`;
function inspect(id,action,signal){
 const handle=/^window:(\d+):\d+$/.exec(id)?.[1];
 if(!handle||handle==='0')throw Error('请选择应用窗口');
 return new Promise((resolve,reject)=>{
  const exe=path.join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
  const child=execFile(exe,['-NoProfile','-NonInteractive','-WindowStyle','Hidden','-Command',script],
   {windowsHide:true,signal,timeout:10000,maxBuffer:160000,encoding:'utf8'},(err,out)=>{
    try{if(err)throw err;resolve(JSON.parse(out.trim()))}
    catch{reject(Error(action?'未确认执行结果，请先核对窗口，勿重复提交':'此窗口不支持后台控制或已变化，仅可查看画面'))}
   });
  child.stdin.on('error',()=>{});
  child.stdin.end(JSON.stringify({handle,action}));
 });
}
module.exports={inspect};
