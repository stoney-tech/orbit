const {spawn}=require('node:child_process');
const path=require('node:path');

const maxRecord=16384;
const progressStages=new Set(['search','search-complete','search-unavailable','torbox-check']);

// Only known worker messages may reach IPC. Never try to decode a request target.
const outcomes=new Map([
 ['Choose a file.','choose-file'],
 ['Video unavailable. TorBox returned an invalid safety flag.','unavailable'],
 ['TorBox flagged this download or file. It is unavailable.','flagged'],
 ['The provider request failed.','provider'],
]);
const messages=new Set([
 'TorBox rejected the credentials.',
 'Connect TorBox in Settings → Connections before playing.',
 'No external source is configured.',
 'No matching releases were found.',
 'No matching cached TorBox release was found for this title or episode.',
 'TorBox file is not available yet.',
 'Could not reach TorBox.',
 'TorBox returned an invalid item.',
 'TorBox is unavailable.',
 'TorBox could not check cached releases. Check your connection and account.',
 'TorBox could not open the selected file.',
 'TorBox did not return a playable file.',
 'TorBox could not queue or download this release. Check your account and connection.',
 'TorBox could not download this release.',
 'The provider request timed out.',
 'The provider could not be reached.',
 'TorBox could not verify this source. Check your connection and account.',
]);
function providerMessage(text){
 if(outcomes.has(text)||messages.has(text))return text;
 if(typeof text==='string'&&/^Search unavailable: (?:TorBox|Orion|Torznab)(?:, (?:TorBox|Orion|Torznab)){0,2}\.$/.test(text))return text;
 return 'The provider request failed.';
}
function workerFailure(text){
 const message=providerMessage(text);
 // Derive the category from a trusted message, never forward arbitrary worker fields.
 const category=outcomes.get(message);
 return {stage:'error',message,...(category?{category}:{})};
}
const downloadStates=new Set([
 'downloading','queued','checking','completed','cached','paused',
 'uploading','stalled','seeding','processing','downloading_metadata','metadl',
 'checkingresume','allocating','error','failed','dead','missingfiles',
]);

module.exports=function({app,win,torbox,orion,customSource,getPrimaryProvider=()=>'indexer',scriptPath,silenceMs=120000}){
 const script=scriptPath||path.join(app.isPackaged?path.join(process.resourcesPath,'app.asar.unpacked'):__dirname,'norbits','orbit_torrent.py');
 const tasks=new Map(),workers=new Set();
 let closing=false;

 function send(task,values){
  if(closing||tasks.get(task.key)!==task)return;
  const event={id:task.id,season:task.season,episode:task.episode,...values};
  task.status=event;
  if(!win.isDestroyed()&&!win.webContents.isDestroyed?.())win.webContents.send('orbit-torbox-download',event);
 }

 function stopWorker(child){
  if(!child||!workers.has(child)||child.exitCode!==null||child.signalCode!==null)return;
  if(closing){child.kill('SIGKILL');return;}
  if(child.killed)return;
  child.kill('SIGTERM');
  const deadline=setTimeout(()=>{
   if(child.exitCode===null&&child.signalCode===null)child.kill('SIGKILL');
  },1000);
  deadline.unref();
  child.once('close',()=>clearTimeout(deadline));
 }

 app.once('before-quit',()=>{
  closing=true;
  for(const child of workers)stopWorker(child);
 });

 function ensureOpen(){
  if(closing)throw Error('Orbit is closing.');
 }

 function monitor(task,request){
  const child=spawn('/usr/bin/python3',['-u',script],{stdio:['pipe','pipe','ignore']});
  task.child=child;
  workers.add(child);
  let buffer='',done=false,deadline;
  const missing='Lost download progress. Check your TorBox account; the server may still be downloading.';
  const finish=(values,terminate=false)=>{
   if(done)return;
   done=true;
   clearTimeout(deadline);
   if(terminate)stopWorker(child);
   send(task,values);
  };
  const invalid=()=>finish({stage:'error',message:'The TorBox worker returned an invalid download update. Check your TorBox account.'},true);
  const watch=()=>{
   clearTimeout(deadline);
   deadline=setTimeout(()=>finish({stage:'error',message:missing},true),silenceMs);
   deadline.unref();
  };
  child.once('error',()=>finish({stage:'error',message:'Could not start the TorBox download.'}));
  child.once('close',()=>{
   workers.delete(child);
   task.child=null;
   finish({stage:'error',message:missing});
  });
  child.stdin.on('error',()=>{});
  child.stdout.setEncoding('utf8').on('data',chunk=>{
   if(done||closing)return;
   buffer+=chunk;
   let end;
   while((end=buffer.indexOf('\n'))>=0){
    if(end>maxRecord)return invalid();
    const line=buffer.slice(0,end);
    buffer=buffer.slice(end+1);
    let value;
    try{value=JSON.parse(line);}catch{return invalid();}
    if(!value||typeof value!=='object'||Array.isArray(value))return invalid();
    if(Object.hasOwn(value,'error')){
     if(typeof value.error!=='string'||!value.error.trim())return invalid();
     return finish(workerFailure(value.error),true);
    }
    if(value.stage==='torbox-complete')return finish({stage:'complete'},true);
    if(value.stage==='torbox-queued')send(task,{stage:'queued'});
    else if(value.stage==='torbox-download'){
     if(!Number.isFinite(value.percent)||value.percent<0||value.percent>100||typeof value.state!=='string')return invalid();
     send(task,{stage:'downloading',percent:Number.isFinite(value.percent)?value.percent:0,state:downloadStates.has(value.state)?value.state:'unknown'});
    }else if(!progressStages.has(value.stage))return invalid();
    watch();
   }
   if(buffer.length>maxRecord)invalid();
  });
  watch();
  send(task,{stage:'searching'});
  child.stdin.end(JSON.stringify(request)+'\n');
 }

 async function start({id,title,year,season,episode,imdbId}){
  ensureOpen();
  const key=JSON.stringify([id,season,episode]);
  const previous=tasks.get(key);
  if(previous&&!['complete','error'].includes(previous.status?.stage))throw Error('This title is already being downloaded to TorBox.');
  const task={key,id,season,episode,child:null,status:null};
  tasks.set(key,task);
  try{
   const token=await torbox.get();
   ensureOpen();
   if(!token)throw Error('Connect TorBox in Settings → Connections first.');
   const orionCredentials=orion?await orion.get().catch(()=>({unavailable:true})):{};
   ensureOpen();
   const indexer=customSource?await customSource.get():null;
   ensureOpen();
   monitor(task,{mode:'queue',primaryProvider:getPrimaryProvider(),title,year,season,episode,imdbId,orionCredentials,
    indexer,torboxToken:token,cachePath:path.join(app.getPath('userData'),'autostream-cache.sqlite')});
   return true;
  }catch(error){
   stopWorker(task.child);
   if(tasks.get(key)===task){
    if(previous)tasks.set(key,previous);
    else tasks.delete(key);
   }
   throw error;
  }
 }
 return {start,list:()=>Array.from(tasks.values(),task=>task.status).filter(Boolean)};
};
module.exports.providerMessage=providerMessage;
