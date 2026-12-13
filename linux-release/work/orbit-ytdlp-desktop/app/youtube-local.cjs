'use strict';
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const {spawn} = require('node:child_process');
const {setTimeout: wait} = require('node:timers/promises');

const videoId = /^[\w-]{11}$/;
const heights = [360,480,720,1080,1440,2160];
const audioFormats = ['mp3','m4a','flac','wav','original'];
const videoFormats = ['mp4','mkv','original'];
const watch = id => 'https://www.youtube.com/watch?v='+id;
const text = (value,max=180) => String(value||'').replace(/[\u0000-\u001f\u007f]/g,'').trim().slice(0,max);

function target(input, allowSearch = true) {
 const value=String(input||'').trim();
 if(value.length<2||value.length>2048||/[\u0000-\u001f\u007f]/.test(value))throw Error('Enter a YouTube link or a search term.');
 if(!value.includes('://')&&allowSearch&&value.length<=160)return 'ytsearch10:'+value;
 let url;try{url=new URL(value);}catch{throw Error('Enter a supported YouTube link.');}
 const host=url.hostname;
 if(url.protocol!=='https:'||url.username||url.password||url.port||
 !['youtube.com','www.youtube.com','m.youtube.com','music.youtube.com','youtu.be'].includes(host))throw Error('Enter a supported HTTPS YouTube link.');
 const list=url.searchParams.get('list');
 if(host!=='youtu.be'&&url.pathname==='/playlist'&&/^[\w-]{10,100}$/.test(list||''))return 'https://www.youtube.com/playlist?list='+list;
 const id=host==='youtu.be'?url.pathname.slice(1):url.pathname==='/watch'?url.searchParams.get('v'):url.pathname.match(/^\/(?:shorts|live|embed)\/([^/]+)$/)?.[1];
 if(!videoId.test(id||''))throw Error('This YouTube link does not identify a video.');
 return watch(id);
}

function filterCookies(raw) {
 if(Buffer.byteLength(raw)>131072)throw Error('Select a Netscape cookies.txt file under 128 KB.');
 const rows=raw.split(/\r?\n/).filter(line=>{
  const fields=line.split('\t'),domain=fields[0].replace(/^#HttpOnly_/,'').replace(/^\./,'').toLowerCase();
  return fields.length===7&&(domain==='youtube.com'||domain.endsWith('.youtube.com'))&&
   ['TRUE','FALSE'].includes(fields[1])&&fields[2].startsWith('/')&&['TRUE','FALSE'].includes(fields[3])&&
   /^\d+$/.test(fields[4])&&fields[5]&&!fields.some(field=>/[\u0000-\u001f\u007f]/.test(field));
 });
 if(!rows.length)throw Error('The file did not contain valid YouTube Netscape cookies.');
 return '# Netscape HTTP Cookie File\n'+rows.join('\n')+'\n';
}

const needsLogin = message => !/not a bot|confirm your age|age-restricted|drm|your country/i.test(message)&&
 /private video|login required|sign in to (?:view|watch)|members.only/i.test(message);

function safeFailure(error, authenticated=false) {
 if(error.name==='AbortError')return Error('Download cancelled.');
 const detail=error.detail||'';
 if(error.code==='ENOENT')return Error('yt-dlp is missing. Install it in YouTube settings.');
 if(/not a bot/i.test(detail))return Error('YouTube blocked the request with an automated-traffic check.');
 if(/age.restricted|confirm your age/i.test(detail))return Error('YouTube requires age verification.');
 if(/drm/i.test(detail))return Error('YouTube reports that this media uses DRM.');
 if(/429|rate.limit/i.test(detail))return Error('YouTube rate limited the request. Try again later.');
 if(needsLogin(detail))return Error(authenticated?'The session expired or the account does not have access.':'An eligible account is required. Import your own cookies in YouTube settings.');
 if(/requested format/i.test(detail))return Error('That format is unavailable.');
 if(/ffmpeg|postprocessing/i.test(detail))return Error('FFmpeg could not process this media.');
 if(/unavailable|not available/i.test(detail))return Error('YouTube reports that this media is unavailable.');
 if(/timed out|unable to download webpage/i.test(detail))return Error('YouTube could not be reached. Check the connection.');
 if(error.code==='ENOSPC')return Error('There is not enough free space.');
 return error.safe===true?error:Error('yt-dlp could not complete the request.');
}

function subprocess(bin,args,{signal,line,timeout=30000,limit=8*1024*1024}={}) {
 return new Promise((resolve,reject)=>{
  if(signal?.aborted){reject(new DOMException('Cancelled','AbortError'));return;}
  const child=spawn(bin,args,{stdio:['ignore','pipe','pipe'],windowsHide:true,detached:process.platform!=='win32'});
  let stdout='',stderr='',rest='',failure,killTimer;
  function stop(){
   try{if(process.platform!=='win32'&&child.pid)process.kill(-child.pid,'SIGTERM');else child.kill();}
   catch{}
   killTimer=setTimeout(()=>{try{if(process.platform!=='win32'&&child.pid)process.kill(-child.pid,'SIGKILL');else child.kill('SIGKILL');}catch{}},2500);
   killTimer.unref();
  }
  const abort=()=>{failure=new DOMException('Cancelled','AbortError');stop();};
  const timer=setTimeout(()=>{failure=Object.assign(Error('Timeout'),{detail:'timed out'});stop();},timeout);
  signal?.addEventListener('abort',abort,{once:true});
  child.stdout.setEncoding('utf8').on('data',chunk=>{
   if(line){rest+=chunk;const rows=rest.split(/\r?\n/);rest=rows.pop();for(const row of rows)line(row);}
   else if((stdout+=chunk).length>limit){failure=Error('Response too large');stop();}
  });
  child.stderr.setEncoding('utf8').on('data',chunk=>{stderr=(stderr+chunk).slice(-16384);});
  child.on('error',error=>{failure=error;});
  child.on('close',code=>{
   clearTimeout(timer);clearTimeout(killTimer);signal?.removeEventListener('abort',abort);
   if(failure)reject(failure);else if(code!==0)reject(Object.assign(Error('Process failed'),{detail:stderr}));
   else resolve(stdout);
  });
 });
}

function readJson(file,fallback){try{return JSON.parse(fs.readFileSync(file,'utf8'));}catch{return fallback;}}
function privateWrite(file,contents){
 const pending=file+'.'+crypto.randomUUID()+'.tmp';
 try{fs.writeFileSync(pending,contents,{mode:0o600,flag:'wx'});fs.renameSync(pending,file);}
 finally{if(fs.existsSync(pending))fs.unlinkSync(pending);}
}
function rows(data){
 return (Array.isArray(data.entries)?data.entries:[data]).filter(item=>item&&videoId.test(item.id))
 .slice(0,60).map(item=>({id:item.id,title:text(item.track||item.title)||'Untitled video',artist:text(item.artist||item.channel||item.uploader),
  album:text(item.album),duration:Number(item.duration)||0,thumbnail:'https://i.ytimg.com/vi/'+item.id+'/mqdefault.jpg',url:watch(item.id),
  heights:[...new Set((item.formats||[]).filter(f=>f.vcodec!=='none'&&!f.has_drm&&heights.includes(f.height)).map(f=>f.height))].sort((a,b)=>a-b)}));
}

class YoutubeLocal {
 constructor({profile,music,videos,library,changed=()=>{},bin}){
  this.root=path.join(profile,'youtube-local');
  fs.mkdirSync(this.root,{recursive:true,mode:0o700});
  if(process.platform!=='win32')fs.chmodSync(this.root,0o700);
  this.paths={config:path.join(this.root,'settings.json'),cookies:path.join(this.root,'cookies.private'),jobs:path.join(this.root,'queue.json'),playlists:path.join(this.root,'playlists.json')};
  this.defaults={enabled:true,auth:false,label:'',lastAuth:0,audio:'mp3',bitrate:'320',container:'mkv',concurrency:1,delay:0,
   music:path.join(music,'Orbit Downloads'),video:path.join(videos,'Orbit Downloads')};
  this.config={...this.defaults,...readJson(this.paths.config,{})};
  this.jobs=readJson(this.paths.jobs,[]).map(job=>({...job,state:['running','converting'].includes(job.state)?'queued':job.state}));
  this.collections=readJson(this.paths.playlists,[]);
  this.library=library;this.changed=changed;this.binOverride=bin;
  this.active=new Map();this.controls=new Map();this.extracting=0;this.updating=false;this.shutdownSignal=new AbortController();
  for(const entry of fs.readdirSync(this.root,{withFileTypes:true})) {
   if(entry.isDirectory()&&entry.name.startsWith('auth-'))fs.rmSync(path.join(this.root,entry.name),{recursive:true});
  }
 }
 runtimeBinary(){
  const filename=process.platform==='win32'?'yt-dlp.exe':'yt-dlp';
  return this.binOverride||[path.join(this.root,filename),path.join(os.homedir(),'.local','bin',filename)]
   .find(file=>fs.existsSync(file))||filename;
 }
 async status(){
  const [version,ffmpeg,ffprobe]=await Promise.all([
   subprocess(this.runtimeBinary(),['--version'],{timeout:4000}).then(v=>text(v,80)).catch(()=>null),
   ...['ffmpeg','ffprobe'].map(bin=>subprocess(bin,['-version'],{timeout:4000}).then(()=>true).catch(()=>false))
  ]);
  return {...this.config,version,ffmpeg,ffprobe,hasCookies:fs.existsSync(this.paths.cookies)};
 }
 configure(values){
  const {enabled,auth,label,audio,bitrate,container,concurrency,delay}=values||{};
  if(typeof enabled==='boolean')this.config.enabled=enabled;
  if(typeof auth==='boolean')this.config.auth=auth;
  if(typeof label==='string')this.config.label=text(label,60);
  if(audioFormats.includes(audio))this.config.audio=audio;
  if(['128','192','256','320'].includes(bitrate))this.config.bitrate=bitrate;
  if(videoFormats.includes(container))this.config.container=container;
  if(Number.isInteger(concurrency)&&concurrency>=1&&concurrency<=3)this.config.concurrency=concurrency;
  if(Number.isInteger(delay)&&delay>=0&&delay<=120)this.config.delay=delay;
  this.persistConfig();this.pump();return true;
 }
 persistConfig(){privateWrite(this.paths.config,JSON.stringify(this.config));}
 importCookies(file){
  const handle=fs.openSync(file,'r');const buffer=Buffer.alloc(131073);
  try{const count=fs.readSync(handle,buffer,0,buffer.length,0); privateWrite(this.paths.cookies,filterCookies(buffer.subarray(0,count).toString('utf8')));}
  finally{fs.closeSync(handle);buffer.fill(0);}
  this.config.lastAuth=0;this.persistConfig();return true;
 }
 removeCookies(){
  if(fs.existsSync(this.paths.cookies))fs.unlinkSync(this.paths.cookies);
  this.config.auth=false;this.config.lastAuth=0;this.persistConfig();return true;
 }
 shutdown(){this.shutdownSignal.abort();}
 async execute(options,url,optionsForRequest={}){
  const signal=optionsForRequest.signal?AbortSignal.any([optionsForRequest.signal,this.shutdownSignal.signal]):this.shutdownSignal.signal;
  if(this.updating)throw Error('Wait for the runtime update to finish.');
  this.extracting++;
  try{return await this.runExtraction(options,url,{...optionsForRequest,signal});}
  finally{this.extracting--;}
 }
 async runExtraction(options,url,{signal,line,timeout,authenticate=true}={}){
  if(!this.config.enabled)throw Error('Enable yt-dlp in YouTube settings.');
  if(this.updating)throw Error('Wait for the runtime update to finish.');
  const commands=['--ignore-config','--socket-timeout','12','--retries','0','--extractor-retries','0',...options];
  const run=extra=>subprocess(this.runtimeBinary(),[...commands,...extra,'--',url],{signal,line,timeout});
  try{return await run([]);}catch(error){
   if(!authenticate||!this.config.auth||!needsLogin(error.detail||'')||!fs.existsSync(this.paths.cookies))throw safeFailure(error);
   const privateDir=await fsp.mkdtemp(path.join(this.root,'auth-'));
   try{
    const file=path.join(privateDir,'cookies.txt');
    await fsp.writeFile(file,await fsp.readFile(this.paths.cookies),{mode:0o600,flag:'wx'});
    const result=await run(['--cookies',file]).catch(failure=>{throw safeFailure(failure,true);});
    this.config.lastAuth=Date.now();this.persistConfig();return result;
   }finally{await fsp.rm(privateDir,{recursive:true,force:true});}
  }
 }
 async inspect(query,signal){
  const url=target(query),group=url.startsWith('ytsearch')||url.includes('/playlist?');
  const result=JSON.parse(await this.execute(['--dump-single-json','--skip-download',
   ...(group?['--flat-playlist','--playlist-end','60']:['--no-playlist'])],url,{signal}));
  return {title:text(result.title),entries:rows(result)};
 }
 async publicStream(id){
  if(!videoId.test(id))throw Error('Choose a YouTube video.');
  const item=JSON.parse(await this.execute(['--no-playlist','--dump-single-json','-f','best[ext=mp4][protocol=https]/best[ext=webm][protocol=https]'],watch(id),{authenticate:false}));
  const url=new URL(item.url);
  if(url.protocol!=='https:'||url.username||url.password||url.port||!url.hostname.endsWith('.googlevideo.com')||item.has_drm||
   Object.keys(item.http_headers||{}).some(key=>/^(cookie|authorization)$/i.test(key)))throw Error('No compatible public stream was returned.');
  return {url:url.href,title:text(item.title)};
 }
 async officialRelease(){
  const res=await fetch('https://api.github.com/repos/yt-dlp/yt-dlp/releases/latest',{signal:AbortSignal.timeout(11000)});
  if(!res.ok)throw Error('The official yt-dlp releases could not be checked.');
  const json=await res.json();
  return {version:text(json.tag_name,60),assets:json.assets||[]};
 }
 async update(install=true){
  if(this.updating||this.active.size||this.extracting)throw Error('Wait for active downloads to finish.');
  if(!install)return (await this.officialRelease()).version;
  const assetName={linux:{x64:'yt-dlp_linux',arm64:'yt-dlp_linux_aarch64'},darwin:{x64:'yt-dlp_macos',arm64:'yt-dlp_macos'},
   win32:{x64:'yt-dlp.exe',arm64:'yt-dlp_arm64.exe'}}[process.platform]?.[process.arch];
  if(!assetName)throw Error('The official runtime has no compatible package for this platform.');
  this.updating=true;
  const tmp=path.join(this.root,'runtime-'+crypto.randomUUID());
  try{
   const release=await this.officialRelease();
   const item=release.assets.find(asset=>asset.name===assetName);
   if(!item?.browser_download_url?.startsWith('https://github.com/yt-dlp/yt-dlp/releases/download/')||
      !/^sha256:[a-f0-9]{64}$/.test(item.digest||'')||item.size>70*1024*1024)throw Error('The official package could not be verified.');
   const response=await fetch(item.browser_download_url,{signal:AbortSignal.timeout(55000)});
   if(!response.ok||!response.body)throw Error('The official runtime download failed.');
   const digest=crypto.createHash('sha256');
   const file=await fsp.open(tmp,'wx',0o700);
   let size=0;
   try{for await(const block of response.body){size+=block.length;if(size>item.size)throw Error('Unexpected runtime size.');digest.update(block);await file.write(Buffer.from(block));}}finally{await file.close();}
   if(size!==item.size||'sha256:'+digest.digest('hex')!==item.digest)throw Error('Runtime checksum did not match.');
   await subprocess(tmp,['--version'],{timeout:10000});
   await fsp.rename(tmp,path.join(this.root,process.platform==='win32'?'yt-dlp.exe':'yt-dlp'));
   return release.version;
  }finally{await fsp.unlink(tmp).catch(()=>{});this.updating=false;this.pump();}
 }
 saveJobs(){privateWrite(this.paths.jobs,JSON.stringify(this.jobs));this.changed();}
 enqueue(entries,kind,options={}){
  if(!this.config.enabled)throw Error('Enable yt-dlp in YouTube settings.');
  if(!Array.isArray(entries)||!entries.length||entries.length>60||!['audio','video'].includes(kind))throw Error('Choose up to 60 media items.');
  const format=kind==='audio'?options.format||this.config.audio:options.format||this.config.container;
  const quality=kind==='audio'?String(options.quality||this.config.bitrate):String(options.quality||'best');
  if(kind==='audio'?(!audioFormats.includes(format)||!['128','192','256','320'].includes(quality)):
    (!videoFormats.includes(format)||!(quality==='best'||heights.includes(Number(quality)))))throw Error('Choose a supported format.');
  const ids=[];
  for(const entry of entries){
   if(!videoId.test(entry.id||''))throw Error('Invalid media identifier.');
   const id=kind+'-'+entry.id;
   ids.push(id);
   const previous=this.jobs.findIndex(job=>job.id===id);
   if(previous!==-1){
    const job=this.jobs[previous];
    if(job.state!=='complete'||fs.existsSync(path.join(job.folder,job.name)))continue;
    this.jobs.splice(previous,1);
   }
   this.jobs.push({id,videoId:entry.id,title:text(entry.title)||'YouTube media',kind,format,quality,state:'queued',done:0,
    folder:this.config[kind==='audio'?'music':'video']});
  }
  const playlist=text(options.playlist,160);
  if(kind==='audio'&&playlist&&!this.collections.some(item=>item.title===playlist&&JSON.stringify(item.ids)===JSON.stringify(ids))){
   this.collections.push({id:crypto.randomUUID(),title:playlist,ids:[...new Set(ids)]});
   this.saveCollections();
  }
  this.saveJobs();this.pump();return ids;
 }
 saveCollections(){privateWrite(this.paths.playlists,JSON.stringify(this.collections));}
 completeCollections(){
  const remaining=this.collections.filter(collection=>{
   const tracks=collection.ids.map(id=>this.jobs.find(job=>job.id===id&&job.state==='complete')?.mediaId);
   if(tracks.some(id=>!id))return true;
   try{this.library.savePlaylist({id:collection.id,name:collection.title,tracks});return false;}
   catch{return true;}
  });
  if(remaining.length!==this.collections.length){this.collections=remaining;this.saveCollections();this.onImported?.();}
 }
 async completed(id){
  for(let waitCount=0;waitCount<1800;waitCount++){
   const job=this.jobs.find(item=>item.id===id);
   if(job?.state==='complete')return job;
   if(!job||['cancelled','paused','failed'].includes(job.state))throw Error(job?.problem||'Check this download in YouTube settings.');
   await wait(1000);
  }
  throw Error('The download is still queued. Check it in YouTube settings.');
 }
 control(id,state){
  const job=this.jobs.find(item=>item.id===id);
  if(!job||job.state==='complete'||!['paused','cancelled','queued'].includes(state))return false;
  if(state==='queued'&&this.active.has(id))throw Error('Wait for the active transfer to stop.');
  job.state=state;job.problem='';if(state!=='queued')this.controls.get(id)?.abort();
  this.saveJobs();this.pump();return true;
 }
 pump(){
  if(this.updating||!this.config.enabled||this.shutdownSignal.signal.aborted)return;
  this.completeCollections();
  while(this.active.size<this.config.concurrency){
   const job=this.jobs.find(item=>item.state==='queued'&&!this.active.has(item.id));
   if(!job)return;
   const abort=new AbortController();
   this.controls.set(job.id,abort);
   job.state='running';this.saveJobs();
   const task=this.download(job,abort.signal).catch(error=>{
    if(job.state==='running'||job.state==='converting'){
     job.state=this.shutdownSignal.signal.aborted?'queued':'failed';
     job.problem=this.shutdownSignal.signal.aborted?'':error.code?safeFailure(error).message:text(error.message,210);
    }
   }).finally(async()=>{
    this.saveJobs();
    if(this.config.delay)await wait(this.config.delay*1000);
    this.active.delete(job.id);this.controls.delete(job.id);this.pump();
   });
   this.active.set(job.id,task);
  }
 }
 async download(job,signal,fixtureUrl){
  if(fixtureUrl&&!/^http:\/\/127\.0\.0\.1:\d+\/fixture\.mp4$/.test(fixtureUrl))throw Error('Invalid local test fixture.');
  const {ffmpeg,ffprobe}=await this.status();
  if(!ffmpeg||!ffprobe)throw Error('Install FFmpeg and FFprobe before downloading.');
  await fsp.mkdir(job.folder,{recursive:true});
  const scratch=await fsp.mkdtemp(path.join(job.folder,'.orbit-ytdlp-'));
  try{
   const format=job.format,quality=job.quality,audio=job.kind==='audio';
   const args=['--no-playlist','--no-overwrites','--embed-metadata','--embed-thumbnail','--max-filesize','2G','--newline','--progress',
    '--progress-template','download:orbit:%(progress.downloaded_bytes)s|%(progress.total_bytes,progress.total_bytes_estimate)s|%(progress.speed)s',
    '-o',path.join(scratch,'media.%(ext)s')];
   if(audio){
    args.push('-f',format==='original'?'bestaudio[ext=m4a]/bestaudio[ext=webm]':'bestaudio/best');
    if(format!=='original')args.push('--extract-audio','--audio-format',format,...(format==='mp3'?['--audio-quality',quality+'K']:[]));
   }else{
    const h=quality==='best'?'':'[height='+quality+']',c=format==='mp4'?'[ext=mp4]':'';
    args.push('-f','bestvideo'+h+c+'+'+(c?'bestaudio[ext=m4a]':'bestaudio')+'/best'+h+c);
    if(format!=='original')args.push('--merge-output-format',format,'--remux-video',format);
   }
   let last=0;
   await this.execute(args,fixtureUrl||watch(job.videoId),{signal,authenticate:!fixtureUrl,timeout:7200000,line:line=>{
    if(signal.aborted)return;
    if(line.startsWith('orbit:')&&Date.now()-last>=900){
     [job.done,job.total,job.speed]=line.slice(6).split('|').map(n=>Number(n)||0);last=Date.now();this.saveJobs();
    }else if(line.startsWith('[Merger]')||line.startsWith('[ExtractAudio]')||line.startsWith('[Metadata]')){
     if(job.state!=='converting'){job.state='converting';this.saveJobs();}
    }
   }});
   signal.throwIfAborted();
   const media=(await fsp.readdir(scratch)).filter(name=>/^media\.(mp3|m4a|wav|flac|mp4|mkv|webm|ogg|opus)$/.test(name));
   if(media.length!==1)throw Error('yt-dlp did not create a complete media file.');
   const source=path.join(scratch,media[0]);
   const probe=JSON.parse(await subprocess('ffprobe',['-v','error','-show_streams','-show_format','-of','json',source],{signal}));
   if(!(Number(probe.format?.duration)>0)||!probe.streams?.some(stream=>audio?stream.codec_type==='audio':
     stream.codec_type==='video'&&!stream.disposition?.attached_pic))throw Error('FFprobe could not verify the expected media.');
   signal.throwIfAborted();
   const name=text(job.title,100).replace(/[<>:"/\\|?*]/g,'_')+' ['+job.videoId+']'+path.extname(source);
   const final=path.join(job.folder,name);
   try{await fsp.link(source,final);}catch(error){if(error.code!=='EEXIST')throw error;throw Error('A file with this name already exists. Existing files were preserved.');}
   const imported=await this.library.importFiles([final],undefined,audio?'music':'video',audio&&path.extname(final)==='.webm');
   if(!imported.added&&!imported.existing)throw Error('The completed file was saved but could not be indexed.');
   const canonical=await fsp.realpath(final);
   const registered=this.library.db.prepare('SELECT id FROM media WHERE path=?').get(canonical);
   if(registered){
    job.mediaId=registered.id;
    const tags=Object.fromEntries(Object.entries(probe.format.tags||{}).map(([key,value])=>[key.toLowerCase(),value]));
    this.library.enrich(registered.id,{title:text(tags.title)||job.title,artist:text(tags.artist),album:text(tags.album),
     albumArtist:text(tags.album_artist),year:text(tags.date||tags.year,4),track:text(tags.track,12),
     duration:Number(probe.format.duration),source:watch(job.videoId)});
   }
   this.onImported?.();
   job.name=name;job.done=job.total=(await fsp.stat(final)).size;job.speed=0;job.state='complete';job.imported=imported;
  }finally{await fsp.rm(scratch,{recursive:true,force:true});}
 }
}
module.exports={YoutubeLocal,target,filterCookies,needsLogin,subprocess};
