const fs=require('node:fs/promises');
const path=require('node:path');
const {spawn}=require('node:child_process');
module.exports=function({folder,safeStorage}){
 const file=path.join(folder,'torbox-token.enc');let token='';
 const secretScript=path.join(process.resourcesPath||__dirname,process.resourcesPath?'app.asar.unpacked/norbits':'norbits','orbit_secret.py');
 function secret(action){return new Promise(resolve=>{if(process.platform!=='linux')return resolve('');const child=spawn('/usr/bin/python3',[secretScript,action,folder],{stdio:['ignore','pipe','ignore']});let output='';child.stdout.on('data',v=>{output+=v.toString();if(output.length>4096)child.kill();});child.on('error',()=>resolve(''));child.on('close',code=>resolve(code===0?output.trim():''));});}
 const available=()=>safeStorage.isEncryptionAvailable()&&safeStorage.getSelectedStorageBackend?.()!=='basic_text';
 const ready=(async()=>{if(available())try{token=safeStorage.decryptString(await fs.readFile(file));}catch{}})();
 return {
  async get(){await ready;if(!token)token=await secret('get');return token;},
  async connect(value){await ready;if(typeof value!=='string'||!/^[A-Za-z0-9._~-]{16,4096}$/.test(value))throw Error('Enter a valid TorBox API key.');if(!available())throw Error('Unlock your desktop keyring before connecting TorBox.');
   const response=await fetch('https://api.torbox.app/v1/api/user/me',{headers:{Authorization:'Bearer '+value},signal:AbortSignal.timeout(10000),redirect:'error'});if(!response.ok)throw Error('TorBox could not verify this API key.');const data=await response.json();if(data.success===false)throw Error('TorBox rejected this API key.');
   await fs.writeFile(file+'.new',safeStorage.encryptString(value),{mode:0o600});await fs.rename(file+'.new',file);token=value;return true;},
  async disconnect(){await ready;token='';await fs.rm(file,{force:true});await secret('delete');return false;}
 };
};
