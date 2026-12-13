'use strict';
const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('eggistSetup',Object.freeze({
 status:()=>ipcRenderer.invoke('eggist-setup','status'),
 finish:()=>ipcRenderer.invoke('eggist-setup','finish'),
 cancel:()=>ipcRenderer.invoke('eggist-setup','cancel'),
 codex:()=>ipcRenderer.invoke('eggist-setup','codex'),
 api:key=>ipcRenderer.invoke('eggist-setup','api',key)
}));
