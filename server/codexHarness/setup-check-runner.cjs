'use strict';
require('./setup-check.cjs').checkCodex().then(result=>{process.stdout.write(JSON.stringify(result));}).catch(()=>{process.stdout.write(JSON.stringify({installed:false,loggedIn:false,models:false,work:false,error:'检测失败，请重试'}));});
