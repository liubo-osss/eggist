window.WorkProjectsUI = (() => {
  const root=()=>document.getElementById('view-work-projects');
  const escape=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const ico=id=>'<svg aria-hidden="true"><use href="#'+id+'"/></svg>';
  const date=s=>s?new Date(s).toLocaleString('zh-CN'):'尚未同步';
  let projects=[],health={connected:false},loaded=false,loading=false,error='',query='',modal=null,chosen=new Set(),busy=false,opener;
  const base=location.protocol==='file:'?'http://localhost:3001':'';
  async function api(route='',body) {
    const r=await fetch(base+'/work-projects'+route,{method:body?'POST':'GET',
      headers:body?{'Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(300000)});
    const d=await r.json();if(!r.ok)throw Error(d.message||'操作失败');return d;
  }
  const button=(action,label,primary=false,disabled=false)=>'<button type="button" data-wp="'+escape(action)+'" class="wp-button '+(primary?'primary':'')+'" '+(disabled?'disabled':'')+'>'+label+'</button>';
  const filtered=()=>projects.filter(p=>(p.name+' '+p.cwd).toLowerCase().includes(query.toLowerCase()));
  const expanded=new Set(), fullList=new Set(), archives=new Map();
  const projectById=id=>projects.find(p=>p.id===id);
  const parentCard=(board,id)=>board.board.cards.find(c=>c.type==='work-project'&&c.workProjectId===id);
  const linked=id=>Store.state.projects.filter(b=>parentCard(b,id));
  const rowFor=id=>root().querySelector('.wp-row[data-project="'+CSS.escape(id)+'"]');
  function more(p){
    const item=(action,label)=>'<button type="button" role="menuitem" data-wp="'+action+':'+escape(p.id)+'">'+label+'</button>';
    return '<div class="wp-more"><button type="button" class="wp-button" data-wp="more:'+escape(p.id)+'" aria-label="更多" title="更多" aria-haspopup="menu" aria-expanded="false">'+ico('i-more')+'</button>'+
      '<div class="wp-menu" role="menu" hidden>'+item('linked','查看已关联项目')+item('add','添加到其他项目')+
      (!p.account&&!p.sourceId?item('edit','编辑项目'):'')+(p.connected?item('disconnect','解除关联'):'')+item('delete','删除本地记录')+'</div></div>';
  }
  function closeMenus(){root().querySelectorAll('.wp-more').forEach(el=>{el.querySelector('.wp-menu').hidden=true;el.querySelector('[aria-expanded]').setAttribute('aria-expanded','false');});}
  function historyHTML(p){
    if(!p.count)return '<div class="wp-note">暂无 Work 对话</div>';
    const entry=archives.get(p.id);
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
        '<span>'+escape(t.title||'未命名对话')+'</span>'+(t.archived?'<small>已归档</small>':'')+
        (time?'<time title="'+escape(date(time))+'">'+time.toLocaleDateString('zh-CN')+'</time>':'')+ico('i-chevron-right')+'</button>';
    }).join('')+(threads.length>5?button('all-threads:'+p.id,all?'收起更多':'查看全部 '+threads.length+' 条对话'):'');
  }
  function rows(){
    return filtered().map(p=>{
      const path=escape((p.roots||[p.cwd]).join(' · ')),open=expanded.has(p.id),id=escape(p.id);
      return '<article class="wp-row" data-project="'+id+'"><div class="wp-head">'+
        '<button type="button" class="wp-toggle" data-wp="toggle:'+id+'" aria-expanded="'+open+'" aria-controls="history-'+id+'">'+ico('i-chevron-right')+
        '<span class="wp-folder">'+ico('i-folder')+'</span><span class="wp-name"><b>'+escape(p.name)+'</b><small title="'+path+'">'+path+'</small></span>'+
        '<span title="'+escape(date(p.syncedAt))+'" class="wp-status '+(p.connected&&!p.error?'ready':'')+'">'+(p.error?'同步异常':p.connected?'已关联 Codex':'仅本地')+'</span>'+
        '<span class="wp-count">'+p.count+' Work</span></button>'+button('enter:'+p.id,'进入项目'+ico('i-arrow-up-right'))+more(p)+'</div>'+
        (p.error?'<p class="wp-row-error">'+escape(p.error)+'</p>':'')+
        '<div class="wp-fold" id="history-'+id+'" '+(open?'':'inert')+'><div><div class="wp-history">'+(open?historyHTML(p):'')+'</div></div></div></article>';
    }).join('') || '<div class="wp-empty">'+(query?'没有匹配的项目':'暂无项目，创建本地项目或从 Codex 导入。')+'</div>';
  }
  async function readHistory(p){
    if(!p?.count||archives.has(p.id))return;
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
  function openThread(el,id){
    const project=el.closest('.wp-row').dataset.project;
    const t=archives.get(project)?.threads?.find(t=>String(t.id)===id);
    if(!t)return;
    opener=el;modal={type:'thread'};
    const body=(t.messages||[]).map(m=>'<section class="wp-message"><b>'+(m.role==='user'?'你':'Codex')+'</b>'+
      (m.role==='user'?'<pre>'+escape(m.text||'')+'</pre>'+ContentUI.attachments(m.attachments):
        (m.parts||[]).map(part=>ContentUI.part(part,typeof mdToHtml==='function'?mdToHtml:escape)).join(''))+'</section>').join('');
    show(escape(t.title||'未命名对话'),'<small>'+escape(projectById(project).name)+' · 只读'+(t.archived?' · 已归档':'')+'</small>'+(body||'<p>暂无同步正文。</p>'),(t.rollout?'<a class="wp-button" title="可能含本地路径和命令，分享前请检查" download href="'+base+'/settings/session/'+encodeURIComponent(t.rollout.split('/').pop())+'">导出 Codex JSONL</a>':'<small>暂无原生文件，请重新同步</small>')+button('close','关闭'));
  }
  function render(){
    if(modal)return;
    const scroll=root().scrollTop;
    invalidateHistory();
    root().innerHTML='<div class="wp-page"><header class="wp-heading"><h1>WORK 项目</h1><div>'+button('new',ico('i-plus')+'新建项目',true,busy||loading)+button('import',ico('i-folder')+'从 Codex 导入',false,busy||loading||!health.connected)+'</div></header><section class="wp-connection"><span class="wp-codex"><img src="./assets/models/openai.svg" alt="ChatGPT"></span><div><b>Codex <span class="wp-status '+(health.connected?'ready':'')+'">'+(health.connected?'已连接':'未接入')+'</span></b><small>'+escape(health.connected?'已登录 · App Server 正常':health.message||'检测本机 Codex 后导入项目')+'</small>'+(health.version?'<small>Codex '+escape(health.version)+'</small>':'')+'</div>'+button('refresh',busy?'正在同步…':health.connected?'刷新项目与 Work':'检测本机 Codex',false,busy)+'</section><p class="wp-error" role="status">'+escape(error)+'</p><div class="wp-list-heading"><b>全部项目 · '+projects.length+'</b><label class="wp-search">'+ico('i-search')+'<input id="wp-search" placeholder="搜索项目" aria-label="搜索项目" value="'+escape(query)+'"></label></div><div id="wp-rows">'+rows()+'</div>'+(loading?'<p role="status">正在读取本地项目…</p>':'')+'</div>';
    root().scrollTop=scroll;
    syncHistory();
  }
  async function load(){
    if(loading)return;loading=true;render();
    try{projects=(await api()).projects;health=await api('/health');error='';loaded=true;}
    catch(e){error=e.message+'。请从本机代理打开 Eggist。';}
    finally{loading=false;render();}
  }
  function close(){
    const d=root().querySelector('dialog');if(d){d.close();d.remove();}
    modal=null;opener?.focus();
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
  function summary(){
    const selected=modal.projects.filter(p=>chosen.has(p.key));
    const el=root().querySelector('#wp-summary');if(el)el.textContent='已选 '+selected.length+' 个项目，下一步核对历史会话与旧存档';
    const go=root().querySelector('[data-wp="preview"]');if(go)go.disabled=!selected.length||busy;
  }
  async function importDialog(){
    modal={type:'import',projects:[],search:''};chosen.clear();
    show('从 Codex 导入项目','<p role="status">正在查找项目与会话…</p>',button('close','取消'));
    const token=modal;
    try{
      const d=await api('/candidates');if(modal!==token)return;modal.projects=d.projects;
      show('从 Codex 导入项目','<input id="wp-candidate-search" class="wp-input" placeholder="按项目名称或本机目录查找" aria-label="查找 Codex 项目"><div class="wp-all">'+button('all','全选当前搜索结果')+'</div><p>'+escape(d.warning||'')+'</p><div id="wp-candidates">'+candidateRows()+'</div>',
        '<small id="wp-summary"></small>'+button('close','取消')+button('preview','预览会话',true,true));summary();
    }catch(e){if(modal===token)root().querySelector('.wp-dialog-body').textContent=e.message;}
  }
  function previewContent(d){
    return '<p>官方归属明确的会话会自动同步。请勾选属于本项目的历史会话，再确认导入。</p>'+d.projects.map(p=>{
      const active=p.threads.filter(t=>!t.archived).length;
      return '<section class="wp-preview" data-project-key="'+p.key+'"><h3>'+escape(p.name)+'</h3><p>'+escape(p.roots.join(' · '))+'</p><small>候选 '+active+' 条未归档 · '+(p.threads.length-active)+' 条归档 · 已保存 '+p.threads.filter(t=>t.stored).length+' 条</small>'+
      p.merges.map(m=>'<label class="wp-choice"><input type="checkbox" data-merge="'+escape(m.id)+'"><div>合并旧存档 '+escape(m.name)+' · '+m.count+' 条<small>'+escape(m.cwd)+(m.unknownHost?' · 请核对这是本机存档':'')+'</small></div></label>').join('')+
      '<p>'+button('select-threads:'+p.key,'全选这些历史会话')+'</p>'+
      p.threads.map(t=>'<label class="wp-choice"><input type="checkbox" data-thread="'+escape(t.id)+'" '+(t.confirmed?'checked disabled':t.locallyConfirmed?'checked':'')+'><div><b>'+escape(t.title)+'</b><small>'+escape(t.cwd)+'</small><small>'+(t.confirmed?'官方项目归属':t.locallyConfirmed?'已确认关联':'待确认')+(t.archived?' · 已归档':'')+(t.stored?' · 已保存':'')+'</small></div></label>').join('')+
      '<label>补充历史目录，每行一个。更新候选后需重新勾选。<textarea class="wp-input wp-extra" data-extra="'+p.key+'" placeholder="输入本机绝对路径">'+escape((modal.extraRoots?.[p.key]||[]).join('\n'))+'</textarea></label></section>';
    }).join('');
  }
  async function previewDialog(){
    const token=modal;
    const d=await api('/preview',{keys:[...chosen],extraRoots:modal.extraRoots||{}});
    if(modal!==token)return;
    modal.type='preview';modal.preview=d;
    show('确认项目与历史会话',previewContent(d),button('repreview','更新目录候选')+button('close','取消')+button('confirm-import','确认并保存正文',true));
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
  function boardRows(){
    const {record,adding,search}=modal;
    const matches=Store.state.projects.filter(b=>!!parentCard(b,record.id)!==adding&&b.name.toLowerCase().includes(search.toLowerCase()));
    const recent=b=>b.lastBoardVisit||0;
    matches.sort((a,b)=>recent(b)-recent(a));
    return matches.map((b,i)=>'<button type="button" class="wp-destination" data-wp="board:'+escape(b.id)+'">'+
      '<span class="wp-tile">'+ico('i-grid')+'</span><span><b>'+escape(b.name)+'</b><small>'+
      (!i&&recent(b)&&!search?'最近使用 · ':'')+b.board.cards.length+' 张卡片</small></span>'+ico(adding?'i-plus':'i-arrow-up-right')+'</button>').join('')||
      '<p class="wp-note">'+(search?'没有匹配的项目':adding?'暂无可添加的项目':'尚未添加到任何项目')+'</p>';
  }
  function boardDialog(record,adding=false){
    const count=linked(record.id).length;
    adding=adding||!count;
    modal={type:'boards',record,adding,search:''};
    const text=adding?(count?'选择其他项目，添加到白板并进入。':'尚未关联白板。请选择或新建项目。'):'已添加到 '+count+' 个白板，选择要进入的项目。';
    show(adding?'添加到项目':'选择要进入的项目',
      '<p class="wp-caption"><strong>'+escape(record.name)+'</strong> · '+text+'</p>'+
      (adding?'<button type="button" class="wp-destination wp-create" data-wp="create-board"><span class="wp-tile">'+ico('i-plus')+'</span><b>新建项目</b>'+ico('i-chevron-right')+'</button>'+
        '<label class="wp-search">'+ico('i-search')+'<input id="wp-board-search" placeholder="搜索已有项目" aria-label="搜索已有项目"></label>':'')+
      '<div id="wp-destinations">'+boardRows()+'</div>',
      (!adding?button('add:'+record.id,ico('i-plus')+'添加到其他项目'):count?button('linked:'+record.id,'返回已关联项目'):'')+button('close','取消'));
  }
  function createBoardDialog(record){
    modal={type:'name',record};
    show('新建项目','<label>项目名称<input class="wp-input" id="wp-board-name" value="'+escape(record.name)+'" maxlength="120" required></label>'+
      '<p class="wp-caption">将「'+escape(record.name)+'」添加到新项目的白板。</p>',
      button('add:'+record.id,'返回')+button('close','取消')+button('save-board','创建并进入',true));
    root().querySelector('#wp-board-name').select();
  }
  function enterBoard(record,b){
    if(!b||!Store.state.projects.includes(b))throw Error('项目已不存在，请重新选择');
    close();
    openProject(b.id,{mode:'split',workProject:record});
  }
  async function saveBoard(){
    const {record}=modal,name=root().querySelector('#wp-board-name').value.trim();
    if(!name)throw Error('请输入项目名称');
    busy=true;
    const controls=root().querySelectorAll('dialog button,dialog input');
    controls.forEach(el=>el.disabled=true);
    try{
      const {data:b}=await Api.createProject(name);
      if(!b?.board)throw Error('创建失败，请重试');
      WorkBoard.model.projectCard(b,record);
      if(!Store.save([...Store.state.projects,b]))throw Error('无法保存项目，请检查本地存储');
      Store.state.projects.push(b);
      enterBoard(record,b);
    }finally{busy=false;controls.forEach(el=>el.disabled=false);}
  }
  function imported(records){
    const first=records[0];if(!first)return;
    for(const p of records)rowFor(p.id)?.classList.add('wp-imported');
    rowFor(first.id)?.scrollIntoView({block:'nearest'});
    if(records.length>1){toast('已导入 '+records.length+' 个 WORK 项目','i-check');return;}
    modal={type:'success'};
    opener=rowFor(first.id)?.querySelector('[data-wp^="enter:"]');
    show(first.error?'项目已导入，部分内容未同步':'导入成功',
      '<div class="wp-result"><span class="wp-tile">'+ico(first.error?'i-folder':'i-check')+'</span><div><b>'+escape(first.name)+'</b><small>已保存 '+first.count+' 条历史对话</small></div></div>'+
      (first.error?'<p class="wp-error">'+escape(first.error)+'</p>':''),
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
        if(menu.getBoundingClientRect().bottom>innerHeight-8&&el.getBoundingClientRect().top>menu.offsetHeight)menu.classList.add('above');
        menu.querySelector('button').focus();
      }
      return;
    }
    if(a==='delete'){
      const p=projects.find(p=>p.id===id);if(!p)return;
      closeMenus();opener=root().querySelector('[data-wp="more:'+id+'"]');modal={type:'delete',id};
      show('删除本地记录？','<p>将删除「'+escape(p.name)+'」及其 '+p.count+' 条本地会话正文，并停止同步。此操作无法撤销。</p><p>Codex 原始会话和工程文件不受影响，之后可以重新导入。</p>',button('close','取消')+button('confirm-delete','删除本地记录',true));return;
    }
    if(a==='new'){opener=el;newDialog();return;}
    if(a==='edit'){const p=projects.find(p=>p.id===id);if(p){closeMenus();opener=root().querySelector('[data-wp="more:'+id+'"]');newDialog(p);}return;}
    if(a==='primary'||a==='remove-folder'){
      const i=Number(id);if(!Number.isInteger(i)||i<0||i>=modal.roots.length)return;
      const [value]=modal.roots.splice(i,1);if(a==='primary')modal.roots.unshift(value);
      folderRows();return;
    }
    if(a==='import'){opener=el;await importDialog();return;}
    if(a==='preview'||a==='repreview'){
      if(a==='repreview'){modal.extraRoots=Object.fromEntries([...root().querySelectorAll('[data-extra]')].map(el=>[el.dataset.extra,el.value.split(/\r?\n/).map(x=>x.trim()).filter(Boolean)]));}
      busy=true;
      try{await previewDialog();}
      finally{
        busy=false;
        const closeButton=root().querySelector('.wp-dialog > header [data-wp="close"]');
        if(closeButton)closeButton.disabled=false;
      }
      return;
    }
    if(a==='select-threads'){
      const inputs=[...root().querySelectorAll('[data-project-key="'+id+'"] input[data-thread]:not(:disabled)')];
      const checked=!inputs.every(x=>x.checked);inputs.forEach(x=>x.checked=checked);return;
    }
    if(a==='all'){const list=visibleCandidates(),clear=list.every(p=>chosen.has(p.key));list.forEach(p=>clear?chosen.delete(p.key):chosen.add(p.key));root().querySelector('#wp-candidates').innerHTML=candidateRows();summary();return;}
    if(a==='browse'){await browse();return;}
    if(['toggle','retry','all-threads'].includes(a)){toggleHistory(id,a);return;}
    if(a==='thread'){openThread(el,id);return;}
    if(['enter','add','linked'].includes(a)){
      const p=projectById(id);if(!p)return;
      if(!modal)opener=el.closest('.wp-more')?.querySelector('[aria-expanded]')||el;
      closeMenus();
      const destinations=linked(id);
      if(a==='enter'&&destinations.length===1)enterBoard(p,destinations[0]);
      else boardDialog(p,a==='add');
      return;
    }
    if(a==='board'){enterBoard(modal.record,Store.state.projects.find(b=>b.id===id));return;}
    if(a==='create-board'){createBoardDialog(modal.record);return;}
    if(a==='save-board'){await saveBoard();return;}
    if(a==='disconnect'){
      closeMenus();
      if(!confirm('解除与 Codex 的关联并停止同步？白板卡片和已同步的历史对话将保留。'))return;
    }
    busy=true;el.disabled=true;
    if(a==='confirm-import')el.textContent='正在导入并同步正文…';
    if(a==='refresh')el.textContent='正在同步…';
    const before=projects;
    let saved;
    try{
      if(a==='confirm-import')projects=(await api('/import',{keys:[...chosen],token:modal.preview.token,threadIds:Object.fromEntries([...root().querySelectorAll('[data-project-key]')].map(el=>[el.dataset.projectKey,[...el.querySelectorAll('[data-thread]:checked')].map(x=>x.dataset.thread)])),mergeIds:Object.fromEntries([...root().querySelectorAll('[data-project-key]')].map(el=>[el.dataset.projectKey,[...el.querySelectorAll('[data-merge]:checked')].map(x=>x.dataset.merge)]))})).projects;
      else if(a==='confirm-new'){
        const name=root().querySelector('#wp-new-name').value;
        projects=(await api(modal.id?'/update':'/create',{id:modal.id,name,roots:modal.roots,primaryRoot:modal.roots[0]})).projects;
      }else if(a==='confirm-delete')projects=(await api('/delete',{id:modal.id})).projects;
      else if(a==='disconnect')projects=(await api('/disconnect',{id})).projects;
      else if(a==='refresh'){
        health=await api('/health');
        if(health.connected)projects=(await api('/refresh',{})).projects;
        else throw Error(health.message||'Codex 未接入');
      }
      if(a==='confirm-import'){
        const sources=new Set(modal.preview.projects.map(p=>p.id));
        saved=projects.filter(p=>sources.has(p.sourceId)&&!before.some(old=>old.id===p.id&&old.generation===p.generation));
        query='';
      }
      error='';busy=false;close();
    }catch(e){
      const target=root().querySelector('.wp-dialog-error');
      if(target)target.textContent=e.message;else error=e.message;
      if(a==='confirm-import')el.textContent='确认并保存正文';
    }finally{busy=false;el.disabled=false;summaryIfNeeded();if(!modal)render();}
    if(saved)imported(saved);
  }
  function summaryIfNeeded(){if(modal?.type==='import')summary();}
  document.addEventListener('click',e=>{if(!e.target.closest('.wp-more'))closeMenus();});
  document.addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.isComposing&&e.target.id==='wp-board-name'){e.preventDefault();root().querySelector('[data-wp=save-board]').click();return;}if(e.key==='Escape'){const open=root().querySelector('.wp-more [aria-expanded="true"]');if(open){closeMenus();open.focus();e.preventDefault();}}});
  document.addEventListener('click',e=>{const el=e.target.closest('#view-work-projects [data-wp]');if(el){e.preventDefault();action(el).catch(err=>{const t=root().querySelector('.wp-dialog-error');if(t)t.textContent=err.message;else{error=err.message;render();}});}});
  document.addEventListener('input',e=>{
    if(e.target.id==='wp-search'){query=e.target.value;root().querySelector('#wp-rows').innerHTML=rows();syncHistory();}
    if(e.target.id==='wp-board-search'){modal.search=e.target.value;root().querySelector('#wp-destinations').innerHTML=boardRows();}
    if(e.target.id==='wp-candidate-search'){modal.search=e.target.value;root().querySelector('#wp-candidates').innerHTML=candidateRows();}
    if(e.target.matches('#wp-candidates input[data-key]')){e.target.checked?chosen.add(e.target.dataset.key):chosen.delete(e.target.dataset.key);summary();}
  });
  setInterval(async()=>{
    if(!loaded||busy||modal)return;
    const previous=projects;
    try{
      const [list,status]=await Promise.all([api(),api('/health')]);
      if(busy||modal||projects!==previous)return;
      projects=list.projects;health=status;
    }catch{if(busy||modal||projects!==previous)return;health={connected:false,message:'本机代理暂时不可达'};}
    if(document.body.dataset.view==='work-projects'&&!root().querySelector('.wp-menu:not([hidden])')){
      const input=document.activeElement,search=input.id==='wp-search',pos=search?[input.selectionStart,input.selectionEnd]:null;
      render();
      const next=search?root().querySelector('#wp-search'):input.dataset.wp&&root().querySelector('[data-wp="'+CSS.escape(input.dataset.wp)+'"]');
      next?.focus({preventScroll:true});
      if(search)next.setSelectionRange(...pos);
    }
  },60000);
  return {open(){if(!loaded&&!loading)load();else if(!modal)render();},reload:load};
})();
