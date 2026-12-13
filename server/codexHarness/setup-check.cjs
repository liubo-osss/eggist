'use strict';

const {resolveRuntime} = require('./runtime.cjs');
const {AppServerClient} = require('./app-server-client.cjs');

// A separate client keeps onboarding probes away from active turns and caches.
async function checkCodex({resolve=resolveRuntime, Client=AppServerClient}={}) {
  const runtime=resolve({refresh:true});
  if(!runtime.found)return {installed:false,loggedIn:false,models:false,work:false};
  const client=new Client({runtime});
  try {
    const response=await client.call('account/read',{refreshToken:false},12000);
    const account=response?.account;
    if(!account)return {installed:true,loggedIn:false,models:false,work:false};
    let models=false;
    try {
      const catalog=await client.call('model/list',{limit:100,includeHidden:false},12000);
      models=Array.isArray(catalog?.data)&&catalog.data.length>0;
    } catch {}
    return {installed:true,loggedIn:true,models,work:Boolean(account.accountId||account.email)};
  } catch {
    return {installed:true,loggedIn:false,models:false,work:false,error:'检测失败，请确认 Codex 已启动并登录后重试'};
  } finally {client.close();}
}
module.exports={checkCodex};
