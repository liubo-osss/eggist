'use strict';
const {contextBridge,ipcRenderer}=require('electron');
// Installation is only available during a trusted activation of this particular button.
let installClick=false;
window.addEventListener('click',event=>{
  const button=event.target?.closest?.('.ed-vms [data-screen="vm-install"]:enabled');
  installClick=!!(event.isTrusted&&button?.getClientRects().length);
  if(installClick)setTimeout(()=>{installClick=false},0);
},true);
window.addEventListener('DOMContentLoaded',()=>{
  const bar=document.getElementById('desktop-titlebar');
  if(!bar)return;
  const edit=bar.querySelector('#desktop-edit');
  const menu=bar.querySelector('#desktop-edit-menu');
  const refresh=bar.querySelector('#desktop-refresh');
  bar.hidden=false;
  menu.addEventListener('beforetoggle',event=>{
    const open=event.newState==='open';
    edit.setAttribute('aria-expanded',String(open));
    if(open)menu.style.left=edit.getBoundingClientRect().left+'px';
  });
  edit.addEventListener('keydown',event=>{
    if(event.key!=='ArrowDown')return;
    event.preventDefault();
    menu.showPopover();
    refresh.focus();
  });
  refresh.addEventListener('click',()=>{
    menu.hidePopover();
    ipcRenderer.send('eggist-refresh');
  });
});
contextBridge.exposeInMainWorld('eggistDesk',Object.freeze({
  openStorageFolder:id=>navigator.userActivation.isActive?ipcRenderer.invoke('eggist-storage-folder',id):Promise.reject(Error('请点击打开文件夹')),
 workspaceDesktop:(action,id)=>{
   if(action==='vm-install'){
     if(!installClick)throw Error('请点击「一键安装 VirtualBox」。');
     installClick=false;
   }
   if(!['vm-status','vm-next','frame','disconnect','desktops','window-controls','cancel-task','next-step'].includes(action)&&!navigator.userActivation.isActive)
     throw Error('请从工作区的桌面页操作');
   return ipcRenderer.invoke('eggist-workspace-desktop',action,id);
 },
 onDesktopsChanged:fn=>{
   const listener=(_event,id)=>fn(id);
   ipcRenderer.on('eggist-desktops-changed',listener);
   return ()=>ipcRenderer.removeListener('eggist-desktops-changed',listener);
 },
 ...(process.platform==='win32'?{setupBotHook:()=>{
   if(!navigator.userActivation.isActive||!document.querySelector('#desk-dialog[open] [data-hook-open]:enabled'))
     throw Error('请从 Bot 设置打开授权引导');
   return ipcRenderer.invoke('eggist-bot-hook');
 }}:{}),
 botMic:()=>{
   if(!navigator.userActivation.isActive||!document.querySelector('#view-bots.active .br-mic:enabled'))
     throw Error('请点击 Bot 语音输入按钮');
   return ipcRenderer.invoke('eggist-bot-mic');
 },
 ...(process.platform==='win32'?{chatGPTTarget:value=>ipcRenderer.invoke('eggist-chatgpt-target',value)}:{}),
 tiny:value=>ipcRenderer.invoke('eggist-tiny',value),
 activity:()=>ipcRenderer.invoke('eggist-activity'),
 weeklyUsage:()=>ipcRenderer.invoke('eggist-weekly-usage'),
 readCompleted:entries=>ipcRenderer.invoke('eggist-read-completed',entries),
 onTiny:fn=>ipcRenderer.on('eggist-tiny-changed',(_event,value)=>fn(value)),
 open:url=>ipcRenderer.invoke('eggist-codex-link',url)
}));
contextBridge.exposeInMainWorld('eggistSetup',Object.freeze({
 status:()=>ipcRenderer.invoke('eggist-setup','status'),
 finish:()=>ipcRenderer.invoke('eggist-setup','finish'),
 cancel:()=>ipcRenderer.invoke('eggist-setup','cancel'),
 codex:()=>ipcRenderer.invoke('eggist-setup','codex'),
 api:key=>ipcRenderer.invoke('eggist-setup','api',key)
}));
