const fs=require('node:fs/promises');const path=require('node:path');
module.exports=({folder,safeStorage})=>{
 const file=path.join(folder,'custom-source.enc');
 async function get(){try{if(!safeStorage.isEncryptionAvailable()||safeStorage.getSelectedStorageBackend?.()==='basic_text')return null;return JSON.parse(safeStorage.decryptString(await fs.readFile(file)));}catch{return null;}}
 async function status(){const entry=await get();return {connected:!!entry?.url,url:entry?.url||'',hasKey:!!entry?.api_key};}
 return {get,status,async save(input){const url=new URL(String(input.url||''));if(url.protocol!=='https:'||url.username||url.password||url.search||url.hash)throw Error('Use an HTTPS Torznab endpoint without credentials or query parameters.');const key=String(input.apiKey||'').trim();if(key.length>4096||/[\r\n]/.test(key))throw Error('Invalid API key.');if(!safeStorage.isEncryptionAvailable()||safeStorage.getSelectedStorageBackend?.()==='basic_text')throw Error('Unlock your desktop keyring first.');const old=await get(),value={url:url.href,api_key:key||(old?.url===url.href?old.api_key:'')||''};await fs.writeFile(file+'.tmp',safeStorage.encryptString(JSON.stringify(value)),{mode:0o600});await fs.rename(file+'.tmp',file);return status();},async remove(){await fs.rm(file,{force:true});return status();}};
};
