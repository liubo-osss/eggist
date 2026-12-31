"use strict";

const {randomUUID}=require("node:crypto");
const {AppServerClient}=require("./app-server-client.cjs");
const {ProjectStore,normalized}=require("./project-store.cjs");
const {messagesFor,eventItem,threadSummary}=require("./history.cjs");

function localRequest(req) {
  const host=req.headers.host || "";
  if(!["127.0.0.1","::1","::ffff:127.0.0.1"].includes(req.socket.remoteAddress) ||
    !/^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/i.test(host))return false;
  if(req.headers.origin!==undefined)return req.headers.origin==="http://"+host;
  return !["cross-site","same-site"].includes(req.headers["sec-fetch-site"]);
}
const bad=(message,status=400)=>Object.assign(Error(message),{httpStatus:status});
const validId=value=>typeof value==="string" && /^[A-Za-z0-9_-]{6,128}$/.test(value);
const permissions=new Set(["read-only","workspace-write"]);

function createCodexRoutes({sendJson,readBody,client=new AppServerClient(),projects=new ProjectStore(),prefix="/codex/",business,excludeThread}) {
  const mediaStore=new (require("../content-media.cjs").MediaStore)(business?require("node:path").dirname(projects.dir):projects.dir);
  const capture=thread=>require("../rollouts.cjs").capture(require("node:path").dirname(mediaStore.dir),thread);
  const mediaOptions=(threadId,cwd)=>({media:ref=>mediaStore.resolve(ref,{owner:prefix+threadId,roots:cwd?[cwd]:[],trusted:true})});
  const runs=new Map(),byThread=new Map(),receipts=new Set(),approvals=new Map();
  let modelsRequest,modelsCache,requirementsCache,accountCache;
  const configs=new Map(),timingChecks=new Map(),lastTimingChecks=new Map();

  async function config(cwd) {
    const key=normalized(cwd),cached=configs.get(key);
    if(cached && Date.now()-cached.at<5000)return cached.value;
    const result=await client.call("config/read",{includeLayers:false,...(cwd&&{cwd})});
    const value=result?.config || {};
    if(configs.size>=100)configs.clear();
    configs.set(key,{value,at:Date.now()});
    return value;
  }
  async function requirements() {
    if(requirementsCache && Date.now()-requirementsCache.at<5000)return requirementsCache.value;
    const result=await client.call("configRequirements/read",{});
    const value=result?.requirements || {};
    requirementsCache={value,at:Date.now()};
    return value;
  }
  function allowedModes(policy) {
    return [...permissions].filter(mode=>!Array.isArray(policy.allowedSandboxModes) || policy.allowedSandboxModes.includes(mode));
  }
  function executionSettings(settings,policy,requestedSandbox) {
    const allowed=allowedModes(policy);
    const sandbox=requestedSandbox || (allowed.includes(settings.sandbox_mode)?settings.sandbox_mode:allowed[0]);
    if(!sandbox || !allowed.includes(sandbox))throw bad("这个执行权限不符合当前 Codex 要求");
    const approvalPolicy=settings.approval_policy || "on-request";
    if(Array.isArray(policy.allowedApprovalPolicies) &&
      !policy.allowedApprovalPolicies.some(candidate=>JSON.stringify(candidate)===JSON.stringify(approvalPolicy))) {
      throw bad("当前审批策略不符合 Codex 管理要求，请检查配置",409);
    }
    return {sandbox,approvalPolicy,allowed};
  }
  async function account() {
    if(accountCache && Date.now()-accountCache.at<10000)return accountCache.value;
    const result=await client.call("account/read",{refreshToken:false});
    const type=result?.account?.type;
    const value={chatgpt:type==="chatgpt",apiKey:type==="apiKey" || type==="apikey"};
    accountCache={value,at:Date.now()};
    return value;
  }
  async function models(refresh=false) {
    if(!refresh && modelsCache && Date.now()-modelsCache.at<10000)return modelsCache.value;
    if(modelsRequest)return modelsRequest;
    modelsRequest=(async()=>{
      const found=new Map(),seen=new Set();let cursor;
      do {
        const result=await client.call("model/list",{limit:100,includeHidden:false,...(cursor&&{cursor})});
        if(!Array.isArray(result?.data))throw Error("Codex 模型目录格式无效");
        for(const model of result.data) {
          const id=model.model || model.id;
          if(!model.hidden && typeof id==="string"){
            const visible={id,name:model.displayName || id,isDefault:!!model.isDefault,...(Array.isArray(model.inputModalities||model.input_modalities)&&{inputModalities:model.inputModalities||model.input_modalities})};
            if(business){
              visible.defaultReasoningEffort=typeof model.defaultReasoningEffort==="string"?model.defaultReasoningEffort:null;
              visible.supportedReasoningEfforts=Array.isArray(model.supportedReasoningEfforts)?
                model.supportedReasoningEfforts.filter(option=>typeof (option?.reasoningEffort ?? option)==="string"):[];
              if(Number.isFinite(model.capabilityRank))visible.capabilityRank=model.capabilityRank;
            }
            found.set(id,visible);
          }
        }
        cursor=result.nextCursor;
        if(cursor && (seen.has(cursor)||seen.size>=20))throw Error("Codex 模型目录分页异常");
        if(cursor)seen.add(cursor);
      }while(cursor);
      const data=[...found.values()];
      if(!data.length)throw Error("当前 Codex 没有可用模型，请检查登录状态");
      const value={data,defaultModel:data.find(model=>model.isDefault)?.id || data[0].id};
      modelsCache={at:Date.now(),value};return value;
    })().finally(()=>{modelsRequest=null;});
    return modelsRequest;
  }
  async function health(projectId) {
    const project=projectId?projects.get(projectId):projects.list()[0];
    let settings={},policy={},auth={},error,execution={sandbox:"read-only"};
    try {
      [settings,policy,auth]=await Promise.all([config(project?.cwd),requirements(),account()]);
      execution=executionSettings(settings,policy,project?.kind==="chat"?"read-only":undefined);
    }catch(e){error=e.message;}
    return {ok:client.runtime.found && !error,codex:{...client.runtime,...(error&&{error})},auth,
      defaults:{cwd:project?.cwd || "",model:settings.model || "",sandbox:execution.sandbox,approvalPolicy:execution.approvalPolicy},
      allowedSandboxModes:allowedModes(policy),
      transport:"app-server",running:[...runs.values()].filter(run=>!business||run.projectId===projectId)
        .map(run=>({runId:run.id,threadId:run.threadId,turnId:run.turnId,status:run.status}))};
  }
  async function context(query) {
    const project=await business.context(query.get("eggistProjectId"),query.get("name"),query.get("kind"),query.get("workProjectId"));
    const [readiness,catalog]=await Promise.all([health(project.id),models().catch(error=>error)]);
    if(catalog instanceof Error){readiness.ok=false;readiness.codex.error ||= catalog.message;}
    return {project,health:readiness,models:catalog instanceof Error?{data:[],defaultModel:null}:catalog};
  }
  function publish(run,event) {
    if(!run || run.finished)return;
    if(run.localTurn){
      run.startedAtMs??=Date.now();
      run.observed=Date.now();
      if(event.item)run.activityKind=event.type==='item.completed'?'reasoning':event.item.kind||event.item.type;
    }
    const res=run.res;
    if(res && !res.destroyed && !res.writableEnded) {
      if(res.writableLength>1024*1024)res.end();
      else res.write("event: codex\ndata: "+JSON.stringify({runId:run.id,threadId:run.threadId,...event})+"\n\n");
    }
  }
  function timingFault(run) {
    run.timingFailed=true;
    business.markTimingFailure(run);
    publish(run,{type:"notice",message:"项目 AI 话题计时记录无法保存，已暂停累计。"});
  }
  function recordTiming(run,write) {
    if(!business || run.timingFailed)return;
    try{write();}catch{timingFault(run);}
  }
  function recordStatus(run,status,options) {
    recordTiming(run,()=>business.transition(run,status,options));
  }
  function release(run){
    for(const id of [run.threadId,run.nativeId])if(byThread.get(id)===run)byThread.delete(id);
    if(run.nativeId && !run.disconnected)void client.call("thread/unsubscribe",{threadId:run.nativeId}).catch(()=>{});
  }
  function finish(run,type,error,at) {
    if(run.finished)return;
    if(run.submitted && run.rolloutThread)void capture(run.rolloutThread).then(saved=>{if(!saved)console.warn("[Eggist] 未获取完整 Codex JSONL，请在会话结束后重新打开或同步。");});
    if(run.submitted)recordStatus(run,type.slice("turn.".length),{at,report:error||run.lastAgentMessage});
    publish(run,{type,turnId:run.turnId,...(error&&{error:{message:error}})});
    run.finished=true;clearInterval(run.heartbeat);runs.delete(run.id);
    release(run);
    for(const [key,item]of approvals)if(item.run===run)approvals.delete(key);
    if(run.res && !run.res.destroyed && !run.res.writableEnded) {
      run.res.write("event: done\ndata: "+JSON.stringify({runId:run.id})+"\n\n");run.res.end();
    }
  }
  function uncertain(run,message) {
    if(run.finished)return;
    if(run.submitted)recordStatus(run,"reconciling");
    run.status="reconciling";
    publish(run,{type:"turn.uncertain",turnId:run.turnId,message});
  }
  function reconcile(run,turns) {
    if(!run || run.finished)return;
    const turn=run.turnId?turns.find(turn=>turn.id===run.turnId):turns.find(turn=>
      turn.items?.some(item=>item.type==="userMessage" && (item.id===run.id || item.clientUserMessageId===run.id)));
    if(!turn)return;
    run.turnId=turn.id;
    if(["completed","failed","interrupted"].includes(turn.status)){
      let at;
      recordTiming(run,()=>{at=business.confirmedAt(run);});
      notification(run,"turn/completed",{turn},at);
    }
  }
  async function topicTiming(projectId,threadId) {
    const timing=business.timing(projectId,threadId);
    if(!business.needsTimingCheck(timing.status)||byThread.get(threadId)?.localTurn)return timing;
    const pending=timingChecks.get(threadId);
    if(pending)await pending;
    else {
      const now=business.now(),last=lastTimingChecks.get(threadId);
      if(last!==undefined && now-last<1000)return timing;
      lastTimingChecks.delete(threadId);
      lastTimingChecks.set(threadId,now);
      if(lastTimingChecks.size>256)lastTimingChecks.delete(lastTimingChecks.keys().next().value);
      const run=byThread.get(threadId);
      const itemsView=run?.turnId?"notLoaded":"full";
      const check=client.call("thread/turns/list",{threadId,limit:5,itemsView,sortDirection:"desc"},3000)
        .catch(()=>null)
        .then(result=>{
          if(!Array.isArray(result?.data))return;
          if(business?.validate && run?.status==="running" && result.data.some(t=>t.id===run.turnId&&t.status==="inProgress"))recordTiming(run,()=>business.checkpoint(run,business.now()));
          if(byThread.get(threadId)===run)reconcile(run,result.data);
          business.reconcile(projectId,threadId,result.data);
        }).finally(()=>timingChecks.delete(threadId));
      timingChecks.set(threadId,check);
      await check;
    }
    return business.timing(projectId,threadId);
  }
  function hasApproval(run) {
    return run.waiting || [...approvals.values()].some(item=>item.run===run);
  }
  function resumeAfterApproval(run) {
    if(!business){run.status="running";return;}
    if(run.status!=="approval" || hasApproval(run))return;
    run.status=run.turnId?"running":"starting";
    recordStatus(run,run.status);
  }
  function notifyStarted(run,at) {
    if(business){
      run.status=hasApproval(run)?"approval":"running";
      recordStatus(run,run.status,{at});
    }
    run.started=true;
    publish(run,{type:"turn.started",turnId:run.turnId});
  }
  function notification(run,method,params,at) {
    const turnId=params.turnId || params.turn?.id;
    if(turnId && turnId!==run.turnId)return;
    if(business){
      if(method==="thread/status/changed"){
        if(params.status?.type==="active"){
          run.waiting=params.status.activeFlags?.some(flag=>flag==="waitingOnApproval"||flag==="waitingOnUserInput");
          if(run.waiting && ["running","stopping"].includes(run.status)){
            if(!run.stopRequested)run.status="approval";
            recordStatus(run,run.status,{at,active:false});
          }else if(!run.waiting)resumeAfterApproval(run);
        }else if(run.turnId && ["notLoaded","systemError","idle"].includes(params.status?.type) && run.status!=="reconciling"){
          uncertain(run,"Codex 状态已变更，正在核对当前轮次。");
        }
      }else if((method.startsWith("item/") || method==="turn/plan/updated") && turnId===run.turnId){
        if(run.status==="reconciling" && !hasApproval(run) && !run.stopRequested){
          run.status="running";recordStatus(run,"running",{at});
        }
        if(run.status==="running" || run.status==="stopping")recordTiming(run,()=>business.checkpoint(run,at));
      }
    }
    if(method==="item/agentMessage/delta" || method==="item/reasoning/summaryTextDelta") {
      if(typeof params.itemId!=="string" || typeof params.delta!=="string")return;
      if(run.completedItems.has(params.itemId))return;
      const kind=method==="item/agentMessage/delta"?"agent_message":"reasoning";
      const key=kind+":"+params.itemId,text=(run.text.get(key)||"")+params.delta;
      if(text.length>2*1024*1024) {
        if(!run.capped.has(key)){run.capped.add(key);publish(run,{type:"notice",message:"回复已达到即时显示上限，任务仍在执行，完成后可读取历史。"});}
        return;
      }
      run.text.set(key,text);publish(run,{type:"item.updated",item:{id:params.itemId,type:kind,text}});
    } else if(method==="item/started" || method==="item/completed") {
      const raw=params.item || {};
      if(run.localTurn && method==="item/completed" && raw.type!=="userMessage" && !run.completedItems.has(raw.id))
        run.localTurn.items.push(raw);
      if(method==="item/completed"&&raw.type==="agentMessage"&&typeof raw.text==="string")run.lastAgentMessage=raw.text;
      const item=eventItem(raw,mediaOptions(run.threadId,projects.get(run.projectId)?.cwd)) || (business?.validate ? {id:raw.id,type:raw.type,status:raw.status} : null);
      if(item&&business?.validate)item.type=raw.type;
      if(item) {
        if(method==="item/completed")run.completedItems.add(item.id);
        if(params.item.type==="commandExecution")run.commandText.set(item.id,item.aggregated_output || "");
        publish(run,{type:method==="item/completed"?"item.completed":"item.updated",item});
      }
    } else if(method==="item/commandExecution/outputDelta") {
      if(typeof params.itemId!=="string" || typeof params.delta!=="string")return;
      if(run.completedItems.has(params.itemId))return;
      const output=(run.commandText.get(params.itemId)||"")+params.delta;
      if(output.length>2*1024*1024) {
        if(!run.capped.has(params.itemId)){run.capped.add(params.itemId);publish(run,{type:"notice",message:"命令输出已达到即时显示上限，任务仍在执行。"});}
        return;
      }
      run.commandText.set(params.itemId,output);
      publish(run,{type:"item.updated",item:{id:params.itemId,type:"command_execution",aggregated_output:output,status:"in_progress"}});
    } else if(method==="turn/plan/updated") {
      publish(run,{type:"item.updated",item:{id:"plan:"+run.turnId,type:"todo_list",items:(params.plan||[]).map(step=>({text:step.step,completed:step.status==="completed",status:step.status}))}});
    } else if(method==="error") {
      run.lastError=params.error?.message || params.message;publish(run,{type:"notice",message:run.lastError});
    } else if(method==="turn/completed") {
      const turn=params.turn;
      if(run.localTurn)for(const item of turn?.items||[]){
        if(item.type!=="userMessage"&&!run.localTurn.items.some(i=>i.id===item.id))run.localTurn.items.push(item);
      }
      if(turn?.status==="completed")finish(run,"turn.completed",undefined,at);
      else if(turn?.status==="interrupted")finish(run,"turn.interrupted",undefined,at);
      else if(!business || turn?.status==="failed")finish(run,"turn.failed",turn?.error?.message || run.lastError || "Codex 执行失败",at);
    }
  }
  client.on("notification",frame=>{
    if(frame.method==="account/updated"){modelsCache=null;accountCache=null;requirementsCache=null;configs.clear();}
    if(frame.method==="serverRequest/resolved")for(const [key,item]of approvals)if(item.nativeId===frame.params?.requestId){
      approvals.delete(key);
      if(business){resumeAfterApproval(item.run);publish(item.run,{type:"approval.resolved",id:key});}
    }
    const run=byThread.get(frame.params?.threadId);
    if(!run || run.finished || run.nativeId && run.nativeId!==frame.params.threadId)return;
    if(business && (!run.submitted || run.priorTurnIds.has(frame.params?.turnId || frame.params?.turn?.id)))return;
    const at=business?.now();
    if(!run.turnId){
      if(frame.method==="turn/started" && frame.params?.turn?.id) {
        run.turnId=frame.params.turn.id;
        notifyStarted(run,at);
        for(const early of run.early.splice(0))notification(run,early.method,early.params || {},early.receivedAt);
        if(run.earlyTerminal)notification(run,run.earlyTerminal.method,run.earlyTerminal.params || {},run.earlyTerminal.receivedAt);
        return;
      }
      if(frame.method==="turn/completed"){run.earlyTerminal={...frame,receivedAt:at};return;}
      run.earlyBytes+=Buffer.byteLength(JSON.stringify(frame));
      if(run.early.length>=256 || run.earlyBytes>1024*1024) {
        if(!run.earlyCapped){run.earlyCapped=true;publish(run,{type:"notice",message:"正在等待发送回执，部分过程稍后从历史读取。"});}
      }else run.early.push({...frame,receivedAt:at});
      return;
    }
    notification(run,frame.method,frame.params || {},at);
  });
  client.on("request",frame=>{
    const params=frame.params || {},run=byThread.get(params.threadId);
    if(!run || run.finished || (run.nativeId && run.nativeId!==params.threadId) || (run.turnId && params.turnId && run.turnId!==params.turnId) ||
      (business && (!run.submitted || run.priorTurnIds.has(params.turnId)))){client.reject(frame.id,"此任务不由 Eggist 管理");return;}
    if(business && [...approvals.values()].some(item=>item.nativeId===frame.id))return;
    const kinds={"item/commandExecution/requestApproval":"command","item/fileChange/requestApproval":"file","item/permissions/requestApproval":"permissions","item/tool/requestUserInput":"input"};
    const kind=kinds[frame.method];
    if(!kind){client.reject(frame.id);publish(run,{type:"notice",message:"Codex 请求了当前客户端未接入的交互"});return;}
    const id="approval_"+randomUUID();
    const visible={id,threadId:run.threadId,turnId:params.turnId,kind,
      title:params.reason || {command:"允许执行这条命令？",file:"允许修改文件？",permissions:"允许申请的权限？",input:"Codex 需要你的回答"}[kind],
      command:params.command,cwd:params.cwd,changes:params.changes,questions:params.questions,...(kind==="permissions"&&{permissions:params.permissions})};
    approvals.set(id,{visible,nativeId:frame.id,params,run});
    if(!business || !run.stopRequested){run.status="approval";recordStatus(run,"approval");}
    else recordStatus(run,"stopping");
    publish(run,{type:"approval.requested",approval:visible});
  });
  client.on("disconnect",()=>{
    modelsCache=null;accountCache=null;requirementsCache=null;configs.clear();
    for(const run of [...runs.values()]) {
      run.disconnected=true;
      if(run.submitted&&run.localTurn){finish(run,"turn.failed","临时会话已断开，请检查记录后重试");continue;}
      if(run.submitted){
        run.waiting=false;
        uncertain(run,"Codex 连接已结束，结果尚待核对。请先查看历史，避免重复发送。");
      }
      else {run.finished=true;runs.delete(run.id);release(run);}
    }
    approvals.clear();
  });
  async function verifiedThread(projectId,threadId) {
    const project=projects.get(projectId);
    if(!validId(threadId))throw bad("会话编号无效");
    if(business)business.requireThread(project.id,threadId);
    if(excludeThread?.(threadId))throw bad("这条聊天不属于当前项目",409);
    const result=await client.call("thread/read",{threadId,includeTurns:false});
    if(result.thread?.id!==threadId || normalized(result.thread.cwd)!==normalized(project.cwd) || (business && result.thread.ephemeral))
      throw bad("这条聊天不属于当前项目",409);
    await business?.validateThread?.(project,result.thread);
    return {project,thread:result.thread};
  }
  async function startTurn(req,res,body) {
    if(!validId(body.runId) || typeof body.prompt!=="string" || !body.prompt.trim() || body.prompt.length>60000)throw bad("请填写有效的消息与发送编号");
    const images = body.images || [];
    if (!Array.isArray(images) || images.length > 20 || images.some(url => typeof url !== 'string' || url.length > 14 * 1024 * 1024 || !/^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(url))) throw bad('图片附件无效');
    if(images.reduce((n,s)=>n+s.length,0)>32*1024*1024)throw bad('图片合计过大，请分批发送');
    if(receipts.has(body.runId) || runs.has(body.runId))throw bad("这条发送请求已处理，请先核对聊天记录",409);
    const project=projects.get(body.projectId);
    await business?.validate?.(project,body.threadId);
    if(business?.threadForRun(project.id,body.runId))throw bad("这条发送请求已处理，请先核对聊天记录",409);
    if(business && body.threadId)business.requireThread(project.id,body.threadId);
    if(body.threadId && byThread.has(body.threadId))throw bad("这条聊天正在生成，请等待完成或补充指令",409);
    const run={id:body.runId,res,projectId:project.id,threadId:body.threadId || "",status:"starting",submitted:false,finished:false,
      early:[],earlyBytes:0,text:new Map(),commandText:new Map(),completedItems:new Set(),capped:new Set()};
    runs.set(run.id,run);if(run.threadId)byThread.set(run.threadId,run);
    try {
      const [catalog,settings,policy]=await Promise.all([models(!!business),config(project.cwd),requirements()]);
      if(run.finished || res?.destroyed)throw Error("连接已结束，消息尚未提交");
      const explicit=typeof body.model==="string"?body.model.trim():"";
      const selected=explicit || (catalog.data.some(model=>model.id===settings.model)?settings.model:catalog.defaultModel);
      const advertised=catalog.data.find(model=>model.id===selected);
      if(!advertised)throw bad("当前运行时无法使用模型 "+selected+"，消息尚未提交",409);
      const effort=business?body.effort:undefined;
      if(effort!==undefined){
        const options=advertised.supportedReasoningEfforts;
        const supported=options.length?options.some(option=>(option?.reasoningEffort ?? option)===effort):advertised.defaultReasoningEffort===effort;
        if(typeof effort!=="string" || !effort || !supported)throw bad("当前模型不支持所选推理强度，消息尚未提交",409);
      }
      const {sandbox,approvalPolicy}=executionSettings(settings,policy,body.sandbox || (project.kind==="chat"?"read-only":undefined));
      let result;
      if(business?.localChat?.(project)){
        // The stable Eggist room id never resumes a Codex conversation.
        run.history=await business.history(project,run.threadId);
        run.localTurn={id:run.id,status:"inProgress",items:[{type:"userMessage",id:run.id,content:[{type:"text",text:body.prompt},...images.map(url=>({type:"image",url}))]}]};
        result=await client.call("thread/start",{cwd:project.cwd,model:selected,sandbox,approvalPolicy,
          ...business.threadOptions(project,body.prompt),ephemeral:true});
        const t=result.thread;
        if(!validId(t?.id)||t.ephemeral!==true||t.path||normalized(t.cwd)!==normalized(project.cwd))
          throw bad("当前 Codex 无法确认临时会话，消息尚未发送",409);
        run.nativeId=t.id;
        run.threadId ||= t.id;
      }else if(run.threadId) {
        const owned=await verifiedThread(project.id,run.threadId);
        if(!["idle","notLoaded"].includes(owned.thread.status?.type))throw bad("这条聊天正在被其他客户端使用，草稿已保留",409);
        result=await client.call("thread/resume",{threadId:run.threadId,excludeTurns:true,model:selected,sandbox,approvalPolicy,...business?.resumeOptions?.(project,body.prompt)});
      } else {
        result=await client.call("thread/start",{cwd:project.cwd,model:selected,sandbox,approvalPolicy,ephemeral:false,...(project.sourceId?{projectId:project.sourceId}:{}),
          ...business?.threadOptions?.(project,body.prompt)});run.threadId=result.thread?.id;
      }
      if(!run.localTurn){
        if(!validId(run.threadId) || result.thread?.id!==run.threadId || normalized(result.cwd || result.thread.cwd)!==normalized(project.cwd) || result.thread.ephemeral===true)throw Error("无法确认持久会话与工作目录，消息尚未提交");
        if(project.sourceId && result.thread?.projectId!==project.sourceId)throw bad("新会话项目归属无法确认，消息尚未提交",409);
        run.rolloutThread=result.thread;
      }
      await business?.beforeSubmit?.(project,result.thread,body,run.history);
      if(business && !body.threadId)business.bindThread(project.id,run.threadId);
      if(business?.noteWork)business.noteWork(project,run.threadId,body.prompt);
      if(run.finished || res?.destroyed)throw Error("连接已结束，消息尚未提交");
      if(business)business.begin(run);
      byThread.set(run.threadId,run);
      if(run.nativeId)byThread.set(run.nativeId,run);
      if(res){
        res.writeHead(200,{"Content-Type":"text/event-stream; charset=utf-8","Cache-Control":"no-cache, no-transform","X-Accel-Buffering":"no"});res.write(": connected\n\n");
      }
      publish(run,{type:"run.context",cwd:project.cwd,model:result.model || selected,permission:sandbox,...(business?.threadOptions&&{projectId:project.id})});
      if(res){
        run.heartbeat=setInterval(()=>{if(!res.destroyed&&!res.writableEnded)res.write(": ping\n\n");},15000);run.heartbeat.unref?.();res.once("close",()=>clearInterval(run.heartbeat));
      }
      run.submitted=true;receipts.add(run.id);if(receipts.size>4096)receipts.delete(receipts.values().next().value);
      const turnResult=await client.call("turn/start",{threadId:run.nativeId||run.threadId,input:[{type:"text",text:body.prompt},...images.map(url=>({type:"image",url}))],model:selected,approvalPolicy,clientUserMessageId:run.id,
        ...(effort!==undefined&&{effort}),
        sandboxPolicy:sandbox==="read-only"?{type:"readOnly",networkAccess:false}:{type:"workspaceWrite",writableRoots:[project.cwd],networkAccess:false}},45000);
      if(run.finished)return;
      const turn=turnResult.turn;if(!turn?.id)throw Error("Codex 未确认发送编号，结果可能未知，请先核对历史");
      if(run.turnId && run.turnId!==turn.id) {
        uncertain(run,"Codex 返回了不同的轮次编号，正在核对保存的记录。");
        return;
      }
      run.turnId=turn.id;
      if(!business)run.status=hasApproval(run)?"approval":"running";
      if(!run.started){
        const earlyEnd=run.earlyTerminal?.params?.turn?.id===turn.id?run.earlyTerminal.receivedAt:undefined;
        notifyStarted(run,earlyEnd);
      }
      for(const frame of run.early.splice(0)){if(run.finished)break;notification(run,frame.method,frame.params || {},frame.receivedAt);}
      if(!run.finished && run.earlyTerminal)notification(run,run.earlyTerminal.method,run.earlyTerminal.params || {},run.earlyTerminal.receivedAt);
      if(!run.finished && ["completed","failed","interrupted"].includes(turn.status))notification(run,"turn/completed",{turn});
    }catch(error){
      if(!run.localTurn && run.submitted && (error.code==="TIMEOUT" || run.turnId || run.status==="reconciling")) {
        uncertain(run,"发送结果尚待核对："+error.message);
      }else if(res?.headersSent||run.submitted)finish(run,"turn.failed",error.message);
      else {runs.delete(run.id);release(run);throw error;}
    }
  }
  async function approve(body) {
    const item=approvals.get(body.id);if(!item || item.run.finished)throw bad("这个请求已结束，请刷新会话",409);
    authorizeRun(body,item.run);
    let result;
    if(item.visible.kind==="input") {
      const answers={};
      for(const question of item.params.questions || []){
        const answer=body.answers?.[question.id],values=Array.isArray(answer)?answer:answer?.answers;
        if(!Array.isArray(values)||!values.every(value=>typeof value==="string"&&value.length<=10000))throw bad("请填写所有问题的回答");
        answers[question.id]={answers:values};
      }result={answers};
    }else{
      if(!["accept","decline"].includes(body.decision))throw bad("审批决定无效");
      result=item.visible.kind==="permissions"?{permissions:body.decision==="accept"?item.params.permissions:{},scope:"turn"}:{decision:body.decision};
    }
    client.respond(item.nativeId,result);approvals.delete(body.id);resumeAfterApproval(item.run);publish(item.run,{type:"approval.resolved",id:body.id});
  }
  function authorizeRun(body,run) {
    if(business && (run.projectId!==body.projectId || (body.threadId && run.threadId!==body.threadId)))
      throw bad("这个任务不属于当前项目或话题",409);
  }
  async function runReceipt(projectId,runId) {
    if(!validId(runId))throw bad("发送编号无效");
    const run=runs.get(runId);
    if(run?.projectId===projectId && !run.submitted){
      const threadId=run.threadId||null,elapsedMs=threadId?business.timing(projectId,threadId).elapsedMs:0;
      return {threadId,timing:{elapsedMs,status:"starting",activeSince:null}};
    }
    const threadId=run?.projectId===projectId?run.threadId:business.threadForRun(projectId,runId);
    if(!threadId)throw bad("找不到这个项目的发送回执",404);
    return {threadId,timing:await topicTiming(projectId,threadId)};
  }
  async function handle(req,res,pathname,parsedBody) {
    if(!pathname.startsWith(prefix))return false;
    pathname="/codex/"+pathname.slice(prefix.length);
    if(!localRequest(req)){sendJson(res,403,{message:"请从本机 Eggist 页面访问 Codex"});return true;}
    res.setHeader("Cache-Control","no-store");
    try{
      const query=new URL(req.url,"http://"+req.headers.host).searchParams;
      const body=["POST","PATCH"].includes(req.method)?(parsedBody ?? await readBody(req)):{};
      const method=req.method;
      if(business && method==="GET" && pathname==="/codex/context")sendJson(res,200,await context(query));
      else if(business && method==="GET" && pathname==="/codex/run"){
        const {id}=projects.get(query.get("projectId"));
        sendJson(res,200,await runReceipt(id,query.get("runId")));
      }
      else if(business && method==="GET" && pathname==="/codex/timing"){
        const {id}=projects.get(query.get("projectId")),threadId=query.get("threadId");
        sendJson(res,200,await topicTiming(id,threadId));
      }
      else if(method==="GET"&&pathname==="/codex/health"&&(!business||query.has("projectId")))sendJson(res,200,await health(query.get("projectId")));
      else if(method==="GET"&&pathname==="/codex/models")sendJson(res,200,await models());
      else if(!business&&method==="GET"&&pathname==="/codex/projects")sendJson(res,200,{data:projects.list()});
      else if(!business&&method==="POST"&&pathname==="/codex/projects")sendJson(res,200,{project:projects.add(body.name,body.cwd)});
      else if(method==="GET"&&pathname==="/codex/threads"){
        const project=projects.get(query.get("projectId")),cursor=query.get("cursor");
        const owned=business?.threadIds(project.id);
        if(owned?.size===0){sendJson(res,200,{data:[],nextCursor:null});return true;}
        const result=await client.call("thread/list",{cwd:project.cwd,currentAccountOnly:true,limit:50,sortKey:"updated_at",sourceKinds:["cli","vscode","exec","appServer"],...(cursor&&{cursor})});
        sendJson(res,200,{data:(result.data||[]).filter(thread=>normalized(thread.cwd)===normalized(project.cwd)&&!thread.ephemeral&&
          (!owned||owned.has(thread.id))&&!excludeThread?.(thread.id)).map(threadSummary),nextCursor:result.nextCursor||null});
      }else if(method==="GET"&&pathname==="/codex/thread"){
        const {project,thread}=await verifiedThread(query.get("projectId"),query.get("threadId")),cursor=query.get("cursor");
        const result=await client.call("thread/turns/list",{threadId:thread.id,limit:business?.validate?1:50,itemsView:"full",sortDirection:"desc",...(cursor&&{cursor})});
        if(!cursor && thread.status?.type!=="active")void capture(thread);
        const turns=(result.data||[]).reverse();
        reconcile(byThread.get(thread.id),turns);
        business?.reconcile(project.id,thread.id,turns);
        const active=byThread.get(thread.id);
        sendJson(res,200,{thread:{...threadSummary(thread),messages:messagesFor(turns,mediaOptions(thread.id,project.cwd)),turns:turns.map(turn=>({id:turn.id,status:turn.status})),...(active&&{activeRun:{runId:active.id,turnId:active.turnId,status:active.status}})},nextCursor:result.nextCursor||null});
      }else if((method==="PATCH"&&pathname==="/codex/thread") || (business&&method==="POST"&&pathname==="/codex/rename")){
        await verifiedThread(body.projectId,body.threadId);
        if(typeof body.title!=="string"||!body.title.trim()||body.title.length>200)throw bad("请填写有效标题");
        await client.call("thread/name/set",{threadId:body.threadId,name:body.title.trim()});sendJson(res,200,{ok:true});
      }else if(method==="POST"&&(pathname==="/codex/thread/archive"||(business&&pathname==="/codex/archive"))){
        await verifiedThread(body.projectId,body.threadId);if(byThread.has(body.threadId))throw bad("请等待任务结束后归档",409);
        await client.call("thread/archive",{threadId:body.threadId});sendJson(res,200,{ok:true});
      }else if(method==="POST"&&(pathname==="/codex/thread/fork"||(business&&pathname==="/codex/fork"))){
        const {project}=await verifiedThread(body.projectId,body.threadId);if(byThread.has(body.threadId))throw bad("请等待任务结束后创建分支",409);
        const result=await client.call("thread/fork",{threadId:body.threadId,excludeTurns:true,cwd:project.cwd});
        if(!result.thread || typeof result.thread.id!=="string" || !result.thread.id || result.thread.id===body.threadId ||
          (business&&!validId(result.thread.id)) || excludeThread?.(result.thread.id) ||
          normalized(result.thread.cwd)!==normalized(project.cwd) || result.thread.ephemeral)
          throw bad("官方返回的分支会话与当前项目不一致，请刷新后核对",502);
        business?.bindThread(project.id,result.thread.id);
        sendJson(res,200,{thread:threadSummary(result.thread)});
      }else if(method==="POST"&&pathname==="/codex/turn")await startTurn(req,res,body);
      else if(method==="POST"&&pathname==="/codex/cancel"){
        const run=runs.get(body.runId);if(!run||!run.turnId)throw bad("当前没有可停止的已确认轮次",409);
        authorizeRun(body,run);
        await client.call("turn/interrupt",{threadId:run.nativeId||run.threadId,turnId:run.turnId});
        if(!run.finished && (!business || !["reconciling","stopping"].includes(run.status))){
          const active=run.status==="running";
          run.status="stopping";run.stopRequested=true;recordStatus(run,"stopping",{active});
        }
        sendJson(res,200,{ok:true,runId:run.id});
      }else if(method==="POST"&&pathname==="/codex/steer"){
        const run=byThread.get(body.threadId);
        if(run?.localTurn)authorizeRun(body,run);
        else await verifiedThread(body.projectId,body.threadId);
        if(!run||run.turnId!==body.turnId||typeof body.prompt!=="string"||!body.prompt.trim()||body.prompt.length>60000)throw bad("请核对运行中的轮次和补充内容",409);
        await client.call("turn/steer",{threadId:run.nativeId||run.threadId,expectedTurnId:run.turnId,input:[{type:"text",text:body.prompt}]});
        run.localTurn?.items.push({type:"userMessage",id:randomUUID(),content:[{type:"text",text:body.prompt}]});
        sendJson(res,200,{ok:true,turnId:run.turnId});
      }else if(method==="GET"&&pathname==="/codex/approvals"){
        const project=business&&projects.get(query.get("projectId")),threadId=query.get("threadId");
        if(project&&threadId)business.requireThread(project.id,threadId);
        sendJson(res,200,{data:[...approvals.values()].filter(item=>!project||
          (item.run.projectId===project.id&&(!threadId||item.run.threadId===threadId))).map(item=>item.visible)});
      }
      else if(method==="POST"&&pathname==="/codex/approval"){await approve(body);sendJson(res,200,{ok:true});}
      else sendJson(res,404,{message:"没有这个 Codex 接口"});
    }catch(error){if(!res.headersSent)sendJson(res,error.httpStatus||502,{message:error.message||"Codex 请求失败"});else if(!res.destroyed&&!res.writableEnded)res.end();}
    return true;
  }
  return {handle,health,isBusy:()=>runs.size>0,close:()=>client.close(),client,
    activity(threadId,runId){
      const r=byThread.get(threadId);
      if(r?.id===runId&&r?.localTurn)return {started:r.startedAtMs,observed:r.observed,activityKind:r.activityKind};
    },
    startBackground:body=>startTurn(null,null,body)};
}
module.exports=createCodexRoutes;
module.exports.isLocalRequest=localRequest;
