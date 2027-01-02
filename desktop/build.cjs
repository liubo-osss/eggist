'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {Data,Resource,NtExecutable,NtExecutableResource}=require('resedit');
const root=path.resolve(__dirname,'..');
const out=process.env.EGGIST_BUILD_DIR?path.resolve(process.env.EGGIST_BUILD_DIR):path.join(root,'dist','Eggist');
if(fs.existsSync(out))throw Error('dist/Eggist 已存在，请先保留或移走旧版本。');
fs.mkdirSync(out,{recursive:true});
fs.cpSync(path.join(root,'node_modules','electron','dist'),out,{
  recursive:true,filter:file=>path.basename(file)!=='default_app.asar'
});
// Branding the shortcut alone leaves Electron's icon in Explorer and the taskbar.
const binary=path.join(out,'electron.exe');
const exe=NtExecutable.from(fs.readFileSync(binary));
const resources=NtExecutableResource.from(exe);
const icons=Data.IconFile.from(fs.readFileSync(path.join(root,'desktop','eggist.ico'))).icons.map(item=>item.data);
const groups=Resource.IconGroupEntry.fromEntries(resources.entries);
if(!icons.length||!groups.length)throw Error('无法识别 Windows 应用图标资源');
for(const {id,lang} of groups)Resource.IconGroupEntry.replaceIconsForResource(resources.entries,id,lang,icons);
for(const version of Resource.VersionInfo.fromEntries(resources.entries)){
  for(const language of version.getAllLanguagesForStringValues()){
    version.setStringValues(language,{ProductName:'Eggist',FileDescription:'Eggist',InternalName:'Eggist',OriginalFilename:'Eggist.exe'});
  }
  version.outputToResourceEntries(resources.entries);
}
resources.outputResource(exe);
fs.writeFileSync(binary,Buffer.from(exe.generate()));
fs.renameSync(binary,path.join(out,'Eggist.exe'));
const target=path.join(out,'resources','app');
fs.mkdirSync(target,{recursive:true});
require('./release-files.cjs')(root,target);
fs.writeFileSync(path.join(target,'package.json'),JSON.stringify({name:'eggist-desktop',version:'1.0.0',main:'desktop/main.cjs'}));
fs.mkdirSync(path.join(out,'resources','runtime'),{recursive:true});
fs.copyFileSync(process.execPath,path.join(out,'resources','runtime','node.exe'));
fs.copyFileSync(path.join(root,'desktop','eggist.ico'),path.join(out,'eggist.ico'));
require('./package-virtualbox.cjs')(out);
console.log('Built '+path.join(out,'Eggist.exe'));
