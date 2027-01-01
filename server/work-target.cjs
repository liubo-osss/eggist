"use strict";
const fs=require("node:fs"),path=require("node:path");
const {normalized}=require("./codexHarness/project-store.cjs");
const bad=message=>Object.assign(Error(message),{httpStatus:409});
async function resolveWorkTarget(manager,id,threadId,allowActive=false){
 const p=manager.read().projects.find(p=>p.id===id);
 if(!p)throw bad("请选择已导入的工作项目");
 if(!p.connected||!p.sourceId||!p.account)throw bad("项目尚未关联 Codex，请恢复关联");
 if(manager.hostIdentity&&p.host!==manager.hostIdentity())throw bad("该导入项目来自其他主机，请重新导入");
 if(await manager.account()!==p.account)throw bad("Codex 账号已切换");
 const source=(await manager.discover()).find(x=>x.id===p.sourceId);
 if(!source)throw bad("Codex 项目已不存在");
 const cwd=p.cwd;
 if(!source.roots.some(root=>normalized(root)===normalized(cwd)) || !fs.statSync(cwd,{throwIfNoEntry:false})?.isDirectory())throw bad("项目目录已变更或不可用，请同步项目");
 if(threadId){
  if(!(p.confirmedThreadIds||[]).includes(threadId)&&!p.threads?.[threadId])throw bad("会话归属尚未确认");
  const {thread}=await manager.client.call("thread/read",{threadId,includeTurns:false});
  if(thread?.id!==threadId||thread.projectId!==p.sourceId||normalized(thread.cwd)!==normalized(cwd)||thread.ephemeral||p.threads?.[threadId]?.archived)throw bad("会话归属或工作目录已变化");
  if(!allowActive&&!["idle","notLoaded"].includes(thread.status?.type))throw bad("该工作已被其他客户端占用");
 }
 if(await manager.account()!==p.account)throw bad("Codex 账号已切换");
 const fresh=manager.read().projects.find(x=>x.id===id);
 if(!fresh||fresh.generation!==p.generation||!fresh.connected)throw bad("项目关联已改变，请重试");
 return {...p,cwd:path.resolve(cwd)};
}
module.exports={resolveWorkTarget};
