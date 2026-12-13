const fs = require('node:fs');
const path = require('node:path');
const {spawn} = require('node:child_process');
const {createHash, randomUUID} = require('node:crypto');

const digest = value => createHash('sha256').update(value).digest('hex');
const scripts = ['orbit_extras_worker.py','orbit_playback_context.py','orbit_subtitles.py',
 'orbit_skip_markers.py','orbit_anime_episodes.json'];
const unavailable = {status:'unavailable'};

function playbackExtras({app, safeStorage, dialog, win}) {
 const directory = path.join(app.getPath('userData'),'playback-extras');
 const cache = path.join(directory,'subtitles');
 function read(name, fallback) {
  try { return JSON.parse(fs.readFileSync(path.join(directory,name), 'utf8')); } catch { return fallback; }
 }
 function save(name, value) {
  fs.mkdirSync(directory,{recursive:true,mode:0o700});
  const target = path.join(directory,name);
  const temp = target+'.'+randomUUID()+'.tmp';
  fs.writeFileSync(temp,JSON.stringify(value),{mode:0o600});
  fs.renameSync(temp,target);
 }
 function encryption() {
  return safeStorage.isEncryptionAvailable() && safeStorage.getSelectedStorageBackend?.() !== 'basic_text';
 }
 function credentials() {
  if(!encryption())return {};
  const value = read('opensubtitles.enc',null);
  return value ? JSON.parse(safeStorage.decryptString(Buffer.from(value,'base64'))) : {};
 }
 function preferences() {
  return {enabled:false,automatic:false,embedded:true,languages:[],sdh:'include',forced:'include',
   ...read('subtitle-preferences.json',{})};
 }
 function status() {
  const prefs=preferences();
  const saved=(()=>{try{return credentials()}catch{return {}}})();
  return {prefs,signedIn:!!saved.token,configured:!!saved.key,
   ...(prefs.enabled ? saved.key ? read('subtitle-status.json',{status:'ready'}) : {status:'configuration'} : {status:'disabled'})};
 }
 let staged=false;
 function run(operation, data, signal) {
  if(signal?.aborted)return Promise.resolve(unavailable);
  if(!staged) {
   fs.mkdirSync(directory,{recursive:true,mode:0o700});
   for(const name of scripts){
    const bundled=path.join(__dirname,'playback-extras',name);
    fs.writeFileSync(path.join(directory,name),fs.readFileSync(bundled),{mode:0o600});
   }
   staged=true;
  }
  return new Promise(resolve=>{
   const child=spawn('/usr/bin/python3',['-I','-B','-S','-c',
    'import runpy,sys; sys.path.insert(0,sys.argv[1]); runpy.run_module("orbit_extras_worker",run_name="__main__")',directory],
   {stdio:['pipe','pipe','ignore']});
   let buffer='',settled=false;
   const cancel=()=>child.kill('SIGKILL');
   const timer=setTimeout(cancel,25_000);
   const finish=result=>{
    if(settled)return;
    settled=true;
    clearTimeout(timer); signal?.removeEventListener('abort',cancel);
    resolve(result);
   };
   signal?.addEventListener('abort',cancel,{once:true});
   child.on('error',()=>finish(unavailable));
   child.stdin.on('error',()=>{});
   child.stdin.end(JSON.stringify({...data,operation,version:app.getVersion(),cache}));
   child.stdout.setEncoding('utf8').on('data',text=>{
    buffer+=text;
    if(buffer.length>65536)cancel();
   });
   child.on('close',code=>{
    try{finish(!code&&!signal?.aborted?JSON.parse(buffer):unavailable);}catch{finish(unavailable);}
   });
  }).catch(()=>unavailable);
 }
 let configuring=false;
 async function configure(args) {
  const value=args.prefs??{};
  const prefs={
   enabled:value.enabled===true, automatic:value.automatic===true, embedded:value.embedded!==false,
   languages:(Array.isArray(value.languages)?value.languages:[]).slice(0,12).filter(code=>typeof code==='string'&&/^[a-z]{2,3}(-[a-z0-9]{2,8})?$/.test(code)),
   sdh:['include','prefer','exclude'].includes(value.sdh)?value.sdh:'include',
   forced:['include','prefer','exclude','only'].includes(value.forced)?value.forced:'include',
  };
  if(!args.test){save('subtitle-preferences.json',prefs);return status();}
  if(configuring)return {status:'busy'};
  if(!encryption())return {status:'secure_storage'};
  const key=typeof args.key==='string'?args.key.trim().slice(0,128):'';
  const config=key?{key}:credentials();
  const username=typeof args.username==='string'?args.username.trim().slice(0,128):'';
  const password=typeof args.password==='string'?args.password.slice(0,512):'';
  if(!!username!==!!password)return {status:'sign_in'};
  configuring=true;
  try {
   const result=await run(username?'subtitle-login':'subtitle-test',{config,username,password});
   const {status:state,allowance}=result;
   if(state==='ready'){
    if(result.token)Object.assign(config,{token:result.token,host:result.host});
    save('opensubtitles.enc',safeStorage.encryptString(JSON.stringify(config)).toString('base64'));
    save('subtitle-preferences.json',{...prefs,enabled:true});
   }
   save('subtitle-status.json',{status:state,allowance});
   return {status:state,allowance};
  } finally {configuring=false;}
 }
 function session(context, localVideo, tracks, send, notify) {
  const lifecycle=new AbortController();
  const fileKey=context.file;
  let revision=0, attempted=false, pending=false, rateUntil=0, lastTrack=null, cacheRead=false;
  let choices=[], files=[], feedback=null;
  let timing;
  function publish(){if(!lifecycle.signal.aborted)notify();}
  function choose(id) {
   revision++;attempted=true;
   send(['set_property','sid',id]);
  }
  function trackKey() {
   const track=tracks().find(item=>item.type==='sub'&&item.selected);
   if(!track)return null;
   return fileKey+':'+(track.external&&typeof track['external-filename']==='string'?
    path.basename(track['external-filename']):'embedded-'+track.id);
  }
  function delay(){const key=trackKey();return key?(timing??=read('timing.json',{}))[key]??0:0;}
  function adjust(value){
   const key=trackKey();
   if(!key||!Number.isInteger(value)||Math.abs(value)>100)return false;
   timing??=read('timing.json',{});
   delete timing[key];timing[key]=value;
   save('timing.json',Object.fromEntries(Object.entries(timing).slice(-256)));
   send(['set_property','sub-delay',value/10]);
   return true;
  }
  function attach(result, expected, selectedLanguage, label){
   if(lifecycle.signal.aborted||revision!==expected||typeof result.path!=='string'||
      path.dirname(result.path)!==cache||!fs.existsSync(result.path))return;
   const current=tracks().find(t=>t.type==='sub'&&t['external-filename']===result.path);
   if(current)send(['set_property','sid',current.id]);
   else send(['sub-add',result.path,'select',label,selectedLanguage]);
  }
  function updateFile(file){
   files=[file,...files.filter(previous=>previous.path!==file.path)];
  }
  async function operation(name, params, show=true) {
   if(lifecycle.signal.aborted||pending)return unavailable;
   if(Date.now()<rateUntil&&name!=='subtitle-cache'){
    if(show){feedback={status:'rate_limited'};publish();}
    return {status:'rate_limited'};
   }
   pending=true;
   if(show)feedback={status:name==='subtitle-search'?'searching':'loading'};
   publish();
   let result;
   try { result=await run(name,{context,config:credentials(),localVideo,...params},lifecycle.signal); }
   catch { result=unavailable; }
   pending=false;
   if(lifecycle.signal.aborted)return unavailable;
   if(result.status==='rate_limited')rateUntil=Date.now()+Math.min(86400,result.retryAfter??60)*1000;
   if(result.allowance)save('subtitle-status.json',{status:result.status,allowance:result.allowance});
   if(show)feedback=result.status==='ready'&&!result.allowance?null:{status:result.status,allowance:result.allowance};
   return result;
  }
  async function list(){
   if(cacheRead||pending)return;
   cacheRead=true;
   const result=await operation('subtitle-cache',{},false);
   files=Array.isArray(result.files)?result.files:[];
   publish();
  }
  async function download(choice, expected=++revision, show=true){
   attempted=true;
   const result=await operation('subtitle-download',{id:choice.id,language:choice.language},show);
   if(result.status==='ready'){
    updateFile({...result,provider:'os',language:choice.language});
    attach(result,expected,choice.language,'OpenSubtitles');
   }
   publish();
  }
  async function find(automatic=false) {
   const prefs=preferences();
   if(!prefs.enabled){if(!automatic){feedback={status:'disabled'};publish();}return;}
   const expected=revision;
   const result=await operation('subtitle-search',{preferences:prefs},!automatic);
   choices=Array.isArray(result.choices)?result.choices:[];
   if(!automatic&&result.status==='ready'&&!choices.length)feedback={status:'empty'};
   publish();
   if(automatic&&expected===revision&&prefs.languages.length){
    const best=choices.find(row=>row.match==='release'||row.match==='hash');
    if(best)await download(best,expected,false);
   }
  }
  async function pick(){
   if(pending)return;
   attempted=true;
   const expected=++revision;
   const pick=await dialog.showOpenDialog(win,{properties:['openFile'],filters:[{name:'Subtitle files',extensions:['srt','vtt','ass','ssa']}]});
   if(pick.canceled||lifecycle.signal.aborted||expected!==revision)return;
   const input=pick.filePaths[0];
   const result=await operation('subtitle-import',{input,format:path.extname(input).slice(1).toLowerCase()});
   if(result.status==='ready'){
    updateFile({...result,provider:'local',language:'und'});
    attach(result,expected,'und','Local subtitle');
   }
   publish();
  }
  async function prepared(){
   const key=trackKey();
   if(key!==lastTrack){lastTrack=key;send(['set_property','sub-delay',delay()/10]);}
   if(attempted||pending)return;
   const prefs=preferences();
   if(!prefs.enabled||!prefs.automatic||!prefs.languages.length)return;
   attempted=true;
   if(prefs.embedded&&prefs.forced!=='only'){
    const aliases=Object.fromEntries(['en:eng','ja:jpn','es:spa','fr:fra','de:deu','ko:kor','zh:zho','pt:por'].map(pair=>pair.split(':')));
    for(const desired of prefs.languages){
     const found=tracks().find(track=>track.type==='sub'&&!track.external&&[desired,aliases[desired]].filter(Boolean).includes(track.lang));
     if(found){if(!found.selected)choose(found.id);return;}
    }
   }
   const expected=revision;
   await list();
   if(expected!==revision||lifecycle.signal.aborted)return;
   const cached=prefs.forced==='only'||prefs.sdh==='exclude'?null:
    prefs.languages.map(lang=>files.find(item=>item.language===lang)).find(Boolean);
   if(cached)attach(cached,expected,cached.language,'OpenSubtitles');
   else await find(true);
  }
  const actions={
   subtitleList:list, subtitleFind:()=>find(), subtitleImport:pick,
   subtitleDownload:id=>{const choice=choices.find(row=>row.id===id);return choice&&download(choice);},
   subtitleCached:index=>{const file=files[index];if(file){attempted=true;attach(file,++revision,file.language,file.provider==='os'?'OpenSubtitles':'Local subtitle');}},
   subtitleTiming:adjust,
  };
  return {close:()=>lifecycle.abort(),choose,prepared,actions,
   snapshot:()=>({feedback,pending,choices,delay:delay(),files:files.map(({language,provider})=>({language,provider}))})};
 }
 return {status,configure,session,run};
}

function releaseContext(id, identity, url, reference, season, episode) {
 const localVideo=typeof url==='string'&&path.isAbsolute(url)?url:null;
 let release=localVideo?path.basename(localVideo):'';
 // Some direct HTTP files expose a release name in the path. Signed query strings stay local.
 if(!release&&typeof url==='string'){
  try {
   const name=decodeURIComponent(new URL(url).pathname.split('/').pop());
   if(/\.(?:mkv|mp4|avi|webm)$/i.test(name))release=name;
  } catch {}
 }
 const subject=identity??{};
 return {localVideo,context:{session:id,file:digest(JSON.stringify([reference||url,subject.imdb,subject.tmdb,season,episode])),
  imdb:subject.imdb,tmdb:subject.tmdb,season:season??subject.season,episode:episode??subject.episode,release}};
}
module.exports={playbackExtras,releaseContext};
