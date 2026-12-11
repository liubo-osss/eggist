"use strict";

function readable(value) {
  if(typeof value==="string")return value;
  if(Array.isArray(value))return value.map(entry=>typeof entry==="string" ? entry : entry.text || "").filter(Boolean).join("\n");
  return "";
}

function itemPart(item) {
  const base={id:item.id,done:item.status!=="inProgress"};
  switch(item.type) {
    case "agentMessage": return {...base,kind:"message",text:item.text || "",official:true};
    case "reasoning": return {...base,kind:"reasoning",text:readable(item.summary)};
    case "commandExecution": return {...base,kind:"command",command:item.command,status:item.status==="inProgress"?"in_progress":item.status,
      output:item.aggregatedOutput || "",exitCode:Number.isInteger(item.exitCode)?item.exitCode:null};
    case "fileChange": return {...base,kind:"file",changes:item.changes || [],status:item.status};
    case "plan": return {...base,kind:"message",text:item.text || "",official:true};
    case "mcpToolCall": return {...base,kind:"mcp",server:item.server,tool:item.tool,args:item.arguments,result:item.result || item.error,status:item.status};
    case "webSearch": return {...base,kind:"search",query:item.query || item.action?.query || "",status:item.status};
    default:return null;
  }
}

function messagesFor(turns) {
  const messages=[];
  for(const turn of turns) {
    let parts=[],batch=0;
    const flush=(phase="",error)=>{
      if(parts.length || phase || error)messages.push({id:turn.id+":"+batch++,turnId:turn.id,role:"assistant",parts,phase,...(error&&{error})});
      parts=[];
    };
    for(const item of turn.items || []) {
      if(item.type==="userMessage") {
        flush();
        const text=(item.content || []).map(block=>block.type==="text"?readable(block.text):["image","localImage"].includes(block.type)?"[图片]":"").filter(Boolean).join("\n");
        const attachments = (item.content || []).filter(block => block.type === "image" && /^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(block.url || "")).map((block, index) => ({type:"image",name:"图片 " + (index + 1),dataUrl:block.url,size:Math.ceil(block.url.length * 0.75)}));
        if(text || attachments.length)messages.push({id:item.id,turnId:turn.id,role:"user",text, ...(attachments.length && {attachments})});
      } else {
        const part=itemPart(item);if(part)parts.push(part);
      }
    }
    const phase={failed:"执行失败",interrupted:"已停止",inProgress:"正在生成"}[turn.status] || "";
    flush(phase,turn.status==="failed" ? turn.error?.message : undefined);
  }
  return messages;
}

function eventItem(item) {
  const part=itemPart(item);
  if(!part)return null;
  if(part.kind==="message")return {id:part.id,type:"agent_message",text:part.text};
  if(part.kind==="command")return {id:part.id,type:"command_execution",command:part.command,status:part.status,aggregated_output:part.output,exit_code:part.exitCode};
  if(part.kind==="file")return {id:part.id,type:"file_change",changes:part.changes,status:part.status};
  if(part.kind==="reasoning")return {id:part.id,type:"reasoning",text:part.text};
  if(part.kind==="mcp")return {id:part.id,type:"mcp_tool_call",server:part.server,tool:part.tool,arguments:part.args,result:part.result,status:part.status};
  return {id:part.id,type:"web_search",query:part.query,status:part.status};
}

function threadSummary(thread) {
  return {id:thread.id,title:thread.name || thread.preview?.slice(0,100) || "新聊天",cwd:thread.cwd,
    updatedAt:thread.updatedAt || thread.createdAt || 0,status:thread.status,model:thread.model || ""};
}

module.exports={messagesFor,eventItem,threadSummary,readable};
