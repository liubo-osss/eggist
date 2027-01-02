'use strict';
const fs=require('node:fs'),path=require('node:path');
const {randomUUID}=require('node:crypto');
const bundled=path.resolve(__dirname,'..');
const {localFrontend}=require('../package.json');

function dependencies(html){
  const refs=new Set(['bot-voice-worklet.js']);
  for(const [,name] of html.matchAll(/(?:src|href)=["']\.\/([^"'?#]+\.(?:js|css))(?=[?#"'])/gi)){
    if(!name.split('/').every(p=>/^[\w.-]+$/.test(p)&&p!=='.'&&p!=='..'))throw Error('界面引用路径无效');
    refs.add(name);
  }
  return refs;
}
function read(root,name){
  const file=path.join(root,name);
  if(!fs.lstatSync(file).isFile()||!fs.realpathSync(file).startsWith(fs.realpathSync(root)+path.sep))
    throw Error('无法刷新界面文件 '+name);
  const data=fs.readFileSync(file);
  if(!data.length)throw Error('界面文件尚未写完，请稍后再试。');
  return data;
}

// Only the explicitly linked developer installation may pull local UI edits.
// New routes and new dependencies require a matching packaged service.
module.exports=function syncFrontend(){
  if(typeof localFrontend!=='string'||!path.isAbsolute(localFrontend)||
     path.join(localFrontend,'dist','Eggist-Setup','resources','app')!==bundled||
     !fs.existsSync(localFrontend))return;
  const entry=read(localFrontend,'index.html'),old=read(bundled,'index.html');
  const names=dependencies(entry.toString()),installed=dependencies(old.toString());
  if(names.size!==installed.size||[...names].some(name=>!installed.has(name)))return false;
  // Serving new UI against a previous proxy or preload can break IPC even
  // when the static dependency list is unchanged.
  for(const file of ['server/proxy.js','desktop/preload.cjs']){
    if(!read(localFrontend,file).equals(read(bundled,file)))return false;
  }
  const changes=[];
  for(const name of [...names,'index.html']){
    const src=name==='index.html'?entry:read(localFrontend,name);
    const prev=name==='index.html'?old:read(bundled,name);
    if(src.equals(prev))continue;
    // Static vendor assets are shipped together with the service.
    if(name.includes('/'))return false;
    if(name.endsWith('.js'))new (require('node:vm').Script)(src.toString(),{filename:name});
    const file=path.join(bundled,name);
    changes.push({file,src,prev,tmp:file+'.'+randomUUID()+'.tmp'});
  }
  const written=[];
  try{
    for(const c of changes)fs.writeFileSync(c.tmp,c.src,{flag:'wx'});
    for(const c of changes){
      if(!fs.readFileSync(c.file).equals(c.prev))throw Error('安装版文件已变化，请重新刷新。');
      fs.renameSync(c.tmp,c.file);
      written.push(c);
    }
  }catch(e){
    for(const c of written.reverse()){
      if(!fs.readFileSync(c.file).equals(c.src))continue;
      fs.writeFileSync(c.tmp,c.prev,{flag:'wx'});
      fs.renameSync(c.tmp,c.file);
    }
    throw e;
  }finally{
    for(const c of changes)if(fs.existsSync(c.tmp))fs.unlinkSync(c.tmp);
  }
  return true;
};
module.exports.dependencies=dependencies;