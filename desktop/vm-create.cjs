'use strict';
const fs=require('node:fs'),path=require('node:path');
const {checkSpace}=require('./vm-manager.cjs');

// Both entry points use this transaction. No paths or VBox flags are accepted over the Skill pipe.
function creation(options){
 const {profile,pick,confirm}=options;
 const prefs=path.join(profile,'vm-location.json');
 let active=false;
 async function start({fromSkill=false,choose=false,valid=()=>true}={}){
  const {manager}=options;
  if(active)throw Error('正在创建虚拟机，请勿重复操作');
  active=true;
  try{
   const info=await manager.status();
   if(info.issue)throw Error(info.issue);
   const last=info.machines.find(m=>m.id===info.selected&&/^Eggist-[0-9a-f]{8}$/.test(m.name))||info.machines.find(m=>/^Eggist-[0-9a-f]{8}$/.test(m.name));
   if(fromSkill&&last&&/^Eggist-[0-9a-f]{8}$/.test(last.name))return {...last,reused:true};
   let dir,iso;
   if(!choose){
    try{({dir,iso}=JSON.parse(fs.readFileSync(prefs,'utf8')))}catch{}
   }
   if(!valid())return;
   if(!dir||!fs.existsSync(dir)||!manager.fits(dir)){
    dir=await pick('选择存放虚拟机的文件夹（至少 64 GiB 可用）',false);
   }
   if(!dir||!valid())return;
   checkSpace(manager.measure(dir));
   if(!iso||!fs.existsSync(iso))iso=await pick('选择可信的 Windows 11 x64 安装镜像',true);
   if(!iso||!valid())return;
   const vm=await manager.create(dir,iso,async(name,free)=>{
    if(!valid())return false;
    const ok=await confirm((fromSkill?'Codex 请求创建 ':'创建 ')+name+'？',
     dir+'（可用 '+free+' GiB）\n'+iso+'\n4 个虚拟处理器 · 6 GiB 内存 · 动态磁盘上限 100 GiB。将启动虚拟机安装窗口，需自行完成 Windows 授权和登录。','创建并启动');
    return ok&&valid();
   });
   if(!vm)return;
   try{fs.writeFileSync(prefs,JSON.stringify({dir,iso}))}catch{}
   return {...vm,state:'install',reused:false};
  }finally{active=false}
 }
 return {start};
}
module.exports={creation};
