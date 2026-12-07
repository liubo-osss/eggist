/* Current official-window mirror. UI text stays in memory; it is never persisted in Eggist history. */
(function(){
 'use strict';
 function mount(root,base=''){
  if(root.querySelector('.codex-window'))return;
  const launcher=document.createElement('button');launcher.type='button';launcher.className='codex-btn codex-window-launch';launcher.textContent='联动官方窗口';
  (root.querySelector('.codex-rail-head')||root).append(launcher);
  const panel=document.createElement('section');panel.className='codex-window';panel.hidden=true;
  panel.innerHTML='<header class="codex-window-head"><div><h2>官方窗口联动</h2><p id="codex-window-title">连接官方客户端当前打开的聊天</p></div><div class="codex-window-actions"><button type="button" class="codex-btn" data-window="attach">连接当前聊天</button><button type="button" class="codex-btn ghost" data-window="back">返回会话</button></div></header><div id="codex-window-status" role="status">请先在官方客户端打开目标聊天，再连接。</div><div id="codex-window-transcript" class="codex-transcript" aria-label="官方聊天内容"></div><form id="codex-window-composer" class="codex-composer"><textarea id="codex-window-input" aria-label="发给官方 Codex" rows="2" placeholder="连接后，在这里输入…" spellcheck="false"></textarea><div class="codex-composer-bar"><span id="codex-window-sync" aria-live="polite">未连接</span><div class="codex-composer-actions"><button type="button" class="codex-btn ghost" data-window="stop" hidden>停止</button><button type="submit" class="codex-btn primary">发送</button></div></div></form>';
  root.append(panel);
  const main=document.createElement('div');main.className='codex-window-main';while(panel.firstChild)main.append(panel.firstChild);panel.append(main);
  const rail=document.createElement('aside');rail.className='codex-project-rail';rail.hidden=true;
  rail.innerHTML='<div class="codex-project-heading"><strong></strong><button type="button" class="codex-mini-btn" data-project="new" title="在官方项目中开始新聊天"><svg aria-hidden="true"><use href="#i-plus"></use></svg></button></div><p class="codex-project-root"></p><div class="codex-project-threads"></div><div class="codex-project-foot">同一官方项目 · 同一聊天记录</div>';
  panel.prepend(rail);
  const conflict=document.createElement('div');conflict.className='codex-window-conflict';conflict.hidden=true;
  conflict.innerHTML='<p>两端草稿发生冲突，本地文字已保留。请选择要继续使用的内容。</p><pre></pre><button type="button" class="codex-btn" data-window="local">使用本地草稿</button> <button type="button" class="codex-btn" data-window="official">使用官方草稿</button>';
  main.insertBefore(conflict,panel.querySelector('form'));
  const find=s=>panel.querySelector(s),input=find('textarea'),form=find('form'),transcript=find('#codex-window-transcript'),status=find('#codex-window-status'),sync=find('#codex-window-sync'),send=form.querySelector('[type=submit]'),stop=find('[data-window=stop]'),attach=find('[data-window=attach]');
  let state={connected:false,version:-1,revision:0,messages:[]},owner='',source,composing=false,dirty=false,writing=null,submitting=false,connecting=false,timer=0,error='',transport=true,baseRevision=0,blocked=false,uncertain=false,generation=0;
  let activeProject=null,activeThread='',history=[],latestHistoryStatus='',projectThreads=[],projectTimer=0,projectFetching=false,renderMode='',pendingRender=false,stopping=false,stoppedByUs=false;
  const drafts=new Map();
  const draftKey=()=>activeProject?activeProject.id+':'+(activeThread||'new'):'';
  function rememberDraft(){const key=draftKey();if(!key)return;drafts.set(key,input.value);try{if(input.value)sessionStorage.setItem('eggist.officialDraft.'+key,input.value);else sessionStorage.removeItem('eggist.officialDraft.'+key);}catch{}}
  function clearDraft(){const key=draftKey();if(!key)return;drafts.delete(key);try{sessionStorage.removeItem('eggist.officialDraft.'+key);}catch{}}
  function restoredDraft(){const key=draftKey();try{return drafts.get(key)??sessionStorage.getItem('eggist.officialDraft.'+key)??'';}catch{return drafts.get(key)||'';}}
  async function read(action,params={}){const r=await fetch(base+'/codex/window/'+action+'?'+new URLSearchParams(params),{cache:'no-store',signal:AbortSignal.timeout(20000)});const d=await r.json();if(!r.ok)throw Object.assign(new Error(d.message||'官方项目读取失败'),{code:d.code});return d;}
  const busy=()=>connecting||submitting||!!writing||composing;
  function show(){root.querySelector('#codex-shell')?.setAttribute('hidden','');panel.hidden=false;launcher.hidden=true;rail.hidden=!activeProject;panel.classList.toggle('with-project',!!activeProject);controls();}
  function renderThreads(){
   rail.querySelector('strong').textContent=activeProject?.name||'';rail.querySelector('.codex-project-root').textContent=(activeProject?.roots||[]).map(r=>r.path).join(' · ');
   const list=rail.querySelector('.codex-project-threads'),signature=JSON.stringify([projectThreads,activeThread]);if(list.dataset.signature===signature)return;list.dataset.signature=signature;list.replaceChildren();
   if(!projectThreads.length){const empty=document.createElement('p');empty.className='codex-rail-empty';empty.textContent='暂无聊天';list.append(empty);}
   for(const thread of projectThreads){const b=document.createElement('button');b.type='button';b.className='codex-session'+(thread.id===activeThread?' active':'');b.textContent=thread.title;b.dataset.projectThread=thread.id;b.setAttribute('aria-current',thread.id===activeThread?'page':'false');b.addEventListener('click',()=>{if(!busy())openProject(activeProject,thread.id).catch(showError);});list.append(b);}
  }
  async function release(){source?.close();source=null;clearTimeout(timer);const binding=owner;owner='';state={connected:false,version:-1,revision:0,messages:[],draft:'',running:false};if(binding)await request('detach',{binding}).catch(()=>{});}
  async function openProject(project,threadId){
   if(busy())return;rememberDraft();const epoch=++generation;connecting=true;controls();await release();if(epoch!==generation)return;
   transcript.replaceChildren();renderMode='';pendingRender=false;activeProject=project;activeThread=threadId||'';history=[];latestHistoryStatus='';stoppedByUs=false;projectThreads=[];input.value=restoredDraft();dirty=!!input.value;blocked=false;conflict.hidden=true;uncertain=false;error='';show();
   try{projectThreads=(await read('threads',{projectId:project.id})).threads||[];if(epoch!==generation)return;
    if(threadId===undefined&&projectThreads.length){activeThread=projectThreads[0].id;input.value=restoredDraft();dirty=!!input.value;}
    renderThreads();if(activeThread){const h=await read('history',{projectId:project.id,threadId:activeThread});if(epoch!==generation)return;history=h.messages||[];latestHistoryStatus=h.latestTurn?.status||'';messages();}
   }catch(e){showError(e);connecting=false;controls();return;}
   connecting=false;await connectTarget();scheduleProject();
  }
  async function refreshProject(){
   if(projectFetching||!activeProject||panel.hidden)return;const epoch=generation,p=activeProject.id,t=activeThread;projectFetching=true;
   try{const result=await read('threads',{projectId:p});if(epoch!==generation)return;projectThreads=result.threads||[];renderThreads();if(t){const h=await read('history',{projectId:p,threadId:t});if(epoch!==generation||t!==activeThread)return;history=h.messages||[];latestHistoryStatus=h.latestTurn?.status||'';messages();controls();}}
   catch(e){if(epoch===generation){error=e.message;controls();}}finally{projectFetching=false;}
  }
  function scheduleProject(){clearTimeout(projectTimer);if(activeProject&&!panel.hidden)projectTimer=setTimeout(()=>refreshProject().finally(scheduleProject),1500);}
  async function discover(){
   let button=root.querySelector('.codex-official-project');if(!button){button=document.createElement('button');button.type='button';button.className='codex-official-project';const old=root.querySelector('#codex-sessions');if(old)old.before(button);else (root.querySelector('#codex-shell')||root).append(button);}
   button.disabled=true;button.textContent='正在读取官方项目…';
   try{const {projects=[]}=await read('projects');let saved='';try{saved=localStorage.getItem('eggist.officialProjectId')||'';}catch{}
    const targets=saved&&projects.some(p=>p.id===saved)?projects.filter(p=>p.id===saved):projects.filter(p=>p.name==='eggist测试联动');
    if(targets.length!==1)throw new Error(targets.length?'官方存在同名项目，请重命名后重试':'未找到 eggist测试联动，请确认官方客户端项目后重试');const project=targets[0];button.dataset.officialProject=project.id;
    try{localStorage.setItem('eggist.officialProjectId',project.id);}catch{}
    const label=document.createElement('span');label.textContent=project.name;button.innerHTML='<svg aria-hidden="true"><use href="#i-folder"></use></svg>';button.append(label);button.onclick=()=>openProject(project).catch(showError);button.title='打开同一官方项目';button.disabled=false;
   }catch(e){button.disabled=false;button.textContent='官方项目未连接 · 重试';button.title=e.message;button.onclick=()=>discover();}
  }
  async function request(action,args={}){
   const response=await fetch(base+'/codex/window/'+action,{method:'POST',headers:{'Content-Type':'application/json','X-Eggist-Window':'1'},body:JSON.stringify(args),signal:AbortSignal.timeout(30000)});
   const data=await response.json();if(!response.ok)throw Object.assign(new Error(data.message||'窗口联动失败'),{code:data.code});return data;
  }
  const ready=()=>state.connected&&state.binding===owner&&transport;
  function controls(){
   const connected=ready();
   const writable=connected&&state.canWrite!==false;
   input.disabled=!writable;input.readOnly=submitting;send.disabled=!writable||state.running||state.historyPending||submitting||connecting||composing||blocked||uncertain||!input.value.trim();stop.hidden=!connected||!state.running;stop.disabled=submitting||stopping;
   attach.disabled=connecting||submitting||!!writing;find('[data-window=back]').disabled=connecting||submitting||!!writing;attach.textContent=connecting?'正在连接…':uncertain?'核实后重新连接':activeProject?'连接官方聊天':'连接当前聊天';
   rail.querySelector('[data-project=new]').disabled=busy();for(const b of rail.querySelectorAll('[data-project-thread]'))b.disabled=busy();
   const idle=stoppedByUs||latestHistoryStatus==='interrupted'?'已停止':latestHistoryStatus==='failed'?'官方任务失败，请查看客户端':latestHistoryStatus==='completed'?'本轮已完成':'已连接，同步当前官方聊天';
   status.textContent=error||state.error?.message||(connected?(stopping?'正在停止官方任务…':state.readOnlyReason||(state.running?'官方正在生成':state.historyPending?'官方记录正在更新，草稿已保留':idle)):'请先在官方客户端打开目标聊天，再连接。');
   status.classList.toggle('has-error',!!(error||state.error));
   sync.textContent=!connected?'未连接':blocked?'草稿冲突':writing||dirty?'同步中…':pendingRender?'有新输出，滚动到底部查看':'已同步';
  }
  function makeBlock(block){
   let node;
   if(block.type==='note'){node=document.createElement('p');node.className='codex-window-note';node.textContent=block.text||'';node.title='这段输出尚未保存在官方记录中；本次 Eggist 服务关闭后可能无法恢复，可先复制保留。';}
   else if(block.type==='markdown'&&window.CodexRichText)node=CodexRichText.render(block.text||'');
   else if(block.type==='code'){node=document.createElement('pre');node.className='codex-window-code';node.textContent=block.text||'';}
   else if(block.type==='table'&&Array.isArray(block.rows)&&block.rows.length){node=document.createElement('div');node.className='codex-window-table';const table=document.createElement('table');for(const [i,row]of block.rows.entries()){const tr=document.createElement('tr');for(const cell of row){const td=document.createElement(i===0?'th':'td');td.textContent=cell;tr.append(td);}table.append(tr);}node.append(table);}
   else{node=document.createElement('div');node.className='codex-window-'+(block.type==='list'?'list':'paragraph');node.textContent=block.text||'';}
   node.dataset.windowBlock=block.id;node.dataset.signature=JSON.stringify(block);return node;
  }
  const messageText=m=>m.logicalText??m.text??(m.blocks||[]).map(b=>b.text||'').join('\n');
  function displayMessages(){
   const live=state.messages||[];if(!activeProject||!history.length)return live;
   const canonical=history.map(m=>({...m,blocks:[...(m.persisted===false?[{id:m.id+'-source',type:'note',text:'停止前的实时输出 · 官方记录未保存（本次运行内保留）'}]:[]),...(m.role==='tool'?[{id:m.id+'-status',type:'paragraph',text:(m.kind==='files'?'文件操作':m.kind==='command'?'命令':m.kind==='reasoning'?'思考摘要':'执行信息')+(m.status==='failed'?' · 失败':m.status==='completed'?' · 完成':m.status==='inProgress'?' · 进行中':'')}]:[]),...(m.format==='window'?(m.blocks||[]).map(b=>({...b,id:m.id+':'+b.id})):[{id:m.id+'-body',type:m.format==='markdown'?'markdown':m.role==='tool'?'code':'paragraph',text:m.text}])]}));
   let at=-1;for(let i=live.length-1;i>=0;i--)if(live[i].role==='user'){at=i;break;}
   if(at<0||state.liveNativeUserId!==live[at].id||!state.liveUserCanonicalId)return state.running?live:canonical;
   const match=canonical.findIndex(m=>m.id===state.liveUserCanonicalId);
   if(match>=0){if(!state.running&&canonical.slice(match+1).some(m=>m.role==='assistant'))return canonical;return [...canonical.slice(0,match),...live.slice(at)];}
   return [...canonical,...live.slice(at)];
  }
  function messages(){
   const selection=getSelection(),selecting=selection&&!selection.isCollapsed&&transcript.contains(selection.anchorNode);
   const bottom=transcript.scrollHeight-transcript.scrollTop-transcript.clientHeight<80&&!selecting;
   const displayed=displayMessages(),mode=displayed===state.messages?'native':'canonical';
   if(selecting||(transcript.children.length&&!bottom&&renderMode&&mode!==renderMode)){pendingRender=true;return;}pendingRender=false;renderMode=mode;
   const old=new Map([...transcript.children].map(n=>[n.dataset.windowMessage,n]));
   let previousMessage=null;
   for(const message of displayed){
    let node=old.get(message.id);if(!node){node=document.createElement('article');node.dataset.windowMessage=message.id;node.className='codex-window-message '+(message.role==='user'?'user':message.role==='tool'?'tool':'assistant');transcript.append(node);}old.delete(message.id);
    const existing=new Map([...node.children].map(n=>[n.dataset.windowBlock,n]));
    let previous=null;
    for(const block of message.blocks||[]){let el=existing.get(block.id);existing.delete(block.id);const signature=JSON.stringify(block);if(!el){el=makeBlock(block);}else if(el.dataset.signature!==signature){const replacement=makeBlock(block);el.replaceWith(replacement);el=replacement;}if(el.previousElementSibling!==previous||el.parentElement!==node)node.insertBefore(el,previous?previous.nextSibling:node.firstChild);previous=el;}
    for(const el of existing.values())el.remove();
    if(node.previousElementSibling!==previousMessage||node.parentElement!==transcript)transcript.insertBefore(node,previousMessage?previousMessage.nextSibling:transcript.firstChild);previousMessage=node;
   }
   for(const el of old.values())el.remove();if(bottom)transcript.scrollTop=transcript.scrollHeight;
  }
  transcript.addEventListener('scroll',()=>{if(pendingRender&&transcript.scrollHeight-transcript.scrollTop-transcript.clientHeight<80){messages();controls();}},{passive:true});
  document.addEventListener('selectionchange',()=>{if(pendingRender&&!panel.hidden&&getSelection()?.isCollapsed){messages();controls();}});
  function apply(next,{force=false}={}){
   if(!force&&next.version<state.version)return;
   if(owner&&next.binding&&next.binding!==owner){error='连接已被另一个页面更新，请重新连接';state={...state,connected:false};controls();return;}
   state=next;if(activeProject&&next.projectId===activeProject.id&&next.threadId&&!activeThread){const old=draftKey();try{sessionStorage.removeItem('eggist.officialDraft.'+old);}catch{}drafts.delete(old);activeThread=next.threadId;refreshProject().catch(()=>{});}
   find('#codex-window-title').textContent=activeProject?activeProject.name+' / '+(next.chatTitle||projectThreads.find(t=>t.id===activeThread)?.title||'新聊天'):next.title||'连接官方客户端当前打开的聊天';
   if(ready()&&!dirty&&!writing&&!composing&&typeof next.draft==='string'&&input.value!==next.draft){const a=input.selectionStart,b=input.selectionEnd;input.value=next.draft;input.setSelectionRange(Math.min(a,input.value.length),Math.min(b,input.value.length));}
   if(ready()&&!dirty&&!writing&&!composing&&next.draft===''&&input.value==='')clearDraft();
   if(blocked)conflict.querySelector('pre').textContent='官方草稿：\n'+(state.draft||'（空）');
   messages();controls();
  }
  function events(){
   if(source)return;const epoch=generation,binding=owner;source=new EventSource(base+'/codex/window/events?binding='+encodeURIComponent(owner));
   source.addEventListener('snapshot',event=>{if(epoch!==generation||binding!==owner)return;try{transport=true;apply(JSON.parse(event.data));if(ready()&&dirty&&!blocked&&!composing)flush().catch(showError);}catch(e){showError(e);}});
   source.onerror=()=>{if(epoch!==generation||binding!==owner)return;transport=false;if(source?.readyState===EventSource.CLOSED){source?.close();source=null;state={...state,connected:false};error='连接已失效，请重新连接；本地草稿已保留';}else error='连接中断，草稿已保留；正在尝试恢复连接';controls();};
   source.onopen=()=>{if(epoch!==generation||binding!==owner)return;transport=true;if(error.startsWith('连接中断'))error='';controls();};
  }
  function showError(e){error=e.message||'窗口联动失败';if(e.code==='DRAFT_CONFLICT'){blocked=true;conflict.hidden=false;conflict.querySelector('pre').textContent='官方草稿：\n'+(state.draft||'（空）');}if(e.code==='SEND_UNCERTAIN')uncertain=true;if(['TARGET_CHANGED','SEND_UNCERTAIN','DRIVER_EXIT','DRIVER_TIMEOUT'].includes(e.code))state={...state,connected:false};controls();}
  function flush(){
   clearTimeout(timer);if(writing)return writing;if(!ready()||composing||blocked)return Promise.resolve();
   const epoch=generation,binding=owner;
   writing=(async()=>{while(dirty&&ready()&&!composing&&!blocked){const text=input.value;const next=await request('draft',{binding,revision:baseRevision,text,editId:crypto.randomUUID()});if(epoch!==generation||binding!==owner)return;if(state.version>next.version&&state.draft!==next.draft)throw Object.assign(new Error('官方草稿已变化，请选择要保留的内容'),{code:'DRAFT_CONFLICT'});if(input.value===text)dirty=false;else baseRevision=next.revision;apply(next);}})().finally(()=>{writing=null;controls();});controls();return writing;
  }
  function edited(){if(!dirty&&!writing)baseRevision=state.revision;dirty=true;rememberDraft();if(!blocked)error='';controls();if(!composing&&!blocked){clearTimeout(timer);timer=setTimeout(()=>flush().catch(showError),35);}}
  input.addEventListener('compositionstart',()=>{composing=true;clearTimeout(timer);controls();});input.addEventListener('compositionend',()=>{composing=false;edited();});input.addEventListener('input',edited);
  input.addEventListener('keydown',event=>{if(event.key==='Enter'&&!event.shiftKey&&!event.isComposing&&!composing){event.preventDefault();form.requestSubmit();}});
  form.addEventListener('submit',async event=>{
   event.preventDefault();if(submitting||composing||blocked||uncertain||!ready()||state.running||state.historyPending||!input.value.trim())return;
   submitting=true;stoppedByUs=false;error='';controls();
   const outgoing=input.value,binding=owner,epoch=generation;let dispatched=false;
   try{await flush();if(epoch!==generation||binding!==owner)return;if(!ready()||dirty||state.draft!==outgoing||input.value!==outgoing)throw Object.assign(new Error('草稿已变化，请检查后重试'),{code:'DRAFT_CONFLICT'});dispatched=true;const next=await request('send',{binding,revision:state.revision,expectedText:outgoing,operationId:crypto.randomUUID()});if(epoch===generation&&binding===owner)apply(next);}
   catch(e){if(dispatched&&!['DRAFT_CONFLICT','BUSY','EMPTY_DRAFT','SEND_UNAVAILABLE','TARGET_CHANGED','INVALID_REVISION','HISTORY_PENDING','HISTORY_UNAVAILABLE','PENDING_LIMIT'].includes(e.code))e=Object.assign(new Error('消息可能已发送，请在官方窗口核实，不要重复发送'),{code:'SEND_UNCERTAIN'});showError(e);}finally{submitting=false;controls();}
  });
  stop.addEventListener('click',async()=>{if(!ready()||stopping)return;stopping=true;controls();try{const next=await request('stop',{binding:owner});apply(next);stoppedByUs=next.stopRequested===true;}catch(e){showError(e);}finally{stopping=false;controls();}});
  async function connectTarget(){
   if(connecting||submitting||writing)return;const epoch=++generation,local=input.value,preserve=dirty||blocked||(!ready()&&local.length>0);connecting=true;stoppedByUs=false;error='';controls();
   try{const next=await request('attach',activeProject?{projectId:activeProject.id,...(activeThread?{threadId:activeThread}:{})}:{});if(epoch!==generation)return;source?.close();source=null;owner=next.binding;uncertain=false;blocked=false;conflict.hidden=true;dirty=false;transport=true;apply(next,{force:true});if(preserve&&local!==next.draft){input.value=local;dirty=true;rememberDraft();baseRevision=next.revision;showError(Object.assign(new Error('本地草稿已保留，请选择继续使用的内容'),{code:'DRAFT_CONFLICT'}));}events();scheduleProject();}
   catch(e){showError(e);}finally{connecting=false;controls();}
  }
  attach.addEventListener('click',()=>connectTarget());
  launcher.addEventListener('click',()=>{if(activeProject){input.value='';dirty=false;blocked=false;conflict.hidden=true;}activeProject=null;history=[];latestHistoryStatus='';stoppedByUs=false;transcript.replaceChildren();renderMode='';pendingRender=false;show();});
  rail.querySelector('[data-project=new]').addEventListener('click',()=>openProject(activeProject,'').catch(showError));
  conflict.querySelector('[data-window=local]').addEventListener('click',()=>{if(!ready())return;blocked=false;conflict.hidden=true;error='';baseRevision=state.revision;dirty=true;flush().catch(showError);});
  conflict.querySelector('[data-window=official]').addEventListener('click',()=>{if(!ready())return;blocked=false;dirty=false;conflict.hidden=true;error='';input.value=state.draft||'';controls();});
  find('[data-window=back]').addEventListener('click',()=>{if(busy())return;rememberDraft();generation++;panel.hidden=true;root.querySelector('#codex-shell')?.removeAttribute('hidden');launcher.hidden=false;clearTimeout(projectTimer);release().catch(()=>{});});
  window.addEventListener('pagehide',()=>{rememberDraft();generation++;source?.close();clearTimeout(timer);clearTimeout(projectTimer);});controls();discover();
 }
 window.WindowMirror={mount};
})();
