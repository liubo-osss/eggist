/* Shared public message content, manual titles and image viewer. */
(function(root,factory){const api=factory(root);if(typeof module==='object'&&module.exports)module.exports=api;else root.ContentUI=api;})(globalThis,function(root){
 'use strict';
 const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const store=()=>typeof Store!=='undefined'?Store:root.Store;
 const base=()=>root.location?.protocol==='file:'?'http://localhost:41783':'';
 function url(value){const s=String(value||'');if(/^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(s))return s;if(/^\/media\/[a-f0-9]{64}\?token=[a-f0-9]{48}$/.test(s))return base()+s;if(/^https?:\/\//i.test(s))return s;return '';}
 function imageHTML(ref={},label=''){
  const src=url(ref.dataUrl||ref.url||(ref.data?'data:image/png;base64,'+ref.data:'')),name=label||ref.name||'图片';
  if(!src){ref.missingId ||= root.crypto?.randomUUID?.()||String(Math.random());return '<span class="content-missing" role="status">'+esc(name)+' · 原图暂不可用'+(ref.path?' · '+esc(ref.path):'')+' <button type="button" data-relink-image="'+esc(ref.missingId)+'">重新添加原图</button></span>';}
  if(/^https?:/.test(src)&&!src.startsWith(base()+'/media/')&&!ref.resourceId)return '<button type="button" class="content-remote" data-load-image="'+esc(src)+'" data-name="'+esc(name)+'">加载图片 · '+esc(name)+'</button>';
  return '<button type="button" class="content-image" data-image-src="'+esc(src)+'" data-image-name="'+esc(name)+'" aria-label="查看原图 '+esc(name)+'"><img src="'+esc(src)+'" alt="'+esc(name)+'" loading="lazy"></button>';
 }
 const kinds={agent_message:'message',agentMessage:'message',commandExecution:'command',command_execution:'command',
   file_change:'file',fileChange:'file',mcp_tool_call:'mcp',mcpToolCall:'mcp',dynamicToolCall:'mcp',
   functionCallOutput:'tool',webSearch:'search',web_search:'search',todo_list:'plan',todo:'plan'};
 function normal(p){
  const type=p.kind||p.type;
  return {...p,kind:kinds[type]||type,exitCode:p.exitCode??p.exit_code,output:p.output??p.aggregatedOutput??p.aggregated_output};
 }
 const failed=p=>p.status==='failed'||!!p.error||Number.isInteger(p.exitCode)&&p.exitCode!==0;
 const pre=s=>s?'<pre>'+esc(typeof s==='string'?s:JSON.stringify(s,null,2))+'</pre>':'';
 function parts(list,markdown){
  const items=(list||[]).filter(Boolean).map(normal);
  const steps=[],body=[],sources=[];
  for(const p of items){
   if(p.kind==='search')sources.push(...(p.results||[]));
   if(p.kind==='message'&&p.phase!=='commentary'||['plan','image','resource'].includes(p.kind))body.push(p);
   else if(p.kind!=='reasoning'||p.text)steps.push(p);
  }
  // Tool metadata is never a title. Old archives may have no phase at all.
  const counts=[['command','条命令'],['file','次文件变更'],['search','次搜索']].map(([kind,label])=>{
    const n=steps.filter(p=>p.kind===kind).length;
    return n?n+' '+label:'';
  }).filter(Boolean);
  const activity=steps.length?'<details class="br-process" data-work-part="process-'+esc(steps[0].id)+'"><summary>查看过程'+
   (steps.some(failed)?' · 有步骤失败':counts.length?' · '+counts.join('、'):' · '+steps.length+' 项')+'</summary>'+
   steps.map(p=>part(p,markdown)).join('')+'</details>':'';
  const seen=new Set(),links=[];
  for(const r of sources){
   let u;try{u=new URL(r.url);}catch{continue;}
   if(!['http:','https:'].includes(u.protocol)||u.username||u.password||seen.has(u.href))continue;
   seen.add(u.href);
   links.push('<div class="bt-source"><a target="_blank" rel="noopener noreferrer" href="'+esc(u.href)+'">'+
    esc(r.title||u.hostname)+'</a><small>'+esc(u.hostname)+'</small>'+(r.snippet?'<p>'+esc(r.snippet)+'</p>':'')+'</div>');
  }
  return activity+body.map(p=>part(p,markdown)).join('')+(links.length?'<details class="bt-sources"><summary>来源 · '+links.length+'</summary>'+links.join('')+'</details>':'');
 }
 function part(p,markdown=s=>'<p>'+esc(s)+'</p>'){
  p=normal(p);
  if(p.kind==='message')return '<div class="content-prose">'+markdown(p.text||'')+'</div>';
  if(p.kind==='image')return '<figure class="content-figure"><figcaption>'+esc(p.viewed?'已查看图片':p.status==='inProgress'?'正在生成图片':p.failure?'图片生成失败':'图片')+'</figcaption>'+imageHTML(p.image||p)+(p.failure?'<p>'+esc(p.failure.message||p.failure)+'</p>':'')+'</figure>';
  if(['todo','todo_list','plan'].includes(p.kind))return '<section class="content-plan"><b>工作计划</b>'+(p.text?markdown(p.text):'')+(p.items||[]).map(i=>'<div>'+esc(i.completed||i.status==='completed'?'✓ ':i.status==='inProgress'?'◌ ':'○ ')+esc(i.text||i.step||'')+'</div>').join('')+'</section>';
  if(p.kind==='search')return '<details class="content-process" data-part-id="'+esc(p.id)+'"><summary>搜索网页</summary>'+pre(p.query)+'</details>';
  if(p.kind==='resource')return '<p>'+(/^(https?:)\/\//i.test(p.url||'')?'<a href="'+esc(p.url)+'" target="_blank" rel="noopener noreferrer">'+esc(p.name||'文件')+'</a>':esc(p.name||'附件'))+(p.text?'<pre>'+esc(p.text)+'</pre>':'')+'</p>';
  const names={reasoning:'思考摘要',command:'执行命令',file:'文件变更',mcp:'工具调用',tool:'工具结果',activity:'工作过程'};
  let detail='';
  if(p.content?.length)detail=p.content.map(x=>part(x,markdown)).join('');
  else if(p.kind==='file')detail=(p.changes||[]).map(c=>'<details><summary>'+esc(c.path||c.file||'文件')+'</summary><pre>'+esc(c.diff||c.patch||JSON.stringify(c,null,2))+'</pre></details>').join('');
  else if(p.kind==='mcp'&&p.result?.content)detail=p.result.content.map(c=>c.type==='image'?imageHTML(c):'<pre>'+esc(c.text||c.name||c.type)+'</pre>').join('');
  else detail=p.text||p.output?'<pre>'+esc(p.text||p.output)+'</pre>':p.result?'<pre>'+esc(JSON.stringify(p.result,null,2).slice(0,30000))+'</pre>':'';
  const label=Object.hasOwn(names,p.kind)?names[p.kind]:'工作过程';
  const status=failed(p)?' · 未成功':p.done===false?' · 进行中':'';
  return '<details class="content-process" data-work-part="'+esc(p.id)+'" data-part-id="'+esc(p.id)+'"><summary>'+label+status+'</summary>'+
   pre(p.command||p.tool||p.label)+detail+(Number.isInteger(p.exitCode)?'<small>退出码 '+p.exitCode+'</small>':'')+
   (p.error&&!p.result?pre(p.error):'')+'</details>';
 }
 function attachments(list){return (list||[]).map(a=>a.type==='image'||a.dataUrl||a.resourceId?imageHTML(a):'<details class="content-attachment"><summary>'+esc(a.name||'文件')+'</summary><pre>'+esc(a.text||'暂无文件内容')+'</pre></details>').join('');}
 // Read original bytes only for explicit model submissions.
 async function inputImage(a){const u=a.dataUrl||a.url;if(/^data:image\//.test(u||''))return u;if(!a.resourceId||!url(u))throw Error('图片原件不可用，请重新添加');const r=await fetch(url(u));if(!r.ok)throw Error('无法读取图片原件');const blob=await r.blob();return new Promise((ok,no)=>{const reader=new FileReader();reader.onload=()=>ok(reader.result);reader.onerror=no;reader.readAsDataURL(blob);});}
 async function persist(list,owner){return Promise.all((list||[]).map(async a=>{if(a.type!=='image'||!a.dataUrl||a.resourceId)return a;try{const r=await fetch(base()+'/media/upload',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({data:a.dataUrl,name:a.name,owner})});if(!r.ok)throw Error('保存图片失败');return await r.json();}catch{if(root.indexedDB){await cache(a);}if(typeof toast==='function')toast('图片已留在本机缓存，代理连接后可重试保存');return a;}}));}
 async function cache(a){return new Promise((ok,no)=>{const req=indexedDB.open('eggist-media',1);req.onupgradeneeded=()=>req.result.createObjectStore('images',{keyPath:'dataUrl'});req.onerror=()=>no(req.error);req.onsuccess=()=>{const db=req.result,t=db.transaction('images','readwrite');t.objectStore('images').put(a);t.oncomplete=()=>{db.close();ok();};t.onerror=()=>{db.close();no(t.error);};};});}
 function setTitle(target,title,message=false){title=String(title).trim();if(!title||title.length>200)throw Error('标题请填写 1–200 个字符');if(message){target.summary=title;target.summaryManual=true;target.summaryStatus='ready';}else{target.title=title;target.titleManual=true;}return title;}
 if(!root.document)return {esc,url,imageHTML,part,parts,attachments,setTitle};
 let viewer=null,images=[],at=0,zoom=1,restoreFocus=null;
 function close(){if(viewer){viewer.remove();viewer=null;restoreFocus?.focus?.({preventScroll:true});}}
 function show(source,name,group){
  close();restoreFocus=document.activeElement;images=group?.length?group:[{src:source,name}];at=Math.max(0,images.findIndex(i=>i.src===source));
  viewer=document.createElement('dialog');viewer.className='content-viewer';viewer.innerHTML='<header><span></span><button data-view="prev" aria-label="上一张">←</button><button data-view="next" aria-label="下一张">→</button><button data-view="fit">适应窗口</button><button data-view="actual">实际像素</button><button data-view="minus">−</button><button data-view="plus">+</button><button data-view="copy">复制图片</button><a data-view="save" download>另存图片</a><button data-view="close" aria-label="关闭原图">×</button></header><div class="content-image-stage"><img alt=""></div><footer role="status"></footer>';
  document.body.append(viewer);viewer.showModal();viewer.addEventListener('cancel',close);viewer.addEventListener('click',e=>{if(e.target===viewer)close();const a=e.target.closest('[data-view]')?.dataset.view;if(!a)return;
   if(a==='close')close();if(a==='prev'||a==='next'){at=(at+(a==='prev'?-1:1)+images.length)%images.length;paint();}
   if(a==='fit'){zoom=1;scale(false);}if(a==='actual'){zoom=1;scale(true);}if(a==='plus'||a==='minus'){zoom=Math.max(.1,Math.min(8,zoom*(a==='plus'?1.25:.8)));scale(true);}
   if(a==='copy')copyImage().catch(e=>status(e.message));
  });
  const stage=viewer.querySelector('.content-image-stage');let drag=null;
  stage.onpointerdown=e=>{if(e.button!==0)return;drag={x:e.clientX,y:e.clientY,l:stage.scrollLeft,t:stage.scrollTop};stage.setPointerCapture(e.pointerId);};
  stage.onpointermove=e=>{if(drag){stage.scrollLeft=drag.l+drag.x-e.clientX;stage.scrollTop=drag.t+drag.y-e.clientY;}};stage.onpointerup=()=>drag=null;
  viewer.addEventListener('keydown',e=>{if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();at=(at+(e.key==='ArrowLeft'?-1:1)+images.length)%images.length;paint();}});
  paint();
 }
 function status(s){if(viewer)viewer.querySelector('footer').textContent=s;}
 function scale(actual){const img=viewer?.querySelector('.content-image-stage img');if(!img)return;img.style.width=actual?img.naturalWidth*zoom+'px':'';img.style.maxWidth=actual?'none':'100%';img.style.maxHeight=actual?'none':'100%';}
 function paint(){zoom=1;const im=images[at],img=viewer.querySelector('img');viewer.querySelector('header span').textContent=(at+1)+' / '+images.length+' · '+im.name;const link=viewer.querySelector('[data-view=save]');link.href=im.src;link.download=im.name||'image.png';img.onload=()=>{scale(false);status(img.naturalWidth+' × '+img.naturalHeight+' 像素');};img.onerror=()=>status('原图暂不可用，可重新加载或重新添加文件');img.src=im.src;img.alt=im.name;scale(false);}
 async function copyImage(){const img=viewer.querySelector('img');const canvas=document.createElement('canvas');canvas.width=img.naturalWidth;canvas.height=img.naturalHeight;canvas.getContext('2d').drawImage(img,0,0);const blob=await new Promise(r=>canvas.toBlob(r,'image/png'));await navigator.clipboard.write([new ClipboardItem({'image/png':blob})]);status('图片已复制');}
 let titleEditor=null;
 function isEditing(cardId,messageId){return titleEditor?.cardId===cardId&&(titleEditor.messageId||"")===(messageId||"")}
 function edit(card,message,project){
  if(titleEditor){titleEditor.input.focus();return;}
  const id=card.id,mid=message?.id,pid=project.id;
  const find=()=>{const p=store().state.projects.find(p=>p.id===pid),c=p?.board.cards.find(c=>c.id===id);return {p,c,m:mid?c?.messages?.find(m=>m.id===mid):null}};
  const heading=()=>mid?document.querySelector('[data-thread-id="'+CSS.escape(id)+'"] [data-message-id="'+CSS.escape(mid)+'"] .board-message-title'):document.querySelector('[data-card-id="'+CSS.escape(id)+'"] .thread-card-title,[data-card-id="'+CSS.escape(id)+'"] h3');
  if(!heading()){root.toast?.("请在白板上编辑此标题");return;}
  const original=mid?message.summary||root.TitleRules?.source(card,message).title||"":card.title||"";
  const input=document.createElement("input");input.className="content-title-input";input.setAttribute("aria-label","编辑标题");input.maxLength=200;input.value=original;
  document.body.append(input);titleEditor={cardId:id,messageId:mid,input};let composing=false,frame,ending=false;
  function finish(save){
   if(ending)return;ending=true;
   const text=input.value.trim(),now=find();
   if(save&&text&&text!==original&&now.c&&(!mid||now.m)){
    const ok=store().commitBoard(p=>{
     const c=p.board.cards.find(c=>c.id===id),m=mid?c.messages.find(m=>m.id===mid):null;setTitle(m||c,text,!!mid);
     if(!mid&&c.workVersion&&p.workHistory?.[id]){p.workHistory[id].title=c.title;p.workHistory[id].titleManual=true;}
    },pid);
    if(!ok){ending=false;input.focus();root.toast?.("标题保存失败，草稿已保留");return;}
    const saved=find();if(!mid&&saved.c.type==="chat")root.syncChatEntry?.(saved.c,saved.p);
   }
   cancelAnimationFrame(frame);titleEditor=null;input.remove();root.renderAll?.();
  }
  function position(){
   if(!titleEditor)return;const h=heading();
   if(!h||!h.getClientRects().length||store().state.activeProjectId!==pid){finish(false);return;}
   const r=h.getBoundingClientRect(),style=getComputedStyle(h),scale=r.width/(h.offsetWidth||r.width);
   input.style.cssText="left:"+r.left+"px;top:"+r.top+"px;width:"+Math.max(110,r.width)+"px;height:"+Math.max(25,r.height)+"px;font-size:"+(parseFloat(style.fontSize)*scale)+"px;font-weight:"+style.fontWeight+";line-height:"+Math.max(25,r.height)+"px";
   frame=requestAnimationFrame(position);
  }
  input.addEventListener("compositionstart",()=>composing=true);input.addEventListener("compositionend",()=>composing=false);
  input.onkeydown=e=>{e.stopPropagation();if(composing||e.isComposing||e.keyCode===229)return;if(e.key==="Enter"||e.key==="Escape"){e.preventDefault();finish(e.key==="Enter")}};
  input.onpointerdown=e=>e.stopPropagation();input.onblur=()=>{if(!composing)finish(true)};
  position();input.focus({preventScroll:true});input.select();
 }
 function targetOf(el){const node=el.closest('[data-card-id],[data-thread-id],[data-object-id]'),id=node?.dataset.cardId||node?.dataset.threadId||node?.dataset.objectId||el.dataset.id,project=store()?.project?.();let card=project?.board?.cards.find(c=>c.id===id);if(!card&&el.dataset.id)card=project?.board.cards.find(c=>c.id===el.dataset.id);if(!card&&el.closest('#chat-scroll'))card=store()?.card(store().state.activeChatCardId);if(!card&&el.closest('.wb-detail'))card=project?.board?.cards.find(c=>c.id===el.closest('[data-work-detail]')?.dataset.workDetail);const mid=el.closest('[data-message-id]')?.dataset.messageId;return {card,project,message:mid?card?.messages?.find(m=>m.id===mid):null};}
 document.addEventListener('pointerdown',e=>{if(e.target.closest('[data-image-src],[data-title-edit],[data-load-image]'))e.stopImmediatePropagation();},true);
 document.addEventListener('dblclick',e=>{
  const title=e.target.closest('.board-message-title,.thread-card-title,.card h3');
  if(title&&!title.closest('.content-prose,.content-process,.wb-result')){e.preventDefault();e.stopImmediatePropagation();const {card,project,message}=targetOf(title);if(card)edit(card,message,project);return;}
  if(e.target.closest('[data-image-src],[data-title-edit],[data-load-image]')){e.preventDefault();e.stopImmediatePropagation();}
 },true);
 document.addEventListener('keydown',e=>{
  if(e.key!=="F2")return;const title=e.target.closest('.board-message-title,.thread-card-title,.card h3');
  if(title){e.preventDefault();e.stopImmediatePropagation();const {card,project,message}=targetOf(title);if(card)edit(card,message,project);}
 },true);
 document.addEventListener('click',e=>{
  const relink=e.target.closest('[data-relink-image]');if(relink){e.preventDefault();e.stopImmediatePropagation();const input=document.createElement('input');input.type='file';input.accept='image/png,image/jpeg,image/webp,image/gif';input.onchange=async()=>{const f=input.files[0];if(!f)return;if(f.size>10*1024*1024){root.toast?.('图片不能超过 10 MiB');return;}try{const dataUrl=await new Promise((ok,no)=>{const r=new FileReader();r.onload=()=>ok(r.result);r.onerror=no;r.readAsDataURL(f);});const [asset]=await persist([{type:'image',name:f.name,size:f.size,dataUrl}],store().project().id);const seen=new Set();function visit(v){if(!v||typeof v!=='object'||seen.has(v))return;seen.add(v);if(v.missingId===relink.dataset.relinkImage){Object.assign(v,asset,{missing:false});delete v.path;delete v.data;}for(const c of Object.values(v))visit(c);}visit(store().state.projects);store().save();root.renderAll?.();}catch(error){root.toast?.(error.message);}};input.click();return;}
  const copy=e.target.closest('[data-content-copy]');if(copy){e.preventDefault();e.stopImmediatePropagation();navigator.clipboard.writeText(copy.parentElement.querySelector('code').textContent).then(()=>copy.textContent='已复制').catch(()=>copy.textContent='复制失败');return;}
  const load=e.target.closest('[data-load-image]');if(load){e.preventDefault();e.stopImmediatePropagation();const box=document.createElement('div');box.innerHTML=imageHTML({resourceId:'remote',url:load.dataset.loadImage,name:load.dataset.name});load.replaceWith(...box.childNodes);return;}
  const btn=e.target.closest('[data-image-src]');if(btn){e.preventDefault();e.stopImmediatePropagation();const group=btn.closest('.msg,.board-message,.wb-detail-message,.wp-message')||btn.parentElement;show(btn.dataset.imageSrc,btn.dataset.imageName,[...group.querySelectorAll('[data-image-src]')].map(b=>({src:b.dataset.imageSrc,name:b.dataset.imageName})));return;}
  const attach=e.target.closest('[data-attach-board]');if(attach){e.preventDefault();e.stopImmediatePropagation();const p=store().project(),source=p.board.cards.find(c=>c.id===attach.dataset.id);if(source?.type==='image'){const c=root.createChatCard({title:'图片对话',from:source});store().state.attachments=[{type:'image',name:source.title||'白板图片',dataUrl:source.src,size:Math.ceil(source.src.length*.75)}];store().state.draft='';root.setComposerTarget('new',c.id);store().saveDraft();store().save();root.renderAll();}return;}
  const title=e.target.closest('[data-title-edit],[data-action=rename-card]');if(title){e.preventDefault();e.stopImmediatePropagation();const {card,project,message}=targetOf(title);if(card)edit(card,message,project);}
 },true);
 function decorate(){for(const code of document.querySelectorAll('.msg pre>code,.content-process pre>code')){if(code.parentElement.querySelector('[data-content-copy]'))continue;const b=document.createElement('button');b.type='button';b.dataset.contentCopy='';b.textContent='复制代码';b.className='content-code-copy';code.parentElement.append(b);}for(const title of document.querySelectorAll('.card h3,.board-message-title,.wb-detail-head h1,.thread-card-title')){if(title.querySelector('[data-title-edit]')||title.closest('button,.content-prose,.content-process,.content-plan,.wb-result,.board-content-details'))continue;const t=targetOf(title);if(!t.card)continue;title.tabIndex=0;title.title="双击修改标题，或按 F2";const b=document.createElement('button');b.type='button';b.dataset.titleEdit='';b.className='content-title-edit';b.title='重命名标题';b.setAttribute('aria-label','重命名标题');b.innerHTML='<svg aria-hidden="true"><use href="#i-edit"></use></svg>';title.append(b);}}
 let scheduled=false;new MutationObserver(()=>{if(scheduled)return;scheduled=true;queueMicrotask(()=>{scheduled=false;decorate();});}).observe(document.documentElement,{childList:true,subtree:true});root.addEventListener('DOMContentLoaded',decorate);
 return {esc,url,imageHTML,part,parts,attachments,setTitle,modelUrl:inputImage,persist,show,close,edit,isEditing};
});
