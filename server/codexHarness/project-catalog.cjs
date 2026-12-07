'use strict';
const {createProjectRpc}=require('./project-rpc.cjs');
const path=require('node:path');
const {logicalUserText}=require('./project-content.cjs');
const fail=(code,message)=>Object.assign(new Error(message),{code});
const id=value=>typeof value==='string'&&/^[\w-]{1,128}$/.test(value);
const title=t=>t.name||t.preview?.split('\n')[0]||'新聊天';
const rootKey=p=>typeof p==='string'&&path.win32.isAbsolute(p)?path.win32.normalize(p).replace(/[\\/]+$/,'').toLowerCase():null;
function membership(t,project,projects){
 if(t.projectId!==null&&t.projectId!==undefined)return t.projectId===project.id?'project-id':null;
 const cwd=rootKey(t.cwd);if(!cwd)return null;const matches=projects.filter(p=>(p.roots||[]).some(r=>rootKey(r.path)===cwd));return matches.length===1&&matches[0].id===project.id?'unique-root':null;
}
function createProjectCatalog({rpc=createProjectRpc()}={}){
 async function pages(method,params){
  const all=[],seen=new Set();let cursor;
  for(let page=0;page<100;page++){
   const r=await rpc.call(method,{...params,limit:100,...(cursor?{cursor}:{})});if(!r||!Array.isArray(r.data))throw fail('CATALOG_RESPONSE','官方项目数据格式不兼容');
   all.push(...r.data);if(!r.nextCursor)return all;if(seen.has(r.nextCursor))break;seen.add(r.nextCursor);cursor=r.nextCursor;
  }
  throw fail('CATALOG_PAGINATION','官方历史分页未完成，请刷新重试');
 }
 async function projects(){return (await pages('project/list',{})).map(p=>({id:p.id,name:p.name,roots:p.roots||[]}));}
 async function project(projectId){if(!id(projectId))throw fail('PROJECT_MISSING','项目标识无效');const p=(await projects()).find(p=>p.id===projectId);if(!p)throw fail('PROJECT_MISSING','官方项目已不存在，请刷新列表');return p;}
 async function threads(projectId){
  const p=await project(projectId),all=await projects();const params={sourceKinds:[],currentAccountOnly:true,sortKey:'updated_at'};
  const rows=await pages('thread/list',{...params,projectId});const roots=p.roots.map(r=>r.path).filter(x=>rootKey(x));if(roots.length)rows.push(...await pages('thread/list',{...params,cwd:roots}));
  return [...new Map(rows.map(t=>[t.id,t])).values()].filter(t=>membership(t,p,all)).map(t=>({id:t.id,projectId,title:title(t),cwd:t.cwd,updatedAt:t.updatedAt,status:t.status,membershipSource:membership(t,p,all)}));
 }
 async function history(projectId,threadId){
  const p=await project(projectId),all=await projects();if(!id(threadId))throw fail('THREAD_MISSING','聊天标识无效');
  const r=await rpc.call('thread/read',{threadId,includeTurns:false});const thread=r.thread;
  const source=thread&&membership(thread,p,all);if(!thread||thread.id!==threadId||!source)throw fail('PROJECT_MISMATCH','聊天不属于所选官方项目，已停止读取');
  const turns=(await pages('thread/turns/list',{threadId,itemsView:'full',sortDirection:'desc'})).reverse();
  const messages=[],seen=new Set();
  for(const turn of turns)for(const item of turn.items||[]){
   const key=turn.id+':'+item.id;if(seen.has(key))continue;seen.add(key);
   if(item.type==='userMessage'){const text=(item.content||[]).filter(c=>c.type==='text').map(c=>c.text).join('\n');messages.push({id:key,role:'user',format:'markdown',text,logicalText:logicalUserText(text)});}
   else if(item.type==='agentMessage')messages.push({id:key,role:'assistant',format:'markdown',text:item.text||''});
   else if(item.type==='commandExecution')messages.push({id:key,role:'tool',kind:'command',status:item.status,format:'text',text:[item.command,item.aggregatedOutput].filter(Boolean).join('\n')});
   else if(item.type==='fileChange')messages.push({id:key,role:'tool',kind:'files',status:item.status,format:'text',text:(item.changes||[]).map(c=>[c.path,c.diff].filter(Boolean).join('\n')).join('\n\n')});
   else if(item.type==='reasoning'&&item.summary?.length)messages.push({id:key,role:'tool',kind:'reasoning',format:'text',text:item.summary.map(x=>typeof x==='string'?x:x.text||'').join('\n')});
  }
  const latest=turns.at(-1);
  return {projectId,thread:{id:thread.id,projectId,officialProjectId:thread.projectId,membershipSource:source,title:title(thread),status:thread.status},latestTurn:latest?{id:latest.id,status:latest.status}:null,messages};
 }
 return {projects,project,threads,history,close:()=>rpc.close()};
}
module.exports={createProjectCatalog};
