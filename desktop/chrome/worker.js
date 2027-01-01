'use strict';
let current=null,busy=false,message='';
const notify=()=>({linked:!!current,message});
const screen=msg=>chrome.runtime.sendMessage({to:'offscreen',...msg});
async function post(s,body){
 const res=await fetch(s.url,{method:'POST',credentials:'omit',cache:'no-store',redirect:'error',headers:{'Content-Type':'application/json','X-Eggist-Pair':s.token},body:JSON.stringify(body),signal:AbortSignal.timeout(5000)});
 if(!res.ok)throw Error('pair');
 return res.json();
}
async function close(reason){
 const s=current;current=null;message=reason;
 if(s)post(s,{type:'end'}).catch(()=>{});
 await chrome.offscreen.closeDocument().catch(()=>{});
 await chrome.action.setBadgeText({text:''});
}
async function inspect(s,action){
 const tab=await chrome.tabs.get(s.id);
 if(current!==s||!tab.url||new URL(tab.url).origin!==s.origin||tab.pendingUrl)throw Error('site');
 if(action&&tab.active)throw Error('active');
 const target={tabId:s.id,...(action?{documentIds:[action.doc]}:{})};
 if(!action)await chrome.scripting.executeScript({target,files:['controls.js']});
 const [out]=await chrome.scripting.executeScript({target,func:(origin,action)=>globalThis.__eggistTaskSurface(origin,action),args:[s.origin,action||null]});
 if(!out?.result||current!==s)throw Error('stale');
 return {doc:out.documentId,result:out.result,active:tab.active};
}
async function update(s){
 if(current!==s)return;
 try{
  const snap=await inspect(s);
  const img=await screen({op:'frame'});
  if(!img||s!==current)throw Error('capture');
  const check=await chrome.tabs.get(s.id);
  if(!check.url||new URL(check.url).origin!==s.origin||check.pendingUrl||s!==current)throw Error('origin');
  const {action}=await post(s,{type:'frame',doc:snap.doc,img,controls:snap.result.controls,
   ready:!check.active&&!snap.active&&!snap.result.focused,ack:s.ack||null});
  s.ack=null;
  if(action&&current===s){
   try{await inspect(s,action);s.ack={id:action.uid,ok:true}}
   catch{s.ack={id:action.uid,ok:false}}
  }
  if(current===s)setTimeout(()=>update(s),450);
 }catch{if(current===s)await close('画面已断开。请检查 Eggist、标签页及站点权限。')}
}
async function pair(msg){
 const parts=/^(\d{4,5})\.([a-f0-9]{48})$/.exec(msg.code);
 const tab=await chrome.tabs.get(msg.tabId);
 if(!parts)throw Error('code');
 if(!tab.active||!/^https?:\/\//.test(tab.url||'')||tab.incognito)throw Error('invalid');
 const s={id:tab.id,origin:new URL(tab.url).origin,token:parts[2],url:'http://127.0.0.1:'+parts[1]+'/desktop'};
 await post(s,{type:'start',origin:s.origin});
 if(await chrome.offscreen.hasDocument())await chrome.offscreen.closeDocument();
 await chrome.offscreen.createDocument({url:'offscreen.html',reasons:['USER_MEDIA'],justification:'经你选择后把单个标签页画面显示在本机 Eggist 中'});
 const streamId=await chrome.tabCapture.getMediaStreamId({targetTabId:s.id});
 if(!await screen({op:'open',streamId}))throw Error('stream');
 current=s;message='已连接 '+s.origin+'。切到其他标签页后可以在 Eggist 输入任务。';
 await chrome.action.setBadgeText({text:'ON'});update(s);
}
chrome.runtime.onMessage.addListener((msg,sender,reply)=>{
 if(msg.to||sender.url!==chrome.runtime.getURL('popup.html'))return;
 if(msg.op==='status'||busy){reply(notify());return}
 busy=true;
 (async()=>{
  try{
   if(msg.op==='end')await close('已断开');
   if(msg.op==='pair'&&!current)await pair(msg);
  }catch(e){
   const hints={code:'请粘贴完整的配对码。',invalid:'请在普通网页上手动点击扩展图标。',pair:'请重新获取配对码。',stream:'无法采集画面，请关闭其他共享后重试。'};
   await close('配对失败。'+(hints[e.message]||(/activeTab/.test(e.message)?hints.invalid:'请检查本机连接与共享权限。')));
  }
  finally{busy=false;reply(notify())}
 })();
 return true;
});
chrome.tabs.onRemoved.addListener(id=>{if(current?.id===id)close('标签页已关闭')});
chrome.tabs.onUpdated.addListener((id,info)=>{
 if(current?.id===id&&info.url&&new URL(info.url).origin!==current.origin)close('跨站导航已停止共享');
});
chrome.offscreen.hasDocument().then(found=>{if(found&&!current&&!busy)close('请重新配对')});
