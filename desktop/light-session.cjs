'use strict';
const path=require('node:path');
const {fork}=require('node:child_process');
const {openBrowser}=require('./light-browser.cjs');
const {inspect}=require('./light-native.cjs');
function ask(input,signal){
 const {app}=require('electron');
 const env={...process.env};
 delete env.EGGIST_CONTROL_TOKEN;delete env.EGGIST_CONTROL_PIPE;
 if(!app.isPackaged)env.ELECTRON_RUN_AS_NODE='1';
 return new Promise((resolve,reject)=>{
  const child=fork(path.join(__dirname,'light-agent.cjs'),[],{silent:true,windowsHide:true,env,signal,
   execPath:app.isPackaged?path.join(process.resourcesPath,'runtime','node.exe'):process.execPath});
  child.stdout.resume();child.stderr.resume();
  child.once('error',()=>reject(Error('GPT 任务已停止')));
  child.once('exit',()=>reject(Error('GPT 执行服务已退出')));
  child.once('message',m=>m.error?reject(Error(m.error)):resolve(m.result));
  child.send(input);
 });
}
function validate(action,snapshot,web){
 if(!action||typeof action.note!=='string'||!action.note.trim()||action.note.length>2000)throw Error('未收到可核对的动作');
 const {kind,id,text,note}=action;
 if(['done','blocked'].includes(kind))return {kind,note};
 if(web&&['up','down'].includes(kind))return {kind:'scroll',doc:snapshot.doc,delta:kind==='up'?-1:1,note};
 if(!['click','type','select'].includes(kind))throw Error('不支持此操作');
 const target=snapshot.controls.find(c=>c.id===id&&c.kind===kind);
 if(!target||!id)throw Error('当前画面中没有此控件，请重新查看');
 if(kind==='type'&&(typeof text!=='string'||!text||text.length>1500))throw Error('填写内容不符合要求');
 return {kind,id,note,target,text:kind==='type'?text:'',doc:snapshot.doc};
}
function createSession({query=inspect,plan=ask,open=openBrowser}={}){
 let browser=null,windowId=null,task=null,pending=null,sequence=0;
 function cancel(){
  sequence++;task?.abort.abort();task=null;pending=null;browser?.cancel();
 }
 function reset(){cancel();browser?.close();browser=null;windowId=null}
 function guard(n){if(sequence!==n)throw Error('当前操作已取消')}
 function active(){
  const s=browser?.current();
  if(!s?.ready)throw Error('请先切到 Chrome 的其他标签页，并确认画面正在更新');
  return s;
 }
 return {
  reset,cancel,
  bind(id){reset();windowId=id},
  async pair(){
   reset();const n=sequence,link=await open();
   if(sequence!==n){link.close();throw Error('配对已取消')}
   browser=link;return link.code;
  },
  frame(){
   if(!browser||browser.closed)return {closed:true};
   const s=browser.current();
   return s?{img:s.img,origin:s.origin,ready:s.ready,count:s.controls.length}:null;
  },
  async count(){
   if(!windowId||browser)throw Error('请先连接应用窗口');
   const n=sequence;
   const info=await query(windowId,null);
   guard(n);
   return info.controls.length;
  },
  async propose({goal,img}){
   if(!browser&&!windowId)throw Error('请先连接桌面');
   if(goal!==undefined){
    if(typeof goal!=='string'||!goal.trim()||goal.length>3000)throw Error('请填写 1 到 3000 字的任务');
    cancel();task={goal,history:[],abort:new AbortController()};
   }
   if(!task||task.busy||pending)throw Error('任务未就绪');
   if(task.history.length>=12)throw Error('已达到 12 步，请核对后再继续');
   const t=task,n=sequence,web=!!browser;
   t.busy=true;
   try{
    const s=web?active():await query(windowId,null,t.abort.signal);guard(n);
    if(web)img=s.img;
    if(typeof img!=='string'||img.length>2500000||!/^data:image\/jpeg;base64,[a-z0-9+/=]+$/i.test(img))throw Error('画面未就绪，请重新连接');
    const out=await plan({goal:t.goal,history:t.history,controls:s.controls,origin:s.origin,img,web},t.abort.signal);guard(n);
    if(web&&active().doc!==s.doc)throw Error('网页已变化，请重新核对');
    const a=validate(out,s,web);
    if(['done','blocked'].includes(a.kind)){cancel();return a}
    pending=a;
    return {kind:a.kind,note:a.note,label:a.target?.label||'',text:a.text,direction:a.delta};
   }finally{t.busy=false}
  },
  async approve(){
   if(!pending||!task||task.busy)throw Error('没有等待确认的操作');
   const a=pending,n=sequence,t=task;
   pending=null;t.busy=true;
   try{
    if(browser)await browser.execute(a);
    else if(!(await query(windowId,a,t.abort.signal))?.ok)throw Error('未确认操作结果');
    guard(n);t.history.push({kind:a.kind,note:a.note,label:a.target?.label||'',text:a.text});
    return true;
   }finally{t.busy=false}
  }
 };
}
module.exports={createSession,validate};
