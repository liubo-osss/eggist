#!/usr/bin/env node
'use strict';
const fs=require('node:fs'),net=require('node:net'),path=require('node:path');
function parse(args){
 const [op,flag,exe]=args;
 if(!['status','create'].includes(op)||(args.length!==1&&!(args.length===3&&flag==='--eggist'&&path.isAbsolute(exe)&&path.basename(exe).toLowerCase()==='eggist.exe')))throw Error('用法：node vm.cjs status|create [--eggist Eggist.exe绝对路径]');
 return {op:'vm-'+op};
}
async function run(args){
 const command=parse(args);
 let exe=args[2];
 if(!exe&&command.op==='vm-create'&&!process.env.EGGIST_DESKTOP_PROFILE){
  // Optional path set by the user or local installer, never taken from a pipe message.
  const location=path.join(__dirname,'eggist-path.txt');
  if(fs.existsSync(location)){
   const installed=fs.readFileSync(location,'utf8').trim();
   if(path.isAbsolute(installed)&&path.basename(installed).toLowerCase()==='eggist.exe')exe=installed;
  }
 }
 const offline='请先打开支持虚拟机的 Eggist 桌面版，或指定 --eggist 路径';
 const profile=process.env.EGGIST_DESKTOP_PROFILE||path.join(process.env.APPDATA||'','Eggist');
 const until=Date.now()+20000;
 let started=false;
 for(;;){
  try{return await request(command,profile,offline)}
  catch(error){
   if(error.message!==offline||!exe||Date.now()>until)throw error;
   if(!started){
    if(!fs.existsSync(exe))throw Error(offline);
    const child=require('node:child_process').spawn(exe,[],{detached:true,stdio:'ignore',windowsHide:true});
    child.on('error',()=>{});child.unref();started=true;
   }
   await new Promise(r=>setTimeout(r,500));
  }
 }
}
async function request(command,profile,offline){
 let endpoint;
 try{endpoint=JSON.parse(fs.readFileSync(path.join(profile,'app-desktops-v1.json'),'utf8'))}catch{throw Error(offline)}
 const {pipe,token}=endpoint;
 const base=process.platform==='win32'?'\\\\.\\pipe\\':require('node:os').tmpdir()+'/';
 if(typeof pipe!=='string'||!pipe.startsWith(base)||!/^eggist-app-desktops-[a-f0-9-]{36}$/.test(pipe.slice(base.length))||!/^[a-f0-9]{64}$/.test(token))throw Error(offline);
 return new Promise((resolve,reject)=>{
  const socket=net.createConnection(pipe);
  socket.setEncoding('utf8');
  let sent=false;
  socket.setTimeout(command.op==='vm-create'?600000:30000,()=>socket.destroy(Error('timeout')));
  let data='';
  socket.once('connect',()=>{sent=true;socket.write(JSON.stringify({token,command})+'\n')});
  socket.on('data',chunk=>{data+=chunk;if(data.length>4000000)socket.destroy(Error('limit'))});
  socket.once('error',()=>reject(Error(sent?'结果未确认，请先用 status 核实':offline)));
  socket.once('end',()=>{
   try{
    const res=JSON.parse(data);
    if(!res.ok)return reject(Error(res.error));
    resolve(res.result);
   }catch{reject(Error('连接中断，先用 status 核对结果'))}
  });
 });
}
if(require.main===module){
 run(process.argv.slice(2)).then(
  result=>console.log(JSON.stringify({ok:true,result})),
  e=>{console.error(JSON.stringify({ok:false,error:e.message}));process.exitCode=1});
}
module.exports={run,parse};
