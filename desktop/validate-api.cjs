'use strict';
const https=require('node:https');

// The destination is fixed so a configured custom gateway never receives a new key.
function validateApiKey(key,{request=https.request,timeout=10000}={}) {
  if(typeof key!=='string'||!key.trim()||key.length>4096||/[\r\n]/.test(key))return Promise.reject(Error('请填写完整的 API 密钥'));
  return new Promise((resolve,reject)=>{
    let settled=false,bytes=0,chunks=[];
    const done=(error,value)=>{if(settled)return;settled=true;error?reject(error):resolve(value);};
    const req=request('https://api.deepseek.com/v1/models',{method:'GET',headers:{Authorization:'Bearer '+key.trim(),Accept:'application/json'},timeout},res=>{
      res.on('error',()=>done(Error('读取模型列表失败，请重试')));
      res.on('data',chunk=>{bytes+=chunk.length;if(bytes>1024*1024){res.destroy();done(Error('模型列表过大'));}else chunks.push(chunk);});
      res.on('end',()=>{
        if(res.statusCode!==200){const s=res.statusCode;return done(Error(s===401?'密钥未通过验证，请重新复制':s===403?'密钥无访问权限':s===429?'请求过于频繁，请稍后重试':'无法连接 DeepSeek，请稍后重试'));}
        try{
          const payload=JSON.parse(Buffer.concat(chunks).toString('utf8'));
          const models=(Array.isArray(payload.data)?payload.data:[]).filter(m=>typeof m?.id==='string'&&m.id&&(!m.input_modalities||m.input_modalities.includes('text'))&&(!m.output_modalities||m.output_modalities.includes('text'))).map(m=>({id:m.id,name:typeof m.name==='string'?m.name:m.id}));
          if(!models.length)return done(Error('没有找到可用的文本模型'));
          done(null,models);
        }catch{done(Error('模型列表格式无效'));}
      });
    });
    req.on('timeout',()=>req.destroy(Error('timeout')));
    req.on('error',()=>done(Error('连接失败或超时，请检查网络后重试')));
    req.end();
  });
}
module.exports={validateApiKey};
