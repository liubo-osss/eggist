'use strict'
window.EggistA2A=(()=>{
 const esc=v=>String(v??'').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]))
 const btn=(action,label,cls='')=>'<button type="button" class="'+cls+'" data-ho="'+action+'">'+esc(label)+'</button>'
 const manage=bot=>'data-a2a="manage" data-bot="'+esc(bot)+'"'
 const caption=s=>[s.title,s.files==null?'':s.files+' 个文件',s.memory==null?'':s.memory?'全部记忆':'无记忆'].filter(Boolean).join(' · ')
 const time=ms=>new Date(ms).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'})
 let active,scope='',items=new Map()
 const slot=()=>document.querySelector('#view-bots .br-handoff')
 function sidebar(bot){
  const s=items.get(bot)
  return s?'<button type="button" class="ho-side" '+manage(bot)+'><b>'+esc(s.state)+(s.replies?' · 已答 '+s.replies:'')+'</b><span>'+esc(caption(s))+'</span></button>':''
 }
 function mount(bot){
  const box=slot()
  if(!box)return
  active=null
  box.dataset.bot=bot
  box.innerHTML=sidebar(bot)
 }
 function update(list,next){
  if(scope!==next){
   if(!scope&&active)active.scope=next
   else active=null
   scope=next
  }
  items=new Map(list.map(s=>[s.bot,s]))
  const box=slot()
  if(!box)return
  if(!active){
   const html=sidebar(box.dataset.bot)
   if(box.innerHTML!==html)box.innerHTML=html
  }else if(!active.busy&&(active.owner||active.peer)){
   const s=active,version=s.version
   void call(s,'status').then(r=>{
    if(!valid(s)||s.busy||s.version!==version)return
    if(JSON.stringify([s.owner,s.peer,s.state])!==JSON.stringify([r.owner,r.peer,r.state]))reflect(s,r)
   }).catch(()=>{})
  }
 }
 const valid=s=>active===s&&s.box.isConnected&&s.scope===scope
 function call(s,action,extra={}){
  return BotRoom.request('handoff',{scope:s.scope,bot:s.bot,action,...extra})
 }
 function message(s,text,ok=false){
  if(!valid(s))return
  const alert=s.box.querySelector('[role=alert]')
  alert.dataset.ok=String(ok);alert.textContent=text
 }
 function reflect(s,r){
  s.owner=r.owner;s.peer=r.peer;s.state=r.state;s.replies=r.replies;s.title=r.title
  if(!s.owner&&!s.peer)items.delete(s.bot)
  else items.set(s.bot,{...r,bot:s.bot})
  draw(s);AgentDesk.paintBots()
 }
 function settings(s){
  const p=s.projects.find(p=>p.id===s.project)
  const choose='<label>项目范围<select data-field="project"><option value="">选择已连接项目</option>'+
   s.projects.map(x=>'<option value="'+esc(x.id)+'" '+(p===x?'selected':'')+'>'+esc(x.name)+' · '+x.count+' 项工作</option>').join('')+'</select></label>'
  return choose+(!s.projects.length?'<p>暂无可用项目，请检查项目连接和 Bot 的巡场范围。</p>':'')+
   '<div class="ho-line"><b>本地文件范围</b>'+(s.canPickFiles&&p?btn('browse','选择文件 · '+s.picked.size):'<span>未开放</span>')+'</div>'+
   '<div class="ho-picked">'+picked(s)+'</div><div class="ho-browser" hidden></div>'+
   '<label class="ho-memory"><input type="checkbox" data-field="memory" '+(s.memory?'checked':'')+'><span>使用此智能体的全部有效记忆<small>主记忆和 '+s.memoryTopics+' 个主题，不含已删除记录</small></span></label>'+
   '<p>按最新工作摘要和所选范围自动答疑。持链接者可询问其中的事实，无法直接浏览原文。</p>'+
   '<div class="ho-line"><span>公网中转</span><select aria-label="公网中转" data-field="provider"><option>localhost.run</option><option '+(s.provider==='cloudflare'?'selected':'')+'>cloudflare</option></select></div>'+
   '<p>公网最长 8 小时，中转方可见邀请和问答。请保持在线。</p>'+
   '<footer>'+btn('local','本机试用')+btn('publish','确认范围并上线','ho-primary')+'</footer>'
 }
 function picked(s){
  return [...s.picked].map(f=>'<button type="button" data-remove="'+esc(f)+'" title="移除文件">'+esc(f.split('/').slice(1).join('/'))+' ×</button>').join('')
 }
 function owner(s){
  const o=s.owner
  return '<h4>'+esc(s.projects.find(x=>x.id===o.project)?.name||s.title)+'</h4><p>'+esc(o.content)+'</p>'+
   (o.files.length?'<small>'+o.files.map(k=>esc(k.split('/').slice(1).join('/'))).join('、')+'</small>':'')+
   '<p>'+(o.starting?'正在启动模型和交接服务':(o.public?'公网':'本机试用')+' · 已回复 '+s.replies+' 次 · '+time(o.until)+' 到期')+'</p>'+
   (o.error?'<p>'+esc(o.error)+'</p>':'')+(o.rotated?'<p>原邀请已失效，请复制新链接。</p>':'')+
   '<footer>'+btn('stop','结束答疑')+(o.link?btn('copy','复制邀请','ho-primary'):'')+'</footer>'
 }
 function guest(s){
  const p=s.peer
  if(!p)return '<details '+(s.tab==='join'?'open':'')+'><summary>接入他人的交接</summary>'+
   '<div class="ho-line"><input data-field="link" type="password" autocomplete="off" aria-label="完整邀请链接" placeholder="粘贴完整邀请链接">'+btn('join','接入')+'</div></details>'
  return '<div class="ho-line"><b>'+esc(p.agent)+' · '+esc(p.name)+'</b>'+btn('leave','断开')+'</div>'+
   '<small>'+esc(p.range)+'</small><div class="ho-log" role="log">'+p.turns.map(t=>'<p>'+esc(t.question)+'</p><div>'+esc(t.answer)+'</div>').join('')+
   (p.pending?'<p>'+esc(p.pending)+'</p>正在等待回复…':'')+'</div>'+
   '<small>仅将这里的问题发给对方，不附带本机资料。</small>'+
   '<div class="ho-line"><textarea data-field="question" rows="2" maxlength="800" placeholder="向对方提问" aria-label="向对方提问">'+esc(s.question)+'</textarea>'+btn('ask','发送','ho-primary')+'</div>'
 }
 function draw(s){
  if(!valid(s))return
  const focus=s.box.contains(document.activeElement)?document.activeElement.dataset.field:null
  const tone=s.state?.includes('重连')||s.state?.includes('暂停')?'wait':s.state==='自动答疑中'||s.state==='已接入'?'ready':'idle'
  s.box.innerHTML='<section class="ho-card" aria-label="智能体交接"><header><strong>'+esc(s.agent)+'</strong><span class="ho-state" role="status" data-tone="'+tone+'">'+esc(s.state||'交接范围')+'</span>'+btn('close','收起')+'</header>'+
   (s.owner?owner(s):s.tab==='join'||s.peer?'<details '+(s.editing?'open':'')+'><summary>开启我的对外答疑</summary>'+settings(s)+'</details>':settings(s))+
   guest(s)+'<div role="alert" aria-live="polite"></div></section>'
  const log=s.box.querySelector('.ho-log')
  if(log)log.scrollTop=log.scrollHeight
  if(focus==='question')s.box.querySelector('[data-field=question]')?.focus({preventScroll:true})
 }

 async function browse(s,folder){
  const el=s.box.querySelector('.ho-browser')
  const {entries}=await call(s,'browse',{project:s.project,generation:s.projects.find(p=>p.id===s.project)?.generation,folder})
  if(!valid(s)||!el.isConnected)return
  el.hidden=false
  const parent=folder.split('/').slice(0,-1).join('/')
  el.innerHTML='<div class="ho-line">'+(folder?'<button type="button" data-folder="'+esc(parent)+'">上一级</button>':'')+
   '<small>最多 12 个 · 每个 128 KB</small>'+btn('done','完成')+'</div>'+
   (entries.map(e=>e.dir?'<button type="button" data-folder="'+esc(e.key)+'">'+esc(e.name)+' /</button>':
    '<label><input type="checkbox" data-file="'+esc(e.key)+'" '+(s.picked.has(e.key)?'checked':'')+'>'+esc(e.name)+'</label>').join('')||'<p>没有可选文本文件</p>')
 }
 function refreshPicked(s){
  s.box.querySelector('.ho-picked').innerHTML=picked(s)
  s.box.querySelector('[data-ho=browse]').textContent='选择文件 · '+s.picked.size
  for(const el of s.box.querySelectorAll('[data-file]'))el.checked=s.picked.has(el.dataset.file)
 }
 async function act(s,action,el){
  if(!valid(s))return
  if(action==='close'){mount(s.bot);return}
  if(s.busy)return
  if(action==='done'){s.box.querySelector('.ho-browser').hidden=true;return}
  message(s,'')
  const old=el?.textContent
  let progress
  s.busy=true;s.version++
  try{
   if(action==='copy'){
    await navigator.clipboard.writeText(s.owner.link)
    message(s,'已复制邀请，请只发给受邀人',true)
    return
   }
   if(action==='browse')return await browse(s,el.dataset.folder??'')
   let args={}
   if(action==='local'||action==='publish'){
    const p=s.projects.find(x=>x.id===s.project)
    if(!p)throw Error('请先选择项目')
    args={project:p.id,generation:p.generation,files:[...s.picked],memory:s.memory,public:action==='publish',provider:s.provider}
    action='start'
   }
   if(action==='join'){
    const link=s.box.querySelector('[data-field=link]')
    args.link=s.invite||link.value.trim()
    s.invite='';link.value=''
   }
   if(action==='ask')args.question=s.question.trim()
   if(el)el.textContent=action==='ask'?'等待回复…':action==='start'?'正在上线…':'连接中…'
   const fieldset=s.box.querySelector('.ho-card')
   if(action==='ask'||action==='join'){
    const label=fieldset.querySelector('.ho-state')
    const version=s.version
    progress=setInterval(async()=>{
     if(!valid(s)||!s.busy||version!==s.version)return
     const r=await call(s,'status').catch(()=>null)
     if(!valid(s)||!s.busy||version!==s.version||!r)return
     label.textContent=r.state||(action==='ask'?'等待回复':'正在接入')
     label.dataset.tone=r.attempt?'wait':'idle'
    },850)
   }
   for(const input of fieldset.querySelectorAll('input,select,textarea,button:not([data-ho=close])'))input.disabled=true
   const r=await call(s,action,args)
   if(action==='ask')s.question=''
   if(action==='leave'||action==='stop')s.tab=''
   if(valid(s))reflect(s,r)
   void BotRoom.refreshRooms().catch(()=>{})
  }catch(e){
   message(s,e.message)
   if(valid(s)&&progress){
    const label=s.box.querySelector('.ho-state')
    label.textContent=s.state||'交接范围';label.dataset.tone='idle'
   }
  }
  finally{
   clearInterval(progress)
   s.busy=false
   if(valid(s)){
    for(const input of s.box.querySelectorAll(':disabled'))input.disabled=false
    if(el?.isConnected)el.textContent=old
    if(action==='ask')s.box.querySelector('[data-field=question]')?.focus()
   }
  }
 }
 async function open(bot,name='',invite='',question=''){
  if(!bot)return
  if(BotRoom.handoffRoom().bot!==bot||document.body.classList.contains('is-tiny')&&!AgentDesk.inTinyChat())BotRoom.open(bot)
  const box=slot()
  if(!box||box.dataset.bot!==bot)return
  const s=active={bot,box,scope,invite,question,version:0,tab:invite?'join':'',memory:true,picked:new Set(),provider:'localhost.run'}
  box.innerHTML='<section class="ho-card" role="status">正在读取交接范围…</section>'
  try{
   if(!scope)await BotRoom.refreshRooms()
   if(!valid(s))return
   const r=await call(s,'settings')
   if(!valid(s))return
   Object.assign(s,r)
   const matches=r.projects.filter(p=>p.name===name)
   s.project=r.owner?.project||(matches.length===1?matches[0].id:BotRoom.handoffRoom().project)||(r.projects.length===1?r.projects[0].id:'')
   if(r.owner){s.memory=r.owner.memory;s.picked=new Set(r.owner.files)}
   draw(s)
   box.scrollIntoView({block:'nearest'})
   if(invite){
    if(s.peer){s.invite='';message(s,'已有对接，请先断开再接入其他邀请');return}
    await act(s,'join',box.querySelector('[data-ho=join]'))
   }
  }catch(e){if(valid(s))box.innerHTML='<section class="ho-card">'+esc(e.message)+btn('close','关闭')+'</section>'}
 }
 document.addEventListener('click',e=>{
  const el=e.target.closest('[data-a2a="manage"],.ho-card [data-ho],.ho-card [data-folder],.ho-card [data-remove]')
  if(!el)return
  e.preventDefault()
  if(el.dataset.a2a){
   el.closest('dialog')?.close()
   void open(el.dataset.bot,el.dataset.project)
   return
  }
  const s=active
  if(!s||!s.box.contains(el))return
  if(el.dataset.remove){s.picked.delete(el.dataset.remove);refreshPicked(s);return}
  void act(s,el.dataset.ho||'browse',el)
 })
 document.addEventListener('input',e=>{
  const s=active,el=e.target
  if(!s||!s.box.contains(el))return
  const {field,file}=el.dataset
  if(field==='project'){s.project=el.value;s.picked.clear();s.editing=true;draw(s)}
  if(field==='memory')s.memory=el.checked
  if(field==='provider'||field==='question')s[field]=el.value
  if(file){
   if(!el.checked)s.picked.delete(file)
   else if(s.picked.size<12)s.picked.add(file)
   else message(s,'最多选择 12 个文件')
   refreshPicked(s)
  }
 })
 document.addEventListener('keydown',e=>{
  if(active&&active.box.contains(e.target)&&e.target.dataset.field==='question'&&e.key==='Enter'&&!e.shiftKey&&!e.isComposing){
   e.preventDefault();void act(active,'ask',active.box.querySelector('[data-ho=ask]'))
  }
 })
 return {open,sidebar,mount,update}
})()
