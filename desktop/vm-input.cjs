'use strict';
const {execFile}=require('node:child_process');
const path=require('node:path');
const {ask}=require('./light-session.cjs');

// The only input sink is the running machine's VirtualBox console. No host input APIs.
const script=String.raw`
$ErrorActionPreference='Stop'
$env:PSModulePath=[IO.Path]::Combine($PSHOME,'Modules')
$q = [Console]::In.ReadToEnd() | ConvertFrom-Json
$v = New-Object -ComObject VirtualBox.VirtualBox
$s = New-Object -ComObject VirtualBox.Session
$m = $v.FindMachine([string]$q.id)
if ([guid]$m.Id -ne [guid]$q.id) { throw 'machine' }
$m.LockMachine($s,1)
try {
 if ($m.SessionName -ne 'headless' -or $m.GraphicsAdapter.MonitorCount -ne 1) { throw 'frontend' }
 $c = $s.Console
 if ($q.keys.Count -gt 0) {
  try { foreach ($code in $q.keys) { $c.Keyboard.PutScancode([int]$code) } }
  finally { $c.Keyboard.ReleaseKeys() }
 } else {
  $p = $c.Mouse
  if (!$p.AbsoluteSupported) { throw 'tablet' }
  $x = [int]$q.x + 1
  $y = [int]$q.y + 1
  $p.PutMouseEventAbsolute($x,$y,0,0,0)
  if ($q.kind -eq 'click') {
   try { $p.PutMouseEventAbsolute($x,$y,0,0,1) }
   finally { $p.PutMouseEventAbsolute($x,$y,0,0,0) }
  } else { $p.PutMouseEventAbsolute($x,$y,[int]$q.wheel,0,0) }
 }
} finally { $s.UnlockMachine() }
`;
function send(payload,signal){
 return new Promise((resolve,reject)=>{
  const child=execFile(path.win32.join(process.env.SystemRoot||'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe'),
   ['-NoProfile','-NonInteractive','-Command',script],{signal,windowsHide:true,timeout:12000},err=>
    err?reject(Error('虚拟机输入未确认。请检查无界面模式、单显示器和虚拟平板设备。')):resolve());
  child.stdin.on('error',()=>{});
  child.stdin.end(JSON.stringify(payload));
 });
}
function scan(text){
 if(!/^[ -~]{1,200}$/.test(text))throw Error('仅支持 1 到 200 个美式英文键盘字符');
 const lower="1234567890-=qwertyuiop[]asdfghjkl;'"+String.fromCharCode(96)+"\\zxcvbnm,./ ";
 const upper='!@#$%^&*()_+QWERTYUIOP{}ASDFGHJKL:"~|ZXCVBNM<>? ';
 const codes=[2,3,4,5,6,7,8,9,10,11,12,13,16,17,18,19,20,21,22,23,24,25,26,27,30,31,32,33,34,35,36,37,38,39,40,41,43,44,45,46,47,48,49,50,51,52,53,57];
 return [...text].flatMap(ch=>{
  const shift=!lower.includes(ch),code=codes[(shift?upper:lower).indexOf(ch)];
  if(!code)throw Error('不支持该按键');
  return shift?[42,code,code+128,170]:[code,code+128];
 });
}
function action(out,display){
 if(!out||typeof out.note!=='string'||!out.note.trim()||out.note.length>1000)throw Error('无法核对动作');
 const {kind,note,x,y,text}=out;
 if(['blocked','done'].includes(kind))return {view:{kind,note}};
 const data={kind,keys:[]};
 let label='';
 if(['click','up','down'].includes(kind)){
  if(!Number.isInteger(x)||!Number.isInteger(y)||x<0||y<0||x>=display.width||y>=display.height)throw Error('坐标超出虚拟机范围');
  data.x=Math.floor(x*display.w/display.width);data.y=Math.floor(y*display.h/display.height);
  data.wheel=kind==='up'?-1:kind==='down'?1:0;
  label='虚拟机 '+data.x+', '+data.y;
 }else if(kind==='type'&&typeof text==='string')data.keys=scan(text);
 else if(['enter','tab','escape'].includes(kind)){
  const code={enter:28,tab:15,escape:1}[kind];data.keys=[code,code+128];
 }else throw Error('不支持此虚拟机动作');
 return {data,view:{kind,note,label,text:kind==='type'?text:''}};
}
function snapshot(png){
 const img=require('electron').nativeImage.createFromDataURL(png);
 const {width:w,height:h}=img.getSize();
 if(!w||!h)throw Error('无法读取画面');
 const scale=Math.min(1,1320/w,950/h),width=Math.round(w*scale),height=Math.round(h*scale);
 const small=img.resize({width,height});
 return {img:'data:image/jpeg;base64,'+small.toJPEG(78).toString('base64'),display:{w,h,width,height},
  pixels:small.resize({width:96,height:64}).toBitmap()};
}
function session({box,plan=ask,input=send,capture=snapshot}){
 let task;
 function cancel(){task?.abort.abort();task=null}
 function check(t){if(!t||t!==task)throw Error('虚拟机任务已停止')}
 async function read(t){
  const data=capture(await box.frame(t.id));check(t);return data;
 }
 return {cancel,async propose(id,goal){
  if(goal!==undefined){
   if(typeof goal!=='string'||!goal.trim()||goal.length>3000)throw Error('任务说明无效');
   cancel();task={id,goal,history:[],abort:new AbortController()};
  }
  const t=task;
  if(!t||id!==t.id||t.busy||t.pending||t.history.length>=12)throw Error('请重新提交虚拟机任务');
  t.busy=true;
  try{
   const {img,display,pixels}=await read(t);
   const result=await plan({goal:t.goal,history:t.history,img,display:{width:display.width,height:display.height}},t.abort.signal);
   check(t);
   const {data,view}=action(result,display);
   if(data)t.pending={data,view,display,pixels};
   else cancel();
   return view;
  }finally{t.busy=false}
 },async approve(id,active){
  const t=task;
  if(!t?.pending||t.id!==id||t.busy)throw Error('没有等待确认的虚拟机动作');
  const {data,view,display,pixels}=t.pending;
  t.pending=null;t.busy=true;
  try{
   const now=await read(t);check(t);
   if(!active()||now.display.w!==display.w||now.display.h!==display.h||
    pixels.reduce((n,p,i)=>n+Number(Math.abs(p-now.pixels[i])>20),0)>pixels.length*.015)throw Error('虚拟机画面已变化，请重新提交');
   await input({id,...data},t.abort.signal);check(t);
   t.history.push(view);return true;
  }finally{t.busy=false}
 }};
}
module.exports={session,action,scan,script};
