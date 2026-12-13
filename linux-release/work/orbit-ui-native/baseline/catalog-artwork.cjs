const fs=require('node:fs/promises');
const {createReadStream}=require('node:fs');
const {createGunzip}=require('node:zlib');
const {createInterface}=require('node:readline');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {DatabaseSync}=require('node:sqlite');
const execFile=require('node:util').promisify(require('node:child_process').execFile);

const artworkLimit=8*1024*1024;
const week=7*86400000;
const validIMDb=/^tt\d{7,12}$/;
const digest=value=>createHash('sha256').update(value).digest('hex');
const wikiAgent='OrbitMedia/1.5 (personal Linux media catalog)';
const wikiApi=(host,fields)=>'https://'+host+'/w/api.php?'+new URLSearchParams({...fields,format:'json'});
const artUrl=key=>'orbit-local://artwork/'+key;
const safeText=value=>typeof value==='string'?value.replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim().slice(0,2000):'';

function openArtwork({folder,nativeImage,download=globalThis.fetch}){
 const cache=path.join(folder,'catalog-artwork');
 const db=new DatabaseSync(path.join(folder,'catalog-artwork.sqlite'));
 db.exec(`PRAGMA journal_mode=WAL;
 CREATE TABLE IF NOT EXISTS catalog_art(id TEXT PRIMARY KEY, image TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS imdb_primary_images(id TEXT PRIMARY KEY,url TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS tv_catalog_poster(id TEXT PRIMARY KEY,poster TEXT,fetched INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS online_posters(id TEXT PRIMARY KEY,poster TEXT,source TEXT,fetched INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS tv_details(id TEXT PRIMARY KEY, data TEXT NOT NULL, fetched INTEGER NOT NULL);`);
 const signal=new AbortController();
 const pending=new Map();
 const pendingPosters=new Map();
 const onlineQueue=new Map();
 const jobs=[];
 let activeJobs=0,commonsRetryAfter=0;
 function pump(){
  while(activeJobs<3&&jobs.length&&!signal.signal.aborted){
   activeJobs++;
   jobs.shift()();
  }
 }
 const onlinePoster=db.prepare('SELECT poster,source,fetched FROM online_posters WHERE id=?');
 const saveOnlinePoster=db.prepare('INSERT OR REPLACE INTO online_posters VALUES (?,?,?,?)');
 function poster(id){
  const custom=db.prepare('SELECT image FROM catalog_art WHERE id=?').get(id);
  if(custom)return artUrl(custom.image);
  if(db.prepare('SELECT 1 FROM imdb_primary_images WHERE id=?').get(id))return 'orbit-local://artwork/imdb/'+id;
  const cached=db.prepare('SELECT data FROM tv_details WHERE id=?').get(id);
  const detailPoster=cached?JSON.parse(cached.data)?.poster:undefined;
  const online=onlinePoster.get(id)?.poster;
  if(online)return online;
  return detailPoster??db.prepare('SELECT poster FROM tv_catalog_poster WHERE id=?').get(id)?.poster??undefined;
 }
 async function writeImage(key,bytes,width){
  if(bytes.length>artworkLimit)throw Error('Choose an image smaller than 8 MB');
  const image=nativeImage.createFromBuffer(bytes);
  if(image.isEmpty())throw Error('Choose a supported image');
  const scaled=image.getSize().width>width?image.resize({width,quality:'good'}):image;
  await fs.mkdir(cache,{recursive:true,mode:0o700});
  await fs.writeFile(path.join(cache,key+'.jpg'),scaled.toJPEG(86),{mode:0o600,flag:'wx'}).catch(error=>{if(error.code!=='EEXIST')throw error;});
  return artUrl(key);
 }
 async function setPoster(id,file){
  const stat=await fs.stat(file);
  if(!stat.isFile()||stat.size>artworkLimit)throw Error('Choose an image smaller than 8 MB');
  const data=await fs.readFile(file);
  const key=digest(data);
  const url=await writeImage(key,data,720);
  db.prepare('INSERT OR REPLACE INTO catalog_art VALUES (?,?)').run(id,key);
  return url;
 }
 async function localPoster(id,file,ffmpeg){
  const existing=poster(id);
  if(existing)return existing;
  const stat=await fs.stat(file);
  if(!stat.isFile())return null;
  const {stdout}=await execFile(ffmpeg,['-v','error','-ss','3','-i',file,'-map','0:v:0','-frames:v','1','-vf','scale=480:-2','-f','image2pipe','-c:v','mjpeg','pipe:1'],{encoding:'buffer',timeout:15000,maxBuffer:artworkLimit,signal:signal.signal});
  if(!stdout.length)return null;
  const key=digest(stdout);
  const url=await writeImage(key,stdout,480);
  signal.signal.throwIfAborted();
  db.prepare('INSERT OR IGNORE INTO catalog_art VALUES (?,?)').run(id,key);
  return poster(id)??url;
 }
 async function getBytes(url,allowedHost,limit,allowRedirect=true){
  const target=new URL(url);
  if(target.protocol!=='https:'||target.hostname!==allowedHost)throw Error('Unsupported artwork host');
  const response=await download(target,{signal:AbortSignal.any([signal.signal,AbortSignal.timeout(15000)]),redirect:'manual',credentials:'omit',headers:['www.wikidata.org','commons.wikimedia.org','upload.wikimedia.org','thumb.wikimedia.org'].includes(allowedHost)?{'User-Agent':wikiAgent}:undefined});
  if(response.status===404)return null;
  if(response.status===301&&allowRedirect){
   const redirect=new URL(response.headers.get('location'),target);
   if(redirect.protocol!=='https:'||redirect.hostname!==allowedHost||!/^\/shows\/\d+$/.test(redirect.pathname))throw Error('Unexpected TVmaze redirect');
   return getBytes(redirect,allowedHost,limit,false);
  }
  if(!response.ok||!response.body)throw Error('Artwork service is temporarily unavailable');
  const buffers=[];
  let size=0;
  for await(const chunk of response.body){
   size+=chunk.length;
   if(size>limit)throw Error('Artwork response is too large');
   buffers.push(Buffer.from(chunk));
  }
  return Buffer.concat(buffers);
 }
 async function cacheRemoteImage(url,host){
  if(!url)return;
  const key=digest(url);
  if(await fs.stat(path.join(cache,key+'.jpg')).catch(()=>null))return artUrl(key);
  const bytes=await getBytes(url,host,artworkLimit);
  return bytes?writeImage(key,bytes,480):undefined;
 }
 const imageFromTVmaze=url=>cacheRemoteImage(url,'static.tvmaze.com');
 async function wikiJSON(host,fields){
  const bytes=await getBytes(wikiApi(host,fields),host,2*1024*1024);
  return bytes?JSON.parse(bytes):null;
 }
 async function commonsPoster(id){
  const match=await wikiJSON('www.wikidata.org',{action:'query',list:'search',srnamespace:'0',srlimit:'2',
   srsearch:'haswbstatement:P345='+id+' haswbstatement:P3383'});
  const items=match?.query?.search;
  if(items?.length!==1||!/^Q\d+$/.test(items[0].title))return;
  const entity=await wikiJSON('www.wikidata.org',{action:'wbgetentities',ids:items[0].title,props:'claims'});
  const claims=entity?.entities?.[items[0].title]?.claims;
  const values=key=>claims?.[key]?.filter(claim=>claim.rank!=='deprecated').map(claim=>claim.mainsnak?.datavalue?.value)??[];
  if(!values('P345').includes(id))return;
  const file=values('P3383').find(name=>typeof name==='string'&&/\.(?:jpe?g|png|webp)$/i.test(name));
  if(!file)return;
  const data=await wikiJSON('commons.wikimedia.org',{action:'query',prop:'imageinfo',iiprop:'url|extmetadata|size',
   iiurlwidth:'500',formatversion:'2',titles:'File:'+file});
  const image=data?.query?.pages?.[0]?.imageinfo?.[0];
  const license=image?.extmetadata?.LicenseShortName?.value;
  if(!['Public domain','CC0'].includes(license))return;
  const url=image.thumburl??image.url;
  if(!url)return;
  const host=new URL(url).hostname;
  if(!['upload.wikimedia.org','thumb.wikimedia.org'].includes(host))return;
  return cacheRemoteImage(url,host);
 }
 function resolveOnline(id,type,tmdb){
  if(!validIMDb.test(id))return Promise.resolve(null);
  const current=poster(id);
  if(current)return Promise.resolve(current);
  if(onlineQueue.has(id))return onlineQueue.get(id);
  const task=new Promise((resolve,reject)=>jobs.push(()=>{
   (async()=>{
    await tmdb.lookup(id,type).catch(()=>false);
    signal.signal.throwIfAborted();
    const tmdbUrl=tmdb.poster(id);
    if(tmdbUrl){
     const url=await cacheRemoteImage(tmdbUrl,'image.tmdb.org').catch(()=>undefined);
     signal.signal.throwIfAborted();
     if(url){saveOnlinePoster.run(id,url,'TMDB',Date.now());return url;}
    }
    if(type==='tv')return tvPoster(id);
    const saved=onlinePoster.get(id);
    if((saved&&Date.now()-saved.fetched<week)||Date.now()<commonsRetryAfter)return null;
    let url;
    try{url=await commonsPoster(id);}catch(error){commonsRetryAfter=Date.now()+60000;throw error;}
    signal.signal.throwIfAborted();
    saveOnlinePoster.run(id,url??null,url?'Wikimedia Commons':null,Date.now());
    return url??null;
   })().then(resolve,reject).finally(()=>{
    activeJobs--;
    onlineQueue.delete(id);
    pump();
   });
  }));
  onlineQueue.set(id,task);
  pump();
  return task;
 }
 function refreshOnline(id,type,tmdb){
  if(!validIMDb.test(id))return Promise.resolve(false);
  const saved=onlinePoster.get(id);
  if(!saved?.poster||saved.source!=='TMDB'||Date.now()-saved.fetched<2*week)return Promise.resolve(false);
  if(onlineQueue.has('refresh:'+id))return onlineQueue.get('refresh:'+id);
  const task=new Promise((resolve,reject)=>jobs.push(()=>{
   (async()=>{
    await tmdb.lookup(id,type);
    signal.signal.throwIfAborted();
    const source=tmdb.poster(id);
    if(!source)return false;
    const url=await cacheRemoteImage(source,'image.tmdb.org');
    signal.signal.throwIfAborted();
    if(!url)return false;
    saveOnlinePoster.run(id,url,'TMDB',Date.now());
    return saved.poster!==url;
   })().then(resolve,reject).finally(()=>{
    activeJobs--;onlineQueue.delete('refresh:'+id);pump();
   });
  }));
  onlineQueue.set('refresh:'+id,task);
  pump();
  return task;
 }
 function tvPoster(imdbId){
  if(!validIMDb.test(imdbId))return Promise.resolve(null);
  const current=poster(imdbId);
  if(current)return Promise.resolve(current);
  if(pendingPosters.has(imdbId))return pendingPosters.get(imdbId);
  const cached=db.prepare('SELECT fetched FROM tv_catalog_poster WHERE id=?').get(imdbId);
  if(cached&&Date.now()-cached.fetched<week)return Promise.resolve(null);
  const request=(async()=>{
   const raw=await getBytes('https://api.tvmaze.com/lookup/shows?imdb='+imdbId,'api.tvmaze.com',2*1024*1024);
   const show=raw?JSON.parse(raw.toString()):null;
   const url=show?.externals?.imdb===imdbId?await imageFromTVmaze(show.image?.medium):undefined;
   signal.signal.throwIfAborted();
   db.prepare('INSERT OR REPLACE INTO tv_catalog_poster VALUES (?,?,?)').run(imdbId,url??null,Date.now());
   return url??null;
  })().finally(()=>pendingPosters.delete(imdbId));
  pendingPosters.set(imdbId,request);
  return request;
 }
 function tvDetails(imdbId){
  if(!validIMDb.test(imdbId))return Promise.resolve(null);
  if(pending.has(imdbId))return pending.get(imdbId);
  const saved=db.prepare('SELECT data,fetched FROM tv_details WHERE id=?').get(imdbId);
  const savedDetails=saved?JSON.parse(saved.data):null;
  if(saved&&(!savedDetails||savedDetails.episodeImages)&&Date.now()-saved.fetched<week)return Promise.resolve(savedDetails);
  const request=(async()=>{
   const raw=await getBytes('https://api.tvmaze.com/lookup/shows?imdb='+imdbId,'api.tvmaze.com',2*1024*1024);
   let value=null;
   if(raw){
    const show=JSON.parse(raw.toString());
    if(show.externals?.imdb!==imdbId||!Number.isSafeInteger(show.id))return null;
    const episodes=await getBytes('https://api.tvmaze.com/shows/'+show.id+'/episodes','api.tvmaze.com',8*1024*1024);
    const entries=episodes?JSON.parse(episodes.toString()):[];
    value={episodeImages:true,description:safeText(show.summary),poster:await imageFromTVmaze(show.image?.medium).catch(()=>undefined),
     episodes:entries.filter(row=>Number.isSafeInteger(row.season)&&Number.isSafeInteger(row.number)).slice(0,2500).map(row=>({season:row.season,episode:row.number,title:String(row.name??'').slice(0,200),description:safeText(row.summary),
      image:typeof row.image?.medium==='string'&&/^https:\/\/static\.tvmaze\.com\/uploads\/images\//.test(row.image.medium)?row.image.medium:undefined})),
     attribution:'TV metadata and artwork from TVmaze (CC BY-SA)',
     attributionUrl:'https://www.tvmaze.com/shows/'+show.id};
   }
   signal.signal.throwIfAborted();
   db.prepare('INSERT OR REPLACE INTO tv_details VALUES (?,?,?)').run(imdbId,JSON.stringify(value),Date.now());
   return value;
  })().catch(error=>{if(saved)return JSON.parse(saved.data);throw error;}).finally(()=>pending.delete(imdbId));
  pending.set(imdbId,request);
  return request;
 }
 function imdbImageUrl(raw){
  if(typeof raw!=='string'||raw.length>4096)return null;
  try{
   const url=new URL(raw);
   return url.origin==='https://m.media-amazon.com'&&!url.username&&!url.password&&url.pathname.startsWith('/images/M/')?url.href:null;
  }catch{return null;}
 }
 async function importIMDbImages(filename,ids){
  const input=createReadStream(filename);
  const stream=filename.endsWith('.gz')?input.pipe(createGunzip()):input;
  if(stream!==input)input.on('error',error=>stream.destroy(error));
  const reader=createInterface({input:stream,crlfDelay:Infinity});
  const matches=new Map();
  try{
   for await(const line of reader){
    signal.signal.throwIfAborted();
    if(!line.trim())continue;
    if(line.length>1024*1024)throw Error('IMDb image record is too large');
    let row;
    try{row=JSON.parse(line);}catch{throw Error('Choose an IMDb Title Primary Images JSON Lines export.');}
    if(!row||!ids.has(row.titleId)||!Array.isArray(row.images))continue;
    const images=row.images.map(image=>({...image,url:imdbImageUrl(image?.url)})).filter(image=>image.url);
    const poster=images.find(image=>image.country==='US'&&image.languages?.includes('en'))??
     images.find(image=>image.country==='US'&&!image.languages?.length)??images.find(image=>!image.country);
    if(poster)matches.set(row.titleId,poster.url);
   }
  }finally{input.destroy();stream.destroy();}
  signal.signal.throwIfAborted();
  const insert=db.prepare('INSERT OR REPLACE INTO imdb_primary_images VALUES (?,?)');
  db.exec('BEGIN');
  try{
   for(const [id,url] of matches)insert.run(id,url);
   db.exec('COMMIT');
  }catch(error){db.exec('ROLLBACK');throw error;}
  return matches.size;
 }
 const imdbPending=new Map();
 async function ensureIMDbPoster(id){
  const source=db.prepare('SELECT url FROM imdb_primary_images WHERE id=?').get(id)?.url;
  if(!source)return null;
  const key=digest(source),filename=path.join(cache,key+'.jpg');
  if(await fs.stat(filename).catch(()=>null))return filename;
  if(imdbPending.has(key))return imdbPending.get(key);
  const task=(async()=>{
   const bytes=await getBytes(source,'m.media-amazon.com',artworkLimit);
   if(!bytes)return null;
   await writeImage(key,bytes,600);
   return filename;
  })().finally(()=>imdbPending.delete(key));
  imdbPending.set(key,task);
  return task;
 }
 async function serve(url,method){
  if(!['GET','HEAD'].includes(method))return new Response(null,{status:404});
  try{
   const imdb=/^\/imdb\/(tt[0-9]{7,12})$/.exec(url.pathname);
   const filename=imdb?await ensureIMDbPoster(imdb[1]):/^\/[a-f0-9]{64}$/.test(url.pathname)?path.join(cache,url.pathname.slice(1)+'.jpg'):null;
   if(!filename)return new Response(null,{status:404});
   const bytes=await fs.readFile(filename);
   return new Response(method==='HEAD'?null:bytes,{headers:{'Content-Type':'image/jpeg','Content-Length':String(bytes.length),'Cache-Control':'private, max-age=86400'}});
  }catch{return new Response(null,{status:404});}
 }
 function source(id,url){
  const record=onlinePoster.get(id);
  return record?.poster===url?record?.source:undefined;
 }
 return {poster,setPoster,localPoster,tvPoster,tvDetails,resolveOnline,refreshOnline,importIMDbImages,serve,source,
  close(){signal.abort();db.close();}};
}
module.exports={openArtwork};
