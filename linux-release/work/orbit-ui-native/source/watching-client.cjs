const {createHash,randomBytes,randomUUID}=require('node:crypto');
const fs=require('node:fs/promises');
const path=require('node:path');
const site='https://orbitmedia.app';
const tokenPattern=/^[a-f0-9]{64}$/;
const maxTime=7*86400000;
const listKinds=new Set(['saved-movie','saved-series']);
const kinds=new Set(['movie','episode',...listKinds]);
const statuses=new Set(['progress','watched','unwatched','saved','removed']);
const matches=(left,right)=>left.kind===right.kind&&(left.episode||0)===(right.episode||0)&&(left.season||0)===(right.season||0)&&
 ((left.imdb&&left.imdb===right.imdb)||(left.tmdb&&left.tmdb===right.tmdb));
function fromDesktopTitle(item,season=item?.season,episode=item?.episode,watchlist=false){
 if(!item)return null;
 const imdb=/^tt[0-9]{7,12}$/.test(item.imdbId??item.id)?item.imdbId??item.id:null;
 const value=Number(item.tmdbId);
 const tmdb=Number.isSafeInteger(value)&&value>0?value:null;
 if(!imdb&&!tmdb)return null;
 const tv=item.type==='tv'||episode>0;
 if(tv&&!watchlist&&(!Number.isInteger(Number(episode))||episode<1))return null;
 return {imdb,tmdb,kind:watchlist?(tv?'saved-series':'saved-movie'):tv?'episode':'movie',
  season:tv&&!watchlist?Number(season||0):0,episode:tv&&!watchlist?Number(episode):0,
  title:String(item.series||item.title||'').slice(0,240)};
}
class SyncPageError extends Error {}
const maxSyncBytes=128*1024;
async function readSyncPage(response){
 if(!response.body)return null;
 const reader=response.body.getReader();
 const tooLarge=()=>{
  void reader.cancel().catch(()=>{});
  throw new SyncPageError('Orbit sync response exceeds 128 KiB.');
 };
 try{
  if(Number(response.headers.get('content-length'))>maxSyncBytes)tooLarge();
  // Count decoded bytes even for compressed or chunked responses.
  const bytes=Buffer.allocUnsafe(maxSyncBytes);
  let size=0;
  for(;;){
   const {done,value}=await reader.read();
   if(done)break;
   if(value.byteLength>maxSyncBytes-size)tooLarge();
   bytes.set(value,size);
   size+=value.byteLength;
  }
  try{
   return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes.subarray(0,size)));
  }catch{
   throw new SyncPageError('The Orbit sync service returned an invalid response.');
  }
 }catch(error){
  if(error instanceof SyncPageError)throw error;
  return null;
 }finally{reader.releaseLock();}
}

const integer=(value,min=0,max=Number.MAX_SAFE_INTEGER)=>Number.isSafeInteger(value)&&value>=min&&value<=max;
function validRecord(row){
 const id=row?.identity;
 if(!kinds.has(id?.kind)||!statuses.has(row.status)||typeof row.key!=='string'||!row.key.trim()||
    !integer(row.revision,1)||!integer(row.updated)||!integer(row.duration,0,maxTime)||
    !integer(row.position,0,row.duration))return false;
 if(id.imdb==null&&id.tmdb==null||id.imdb!=null&&!(typeof id.imdb==='string'&&/^tt[0-9]{7,12}$/.test(id.imdb))||
    id.tmdb!=null&&!integer(id.tmdb,1,10000000000)||id.title!=null&&typeof id.title!=='string')return false;
 if(id.kind==='episode' ? !integer(id.season,0,500)||!integer(id.episode,1,5000) :
    (id.season??0)!==0||(id.episode??0)!==0)return false;
 return listKinds.has(id.kind)===(row.status==='saved'||row.status==='removed')&&
   (row.status!=='progress'||row.position<row.duration);
}

// Validate the entire exchange before applying a reset, removing writes or moving the cursor.
function validatePage(result,state,changes){
 const invalid=()=>{throw new SyncPageError('The Orbit sync service returned an invalid response.');};
 if(typeof result.epoch!=='string'||!result.epoch.trim()||!integer(result.cursor)||
    result.reset!==undefined&&typeof result.reset!=='boolean'||result.more!==undefined&&typeof result.more!=='boolean'||
    !Array.isArray(result.records)||!result.records.every(validRecord)||!Array.isArray(result.acknowledgements))invalid();
 const ack=new Set();
 for(const entry of result.acknowledgements){
  if(typeof entry?.accepted!=='boolean'||!changes.some(row=>row.operation===entry.operation)||ack.has(entry.operation))invalid();
  ack.add(entry.operation);
 }
 const newEpoch=result.reset&&state.epoch!==result.epoch;
 if(!newEpoch&&(result.cursor<state.after||state.epoch&&result.epoch!==state.epoch))invalid();
 if(!newEpoch&&result.cursor===state.after&&!ack.size&&(changes.length||result.more||result.records.length))
  throw new SyncPageError('Orbit synchronization made no progress. Retrying later.');
 return ack;
}
function mergeRecords(previous,records){
 const merged=[...previous];
 for(const item of records){
  if(!item||!kinds.has(item.identity?.kind)||!statuses.has(item.status)||!Number.isSafeInteger(item.revision))continue;
  for(let i=merged.length-1;i>=0;i--)if((merged[i].key===item.key||matches(merged[i].identity,item.identity))&&merged[i].revision<=item.revision)merged.splice(i,1);
  if(!merged.some(old=>old.key===item.key||matches(old.identity,item.identity)))merged.push(item);
 }
 return merged;
}
function openWatching({folder,safeStorage,changed=()=>{},fetchImpl=fetch,focused=()=>true}){
 const secret=path.join(folder,'watching-device.enc');
 const file=path.join(folder,'watching-mirror.json');
 const empty=()=>({epoch:'',after:0,rows:[],queue:[],last:0,enabled:true});
 let state=empty(),token,deviceId,busy,pending,timer,error='',active=false,closed=false,retry=0,next=0;
 let saving=Promise.resolve();
 let sequence=0;
 function requireKeyring(){
  if(!safeStorage.isEncryptionAvailable()||safeStorage.getSelectedStorageBackend?.()==='basic_text')
   throw Error('Unlock your system keyring to link this device.');
 }
 const ready=Promise.all([fs.readFile(secret),fs.readFile(file,'utf8').catch(()=>null)]).then(([cipher,document])=>{
  requireKeyring();
  const stored=JSON.parse(safeStorage.decryptString(cipher));
  if(!tokenPattern.test(stored.token)||typeof stored.device!=='string')throw Error('The saved device registration is invalid.');
  token=stored.token;deviceId=stored.device;
  if(document){
   const value=JSON.parse(document);
   if(value.device===deviceId&&Array.isArray(value.rows)&&Array.isArray(value.queue))state={...empty(),...value};
  }
 }).catch(problem=>{if(problem.code!=='ENOENT')error=problem.message;});
 function persist(){
  const snapshot=JSON.stringify({...state,device:deviceId});
  saving=saving.catch(()=>{}).then(async()=>{
   await fs.writeFile(file+'.tmp',snapshot,{mode:0o600});
   await fs.rename(file+'.tmp',file);
  });
  return saving;
 }
 async function request(endpoint,body,auth=token){
  const response=await fetchImpl(site+'/api/sync/'+endpoint,{
   method:body?'POST':'GET',headers:{Origin:site,...(auth?{Authorization:'Bearer '+auth}:{}),
    ...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined,
   redirect:'error',signal:AbortSignal.timeout(7000),
  });
  // An authorization failure is authoritative even if its body is oversized or malformed.
  if(response.status===401||response.status===403){
   void response.body?.cancel().catch(()=>{});
   const message=response.status===401?'This device is no longer linked.':'Synchronization is forbidden for this device.';
   throw Object.assign(Error(message),{status:response.status});
  }
  const result=await readSyncPage(response);
  if(!response.ok||!result)throw Object.assign(Error(result?.error||'The Orbit sync service is unavailable.'),{status:response.status});
  return result;
 }
 function enabled(){return !!token&&state.enabled&&!closed;}
 function visibleRows(){
  return mergeRecords(state.rows,state.queue.map(row=>({
   ...row,key:'pending:'+row.operation,updated:row.localTime,revision:Number.MAX_SAFE_INTEGER,
  })));
 }
 function records(){return enabled()?visibleRows().filter(row=>!listKinds.has(row.identity.kind)).sort((a,b)=>b.updated-a.updated).slice(0,200):[];}
 const find=identity=>enabled()&&identity?state.rows.filter(row=>matches(row.identity,identity)).sort((a,b)=>b.revision-a.revision)[0]||null:null;
 function watchingEntry(identity){return enabled()&&identity?visibleRows().find(row=>matches(row.identity,identity)):null;}
 function retryLater(){
  clearTimeout(timer);
  if(!enabled()||!state.queue.length&&(!active||!focused()))return;
  timer=setTimeout(()=>void sync(),next ? Math.max(0,next-Date.now()) : 5000);
  timer.unref();
 }
 async function sync(){
  await ready;
  if(!enabled())return;
  if(busy){pending=true;return busy;}
  if(Date.now()<next){retryLater();return;}
  const auth=token;
  busy=(async()=>{
   try{
    for(let page=0;page<20&&enabled()&&auth===token;page++){
     const changes=state.queue.slice(0,20).map(({localTime,...row})=>row);
     const result=await request('exchange',{epoch:state.epoch,after:state.after,changes},auth);
     if(auth!==token||!enabled())return;
     const ack=validatePage(result,state,changes);
     const oldEpoch=state.epoch;
     const rejected=result.acknowledgements.some(value=>!value.accepted);
     const replaced=result.reset&&oldEpoch&&oldEpoch!==result.epoch;
     const advanced=result.cursor!==state.after;
     state={...state,epoch:result.epoch,after:result.cursor,last:Date.now(),
      rows:mergeRecords(result.reset?[]:state.rows,result.records),
      queue:replaced?[]:state.queue.filter(row=>!ack.has(row.operation))};
     const updated=advanced||result.records.length||result.reset||ack.size;
     if(updated)await persist();
     const previousError=error;
     error=replaced?'The hosted history was cleared.':rejected?'A newer device update was kept.':'';
     if(updated||previousError!==error)changed(null);
     if(!result.more&&!state.queue.length)break;
    }
    retry=0;next=0;
   }catch(problem){
    if(auth!==token)return;
    if(problem.status===401||problem.status===403){
     state.enabled=false;
     error=problem.message;
     await persist().catch(()=>{});
     changed(null);
     return;
    }
    const previousError=error;
    error=problem instanceof SyncPageError?problem.message:state.queue.length?'Offline · changes saved on this device.':'Waiting for Orbit synchronization.';
    next=Date.now()+Math.min(120000,5000*2**Math.min(retry++,5));
    if(problem instanceof SyncPageError&&previousError!==error)changed(null);
   }
  })().finally(()=>{
   busy=null;
   if(pending&&enabled()&&Date.now()>=next){pending=false;void sync();}
   else retryLater();
  });
  return busy;
 }
 function local(identity,position,duration,status,session=randomUUID(),base=find(identity)?.revision||0){
  if(!enabled()||!identity||!kinds.has(identity.kind)||!statuses.has(status)||duration>maxTime||position>duration)return;
  const queued=state.queue.find(row=>matches(row.identity,identity));
  if(queued&&queued.session===session&&queued.position===position&&queued.duration===duration&&queued.status===status)return;
  const row={identity,position,duration,status,session,base,operation:randomUUID(),sequence:++sequence,localTime:Date.now()};
  state.queue=[...state.queue.filter(other=>!matches(other.identity,identity)),row];
  persist().then(()=>{changed(null);void sync();}).catch(()=>{error='Could not save changes for background sync.';});
 }
 const status=()=>({connected:!!token,enabled:enabled(),last:state.last,pending:state.queue.length,error,device:deviceId});
 async function run(action,args={}){
  await ready;
  if(action==='status')return status();
  if(action==='active'){
   const opened=args.value===true;
   if(active!==opened){active=opened;if(active)void sync();else retryLater();}
   return status();
  }
  if(action==='create'||action==='join'){
   if(token)throw Error('Disconnect this device before linking to a different profile.');
   requireKeyring();
   const newToken=randomBytes(32).toString('hex');
   const result=await request('devices',{action,code:args.code,label:'Orbit Linux',
    tokenHash:createHash('sha256').update(newToken).digest('hex')},null);
   if(typeof result.device!=='string')throw Error('The service did not register this device.');
   await fs.writeFile(secret+'.tmp',safeStorage.encryptString(JSON.stringify({token:newToken,device:result.device})),{mode:0o600});
   await fs.rename(secret+'.tmp',secret);
   token=newToken;deviceId=result.device;state=empty();error='';next=0;await persist();void sync();changed(null);
   return status();
  }
  if(!token)throw Error('Link this device to a synchronization profile first.');
  if(action==='devices')return request('devices');
  if(action==='link'||action==='revoke')return request('devices',{action,device:args.device});
  if(action==='delete-history'){
   await request('devices',{action});
   state.queue=[];await persist();next=0;void sync();return status();
  }
  if(action==='enabled'){
   state.enabled=args.value===true;await persist();changed(null);
   next=0;if(state.enabled)void sync();else clearTimeout(timer);
   return status();
  }
  if(action==='disconnect'){
   try{await request('devices',{action});}catch(failure){if(failure.status!==401)throw failure;}
   token=deviceId=undefined;state=empty();clearTimeout(timer);
   await saving.catch(()=>{});await Promise.all([fs.rm(secret,{force:true}),fs.rm(file,{force:true})]);
   changed(null);return status();
  }
  throw Error('Unknown synchronization action.');
 }
 const wake=()=>{void sync();};
 void ready.then(wake);
 return {enabled,records,find,watchingEntry,local,run,wake,close(){closed=true;clearTimeout(timer);},
  watchlist(){return enabled()?visibleRows().filter(row=>listKinds.has(row.identity.kind)):[];}};
}
module.exports={openWatching,fromDesktopTitle};
