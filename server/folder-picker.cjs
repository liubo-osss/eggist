"use strict";
const path=require("node:path"),fs=require("node:fs"),os=require("node:os"),{execFile}=require("node:child_process");
let active=false;
module.exports=function pickFolders({initial="",signal,ownerToken="",stateId=""}={}){
 if(process.platform!=="win32")return Promise.reject(Error("当前文件夹选择器需要 Windows"));
 if(ownerToken&&!/^[a-f0-9]{32}$/.test(ownerToken))return Promise.reject(Error("窗口标识无效"));
 if(active)return Promise.reject(Object.assign(Error("文件夹选择窗口已打开，请先完成选择或取消"),{httpStatus:409}));
 active=true;
 return new Promise((resolve,reject)=>{
  const helper=path.join(__dirname,"EggistFolderPicker.exe");
  if(!fs.existsSync(helper)){active=false;reject(Error("缺少 Eggist 文件夹选择程序，请检查发布文件"));return;}
  if(!initial){const documents=path.join(os.homedir(),"Documents");initial=fs.existsSync(documents)?documents:os.homedir();}
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),"eggist-picker-")),resultFile=path.join(temp,"result.json");
  execFile(helper,[],
   {windowsHide:true,encoding:"utf8",maxBuffer:256*1024,timeout:300000,signal,env:{...process.env,
     EGGIST_PICKER_RESULT:resultFile,EGGIST_PICKER_INITIAL:initial,EGGIST_PICKER_OWNER_TOKEN:ownerToken,EGGIST_PICKER_STATE_ID:stateId}},
   (error,stdout,stderr)=>{
    active=false;
    let data;
    try{if(fs.existsSync(resultFile))data=JSON.parse(fs.readFileSync(resultFile,"utf8"));}
    catch{}
    finally{try{fs.unlinkSync(resultFile);}catch{}try{fs.rmdirSync(temp);}catch{}}
    if(error)return reject(Error(signal?.aborted?"文件夹选择已取消":error.killed?"文件夹选择已超时，请重试":"无法打开 Windows 文件夹选择窗口："+String(data?.error||stderr||error.message).trim().slice(0,200)));
    if(!Array.isArray(data)||data.some(p=>typeof p!=="string"))return reject(Error("Windows 文件夹选择结果无法读取"));
    resolve(data);
   });
 });
};
