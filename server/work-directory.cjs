'use strict';
const fs=require('node:fs');
const {createHash,randomUUID}=require('node:crypto');
const {normalized}=require('./codexHarness/project-store.cjs');
const {messagesFor}=require('./codexHarness/history.cjs');
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const changed=(message='Work 归属已变化，请重新打开 AGENT 核对')=>Object.assign(Error(message),{httpStatus:409});
const unique=values=>[...new Set(values)];
const recent=(a,b)=>b.updatedAt-a.updatedAt||a.id.localeCompare(b.id);
function membership(c,linked,state){
  const official=new Map(c.projects.map(p=>[p.id,p])),roots=new Map(),confirmed=new Map();
  const add=(map,key,id)=>{
    if(!key)return;
    if(!map.has(key))map.set(key,new Set());
    map.get(key).add(id);
  };
  for(const p of c.projects)for(const root of p.roots)add(roots,normalized(root),p.id);
  for(const p of linked){
    if(!p.sourceId)continue;
    for(const id of p.confirmedThreadIds||[])add(confirmed,id,p.sourceId);
    for(const id of Object.keys(p.threads||{}))add(confirmed,id,p.sourceId);
    for(const r of p.historicalRoots||[])if(official.has(p.sourceId))add(roots,normalized(r),p.sourceId);
  }
  return t=>{
    if(t.projectId)return {owner:t.projectId,basis:'official'};
    if(state.blocked.has(t.id))return {blocked:true};
    const local=confirmed.get(t.id);
    if(local?.size===1)return {owner:[...local][0],basis:'local'};
    if(state.unavailable)return {blocked:true};
    const owner=state.owners.get(t.id);
    if(owner)return {owner,basis:'desktop'};
    const options=[...(local||roots.get(normalized(t.cwd))||[])].sort();
    if(options.length===1)return {owner:options[0],basis:'directory'};
    return {options,conflict:!!local};
  };
}
function projectRows(m,c){
  return m.index().filter(p=>!p.account&&!p.sourceId||p.account===c.account&&p.host===m.hostIdentity());
}
function row(t,basis,stored=false){
  return {id:t.id,title:t.name||t.title||t.preview?.slice(0,180)||'未命名对话',
    archived:!!t.archived,updatedAt:t.updatedAt||t.createdAt||0,basis,stored};
}
async function directory(m,{sources}={}){
  const c=await m.candidates(),state=m.membership(),linked=projectRows(m,c);
  const resolve=membership(c,linked,state),pending=[],reserved=m.primary.entries().ids;
  const projects=linked.map(p=>({id:p.id,name:p.name,cwd:p.cwd,roots:p.roots||[p.cwd],sourceId:p.sourceId,
    connected:p.connected,account:!!p.account,error:p.error,syncedAt:p.syncedAt,generation:p.generation,
    items:[],pending:0,count:0,stored:0}));
  const destinations=new Map(),raw=new Map(linked.map(p=>[p.id,p]));
  for(const p of projects)if(p.connected&&p.sourceId&&c.projects.some(q=>q.id===p.sourceId))destinations.set(p.sourceId,p);
  const seen=new Set(),live=new Map();
  for(const t of c.allThreads){
    if(reserved.has(t.id))continue;
    const {owner,basis,options,conflict}=resolve(t);
    live.set(t.id,{owner,basis});
    const p=destinations.get(owner);
    if(p){
      const stored=raw.get(p.id).threads?.[t.id];
      sources?.set(t.id,t);
      p.items.push(row({...t,title:t.title||stored?.title},basis,!!stored));
      seen.add(t.id);
    }else if(options?.length>1){
      const choices=options.map(key=>destinations.get(key)).filter(Boolean);
      if(!choices.length)continue;
      for(const choice of choices)choice.pending++;
      pending.push({...row(t,'pending'),options:choices.map(p=>p.id),conflict,
        check:hash([t.id,normalized(t.cwd),options.map(id=>[id,c.projects.find(p=>p.id===id)?.roots]),choices.map(p=>p.generation)])});
    }
  }
  for(const p of projects){
    for(const t of Object.values(raw.get(p.id).threads||{})){
      if(reserved.has(t.id)||seen.has(t.id))continue;
      const info=live.get(t.id);
      if(info&&info.owner!==p.sourceId)continue;
      p.items.push(row(t,'archive',true));seen.add(t.id);
    }
    p.items.sort(recent);
    p.count=p.items.length;
    p.stored=p.items.filter(t=>t.stored).length;
  }
  const scope=hash([c.account,m.hostIdentity()]);
  if(!sources)require('./work-vault.cjs').annotate(m,scope,projects);
  return {scope,projects,pending:pending.sort(recent),unavailable:!!state.unavailable};
}
async function authorize(m,scope){
  const account=await m.account();
  if(!scope||hash([account,m.hostIdentity()])!==scope)throw changed('账号或主机已切换，请重新核对');
  return account;
}
async function confirm(m,{scope,project,selection}){
  const account=await authorize(m,scope);
  if(!Array.isArray(selection)||!selection.length||unique(selection.map(s=>s?.id)).length!==selection.length)throw changed('请核对所选 Work');
  const list=await directory(m);
  if(list.scope!==scope||list.unavailable)throw changed();
  const pending=new Map(list.pending.map(t=>[t.id,t])),ids=[];
  for(const item of selection){
    const t=pending.get(item?.id);
    if(!t||t.conflict||t.check!==item.check||!t.options.includes(project))throw changed();
    ids.push(t.id);
  }
  const revision=m.revision(),data=m.read(),target=data.projects.find(p=>p.id===project);
  if(!target?.connected||target.host!==m.hostIdentity()||target.account!==account)throw changed();
  const chosen=new Set(ids);
  if(data.projects.some(p=>p.account===account&&p.host===target.host&&p.id!==project&&
    [...(p.confirmedThreadIds||[]),...Object.keys(p.threads||{})].some(id=>chosen.has(id))))throw changed();
  await authorize(m,scope);
  const current=m.membership(),reserved=m.primary.entries().ids;
  if(current.unavailable||ids.some(id=>reserved.has(id)||current.owners.has(id)||current.blocked.has(id))||revision!==m.revision())throw changed();
  // Only explicit local claims are persisted. Their bodies remain on demand.
  target.confirmedThreadIds=unique([...(target.confirmedThreadIds||[]),...ids]);
  target.catalogOnlyIds=unique([...(target.catalogOnlyIds||[]),...ids]);
  target.generation=randomUUID();
  fs.copyFileSync(m.file,m.file+'.'+Date.now()+'.'+randomUUID()+'.bak',fs.constants.COPYFILE_EXCL);
  m.write(data);
  m.previews.clear();
  return {saved:ids.length};
}
function visible(messages){
  return messages.map(m=>({role:m.role,text:m.role==='user'?m.text:
    (m.parts||[]).filter(p=>p.kind==='message'||p.kind==='plan').map(p=>p.text).join('\n')||m.text})).filter(m=>m.text);
}
async function read(m,{scope,project,id,cursor}){
  await authorize(m,scope);
  const list=await directory(m);
  if(list.scope!==scope||m.primary.entries().ids.has(id))throw changed();
  const p=list.projects.find(p=>p.id===project),entry=project?p?.items.find(t=>t.id===id):list.pending.find(t=>t.id===id);
  if(!entry)throw changed();
  let messages,nextCursor,rollout;
  if(entry.vault&&!m.index().find(v=>v.id===project)?.threads?.[id]?.rollout){
    const local=await require('./work-vault.cjs').page(m,scope,await m.account(),p.sourceId,id,cursor);
    return {...local,sourceId:p.sourceId,stored:false};
  }
  if(entry.stored){
    const t=m.index().find(p=>p.id===project)?.threads?.[id];
    if(!t)throw changed();
    const start=cursor??0;
    if(!Number.isSafeInteger(start)||start<0)throw changed();
    const all=m.indexedMessages(t);
    messages=all.slice(start,start+30);
    if(typeof t.rollout==='string'&&/^sessions\/(?:\d+\/){3}rollout-[\w-]+\.jsonl$/.test(t.rollout)&&t.rollout.endsWith('-'+id+'.jsonl'))
      rollout=t.rollout.split('/').pop();
    if(start+30<all.length)nextCursor=start+30;
  }else{
    if(cursor!=null&&(typeof cursor!=='string'||cursor.length>4096))throw changed();
    const fetchPage=limit=>m.client.call('thread/turns/list',{threadId:id,limit,itemsView:'full',sortDirection:'asc',...(cursor?{cursor}:{})},30000);
    let result;
    try{result=await fetchPage(4)}
    catch(e){
      if(e.code!=='FRAME_TOO_LARGE')throw e;
      await authorize(m,scope);
      result=await fetchPage(1);
    }
    if(!Array.isArray(result.data)||cursor&&cursor===result.nextCursor)throw changed('正文分页异常，请重试');
    messages=visible(messagesFor(result.data));
    nextCursor=result.nextCursor;
  }
  await authorize(m,scope);
  if(m.primary.entries().ids.has(id))throw changed();
  return {messages,nextCursor,stored:entry.stored,rollout};
}
module.exports={membership,directory,confirm,read,projectRows};
