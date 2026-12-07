'use strict';
const {spawn}=require('node:child_process');
const {EventEmitter}=require('node:events');
const readline=require('node:readline');
const path=require('node:path');
function createUiaDriver(){
 const driver=new EventEmitter(),pending=new Map();let child,seq=0,closed=false;
 function start(){
  if(closed)throw Object.assign(new Error('窗口桥接已关闭'),{code:'DRIVER_CLOSED'});
  if(process.platform!=='win32')throw Object.assign(new Error('窗口联动目前需要 Windows'),{code:'UNSUPPORTED_PLATFORM'});
  if(child)return;
  child=spawn(path.join(process.env.SystemRoot||'C:/Windows','System32/WindowsPowerShell/v1.0/powershell.exe'),['-NoLogo','-NoProfile','-NonInteractive','-File',path.join(__dirname,'window-uia.ps1')],{windowsHide:true,stdio:['pipe','pipe','pipe']});
  const processChild=child;
  readline.createInterface({input:child.stdout}).on('line',line=>{
   let message;try{message=JSON.parse(line);}catch{return;}
   const call=pending.get(message.id);if(!call)return;pending.delete(message.id);clearTimeout(call.timer);
   if(message.error)call.reject(Object.assign(new Error(message.error.message),{code:message.error.code}));else call.resolve(message.result);
  });
  // Never log stdin, UI text or compiler diagnostics containing request data.
  child.stderr.resume();
  const failed=()=>{if(child!==processChild)return;child=null;const error=Object.assign(new Error('窗口桥接已断开，请重新连接'),{code:'DRIVER_EXIT'});for(const call of pending.values()){clearTimeout(call.timer);call.reject(error);}pending.clear();driver.emit('disconnect',error);};
  child.on('error',failed);child.on('exit',failed);
 }
 driver.call=(method,params={})=>new Promise((resolve,reject)=>{
  try{start();}catch(e){reject(e);return;}
  const id=++seq;
  const timer=setTimeout(()=>{const obsolete=child;child=null;obsolete?.kill();for(const call of pending.values()){clearTimeout(call.timer);call.reject(Object.assign(new Error(call.method==='send'?'消息可能已发送，请在官方窗口核实':'窗口操作超时，请重新连接'),{code:call.method==='send'?'SEND_UNCERTAIN':'DRIVER_TIMEOUT'}));}pending.clear();driver.emit('disconnect',Object.assign(new Error('窗口操作超时，旧连接已停止'),{code:'DRIVER_TIMEOUT'}));},25000);timer.unref?.();
  pending.set(id,{resolve,reject,timer,method});child.stdin.write(JSON.stringify({id,method,params:{...params,deadline:Date.now()+25000}})+'\n',err=>{if(err){const call=pending.get(id);if(call){clearTimeout(call.timer);pending.delete(id);call.reject(Object.assign(new Error('窗口连接已断开'),{code:method==='send'?'SEND_UNCERTAIN':'DRIVER_EXIT'}));}}});
 });
 driver.close=()=>{closed=true;child?.kill();for(const call of pending.values()){clearTimeout(call.timer);call.reject(Object.assign(new Error('窗口桥接已关闭'),{code:'DRIVER_CLOSED'}));}pending.clear();};
 driver.suspend=()=>{const obsolete=child;child=null;obsolete?.kill();};
 return driver;
}
module.exports={createUiaDriver};
