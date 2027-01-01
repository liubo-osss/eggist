'use strict';
// Codex UserPromptSubmit. No RPC, no transcript access and no logging. An
// unmatched session, missing profile or a read error is a no-op, never a veto.
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createHash}=require('node:crypto');
const codec=require('./jsonl.cjs');
const uuid=/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
const normalize=s=>typeof s==='string'&&path.isAbsolute(s)?
  (process.platform==='win32'?path.resolve(s).toLowerCase():path.resolve(s)):'';
function checked(file,folder=false){
  const s=fs.lstatSync(file,{throwIfNoEntry:false});
  return !!s&&!s.isSymbolicLink()&&(folder?s.isDirectory():s.isFile()&&s.nlink===1&&s.size<1024*1024);
}
function context(event,dir=path.join(os.homedir(),'.eggist','bot-sessions')){
  try{
    const id=event?.session_id;
    if(event?.hook_event_name!=='UserPromptSubmit'||!uuid.test(id)||!normalize(event.cwd))return '';
    const file=path.join(dir,'primary.jsonl');
    if(!checked(path.dirname(dir),true)||!checked(dir,true)||!checked(file))return '';
    const data=codec.read(file);
    if(data.version!==1||!Array.isArray(data.bindings))return '';
    const rows=data.bindings.filter(r=>r.id===id);
    const r=rows[0];
    if(rows.length!==1||r.phase!=='ready'||!/^[a-f\d]{64}$/.test(r.scope)||!/^[\w-]+$/.test(r.bot))return '';
    const key=createHash('sha256').update(JSON.stringify([r.scope,r.bot])).digest('hex').slice(0,32);
    const base=path.join(dir,'native'),owner=path.join(base,key),snapshot=path.join(owner,'turn-profile.jsonl');
    if(normalize(event.cwd)!==normalize(r.source?.cwd||path.join(owner,'work'))||
       !checked(base,true)||!checked(owner,true)||!checked(snapshot))return '';
    const p=codec.read(snapshot);
    if(p.id!==id||p.scope!==r.scope||p.bot!==r.bot||p.version!==1||typeof p.text!=='string'||p.text.length>24000)return '';
    return p.text;
  }catch{return '';}
}
if(require.main===module){
  // Codex sends a complete event on stdin. Never echo or persist stdin.
  let buf='',oversize=false;
  process.stdin.setEncoding('utf8');
  process.stdin.on('data',chunk=>{
    if(!oversize&&buf.length+chunk.length<=8*1024*1024)buf+=chunk;
    else{oversize=true;buf='';}
  });
  process.stdin.on('error',()=>{buf='';});
  process.stdout.on('error',()=>{});
  process.stdin.on('end',()=>{
    try{
      const text=context(JSON.parse(buf.replace(/^\uFEFF/,'')));
      if(text)process.stdout.write(JSON.stringify({hookSpecificOutput:{hookEventName:'UserPromptSubmit',additionalContext:text}}));
    }catch{}finally{buf='';}
  });
}
module.exports={context};
