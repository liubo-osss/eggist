"use strict";

const {EventEmitter} = require("node:events");
const {resolveRuntime,launch} = require("./runtime.cjs");

const METHODS = new Set(["config/read","configRequirements/read","model/list","account/read","account/rateLimits/read","account/login/start","account/login/cancel",
  "thread/start","thread/resume","thread/read","thread/list","thread/turns/list","thread/name/set","thread/fork","thread/archive",
  "thread/inject_items","thread/unsubscribe","turn/start","turn/steer","turn/interrupt","command/exec"]);

class AppServerClient extends EventEmitter {
  constructor({runtime=resolveRuntime(),spawn=launch,experimentalApi=false}={}) {
    super();
    this.runtime=runtime;
    this.experimentalApi=experimentalApi;
    this.spawn=spawn;
    this.pending=new Map();
    this.sequence=0;
    this.child=null;
    this.ready=null;
  }

  async connect() {
    if (this.ready) return this.ready;
    // A client can outlive Codex installation during the setup wizard.
    if (!this.runtime.found) this.runtime=resolveRuntime({refresh:true});
    const child=this.spawn(this.runtime);
    this.child=child;
    let buffer="";
    child.stderr.resume();
    child.stdout.setEncoding("utf8");
    child.stdin.on("error",()=>this.disconnect(child));
    child.stdout.on("error",()=>this.disconnect(child));
    child.once("error",()=>this.disconnect(child));
    child.once("close",()=>this.disconnect(child));
    child.stdout.on("data",chunk=>{
      if (this.child!==child) return;
      buffer+=chunk;
      if (Buffer.byteLength(buffer)>48*1024*1024) {
        const error=Error("单次 Codex 响应超过 48 MiB，请缩小读取分页");error.code="FRAME_TOO_LARGE";
        return this.disconnect(child,error);
      }
      let end;
      while ((end=buffer.indexOf("\n"))>=0) {
        const line=buffer.slice(0,end);buffer=buffer.slice(end+1);
        let frame;try {frame=JSON.parse(line);} catch {continue;}
        if (frame?.method) {
          if (frame.id!==undefined) this.emit("request",frame);
          else this.emit("notification",frame);
        } else if (frame && this.pending.has(frame.id)) {
          const pending=this.pending.get(frame.id);
          this.pending.delete(frame.id);clearTimeout(pending.timer);
          if (frame.error) {
            const error=Error(frame.error.message || "Codex 请求失败");error.code=frame.error.code;error.data=frame.error.data;
            pending.reject(error);
          } else pending.resolve(frame.result);
        }
      }
    });
    this.ready=this.request("initialize",{clientInfo:{name:"eggist",version:"2.0.0"},capabilities:{experimentalApi:this.experimentalApi}})
      .then(()=>{if (this.child!==child) throw Error("Codex 连接已结束");this.write({method:"initialized"});})
      .catch(error=>{this.disconnect(child);throw error;});
    return this.ready;
  }

  write(frame) {
    if (!this.child) throw Error("Codex 连接已结束");
    const child=this.child;
    child.stdin.write(JSON.stringify(frame)+"\n",error=>{if(error)this.disconnect(child);});
  }

  request(method,params,timeout=20000) {
    const id=++this.sequence;
    return new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>{
        this.pending.delete(id);
        const error=Error("Codex 请求超时，请核对会话后再操作");error.code="TIMEOUT";reject(error);
      },timeout);
      timer.unref?.();
      this.pending.set(id,{resolve,reject,timer});
      try {this.write({id,method,params});} catch(error){this.pending.delete(id);clearTimeout(timer);reject(error);}
    });
  }

  async call(method,params={},timeout) {
    if (!METHODS.has(method)) throw Error("当前方法不在 Eggist 的 App Server 接口范围内");
    await this.connect();
    return this.request(method,params,timeout);
  }

  // Keep token-bearing responses out of the general RPC method list.
  async dictationAuth(refreshToken) {
    await this.connect();
    return this.request("getAuthStatus",{includeToken:true,refreshToken},10000);
  }

  respond(id,result) {this.write({id,result});}
  reject(id,message="当前客户端不支持这个交互") {this.write({id,error:{code:-32601,message}});}

  disconnect(child,error) {
    if (this.child!==child) return;
    this.child=null;this.ready=null;
    for (const task of this.pending.values()) {clearTimeout(task.timer);task.reject(error||Error("Codex 连接已结束"));}
    this.pending.clear();
    child.stdin.destroy();
    if (child.exitCode===null) child.kill();
    this.emit("disconnect");
  }

  close() {if(this.child)this.disconnect(this.child);}
}

module.exports={AppServerClient,METHODS};
