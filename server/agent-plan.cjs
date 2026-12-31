'use strict';

// Plan edits never submit prompts, grant approvals, or override a Work's live state.
const validId = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
function check(ok,message){
  if(!ok)throw Object.assign(new Error(message),{httpStatus:400});
}
function validDay(s){
  return typeof s==='string' && /^20\d\d-\d\d-\d\d$/.test(s) &&
    Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0,10)===s;
}
function updatePlan(data,project,body){
  check(project||body.project==='personal','项目不存在，请刷新');
  const rows=body.tasks;
  check(Array.isArray(rows)&&rows.length<=300,'单个计划最多包含 300 项任务');
  const plans=data.plans||[],previous=plans.find(p=>p.project===body.project);
  const byId=new Map(),works=new Set();
  const tasks=rows.map(t=>{
    check(typeof t?.id==='string'&&validId.test(t.id)&&!byId.has(t.id),'任务标识重复或无效');
    check(typeof t.title==='string'&&t.title.trim()&&t.title.length<=140,'请填写任务名称');
    check(typeof t.note==='string'&&t.note.length<=2000,'任务说明不能超过 2000 字');
    check(t.bot==='human:me'||data.bots.some(b=>b.id===t.bot),'请选择有效的负责人');
    check(validDay(t.start)&&validDay(t.end)&&t.end>=t.start&&(!t.mark||t.start===t.end),'请检查计划日期');
    check(typeof t.mark==='boolean'&&[1,2,3,4].includes(t.state),'计划状态无效');
    check(Array.isArray(t.deps)&&t.deps.length<=rows.length&&new Set(t.deps).size===t.deps.length,'前置任务重复或无效');
    const work=t.work||'';
    if(work){
      check(!t.mark&&!works.has(work)&&(project?.works.some(w=>w.key===work)||
        previous?.tasks.some(v=>v.id===t.id&&v.work===work)),'对话重复或不属于当前项目');
      works.add(work);
    }
    const item={id:t.id,title:t.title.trim(),note:t.note,bot:t.bot,start:t.start,end:t.end,mark:t.mark,state:t.state,deps:t.deps,work};
    const prior=previous?.tasks.find(v=>v.id===t.id);
    if(prior?.receiver&&!work&&prior.bot===t.bot&&t.state!==2)item.receiver=prior.receiver;
    byId.set(t.id,item);
    return item;
  });
  // Strict finish-before-start ordering rules out cycles, including self-links.
  for(const t of tasks)for(const id of t.deps){
    const parent=byId.get(id);
    check(parent&&parent.end<t.start,'前置任务必须存在，并在接手任务开始前结束');
  }
  const times=tasks.flatMap(t=>[Date.parse(t.start),Date.parse(t.end)]);
  check(!times.length||Math.max(...times)-Math.min(...times)<=732*86400000,'项目计划跨度不能超过两年');
  data.plans=plans.filter(p=>p!==previous);
  if(tasks.length)data.plans.push({project:body.project,tasks});
}

// Only expose timing and structured agent events. Never infer delegation from
// prompt text or send tool arguments, conversation content or file paths.
function timestamp(value){
  if(typeof value!=='number'||!Number.isFinite(value))return null;
  const ms=value<1e11?value*1000:value;
  return ms>=Date.UTC(2000,0)&&ms<Date.UTC(2100,0)?ms:null;
}
function workLog(thread){
  const turns=thread.turns||[],spans=[],children=new Map();
  for(const turn of turns){
    const begin=timestamp(turn.startedAt),end=timestamp(turn.completedAt);
    if(begin||end)spans.push([begin||end,Math.max(begin||end,end||begin)]);
    for(const item of turn.items||[]){
      if(item.type!=='subAgentActivity'||typeof item.agentThreadId!=='string'||!item.agentThreadId)continue;
      const id=item.agentThreadId.slice(0,128);
      if(id===thread.id)continue;
      const name=typeof item.agentPath==='string'&&item.agentPath.startsWith('/root/')?
        item.agentPath.split('/').at(-1).slice(0,60):'';
      const child=children.get(id)||{id,name,events:0,spans:[]};
      if(name)child.name=name;
      const at=timestamp(item.startedAtMs)||timestamp(item.completedAtMs)||begin||end;
      if(at){
        child.start=Math.min(child.start??at,at);
        child.end=Math.max(child.end??at,timestamp(item.completedAtMs)||at,at);
        child.spans.push([at,Math.max(at,timestamp(item.completedAtMs)||at)]);
      }
      if(['started','interacted','completed','interrupted'].includes(item.kind))child.last=item.kind;
      child.events++;
      children.set(id,child);
    }
  }
  const fallback=timestamp(thread.updatedAt)||timestamp(thread.createdAt);
  if(!spans.length&&fallback)spans.push([fallback,fallback]);
  const status=turns.at(-1)?.status;
  return {spans,estimated:!turns.some(t=>timestamp(t.startedAt)||timestamp(t.completedAt)),
    status:['completed','failed','interrupted','inProgress'].includes(status)?status:'unknown',
    children:[...children.values()]};
}
module.exports={updatePlan,workLog};
