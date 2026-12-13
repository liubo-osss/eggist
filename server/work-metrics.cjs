"use strict";
function summarizeWork(project,runs=[],nowMs=Date.now()){
 const threads=new Map(Object.entries(project.threads||{}).map(([id,t])=>[id,{...t,id}]));
 const local=new Map();
 for(const row of runs){
  if(!row.threadId)continue;
  if(!threads.has(row.threadId))threads.set(row.threadId,{id:row.threadId,turns:[]});
  for(const run of Object.values(row.workRuns||{}))local.set(row.threadId+":"+run.turnId,run);
 }
 let elapsed=0,known=0,missing=0,active=false,workCount=0;
 const recent=[];
 for(const thread of threads.values()){
  const turns=new Map((thread.turns||[]).map(t=>[t.id,t]));
  for(const [key,r] of local)if(key.startsWith(thread.id+":")&&!turns.has(r.turnId))turns.set(r.turnId,{id:r.turnId});
  let threadMs=0;
  for(const turn of turns.values()){
   const r=local.get(thread.id+":"+turn.id);let ms=null;
   if(r){ms=r.elapsedMs;if(r.status==="running"&&Number.isFinite(r.activeSince)){ms+=Math.max(0,Math.min(nowMs,r.confirmedAt??r.activeSince)-r.activeSince);active=true;}}
   else if(["completed","failed","interrupted"].includes(turn.status)){
    if(Number.isFinite(turn.durationMs)&&turn.durationMs>=0)ms=turn.durationMs;
    else if(Number.isFinite(turn.startedAt)&&Number.isFinite(turn.completedAt)&&turn.completedAt>=turn.startedAt)ms=(turn.completedAt-turn.startedAt)*1000;
   }
   if(Number.isFinite(ms)){elapsed+=ms;threadMs+=ms;known++;}else missing++;
  }
  if(turns.size)workCount++;
  recent.push({id:thread.id,title:thread.title||"未命名工作",archived:!!thread.archived,elapsedMs:turns.size?threadMs:0,updatedAt:thread.updatedAt||0,status:thread.status});
 }
 return {workCount,elapsedMs:missing&&!known?null:elapsed,coverage:missing?"partial":"complete",active,tokenTotal:null,recent:recent.sort((a,b)=>b.updatedAt-a.updatedAt).slice(0,20)};
}
module.exports={summarizeWork};
