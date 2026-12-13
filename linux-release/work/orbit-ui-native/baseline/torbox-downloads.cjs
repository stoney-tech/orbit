const {spawn}=require('node:child_process');
const path=require('node:path');
module.exports=function({app,win,torbox,orion,customSource,getPrimaryProvider=()=>'indexer',scriptPath}){
 const script=scriptPath||path.join(app.isPackaged?path.join(process.resourcesPath,'app.asar.unpacked'):__dirname,'norbits','orbit_torrent.py');
 const tasks=new Map();
 function send(task,values){const event={id:task.id,season:task.season,episode:task.episode,...values};task.status=event;if(!win.isDestroyed())win.webContents.send('orbit-torbox-download',event);}
 app.once('before-quit',()=>{for(const task of tasks.values())task.child?.kill('SIGTERM');});
 async function start({id,title,year,season,episode,imdbId}){
  const key=JSON.stringify([id,season,episode]);
  if(tasks.has(key)&&!['complete','error'].includes(tasks.get(key).status?.stage))throw Error('This title is already being downloaded to TorBox.');
  const token=await torbox.get();if(!token)throw Error('Connect TorBox in Settings → Connections first.');
  const orionCredentials=orion?await orion.get().catch(()=>({unavailable:true})):{};const indexer=customSource?await customSource.get():null;
  const task={id,season,episode,child:null,status:null};tasks.set(key,task);
  const child=spawn('/usr/bin/python3',['-u',script],{stdio:['pipe','pipe','ignore']});task.child=child;let buffer='',done=false;
  send(task,{stage:'searching'});
  child.stdin.on('error',()=>{});
  child.stdin.end(JSON.stringify({mode:'queue',primaryProvider:getPrimaryProvider(),title,year,season,episode,imdbId,orionCredentials,indexer,torboxToken:token,cachePath:path.join(app.getPath('userData'),'autostream-cache.sqlite')})+'\n');
  child.stdout.on('data',chunk=>{
   buffer+=chunk.toString();if(buffer.length>16384){child.kill();return;}
   let at;while((at=buffer.indexOf('\n'))>=0){const line=buffer.slice(0,at);buffer=buffer.slice(at+1);let value;try{value=JSON.parse(line);}catch{continue;}
    if(value.error){done=true;send(task,{stage:'error',message:String(value.error).slice(0,240)});}
    else if(value.stage==='torbox-queued')send(task,{stage:'queued'});
    else if(value.stage==='torbox-download')send(task,{stage:'downloading',percent:value.percent,state:value.state});
    else if(value.stage==='torbox-complete'){done=true;send(task,{stage:'complete'});}
   }
  });
  child.on('error',()=>{if(!done){done=true;send(task,{stage:'error',message:'Could not start the TorBox download.'});}});
  child.on('close',()=>{task.child=null;if(!done)send(task,{stage:'error',message:'Lost download progress. Check your TorBox account; the server may still be downloading.'});});
  return true;
 }
 return {start,list:()=>Array.from(tasks.values(),task=>task.status).filter(Boolean)};
};
