const {spawn}=require('node:child_process');
const path=require('node:path');

const maxRecord=16384;
const progressStages=new Set(['search','search-complete','search-unavailable','torbox-check']);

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
  const safeText=text=>text.replaceAll(request.torboxToken,'[redacted]').replace(/(?:https?|magnet):[^\s]+/gi,'[redacted link]')
   .replace(/[\r\n\t]/g,' ').slice(0,240);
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
     const message=safeText(value.error);
     const category=message==='Video unavailable. TorBox returned an invalid safety flag.'?'unavailable':
      message==='TorBox flagged this download or file. It is unavailable.'?'flagged':null;
     return finish({stage:'error',message,...(category?{category}:{})},true);
    }
    if(value.stage==='torbox-complete')return finish({stage:'complete'},true);
    if(value.stage==='torbox-queued')send(task,{stage:'queued'});
    else if(value.stage==='torbox-download'){
     if(!Number.isFinite(value.percent)||value.percent<0||value.percent>100||typeof value.state!=='string')return invalid();
     send(task,{stage:'downloading',percent:value.percent,state:safeText(value.state).slice(0,60)});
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
