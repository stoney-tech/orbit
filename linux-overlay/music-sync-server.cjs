const {constants, promises: fs}=require('node:fs');
const {createHash, randomBytes}=require('node:crypto');
const {pipeline}=require('node:stream/promises');
const path=require('node:path');
const {youtubeJobsRoute}=require('./music-sync-youtube.cjs');

const formats={mp3:'audio/mpeg',m4a:'audio/mp4',flac:'audio/flac',wav:'audio/wav',ogg:'audio/ogg',opus:'audio/ogg',aac:'audio/aac'};
const mediaId=/^[a-f0-9-]{36}$/i;
const maximumTrackBytes=1024*1024*1024;
const text=value=>String(value??'').replace(/[\u0000-\u001f\u007f-\u009f]/g,'').trim().slice(0,240);
const format=file=>path.extname(file).slice(1).toLowerCase();
const version=(size,mtime)=>createHash('sha256').update(size+':'+Math.round(mtime)).digest('hex');

async function pairBody(req) {
 const parts=[];
 let size=0;
 for await(const chunk of req){
  size+=chunk.length;
  if(size>2048)throw Error('Pairing information is too large');
  parts.push(chunk);
 }
 return JSON.parse(Buffer.concat(parts).toString('utf8'));
}

function musicSyncRoutes(library,{youtubeJobs=()=>null}={}){
 const epoch=randomBytes(12).toString('hex');
 let generation=0;
 const listeners=new Set();
 let changeTimer;
 const revision=()=>epoch+'-'+generation;
 const catalogue=library.db.prepare(
  "SELECT id,path,mtime,size FROM media WHERE kind='music' AND source_id IS NOT NULL AND missing=0 AND id>? ORDER BY id LIMIT 101");
 const lookup=library.db.prepare(
  "SELECT path,mtime,size FROM media WHERE id=? AND kind='music' AND source_id IS NOT NULL AND missing=0");

 function changed(){
  clearTimeout(changeTimer);
  changeTimer=setTimeout(()=>{
   generation++;
   for(const send of listeners)send();
  },150);
  changeTimer.unref();
 }
 function list(after){
  const rows=catalogue.all(after);
  const items=rows.slice(0,100).map(row=>{
   const encoding=format(row.path);
   if(!Object.hasOwn(formats,encoding)||row.size<=0||row.size>maximumTrackBytes)return null;
   const metadata=library.describe(row.id);
   if(!metadata)return null;
   const name=text(path.basename(row.path));
   return {id:row.id,title:text(metadata.title)||name,artist:text(metadata.artist),album:text(metadata.album),
    name,format:encoding,size:row.size,version:version(row.size,row.mtime)};
  }).filter(Boolean);
  return {items,next:rows.length>100?rows[99].id:null,revision:revision()};
 }

 async function download(req,res,{json,authorization,active},device,token,id,expected){
  const row=lookup.get(id);
  if(!row||!Object.hasOwn(formats,format(row.path))||row.size<=0||row.size>maximumTrackBytes){
   return json(404,{message:'Music file unavailable.'});
  }
  if(expected!==version(row.size,row.mtime))return json(409,{message:'The file changed. Check the library again.'});
  let handle;
  let entry;
  try{
   const real=await fs.realpath(row.path);
   if(real!==row.path)return json(404,{message:'Music file unavailable.'});
   handle=await fs.open(real,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
   const stat=await handle.stat();
   if(!stat.isFile()||await fs.realpath('/proc/self/fd/'+handle.fd)!==real){
    return json(404,{message:'Music file unavailable.'});
   }
   if(stat.size!==row.size||version(stat.size,stat.mtimeMs)!==expected){
    changed();
    return json(409,{message:'The file changed. Rescan the desktop library.'});
   }
   if(!authorization.authenticate(token))return json(401,{message:'Pair the tablet again.'});
   if(res.destroyed)return;
   if([...active].filter(value=>value.kind==='music'&&value.deviceId===device.id).length>=3){
    return json(429,{message:'Too many open transfers.'});
   }
   entry={deviceId:device.id,res,kind:'music',started:Date.now(),bytes:0};
   active.add(entry);
   res.writeHead(200,{'Content-Type':formats[format(real)],'Content-Length':stat.size,ETag:'"'+expected+'"',
    'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'});
   await pipeline(handle.createReadStream({autoClose:false,start:0,end:stat.size-1}),res);
  }catch{
   if(!res.headersSent&&!res.destroyed)json(404,{message:'Music file unavailable.'});
   else res.destroy();
  }finally{
   if(entry)active.delete(entry);
   await handle?.close().catch(()=>{});
  }
 }

 async function route(req,res,{json,authorization,active}){
  const url=new URL(req.url,'https://localhost');
  if(url.pathname==='/api/v1/pair/complete'&&req.method==='POST'){
   if(!req.socket.encrypted)return json(426,{message:'Encrypted connection required.'});
   try{
    const {code,name}=await pairBody(req);
    return json(200,authorization.complete({code,name,secure:true,peer:req.socket.remoteAddress}));
   }catch(error){return json(error.status||400,{message:'Pairing failed. Check the computer code.'});}
  }
  const jobs=url.pathname===youtubeJobsRoute?youtubeJobs():null;
  if(!jobs&&req.method!=='GET')return json(405,{message:'Music sync uses read-only requests.'});
  const token=/^Bearer ([A-Za-z0-9_-]{43})$/.exec(req.headers.authorization||'')?.[1];
  const device=authorization.authenticate(token);
  if(!device)return json(401,{message:'Pair the tablet again.'});
  if(jobs){
   if(url.search)return json(400,{message:'Use the YouTube downloads endpoint without query parameters.'});
   return jobs.route(req,res,{json,authorization},device.id,token);
  }
  if(url.pathname==='/api/v1/music/changes'){
   const after=url.searchParams.get('after');
   if(after!==revision())return json(200,{revision:revision()});
   if([...active].some(value=>value.kind==='events'&&value.deviceId===device.id)){
    return json(429,{message:'A music listener is already connected.'});
   }
   const entry={deviceId:device.id,res,kind:'events'};
   active.add(entry);
   const send=()=>{
    if(!res.destroyed&&authorization.authenticate(token))json(200,{revision:revision()});
    else res.destroy();
   };
   const timer=setTimeout(send,20000);
   listeners.add(send);
   res.once('close',()=>{clearTimeout(timer);listeners.delete(send);active.delete(entry);});
   return;
  }
  if(url.pathname==='/api/v1/music/tracks'){
   const cursor=url.searchParams.get('after')||'';
   const expected=url.searchParams.get('revision');
   if(expected&&expected!==revision())return json(409,{message:'Music changed. Check again.'});
   if(cursor&&!mediaId.test(cursor))return json(400,{message:'Invalid music page.'});
   return json(200,list(cursor));
  }
  const match=/^\/api\/v1\/music\/tracks\/([a-f0-9-]{36})\/download$/i.exec(url.pathname);
  if(match)return download(req,res,{json,authorization,active},device,token,match[1],url.searchParams.get('version'));
  return json(404,{message:'Music resource unavailable.'});
 }
 return {route,changed};
}

module.exports={musicSyncRoutes};
