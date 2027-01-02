'use strict';
const http=require('node:http'),crypto=require('node:crypto');
const {once}=require('node:events');
const extension=/^chrome-extension:\/\/[a-p]{32}$/;
async function openBrowser(){
 const token=crypto.randomBytes(24).toString('hex');
 let origin='',extensionId='',last=null,pending=null,closed=false,at=Date.now();
 function settle(error){
  if(!pending)return;
  const item=pending;pending=null;clearTimeout(item.timer);
  if(error)item.reject(Error(error));else item.resolve();
 }
 function close(){
  if(closed)return;
  closed=true;last=null;settle('已断开，未确认操作结果');
  clearInterval(watch);server.close();server.closeAllConnections();
 }
 function frame(body){
  if(!origin||typeof body.doc!=='string'||!body.doc||body.doc.length>128||
    !Array.isArray(body.controls)||body.controls.length>90||
    typeof body.img!=='string'||!/^data:image\/jpeg;base64,[a-zA-Z0-9+/=]+$/.test(body.img))throw Error('frame');
  const controls=body.controls.map(c=>{
   if(!['click','type'].includes(c.kind)||typeof c.id!=='string'||!/^\d{1,7}$/.test(c.id)||
    !Number.isInteger(c.x)||!Number.isInteger(c.y)||typeof c.label!=='string'||c.label.length>100)throw Error('control');
   return {id:c.id,label:c.label,kind:c.kind,x:c.x,y:c.y};
  });
  last={doc:body.doc,controls,img:body.img,ready:body.ready===true,origin};
  at=Date.now();
  if(!pending)return {};
  if(pending.sent){
   if(body.ack?.id===pending.action.uid)settle(body.ack.ok===true?'':'页面或控件已变化，已停止，请重新查看');
   return {};
  }
  if(!last.ready||last.doc!==pending.action.doc){
   settle('标签页已激活或页面发生变化');return {};
  }
  pending.sent=true;
  return {action:pending.action};
 }
 const server=http.createServer(async(req,res)=>{
  const ext=req.headers.origin;
  if(req.method!=='POST'||req.url!=='/desktop'||req.headers.host!=='127.0.0.1:'+server.address()?.port||
    !extension.test(ext)||req.headers['x-eggist-pair']!==token||req.headers['content-type']!=='application/json'||
    (extensionId&&extensionId!==ext)){res.writeHead(403);res.end();return}
  try{
   let payload='';req.setEncoding('utf8');
   for await(const part of req){payload+=part;if(payload.length>2500000)throw Error('limit')}
   const body=JSON.parse(payload);
   let reply={};
   if(body.type==='start'){
    if(origin||!/^https?:\/\//.test(body.origin)||new URL(body.origin).origin!==body.origin)throw Error('site');
    origin=body.origin;extensionId=ext;at=Date.now();
   }else if(body.type==='frame')reply=frame(body);
   else if(body.type==='end'&&origin){res.once('finish',close)}
   else throw Error('request');
   res.setHeader('Cache-Control','no-store');res.end(JSON.stringify(reply));
  }catch{res.writeHead(400);res.end()}
 });
 server.requestTimeout=6000;server.listen(0,'127.0.0.1');
 await once(server,'listening');
 const watch=setInterval(()=>{if(Date.now()-at>(origin?15000:180000))close()},1000);
 return {
  code:server.address().port+'.'+token,
  get closed(){return closed},
  current(){return !closed&&last&&Date.now()-at<4500?last:null},
  execute(action){
   if(pending||closed||!this.current()?.ready||last.doc!==action.doc)throw Error('桌面已暂停或页面已变化');
   return new Promise((resolve,reject)=>{
    pending={action:{...action,uid:crypto.randomUUID()},resolve,reject,sent:false,
     timer:setTimeout(()=>settle('未收到操作回执，请先检查网页结果'),6000)};
   });
  },
  cancel(){settle('任务已停止，请检查已执行的操作')},close
 };
}
module.exports={openBrowser};
