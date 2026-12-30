'use strict'
// Owner-only draft. No guest request can supply a project path or reach this module.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),zlib=require('node:zlib')
const norm=s=>path.resolve(s.replace(/^\\\\\?\\/, '')).toLowerCase()
function within(dir,file){
 const relative=path.relative(dir,file)
 return relative&&!relative.startsWith('..')&&!path.isAbsolute(relative)
}
function finalMessage(home,root,row){
 const file=[row.rollout_path,row.rollout_path+'.zst'].find(f=>fs.existsSync(f))
 if(!file)return ''
 const real=fs.realpathSync(file)
 if(!within(path.join(home,'sessions'),real)||!path.basename(real).endsWith(row.id+'.jsonl'+(real.endsWith('.zst')?'.zst':'')))return ''
 if(fs.statSync(real).size>12*1024*1024)return ''
 const bytes=fs.readFileSync(real)
 const raw=real.endsWith('.zst')?zlib.zstdDecompressSync(bytes,{maxOutputLength:32*1024*1024}):bytes
 const lines=raw.toString().trim().split('\n')
 const first=JSON.parse(lines[0])
 if(first.type!=='session_meta'||first.payload.id!==row.id||norm(first.payload.cwd)!==norm(root)||first.payload.source?.subagent)return ''
 for(let i=lines.length-1;i>0;i--){
  const {type,payload:p}=JSON.parse(lines[i])
  if(type==='response_item'&&p?.role==='assistant'&&(!p.phase||p.phase==='final_answer')){
   const text=p.content?.filter(c=>c.type==='output_text').map(c=>c.text).join(' ')
   if(text)return text.slice(0,950)
  }
 }
 return ''
}
function clean(text){
 return text.split(/\r?\n/).map(l=>l.trim()).filter(l=>
  l.length>2&&l.length<230&&!/(?:password|token|localhost|bearer|secret|cookie|\.env|API[_ -]?key|sk-|密码|密钥|账号|令牌|电话|邮箱|@|[a-z]:[\\/]|https?:|file:|[\\<>{}]|^!|^\[|^---|^\x60|[0-9]{9})/i.test(l))
  .map(l=>l.replace(/^[\s#*>-]+/,'').replace(/\*+/g,'').replace(/\|/g,' ').trim()).filter(Boolean).join('\n')
}
function snapshot(folder){
 if(!folder)return {name:'',content:'',report:'填写一段允许对外分享的交接内容。'}
 if(typeof folder!=='string'||!path.isAbsolute(folder)||folder.startsWith('\\\\')||folder.startsWith('//'))throw Object.assign(Error('仅限本机项目的绝对路径'),{status:400})
 let root
 try{root=fs.realpathSync(folder)}catch{throw Object.assign(Error('找不到本地项目目录'),{status:400})}
 if(!fs.statSync(root).isDirectory()||root===path.parse(root).root)throw Object.assign(Error('请选择具体项目'),{status:400})
 const docs=[],turns=[]
 for(const name of ['README.md','README.txt','HANDOFF.md','交接.md']){
  const f=path.join(root,name)
  if(!fs.existsSync(f)||!fs.lstatSync(f).isFile()||!within(root,fs.realpathSync(f))||fs.statSync(f).size>256000)continue
  const excerpt=clean(fs.readFileSync(f,'utf8')).slice(0,950)
  if(excerpt)docs.push(excerpt)
 }
 let db,warning=''
 try{
  const home=fs.realpathSync(process.env.CODEX_HOME||path.join(os.homedir(),'.codex'))
  const {DatabaseSync}=require('node:sqlite')
  db=new DatabaseSync(path.join(home,'state_5.sqlite'),{readOnly:true})
  const rows=db.prepare('SELECT id,rollout_path FROM threads WHERE archived=0 AND (cwd=? COLLATE NOCASE OR cwd=? COLLATE NOCASE) ORDER BY updated_at DESC LIMIT 10').all(root,'\\\\?\\'+root)
  for(const row of rows){
   try{
    const text=clean(finalMessage(home,root,row))
    if(text)turns.push(text.slice(0,450))
   }catch{}
   if(turns.length===3)break
  }
 }catch{warning='，Codex 索引不可用'}finally{db?.close()}
 return {name:path.basename(root),content:[...docs,...turns].join('\n\n').slice(0,5600),report:docs.length+' 份项目说明、'+turns.length+' 条 Codex 回复'+warning+'。请删去不宜公开的内容。'}
}
module.exports={snapshot}
