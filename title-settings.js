/* Automatic title pricing and explicit historical backfill. */
(()=>{
 const base=location.protocol==="file:"?"http://localhost:41783":"";
 const esc=s=>ContentUI.esc(s);
 let dialog;
 async function open(){
  if(dialog?.open)return;
  dialog=document.createElement("dialog");dialog.className="title-settings";
  dialog.innerHTML='<form method="dialog"><header><b>自动标题</b><button aria-label="关闭">×</button></header></form><p>默认选择当前平台预计费用最低的可用模型。平台未提供价格时，可填写同币种的实际单价。留空表示未知，0 表示免费。不会改变主对话模型。</p><label>平台 <select><option value="chatgpt">ChatGPT Agent</option><option value="deepseek">DeepSeek</option></select></label><div class="title-rates"></div><p role="status"></p><footer><button data-rate-save>保存费率</button><button data-backfill>补全本板标题</button></footer>';
  document.body.append(dialog);dialog.showModal();dialog.onclose=()=>dialog.remove();
  let data=[],rates={};const status=dialog.querySelector('[role=status]'),provider=dialog.querySelector('select');
  async function load(){
   status.textContent="读取可用模型…";dialog.querySelector("[data-rate-save]").disabled=true;
   try{
    const r=await fetch(base+"/title/models?provider="+provider.value,{signal:AbortSignal.timeout(15000)});if(!r.ok)throw Error("模型服务暂不可用");
    const body=await r.json();data=body.data||[];rates=body.rates||{};
    dialog.querySelector(".title-rates").innerHTML='<table><thead><tr><th>可用模型</th><th>输入 / 百万 token</th><th>输出 / 百万 token</th></tr></thead><tbody>'+data.filter(m=>!m.hidden).map(m=>'<tr data-rate="'+esc(m.id)+'"><td>'+esc(m.displayName||m.name||m.id)+'</td>'+["input","output"].map(k=>'<td><input aria-label="'+esc(m.id)+' '+k+'" type="number" min="0" step="any" placeholder="未知" data-cost="'+k+'" value="'+esc(rates[m.id]?.[k]??m.pricing?.[k]??"")+'"></td>').join("")+'</tr>').join("")+'</tbody></table>';
    status.textContent=data.length?"价格未知时使用本地短标题，可随时双击修改。":"当前平台暂无可用模型";
    dialog.querySelector("[data-rate-save]").disabled=false;
   }catch(e){status.textContent=e.message}
  }
  provider.onchange=load;
  dialog.querySelector("[data-rate-save]").onclick=async()=>{
   const next={...rates};
   for(const row of dialog.querySelectorAll("[data-rate]")){
    const fields=[...row.querySelectorAll("input")],values=fields.map(f=>f.value.trim());
    if(values.every(v=>!v)){delete next[row.dataset.rate];continue}
    if(values.some(v=>!v||!Number.isFinite(Number(v))||Number(v)<0)){status.textContent="请完整填写非负的输入和输出单价";return}
    next[row.dataset.rate]={input:Number(values[0]),output:Number(values[1])};
   }
   try{const r=await fetch(base+"/title/rates",{method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify({provider:provider.value,rates:next})});if(!r.ok)throw Error("保存费率失败");rates=next;status.textContent="费率已保存，将用于后续自动标题。"}catch(e){status.textContent=e.message}
  };
  dialog.querySelector("[data-backfill]").onclick=async e=>{
   const p=Store.project();if(!p)return;
   const messages=[];
   for(const c of p.board.cards)for(const m of c.messages||[]){
    if(m.role==="user"||m.summaryManual||m.pending||m.error||!m.text||(!TitleRules.placeholder(m.summary)&&!["local","prompt"].includes(m.summaryOrigin)))continue;
    if(!boardMessageEl(c.id,m.id))continue;
    messages.push([c,m]);
   }
   if(!messages.length){status.textContent="当前白板没有待补全的回复标题";return}
   if(!confirm("将依次补全当前白板 "+messages.length+" 条回复标题，可能消耗模型额度。继续吗？"))return;
   e.target.disabled=true;
   for(let i=0;i<messages.length;i++){
    const [c,m]=messages[i];delete m.summarySourceVersion;
    status.textContent="正在补全 "+(i+1)+" / "+messages.length;
    await scheduleReplySummary(p,c,m);
   }
   status.textContent="补全结束，手动标题已保留";e.target.disabled=false;
  };
  await load();
 }
 new MutationObserver(()=>{
  const controls=document.querySelector("#board-pane .board-controls");
  if(controls&&!controls.querySelector("[data-title-settings]")){
   const button=document.createElement("button");button.dataset.titleSettings="";button.textContent="标题";button.title="自动标题模型与费用";button.onclick=open;controls.append(button);
  }
 }).observe(document.documentElement,{subtree:true,childList:true});
})();
