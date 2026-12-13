const {spawn}=require('node:child_process');
const path=require('node:path');
module.exports=function({folder,scriptPath}){
 const script=scriptPath||path.join(process.resourcesPath||__dirname,process.resourcesPath?'app.asar.unpacked/norbits':'norbits','orbit_orion_secret.py');
 function call(action,value){return new Promise((resolve,reject)=>{
  const p=spawn('/usr/bin/python3',[script,action,folder],{stdio:['pipe','pipe','ignore']});let data='';
  p.stdout.on('data',chunk=>{data+=chunk;if(data.length>8192)p.kill();});p.on('error',()=>reject(Error('Desktop keyring unavailable.')));
  p.on('close',code=>code===0?resolve(data):reject(Error('Unlock the desktop keyring to use Orion.')));
  p.stdin.on('error',()=>{});p.stdin.end(value===undefined?'':JSON.stringify(value));
 });}
 async function get(){const value=await call('get');if(!value)return {};try{return JSON.parse(value);}catch{return {};}}
 return {get,async status(){const v=await get();return {connected:Boolean(v.token||(v.appKey&&v.userKey)),hasUserKey:Boolean(v.userKey),hasAppKey:Boolean(v.appKey),hasToken:Boolean(v.token)};},
 async connect(input){const previous=await get(),next={...previous};for(const key of ['appKey','userKey','token'])if(input[key]){if(typeof input[key]!=='string'||!/^[A-Za-z0-9._~-]{16,4096}$/.test(input[key]))throw Error('Enter a valid Orion credential.');next[key]=input[key].trim();}if(input.token){delete next.appKey;delete next.userKey;}else if(input.appKey||input.userKey){delete next.token;}
 if(next.token||(next.appKey&&next.userKey)){
  const body=new URLSearchParams({mode:'user',action:'retrieve',...(next.token?{token:next.token}:{keyapp:next.appKey,keyuser:next.userKey})});
  let result;try{const response=await fetch('https://api.orionoid.com',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body,signal:AbortSignal.timeout(12000),redirect:'error'});if(!response.ok)throw Error();result=await response.json();}catch{throw Error('Orion could not verify the credentials.');}
  if(result?.result?.status!=='success')throw Error('Orion rejected the credentials. Check the app and user keys.');
 }
 await call('store',next);return {connected:Boolean(next.token||(next.appKey&&next.userKey)),hasUserKey:Boolean(next.userKey),hasAppKey:Boolean(next.appKey),hasToken:Boolean(next.token)};},
 async disconnect(){await call('delete');return {connected:false,hasUserKey:false,hasAppKey:false,hasToken:false};}};
};
