'use strict';
// This content script executes only in Chrome's isolated world, for the selected document.
(()=>{
 const key='__eggistTaskSurface';
 if(globalThis[key])return;
 const ids=new WeakMap();let serial=0;
 function scan(){
  const found=new Map();
  for(const el of document.querySelectorAll('button,a[href],input,textarea,summary,[role=button],[role=tab],[role=menuitem],[contenteditable=true]')){
   if(found.size>=90)break;
   if(el.closest('[hidden],[inert],[aria-hidden=true],[aria-disabled=true]')||el.matches(':disabled'))continue;
   if(el.matches('input')&&!['text','search','button','submit','checkbox','radio'].includes(el.type))continue;
   const field=el.matches('input[type=text],input:not([type]),input[type=search],textarea,[contenteditable=true]');
   if(field&&(el.readOnly||/pass|otp|one-time|card|cc-|密码|验证码/i.test([el.name,el.id,el.autocomplete,el.placeholder,el.getAttribute('aria-label')].join(' '))))continue;
   if(el.matches('a')&&(el.origin!==location.origin||el.target&&el.target!=='_self'||el.hasAttribute('download')))continue;
   const r=el.getBoundingClientRect(),x=Math.round(r.left+r.width/2),y=Math.round(r.top+r.height/2);
   if(x<0||y<0||x>=innerWidth||y>=innerHeight||r.width<3||r.height<3||!el.contains(document.elementFromPoint(x,y)))continue;
   const label=(el.getAttribute('aria-label')||el.getAttribute('title')||el.placeholder||el.labels?.[0]?.innerText||(!field&&el.innerText)||el.getAttribute('role')||el.localName).replace(/\s+/g,' ').trim().slice(0,90);
   if(!ids.has(el))ids.set(el,String(++serial));
   const id=ids.get(el);
   const meta={id,label,kind:field?'type':'click',x,y};
   found.set(id,{el,meta});
  }
  return found;
 }
 globalThis[key]=(origin,action)=>{
  if(location.origin!==origin||window!==top)throw Error('origin');
  const list=scan();
  // tabCapture keeps a background page visually "visible". tabs.get().active is
  // checked by the worker before injection. Reject focus changes inside the page too.
  if(!action)return {focused:document.hasFocus(),controls:[...list.values()].map(v=>v.meta)};
  if(document.hasFocus())throw Error('foreground');
  if(action.kind==='scroll'){window.scrollBy(0,Math.sign(action.delta)*Math.round(innerHeight*.7));return true}
  const hit=list.get(action.id);
  if(!hit||Object.keys(hit.meta).some(k=>hit.meta[k]!==action.target?.[k])||action.kind!==hit.meta.kind)throw Error('stale');
  const {el}=hit;
  if(action.kind==='click'){
   if(el.matches('button,input')&&el.formTarget&&el.formTarget!=='_self')throw Error('window');
   el.click();
  }else{
   if(typeof action.text!=='string'||action.text.length>1500)throw Error('text');
   if(el.isContentEditable){
    if(el.childElementCount||el.innerText.trim())throw Error('rich text');
    el.textContent=action.text;
   }else{
    if(el.maxLength>=0&&action.text.length>el.maxLength)throw Error('length');
    const proto=el.matches('textarea')?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto,'value').set.call(el,action.text);
   }
   el.dispatchEvent(new InputEvent('input',{inputType:'insertText',data:action.text,bubbles:true}));
   el.dispatchEvent(new Event('change',{bubbles:true}));
  }
  return true;
 };
})();
