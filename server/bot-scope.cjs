'use strict';
const {createHash}=require('node:crypto');
const hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const scopeFor=(manager,account)=>hash([manager.hostIdentity(),account]);
const check=(ok,message,status=409)=>{if(!ok)throw Object.assign(Error(message),{httpStatus:status});};
const maxWorks=20;
function validate(data){
  const str=s=>typeof s==='string'&&s.length>0;
  check(data?.version===1&&Array.isArray(data.groups)&&data.groups.every(g=>
    g&&[g.scope,g.bot,g.revision].every(str)&&typeof g.paused==='boolean'&&typeof g.auto==='boolean'&&
    Array.isArray(g.works)&&g.works.length<=maxWorks&&g.works.every(w=>w&&[w.key,w.project,w.generation,w.threadId,w.title].every(str)&&
      Array.isArray(w.files)&&w.files.every(f=>str(f?.path)&&Number.isFinite(f.at)&&Array.isArray(f.ranges)&&f.ranges.every(r=>Array.isArray(r)&&r.length===2&&r.every(Number.isFinite))))&&
    Array.isArray(g.alerts)&&g.alerts.every(a=>a&&str(a.id)&&str(a.message)&&Array.isArray(a.keys)&&a.keys.every(str))
  ),'Bot 监控记录无效',400);
  return data;
}
module.exports={scopeFor,validate};
