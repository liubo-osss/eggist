/* Shared public message content, manual titles and image viewer. */
(function(root,factory){const api=factory(root);if(typeof module==='object'&&module.exports)module.exports=api;else root.ContentUI=api;})(globalThis,function(root){
 'use strict';
 const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const base=()=>root.location?.protocol==='file:'?'http://localhost:41783':'';
 function url(value){const s=String(value||'');if(/^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(s))return s;if(/^\/media\/[a-f0-9]{64}\?token=[a-f0-9]{48}$/.test(s))return base()+s;if(/^https?:\/\//i.test(s))return s;return '';}
 function imageHTML(ref={},label=''){
  const src=url(ref.dataUrl||ref.url||(ref.data?'data:image/png;base64,'+ref.data:'')),name=label||ref.name||'图片';
  if(!src)return '<span class="content-missing" role="status">'+esc(name)+' · 原图暂不可用</span>';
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
 document.addEventListener('pointerdown',e=>{if(e.target.closest('[data-image-src],[data-load-image]'))e.stopImmediatePropagation();},true);
 document.addEventListener('click',e=>{
  const copy=e.target.closest('[data-content-copy]');if(copy){e.preventDefault();e.stopImmediatePropagation();navigator.clipboard.writeText(copy.parentElement.querySelector('code').textContent).then(()=>copy.textContent='已复制').catch(()=>copy.textContent='复制失败');return;}
  const load=e.target.closest('[data-load-image]');if(load){e.preventDefault();e.stopImmediatePropagation();const box=document.createElement('div');box.innerHTML=imageHTML({resourceId:'remote',url:load.dataset.loadImage,name:load.dataset.name});load.replaceWith(...box.childNodes);return;}
  const btn=e.target.closest('[data-image-src]');if(btn){e.preventDefault();e.stopImmediatePropagation();const group=btn.closest('.msg,.wp-message')||btn.parentElement;show(btn.dataset.imageSrc,btn.dataset.imageName,[...group.querySelectorAll('[data-image-src]')].map(b=>({src:b.dataset.imageSrc,name:b.dataset.imageName})));return;}
 },true);
 function decorate(){for(const code of document.querySelectorAll('.msg pre>code,.content-process pre>code')){if(code.parentElement.querySelector('[data-content-copy]'))continue;const b=document.createElement('button');b.type='button';b.dataset.contentCopy='';b.textContent='复制代码';b.className='content-code-copy';code.parentElement.append(b);}}
 let scheduled=false;new MutationObserver(()=>{if(scheduled)return;scheduled=true;queueMicrotask(()=>{scheduled=false;decorate();});}).observe(document.documentElement,{childList:true,subtree:true});root.addEventListener('DOMContentLoaded',decorate);
 return {esc,url,imageHTML,part,parts,attachments,setTitle,modelUrl:inputImage,persist,show,close};
});
