'use strict';
const path=require('node:path');
const os=require('node:os');
const fs=require('node:fs');
function definition(runtime=process.execPath,script=path.join(__dirname,'bot-prompt-hook.cjs')){
  const quote=s=>"'"+s.replaceAll("'","''")+"'";
  const command=(process.platform==='win32'?'& ':'')+quote(runtime)+' '+quote(script);
  return {type:'command',command,timeout:5,additionalContextLimit:10000};
}
// Only inspect a known command. The web API cannot edit hooks or grant trust.
async function status(client){
  const source=path.resolve(process.env.CODEX_HOME||path.join(os.homedir(),'.codex'),'hooks.json');
  if(!fs.existsSync(source))return 'missing';
  try{
    await client.connect();
    const {data}=await client.request('hooks/list',{cwds:[path.dirname(__dirname)]},4000);
    const h=data[0].hooks.find(h=>h.eventName==='userPromptSubmit'&&h.command===definition().command&&h.source==='user');
    if(!h)return 'missing';
    if(h.trustStatus==='modified'||h.trustStatus==='untrusted')return 'review';
    return !h.enabled?'disabled':h.trustStatus==='trusted'?'trusted':'unknown';
  }catch{return 'unknown';}
}
module.exports={definition,status};
