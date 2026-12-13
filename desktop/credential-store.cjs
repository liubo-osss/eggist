'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {randomUUID}=require('node:crypto');

// The supplied safeStorage belongs to the Electron main process, never the page.
function createCredentialStore({safeStorage,dir}){
 const file=path.join(dir,'api-key.enc');
 function requireEncryption(){if(!safeStorage.isEncryptionAvailable())throw Error('系统加密不可用，无法保存密钥');}
 return {
  exists(){return fs.existsSync(file);},
  read(){requireEncryption();if(!fs.existsSync(file))return null;return safeStorage.decryptString(fs.readFileSync(file));},
  write(key){
   requireEncryption();if(typeof key!=='string'||!key.trim()||/[\r\n]/.test(key))throw Error('密钥格式无效');
   const encrypted=safeStorage.encryptString(key.trim());
   fs.mkdirSync(dir,{recursive:true});
   const temp=path.join(dir,'.api-key-'+randomUUID()+'.tmp');
   try{fs.writeFileSync(temp,encrypted,{flag:'wx',mode:0o600});fs.renameSync(temp,file);}
   finally{try{fs.unlinkSync(temp);}catch(e){if(e.code!=='ENOENT')throw e;}}
  }
 };
}
module.exports={createCredentialStore};
