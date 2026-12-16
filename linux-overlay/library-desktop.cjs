const path=require('node:path');const fs=require('node:fs');const {pathToFileURL}=require('node:url');const {Library}=require('./library-db.cjs');
module.exports=({app,ipcMain,dialog,win,knownMedia,autoScanEnabled})=>{
 const folder=require('./library-location.cjs').libraryLocation({appData:app.getPath('appData'),userData:app.getPath('userData'),isolated:process.argv.some(v=>v.startsWith('--profile-dir='))||process.argv.includes('--personal-public-test')});fs.mkdirSync(folder,{recursive:true});const library=new Library(path.join(folder,'library.sqlite'));
 require('./library-scan.cjs').installScanner(library,app,autoScanEnabled);
 const musicSync=require('./music-sync-desktop.cjs').musicSyncDesktop({app,library,onDownloaded:()=>{
  if(!win.isDestroyed())win.webContents.send('personal-library-change');
 }});
 library.notifyMusicSync=musicSync.changed;
 for(const name of ['importFiles','scan']){
  const original=library[name].bind(library);
  library[name]=async(...args)=>{try{return await original(...args);}finally{if(name==='importFiles')library.invalidateScan();musicSync.changed();}};
 }
 const tools=path.join(app.isPackaged?process.resourcesPath:__dirname,'tools');const createMetadata=require('./media-metadata').createMetadataService;
 const offlineMetadata=createMetadata({tools,cache:path.join(folder,'artwork-cache'),fetch:globalThis.fetch,online:false});
 const onlineMetadata=createMetadata({tools,cache:path.join(folder,'artwork-cache'),fetch:globalThis.fetch,online:true});
 const metadataPending=new Map();async function enrichMetadata(id,online=false){if(metadataPending.has(id))await metadataPending.get(id);if(!online&&library.hasMetadata(id))return library.describe(id);const file=library.file(id);if(!file||file.missing||!library.describe(id))throw Error('Media unavailable');const task=(async()=>{const value=await(online?onlineMetadata:offlineMetadata)(pathToFileURL(file.path).href);library.enrich(id,value);return library.describe(id);})();metadataPending.set(id,task);try{return await task;}finally{if(metadataPending.get(id)===task)metadataPending.delete(id);}}
 library.scanCatalog=async()=>{
  if(library.cataloging)throw Error('Scan already running');
  library.cataloging=true;
  library.cancelCatalog=false;
  try{
   const report=await library.scan();
   let after='',enriched=0;
   catalog:for(;;){
    const batch=library.pendingMetadata(after);
    if(!batch.length)break;
    for(let start=0;start<batch.length;start+=4){
     if(library.cancelCatalog){library.invalidateScan();break catalog;}
     await Promise.all(batch.slice(start,start+4).map(async({id})=>{
      try{await enrichMetadata(id);enriched++;}
      catch(error){
       library.invalidateScan();
       console.warn('Library metadata unavailable',error);
      }
     }));
     if(!win.isDestroyed())win.webContents.send('personal-scan-progress',{indexed:report.indexed,enriched});
    }
    after=batch[batch.length-1].id;
   }
   return {...report,enriched,cancelled:library.cancelCatalog};
  }finally{
   library.cataloging=false;
   if(!win.isDestroyed())win.webContents.send('personal-library-change');
  }
 };
 const videoAction=require('./video-library.cjs')({library,tools,folder:path.join(folder,'video-cache'),knownMedia});
 const expose=row=>{if(!row)return null;const file=library.file(row.id);const url=pathToFileURL(file.path).href;return {...row,name:path.basename(file.path),url};};
 let youtubeSearch=null;
 win.once('closed',()=>youtubeSearch?.abort());
 ipcMain.handle('personal-library',async(event,action,args={})=>{
  if(win.isDestroyed()||event.sender!==win.webContents)throw Error('Untrusted sender');
  switch(action){
   case 'music-sync':return musicSync.run(args.action,args);
   case 'sources':return library.sources();
   case 'youtube-search-cancel':youtubeSearch?.abort();youtubeSearch=null;return true;
   case 'youtube-search':{youtubeSearch?.abort();const controller=new AbortController();youtubeSearch=controller;try{return await require('./youtube-search.cjs')({query:args.query,signal:controller.signal});}finally{if(youtubeSearch===controller)youtubeSearch=null;}}
   case 'youtube-mp3':{const result=await require('./youtube-mp3.cjs')({url:String(args.url||''),folder:path.join(app.getPath('music'),'Orbit Downloads'),library});if(!win.isDestroyed())win.webContents.send('personal-library-change');return result;}
   case 'import-dropped':return library.importFiles(args.paths);
   case 'add-files':{const result=await dialog.showOpenDialog(win,{title:'Add music to library',properties:['openFile','multiSelections'],filters:[{name:'Music',extensions:['mp3','m4a','flac','wav','ogg','opus','aac','wma']}]});return result.canceled?{canceled:true}:library.importFiles(result.filePaths);}
   case 'storage':{let bytes=0;for(const name of ['artwork-cache','video-cache','audio-cache']){const queue=[path.join(folder,name)];while(queue.length){const directory=queue.pop();let entries;try{entries=await fs.promises.opendir(directory);}catch{continue;}for await(const entry of entries){if(entry.isSymbolicLink())continue;const file=path.join(directory,entry.name);if(entry.isDirectory())queue.push(file);else if(entry.isFile())bytes+=(await fs.promises.stat(file)).size;}}}return {cacheBytes:bytes,databaseBytes:fs.statSync(path.join(folder,'library.sqlite')).size};}
   case 'clear-cache':{const root=await fs.promises.realpath(folder);for(const name of ['artwork-cache','video-cache','audio-cache']){const target=path.join(root,name);try{const stat=await fs.promises.lstat(target);if(stat.isSymbolicLink())throw Error('Cache path is a link; cleanup refused');const resolved=await fs.promises.realpath(target);if(!resolved.startsWith(root+path.sep))throw Error('Invalid cache path');await fs.promises.rm(resolved,{recursive:true,force:true});await fs.promises.mkdir(target,{recursive:true});if(name==='artwork-cache')await fs.promises.mkdir(path.join(target,'music-matches'),{recursive:true});}catch(error){if(error.code!=='ENOENT')throw error;}}library.db.prepare('UPDATE media_metadata SET size=NULL').run();return true;}
   case 'export-database':{const result=await dialog.showSaveDialog(win,{title:'Export private Orbit library database',defaultPath:'Orbit-library.sqlite',filters:[{name:'SQLite database',extensions:['sqlite']}]});if(result.canceled)return false;if(path.resolve(result.filePath)===path.resolve(path.join(folder,'library.sqlite')))throw Error('Choose a separate backup file');await require('node:sqlite').backup(library.db,result.filePath);return true;}
   case 'video-info':case 'video-audio':case 'video-subtitle':return videoAction(action,args);
   case 'duplicates':return library.duplicates();
   case 'subtitle':{const picked=await dialog.showOpenDialog(win,{title:'Load subtitles',properties:['openFile'],filters:[{name:'Subtitles',extensions:['vtt','srt']}]});if(picked.canceled)return null;const file=picked.filePaths[0];if(fs.statSync(file).size>2*1024*1024)throw Error('Subtitle file is too large');let text=fs.readFileSync(file,'utf8').replace(/^\uFEFF/,'');if(path.extname(file).toLowerCase()==='.srt')text='WEBVTT\n\n'+text.replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g,'$1.$2');if(!text.startsWith('WEBVTT'))throw Error('Choose a valid VTT or SRT file');return {name:path.basename(file),text};}
   case 'add-source':{
    if(!['music','video','mixed'].includes(args.kind))throw Error('Invalid source type');
    const result=await dialog.showOpenDialog(win,{title:'Add personal media folder',properties:['openDirectory']});
    if(result.canceled)return {canceled:true,sources:library.sources()};
    const sources=await library.addSource(result.filePaths[0],args.kind);
    library.invalidateScan();
    return {canceled:false,sources};
   }
   case 'remove-track':library.removeTrack(args.id);musicSync.changed();return true;
   case 'remove-source':{const sources=library.removeSource(args.id);library.invalidateScan();musicSync.changed();return sources;}
   case 'scan':return library.scanCatalog();
   case 'cancel-scan':library.cancelCatalog=true;return true;
   case 'entries':{if(!Array.isArray(args.ids)||args.ids.length>10000)throw Error('Invalid selection');return args.ids.map(id=>expose(library.describe(id))).filter(Boolean);}
   case 'metadata':return expose(await enrichMetadata(args.id,args.online===true));
   case 'list':{
    const page=library.list(args,{includePath:true});
    return {...page,items:page.items.map(({path:file,...row})=>({...row,name:path.basename(file),url:pathToFileURL(file).href}))};
   }
   case 'edit':library.edit(args.id,args.values);return true;
   case 'batch-edit':{if(!Array.isArray(args.ids)||!args.ids.length||args.ids.length>10000)throw Error('Select media first');const values=Object.fromEntries(Object.entries(args.values||{}).filter(([,value])=>value!==''));if(!Object.keys(values).length)throw Error('Enter at least one correction; blank fields are unchanged');library.db.exec('BEGIN');try{for(const id of args.ids)library.edit(id,values);library.db.exec('COMMIT');}catch(error){library.db.exec('ROLLBACK');throw error;}return true;}
   case 'favorite':library.favorite(args.id,args.value);return true;
   case 'artwork':{const current=library.describe(args.id);if(!current)throw Error('Media not found');const result=await dialog.showOpenDialog(win,{title:'Choose album artwork',properties:['openFile'],filters:[{name:'Artwork',extensions:['jpg','jpeg','png','webp']}]});if(result.canceled)return false;const original=result.filePaths[0];if(fs.statSync(original).size>10*1024*1024)throw Error('Artwork must be below 10 MB');const output=path.join(folder,'artwork',args.id+path.extname(original).toLowerCase());fs.mkdirSync(path.dirname(output),{recursive:true});fs.copyFileSync(original,output);library.enrich(args.id,{...current,thumbnail:pathToFileURL(output).href});library.setArtwork(args.id,pathToFileURL(output).href);return true;}
   case 'playlists':return library.playlists();
   case 'import-playlist':{const result=await dialog.showOpenDialog(win,{title:'Import personal playlist',properties:['openFile'],filters:[{name:'M3U playlists',extensions:['m3u','m3u8']}]});if(result.canceled)return null;const file=result.filePaths[0];if(fs.statSync(file).size>5*1024*1024)throw Error('Playlist is too large');const tracks=[];let skipped=0;for(const line of fs.readFileSync(file,'utf8').replace(/^\uFEFF/,'').split(/\r?\n/)){if(!line.trim()||line.startsWith('#'))continue;if(/^https?:/i.test(line)){skipped++;continue;}const candidate=path.resolve(path.dirname(file),line.trim());const media=library.db.prepare('SELECT id FROM media WHERE path=? AND source_id IS NOT NULL').get(candidate);if(media)tracks.push(media.id);else skipped++;}const id=library.savePlaylist({name:path.basename(file,path.extname(file)),tracks});return {id,skipped};}
   case 'export-playlist':{const playlist=library.playlists().find(p=>p.id===args.id);if(!playlist)throw Error('Playlist not found');const result=await dialog.showSaveDialog(win,{title:'Export personal playlist',defaultPath:playlist.name.replace(/[<>:"/\\|?*]/g,'_')+'.m3u8',filters:[{name:'M3U8 playlist',extensions:['m3u8']}]});if(result.canceled)return false;const text='#EXTM3U\n'+playlist.tracks.map(id=>library.file(id)?.path).filter(Boolean).join('\n')+'\n';fs.writeFileSync(result.filePath,text,'utf8');return true;}
   case 'save-playlist':return library.savePlaylist(args);
   case 'delete-playlist':library.deletePlaylist(args.id);return true;
   default:throw Error('Unknown library action');
  }
 });
 return library;
};
