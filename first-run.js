(function(root){
 'use strict';
 if(!root.eggistSetup)return;
 let dialog,step=0,api=false,codex=null,busy=false,revision=0,focus;
 const names=['欢迎','连接 API','连接 Codex','完成'];
 const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 function render(message='',error=false){
  const codexState=!codex?'等待检测':!codex.installed?'未安装':!codex.loggedIn?'待登录':!codex.models?'无可用模型':!codex.work?'已登录，项目同步暂不可用':'已就绪';
  const pages=[
   '<h1>欢迎使用 Eggist</h1><p>接下来，按需连接你要使用的 AI。</p><p class="fr-note">每一步都可以跳过，稍后也能在设置中完成。</p>',
   '<span class="fr-muted">第 2 步</span><h1>连接 DeepSeek API</h1><p>用于 Chat 对话和内容整理。</p><div class="fr-content"><div class="fr-header"><label for="fr-key"><strong>API 密钥</strong></label><a class="fr-link" href="https://platform.deepseek.com/api_keys" target="_blank" rel="noopener noreferrer">获取密钥 ↗</a></div><div class="fr-field"><input id="fr-key" type="password" autocomplete="off" placeholder="粘贴你的 API 密钥"></div><div class="fr-line" style="padding-left:0"><button type="button" class="fr-button" data-fr="test" '+(busy?'disabled':'')+'>测试并保存</button><span class="fr-status '+(error?'fr-error':'')+'" role="status">'+esc(message||(api?'已连接':'未配置'))+'</span></div><p class="fr-note">密钥加密保存在本机，测试时连接 DeepSeek。</p></div>',
   '<span class="fr-muted">第 3 步</span><h1>连接 Codex</h1><p>用于在 Work 中处理电脑里的项目。</p><div class="fr-content"><div class="fr-list"><div class="fr-line"><span>安装 Codex</span>'+(codex?.installed?'<span class="fr-muted">已安装</span>':'<a class="fr-link" href="https://developers.openai.com/codex/cli/" target="_blank" rel="noopener noreferrer">查看安装说明 ↗</a>')+'</div><div class="fr-line"><span>登录账号</span>'+(codex?.loggedIn?'<span class="fr-muted">已登录</span>':'<a class="fr-link" href="https://developers.openai.com/codex/auth/" target="_blank" rel="noopener noreferrer">查看登录说明 ↗</a>')+'</div><div class="fr-line"><span>连接状态</span><span class="fr-muted">'+esc(busy?'正在检测…':codexState)+'</span></div></div><div class="fr-line" style="padding-left:0"><button class="fr-button" data-fr="check" '+(busy?'disabled':'')+'>重新检测</button><span class="fr-status">'+esc(message)+'</span></div></div>',
   '<h1>设置完成</h1><p>现在可以开始使用 Eggist 了。</p><div class="fr-content"><p>DeepSeek API · '+(api?'已连接':'未配置')+'</p><p>Codex · '+esc(codexState)+'</p><p class="fr-note">以后可在「设置 → AI 连接」中修改。</p></div>'
  ];
  dialog.innerHTML='<header class="fr-header"><div class="fr-brand"><img src="/assets/brand/eggist-logo@2x.png" alt="">Eggist</div><span class="fr-muted">首次设置</span></header><nav class="fr-progress" aria-label="设置进度">'+names.map((name,i)=>'<button type="button" data-step="'+i+'" '+(i===step?'aria-current="step"':'')+'>'+String(i+1).padStart(2,'0')+'　'+name+'</button>').join('')+'</nav><div class="fr-bar" role="progressbar" aria-label="设置进度" aria-valuemin="1" aria-valuemax="4" aria-valuenow="'+(step+1)+'"><span style="width:'+((step+1)*25)+'%"></span></div><section class="fr-body">'+pages[step]+'</section><footer class="fr-actions"><button type="button" class="fr-button" data-fr="back" '+(!step?'disabled':'')+'>上一步</button><span class="fr-muted">第 '+(step+1)+' / 4 步</span><span class="fr-spacer"></span><button type="button" class="fr-skip" data-fr="skip">'+(step===3?'跳过并进入':'跳过这一步')+'</button><button type="button" class="fr-button fr-primary" data-fr="next">'+(step===3?'进入 Eggist':'下一步')+' →</button></footer>';
 }
 async function finish(){await root.eggistSetup.cancel();await root.eggistSetup.finish();dialog.close();root.AppSettings?.probe();}
 function navigate(target){revision++;busy=false;root.eggistSetup.cancel();step=target;render();}
 async function handle(e){
  const b=e.target.closest('button');if(!b||b.disabled)return;
  if(b.dataset.step!==undefined){navigate(Number(b.dataset.step));return;}
  const action=b.dataset.fr;
  if(action==='back')return navigate(Math.max(0,step-1));
  if(action==='skip'||action==='next'){if(step===3)return finish();return navigate(step+1);}
  if(action==='test'){
   const key=dialog.querySelector('#fr-key').value;if(!key.trim())return render('请先填写密钥',true);
   const r=++revision;busy=true;render('正在连接…');
   try{await root.eggistSetup.api(key);if(r===revision){api=true;busy=false;render('已连接');root.AppSettings?.probe();}}
   catch(err){if(r===revision){busy=false;render(err.message||'连接失败，请重试',true);}}return;
  }
  if(action==='check'){const r=++revision;busy=true;render();try{const result=await root.eggistSetup.codex();if(r===revision){codex=result;busy=false;render();}}catch(err){if(r===revision){busy=false;render('检测失败，请重试',true);}}}
 }
 function open(){focus=document.activeElement;if(!dialog){dialog=document.createElement('dialog');dialog.className='first-run';dialog.addEventListener('click',e=>handle(e).catch(err=>render(err.message,true)));dialog.addEventListener('cancel',e=>{e.preventDefault();finish().catch(err=>render(err.message,true));});dialog.addEventListener('close',()=>focus?.isConnected&&focus.focus());document.body.append(dialog);}step=0;busy=false;render();dialog.showModal();root.eggistSetup.status().then(s=>{api=!!s.configured;if(dialog.open)render();}).catch(()=>{});}
 async function autoOpen(){try{const status=await root.eggistSetup.status();if(!status.finished&&!status.legacy)open();}catch{}}
 root.EggistFirstRun={open,autoOpen};
})(globalThis);
