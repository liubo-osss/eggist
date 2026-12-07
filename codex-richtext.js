(function(){
 'use strict';
 const parser=window.marked&&new window.marked.Marked({gfm:true,breaks:false});
 const escape=s=>String(s||'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 if(parser)parser.use({renderer:{image({text}){return '<span>'+escape(text)+'</span>';}}});
 function render(text){
  const node=document.createElement('div');node.className='codex-richtext';
  if(!parser||!window.DOMPurify){node.textContent=text||'';return node;}
  const html=parser.parse(String(text||''));
  const fragment=DOMPurify.sanitize(html,{RETURN_DOM_FRAGMENT:true,ALLOWED_TAGS:['p','br','hr','h1','h2','h3','h4','h5','h6','strong','em','del','s','code','pre','blockquote','ul','ol','li','a','table','thead','tbody','tr','th','td','span','sup','sub'],ALLOWED_ATTR:['href','title','class','start','align','colspan','rowspan'],ALLOW_DATA_ATTR:false,ALLOW_ARIA_ATTR:false});
  for(const a of fragment.querySelectorAll('a')){
   try{if(!['http:','https:','mailto:','file:'].includes(new URL(a.getAttribute('href'),location.href).protocol))a.removeAttribute('href');}catch{a.removeAttribute('href');}
   a.target='_blank';a.rel='noopener noreferrer';
  }
  node.append(fragment);
  for(const table of node.querySelectorAll('table')){const wrap=document.createElement('div');wrap.className='codex-window-table';table.replaceWith(wrap);wrap.append(table);}
  return node;
 }
 window.CodexRichText={render};
})();
