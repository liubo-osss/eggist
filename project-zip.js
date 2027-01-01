'use strict';
// Read known entries in memory only. Source files are never applied to a project by the importer.
const ProjectZip=((fflate)=>{
  const manifest='project.json', content='conversations.eggchat.json';
  const limits=new Map([[manifest,4096],[content,120*1024*1024]]);
  const maxFiles=50000,maxSource=512*1024*1024,maxBytes=640*1024*1024;
  const excludedDir=/^(?:\.git|node_modules|__pycache__|\.venv|\.next|\.turbo|\.cache|dist|build|out|target|coverage|venv|\.pnpm-store|\.pytest_cache|\.idea|\.vscode|\.history|\.eggist|\.codex|\.agents|\.aws|\.ssh|output|tmp|release|\.runtime|\.DS_Store)$/i;
  const privateFile=/^(?:\.env(?:\..*)?|.*\.(?:key|crt|p12|pem|pfx|log|bak|sqlite3?|db|exe|msi|dmg|zip|7z|rar|tar|gz|zst|dll|so|pyd)|credentials(?:\..*)?|auth.json|\.npmrc|id_rsa.*|id_ed25519.*|\.netrc|\.pypirc|\.git-credentials|secrets?(?:\..*)?|.*\.local|.*\.keystore)$/i;
  function allowed(path){
    const parts=path.split('/');
    return path.length<=512&&parts.length<=64&&parts.every(s=>s&&!excludedDir.test(s)&&!privateFile.test(s)&&
      !/[\\:*?"<>|\x00-\x1F]|[. ]$/.test(s)&&!/^(?:con|aux|nul|prn|com[1-9]|lpt[1-9])(?:\.|$)/i.test(s));
  }
  function scan(files){
    const keep=[],skip=[],seen=new Set();
    let bytes=0;
    for(const file of files){
      const parts=file.webkitRelativePath.split('/');
      const path=parts.slice(1).join('/');
      if(!allowed(path)){skip.push(path);continue}
      const key=path.normalize('NFC').toLowerCase();
      ensure(!seen.has(key));seen.add(key);
      bytes+=file.size;
      keep.push({file,path});
    }
    return {keep,skip,bytes};
  }
  const utf8=new TextDecoder('utf-8',{fatal:true});
  const encode=value=>new TextEncoder().encode(JSON.stringify(value));
  function ensure(ok){
    if(!ok)throw Error('项目包格式不支持、已损坏或超过大小限制。');
  }
  function records(name,chats,source){
    ensure(chats.length>0&&chats.length<=10000);
    const meta={app:'EggistProject',version:1,platform:'Codex',name,exportedAt:new Date().toISOString(),count:chats.length};
    if(source)meta.source={files:source.keep.length,bytes:source.bytes};
    const files={[manifest]:encode(meta),[content]:encode({app:'EggistChat',version:1,chats})};
    for(const [key,max] of limits)ensure(files[key].length<=max);
    return files;
  }
  function pack(name,chats){
    return fflate.zipSync(records(name,chats),{level:6});
  }
  async function packWithSource(name,chats,source,onProgress){
    ensure(source.keep.length&&source.keep.length<=maxFiles&&source.bytes<=maxSource);
    const blocks=[];
    let length=0;
    const zip=new fflate.Zip((err,chunk)=>{
      if(err)throw err;
      length+=chunk.byteLength;ensure(length<=maxBytes);
      blocks.push(chunk);
    });
    for(const [path,bytes] of Object.entries(records(name,chats,source))){
      const item=new fflate.ZipDeflate(path,{level:6});
      zip.add(item);item.push(bytes,true);
    }
    let done=0;
    for(const {file,path} of source.keep){
      ensure(allowed(path));
      const item=new fflate.ZipDeflate('source/'+path,{level:6});
      zip.add(item);
      const step=256*1024;
      for(let i=0;i<file.size;i+=step){
        const part=new Uint8Array(await file.slice(i,i+step).arrayBuffer());
        ensure(part.length===Math.min(step,file.size-i));
        item.push(part,false);
        done+=part.length;onProgress(done);
      }
      item.push(new Uint8Array(),true);
    }
    ensure(done===source.bytes);
    zip.end();
    return new Blob(blocks,{type:'application/zip'});
  }
  const table=Uint32Array.from({length:256},(_,n)=>{
    for(let k=0;k<8;k++)n=n&1?(n>>>1)^0xedb88320:n>>>1;
    return n;
  });
  function checksum(data){
    let crc=-1;
    for(const b of data)crc=(crc>>>8)^table[(crc^b)&255];
    return (crc^-1)>>>0;
  }
  function read(bytes){
    ensure(bytes.length>=22&&bytes.length<=maxBytes);
    const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
    const u16=i=>view.getUint16(i,true),u32=i=>view.getUint32(i,true);
    const end=bytes.length-22;
    const count=u16(end+8);
    ensure(u32(end)===0x06054b50&&u32(end+4)===0&&count>=2&&count<=maxFiles+2&&u16(end+10)===count&&u16(end+20)===0);
    const start=u32(end+16);
    ensure(start+u32(end+12)===end);
    let pos=start,local=0;
    const files=new Map();
    const source=new Set();
    let sourceBytes=0;
    for(let i=0;i<count;i++){
      ensure(u32(pos)===0x02014b50&&u32(pos+42)===local&&u32(local)===0x04034b50);
      const method=u16(pos+10),size=u32(pos+20),original=u32(pos+24),length=u16(pos+28);
      const filename=utf8.decode(bytes.subarray(pos+46,pos+46+length));
      const isSource=filename.startsWith('source/');
      if(isSource){
        const key=filename.normalize('NFC').toLowerCase();
        sourceBytes+=original;
        ensure(allowed(filename.slice(7))&&!source.has(key)&&sourceBytes<=maxSource);
        source.add(key);
      }else ensure(limits.has(filename)&&!files.has(filename)&&original>0&&original<=limits.get(filename));
      const descriptor=u16(pos+8)&8;
      ensure((method===0||method===8)&&u16(local+8)===method&&!(u16(pos+8)&1)&&u16(pos+8)===u16(local+6));
      ensure(length===u16(local+26));
      ensure(utf8.decode(bytes.subarray(local+30,local+30+length))===filename);
      const offset=local+30+length+u16(local+28);
      ensure(offset+size<=start);
      const crcAt=descriptor?offset+size+4:local+14;
      if(descriptor)ensure(u32(offset+size)===0x08074b50);
      ensure(u32(crcAt)===u32(pos+16)&&u32(crcAt+4)===size&&u32(crcAt+8)===original);
      const raw=bytes.subarray(offset,offset+size);
      const data=method===0?raw:fflate.inflateSync(raw,{out:new Uint8Array(original+1)});
      ensure(data.length===original&&checksum(data)===u32(pos+16));
      if(!isSource)files.set(filename,JSON.parse(utf8.decode(data)));
      local=offset+size+(descriptor?16:0);
      pos+=46+length+u16(pos+30)+u16(pos+32);
    }
    ensure(local===start&&pos===end);
    const meta=files.get(manifest),payload=files.get(content);
    ensure(meta.app==='EggistProject'&&meta.version===1&&meta.platform==='Codex');
    ensure(typeof meta.name==='string'&&meta.name.trim()&&meta.name.length<=160&&meta.count===payload.chats.length);
    if(source.size||meta.source)ensure(source.size>0&&meta.source?.bytes===sourceBytes&&meta.source.files===source.size);
    return {meta,payload};
  }
  return {pack,packWithSource,read,allowed,scan,maxBytes,maxFiles,maxSource};
})(typeof module==='object'?require('./assets/vendor/fflate-0.8.3.js'):window.fflate);
if(typeof module==='object')module.exports=ProjectZip;
