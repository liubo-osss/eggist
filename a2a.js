'use strict'
window.EggistA2A=(()=>{
 let busy=false
 async function open(revoke=false){
  if(busy)return
  if(revoke&&!window.confirm('让 Momo 下线并撤销本次所有邀请？'))return
  busy=true
  try{
   const r=await fetch('/a2a-local/'+(revoke?'revoke':'open'),{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'})
   if(!r.ok)throw Error()
   const reply=await r.json()
   if(revoke&&reply.offline){alert('Momo 已下线，旧邀请已失效。');return}
   if(reply.url!=='http://127.0.0.1:41789')throw Error()
   const dest='http://127.0.0.1:41789/'
   if(window.eggistDesktop)window.open(dest,'_blank','noopener')
   else{
    const link=document.createElement('a')
    link.href=dest;link.target='_blank';link.rel='noopener';link.click()
   }
  }catch{alert('请从更新后的本机 Eggist 客户端打开 Momo 交接，或检查 41789 端口。')}
  finally{busy=false}
 }
 document.addEventListener('click',e=>{if(e.target.closest('[data-a2a="manage"]')){e.preventDefault();void open()}})
 return {intercept(text){
  const revoke=/^(?:Momo[，, ]*)?(?:请|帮我)?(?:下线|(?:关闭|停止)(?:A2A|对外答疑|在线模式))[。！! ]*$/i.test(text)
  if(!revoke&&!/(?:^\/a2a(?:\s|$)|^(?:Momo[，, ]*)?(?:请|帮我)?(?:开启|打开)(?:A2A|对外答疑|在线模式)|(?:交接|总结|进展|发给|交付).{0,100}(?:公网上|公网链接|公网访问|A2A对接))/is.test(text))return false
  void open(revoke)
  return true
 }}
})()
