'use strict';
const crypto=require('node:crypto');
const fs=require('node:fs');
const path=require('node:path');
const net=require('node:net');

// A desktop is a session-scoped reference to a particular, already open window.
// The skill has no capture, process launch, input or approval endpoint.
function clean(value,max){
 if(typeof value!=='string'||!value.trim()||value.length>max||/[\x00-\x1f\u202a-\u202e\u2066-\u2069]/.test(value))throw Error('参数为空、过长或含换行及控制字符');
 return value.trim();
}
function createCatalog(windows,changed=()=>{}){
 const entries=new Map(),salt=crypto.randomBytes(32);
 const key=w=>crypto.createHmac('sha256',salt).update(JSON.stringify([w.id,w.name])).digest('hex').slice(0,24);
 const lookup=id=>{const e=entries.get(id);if(!e)throw Error('找不到应用桌面，请重新列出');return e};
 let active=null;
 const describe=(e,available)=>({
  id:e.id,name:e.name,agent:e.agent,title:e.title,hasTask:!!e.task,
  status:active===e.id?'live':available&&!available.has(e.key)?'stale':'ready'
 });
 function add(w,{name,agent,task}={}){
  const fingerprint=key(w);
  const old=[...entries.values()].find(e=>e.key===fingerprint);
  if(old)return {...describe(old),reused:true};
  if(entries.size>=32)throw Error('已达到 32 个桌面，请先移除不用的桌面');
  const e={id:crypto.randomUUID(),key:fingerprint,title:w.name,
   name:name===undefined?w.name.slice(0,64):clean(name,64),
   agent:agent===undefined?'':clean(agent,48),task:task===undefined?'':clean(task,1500)};
  entries.set(e.id,e);changed();
  return {...describe(e),reused:false};
 }
 function remove(id){
  lookup(id);entries.delete(id);
  const wasLive=active===id;
  if(wasLive)active=null;
  changed(id);
  return {id,removed:true,wasLive};
 }
 async function dispatch(q){
  if(!q||typeof q!=='object')throw Error('请求无效');
  switch(q.op){
   case 'windows':case 'create':{
    const keyword=q.match!==undefined?clean(q.match,200).toLowerCase():'';
    if(q.op==='create'&&!!keyword===!!q.window)throw Error('请用 match 或 window 唯一指定目标窗口');
    const matches=(await windows()).filter(w=>q.window?key(w)===q.window:w.name.toLowerCase().includes(keyword));
    if(q.op==='windows')return matches.map(w=>({window:key(w),title:w.name}));
    if(!matches.length)throw Error('没有匹配的窗口，请确认应用已打开且标题未变化');
    if(matches.length!==1)throw Error('匹配到多个窗口，请用 windows --match 缩小范围，再指定 --window');
    return add(matches[0],{name:q.name,agent:q.agent??'Agent',task:q.task});
   }
   case 'list':{
    const available=entries.size?new Set((await windows()).map(key)):new Set();
    return [...entries.values()].filter(e=>q.agent===undefined||q.agent===e.agent).map(e=>describe(e,available));
   }
   case 'rename':{
    const e=lookup(q.id);e.name=clean(q.name,64);changed();return describe(e);
   }
   case 'remove':return remove(q.id);
   default:throw Error('不支持此操作');
  }
 }
 return {dispatch,add,remove,
  rows:()=>[...entries.values()].map(e=>describe(e)),
  resolve(id,choices){
   const e=lookup(id),source=choices.find(w=>key(w)===e.key);
   if(!source)throw Error('原窗口已关闭或标题已改变，请移除后重新连接');
   return {source,task:e.task};
  },
  activate(id){lookup(id);active=id;changed()},
  stop(){if(active){active=null;changed()}},
  has:id=>entries.has(id)
 };
}

// Random per-process pipe plus a per-profile key. Never put credentials in argv.
function serve(profile,catalog){
 const name='eggist-app-desktops-'+crypto.randomUUID();
 const pipe=process.platform==='win32'?'\\\\.\\pipe\\'+name:path.join(require('node:os').tmpdir(),name);
 const endpoint=path.join(profile,'app-desktops-v1.json');
 const token=crypto.randomBytes(32).toString('hex');
 const server=net.createServer(socket=>{
  socket.setTimeout(8000,()=>socket.destroy());
  socket.on('error',()=>{});
  let data='',handled=false;
  socket.setEncoding('utf8');
  socket.on('data',async chunk=>{
   if(handled)return;
   data+=chunk;
   if(data.length>8192)return socket.destroy();
   if(!data.includes('\n'))return;
   handled=true;
   const reply=body=>socket.end(JSON.stringify(body)+'\n');
   try{
    const request=JSON.parse(data);
    if(request.token!==token)return socket.destroy();
    if(request.command?.op==='vm-create')socket.setTimeout(0);
    reply({ok:true,result:await catalog.dispatch(request.command)});
   }catch(err){reply({ok:false,error:err.message.slice(0,240)})}
  });
 });
 server.on('error',()=>console.warn('应用桌面 Skill 服务暂不可用'));
 server.listen(pipe,()=>{
  try{
   const temp=endpoint+'.'+name;
   fs.writeFileSync(temp,JSON.stringify({pipe,token}),{flag:'wx',mode:0o600});
   fs.renameSync(temp,endpoint);
  }catch{server.close();console.warn('无法发布应用桌面 Skill 连接信息')}
 });
 return ()=>{
  server.close();
  try{if(JSON.parse(fs.readFileSync(endpoint,'utf8')).token===token)fs.unlinkSync(endpoint)}catch{}
 };
}
module.exports={createCatalog,serve};
