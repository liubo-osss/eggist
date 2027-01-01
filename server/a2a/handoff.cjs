'use strict'
const {createHost}=require('./server.cjs')
const {inspect,define,browse,select,check,privateText}=require('./range.cjs')
const peerApi=require('./peer.cjs')
const {scopeFor}=require('../bot-scope.cjs')

// Keep source access inside the local Bot service. The public listener only knows the range label.
module.exports=function handoffs(store,engine=require('./connect.cjs')){
 const jobs=new Map(),peers=new Map(),joining=new Map()
 function leave(key){
  for(const group of [peers,joining]){
   group.get(key)?.controller?.abort()
   group.delete(key)
  }
 }
 const keyFor=(scope,bot)=>scope+':'+bot
 let closed=false
 function stop(key){
  const job=jobs.get(key)
  jobs.delete(key)
  job?.host?.close()
 }
 function sweep(){
  for(const [key,job] of jobs)if(!job.starting&&!job.host.state().online)stop(key)
  for(const [key,peer] of peers)if(peer.until<=Date.now())leave(key)
 }
 const timer=setInterval(sweep,15000).unref()
 function status(key,detail=false){
  const job=jobs.get(key),peer=peers.get(key),s=job?.host?.state()
  const active=job&&(job.starting||s?.online)
  if(!active&&!peer&&!joining.has(key))return null
  const attempt=peer?.attempt||joining.get(key)?.attempt||(s?.reconnecting?s.attempt:0)
  const title=job?.selection.name
  const state=attempt?'正在重连 '+attempt+'/5':joining.has(key)?'正在接入':job?.starting?'正在上线':s?.public&&!s.verified?'公网验证中':
    job?.error?'回复暂停':s?.working?'正在答复':active?'自动答疑中':peer?.pending?'等待回复':'已接入'
  const out={state,attempt,title:title||peer?.name,files:job?.selection.files.length,memory:job?.selection.memory,replies:s?.replies||0}
  if(detail&&active){
   const {project,generation,files,memory}=job.selection
   out.owner={project,generation,files,memory,content:job.selection.content,starting:job.starting,public:s?.public,
    link:!s?.public||s.verified?s?.link:null,until:s?.until,requests:s?.requests,rotated:s?.rotated,error:job.error}
  }
  if(detail&&peer){
   const {agent,name,range,turns,pending,until}=peer
   out.peer={agent,name,range,turns,pending,until}
  }
  return out
 }
 function list(scope){
  sweep()
  const result=[]
  for(const key of new Set([...jobs.keys(),...peers.keys(),...joining.keys()])){
   if(!key.startsWith(scope+':')){stop(key);leave(key);continue}
   const bot=key.slice(scope.length+1)
   try{
    store.bot(bot)
    const profile=store.profiles.entry(scope,bot)
    check(!profile.deleted&&profile.config.enabled)
   }catch{stop(key);leave(key);continue}
   result.push({bot,...status(key)})
  }
  return result
 }
 async function run(account,scope,body){
  sweep()
  const {bot,action}=body,key=keyFor(scope,bot)
  check(body.scope===scope&&scopeFor(store.manager,account)===scope&&typeof bot==='string','账号已切换，请重新打开交接')
  if(action==='stop'){stop(key);return status(key,true)||{}}
  if(action==='leave'){leave(key);return status(key,true)||{}}
  if(action==='status')return status(key,true)||{}
  const data=inspect(store,account,bot)
  const current=async()=>{
   check(!closed&&await store.scope()===account&&scopeFor(store.manager,account)===scope)
   return inspect(store,account,bot)
  }
  if(action==='settings'){
   return {projects:data.projects.map(p=>({id:p.id,name:p.name,generation:p.generation,count:data.works(p).length})),
    canPickFiles:!!data.files,memoryTopics:Object.keys(data.book.topics).length,agent:data.bot.name,...status(key,true)}
  }
  if(action==='browse'){
   check(data.files,'此 Bot 未启用本地文件')
   const entries=browse(select(data,body),body.folder)
   return {entries}
  }
  if(action==='start'){
   check(!jobs.has(key)&&!closed,'已有交接正在运行，请先下线')
   const selection=define(data,body)
   const job={selection,starting:true}
   jobs.set(key,job)
   async function answer(input){
    try{
     const before=selection.read(await current())
     check(jobs.get(key)===job)
     const out=await engine.model({...input,content:before.content})
     check(jobs.get(key)===job&&before.revision===selection.read(await current()).revision)
     check(typeof out==='string'&&out.trim()&&!privateText(out))
     job.error=''
     return out
    }catch{
     job.error='请检查模型、项目和文件权限，或重新上线'
     return null
    }
   }
   try{
    await engine.startModel()
    check(await engine.modelStatus()==='ready','本机答疑模型未就绪，请检查 Ollama 和模型安装')
    selection.read(await current())
    check(jobs.get(key)===job)
    const identity={bot,agent:data.bot.name,avatar:data.bot.avatar}
    job.host=await createHost({identity,embedded:true,range:selection.range,model:answer,tunnel:engine.tunnel,probe:engine.probe})
    if(jobs.get(key)!==job){job.host.close();check(false)}
    await job.host.publish({...identity,name:selection.name,content:selection.content,public:body.public===true,provider:body.provider||'localhost.run'})
    selection.read(await current())
    check(jobs.get(key)===job)
    job.starting=false
   }catch(e){
    if(jobs.get(key)===job)stop(key)
    throw e
   }
  }else if(action==='join'){
   check(!peers.has(key)&&!joining.has(key),'请先断开当前对接')
   const peer={}
   joining.set(key,peer)
   try{
    await peerApi.join(body.link,[...jobs.values()].map(j=>j.host?.guest),peer)
    await current()
    check(joining.get(key)===peer&&!closed)
    peers.set(key,peer)
   }finally{if(joining.get(key)===peer)joining.delete(key)}
  }else if(action==='ask'){
   const peer=peers.get(key)
   await peerApi.ask(peer,body.question)
   await current()
   check(peers.get(key)===peer,'对接已结束')
  }else check(false,'不支持的交接操作')
  return status(key,true)||{}
 }
 function close(){
  closed=true;clearInterval(timer)
  for(const k of jobs.keys())stop(k)
  for(const k of [...peers.keys(),...joining.keys()])leave(k)
  engine.stopModel?.()
 }
 return {list,close,run}
}
