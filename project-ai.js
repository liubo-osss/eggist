/* Business AI sessions. */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.ProjectAI = api;
})(typeof window !== "undefined" ? window : globalThis, function () {
  "use strict";
  const statusLabels = {idle:"尚未开始",starting:"正在连接",running:"进行中",approval:"等待审批",stopping:"正在停止",reconciling:"正在核对",completed:"已完成",failed:"执行失败",interrupted:"已停止"};
  const esc = value => String(value ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  const uid = () => "business_" + (globalThis.crypto?.randomUUID?.() || Date.now().toString(36)+Math.random().toString(36).slice(2));
  const elapsed = (timing, now = Date.now()) => Math.max(0,Number(timing?.elapsedMs)||0) +
    (Number.isFinite(timing?.activeSince) ? Math.max(0,now-timing.activeSince) : 0);
  function suspendTiming(card) {
    const timing=card.aiTiming;
    if(timing)card.aiTiming={...timing,elapsedMs:elapsed(timing,Number.isFinite(timing.observedAt)?timing.observedAt:timing.activeSince ?? 0),activeSince:null,status:"reconciling"};
    card.aiStatus="reconciling";
  }
  function formatTime(timing, now) {
    const seconds=Math.floor(elapsed(timing,now)/1000);
    return seconds>=3600 ? Math.floor(seconds/3600)+"h "+Math.floor(seconds%3600/60)+"min" : seconds>=60 ? Math.floor(seconds/60)+"min "+seconds%60+"s" : seconds+"s";
  }
  function itemSummary(item) {
    if(!item)return "等待任务开始";
    const labels={reasoning:"思考",command_execution:"执行命令",file_change:"修改文件",mcp_tool_call:"调用工具",web_search:"搜索",agent_message:"回复"};
    const label=labels[item.type] || "处理中";
    if(!['agent_message','reasoning'].includes(item.type)||!item.text)return label;
    const text=String(item.text).replace(/\s+/g,' ').trim();
    if(/pwsh|powershell|cmd\.exe|[{};]|[A-Z]:\\/i.test(text))return label;
    const brief=Array.from(label+' · '+text);
    return brief.slice(0,12).join('')+(brief.length>12?'…':'');
  }
  function eventPart(item) {
    const kinds={image:'image',activity:'activity',plan:'plan',todo_list:'todo',agent_message:"message",reasoning:"reasoning",command_execution:"command",file_change:"file",mcp_tool_call:"mcp",web_search:"search"};
    return {...item,kind:kinds[item.type] || "message",output:item.aggregated_output || item.output || "",args:item.arguments};
  }
  async function readEvents(response, receive) {
    if(!response.ok || !response.body) {
      const data=await response.json().catch(()=>({}));throw Error(data.message || "任务请求失败（"+response.status+"）");
    }
    const reader=response.body.getReader(),decoder=new TextDecoder();let buffer="";
    const parse=block=>{
      const lines=block.split(/\r?\n/),type=lines.find(line=>line.startsWith("event:"))?.slice(6).trim();
      const raw=lines.filter(line=>line.startsWith("data:")).map(line=>line.slice(5).trimStart()).join("\n");
      if(!raw || raw==="[DONE]")return;
      const data=JSON.parse(raw);if(type==="error")throw Error(data.message || "任务请求失败");
      if(type!=="done")receive(data);
    };
    try {
      while(true) {
        const {value,done}=await reader.read();buffer+=decoder.decode(value,{stream:!done});
        let split;while((split=/\r?\n\r?\n/.exec(buffer))){parse(buffer.slice(0,split.index));buffer=buffer.slice(split.index+split[0].length);}
        if(done){if(buffer.trim())parse(buffer);break;}
      }
    }finally {await reader.cancel().catch(()=>{});reader.releaseLock();}
  }
  function create(options={}) {
    const base=typeof location!=="undefined"&&location.protocol==="file:"?"http://localhost:41783":"";
    const request=options.request || (async(route,opts={})=>{
      const response=await fetch(base+"/workspace/ai/"+route,{cache:"no-store",signal:AbortSignal.timeout(25000),...opts,
        headers:{"Content-Type":"application/json",...opts.headers},...(opts.body&&typeof opts.body!=="string"?{body:JSON.stringify(opts.body)}:{})});
      const data=await response.json().catch(()=>({}));if(!response.ok)throw Object.assign(Error(data.message || data.error?.message || "服务请求失败"),{httpStatus:response.status});return data;
    });
    const openStream=options.openStream || ((route,body,signal)=>fetch(base+"/workspace/ai/"+route,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body),signal}));
    const jobs=new Map(),contexts=new Map(),syncs=new Map();
    const live=(p,c)=>options.contains ? options.contains(p,c) : p.board?.cards.includes(c);
    const changed=(p,c)=>{if(live(p,c)){options.save?.();options.onChange?.(p,c);}};
    async function refreshTiming(card,p,binding,job) {
      const sequence=job.timingSequence=(job.timingSequence||0)+1;
      try {
        const timing=await request("timing?"+new URLSearchParams({projectId:binding.projectId,threadId:binding.threadId}));
        if(live(p,card)&&card.aiBinding===binding&&job.timingSequence===sequence&&!job.terminal){card.aiTiming={...timing,observedAt:Date.now()};changed(p,card);}
      }catch { /* The visible sync error and canonical reconciliation own connection recovery. */ }
    }
    async function context(p,kind="chat",force=false) {
      const key=p.id+":"+kind,old=contexts.get(key);
      if(old&&!force&&Date.now()-old.at<30000)return old.value;
      const value=await request("context?"+new URLSearchParams({eggistProjectId:p.id,name:p.name || "项目",kind}));
      contexts.set(key,{at:Date.now(),value});return value;
    }
    function mergeHistory(card,messages) {
      const old=card.messages || [],used=new Set();
      card.messages=(messages||[]).map(message=>{
        const role=message.role==="user"?"user":"ai";
        const text=message.text ?? (message.parts||[]).filter(part=>part.kind==="message").map(part=>part.text||"").join("\n\n");
        const previous=old.find(m=>!used.has(m)&&m.backendId===message.id) || old.find(m=>!used.has(m)&&m.role===role&&m.turnId&&m.turnId===message.turnId) ||
          old.find(m=>!used.has(m)&&m.role===role&&m.text===text);
        if(previous)used.add(previous);
        const visible=role==="user"&&globalThis.WorkReader?globalThis.WorkReader.clean(text):text;
        const merged={...previous,...message,id:previous?.id || message.id,backendId:message.id,role,text:role === "user" && previous ? previous.text : visible,projectAI:true,pending:false,model:previous?.model || message.model || ""};
        if(visible!==text&&Array.isArray(merged.content)){
          merged.content=merged.content.map(part=>part.kind==="message"&&typeof part.text==="string"?
            {...part,text:globalThis.WorkReader.clean(part.text)}:part);
        }
        if(previous?.summaryManual){merged.summary=previous.summary;merged.summaryManual=true;}
        if(previous?.attachments?.length&&!message.attachments?.some(a=>a.resourceId||a.dataUrl))merged.attachments=previous.attachments;
        return merged;
      });
      // Canonical history can replace a local user ID, including after a rejected turn.
      const usersByTurn=new Map(card.messages.filter(m=>m.role==="user"&&m.turnId).map(m=>[m.turnId,m]));
      for(const message of card.messages){
        const question=message.role==="ai"&&usersByTurn.get(message.turnId);
        if(question)message.replyTo=question.id;
      }
      card.meta ||= {};card.meta.rounds=card.messages.filter(m=>m.role==="user").length;
      card.desc=card.messages.findLast(m=>m.role==="ai")?.text?.slice(0,90) || card.desc;
    }
    async function sync(card,p) {
      const binding=card.aiBinding;if(!binding || !live(p,card))return;
      if(!binding.threadId && binding.runId) {
        try {
          const receipt=await request("run?"+new URLSearchParams({projectId:binding.projectId,runId:binding.runId}));
          if(!live(p,card)||card.aiBinding!==binding)return;
          if(!receipt.threadId){card.aiStatus=receipt.timing?.status || "starting";changed(p,card);return;}
          binding.threadId=receipt.threadId;
        }catch(error) {
          if(live(p,card)&&card.aiBinding===binding) {
            if(error.httpStatus===404){delete binding.runId;card.aiStatus="idle";card.aiSyncError="上次启动没有已提交的任务，可重新发送";}
            else {suspendTiming(card);card.aiSyncError=error.message;}
            changed(p,card);
          }
          return;
        }
      }
      if(!binding.threadId)return;
      const key=p.id+":"+card.id;if(syncs.has(key))return syncs.get(key);
      const query=new URLSearchParams({projectId:binding.projectId,threadId:binding.threadId});
      const pending=(async()=>{
        const [history,timing,approvals]=await Promise.all([request("thread?"+query),request("timing?"+query),request("approvals?"+query)]);
        if(!jobs.has(card)) {
          let cursor=history.nextCursor;const seen=new Set();
          while(cursor) {
            if(seen.has(cursor))throw Error("历史分页异常，原消息已保留");seen.add(cursor);
            const older=await request("thread?"+query+"&cursor="+encodeURIComponent(cursor));
            history.thread.messages=[...(older.thread?.messages||[]),...(history.thread?.messages||[])];cursor=older.nextCursor;
          }
        }
        if(!live(p,card)||card.aiBinding!==binding)return;
        card.aiTiming={...timing,observedAt:Date.now()};card.aiStatus=timing.status || (history.thread?.activeRun?"running":"idle");card.aiApprovals=approvals.data || [];
        if(!card.titleManual && history.thread?.title && history.thread.title!=="新聊天")card.title=history.thread.title;
        if(!jobs.has(card)) {
          mergeHistory(card,history.thread?.messages);
          const latest=history.thread?.messages?.findLast(message=>message.parts?.length)?.parts.at(-1);
          if(latest)card.aiItem={...latest,type:({message:"agent_message",reasoning:"reasoning",command:"command_execution",file:"file_change",mcp:"mcp_tool_call",search:"web_search",todo:"todo_list"})[latest.kind] || latest.kind};
        }
        const active=history.thread?.activeRun;
        if(active)binding.runId=active.runId;else if(!jobs.has(card))delete binding.runId;
        delete card.aiSyncError;changed(p,card);return history;
      })().catch(error=>{if(live(p,card)){card.aiSyncError=error.message;suspendTiming(card);changed(p,card);}throw error;}).finally(()=>syncs.delete(key));
      syncs.set(key,pending);return pending;
    }
    async function send(card,p,prompt,attachments=[],selection={}) {
      if(selection.provider!=="chatgpt")throw Error("此任务通道只支持 ChatGPT；Deepseek 仅用于 Chat");
      if(jobs.has(card)||card.aiBinding?.runId)throw Error("当前话题仍在执行，请等待或停止后继续");
      if(!live(p,card))return;
      const kind=selection.kind==="work"?"work":"chat";
      if(card.aiBinding&&card.aiBinding.kind!==kind)throw Error("请新建话题后切换 Chat / Work");
      const job={controller:new AbortController(),terminal:false};jobs.set(card,job);
      let ai;
      try {
        const data=await context(p,kind);
        const catalog=data.models?.data || [],model=catalog.find(m=>m.id===(selection.modelId || data.models?.defaultModel));
        if(!model)throw Error("所选模型当前不可用，请重新选择模型");
        const supported=(model.supportedReasoningEfforts||[]).map(v=>typeof v==="string"?v:v.reasoningEffort);
        const effort=selection.effort || (!selection.modelId&&supported.includes("medium")?"medium":model.defaultReasoningEffort) || undefined;
        if(effort&&supported.length&&!supported.includes(effort))throw Error("所选模型不支持这个推理强度");
        if(!live(p,card))return;
        const binding=card.aiBinding ||= {kind,provider:"chatgpt",eggistProjectId:p.id,projectId:data.project.id};
        if(binding.projectId!==data.project.id)throw Error("话题项目绑定不一致，请重新打开话题");
        const imageFiles=[...(selection.inheritedImages||[]),...attachments.filter(a=>a.type==='image')];
        if(imageFiles.length>20)throw Error('图片数量最多 20 张');
        if(imageFiles.length&&model.inputModalities&&!model.inputModalities.includes('image'))throw Error('当前模型不支持图片，请切换模型');
        const imageInputs=await Promise.all(imageFiles.map(a=>typeof ContentUI!=='undefined'?ContentUI.modelUrl(a):a.dataUrl));
        const savedAttachments=typeof ContentUI!=='undefined'?await ContentUI.persist(attachments,p.id+':'+card.id):attachments;
        const runId=uid(),user={id:uid(),role:"user",text:prompt,attachments:structuredClone(savedAttachments),projectAI:true};
        ai={id:uid(),role:"ai",text:"",parts:[],replyTo:user.id,pending:true,projectAI:true,titleAutoEligible:true,model:model.id};
        const input=[prompt,...attachments.filter(a=>a.type!=="image").map(a=>"附件「"+a.name+"」\n"+a.text)].filter(Boolean).join("\n\n");
        const seed=!binding.threadId&&card.boardContext?"白板参考材料：\n"+card.boardContext+"\n\n用户本轮请求：\n":"";
        const lookup=kind==="chat" && await globalThis.WorkReader?.context(prompt,card.messages||[],job.controller.signal);
        if(job.controller.signal.aborted||!live(p,card))return;
        if(lookup)ai.workLookup=lookup.info;
        const modelInput=(seed+input||"请查看图片")+(lookup?.evidence||"");
        if(lookup && modelInput.length>60000)throw Error("问题和 Work 引用过长，请缩短问题或只引用一条工作。");
        binding.runId=runId;card.model=model.id;card.aiEffort=effort;card.aiStatus="starting";card.messages ||= [];card.messages.push(user,ai);
        card.aiItem=null;changed(p,card);
        const response=await openStream("turn",{projectId:binding.projectId,runId,threadId:binding.threadId || undefined,prompt:modelInput,images:imageInputs,
          model:model.id,...(effort&&{effort}),sandbox:kind==="chat"?"read-only":selection.sandbox || data.health?.defaults?.sandbox || "read-only"},job.controller.signal);
        await readEvents(response,event=>{
          if(!live(p,card))return;
          if(event.threadId)binding.threadId=event.threadId;
          if(event.type==="run.context"){binding.model=event.model || model.id;selection.onAccepted?.();}
          if(event.type==="turn.started"){binding.turnId=event.turnId;user.turnId=ai.turnId=event.turnId;card.aiStatus="running";refreshTiming(card,p,binding,job);}
          if(event.type==="turn.uncertain"){card.aiStatus="reconciling";card.aiSyncError=event.message;}
          if(event.type==="notice"&&event.message)card.aiSyncError=event.message;
          if(event.type==="item.updated"||event.type==="item.completed") {
            const item=event.item;if(item){card.aiItem=item;const part=eventPart(item),index=ai.parts.findIndex(p=>p.id===part.id);
              if(index<0)ai.parts.push(part);else ai.parts[index]=part;
              ai.text=ai.parts.filter(p=>p.kind==="message").map(p=>p.text||"").join("\n\n");
              ai.reasoning=ai.parts.filter(p=>p.kind==="reasoning").map(p=>p.text||"").join("\n");}
          }
          if(event.type==="approval.required" || event.type==="approval.requested") {
            card.aiStatus="approval";
            if(event.approval){card.aiApprovals ||= [];card.aiApprovals=card.aiApprovals.filter(item=>item.id!==event.approval.id).concat(event.approval);}
            refreshTiming(card,p,binding,job);
          }
          if(event.type==="approval.resolved") {
            card.aiApprovals=(card.aiApprovals||[]).filter(item=>item.id!==event.id);
            card.aiStatus=card.aiApprovals.length?"approval":"running";refreshTiming(card,p,binding,job);
          }
          const terminal={"turn.completed":"completed","turn.failed":"failed","turn.interrupted":"interrupted"}[event.type];
          if(terminal){job.terminal=true;card.aiStatus=terminal;card.aiApprovals=[];ai.pending=false;delete binding.runId;if(event.error)ai.error=event.error.message||String(event.error);}
          changed(p,card);
        });
        if(!job.terminal){suspendTiming(card);card.aiSyncError="连接已结束，正在核对真实任务状态";}
      }catch(error) {
        if(ai&&live(p,card)) {
          ai.pending=false;ai.error=error.message;suspendTiming(card);card.aiStatus=card.aiBinding?.threadId?"reconciling":"failed";
          if(!card.aiBinding?.threadId)delete card.aiBinding?.runId;
          changed(p,card);
        }
        throw error;
      }finally {
        if(jobs.get(card)===job)jobs.delete(card);
        if(live(p,card)&&card.aiBinding?.threadId)await sync(card,p).catch(()=>{});
        else if(ai)changed(p,card);
      }
    }
    async function stop(card,p) {
      const binding=card.aiBinding;if(!binding?.runId)throw Error("没有可停止的运行任务");
      await request("cancel",{method:"POST",body:{projectId:binding.projectId,threadId:binding.threadId,runId:binding.runId}});
      if(live(p,card)){card.aiStatus="stopping";changed(p,card);}
    }
    async function approve(card,p,id,response) {
      const b=card.aiBinding;await request("approval",{method:"POST",body:{projectId:b.projectId,threadId:b.threadId,id,...(typeof response==="object"?{answers:response.answers}:{decision:response})}});await sync(card,p);
    }
    async function rename(card,p,title) {
      if(!title.trim())return;
      card.title=title.trim();card.titleManual=true;changed(p,card);
      const b=card.aiBinding;if(b?.threadId)await request("rename",{method:"POST",body:{projectId:b.projectId,threadId:b.threadId,title:title.trim()}});
      if(live(p,card))changed(p,card);
    }
    return {context,send,sync,stop,approve,rename,isBusy:card=>jobs.has(card)||!!card?.aiBinding?.runId,
      clear(){for(const job of jobs.values())job.controller.abort();jobs.clear();contexts.clear();}};
  }
  function workCardHTML(card,selected,icon) {
    const status=card.aiStatus || "idle",active=status==="running",time=formatTime(card.aiTiming);
    return '<div class="card type-work pa-work-card'+(selected?' selected':'')+'" data-card-id="'+esc(card.id)+'" data-work-status="'+esc(status)+'" style="left:'+Number(card.x||0)+'px;top:'+Number(card.y||0)+'px;width:'+Number(card.w||284)+'px">'+
      '<div class="pa-work-head"><span class="pa-state-dot"></span><span>'+esc(statusLabels[status]||status)+'</span><button class="card-menu-btn" data-action="card-menu" data-id="'+esc(card.id)+'" aria-label="Work 操作">'+icon('i-more')+'</button></div>'+
      '<div class="pa-orbit'+(active?' is-running':'')+'" aria-hidden="true">'+Array.from({length:12},(_,i)=>'<i style="--orbit:'+i+'"></i>').join('')+'</div>'+
      '<div class="pa-work-meta"><span>'+icon('i-bolt')+'ChatGPT · Work</span><time data-topic-time="'+esc(card.id)+'" title="当前话题累计运行时间">'+time+'</time></div>'+
      '<h3 class="pa-work-title">'+esc(card.title||'新的 Work')+'</h3><div class="pa-work-item"><span class="pa-item-indicator"></span><span>'+esc(card.aiItem?itemSummary(card.aiItem):statusLabels[status]||'等待任务开始')+'</span></div>'+
      '<span class="port left" data-port="left" data-id="'+esc(card.id)+'"></span><span class="port right" data-port="right" data-id="'+esc(card.id)+'"></span></div>';
  }
  function partsHTML(parts,markdown) {
    if(typeof ContentUI!=='undefined'&&ContentUI.parts)return ContentUI.parts(parts,markdown);
    return (parts||[]).map(part=>{
      if(typeof ContentUI!=='undefined')return ContentUI.part(part,markdown);
      if(['todo','todo_list','plan'].includes(part.kind))return '<section>'+esc(part.text||'')+(part.items||[]).map(i=>'<div>'+esc(i.text||i.step||'')+'</div>').join('')+'</section>';
      if(part.kind==="message")return '<div class="pa-prose">'+markdown(part.text||"")+'</div>';
      if(part.kind==="reasoning")return part.text?'<details class="pa-process" data-part-id="'+esc(part.id)+'"><summary>思考摘要</summary><div>'+markdown(part.text)+'</div></details>':"";
      const label={command:"执行命令",file:"文件变更",mcp:"工具调用",search:"搜索"}[part.kind] || "工作过程";
      const title=part.command || part.query || part.tool || label;
      if (part.kind === 'search') return '<details class="pa-search" data-part-id="'+esc(part.id)+'"><summary>搜索网页</summary><div>'+esc(title)+'</div></details>';
      const detail=part.output || (part.changes?JSON.stringify(part.changes,null,2):part.result?JSON.stringify(part.result,null,2):"");
      return '<details class="pa-process" data-part-id="'+esc(part.id)+'"><summary>'+esc(label)+'</summary><pre>'+esc(title)+'</pre>'+(detail?'<pre>'+esc(detail)+'</pre>':"")+'</details>';
    }).join("");
  }
  function controlsHTML(card,icon) {
    const busy=!!card.aiBinding?.runId;
    const attrs=' data-project-ai-card="'+esc(card.id)+'"';
    return '<div class="pa-topic-status"><span class="pa-state-dot"></span><span>'+esc(statusLabels[card.aiStatus]||'ChatGPT')+'</span>'+
      (card.type==="work"?'<time data-topic-time="'+esc(card.id)+'">'+formatTime(card.aiTiming)+'</time>':"")+
      '<span class="spacer"></span><button class="btn sm" data-project-ai-action="rename"'+attrs+' aria-label="重命名话题">'+icon('i-edit')+'</button><button class="btn sm" data-project-ai-action="sync"'+attrs+' aria-label="刷新工作状态">'+icon('i-refresh')+'</button>'+
      (busy?'<button class="btn sm" data-project-ai-action="stop"'+attrs+'>停止</button>':"")+'</div>'+
      (card.aiApprovals||[]).map(approval=>'<div class="pa-approval" data-approval-id="'+esc(approval.id)+'"><b>'+esc(approval.title || '需要你的审批')+'</b>'+
        (approval.command||approval.cwd||approval.changes||approval.permissions?'<details><summary>查看请求详情</summary>':'')+
        (approval.command?'<pre>'+esc(approval.command)+'</pre>':'')+(approval.cwd?'<p>工作目录：'+esc(approval.cwd)+'</p>':'')+
        (approval.changes?'<pre>'+esc(JSON.stringify(approval.changes,null,2))+'</pre>':'')+
        (approval.permissions?'<pre>'+esc(JSON.stringify(approval.permissions,null,2))+'</pre>':'')+
        (approval.command||approval.cwd||approval.changes||approval.permissions?'</details>':'')+
        (approval.kind==='input'?(approval.questions||[]).map((q,index)=>'<label class="pa-question"><span>'+esc(q.question||q.header||q.id)+'</span><input data-ai-question="'+esc(q.id)+'" '+(q.isSecret?'type="password"':'type="text"')+' list="pa-question-'+esc(approval.id)+'-'+index+'" autocomplete="off" required><datalist id="pa-question-'+esc(approval.id)+'-'+index+'">'+(q.options||[]).map(option=>'<option value="'+esc(option.label)+'">'+esc(option.description||'')+'</option>').join('')+'</datalist></label>').join('')+
          '<button class="btn sm" data-project-ai-action="answer"'+attrs+' data-approval-id="'+esc(approval.id)+'">提交回答</button>':
          ['accept','decline'].map(decision=>'<button class="btn sm" data-project-ai-action="approve"'+attrs+' data-approval-id="'+esc(approval.id)+'" data-decision="'+decision+'">'+(decision==='accept'?'允许本次':'拒绝')+'</button>').join(''))+'</div>').join('')+
      (card.aiSyncError?'<div class="pa-sync-error" role="status">'+esc(card.aiSyncError)+'</div>':"");
  }
  return {create,elapsed,formatTime,itemSummary,readEvents,workCardHTML,partsHTML,controlsHTML,suspendTiming};
});
