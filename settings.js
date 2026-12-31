(function(root){
 "use strict";
 const KEY="eggist.preferences.v1",defaults={language:"system",defaultChatModel:"",defaultAgent:"chatgpt"};
 let value={...defaults};try{value={...defaults,...JSON.parse(localStorage.getItem(KEY)||"{}")};}catch{}
 const base=location.protocol==="file:"?"http://localhost:41783":"";
 const request=async(route,body,method=body?"POST":"GET")=>{
  const r=await fetch(base+"/settings/"+route,{method,headers:body?{"Content-Type":"application/json"}:{},body:body?JSON.stringify(body):undefined,cache:"no-store",signal:AbortSignal.timeout(30000)});
  const d=await r.json();if(!r.ok)throw Object.assign(Error(errorText(d.message||"请求失败")),{httpStatus:r.status});return d;
 };
 const language=()=>value.language==="system"?((navigator.language||"zh").toLowerCase().startsWith("zh")?"zh-CN":"en"):value.language;
 function errorText(message){
  if(language()!=="en")return message;
  const messages={
   "这不是 Eggist 的存档文件（缺少 app 标记）。当前数据没有任何改动。":"This is not an Eggist save file (missing app marker). Current data has not been changed.",
   "存档的数据版本或项目结构无效":"The save has an invalid data version or project structure.",
   "不支持此存档版本":"This save version is not supported.",
   "项目编号或名称无效":"A project has an invalid name or identifier.",
   "项目卡片结构无效":"The project card structure is invalid.",
   "卡片格式或位置无效":"A card has an invalid format or position.",
   "卡片消息结构无效":"The card message structure is invalid.",
   "项目历史结构无效":"The project history structure is invalid.",
   "通知结构无效":"The notification structure is invalid.",
   "本机数据已变化，请重新预览":"Local data changed. Please preview the save again.",
   "本机数据已变化，请重新确认":"Local data changed. Please confirm the operation again.",
   "预览已过期，请重新选择文件":"The preview has expired. Please select the file again.",
   "当前仍有任务执行，请完成或停止后再替换存档":"Work is still running. Finish or stop it before replacing data.",
   "存档包含不支持的字段":"The save contains an unsupported field.",
   "WORK 或 AI 存档结构无效":"The WORK or AI archive structure is invalid.",
   "工作会话索引无效":"The work session index is invalid.",
   "会话存档结构无效":"The session archive structure is invalid.",
   "无法保存当前存档，尚未替换任何数据":"The current save could not be stored. No data has been replaced."
  };return messages[message]||message;
 }
 const copy={
  settings:["设置","Settings"],general:["通用","General"],language:["界面语言","Language"],system:["跟随系统","System default"],ai:["AI","AI"],
  model:["默认对话模型","Default chat model"],agent:["默认 Agent 平台","Default agent platform"],
  effect:["只影响之后新建的对话和 Work，已有的不变。","Applies to new chats and Work only. Existing ones stay as they are."],
  data:["数据与存档","Data & saves"],local:["本机存档","Local save"],saved:["已保存到本机","Saved locally"],browser:["仅保存在浏览器","Saved in browser"],
  export:["导出存档","Export save"],exportButton:["导出","Export"],exportHint:["Eggist JSONL 整库，含原生会话、白板和附件，仅与可信的人分享","Eggist JSONL with sessions, boards and media. Share only with trusted people."],
  import:["导入存档","Import save"],importHint:["从 Eggist .jsonl 整库恢复，会替换当前数据","Restore an Eggist .jsonl archive. Replaces current data."],choose:["选择文件…","Choose file…"],
  clear:["清空本机数据","Clear local data"],clearButton:["清空…","Clear…"],clearHint:["删除全部项目和用量记录，偏好设置保留","Deletes all projects and usage records. Preferences are kept."],
  footer:["先有蛋 Eggist · v0.9.4 · 本地优先","Eggist · v0.9.4 · Local-first"],done:["完成","Done"],cancel:["取消","Cancel"],back:["返回","Back"],close:["关闭","Close"],
  checking:["正在检测…","Checking…"],refresh:["重新检测","Recheck"],unselected:["未选择","Not selected"],
  offline:["无法连接本机代理","Cannot connect to the local proxy"],offlineHint:["启动 Eggist 代理（端口 41783）后，再点“重新检测”。","Start the Eggist proxy on port 41783, then choose Recheck."],
  noAgent:["未检测到可用平台","No agent platform detected"],noModels:["未检测到可用模型","No models available"],needsLogin:["需要登录","Sign in required"],ready:["已就绪","Ready"],
  exported:["存档已导出","Save exported"],exportError:["导出失败，请稍后重试","Export failed. Please try again."],
  native:["Codex 原生会话","Native Codex session"],nativeHint:["单条 JSONL，可含命令、路径和私密内容，分享前请检查","One JSONL file. Review commands, paths and sensitive data before sharing."],
  importTitle:["导入存档","Import save"],valid:["格式正确","Valid format"],invalid:["无法导入","Cannot import"],
  replaces:["将替换为存档里的内容","The save will replace the following data"],projects:["项目","Projects"],usage:["用量记录","Usage records"],notifications:["通知","Notifications"],
  backup:["替换前会自动备份当前数据。如果导入中途出错，会自动还原。","Current data is backed up before replacement. If import fails, it will be restored."],
  localOnly:["文件只在本机处理，不会上传","The file is processed locally and is not uploaded to an external service"],
  replace:["替换当前数据","Replace current data"],invalidHint:["支持从 Eggist 导出的 .jsonl 整库存档","Supports .jsonl saves exported from Eggist"],retryFile:["重新选择文件","Choose another file"],
  imported:["导入完成","Import complete"],importFinish:["已恢复 {n} 个项目。旧数据已备份在本机。","Restored {n} projects. Previous data has been backed up locally."],
  clearQuestion:["确定要清空本机数据吗？","Clear all local data?"],clearDescription:["这会删除 Eggist 的项目、会话与用量存档，不会删除工作目录中的项目文件。","This removes Eggist project, session, and usage records. Files in working directories are kept."],
  deletes:["将被删除","The following data will be removed"],keeps:["界面语言、默认模型、Agent 平台等偏好设置会保留。","Language, default model, and agent preferences will be kept."],
  exportFirst:["先导出一份存档？","Export a save first?"],backupHint:["建议先备份。清空时也会自动保留一份本机备份。","Export a backup first. A local backup is also kept when clearing data."],
  destructive:["此操作会清空当前应用数据","This clears the current application data"],busy:["仍有工作执行，请完成或停止后再操作。","Work is still running. Finish or stop it before replacing data."],
  nearFull:["空间快满了，建议先导出存档","Storage is almost full. Export a save first."],saving:["正在保存…","Saving…"],
  badJson:["文件不是有效的 Eggist JSONL 整库存档。","Invalid Eggist JSONL archive."],
  saveFailed:["保存失败，偏好设置未更改","Save failed. Preferences have not been changed."],restored:["完成后会重新加载页面。","The page will reload when complete."],
 };
 const tr=(key,args={})=>{let text=(copy[key]||[key,key])[language()==="en"?1:0];for(const [k,v]of Object.entries(args))text=text.replaceAll("{"+k+"}",v);return text;};
 const esc=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
 const ico=name=>'<svg aria-hidden="true"><use href="#i-'+name+'"/></svg>';
 const bytes=n=>!Number.isFinite(n)?"—":n>=1024*1024?(n/1024/1024).toFixed(1)+" MB":(n/1024).toFixed(1)+" KB";
 let dialog=null,screen="main",menu=null,models=[],health=null,storage=null,preview=null,fileInfo=null,busy=false,notice="",lastFocus=null,checking=false;
 let probeVersion=0,translatePending=false,observer=null;
 const originals=new WeakMap();
 const staticUI={"首页":"Home","项目":"Projects","白板":"Board","对话":"Chat","成果库":"Results","工作区":"Workspace","双栏":"Split view","设置":"Settings","已用":"Used","刷新 Codex 额度和工作记录":"Refresh Codex usage and work records","已保存到本机":"Saved locally","已保存到本地":"Saved locally","新建项目":"New project","新建对话":"New chat","发送 (Enter)":"Send (Enter)","收起侧栏":"Collapse sidebar","展开侧栏":"Expand sidebar","查找 IDEA":"Find an idea","查找 IDEA ⌘F":"Find an idea ⌘F","选择":"Select","抓手":"Pan","放大":"Zoom in","缩小":"Zoom out","撤销":"Undo","重做":"Redo","今天我们要调研些什么？":"What would you like to explore?","描述这项工作…":"Describe this task…","开始工作":"Start work","项目内修改":"Project changes","只读":"Read only","选择工作项目":"Choose a work project","工作内容":"Work prompt","暂无项目":"No projects","今天，想探索什么？":"What would you like to explore today?"};
 function translateApp(){
  if(!root.document)return;
  document.documentElement.lang=language();
  const targets=document.querySelectorAll(".side-nav,.project-child,.topbar,.board-controls,#save-text,.sidebar-foot,.sidebar-open-button,#dock,.chat-empty h1,#wb-composer");
  for(const target of targets){
   const walker=document.createTreeWalker(target,NodeFilter.SHOW_TEXT);
   while(walker.nextNode()){
    const n=walker.currentNode;if(n.parentElement?.closest(".p-name,#crumb>b,.project-thread,.m-name,.wb-path,.user-name,[contenteditable],.card,.msg,.wb-detail"))continue;
    const raw=n.textContent.trim(),source=originals.get(n)||(Object.hasOwn(staticUI,raw)?raw:null);if(!source)continue;
    originals.set(n,source);const next=language()==="en"?staticUI[source]:source;if(n.textContent!==next)n.textContent=next;
   }
  }
  for(const el of document.querySelectorAll("button[aria-label],button[title],textarea[placeholder],input[type=search][placeholder]")){
   if(el.closest(".egg-settings,.card,.project-thread"))continue;
   for(const attr of ["aria-label","title","placeholder"]){const raw=el.getAttribute(attr);if(!raw)continue;el._eggI18n ||= {};const source=el._eggI18n[attr]||(Object.hasOwn(staticUI,raw)?raw:null);if(source){el._eggI18n[attr]=source;const next=language()==="en"?staticUI[source]:source;if(raw!==next)el.setAttribute(attr,next);}}
  }
 }
 function translateSoon(){if(translatePending)return;translatePending=true;queueMicrotask(()=>{translatePending=false;translateApp();});}
 function get(){return {...value};}
 async function set(patch){
  if(busy)return;busy=true;render();
  const old={...value};
  try{const next=await request("preferences",patch,"PUT");value={...defaults,...next};try{localStorage.setItem(KEY,JSON.stringify(value));}catch{notice=language()==="en"?"Preferences saved on this computer; browser cache is full.":"偏好已保存到本机，浏览器缓存空间不足。";}translateApp();root.dispatchEvent(new CustomEvent("eggist-preferences",{detail:get()}));}
  catch(e){value=old;notice=tr("saveFailed")+" · "+e.message;}
  finally{busy=false;render();}
 }
 async function hydrate(){try{value={...defaults,...await request("preferences")};localStorage.setItem(KEY,JSON.stringify(value));}catch{}translateSoon();return get();}
 function defaultChatSelection(fallback={}){return value.defaultChatModel?{kind:"chat",provider:"deepseek",modelId:value.defaultChatModel,effort:null}:fallback;}
 function payload(){
  return {dataVersion:2,storageEpoch:Store.state.storageEpoch,projects:Store.snapshotProjects(),activeProjectId:Store.state.activeProjectId,usage:structuredClone(Store.state.usage),notifications:structuredClone(Store.state.notifications),modelId:Store.state.modelId,aiSelection:Store.state.aiSelection,savedAt:new Date().toISOString()};
 }
 function isBusy(){return !!Store.state.generating||Store.state.projects.some(p=>p.board.cards.some(c=>c.work?.runId||c.aiBinding?.runId||c.messages?.some(m=>m.pending)));}
 async function flush(){if(isBusy())throw Error(tr("busy"));return await Store.flush();}
 async function probe(){
  const version=++probeVersion;checking=true;render();
  const result=await Promise.allSettled([Api.listModels(),fetch(base+"/work-projects/health",{cache:"no-store",signal:AbortSignal.timeout(20000)}).then(r=>r.json()),request("storage")]);
  if(version!==probeVersion)return;
  models=result[0].status==="fulfilled"&&result[0].value.status==="ready"?result[0].value.data:[];
  health=result[1].status==="fulfilled"?result[1].value:{connected:false};
  storage=result[2].status==="fulfilled"?result[2].value:null;
  checking=false;render();
 }
 function button(label,action,cls="",icon=""){return '<button type="button" data-setting-action="'+action+'" class="es-button '+cls+'"'+(busy?" disabled":"")+'>'+(icon?ico(icon):"")+esc(label)+'</button>';}
 function field(title,subtitle,control,cls=""){return '<div class="es-row '+cls+'"><div class="es-row-text"><strong>'+esc(title)+'</strong>'+(subtitle||"")+'</div>'+control+'</div>';}
 function subtitle(text,kind=""){return '<small class="es-sub '+kind+'">'+esc(text)+'</small>';}
 function dropdown(kind,text,disabled=false){return '<div class="es-dropdown-host"><button type="button" class="es-select" data-setting-menu="'+kind+'" aria-expanded="'+(menu===kind)+'" aria-label="'+esc(tr(kind))+'"'+(disabled||busy?" disabled":"")+'><span>'+esc(text)+'</span>'+ico("chevron-down")+'</button>'+(menu===kind?options(kind):"")+'</div>';}
 function options(kind){
  const choices=kind==="language"?[["system",tr("system")],["zh-CN","简体中文"],["en","English"]]:kind==="model"?models.map(m=>[m.id,m.name||m.id]):[["chatgpt","ChatGPT",!health?.connected],["codex","Codex",!health?.connected]];
  const selected=kind==="language"?value.language:kind==="model"?(value.defaultChatModel||Store.state.modelId||models[0]?.id):value.defaultAgent;
  return '<div class="es-options" role="menu" aria-label="'+esc(tr(kind))+'">'+choices.map(([id,label,disabled])=>'<button type="button" role="menuitemradio" aria-checked="'+(selected===id)+'" data-setting-choice="'+kind+'" data-value="'+esc(id)+'"'+(disabled?" disabled":"")+'>'+esc(label)+(selected===id?ico("check"):disabled?'<small>'+esc(tr("needsLogin"))+'</small>':"")+'</button>').join("")+(kind!=="language"?'<div class="es-menu-line"></div>'+button(tr("refresh"),"recheck","","refresh"):"")+'</div>';
 }
 let chatGPTChannel=null,chatGPTMessage="",chatGPTError=false,channelVersion=0;
 function chatGPTField(){
  if(!root.eggistDesk?.chatGPTTarget)return "";
  const en=language()==="en",title=en?"Open ChatGPT with":"ChatGPT 打开方式";
  const choices=[["stable",en?"Stable":"正式版"],["beta",en?"Beta":"Beta 版"]];
  const buttons=choices.map(([key,label])=>'<button type="button" data-setting-action="target-'+key+'" aria-pressed="'+(chatGPTChannel===key)+'"'+(busy?' disabled':'')+'>'+label+'</button>').join("");
  const test='<button type="button" data-setting-action="target-test"'+(busy||!chatGPTChannel?' disabled':'')+'>'+(en?'Test opening':'测试打开')+'</button>';
  const hint=en?"Applies to new and existing chats.":"新建和打开对话时使用。";
  const detail='<small class="es-sub">'+hint+' '+test+'</small>'+(chatGPTMessage?'<small role="status" class="es-sub '+(chatGPTError?'is-offline':'is-ready')+'">'+esc(chatGPTMessage)+'</small>':'');
  return field(title,detail,'<div class="es-chatgpt-choice" role="group" aria-label="'+title+'">'+buttons+'</div>',"es-chatgpt");
 }
 async function selectChatGPT(name){
  if(busy)return;
  busy=true;menu=null;chatGPTMessage="";chatGPTError=false;++channelVersion;render();
  try{
   if(name==="target-test"){
    await root.eggistDesk.open("codex://threads/new");
    chatGPTMessage=language()==="en"?"Requested a blank chat.":"已请求打开空白对话。";
   }else{
    chatGPTChannel=await root.eggistDesk.chatGPTTarget(name.slice(7));
    chatGPTMessage=language()==="en"?"Saved for this computer.":"已保存，下次打开对话时生效。";
   }
  }catch(e){
   chatGPTError=true;
   chatGPTMessage=name==="target-test"?e.message.replace(/^.*?Error: /,""):(language()==="en"?"Could not save this choice.":"未能保存，请重试。");
  }finally{busy=false;render();}
 }
 function main(){
  const chosen=models.find(m=>m.id===value.defaultChatModel);
  const modelName=chosen?.name||chosen?.id||value.defaultChatModel||models[0]?.name||models[0]?.id||tr("unselected");
  const mStatus=checking?subtitle(tr("checking")):models.length?'<small class="es-sub is-ready">● '+esc(language()==="en"?"Connected · "+models.length+" models":"已连接 · "+models.length+" 个模型")+'</small>':'<small class="es-sub is-offline">● '+esc(tr("offline"))+' · <button type="button" data-setting-action="recheck">'+esc(tr("refresh"))+'</button></small>'+subtitle(tr("offlineHint"));
  const aStatus=checking?subtitle(tr("checking")):health?.connected?'<small class="es-sub is-ready">● '+esc((value.defaultAgent==="codex"?"Codex":"ChatGPT")+" "+tr("ready"))+'</small>':'<small class="es-sub">● '+esc(tr("noAgent"))+' · <button type="button" data-setting-action="recheck">'+esc(tr("refresh"))+'</button></small>';
  let localBytes=0;try{for(let i=0;i<localStorage.length;i++){const key=localStorage.key(i);if(key.startsWith("eggist"))localBytes+=(key.length+(localStorage.getItem(key)||"").length)*2;}}catch{}
  const nearFull=localBytes>4*1024*1024;
  const localRight='<div class="es-storage-state">'+(!nearFull?'<span class="es-badge '+(storage?.exists?"is-green":"")+'">'+ico("check")+esc(tr(storage?.exists?"saved":"browser"))+'</span>':'')+'<span>'+esc(bytes(nearFull?localBytes:storage?.exists?storage.bytes:new Blob([JSON.stringify(payload())]).size))+(nearFull?" / ~5 MB":"")+'</span></div>';
  return '<div class="es-groups"><section><p class="es-label">'+esc(tr("general"))+'</p><div class="es-card">'+chatGPTField()+field(tr("language"),"",dropdown("language",value.language==="system"?tr("system"):value.language==="en"?"English":"简体中文"))+'</div></section>'+
   '<section><p class="es-label">AI</p><div class="es-card">'+(root.eggistSetup?field(language()==='en'?'AI connections':'AI 连接','',button(language()==='en'?'Configure':'配置','connections')):'')+field(tr("model"),mStatus,dropdown("model",modelName,checking||!models.length))+field(tr("agent"),aStatus,dropdown("agent",health?.connected?(value.defaultAgent==="codex"?"Codex":"ChatGPT"):tr("unselected"),checking||!health?.connected))+'</div><p class="es-note">'+esc(tr("effect"))+'</p></section>'+
   '<section><p class="es-label">'+esc(tr("data"))+'</p><div class="es-card">'+field(tr("local"),nearFull?subtitle(tr("nearFull")):"",localRight)+(nearFull?'<div class="es-meter"><span style="width:'+Math.min(100,localBytes/(5*1024*1024)*100)+'%"></span></div>':'')+
   (storage?.sessions?.length?field(tr("native"),subtitle(tr("nativeHint"))+'<select aria-label="'+esc(tr("native"))+'" id="es-native" style="width:100%;max-width:290px">'+storage.sessions.map(n=>'<option value="'+esc(n)+'">'+esc(n.slice(8,27).replace('T',' ')+' · '+n.slice(-14,-6))+'</option>').join('')+'</select>',button("JSONL","native")):"")+
   field(tr("export"),subtitle(tr("exportHint")),button(tr("exportButton"),"export","","download"))+field(tr("import"),subtitle(tr("importHint")),button(tr("choose"),"choose","","file-import"))+
   field(tr("clear"),subtitle(tr("clearHint")),button(tr("clearButton"),"clear","is-danger","trash"))+'</div></section></div>';
 }
 function countsHTML(counts){return '<div class="es-card es-counts">'+[["projects","projects"],["usage","usage"],["notifications","notifications"]].map(([name,key])=>field(tr(name),"",'<span>'+Number(counts?.[key]||0)+(language()==="en"?"":key==="projects"?" 个":" 条")+'</span>')).join("")+'</div>';}
 function importScreen(){
  const bad=screen==="invalid";
  const meta=fileInfo||{};
  return '<div class="es-file-card">'+ico("file")+'<div><strong>'+esc(meta.name||"save.jsonl")+'</strong><small>'+esc(preview?.exportedAt?new Date(preview.exportedAt).toLocaleString(language()):"")+(preview?.exportedAt?' · ':"")+esc(bytes(meta.size||preview?.bytes||0))+(preview?.version?' · Eggist '+esc(preview.version):"")+'</small></div><span class="es-badge '+(bad?"is-red":"is-green")+'">'+esc(tr(bad?"invalid":"valid"))+'</span></div>'+
   (bad?'<div class="es-callout is-red" role="alert">'+esc(notice)+'</div>':'<p class="es-label es-import-label">'+esc(tr("replaces"))+'</p>'+countsHTML(preview?.counts)+'<div class="es-callout">'+esc(tr("backup"))+'</div>');
 }
 function clearScreen(){
  return '<div class="es-clear-warning"><strong>'+esc(tr("clearQuestion"))+'</strong><p>'+esc(tr("clearDescription"))+'</p></div><p class="es-label">'+esc(tr("deletes"))+'</p>'+countsHTML(storage?.counts)+'<div class="es-callout">'+esc(tr("keeps"))+'</div><div class="es-card es-export-first">'+field(tr("exportFirst"),subtitle(tr("backupHint")),button(tr("export"),"export","","download"))+'</div>';
 }
 function render(){
  if(!dialog?.open)return;
  const oldBody=dialog.querySelector(".es-body"),scroll=oldBody?.scrollTop||0;
  const active=document.activeElement,focusMenu=dialog.contains(active)?active.dataset.settingMenu||active.dataset.settingChoice:null,focusAction=dialog.contains(active)?active.dataset.settingAction:null;
  const title=screen==="main"?tr("settings"):screen==="clear"?tr("clear"):tr("importTitle");
  let content=screen==="main"?main():screen==="clear"?clearScreen():screen==="import"||screen==="invalid"?importScreen():'<div class="es-success"><span>'+ico("check")+'</span><h2>'+esc(tr("imported"))+'</h2><p>'+esc(tr("importFinish",{n:preview?.counts.projects||0}))+'</p></div>';
  const footerText=screen==="main"||screen==="success"?tr("footer"):screen==="clear"?tr("destructive"):screen==="invalid"?tr("invalidHint"):tr("localOnly");
  const actions=screen==="main"?button(tr("done"),"close","is-primary"):screen==="success"?button(tr("done"),"finish-import","is-primary"):screen==="clear"?button(tr("cancel"),"back")+button(tr("clear"),"confirm-clear","is-danger-solid"):screen==="invalid"?button(tr("back"),"back")+button(tr("retryFile"),"choose","is-primary","file-import"):button(tr("cancel"),"back")+button(tr("replace"),"confirm-import","is-primary");
  dialog.innerHTML='<header class="es-header">'+(screen!=="main"&&screen!=="success"?'<button type="button" class="es-back" data-setting-action="back" aria-label="'+esc(tr("back"))+'">'+ico("chevron-left")+'</button>':"")+'<h1 id="egg-settings-title">'+esc(title)+'</h1><button type="button" class="es-close" data-setting-action="close" aria-label="'+esc(tr("close"))+'">'+ico("x")+'</button></header><div class="es-body">'+content+(notice&&screen!=="invalid"?'<div class="es-notice" role="status">'+esc(notice)+'</div>':'')+'</div><footer class="es-footer"><small>'+esc(footerText)+'</small><div>'+actions+'</div></footer><input type="file" accept=".jsonl,application/x-ndjson" class="es-file-input" hidden>';
  dialog.querySelector(".es-body").scrollTop=scroll;
  if(focusMenu)dialog.querySelector('[data-setting-menu="'+focusMenu+'"]')?.focus({preventScroll:true});
  else if(focusAction)dialog.querySelector('[data-setting-action="'+focusAction+'"]')?.focus({preventScroll:true});
  const input=dialog.querySelector(".es-file-input");input.onchange=()=>{const f=input.files[0];input.value="";if(f)readFile(f);};
 }
 async function readFile(file){
  if(busy)return;menu=null;fileInfo={name:file.name,size:file.size};preview=null;notice="";busy=true;
  try{
   await flush();
   const r=await fetch(base+"/settings/import/preview",{method:"POST",headers:{"Content-Type":"application/x-ndjson"},body:file});
   const data=await r.json();
   if(!r.ok)throw Error(tr("badJson"));
   Store.prepareSnapshot(data.state);delete data.state;preview=data;screen="import";
  }catch(e){screen="invalid";notice=errorText(e.message);}
  finally{busy=false;render();}
 }
 async function exportSave(){
  if(busy)return;busy=true;menu=null;notice="";render();
  try{
   await flush();
   const response=await fetch(base+"/settings/export",{method:"POST",cache:"no-store"});
   if(!response.ok)throw Error((await response.json()).message);
   const blob=await response.blob();
   const a=document.createElement("a"),url=URL.createObjectURL(blob);
   a.href=url;a.download="eggist-save-"+new Date().toISOString().slice(0,10)+".jsonl";document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);
   notice=tr("exported");
  }catch(e){notice=tr("exportError")+" · "+e.message;}finally{busy=false;render();}
 }
 async function action(name){
  if(name.startsWith("target-"))return selectChatGPT(name);
  if(name==='connections'){dialog.close();root.EggistFirstRun.open();return;}
  if(name==="close"){if(busy)return;dialog.close();return;}
  if(name==="back"){if(busy)return;screen="main";menu=null;notice="";render();return;}
  if(name==="choose"){dialog.querySelector(".es-file-input").click();return;}
  if(name==="native"){
   const a=document.createElement("a");a.download=dialog.querySelector("#es-native").value;
   a.href=base+"/settings/session/"+encodeURIComponent(a.download);a.click();return;
  }
  if(name==="export")return exportSave();
  if(name==="recheck"){menu=null;return probe();}
  if(name==="clear"){menu=null;await flush();storage=await request("storage");screen="clear";notice="";render();return;}
  if(name==="finish-import"){location.reload();return;}
  if(name==="confirm-import"||name==="confirm-clear"){
   if(busy)return;if(isBusy())throw Error(tr("busy"));busy=true;render();
   try{
    // The preview revision was captured after a flush. Do not enqueue another save here.
    const result=await request(name==="confirm-import"?"import/confirm":"clear",name==="confirm-import"?{token:preview.token}:{revision:storage.revision});
    root.dispatchEvent(new Event("eggist-reset"));
    if(name==="confirm-clear"){for(const key of Object.keys(localStorage))if(key.startsWith("eggist")&&key!==KEY)localStorage.removeItem(key);}
    Store.replaceSnapshot(result.state);
    if(name==="confirm-import"){screen="success";notice="";}else location.reload();
   }finally{busy=false;render();}
  }
 }
 function open(){
  lastFocus=document.activeElement;
  if(!dialog){dialog=document.createElement("dialog");dialog.className="egg-settings";dialog.setAttribute("aria-labelledby","egg-settings-title");dialog.onclose=()=>lastFocus?.isConnected&&lastFocus.focus({preventScroll:true});dialog.addEventListener("cancel",e=>{if(busy)e.preventDefault();});document.body.append(dialog);
   dialog.addEventListener("click",e=>{
    const b=e.target.closest("[data-setting-action]"),drop=e.target.closest("[data-setting-menu]"),choice=e.target.closest("[data-setting-choice]");
    if(b){action(b.dataset.settingAction).catch(error=>{notice=error.message;render();});return;}
    if(drop){menu=menu===drop.dataset.settingMenu?null:drop.dataset.settingMenu;render();dialog.querySelector('[data-setting-menu="'+drop.dataset.settingMenu+'"]')?.focus();return;}
    if(choice){const key={language:"language",model:"defaultChatModel",agent:"defaultAgent"}[choice.dataset.settingChoice];menu=null;set({[key]:choice.dataset.value});return;}
    if(!e.target.closest(".es-dropdown-host")&&menu){menu=null;render();}
   });
   dialog.addEventListener("keydown",e=>{
    if(e.key==="Escape"&&menu){e.preventDefault();menu=null;render();}
    if(e.key==="ArrowDown"||e.key==="ArrowUp"){const options=[...dialog.querySelectorAll('.es-options button:not(:disabled)')];if(options.length){e.preventDefault();const i=options.indexOf(document.activeElement),offset=e.key==="ArrowDown"?1:-1;options[(i+offset+options.length)%options.length].focus();}}
   });
  }
  screen="main";menu=null;notice="";chatGPTMessage="";chatGPTError=false;
  if(root.eggistDesk?.chatGPTTarget){
   const n=++channelVersion;
   root.eggistDesk.chatGPTTarget().then(v=>{if(n===channelVersion){chatGPTChannel=v;render();}})
    .catch(()=>{if(n===channelVersion){chatGPTError=true;chatGPTMessage=language()==="en"?"Choose a version to repair this setting.":"请选择版本以修复打开方式。";render();}});
  }
  dialog.showModal();render();dialog.querySelector(".es-body").scrollTop=0;probe();
 }
 root.AppPreferences={get,set,language,tr,defaultChatSelection,hydrate,translateApp};
 root.AppSettings={open,probe};
 let storageCheck=null;
 window.addEventListener("eggist-disk-saved",()=>{if(!dialog?.open||storageCheck)return;storageCheck=request("storage").then(data=>{storage=data;render();}).catch(()=>{}).finally(()=>storageCheck=null);});
 document.addEventListener("DOMContentLoaded",()=>{
  observer=new MutationObserver(translateSoon);observer.observe(document.body,{subtree:true,childList:true});
  translateSoon();
 });
})(globalThis);
