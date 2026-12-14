"use strict";
const fs = require("node:fs");
const path = require("node:path");
const {createHash} = require("node:crypto");
const {messagesFor} = require("./codexHarness/history.cjs");

const key = (...ids) => createHash("sha256").update(JSON.stringify(ids)).digest("hex").slice(0,12);
const norm = s => String(s || "").normalize("NFKC").toLowerCase().trim();
const fail = (message,httpStatus=400) => Object.assign(Error(message),{httpStatus});
const stamp = n => !Number.isFinite(n) ? 0 : n < 1e11 ? n*1000 : n;
const statuses = {running:"执行中",active:"执行中",inProgress:"执行中",starting:"启动中",approval:"待审批",
  stopping:"停止中",reconciling:"核对中",completed:"已完成",failed:"失败",interrupted:"已停止",idle:"空闲"};

// Project only visible transcript content. Never resolve media, open a project path,
// or include raw command output, hidden reasoning or tool payloads.
function transcript(messages) {
  return messages.map(m => {
    const parts = (m.parts || []).map(p => {
      if (p.kind==="message" || p.kind==="plan") return p.text;
      if (p.kind==="file") return "文件变更：" + (p.changes||[]).map(c=>c.path).join("、");
      if (p.kind==="command") return "命令执行" + (Number.isInteger(p.exitCode)?"，退出码 "+p.exitCode:"");
      if (p.kind==="image") return "[图片]";
    }).filter(Boolean);
    const text = parts.join("\n") || m.text || "";
    return text ? (m.role==="user"?"用户":"Work")+"："+text : "";
  }).filter(Boolean).join("\n\n");
}

// Imported archives can lag the latest whiteboard turn. Only join by the
// imported project AND its known thread, never by a display name or directory.
async function boardWorks(dir,projects) {
  const map=new Map();
  let state;
  try { state=JSON.parse(await fs.promises.readFile(path.join(dir,"state.json"),"utf8")); }
  catch(e){return {map,partial:e.code!=="ENOENT"};}
  const ids=new Set(projects.map(p=>p.id));
  for(const board of state?.projects||[]){
    for(const c of [...Object.values(board.workHistory||{}),...(board.board?.cards||[])]){
      const w=c.work;
      if(c.type!=="work" || !ids.has(c.workProjectId) || !w?.threadId)continue;
      const id=key(c.workProjectId,w.threadId),old=map.get(id);
      if(!old || stamp(w.completedAt)>=stamp(old.completedAt) || w.runId)map.set(id,w);
    }
  }
  return {map,partial:false};
}

function record(p,id,t,board) {
  const ref=key(p.id,id), w=board.get(ref);
  const updated=stamp(t.updatedAt), latest=t.turns?.at(-1);
  const newer=w && (w.runId || !t.messages?.length && !latest || stamp(w.completedAt)>=updated);
  const status= (newer && w.status) || (t.status?.type==="active"?"active":latest?.status) || t.status?.type || t.status;
  const meta={ref,project:key(p.id),name:p.name,title:t.title||"未命名工作",archived:!!t.archived,
    status:statuses[status]||"状态未知",updated:Math.max(updated,stamp(w?.completedAt))};
  let body;
  return {meta, text(){
    if(body!==undefined)return body;
    const messages=t.messages?.length?t.messages:messagesFor(t.turns||[]);
    body=transcript(messages);
    if(newer){
      const history=w.history||[];
      if(history.length && (!body || history.length>=messages.length))body=transcript(history)||body;
      if(w.currentPrompt && !body.includes(w.currentPrompt))body+="\n用户："+w.currentPrompt;
      if(w.result && !body.includes(w.result))body+="\nWork："+w.result;
    }
    return body.trim();
  }};
}

function keywords(query,projects) {
  let text=norm(query).replace(/@work\[[0-9a-f]{12}(?::\d+)?\]/g," ");
  for(const p of projects)if(p.name)text=text.replaceAll(norm(p.name)," ");
  text=text.replace(/work|项目|记录|最近|之前|工作|进度|情况|现在|哪些|有什么|怎么|怎么样|帮我|查看|查询|总结|分析|有关|相关|关于|目前|历史|我们|完成|进行|读取|一下|以及|所有|全部|还有|什么|为什么|上次|做到|了|的|吗|呢/gi," ");
  const terms=new Set();
  for(const word of text.match(/[a-z0-9_-]{2,}|[\p{Script=Han}]{2,}/gu)||[]){
    terms.add(word);
    if(/[\p{Script=Han}]/u.test(word))for(let i=0;i<word.length-1&&terms.size<48;i++)terms.add(word.slice(i,i+2));
    if(terms.size>=48)break;
  }
  return [...terms].slice(0,48);
}

function excerpt(text,limit,hit){
  if(text.length<=limit)return text;
  const at=hit<0?Math.max(0,text.length-limit):Math.max(0,Math.min(text.length-limit,hit-Math.floor(limit/3)));
  return (at?"…":"")+text.slice(at,at+limit)+(at+limit<text.length?"…":"");
}

async function query(manager,request) {
  const {mode,q="",project="",ref="",offset=0,previous=[]}=request||{};
  if(!["browse","read","context"].includes(mode)||typeof q!=="string"||q.length>8000||
    ![project,ref].every(x=>typeof x==="string"&&(!x||/^[a-f0-9]{12}$/.test(x)))||
    !Number.isSafeInteger(offset)||offset<0||!Array.isArray(previous)||previous.length>40)
    throw fail("Work 查询参数无效");
  const all=manager.read().projects;
  const text=norm(q);
  if(mode==="context"&&!previous.length&&!/work|项目|工作/.test(text)&&
     !all.some(p=>p.name&&text.includes(norm(p.name))))return {skip:true};
  let account;
  if(all.some(p=>p.account)){
    try{account=await manager.account();}
    catch{throw fail("无法核对 Codex 账号，请登录后再查询 Work。",503);}
  }
  const projects=all.filter(p=>(!p.host||p.host===manager.hostIdentity())&&(!p.account||p.account===account));
  const references=[...text.matchAll(/@work\[([a-f0-9]{12})(?::(\d{1,9}))?\]/g)];
  const requested=references.map(m=>m[1]);
  const mentionsWork=/(?:^|[^a-z0-9_])work(?![a-z0-9_])/.test(text) &&
    /[\u3400-\u9fff]|@work|\b(?:eggist|projects?|records?|history|threads?|tasks?)\b/.test(text);
  let ambiguous=false;
  let selected=projects.filter(p=>!project||key(p.id)===project);
  const listing=mode==="context" && /有哪些项目|项目列表|哪几个项目|列出.*项目|导入了.*项目|几个项目|多少个项目|有哪些.{0,8}work项目/.test(text)
    && !/进度|进展|状态|完成|做了|总结|回顾/.test(text);
  if(mode==="context"){
    if(requested.length)selected=projects.filter(p=>requested.includes(key(p.id))||Object.keys(p.threads||{}).some(id=>requested.includes(key(p.id,id))));
    else {
      const named=projects.filter(p=>norm(p.name)&&text.includes(norm(p.name)))
        .filter(p=>!projects.some(other=>other!==p&&norm(other.name).length>norm(p.name).length&&
          norm(other.name).includes(norm(p.name))&&text.includes(norm(other.name))&&!text.replaceAll(norm(other.name),"").includes(norm(p.name))));
      const matched=named.length?named:projects.filter(p=>(norm(p.name).match(/[a-z0-9]{3,}|[\p{Script=Han}]{3,}/gu)||[])
        .some(w=>!["work","项目作业"].includes(w)&&text.includes(w)));
      if(matched.length){
        selected=matched;
        ambiguous=matched.length>1&&(!named.length||new Set(matched.map(p=>norm(p.name))).size<matched.length);
      }
      else if(!listing&&!/跨项目|各项目|所有|全部|每个项目|哪些项目/.test(text)&&
        /(?:打开|进入|寻找|找一下|找到|查找).{1,45}项目|[a-z0-9]{2,}\s*(?:的)?项目|项目\s*[a-z0-9]{2,}/.test(text.replace(/work/g,"")))
        return {unknown:true,projects:[],rows:[],total:0};
      else if(previous.length&&!listing&&!/跨项目|各项目|所有|全部/.test(text))selected=projects.filter(p=>previous.includes(key(p.id)));
      else if(!listing&&!mentionsWork&&!/跨项目|各项目|所有项目|全部项目|每个项目|哪些项目|工作记录|工作进度|工作历史|工作情况|哪些工作|做了什么工作/i.test(text)){
        if(/项目.{0,8}(进度|进展|记录|历史|做到|状态|做了)|最近.{0,6}项目/.test(text))
          return {listing:true,projects:projects.slice(0,60).map(describe),projectCount:projects.length,partial:projects.length>60,rows:[],total:0};
        return {skip:true};
      }
    }
  }
  function describe(p){return {ref:key(p.id),name:p.name,count:Object.keys(p.threads||{}).length,
    syncedAt:p.syncedAt||null,partial:!!p.error||!!p.pendingCount,linked:!!p.connected};}
  const summaries=selected.map(describe);
  if(ambiguous || (listing&&!requested.length))return {projects:summaries.slice(0,60),projectCount:summaries.length,rows:[],total:0,ambiguous,listing:true,partial:summaries.length>60};
  const board=await boardWorks(path.dirname(manager.file),selected);
  const rows=[];
  const terms=mode==="context"?keywords(q,selected):[];
  for(const p of selected){
    for(const [id,t] of Object.entries(p.threads||{})){
      const item=record(p,id,t,board.map),m=item.meta;
      if(ref&&m.ref!==ref)continue;
      if(requested.length&&!requested.includes(m.ref)&&!requested.includes(m.project))continue;
      const title=norm(m.title);
      let hit=-1,score=0;
      if(mode==="browse"&&text&&!norm(m.name).includes(text)&&!title.includes(text)){
        hit=norm(item.text()).indexOf(text);
        if(hit<0)continue;
      }
      if(mode==="context"&&terms.length){
        const content=norm(item.text());
        let best=0;
        for(const term of terms){
          if(title.includes(term))score+=term.length*4;
          const at=content.lastIndexOf(term);
          if(at>=0){score+=term.length;if(term.length>best){hit=at;best=term.length;}}
        }
      }
      rows.push({item,score,hit});
    }
  }
  rows.sort((a,b)=>b.score-a.score||b.item.meta.updated-a.item.meta.updated);
  if(mode==="read"){
    if(!ref||!rows.length)throw fail("此条 Work 已不可用，请重新查询。",404);
    const item=rows[0].item,body=item.text(),end=offset+12000;
    return {...item.meta,text:body.slice(offset,end),next:end<body.length?end:null};
  }
  if(mode==="browse"){
    return {projects:projects.map(p=>({...describe(p),cwd:p.cwd})),total:rows.length,
      rows:rows.slice(offset,offset+30).map(({item,hit})=>({...item.meta,snippet:excerpt(item.text(),120,hit)}))};
  }
  const specific=!requested.length && /搜索|包含|关键词|检索|关于|有关|相关|查找|提到|为什么|原因|决策/.test(text);
  const ranked=specific&&rows[0]?.score?rows.filter(r=>r.score>0):rows;
  const limit=24, size=Math.floor(14000/Math.max(1,Math.min(ranked.length,limit)));
  const results=ranked.slice(0,limit).map(({item,hit})=>{
    const body=item.text();
    const segment=references.find(m=>m[1]===item.meta.ref)?.[2];
    const start=Number(segment);
    const content=segment===undefined?excerpt(body,size,hit):body.slice(start,start+Math.min(size,12000));
    return {...item.meta,text:content,partial:!content||content.length<body.length};
  });
  return {projects:summaries.slice(0,60),projectCount:summaries.length,total:rows.length,rows:results,
    partial:board.partial||rows.length>results.length||summaries.length>60||results.some(r=>r.partial)||summaries.some(p=>p.partial)};
}
module.exports={query};
