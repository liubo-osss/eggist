'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {execFileSync}=require('node:child_process');
const {version,checksums,installer,source}=require('./vm-installer.cjs');
const root=path.resolve(__dirname,'..');
const cache=path.join(root,'dist','VBoxMedia-'+version);
const system=path.join(process.env.SystemRoot||'C:\\Windows','System32');

async function digest(file){
 const hash=crypto.createHash('sha256');
 for await(const data of fs.createReadStream(file))hash.update(data);
 return hash.digest('hex');
}
function download(url,fd){
 execFileSync(path.join(system,'curl.exe'),['-q','--fail','--show-error','--silent','--proto','=https',
  '--connect-timeout','30','--max-time','600',url],{windowsHide:true,stdio:['ignore',fd,'inherit']});
}
// Populate an ignored cache from fixed Oracle URLs. Never execute the downloaded installer.
async function ensureMedia(dir=cache,fetch=download){
 fs.mkdirSync(dir,{recursive:true});
 for(const [name,expected] of Object.entries(checksums)){
  const file=path.join(dir,name);
  if(fs.existsSync(file)){
   if(!fs.lstatSync(file).isFile()||await digest(file)!==expected)throw Error('缓存校验失败，未覆盖原文件 '+file);
   continue;
  }
  const temp=file+'.'+crypto.randomUUID()+'.part';
  const fd=fs.openSync(temp,'wx');
  try{
   console.log('Downloading '+name);
   try{await fetch('https://download.virtualbox.org/virtualbox/'+version+'/'+name,fd)}
   finally{fs.closeSync(fd)}
   if(await digest(temp)!==expected)throw Error('下载的文件校验失败 '+name);
   fs.copyFileSync(temp,file,fs.constants.COPYFILE_EXCL);
  }finally{fs.unlinkSync(temp)}
 }
}
function archive(dir,name,from,entry){
 const target=path.join(dir,name);
 const tar=path.join(system,'tar.exe');
 execFileSync(tar,['-acf',target,'-C',from,entry],{windowsHide:true});
 const entries=execFileSync(tar,['-tf',target],{encoding:'utf8',maxBuffer:8*1024*1024,windowsHide:true})
  .split(/\r?\n/).filter(Boolean).map(p=>p.replaceAll('\\','/'));
 const prefix=entry==='Eggist'?'Eggist/':'';
 const component=prefix+'components/VirtualBox/';
 const required=[installer,source,'NOTICE.txt','COPYING.txt'].map(p=>component+p);
 if(prefix)required.push(prefix+'Eggist.exe',prefix+'resources/app/desktop/vm-installer.cjs');
 const media=entries.filter(p=>p.startsWith(component)&&!p.endsWith('/'));
 if(required.some(p=>!entries.includes(p))||media.length!==4||
  entries.some(p=>!p.startsWith(entry+'/')||p.split('/').includes('..')||
   p.includes('/resources/virtualbox/')||p.endsWith('/desktop/release.cjs')||
   (!prefix&&!p.endsWith('/')&&!required.includes(p))))throw Error('发布文件清单不完整或包含意外内容 '+name);
 return target;
}
async function release(args){
 if(process.platform!=='win32'||process.arch!=='x64')throw Error('请使用 Windows x64 构建环境');
 const componentOnly=args[0]==='--component-only';
 const rest=componentOnly?args.slice(1):args;
 if(rest.length>1||rest[0]?.startsWith('-'))throw Error('请指定一个新的输出目录');
 const out=rest.length?path.resolve(rest[0]):path.join(root,'dist',(componentOnly?'Component-':'Release-')+Date.now());
 if(fs.existsSync(out))throw Error('请指定新的输出目录，已保留 '+out);
 await ensureMedia();
 fs.mkdirSync(path.dirname(out),{recursive:true});
 fs.mkdirSync(out);
 const work=fs.mkdtempSync(path.join(out,'.build-'));
 const app=path.join(work,'Eggist');
 if(componentOnly)require('./package-virtualbox.cjs')(app,'1');
 else execFileSync(process.execPath,[path.join(__dirname,'build.cjs')],{
  cwd:root,stdio:'inherit',windowsHide:true,env:{...process.env,EGGIST_BUILD_DIR:app,EGGIST_BUNDLE_VBOX:'1'}
 });
 const artifacts=[];
 if(!componentOnly)artifacts.push(archive(work,'Eggist-Windows-x64.zip',work,'Eggist'));
 artifacts.push(archive(work,'Eggist-VirtualBox-'+version+'.zip',app,'components'));
 const lines=[];
 for(const zip of artifacts)lines.push(await digest(zip)+'  '+path.basename(zip));
 for(const zip of artifacts)fs.renameSync(zip,path.join(out,path.basename(zip)));
 fs.writeFileSync(path.join(out,'SHA256SUMS.txt'),lines.join('\r\n')+'\r\n',{flag:'wx'});
 // Only the fresh, private staging directory under this new release is disposable.
 if(path.dirname(work)===out&&path.basename(work).startsWith('.build-'))fs.rmSync(work,{recursive:true,force:true});
 console.log('Release verified: '+out);
}
if(require.main===module)release(process.argv.slice(2)).catch(err=>{console.error(err.message);process.exitCode=1});
module.exports={ensureMedia,digest,release};
