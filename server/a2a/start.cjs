'use strict'
const {createHost}=require('./server.cjs')
const {model,tunnel,modelStatus,startModel,stopModel}=require('./connect.cjs')
const {snapshot}=require('./sources.cjs')
const folder=process.env.EGGIST_A2A_PROJECT||''
const adminPort=Number(process.env.EGGIST_A2A_PORT||41790)
createHost({adminPort,separate:true,model,modelStatus,startModel,modelName:'本机 Ollama · 不可用时返回资料摘录',tunnel,
 draft:body=>snapshot(body.folder||folder),hasProject:!!folder,onStop:()=>process.exit(0)
}).then(host=>{
 console.log('Eggist 本机管理页 '+host.admin)
 const stop=()=>{host.close();process.exit(0)}
 process.once('SIGINT',stop)
 process.once('SIGTERM',stop)
 process.once('exit',()=>{host.close();stopModel()})
}).catch(err=>{console.error(err.code||'启动失败');process.exitCode=1})
