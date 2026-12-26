if(process.argv.includes('--website-import-worker')){require('./website-import-worker.cjs');}else if(process.argv.includes('--managed-host')){require('./connector-main.cjs');}else{
const {app,BrowserWindow,ipcMain,dialog,Tray,Menu,protocol,nativeImage,safeStorage,screen,shell}=require('electron');const path=require('node:path');const fs=require('node:fs');
protocol.registerSchemesAsPrivileged([{scheme:'orbit-local',privileges:{standard:true,secure:true,supportFetchAPI:true,stream:true,corsEnabled:true}}]);
const knownMedia=new Set();let win,tray,quitting=false,startPCVideoRelay;
function relayLaunchMode(argv){
 return process.platform!=='linux'?'':argv.includes('--start-pc-video-relay')?'confirm':
  argv.includes('--resume-pc-video-relay')?'resume':'';
}
let relayLaunchRequested=relayLaunchMode(process.argv);
const profileArgument=process.argv.find(value=>value.startsWith('--profile-dir='));if(profileArgument){const folder=profileArgument.slice('--profile-dir='.length);if(!path.isAbsolute(folder))throw Error('Profile directory must be absolute');fs.mkdirSync(folder,{recursive:true});app.setPath('userData',folder);}
app.setName('Orbit Personal');
const xwayland=process.platform==='linux'&&process.env.DISPLAY&&
 (process.env.XDG_SESSION_TYPE==='wayland'||process.env.WAYLAND_DISPLAY);
const nvidiaXWayland=xwayland&&fs.existsSync('/proc/driver/nvidia/version');
const needsXWayland=xwayland&&app.commandLine.getSwitchValue('ozone-platform')!=='x11';
if(needsXWayland){
 const args=process.argv.slice(1).filter(argument=>!argument.startsWith('--ozone-platform='));
 // NVIDIA ANGLE/OpenGL keeps WebGL on the GPU while retaining the XWayland MPV surface.
 const graphics=nvidiaXWayland&&!app.commandLine.hasSwitch('disable-gpu')
  ?['--use-gl=angle','--use-angle=gl']:['--disable-gpu'];
 app.relaunch({args:[...args,'--ozone-platform=x11',...graphics]});
 app.exit(0);
}else{
// Chromium's NVIDIA XWayland compositor can lose its context during a
// fullscreen resize. Keep that compositor separate from MPV's video output.
if(nvidiaXWayland)app.commandLine.appendSwitch('disable-gpu-compositing');
if(process.platform==='win32')app.setAppUserModelId('Orbit.Personal');
if(!false&&!app.requestSingleInstanceLock())app.quit();
app.on('second-instance',(_event,argv)=>{
 if(win&&!win.isDestroyed()){win.show();win.focus();}
 const relayLaunch=relayLaunchMode(argv);
 if(relayLaunch){
  if(startPCVideoRelay)void startPCVideoRelay(relayLaunch==='resume');
  else relayLaunchRequested=relayLaunch;
 }
});
try{const saved=JSON.parse(fs.readFileSync(path.join(app.getPath('userData'),'personal-config.json'),'utf8'));if(saved.hardwareAcceleration===false)app.disableHardwareAcceleration();}catch{}
app.whenReady().then(async()=>{
 const reactTesting=false,testing=false;
 if(process.platform==='linux')Menu.setApplicationMenu(null);
 win=new BrowserWindow({show:!testing,width:1360,height:900,minWidth:900,minHeight:650,title:'Orbit · Your media, anywhere you want.',icon:path.join(__dirname,process.platform==='linux'?'icon.png':'orbit.ico'),backgroundColor:'#10121d',autoHideMenuBar:true,webPreferences:{offscreen:testing,preload:path.join(__dirname,'personal-preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true}});
 if(!testing&&process.platform==='win32'&&Number(require('node:os').release().split('.')[2])>=22000){try{win.setBackgroundMaterial('mica');}catch{}}
 win.on('enter-full-screen',()=>{if(!win.isDestroyed())win.webContents.send('orbit-window-fullscreen',true);});
 win.on('leave-full-screen',()=>{if(!win.isDestroyed())win.webContents.send('orbit-window-fullscreen',false);});
 let visualizerDisplay=null, visualizerResize;
 const sameBounds=(a,b)=>['x','y','width','height'].every(key=>Math.abs(a[key]-b[key])<=2);
 function fitVisualizerDisplay(){
  clearTimeout(visualizerResize);
  if (!visualizerDisplay) return;
  visualizerResize=setTimeout(()=>{
   if(!visualizerDisplay||win.isDestroyed()||!win.isFullScreen()||win.isMinimized())return;
   const display=screen.getAllDisplays().find(item=>item.id===visualizerDisplay.displayId)
    ??screen.getDisplayMatching(win.getBounds());
   // An X11 fullscreen notification can precede a configure event that restores the old size.
   if(!sameBounds(win.getContentBounds(),display.bounds)){
    visualizerDisplay.corrected=true;
    win.setBounds(display.bounds,false);
   }
  },240);
 }
 function fullscreenVisualizer(enabled){
  if(process.platform!=='linux')throw Error('Fullscreen visualizer is unavailable on this platform.');
  if(enabled&&!win.isFullScreen()){
   const bounds=win.getBounds();
   visualizerDisplay={bounds,displayId:screen.getDisplayMatching(bounds).id,maximized:win.isMaximized(),corrected:false};
   win.setFullScreen(true);
   fitVisualizerDisplay();
  }else if(!enabled&&win.isFullScreen()){
   win.setFullScreen(false);
  }
 }
 win.on('resize',fitVisualizerDisplay);
 screen.on('display-metrics-changed',fitVisualizerDisplay);
 win.on('closed',()=>{
  clearTimeout(visualizerResize);
  screen.removeListener('display-metrics-changed',fitVisualizerDisplay);
 });
 win.on('leave-full-screen',()=>{
  const display=visualizerDisplay;
  visualizerDisplay=null;
  clearTimeout(visualizerResize);
  if(display?.corrected)setTimeout(()=>{
   if(win.isDestroyed()||win.isFullScreen())return;
   if(display.maximized){if(!win.isMaximized())win.maximize();}
   else if(!sameBounds(win.getBounds(),display.bounds))win.setBounds(display.bounds,false);
  },280);
 });
 const trusted=e=>!win.isDestroyed()&&e.sender===win.webContents;
 const configFile=path.join(app.getPath('userData'),'personal-config.json');let config={background:false,startup:false,launchFullscreen:false,autoScan:true,serverStartup:false,hardwareAcceleration:true,remoteHosting:false,websiteURL:'',primarySearchProvider:'indexer'};try{const saved=JSON.parse(fs.readFileSync(configFile,'utf8'));for(const key of ['background','startup','launchFullscreen','autoScan','serverStartup','hardwareAcceleration','remoteHosting'])if(typeof saved[key]==='boolean')config[key]=saved[key];if(saved.primarySearchProvider==='orion')config.primarySearchProvider='orion';if(typeof saved.websiteURL==='string')config.websiteURL=saved.websiteURL;}catch{}
 let stopRendererPlayback;
 if(process.platform==='win32'){
  // Only native window state is shared here. X11 video and provider actions stay Linux-only.
  ipcMain.handle('orbit-entertainment',async(event,action,args={})=>{
   if(!trusted(event)||event.senderFrame!==win.webContents.mainFrame)throw Error('Untrusted sender');
   if(action==='fullscreen-state')return win.isFullScreen();
   if(action!=='fullscreen'&&action!=='visualizer-fullscreen')throw Error('Action unavailable on this platform.');
   const enabled=action==='fullscreen'&&args?.toggle===true?!win.isFullScreen():args?.enabled;
   if(typeof enabled!=='boolean')throw Error('Invalid fullscreen setting.');
   if(enabled!==win.isFullScreen())win.setFullScreen(enabled);
  });
 }
 if(process.platform==='linux'||process.platform==='win32'){
  if(config.launchFullscreen)win.setFullScreen(true);
  win.webContents.on('before-input-event',(event,input)=>{
   if(input.type!=='keyDown'||input.isAutoRepeat)return;
   if(input.key==='F11'&&!input.control&&!input.alt&&!input.meta){event.preventDefault();win.setFullScreen(!win.isFullScreen());}
   else if(input.key==='Escape'&&input.control&&!input.alt&&!input.meta){event.preventDefault();if(win.isFullScreen())win.setFullScreen(false);}
  });
 }
 tray=new Tray(path.join(__dirname,process.platform==='linux'?'icon.png':'orbit.ico'));tray.setToolTip('Orbit Personal');tray.setContextMenu(Menu.buildFromTemplate([{label:'Open Orbit',click:()=>{win.show();win.focus();}},{label:'Quit Orbit',click:()=>{quitting=true;app.quit();}}]));tray.on('double-click',()=>{win.show();win.focus();});win.on('close',event=>{if(config.background&&!quitting&&!testing){event.preventDefault();win.hide();}});app.on('before-quit',()=>quitting=true);
 ipcMain.handle('personal-configure',(e,values)=>{if(!trusted(e))throw Error('Untrusted sender');for(const [key,value]of Object.entries(values)){if(key==='primarySearchProvider'){if(!['indexer','orion'].includes(value))throw Error('Invalid search provider');config[key]=value;continue;}if(key==='websiteURL'){const url=new URL(value);if(url.protocol!=='https:'||url.origin!==value||url.username||url.password)throw Error('Use an exact HTTPS website origin');config.websiteURL=value;continue;}if(!['background','startup','launchFullscreen','autoScan','serverStartup','hardwareAcceleration','remoteHosting'].includes(key)||typeof value!=='boolean')throw Error('Invalid setting');if(key==='startup'){if(!app.isPackaged)throw Error('Startup registration requires the installed application');app.setLoginItemSettings({openAtLogin:value});}config[key]=value;}
  if(values.autoScan===false)library.pauseScanWatches();
  const serialized=JSON.stringify(config);
  try{
   if(!fs.existsSync(configFile)||fs.readFileSync(configFile,'utf8')!==serialized){
    fs.writeFileSync(configFile+'.tmp',serialized);
    fs.renameSync(configFile+'.tmp',configFile);
   }
  }catch(error){
   console.error('Saving personal settings failed',error);
   throw error;
  }
  return config;
 });
 ipcMain.handle('personal-home',e=>{if(!trusted(e))throw Error('Untrusted sender');return true;});
 ipcMain.handle('personal-settings',e=>{if(!trusted(e))throw Error('Untrusted sender');return config;});

 const library=require('./library-desktop.cjs')({app,ipcMain,dialog,win,knownMedia,autoScanEnabled:()=>config.autoScan});
 let websiteImport=null;ipcMain.handle('website-library-import',async event=>{if(!trusted(event)||event.senderFrame!==win.webContents.mainFrame)throw Error('Untrusted sender');if(websiteImport)throw Error('Website import is already running');websiteImport=(async()=>{const backupFolder=path.join(app.getPath('appData'),'Orbit Migration Backups',new Date().toISOString().replace(/[:.]/g,'-'));fs.mkdirSync(backupFolder,{recursive:true});await require('node:sqlite').backup(library.db,path.join(backupFolder,'before-website-import.sqlite'));const report=await require('./website-import-client.cjs')({app,database:path.join(require('./library-location.cjs').libraryLocation({appData:app.getPath('appData'),userData:app.getPath('userData'),isolated:process.argv.some(v=>v.startsWith('--profile-dir='))}),'library.sqlite'),progress:value=>{if(!win.isDestroyed())win.webContents.send('website-import-progress',value);}});fs.writeFileSync(path.join(backupFolder,'website-import-result.json'),JSON.stringify(report,null,2));library.notifyMusicSync();if(!win.isDestroyed())win.webContents.send('personal-library-change');return report;})();try{return await websiteImport;}finally{websiteImport=null;}});
 const hosting=require('./hosting-manager.cjs')({app,ipcMain,win,config,
  getTorBoxToken:()=>require('./torbox-credentials.cjs')({folder:app.getPath('userData'),safeStorage}).get(),
 });if(config.remoteHosting&&config.websiteURL)hosting.start().catch(()=>{});
 if(process.platform==='linux'){
  let changingVideoRelay=false;
  function hasStoredRelayApproval(){
   if(profileArgument)return false;
   try{
    const saved=fs.lstatSync(path.join(app.getPath('appData'),'Orbit Web Connector','approved-pc.json'));
    return saved.isFile()&&saved.size>0&&saved.size<=16*1024&&saved.uid===process.getuid();
   }catch{return false;}
  }
  const manageVideoRelay=async(enable,resume=false)=>{
   if(changingVideoRelay)return;
   changingVideoRelay=true;
   try{
    if(!enable){await hosting.stopVideo();return;}
    if(!resume||!hasStoredRelayApproval()){
     const confirmation=await dialog.showMessageBox(win,{
      type:'question',title:'Start PC video relay',message:'Let your paired Orbit website play TorBox video through this computer?',
      detail:'Orbit will stream eligible files only while this session is active. Starting the relay may reconnect website audio.',
      buttons:['Cancel','Start relay'],defaultId:0,cancelId:0,
     });
     if(confirmation.response!==1)return;
    }
    const state=await hosting.startVideo();
    if(state.error)throw Error(state.error);
    if(!state.approved){
     const approvalPage=new URL('/settings/connections',config.websiteURL);
     const code=/^\d{8}$/.test(state.code)?state.code:'';
     if(code)approvalPage.hash='pair='+code;
     const choice=await dialog.showMessageBox(win,{
      type:'info',title:'Approve this computer',message:'Approve this computer in Orbit Connections.',
      detail:code?'Pairing code: '+code+'. Sign in with the account you use on your phone. Keep Orbit open while you approve.':
       'Sign in with the account you use on your phone. Keep Orbit open while you approve.',
      buttons:['Open Orbit Connections','Done'],defaultId:0,cancelId:1,
     });
     if(choice.response===0)await shell.openExternal(approvalPage.href);
    }else if(state.warning){
     await dialog.showMessageBox(win,{type:'info',title:'PC video relay',message:state.warning});
    }
   }catch(error){
    await dialog.showMessageBox(win,{type:'error',title:'PC video relay',message:error.message});
   }finally{changingVideoRelay=false;}
  };
  startPCVideoRelay=resume=>manageVideoRelay(true,resume===true);
  if(relayLaunchRequested){
   const resume=relayLaunchRequested==='resume';
   relayLaunchRequested='';
   void startPCVideoRelay(resume);
  }
  tray.setContextMenu(Menu.buildFromTemplate([
   {label:'Open Orbit',click:()=>{win.show();win.focus();}},
   {label:'Start PC video relay…',click:startPCVideoRelay},
   {label:'Stop PC video relay',click:()=>void manageVideoRelay(false)},
   {label:'Quit Orbit',click:()=>{quitting=true;app.quit();}},
  ]));
 }
 require('./mini-player.cjs')({BrowserWindow,ipcMain,win,library});
 const resolvePlayback=require('./playback-source.cjs')({library,knownMedia,tools:path.join(app.isPackaged?process.resourcesPath:__dirname,'tools'),cache:path.join(app.getPath('userData'),'personal-library','audio-cache')});ipcMain.handle('personal-playable',(event,url)=>{if(!trusted(event))throw Error('Untrusted sender');return resolvePlayback(url);}); await require('./server-desktop.cjs')({app,ipcMain,win,library,autoStart:config.serverStartup});
 let artwork;
 if(process.platform==='linux'){
  const catalog=require('./catalog.cjs').openCatalog(path.join(app.getPath('userData'),'catalog.sqlite'),library);
  const browser=require('./entertainment-browser.cjs')(app,win);
  const discovery=require('./discovery.cjs').openDiscovery(app.getPath('userData'));
  const {openWatching,fromDesktopTitle}=require('./watching-client.cjs');
  const watching=openWatching({folder:app.getPath('userData'),safeStorage,focused:()=>win.isFocused(),
   changed:records=>{if(!win.isDestroyed())win.webContents.send('orbit-watching-change',records);}});
  win.on('focus',watching.wake);
  app.once('before-quit',watching.close);
  function syncedProgress(identity){
   return identity&&watching.enabled()?watching.find(identity):null;
  }
  function watchOptions(identity,fallback){
   const saved=watching.watchingEntry(identity);
   const position=saved?(saved.status==='progress'?saved.position/1000:0):fallback;
   if(!identity||!watching.enabled())return {position,playbackIdentity:identity};
   const session=require('node:crypto').randomUUID(),base=syncedProgress(identity)?.revision??0;
   let last;
   return {position,playbackIdentity:identity,watchProgress(position,duration,completed){
    const end=Math.round(duration*1000), offset=Math.max(0,Math.min(Math.round(position*1000),end-1));
    if(end<1)return;
    const checkpoint=JSON.stringify([offset,end,completed]);
    if(checkpoint===last)return;
    last=checkpoint;
    watching.local(identity,completed?end:offset,end,completed?'watched':'progress',session,base);
   }};
  }
  function syncTitle(id){
   const record=watching.records().find(({identity})=>id===(identity.imdb||'tmdb-'+identity.kind+'-'+identity.tmdb));
   if(!record)return null;
   const {imdb,tmdb,kind,title}=record.identity;
   return {id,imdbId:imdb,tmdbId:tmdb,type:kind==='episode'?'tv':'movie',title,external:true};
  }
  let syncTimer=null;
  let syncQuitting=false;
  function updateSyncTimer(){
   if(syncQuitting||!accountSync.status().connected){
    clearInterval(syncTimer);
    syncTimer=null;
   }else if(syncTimer===null){
    syncTimer=setInterval(()=>void accountSync.sync(),15000);
   }
  }
  const notifySyncChange=()=>{
   updateSyncTimer();
   if(!win.isDestroyed())win.webContents.send('personal-library-change');
  };
  const accountSync=require('./account-sync.cjs')({
   folder:app.getPath('userData'),safeStorage,openExternal:url=>shell.openExternal(url),changed:notifySyncChange
  });
  app.once('will-quit',()=>{
   syncQuitting=true;
   updateSyncTimer();
  });
  updateSyncTimer();
  if(accountSync.status().connected)void accountSync.sync();
  function syncedTitles(){
   return accountSync.items().map(({key,title})=>{
    const [,type,imdbId]=key.split(':');
    return discovery.find(imdbId)||{id:imdbId,imdbId,type,title,external:true};
   });
  }
  const searchNorbits=require('./norbits-search.cjs')(browser.setupBlocking);
  let norbitsResults=new Map();
  const resolveAutoStream=require('./autostream.cjs')(app);
  artwork=require('./catalog-artwork.cjs').openArtwork({folder:app.getPath('userData'),nativeImage});
  const tmdb=require('./tmdb-titles.cjs').openTMDB({folder:app.getPath('userData'),safeStorage});
  const mpvSettings=require('./mpv-settings.cjs')(app.getPath('userData'));
  const playbackExtras=require('./playback-extras.cjs').playbackExtras({app,safeStorage,dialog,win});
  const mpv=require('./mpv-player.cjs')({app,win,settings:mpvSettings,playbackExtras,onProgress:(kind,id,position,duration)=>{
   if(kind==='local')catalog.saveProgress({id,position,duration});
   if(kind==='source')discovery.streamProgress({id,position,duration});
  }});

  const torbox=require('./torbox-credentials.cjs')({folder:app.getPath('userData'),safeStorage});
  const customSource=require('./source-credentials.cjs')({folder:app.getPath('userData'),safeStorage});
  const orion=require('./orion-credentials.cjs')({folder:app.getPath('userData')});
  const videoResolver=require('./connector-video.cjs');
  // The in-player source menu requires a running stream. Use the desktop chooser before signing.
  async function pickFile(files){
   const labels=files.map((name,index)=>String(index+1)+'. '+(/https?:|token\s*=/i.test(name)?'Video':
    String(name).replace(/[\x00-\x1f&]/g,' ').slice(-120)));
   // Keep long packs usable on small displays.
   for(let offset=0;offset<labels.length;offset+=5){
    const page=labels.slice(offset,offset+5);
    const more=offset+page.length<labels.length;
    const {response}=await dialog.showMessageBox(win,{title:'Choose a file',message:'Choose a file',
     buttons:['Cancel',...page,...(more?['More files']:[])],defaultId:0,cancelId:0,noLink:true});
    if(response<=0)return -1;
    if(response<=page.length)return offset+response-1;
   }
   return -1;
  }
  const torrentPlayer=require('./torrent-player.cjs')({app,mpv,win,torbox,orion,customSource,pickFile,
   quality:process.platform==='linux'?{
    maximum:()=>mpvSettings.get().sourceQualityMaximum,
    owned:(lookup,token,signal)=>videoResolver.resolveOwnedTitle(lookup,token,fetch,signal,
     {scanMs:72_000,responseMs:30_000,retry:true,quality:true}),
    files:(id,lookup,token,signal)=>videoResolver.readQualityFiles(id,lookup,token,fetch,signal),
    sign:(reference,token,signal,retry)=>videoResolver.signOwnedFile(reference,token,fetch,signal,retry),match:videoResolver.torBoxPlaybackMatch,
   }:undefined});
  stopRendererPlayback=()=>{
   torrentPlayer.cancel();
   mpv.stop();
  };
  const torboxDownloads=require('./torbox-downloads.cjs')({app,win,torbox,orion,customSource,getPrimaryProvider:()=>config.primarySearchProvider});
  const downloadOffers=new Map();
  const downloadKey=(id,season,episode)=>JSON.stringify([id,season,episode]);
  function directResumePosition(progress){
   if(!progress)return 0;
   const {position,duration,completed}=progress;
   // Match the catalog's Play and Resume labels for direct video sources.
   return !completed&&Number.isFinite(position)&&Number.isFinite(duration)&&position>=5&&position<duration-1?position:0;
  }
  function catalogTitle(id){
   if(typeof id!=='string'||id.length>200)throw Error('Invalid catalog title');
   return discovery.find(id)||catalog.list().find(item=>item.id===id)||watchLaterTitles().find(item=>item.id===id)||syncTitle(id);
  }
  function withArt(item){
   const poster=artwork.poster(item.id)||(item.imdbId&&artwork.poster(item.imdbId))||item.poster;
   const tmdbTitle=item.external&&item.imdbId?tmdb.title(item.imdbId):undefined;
   const extra=item.external&&item.imdbId?tmdb.metadata(item.imdbId):{};
   return {...item,poster,description:item.description||extra.description,releaseDate:item.releaseDate||extra.releaseDate,popularity:Math.max(item.popularity??0,extra.popularity??0),title:tmdbTitle||item.title,originalTitle:tmdbTitle&&tmdbTitle!==item.title?item.title:item.originalTitle,
    titleSource:tmdbTitle?'TMDB':undefined,posterSource:poster?.startsWith('orbit-local://artwork/imdb/')?'IMDb':item.imdbId&&poster?artwork.source(item.imdbId,poster):undefined};
  }
  function catalogueTitles(synced=syncedTitles()){
   const titles=discovery.list();
   const ids=new Set(titles.map(item=>item.id));
   return [...titles,...synced.filter(item=>!ids.has(item.id))];
  }
  function watchLaterTitles(synced){
   const local=discovery.watchLater();
   const entries=accountSync.status().connected?[...(synced??syncedTitles()),...local.filter(item=>!accountSync.watchLaterEntry(item))]:local;
   const hosted=watching.watchlist();
   if(!hosted.length)return entries;
   const selected=new Map(entries.map(item=>[(item.imdbId??item.id)+':'+item.type,item]));
   for(const {identity,status} of hosted){
    const type=identity.kind==='saved-series'?'tv':'movie';
    const id=identity.imdb||'tmdb-'+(type==='tv'?'episode':'movie')+'-'+identity.tmdb;
    const key=id+':'+type;
    if(status==='removed')selected.delete(key);
    else if(!selected.has(key))selected.set(key,discovery.find(id)||{id,imdbId:identity.imdb,tmdbId:identity.tmdb,type,title:identity.title,external:true});
   }
   return [...selected.values()];
  }

  let plugins;
  ipcMain.handle('orbit-entertainment',async(event,action,args={})=>{
   if(!trusted(event)||event.senderFrame!==win.webContents.mainFrame)throw Error('Untrusted sender');
   if(typeof action==='string'&&action.startsWith('plugins-')){
    plugins??=require('./universal-plugins.cjs').openOrbitPlugins({app,win,mpv,library,catalog,safeStorage,dialog,
     openInput:require('./connector-video.cjs').openInput}).catch(error=>{plugins=undefined;throw error;});
    return (await plugins)(action,args);
   }
   switch(action){
    case 'catalog':return catalog.list().map(withArt);
    case 'discover':return catalogueTitles().map(withArt);
    case 'catalogue-snapshot':{
     const synced=syncedTitles();
     return {local:catalog.list().map(withArt),titles:catalogueTitles(synced).map(withArt),
      watchlist:watchLaterTitles(synced).map(withArt),sources:discovery.streamList(),watching:watching.records()};
    }
    case 'watching-progress':return watching.records();
    case 'watching-library':return {records:watching.records(),watchlist:watchLaterTitles().map(withArt)};
    case 'watching-device':return watching.run(args.action,args);
    case 'account-sync-status':return accountSync.status();
    case 'account-sync-begin':return accountSync.begin();
    case 'account-sync-finish':{
     const status=await accountSync.finish();
     notifySyncChange();
     return status;
    }
    case 'account-sync-disconnect':return accountSync.disconnect();
    case 'account-sync-merge':return accountSync.merge(discovery.watchLater());
    case 'account-sync-now':await accountSync.sync();return accountSync.status();
    case 'refresh-discovery':return discovery.refreshIfStale({force:true});
    case 'watch-later':return watchLaterTitles().map(withArt);
    case 'source-status':return customSource.status();
    case 'open-subtitles-status':return playbackExtras.status();
    case 'open-subtitles-configure':return playbackExtras.configure(args);
    case 'source-connect':return customSource.save(args);
    case 'source-disconnect':return customSource.remove();
    case 'orion-status':return orion.status();
    case 'orion-connect':return orion.connect(args);
    case 'orion-disconnect':return orion.disconnect();
    case 'torbox-status':return Boolean(await torbox.get());
    case 'torbox-connect':return torbox.connect(args.token);
    case 'torbox-disconnect':return torbox.disconnect();
    case 'metadata-providers':return {tmdb:await tmdb.connected()};
    case 'tmdb-connect':await tmdb.connect(args.token);return true;
    case 'tmdb-disconnect':await tmdb.disconnect();return false;
    case 'tmdb-titles':{
     if(!Array.isArray(args.ids)||args.ids.length>16)throw Error('Select up to 16 titles');
     const titles=args.ids.filter(id=>typeof id==='string').map(id=>discovery.find(id)).filter(Boolean);
     const changed=await tmdb.refresh(titles);
     if(changed&&!win.isDestroyed())win.webContents.send('personal-library-change');
     return changed;
    }
    case 'imdb-import-primary-images':{
     const result=await dialog.showOpenDialog(win,{properties:['openFile'],filters:[{name:'Licensed IMDb primary images',extensions:['jsonl','ndjson','json','gz']}]});
     if(result.canceled)return null;
     const ids=new Set([...discovery.list(),...catalog.list()].map(item=>item.imdbId).filter(Boolean));
     const imported=await artwork.importIMDbImages(result.filePaths[0],ids);
     if(!win.isDestroyed())win.webContents.send('personal-library-change');
     return imported;
    }
    case 'save-for-later':{
     const item=catalogTitle(args.id);
     const identity=fromDesktopTitle(item,undefined,undefined,true);
     if(identity&&watching.enabled())watching.local(identity,0,0,args.saved===true?'saved':'removed');
     if(accountSync.save(item,args.saved===true))return;
     return discovery.saveForLater(args.id,item,args.saved===true);
    }
    case 'search-stream-feeds':return require('./stream-feed.cjs').searchFeeds(args);
    case 'next-feed-stream':return resolveAutoStream(args);
    case 'torbox-download-status':return torboxDownloads.list();
    case 'torbox-download':{
     const season=Number(args.season)||0,episode=Number(args.episode)||0,key=downloadKey(args.id,season,episode),until=downloadOffers.get(key);
     if(!until||until<Date.now())throw Error('Search for a cached release first.');
     const item=catalogTitle(args.id);if(!item)throw Error('Title not found in the catalog.');
     const started=await torboxDownloads.start({id:item.id,title:item.series||item.title,year:item.year,season,episode,imdbId:item.imdbId});downloadOffers.delete(key);return started;
    }
    case 'torrent-cancel':return torrentPlayer.cancel();
    case 'torrent-prepare':return torrentPlayer.prepare({season:Number(args.season),episode:Number(args.episode)});
    case 'torrent-play':{
     const item=catalogTitle(args.id);
     if(!item)throw Error('Title not found in the catalog.');
     const season=Number(args.season)||0,episode=Number(args.episode)||0;
     if(!Number.isInteger(season)||!Number.isInteger(episode)||season<0||season>500||episode<0||episode>5000)throw Error('Invalid episode.');
     if(item.type==='tv'&&(!season||!episode))throw Error('Select a season and episode.');
     const offerKey=downloadKey(item.id,season,episode);downloadOffers.delete(offerKey);
     const key=value=>String(value).normalize('NFKD').toLowerCase().replace(/\p{M}/gu,'').match(/[\p{L}\p{N}]+/gu)?.join(' ');
     const name=key(item.series||item.title);
     const years=new Set([...catalogueTitles(),...catalog.list(),item].filter(row=>row.type===item.type&&
      key(row.series||row.title)===name&&row.year).map(row=>Number(row.year)));
     try{return await torrentPlayer.play({multipleYears:years.size>1,title:item.series||item.title,originalTitle:item.originalTitle,year:item.year,season,episode,imdbId:item.imdbId,...watchOptions(fromDesktopTitle(item,season,episode),Number(args.position)||0),accent:args.themeAccent,nextEpisode:args.nextEpisode,episodes:args.episodes});}
     catch(error){if(error.message==='No matching cached TorBox release was found for this title or episode.')downloadOffers.set(offerKey,Date.now()+15*60000);throw error;}
    }
    case 'norbits-search':{
     const results=await searchNorbits({...args,sites:[]});
     norbitsResults=new Map(results.map(result=>[result.url,result]));
     return results;
    }
    case 'mpv-provider':{
     const result=norbitsResults.get(args.url);
     if(!result)throw Error('Search for the provider page again.');
     return mpv.play({url:result.url,title:result.title,position:args.position,accent:args.themeAccent});
    }
    case 'catalog-links':{
     const {id,localId,season,episode}=args;
     if(typeof id!=='string'||!/^tt\d{7,12}$/.test(id))throw Error('An IMDb title ID is required to search links');
     const saved=discovery.streamList().filter(entry=>(entry.titleId===id||entry.titleId===localId)&&entry.season===season&&entry.episode===episode).flatMap(entry=>{
      const source=discovery.stream(entry.id);
      return source?[{url:source.url,kind:source.kind,site:new URL(source.url).hostname}]:[];
     });
     const result=await resolveAutoStream({...args,listLinks:true,providerLinks:true});
     const combined=new Map();
     for(const link of [...saved,...(result.links??[])]){
      try{
       const url=new URL(link.url);
       if(url.protocol==='https:'&&!url.username&&!url.password&&!combined.has(link.url))combined.set(link.url,link);
      }catch{/* Invalid result URLs are omitted. */}
     }
     return [...combined.values()].slice(0,12);
    }
    case 'stream-list':return discovery.streamList();
    case 'stream-add':return discovery.addStream(catalogTitle(args.id),args);
    case 'stream-remove':return discovery.removeStream(args.id);
    case 'stream-progress':return discovery.streamProgress(args);
    case 'mpv-auto':{
     const result=await resolveAutoStream(args);
     if(!result.match)return result;
     const address=new URL(result.match.url);
     if(address.protocol!=='https:'||address.username||address.password||!['video','hls'].includes(result.match.kind))throw Error('Invalid direct stream');
     const playback=await mpv.play({url:address.href,title:args.query,position:args.position,nextEpisode:args.nextEpisode,episodes:args.episodes,season:args.season,episode:args.episode,sourceInfo:{label:'Direct stream'},accent:args.themeAccent});
     return {...result,playback};
    }
    case 'mpv-local':{
     const file=library.file(args.id);
     if(file?.kind!=='video'||file.missing)throw Error('Video file is unavailable');
     const item=catalog.list().find(entry=>entry.id===args.id);
     return mpv.play({url:file.path,title:item?.title,...watchOptions(fromDesktopTitle(item),directResumePosition(item?.progress)),progressId:args.id,progressKind:'local',season:args.season,episode:args.episode,sourceInfo:{label:'Local media'},nextEpisode:args.nextEpisode,episodes:args.episodes,accent:args.themeAccent});
    }
    case 'mpv-source':{
     const source=discovery.stream(args.id);
     const info=discovery.streamList().find(entry=>entry.id===args.id);
     if(!source||!info||source.kind==='provider')throw Error('A direct video source is required');
     const sources=info.titleId?discovery.streamList().filter(entry=>entry.titleId===info.titleId&&entry.season===info.season&&entry.episode===info.episode).flatMap(entry=>{
      const candidate=discovery.stream(entry.id);
      if(!candidate||candidate.kind==='provider'||typeof candidate.url!=='string')return [];
      try{
       const url=new URL(candidate.url);
       if(!['https:','http:'].includes(url.protocol)||url.username||url.password)return [];
       return [{id:entry.id,url:url.href,label:entry.label||entry.name||url.hostname}];
      }catch{return [];}
     }).slice(0,30):[];
     const identity=fromDesktopTitle(discovery.find(info.titleId),info.season,info.episode);
     return mpv.play({url:source.url,title:info.title,...watchOptions(identity,directResumePosition(info)),progressId:args.id,progressKind:'source',season:info.season,episode:info.episode,sourceInfo:sources.find(candidate=>candidate.id===info.id)?{id:info.id,label:sources.find(candidate=>candidate.id===info.id).label}:{label:'Direct stream'},sources,nextEpisode:args.nextEpisode,episodes:args.episodes,accent:args.themeAccent});
    }
    case 'native-player-state':return mpv.snapshot();
    case 'native-player-settings':return args.changes===undefined?mpvSettings.get():mpvSettings.set(args.changes);
    case 'native-player-surface':return mpv.surface(args.id,args.rect,args.overlays);
    case 'native-player-command':return mpv.command(args.id,args.action,args.value);
    case 'mpv-command':{const result=torrentPlayer.command(args.id,args.command);return result===null?mpv.command(args.id,args.command):result;}
    case 'stream-open':{
     const source=discovery.stream(args.id);
     if(!source)throw Error('Streaming source is no longer available');
     if(source.kind==='provider'){await browser.open(source.url,{playback:true});return {kind:'provider'};}
     return source;
    }
    case 'refresh-poster':{
     const item=discovery.find(args.id);
     if(!item?.imdbId)return false;
     const changed=await artwork.refreshOnline(item.imdbId,item.type,tmdb);
     if(changed&&!win.isDestroyed())win.webContents.send('personal-library-change');
     return changed;
    }
    case 'resolve-poster':{
     const item=catalogTitle(args.id);
     if(!item)return null;
     const cached=withArt(item).poster;
     if(cached)return cached;
     if(item.external)return item.imdbId?artwork.resolveOnline(item.imdbId,item.type,tmdb):null;
     const file=library.file(item.id);
     if(file?.kind!=='video'||file.missing)return null;
     const executable=path.join(app.isPackaged?process.resourcesPath:__dirname,'tools','ffmpeg');
     return artwork.localPoster(item.id,file.path,executable);
    }
    case 'tv-poster':{
     const item=discovery.find(args.id);
     if(item?.type!=='tv'||!item.imdbId)return null;
     return artwork.tvPoster(item.imdbId);
    }
    case 'tv-details':{
     const item=discovery.find(args.id);
     if(item&&item.type!=='tv')return null;
     const imdbId=item?.imdbId??args.id;
     if(typeof imdbId!=='string'||!/^tt\d{7,12}$/.test(imdbId))return null;
     return artwork.tvDetails(imdbId);
    }
    case 'local-poster':{
     const item=library.file(args.id);
     if(item?.kind!=='video'||item.missing)return null;
     const executable=path.join(app.isPackaged?process.resourcesPath:__dirname,'tools','ffmpeg');
     return artwork.localPoster(args.id,item.path,executable);
    }
    case 'catalog-poster':{
     if(!catalogTitle(args.id))throw Error('Choose a catalog title');
     const result=await dialog.showOpenDialog(win,{properties:['openFile'],filters:[{name:'Poster artwork',extensions:['jpg','jpeg','png','webp']}]});
     return result.canceled?null:artwork.setPoster(args.id,result.filePaths[0]);
    }
    case 'mark-watched':{
     const item=catalogTitle(args.id);
     if(!item)throw Error('Choose a catalog title');
     const identity=fromDesktopTitle(item,args.season??item.season,args.episode??item.episode);
     if(identity)watching.local(identity,0,syncedProgress(identity)?.duration??0,args.watched===true?'watched':'unwatched');
     if(discovery.find(args.id))return discovery.markWatched(args.id,args.watched===true);
     return true;
    }
    case 'clear-continue-progress':{
     const local=args.localId&&catalog.list().find(item=>item.id===args.localId);
     const source=args.sourceId&&discovery.streamList().find(item=>item.id===args.sourceId);
     const item=local||catalogTitle(source?.titleId||args.id||'');
     const identity=fromDesktopTitle(item,args.season??source?.season??local?.season,args.episode??source?.episode??local?.episode);
     if(identity)watching.local(identity,0,syncedProgress(identity)?.duration??0,'unwatched');
     if(local)catalog.clearProgress(local.id);
     if(source)discovery.clearStreamProgress(source.id);
     return true;
    }
    case 'progress':return catalog.saveProgress(args);
    case 'clear-metadata':return catalog.clear();
    case 'import-metadata':{
     const result=await dialog.showOpenDialog(win,{properties:['openFile'],filters:[{name:'Catalog metadata',extensions:['json']}]});
     return result.canceled?null:catalog.importMetadata(result.filePaths[0]);
    }
    case 'imdb-reference':return catalog.setImdbId(args);
    case 'refresh-imdb-ratings':return catalog.refreshRatings();
    case 'import-imdb-titles':{
     const result=await dialog.showOpenDialog(win,{properties:['openFile'],filters:[{name:'IMDb title basics dataset',extensions:['gz','tsv']}]});
     return result.canceled?null:catalog.importBasics(result.filePaths[0]);
    }
    case 'import-ratings':{
     const result=await dialog.showOpenDialog(win,{properties:['openFile'],filters:[{name:'IMDb ratings dataset',extensions:['gz','tsv']}]});
     return result.canceled?null:catalog.importRatings(result.filePaths[0]);
    }
    case 'browser':return browser.open(args.url,{playback:args.playback===true});
    case 'fullscreen-state':return win.isFullScreen();
    case 'fullscreen':return win.setFullScreen(args.toggle===true?!win.isFullScreen():args.enabled===true);
    case 'visualizer-fullscreen':return fullscreenVisualizer(args.enabled===true);
    default:throw Error('Unknown entertainment action');
   }
  });
  win.webContents.once('did-finish-load',()=>{
   void discovery.refreshIfStale().then(updated=>{
    if(updated&&!win.isDestroyed())win.webContents.send('personal-library-change');
   }).catch(error=>console.warn('Discovery refresh skipped:',error.message));
   void catalog.refreshRatingsIfStale().then(updated=>{
    if(updated!==null&&!win.isDestroyed())win.webContents.send('personal-library-change');
   }).catch(error=>console.warn('IMDb startup refresh skipped:',error.message));
  });
  app.on('will-quit',()=>{catalog.close();discovery.close();artwork.close();tmdb.close();});
 }
 const desktopRequest=require('./desktop-backend.cjs')({library});ipcMain.handle('desktop-request',(event,route,method,data)=>{if(!trusted(event)||event.senderFrame!==win.webContents.mainFrame)throw Error('Untrusted sender');return desktopRequest(route,method,data);});
 const mediaRequests=require('./desktop-media.cjs')({library,resolvePlayback});
 protocol.handle('orbit-local',request=>{
  const url=new URL(request.url);
  if(artwork&&url.hostname==='artwork')return artwork.serve(url,request.method);
  return mediaRequests(request);
 });
 ipcMain.handle('desktop-interface',(event,advanced=false)=>{if(!trusted(event))throw Error('Untrusted sender');return win.loadFile(path.join(__dirname,advanced?'personal.html':'desktop-ui/index.html'));});
 let scanTimer;
 async function autoScan(initial=false){
  if(quitting||!config.autoScan||library.scanning||library.cataloging)return;
  try{
   if(initial||library.scanPending())await library.scanCatalog();
  }catch(error){
   library.invalidateScan();
   console.error('Automatic library scan failed',error);
  }
 }
 win.webContents.once('did-finish-load',()=>{
  if(quitting)return;
  scanTimer=setInterval(()=>void autoScan(),300000);
  if(!testing)void autoScan(true);
 });
 app.once('before-quit',()=>clearInterval(scanTimer));
 const supportEmail='mailto:support@orbitmedia.app';
 const coffeePage='https://buymeacoffee.com/stoney420';
 function openAboutLink(url){
  void shell.openExternal(url).catch(()=>dialog.showMessageBox(win,{
   type:'info',message:'Unable to open this link',detail:url,
  }));
 }
 win.webContents.setWindowOpenHandler(({url})=>{
  if(url===coffeePage||url===supportEmail)openAboutLink(url);
  return {action:'deny'};
 });
 win.webContents.on('will-navigate',(event,url)=>{
  event.preventDefault();
  if(url===supportEmail)openAboutLink(url);
 });
 if(process.platform==='linux'){
  let rendererRetried=false,rendererFailureDialog=false;
  win.webContents.on('render-process-gone',(_event,{reason,exitCode})=>{
   if(quitting||win.isDestroyed()||reason==='clean-exit'||rendererFailureDialog)return;
   console.error('Orbit renderer exited:',reason,exitCode);
   stopRendererPlayback?.();
   if(!rendererRetried&&reason!=='launch-failed'&&reason!=='integrity-failure'){
    rendererRetried=true;
    win.webContents.reload();
    return;
   }
   rendererFailureDialog=true;
   const quit=()=>app.quit();
   void dialog.showMessageBox({
    type:'error',title:'Orbit display stopped',
    message:'Orbit could not restore its display. Open Orbit again to continue.',
    buttons:['Close Orbit'],
   }).then(quit,quit);
  });
  app.on('child-process-gone',(_event,{type,reason,exitCode})=>{
   if(!quitting&&['crashed','oom','launch-failed','integrity-failure'].includes(reason)){
    console.error('Orbit runtime child exited:',type,reason,exitCode);
   }
  });
 }
 win.loadFile(path.join(__dirname,testing&&!reactTesting?'personal.html':'desktop-ui/index.html'));
});
app.on('window-all-closed',()=>app.quit());

}
}
