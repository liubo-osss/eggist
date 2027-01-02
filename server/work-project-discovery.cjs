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
// Desktop settings are global. Only use them to annotate rows already returned
// by the current account's thread/list, never as a source of additional Works.
function desktopMembership(home=process.env.CODEX_HOME||path.join(os.homedir(),'.codex')){
  const dbFile=path.join(home,'.codex-global-state.sqlite');
  const fields=['local-projects','thread-project-assignments','thread-project-membership-host-ids',
    'projectless-thread-ids','app-server-project-id-by-legacy-project-id-by-host'];
  let state={},db;
  const owners=new Map(),blocked=new Set(),hints=[];
  try{
    if(fs.statSync(dbFile,{throwIfNoEntry:false})){
      db=new (require('node:sqlite').DatabaseSync)(dbFile,{readOnly:true});
      const rows=db.prepare("SELECT key,value FROM settings WHERE scope='global' AND key IN (?,?,?,?,?)").all(...fields);
      for(const row of rows)state[row.key]=JSON.parse(row.value);
    }else{
      const file=path.join(home,'.codex-global-state.json');
      if(!fs.statSync(file,{throwIfNoEntry:false}))return {owners,blocked,hints};
      state=JSON.parse(fs.readFileSync(file,'utf8'));
    }
    const mapping=state[fields[4]]?.['local:'+home]||{},locals=state[fields[0]]||{},hosts=state[fields[2]]||{};
    for(const id of state[fields[3]]||[])blocked.add(id);
    for(const [id,host] of Object.entries(hosts))if(host!=='local')blocked.add(id);
    for(const [id,a] of Object.entries(state[fields[1]]||{})){
      const target=mapping[a?.projectId];
      if(blocked.has(id)||a?.projectKind!=='local'||hosts[id]!=='local'||typeof target!=='string'||
        !target||locals[a.projectId]?.id!==a.projectId)blocked.add(id);
      else owners.set(id,target);
    }
    for(const p of Object.values(locals)){
      const id=mapping[p.id];
      if(typeof id==='string'&&Array.isArray(p.rootPaths))
        hints.push({id,roots:p.rootPaths,threadIds:[...owners].filter(([,owner])=>owner===id).map(([key])=>key)});
    }
    return {owners,blocked,hints};
  }catch{
    // A busy or damaged live database must never be overruled by an older JSON snapshot.
    return {owners:new Map(),blocked:new Set(),hints:[],unavailable:true};
  }finally{db?.close()}
}
module.exports={ProjectDiscovery,desktopMembership,legacyHints:()=>desktopMembership().hints};
