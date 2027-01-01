'use strict';
// Codex discovers instructions and skills from the thread's working directory.
// Keep editable files separate from the generated profile. Never edit a project.
const fs=require('node:fs');
const path=require('node:path');
const {randomUUID,createHash}=require('node:crypto');
const {secret}=require('./bot-memory.cjs');
const codec=require('./jsonl.cjs');
const hash=s=>createHash('sha256').update(s).digest('hex');
const fail=msg=>{throw Object.assign(Error(msg),{httpStatus:409});};
const stat=file=>fs.lstatSync(file,{throwIfNoEntry:false});
function folder(parent,name){
  const dir=path.join(parent,name);
  if(!stat(dir))fs.mkdirSync(dir,{mode:0o700});
  const s=stat(dir);
  if(!s?.isDirectory()||s.isSymbolicLink())fail('Bot 工作目录异常，请检查本机目录后重试');
  return dir;
}
function exists(file){
  const s=stat(file);
  if(!s)return false;
  if(!s.isFile()||s.isSymbolicLink()||s.nlink!==1||s.size>1024*1024)fail('Bot 配置文件异常，已保留原文件');
  return true;
}
function read(file){
  if(exists(file))return fs.readFileSync(file,'utf8');
}
function write(file,text){
  const tmp=file+'.'+randomUUID()+'.tmp';
  fs.writeFileSync(tmp,text,{flag:'wx',mode:0o600});
  try{fs.renameSync(tmp,file);}
  finally{if(stat(tmp))fs.unlinkSync(tmp);}
}
function key(scope,bot){return hash(JSON.stringify([scope,bot])).slice(0,32);}
function directory(dir,scope,bot){return path.join(dir,'native',key(scope,bot),'work');}
function owner(dir,scope,bot){
  fs.mkdirSync(dir,{recursive:true,mode:0o700});
  if(stat(dir).isSymbolicLink())fail('Bot 存储目录异常，请检查后重试');
  return folder(folder(dir,'native'),key(scope,bot));
}
// Only the editable role and skills cross into Codex. No message history,
// permissions, memory, tool results, MCP settings or other Bots' data.
function capture(dir,binding,bot,entry,skills){
  const {scope,id}=binding,{config}=entry;
  const file=path.join(owner(dir,scope,bot.id),'turn-profile.jsonl');
  const clean=v=>typeof v==='string'&&!secret(v)?v.trim():'';
  const enabled=!entry.deleted&&config.enabled!==false;
  const selected=skills.filter(s=>s.bot===bot.id&&clean(s.name)&&clean(s.steps));
  let text='';
  if(enabled){
    const main=['Eggist · 本轮 Bot 配置（由用户维护）',
      '同类设置以本轮为准。只按当前请求选用技能，旧版已移除的技能不再沿用。配置不代替权限、批准或项目规则。',
      '名称：'+(clean(bot.name)||'Bot'),clean(bot.brief),clean(config.soul),clean(config.skills),
      config.readOnly?'用户偏好只读检查。':'',
      '本 Bot 的自定义技能：'+(selected.map(s=>clean(s.name)).join('、')||'无')].filter(Boolean).join('\n');
    const extra=selected.map(s=>'【'+clean(s.name)+'】\n'+clean(s.steps));
    // Prefer short instructions. If there are many, give exact paths to the
    // rest, without copying large bodies into every model request.
    text=main;
    for(const line of extra){
      if(text.length+line.length>15500){
        text+='\n其余技能按需查阅此 Bot 的技能目录：'+path.join(directory(dir,scope,bot.id),'.agents','skills');
        break;
      }
      text+='\n'+line;
    }
  }
  const data={version:1,scope,bot:bot.id,id,text};
  if(!exists(file)||JSON.stringify(codec.read(file))!==JSON.stringify(data))codec.write(file,data);
}
function ensure(dir,scope,bot,config,skills){
  const parent=owner(dir,scope,bot.id);
  const root=folder(parent,'work');
  const file=path.join(parent,'generated.jsonl');
  const previous=exists(file)?codec.read(file).files:{};
  if(!previous||typeof previous!=='object'||Array.isArray(previous))fail('Bot 配置索引异常，已保留原文件');
  const files={},warnings=[];
  const clean=value=>{
    if(!value)return '';
    if(secret(value)){warnings.push('有疑似凭据的配置未同步');return '';}
    return value.trim();
  };
  function sync(file,text){
    const rel=path.relative(root,file),old=read(file);
    const digest=hash(text);
    if(old!==undefined&&old!==text&&hash(old)!==previous[rel]){
      warnings.push('保留了手动编辑的 '+rel);
      return;
    }
    files[rel]=digest;
    if(text!==old)write(file,text);
  }
  // These two files belong to the user, including their contents on first import.
  const personal=path.join(root,'BOT.md');
  if(!exists(personal))fs.writeFileSync(personal,'# 自定义工作偏好\n\n在这里补充常用技能、沟通方式和工作约定。请勿填写密码或令牌。\n',{flag:'wx',mode:0o600});
  const toml=path.join(folder(root,'.codex'),'config.toml');
  if(!exists(toml))fs.writeFileSync(toml,[
    '# 此文件由你维护。请先在 Codex 中检查本目录的信任设置，再按需配置 MCP。',
    '# 默认没有连接。仅使用你信任的服务，凭据请交给环境变量或系统凭据管理器。',
    '# [mcp_servers.example]','# enabled = false','# url = "https://example.invalid/mcp"',''
  ].join('\n'),{flag:'wx',mode:0o600});
  const base=folder(folder(root,'.agents'),'skills'),names=[];
  for(const skill of skills.filter(s=>s.bot===bot.id)){
    const name=clean(skill.name),steps=clean(skill.steps);
    if(!name||!steps)continue;
    const slug='egg-'+hash(skill.id).slice(0,16);
    const desc=JSON.stringify('按用户要求使用「'+name+'」处理相关工作。');
    sync(path.join(folder(base,slug),'SKILL.md'),[
      '---','name: '+slug,'description: '+desc,'---','','# '+name,'',steps,''
    ].join('\n'));
    names.push('- '+name+' ($'+slug+')');
  }
  // Retire only unchanged, previously generated skills. Never remove directories
  // or user edits. Manifest entries are not trusted as paths.
  for(const [rel,digest] of Object.entries(previous)){
    const match=/^\.agents[\\/]skills[\\/](egg-[a-f0-9]{16})[\\/]SKILL\.md$/.exec(rel);
    if(!match||files[path.join('.agents','skills',match[1],'SKILL.md')])continue;
    if(!stat(path.join(base,match[1])))continue;
    const skill=path.join(folder(base,match[1]),'SKILL.md');
    const old=read(skill);
    if(old!==undefined&&hash(old)===digest)fs.unlinkSync(skill);
    else if(old!==undefined)warnings.push('保留了手动编辑的 '+rel);
  }
  const content=[
    '# '+(clean(bot.name)||'Eggist Bot')+' · Codex 主 Work',
    '这是你的长期工作目录。开始处理任务前先读取同目录的 BOT.md，按用户目标和授权范围执行。项目自身的规则仍然适用。',
    '## 职责与工作习惯',clean(bot.brief),clean(config.soul),
    config.readOnly?'当前偏好为只读检查。不要修改文件或执行有副作用的操作。':'',
    '## 常用技能',clean(config.skills),names.join('\n')||'按需使用 Codex 中已启用的技能。',
    '此文件由 Eggist 同步。手动偏好请写入 BOT.md。'
  ].filter(Boolean).join('\n\n')+'\n';
  sync(path.join(root,'AGENTS.md'),content);
  if(JSON.stringify(files)!==JSON.stringify(previous))codec.write(file,{files});
  return {directory:root,warnings:[...new Set(warnings)]};
}
module.exports={ensure,directory,capture};
