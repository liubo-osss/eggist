"use strict";
const fs=require("node:fs"),os=require("node:os"),path=require("node:path");
const {AppServerClient}=require("./codexHarness/app-server-client.cjs");
class ProjectDiscovery {
  constructor(client=new AppServerClient()){
    this.client=client;
    const request=client.request.bind(client);
    client.request=(method,params,timeout)=>request(method,method==="initialize"?{...params,capabilities:{experimentalApi:true}}:params,timeout);
  }
  async list(){
    await this.client.connect();
    let cursor;const projects=[],seen=new Set();
    do{
      const r=await this.client.request("project/list",{limit:100,sortKey:"recencyAt",...(cursor?{cursor}:{})});
      if(!Array.isArray(r.data))throw Error("Codex 项目接口返回格式已变化");
      for(const p of r.data){
        if(typeof p.id!=="string"||typeof p.name!=="string"||!Array.isArray(p.roots)||p.roots.some(r=>typeof r.path!=="string")||projects.some(x=>x.id===p.id))throw Error("Codex 项目记录无法核对");
        projects.push({id:p.id,name:p.name,roots:p.roots.map(r=>r.path),metadata:p.metadata||{},source:"official"});
      }
      cursor=r.nextCursor;if(cursor&&seen.has(cursor))throw Error("Codex 项目分页异常");seen.add(cursor);
    }while(cursor);
    return projects;
  }
  close(){this.client.close();}
}
// Optional legacy hints only. These never create projects or confirm membership.
function legacyHints(){
  const codexDir=process.env.CODEX_HOME||path.join(os.homedir(),".codex");
  try{
    const d=JSON.parse(fs.readFileSync(path.join(codexDir,".codex-global-state.json"),"utf8"));
    const ids=d["app-server-project-id-by-legacy-project-id-by-host"]?.["local:"+codexDir]||{};
    return Object.values(d["local-projects"]||{}).filter(p=>ids[p.id]).map(p=>({
      id:ids[p.id],roots:p.rootPaths||[],
      threadIds:Object.entries(d["thread-project-assignments"]||{}).filter(([,a])=>a.projectId===p.id).map(([id])=>id)
    }));
  }catch{return [];}
}
module.exports={ProjectDiscovery,legacyHints};
