'use strict';
const {createWindowBridge}=require('./window-bridge.cjs');
module.exports=function createWindowRoutes({sendJson,readBody,service}){
 let bridge=service;const active=()=>bridge||(bridge=createWindowBridge());
 function allowed(req){
  const peer=req.socket.remoteAddress||'';if(!['127.0.0.1','::1','::ffff:127.0.0.1'].includes(peer))return false;
  if(!/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(req.headers.host||''))return false;
  if(!req.headers.origin)return true;
  try{return new URL(req.headers.origin).origin===new URL('http://'+req.headers.host).origin;}catch{return false;}
 }
 return {
  async handle(req,res,pathname){
   if(!pathname.startsWith('/codex/window/'))return false;
   if(!allowed(req)){sendJson(res,403,{code:'ORIGIN_DENIED',message:'窗口联动需要从本机代理地址打开 Eggist'});return true;}
   res.setHeader('X-Content-Type-Options','nosniff');
   res.setHeader('Cache-Control','no-store');
   try{
    if(req.method==='GET'&&pathname==='/codex/window/projects'){sendJson(res,200,{projects:await active().projects()});return true;}
    if(req.method==='GET'&&pathname==='/codex/window/threads'){const p=new URL(req.url,'http://localhost').searchParams;sendJson(res,200,{threads:await active().threads(p.get('projectId'))});return true;}
    if(req.method==='GET'&&pathname==='/codex/window/history'){const p=new URL(req.url,'http://localhost').searchParams;sendJson(res,200,await active().history(p.get('projectId'),p.get('threadId')));return true;}
    if(req.method==='GET'&&pathname==='/codex/window/status'){const s=active().status(),binding=new URL(req.url,'http://localhost').searchParams.get('binding');sendJson(res,200,binding&&binding===s.binding?s:{connected:false});return true;}
    if(req.method==='GET'&&pathname==='/codex/window/events'){
     const binding=new URL(req.url,'http://localhost').searchParams.get('binding');
     if(!binding||binding!==active().status().binding){sendJson(res,403,{code:'TARGET_CHANGED',message:'请重新连接当前聊天'});return true;}
     res.writeHead(200,{'Content-Type':'text/event-stream; charset=utf-8','Cache-Control':'no-store, no-transform',Connection:'keep-alive','X-Accel-Buffering':'no'});
     let blocked=false,pending=null;
     const write=value=>{if(res.destroyed||res.writableEnded)return;if(blocked){pending=value;return;}blocked=!res.write('event: snapshot\ndata: '+JSON.stringify(value)+'\n\n');};
     res.on('drain',()=>{blocked=false;if(pending){const latest=pending;pending=null;write(latest);}});
     const off=active().subscribe(write,binding);write(active().status());
     const heartbeat=setInterval(()=>{if(!res.destroyed&&!blocked)blocked=!res.write(': ping\n\n');},15000);heartbeat.unref?.();
     res.on('close',()=>{pending=null;off();clearInterval(heartbeat);});return true;
    }
    if(req.method==='POST'){
     if(!/^application\/json(?:;|$)/i.test(req.headers['content-type']||'')||req.headers['x-eggist-window']!=='1'){sendJson(res,403,{code:'INVALID_REQUEST',message:'窗口操作来源无效'});return true;}
     const action=pathname.slice('/codex/window/'.length);
     if(!['attach','detach','draft','send','stop'].includes(action)){sendJson(res,404,{message:'未知的窗口操作'});return true;}
     const body=await readBody(req);if(!body||typeof body!=='object'||Array.isArray(body)){sendJson(res,400,{code:'INVALID_REQUEST',message:'窗口参数无效'});return true;}
     sendJson(res,200,await active()[action](body));return true;
    }
    sendJson(res,404,{message:'未知的窗口接口'});return true;
   }catch(e){sendJson(res,['DRAFT_CONFLICT','TARGET_CHANGED','BUSY','SEND_UNCERTAIN'].includes(e.code)?409:400,{code:e.code||'WINDOW_ERROR',message:e.message||'窗口联动失败'});return true;}
  },
  close(){bridge?.close();}
 };
};
