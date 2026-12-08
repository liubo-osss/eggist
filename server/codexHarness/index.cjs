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

function createCodexRoutes({sendJson,readBody,client=new AppServerClient(),projects=new ProjectStore(),prefix="/codex/"}) {
  const runs=new Map(),byThread=new Map(),receipts=new Set(),approvals=new Map();
  let modelsRequest,modelsCache,requirementsCache,accountCache;
  const configs=new Map();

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
  async function models() {
    if(modelsCache && Date.now()-modelsCache.at<10000)return modelsCache.value;
    if(modelsRequest)return modelsRequest;
    modelsRequest=(async()=>{
      const found=new Map(),seen=new Set();let cursor;
      do {
        const result=await client.call("model/list",{limit:100,includeHidden:false,...(cursor&&{cursor})});
        if(!Array.isArray(result?.data))throw Error("Codex 模型目录格式无效");
        for(const model of result.data) {
          const id=model.model || model.id;
          if(!model.hidden && typeof id==="string")found.set(id,{id,name:model.displayName || id,isDefault:!!model.isDefault});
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
      execution=executionSettings(settings,policy);
    }catch(e){error=e.message;}
    return {ok:client.runtime.found && !error,codex:{...client.runtime,...(error&&{error})},auth,
      defaults:{cwd:project?.cwd || "",model:settings.model || "",sandbox:execution.sandbox,approvalPolicy:execution.approvalPolicy},
      allowedSandboxModes:allowedModes(policy),
      transport:"app-server",running:[...runs.values()].map(run=>({runId:run.id,threadId:run.threadId,turnId:run.turnId,status:run.status}))};
  }
  function publish(run,event) {
    if(!run || run.finished)return;
    const res=run.res;
    if(!res.destroyed && !res.writableEnded) {
      if(res.writableLength>1024*1024)res.end();
      else res.write("event: codex\ndata: "+JSON.stringify({runId:run.id,threadId:run.threadId,...event})+"\n\n");
    }
  }
  function finish(run,type,error) {
    if(run.finished)return;
    publish(run,{type,turnId:run.turnId,...(error&&{error:{message:error}})});
    run.finished=true;clearInterval(run.heartbeat);runs.delete(run.id);
    if(byThread.get(run.threadId)===run)byThread.delete(run.threadId);
    for(const [key,item]of approvals)if(item.run===run)approvals.delete(key);
    if(!run.res.destroyed && !run.res.writableEnded) {
      run.res.write("event: done\ndata: "+JSON.stringify({runId:run.id})+"\n\n");run.res.end();
    }
  }
  function uncertain(run,message) {
    if(run.finished)return;
    run.status="reconciling";
    publish(run,{type:"turn.uncertain",turnId:run.turnId,message});
  }
  function reconcile(run,turns) {
    if(!run || run.finished)return;
    const turn=run.turnId?turns.find(turn=>turn.id===run.turnId):turns.find(turn=>
      turn.items?.some(item=>item.type==="userMessage" && (item.id===run.id || item.clientUserMessageId===run.id)));
    if(!turn)return;
    run.turnId=turn.id;
    if(["completed","failed","interrupted"].includes(turn.status))notification(run,"turn/completed",{turn});
  }
  function notification(run,method,params) {
    const turnId=params.turnId || params.turn?.id;
    if(turnId && turnId!==run.turnId)return;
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
      const item=eventItem(params.item || {});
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
      if(turn?.status==="completed")finish(run,"turn.completed");
      else if(turn?.status==="interrupted")finish(run,"turn.interrupted");
      else finish(run,"turn.failed",turn?.error?.message || run.lastError || "Codex 执行失败");
    }
  }
  client.on("notification",frame=>{
    if(frame.method==="account/updated"){modelsCache=null;accountCache=null;requirementsCache=null;configs.clear();}
    if(frame.method==="serverRequest/resolved")for(const [key,item]of approvals)if(item.nativeId===frame.params?.requestId)approvals.delete(key);
    const run=byThread.get(frame.params?.threadId);
    if(!run || run.finished)return;
    if(!run.turnId){
      if(frame.method==="turn/started" && frame.params?.turn?.id) {
        run.turnId=frame.params.turn.id;
        run.started=true;
        publish(run,{type:"turn.started",turnId:run.turnId});
        for(const early of run.early.splice(0))notification(run,early.method,early.params || {});
        if(run.earlyTerminal)notification(run,run.earlyTerminal.method,run.earlyTerminal.params || {});
        return;
      }
      if(frame.method==="turn/completed"){run.earlyTerminal=frame;return;}
      run.earlyBytes+=Buffer.byteLength(JSON.stringify(frame));
      if(run.early.length>=256 || run.earlyBytes>1024*1024) {
        if(!run.earlyCapped){run.earlyCapped=true;publish(run,{type:"notice",message:"正在等待发送回执，部分过程稍后从历史读取。"});}
      }else run.early.push(frame);
      return;
    }
    notification(run,frame.method,frame.params || {});
  });
  client.on("request",frame=>{
    const params=frame.params || {},run=byThread.get(params.threadId);
    if(!run || run.finished || (run.turnId && params.turnId && run.turnId!==params.turnId)){client.reject(frame.id,"此任务不由 Eggist 管理");return;}
    const kinds={"item/commandExecution/requestApproval":"command","item/fileChange/requestApproval":"file","item/permissions/requestApproval":"permissions","item/tool/requestUserInput":"input"};
    const kind=kinds[frame.method];
    if(!kind){client.reject(frame.id);publish(run,{type:"notice",message:"Codex 请求了当前客户端未接入的交互"});return;}
    const id="approval_"+randomUUID();
    const visible={id,threadId:params.threadId,turnId:params.turnId,kind,
      title:params.reason || {command:"允许执行这条命令？",file:"允许修改文件？",permissions:"允许申请的权限？",input:"Codex 需要你的回答"}[kind],
      command:params.command,cwd:params.cwd,changes:params.changes,questions:params.questions,...(kind==="permissions"&&{permissions:params.permissions})};
    approvals.set(id,{visible,nativeId:frame.id,params,run});run.status="approval";
    publish(run,{type:"approval.requested",approval:visible});
  });
  client.on("disconnect",()=>{
    modelsCache=null;accountCache=null;requirementsCache=null;configs.clear();
    for(const run of [...runs.values()]) {
      if(run.submitted)uncertain(run,"Codex 连接已结束，结果尚待核对。请先查看历史，避免重复发送。");
      else {run.finished=true;runs.delete(run.id);if(byThread.get(run.threadId)===run)byThread.delete(run.threadId);}
    }
    approvals.clear();
  });
  async function verifiedThread(projectId,threadId) {
    const project=projects.get(projectId);
    if(!validId(threadId))throw bad("会话编号无效");
    const result=await client.call("thread/read",{threadId,includeTurns:false});
    if(result.thread?.id!==threadId || normalized(result.thread.cwd)!==normalized(project.cwd))throw bad("这条聊天不属于当前项目",409);
    return {project,thread:result.thread};
  }
  async function startTurn(req,res,body) {
    if(!validId(body.runId) || typeof body.prompt!=="string" || !body.prompt.trim() || body.prompt.length>60000)throw bad("请填写有效的消息与发送编号");
    if(receipts.has(body.runId) || runs.has(body.runId))throw bad("这条发送请求已处理，请先核对聊天记录",409);
    const project=projects.get(body.projectId);
    if(body.threadId && byThread.has(body.threadId))throw bad("这条聊天正在生成，请等待完成或补充指令",409);
    const run={id:body.runId,res,threadId:body.threadId || "",status:"starting",submitted:false,finished:false,
      early:[],earlyBytes:0,text:new Map(),commandText:new Map(),completedItems:new Set(),capped:new Set()};
    runs.set(run.id,run);if(run.threadId)byThread.set(run.threadId,run);
    try {
      const [catalog,settings,policy]=await Promise.all([models(),config(project.cwd),requirements()]);
      if(run.finished || res.destroyed)throw Error("连接已结束，消息尚未提交");
      const explicit=typeof body.model==="string"?body.model.trim():"";
      const selected=explicit || (catalog.data.some(model=>model.id===settings.model)?settings.model:catalog.defaultModel);
      if(!catalog.data.some(model=>model.id===selected))throw bad("当前运行时无法使用模型 "+selected+"，消息尚未提交",409);
      const {sandbox,approvalPolicy}=executionSettings(settings,policy,body.sandbox);
      let result;
      if(run.threadId) {
        const owned=await verifiedThread(project.id,run.threadId);
        if(!["idle","notLoaded"].includes(owned.thread.status?.type))throw bad("这条聊天正在被其他客户端使用，草稿已保留",409);
        result=await client.call("thread/resume",{threadId:run.threadId,excludeTurns:true,model:selected,sandbox,approvalPolicy});
      } else {
        result=await client.call("thread/start",{cwd:project.cwd,model:selected,sandbox,approvalPolicy,ephemeral:false});run.threadId=result.thread?.id;
      }
      if(!validId(run.threadId) || result.thread?.id!==run.threadId || normalized(result.cwd || result.thread.cwd)!==normalized(project.cwd) || result.thread.ephemeral===true)throw Error("无法确认持久会话与工作目录，消息尚未提交");
      if(run.finished || res.destroyed)throw Error("连接已结束，消息尚未提交");
      byThread.set(run.threadId,run);
      res.writeHead(200,{"Content-Type":"text/event-stream; charset=utf-8","Cache-Control":"no-cache, no-transform","X-Accel-Buffering":"no"});res.write(": connected\n\n");
      publish(run,{type:"run.context",cwd:project.cwd,model:result.model || selected,permission:sandbox});
      run.heartbeat=setInterval(()=>{if(!res.destroyed&&!res.writableEnded)res.write(": ping\n\n");},15000);run.heartbeat.unref?.();res.once("close",()=>clearInterval(run.heartbeat));
      run.submitted=true;receipts.add(run.id);if(receipts.size>4096)receipts.delete(receipts.values().next().value);
      const turnResult=await client.call("turn/start",{threadId:run.threadId,input:[{type:"text",text:body.prompt}],model:selected,approvalPolicy,clientUserMessageId:run.id,
        sandboxPolicy:sandbox==="read-only"?{type:"readOnly",networkAccess:false}:{type:"workspaceWrite",writableRoots:[project.cwd],networkAccess:false}},45000);
      if(run.finished)return;
      const turn=turnResult.turn;if(!turn?.id)throw Error("Codex 未确认发送编号，结果可能未知，请先核对历史");
      if(run.turnId && run.turnId!==turn.id) {
        uncertain(run,"Codex 返回了不同的轮次编号，正在核对保存的记录。");
        return;
      }
      run.turnId=turn.id;
      run.status=[...approvals.values()].some(item=>item.run===run)?"approval":"running";
      if(!run.started){run.started=true;publish(run,{type:"turn.started",turnId:turn.id});}
      for(const frame of run.early.splice(0)){if(run.finished)break;notification(run,frame.method,frame.params || {});}
      if(!run.finished && run.earlyTerminal)notification(run,run.earlyTerminal.method,run.earlyTerminal.params || {});
      if(!run.finished && ["completed","failed","interrupted"].includes(turn.status))notification(run,"turn/completed",{turn});
    }catch(error){
      if(res.headersSent && run.submitted && (error.code==="TIMEOUT" || run.turnId || run.status==="reconciling")) {
        uncertain(run,"发送结果尚待核对："+error.message);
      }else if(res.headersSent)finish(run,"turn.failed",error.message);
      else {runs.delete(run.id);if(byThread.get(run.threadId)===run)byThread.delete(run.threadId);throw error;}
    }
  }
  async function approve(body) {
    const item=approvals.get(body.id);if(!item || item.run.finished)throw bad("这个请求已结束，请刷新会话",409);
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
    client.respond(item.nativeId,result);approvals.delete(body.id);item.run.status="running";publish(item.run,{type:"approval.resolved",id:body.id});
  }
  async function handle(req,res,pathname) {
    if(!pathname.startsWith(prefix))return false;
    pathname="/codex/"+pathname.slice(prefix.length);
    if(!localRequest(req)){sendJson(res,403,{message:"请从本机 Eggist 页面访问 Codex"});return true;}
    res.setHeader("Cache-Control","no-store");
    try{
      const query=new URL(req.url,"http://"+req.headers.host).searchParams;
      const body=["POST","PATCH"].includes(req.method)?await readBody(req):{};
      const method=req.method;
      if(method==="GET"&&pathname==="/codex/health")sendJson(res,200,await health(query.get("projectId")));
      else if(method==="GET"&&pathname==="/codex/models")sendJson(res,200,await models());
      else if(method==="GET"&&pathname==="/codex/projects")sendJson(res,200,{data:projects.list()});
      else if(method==="POST"&&pathname==="/codex/projects")sendJson(res,200,{project:projects.add(body.name,body.cwd)});
      else if(method==="GET"&&pathname==="/codex/threads"){
        const project=projects.get(query.get("projectId")),cursor=query.get("cursor");
        const result=await client.call("thread/list",{cwd:project.cwd,currentAccountOnly:true,limit:50,sortKey:"updated_at",sourceKinds:["cli","vscode","exec","appServer"],...(cursor&&{cursor})});
        sendJson(res,200,{data:(result.data||[]).filter(thread=>normalized(thread.cwd)===normalized(project.cwd)&&!thread.ephemeral).map(threadSummary),nextCursor:result.nextCursor||null});
      }else if(method==="GET"&&pathname==="/codex/thread"){
        const {thread}=await verifiedThread(query.get("projectId"),query.get("threadId")),cursor=query.get("cursor");
        const result=await client.call("thread/turns/list",{threadId:thread.id,limit:50,itemsView:"full",sortDirection:"desc",...(cursor&&{cursor})});
        const turns=(result.data||[]).reverse();
        reconcile(byThread.get(thread.id),turns);
        const active=byThread.get(thread.id);
        sendJson(res,200,{thread:{...threadSummary(thread),messages:messagesFor(turns),turns:turns.map(turn=>({id:turn.id,status:turn.status})),...(active&&{activeRun:{runId:active.id,turnId:active.turnId,status:active.status}})},nextCursor:result.nextCursor||null});
      }else if(method==="PATCH"&&pathname==="/codex/thread"){
        await verifiedThread(body.projectId,body.threadId);
        if(typeof body.title!=="string"||!body.title.trim()||body.title.length>200)throw bad("请填写有效标题");
        await client.call("thread/name/set",{threadId:body.threadId,name:body.title.trim()});sendJson(res,200,{ok:true});
      }else if(method==="POST"&&pathname==="/codex/thread/archive"){
        await verifiedThread(body.projectId,body.threadId);if(byThread.has(body.threadId))throw bad("请等待任务结束后归档",409);
        await client.call("thread/archive",{threadId:body.threadId});sendJson(res,200,{ok:true});
      }else if(method==="POST"&&pathname==="/codex/thread/fork"){
        const {project}=await verifiedThread(body.projectId,body.threadId);if(byThread.has(body.threadId))throw bad("请等待任务结束后创建分支",409);
        const result=await client.call("thread/fork",{threadId:body.threadId,excludeTurns:true,cwd:project.cwd});
        if(!result.thread || typeof result.thread.id!=="string" || !result.thread.id || result.thread.id===body.threadId ||
          normalized(result.thread.cwd)!==normalized(project.cwd) || result.thread.ephemeral)
          throw bad("官方返回的分支会话与当前项目不一致，请刷新后核对",502);
        sendJson(res,200,{thread:threadSummary(result.thread)});
      }else if(method==="POST"&&pathname==="/codex/turn")await startTurn(req,res,body);
      else if(method==="POST"&&pathname==="/codex/cancel"){
        const run=runs.get(body.runId);if(!run||!run.turnId)throw bad("当前没有可停止的已确认轮次",409);
        await client.call("turn/interrupt",{threadId:run.threadId,turnId:run.turnId});if(!run.finished)run.status="stopping";sendJson(res,200,{ok:true,runId:run.id});
      }else if(method==="POST"&&pathname==="/codex/steer"){
        await verifiedThread(body.projectId,body.threadId);const run=byThread.get(body.threadId);
        if(!run||run.turnId!==body.turnId||typeof body.prompt!=="string"||!body.prompt.trim()||body.prompt.length>60000)throw bad("请核对运行中的轮次和补充内容",409);
        await client.call("turn/steer",{threadId:run.threadId,expectedTurnId:run.turnId,input:[{type:"text",text:body.prompt}]});sendJson(res,200,{ok:true,turnId:run.turnId});
      }else if(method==="GET"&&pathname==="/codex/approvals")sendJson(res,200,{data:[...approvals.values()].map(item=>item.visible)});
      else if(method==="POST"&&pathname==="/codex/approval"){await approve(body);sendJson(res,200,{ok:true});}
      else sendJson(res,404,{message:"没有这个 Codex 接口"});
    }catch(error){if(!res.headersSent)sendJson(res,error.httpStatus||502,{message:error.message||"Codex 请求失败"});else if(!res.destroyed&&!res.writableEnded)res.end();}
    return true;
  }
  return {handle,health,close:()=>client.close(),client};
}
module.exports=createCodexRoutes;
module.exports.isLocalRequest=localRequest;
