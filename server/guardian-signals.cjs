'use strict';
const fs=require('node:fs/promises');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {secret}=require('./bot-memory.cjs');

// Keep a small, local summary. Never store prompts, patch text or tool output.
const ignored=/(?:^|\/)(?:\.git|\.env[^/]*|node_modules|tmp|dist|output|coverage|\.codex|\.eggist)(?:\/|$)/i;
function relative(root,file){
  if(typeof file!=='string'||!file||file.includes('\0'))return '';
  const key=path.relative(root,path.resolve(root,file)).replaceAll('\\','/');
  if(!key||path.isAbsolute(key)||/^\.\.(\/|$)/.test(key)||ignored.test(key))return '';
  return process.platform==='win32'?key.toLowerCase():key;
}
function ranges(diff){
  const out=[];
  let n,start;
  function flush(){
    if(start!=null)out.push([start,Math.max(start,n-1)]);
    start=null;
  }
  for(const line of String(diff||'').split('\n')){
    const h=line.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
    if(h){flush();n=Number(h[1]);}
    else if(n!=null){
      if(/^[+-]/.test(line)){start??=n;if(line[0]==='+')n++;}
      else if(line[0]===' '){flush();n++;}
      else if(line[0]!=='\\'){flush();n=null;}
    }
    if(out.length>=64)break;
  }
  flush();return out;
}
// Only unambiguous opposing instructions about the same feature merit an alert.
const features=['群聊返回键','群聊入口','主智能体','工作看板','甘特图','关系图','账单日历','语音输入','工作区左栏','自动巡场','头像红点','头像绿点','同步钩子'];
function intent(text){
  const result=new Map();
  if(!text||text.startsWith('<')||/^# AGENTS\.md/.test(text)||text.includes('<send_user_message_question_reply'))return result;
  const prompt=text.split('## My request:').at(-1).slice(0,3500).replace(/```[\s\S]*?(?:```|$)/g,'');
  if(secret(prompt)||prompt.includes('【EGG管家协调】'))return result;
  if(/只读|仅分析|先别改|先不改|不做修改|不要修改|举例|例如|比如/.test(prompt))return result;
  for(const sentence of prompt.split(/[。！!\n；;]/)){
    if(/[？?]|分析一下|暂不|先别|不要改|讨论一下|是否|假如|能否|检查一下|不用删|不移除|不关闭|不隐藏/.test(sentence))continue;
    for(const raw of sentence.split(/[，,]/)){
      const part=raw.replace(/群聊(?:的)?(?:返回按钮|回退键|返回键)/g,'群聊返回键');
      // Compare explicit function targets locally, never echo a prompt fragment.
      const target=part.match(/([\w./-]+\.(?:[cm]?js|tsx?|jsx|py|rs|go|java))\s*`?\s*(?:里的?|中的?|的|::|#)\s*(?:函数|方法)?\s*`?([a-zA-Z_$][\w$]{2,})/);
      if(target&&/重写|替换|重构|删除|改写|修改/.test(part)&&!/别|不|建议|考虑|能不能/.test(part)){
        result.set('fn:'+fingerprint(target[1]+'#'+target[2]),'edit');
      }
      const keep=/保留|恢复|还原|新增|添加|加入|启用|开启|显示|不要删|不删/.test(part);
      const remove=/删除|移除|去掉|删掉|隐藏|关闭|停用|下线/.test(part.replace(/不(?:要)?删[除掉]?/g,''));
      if(keep===remove||/不要(?:移除|隐藏|关闭|去掉|停用|显示|添加|保留)|不再|别删|别移除/.test(part))continue;
      for(const name of features)if(part.includes(name))result.set(name,keep?'keep':'remove');
      for(const [,name] of part.matchAll(/[「“`]([\w\u4e00-\u9fa5 -]{2,36})[」”`]/g))
        result.set('label:'+fingerprint(name),keep?'keep':'remove');
    }
  }
  return result;
}
const fingerprint=s=>createHash('sha256').update(s).digest('hex');
function collect(state,line,t,root){
  const head=line.subarray(0,512);
  if(!head.includes('"event_msg"')||!head.includes('"item_completed"')||
    (!head.includes('"FileChange"')&&!head.includes('"UserMessage"')))return;
  let p;
  try{p=JSON.parse(line.toString('utf8')).payload;}catch{return;}
  if(p?.type!=='item_completed'||p.thread_id!==t.id||p.turn_id!==state.turn)return;
  const item=p.item;
  if(item?.type==='UserMessage'&&item.client_id&&Array.isArray(item.content)){
    const text=item.content.filter(x=>x?.type==='text').map(x=>x.text).join('\n').trim();
    if(text&&!text.startsWith('<')&&!/^# AGENTS\.md/.test(text)&&!/^[\w@#.!-]{5,}$/.test(text)&&
      !/^(?:继续|好的?|可以|收到|嗯)[。！!]*$/.test(text))state.intent=intent(text);
  }
  if(item?.type!=='FileChange'||item.status!=='completed'||!item.changes)return;
  const rows=Array.isArray(item.changes)?item.changes.map(v=>[v.path,v]):Object.entries(item.changes);
  for(const [file,change] of rows){
    const move=change?.move_path||change?.kind?.movePath;
    for(const raw of [file,move]){
      const name=relative(root,raw);
      if(!name)continue;
      const kind=change.type||change.kind?.type;
      const r=state.files.get(name)||{whole:false,lines:[]};
      if(move||kind==='delete'||kind==='add')r.whole=true;
      else r.lines=r.lines.concat(ranges(change.unified_diff||change.diff)).slice(-64);
      state.files.set(name,r);
      if(state.files.size>128)state.files.delete(state.files.keys().next().value);
    }
  }
}
// The activity reader already validated the path and captured the current turn.
// After the first pass only scan appended, complete events, bounded per Work.
async function readSignals(t,root,old){
  const {real,size,ino,event}=t.record;
  if(old?.turn===event.turnId&&old.ino===ino&&old.offset===size)return old;
  const file=await fs.open(real,'r');
  try{
    const stat=await file.stat();
    if(!stat.isFile()||stat.nlink!==1||stat.ino!==ino||stat.size<size)return null;
    const resume=old?.turn===event.turnId&&old.ino===ino&&old.offset<=size;
    const state=resume?old:{turn:event.turnId,ino,offset:0,intent:new Map(),files:new Map()};
    const start=Math.max(state.offset,size-4*1024*1024);
    if(start===size)return state;
    const buffer=Buffer.allocUnsafe(size-start);
    const {bytesRead}=await file.read(buffer,0,buffer.length,start);
    if(bytesRead!==buffer.length)return null;
    let pos=start===state.offset?0:buffer.indexOf(10)+1;
    if(!pos&&start!==state.offset)return null;
    for(let end;(end=buffer.indexOf(10,pos))>=0;pos=end+1){
      if(end-pos<1024*1024)collect(state,buffer.subarray(pos,end),t,root);
    }
    state.offset=start+pos;
    return state;
  }finally{await file.close();}
}
function conflict(a,b){
  for(const [name,f] of a.files){
    const g=b.files.get(name);
    if(!g)continue;
    if(f.whole||g.whole)return {kind:'file',name};
    for(const [lo,hi] of f.lines)for(const [x,y] of g.lines){
      if(x<=hi&&lo<=y)return {kind:'lines',name,line:Math.max(x,lo)};
    }
  }
  for(const [name,action] of a.intent){
    if(!b.intent.has(name))continue;
    if(action==='edit')return {kind:'target',name:'同一文件中的同一函数'};
    if(action!==b.intent.get(name))return {kind:'intent',name:name.startsWith('label:')?'同名组件':name};
  }
  return null;
}
module.exports={readSignals,conflict,intent,ranges};
