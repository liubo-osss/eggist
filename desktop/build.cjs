'use strict';
const fs=require('node:fs');
const path=require('node:path');
const root=path.resolve(__dirname,'..');
const out=process.env.EGGIST_BUILD_DIR?path.resolve(process.env.EGGIST_BUILD_DIR):path.join(root,'dist','Eggist');
if(fs.existsSync(out))throw Error('dist/Eggist 已存在，请先保留或移走旧版本。');
fs.mkdirSync(out,{recursive:true});
fs.cpSync(path.join(root,'node_modules','electron','dist'),out,{recursive:true});
fs.renameSync(path.join(out,'electron.exe'),path.join(out,'Eggist.exe'));
const target=path.join(out,'resources','app');
fs.mkdirSync(target,{recursive:true});
for(const entry of fs.readdirSync(root,{withFileTypes:true})){
  if(entry.isFile()&&/\.(js|css|html)$/.test(entry.name)||['assets','server','desktop'].includes(entry.name)){
    fs.cpSync(path.join(root,entry.name),path.join(target,entry.name),{recursive:true,filter:file=>!/(^|[\\/])(?:\.env(?:\..*)?|node_modules|dist|\.git)$/.test(file)});
  }
}
fs.writeFileSync(path.join(target,'package.json'),JSON.stringify({name:'eggist-desktop',version:'1.0.0',main:'desktop/main.cjs'}));
fs.mkdirSync(path.join(out,'resources','runtime'),{recursive:true});
fs.copyFileSync(process.execPath,path.join(out,'resources','runtime','node.exe'));
fs.copyFileSync(path.join(root,'desktop','eggist.ico'),path.join(out,'eggist.ico'));
console.log('Built '+path.join(out,'Eggist.exe'));
