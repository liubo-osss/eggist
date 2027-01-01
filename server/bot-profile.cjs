'use strict';
const fs=require('node:fs'),path=require('node:path');
const {randomUUID}=require('node:crypto');
const {scopeFor}=require('./bot-scope.cjs');
const codec=require('./jsonl.cjs');
const memory=require('./bot-memory.cjs');
const check=(ok,msg='Bot 设置无效')=>{if(!ok)throw Object.assign(Error(msg),{httpStatus:409});};
const defaults={enabled:true,readOnly:false,project:'',schedule:false,rate:'twice',weekdays:false,
  inactive:5,focus:'',night:false,soul:'',memory:'',skills:'',source:'recent',files:true,reminders:true,
  mute:false,approval:true,completed:true,failed:true};
function options(raw){
  const out={...defaults};
  for(const [k,v] of Object.entries(raw)){
    check(Object.hasOwn(defaults,k)&&typeof defaults[k]===typeof v);
    if(typeof v==='string')check(v.length<=({soul:3000,memory:8000,focus:500,skills:3000}[k]||200));
    out[k]=v;
  }
  check(['twice','dense','always','four','morning','orca'].includes(out.rate)&&
    [1,2,3,5,7,14,30].includes(out.inactive)&&['recent','mine','none'].includes(out.source));
  return out;
}
function validate(data){
  check(data?.version===1&&Array.isArray(data.entries),'Bot 资料存档无效');
  const unique=new Set();
  for(const r of data.entries){
    check(/^[a-f0-9]{64}$/.test(r.scope)&&typeof r.bot==='string'&&typeof r.rev==='string'&&
      !unique.has(r.scope+r.bot)&&Array.isArray(r.items)&&Array.isArray(r.hidden)&&
      r.items.every(i=>typeof i.id==='string'&&typeof i.title==='string'&&typeof i.key==='string'&&typeof i.project==='string')&&
      (!r.digest||typeof r.digest==='string'));
    unique.add(r.scope+r.bot);
    check(!r.readIds||Array.isArray(r.readIds)&&r.readIds.every(x=>typeof x==='string'));
    check(!r.history||Array.isArray(r.history)&&r.history.length<=5&&r.history.every(v=>typeof v==='string'&&v.length<=8000));
    check(!r.snoozed||Array.isArray(r.snoozed)&&r.snoozed.every(x=>typeof x.id==='string'&&Number.isFinite(x.until)));
    check(Object.keys(defaults).every(k=>Object.hasOwn(r.config,k)));
    options(r.config);
    memory.validate(r.book);
  }
  return data;
}

// Retain the old storage key for backup compatibility. Never enroll or schedule a scan.
class BotProfiles {
  constructor(store,busy){
    this.store=store;this.busy=busy;
    this.file=path.join(path.dirname(store.desk.file),codec.files.botPatrol);
  }
  read(){return fs.existsSync(this.file)?validate(codec.read(this.file)):{version:1,entries:[]};}
  entry(scope,bot,data=this.read()){
    return data.entries.find(x=>x.scope===scope&&x.bot===bot)||
      {scope,bot,rev:'',config:{...defaults},hidden:[],items:[]};
  }
  require(account,bot){
    const r=this.entry(scopeFor(this.store.manager,account),bot);
    check(!r.deleted&&r.config.enabled,'Bot 已停用，请先恢复');
    return r;
  }
  public(r,detail=false){
    const {enabled,readOnly,soul,skills}=r.config;
    return {bot:r.bot,rev:r.rev,deleted:!!r.deleted,config:{enabled,readOnly,...(detail?{soul,skills}:{})}};
  }
  snapshot(scope){
    return this.read().entries.filter(r=>r.scope===scope).map(r=>this.public(r));
  }
  change(scope,body){
    const d=this.read(),r=this.entry(scope,body.bot,d);
    check(r.rev===body.rev,'设置已变化，请重新打开');
    switch(body.action){
      case 'save':{
        check(!r.deleted&&body.config&&Object.keys(body.config).length>0&&
          Object.keys(body.config).every(k=>k==='soul'||k==='skills'||k==='enabled'&&!r.config.enabled&&body.config.enabled===true));
        r.config=options({...r.config,...body.config});
        break;
      }
      case 'delete':
        check(!this.busy()&&!this.store.desk.sending?.size,'有任务正在执行，请稍后删除');
        check(this.store.desk.read().bots.some(b=>b.id!==r.bot&&!this.entry(scope,b.id,d).deleted),'至少保留一个 Bot');
        check(body.confirm===this.store.bot(r.bot).name,'请输入完整名称');
        if(r.book)r.book.auto=false;
        r.deleted=true;r.config.enabled=false;break;
      case 'restore':check(r.deleted);r.deleted=false;r.config.enabled=true;break;
      default:check(false,'不支持此操作');
    }
    r.config.schedule=false;r.config.night=false;
    if(!d.entries.includes(r))d.entries.push(r);
    r.rev=randomUUID();codec.write(this.file,validate(d));
  }
}
module.exports={BotProfiles,validate,options};
