'use strict';
const form=document.querySelector('form'),end=document.querySelector('#end'),statusLine=document.querySelector('[role=status]');
function show(info){
 end.hidden=!info?.linked;form.hidden=!end.hidden;
 statusLine.textContent=info?.message||'';
}
async function ask(action){
 try{show(await chrome.runtime.sendMessage(action))}catch{statusLine.textContent='连接失败，请重新打开扩展'}
}
form.onsubmit=async e=>{
 e.preventDefault();
 const code=form.querySelector('input').value.trim();
 const [tab]=await chrome.tabs.query({active:true,currentWindow:true});
 form.querySelector('button').disabled=true;
 statusLine.textContent='正在配对…';
 await ask({op:'pair',code,tabId:tab.id});
 form.reset();form.querySelector('button').disabled=false;
};
end.onclick=()=>ask({op:'end'});
ask({op:'status'});
