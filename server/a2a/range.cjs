'use strict'
const fs=require('node:fs')
const path=require('node:path')
const {notebook,secret,hash}=require('../bot-memory.cjs')
function check(value,message='交接范围已变化，请重新选择'){
 if(!value)throw Object.assign(Error(message),{httpStatus:409})
}
const privateText=s=>secret(s)||/(?:[a-z]:[\\/]|\\\\|\/(?:home|Users|root|mnt|var|etc)\/|https?:\/\/|PRIVATE KEY|Bearer\s|[\w.+-]+@[\w.-]+\.\w+|(?:key|token|password|secret)\s*[:=])/i.test(s)
function safe(s){
 return String(s||'').split(/\r?\n/).filter(line=>line.length<=1500&&!privateText(line)).join('\n').trim()
}
function inspect(store,account,id){
 const bot=store.bot(id),profile=store.profiles.require(account,id),c=profile.config
 const projects=store.manager.index().filter(p=>p.connected&&p.account===account&&p.host===store.manager.hostIdentity()&&
   c.source!=='none'&&(!c.project||p.id===c.project&&p.generation===profile.generation))
 const book=notebook(profile)
 const marks=c.source==='mine'?store.desk.read().marks:null
 return {bot,book,projects,files:c.files,works(p){
  return Object.values(p.threads||{}).filter(t=>!t.archived).map(t=>t.summary).filter(w=>w&&(!marks||marks[w.key]?.bot===id||marks[w.key]?.participants?.includes(id)))
 }}
}
const roots=p=>p.roots?.length?p.roots:[p.cwd].filter(Boolean)
const allowed=name=>name.length<=220&&!/^[. ]|[. ]$|[:\\/\0-\x1f]|^(?:node_modules|dist|vendor|build|coverage|__pycache__|target)$|(?:credential|password|secret|token|private[-_]?key|\.env\b)/i.test(name)
const readable=name=>/\.(?:md|txt|rst|csv|js|mjs|cjs|jsx|ts|tsx|html|css|vue|py|rs|go|java|cs|cpp|c|h|sql|json|ya?ml)$/i.test(name)
function locate(p,key,dir){
 check(typeof key==='string'&&key.length<1024)
 const [index,...parts]=key.split('/'),base=roots(p)[Number(index)]
 check(/^\d+$/.test(index)&&base&&path.isAbsolute(base)&&!base.startsWith('\\\\')&&parts.every(allowed))
 let file=fs.realpathSync(base)
 check(file!==path.parse(file).root)
 for(const part of parts){
  file=path.join(file,part)
  check(!fs.lstatSync(file).isSymbolicLink()&&fs.realpathSync(file)===file,'无法选择链接或项目外的文件')
 }
 const stat=fs.statSync(file)
 if(dir)check(stat.isDirectory())
 else check(parts.length&&readable(file)&&stat.isFile()&&stat.nlink===1&&stat.size<=131072,'请选择不超过 128 KB 的普通文本文件')
 return file
}
function browse(p,folder){
 if(folder==='')return roots(p).map((r,i)=>({key:String(i),name:path.basename(r)||'项目目录',dir:true}))
 const dir=locate(p,folder,true)
 return fs.readdirSync(dir,{withFileTypes:true}).filter(e=>allowed(e.name)&&(e.isDirectory()||e.isFile()&&readable(e.name)))
 .map(e=>({key:folder+'/'+e.name,name:e.name,dir:e.isDirectory()})).sort((a,b)=>Number(b.dir)-Number(a.dir)||a.name.localeCompare(b.name,'zh'))
}
function select(data,body){
 const p=data.projects.find(x=>x.id===body.project&&x.generation===body.generation)
 check(p,'项目未连接或不在此 Bot 范围内')
 return p
}
function define(data,body){
 const p=select(data,body)
 check(Array.isArray(body.files)&&body.files.length<=12&&(!body.files.length||data.files)&&typeof body.memory==='boolean','请核对文件和记忆范围，最多选 12 个文件')
 const files=[...new Set(body.files)]
 const project=p.id,generation=p.generation,memory=body.memory
 const name=safe(p.name).slice(0,64)
 check(name&&safe(data.bot.name)===data.bot.name,'请先移除项目名或 Bot 名中的敏感内容')
 const range={project:name,files:files.length,memory}
 const content='项目「'+name+'」的工作进度和完成摘要 · '+files.length+' 个指定文件 · '+(memory?'当前智能体的全部有效记忆':'不使用记忆')+'。仅供答疑，不提供原文下载。'
 const binding=JSON.stringify([p.sourceId,roots(p),data.bot.name])
 function read(current){
  const target=select(current,{project,generation})
  check(binding===JSON.stringify([target.sourceId,roots(target),current.bot.name])&&(!files.length||current.files))
  const material=current.works(target).map(w=>safe(w.title)+' · '+(w.failed?'执行失败':w.state==='running'?'进行中':w.result?'已回复 '+safe(w.text):'待确认'))
  for(const key of files){
   const file=locate(target,key,false)
   const text=fs.readFileSync(file,'utf8')
   check(!text.includes('\0')&&text.length<=131072,'请移除二进制或过大的文件')
   material.push('文件 '+path.basename(file)+'\n'+safe(text))
  }
  if(memory)material.push(safe(current.book.text),...Object.values(current.book.topics).map(safe))
  const content=material.filter(Boolean).join('\n')
  return {content,revision:hash(content)}
 }
 read(data)
 return {project,generation,files,memory,range,content,name,read}
}
module.exports={inspect,define,browse,select,check,privateText}
