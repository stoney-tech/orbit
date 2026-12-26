const {spawn}=require('node:child_process');
const net=require('node:net');
const fs=require('node:fs/promises');
const path=require('node:path');
const os=require('node:os');
const {randomUUID}=require('node:crypto');
const {createInterface}=require('node:readline');
const {subtitleDefaults}=require('./mpv-settings.cjs');
const {releaseContext}=require('./playback-extras.cjs');
const {playbackMarkers}=require('./playback-markers.cjs');
const {chooseAudio,supportsAudio,readPipeWireRoute,audioDetails,trackFormat}=require('./audio-policy.cjs');

const bindings=[
 'f script-message orbit-player fullscreen',
 'F11 script-message orbit-player fullscreen',
 'MBTN_LEFT_DBL script-message orbit-player fullscreen',
 'MOUSE_MOVE script-message orbit-player activity',
 'MBTN_LEFT script-message orbit-player toggle-controls',
 'ESC script-message orbit-player exit-fullscreen',
 'SPACE cycle pause','LEFT seek -10','RIGHT seek 10','m cycle mute',
 'UP add volume 5','DOWN add volume -5',
 'c script-message orbit-player audio','e script-message orbit-player episodes','n script-message orbit-player next',
].join('\n');
const observed=[
 ['time-pos','position'],['duration','duration'],['pause','paused'],
 ['paused-for-cache','buffering'],['track-list','tracks'],['aid','audioTrack'],['sid','subtitleTrack'],
 ['seekable','seekable'],['seeking','seeking'],
 ['volume','volume'],['mute','muted'],['speed','speed'],['hwdec-current','decoder'],['current-vo','videoOutput'],
 ['video-out-params','video'],['audio-device-list','devices'],['audio-device','audioDevice'],
 ['current-ao','audioBackend'],['audio-out-params','audioOutputParams'],
 ['audio-delay','audioDelay'],['sub-delay','subtitleDelay'],['demuxer-cache-time','bufferedUntil'],['vid','videoTrack'],
];
const sourceProperties = [['duration','duration',101],['time-pos','position',102],['seekable','seekable',103],['track-list','tracks',104],['video-out-params','video',105]];

function subtitleProperties(prefs,backgroundBox){
 const opacity = Math.round(prefs.subtitleBackground * 255 / 100).toString(16).padStart(2,'0');
 // MPV accepts #AARRGGBB, whereas the renderer uses CSS color syntax.
 const background = '#' + opacity + '000000';
 const legacyBox = prefs.subtitleBackground > 0 && !backgroundBox;
 return {
  'sub-font-size':prefs.subtitleSize,
  'sub-color':prefs.subtitleColor,
  'sub-back-color':background,
  'sub-border-color':legacyBox ? background : '#000000',
  'sub-border-size':prefs.subtitleOutline,
  'sub-shadow-offset':prefs.subtitleBackground > 0 && backgroundBox ? 3 : 0,
  'sub-border-style':prefs.subtitleBackground === 0 ? 'outline-and-shadow' : legacyBox ? 'opaque-box' : 'background-box',
  'sub-pos':prefs.subtitlePosition,
 };
}

async function attachSurface(win,directory,signal){
 if(!process.env.DISPLAY)throw Error('Orbit video needs an X11 or XWayland display.');
 const handle=win.getNativeWindowHandle();
 const parent=handle.readUInt32LE(0);
 const script=path.join(directory,'surface.py');
 await fs.copyFile(path.join(__dirname,'mpv-x11-surface.py'),script);
 signal.throwIfAborted();
 const helper=spawn('/usr/bin/python3',[script,String(parent)],{stdio:['pipe','pipe','ignore']});
 helper.stdin.on('error',()=>{});
 const reader=createInterface({input:helper.stdout});
 try {
  const wid=await new Promise((resolve,reject)=>{
   let settled=false;
   const timer=setTimeout(()=>settle(reject,Error('Orbit could not create its embedded video surface.')),3000);
   const failed=()=>settle(reject,Error('Launch Orbit through X11 or XWayland to play embedded video.'));
   const aborted=()=>settle(reject,signal.reason);
   function settle(complete,value){
    if(settled)return;
    settled=true;
    clearTimeout(timer);
    helper.removeListener('exit',failed);
    signal.removeEventListener('abort',aborted);
    complete(value);
   }
   helper.once('error',failed);
   helper.once('exit',failed);
   signal.addEventListener('abort',aborted,{once:true});
   reader.once('line',line=>/^\d+$/.test(line)&&Number(line)>0?settle(resolve,line):failed());
  });
  return {wid,helper};
 }catch(error){
  helper.kill();
  throw error;
 }finally{reader.close();}
}

module.exports=function createPlayer({app,win,settings,onProgress,playbackExtras}){
 let active,opening,closing=false;
 let windowedRequest, windowedTimer;
 const owner=()=>!win.isDestroyed()&&!win.webContents.isDestroyed()&&!win.webContents.isCrashed?.();
 const send=(channel,data)=>{if(owner())win.webContents.send(channel,data);};
 const safeProgress=(...args)=>{try{onProgress(...args);}catch(error){console.error('Could not save Orbit playback progress:',error.message);}};
 function checkpoint(session,{immediate=false,completed=false}={}){
  const {position,duration}=session.state;
  if(!session.started||!Number.isFinite(position)||!Number.isFinite(duration)||duration<=0)return;
  safeProgress(session.progressKind,session.progressId,completed?duration:position,duration);
  if(session.watchProgress&&(immediate||Date.now()-(session.lastWatchSave??0)>20000)){
   session.lastWatchSave=Date.now();
   try{session.watchProgress(position,duration,completed);}catch{}
  }
 }
 const mode=()=>win.isFullScreen()?'fullscreen':win.isMaximized()?'maximized':'windowed';
 function publish(session){
  if(active!==session||session.updateTimer)return;
  session.updateTimer=setTimeout(()=>{
   session.updateTimer=null;
   if(active===session)send('orbit-native-playback',snapshot());
  },80);
 }
 function snapshot(){
  if(!active)return null;
  const state=active.state;
  return {...state,tracks:(state.tracks??[]).map(({'external-filename':privatePath,...track})=>track.type==='audio'?
    {...track,audioDescription:trackFormat(track).label}:track),
   subtitles:active.subtitles?.snapshot(),skipMarker:active.markers?.snapshot(state),
   markerDiagnostics:active.markers?.diagnostics(),display:mode()};
 }
 function applyMode(value){
  if(!owner())return;
  if(value==='fullscreen'){if(!win.isFullScreen())win.setFullScreen(true);}
  else if(value==='maximized'){if(!win.isMaximized())win.maximize();}
  else if(win.isMaximized())win.unmaximize();
  if(active)publish(active);
 }
 function settleWindowedMode(){
  const request=windowedRequest;
  if(!request||!owner())return;
  const now=Date.now(), actual=mode();
  if(actual!=='fullscreen')request.restored=true;
  // XWayland can report leaving fullscreen before it restores the old maximized geometry.
  if(request.restored){
   if(actual==='fullscreen'&&request.value!=='fullscreen'){
    request.restored=false;
    request.stableSince=0;
    win.setFullScreen(false);
   }else if(request.value&&actual!==request.value){
    request.stableSince=0;
    applyMode(request.value);
   }else if(!request.stableSince){
    request.stableSince=now;
   }
  }
  if((request.stableSince&&now-request.stableSince>=450)||now>=request.deadline){
   windowedRequest=null;
   if(!request.value&&actual!=='fullscreen')settings.set({lastMode:actual},true);
  }else windowedTimer=setTimeout(settleWindowedMode,150);
 }
 function leaveFullscreen(value){
  const previous=windowedRequest;
  const restored=previous?.restored??false;
  const shouldExit=value!=='fullscreen'&&win.isFullScreen()&&(!previous||restored);
  windowedRequest={value,restored:restored&&!shouldExit,stableSince:0,deadline:Date.now()+3000};
  if(shouldExit)win.setFullScreen(false);
  clearTimeout(windowedTimer);
  windowedTimer=setTimeout(settleWindowedMode,150);
 }
 function setMode(value){
  if(!['windowed','maximized','fullscreen'].includes(value))throw Error('Invalid display mode.');
  if(!owner())return;
  if(windowedRequest||(win.isFullScreen()&&value!=='fullscreen'))leaveFullscreen(value);
  else applyMode(value);
 }
 function selectMode(value){
  setMode(value);
  settings.set({lastMode:value},true);
 }
 function fullscreenRequested(){return windowedRequest?windowedRequest.value==='fullscreen':win.isFullScreen();}
 function toggleFullscreen(){
  if(fullscreenRequested())leaveFullscreen(null);
  else selectMode('fullscreen');
 }
 win.on('resize',()=>{if(windowedRequest)windowedRequest.stableSince=0;});
 for(const event of ['enter-full-screen','leave-full-screen','maximize','unmaximize']){
  win.on(event,()=>{
   if(!active)return;
   publish(active);
  });
 }
 function stop({saveProgress=true}={}){
  opening?.abort(Error('Video opening was cancelled.'));
  clearTimeout(windowedTimer);
  windowedRequest=null;
  if(!active)return;
  active.reason='quit';
  if(saveProgress)checkpoint(active,{immediate:true});
  active.child.kill('SIGTERM');
  active.surface.helper.kill();
 }
 // The advancing playhead already stores progress during ordinary playback.
 // Closing the native window must release the player without a new write.
 const close=()=>{closing=true;stop({saveProgress:false});};
 app.once('before-quit',close);
 win.once('closed',close);
 function surface(id,rect,overlays=[]){
  if(!active||active.id!==id)return false;
  const valid=box=>Array.isArray(box)&&box.length===4&&
   box.every(value=>Number.isFinite(value)&&value>=0&&value<=1)&&box[0]<box[2]&&box[1]<box[3];
  if((rect!==null&&!valid(rect))||!Array.isArray(overlays)||overlays.length>18||!overlays.every(box=>Array.isArray(box)&&(valid(box)||box.length===6&&valid(box.slice(0,4))&&box.slice(4).every(radius=>Number.isFinite(radius)&&radius>=0&&radius<=.12)))){
   throw Error('Invalid playback surface bounds.');
  }
  const serialized=JSON.stringify(rect===null?null:[rect,overlays]);
  if(active.lastRect!==serialized){
   active.lastRect=serialized;
   active.surface.helper.stdin.write(serialized+'\n');
  }
  return true;
 }
 async function play(options){
  if(closing||!owner())throw Error('The video window is unavailable.');
  if(active||opening)throw Error('A video is already playing.');
  const {url,title,position=0,progressId,progressKind,onExit,onEvent,nextEpisode,season,episode,sourceInfo,sources=[]}=options;
  const episodes=Array.isArray(options.episodes)?options.episodes.slice(0,500).filter(entry=>entry&&Number.isInteger(entry.season)&&Number.isInteger(entry.episode)&&entry.season>=0&&entry.season<=500&&entry.episode>=1&&entry.episode<=5000).map(entry=>({season:entry.season,episode:entry.episode,title:String(entry.title||'').slice(0,120),runtime:Number(entry.runtime)||0,
   image:typeof entry.image==='string'&&/^https:\/\//i.test(entry.image)?entry.image.slice(0,1200):null,
   description:typeof entry.description==='string'?entry.description.slice(0,1200):undefined,
   progress:entry.progress&&Number.isFinite(entry.progress.position)&&Number.isFinite(entry.progress.duration)?{position:entry.progress.position,duration:entry.progress.duration,completed:entry.progress.completed===true}:null})):[];
  if(typeof url!=='string'||!url||url.startsWith('-')||/[\r\n]/.test(url))throw Error('Invalid playback source.');
  const attempt=new AbortController();
  opening=attempt;
  let directory,embedded,child;
  try{
   let webAddress=false;
   try{
    const address=new URL(url);
    webAddress=['http:','https:'].includes(address.protocol);
   }catch{}
   directory=await fs.mkdtemp(path.join(os.tmpdir(),'orbit-mpv-'));
   const socket=path.join(directory,'mpv.sock');
   const input=path.join(directory,'input.conf');
   await fs.writeFile(input,bindings,{mode:0o600});
   try{embedded=await attachSurface(win,directory,attempt.signal);}
   catch(error){
    attempt.signal.throwIfAborted();
    throw Object.assign(Error('Orbit could not open its video surface. Quit and reopen Orbit to restart its graphics backend.'),{code:'ORBIT_VIDEO_SURFACE',cause:error});
   }
   attempt.signal.throwIfAborted();
   const prefs=settings.get();
   const id=randomUUID();
   const wayland=process.env.XDG_SESSION_TYPE==='wayland'||Boolean(process.env.WAYLAND_DISPLAY);
   // XVideo can scale the embedded frame through XWayland without a full-size CPU upload.
   const outputs=wayland?'xv,x11':'gpu,x11';
   const args=['--no-config','--no-terminal','--no-border','--no-osc','--no-osd-bar','--osd-level=0',
    '--no-input-default-bindings','--no-input-builtin-bindings','--no-window-dragging',
    '--cursor-autohide=3000','--force-window=yes','--vo='+outputs,'--x11-netwm=no',
    '--wid='+embedded.wid,'--input-conf='+input,'--input-ipc-server='+socket,
    '--hwdec='+(prefs.decode==='software'?'no':wayland?'nvdec-copy,vaapi-copy':'auto-safe'),
    ...Object.entries(subtitleProperties(prefs,false)).map(([name,value])=>'--'+name+'='+value),
    '--scale='+(prefs.scaling==='sharp'?'ewa_lanczossharp':'bilinear'),
    '--panscan='+(prefs.aspect==='fill'?1:0)];
   if(wayland)args.push('--sws-scaler=fast-bilinear','--xv-buffers=4');
   else args.push('--gpu-context=x11egl');
   if(webAddress)args.push('--cache=yes','--cache-secs=180','--demuxer-max-bytes=256MiB','--demuxer-max-back-bytes=24MiB');
   if(prefs.audioLanguage)args.push('--alang='+prefs.audioLanguage);
   if(prefs.audio!=='auto')args.push('--audio-device='+prefs.audio);
   if(options.startPaused===true)args.push('--pause=yes');
   if(Number.isFinite(position)&&position>=5)args.push('--start='+position);
   if(webAddress)args.push('--playlist=-');else args.push('--',url);
   child=spawn('mpv',args,{stdio:[webAddress?'pipe':'ignore','ignore','ignore']});
   if(webAddress){child.stdin.on('error',()=>{});child.stdin.end(url+'\n');}
   const emit=event=>onEvent?onEvent(event):send('orbit-mpv-event',event);
   const session={id,child,surface:embedded,connection:null,started:false,reason:null,
    audioRoute:null,audioRouteRevision:0,bitstream:'',manualAudio:false,
    progressId,progressKind,sources,resolveSource:options.resolveSource,watchProgress:options.watchProgress,state:{id,title:String(title||'Video').slice(0,200),position:0,duration:0,
     paused:options.startPaused===true,buffering:true,seekable:false,tracks:[],devices:[],volume:100,speed:1,
     controlsTimeout:prefs.controlsTimeout,tv:prefs.interfaceMode==='tv',episodes,season,episode,prefs,subtitleDefaults,sourceInfo,sources:sources.map(({id,label})=>({id,label})),
     nextEpisode:typeof nextEpisode==='string'&&/^S\d{1,3} E\d{1,4}$/.test(nextEpisode)?nextEpisode:null}};
   function setPlaybackFile(selectedUrl,reference) {
    session.subtitles?.close();
    session.markers?.close();
    session.chapters=null;
    const subject=releaseContext(id,options.playbackIdentity,selectedUrl,reference,season,episode);
    session.setPlaybackFile=setPlaybackFile;
    session.subtitles=playbackExtras?.session(subject.context,subject.localVideo,()=>session.state.tracks??[],
     request=>write(session,request),()=>publish(session));
    if(playbackExtras)session.markers=playbackMarkers(subject.context,playbackExtras.run,position=>{
     session.watchSeek=true;
     write(session,['seek',position,'absolute+exact']);
    },()=>publish(session));
   }
   setPlaybackFile(url,sourceInfo?.id||options.playbackRelease||progressId);
   active=session;
   opening=null;
   const playbackMode=prefs.interfaceMode==='tv'&&prefs.tvFullscreen ? 'fullscreen' :
    prefs.display==='remember' ? prefs.lastMode : prefs.display;
   // The default follows the current app window, including fullscreen.
   // The remembered video mode can still request a different window state.
   if (playbackMode!=='windowed'||(prefs.display==='remember'&&win.isFullScreen())) setMode(playbackMode);
   publish(session);
   let released=false;
   function release(code,signal){
    if(released)return;
    released=true;
    const completed=session.reason==='eof'&&session.started;
    if(!closing)checkpoint(session,{immediate:true,completed});
    clearTimeout(session.updateTimer);
    clearTimeout(session.audioRoutePoll);
    session.subtitles?.close();
    session.markers?.close();
    session.connection?.destroy();
    session.surface.helper.stdin.end();
    session.surface.helper.kill();
    fs.rm(directory,{recursive:true,force:true}).catch(()=>{});
    if(active===session){active=null;send('orbit-native-playback',null);}
    const result={code,signal,started:session.started,reason:session.reason,autoNext:settings.get().autoNext};
    onExit?.(result);
    emit({id,type:'exit',...result});
   }
   embedded.helper.once('exit',()=>{if(active===session)child.kill('SIGTERM');});
   child.once('error',error=>{
    emit({id,type:'error',message:error.code==='ENOENT'?'Install mpv to play video.':'MPV could not start.'});
    release(1,null);
   });
   child.once('exit',(code,signal)=>{
    const connection=session.connection;
    if(!connection||connection.destroyed||connection.readableEnded){release(code,signal);return;}
    const timer=setTimeout(finish,150);
    function finish(){
     clearTimeout(timer);
     connection.removeListener('close',finish);
     release(code,signal);
    }
    connection.once('close',finish);
   });
   for(let attempt=0;attempt<100&&active===session;attempt++){
    await new Promise(resolve=>setTimeout(resolve,50));
    const conn=net.createConnection(socket);
    try{await new Promise((resolve,reject)=>{conn.once('connect',resolve);conn.once('error',reject);});}
    catch{conn.destroy();continue;}
    if(active!==session){conn.destroy();break;}
    session.connection=conn;
    conn.on('error',()=>{});
    const lines=createInterface({input:conn});
    lines.on('line',line=>{
     let event;try{event=JSON.parse(line);}catch{return;}
     if(!event||typeof event!=='object'||Array.isArray(event))return;
     if(event.event==='file-loaded'){
      session.started=true;
      session.reason=null;
      if(session.pendingSource){
       const {id,label}=session.pendingSource;
       setPlaybackFile(session.pendingSource.url,id);
       session.state.sourceInfo={id,label};
       if(session.progressKind==='source')session.progressId=id;
       session.pendingSource=null;
       for(const [property,,requestId] of sourceProperties){
        write(session,['get_property',property],requestId);
       }
      }
      session.state.buffering=false;
      write(session,['get_property','chapter-list'],106);
      refreshAudio(session,true);
      emit({id,type:'started'});
      if(session.state.tracks?.length)void session.subtitles?.prepared().catch(()=>{});
     }else if(event.event==='end-file'){
      if(session.reason!=='next'&&!session.reason?.startsWith('episode:'))session.reason=event.reason;
      if(event.reason==='error')session.state.error='MPV could not play this source.';
     }else if(event.event==='client-message'&&event.args?.[0]==='orbit-player'){
      if(event.args[1]==='activity'&&Date.now()-(session.lastActivity||0)>100){
       session.lastActivity=Date.now();send('orbit-native-playback-activity',id);
      }
      if(['audio','episodes','next','exit-fullscreen','toggle-controls'].includes(event.args[1]))send('orbit-native-playback-activity',id+':'+event.args[1]);
      if(event.args[1]==='fullscreen')toggleFullscreen();

    }else if(event.request_id===120){
     session.backgroundBox = event.data?.choices?.includes('background-box') === true;
     if(session.backgroundBox&&session.state.prefs.subtitleBackground>0)applySubtitleStyle(session);
    }else if(event.request_id===106&&!session.pendingSource){
      session.chapters=Array.isArray(event.data)?event.data:[];
     }else if(event.request_id>=101&&event.request_id<=105&&event.data!==undefined&&!session.pendingSource){
      const property=sourceProperties.find(entry=>entry[2]===event.request_id);
      if(property)session.state[property[1]]=event.data;
      if(property?.[1]==='tracks')void session.subtitles?.prepared().catch(()=>{});
     }else if(event.event==='property-change'){
      const key=observed.find(([name])=>name===event.name)?.[1];
      if(session.pendingSource&&['duration','position','seekable','bufferedUntil','video','tracks','audioOutputParams'].includes(key))return;
      if(key&&event.data!==undefined)session.state[key]=event.data;
      if(event.name==='audio-out-params'&&event.data===undefined)session.state.audioOutputParams=null;
      if(event.name==='current-ao'){
       if(event.data===undefined)session.state.audioBackend=null;
       else if(event.data!=='pipewire')resetAudioRoute(session);
      }
      if(session.started&&['track-list','aid','speed','current-ao','audio-out-params','audio-device'].includes(event.name)){
       refreshAudio(session);
      }
      if(session.started&&event.name==='track-list')void session.subtitles?.prepared().catch(()=>{});
      if(event.name==='video-out-params'&&event.data?.w){
       if(!session.firstFrame){session.firstFrame=true;emit({id,type:'first-frame'});}
       emit({id,type:'video-info',width:event.data.w,height:event.data.h});
      }
      if(event.name==='pause'&&typeof event.data==='boolean'){
       checkpoint(session,{immediate:true});
       emit({id,type:'pause',paused:event.data});
      }
      if(event.name==='paused-for-cache'&&typeof event.data==='boolean')emit({id,type:'buffering',buffering:event.data});
      const {position,duration}=session.state;
      if(event.name==='time-pos'&&session.started&&Number.isFinite(position)&&duration>0&&position>=0&&position<=duration){
       if(Date.now()-(session.lastProgressSave??0)>1000){
        session.lastProgressSave=Date.now();
        checkpoint(session,{immediate:session.watchSeek});
        session.watchSeek=false;
       }
       emit({id,type:'progress',position,duration});
      }
     }
     if(session.started&&!session.pendingSource)session.markers?.update(session.state,session.chapters);
     publish(session);
    });
    observed.forEach(([name],index)=>write(session,['observe_property',index+1,name]));
    write(session,['get_property','option-info/sub-border-style'],120);
    return {id};
   }
   if(active===session)child.kill('SIGTERM');
   throw Error('MPV did not start its embedded playback interface.');
  }catch(error){
   if(opening===attempt){
    child?.kill('SIGTERM');
    embedded?.helper.kill();
    if(directory)await fs.rm(directory,{recursive:true,force:true}).catch(()=>{});
   }
   throw error;
  }finally{if(opening===attempt)opening=null;}
 }
 function write(session,command,requestId){
  if(session.connection&&!session.connection.destroyed)session.connection.write(JSON.stringify({command,request_id:requestId})+'\n');
 }
 function resetAudioRoute(session){
  session.audioRoute=null;
  session.audioRouteRevision++;
  session.audioRouteAt=0;
  clearTimeout(session.audioRoutePoll);
 }
 function refreshAudio(session,force=false){
  if(active!==session||session.pendingSource||!session.started)return;
  const state=session.state;
  const tracks=(state.tracks??[]).filter(track=>track.type==='audio');
  const route=state.audioBackend==='pipewire'||!state.audioBackend&&session.bitstream?session.audioRoute:null;
  const decision=chooseAudio(tracks,state.prefs,session.manualAudio,state.speed===1,track=>supportsAudio(route,track));
  if(decision.bitstream!==session.bitstream){
   session.bitstream=decision.bitstream;
   write(session,['set_property','options/audio-spdif',decision.bitstream]);
  }
  if(decision.track&&!decision.track.selected&&decision.track.id!==session.autoAudioSelection){
   session.autoAudioSelection=decision.track.id;
   write(session,['set_property','aid',decision.track.id]);
  }
  if(decision.track?.selected)session.autoAudioSelection=null;
  const claimsAtmos=typeof state.sourceInfo?.label==='string'&&/\batmos\b/i.test(state.sourceInfo.label);
  state.audioDetails=audioDetails(state,route,session.bitstream,claimsAtmos);

  if(state.audioBackend!=='pipewire'||!tracks.some(track=>track.selected))return;
  const watch=state.prefs.audioOutput==='passthrough'||state.prefs.audioOutput==='automatic'&&state.prefs.preferAtmos;
  clearTimeout(session.audioRoutePoll);
  if(watch)session.audioRoutePoll=setTimeout(()=>refreshAudio(session,true),3_000);
  if(session.audioRoutePending||!force&&session.audioRouteAt)return;
  const revision=session.audioRouteRevision;
  session.audioRoutePending=true;
  session.audioRouteAt=Date.now();
  void readPipeWireRoute(session.child.pid).then(result=>{
   session.audioRoutePending=false;
   if(active!==session)return;
   if(session.audioRouteRevision===revision)session.audioRoute=result;
   refreshAudio(session);
   publish(session);
  });
 }
 function applySubtitleStyle(session){
  for(const [name,value] of Object.entries(subtitleProperties(session.state.prefs,session.backgroundBox))){
   write(session,['set_property',name,value]);
  }
 }
 function command(id,action,value){
  const session=active;
  if(!session||session.id!==id||!session.connection)return false;
  const number=(min,max)=>typeof value==='number'&&Number.isFinite(value)&&value>=min&&value<=max;
  const save=()=>checkpoint(session,{immediate:true});
  if(session.state.audioDetails?.encoded&&['mute','volume','volumeUp','volumeDown'].includes(action))return false;
  const commands={toggle:['cycle','pause'],back:['seek',-10,'relative+exact'],forward:['seek',10,'relative+exact'],
   mute:['cycle','mute'],volumeUp:['add','volume',5],volumeDown:['add','volume',-5]};
  if (['back','forward','seek'].includes(action) &&
      (!session.state.seekable||!Number.isFinite(session.state.duration)||session.state.duration<=0)) return false;
  if(commands[action]){
   if(action==='back'||action==='forward')session.watchSeek=true;
   write(session,commands[action]);
  }
  else if(action==='stop'){session.reason='quit';save();write(session,['quit']);}
  else if(action==='next'&&session.state.nextEpisode){session.reason='next';save();write(session,['quit']);}
  else if(action==='episode'&&session.state.episodes.some(entry=>entry.season+':'+entry.episode===value)){session.reason='episode:'+value;save();write(session,['quit']);}
  else if(action==='seek'&&number(0,session.state.duration)){
   session.watchSeek=true;
   write(session,['seek',value,'absolute+exact']);
  }
  else if(action==='skipMarker'&&!session.pendingSource)return session.markers?.skip(session.state,value)??false;
  else if(action==='volume'&&number(0,100))write(session,['set_property','volume',value]);
  else if(action==='audioDelay'&&number(-10,10))write(session,['set_property','audio-delay',value]);
  else if(action==='source'){
   const source=session.sources.find(candidate=>candidate.id===value);
   if(!source||session.pendingSource||session.resolvingSource||session.state.sourceInfo?.id===source.id)return false;
   const replace=selected=>{
    if(active!==session||!selected?.url)return false;
    save();
    session.subtitles?.close();
    session.markers?.close();
    session.markers=null;
    if(selected.sources){
     session.sources=selected.sources;
     session.state.sources=selected.sources;
    }
    session.pendingSource=selected;
    resetAudioRoute(session);
    if(session.bitstream)write(session,['set_property','options/audio-spdif','']);
    session.bitstream='';
    session.manualAudio=false;
    session.autoAudioSelection=null;
    Object.assign(session.state,{buffering:true,position:0,duration:0,seekable:false,bufferedUntil:0,tracks:[],
     video:null,audioOutputParams:null,audioDetails:null});
    // A matching episode can have a different cut. Start the selected release at its own timeline origin.
    write(session,['loadfile',selected.url,'replace']);
    publish(session);
    return true;
   };
   if(!session.resolveSource)return replace(source);
   session.resolvingSource=true;
   session.state.sourceStatus='Verifying selected file…';
   publish(session);
   return session.resolveSource(source.id).then(selected=>{
    const success=replace(selected);
    session.state.sourceStatus=success?null:'Couldn’t verify this source.';
    return success;
   }).catch(()=>{session.state.sourceStatus='Couldn’t verify this source.';return false;})
    .finally(()=>{session.resolvingSource=false;publish(session);});
  }
  else if(action==='subtitleStyle'&&value&&typeof value==='object'&&!Array.isArray(value)&&
    Object.keys(value).length===Object.keys(subtitleDefaults).length&&
    Object.keys(value).every(name=>Object.hasOwn(subtitleDefaults,name))){
   session.state.prefs=settings.set(value);
   applySubtitleStyle(session);
   publish(session);
  }
  else if(action==='preference'&&value&&['decode','aspect','scaling','autoNext','autoSkipIntros','episodeMarkers',
   'sourceQualityMaximum','audioOutput','preferAtmos','audioLanguage','preferAudioDescription'].includes(value.name)){
   const prefs=settings.set({[value.name]:value.value});
   session.state.prefs=prefs;
   const properties={
    decode:['hwdec',prefs.decode==='software'?'no':process.env.XDG_SESSION_TYPE==='wayland'?'nvdec-copy,vaapi-copy':'auto-safe'],
    aspect:['panscan',prefs.aspect==='fill'?1:0],scaling:['scale',prefs.scaling==='sharp'?'ewa_lanczossharp':'bilinear'],
   };
   if(properties[value.name])write(session,['set_property',...properties[value.name]]);
   if(['audioOutput','preferAtmos','audioLanguage','preferAudioDescription'].includes(value.name))refreshAudio(session,true);
   publish(session);
  }
  else if(action==='speed'&&number(.5,2))write(session,['set_property','speed',value]);
  else if(['audio','subtitle','video'].includes(action)&&(value==='no'&&action!=='video'||session.state.tracks.some(t=>t.type===(action==='subtitle'?'sub':action)&&t.id===value))){
   if(action==='audio')session.manualAudio=true;
   if(action==='subtitle'&&session.subtitles)session.subtitles.choose(value);
   else write(session,['set_property',{audio:'aid',subtitle:'sid',video:'vid'}[action],value]);
  }
  else if(session.subtitles&&Object.hasOwn(session.subtitles.actions,action)&&!session.pendingSource)
   return session.subtitles.actions[action](value);
  else if(action==='device'&&session.state.devices.some(device=>device.name===value)){
   resetAudioRoute(session);
   if(session.bitstream)write(session,['set_property','options/audio-spdif','']);
   session.bitstream='';
   settings.set({audio:value});write(session,['set_property','audio-device',value]);
  }else if(action==='display')selectMode(value);
  else if(action==='fullscreen')toggleFullscreen();
  else if(action==='exit-fullscreen'){if(fullscreenRequested())leaveFullscreen(null);}
  else throw Error('Unsupported playback command or value.');
  return true;
 }
 return {play,command,surface,snapshot,stop};
};
