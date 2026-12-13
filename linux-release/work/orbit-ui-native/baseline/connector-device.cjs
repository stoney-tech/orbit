const crypto=require('node:crypto'),fs=require('node:fs/promises'),path=require('node:path');
module.exports=async({site,folder,safeStorage,fetchImpl=fetch})=>{
 const store=folder&&path.join(folder,'approved-pc.json'),hash=s=>crypto.createHash('sha256').update(s).digest('hex');let id,token,code,registered=false,saved=false,persistError='',reported=false;
 const fresh=()=>{id=crypto.randomUUID();token=crypto.randomBytes(32).toString('hex');code=crypto.randomInt(10000000,100000000).toString();registered=false;saved=false;reported=false;};fresh();
 if(store&&safeStorage)try{const envelope=JSON.parse(await fs.readFile(store,'utf8')),result=await safeStorage.decryptStringAsync(Buffer.from(envelope.protected,'base64')),value=JSON.parse(result.result);if(value.site===site&&/^[a-f0-9-]{36}$/.test(value.id)&&/^[a-f0-9]{64}$/.test(value.token)){id=value.id;token=value.token;code='';registered=true;saved=true;}}catch{}
 const request=async(route,body)=>{const r=await fetchImpl(site+route,{method:body?'POST':'GET',headers:{Origin:site,Authorization:'Bearer '+token,...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(25000)});if(!r.ok)throw Object.assign(Error('Device connection request failed ('+r.status+')'),{status:r.status});return r.json();};
 async function relayRequest(route,method,body,headers,signal){
  const timeout=AbortSignal.timeout(15_000);
  const response=await fetchImpl(site+route,{
   method,headers:{Origin:site,Authorization:'Bearer '+token,...headers},body,redirect:'error',
   signal:signal?AbortSignal.any([signal,timeout]):timeout,
  });
  if(!response.ok){await response.body?.cancel().catch(()=>{});throw Error('The website declined the PC relay request');}
  return response.json();
 }
 const video={
  control:(body,signal)=>relayRequest('/api/connect/video','POST',JSON.stringify(body),{'Content-Type':'application/json'},signal),
  search:(body,signal)=>relayRequest('/api/connect/torbox-search','POST',JSON.stringify(body),{'Content-Type':'application/json'},signal),
  segment:({id,sequence,duration,bytes},signal)=>relayRequest('/api/connect/video/'+id+'/'+sequence+'.ts','PUT',bytes,{
   'Content-Type':'video/mp2t','X-Orbit-Segment-Duration':String(duration),
  },signal),
 };
 async function persist(){if(saved||!store||!safeStorage)return;try{if(!await safeStorage.isAsyncEncryptionAvailable())throw Error('Windows protected storage is unavailable');const encrypted=await safeStorage.encryptStringAsync(JSON.stringify({site,id,token}));await fs.mkdir(folder,{recursive:true});await fs.writeFile(store+'.tmp',JSON.stringify({protected:encrypted.toString('base64')}));await fs.rename(store+'.tmp',store);saved=true;persistError='',reported=false;}catch{persistError='Approval works for this session but could not be saved securely.';}}
 let checking;
 async function readStatus(){
  if(!registered){
   await request('/api/connect/device',{action:'register',id,hash:hash(token),codeHash:hash(code)});
   registered=true;
   console.log('Approve this connector: '+site+'/connect#pair='+code);
  }
  let state;
  try{state=await request('/api/connect/device');}catch(error){
   if(error.status===401){fresh();return {approved:false,expired:true,code:'',approvalURL:'',message:'Approval expired or was revoked. A fresh approval code is being prepared.'};}
   throw error;
  }
  if(state.approved){
   await persist();
   if(!reported){console.log(saved?'PC approval verified and saved securely.':'PC approval verified for this session.');reported=true;}
  }
  return {...state,code:state.approved?'':code,approvalURL:state.approved?'':site+'/connect#pair='+code,saved,error:persistError};
 }
 return {
  status(){
   checking??=readStatus().finally(()=>{checking=undefined;});
   return checking;
  },
  signal:(body,query='')=>request('/api/connect'+query,body),
  video
 };
};

