"use strict";
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const MAX=24*1024*1024;
function format(b){if(b.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))return 'image/png';if(b[0]===255&&b[1]===216&&b[2]===255)return 'image/jpeg';if(/^GIF8[79]a/.test(b.toString('ascii',0,6)))return 'image/gif';if(b.toString('ascii',0,4)==='RIFF'&&b.toString('ascii',8,12)==='WEBP')return 'image/webp';return null;}
class MediaStore{
 constructor(dir=process.env.EGGIST_DATA_DIR||path.join(os.homedir(),'.eggist')){this.dir=path.join(dir,'media');this.file=path.join(this.dir,'index.json');}
 read(){try{return JSON.parse(fs.readFileSync(this.file,'utf8'));}catch(e){if(e.code==='ENOENT')return {};throw e;}}
 write(index){fs.mkdirSync(this.dir,{recursive:true});const t=this.file+'.'+crypto.randomUUID()+'.tmp';fs.writeFileSync(t,JSON.stringify(index));fs.renameSync(t,this.file);}
 put(data,name='图片',owner='local'){
  const b=Buffer.isBuffer(data)?data:Buffer.from(String(data).replace(/^data:[^,]+,/,''),'base64'),mime=format(b);
  if(mime==='image/png'&&b.length>=24&&b.readUInt32BE(16)*b.readUInt32BE(20)>100000000)throw Error('图片尺寸过大');
  if(!mime||b.length>MAX)throw Error('图片格式无效或超过 24 MiB');
  const id=crypto.createHash('sha256').update(b).digest('hex'),index=this.read();
  fs.mkdirSync(this.dir,{recursive:true});if(!fs.existsSync(path.join(this.dir,id)))fs.writeFileSync(path.join(this.dir,id),b,{flag:'wx'});
  const r=index[id]||{id,mime,size:b.length,token:crypto.randomBytes(24).toString('hex'),name:String(name).slice(0,200),owners:[]};
  if(!r.owners.includes(owner))r.owners.push(owner);index[id]=r;this.write(index);
  return {type:'image',resourceId:id,url:'/media/'+id+'?token='+r.token,name:r.name,size:r.size};
 }
 resolve(ref,{owner='local',roots=[],trusted=false}={}){
  try{
   if(ref.resourceId){const r=this.read()[ref.resourceId];if(r?.owners.includes(owner))return {type:'image',resourceId:r.id,url:'/media/'+r.id+'?token='+r.token,name:r.name,size:r.size};}
   if(ref.dataUrl||ref.data)return this.put(ref.dataUrl||ref.data,ref.name,owner);
   if(trusted&&typeof ref.path==='string'&&path.isAbsolute(ref.path)){
    const real=fs.realpathSync(ref.path),home=os.homedir(),safe=[...roots,path.join(home,'.codex','attachments'),path.join(home,'.codex','generated_images'),path.join(home,'.codex','visualizations')];
    if(safe.some(root=>{try{const r=path.relative(fs.realpathSync(root),real);return r===''||(!r.startsWith('..')&&!path.isAbsolute(r));}catch{return false;}})){
     if(fs.statSync(real).size>MAX)throw Error('图片过大');return {...this.put(fs.readFileSync(real),path.basename(real),owner),sourcePath:ref.path};
    }
   }
  }catch{}
  return {...ref,type:'image',missing:!ref.url,name:ref.name||'图片'};
 }
 export(){return Object.values(this.read()).map(r=>({...r,data:fs.readFileSync(path.join(this.dir,r.id)).toString('base64')}));}
 validate(rows){if(!Array.isArray(rows))throw Error('图片资源清单无效');for(const r of rows){const b=Buffer.from(r.data||'','base64');if(!format(b)||r.mime!==format(b)||r.size!==b.length||b.length>MAX||crypto.createHash('sha256').update(b).digest('hex')!==r.id||!Array.isArray(r.owners)||r.owners.some(o=>typeof o!=='string')||typeof r.name!=='string'||!/^[a-f0-9]{48}$/.test(r.token))throw Error('图片资源校验失败');}return rows;}
 import(rows){this.validate(rows);for(const r of rows){this.put(r.data,r.name,r.owners[0]||'local');const all=this.read();all[r.id]={...r};delete all[r.id].data;this.write(all);}}
}
module.exports={MediaStore,format};
