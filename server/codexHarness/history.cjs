"use strict";
const VERSION=2;
function readable(v){return typeof v==='string'?v:Array.isArray(v)?v.map(x=>typeof x==='string'?x:x.text||'').filter(Boolean).join('\n'):'';}
function image(ref,options={}){return options.media?options.media(ref):{type:'image',...ref,name:ref.name||'图片',missing:!ref.url&&!ref.dataUrl&&!ref.data};}
function contents(blocks,options){return (Array.isArray(blocks)?blocks:[]).map(b=>{
 if((b.type==='text'||b.type==='inputText'))return {kind:'message',text:readable(b.text)};
 if(b.type==='image'||b.type==='localImage'||b.type==='inputImage')return {kind:'image',image:image(b.resource||{url:b.url||b.imageUrl,path:b.path,fileId:b.fileId,data:b.data?('data:'+(b.mimeType||'image/png')+';base64,'+b.data):undefined,name:b.name},options)};
 if(b.type==='resource_link')return {kind:'resource',name:b.name||b.title,url:b.uri,mime:b.mimeType};
 return {kind:'resource',name:b.name||({audio:'音频附件',localAudio:'音频附件'})[b.type]||b.type||'附件',text:b.text||''};
 });}
function itemPart(item,options){
 const base={id:item.id,done:item.status!=='inProgress',status:item.status};
 switch(item.type){
 case 'agentMessage':return {...base,kind:'message',text:item.text||'',official:true,...(item.phase==='commentary'&&{phase:item.phase})};
 case 'reasoning':return {...base,kind:'reasoning',text:readable(item.summary)};
 case 'plan':return {...base,kind:'plan',text:item.text||'',items:item.items||[]};
 case 'commandExecution':return {...base,kind:'command',command:item.command,output:item.aggregatedOutput||'',exitCode:Number.isInteger(item.exitCode)?item.exitCode:null};
 case 'fileChange':return {...base,kind:'file',changes:item.changes||[]};
 case 'webSearch':return {...base,kind:'search',query:item.query||item.action?.query||'',action:item.action,results:item.results||[]};
 case 'imageView':return {...base,kind:'image',viewed:true,image:image(item.resource||{path:item.path,name:'已查看的图片'},options)};
 case 'imageGeneration':return {...base,kind:'image',image:image(item.resource||{data:item.result,path:item.savedPath,name:'生成图片'},options),failure:item.failure};
 case 'mcpToolCall':case 'dynamicToolCall':return {...base,kind:'mcp',server:item.server,tool:item.tool,result:item.result?.content?undefined:item.result||item.error,content:contents(item.result?.content||item.contentItems,options),error:item.error};
 case 'functionCallOutput':return {...base,kind:'tool',tool:item.name,text:readable(item.output)};
 case 'hookPrompt':return null;
 case 'collabAgentToolCall':case 'subAgentActivity':return {...base,kind:'activity',label:'协作任务',text:item.kind||item.tool||'',agentsStates:item.agentsStates,agentPath:item.agentPath};
 case 'sleep':return {...base,kind:'activity',label:'等待',text:Math.round((item.durationMs||0)/1000)+' 秒'};
 case 'contextCompaction':return {...base,kind:'activity',label:'整理上下文'};
 case 'enteredReviewMode':case 'exitedReviewMode':return {...base,kind:'activity',label:'审查状态',text:item.review};
 default:return {...base,kind:'activity',label:'其他过程',text:String(item.type||'未知事件')};
 }
}
function messagesFor(turns,options={}){
 const messages=[];
 for(const turn of turns){let parts=[],batch=0;const flush=(phase='',error)=>{if(parts.length||phase||error)messages.push({id:turn.id+':'+batch++,turnId:turn.id,role:'assistant',parts,phase,...(error&&{error})});parts=[];};
  for(const item of turn.items||[]){if(item.type==='userMessage'){
   flush();const blocks=contents(item.content,options),text=blocks.map(b=>b.kind==='message'?b.text:b.kind==='image'?'[图片]':b.name?'['+b.name+']':'').filter(Boolean).join('\n');
   const attachments=blocks.filter(b=>b.kind==='image').map(b=>b.image).map(i=>i.url?.startsWith('data:')?{...i,dataUrl:i.url,url:undefined}:i);
   if(text||attachments.length)messages.push({id:item.id,clientId:item.clientId,turnId:turn.id,role:'user',text,...(attachments.length&&{attachments}),content:blocks});
  }else{const part=itemPart(item,options);if(part)parts.push(part);}}
  flush({failed:'执行失败',interrupted:'已停止',inProgress:'正在生成'}[turn.status]||'',turn.status==='failed'?turn.error?.message:undefined);
 }
 return messages;
}
function eventItem(item,options){const p=itemPart(item,options);if(!p)return null;return {...p,type:({message:'agent_message',reasoning:'reasoning',command:'command_execution',file:'file_change',mcp:'mcp_tool_call',search:'web_search',plan:'todo_list'})[p.kind]||p.kind,...(p.kind==='command'&&{aggregated_output:p.output,exit_code:p.exitCode})};}
function threadSummary(thread){return {id:thread.id,title:thread.name||thread.preview?.slice(0,100)||'新聊天',cwd:thread.cwd,updatedAt:thread.updatedAt||thread.createdAt||0,status:thread.status,model:thread.model||''};}
function compactTurns(turns,options){
 const copy=structuredClone(turns);
 for(const t of copy)for(const i of t.items||[]){
  if(i.type==='imageGeneration'||i.type==='imageView'){const p=itemPart(i,options);if(p.image?.resourceId){i.resource=p.image;delete i.result;}}
  for(const b of [...(i.type==='userMessage'?i.content||[]:[]),...(i.result?.content||[]),...(i.contentItems||[])])if(['image','localImage','inputImage'].includes(b.type)){
   const c=contents([b],options)[0];if(c.image?.resourceId){b.resource=c.image;delete b.data;delete b.url;delete b.imageUrl;}
  }
 }
 return copy;
}
module.exports={compactTurns,VERSION,readable,itemPart,messagesFor,eventItem,threadSummary};
