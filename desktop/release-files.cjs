'use strict';
const fs=require('node:fs'),path=require('node:path');
// Package the same entry points as the UI. The voice worklet is loaded on demand.
module.exports=function copyReleaseFiles(root,target){
  const html=fs.readFileSync(path.join(root,'index.html'),'utf8');
  const files=new Set(['index.html','bot-voice-worklet.js']);
  for(const [,name] of html.matchAll(/(?:src|href)=["']\.\/([\w.-]+\.(?:js|css))(?=[?"'])/g))files.add(name);
  for(const file of files)fs.copyFileSync(path.join(root,file),path.join(target,file));
  const retired=new Set(['assets/emoji','assets/agent-ball.js','server/project-ai.cjs',
    'server/work-board.cjs','server/localStore.cjs','server/title-service.cjs',
    'server/work-metrics.cjs','server/codexHarness/chat-project-store.cjs','server/folder-picker.cs',
    'desktop/README.md','desktop/build.cjs','desktop/package-virtualbox.cjs','desktop/release.cjs','desktop/release-files.cjs']);
  for(const dir of ['assets','server','desktop']){
    fs.cpSync(path.join(root,dir),path.join(target,dir),{recursive:true,filter:file=>
      !/^(?:\.env(?:\..*)?|node_modules|dist|\.git)$/.test(path.basename(file))&&
      !retired.has(path.relative(root,file).split(path.sep).join('/'))});
  }
};
