'use strict'
const {randomUUID}=require('node:crypto')
// A board belongs to a single invitation. Never forward task text to local tools.
function board(clock){
 const items=[]
 function error(status,message){throw Object.assign(Error(message),{status})}
 function list(){
  return items.map(({id,text,result,lease})=>({id,text,result,status:result?'done':lease>clock()?'claimed':'open'}))
 }
 function run(actor,{action,id,text}){
  if(action==='list')return list()
  const value=typeof text==='string'?text.trim():''
  if(action==='create'||action==='complete'){
   if(!value||value.length>600)error(400,'请填写 1 至 600 字的任务或结果')
   if(/(?:bearer\s+|https?:|[a-z]:[\\/]|password|token|secret|密钥|密码|令牌)/i.test(value))error(400,'请移除链接、路径或凭据')
  }
  if(action==='create'){
   if(items.length>=32)error(429,'本次交接最多 32 项任务')
   items.push({id:randomUUID(),text:value,result:''})
   return list().at(-1)
  }
  const item=items.find(t=>t.id===id)
  if(!item)error(404,'找不到任务')
  if(item.result)error(409,'任务已完成')
  if(action==='claim'){
   if(item.lease>clock()&&item.actor!==actor)error(409,'已有 Agent 接手')
   item.actor=actor
   item.lease=clock()+10*60000
  }else if(action==='complete'){
   if(item.actor!==actor||!(item.lease>clock()))error(403,'请先认领任务')
   item.result=value
   delete item.actor
  }else error(400,'未知操作')
  return list().find(t=>t.id===id)
 }
 return {run,list}
}
module.exports={board}
