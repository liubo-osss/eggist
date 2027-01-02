'use strict';
const fs=require('node:fs'),path=require('node:path');
const {version,checksums,source,componentDir}=require('./vm-installer.cjs');
const input=path.resolve(__dirname,'..','dist','VBoxMedia-'+version);

// The output can accompany any matching Eggist build. It contains only Oracle
// media and notices, never executable Eggist code or application settings.
function packageVirtualBox(out,setting=process.env.EGGIST_BUNDLE_VBOX){
  if(setting==='0'||(setting===undefined&&!fs.existsSync(input)))return;
  const media=componentDir(out);
  if(fs.existsSync(media))throw Error('组件目录已存在，请使用新的输出目录');
  fs.mkdirSync(path.dirname(media),{recursive:true});
  const temp=fs.mkdtempSync(path.join(path.dirname(media),'.virtualbox-'));
  for(const [name,expected] of Object.entries(checksums)){
    const file=path.join(input,name);
    if(!fs.lstatSync(file).isFile())throw Error('需要 Oracle 原版文件 '+name);
    const bytes=fs.readFileSync(file);
    if(require('node:crypto').createHash('sha256').update(bytes).digest('hex')!==expected)throw Error('校验失败 '+name);
    fs.writeFileSync(path.join(temp,name),bytes,{flag:'wx'});
  }
  const license=require('node:child_process').execFileSync('tar.exe',['-xOjf',path.join(temp,source),'VirtualBox-'+version+'/COPYING'],{windowsHide:true});
  if(!license.includes('GNU GENERAL PUBLIC LICENSE'))throw Error('缺少 VirtualBox 许可文件');
  fs.writeFileSync(path.join(temp,'COPYING.txt'),license);
  fs.writeFileSync(path.join(temp,'NOTICE.txt'),[
    'Oracle VirtualBox '+version+' base package (unmodified). Copyright Oracle and/or its affiliates and other contributors.',
    'This independent package is provided under GPLv3 and component-specific terms. See COPYING.txt and the notices in the source archive.',
    'Corresponding source is included in this directory as '+source+'. No Extension Pack is included.',
    'Original downloads and SHA256SUMS: https://download.virtualbox.org/virtualbox/'+version+'/',
    '本目录随附未修改的 Oracle VirtualBox 基础安装包、同版本源码及许可声明。请参阅 COPYING.txt 和源码中的组件许可。'
  ].join('\r\n'));
  fs.renameSync(temp,media);
  console.log('VirtualBox '+version+' → '+media);
}
if(require.main===module){
  const target=process.argv[2]||path.join(__dirname,'..','dist','VirtualBox-'+version);
  packageVirtualBox(path.resolve(target),'1');
}
module.exports=packageVirtualBox;
