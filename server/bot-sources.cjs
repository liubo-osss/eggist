'use strict';
// Resolve every choice again from Codex. A form cannot supply a cwd, forge a
// project assignment or adopt a thread from an old account or another Bot.
const fs=require('node:fs');
const {createHash}=require('node:crypto');
const {normalized:normalizePath}=require('./codexHarness/project-store.cjs');
const normalized=value=>normalizePath(value).replace(/^\\\\\?\\(?=[a-z]:\\)/i,'');
const {projectLabel,threadRoots}=require('./codex-activity.cjs');
const {scopeFor}=require('./bot-scope.cjs');
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const key=(...items)=>createHash('sha256').update(JSON.stringify(items)).digest('hex');
function check(value,message='项目或 Work 已变化，请重新选择',httpStatus=409){
  if(!value)throw Object.assign(Error(message),{httpStatus});
}
const usable=t=>t&&uuid.test(t.id)&&!t.archived&&!t.ephemeral&&!t.parentThreadId&&!t.attachedToThreadId&&normalized(t.cwd);
const publicProject=({key,name,cwd,linked})=>({key,name,cwd,linked});
function matches(thread,id,profileDir,source){
  if(!usable(thread)||thread.id!==id||normalized(thread.cwd)!==normalized(source?.cwd||profileDir))return false;
  return !source||thread.projectId===source.projectId||(!thread.projectId&&source.mode==='inherit'&&source.confirmed===true);
}
function valid(source){
  return source==null||(['project','inherit'].includes(source.mode)&&typeof source.projectId==='string'&&
    source.projectId.length>0&&typeof source.name==='string'&&!!normalized(source.cwd)&&
    (!source.confirmed||source.mode==='inherit'&&source.confirmed===true));
}
async function catalog(primary,account,scope,selection){
  const {store}=primary,m=store.manager;
  const verify=async()=>check(scopeFor(m,account)===scope&&await store.scope()===account&&
    await m.account()===account,'Codex 账号已切换，请重新打开添加窗口');
  await verify();
  const native=await m.discover();
  const local=m.index().filter(p=>p.connected&&!p.error&&p.host===m.hostIdentity()&&p.account===account);
  const projects=[];
  for(const p of native){
    if(!p.id||typeof p.name!=='string')continue;
    const linked=local.find(v=>v.sourceId===p.id);
    const roots=p.roots.filter(r=>normalized(r));
    const cwd=roots.find(r=>normalized(r)===normalized(linked?.primaryRoot))||roots[0];
    if(!cwd)continue;
    projects.push({key:key(scope,p.id,normalized(cwd)),name:p.name,cwd,projectId:p.id,linked:!!linked,local:linked,roots});
  }
  projects.sort((a,b)=>Number(b.linked)-Number(a.linked)||a.name.localeCompare(b.name,'zh-CN'));
  if(!selection){await verify();return {scope,projects:projects.map(publicProject)};}
  const byThread=selection.thread!==undefined;
  const claims=primary.entries().ids;
  if(byThread){
    check(uuid.test(selection.thread),'Work 编号无效',400);
    check(!claims.has(selection.thread),'此 Work 已绑定其他 Bot');
  }
  let p=projects.find(v=>v.key===selection.project);
  check(p||byThread);
  if(selection.mode==='project'){
    check((await fs.promises.stat(p.cwd).catch(()=>null))?.isDirectory(),'此项目的本机目录不可用，请检查路径');
    await verify();
    return {mode:'project',projectId:p.projectId,name:p.name,cwd:p.cwd};
  }
  check(selection.mode==='inherit','请选择创建方式',400);
  // Only Codex can supply thread identities and cwd. Prefer explicit project
  // ownership and previously confirmed associations over a directory match.
  async function owner(t){
    if(!usable(t))return;
    if(t.projectId)return projects.find(x=>x.projectId===t.projectId);
    const confirmed=projects.filter(x=>x.local?.confirmedThreadIds?.includes(t.id));
    const matches=confirmed.length?confirmed:projects.filter(x=>x.roots.some(r=>normalized(r)===normalized(t.cwd)));
    if(matches.length===1)return matches[0];
    if(!confirmed.length&&matches.length>1){
      const {sourceId}=projectLabel(t,native,await threadRoots(t),true);
      return matches.find(v=>v.projectId===sourceId);
    }
  }
  const seen=new Set(),works=new Map();
  let cursor;
  do{
    const result=await store.client.call('thread/list',{
      currentAccountOnly:true,archived:false,sortKey:'recency_at',useStateDbOnly:true,
      limit:100,modelProviders:[],sourceKinds:['cli','vscode','exec','appServer'],
      ...(cursor?{cursor}:{})
    });
    for(const t of result.data||[]){
      if(claims.has(t.id)||byThread&&t.id!==selection.thread)continue;
      const project=await owner(t);
      if(!project||!byThread&&p!==project)continue;
      if(byThread)p=project;
      const ref=key(p.key,t.id,normalized(t.cwd));
      const title=t.name?.trim()||p.local?.threads[t.id]?.summary?.title||'未命名 Work';
      works.set(ref,{key:ref,id:t.id,path:t.path,title:title.slice(0,140),cwd:t.cwd,at:t.updatedAt,confirmed:!t.projectId});
    }
    cursor=result.nextCursor;
    check(!cursor||!seen.has(cursor),'Codex 工作列表读取异常，请重试');
    seen.add(cursor);
  }while(cursor&&!(byThread?works.size:works.has(selection.work)));
  if(byThread){
    await verify();
    const item=works.values().next().value;
    check(item&&p,'无法唯一确认 Work 所属项目。请先在 WORK 中确认项目归属。');
    check(!primary.entries().ids.has(item.id),'此 Work 已绑定其他 Bot');
    return {scope,project:publicProject(p),work:{key:item.key,title:item.title,confirmed:item.confirmed,cwd:item.cwd}};
  }
  if(!selection.work){
    await verify();
    return {scope,project:publicProject(p),works:[...works.values()].map(({key,title,at})=>({key,title,at}))};
  }
  const selected=works.get(selection.work);
  check(selected,'此 Work 不可用或已有 Bot 绑定，请重新选择');
  const {thread}=await store.client.call('thread/read',{threadId:selected.id,includeTurns:false});
  check(thread?.id===selected.id&&!!thread.projectId===!selected.confirmed&&normalized(thread.cwd)===normalized(selected.cwd));
  check(await owner({...thread,path:thread.path||selected.path})===p);
  await verify();
  check(!primary.entries().ids.has(thread.id),'这个 Work 已绑定其他 Bot');
  return {id:thread.id,source:{mode:'inherit',projectId:p.projectId,name:p.name,cwd:thread.cwd,
    ...(!thread.projectId?{confirmed:true}:{})}};
}
module.exports={catalog,valid,matches};
