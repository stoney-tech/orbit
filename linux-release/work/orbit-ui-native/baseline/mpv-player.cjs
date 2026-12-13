const {spawn}=require('node:child_process');
const net=require('node:net');
const fs=require('node:fs/promises');
const path=require('node:path');
const os=require('node:os');
const {randomUUID}=require('node:crypto');
const {createInterface}=require('node:readline');
const vpnGuard=require('./vpn-guard.cjs');

const bindings=[
 'f script-message orbit-player fullscreen',
 'MBTN_LEFT_DBL script-message orbit-player fullscreen',
 'MOUSE_MOVE script-message orbit-player activity',
 'MBTN_LEFT script-message orbit-player activity',
 'ESC script-message orbit-player exit-fullscreen',
 'SPACE cycle pause','LEFT seek -15','RIGHT seek 30','m cycle mute',
 'UP add volume 5','DOWN add volume -5',
 'c script-message orbit-player audio','e script-message orbit-player episodes','n script-message orbit-player next',
].join('\n');
const observed=[
 ['time-pos','position'],['duration','duration'],['pause','paused'],
 ['paused-for-cache','buffering'],['track-list','tracks'],['aid','audioTrack'],['sid','subtitleTrack'],
 ['volume','volume'],['mute','muted'],['speed','speed'],['hwdec-current','decoder'],
 ['video-out-params','video'],['audio-device-list','devices'],['audio-device','audioDevice'],
 ['audio-delay','audioDelay'],['sub-delay','subtitleDelay'],['demuxer-cache-time','bufferedUntil'],['vid','videoTrack'],
];

const subtitleBackground=percent=>'#000000'+Math.round(percent*255/100).toString(16).padStart(2,'0');

async function attachSurface(win,directory){
 if(!process.env.DISPLAY)throw Error('Orbit video needs an X11 or XWayland display.');
 const handle=win.getNativeWindowHandle();
 const parent=handle.readUInt32LE(0);
 const script=path.join(directory,'surface.py');
 await fs.copyFile(path.join(__dirname,'mpv-x11-surface.py'),script);
 const helper=spawn('/usr/bin/python3',[script,String(parent)],{stdio:['pipe','pipe','ignore']});
 helper.stdin.on('error',()=>{});
 const reader=createInterface({input:helper.stdout});
 try {
  const wid=await new Promise((resolve,reject)=>{
   const timer=setTimeout(()=>reject(Error('Orbit could not create its embedded video surface.')),3000);
   const failed=()=>settle(reject,Error('Launch Orbit through X11 or XWayland to play embedded video.'));
   function settle(complete,value){
    clearTimeout(timer);
    helper.removeListener('error',failed);
    helper.removeListener('exit',failed);
    complete(value);
   }
   helper.once('error',failed);
   helper.once('exit',failed);
   reader.once('line',line=>/^\d+$/.test(line)&&Number(line)>0?settle(resolve,line):failed());
  });
  return {wid,helper};
 }catch(error){
  helper.kill();
  throw error;
 }finally{reader.close();}
}

module.exports=function createPlayer({app,win,settings,isTvMode,onProgress}){
 let active, opening=false;
 const owner=()=>!win.isDestroyed()&&!win.webContents.isDestroyed();
 const send=(channel,data)=>{if(owner())win.webContents.send(channel,data);};
 const safeProgress=(...args)=>{try{onProgress(...args);}catch(error){console.error('Could not save Orbit playback progress:',error.message);}};
 const mode=()=>win.isFullScreen()?'fullscreen':win.isMaximized()?'maximized':'windowed';
 function publish(session){
  if(active!==session||session.updateTimer)return;
  session.updateTimer=setTimeout(()=>{
   session.updateTimer=null;
   if(active===session)send('orbit-native-playback',{...session.state,display:mode()});
  },80);
 }
 function snapshot(){return active?{...active.state,display:mode()}:null;}
 function setMode(value){
  if(!['windowed','maximized','fullscreen'].includes(value))throw Error('Invalid display mode.');
  function apply(){
   if(!owner())return;
   if(value==='fullscreen'){if(!win.isFullScreen())win.setFullScreen(true);}
   else if(value==='maximized'){if(!win.isMaximized())win.maximize();}
   else if(win.isMaximized())win.unmaximize();
  }
  if(win.isFullScreen()&&value!=='fullscreen'){
   win.once('leave-full-screen',apply);
   win.setFullScreen(false);
  }else apply();
  if(active)publish(active);
 }
 for(const event of ['enter-full-screen','leave-full-screen','maximize','unmaximize']){
  win.on(event,()=>{
   if(!active)return;
   publish(active);
  });
 }
 const terminate=()=>{active?.child.kill('SIGTERM');active?.surface.helper.kill();};
 app.once('before-quit',terminate);
 win.once('closed',terminate);
 function surface(id,rect,overlays=[]){
  if(!active||active.id!==id)return false;
  const valid=box=>Array.isArray(box)&&box.length===4&&
   box.every(value=>Number.isFinite(value)&&value>=0&&value<=1)&&box[0]<box[2]&&box[1]<box[3];
  if((rect!==null&&!valid(rect))||!Array.isArray(overlays)||overlays.length>18||!overlays.every(box=>Array.isArray(box)&&(valid(box)||box.length===6&&valid(box.slice(0,4))&&box.slice(4).every(radius=>Number.isFinite(radius)&&radius>=0&&radius<=.12)))){
   throw Error('Invalid playback surface bounds.');
  }
  const serialized=JSON.stringify(rect===null?null:[rect,overlays]);
  const {width,height}=win.getContentBounds();
  const bounds=width+':'+height;
  if(active.lastRect!==serialized||active.lastBounds!==bounds){
   active.lastRect=serialized;
   active.lastBounds=bounds;
   active.surface.helper.stdin.write(serialized+'\n');
  }
  return true;
 }
 async function play(options){
  if(active||opening)throw Error('A video is already playing.');
  const {url,title,position=0,progressId,progressKind,onExit,onEvent,nextEpisode,season,episode,sourceInfo,sources=[]}=options;
  const episodes=Array.isArray(options.episodes)?options.episodes.slice(0,500).filter(entry=>entry&&Number.isInteger(entry.season)&&Number.isInteger(entry.episode)&&entry.season>=0&&entry.season<=500&&entry.episode>=1&&entry.episode<=5000).map(entry=>({season:entry.season,episode:entry.episode,title:String(entry.title||'').slice(0,120),runtime:Number(entry.runtime)||0,
   image:typeof entry.image==='string'&&/^https:\/\//i.test(entry.image)?entry.image.slice(0,1200):null,
   progress:entry.progress&&Number.isFinite(entry.progress.position)&&Number.isFinite(entry.progress.duration)?{position:entry.progress.position,duration:entry.progress.duration,completed:entry.progress.completed===true}:null})):[];
  if(typeof url!=='string'||!url||url.startsWith('-')||/[\r\n]/.test(url))throw Error('Invalid playback source.');
  opening=true;
  let directory,embedded;
  try{
   let network=false,webAddress=false;
   try{
    const address=new URL(url);
    webAddress=['http:','https:'].includes(address.protocol);
    network=webAddress&&!['127.0.0.1','localhost','[::1]'].includes(address.hostname);
   }catch{}
   const vpn=network?await vpnGuard.status():null;
   if(network&&!vpn)throw Error(vpnGuard.message);
   directory=await fs.mkdtemp(path.join(os.tmpdir(),'orbit-mpv-'));
   const socket=path.join(directory,'mpv.sock');
   const input=path.join(directory,'input.conf');
   await fs.writeFile(input,bindings,{mode:0o600});
   try{embedded=await attachSurface(win,directory);}
   catch(error){throw Object.assign(Error('Orbit could not open its video surface. Quit and reopen Orbit to restart its graphics backend.'),{code:'ORBIT_VIDEO_SURFACE',cause:error});}
   const prefs=settings.get();
   const id=randomUUID();
   const wayland=process.env.XDG_SESSION_TYPE==='wayland'||Boolean(process.env.WAYLAND_DISPLAY);
   const args=['--no-config','--no-terminal','--no-border','--no-osc','--no-osd-bar','--osd-level=0',
    '--no-input-default-bindings','--no-input-builtin-bindings','--no-window-dragging',
    '--cursor-autohide=3000','--force-window=yes','--vo='+(wayland?'x11':'gpu'),'--x11-netwm=no',
    '--wid='+embedded.wid,'--input-conf='+input,'--input-ipc-server='+socket,
    '--hwdec='+(prefs.decode==='software'?'no':wayland?'nvdec-copy,vaapi-copy':'auto-safe'),
    '--sub-font-size='+prefs.subtitleSize,'--sub-color='+prefs.subtitleColor,
    '--sub-back-color='+subtitleBackground(prefs.subtitleBackground),'--sub-border-style='+(prefs.subtitleBackground?'opaque-box':'outline-and-shadow'),
    '--scale='+(prefs.scaling==='sharp'?'ewa_lanczossharp':'bilinear'),
    '--panscan='+(prefs.aspect==='fill'?1:0)];
   if(!wayland)args.push('--gpu-context=x11egl');
   if(prefs.audio!=='auto')args.push('--audio-device='+prefs.audio);
   if(Number.isFinite(position)&&position>=5)args.push('--start='+position);
   if(webAddress)args.push('--playlist=-');else args.push('--',url);
   const child=spawn('mpv',args,{stdio:[webAddress?'pipe':'ignore','ignore','ignore']});
   if(webAddress){child.stdin.on('error',()=>{});child.stdin.end(url+'\n');}
   const emit=event=>onEvent?onEvent(event):send('orbit-mpv-event',event);
   const session={id,child,surface:embedded,connection:null,started:false,reason:null,
    progressId,progressKind,sources:vpn?sources:[],state:{id,title:String(title||'Video').slice(0,200),position:0,duration:0,
     paused:false,buffering:true,tracks:[],devices:[],volume:100,speed:1,controlsTimeout:3,tv:!!isTvMode?.(),softwareOutput:wayland,episodes,season,episode,prefs,sourceInfo,sources:(vpn?sources:[]).map(({id,label})=>({id,label})),
     nextEpisode:typeof nextEpisode==='string'&&/^S\d{1,3} E\d{1,4}$/.test(nextEpisode)?nextEpisode:null}};
   active=session;
   opening=false;
   publish(session);
   if(vpn)session.stopGuard=vpnGuard.watch(vpn,()=>{
    session.reason='vpn';
    emit({id,type:'error',message:vpnGuard.message});
    child.kill('SIGTERM');
   });
   let released=false;
   function release(code,signal){
    if(released)return;
    released=true;
    const completed=session.reason==='eof'&&session.started;
    if(session.started&&session.state.duration>0)safeProgress(progressKind,progressId,completed?session.state.duration:session.state.position,session.state.duration);
    clearTimeout(session.updateTimer);
    session.stopGuard?.();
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
     if(event.event==='file-loaded'){
      session.started=true;
      session.reason=null;
      if(session.pendingSource){const {id,label}=session.pendingSource;session.state.sourceInfo={id,label};session.pendingSource=null;}
      session.state.buffering=false;
      emit({id,type:'started'});
     }else if(event.event==='end-file'&&session.reason!=='vpn'){
      if(session.reason!=='next'&&!session.reason?.startsWith('episode:'))session.reason=event.reason;
      if(event.reason==='error')session.state.error='MPV could not play this source.';
     }else if(event.event==='client-message'&&event.args?.[0]==='orbit-player'){
      if(event.args[1]==='activity'&&Date.now()-(session.lastActivity||0)>100){
       session.lastActivity=Date.now();send('orbit-native-playback-activity',id);
      }
      if(['audio','episodes','next','exit-fullscreen'].includes(event.args[1]))send('orbit-native-playback-activity',id+':'+event.args[1]);
      if(event.args[1]==='fullscreen')win.setFullScreen(!win.isFullScreen());

     }else if(event.event==='property-change'){
      const key=observed.find(([name])=>name===event.name)?.[1];
      if(key&&event.data!==undefined)session.state[key]=event.data;
      if(event.name==='video-out-params'&&event.data?.w){
       if(!session.firstFrame){session.firstFrame=true;emit({id,type:'first-frame'});}
       emit({id,type:'video-info',width:event.data.w,height:event.data.h});
      }
      if(event.name==='pause'&&typeof event.data==='boolean'){
       if(event.data&&session.started&&session.state.duration>0)safeProgress(progressKind,progressId,session.state.position,session.state.duration);
       emit({id,type:'pause',paused:event.data});
      }
      if(event.name==='paused-for-cache'&&typeof event.data==='boolean')emit({id,type:'buffering',buffering:event.data});
      const {position,duration}=session.state;
      if(event.name==='time-pos'&&session.started&&Number.isFinite(position)&&duration>0&&position>=0&&position<=duration){
       if(Date.now()-(session.lastProgressSave??0)>1000){
        session.lastProgressSave=Date.now();
        safeProgress(progressKind,progressId,position,duration);
       }
       emit({id,type:'progress',position,duration});
      }
     }
     publish(session);
    });
    observed.forEach(([name],index)=>write(session,['observe_property',index+1,name]));
    return {id};
   }
   if(active===session)child.kill('SIGTERM');
   throw Error('MPV did not start its embedded playback interface.');
  }catch(error){
   if(opening){
    embedded?.helper.kill();
    if(directory)await fs.rm(directory,{recursive:true,force:true}).catch(()=>{});
   }
   throw error;
  }finally{opening=false;}
 }
 function write(session,cmd){if(session.connection&&!session.connection.destroyed)session.connection.write(JSON.stringify({command:cmd})+'\n');}
 function command(id,action,value){
  const session=active;
  if(!session||session.id!==id||!session.connection)return false;
  const number=(min,max)=>typeof value==='number'&&Number.isFinite(value)&&value>=min&&value<=max;
  const save=()=>{const {position,duration}=session.state;if(duration>0)safeProgress(session.progressKind,session.progressId,position,duration);};
  const commands={toggle:['cycle','pause'],back:['seek',-15,'relative+exact'],forward:['seek',30,'relative+exact'],
   mute:['cycle','mute'],volumeUp:['add','volume',5],volumeDown:['add','volume',-5]};
  if(commands[action])write(session,commands[action]);
  else if(action==='stop'){session.reason='quit';save();write(session,['quit']);}
  else if(action==='next'&&session.state.nextEpisode){session.reason='next';save();write(session,['quit']);}
  else if(action==='episode'&&session.state.episodes.some(entry=>entry.season+':'+entry.episode===value)){session.reason='episode:'+value;save();write(session,['quit']);}
  else if(action==='seek'&&number(0,session.state.duration))write(session,['seek',value,'absolute+exact']);
  else if(action==='volume'&&number(0,100))write(session,['set_property','volume',value]);
  else if(action==='audioDelay'&&number(-10,10))write(session,['set_property','audio-delay',value]);
  else if(action==='subtitleDelay'&&number(-10,10))write(session,['set_property','sub-delay',value]);
  else if(action==='source'){
   const source=session.sources.find(candidate=>candidate.id===value);
   if(!source||session.pendingSource||session.state.sourceInfo?.id===source.id)return false;
   save();
   session.pendingSource=source;
   session.state.buffering=true;
   write(session,['loadfile',source.url,'replace',-1,{'start':String(session.state.position||0)}]);
   publish(session);
  }
  else if(action==='preference'&&value&&['subtitleSize','subtitleColor','subtitleBackground','decode','aspect','scaling','autoNext'].includes(value.name)){
   const prefs=settings.set({[value.name]:value.value});
   session.state.prefs=prefs;
   const properties={
    subtitleSize:['sub-font-size',prefs.subtitleSize],subtitleColor:['sub-color',prefs.subtitleColor],
    decode:['hwdec',prefs.decode==='software'?'no':process.env.XDG_SESSION_TYPE==='wayland'?'nvdec-copy,vaapi-copy':'auto-safe'],
    aspect:['panscan',prefs.aspect==='fill'?1:0],scaling:['scale',prefs.scaling==='sharp'?'ewa_lanczossharp':'bilinear']
   };
   if(value.name==='subtitleBackground'){
    write(session,['set_property','sub-back-color',subtitleBackground(prefs.subtitleBackground)]);
    write(session,['set_property','sub-border-style',prefs.subtitleBackground?'opaque-box':'outline-and-shadow']);
   }
   if(properties[value.name])write(session,['set_property',...properties[value.name]]);
   publish(session);
  }
  else if(action==='speed'&&number(.5,2))write(session,['set_property','speed',value]);
  else if(['audio','subtitle','video'].includes(action)&&(value==='no'&&action!=='video'||session.state.tracks.some(t=>t.type===(action==='subtitle'?'sub':action)&&t.id===value)))write(session,['set_property',{audio:'aid',subtitle:'sid',video:'vid'}[action],value]);
  else if(action==='device'&&session.state.devices.some(device=>device.name===value)){
   settings.set({audio:value});write(session,['set_property','audio-device',value]);
  }else if(action==='display')setMode(value);
  else if(action==='fullscreen')win.setFullScreen(!win.isFullScreen());
  else if(action==='exit-fullscreen'){if(win.isFullScreen())win.setFullScreen(false);}
  else throw Error('Unsupported playback command or value.');
  return true;
 }
 return {play,command,surface,snapshot};
};
