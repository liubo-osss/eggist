'use strict';
const {randomUUID}=require('node:crypto');

// The Codex backend-client dictation contract takes one multipart "file" clip.
// Keep this fixed destination separate from user-configurable chat providers.
const endpoint='https://chatgpt.com/backend-api/transcribe';
const loginError='请先在 Codex 桌面版用 ChatGPT 账号登录，再重试听写。';
const networkError='无法连接 Codex 听写服务，请检查网络后重试。';

function wave(pcm){
  if(!(pcm instanceof Uint8Array)||pcm.byteLength<6400||pcm.byteLength>3840000||pcm.byteLength%2)
    throw Error('录音太短或超过两分钟，请重试。');
  const buffer=Buffer.alloc(44+pcm.byteLength);
  buffer.write('RIFF',0);buffer.writeUInt32LE(buffer.length-8,4);
  buffer.write('WAVEfmt ',8);buffer.writeUInt32LE(16,16);
  buffer.writeUInt16LE(1,20);buffer.writeUInt16LE(1,22);
  buffer.writeUInt32LE(16000,24);buffer.writeUInt32LE(32000,28);
  buffer.writeUInt16LE(2,32);buffer.writeUInt16LE(16,34);
  buffer.write('data',36);buffer.writeUInt32LE(pcm.byteLength,40);
  buffer.set(pcm,44);
  return buffer;
}

async function authorization(client,refresh,signal){
  // Never cache or expose the login to the renderer.
  try{
    const {account}=await client.call('account/read',{refreshToken:false});
    if(account?.type!=='chatgpt')throw Error();
    signal.throwIfAborted();
    const {authMethod,authToken}=await client.dictationAuth(refresh);
    if(!['chatgpt','chatgptAuthTokens'].includes(authMethod)||!authToken)throw Error();
    return 'Bearer '+authToken;
  }catch{
    signal.throwIfAborted();
    throw Error(loginError);
  }
}

async function transcribe(pcm,signal,client,verify,fetcher=globalThis.fetch){
  const audio=wave(pcm);
  const boundary=randomUUID();
  const body=Buffer.concat([
    Buffer.from('--'+boundary+'\r\nContent-Disposition: form-data; name="file"; filename="audio.wav"\r\nContent-Type: audio/wav\r\n\r\n'),
    audio,Buffer.from('\r\n--'+boundary+'--\r\n')
  ]);
  const deadline=AbortSignal.timeout(60000);
  const stop=signal?AbortSignal.any([deadline,signal]):deadline;
  for(const refresh of [false,true]){
    stop.throwIfAborted();
    const auth=await authorization(client,refresh,stop);
    await verify();
    stop.throwIfAborted();
    let response;
    try{
      response=await fetcher(endpoint,{
        method:'POST',body,signal:stop,redirect:'error',credentials:'omit',cache:'no-store',
        headers:{Authorization:auth,Accept:'application/json','Content-Type':'multipart/form-data; boundary='+boundary}
      });
    }catch{
      if(deadline.aborted)throw Error('Codex 听写超时，请重试。');
      throw Error(networkError);
    }
    if(!response.ok){
      await response.body?.cancel().catch(()=>{});
      if(response.status===401&&!refresh)continue;
      throw Error(({401:loginError,403:'Codex 暂时拒绝听写，请检查账号和网络。',413:'录音太大，请缩短后重试。',429:'Codex 听写请求过多，请稍后再试。'})[response.status]||
        'Codex 听写暂不可用（'+response.status+'），请重试。');
    }
    let result;
    try{result=await response.json();}catch{throw Error('Codex 未返回有效听写结果，请重试。');}
    stop.throwIfAborted();
    if(typeof result?.text!=='string'||!result.text.trim())throw Error('没有听清，请靠近麦克风重试。');
    return result.text.trim();
  }
}
async function readClip(req){
  const length=Number(req.headers['content-length']);
  if(!Number.isSafeInteger(length)||length<6400||length>3840000||length%2)
    throw Object.assign(Error('录音太短或超过两分钟，请重试。'),{httpStatus:400});
  const chunks=[];
  for await(const chunk of req)chunks.push(chunk);
  return Buffer.concat(chunks);
}
module.exports={readClip,transcribe};
