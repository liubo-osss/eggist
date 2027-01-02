'use strict';
window.PersonalStorage=(()=>{
  const root=document.createElement('section'),dialog=document.createElement('dialog'),popup=document.createElement('div');
  root.id='personal-storage';dialog.id='ps-dialog';popup.id='project-menu';popup.popover='auto';
  root.className='ps-interface';
  const layer=document.createElement('div');
  layer.className='ps-interface';layer.append(dialog,popup);document.body.append(layer);
  const $=q=>dialog.querySelector(q)||root.querySelector(q);
  const safe=v=>String(v??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
  const icon=id=>'<svg aria-hidden="true"><use href="#i-'+id+'"/></svg>';
  const logo='<img src="./assets/models/openai.svg" alt="">';
  const notify=s=>toast(s);
  const button=(act,label,primary=false)=>'<button class="btn'+(primary?' primary':'')+'" data-act="'+act+'">'+label+'</button>';
  const narrow=matchMedia('(max-width:760px)');
  let desk,revision,loading=false,error='',locked=false,mode='grid',query='',order='agent',active='',preferred='',anchor;
  let state={projects:[],pending:[]},staged,packageId;
  const expanded=new Set(),selection=new Set();
  const project=id=>state.projects.find(p=>p.id===id);
  const compact=()=>desk.tiny||narrow.matches;
  const when=t=>t?new Date(t<1e12?t*1000:t).toLocaleDateString('zh-CN'):'暂无更新';
  const action=(act,label,id)=>'<button class="more" data-act="'+act+'" aria-label="'+safe(label)+'" title="'+safe(label)+'">'+icon(id)+'</button>';
  function modal(title,body,actions=''){
    dialog.innerHTML='<header><h2>'+safe(title)+'</h2>'+(locked&&!actions?'':action('close','关闭','x'))+'</header>'+body+
      '<div class="actions">'+actions+'</div>';
    if(!dialog.open)dialog.showModal();
    dialog.scrollTop=0;
  }
  dialog.oncancel=e=>{if(locked)e.preventDefault()};
  async function api(route,body={}){
    if(location.protocol==='file:')throw Error('请通过 Eggist 桌面端或本机服务打开个人存储');
    const r=await fetch('/storage/'+route,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...body,scope:state.scope})});
    const value=await r.json();
    if(!r.ok)throw Error(value.message||'个人存储连接失败');
    return value;
  }
  async function refresh(){
    if(loading)return;
    loading=true;
    updateMemoryCount();
    try{
      const next=await api('list');
      if(!next?.scope||!Array.isArray(next.projects)||next.projects.some(p=>!p?.id))
        throw Error('暂时无法读取项目列表');
      // A restored project may also be linked to the workspace.
      next.projects=[...new Map(next.projects.map(p=>[p.id,p])).values()];
      if(state.scope&&state.scope!==next.scope){
        dialog.close();staged=null;selection.clear();expanded.clear();active=preferred='';
      }
      state=next;error='';
      void directoryCounts(next);
    }catch(e){state={projects:[],pending:[]};error=e.message}
    finally{loading=false;render()}
  }
  async function directoryCounts(current){
    try{
      const r=await fetch('/work-projects/directory?counts=1',{cache:'no-store',signal:AbortSignal.timeout(30000)});
      if(!r.ok)return;
      const list=await r.json();
      if(current!==state||list.scope!==current.scope)return;
      for(const p of current.projects){
        const agent=list.projects.find(v=>v.sourceId===p.id);
        if(!agent)continue;
        p.agent=agent;
        for(const node of root.querySelectorAll('[data-storage-total="'+CSS.escape(p.id)+'"]'))node.textContent=totals(p);
      }
      if(!active&&order==='agent'&&root.querySelector('#ps-projects'))tiles();
    }catch{/* Local records remain available when Codex is offline. */}
  }
  function totals(p){
    const agent=p.agent;
    return '本地存档 '+p.threads.length+' 条'+(agent&&agent.count!==p.threads.length?' · AGENT 已归属 '+agent.count+' 条':'')+
      (agent?.pending?' · 待确认 '+agent.pending+' 条':'');
  }
  function projectName(p){
    const same=state.projects.filter(v=>v.name===p.name),n=(p.roots||[p.cwd]).length;
    const peers=same.filter(v=>(v.roots||[v.cwd]).length===n).sort((a,b)=>a.id.localeCompare(b.id));
    return same.length>1?p.name+' · '+n+' 个目录'+(peers.length>1?'（'+(peers.indexOf(p)+1)+'）':''):p.name;
  }
  function updateMemoryCount(){
    const label=root.querySelector('.memory-count');
    if(!label)return;
    if(loading||!state.scope){
      label.textContent=!loading&&error?'暂时无法读取项目记忆':'正在读取项目记忆…';
      return;
    }
    label.innerHTML='Eggist 已保护你与 Codex 的 <strong>'+state.projects.length+' 个项目记忆</strong>';
  }
  function mount(options){
    desk=options;
    if(desk.reopen&&!desk.tiny){
      active='';query='';selection.clear();
      root.scrollTop=0;
      document.querySelector('#view-home .page-scroll').scrollTop=0;
    }
    const parent=document.querySelector(desk.tiny?'#tiny-agent-sheet':'#home-inner');
    const move=root.parentNode!==parent;
    if(move){
      if(desk.tiny)parent.append(root);
      else parent.replaceChildren(root);
    }
    const rev=desk.data.revision;
    if(move||revision!==rev||!root.childElementCount||desk.reopen){
      revision=rev;render();void refresh();
    }
  }
  narrow.onchange=()=>{if(desk)render()};
  function render(){
    root.classList.toggle('tiny',compact());
    const prev=root.querySelector('#ps-query');
    const cursor=prev&&prev===document.activeElement?[prev.selectionStart,prev.selectionEnd]:null;
    const p=project(active),a=desk.data.account||{};
    if(p){details(p);return}
    active='';
    root.innerHTML='<div class="profile"><button class="person" data-act="account">'+desk.myAvatar(a)+
      '<div><h1><span>'+safe(a.name||a.computerName||'我的账号')+'</span><i>'+icon('edit')+'</i></h1>'+
      '<div class="memory-count" aria-live="polite"></div></div></button>'+
      '<div class="platform">已同步的 Agent 平台<button id="sync" data-act="refresh" title="刷新项目">'+logo+'Codex <em class="'+(error?'warn':'')+'"></em>'+
      (error?'未连接':loading||!state.scope?'读取中':'已连接')+icon('refresh')+'</button></div></div>'+
      (state.archive?(state.archive.error?'<p class="error">'+safe(state.archive.error)+'</p>':
        '<button class="vault-info" data-act="vault">本机归档 · '+state.archive.works+' 条 Work · '+state.archive.documents.unique+' 份文档'+
        (state.archive.failed||state.archive.incomplete?' · 部分未完成':'')+icon('chevron-right')+'</button>'):'')+
      state.pending.map(r=>'<button class="pending" data-act="pending" data-id="'+safe(r.id)+'">'+icon('file-import')+'待载入 · <span>'+safe(r.name)+'</span> · '+r.count+' 条'+icon('chevron-right')+'</button>').join('')+
      '<div class="bar"><div class="brand">'+logo+'<h2>Codex</h2><span id="count"></span></div><div class="tools">'+
      '<label class="search">'+icon('search')+'<input type="search" id="ps-query" placeholder="搜索项目" value="'+safe(query)+'"></label>'+
      '<label class="sort"><select aria-label="项目排序"><option value="agent">归属 Work 数</option><option value="time">最近更新</option><option value="name">项目名称</option><option value="count">本地对话数</option></select><i>'+icon('chevron-down')+'</i></label>'+
      '<div class="switch views">'+action('grid','看板','grid')+action('list','列表','list')+'</div>'+
      button('import',icon('file-import')+'导入对话',true)+'</div></div><div id="ps-projects"></div>'+
      '<div class="between ps-links"><button class="link" data-act="link">'+icon('plus')+'从 Codex 同步项目</button>'+
      (desk.tiny?'':'<button class="link" data-act="overview">工作概览'+icon('chevron-right')+'</button>')+'</div>';
    updateMemoryCount();
    $('#ps-query').oninput=e=>{query=e.target.value;tiles()};
    $('.sort select').value=order;
    $('.sort select').onchange=e=>{order=e.target.value;tiles()};
    tiles();
    if(cursor){$('#ps-query').focus({preventScroll:true});$('#ps-query').setSelectionRange(...cursor)}
  }
  function tiles(){
    const rows=state.projects.filter(p=>p.name.toLowerCase().includes(query.trim().toLowerCase()));
    const recent=p=>p.agent?.updatedAt||p.threads[0]?.updatedAt||0;
    if(order==='agent')rows.sort((a,b)=>(b.agent?.count||0)-(a.agent?.count||0)||recent(b)-recent(a));
    if(order==='name')rows.sort((a,b)=>a.name.localeCompare(b.name,'zh-CN'));
    if(order==='count')rows.sort((a,b)=>b.threads.length-a.threads.length);
    $('#count').textContent=state.scope?rows.length+' 个项目':'';
    for(const key of ['grid','list'])$('[data-act='+key+']').setAttribute('aria-pressed',String(mode===key));
    const list=compact()||mode==='list';
    $('#ps-projects').className=list?'entries':'gallery';
    $('#ps-projects').innerHTML=rows.map(p=>tile(p,list)).join('')||'<div class="empty">'+
      (error?safe(error)+button('refresh','重新连接'):loading||!state.scope?'正在读取项目…':query?'没有匹配的项目':'还没有同步项目')+'</div>';
  }
  function more(p){
    return '<button class="more" aria-expanded="false" aria-haspopup="menu" data-act="menu" aria-label="管理 '+safe(p.name)+'">'+icon('more')+'</button>';
  }
  function tile(p,list){
    const open=expanded.has(p.id),title=safe(projectName(p)),rows=p.threads;
    const folder='<i class="tile-folder">'+icon('folder')+'</i>';
    const text='<span class="text"><b>'+title+'</b><small><span data-storage-total="'+safe(p.id)+'">'+totals(p)+'</span> · '+(p.error?'同步异常':when(rows[0]?.updatedAt))+'</small></span>';
    const attr=' data-project="'+safe(p.id)+'" class="c'+(Array.from(p.name).reduce((n,c)=>n+c.codePointAt(0),0)%6)+' ';
    if(list)return '<article'+attr+'entry"><div class="entrybar"><button class="expand" data-act="expand" aria-expanded="'+open+'">'+icon('chevron-right')+folder+text+'</button>'+
      action('open','打开 '+p.name,'arrow-up-right')+more(p)+'</div>'+(open?'<div class="children">'+rows.map(t=>'<button data-act="read" data-id="'+safe(t.id)+'">'+icon('message')+'<span>'+safe(t.title)+'</span>'+icon('chevron-right')+'</button>').join('')+'</div>':'')+'</article>';
    const ref=desk.data.projects.find(x=>x.sourceId===p.id);
    const bot=ref?.rows?.find(row=>row.owner)?.owner;
    const cover='<span class="sheet"><span>'+icon('folder')+title+'</span>'+rows.slice(0,3).map(t=>'<span>'+icon('message')+safe(t.title)+'</span>').join('')+'</span>';
    return '<article'+attr+'card"><button data-act="open" class="tile"><span class="cover" aria-hidden="true">'+cover+'</span>'+
      '<span class="caption">'+folder+text+'</span></button><div class="end">'+(bot?desk.bird(bot):desk.myAvatar(desk.data.account))+more(p)+'</div></article>';
  }
  function details(p){
    root.innerHTML='<div data-project="'+safe(p.id)+'"><div class="between subhead"><button data-act="back" class="back">'+icon('chevron-right')+'个人存储</button>'+more(p)+'</div>'+
      '<h2>'+safe(projectName(p))+'</h2><small data-storage-total="'+safe(p.id)+'">'+totals(p)+'</small><div class="between group"><label class="selectAll"><input type="checkbox" id="ps-all"> 全选</label>'+
      '<div id="batch">'+button('import','导入')+button('export','导出')+button('reload','载入 Codex',true)+'</div></div>'+
      (p.documents?.length?button('documents','参考文档与图片 · '+p.documents.length):'')+
      p.threads.map(t=>'<div class="row"><input type="checkbox" aria-label="选择对话" value="'+safe(t.id)+'" '+(selection.has(t.id)?'checked':'')+'>'+
      '<button class="identity" data-act="read" data-id="'+safe(t.id)+'"><i>'+icon('message')+'</i><span class="text"><b>'+safe(t.title)+'</b><small>'+(t.partial?'存档未完整 · ':t.vault?'已存原件 · ':t.archived?'已归档 · ':'')+when(t.updatedAt)+'</small></span>'+icon('chevron-right')+'</button></div>').join('')+'</div>';
    const inputs=[...root.querySelectorAll('.row input')],all=$('#ps-all');
    const update=()=>{
      selection.clear();
      for(const i of inputs)if(i.checked)selection.add(i.value);
      all.checked=!!inputs.length&&selection.size===inputs.length;
      all.indeterminate=!!selection.size&&!all.checked;
      for(const el of root.querySelectorAll('#batch button:not([data-act=import])'))el.disabled=!selection.size;
    };
    all.onchange=()=>{for(const i of inputs)i.checked=all.checked;update()};
    for(const i of inputs)i.onchange=update;
    update();
  }
  function menu(p,el){
    anchor=el;
    const item=(a,i,t)=>'<button role="menuitem" data-act="'+a+'">'+icon(i)+t+'</button>';
    popup.innerHTML='<div class="menu-name">'+safe(p.name)+'</div>'+item('folder','folder','查看文件夹位置')+'<hr>'+
      item('import','file-import','导入到此项目')+item('export','download','导出项目对话')+item('zip','file-zip','打包为 ZIP')+'<hr>'+item('reload','refresh','重新载入到 Codex');
    const box=el.getBoundingClientRect();
    popup.showPopover();
    popup.style.left=Math.max(8,Math.min(innerWidth-popup.offsetWidth-8,box.right-popup.offsetWidth))+'px';
    popup.style.top=Math.max(8,box.bottom+popup.offsetHeight+13<innerHeight?box.bottom+5:box.top-popup.offsetHeight-5)+'px';
    el.setAttribute('aria-expanded','true');
    popup.querySelector('button').focus({preventScroll:true});
  }
  popup.onbeforetoggle=e=>{if(e.newState==='closed')anchor?.setAttribute('aria-expanded','false')};
  function bytesText(n){
    if(n<1024)return n+' B';
    if(n<1024*1024)return (n/1024).toFixed(1)+' KiB';
    return (n/1024/1024).toFixed(1)+' MiB';
  }
  function zipDialog({name,chats}){
    let source=null,base;
    try{base=ProjectZip.pack(name,chats)}catch{return modal('无法打包','<p>项目对话超出打包上限，请分批导出。</p>',button('close','关闭'))}
    modal('打包为 ZIP','<div class="zip-summary">'+icon('file-zip')+'<div><b>'+safe(name)+'.zip</b><small>Codex · '+chats.length+' 条对话</small></div></div>'+
      '<div class="pack-row">'+icon('check')+'<b>项目资料和全部对话</b><small>始终包含</small></div>'+
      '<label class="pack-row"><input type="checkbox" id="with-code"><b>包含项目代码和资源</b><small>可选</small></label>'+
      '<div id="source-picker" hidden><input type="file" webkitdirectory multiple hidden id="directory">'+
      '<div class="between"><span id="root-name">选择要打包的项目目录</span><button class="btn" id="browse">'+icon('folder')+'选择文件夹</button></div>'+
      '<p class="note">自动跳过依赖、构建产物、Git 历史、常见密钥和本地配置。请核对文件列表，其他文件仍可能含有敏感信息。</p>'+
      '<div id="code-list"></div></div>'+
      '<div class="between size-line"><span id="size-label">ZIP 大小</span><b id="size"></b></div>'+
      '<p class="note">'+icon('lock')+'包含完整轮次、工具输出和路径，可能涉及敏感内容。仅引用本地路径的附件需另行保存。</p>'+
      '<p role="alert" class="error"></p>',button('close','取消')+button('downloadZip',icon('download')+'下载 ZIP',true));
    const checkbox=$('#with-code'),picker=$('#source-picker'),file=$('#directory'),download=$('[data-act=downloadZip]');
    const size=$('#size'),label=$('#size-label'),error=$('.error'),browse=$('#browse');
    function updateSize(){
      picker.hidden=!checkbox.checked;
      const withCode=checkbox.checked;
      const over=source&&(source.keep.length>ProjectZip.maxFiles||source.bytes>ProjectZip.maxSource);
      error.textContent=!withCode?'':over?'所选文件超过 512 MiB 或 5 万个文件，请选择较小的目录。':
        source&&!source.keep.length?'没有可打包的文件，请重新选择。':'';
      download.disabled=withCode&&(!source?.keep.length||over);
      label.textContent=withCode?'代码与资源大小（压缩前）':'ZIP 大小';
      size.textContent=!withCode?bytesText(base.length):source?bytesText(source.bytes):'待选择';
    }
    checkbox.onchange=updateSize;
    browse.onclick=()=>file.click();
    file.onchange=()=>{
      if(!file.files.length)return;
      const root=file.files[0].webkitRelativePath.split('/')[0];
      $('#root-name').textContent=root;
      const list=$('#code-list');
      source=null;list.replaceChildren();
      try{
        source=ProjectZip.scan(file.files);
        const renderList=(title,paths)=>{
          const d=document.createElement('details'),s=document.createElement('summary');
          s.textContent=title+' '+paths.length+' 个文件';d.append(s);
          d.ontoggle=()=>{
            if(!d.open||d.querySelector('pre'))return;
            const pre=document.createElement('pre');pre.textContent=paths.join('\n');d.append(pre);
          };
          list.append(d);
        };
        renderList('将包含',source.keep.map(x=>x.path+'  ·  '+bytesText(x.file.size)));
        if(source.skip.length)renderList('已排除',source.skip);
        updateSize();
      }catch{updateSize();error.textContent='目录中有同名冲突，请更换目录。'}
    };
    download.onclick=async()=>{
      const active=()=>dialog.open&&download.isConnected;
      try{
        download.disabled=checkbox.disabled=browse.disabled=true;
        const progress=done=>{
          if(!active())throw Error('cancelled');
          download.textContent='打包中 '+Math.floor(done/Math.max(1,source.bytes)*100)+'%';
        };
        const blob=checkbox.checked?await ProjectZip.packWithSource(name,chats,source,progress):new Blob([base],{type:'application/zip'});
        if(!active())return;
        sendDownload(blob,name+'.zip');
        dialog.close();notify('已生成 '+name+'.zip · '+bytesText(blob.size));
      }catch{
        if(!active())return;
        download.disabled=checkbox.disabled=browse.disabled=false;
        download.textContent='重新打包';error.textContent='文件读取失败或目录已变化，请重新选择。';
      }
    };
    updateSize();
  }
  function sendDownload(blob,name){
    const el=document.createElement('a');
    el.href=URL.createObjectURL(blob);el.download=name;el.click();
    setTimeout(()=>URL.revokeObjectURL(el.href),3000);
  }
    function choose(){
    modal('导入对话','<input id="ps-file" type="file" accept=".zip,.json" hidden><button class="drop">'+icon('file-import')+'点击选择或拖入项目 ZIP、对话 JSON</button>'+
      '<p class="note">仅在本机读取。ZIP 内的代码不会自动解压或覆盖工作目录。</p>');
    const drop=$('.drop'),field=$('#ps-file');
    drop.onclick=()=>field.click();
    field.onchange=()=>loadFile(field.files[0]);
    drop.ondragover=e=>{e.preventDefault();drop.classList.add('over')};
    drop.ondragleave=()=>drop.classList.remove('over');
    drop.ondrop=e=>{e.preventDefault();loadFile(e.dataTransfer.files[0])};
  }
  async function loadFile(file){
    if(!file)return;
    await task('读取对话包',async()=>{
      const zip=/\.zip$/i.test(file.name);
      if(file.size>(zip?ProjectZip.maxBytes:120*1024*1024))throw Error('对话包过大，请分批导入');
      if(zip){
        const {meta,payload}=ProjectZip.read(new Uint8Array(await file.arrayBuffer()));
        preview({...payload,name:meta.name},meta.source);
      }else preview(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer())));
    });
  }
  function preview(pkg,source){
    if(pkg?.app!=='EggistChat'||pkg.version!==1||!Array.isArray(pkg.chats)||!pkg.chats.length||pkg.chats.length>10000||
      pkg.chats.some(c=>typeof c?.title!=='string'||!Array.isArray(c.messages)))throw Error('无法识别此对话包');
    staged=pkg;
    modal('导入预览','<div class="zip-summary">'+icon('file-zip')+'<div><b>'+safe(pkg.name||'外部导入')+'</b><small>'+pkg.chats.length+' 条对话</small></div></div>'+
      (source?'<p class="note">另含 '+source.files+' 个代码和资源文件，仅保留在 ZIP 中。</p>':'')+
      '<div class="scroll">'+pkg.chats.map((c,i)=>'<label class="option"><input type="checkbox" value="'+i+'" checked><b>'+safe(c.title)+'</b><small>'+
        (c.native?safe(c.native.turns?.length)+' 轮历史':c.messages.length+' 条消息')+'</small></label>').join('')+'</div>'+
      '<p class="note">完整载入需要当前账号仍可读取相同的源会话。请只导入可信来源的对话。</p>'+
      (pkg.chats.some(c=>c.native)?'<label class="option"><input id="ps-plain" type="checkbox"><b>只载入问答文本，忽略工具记录及附件</b></label>':''),
      button('save','保存到本机')+button('target','选择 Codex 项目',true));
  }
  async function targets(){
    const projects=await api('targets');
    if(!projects.length)throw Error('没有可用的本机项目，请先在 Codex 中添加项目');
    const defaultId=preferred||projects.find(p=>p.name===staged.name)?.id;
    if(preferred&&!projects.some(p=>p.id===preferred))throw Error('找不到指定的目标项目。已保存至本机，可从待载入列表重新选择。');
    const opts=projects.map(p=>'<option value="'+safe(p.id)+'" '+(p.id===defaultId?'selected':'')+'>'+safe(p.name)+' · '+safe(p.cwd)+'</option>').join('');
    modal('载入到 Codex','<p>'+staged.chats.length+' 条对话</p><label class="option"><input type="checkbox" id="ps-new"><b>新建项目，可改名</b></label>'+
      '<label id="ps-label">目标项目</label><select id="ps-target">'+opts+'</select>'+
      '<label id="ps-create" hidden>新项目名称<input maxlength="80" value="'+safe(staged.name)+'"></label>'+
      '<p class="note" id="ps-help"></p>',button('close','取消')+button('plan','核对导入',true));
    const isNew=$('#ps-new');
    isNew.onchange=()=>{
      $('#ps-create').hidden=!isNew.checked;
      $('#ps-label').textContent=isNew.checked?'在以下项目的同级目录创建':'目标项目';
      $('#ps-help').textContent=isNew.checked?'将创建独立的空文件夹，原项目保持不变。':'只添加新对话，跳过内容相同的记录。';
    };
    isNew.onchange();
  }
  let plan;
  dialog.addEventListener('close',()=>{if(!dialog.open){staged=null;plan=null;dialog.replaceChildren()}});
  async function task(label,fn){
    if(locked)return;
    locked=true;
    modal(label,'<p class="note" role="status">正在核对，请稍候…</p>');
    try{await fn()}
    catch(e){locked=false;modal('未完成', '<p class="error">'+safe(e.message)+'</p>',button('close','关闭'));await refresh()}
    finally{locked=false}
  }
  async function downloadArchive({scope,id,threadId,documentId,name},preview=false){
    const response=await fetch('/storage/archive/download',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({scope,id,threadId,documentId})});
    if(!response.ok)throw Error((await response.json()).message||'无法读取本机文件');
    const data=await response.blob();
    if(preview){
      modal(safe(name),'<div class="messages"><p>'+safe(await data.text())+'</p></div>',button('close','关闭'));
    }else sendDownload(data,name);
  }
  function archiveInfo(){
    const a=state.archive;
    if(!a||a.error)return;
    const missing=a.documents.missing,skipped=a.documents.skipped;
    const last=a.savedAt?new Date(a.savedAt).toLocaleString('zh-CN'):'尚无快照';
    const text='<p class="note">'+a.works+' 条 Work 原件 · '+a.documents.unique+' 份参考文档 · '+a.images.unique+' 张图片</p>'+
      '<code class="location">'+safe(a.directory)+'</code><p class="note">最近归档 '+safe(last)+'</p>'+
      (a.failed||a.incomplete?'<p class="error">'+a.failed+' 条失败，'+a.incomplete+' 条未完整。原存档仍保留。</p>':'')+
      '<p class="note">按会话引用统计，文档缺失 '+missing+' 次，跳过 '+skipped+' 次，读取失败 '+a.documents.failed+' 次。仅收录明确引用且可安全访问的本机文件。</p>'+
      '<p class="note">继续归档会核对当前账号下已关联的项目，每次最多更新 10 条 Work。活动中的对话只保存完整记录。不会修改 Codex 对话。</p>';
    modal('本机归档',text,button('close','关闭')+button('vault-save','继续归档',true));
  }
  function documents(p){
    const files=p.documents||[];
    const rows=files.map((d,i)=>'<div class="row"><div class="text"><b title="'+safe(d.title)+'">'+safe(d.title)+'</b><small>'+bytesText(d.size)+'</small></div>'+
      (/\.(md|txt|csv|tsv|markdown)$/i.test(d.title)&&d.size<=2*1024*1024?'<button class="link" data-act="document-view" data-id="'+i+'">查看</button>':'')+
      '<button class="link" data-act="document-download" data-id="'+i+'">导出</button></div>').join('');
    modal('参考文档与图片','<div class="scroll">'+rows+'</div>',button('close','关闭'));
  }
  async function readRecord(p,threadId,cursor=0){
    const t=p.threads.find(t=>t.id===threadId);
    const page=await api('read',{id:p.id,threadId,cursor,vault:!!t.vault});
    const body=page.messages.map(m=>'<small>'+(m.role==='user'?'我':'Codex')+'</small><p class="'+(m.role==='user'?'user':'assistant')+'">'+safe(m.text)+'</p>').join('');
    modal(safe(t.title),(page.savedAt?'<p class="note">存档于 '+safe(new Date(page.savedAt).toLocaleString('zh-CN'))+(page.total?' · '+(cursor+1)+' / '+page.total:'')+'</p>':'')+
      '<div class="messages">'+(body||'<p>原件中没有可显示的问答文本。</p>')+'</div>',
      (t.vault?button('vault-raw','导出原件'):'')+(cursor?button('vault-prev','上一页'):'')+(page.nextCursor!=null?button('vault-next','下一页'):'')+button('close','关闭'));
    const raw=dialog.querySelector('[data-act=vault-raw]');
    if(raw)raw.onclick=()=>downloadArchive({scope:state.scope,id:p.id,threadId,name:page.rawName}).catch(e=>notify(e.message));
    for(const n of [-1,1]){
      const move=dialog.querySelector('[data-act=vault-'+(n<0?'prev':'next')+']');
      if(move)move.onclick=()=>task('读取本机存档',()=>readRecord(p,threadId,cursor+n));
    }
  }
  async function click(e){
    const el=e.target.closest('[data-act]');
    if(!el||locked)return;
    const act=el.dataset.act,id=el.dataset.id;
    if(root.contains(el))preferred=el.closest('[data-project]')?.dataset.project||'';
    const p=project(preferred);
    if(popup.matches(':popover-open'))popup.hidePopover();
    const ids=el.closest('#batch')?[...selection]:undefined;
    switch(act){
      case 'close':return dialog.close();
      case 'overview':return desk.overview();
      case 'refresh':return refresh();
      case 'link':return desk.importProjects();
      case 'account':return desk.account();
      case 'grid':case 'list':mode=act;return tiles();
      case 'menu':return menu(p,el);
      case 'expand':if(expanded.has(p.id))expanded.delete(p.id);else expanded.add(p.id);return tiles();
      case 'back':case 'open':active=act==='open'?p.id:'';selection.clear();return render();
      case 'folder':
        modal('文件夹位置','<code class="location">'+safe(p.cwd)+'</code>',button('copy','复制路径')+(window.eggistDesk?.openStorageFolder?button('reveal','打开文件夹',true):''));
        return;
      case 'copy':await navigator.clipboard.writeText(p.cwd);el.textContent='已复制';return;
      case 'reveal':await window.eggistDesk.openStorageFolder(p.id);return dialog.close();
      case 'read':return task('读取对话',()=>readRecord(p,id));
      case 'vault':return archiveInfo();
      case 'vault-save':return task('更新本机归档',async()=>{
        const result=await api('archive/continue',{confirm:true});
        await refresh();
        modal('归档进度','<p class="note">已保存 '+result.saved+' 条，失败 '+result.failed+' 条，剩余 '+result.remaining+' 条待核对。</p>',
          button('close','关闭')+(result.remaining?button('vault','查看归档',true):''));
      });
      case 'documents':return documents(p);
      case 'document-view':case 'document-download':{
        const file=p.documents[+id];
        return downloadArchive({scope:state.scope,id:p.id,threadId:file.threadId,documentId:file.id,name:file.title},act==='document-view');
      }
      case 'import':return choose();
      case 'export':case 'zip':case 'reload':
        return task('读取 Codex 完整历史',async()=>{
          const pkg=await api('export',{id:p.id,ids});
          if(act==='zip')return zipDialog(pkg);
          if(act==='reload')return preview(pkg);
          modal('导出项目对话','<p>'+safe(p.name)+' · '+pkg.chats.length+' 条对话</p><p class="note">包含工具输出、路径和可能敏感的对话内容，请妥善保管。</p>',button('close','取消')+button('json','下载 JSON',true));
          staged=pkg;
        });
      case 'json':
        sendDownload(new Blob([JSON.stringify(staged)],{type:'application/json'}),staged.name+'.eggchat.json');
        return dialog.close();
      case 'pending':return task('读取本机存档',async()=>preview(await api('pending',{id})));
      case 'save':case 'target':{
        const chats=[...dialog.querySelectorAll('.scroll input:checked')].map(i=>staged.chats[i.value]);
        if(!chats.length){dialog.querySelector('.note').textContent='请至少选择一条对话';return}
        const plain=$('#ps-plain')?.checked;
        return task('校验本机存档',async()=>{
          staged={...staged,chats};
          if(plain){
            await api('save',{pkg:staged});
            staged={...staged,chats:chats.map(({title,messages})=>({title,messages}))};
          }
          packageId=(await api('save',{pkg:staged})).id;
          await refresh();
          if(act==='save'){dialog.close();notify('已保存到个人存储');return}
          await targets();
        });
      }
      case 'plan':{
        const targetId=$('#ps-target').value,create=$('#ps-new').checked,name=$('#ps-create input').value;
        return task('核对项目与历史',async()=>{
          plan=await api('plan',{id:packageId,create,name,targetId,parentId:targetId});
          const count=plan.items.filter(x=>!x.skip).length;
          modal('确认载入',(plan.create?'新建项目':'目标项目')+' · '+safe(plan.name)+'<code class="location">'+safe(plan.cwd)+'</code>'+
            '<b>写入 '+count+' 条 · 跳过 '+(plan.items.length-count)+' 条重复对话</b><div class="scroll">'+
            plan.items.map(x=>'<div class="option"><b>'+safe(x.title)+'</b><small>'+(x.skip?'跳过':'新增')+'</small></div>').join('')+'</div>'+
            '<p class="note">原生历史使用 Codex 分支，依赖源会话。请保留原件和导出包。不会执行对话中的命令。</p>',
            button('close','取消')+button('commit',count?'确认载入':'确认跳过',true));
        });
      }
      case 'commit':return task('正在写入并回读 Codex',async()=>{
        const result=await api('commit',{token:plan.token}),ok=result.results.filter(r=>r.threadId),failure=result.results.find(r=>r.error);
        modal(result.complete?'核对完成':'部分未完成','<p>'+safe(result.name)+' · 已回读 '+ok.length+' 条，跳过 '+result.results.filter(r=>r.skipped).length+' 条，共 '+result.total+' 条</p>'+
          (failure?'<p class="error">'+safe(failure.error)+'。存档已保留。</p>':''),button('close','完成',true));
        await refresh();
      });
    }
  }
  for(const node of [root,popup,dialog])node.addEventListener('click',e=>click(e).catch(err=>modal('未完成','<p class="error">'+safe(err.message)+'</p>',button('close','关闭'))));
  const isBusy=()=>locked||dialog.open;
  return {mount,isBusy,downloadArchive,hasContext:()=>!!active||!!query||isBusy()};
})();
