'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const {isDeepStrictEqual}=require('node:util');
const {definition}=require('../server/bot-hook-config.cjs');
const record=v=>!!v&&typeof v==='object'&&!Array.isArray(v);
const parse=s=>JSON.parse(s.replace(/^\uFEFF/,''));

// This runs in the desktop main process only. No paths, commands or JSON
// from the renderer. Never write hooks.state or change other handlers.
function prepare(home,runtime){
  const file=path.join(home,'hooks.json');
  const script=path.resolve(__dirname,'../server/bot-prompt-hook.cjs');
  const hook=definition(runtime,script);
  if(!fs.lstatSync(home).isDirectory()||!fs.lstatSync(script).isFile()||
     !path.isAbsolute(runtime)||!fs.lstatSync(runtime).isFile())throw Error('missing runtime');
  function read(){
    const st=fs.lstatSync(file,{throwIfNoEntry:false});
    if(!st)return null;
    if(!st.isFile()||st.nlink!==1||st.size>1024*1024)throw Error('unsafe hooks file');
    const buf=fs.readFileSync(file);
    if(!buf.equals(Buffer.from(buf.toString('utf8'))))throw Error('unexpected encoding');
    return buf.toString('utf8');
  }
  const before=read();
  const config=before===null?{}:parse(before);
  if(!record(config))throw Error('invalid config');
  if(!Object.hasOwn(config,'hooks'))config.hooks={};
  if(!record(config.hooks))throw Error('invalid hooks');
  const event='UserPromptSubmit';
  if(!Object.hasOwn(config.hooks,event))config.hooks[event]=[];
  const groups=config.hooks[event];
  if(!Array.isArray(groups)||groups.some(g=>!Array.isArray(g?.hooks)))throw Error('invalid submit groups');
  const existing=groups.flatMap(g=>g.hooks).filter(h=>/bot-prompt-hook\.cjs/i.test(h?.command));
  if(existing.length){
    if(existing.length===1&&existing[0].command===hook.command&&existing[0].type==='command')return {installed:true};
    return {conflict:true};
  }
  groups.push({hooks:[hook]});
  const next=JSON.stringify(config,null,2)+'\n';
  if(!isDeepStrictEqual(parse(next),config))throw Error('invalid result');
  return {installed:false,commit(){
    if(read()!==before)throw Error('changed');
    const id=randomUUID(),tmp=file+'.'+id+'.tmp';
    if(before!==null){
      const backup=file+'.eggist-'+id+'.bak';
      fs.copyFileSync(file,backup,fs.constants.COPYFILE_EXCL);
      if(fs.readFileSync(backup,'utf8')!==before)throw Error('backup failed');
    }
    fs.writeFileSync(tmp,next,{flag:'wx',mode:0o600});
    try{
      if(read()!==before||fs.readFileSync(tmp,'utf8')!==next)throw Error('changed');
      if(before===null)fs.copyFileSync(tmp,file,fs.constants.COPYFILE_EXCL);
      else fs.renameSync(tmp,file);
    }finally{if(fs.existsSync(tmp))fs.unlinkSync(tmp);}
    if(read()!==next)throw Error('verification failed');
  }};
}
async function setup({home,runtime,confirm,open}){
  let added=false;
  try{
    const plan=prepare(home,runtime);
    if(plan.conflict)return 'conflict';
    if(!plan.installed){
      if(!await confirm())return 'cancelled';
      plan.commit();
      added=true;
    }
  }catch{return 'configError';}
  try{await open();return added?'added':'opened';}
  catch{return 'openError';}
}
module.exports={setup};
