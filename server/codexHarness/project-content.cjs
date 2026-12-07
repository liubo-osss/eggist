'use strict';
const {lexer}=require('../../vendor/marked.umd.js');
function entities(text){return String(text||'').replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi,(s,x)=>{if(x[0]==='#'){const n=parseInt(x.slice(x[1].toLowerCase()==='x'?2:1),x[1].toLowerCase()==='x'?16:10);return n>0&&n<=0x10ffff?String.fromCodePoint(n):s;}return {amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",nbsp:'\u00a0'}[x.toLowerCase()]||s;});}
function logicalUserText(markdown){
 function token(t){
  if(t.type==='br')return '\n';if(t.type==='space')return t.raw||'';
  if(t.tokens)return t.tokens.map(token).join('');
  if(t.type==='list')return (t.items||[]).map(token).join('\n');
  if(t.type==='table')return [...[t.header||[]],...(t.rows||[])].map(row=>row.map(c=>c.tokens?c.tokens.map(token).join(''):entities(c.text)).join('\t')).join('\n');
  return entities(t.text??t.raw??'');
 }
 return lexer(String(markdown||''),{gfm:true}).map(token).join('');
}
module.exports={logicalUserText};
