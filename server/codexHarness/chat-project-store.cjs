"use strict";

const fs=require("node:fs");
const path=require("node:path");
const {randomUUID}=require("node:crypto");
const {ProjectStore}=require("./project-store.cjs");

// Chat projects own their storage directories; they never import code projects.
class ChatProjectStore extends ProjectStore {
  constructor(dir) {
    super(dir);
    this.file=path.join(this.dir,"chat-projects.jsonl");
  }

  createProject(name) {
    const id="chat_"+randomUUID();
    const cwd=path.join(this.dir,"chat-workspaces",id);
    fs.mkdirSync(cwd,{recursive:true});
    return {id,name,cwd};
  }

  read() {
    if(fs.existsSync(this.file))return super.read();
    const data={version:1,projects:[this.createProject("默认聊天")]};
    this.write(data);
    return data;
  }

  add(name) {
    if(typeof name!=="string" || !name.trim() || name.length>120) {
      throw Object.assign(Error("请填写不超过 120 字的项目名称"),{httpStatus:400});
    }
    const data=this.read(),project=this.createProject(name.trim());
    data.projects.push(project);
    this.write(data);
    return project;
  }
}

module.exports={ChatProjectStore};
