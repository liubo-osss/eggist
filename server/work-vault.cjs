'use strict';
// A local, account-scoped archive. No model calls or Codex writes. The web
// API can resume an existing archive but cannot choose its filesystem root.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),zlib=require('node:zlib');
const {createHash,randomUUID}=require('node:crypto');
const {pipeline}=require('node:stream/promises');
const {Readable}=require('node:stream');
const {promisify}=require('node:util');
const {fileURLToPath}=require('node:url');
const gzip=promisify(zlib.gzip),gunzip=promisify(zlib.gunzip);
const sha=value=>createHash('sha256').update(value).digest('hex');
const keyPattern=/^[a-f0-9]{64}$/;
const check=(ok,text)=>{if(!ok)throw Object.assign(Error(text),{safe:true,httpStatus:409})};
const message=e=>e.safe?e.message:e.code==='ENOSPC'?'存档盘空间不足':'文件不可用或校验失败';
const inside=(root,file)=>{const rel=path.relative(root,file);return !!rel&&!rel.startsWith('..')&&!path.isAbsolute(rel)};
const pointer=(m,scope)=>path.join(path.dirname(m.file),'personal-storage',scope,'archive-location.json');
function readJson(file){
  if(!fs.statSync(file,{throwIfNoEntry:false}))return;
  check(!fs.lstatSync(file).isSymbolicLink(),'存档文件位置异常');
  return JSON.parse(fs.readFileSync(file,'utf8'));
}
function atomic(file,value){
  const tmp=file+'.'+randomUUID()+'.tmp';
  try{fs.writeFileSync(tmp,JSON.stringify(value),{flag:'wx',mode:0o600});fs.renameSync(tmp,file)}
  finally{if(fs.existsSync(tmp))fs.unlinkSync(tmp)}
}
function location(m,scope,root){
  check(keyPattern.test(scope),'存档账号无效');
  const previous=readJson(pointer(m,scope))?.root;
  root=root||previous;
  if(!root)return null;
  check(path.isAbsolute(root)&&!root.startsWith('\\\\')&&!root.startsWith('//')&&
    !(process.platform==='win32'&&/^c:/i.test(path.resolve(root))),'请选择本机非系统盘目录');
  check(!previous||path.resolve(previous)===path.resolve(root),'当前账号已有其他存档位置');
  const dir=path.join(root,scope),index=path.join(dir,'index.json'),objects=path.join(dir,'objects');
  let existing=root;
  while(!fs.existsSync(existing)&&path.dirname(existing)!==existing)existing=path.dirname(existing);
  check(fs.existsSync(existing)&&fs.statSync(existing).isDirectory(),'存档盘不可用，未改用系统盘');
  for(const name of [existing,dir,objects])if(fs.existsSync(name))
    check(path.relative(path.resolve(name),fs.realpathSync(name))===''&&!fs.lstatSync(name).isSymbolicLink(),'存档位置不能经过链接或联接');
  check(!previous||fs.existsSync(index),'存档目录不可用，请检查原存档盘');
  const data=readJson(index)||{version:1,scope,records:{},errors:{}};
  check(data.version===1&&data.scope===scope&&data.records&&data.errors,'存档索引不匹配');
  return {root,dir,index,objects,data,existing};
}
function object(v,key){
  check(keyPattern.test(key),'存档对象无效');
  const file=path.join(v.objects,key);
  if(fs.existsSync(file))check(!fs.lstatSync(file).isSymbolicLink(),'存档文件位置异常');
  return file;
}
function space(v){const s=fs.statfsSync(v.existing);return s.bavail*s.bsize}
function source(m,t){
  check(t&&typeof t.path==='string'&&path.isAbsolute(t.path)&&/^[0-9a-f-]{36}$/i.test(t.id),'缺少可核对的会话原件');
  const home=m.codexHome||process.env.CODEX_HOME||path.join(os.homedir(),'.codex');
  const file=t.path.replace(/^\\\\\?\\(?=[a-z]:\\)/i,'').replace(/\.zst$/,''),plain=fs.existsSync(file),input=plain?file:file+'.zst';
  check(path.basename(file).endsWith('-'+t.id+'.jsonl')&&fs.existsSync(input),'缺少会话原件');
  const real=fs.realpathSync(input);
  check(path.basename(real)===path.basename(input)&&['sessions','archived_sessions'].some(n=>{
    const dir=path.join(home,n);return inside(dir,input)&&fs.existsSync(dir)&&inside(fs.realpathSync(dir),real);
  }),'会话原件位置不匹配');
  const stat=fs.statSync(real);
  check(stat.isFile()&&stat.size,'会话原件为空');
  return {real,zst:!plain,stat,stamp:sha([real,stat.ino,stat.size,stat.mtimeMs].join('|'))};
}
async function plan(m,root,scope){
  const sources=new Map(),list=await require('./work-directory.cjs').directory(m,{sources});
  check(!scope||list.scope===scope,'账号或主机已切换');
  check(!list.unavailable,'暂时不能核实 Codex 桌面归属');
  const v=location(m,list.scope,root);
  check(v,'请先在本机设置独立存档目录');
  const rows=[],projects=list.projects.filter(p=>p.connected&&p.sourceId);
  let bytes=0,compressed=0,missing=0;
  for(const p of projects)for(const item of p.items){
    const t=sources.get(item.id);
    // Retain older Eggist-only snapshots without importing unrelated files.
    if(!t)continue;
    const row={item,p,t};
    try{
      row.src=source(m,t);bytes+=row.src.stat.size;
      if(row.src.zst)compressed++;
      const old=v.data.records[item.id];
      row.current=old?.sourceId===p.sourceId&&old.stamp===row.src.stamp&&old.complete&&
        [old.raw,...old.pages,...old.docs.filter(d=>d.key).map(d=>d.key)].every(k=>fs.existsSync(object(v,k)));
      row.existing=!!old;
    }catch(e){row.error=message(e);missing++}
    rows.push(row);
  }
  const summary={directory:v.dir,projects:projects.length,works:rows.length,already:rows.filter(r=>r.current).length,
    pending:rows.filter(r=>!r.current).length,unconfirmed:list.pending.length,missing,compressed,bytes,free:space(v)};
  return {v,rows,summary};
}
function annotate(m,scope,projects){
  try{
    const v=location(m,scope);
    if(!v)return;
    for(const p of projects){
      for(const t of p.items){
        const r=v.data.records[t.id];
        if(!r||r.sourceId!==p.sourceId)continue;
        t.vault=true;t.stored=true;t.snapshotAt=r.savedAt;t.incomplete=!r.complete||r.updatedAt<t.updatedAt;
      }
      p.stored=p.items.filter(t=>t.stored).length;
    }
  }catch{/* The regular index remains usable when the archive drive is offline. */}
}
async function digestFile(file){
  const hash=createHash('sha256');
  for await(const bytes of fs.createReadStream(file))hash.update(bytes);
  return hash.digest('hex');
}
async function put(v,stream,...transforms){
  const tmp=path.join(v.objects,randomUUID()+'.tmp');
  try{
    await pipeline(stream,...transforms,fs.createWriteStream(tmp,{flags:'wx',mode:0o600}));
    const key=await digestFile(tmp),file=object(v,key);
    if(!fs.existsSync(file)||await digestFile(file)!==key)fs.renameSync(tmp,file);
    return key;
  }finally{if(fs.existsSync(tmp))fs.unlinkSync(tmp)}
}
function lastLine(src){
  const {real,stat,zst}=src;
  if(zst)return stat.size;
  const fd=fs.openSync(real,'r'),buf=Buffer.alloc(65536);
  try{
    let end=stat.size;
    while(end){
      const start=Math.max(0,end-buf.length);
      const n=fs.readSync(fd,buf,0,end-start,start);
      const newline=buf.subarray(0,n).lastIndexOf(10);
      if(newline>=0)return start+newline+1;
      end=start;
    }
    throw changedLine();
  }finally{fs.closeSync(fd)}
}
function changedLine(){return Object.assign(Error('会话暂无完整行，请稍后继续'),{safe:true})}
function candidates(text,role,add){
  if(role==='user'){
    for(const section of text.split(/^# Files mentioned by the user:\s*$/gmi).slice(1)){
      for(const hit of section.split(/^## My request:/mi)[0].matchAll(/^## [^:\r\n]+:\s*([^\r\n]+)$/gm))add(hit[1],'mention');
    }
  }else{
    for(const match of text.matchAll(/\[[^\]\n]*\]\((?:<([^>\n]+)>|([^)\n]+))\)/g)){
      const value=match[1]||match[2];
      if(/^(?:file:|\/|[a-z]:[\\/]|\.{1,2}[\\/])/i.test(value))add(value,'link');
    }
  }
}
const allowed=/\.(?:md|markdown|mdx|txt|rtf|pdf|docx?|pptx?|xlsx?|csv|tsv|odt|ods|odp|html?|epub|pages|numbers|key|tex|png|jpe?g|webp|gif|bmp|tiff?)$/i;
const denied=/(^|[\\/])(?:\.|node_modules([\\/]|$)|appdata([\\/]|$)|windows([\\/]|$)|programdata([\\/]|$))|password|passwd|credential|secret|private[-_ ]?key|auth[-_ ]?token|\.env\b|密码|凭据|密钥|令牌|(?:^|[\\/])(?:tokens?|auth|cookies?|settings|logs?|debug|stdout|stderr)(?:[.\\/_ -]|$)/i;
function references(m,p,t){
  const home=m.codexHome||process.env.CODEX_HOME||path.join(os.homedir(),'.codex');
  const roots=[...p.roots,...['attachments','codex-remote-attachments','visualizations'].map(n=>path.join(home,n))]
    .filter(r=>r&&path.isAbsolute(r)&&!r.startsWith('\\\\')&&!r.startsWith('//'));
  const refs=new Map();
  function add(value,kind){
    if(typeof value!=='string')return;
    let raw=value.trim().replace(/^<|>$/g,'');
    if(/^file:/i.test(raw)){
      try{
        const url=new URL(raw);
        if(url.hostname)return;
        raw=fileURLToPath(url);
      }catch{return}
    }else try{raw=decodeURIComponent(raw)}catch{}
    raw=raw.replace(/^\/(?=[a-z]:[\\/])/i,'').replace(/(?:#L?\d+(?:[-:]L?\d+)?|:\d+(?::\d+)?)$/i,'');
    if(!allowed.test(raw)||/^(?:\\\\|\/\/|https?:|data:|[a-z]:[^\\/])/i.test(raw)||/[\0\r\n]/.test(raw))return;
    const file=path.resolve(t.cwd.replace(/^\\\\\?\\(?=[a-z]:\\)/i,''),raw);
    const key=process.platform==='win32'?file.toLowerCase():file;
    if(refs.has(key)&&kind==='link')return;
    const image=/\.(?:png|jpe?g|webp|gif|bmp|tiff?)$/i.test(file);
    const ref={kind,file,name:path.basename(file),image};
    refs.set(key,ref);
    const root=roots.find(r=>inside(r,file));
    if(!root&&(kind==='link'||!path.isAbsolute(raw))){ref.skip='outside';return}
    const relative=root?path.relative(root,file):file;
    if(denied.test(relative)||/:/.test(relative.replace(/^[a-z]:/i,''))||inside(path.dirname(m.file),file)){
      ref.skip='sensitive';return;
    }
    if(inside(home,file)&&!roots.slice(p.roots.length).some(r=>inside(r,file)))ref.skip='sensitive';
  }
  return {add,refs};
}
function countDocs(records,image=false){
  const totals={saved:0,missing:0,skipped:0,failed:0,unique:0,bytes:0,bySource:{},reasons:{}},keys=new Set();
  for(const r of records)for(const doc of r.docs||[]){
    if(!!doc.image!==image)continue;
    const source=totals.bySource[doc.kind]??={saved:0,missing:0,skipped:0,failed:0};
    const status=doc.key?'saved':doc.reason==='missing'?'missing':doc.reason==='failed'?'failed':'skipped';
    totals[status]++;source[status]++;
    if(doc.reason)totals.reasons[doc.reason]=(totals.reasons[doc.reason]||0)+1;
    if(doc.key&&!keys.has(doc.key)){totals.bytes+=doc.size;keys.add(doc.key)}
  }
  totals.unique=keys.size;
  return totals;
}
async function copyDocument(v,ref){
  const {file,name,kind,skip}=ref;
  if(skip)return {kind,reason:skip};
  try{
    if(!fs.existsSync(file))return {kind,reason:'missing'};
    const real=fs.realpathSync(file),s=fs.lstatSync(file);
    if(path.relative(real,file)!==''||s.isSymbolicLink()||!s.isFile())return {kind,reason:'link'};
    if(s.size>256*1024*1024)return {kind,reason:'large'};
    if(space(v)<s.size+512*1024*1024)return {kind,reason:'failed'};
    const key=await put(v,fs.createReadStream(real));
    const after=fs.statSync(real);
    if(s.size!==after.size||s.mtimeMs!==after.mtimeMs)return {kind,reason:'failed'};
    return {kind,name,key,size:s.size};
  }catch{return {kind,reason:'failed'}}
}
// JSONL is delimited by LF only. readline also splits legal U+2028/U+2029
// characters inside JSON strings. setEncoding retains split UTF-8 codepoints.
async function* jsonLines(stream){
  let tail='';
  stream.setEncoding('utf8');
  for await(const chunk of stream){
    let start=0,end;
    while((end=chunk.indexOf('\n',start))!==-1){
      yield tail+chunk.slice(start,end);
      tail='';start=end+1;
    }
    tail+=chunk.slice(start);
  }
  if(tail)yield tail;
}
async function projectText(m,v,row,raw,audit){
  const {p,t,src}=row,{add,refs}=references(m,p,t),pages=[];
  const decode=src.zst?zlib.createZstdDecompress():zlib.createGunzip();
  const input=fs.createReadStream(object(v,raw));
  const pipe=pipeline(input,decode);pipe.catch(()=>{});
  let page=[],size=0,first=true,messages=0;
  async function flush(){
    if(!page.length)return;
    if(audit){
      check(pages.length<audit.pages.length,'原件存在未收录正文');
      const key=audit.pages[pages.length];
      check(JSON.stringify(page)===JSON.stringify(await pageData(v,key)),'存档正文与原件不一致');
      pages.push(key);
    }else pages.push(await put(v,Readable.from([await gzip(JSON.stringify(page))])));
    page=[];size=0;
  }
  try{
    for await(const line of jsonLines(decode)){
      if(!first&&!line.slice(0,300).includes('"response_item"'))continue;
      let event;
      try{event=JSON.parse(line)}catch{check(false,'会话原件有无法解析的记录')}
      const payload=event.payload;
      if(first){
        check(event.type==='session_meta'&&payload?.id===t.id,'会话原件编号不一致');first=false;continue;
      }
      if(event.type!=='response_item'||payload?.type!=='message'||!['user','assistant'].includes(payload.role))continue;
      const text=[];
      for(const part of Array.isArray(payload.content)?payload.content:[]){
        if(['input_text','output_text','text'].includes(part.type)&&typeof part.text==='string')text.push(part.text);
        else if(['input_image','input_file','localImage','attachment'].includes(part.type)){
          text.push(part.type==='input_image'?'[图片]':'[附件]');
          if(payload.role==='user')add(part.path||part.file_path||part.url,'attachment');
        }
      }
      const body=text.join('\n').trim();
      if(!body)continue;
      if(!audit)candidates(body,payload.role,add);
      if(!audit&&payload.role==='user'){
        for(const a of Array.isArray(payload.attachments)?payload.attachments:[])add(a.path||a.file_path,'attachment');
      }
      messages++;
      for(let i=0;i<body.length;i+=240000){
        const text=body.slice(i,i+240000);
        page.push({role:payload.role,text});size+=text.length;
        if(size>=240000||page.length>=30)await flush();
      }
    }
    await pipe;await flush();
    check(!first,'会话原件为空');
  }finally{decode.destroy();input.destroy()}
  if(audit)check(audit.pages.length===pages.length&&audit.messages===messages,'存档消息数与原件不一致');
  const docs=[];
  for(const ref of refs.values())docs.push({...await copyDocument(v,ref),image:ref.image});
  return {pages,messages,docs};
}
async function snapshot(m,v,row){
  const {item,t,p,src}=row;
  check(src,row.error||'没有找到原件');
  const {stat,real,zst}=src,size=lastLine(src);
  check(space(v)>size+512*1024*1024,'存档盘空间不足，请清理后继续');
  const savedAt=Date.now();
  const raw=await put(v,fs.createReadStream(real,{end:size-1}),...(zst?[]:[zlib.createGzip({level:4})]));
  const after=fs.statSync(real);
  check(stat.ino===after.ino&&after.size>=stat.size&&(after.size>stat.size&&!zst||after.mtimeMs===stat.mtimeMs),'会话原件已更新，请继续收录');
  const projection=await projectText(m,v,row,raw);
  const incompleteLine=size<stat.size;
  return {id:t.id,sourceId:p.sourceId,title:item.title,updatedAt:item.updatedAt,archived:item.archived,stamp:src.stamp,
    raw,zst,size,savedAt,incompleteLine,complete:!incompleteLine&&!projection.docs.some(d=>d.reason==='failed'),...projection};
}
async function guard(m,scope){
  check(sha(JSON.stringify([await m.account(),m.hostIdentity()]))===scope,'账号或主机已变化，已暂停');
}
function lock(v){
  const file=path.join(v.dir,'save.lock');
  if(fs.existsSync(file)){
    const pid=readJson(file)?.pid;
    check(Number.isSafeInteger(pid)&&pid>0,'存档锁异常');
    let running=true;
    try{process.kill(pid,0)}catch(e){if(e.code==='ESRCH')running=false}
    check(!running,'已有归档任务正在运行');
    fs.unlinkSync(file);
  }
  fs.writeFileSync(file,JSON.stringify({pid:process.pid}),{flag:'wx',mode:0o600});
  return ()=>fs.unlinkSync(file);
}
async function save(m,{root,limit=20,scope}={}){
  check(Number.isInteger(limit)&&limit>0&&limit<=10000,'批量数量无效');
  const {v,rows,summary}=await plan(m,root,scope);
  scope=v.data.scope;
  await guard(m,scope);
  check(space(v)>512*1024*1024,'存档盘空间不足');
  fs.mkdirSync(v.objects,{recursive:true,mode:0o700});
  const unlock=lock(v);
  let saved=0,failed=0;
  try{
    v.data=readJson(v.index)||v.data;
    const file=pointer(m,scope);
    fs.mkdirSync(path.dirname(file),{recursive:true,mode:0o700});
    if(!fs.existsSync(v.index))atomic(v.index,v.data);
    if(!fs.existsSync(file))atomic(file,{root:v.root});
    const pending=rows.filter(r=>!r.current).sort((a,b)=>Number(!!v.data.errors[a.t.id])-Number(!!v.data.errors[b.t.id])||
      Number(a.existing)-Number(b.existing)||a.item.updatedAt-b.item.updatedAt);
    for(const row of pending.slice(0,limit)){
      const {t,p}=row;
      await guard(m,scope);
      try{
        check(!m.primary.entries().ids.has(t.id),'已由 Bot 独占');
        const next=await snapshot(m,v,row);
        await guard(m,scope);
        const linked=m.index().find(q=>q.id===p.id&&q.connected&&q.sourceId===p.sourceId&&q.host===m.hostIdentity());
        const state=m.membership();
        check(linked&&linked.generation===p.generation&&!m.primary.entries().ids.has(t.id)&&!state.unavailable&&
          (t.projectId===p.sourceId||!state.blocked.has(t.id)&&(!state.owners.has(t.id)||state.owners.get(t.id)===p.sourceId||
            linked.confirmedThreadIds?.includes(t.id))),'项目归属变化，请刷新');
        v.data.records[t.id]=next;
        delete v.data.errors[t.id];saved++;
      }catch(e){failed++;v.data.errors[t.id]=message(e)}
      v.data.savedAt=Date.now();atomic(v.index,v.data);
    }
    const records=rows.map(r=>v.data.records[r.t.id]).filter(Boolean);
    const reasons={};
    for(const reason of Object.values(v.data.errors))reasons[reason]=(reasons[reason]||0)+1;
    return {...summary,saved,failed,reasons,remaining:Math.max(0,pending.length-saved),recorded:records.length,documents:countDocs(records),images:countDocs(records,true)};
  }finally{unlock()}
}
async function verify(m,root){
  const {v,rows,summary}=await plan(m,root);
  const seen=new Set(),records=[],issues={};
  let checked=0,messages=0;
  for(const row of rows){
    const r=v.data.records[row.t.id];
    if(!r||r.sourceId!==row.p.sourceId)continue;
    records.push(r);
    try{
      for(const key of [r.raw,...r.pages,...r.docs.filter(d=>d.key).map(d=>d.key)]){
        if(seen.has(key))continue;
        check(await digestFile(object(v,key))===key,'存档摘要不匹配');seen.add(key);
      }
      await projectText(m,v,{...row,src:{zst:r.zst}},r.raw,r);
      checked++;messages+=r.messages;
    }catch(e){const reason=message(e);issues[reason]=(issues[reason]||0)+1}
  }
  return {...summary,checked,recorded:records.length,messages,empty:records.filter(r=>!r.messages).length,
    issues,documents:countDocs(records),images:countDocs(records,true),incomplete:records.filter(r=>!r.complete).length};
}
async function pageData(v,key){
  const data=await fs.promises.readFile(object(v,key));
  check(sha(data)===key,'正文校验失败');
  return JSON.parse(await gunzip(data));
}
function overview(m,scope,projects){
  try{
    const v=location(m,scope);
    if(!v)return;
    const reserved=m.primary.entries().ids;
    const links=new Map(projects.filter(p=>p.connected).map(p=>[p.id,p]));
    const records=Object.values(v.data.records).filter(r=>links.has(r.sourceId)&&!reserved.has(r.id));
    const byId=new Map(records.map(r=>[r.id,r]));
    for(const p of projects){
      p.threads=p.threads.filter(t=>!byId.has(t.id));
      const files=new Map();
      for(const r of records.filter(r=>r.sourceId===p.id)){
        p.threads.push({id:r.id,title:r.title,archived:r.archived,updatedAt:r.updatedAt,vault:true,
          savedAt:r.savedAt,partial:!r.complete||!!v.data.errors[r.id],docs:r.docs.filter(d=>d.key&&!d.image).length});
        for(const d of r.docs)if(d.key&&!files.has(d.key))files.set(d.key,{id:d.key,title:d.name,size:d.size,image:d.image,threadId:r.id});
      }
      if(files.size)p.documents=[...files.values()].sort((a,b)=>Number(a.image)-Number(b.image)||a.title.localeCompare(b.title,'zh'));
    }
    return {directory:v.dir,savedAt:v.data.savedAt,works:records.length,documents:countDocs(records),images:countDocs(records,true),
      failed:Object.keys(v.data.errors).length,incomplete:records.filter(r=>!r.complete).length};
  }catch(e){return {error:message(e)}}
}
function member(m,scope,account,sourceId,id){
  const v=location(m,scope),r=v?.data.records[id];
  check(r&&r.sourceId===sourceId&&!m.primary.entries().ids.has(id)&&m.index().some(p=>p.host===m.hostIdentity()&&p.account===account&&p.sourceId===sourceId&&p.connected),
    '该项目没有这条本机存档');
  return {v,r};
}
async function page(m,scope,account,sourceId,id,cursor=0){
  const {v,r}=member(m,scope,account,sourceId,id);
  check(Number.isSafeInteger(cursor)&&cursor>=0&&cursor<Math.max(1,r.pages.length),'无效的存档页码');
  const messages=r.pages.length?await pageData(v,r.pages[cursor]):[];
  await guard(m,scope);
  return {messages,cursor,total:r.pages.length,nextCursor:cursor+1<r.pages.length?cursor+1:null,
    savedAt:r.savedAt,rawName:id+'.jsonl.'+(r.zst?'zst':'gz'),documents:r.docs.filter(d=>d.key).map(d=>({id:d.key,title:d.name,size:d.size,image:d.image}))};
}
async function download(m,scope,account,{id,threadId,documentId},res){
  const {v,r}=member(m,scope,account,id,threadId);
  const key=documentId?r.docs.find(d=>d.key===documentId)?.key:r.raw;
  check(key,'没有可导出的本机文件');
  const file=object(v,key);
  check(await digestFile(file)===key,'存档校验失败');
  await guard(m,scope);
  check(!m.primary.entries().ids.has(threadId),'该会话归属已变化');
  res.writeHead(200,{'Content-Type':'application/octet-stream','X-Content-Type-Options':'nosniff',
    'Content-Disposition':'attachment','Content-Length':fs.statSync(file).size});
  await pipeline(fs.createReadStream(file),res);
}
module.exports={plan,annotate,save,verify,location,pageData,overview,page,download,jsonLines};
if(require.main===module){
  const m=new (require('./work-projects.cjs').WorkProjects)();
  const [command,...args]=process.argv.slice(2),arg=name=>args.includes(name)?args[args.indexOf(name)+1]:undefined;
  (async()=>{
    const root=arg('--root');
    check(['preview','save','verify'].includes(command),'请选择 preview、save 或 verify');
    const value=command==='preview'?(await plan(m,root)).summary:command==='save'?await save(m,{root,limit:Number(arg('--limit')||20)}):await verify(m,root);
    console.log(JSON.stringify(value));
  })().catch(e=>{console.error(message(e));process.exitCode=1}).finally(()=>{m.client.close();m.discovery.close()});
}
