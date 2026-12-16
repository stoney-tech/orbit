const {spawn}=require('node:child_process');
const path=require('node:path');
const fs=require('node:fs');
const {randomUUID}=require('node:crypto');
const defaultVPN=require('./vpn-guard.cjs');
const {providerMessage}=require('./torbox-downloads.cjs');
const stages=new Set(['search','search-warm','search-complete','search-unavailable','search-incomplete','search-unconfigured',
 'orion-query-window','torbox-check','torbox-unavailable','choose-file','candidate-unavailable','verification-limit',
 'selected','stream-ready','starting-player','first-frame','buffering','video-info','retry','vpn-ready']);
const sources=new Set(['TorBox','TorBox library','Torznab','Orion','Custom source','Indexer']);
module.exports=function({app,mpv,win,scriptPath,stallMs=45000,startupMs=12000,watchInterval=3000,vpnGuard=defaultVPN,torbox,orion,customSource,getPrimaryProvider=()=>'indexer'}){
 let current=null,prepared=null,warming=null,starting=null;
 function discardWarm(){const task=warming;warming=null;if(task){task.cancelled=true;task.stopGuard?.();if(task.child&&!task.child.killed)task.child.kill('SIGTERM');}}
 function discardPrepared(){const previous=prepared;prepared=null;if(previous?.child&&!previous.child.killed)previous.child.kill('SIGTERM');}
 const script=scriptPath||path.join(app.isPackaged?path.join(process.resourcesPath,'app.asar.unpacked'):__dirname,'norbits','orbit_torrent.py');
 function emit(session,data){if(!win.isDestroyed())win.webContents.send('orbit-mpv-event',{...data,id:session.id});}
 function stage(session,data){
  if(current!==session||session.cancelled)return;
  // Status is both renderer-visible and persisted. Never spread worker payloads.
  const event={stage:stages.has(data.stage)?data.stage:'unknown',elapsed:Math.round((Date.now()-session.startedAt)/10)/100};
  if(Number.isFinite(data.elapsed))event.stageSeconds=data.elapsed;
  for(const key of ['count','probeSeconds','downloadKiBps','peers','width','height','percent'])
   if(Number.isFinite(data[key]))event[key]=data[key];
  for(const key of ['cached','ready','buffering'])
   if(typeof data[key]==='boolean')event[key]=data[key];
  if(sources.has(data.source))event.source=data.source;
  if(data.resolution===null||Number.isFinite(data.resolution))event.resolution=data.resolution;
  if(typeof data.resolution==='string'&&/^(?:[0-9]{3,4}[pi]|4K|8K|SD|HD)$/i.test(data.resolution))event.resolution=data.resolution;
  if(['file-name','cache-file-name','listing-name','unknown'].includes(data.resolutionEvidence))event.resolutionEvidence=data.resolutionEvidence;
  if(data.delivery==='unmeasured')event.delivery=data.delivery;
  if(!win.isDestroyed())win.webContents.send('orbit-torrent-status',event);
  if(session.logPath)fs.appendFile(session.logPath,JSON.stringify({run:session.id,...event})+'\n',{mode:0o600},()=>{});
 }
 function cleanup(session){
  clearInterval(session.watchdog);session.watchdog=null;
  const child=session.child;session.child=null;
  if(child&&!child.killed)child.kill('SIGTERM');
 }
 function finish(session,started=false,reason,autoNext){
  if(reason!=='eof')discardPrepared();
  cleanup(session);session.stopGuard?.();if(current===session)current=null;
  if(session.delivered)emit(session,{type:'exit',started,autoNext,reason:session.vpnLost?'vpn':reason});
 }
 app.once('before-quit',()=>{discardWarm();discardPrepared();if(current){current.cancelled=true;cleanup(current);}});
 function openRelease(session){
  return new Promise((resolve,reject)=>{
   const child=spawn('/usr/bin/python3',['-u',script],{stdio:['pipe','pipe','ignore']});
   session.child=child;let buffer='',settled=false,release='';
   const timer=setTimeout(()=>done(Error('The torrent search or peer connection timed out.')),120000);
   function done(error,value){if(settled)return;settled=true;clearTimeout(timer);error?reject(error):resolve(value);}
   child.once('error',()=>done(Error('Could not start the torrent engine.')));
   child.once('exit',()=>{
    if(session.child===child&&session.playerId&&!session.cancelled){session.failed=true;mpv.command(session.playerId,'stop');}
    done(Error('Torrent engine stopped before playback.'));
   });
   child.stdin.on('error',()=>{});
   child.stdin.end(JSON.stringify({...session.request,excluded:[...session.excluded]})+'\n');
   child.stdout.on('data',chunk=>{
    buffer+=chunk.toString();if(buffer.length>16384)return done(Error('Invalid torrent response.'));
    let end;while((end=buffer.indexOf('\n'))>=0){
     const line=buffer.slice(0,end);buffer=buffer.slice(end+1);
     try{
      const value=JSON.parse(line);
      if(value.stage){stage(session,value);continue;}
      if(value.release){release=value.release;session.excluded.add(release);stage(session,{stage:value.failed?'candidate-unavailable':'selected',source:value.source,resolution:value.resolution,probeSeconds:value.probeSeconds,downloadKiBps:value.downloadKiBps,peers:value.peers});continue;}
      if(value.error)return done(Error(providerMessage(value.error)));
      const url=new URL(value.url);
      const local=url.protocol==='http:'&&url.hostname==='127.0.0.1'&&url.pathname==='/video';
      const provider=value.provider==='torbox'&&url.protocol==='https:'&&!url.username&&!url.password;
      if(!release||(!local&&!provider))throw Error();
      stage(session,{stage:'stream-ready'});done(null,url.href);
     }catch{return done(Error('Invalid torrent response.'));}
    }
   });
  });
 }
 async function next(session){
  let lastError;
  const key=JSON.stringify([session.request.imdbId||session.request.title,session.request.season,session.request.episode,session.request.primaryProvider]);
  if(warming&&warming.key!==key)discardWarm();
  if(warming&&warming.key===key){
   const task=warming;stage(session,{stage:'search-warm'});
   await task.promise.catch(()=>false);
   if(warming===task)warming=null;
   if(current!==session||session.cancelled){cleanup(session);session.stopGuard?.();if(current===session)current=null;throw Error(session.vpnLost?vpnGuard.message:'Playback cancelled.');}
  }
  const preparedKey=JSON.stringify([session.request.imdbId,session.request.season,session.request.episode,session.request.primaryProvider]);
  if(prepared&&prepared.key!==preparedKey)discardPrepared();
  if(prepared&&prepared.key===preparedKey){
   const task=prepared;const result=await task.promise.catch(()=>null);
   if(prepared===task)prepared=null;
   if(current===session&&!session.cancelled&&result&&Date.now()-result.time<5*60*1000){session.preparedUrl=result.url;session.excluded.add(result.release);}
  }
  while(current===session&&!session.cancelled&&session.excluded.size<30){
   let url;
   try{if(session.preparedUrl){url=session.preparedUrl;session.preparedUrl=null;}else url=await openRelease(session);}catch(error){
    const hadRelease=session.excluded.size>session.previousCount;
    session.previousCount=session.excluded.size;cleanup(session);lastError=error;
    if(session.cancelled)break;
    if(!hadRelease)break;
    stage(session,{stage:'retry'});
    if(session.delivered)emit(session,{type:'retry',message:'Trying another release…'});
    continue;
   }
   if(session.cancelled){cleanup(session);break;}
   session.previousCount=session.excluded.size;session.failed=false;session.paused=false;
   session.lastProgress=Date.now();session.playerStarted=Date.now();session.firstFrame=false;session.lastPosition=-1;session.playerId=null;
   let initialized=false;
   try{
    stage(session,{stage:'starting-player'});
    const result=await mpv.play({url,title:session.request.title,position:session.position,accent:session.accent,nextEpisode:session.nextEpisode,episodes:session.episodes,season:session.request.season,episode:session.request.episode,sourceInfo:{label:'Auto Stream'},
     onEvent:event=>{
      if(current!==session)return;
      if(event.type==='first-frame')session.firstFrame=true;
      if(event.type==='first-frame'||event.type==='buffering'||event.type==='video-info')stage(session,{stage:event.type,...event});
      if(event.type==='progress'){
       if(event.position>session.lastPosition+.05||event.position<session.lastPosition-1){session.lastProgress=Date.now();session.lastPosition=event.position;}
       session.position=event.position;
       emit(session,event);
      }else if(event.type==='pause'){session.paused=event.paused;if(!event.paused)session.lastProgress=Date.now();}
      else if(event.type==='started')emit(session,event);
     },
     onExit:result=>{
      if(!initialized)return;
      clearInterval(session.watchdog);session.watchdog=null;session.playerId=null;
      const retry=!session.cancelled&&(session.failed||result.reason==='error'||(result.code!==0&&result.reason!=='quit'&&result.reason!=='eof')||(!result.started&&result.reason!=='quit'));
      cleanup(session);
      if(retry){emit(session,{type:'retry',message:'Stream failed. Trying another release…'});setImmediate(()=>next(session).catch(()=>finish(session,false)));}
      else finish(session,result.started,result.reason,result.autoNext);
     }
    });
    initialized=true;session.playerId=result.id;
    if(session.cancelled){mpv.command(result.id,'stop');if(session.vpnLost)throw Error(vpnGuard.message);throw Error('Playback cancelled.');}
    session.watchdog=setInterval(()=>{
     const now=Date.now();
     const timedOut=!session.firstFrame?now-session.playerStarted>startupMs:now-session.lastProgress>stallMs;
     if(!session.paused&&!session.cancelled&&timedOut){
      session.failed=true;mpv.command(session.playerId,'stop');
     }
    },watchInterval);
    session.delivered=true;
    return {id:session.id};
   }catch(error){cleanup(session);lastError=error;if(session.cancelled||error.code==='ORBIT_VIDEO_SURFACE')break;}
  }
  session.stopGuard?.();if(current===session)current=null;
  if(session.cancelled){
   if(session.delivered){emit(session,{type:'exit',started:true,reason:session.vpnLost?'vpn':undefined});return;}
   throw Error(session.vpnLost?vpnGuard.message:'Playback cancelled.');
  }
  if(session.delivered){emit(session,{type:'error',message:lastError?.code==='ORBIT_VIDEO_SURFACE'?lastError.message:'No more playable releases were found.'});emit(session,{type:'exit',started:false});return;}
  throw lastError||Error(session.cancelled?'Playback cancelled.':'No more playable releases were found.');
 }
 async function play({title,year,season,episode,imdbId,position,accent,nextEpisode,episodes}){
  if(current||starting)throw Error('A torrent search or playback is already active.');
  const requestedAt=Date.now(),reservation={cancelled:false};starting=reservation;
  try{
   const [vpn,torboxToken,orionCredentials,indexer]=await Promise.all([vpnGuard.status(),torbox?.get().catch(()=>''),orion?orion.get().catch(()=>({unavailable:true})):Promise.resolve({}),customSource?customSource.get():Promise.resolve(null)]);
   if(reservation.cancelled)throw Error('Playback cancelled.');
   if(!vpn)throw Error(vpnGuard.message);
   const profile=app.getPath?.('userData');
   const session={id:randomUUID(),startedAt:requestedAt,logPath:profile?path.join(profile,'autostream-timings.jsonl'):null,request:{title,year,season,episode,imdbId,primaryProvider:'torbox-orion-indexer-v1',orionCredentials,indexer,torboxToken:torboxToken||'',vpnAddress:vpn.address,cachePath:profile?path.join(profile,'autostream-cache.sqlite'):null},position,accent,nextEpisode,episodes,excluded:new Set(),previousCount:0,cancelled:false,delivered:false};
   current=session;stage(session,{stage:'vpn-ready'});
   session.stopGuard=vpnGuard.watch(vpn,()=>{
    if(current!==session)return;discardWarm();discardPrepared();session.vpnLost=true;session.cancelled=true;
    if(session.delivered)emit(session,{type:'error',message:vpnGuard.message});
    if(session.playerId)mpv.command(session.playerId,'stop');else cleanup(session);
   });
   return await next(session);
  }finally{if(starting===reservation)starting=null;}
 }
 function cancel(){
  const hadWarm=!!warming,hadStart=!!starting;if(starting)starting.cancelled=true;discardWarm();discardPrepared();if(!current)return hadWarm||hadStart;const session=current;session.cancelled=true;
  if(session.playerId)mpv.command(session.playerId,'stop');else{cleanup(session);session.stopGuard?.();current=null;}
  return true;
 }
 function warm({title,year,season,episode,imdbId}){
  if(current)return false;
  const primaryProvider='torbox-orion-indexer-v1';
  const key=JSON.stringify([imdbId||title,season,episode,primaryProvider]);
  if(warming?.key===key)return true;
  discardWarm();
  const task={key,cancelled:false,child:null,stopGuard:null,promise:null};warming=task;
  task.promise=(async()=>{
   const [vpn,token,indexer,orionCredentials]=await Promise.all([vpnGuard.status(),torbox?.get().catch(()=>''),customSource?customSource.get():Promise.resolve(null),orion?orion.get().catch(()=>({unavailable:true})):{}]);
   if(!vpn||!token||task.cancelled||warming!==task)return false;
   task.stopGuard=vpnGuard.watch(vpn,()=>{task.cancelled=true;task.child?.kill('SIGTERM');});
   return await new Promise(resolve=>{
    let done=false,child;const timer=setTimeout(()=>{child?.kill('SIGTERM');finish(false);},45000);
    function finish(value){if(done)return;done=true;clearTimeout(timer);task.stopGuard?.();task.stopGuard=null;task.child=null;resolve(value);}
    try{child=spawn('/usr/bin/python3',['-u',script],{stdio:['pipe','pipe','ignore']});task.child=child;}
    catch{finish(false);return;}
    child.stdout.resume();child.stdin.on('error',()=>{});
    child.once('error',()=>finish(false));child.once('close',code=>finish(code===0&&!task.cancelled));
    child.stdin.end(JSON.stringify({mode:'warm',primaryProvider,orionCredentials,title,year,season,episode,imdbId,indexer,torboxToken:token,vpnAddress:vpn.address,cachePath:path.join(app.getPath('userData'),'autostream-cache.sqlite')})+'\n');
   });
  })().catch(()=>false);
  return true;
 }
 function prepare({season,episode}){
  const session=current;
  if(!session||!session.delivered||session.cancelled||!session.request.episode)return false;
  if(!Number.isInteger(season)||!Number.isInteger(episode)||season<1||season>500||episode<1||episode>5000)throw Error('Invalid next episode.');
  const key=JSON.stringify([session.request.imdbId,season,episode,session.request.primaryProvider]);
  if(prepared?.key===key)return true;
  discardPrepared();
  const task={key,child:null,promise:null};prepared=task;
  task.promise=new Promise(resolve=>{
   const child=spawn('/usr/bin/python3',['-u',script],{stdio:['pipe','pipe','ignore']});task.child=child;
   let buffer='',release='',done=false;
   const timer=setTimeout(()=>{child.kill('SIGTERM');finish(null);},120000);
   function finish(value){if(done)return;done=true;clearTimeout(timer);task.child=null;resolve(value);}
   child.on('error',()=>finish(null));child.on('close',()=>finish(null));child.stdin.on('error',()=>{});
   child.stdin.end(JSON.stringify({...session.request,mode:'prepare',season,episode,excluded:[]})+'\n');
   child.stdout.on('data',chunk=>{
    buffer+=chunk.toString();if(buffer.length>16384){child.kill('SIGTERM');finish(null);return;}
    let index;while((index=buffer.indexOf('\n'))>=0){const line=buffer.slice(0,index);buffer=buffer.slice(index+1);
     try{const value=JSON.parse(line);if(value.release){release=value.release;continue;}if(value.error){finish(null);continue;}
      if(value.url&&release){const url=new URL(value.url);if(value.provider==='torbox'&&url.protocol==='https:'&&!url.username&&!url.password)finish({url:url.href,release,time:Date.now()});}
     }catch{/* Ignore malformed output. */}
    }
   });
  });
  return true;
 }
 function command(id,action){
  if(!current||current.id!==id)return null;
  if(action==='stop')return cancel();
  return current.playerId?mpv.command(current.playerId,action):false;
 }
 return {play,cancel,command,prepare,warm};
};
