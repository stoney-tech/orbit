const fs=require('node:fs/promises');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const {officialPlugins,PluginHost,PluginError,JellyfinAdapter,IptvAdapter,KodiAdapter,kodiConnection,playlistAddress,
 signInJellyfin,pluginIssue,cleanMedia,compatibility,openSignedEnvelope,readPluginPackage,updatePermissions,attributions}=require('./universal-core.cjs');
const {constants}=require('node:fs');

const localId='orbit.local';
const jellyfinId='orbit.jellyfin';
const iptvId='orbit.iptv';
const kodiId='orbit.kodi';
const connectionLimit=12;
const credentialError=()=>new PluginError('authentication','Orbit could not unlock this connection. Open your desktop keyring or reconnect the account.');
const cleanName=name=>typeof name==='string'?name.replace(/[\x00-\x1f\x7f]/g,'').trim().slice(0,80):'';

async function openOrbitPlugins({app,mpv,win,safeStorage,library,catalog,openInput,dialog}){
 const filename=path.join(app.getPath('userData'),'universal-plugins-v1.json');
 let data;
 try{
  const stat=await fs.stat(filename);
  if(stat.size>2*1024*1024)throw Error();
  data=JSON.parse(await fs.readFile(filename,'utf8'));
  if(data.version!==1||!Array.isArray(data.servers)||data.servers.length>connectionLimit||!data.preferences)throw Error();
 }catch(error){
  if(error.code!=='ENOENT')throw Error('Orbit could not read the saved plugin settings.');
  data={version:1,preferences:{},servers:[]};
 }
 const diagnostics=new Map();
 const metadata=new Map();
 const pending=new Map();
 data.playlists??=[];
 data.packages??=[];
 data.kodi??=[];
 if(!Array.isArray(data.playlists)||data.playlists.length>8)throw Error('Orbit could not read the saved IPTV playlists.');
 if(!Array.isArray(data.packages)||data.packages.length>6)throw Error('Orbit could not read the installed plugin packages.');
 if(!Array.isArray(data.kodi)||data.kodi.length>8)throw Error('Orbit could not read the saved Kodi connections.');
 function unlocked(){
  if(!safeStorage.isEncryptionAvailable()||safeStorage.getSelectedStorageBackend?.()==='basic_text')throw credentialError();
 }
 function decrypt(secret){
  unlocked();
  try{return safeStorage.decryptString(Buffer.from(secret,'base64'));}
  catch{throw credentialError();}
 }
 const account=id=>{
  const row=data.servers.find(server=>server.id===id);
  if(!row)throw new PluginError('invalid','Choose a saved Jellyfin server.');
  return {server:row.server,account:row.account,device:row.id,token:decrypt(row.secret)};
 };
 const playlist=id=>{
  const row=data.playlists.find(item=>item.id===id);
  if(!row)throw new PluginError('invalid','Choose a saved IPTV playlist.');
  return {url:decrypt(row.secret),name:row.name,guide:row.guideSecret?decrypt(row.guideSecret):undefined};
 };
 const kodi=id=>{
  const row=data.kodi.find(item=>item.id===id);
  if(!row)throw new PluginError('invalid','Choose a saved Kodi connection.');
  const secret=JSON.parse(decrypt(row.secret));
  return kodiConnection(row.name,row.server,secret.username,secret.password);
 };
 let serial=Promise.resolve();
 function change(edit){
  const operation=serial.then(async()=>{
   const next=structuredClone(data);
   edit(next);
   const temporary=filename+'.'+randomUUID()+'.tmp';
   try{
    await fs.writeFile(temporary,JSON.stringify(next),{mode:0o600,flag:'wx'});
    await fs.rename(temporary,filename);
   }catch(error){await fs.unlink(temporary).catch(()=>{});throw error;}
   data=next;
  });
  serial=operation.catch(()=>{});
  return operation;
 }
 const localPage=async({text,offset=0,limit=30,library:kind})=>{
  const type=kind==='music'?'music':'video';
  const result=library.list({kind:type,search:text,offset,limit,availableOnly:true});
  const items=result.items.map(row=>({key:row.id,title:row.title,kind:type==='music'?'song':'movie',
   artist:row.artist,playable:type==='video'}));
  return {items,next:offset+limit<result.total?offset+limit:undefined};
 };
 const manifestPreference=id=>{
  const value=data.preferences[id];
  return value&&typeof value.enabled==='boolean'&&Array.isArray(value.granted)?value:undefined;
 };
 const packageDefinition=stored=>readPluginPackage(openSignedEnvelope(stored.envelope,stored.publicKey,stored.fingerprint));
 const registered=new Map();
 const registerPackage=(definition,fingerprint)=>{
  const {manifest,profile}=definition;
  const page=async query=>localPage({...query,library:profile.media});
  host.register({manifest,initialize:()=>({browse:page,search:page})});
  registered.set(manifest.id,{definition,fingerprint});
 };
 const host=new PluginHost('linux',app.getVersion(),manifestPreference,[
  {manifest:officialPlugins.find(item=>item.id===localId),defaultEnabled:true,
   initialize:()=>({browse:localPage,search:localPage})},
  {manifest:officialPlugins.find(item=>item.id===jellyfinId),initialize:()=>new JellyfinAdapter(account)},
  {manifest:officialPlugins.find(item=>item.id===iptvId),initialize:()=>new IptvAdapter(playlist)},
  {manifest:officialPlugins.find(item=>item.id===kodiId),initialize:()=>new KodiAdapter(kodi)},
 ]);
 let rejectedPackages=0;
 for(const stored of data.packages){
  try{registerPackage(packageDefinition(stored),stored.fingerprint);}
  catch{rejectedPackages++;}
 }
 const state=()=>({plugins:host.list().map(plugin=>({...plugin,fingerprint:registered.get(plugin.manifest.id)?.fingerprint})),
  connections:data.servers.map(({id,name,server})=>({id,name,server,status:diagnostics.get(id)})),
  playlists:data.playlists.map(({id,name})=>({id,name})),
  kodi:data.kodi.map(({id,name,server})=>({id,name,server,status:diagnostics.get(id)})),rejectedPackages});
 const enabled=id=>host.list().some(plugin=>plugin.manifest.id===id&&plugin.enabled);
 const broadcast=()=>{if(!win.isDestroyed())win.webContents.send('orbit-library-change');};
 function requireJellyfin(){
  if(!enabled(jellyfinId))throw new PluginError('disabled','Enable Jellyfin in Settings first.');
 }
 function title(id,connection,key){
  const cacheKey=JSON.stringify([id,connection,key]);
  const match=metadata.get(cacheKey);
  if(match&&Date.now()-match.time<60_000)return match.item;
 }
 function remember(id,connection,item){
  metadata.set(JSON.stringify([id,connection,item.key]),{time:Date.now(),item});
  while(metadata.size>150)metadata.delete(metadata.keys().next().value);
 }
 async function request(id,job){
  if(typeof id!=='string'||!/^[0-9a-f-]{36}$/.test(id))throw new PluginError('invalid','This request is invalid.');
  if(pending.has(id))throw new PluginError('invalid','A request with this ID is already active.');
  if(pending.size>=12)throw new PluginError('unavailable','Wait for the current provider request to finish.');
  const controller=new AbortController();
  pending.set(id,controller);
  try{return await job(controller.signal);}
  catch(error){throw Error(pluginIssue(error).message);}
  finally{pending.delete(id);}
 }
 async function play({id,connection,key,positionMs,method},signal){
  if(mpv.snapshot())throw new PluginError('unavailable','Close the current video before opening another one.');
  if(id===localId||registered.has(id)){
   if(!enabled(id))throw new PluginError('disabled','Enable Local library in Settings first.');
   const file=library.file(key);
   if(file?.kind!=='video'||file.missing||registered.get(id)?.definition.profile.media==='music')
    throw new PluginError('unsupported','Open these tracks in Music.');
   const movie=catalog.list().find(item=>item.id===key);
   return mpv.play({url:file.path,title:movie?.title,position:movie?.progress?.position||0,
    progressId:key,progressKind:'local',sourceInfo:{label:'Local media'}});
  }
  if(id===iptvId){
   const source=await host.run(id,'resolve',signal,(adapter,scope)=>adapter.resolve(connection,key,{},scope));
   signal.throwIfAborted();
   return mpv.play({url:source.url.href,title:source.label.slice('IPTV · '.length),sourceInfo:{label:'IPTV'}});
  }
  requireJellyfin();
  const item=title(id,connection,key)??await host.run(id,'metadata',signal,async(adapter,scope)=>
   cleanMedia(await adapter.metadata(connection,key,scope)));
  if(!item?.playable||item.kind==='song')throw new PluginError('unsupported','Select a video to play.');
  if(positionMs!==undefined&&(!Number.isSafeInteger(positionMs)||positionMs<0||positionMs>86_400_000))
   throw new PluginError('invalid','This resume position is unavailable.');
  const source=await host.run(id,'resolve',signal,(adapter,scope)=>
   adapter.resolve(connection,key,{method:method==='Transcode'?'Transcode':undefined,positionMs},scope));
  signal.throwIfAborted();
  const playbackScope=new AbortController();
  const proxy=await openInput(source.url.href,source.fetch,playbackScope.signal);
  let position=source.resumeMs||0, paused=false, started=false, lastReport=0, reported=Promise.resolve();
  const report=event=>{
   const value=position, isPaused=paused;
   reported=reported.then(()=>host.run(id,'report-progress',AbortSignal.timeout(5000),(adapter,scope)=>
    adapter.progress(connection,key,source,event,value,isPaused,scope))).catch(()=>{});
  };
  try{
   signal.throwIfAborted();
   return await mpv.play({url:proxy.url,title:item.title,position:source.method==='DirectPlay'?position/1000:0,
    season:item.season,episode:item.episode,sourceInfo:{label:source.label},
    onEvent:event=>{
     if(!win.isDestroyed())win.webContents.send('orbit-mpv-event',event);
     if(event.type==='started'){started=true;lastReport=Date.now();report('start');}
     if(event.type==='pause')paused=event.paused;
     if(event.type==='progress'){
      position=Math.round(event.position*1000)+(source.method==='DirectPlay'?0:source.resumeMs||0);
      if(started&&Date.now()-lastReport>=15_000){lastReport=Date.now();report('progress');}
     }
    },
    onExit:event=>{
     playbackScope.abort();proxy.close();
     if(started){
      if(event.reason==='eof'&&source.durationMs)position=source.durationMs;
      report('stop');
     }
    }});
  }catch(error){playbackScope.abort();proxy.close();throw error;}
 }
 app.once('before-quit',()=>{host.close();for(const operation of pending.values())operation.abort();});
 return async function plugins(action,args){
  if(action==='plugins-list')return state();
  if(action==='plugins-attributions')return attributions.filter(row=>row.platforms.includes('linux'));
  if(action==='plugins-cancel'){pending.get(args.request)?.abort();return true;}
  if(action==='plugins-toggle'){
   const manifest=officialPlugins.find(item=>item.id===args.id)??registered.get(args.id)?.definition.manifest;
   if(!manifest||typeof args.enabled!=='boolean')throw Error('This plugin setting is invalid.');
   const granted=Array.isArray(args.granted)?args.granted.filter(value=>manifest.permissions.includes(value)):[];
   if(args.enabled&&!manifest.permissions.every(permission=>granted.includes(permission)))throw Error('Approve the listed plugin permissions.');
   await change(next=>{next.preferences[manifest.id]={enabled:args.enabled,granted};});
   host.enable(manifest.id,args.enabled,granted);
   broadcast();
   return state();
  }
  if(action==='plugins-install-package'){
   if(typeof args.publicKey!=='string'||args.publicKey.length>16000||
     typeof args.fingerprint!=='string'||!/^[a-f0-9]{64}$/.test(args.fingerprint))
    throw Error('Enter a trusted Ed25519 public key and its SHA-256 fingerprint.');
   const chosen=await dialog.showOpenDialog(win,{title:'Select a signed Orbit plugin package',
    properties:['openFile'],filters:[{name:'Signed Orbit package',extensions:['json']}]});
   if(chosen.canceled)return state();
   let envelope,definition;
   try{
    const file=await fs.open(chosen.filePaths[0],constants.O_RDONLY|constants.O_NONBLOCK);
    try{
     const stat=await file.stat();
     if(!stat.isFile()||stat.size>256*1024)throw Error();
     const buffer=Buffer.alloc(256*1024+1);
     const {bytesRead}=await file.read(buffer,0,buffer.length,0);
     if(bytesRead>256*1024)throw Error();
     envelope=new TextDecoder('utf-8',{fatal:true}).decode(buffer.subarray(0,bytesRead));
    }finally{await file.close();}
    definition=packageDefinition({envelope,publicKey:args.publicKey,fingerprint:args.fingerprint});
   }catch(error){throw Error(error instanceof PluginError?error.message:'Orbit could not read this signed plugin package.');}
   const {manifest}=definition;
   if(officialPlugins.some(item=>item.id===manifest.id))throw Error('This plugin ID is reserved for Orbit.');
   const issue=compatibility(manifest,'linux',app.getVersion());
   if(issue)throw Error(issue);
   const prior=registered.get(manifest.id);
   if(prior&&prior.fingerprint!==args.fingerprint)throw Error('This update uses a different signing key.');
   const newPermissions=prior?updatePermissions(prior.definition.manifest,manifest):[];
   const answer=await dialog.showMessageBox(win,{type:'question',title:'Signed Orbit plugin',
    message:(prior?'Update ':'Install ')+manifest.name+'?',
    detail:[manifest.author,manifest.version,'Verified signer '+args.fingerprint,
     'Permissions · '+manifest.permissions.join(', '),
     newPermissions.length?'The plugin will require approval for new permissions.':''].filter(Boolean).join('\n'),
    buttons:['Cancel',prior?'Update':'Install'],cancelId:0,defaultId:0});
   if(answer.response!==1)return state();
   await change(next=>{
    const current=next.packages.find(item=>item.id===manifest.id);
    if(Boolean(current)!==Boolean(prior)||current&&packageDefinition(current).manifest.version!==prior.definition.manifest.version)
     throw Error('This plugin changed while the package was open. Select the package again.');
    if(!prior&&next.packages.length>=6)throw Error('Remove an installed plugin package first.');
    const entry={id:manifest.id,envelope,publicKey:args.publicKey,fingerprint:args.fingerprint};
    next.packages=next.packages.filter(item=>item.id!==manifest.id).concat(entry);
    if(!prior||newPermissions.length)next.preferences[manifest.id]={enabled:false,granted:[]};
   });
   host.unregister(manifest.id);
   registerPackage(definition,args.fingerprint);
   broadcast();
   return state();
  }
  if(action==='plugins-uninstall-package'){
   if(!registered.has(args.id))throw Error('Choose an installed plugin package.');
   await change(next=>{
    next.packages=next.packages.filter(item=>item.id!==args.id);
    delete next.preferences[args.id];
   });
   host.unregister(args.id);
   registered.delete(args.id);
   broadcast();
   return state();
  }
  if(action==='plugins-remove-connection'){
   await change(next=>{next.servers=next.servers.filter(server=>server.id!==args.connection);});
   diagnostics.delete(args.connection);
   host.invalidate(jellyfinId);
   metadata.clear();
   broadcast();
   return state();
  }
  if(action==='plugins-add-playlist'){
   if(!enabled(iptvId))throw Error('Enable IPTV playlists in Settings first.');
   const address=playlistAddress(args.source);
   const guide=typeof args.guide==='string'&&args.guide.trim()?playlistAddress(args.guide):undefined;
   const name=cleanName(args.name);
   if(!name)throw Error('Enter a playlist name.');
   unlocked();
   const secret=safeStorage.encryptString(address.href).toString('base64');
   const guideSecret=guide?safeStorage.encryptString(guide.href).toString('base64'):undefined;
   await change(next=>{
    if(next.playlists.length>=8)throw new PluginError('unavailable','Remove an existing IPTV playlist first.');
    next.playlists.push({id:randomUUID(),name,secret,guideSecret});
   });
   broadcast();
   return state();
  }
  if(action==='plugins-remove-playlist'){
   await change(next=>{next.playlists=next.playlists.filter(item=>item.id!==args.connection);});
   host.invalidate(iptvId);
   broadcast();
   return state();
  }
  if(action==='plugins-remove-kodi'){
   await change(next=>{next.kodi=next.kodi.filter(item=>item.id!==args.connection);});
   diagnostics.delete(args.connection);
   host.invalidate(kodiId);
   broadcast();
   return state();
  }
  return request(args.request,async signal=>{
   if(action==='plugins-connect'){
    requireJellyfin();
    unlocked();
    const id=randomUUID();
    const result=await signInJellyfin(args.server,args.username,args.password,id,AbortSignal.any([signal,AbortSignal.timeout(9000)]));
    signal.throwIfAborted();
    const {server,account}=result;
    const name=cleanName(args.name)||new URL(server).hostname;
    const secret=safeStorage.encryptString(result.token).toString('base64');
    await change(next=>{
     if(next.servers.length>=connectionLimit)throw new PluginError('unavailable','Remove an existing Jellyfin connection first.');
     if(next.servers.some(item=>item.server===server&&item.account===account))
      throw new PluginError('invalid','Remove the previous connection before reconnecting this account.');
     next.servers.push({id,name,server,account,secret});
    });
    diagnostics.set(id,'Connected');
    broadcast();
    return state();
   }
   if(action==='plugins-connect-kodi'){
    if(!enabled(kodiId))throw new PluginError('disabled','Enable Kodi Bridge in Settings first.');
    const settings=kodiConnection(args.name,args.server,args.username??'',args.password??'');
    const id=randomUUID();
    await new KodiAdapter(()=>settings).test(id,AbortSignal.any([signal,AbortSignal.timeout(9000)]));
    signal.throwIfAborted();
    unlocked();
    const secret=safeStorage.encryptString(JSON.stringify({username:settings.username,password:settings.password})).toString('base64');
    await change(next=>{
     if(next.kodi.length>=8)throw new PluginError('unavailable','Remove an existing Kodi connection first.');
     next.kodi.push({id,name:settings.name,server:settings.server,secret});
    });
    diagnostics.set(id,'Connected');
    broadcast();
    return state();
   }
   if(action==='plugins-test'){
    const provider=args.id===kodiId?kodiId:jellyfinId;
    try{
     await host.run(provider,'test',signal,(adapter,scope)=>adapter.test(args.connection,scope));
     diagnostics.set(args.connection,'Connected');
    }catch(error){
     if(!signal.aborted)diagnostics.set(args.connection,pluginIssue(error).message);
     throw error;
    }
    return state();
   }
   if(action==='plugins-browse'){
    const result=await host.page(args.id,'browse',args,signal);
    for(const item of result.items)remember(args.id,args.connection,item);
    return result;
   }
   if(action==='plugins-search'){
    if(typeof args.text!=='string'||args.text.trim().length<2||args.text.length>160)
     throw new PluginError('invalid','Enter between 2 and 160 characters.');
    const targets=[
     ...(enabled(localId)?[{plugin:localId}]:[]),
     ...(enabled(jellyfinId)?data.servers.map(item=>({plugin:jellyfinId,connection:item.id})):[]),
     ...(enabled(iptvId)?data.playlists.map(item=>({plugin:iptvId,connection:item.id})):[]),
     ...(enabled(kodiId)?data.kodi.map(item=>({plugin:kodiId,connection:item.id})):[]),
     ...[...registered.keys()].filter(enabled).map(plugin=>({plugin})),
    ];
    return host.search(targets,args.text.trim(),signal,(items,issue)=>{
     if(win.isDestroyed()||signal.aborted)return;
     win.webContents.send('orbit-plugin-search-batch',{request:args.request,items,issue});
    });
   }
   if(action==='plugins-detail'){
    const item=await host.run(args.id,'metadata',signal,async(adapter,scope)=>cleanMedia(await adapter.metadata(args.connection,args.key,scope)));
    if(!item)throw new PluginError('response','The provider returned invalid title information.');
    remember(args.id,args.connection,item);
    return item;
   }
   if(action==='plugins-play')return play(args,signal);
   if(action==='plugins-remote-play')return host.run(kodiId,'remote-play',signal,
    (adapter,scope)=>adapter.remotePlay(args.connection,args.key,scope)).then(()=>true);
   throw new PluginError('invalid','This plugin operation is unavailable.');
  });
 };
}
module.exports={openOrbitPlugins};
