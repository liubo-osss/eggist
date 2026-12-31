// Account-scoped, local helpers. Editing a result never changes the original transcript.
window.BotTools=function(options){
  'use strict';
  const {root,room,scope,key,warn}=options;
  const esc=ContentUI.esc, $=s=>root.querySelector(s);
  let dialog,owner,selected=[],loadedScope='',records=[],db,epoch=0;
  const uploads=new Map(),observed=new Map();
  const btn=(id,text)=>'<button type="button" data-bt="'+id+'">'+esc(text)+'</button>';
  function close(){dialog?.close();dialog?.remove();dialog=null;}
  function show(title,html){
    close();
    owner=room();
    const d=dialog=document.createElement('dialog');
    d.className='bt-dialog';
    d.setAttribute('aria-label',title);
    d.innerHTML='<header><strong>'+esc(title)+'</strong>'+btn('close','关闭')+'</header><section>'+html+'</section><div role="alert"></div>';
    d.addEventListener('cancel',e=>{e.preventDefault();close();});
    d.addEventListener('click',handle);
    document.body.append(d);d.showModal();
    return d;
  }
  function error(e){
    if(dialog)dialog.querySelector('[role=alert]').textContent=e.message;
    else warn(e);
  }
  function append(text){
    if(owner&&dialog&&room()!==owner)throw Error('会话已切换，请重新打开');
    const input=$('.br-input');
    if(input.readOnly||$('.br-asks [data-request]'))throw Error('请先处理当前请求');
    const value=[input.value.trimEnd(),text].filter(Boolean).join('\n\n');
    if(value.length>input.maxLength)throw Error('内容超过输入上限，请缩短或分批加入');
    input.value=value;close();input.focus();input.scrollTop=input.scrollHeight;
  }
  function attachments(){return [...(uploads.get(key())||[])];}
  function paintFiles(){
    if(!$('.bt-files'))return;
    $('.bt-files').innerHTML=attachments().map((a,i)=>btn('remove-'+i,'移除 '+a.name)).join('');
  }
  function attach(dataUrl,name){
    const list=attachments();
    if(!/^data:image\/(png|jpeg|webp|gif);base64,/.test(dataUrl)||list.length>=8||
       list.reduce((n,f)=>n+f.dataUrl.length,dataUrl.length)>6000000)throw Error('只支持图片，总大小请控制在 4 MB 内');
    list.push({type:'image',name,dataUrl});
    uploads.set(key(),list);paintFiles();close();$('.br-input').focus();
  }
  function sent(c){
    const used=new Set(c.sentImages);
    const rest=attachments().filter(a=>!used.has(a));
    if(!rest.length)uploads.delete(key());else uploads.set(key(),rest);
    paintFiles();
  }
  function reset(){
    epoch++;uploads.clear();close();loadedScope='';records=[];observed.clear();
    db?.close();db=null;document.querySelector('.bt-notice')?.remove();
  }
  async function storage(){
    if(db)return db;
    const at=scope();
    if(!at)throw Error('正在核对账号，请稍后重试');
    return new Promise((ok,no)=>{
      const r=indexedDB.open('eggist-bot-tools-'+at,1);
      r.onupgradeneeded=()=>r.result.createObjectStore('items',{keyPath:'id'});
      r.onerror=()=>no(r.error);
      r.onsuccess=()=>{
        if(at!==scope()){r.result.close();return no(Error('账号已切换'));}
        if(db)r.result.close();else db=r.result;
        ok(db);
      };
    });
  }
  async function access(method,value){
    const account=scope(),conn=await storage();
    if(account!==scope())throw Error('账号已切换');
    return new Promise((ok,no)=>{
      const tx=conn.transaction('items',method==='getAll'?'readonly':'readwrite');
      const store=tx.objectStore('items'),request=method==='getAll'?store.getAll():store[method](value);
      tx.oncomplete=()=>account===scope()?ok(request.result):no(Error('账号已切换'));
      tx.onabort=()=>no(tx.error||Error('无法保存本机数据'));
    });
  }
  async function save(item){
    const rec={id:crypto.randomUUID(),...item,updated:Date.now()};
    await access('put',rec);
    records=[rec,...records.filter(r=>r.id!==rec.id)];
    return rec;
  }
  function notice(text){
    let n=document.querySelector('.bt-notice');
    if(!n){
      n=document.createElement('div');n.className='bt-notice';n.setAttribute('role','status');
      document.body.append(n);
    }
    const b=document.createElement('button');b.type='button';b.textContent=text;b.title='点击关闭';
    b.onclick=()=>b.remove();n.append(b);
    if(n.childElementCount>4)n.firstElementChild.remove();
  }
  function tick(){
    for(const r of records){
      if(r.kind!=='reminder'||r.paused||r.due>Date.now()||r.fired)continue;
      r.fired=true;notice('提醒 · '+r.name);
      save(r).catch(error);
    }
  }
  setInterval(tick,10000);
  function update(rooms){
    if(!scope())return;
    if(loadedScope!==scope()){
      loadedScope=scope();
      const stamp=++epoch;
      access('getAll').then(items=>{
        if(stamp!==epoch)return;
        records=items.sort((a,b)=>b.updated-a.updated);tick();
      }).catch(()=>{if(stamp===epoch)loadedScope='';});
    }
    for(const r of rooms){
      const was=observed.get(r.projectId);
      observed.set(r.projectId,r.status);
      if(was&&was!==r.status&&['starting','running','approval','stopping','reconciling'].includes(was)&&
        (document.hidden||room()?.projectId!==r.projectId||!root.classList.contains('active'))){
        const label={approval:'需要确认',failed:'执行失败',completed:'已完成',interrupted:'已停止'}[r.status];
        if(label){const text=(r.name||'Bot')+' · '+label;
          if(window.BotPatrol)window.BotPatrol.notify(r.bot,r.status,text);else notice(text);
        }
      }
    }
  }
  function mount(){close();paintFiles();}
  function decorate(el=$('.br-feed')){
    if(!el)return;
    const add=(selector,action,label)=>{
      for(const node of el.querySelectorAll(selector)){
        if(node.dataset.enhanced||node.closest('.br-process,.br-original'))continue;
        node.dataset.enhanced='1';
        node.insertAdjacentHTML('afterend',btn(action,label));
      }
    };
    add('.content-plan','plan','调整计划');
    add('.content-prose table','table','查看数据');
    add('.content-prose pre','code','编辑副本');
    add('.content-image','image','选区编辑');
    for(const a of el.querySelectorAll('.content-prose a[href^="http"]')){
      if(a.dataset.preview)continue;
      try{
        const u=new URL(a.href);
        a.dataset.preview=u.hostname+u.pathname.slice(0,70);
        a.title=a.dataset.preview;
      }catch{}
    }
  }
  function editor(text='',type='text',name='未命名文档.md',item){
    const plan=type==='plan';
    const d=show(plan?'调整计划':'编辑副本',
      (!plan?'<input aria-label="文件名" maxlength="100" value="'+esc(name)+'">':'<p>修改步骤后加入输入框，确认内容后再发送或立即补充。</p>')+
      '<textarea aria-label="编辑内容" spellcheck="false" maxlength="300000"></textarea><article hidden></article>'+
      '<footer>'+(!plan?btn('preview','预览')+btn('save','保存到文件库')+btn('download','下载'):'')+btn('use','加入输入框')+'</footer>');
    const area=d.querySelector('textarea'),preview=d.querySelector('article');
    area.value=text;area.focus();
    d.command=async(act,b)=>{
      const value=area.value,filename=d.querySelector('input')?.value.trim()||name;
      if(act==='use')append((plan?'请将计划调整为：\n':'')+value);
      if(act==='preview'){
        area.hidden=!area.hidden;preview.hidden=!area.hidden;
        b.textContent=area.hidden?'编辑':'预览';
        if(type==='code')preview.textContent=value;
        else preview.innerHTML=mdToHtml(value);
      }
      if(act==='save'){
        item=await save({...item,kind:type,name:filename,text:value});
        b.textContent='已保存';
        area.oninput=()=>{b.textContent='保存到文件库';};
      }
      if(act==='download')download(filename,new Blob([value],{type:'text/plain'}));
    };
  }
  function download(name,blob){
    const a=document.createElement('a');
    a.href=URL.createObjectURL(blob);a.download=name.replace(/[\\/:*?"<>|]/g,'_');a.click();
    setTimeout(()=>URL.revokeObjectURL(a.href),30000);
  }
  function library(reminders=false){
    const d=show(reminders?'定时提醒':'本机文件库',
      (reminders?'<p>客户端打开时提醒。关闭期间到期的提醒会在下次打开后显示。</p><input placeholder="提醒内容" maxlength="120"><input aria-label="提醒时间" type="datetime-local">'+btn('add','创建提醒'):
      '<input type="search" placeholder="搜索文件"><footer>'+btn('new','新建文档')+'<label class="bt-upload">导入文件<input hidden type="file" accept=".txt,.md,.csv,.json,.js,.css,.html,image/png,image/jpeg,image/webp,image/gif"></label></footer>')+
      '<div class="bt-list"></div>');
    const input=d.querySelector('input'),list=d.querySelector('.bt-list');
    function paint(){
      selected=records.filter(r=>reminders?r.kind==='reminder':r.kind!=='reminder'&&r.name.toLowerCase().includes(input.value.toLowerCase()));
      list.innerHTML=selected.map((r,i)=>'<div data-index="'+i+'"><strong>'+esc(r.name)+'</strong>'+
        (reminders?'<small>'+esc(new Date(r.due).toLocaleString())+(r.fired?' · 已提醒':r.paused?' · 已暂停':'')+'</small>'+(r.fired?'':btn('pause',r.paused?'继续':'暂停')):
        btn('open',r.kind==='image'?'选区编辑':'编辑')+btn('insert','加入输入框'))+btn('delete','删除')+'</div>').join('')||'<p>暂无'+(reminders?'提醒':'文件')+'</p>';
    }
    paint();
    if(!reminders){
      input.oninput=paint;
      d.querySelector('[type=file]').onchange=async e=>{
        try{
          const file=e.target.files[0];if(!file)return;
          const image=/^image\/(png|jpeg|webp|gif)$/.test(file.type);
          if(file.size>(image?4000000:300000))throw Error('图片限 4 MB，文本限 300 KB');
          if(!image&&!/\.(txt|md|csv|json|js|css|html)$/i.test(file.name))throw Error('请选择文本或图片');
          const text=image?await new Promise((ok,no)=>{
            const reader=new FileReader();reader.onload=()=>ok(reader.result);reader.onerror=()=>no(reader.error);reader.readAsDataURL(file);
          }):await file.text();
          if(d!==dialog)return;
          await save({name:file.name,kind:image?'image':/\.(css|js|html|json)$/i.test(file.name)?'code':'text',text});
          input.value='';paint();
        }catch(err){error(err);}
      };
    }
    d.command=async(act,b)=>{
      const r=selected[b.closest('[data-index]')?.dataset.index];
      if(act==='add'){
        const due=new Date(d.querySelector('[type=datetime-local]').value).getTime();
        if(!input.value.trim()||!(due>Date.now()))throw Error('请填写提醒内容和未来时间');
        await save({kind:'reminder',due,name:input.value.trim()});input.value='';
      }
      if(act==='new')return editor();
      if(act==='pause')await save({...r,paused:!r.paused});
      if(act==='open')return r.kind==='image'?imageEditor(r.text,r.name):editor(r.text,r.kind,r.name,r);
      if(act==='insert')return r.kind==='image'?attach(r.text,r.name):append(r.text);
      if(act==='delete'){
        if(b.textContent==='删除'){b.textContent='确认删除';return;}
        await access('delete',r.id);records=records.filter(x=>x.id!==r.id);
      }
      if(d===dialog)paint();
    };
  }
  function imageEditor(src,name){
    if(!/^(data:image\/|\/media\/)/.test(src))throw Error('外部图片请先下载，再从本机文件库导入');
    const d=show('图片选区','<p>在图片上拖动选择区域，可裁剪或标注。原图保持不变。</p>'+
      '<div class="bt-stage"><canvas></canvas><span hidden></span></div><footer>'+btn('crop','裁剪')+btn('mark','标注')+
      btn('reset','还原')+btn('save','保存副本')+btn('download','下载')+btn('insert','加入输入框')+'</footer>');
    const img=new Image(),canvas=d.querySelector('canvas'),ctx=canvas.getContext('2d'),rect=d.querySelector('.bt-stage span');
    let start,box,ready=false;
    function resetImage(){
      const size=Math.min(1,4096/Math.max(img.width,img.height));
      canvas.width=Math.max(1,Math.floor(img.width*size));canvas.height=Math.max(1,Math.floor(img.height*size));
      ctx.drawImage(img,0,0,canvas.width,canvas.height);box=null;rect.hidden=true;ready=true;
    }
    img.onload=resetImage;img.onerror=()=>{if(d===dialog)error(Error('图片无法加载'));};img.src=src;
    const point=e=>{
      const r=canvas.getBoundingClientRect();
      return [Math.round(Math.max(0,Math.min(1,(e.clientX-r.left)/r.width))*canvas.width),
        Math.round(Math.max(0,Math.min(1,(e.clientY-r.top)/r.height))*canvas.height)];
    };
    canvas.onpointerdown=e=>{if(ready){start=point(e);canvas.setPointerCapture(e.pointerId);}};
    canvas.onpointermove=e=>{
      if(!start)return;
      const [x,y]=point(e),[a,b]=start;
      box=[Math.min(x,a),Math.min(y,b),Math.abs(x-a),Math.abs(y-b)];
      const [l,t,w,h]=box;
      Object.assign(rect.style,{left:100*l/canvas.width+'%',top:100*t/canvas.height+'%',width:100*w/canvas.width+'%',height:100*h/canvas.height+'%'});
      rect.hidden=false;
    };
    canvas.onpointerup=canvas.onpointercancel=()=>{start=null;};
    d.command=async(act,b)=>{
      if(!ready)throw Error('请等待图片加载');
      if(act==='reset')return resetImage();
      if(act==='crop'||act==='mark'){
        if(!box||box[2]<2||box[3]<2)throw Error('请先拖动选择区域');
        if(act==='crop'){
          const data=ctx.getImageData(...box);
          canvas.width=box[2];canvas.height=box[3];ctx.putImageData(data,0,0);
        }else{
          ctx.strokeStyle='#e03c32';ctx.lineWidth=Math.max(2,canvas.width/200);ctx.strokeRect(...box);
        }
        box=null;rect.hidden=true;return;
      }
      const file=(name||'图片').replace(/\.[^.]+$/,'')+'-副本.png';
      if(act==='download')canvas.toBlob(blob=>download(file,blob));
      if(act==='insert')attach(canvas.toDataURL(),file);
      if(act==='save'){await save({kind:'image',name:file,text:canvas.toDataURL()});b.textContent='已保存';}
    };
  }
  function tableViewer(table){
    const [head,...rows]=Array.from(table.rows,r=>Array.from(r.cells,c=>c.textContent.trim()));
    if(!head||!rows.length)throw Error('表格没有数据');
    const d=show('查看数据','<input type="search" placeholder="筛选行"><select aria-label="图表列"><option value="">表格</option>'+
      head.map((h,i)=>rows.some(row=>row[i]&&Number.isFinite(Number(row[i])))?'<option value="'+i+'">条形图 · '+esc(h)+'</option>':'').join('')+
      '</select><div class="bt-grid"></div>'+btn('download','导出 CSV'));
    const grid=d.querySelector('.bt-grid'),filter=d.querySelector('input'),select=d.querySelector('select');
    let data=[],sort=-1,dir=1;
    function paint(){
      data=rows.filter(r=>r.join(' ').toLowerCase().includes(filter.value.toLowerCase()));
      if(sort>=0)data.sort((a,b)=>dir*String(a[sort]).localeCompare(String(b[sort]),'zh',{numeric:true}));
      if(!select.value){
        grid.innerHTML='<table><thead><tr>'+head.map((h,i)=>'<th>'+btn('sort-'+i,h+(sort===i?(dir>0?' ↑':' ↓'):''))+'</th>').join('')+
          '</tr></thead><tbody>'+data.map(r=>'<tr>'+r.map(s=>'<td>'+esc(s)+'</td>').join('')+'</tr>').join('')+'</tbody></table>';
      }else{
        const col=Number(select.value),values=data.filter(r=>r[col]&&Number.isFinite(Number(r[col])));
        const max=values.reduce((v,r)=>Math.max(v,Math.abs(+r[col])),0)||1;
        grid.innerHTML=values.map(r=>'<div>'+esc(r[0])+' · '+esc(r[col])+'<meter min="0" max="'+max+'" value="'+Math.abs(+r[col])+'"></meter></div>').join('');
      }
    }
    filter.oninput=select.onchange=paint;paint();
    d.command=act=>{
      if(act.startsWith('sort-')){
        const col=Number(act.slice(5));dir=col===sort?-dir:1;sort=col;paint();
      }
      if(act==='download'){
        const csv=[head,...data].map(r=>r.map(s=>'"'+(/^[\s]*[=+\-@]/.test(s)?"'":'')+s.replaceAll('"','""')+'"').join(',')).join('\r\n');
        download('数据.csv',new Blob(['\ufeff'+csv],{type:'text/csv'}));
      }
    };
  }
  function menu(){
    const cfg=window.BotPatrol?.get(room()?.bot)?.config;
    const d=show('对话工具','<div class="bt-menu">'+(cfg?.files===false?'':btn('files','本机文件库')+btn('new','新建文档'))+
      (cfg?.reminders===false?'':btn('reminders','定时提醒'))+btn('history','活动记录')+btn('sources','查看来源')+
      (window.EggistA2A?'<button type="button" data-a2a="manage" data-bot="'+esc(room().bot)+'">交接与上线</button>':'')+'</div>');
    d.command=act=>{
      if(act==='files'||act==='reminders')return library(act==='reminders');
      if(act==='new')return editor();
      const history=act==='history';
      const list=show(history?'活动记录':'查看来源','').querySelector('section');
      const seen=new Set();
      const selector=history?'.br-process,.content-plan':'.bt-source,.content-prose a[href^="http"]';
      for(const n of root.querySelectorAll('.br-scroll '+selector)){
        if(n.closest('.br-original'))continue;
        const link=n.matches('a')?n:n.querySelector('a');
        if(!history&&(!link||seen.has(link.href)))continue;
        if(link)seen.add(link.href);
        const copy=n.cloneNode(true);if(copy.tagName==='DETAILS')copy.open=false;
        list.append(copy);
      }
      if(!list.childElementCount)list.textContent=history?'当前记录暂无活动':'当前记录没有可查看的来源';
    };
  }
  async function handle(e){
    const b=e.target.closest('button[data-bt]');
    if(!b||b.disabled)return;
    const act=b.dataset.bt;
    e.preventDefault();b.disabled=true;
    try{
      if(act==='close')return close();
      if(dialog){
        dialog.querySelector('[role=alert]').textContent='';
        if(owner!==room())return close();
        return await dialog.command?.(act,b);
      }
      const target=b.previousElementSibling;
      if(act==='menu')menu();
      if(act==='plan')editor(target.innerText.replace(/^工作计划\s*/,'').replace(/^[✓◌○]\s*/gm,''),'plan');
      if(act==='table')tableViewer(target);
      if(act==='code')editor(target.querySelector('code')?.textContent||target.textContent,'code','代码.txt');
      if(act==='image')imageEditor(target.dataset.imageSrc,target.dataset.imageName);
      if(act==='retry'){
        let prev=b.closest('.br-message').previousElementSibling;
        while(prev&&!prev.classList.contains('br-user'))prev=prev.previousElementSibling;
        if(!prev)throw Error('请先加载更早的消息');
        const body=prev.querySelector('.msg-body').cloneNode(true);
        body.querySelector('.message-files')?.remove();append(body.textContent);
      }
      if(act.startsWith('remove-')){
        const list=attachments();list.splice(Number(act.slice(7)),1);uploads.set(key(),list);paintFiles();
      }
    }catch(err){error(err);}finally{b.disabled=false;}
  }
  root.addEventListener('click',handle);
  return {mount,decorate,update,attachments,sent,reset};
};
