// Opt-in Web companion. The offline desktop profile and installer are untouched.
const {app,BrowserWindow,ipcMain,dialog,session,protocol,safeStorage,powerSaveBlocker}=require('electron');
const path=require('node:path'),fs=require('node:fs/promises'),crypto=require('node:crypto');
const {Library}=require('./library-db.cjs'),{DeviceAuthorization}=require('./device-auth.cjs'),{createMediaServer}=require('./media-server.cjs');

const option=name=>process.argv.find(a=>a.startsWith(name+'='))?.slice(name.length+1);const libraryTest=false,localQA=false,qa=false,libraryMode=true,remote=true;
const managed=process.argv.includes('--managed-host');const configuredSite=option('--orbit-site');if(managed&&(!configuredSite||new URL(configuredSite).protocol!=='https:'||new URL(configuredSite).origin!==configuredSite))throw Error('Configure an exact HTTPS Orbit website address');
const SITE=managed?configuredSite:localQA&&/^http:\/\/127\.0\.0\.1:\d{4,5}$/.test(option('--connector-site')||'')?option('--connector-site'):'';
protocol.registerSchemesAsPrivileged([{scheme:'orbit-track',privileges:{standard:true,secure:true,supportFetchAPI:true,stream:true,corsEnabled:true}}]);
app.setName('Orbit Web Connector');app.setPath('userData',qa?path.join(app.getPath('temp'),'orbit-connector-qa-'+process.pid):path.join(app.getPath('appData'),'Orbit Web Connector'));
const videoProfile=option('--torbox-profile');
const videoEnabled=process.platform==='linux'&&managed&&process.argv.includes('--allow-torbox-video')&&!!videoProfile&&path.isAbsolute(videoProfile);
const desktopTorBoxToken=videoEnabled?new Promise(resolve=>{
 let token='';
 const wait=setTimeout(()=>resolve(''),5_000);
 wait.unref();
 const done=value=>{clearTimeout(wait);resolve(value);};
 process.stdin.setEncoding('utf8');
 process.stdin.on('data',chunk=>{
  if(token.length+chunk.length>4096){process.stdin.destroy();done('');return;}
  token+=chunk;
 });
 process.stdin.once('end',()=>done(/^[A-Za-z0-9._~-]{16,4096}$/.test(token)?token:''));
 process.stdin.once('error',()=>done(''));
}):Promise.resolve('');
let win,server,service,videoWorker,power=null;const fixtureSignal={offer:null,answer:null};
if(!qa&&!app.requestSingleInstanceLock())app.quit();
app.on('second-instance',()=>{if(win&&!win.isDestroyed()){win.show();win.restore();win.focus();}});
app.whenReady().then(async()=>{
 app.setAccessibilitySupportEnabled(true);
 const folder=app.getPath('userData'),device=libraryTest?{status:async()=>({approved:true,hostId:'11111111-1111-4111-8111-111111111111',saved:false}),signal:async(body,query)=>{if(body?.action==='answer'){fixtureSignal.answer=body.sdp;return {ok:true};}if(body)return {ok:true};if(query)return {connection:fixtureSignal.offer};return {iceServers:[],relayConfigured:false};}}:remote?await require('./connector-device.cjs')({site:SITE,folder,safeStorage}):null;
 let library,access,address;
 if(libraryMode){let sources=option('--library-folder')?[option('--library-folder')]:[];
  if(!sources.length)try{const settings=JSON.parse(await fs.readFile(path.join(app.getPath('appData'),'orbit-media','settings.json'),'utf8'));if(path.isAbsolute(settings.mediaFolder))sources.push(settings.mediaFolder);}catch{}
  service=await require('./connector-library.cjs')({folder:path.join(folder,'library'),sources,tools:path.join(app.isPackaged?process.resourcesPath:__dirname,'tools')});protocol.handle('orbit-track',req=>service.stream(req));if(libraryTest)await service.scan();else service.scan().then(report=>console.log('Library ready:',report.indexed,'tracks,',report.enriched,'metadata records')).catch(()=>console.error('Library scan failed.'));
 }else {library=new Library(':memory:');const authorization=new DeviceAuthorization(library.db);access=authorization.complete({code:authorization.start().code,name:'Local connector',secure:true});server=createMediaServer({port:0,library,authorization});address=await server.start();}
 const localPage=qa&&!libraryTest&&!localQA?'connector-test.html':'connector-remote.html';
 win=new BrowserWindow({width:1000,height:850,minWidth:420,minHeight:650,show:!qa&&!managed,backgroundColor:'#080d18',autoHideMenuBar:true,webPreferences:{preload:path.join(__dirname,'connector-preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true,backgroundThrottling:false,autoplayPolicy:remote?'no-user-gesture-required':'document-user-activation-required'}});
 const trusted=event=>event.sender===win.webContents&&event.senderFrame===win.webContents.mainFrame&&((qa||remote)?event.senderFrame.url===require('node:url').pathToFileURL(path.join(__dirname,localPage)).href:new URL(event.senderFrame.url).origin===SITE&&new URL(event.senderFrame.url).pathname==='/connect');
 const protect=handler=>(event,...args)=>{if(!trusted(event))throw Error('Untrusted connector');return handler(...args);};
 let reports=[],reportWrites=Promise.resolve();
 const reportMessages=new Set(['Processing offer','Answer accepted','PC authorized; library ready',
  'A connection candidate could not be delivered','The signaling server did not accept the answer',
  'new','connecting','connected','disconnected','failed','closed']);
 ipcMain.handle('connector-report',protect(value=>{if(!value||!['authorization','ready','offer','answer','connection','error'].includes(value.phase))return false;const report={time:new Date().toISOString(),phase:value.phase,message:reportMessages.has(value.message)?value.message:(value.phase==='error'?'Connection failed.':value.phase),sessionId:typeof value.sessionId==='string'&&/^[a-f0-9-]{36}$/.test(value.sessionId||'')?value.sessionId:null};reports=[...reports.slice(-19),report];const snapshot=JSON.stringify({latest:report,recent:reports});reportWrites=reportWrites.catch(()=>{}).then(async()=>{const file=path.join(folder,'connection-diagnostics.json');await fs.writeFile(file+'.tmp',snapshot);await fs.rename(file+'.tmp',file);});return true;}));
 session.defaultSession.setPermissionRequestHandler((_contents,_permission,callback)=>callback(false));win.webContents.setWindowOpenHandler(()=>({action:'deny'}));win.webContents.on('will-navigate',(event,url)=>{if(!url.startsWith(SITE+'/connect'))event.preventDefault();});
 ipcMain.handle('connector-select',protect(async()=>{
  if(libraryMode)throw Error('Use the indexed library');
  const selected=(qa||remote)?{canceled:false,filePaths:[option(qa?'--fixture':'--share-file')]}:await dialog.showOpenDialog(win,{title:'Choose one MP3',properties:['openFile'],filters:[{name:'MP3 audio',extensions:['mp3']}]});if(selected.canceled||!selected.filePaths[0])return null;const file=await fs.realpath(selected.filePaths[0]);if(path.extname(file).toLowerCase()!=='.mp3')throw Error('Choose an MP3 file');const stat=await fs.stat(file);if(!stat.isFile()||stat.size>30*1024*1024)throw Error('Single-file mode supports MP3 up to 30 MB');library.db.exec('DELETE FROM media; DELETE FROM sources;');await library.addSource(path.dirname(file),'music');const id=crypto.randomUUID();library.db.prepare('INSERT INTO media (id,source_id,path,kind,title,size,mtime,added) VALUES(?,?,?,?,?,?,?,?)').run(id,library.sources()[0].id,file,'music',path.basename(file,'.mp3'),stat.size,stat.mtimeMs,Date.now());const response=await fetch('http://127.0.0.1:'+address.port+'/api/v1/media/'+id+'/stream',{headers:{Authorization:'Bearer '+access.token}});if(!response.ok)throw Error('Local media API could not read the track');return {name:path.basename(file),bytes:new Uint8Array(await response.arrayBuffer())};
 }));
 ipcMain.handle('connector-library',protect(async(action,args={})=>{if(!service){if(action==='status')return {enabled:false};throw Error('Library mode is disabled');}if(action==='status')return {enabled:true,...service.status()};if(action==='browse')return service.browse(args);if(action==='describe')return service.describe(args.id);if(action==='prepare')return service.prepare(args.id);if(action==='artwork')return service.artwork(args.id);if(action==='playlists')return service.library.playlists().map(p=>({id:p.id,name:p.name,count:p.tracks.length,automatic:!!p.automatic}));if(action==='zip-cancel-all')return service.zipCancelAll();if(action==='zip-start')return service.zipStart(args.selections);if(action==='zip-chunk')return service.zipChunk(args.id,args.offset);if(action==='zip-close')return service.zipClose(args.id);if(action==='export-info')return service.exportInfo(args.id);if(action==='export-chunk')return service.exportChunk(args.id,args.offset,args.length);if(action==='rescan'){service.scan().catch(()=>{});return service.status();}throw Error('Unknown library action');}));
 ipcMain.handle('connector-network',protect(async()=>{try{const run=require('node:util').promisify(require('node:child_process').execFile),result=await run('C:/Program Files/Tailscale/tailscale.exe',['netcheck','--format=json'],{windowsHide:true,timeout:20000,maxBuffer:65536}),raw=result.stdout,report=JSON.parse(raw.slice(raw.indexOf('{'),raw.lastIndexOf('}')+1));return {nat:report.MappingVariesByDestIP===true?'Destination-dependent mapping observed':report.MappingVariesByDestIP===false?'Destination-independent mapping observed':'Unknown',udp:typeof report.UDP==='boolean'?report.UDP:null};}catch{return {nat:'Unknown — no NAT measurement available',udp:null};}}));
 ipcMain.handle('connector-device-status',protect(async()=>{if(!device)throw Error('Phone approval unavailable');const value=await device.status();if(managed)process.stdout.write(JSON.stringify({hosting:{ready:true,...value}})+'\n');return value;}));
 ipcMain.handle('connector-signal',protect((body,query)=>{if(!device||typeof query!=='string'&&query!==undefined||query&&!/^\?(?:host=[a-f0-9-]{36}|ice=client&id=[a-f0-9-]{36}&after=\d{1,3})$/.test(query))throw Error('Invalid connector request');return device.signal(body,query);}));
 ipcMain.handle('connector-activity',protect(active=>{if(active===true&&power===null)power=powerSaveBlocker.start('prevent-app-suspension');if(active===false&&power!==null){powerSaveBlocker.stop(power);power=null;}return true;}));
 await win.loadFile(path.join(__dirname,localPage));
 try{
  const readyState=await device.status();
  process.stdout.write(JSON.stringify({hosting:{ready:true,...readyState}})+'\n');
 }catch{
  // The connector renderer retries registration after a temporary website failure.
 }
 if(videoEnabled){
  const torbox=require('./torbox-credentials.cjs')({folder:videoProfile,safeStorage});
  videoWorker=require('./connector-video.cjs').createVideoWorker({
   transport:device.video,getToken:async()=>await desktopTorBoxToken||await torbox.get(),
   ffmpeg:'/usr/bin/ffmpeg',ffprobe:'/usr/bin/ffprobe',
  });
  videoWorker.start();
 }
}).catch(()=>{console.error('PC connector startup failed.');app.exit(1);});
let shutdown=false;
if(videoEnabled){process.once('SIGTERM',()=>app.quit());process.once('SIGINT',()=>app.quit());}
app.on('window-all-closed',()=>app.quit());app.on('before-quit',event=>{if(shutdown)return;event.preventDefault();shutdown=true;if(power!==null){powerSaveBlocker.stop(power);power=null;}Promise.allSettled([videoWorker?.stop(),server?.stop(),service?.close()]).finally(()=>app.quit());});





