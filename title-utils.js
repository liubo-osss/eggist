/* Shared title rules for browser and server. */
(function(root,factory){const api=factory();if(typeof module==="object"&&module.exports)module.exports=api;else root.TitleRules=api;})(globalThis,()=>{
 const chars=s=>Array.from(String(s||"").trim());
 const short=s=>chars(s).slice(0,8).join("");
 const placeholder=s=>!s||/^(对话回复|正在生成总结…|总结暂不可用|新的对话)$/.test(s);
 function local(prompt,reply="",attachments=[]){
  const raw=String(prompt||"").trim();
  if(raw&&chars(raw).length<=8)return {title:raw,source:"prompt"};
  let text=(raw||attachments[0]?.name||reply||"").replace(/[#*\x60>]/g,"").trim();
  text=text.replace(/^(?:(?:OK|好|好的|然后|接下来|那么|现在)[啊呀，,。\s]*)+/i,"")
   .replace(/^(?:我们|我)?(?:今天|今晚|这次)?(?:需要|想要|打算|希望)?(?:尝试)?/,"")
   .replace(/^(?:请你|请|帮我|帮忙|能不能|可以|麻烦你|给我|一下|先|把)+/,"").trim();
  return {title:short(text)||"图片提问",source:"local"};
 }
 function clean(s){return short(String(s||"").trim().replace(/^(?:标题|总结)[：:]\s*/,"").replace(/^["'“”‘’\x60]+|["'“”‘’\x60]+$/g,"").replace(/\s+/g,""))}
 function promptFor(card,m){return card.messages?.find(u=>u.id===m.replyTo)||card.messages?.find(u=>u.role==="user"&&u.turnId&&u.turnId===m.turnId)||null}
 function source(card,m){const u=promptFor(card,m);return local(u?.text,m.text,u?.attachments)}
 return {chars,short,placeholder,local,clean,promptFor,source};
});
