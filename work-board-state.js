(function(root,factory){const api=factory();if(typeof module==="object"&&module.exports)module.exports=api;else root.WorkBoardState=api;})(globalThis,()=>{
 const aliases={command_execution:"commandExecution",file_change:"fileChange",mcp_tool_call:"mcpToolCall",web_search:"webSearch",todo_list:"plan"};
 const animations=new Set(["reasoning","plan","webSearch","commandExecution","fileChange","mcpToolCall","collabAgentToolCall","imageGeneration","contextCompaction"]);
 const terminal=new Set(["completed","failed","interrupted"]);
 function reduceWork(previous,event){
  if(event.type==="viewed")return previous.status==="completed"&&previous.completedTurnId===event.turnId?{...previous,viewedTurnId:event.turnId}:previous;
  if(event.type==="deselected")return previous.status==="completed"&&previous.completedTurnId&&previous.viewedTurnId===previous.completedTurnId?{...previous,seenTurnId:previous.completedTurnId,animation:null}:previous;
  if(event.type==="seen")return previous.completedTurnId===event.turnId?{...previous,seenTurnId:event.turnId}:previous;
  if(event.runId&&previous.runId&&previous.runId!==event.runId)return previous;
  if(event.turnId&&previous.turnId&&event.turnId!==previous.turnId)return previous;
  if(terminal.has(previous.status)&&!event.type.startsWith("sync"))return previous;
  const s={...previous,items:{...previous.items},approvals:[...(previous.approvals||[])]};
  if(event.threadId)s.threadId=event.threadId;
  if(event.turnId)s.turnId=event.turnId;
  if(event.type==="turn.started")s.status="running";
  if(event.type==="turn.uncertain"){s.status="reconciling";s.error=event.message;}
  if(event.type==="notice")s.error=event.message;
  if(event.type==="item.updated"||event.type==="item.completed"){
   const item=event.item;if(item){
    s.items[item.id]={...s.items[item.id],...item,done:event.type==="item.completed"};
    if(item.type==="agent_message"||item.type==="agentMessage")s.result=Object.values(s.items).filter(i=>["agentMessage","agent_message"].includes(i.type)).map(i=>i.text||"").join("\n\n");
   }
  }
  if(event.type==="approval.required"||event.type==="approval.requested"){
   if(event.approval)s.approvals=s.approvals.filter(a=>a.id!==event.approval.id).concat(event.approval);s.status="approval";
  }
  if(event.type==="approval.resolved"){s.approvals=s.approvals.filter(a=>a.id!==event.id);s.status=s.approvals.length?"approval":"running";}
  if(event.type.startsWith("turn.")&&terminal.has(event.type.slice(5))){
   s.status=event.type.slice(5);s.approvals=[];
   if(s.status==="completed"){s.completedTurnId=s.turnId;s.completedAt=Date.now();}
   if(event.error)s.error=event.error.message;
  }
  const active=Object.values(s.items).filter(i=>!i.done&&animations.has(aliases[i.type]||i.type)).at(-1);
  s.animation=s.status==="completed"&&s.completedTurnId!==s.seenTurnId?"completed":s.approvals.length?"ASK":active?(aliases[active.type]||active.type):null;
  return s;
 }
 const labels={reasoning:"正在思考",plan:"正在规划",webSearch:"正在搜索",commandExecution:"正在执行",fileChange:"正在改动",mcpToolCall:"正在调用工具",collabAgentToolCall:"正在协作",imageGeneration:"正在生成图片",contextCompaction:"正在整理上下文",ASK:"等待你的回答",completed:"已完成"};
 function statusText(s){return ({idle:"待命中",starting:"正在连接",reconciling:"正在核对",failed:"执行失败",interrupted:"已停止",stopping:"正在停止"})[s?.status]||(s?.status==="completed"?(s.completedTurnId===s.seenTurnId?"待命中":"已完成"):labels[s?.animation]||"正在工作");}
 function animationFor(s){
  if(s.status==="completed")return s.completedTurnId&&s.completedTurnId!==s.seenTurnId?"completed":null;
  if(s.status==="approval"||s.approvals?.length)return "ASK";
  if(["starting","running","stopping"].includes(s.status)){
   const active=Object.values(s.items||{}).filter(i=>!i.done&&animations.has(aliases[i.type]||i.type)).at(-1);
   return active?(aliases[active.type]||active.type):animations.has(s.animation)?s.animation:"reasoning";
  }
  return null;
 }
 return {reduceWork,statusText,animationFor};
});
