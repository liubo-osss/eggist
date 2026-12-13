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
  const button=(action,label,primary=false,disabled=false)=>'<button type="button" data-wp="'+action+'" class="wp-button '+(primary?'primary':'')+'" '+(disabled?'disabled':'')+'>'+label+'</button>';
  const filtered=()=>projects.filter(p=>(p.name+' '+p.cwd).toLowerCase().includes(query.toLowerCase()));
  const more=p=>'<div class="wp-more">'+
    '<button type="button" class="wp-button" data-wp="more:'+p.id+'" aria-haspopup="menu" aria-expanded="false">'+ico('i-more')+'更多</button>'+
    '<div class="wp-menu" role="menu" hidden>'+(!p.account&&!p.sourceId?'<button type="button" role="menuitem" data-wp="edit:'+p.id+'">编辑项目</button>':'')+'<button type="button" role="menuitem" data-wp="delete:'+p.id+'">删除本地记录</button></div></div>';
  function closeMenus(){root().querySelectorAll('.wp-more').forEach(el=>{el.querySelector('.wp-menu').hidden=true;el.querySelector('[aria-expanded]').setAttribute('aria-expanded','false');});}
  function rows(){
    return filtered().map(p=>'<article class="wp-row"><span class="wp-folder">'+ico('i-folder')+'</span><div class="wp-name"><b>'+escape(p.name)+'</b><small title="'+escape((p.roots||[p.cwd]).join(' · '))+'">'+escape((p.roots||[p.cwd]).join(' · '))+'</small></div><span class="wp-status '+(p.connected&&!p.error?'ready':'')+'">'+(p.error?'同步异常':p.connected?'已关联 Codex':'仅本地')+'</span><span>'+p.count+' Work</span><small>'+escape(date(p.syncedAt))+'</small>'+button('archive:'+p.id,'查看')+(p.connected?button('disconnect:'+p.id,'解除关联'):'')+more(p)+(p.error?'<p class="wp-row-error">'+escape(p.error)+'</p>':'')+'</article>').join('') || '<div class="wp-empty">暂无项目，创建本地项目或从 Codex 导入。</div>';
  }
  function render(){
    root().innerHTML='<div class="wp-page"><header class="wp-heading"><h1>WORK 项目</h1><div>'+button('new',ico('i-plus')+'新建项目',true,busy||loading)+button('import',ico('i-folder')+'从 Codex 导入',false,busy||loading||!health.connected)+'</div></header><section class="wp-connection"><span class="wp-codex"><img src="./assets/models/openai.svg" alt="ChatGPT"></span><div><b>Codex <span class="wp-status '+(health.connected?'ready':'')+'">'+(health.connected?'已连接':'未接入')+'</span></b><small>'+escape(health.connected?'已登录 · App Server 正常':health.message||'检测本机 Codex 后导入项目')+'</small>'+(health.version?'<small>Codex '+escape(health.version)+'</small>':'')+'</div>'+button('refresh',busy?'正在同步…':health.connected?'刷新项目与 Work':'检测本机 Codex',false,busy)+'</section><p class="wp-error" role="status">'+escape(error)+'</p><div class="wp-list-heading"><b>全部项目 · '+projects.length+'</b><label class="wp-search">'+ico('i-search')+'<input id="wp-search" placeholder="搜索项目" aria-label="搜索项目" value="'+escape(query)+'"></label></div><div id="wp-rows">'+rows()+'</div>'+(loading?'<p role="status">正在读取本地项目…</p>':'')+'</div>';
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
    const d=document.createElement('dialog');d.className='wp-dialog';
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
  async function archive(id){
    modal={type:'archive'};const token=modal;
    show('本地会话存档','<p>正在读取…</p>',button('close','关闭'));
    const {project:p}=await api('/archive?id='+encodeURIComponent(id));if(modal!==token)return;
    const threads=Object.values(p.threads||{}).sort((a,b)=>b.updatedAt-a.updatedAt);
    show(escape(p.name)+' · 本地会话存档',threads.map(t=>'<details><summary>'+escape(t.title)+(t.archived?' · 已归档':'')+'</summary><small>'+escape(t.cwd)+'</small>'+(t.messages||[]).map(m=>'<section class="wp-message"><b>'+(m.role==='user'?'你':'Codex')+'</b>'+ (m.role==='user'?'<pre>'+escape(m.text||'')+'</pre>'+ContentUI.attachments(m.attachments):(m.parts||[]).map(part=>ContentUI.part(part,typeof mdToHtml==='function'?mdToHtml:escape)).join(''))+'</section>').join('')+'</details>').join('')||'<p>还没有同步的会话正文。</p>',button('close','关闭'));
  }
  async function action(el){
    const [a,...rest]=el.dataset.wp.split(':'),id=rest.join(':');
    if(a==='close'){if(!busy)close();return;}
    if(busy)return;
    if(a==='more'){
      const menu=el.nextElementSibling,opening=menu.hidden;closeMenus();
      menu.hidden=!opening;el.setAttribute('aria-expanded',String(opening));
      if(opening)menu.querySelector('button').focus();return;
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
    if(a==='archive'){opener=el;await archive(id);return;}
    if(a==='disconnect'&&!confirm('解除关联并停止同步？已同步的会话正文将保留。'))return;
    busy=true;el.disabled=true;
    if(a==='confirm-import')el.textContent='正在导入并同步正文…';
    if(a==='refresh')el.textContent='正在同步…';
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
      error='';busy=false;close();render();
    }catch(e){
      const target=root().querySelector('.wp-dialog-error');
      if(target)target.textContent=e.message;else{error=e.message;render();}
    }finally{busy=false;el.disabled=false;summaryIfNeeded();if(!modal)render();}
  }
  function summaryIfNeeded(){if(modal?.type==='import')summary();}
  document.addEventListener('click',e=>{if(!e.target.closest('.wp-more'))closeMenus();});
  document.addEventListener('keydown',e=>{if(e.key==='Escape'){const open=root().querySelector('.wp-more [aria-expanded="true"]');if(open){closeMenus();open.focus();e.preventDefault();}}});
  document.addEventListener('click',e=>{const el=e.target.closest('#view-work-projects [data-wp]');if(el){e.preventDefault();action(el).catch(err=>{const t=root().querySelector('.wp-dialog-error');if(t)t.textContent=err.message;else{error=err.message;render();}});}});
  document.addEventListener('input',e=>{
    if(e.target.id==='wp-search'){query=e.target.value;root().querySelector('#wp-rows').innerHTML=rows();}
    if(e.target.id==='wp-candidate-search'){modal.search=e.target.value;root().querySelector('#wp-candidates').innerHTML=candidateRows();}
    if(e.target.matches('#wp-candidates input[data-key]')){e.target.checked?chosen.add(e.target.dataset.key):chosen.delete(e.target.dataset.key);summary();}
  });
  setInterval(async()=>{if(loaded&&!busy&&!modal){try{
    const [list,status]=await Promise.all([api(),api('/health')]);projects=list.projects;health=status;
    if(document.body.dataset.view==='work-projects')render();
  }catch{health={connected:false,message:'本机代理暂时不可达'};if(document.body.dataset.view==='work-projects')render();}}},60000);
  return {open(){if(!loaded&&!loading)load();else if(!modal)render();},reload:load};
})();
