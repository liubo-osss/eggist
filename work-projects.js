window.WorkProjectsUI = (() => {
  const root=()=>document.getElementById('view-work-projects');
  const escape=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const ico=id=>'<svg aria-hidden="true"><use href="#'+id+'"/></svg>';
  const date=s=>s?new Date(s).toLocaleString('zh-CN'):'尚未同步';
  let projects=[],health={connected:false},loaded=false,loading=false,error='',query='',modal=null,chosen=new Set(),busy=false,opener;
  const base=location.protocol==='file:'?'http://localhost:41783':'';
  let scope='',pending=[],directoryError='',revision=0;
  const basis={desktop:'Codex 桌面',local:'本地确认',directory:'唯一目录',official:'Codex 项目',archive:'本地存档',pending:'待确认'};
  async function api(route='',body) {
    const r=await fetch(base+'/work-projects'+route,{method:body?'POST':'GET',
      headers:body?{'Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(300000)});
    const d=await r.json();if(!r.ok)throw Error(d.message||'操作失败');return d;
  }
  const button=(action,label,primary=false,disabled=false)=>'<button type="button" data-wp="'+escape(action)+'" class="wp-button '+(primary?'primary':'')+'" '+(disabled?'disabled':'')+'>'+label+'</button>';
  const filtered=()=>projects.filter(p=>(p.name+' '+(p.roots||[p.cwd]).join(' ')).toLowerCase().includes(query.toLowerCase()));
  const same=p=>projects.filter(v=>v.name===p.name);
  function label(p){
    const peers=same(p),roots=p.roots||[p.cwd];
    if(peers.length<2)return p.name;
    const n=roots.length,similar=peers.filter(v=>(v.roots||[v.cwd]).length===n);
    return p.name+' · '+n+' 个目录'+(similar.length>1?'（'+(similar.indexOf(p)+1)+'）':'');
  }
  const expanded=new Set(), fullList=new Set(), archives=new Map();
  const projectById=id=>projects.find(p=>p.id===id);
  const rowFor=id=>root().querySelector('.wp-row[data-project="'+CSS.escape(id)+'"]');
  function more(p){
    const item=(action,label)=>'<button type="button" role="menuitem" data-wp="'+action+':'+escape(p.id)+'">'+label+'</button>';
    return '<div class="wp-more"><button type="button" class="wp-button" data-wp="more:'+escape(p.id)+'" aria-label="更多" title="更多" aria-haspopup="menu" aria-expanded="false">'+ico('i-more')+'</button>'+
      '<div class="wp-menu" role="menu" hidden>'+
      (!p.account&&!p.sourceId?item('edit','编辑项目'):'')+(p.connected?item('disconnect','解除关联'):'')+item('delete','删除本地记录')+'</div></div>';
  }
  function closeMenus(){root().querySelectorAll('.wp-more').forEach(el=>{el.querySelector('.wp-menu').hidden=true;el.querySelector('[aria-expanded]').setAttribute('aria-expanded','false');});}
  function historyHTML(p){
    if(!p.count)return '<div class="wp-note">暂无 Work 对话</div>';
    const entry=p.items?{threads:p.items}:archives.get(p.id);
    if(entry?.error)return '<div class="wp-note">'+escape(entry.error)+button('retry:'+p.id,'重试')+'</div>';
    if(!entry?.threads){
      const height=(fullList.has(p.id)?p.count:Math.min(p.count,5))*42+(p.count>5?40:0);
      return '<div class="wp-note wp-loading" role="status" style="height:'+height+'px">正在读取历史对话…</div>';
    }
    const {threads}=entry,all=fullList.has(p.id);
    if(!threads.length)return '<div class="wp-note">暂无 Work 对话</div>';
    return threads.slice(0,all?threads.length:5).map((t,i)=>{
      const time=t.updatedAt?new Date(t.updatedAt*1000):null;
      return '<button type="button" class="wp-thread" data-wp="thread:'+escape(t.id)+'" style="--order:'+Math.min(i,4)+'">'+ico('i-message')+
        '<span title="'+escape(t.title)+'">'+escape(t.title||'未命名对话')+'</span>'+(t.basis?'<small>'+(t.incomplete?'待更新':t.vault?'本地存档':basis[t.basis])+'</small>':'')+(t.archived?'<small>已归档</small>':'')+
        (time?'<time title="'+escape(date(time))+'">'+time.toLocaleDateString('zh-CN')+'</time>':'')+ico('i-chevron-right')+'</button>';
    }).join('')+(threads.length>5?button('all-threads:'+p.id,all?'收起更多':'查看全部 '+threads.length+' 条对话'):'');
  }
  function rows(){
    return filtered().map(p=>{
      const path=escape((p.roots||[p.cwd]).join(' · ')),open=expanded.has(p.id),id=escape(p.id);
      return '<article class="wp-row" data-project="'+id+'"><div class="wp-head">'+
        '<button type="button" class="wp-toggle" data-wp="toggle:'+id+'" aria-expanded="'+open+'" aria-controls="history-'+id+'">'+ico('i-chevron-right')+
        '<span class="wp-folder">'+ico('i-folder')+'</span><span class="wp-name" title="'+path+'"><b>'+escape(label(p))+'</b><small>'+path+'</small></span>'+
        '<span title="'+escape(date(p.syncedAt))+'" class="wp-status '+(p.connected&&!p.error?'ready':'')+'">'+(p.error?'同步异常':p.connected?'已关联 Codex':'仅本地')+'</span>'+
        '<span class="wp-count">'+p.count+' Work</span></button>'+
        '<button type="button" class="wp-button" data-wp="enter:'+id+'" title="进入项目" aria-label="进入项目"><span class="wp-wide">进入项目</span>'+ico('i-arrow-up-right')+'</button>'+more(p)+'</div>'+
        (same(p).length>1?'<div class="wp-peer">'+same(p).filter(q=>q!==p).map(q=>button('peer:'+q.id,'同名 · '+escape(label(q))+' · '+q.count+' Work')).join('')+'</div>':'')+
        (p.items&&(p.pending||p.count!==p.stored||same(p).length>1)?'<div class="wp-members">'+
          '<span>已归属 '+p.count+' · 本地存档 '+p.stored+'</span>'+(p.pending?button('review:'+p.id,p.pending+' 条待确认'):'')+'</div>':'')+
        (p.error?'<p class="wp-row-error">'+escape(p.error)+'</p>':'')+
        '<div class="wp-fold" id="history-'+id+'" '+(open?'':'inert')+'><div><div class="wp-history">'+(open?historyHTML(p):'')+'</div></div></div></article>';
    }).join('') || '<div class="wp-empty">'+(query?'没有匹配的项目':'暂无项目，从 Codex 导入。')+'</div>';
  }
  async function readHistory(p){
    if(!p?.count||p.items||archives.has(p.id))return;
    const entry={version:[p.generation,p.syncedAt,p.count].join('/')};
    archives.set(p.id,entry);
    try{
      const {project}=await api('/archive?id='+encodeURIComponent(p.id));
      entry.threads=Object.values(project.threads||{}).sort((a,b)=>(b.updatedAt||0)-(a.updatedAt||0));
    }catch(e){entry.error=e.message||'读取失败';}
    if(archives.get(p.id)===entry&&expanded.has(p.id)){
      const body=rowFor(p.id)?.querySelector('.wp-history');
      if(body)body.innerHTML=historyHTML(p);
    }
  }
  function toggleHistory(id,action){
    const row=rowFor(id),p=projectById(id),fold=row.querySelector('.wp-fold');
    if(action==='toggle'&&expanded.delete(id)){
      row.querySelector('.wp-toggle').setAttribute('aria-expanded','false');
      fold.inert=true;
      return;
    }
    expanded.add(id);
    if(action==='retry')archives.delete(id);
    if(action==='all-threads'&&!fullList.delete(id))fullList.add(id);
    const body=row.querySelector('.wp-history'),height=body.offsetHeight;
    body.innerHTML=historyHTML(p);
    if(action==='all-threads'){
      if(!matchMedia('(prefers-reduced-motion: reduce)').matches){
        body.animate([{height:height+'px'},{height:body.offsetHeight+'px'}],{duration:260,easing:'ease-out'});
      }
      body.querySelector('[data-wp^="all-threads:"]')?.focus({preventScroll:true});
    }
    row.querySelector('.wp-toggle').setAttribute('aria-expanded','true');
    fold.inert=false;
    readHistory(p);
  }
  function invalidateHistory(){
    for(const [id,entry] of archives){
      const p=projectById(id);
      if(!p||entry.version!==[p.generation,p.syncedAt,p.count].join('/'))archives.delete(id);
    }
  }
  function syncHistory(){
    for(const id of expanded){
      const p=projectById(id);
      if(!p){expanded.delete(id);fullList.delete(id);}
      else if(rowFor(id))readHistory(p);
    }
  }
  async function openRecord(el,project,id,previous){
    const t=(project?projectById(project)?.items:pending)?.find(v=>v.id===id);
    if(!t)return;
    if(!previous)opener=el;
    const token=modal={type:'record',id,project,previous,seen:new Set()};
    show(escape(t.title),'<small>'+basis[t.basis]+' · '+(t.stored?'本地存档':'Codex 只读')+(t.archived?' · 已归档':'')+'</small>'+
      '<div class="wp-pages"></div><p role="status" class="wp-progress"></p>',
      (previous?button('review-back','返回选择'):'')+button('next-page','下一页')+button('close','关闭'));
    await readPage(token);
  }
  function storedMessages(messages){
    return messages.map(m=>'<section class="wp-message"><b>'+(m.role==='user'?'你':'Codex')+'</b>'+
      (m.role==='user'?'<pre>'+escape(m.text||'')+'</pre>'+ContentUI.attachments(m.attachments):
        (m.parts||[]).map(part=>ContentUI.part(part,typeof mdToHtml==='function'?mdToHtml:escape)).join(''))+'</section>').join('');
  }
  async function readPage(token){
    const next=root().querySelector('[data-wp="next-page"]'),progress=root().querySelector('.wp-progress');
    if(next.disabled)return;
    next.disabled=true;progress.textContent='正在读取正文…';
    try{
      const result=await api('/record',{scope,project:token.project,id:token.id,cursor:token.cursor});
      if(modal!==token)return;
      const cursor=result.nextCursor;
      if(cursor!=null&&token.seen.has(cursor))throw Error('分页发生重复，请重新打开');
      const pages=root().querySelector('.wp-pages');
      pages.innerHTML=(result.stored?storedMessages(result.messages):result.messages.map(m=>'<section class="wp-message"><b>'+(m.role==='user'?'你':'Codex')+'</b><pre>'+escape(m.text)+'</pre></section>').join(''))||'<p>此页没有可显示的对话文本。</p>';
      if(result.rollout&&!next.parentNode.querySelector('a[download]'))next.insertAdjacentHTML('beforebegin',
        '<a class="wp-button" title="可能含本地路径和命令，分享前请检查" download href="'+base+'/settings/session/'+encodeURIComponent(result.rollout)+'">导出 Codex JSONL</a>');
      if(result.rawName&&!next.parentNode.querySelector('[data-wp=archive-raw]')){
        const save=document.createElement('button');
        save.type='button';save.className='wp-button';save.dataset.wp='archive-raw';save.textContent='导出原件';
        save.onclick=()=>window.PersonalStorage.downloadArchive({scope,id:result.sourceId,threadId:token.id,name:result.rawName}).catch(e=>{progress.textContent=e.message});
        next.before(save);
      }
      token.seen.add(cursor);token.cursor=cursor;
      next.disabled=cursor==null;
      progress.textContent='第 '+token.seen.size+' 页'+(cursor==null?' · 已读到末尾':'')+(result.savedAt?' · 存档于 '+date(result.savedAt):'');
      root().querySelector('.wp-dialog-body').scrollTop=0;
    }catch(e){if(modal===token){next.disabled=false;next.textContent='重试';progress.textContent=e.message}}
  }
  function review(el,id){
    opener=el;
    const rows=pending.filter(t=>!id||t.options.includes(id));
    drawReview({type:'review',rows,selected:new Set(),target:'',scroll:0});
  }
  function drawReview(token){
    modal=token;
    const options=projects.filter(p=>token.rows.some(t=>t.options.includes(p.id)));
    show('确认 Work 归属','<p>目录同时匹配多个项目。选中 Work，再选择一个项目。未选中的记录保留在此处。</p>'+
      '<label class="wp-select-all"><input type="checkbox" id="wp-select-pending"> 全选可确认的 Work</label>'+
      token.rows.map(t=>'<div class="wp-match"><label><input type="checkbox" data-match="'+escape(t.id)+'" '+(token.selected.has(t.id)?'checked ':'')+(t.conflict?'disabled':'')+'>'+
        '<span>'+escape(t.title)+'<small>'+(t.archived?'已归档 · ':'')+(t.updatedAt?escape(date(t.updatedAt*1000)):'')+
        (t.conflict?' · 已存在多个本地归属，请先核对':'')+'</small></span></label>'+button('inspect:'+t.id,'查看')+'</div>').join('')+
      '<label>归属项目<select class="wp-input" id="wp-target"><option value="">请选择项目</option>'+
      options.map(p=>'<option value="'+escape(p.id)+'" '+(p.id===token.target?'selected':'')+'>'+escape(label(p))+'</option>').join('')+
      '</select></label><small class="wp-target-path"></small>',button('close','取消')+button('submit-claim','核对选择',true,true));
    const inputs=[...root().querySelectorAll('[data-match]:enabled')],all=root().querySelector('#wp-select-pending'),target=root().querySelector('#wp-target');
    function update(){
      token.selected=new Set(inputs.filter(i=>i.checked).map(i=>i.dataset.match));
      all.checked=!!inputs.length&&inputs.length===token.selected.size;
      all.indeterminate=!!token.selected.size&&!all.checked;
      const selected=token.rows.filter(t=>token.selected.has(t.id));
      for(const option of target.options){
        option.disabled=!!option.value&&selected.some(t=>!t.options.includes(option.value));
        if(option.disabled&&option.selected)target.value='';
      }
      token.target=target.value;
      const path=projectById(token.target)?.roots;
      root().querySelector('.wp-target-path').textContent=path?path.join(' · '):'';
      const submit=root().querySelector('[data-wp="submit-claim"]');
      submit.disabled=!selected.length||!token.target;
      submit.textContent=selected.length?'核对 '+selected.length+' 条':'核对选择';
    }
    all.onchange=()=>{for(const i of inputs)i.checked=all.checked;update()};
    for(const input of inputs)input.onchange=update;
    target.onchange=update;update();
    const area=root().querySelector('.wp-dialog-body');
    area.scrollTop=token.scroll;area.onscroll=()=>{token.scroll=area.scrollTop};
  }
  function submitClaim(){
    const previous=modal,p=projectById(previous.target);
    if(!previous.selected.size||!p)return;
    modal={type:'claim',previous};
    show('确认归属到此项目？','<p><b>'+escape(label(p))+'</b></p><p>'+escape(p.roots.join(' · '))+'</p>'+
      '<p>只在 Eggist 记录这 '+previous.selected.size+' 条 Work 的归属。保留 Codex 原始记录，不合并项目，不复制正文。</p>',
      button('review-back','返回选择')+button('confirm-claim','确认归属',true));
  }
  async function commitClaim(){
    const {target,rows,selected}=modal.previous;
    const selection=rows.filter(t=>selected.has(t.id)).map(t=>({id:t.id,check:t.check}));
    busy=true;
    root().querySelectorAll('.wp-dialog button').forEach(b=>b.disabled=true);
    try{
      const result=await api('/confirm',{scope,project:target,selection});
      close();expanded.add(target);await load();
      rowFor(target)?.scrollIntoView({block:'nearest'});
      toast('已确认 '+result.saved+' 条 Work 的归属','i-check');
    }finally{
      busy=false;
      root().querySelectorAll('.wp-dialog button').forEach(b=>b.disabled=false);
      if(!modal)render();
    }
  }
  function openThread(el,id){
    const project=el.closest('.wp-row').dataset.project;
    if(projectById(project)?.items)return openRecord(el,project,id);
    const t=archives.get(project)?.threads?.find(t=>String(t.id)===id);
    if(!t)return;
    opener=el;modal={type:'thread'};
    const body=storedMessages(t.messages||[]);
    show(escape(t.title||'未命名对话'),'<small>'+escape(projectById(project).name)+' · 只读'+(t.archived?' · 已归档':'')+'</small>'+(body||'<p>暂无同步正文。</p>'),(t.rollout?'<a class="wp-button" title="可能含本地路径和命令，分享前请检查" download href="'+base+'/settings/session/'+encodeURIComponent(t.rollout.split('/').pop())+'">导出 Codex JSONL</a>':'<small>暂无原生文件，请重新同步</small>')+button('close','关闭'));
  }
  function render(){
    if(modal)return;
    const scroll=root().scrollTop;
    invalidateHistory();
    const checking=loading;
    const total=checking?'正在核对 Work 目录…':'全部项目 · '+projects.length;
    const status=checking?'检测中':health.connected?'已连接':'未接入';
    const detail=checking?'正在检测本机 Codex…':health.connected?'已登录 · App Server 正常':health.message||'检测本机 Codex 后导入项目';
    const refresh=busy?'正在同步…':'<span class="wp-wide">'+(health.connected?'刷新项目与 Work':'检测本机 Codex')+'</span>'+
      '<span class="wp-compact">'+(health.connected?'同步':'检测')+'</span>';
    root().innerHTML='<div class="wp-page">'+
      '<header class="wp-heading"><h1><span class="wp-wide">WORK 项目</span><span class="wp-compact">'+total+'</span></h1>'+
      '<div>'+button('import',ico('i-folder')+'从 Codex 导入',true,busy||checking)+'</div></header>'+
      '<section class="wp-connection"><span class="wp-codex"><img src="./assets/models/openai.svg" alt="ChatGPT"></span>'+
      '<div role="status"><b>Codex <span class="wp-status '+(health.connected?'ready':'')+'">'+status+'</span></b>'+
      '<small>'+escape(detail)+'</small>'+(health.version?'<small>Codex '+escape(health.version)+'</small>':'')+'</div>'+
      button('refresh',refresh,false,busy||checking)+'</section><p class="wp-error" role="status">'+escape(error)+'</p>'+
      '<div class="wp-list-heading"><b class="wp-wide">'+total+'</b><label class="wp-search">'+ico('i-search')+
      '<input id="wp-search" placeholder="搜索项目" aria-label="搜索项目" value="'+escape(query)+'"></label></div>'+
      (directoryError?'<p class="wp-error">'+escape(directoryError)+'</p>':'')+
      (!checking&&pending.length?'<div class="wp-pending">'+button('review','待确认归属 · '+pending.length+' 条 Work')+'<small>同一条 Work 仅计一次</small></div>':'')+
      '<div id="wp-rows">'+(checking?'':rows())+'</div></div>';
    root().scrollTop=scroll;
    syncHistory();
  }
  function install(list){
    if(scope!==list.scope){expanded.clear();fullList.clear();archives.clear()}
    scope=list.scope;pending=list.pending||[];
    const groups=new Map();
    for(const p of list.projects){
      if(!groups.has(p.name))groups.set(p.name,[]);
      groups.get(p.name).push(p);
    }
    projects=[...groups.values()].flatMap(group=>group.sort((a,b)=>(a.roots?.length||0)-(b.roots?.length||0)||a.id.localeCompare(b.id)));
    directoryError=list.unavailable?'暂时无法核对 Codex 桌面归属，部分 Work 未显示。':'';
  }
  async function load(){
    if(loading)return;
    const order=++revision;
    loading=true;render();
    try{
      const [list,status]=await Promise.all([api('/directory'),api('/health')]);
      if(order!==revision)return;
      if(!list.scope||!Array.isArray(list.projects))throw Error('请更新本机服务以查看 Work 目录');
      install(list);health=status;error='';loaded=true;
    }catch(e){
      if(order!==revision)return;
      const fallback=await api().catch(()=>({projects:[]}));
      install({scope:'',projects:(fallback.projects||[]).filter(p=>!p.account&&!p.sourceId)});
      health={connected:false,message:'未能核实当前账号'};error=e.message+'，请重试。';
    }finally{if(order===revision){loading=false;render()}}
  }
  function close(){
    const d=root().querySelector('dialog');if(d){d.close();d.remove();}
    modal=null;opener?.focus({preventScroll:true});
  }
  function show(title,content,footer){
    root().querySelector('dialog')?.remove();
    const d=document.createElement('dialog');d.className='wp-dialog wp-dialog-'+modal.type;
    d.innerHTML='<header><h2>'+title+'</h2>'+button('close','×',false,busy)+'</header><div class="wp-dialog-body">'+content+'</div><p class="wp-dialog-error" role="status"></p><footer>'+footer+'</footer>';
    root().append(d);d.addEventListener('cancel',e=>{e.preventDefault();if(!busy)close();});d.showModal();
  }
  function visibleCandidates(){return (modal.projects||[]).filter(p=>(p.name+' '+p.roots.join(' ')).toLowerCase().includes((modal.search||'').toLowerCase()));}
  function candidateRows(){
    return visibleCandidates().map(p=>'<label class="wp-choice "><input type="checkbox" data-key="'+p.key+'" '+(chosen.has(p.key)?'checked ':'')+'><span>'+ico('i-folder')+'</span><div><b>'+escape(p.name)+'</b><small>'+p.count+' 条已明确归属的会话'+(p.linked?' · 已关联，可补充会话':'')+(p.otherSource?' · ChatGPT 来源':'')+'</small><small>'+escape(p.roots.join(' · '))+'</small></div></label>').join('')||'<p class="wp-empty">没有匹配项目</p>';
  }
  function summary(selectionChanged=true){
    const count=chosen.size;
    if(selectionChanged)root().querySelector('.wp-dialog-error').textContent='';
    root().querySelector('#wp-summary').textContent=count?'已选 '+count+' 个项目':'';
    root().querySelector('[data-wp="confirm-import"]').disabled=!count||busy;
  }
  async function importDialog(){
    modal={type:'import',projects:[],search:''};chosen.clear();
    show('从 Codex 导入项目','<p role="status">正在查找项目与会话…</p>',button('close','取消'));
    const token=modal;
    try{
      const d=await api('/candidates');if(modal!==token)return;modal.projects=d.projects;
      show('从 Codex 导入项目','<input id="wp-candidate-search" class="wp-input" placeholder="按项目名称或本机目录查找" aria-label="查找 Codex 项目"><div class="wp-all">'+button('all','选择所有 Codex 项目',false,!d.projects.length)+'</div><div id="wp-candidates">'+candidateRows()+'</div>',
        '<span id="wp-summary" role="status"></span>'+button('close','取消')+button('confirm-import','导入',true,true));
    }catch(e){if(modal===token)root().querySelector('.wp-dialog-body').textContent=e.message;}
  }
  function resolveImportThreads(snapshot,selected){
    const threadIds=Object.fromEntries([...selected].map(key=>[key,[]]));
    const matches=new Map();
    for(const project of snapshot.projects){
      for(const thread of project.threads){
        if(thread.catalogOnly)continue;
        if(thread.ambiguous){if(selected.has(project.key))matches.set(thread.id,{rank:0,key:null});continue}
        // 未选中的已关联项目只用于核对已有归属，不能再次认领它的会话。
        if(!selected.has(project.key)&&!thread.locallyConfirmed)continue;
        const rank=thread.confirmed?2:thread.locallyConfirmed?1:0;
        const previous=matches.get(thread.id);
        if(!previous||rank>previous.rank)matches.set(thread.id,{rank,key:project.key});
        else if(rank===previous.rank&&project.key!==previous.key)previous.key=null;
      }
    }
    let ambiguous=0;
    for(const [id,{key}] of matches){
      if(key===null)ambiguous++;
      else if(selected.has(key))threadIds[key].push(id);
    }
    return {threadIds,ambiguous};
  }
  async function importProjects(el,keys){
    if(!keys.length)return;
    const dialog=el.closest('dialog'),label=el.textContent;
    const controls=dialog.querySelectorAll('button,input');
    const message=dialog.querySelector('.wp-dialog-error');
    busy=true;
    controls.forEach(control=>control.disabled=true);
    message.textContent='';
    el.textContent='正在导入…';
    let saved,ambiguous;
    try{
      const selected=new Set(keys);
      const checkKeys=modal.projects.filter(p=>selected.has(p.key)||p.linked).map(p=>p.key);
      const snapshot=await api('/preview',{keys:checkKeys});
      const resolved=resolveImportThreads(snapshot,selected);
      ambiguous=resolved.ambiguous;
      const result=await api('/import',{keys,token:snapshot.token,threadIds:resolved.threadIds});
      const sources=new Set(snapshot.projects.filter(p=>selected.has(p.key)).map(p=>p.id));
      saved=result.projects.filter(p=>sources.has(p.sourceId)&&!projects.some(old=>old.id===p.id&&old.generation===p.generation));
      projects=result.projects;
      query='';error='';
    }catch(e){
      message.textContent=e.message.replace(/请重新预览/g,'请重新导入');
    }finally{
      busy=false;
      controls.forEach(control=>control.disabled=false);
      el.textContent=label;
      summary(false);
    }
    if(saved){close();await load();imported(saved,ambiguous);window.AgentDesk?.refresh();}
  }
  const folderName=value=>value.replace(/[\\\\/]+$/,'').split(/[\\\\/]/).pop()||value;
  function folderRows(){
    const el=root().querySelector('#wp-source-folders');if(!el)return;
    el.innerHTML=modal.roots.map((r,i)=>'<div class="wp-source-row">'+ico('i-folder')+'<div><b>'+escape(folderName(r))+'</b><small title="'+escape(r)+'">'+escape(r)+'</small></div>'+
      (i===0?'<span class="wp-primary">主目录</span>':button('primary:'+i,'设为主目录'))+
      '<button class="wp-remove-folder" type="button" data-wp="remove-folder:'+i+'" aria-label="移除文件夹 '+escape(folderName(r))+'">'+ico('i-x')+'</button></div>').join('')+
      '<button type="button" class="wp-add-folder" data-wp="browse">'+ico('i-folder')+ico('i-plus')+'添加文件夹</button>';
    const save=root().querySelector('[data-wp="confirm-new"]');if(save)save.disabled=busy||!modal.roots.length;
  }
  function newDialog(project){
    modal={type:'new',id:project?.id,roots:[...(project?.roots||[])]};
    show(project?'编辑项目':'新建 WORK 项目',
      '<label class="wp-project-name">'+ico('i-folder')+'<input id="wp-new-name" maxlength="120" required aria-label="项目名称" placeholder="项目名称" value="'+escape(project?.name||'')+'"></label>'+
      '<h3 class="wp-source-title">源文件夹</h3><div id="wp-source-folders" class="wp-source-folders"></div><p class="wp-folder-hint">主目录用作项目的工作目录。</p>',
      (project?button('delete:'+project.id,'删除本地记录'):'')+button('close','取消')+button('confirm-new',project?'保存':'创建项目',true,!modal.roots.length));
    folderRows();root().querySelector('#wp-new-name').focus();
  }
  async function browse(){
    const token=modal;if(token?.type!=='new')return;
    const previousTitle=document.title;
    const ownerToken=[...crypto.getRandomValues(new Uint8Array(16))].map(n=>n.toString(16).padStart(2,'0')).join('');
    document.title='Eggist-Picker-'+ownerToken;
    busy=true;root().querySelectorAll('.wp-dialog button,.wp-dialog input').forEach(el=>el.disabled=true);
    const status=root().querySelector('.wp-dialog-error');status.textContent='';
    try{
      const d=await api('/pick-folders',{initial:modal.roots[0]||'',ownerToken});if(modal!==token||d.cancelled)return;
      for(const value of d.roots)if(!modal.roots.some(r=>r.replace(/\\/g,'/').toLowerCase()===value.replace(/\\/g,'/').toLowerCase()))modal.roots.push(value);
      const name=root().querySelector('#wp-new-name');if(!name.value.trim()&&modal.roots.length)name.value=folderName(modal.roots[0]).slice(0,120);
    }catch(e){if(modal===token)status.textContent=e.message;}
    finally{if(document.title==='Eggist-Picker-'+ownerToken)document.title=previousTitle;busy=false;if(modal===token){root().querySelectorAll('.wp-dialog button,.wp-dialog input').forEach(el=>el.disabled=false);folderRows();root().querySelector('[data-wp="browse"]').focus();}}
  }
  function imported(records,ambiguous){
    const first=records[0];if(!first)return;
    for(const p of records)rowFor(p.id)?.classList.add('wp-imported');
    rowFor(first.id)?.scrollIntoView({block:'nearest'});
    const notice=ambiguous?ambiguous+' 条历史会话待确认归属，可在 AGENT 中选择项目':'';
    if(records.length>1){toast('已导入 '+records.length+' 个 WORK 项目'+(notice?'，'+notice:''),'i-check');return;}
    modal={type:'success'};
    opener=rowFor(first.id)?.querySelector('[data-wp^="enter:"]');
    show(first.error?'项目已导入，部分内容未同步':'导入成功',
      '<div class="wp-result"><span class="wp-tile">'+ico(first.error?'i-folder':'i-check')+'</span><div><b>'+escape(first.name)+'</b><small>已保存 '+first.count+' 条历史对话</small></div></div>'+
      (notice?'<p>'+notice+'</p>':'')+(first.error?'<p class="wp-error">'+escape(first.error)+'</p>':''),
      button('close','稍后再说')+button('enter:'+first.id,'进入项目'+ico('i-arrow-up-right'),true));
  }
  async function action(el){
    const [a,...rest]=el.dataset.wp.split(':'),id=rest.join(':');
    if(a==='close'){if(!busy)close();return;}
    if(busy)return;
    if(a==='more'){
      const menu=el.nextElementSibling,opening=menu.hidden;closeMenus();
      menu.hidden=!opening;el.setAttribute('aria-expanded',String(opening));
      if(opening){
        menu.classList.remove('above');
        const bounds=root().getBoundingClientRect();
        if(menu.getBoundingClientRect().bottom>bounds.bottom-8&&el.getBoundingClientRect().top-bounds.top>menu.offsetHeight+6)menu.classList.add('above');
        menu.querySelector('button').focus();
      }
      return;
    }
    if(a==='delete'){
      const p=projects.find(p=>p.id===id);if(!p)return;
      closeMenus();opener=root().querySelector('[data-wp="more:'+id+'"]');modal={type:'delete',id};
      show('删除本地记录？','<p>将删除「'+escape(label(p))+'」及其 '+(p.stored??p.count)+' 条本地会话正文，并停止同步。此操作无法撤销。</p><p>Codex 原始会话和工程文件不受影响，之后可以重新导入。</p>',button('close','取消')+button('confirm-delete','删除本地记录',true));return;
    }
    if(a==='new'){opener=el;newDialog();return;}
    if(a==='edit'){const p=projects.find(p=>p.id===id);if(p){closeMenus();opener=root().querySelector('[data-wp="more:'+id+'"]');newDialog(p);}return;}
    if(a==='primary'||a==='remove-folder'){
      const i=Number(id);if(!Number.isInteger(i)||i<0||i>=modal.roots.length)return;
      const [value]=modal.roots.splice(i,1);if(a==='primary')modal.roots.unshift(value);
      folderRows();return;
    }
    if(a==='import'){opener=el;await importDialog();return;}
    if(a==='all'){
      for(const project of modal.projects)chosen.add(project.key);
      root().querySelectorAll('#wp-candidates input[data-key]').forEach(input=>input.checked=true);
      summary();
      return;
    }
    if(a==='confirm-import')return importProjects(el,[...chosen]);
    if(a==='browse'){await browse();return;}
    if(['toggle','retry','all-threads'].includes(a)){toggleHistory(id,a);return;}
    if(a==='thread')return openThread(el,id);
    if(a==='peer'){
      query='';expanded.add(id);render();
      const row=rowFor(id);row?.scrollIntoView({block:'start'});row?.querySelector('.wp-toggle')?.focus({preventScroll:true});return;
    }
    if(a==='review')return review(el,id);
    if(a==='inspect')return openRecord(el,'',id,modal);
    if(a==='review-back')return drawReview(modal.previous);
    if(a==='next-page')return readPage(modal);
    if(a==='archive-raw')return;
    if(a==='submit-claim')return submitClaim();
    if(a==='confirm-claim')return commitClaim();
    if(a==='enter'){
      const p=projectById(id);
      if(!p)return;
      if(p.count>p.stored){
        closeMenus();close();expanded.add(id);fullList.add(id);render();
        rowFor(id)?.scrollIntoView({block:'start'});rowFor(id)?.querySelector('.wp-thread')?.focus({preventScroll:true});return;
      }
      closeMenus();close();await window.AgentDesk.locate(id);return;
    }
    if(a==='disconnect'){
      closeMenus();
      if(!confirm('解除与 Codex 的关联并停止同步？已同步的历史对话将保留。'))return;
    }
    busy=true;el.disabled=true;
    if(a==='refresh')el.textContent='正在同步…';
    try{
      if(a==='confirm-new'){
        const name=root().querySelector('#wp-new-name').value;
        projects=(await api(modal.id?'/update':'/create',{id:modal.id,name,roots:modal.roots,primaryRoot:modal.roots[0]})).projects;
      }else if(a==='confirm-delete')projects=(await api('/delete',{id:modal.id})).projects;
      else if(a==='disconnect')projects=(await api('/disconnect',{id})).projects;
      else if(a==='refresh'){
        try{health=await api('/health');}
        catch(e){health={connected:false,message:'本机代理暂时不可达'};throw e;}
        if(health.connected)projects=(await api('/refresh',{})).projects;
        else throw Error(health.message||'Codex 未接入');
      }
      error='';busy=false;close();await load();window.AgentDesk?.refresh();
    }catch(e){
      const target=root().querySelector('.wp-dialog-error');
      if(target)target.textContent=e.message;else error=e.message;
    }finally{busy=false;el.disabled=false;if(!modal)render();}
  }
  document.addEventListener('click',e=>{if(!e.target.closest('.wp-more'))closeMenus();});
  document.addEventListener('keydown',e=>{if(e.key==='Escape'){const open=root().querySelector('.wp-more [aria-expanded="true"]');if(open){closeMenus();open.focus();e.preventDefault();}}});
  document.addEventListener('click',e=>{const el=e.target.closest('#view-work-projects [data-wp]');if(el){e.preventDefault();action(el).catch(err=>{const t=root().querySelector('.wp-dialog-error');if(t)t.textContent=err.message;else{error=err.message;render();}});}});
  document.addEventListener('input',e=>{
    if(e.target.id==='wp-search'){query=e.target.value;if(!loading){root().querySelector('#wp-rows').innerHTML=rows();syncHistory()}}
    if(e.target.id==='wp-candidate-search'){modal.search=e.target.value;root().querySelector('#wp-candidates').innerHTML=candidateRows();}
    if(e.target.matches('#wp-candidates input[data-key]')){e.target.checked?chosen.add(e.target.dataset.key):chosen.delete(e.target.dataset.key);summary();}
  });
  setInterval(async()=>{
    if(!loaded||busy||modal||loading||document.body.dataset.view!=='work-projects')return;
    const previous=projects;
    try{
      const [list,status]=await Promise.all([api('/directory'),api('/health')]);
      if(busy||modal||projects!==previous)return;
      install(list);health=status;
    }catch{if(busy||modal||projects!==previous)return;install({projects:[],scope:''});health={connected:false,message:'未能核实当前账号'};}
    if(document.body.dataset.view==='work-projects'&&!root().querySelector('.wp-menu:not([hidden])')){
      const input=document.activeElement,search=input.id==='wp-search',pos=search?[input.selectionStart,input.selectionEnd]:null;
      render();
      const next=search?root().querySelector('#wp-search'):input.dataset.wp&&root().querySelector('[data-wp="'+CSS.escape(input.dataset.wp)+'"]');
      next?.focus({preventScroll:true});
      if(search)next.setSelectionRange(...pos);
    }
  },60000);
  return {open(){if(!modal&&!loading)load()},reload:load,importDialog};
})();
