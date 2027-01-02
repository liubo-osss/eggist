'use strict';
const net=require('node:net');
const crypto=require('node:crypto');
// Hash once when the service starts. Reading static files from an updated
// installation does not update the modules in a running Node process.
function serviceRevision(){
 const fs=require('node:fs'),path=require('node:path');
 const hash=crypto.createHash('sha256');
 const files=fs.readdirSync(__dirname,{recursive:true,withFileTypes:true})
  .filter(file=>file.isFile()&&/\.c?js$/.test(file.name))
  .map(file=>path.relative(__dirname,path.join(file.parentPath,file.name))).sort();
 for(const name of [...files,'../assets/birds/catalog.js']){
  hash.update(name).update('\0').update(crypto.createHash('sha256').update(fs.readFileSync(path.join(__dirname,name))).digest());
 }
 return hash.digest('hex');
}
const signature=(token,value)=>crypto.createHmac('sha256',token).update(value).digest('hex');
function equal(a,b){return typeof a==='string'&&typeof b==='string'&&a.length===b.length&&crypto.timingSafeEqual(Buffer.from(a),Buffer.from(b));}
function startControl({pipe,token,apply}){
 if(!pipe||!/^[a-f0-9]{64}$/.test(token||''))return null;
 const server=net.createServer(socket=>{
  socket.setEncoding('utf8');socket.setTimeout(5000,()=>socket.destroy());
  let buffer='',nonce='';
  socket.on('error',()=>{});
  socket.on('data',chunk=>{buffer+=chunk;if(buffer.length>16384)return socket.destroy();let end;
   while((end=buffer.indexOf('\n'))>=0){const line=buffer.slice(0,end);buffer=buffer.slice(end+1);let m;try{m=JSON.parse(line)}catch{return socket.destroy()}
    if(!nonce){if(!/^[a-f0-9]{64}$/.test(m.challenge||''))return socket.destroy();nonce=crypto.randomBytes(32).toString('hex');socket.write(JSON.stringify({proof:signature(token,'server:'+m.challenge),nonce})+'\n');continue;}
    if(typeof m.key!=='string'||!m.key||m.key.length>4096||/[\r\n]/.test(m.key)||!equal(m.proof,signature(token,'client:'+nonce+':'+m.key)))return socket.destroy();
    apply(m.key);socket.end(JSON.stringify({proof:signature(token,'done:'+nonce)})+'\n');
   }
  });
 });
 server.on('error',()=>{});server.listen(pipe);server.unref();return server;
}
function configure({pipe,token,key}){return new Promise((resolve,reject)=>{
 let buffer='',stage=0,done=false,nonce='';const challenge=crypto.randomBytes(32).toString('hex');const socket=net.connect(pipe);socket.setEncoding('utf8');socket.setTimeout(5000,()=>socket.destroy(Error('后台连接超时')));
 function finish(error){if(done)return;done=true;socket.destroy();error?reject(error):resolve();}
 socket.on('connect',()=>socket.write(JSON.stringify({challenge})+'\n'));
 socket.on('error',()=>finish(Error('无法连接可信后台，请在任务结束后重新启动服务')));
 socket.on('close',()=>finish(Error('后台连接中断')));
 socket.on('data',chunk=>{buffer+=chunk;if(buffer.length>16384)return finish(Error('后台响应无效'));let end;while((end=buffer.indexOf('\n'))>=0){let m;try{m=JSON.parse(buffer.slice(0,end))}catch{return finish(Error('后台响应无效'))}buffer=buffer.slice(end+1);
  if(stage===0){if(!equal(m.proof,signature(token,'server:'+challenge))||!/^[a-f0-9]{64}$/.test(m.nonce||''))return finish(Error('后台身份验证失败'));nonce=m.nonce;stage=1;socket.write(JSON.stringify({key,proof:signature(token,'client:'+nonce+':'+key)})+'\n');}
  else if(equal(m.proof,signature(token,'done:'+nonce)))return finish();else return finish(Error('后台确认失败'));
 }});
});}
module.exports={startControl,configure,serviceRevision};
