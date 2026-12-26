const {spawn}=require('node:child_process');
const path=require('node:path');
const fs=require('node:fs');
const {randomUUID}=require('node:crypto');
const {createQualitySession,height}=require('./source-quality.cjs');
module.exports=function({app,mpv,win,scriptPath,stallMs=45000,startupMs=12000,watchInterval=3000,torbox,orion,customSource,resolveOwned,quality,pickFile}){
 let current=null,prepared=null,warming=null,starting=null,closing=false;
 const workers=new Set(),stopping=new WeakSet();
 function startWorker(args,options={}){
  const child=spawn('/usr/bin/python3',args,{stdio:['pipe','pipe','ignore'],...options});
  workers.add(child);
  child.once('close',()=>workers.delete(child));
  return child;
 }
 function stopWorker(child){
  if(!child||!workers.has(child)||child.exitCode!==null||child.signalCode!==null)return;
  // Electron can exit immediately after before-quit. Reap its private worker
  // without depending on a timer when the application's event loop is closing.
  if(closing){child.kill('SIGKILL');return;}
  if(stopping.has(child))return;
  stopping.add(child);
  if(!child.killed)child.kill('SIGTERM');
  const deadline=setTimeout(()=>{
   if(child.exitCode===null&&child.signalCode===null)child.kill('SIGKILL');
  },1000);
  deadline.unref();
  child.once('close',()=>clearTimeout(deadline));
 }
 function discardWarm(){const task=warming;warming=null;if(task){task.cancelled=true;stopWorker(task.child);}}
 function discardPrepared(){const previous=prepared;prepared=null;previous?.controller?.abort();stopWorker(previous?.child);}
 const script=scriptPath||path.join(app.isPackaged?path.join(process.resourcesPath,'app.asar.unpacked'):__dirname,'norbits','orbit_torrent.py');
 function emit(session,data){if(!closing&&!win.isDestroyed())win.webContents.send('orbit-mpv-event',{...data,id:session.id});}
 function stage(session,data){
  if(closing||current!==session||session.cancelled)return;
  const {elapsed:stageSeconds,...details}=data;
  const event={...details,elapsed:Math.round((Date.now()-session.startedAt)/10)/100,...(stageSeconds===undefined?{}:{stageSeconds})};
  if(!win.isDestroyed())win.webContents.send('orbit-torrent-status',event);
  if(session.logPath)fs.appendFile(session.logPath,JSON.stringify({run:session.id,...event})+'\n',{mode:0o600},()=>{});
 }
 function cleanup(session){
  clearInterval(session.watchdog);session.watchdog=null;
  session.ownedLookup?.abort();
  const child=session.child;session.child=null;
  stopWorker(child);
 }
 function finish(session,started=false,reason,autoNext){
  if(reason!=='eof')discardPrepared();
  session.qualityController?.abort();
  cleanup(session);if(current===session)current=null;
  if(session.delivered)emit(session,{type:'exit',started,autoNext,reason});
 }
 app.once('before-quit',()=>{
  closing=true;
  if(starting)starting.cancelled=true;
  discardWarm();discardPrepared();
  if(current){current.cancelled=true;current.qualityController?.abort();cleanup(current);}
  for(const child of workers)stopWorker(child);
 });
 function ownedRelease(request,signal){
  const {title,originalTitle,season,episode,torboxToken}=request;
  const year=Number(request.year);
  const lookup={title,...(request.multipleYears?{multipleYears:true}:{}),...(request.imdbId?{imdbId:request.imdbId}:{}),...(originalTitle?{originalTitle}:{}),...(Number.isInteger(year)&&year>=1870&&year<=2100?{year}:{}),
   ...(episode?{season,episode}:{})};
  return resolveOwned(lookup,torboxToken,AbortSignal.any([signal,AbortSignal.timeout(80_000)]));
 }
 async function openOwnedRelease(session){
  if(!resolveOwned||!session.request.torboxToken||session.ownedChecked)return null;
  session.ownedChecked=true;
  const controller=new AbortController();
  session.ownedLookup=controller;
  const source='TorBox library';
  stage(session,{stage:'search',source});
  try{
   const {source:url}=await ownedRelease(session.request,controller.signal);
   if(current!==session||session.cancelled)return null;
   stage(session,{stage:'selected',source});
   stage(session,{stage:'stream-ready'});
   return url;
  }catch(error){
   if(current===session&&!session.cancelled){
    if(error?.reason==='credentials'){
     cleanup(session);
     current=null;
     throw error;
    }
    if(error?.reason==='not-found')stage(session,{stage:'search-complete',source,count:0});
    else stage(session,{stage:'search-unavailable',source});
   }
   return null;
  }finally{session.ownedLookup=null;}
 }
 function openRelease(session){
  return new Promise((resolve,reject)=>{
   const child=startWorker(['-u',script]);
   session.child=child;let buffer='',settled=false,release='';
   const timer=setTimeout(()=>done(Error('The torrent search or peer connection timed out.')),120000);
   function done(error,value){if(settled)return;settled=true;clearTimeout(timer);error?reject(error):resolve(value);}
   child.once('error',()=>done(Error('Could not start the torrent engine.')));
   child.once('exit',()=>{
    if(session.child===child&&session.playerId&&!session.cancelled){session.failed=true;mpv.command(session.playerId,'stop');}
    done(Error('Torrent engine stopped before playback.'));
   });
   child.stdin.on('error',()=>{});
   const request=JSON.stringify({...session.request,interactive:!!pickFile,excluded:[...session.excluded]})+'\n';
   if(pickFile)child.stdin.write(request);else child.stdin.end(request);
   child.stdout.setEncoding('utf8').on('data',chunk=>{
    if(settled||session.child!==child||session.cancelled)return;
    buffer+=chunk;if(buffer.length>16384)return done(Error('Invalid torrent response.'));
    let end;while((end=buffer.indexOf('\n'))>=0){
     const line=buffer.slice(0,end);buffer=buffer.slice(end+1);
     try{
      const value=JSON.parse(line);
      if(value.stage==='choose-file'&&pickFile&&Array.isArray(value.files)){
       pickFile(value.files).then(index=>{
        if(!settled&&session.child===child&&!session.cancelled)child.stdin.end(JSON.stringify(index)+'\n');
       }).catch(()=>done(Error('Choose a file.')));
       continue;
      }
      if(value.stage){stage(session,value);continue;}
      if(value.release){release=value.release;session.excluded.add(release);stage(session,{stage:value.failed?'candidate-unavailable':'selected',source:value.source,resolution:value.resolution,probeSeconds:value.probeSeconds,downloadKiBps:value.downloadKiBps,peers:value.peers});continue;}
      if(value.error)return done(Error(value.error));
      const url=new URL(value.url);
      const local=url.protocol==='http:'&&url.hostname==='127.0.0.1'&&url.pathname==='/video';
      const provider=value.provider==='torbox'&&url.protocol==='https:'&&!url.username&&!url.password;
      if(!release||(!local&&!provider))throw Error();
      session.playbackRelease=release;
      stage(session,{stage:'stream-ready'});done(null,url.href);
     }catch{return done(Error('Invalid torrent response.'));}
    }
   });
  });
 }
 function qualityRequest(session,operation,extra={}){
  const signal=session.qualityController.signal;
  signal.throwIfAborted();
  return new Promise((resolve,reject)=>{
   const code=fs.readFileSync(path.join(__dirname,'source-quality-discovery.py'),'utf8');
   const child=startWorker(['-B','-u','-c',code,script],{signal});
   let buffer='',settled=false;
   const timer=setTimeout(()=>done(Error('Source discovery timed out.')),operation==='associate'?30_000:120_000);
   function done(error,value){
    if(settled)return;
    settled=true;clearTimeout(timer);
    if(error){stopWorker(child);reject(error);}else resolve(value);
   }
   child.on('error',()=>done(Error('Could not start the source resolver.')));
   child.on('close',()=>done(Error('Source discovery ended before producing a result.')));
   child.stdin.on('error',()=>{});
   child.stdin.end(JSON.stringify({...session.request,operation,...extra,excluded:[...session.excluded]})+'\n');
   child.stdout.setEncoding('utf8').on('data',chunk=>{
    if(settled)return;
    buffer+=chunk;
    if(buffer.length>4*1024*1024)return done(Error('Source discovery response is too large.'));
    let end;
    while((end=buffer.indexOf('\n'))>=0){
     const line=buffer.slice(0,end);buffer=buffer.slice(end+1);
     try{
      const reply=JSON.parse(line);
      if(reply.stage)stage(session,reply);
      else if(reply.error)return done(Error(reply.error));
      else return done(null,reply);
     }catch{return done(Error('Invalid discovery response.'));}
    }
   });
  });
 }
 function qualitySelection(session){
  const {title,originalTitle,year,season,episode,torboxToken}=session.request;
  const lookup={title,originalTitle,multipleYears:session.request.multipleYears,imdbId:session.request.imdbId,...(year?{year:Number(year)}:{}),...(episode?{season,episode}:{})};
  const signal=session.qualityController.signal;
  return createQualitySession({lookup,pickFile,maximum:quality.maximum(),signal,match:quality.match,
   owned:async()=>{
    if(!torboxToken)throw Object.assign(Error('Connect TorBox in Settings → Connections before playing.'),{problem:'configuration'});
    const task=prepared;
    if(task?.quality){
     const cancel=()=>task.controller.abort();
     signal.addEventListener('abort',cancel,{once:true});
     try{
      const ready=await task.promise;
      signal.throwIfAborted();
      if(ready&&Date.now()-ready.time<5*60*1000)return ready.rows;
     }finally{
      signal.removeEventListener('abort',cancel);
      if(prepared===task)prepared=null;
     }
    }
    return quality.owned(lookup,torboxToken,signal);
   },
   discover:async()=>{
    const result=await qualityRequest(session,'discover');
    if(!Array.isArray(result.candidates))throw Error('Invalid discovery response.');
    return result;
   },
   associate:async hash=>{
    const {torrentId}=await qualityRequest(session,'associate',{hash});
    if(!Number.isSafeInteger(torrentId)||torrentId<1)throw Error('TorBox did not verify this cached release.');
    return torrentId;
   },
   files:id=>quality.files(id,lookup,torboxToken,signal),sign:reference=>quality.sign(reference,torboxToken,signal),
   reopen:async candidate=>{
    const authorize=async()=>{
     signal.throwIfAborted();
     const token=await torbox.get();
     signal.throwIfAborted();
     if(!token||token!==torboxToken)throw Object.assign(Error('Connection changed.'),{reason:'credentials'});
     const maximum=quality.maximum();
     if(!Number.isFinite(maximum)||maximum<0||maximum&&height(candidate.quality)>maximum)
      throw Object.assign(Error('Source exceeds current maximum.'),{reason:'source',problem:'unavailable'});
    };
    await authorize();
    signal.throwIfAborted();
    const url=await quality.sign(candidate.reference,torboxToken,signal,{candidate,lookup,authorize});
    // A disconnect or settings change can race the signed reply itself.
    await authorize();
    return url;
   },
   stage:data=>stage(session,data)});
 }
 function preparedIdentity({imdbId,title,originalTitle,year,primaryProvider},season,episode){
  return JSON.stringify([imdbId,title,originalTitle,year,season,episode,primaryProvider]);
 }
 async function next(session){
  let lastError;
  const preparedKey=preparedIdentity(session.request,session.request.season,session.request.episode);
  if(prepared&&(prepared.key!==preparedKey||prepared.controller&&prepared.token!==session.request.torboxToken))discardPrepared();
  let ownedUrl=null;
  if(prepared?.controller&&!prepared.quality){
   const task=prepared;
   session.ownedLookup=task.controller;
   const ready=await task.promise;
   session.ownedLookup=null;
   if(prepared===task)prepared=null;
   if(ready&&Date.now()-ready.time<5*60*1000){
    session.ownedChecked=true;
    ownedUrl=ready.url;
   }
  }
  if(current!==session||session.cancelled)throw Error('Playback cancelled.');
  if(!ownedUrl&&!session.quality)ownedUrl=await openOwnedRelease(session);
  if(current!==session||session.cancelled)throw Error('Playback cancelled.');
  if(ownedUrl){discardWarm();discardPrepared();}
  const key=JSON.stringify([session.request.imdbId||session.request.title,session.request.season,session.request.episode,session.request.primaryProvider]);
  if(warming&&warming.key!==key)discardWarm();
  if(warming&&warming.key===key){
   const task=warming;stage(session,{stage:'search-warm'});
   await task.promise.catch(()=>false);
   if(warming===task)warming=null;
   if(current!==session||session.cancelled){cleanup(session);if(current===session)current=null;throw Error('Playback cancelled.');}
  }
  if(prepared&&prepared.key!==preparedKey)discardPrepared();
  if(prepared&&prepared.key===preparedKey&&!prepared.quality){
   const task=prepared;const result=await task.promise.catch(()=>null);
   if(prepared===task)prepared=null;
   if(current===session&&!session.cancelled&&result&&Date.now()-result.time<5*60*1000){session.preparedUrl=result.url;session.preparedRelease=result.release;session.excluded.add(result.release);}
  }
  while(current===session&&!session.cancelled&&session.excluded.size<30){
   let url,selected;
   session.playbackRelease=null;
   try{
    if(session.quality){
     selected=await session.quality.next();
     session.excluded.add(selected.id);
     session.playbackRelease=selected.id;
     url=selected.url;
    }
    else if(ownedUrl){url=ownedUrl;ownedUrl=null;}
    else if(session.preparedUrl){url=session.preparedUrl;session.preparedUrl=null;session.playbackRelease=session.preparedRelease;}
    else url=await openRelease(session);
   }catch(error){
    const hadRelease=session.excluded.size>session.previousCount;
    session.previousCount=session.excluded.size;cleanup(session);lastError=error;
    if(session.cancelled)break;
    if(!hadRelease)break;
    stage(session,{stage:'retry'});
    if(session.delivered)emit(session,{type:'retry',message:'Trying another release…'});
    continue;
   }
   if(session.cancelled){cleanup(session);break;}
   session.previousCount=session.excluded.size;session.failed=false;
   session.lastProgress=Date.now();session.playerStarted=Date.now();session.firstFrame=false;session.lastPosition=-1;session.playerId=null;
   // Each open has its own callbacks, even while the episode keeps one session.
   let initialized=false,retired=false;
   try{
    stage(session,{stage:'starting-player'});
    const result=await mpv.play({url,title:session.request.title,position:session.position,startPaused:session.paused===true,accent:session.accent,nextEpisode:session.nextEpisode,episodes:session.episodes,season:session.request.season,episode:session.request.episode,sourceInfo:selected?{id:selected.id,label:selected.label}:{label:'Auto Stream'},
     sources:selected?.sources,resolveSource:selected?async id=>{
      if(retired||session.cancelled||current!==session)return null;
      const choice=await session.quality.choose(id);
      if(retired||session.cancelled||current!==session)return null;
      // mpv deliberately starts a manual loadfile on that release's own timeline.
      if(choice?.url)session.position=0;
      return choice;
     }:undefined,
     watchProgress:session.watchProgress,playbackIdentity:session.playbackIdentity,playbackRelease:session.playbackRelease,
     onEvent:event=>{
      if(retired||session.cancelled||current!==session)return;
      if(event.type==='first-frame')session.firstFrame=true;
      if(event.type==='first-frame'||event.type==='buffering'||event.type==='video-info')stage(session,{stage:event.type,...event});
      if(event.type==='progress'){
       if(session.quality&&!session.firstFrame&&session.position>0&&event.position<session.position)return;
       if(event.position>session.lastPosition+.05||event.position<session.lastPosition-1){session.lastProgress=Date.now();session.lastPosition=event.position;}
       session.position=event.position;
       emit(session,event);
      }else if(event.type==='pause'){session.paused=event.paused;if(!event.paused)session.lastProgress=Date.now();}
      else if(event.type==='started')emit(session,event);
     },
     onExit:result=>{
      if(!initialized||retired||current!==session)return;
      retired=true;
      clearInterval(session.watchdog);session.watchdog=null;session.playerId=null;
      const failed=session.failed||result.reason==='error'||(result.code!==0&&result.reason!=='quit'&&result.reason!=='eof')||(!result.started&&result.reason!=='quit');
      const retry=!session.cancelled&&failed&&(!session.quality||
       !session.firstFrame&&(session.failed||result.reason==='error'));
      cleanup(session);
      if(retry){emit(session,{type:'retry',message:'Stream failed. Trying another release…'});setImmediate(()=>next(session).catch(()=>finish(session,false)));}
      else finish(session,result.started,result.reason,result.autoNext);
     }
    });
    initialized=true;session.playerId=result.id;
    if(session.cancelled){mpv.command(result.id,'stop');throw Error('Playback cancelled.');}
    session.watchdog=setInterval(()=>{
     const now=Date.now();
     const timedOut=!session.firstFrame?now-session.playerStarted>startupMs:now-session.lastProgress>stallMs;
     if(!session.paused&&!session.cancelled&&timedOut&&(!session.quality||!session.firstFrame)){
      session.failed=true;mpv.command(session.playerId,'stop');
     }
    },watchInterval);
    session.delivered=true;
    return {id:session.id};
   }catch(error){retired=true;cleanup(session);lastError=error;if(session.cancelled||error.code==='ORBIT_VIDEO_SURFACE'||session.quality)break;}
  }
  if(current===session)current=null;
  session.qualityController?.abort();
  if(session.cancelled){
   if(session.delivered){emit(session,{type:'exit',started:true});return;}
   throw Error('Playback cancelled.');
  }
  if(session.delivered){emit(session,{type:'error',message:lastError?.code==='ORBIT_VIDEO_SURFACE'?lastError.message:'No more playable releases were found.'});emit(session,{type:'exit',started:false});return;}
  throw lastError||Error(session.cancelled?'Playback cancelled.':'No more playable releases were found.');
 }
 async function play({title,originalTitle,year,season,episode,imdbId,multipleYears=false,position,accent,nextEpisode,episodes,watchProgress,playbackIdentity}){
  if(closing)throw Error('Playback cancelled.');
  if(current||starting)throw Error('A torrent search or playback is already active.');
  const requestedAt=Date.now(),reservation={cancelled:false};starting=reservation;
  try{
   const [torboxToken,orionCredentials,indexer]=await Promise.all([torbox?.get().catch(()=>''),orion?orion.get().catch(()=>({unavailable:true})):Promise.resolve({}),customSource?customSource.get():Promise.resolve(null)]);
   if(reservation.cancelled)throw Error('Playback cancelled.');
   const profile=app.getPath?.('userData');
   const session={id:randomUUID(),startedAt:requestedAt,logPath:profile?path.join(profile,'autostream-timings.jsonl'):null,request:{title,originalTitle,year,season,episode,imdbId,multipleYears,primaryProvider:'torbox-orion-indexer-v1',orionCredentials,indexer,torboxToken:torboxToken||'',cachePath:profile?path.join(profile,'autostream-cache.sqlite'):null},position,accent,nextEpisode,episodes,watchProgress,excluded:new Set(),previousCount:0,cancelled:false,delivered:false};
   session.playbackIdentity=playbackIdentity;
   if(quality){
    session.qualityController=new AbortController();
    session.quality=qualitySelection(session);
   }
   current=session;
   return await next(session);
  }finally{if(starting===reservation)starting=null;}
 }
 function cancel(){
  const hadWarm=!!warming,hadStart=!!starting;if(starting)starting.cancelled=true;discardWarm();discardPrepared();if(!current)return hadWarm||hadStart;const session=current;session.cancelled=true;session.qualityController?.abort();
  if(session.playerId)mpv.command(session.playerId,'stop');else{cleanup(session);current=null;}
  return true;
 }
 function warm({title,year,season,episode,imdbId}){
  if(closing||current||resolveOwned||quality)return false;
  const primaryProvider='torbox-orion-indexer-v1';
  const key=JSON.stringify([imdbId||title,season,episode,primaryProvider]);
  if(warming?.key===key)return true;
  discardWarm();
  const task={key,cancelled:false,child:null,promise:null};warming=task;
  task.promise=(async()=>{
   const [token,indexer,orionCredentials]=await Promise.all([torbox?.get().catch(()=>''),customSource?customSource.get():Promise.resolve(null),orion?orion.get().catch(()=>({unavailable:true})):{}]);
   if(!token||task.cancelled||warming!==task)return false;
   return await new Promise(resolve=>{
    let done=false,child;const timer=setTimeout(()=>{stopWorker(child);finish(false);},45000);
    function finish(value){if(done)return;done=true;clearTimeout(timer);task.child=null;resolve(value);}
    try{child=startWorker(['-u',script]);task.child=child;}
    catch{finish(false);return;}
    child.stdout.resume();child.stdin.on('error',()=>{});
    child.once('error',()=>finish(false));child.once('close',code=>finish(code===0&&!task.cancelled));
    child.stdin.end(JSON.stringify({mode:'warm',primaryProvider,orionCredentials,title,year,season,episode,imdbId,indexer,torboxToken:token,cachePath:path.join(app.getPath('userData'),'autostream-cache.sqlite')})+'\n');
   });
  })().catch(()=>false);
  return true;
 }
 function prepare({season,episode}){
  const session=current;
  if(closing||!session||!session.delivered||session.cancelled||!session.request.episode)return false;
  if(!Number.isInteger(season)||!Number.isInteger(episode)||season<1||season>500||episode<1||episode>5000)throw Error('Invalid next episode.');
  const key=preparedIdentity(session.request,season,episode);
  if(prepared?.key===key)return true;
  discardPrepared();
  if(session.quality){
   const {title,originalTitle,year,torboxToken}=session.request;
   if(!torboxToken)return false;
   const controller=new AbortController();
   const lookup={title,originalTitle,multipleYears:session.request.multipleYears,imdbId:session.request.imdbId,...(year?{year:Number(year)}:{}),season,episode};
   const promise=quality.owned(lookup,torboxToken,controller.signal).then(rows=>({rows,time:Date.now()}),()=>null);
   prepared={key,controller,token:torboxToken,promise,quality:true};
   return true;
  }
  if(resolveOwned&&session.request.torboxToken){
   const controller=new AbortController();
   const task={key,controller,token:session.request.torboxToken,promise:null};prepared=task;
   task.promise=ownedRelease({...session.request,season,episode},controller.signal)
    .then(({source:url})=>({url,time:Date.now()}),()=>controller.signal.aborted?null:{url:null,time:Date.now()});
   return true;
  }
  const task={key,child:null,promise:null};prepared=task;
  task.promise=new Promise(resolve=>{
   const child=startWorker(['-u',script]);task.child=child;
   let buffer='',release='',done=false;
   const timer=setTimeout(()=>{stopWorker(child);finish(null);},120000);
   function finish(value){if(done)return;done=true;clearTimeout(timer);task.child=null;resolve(value);}
   child.on('error',()=>finish(null));child.on('close',()=>finish(null));child.stdin.on('error',()=>{});
   child.stdin.end(JSON.stringify({...session.request,mode:'prepare',season,episode,excluded:[]})+'\n');
   child.stdout.setEncoding('utf8').on('data',chunk=>{
    if(done||prepared!==task||closing)return;
    buffer+=chunk;if(buffer.length>16384){stopWorker(child);finish(null);return;}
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
  if(closing||!current||current.id!==id)return null;
  if(action==='stop')return cancel();
  return current.playerId?mpv.command(current.playerId,action):false;
 }
 return {play,cancel,command,prepare,warm};
};
