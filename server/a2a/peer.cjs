'use strict'
const {randomUUID}=require('node:crypto')
const {check}=require('./range.cjs')
const {setTimeout:delay}=require('node:timers/promises')
async function request(peer,resource,body,timeout=12000){
 const signal=peer.controller.signal
 const deadline=Date.now()+150000
 try{
  for(let attempt=0;;attempt++){
   check(!signal.aborted&&(!peer.until||peer.until>Date.now()),'对接已结束')
   try{return await once(peer,resource,body,Math.min(timeout,Math.max(1,deadline-Date.now())))}
   catch(e){
    if(e.httpStatus)throw e
    check(!signal.aborted,'对接已结束')
    check(!body||peer.retryByMessageId,'对方未支持消息去重，回复状态未知，请先核对')
    check(attempt<5&&Date.now()<deadline,'自动重连 5/5 未成功，请检查网络或获取新的邀请')
    peer.attempt=attempt+1
    await delay(1000*2**attempt,null,{signal}).catch(()=>{})
   }
  }
 }finally{peer.attempt=0}
}
async function once(peer,resource,body,timeout){
 const headers={Accept:'application/json'}
 if(resource!=='/.well-known/agent-card.json')headers.Authorization='Bearer '+peer.token
 if(body)headers['Content-Type']='application/json'
 try{
  const r=await fetch(peer.origin+resource,{method:body?'POST':'GET',headers,redirect:'error',
    signal:AbortSignal.any([peer.controller.signal,AbortSignal.timeout(timeout)]),body:body&&JSON.stringify(body)})
  if([408,502,504].includes(r.status)||r.status===503&&!r.headers.get('content-type')?.includes('application/json')){
   await r.body?.cancel()
   throw Error('temporary')
  }
  check(r.status!==401,'邀请已失效，请对方重新分享')
  check(r.ok&&r.headers.get('content-type')?.includes('application/json'),
    r.status===429?'对方正在答复其他问题，请稍后重试':'对方服务不可用，请检查邀请和模型状态')
  let size=0
  const chunks=[]
  for await(const b of r.body){size+=b.length;check(size<=65536,'回复过长');chunks.push(b)}
  return JSON.parse(Buffer.concat(chunks).toString())
 }catch(e){
  if(e.httpStatus)throw e
  throw e
 }
}
async function join(link,localOrigins,peer={}){
 const m=typeof link==='string'&&/^(https:\/\/[a-z0-9-]{1,63}\.(?:app\.lhr\.life|trycloudflare\.com)|http:\/\/127\.0\.0\.1:\d{1,5})\/#([\w-]{43})$/.exec(link)
 check(m&&(m[1].startsWith('https:')||localOrigins.includes(m[1])),'请使用有效的 Eggist 公网邀请或本机试用链接')
 Object.assign(peer,{origin:m[1],token:m[2],contextId:randomUUID(),turns:[],controller:new AbortController()})
 const card=await request(peer,'/.well-known/agent-card.json')
 check(card.url===peer.origin+'/a2a'&&card.protocolVersion==='0.3.0'&&card.skills?.some(s=>s.id==='ask_agent'),'对方未提供 Eggist 交接问答')
 const info=await request(peer,'/api/info')
 check(info.agent===card.name&&typeof info.name==='string'&&Number.isFinite(info.until)&&info.until>Date.now(),'邀请已变化或过期')
 Object.assign(peer,{name:info.name.slice(0,100),agent:String(card.name).slice(0,64),until:info.until,retryByMessageId:info.retryByMessageId===true,
  range:info.range?String(info.content).slice(0,240):'旧版交接 · 仅共享资料问答'})
 return peer
}
async function ask(peer,question){
 check(peer&&!peer.pending&&peer.until>Date.now(),'请检查邀请状态或等待上一条回复')
 check(typeof question==='string'&&question.trim()&&question.length<=800&&!/\/#[\w-]{43}/.test(question),'请输入 1 至 800 字的问题，不要包含邀请链接')
 peer.pending=question
 try{
  const id=randomUUID()
  const message={kind:'message',role:'user',contextId:peer.contextId,messageId:randomUUID(),parts:[{kind:'text',text:question}]}
  const r=await request(peer,'/a2a',{jsonrpc:'2.0',method:'message/send',id,params:{message}},90000)
  const a=r.result
  check(r.id===id&&r.jsonrpc==='2.0'&&a?.role==='agent'&&a.kind==='message'&&Array.isArray(a.parts),'未收到有效的 A2A 回复')
  const answer=a.parts.filter(p=>p.kind==='text'&&typeof p.text==='string').map(p=>p.text).join('\n').slice(0,2000)
  check(answer.trim(),'对方没有返回文本')
  if(typeof a.contextId==='string'&&/^[\w-]{8,128}$/.test(a.contextId))peer.contextId=a.contextId
  peer.turns=[...peer.turns,{question,answer:answer.replaceAll(peer.token,'[邀请]')}].slice(-12)
 }finally{delete peer.pending}
}
module.exports={join,ask}
