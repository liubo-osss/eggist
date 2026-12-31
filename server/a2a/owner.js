'use strict'
const $=s=>document.querySelector(s)
let online=false,submission,busy=false,revision,loading=false
const ticket=location.hash.slice(1)
history.replaceState(null,'',location.pathname)
let agent='Momo',bot='momo',ready=false
const msg=s=>$('#msg').textContent=s
async function api(url,body={}){
 const r=await fetch('/'+url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})
 const data=await r.json()
 if(!r.ok)throw Error(data.error)
 return data
}
function render(s,init=false){
 if(busy&&!init)return
 if(init)revision=s.revision
 else if(revision!==s.revision){
  $('#sharing').hidden=true
  $('#state').textContent='交接已变更，请刷新'
  if(!s.online&&!s.publishing){render(s,true);msg('已下线，草稿已保留在本页。可重新确认上线。')}
  else $('#publish').disabled=$('#local').disabled=true
  return
 }
 online=s.online
 $('#sharing').hidden=!online
 $('#state').textContent=s.publishing?'正在连接':s.reconnecting?'正在重连 '+s.attempt+'/5':online?s.public?s.verified?'公网已验证':'隧道已建 · 公网待验证':'仅本机':'未上线'
 $('#rotation').hidden=!s.rotated
 $('#rotation').textContent=s.verified?'连接已恢复，旧邀请失效，请复制新链接。':'连接中断，旧邀请失效。请等新地址验证完成。'
 $('#engine').textContent=s.engine+(s.tasks?' · 可操作':' · 只读答疑')
 $('#mode').disabled=online
 if(init)$('#mode').value=s.tasks?'operate':'read'
 $('#tasks').hidden=!s.tasks
 $('#items').textContent=s.tasks?.map(t=>({open:'待认领',claimed:'处理中',done:'已完成'})[t.status]+' · '+t.text+(t.result?'\n回复 · '+t.result:'')).join('\n\n')||''
 $('#local').hidden=online
 $('#network').hidden=!!s.public
 $('#publish').disabled=$('#local').disabled=s.publishing||!ready
 $('#copy').disabled=!!s.public&&!s.verified
 $('#link').hidden=$('#copy').disabled
 if(s.provider)$('#provider').value=s.provider
 $('#goPublic').hidden=!online||s.public
 $('#publish').textContent=online?'更新共享内容':'确认公网上线'
 $('#name').readOnly=online
 $('#link').value=s.link||''
 if(online){
  $('#expiry').textContent='邀请到 '+new Date(s.until).toLocaleString()+' 有效 · 已收到 '+s.requests+' 个问题'
  if(init){$('#content').value=s.content;$('#name').value=s.name}
 }
}
$('#draft').onclick=async()=>{
 if(loading||busy||submission)return
 loading=true
 $('#draft').disabled=true
 try{
  msg('正在生成本机草稿…')
  const d=await api('draft',{folder:$('#folder').value.trim()})
  if(online&&d.name!==$('#name').value)throw Error('更新范围仅限原项目。请先下线再更换。')
  if(d.name){$('#name').value=d.name;$('#content').value=d.content||''}
  msg(d.report)
 }catch(e){msg(e.message)}finally{loading=false;$('#draft').disabled=false}
}
function confirmAction(what){
 if(busy||loading||revision===undefined)return
 const update=online&&what!=='connect'
 const provider=$('#provider').value
 const mode=$('#mode').value
 submission={action:what,name:$('#name').value,content:$('#content').value,revision,online:update,provider,mode}
 if(!ready)return
 $('#title').textContent=what==='shutdown'?'退出并停止本机服务？':update?'更新当前共享资料？':what==='local'?'在本机试用？':'让 '+agent+' 开启 A2A 在线模式？'
 $('#confirmText').textContent=what==='shutdown'?'邀请也将立即失效。':what==='local'?'不会连接公网。':update?'持链接者可以读取更新后的全部内容。':'通过 '+provider+' 共享 '+$('#name').value+'。中转方可见流量。持邀请链接者可查看全文和提问，最长 8 小时。原试用邀请将失效。'
 if(what!=='shutdown')$('#confirmText').textContent+=mode==='operate'?' 可操作权限允许所有受邀人及其 Agent 查看、发布、认领任务和提交结果。下线后任务清空。':' 仅允许只读答疑。'
 $('dialog').showModal()
}
$('#cancel').onclick=()=>$('dialog').close()
$('dialog').onclose=()=>{submission=null}
$('#go').onclick=async()=>{
 if(!submission||busy)return
 const {action,name,content,revision:rev,online:wasOnline,provider,mode}=submission
 submission=null
 $('dialog').close()
 busy=true
 msg(action==='public'?'正在建立临时 HTTPS 入口…':'正在处理…')
 try{
  const result=await api(action==='shutdown'?'shutdown':wasOnline?'update':'publish',{name,content,agent,bot,revision:rev,public:action!=='local',provider,mode})
  render(result,true)
  msg(action==='shutdown'?'服务已退出。':result.public?'请先核对公网状态。只把链接给受邀同学，转发链接也会转交访问权。':'仅在本机试用。')
 }catch(e){msg(e.message)}
 finally{busy=false}
}
$('#createTask').onclick=async()=>{
 $('#createTask').disabled=true
 try{render(await api('task',{revision,text:$('#task').value}));$('#task').value='';msg('任务已共享，等待 Agent 认领。')}
 catch(e){msg(e.message)}finally{$('#createTask').disabled=false}
}
$('#revoke').onclick=async()=>{
 try{render(await api('revoke'),true);msg('已下线，所有旧凭据失效。')}catch(e){msg(e.message)}
}
$('#copy').onclick=async()=>{try{await navigator.clipboard.writeText($('#link').value);msg('邀请链接已复制。')}catch{$('#link').select();msg('请手动复制。')}}
$('#publish').onclick=()=>confirmAction('public')
$('#goPublic').onclick=()=>confirmAction('connect')
$('#local').onclick=()=>confirmAction('local')
$('#shutdown').onclick=()=>confirmAction('shutdown')
async function modelStatus(start=false){
 const button=$('#startModel')
 button.disabled=true
 try{
  const {status}=await api('model',{start})
  $('#modelStatus').textContent=({missing:'未找到指定模型，仅提供资料摘录',ready:'已连接，模型可用性以实际推理为准',stopped:'模型服务未启动，仅提供资料摘录'})[status]
  button.hidden=status!=='stopped'
 }catch(e){if(start)msg(e.message)}finally{button.disabled=false}
}
$('#startModel').onclick=()=>modelStatus(true)
modelStatus()
setInterval(()=>modelStatus(),30000)
$('#publish').disabled=$('#local').disabled=true
Promise.all([api('state'),ticket?api('preview',{ticket}):null]).then(([s,d])=>{
 agent=s.agent||d?.agent||'Momo'
 bot=s.bot||d?.bot||'momo'
 document.title=$('h1').textContent=agent+' · 对外答疑'
 ready=true
 render(s,true)
 if(s.online&&d)msg('当前在线的是 '+agent+'。已保留原邀请和共享内容。如需更换，请先下线再从 Eggist 打开。')
 if(!s.online&&d){$('#name').value=d.name||'';$('#content').value=d.content||'';msg('请核对 Bot 名称及全部资料，确认后才会共享。')}
 else if(!s.online&&s.hasProject)$('#draft').click()
}).catch(e=>msg(e.message))
setInterval(()=>api('state').then(s=>render(s)).catch(()=>{$('#state').textContent='服务未连接';$('#sharing').hidden=true}),12000)
