"use strict";

const fs=require("node:fs");
const os=require("node:os");
const path=require("node:path");
const {createHash,randomUUID}=require("node:crypto");
const {ROOT}=require("./runtime.cjs");

function normalized(value) {
  if (typeof value!=="string" || !path.isAbsolute(value)) return "";
  const resolved=path.resolve(value);
  return process.platform==="win32" ? resolved.toLowerCase() : resolved;
}

function projectFor(name,cwd) {
  const target=path.resolve(cwd);
  return {id:"project_"+createHash("sha256").update(normalized(target)).digest("hex").slice(0,20),name,cwd:target};
}

class ProjectStore {
  constructor(dir=process.env.EGGIST_DATA_DIR || path.join(os.homedir(),".eggist")) {
    this.dir=path.resolve(dir);
    this.file=path.join(this.dir,"codex-projects.json");
  }

  read() {
    if (fs.existsSync(this.file)) {
      let data;
      try {data=JSON.parse(fs.readFileSync(this.file,"utf8"));} catch {throw Error("项目记录无法读取，已保留原文件");}
      if (!Array.isArray(data.projects)) throw Error("项目记录格式无效，已保留原文件");
      return data;
    }
    const projects=new Map(),legacyThreads=[];
    const add=(name,cwd)=>{
      if (!normalized(cwd)) return;
      const key=normalized(cwd);
      if(!projects.has(key))projects.set(key,projectFor(name || path.basename(cwd),cwd));
    };
    const preferred=process.env.CODEX_CWD;
    const testFolder=path.resolve("D:/1 Codex/Test");
    if (preferred && normalized(preferred)) add(path.basename(preferred),preferred);
    else if (fs.statSync(testFolder,{throwIfNoEntry:false})?.isDirectory()) add("eggist测试联动",testFolder);
    const legacyFile=path.join(this.dir,"codex.json");
    if (fs.existsSync(legacyFile)) {
      let old;
      try {old=JSON.parse(fs.readFileSync(legacyFile,"utf8"));} catch {throw Error("旧会话记录无法读取，已保留原文件");}
      for (const session of old.sessions || old.data?.sessions || []) {
        add(session.projectName || path.basename(session.cwd || ""),session.cwd);
        if(typeof session.threadId==="string" && session.threadId)legacyThreads.push({id:session.threadId,title:session.title,cwd:session.cwd});
      }
    }
    if (!projects.size) add(path.basename(ROOT),ROOT);
    const data={version:1,projects:[...projects.values()],legacyThreads};
    this.write(data);
    return data;
  }

  write(data) {
    fs.mkdirSync(this.dir,{recursive:true});
    const temp=this.file+"."+randomUUID()+".tmp";
    try {fs.writeFileSync(temp,JSON.stringify(data,null,2),{flag:"wx"});fs.renameSync(temp,this.file);}
    finally {if(fs.existsSync(temp))fs.unlinkSync(temp);}
  }

  list() {return this.read().projects;}

  get(id) {
    const project=this.list().find(project=>project.id===id);
    if (!project) throw Object.assign(Error("找不到这个 Eggist 项目"),{httpStatus:404});
    return project;
  }

  add(name,cwd) {
    if(typeof name!=="string" || !name.trim() || name.length>120 || !normalized(cwd)) {
      throw Object.assign(Error("请填写项目名称和绝对目录"),{httpStatus:400});
    }
    if(!fs.statSync(cwd,{throwIfNoEntry:false})?.isDirectory())throw Object.assign(Error("项目目录不存在"),{httpStatus:400});
    const data=this.read(),key=normalized(cwd);
    const existing=data.projects.find(project=>normalized(project.cwd)===key);
    if(existing)return existing;
    const project=projectFor(name.trim(),cwd);
    data.projects.push(project);this.write(data);return project;
  }
}

module.exports={ProjectStore,normalized};
