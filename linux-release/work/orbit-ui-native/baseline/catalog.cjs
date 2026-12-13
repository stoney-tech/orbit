const {DatabaseSync}=require('node:sqlite');
const fs=require('node:fs/promises');
const path=require('node:path');
const {createReadStream}=require('node:fs');
const {createGunzip}=require('node:zlib');
const {createInterface}=require('node:readline');
const {Readable}=require('node:stream');
const {pipeline}=require('node:stream/promises');
const {createWriteStream}=require('node:fs');
const {tmpdir}=require('node:os');

const imdbRefreshInterval=24*60*60*1000;
const imdbSource='IMDb Non-Commercial Datasets';
const imdbIdPattern=/^tt\d{7,12}$/;
function titleKey(value) {
 return value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
}
async function readDataset(filename,header,visit) {
 const input=createReadStream(filename);
 const stream=filename.endsWith('.gz')?input.pipe(createGunzip()):input;
 if(stream!==input)input.on('error',error=>stream.destroy(error));
 const lines=createInterface({input:stream,crlfDelay:Infinity});
 let first=true;
 try{
  for await(const line of lines){
   if(first){first=false;if(line!==header)throw Error('The selected file is not the expected IMDb dataset');continue;}
   if(visit(line.split('\t'))===false)break;
  }
  if(first)throw Error('The IMDb dataset is empty');
 }finally{input.destroy();stream.destroy();}
}

function openCatalog(filename,library,{download=globalThis.fetch,now=Date.now}={}) {
 const db=new DatabaseSync(filename);
 db.exec(`PRAGMA journal_mode=WAL;
 CREATE TABLE IF NOT EXISTS catalog_metadata(media_id TEXT PRIMARY KEY,data TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS catalog_progress(media_id TEXT PRIMARY KEY,position REAL NOT NULL,duration REAL NOT NULL,updated INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS catalog_settings(key TEXT PRIMARY KEY,value INTEGER NOT NULL);
 PRAGMA user_version=2;`);
 function list(){
  const result=[];
  for(let offset=0;;offset+=200){
   const page=library.list({kind:'video',availableOnly:true,offset,limit:200});
   for(const row of page.items){
    const info=db.prepare('SELECT data FROM catalog_metadata WHERE media_id=?').get(row.id);
    const progress=db.prepare('SELECT position,duration,updated FROM catalog_progress WHERE media_id=?').get(row.id);
    const metadata=info?JSON.parse(info.data):{};
    const episode=/\bS(\d{1,2})E(\d{1,3})\b/i.exec(row.title);
    result.push({id:row.id,title:row.title,added:row.added,favorite:!!row.favorite,
     poster:row.thumbnail?'orbit-local://media/'+row.id+'/artwork':undefined,
     type:episode?'tv':'movie',season:episode?Number(episode[1]):undefined,
     episode:episode?Number(episode[2]):undefined,series:episode?row.title.slice(0,episode.index).replace(/[. _-]+$/,''):undefined,
     ...metadata,progress});
   }
   if(offset+page.items.length>=page.total||!page.items.length)break;
  }
  return result;
 }
 function saveProgress({id,position,duration}){
  if(library.file(id)?.kind!=='video'||!Number.isFinite(position)||!Number.isFinite(duration)||position<0||duration<=0||position>duration)return;
  db.prepare('INSERT OR REPLACE INTO catalog_progress VALUES (?,?,?,?)').run(id,position,duration,Date.now());
 }
 function clearProgress(id){if(typeof id!=='string'||id.length>200)throw Error('Invalid media ID');db.prepare('DELETE FROM catalog_progress WHERE media_id=?').run(id);}
 async function importMetadata(filename){
  const stat=await fs.stat(filename);
  if(!stat.isFile()||stat.size>8*1024*1024)throw Error('Choose a metadata JSON file smaller than 8 MB');
  const entries=JSON.parse(await fs.readFile(filename,'utf8'));
  if(!Array.isArray(entries)||entries.length>10000)throw Error('Expected an array of up to 10,000 metadata entries');
  const put=db.prepare('INSERT OR REPLACE INTO catalog_metadata VALUES (?,?)');
  const names=new Map();
  for(const item of list()){
   const basename=path.basename(library.file(item.id).path).toLowerCase();
   names.set(basename,names.has(basename)?null:item.id);
  }
  let imported=0;
  db.exec('BEGIN');
  try{
   for(const row of entries){
    if(!row||typeof row!=='object')continue;
    const id=typeof row.id==='string'?row.id:names.get(String(row.filename).toLowerCase());
    if(!id||library.file(id)?.kind!=='video')continue;
    const clean={};
    for(const key of ['title','description','series','director','releaseDate','attribution']){
     if(typeof row[key]==='string')clean[key]=row[key].slice(0,key==='description'?6000:300);
    }
    for(const key of ['genres','cast'])if(Array.isArray(row[key]))clean[key]=row[key].filter(s=>typeof s==='string').slice(0,30).map(s=>s.slice(0,100));
    for(const key of ['year','runtime','season','episode','popularity'])if(Number.isFinite(row[key])&&row[key]>=0)clean[key]=row[key];
    if(['movie','tv'].includes(row.type))clean.type=row.type;
    if(typeof row.imdbId==='string'&&imdbIdPattern.test(row.imdbId)){
     clean.imdbId=row.imdbId;
     if(clean.attribution&&Number.isFinite(row.rating)&&row.rating>=1&&row.rating<=10&&Number.isSafeInteger(row.votes)&&row.votes>=0){
      clean.rating=row.rating;clean.votes=row.votes;
     }
    }
    put.run(id,JSON.stringify(clean));imported++;
   }
   if(imported)invalidateImdbRefresh();
   db.exec('COMMIT');
  }catch(error){db.exec('ROLLBACK');throw error;}
  return imported;
 }
 const hasImdbReferences=db.prepare("SELECT 1 FROM catalog_metadata WHERE json_type(data,'$.imdbId')='text' LIMIT 1");
 const readSetting=db.prepare('SELECT value FROM catalog_settings WHERE key=?');
 const writeSetting=db.prepare('INSERT OR REPLACE INTO catalog_settings VALUES (?,?)');
 const invalidateImdbRefresh=()=>writeSetting.run('imdb-matched-revision',(readSetting.get('imdb-matched-revision')?.value??0)+1);
 const getMetadata=id=>JSON.parse(db.prepare('SELECT data FROM catalog_metadata WHERE media_id=?').get(id)?.data??'{}');
 const putMetadata=db.prepare('INSERT OR REPLACE INTO catalog_metadata VALUES (?,?)');
 function setImdbId({id,imdbId}){
  if(typeof id!=='string'||library.file(id)?.kind!=='video')throw Error('Choose an indexed video');
  if(typeof imdbId!=='string'||(imdbId&&!imdbIdPattern.test(imdbId)))throw Error('Enter an IMDb title ID such as tt1234567');
  const data=getMetadata(id);
  if((data.imdbId??'')===imdbId)return;
  delete data.rating;
  delete data.votes;
  delete data.ratingSource;
  if(imdbId)data.imdbId=imdbId;else delete data.imdbId;
  putMetadata.run(id,JSON.stringify(data));
  invalidateImdbRefresh();
 }
 async function importBasics(filename){
  const candidates=new Map();
  for(const item of list()){
   if(item.type!=='movie'||item.imdbId)continue;
   const match=/^(.+?)[ ._([]((?:18|19|20)\d{2})(?=$|[ ._)\]-])/u.exec(item.title);
   const year=item.year??(match?Number(match[2]):null);
   const title=titleKey(match?match[1]:item.title);
   if(!title||!year)continue;
   const key=year+':'+title;
   const entry=candidates.get(key)??{ids:[],match:null,ambiguous:false};
   entry.ids.push(item.id);candidates.set(key,entry);
  }
  if(!candidates.size)return {matched:0,ambiguous:0};
  await readDataset(filename,'tconst\ttitleType\tprimaryTitle\toriginalTitle\tisAdult\tstartYear\tendYear\truntimeMinutes\tgenres',([id,type,primary,original,adult,year,_end,runtime,genres])=>{
   if(type!=='movie'||adult!=='0'||!imdbIdPattern.test(id))return;
   for(const title of new Set([primary,original])){
    if(!title)continue;
    const key=year+':'+titleKey(title);
    const candidate=candidates.get(key);
    if(!candidate)continue;
    if(candidate.match&&candidate.match.imdbId!==id){candidate.ambiguous=true;continue;}
    candidate.match={imdbId:id,year:Number(year),runtime:Number(runtime)||undefined,genres:genres&&genres!=='\\N'?genres.split(','):undefined};
   }
  });
  let matched=0,ambiguous=0;
  db.exec('BEGIN');
  try{
   for(const entry of candidates.values()){
    if(entry.ambiguous){ambiguous+=entry.ids.length;continue;}
    if(!entry.match)continue;
    for(const id of entry.ids){
     const data=getMetadata(id);
     if(data.imdbId||library.file(id)?.kind!=='video')continue;
     putMetadata.run(id,JSON.stringify({...entry.match,attribution:imdbSource,...data,imdbId:entry.match.imdbId}));matched++;
    }
   }
   if(matched)invalidateImdbRefresh();
   db.exec('COMMIT');
  }catch(error){db.exec('ROLLBACK');throw error;}
  return {matched,ambiguous};
 }
 async function importRatings(filename,signal){
  const known=new Map();
  for(const row of db.prepare('SELECT media_id,data FROM catalog_metadata').all()){
   const data=JSON.parse(row.data);
   if(!data.imdbId)continue;
   const ids=known.get(data.imdbId)??[];
   ids.push(row.media_id);known.set(data.imdbId,ids);
  }
  if(!known.size)throw Error('Add IMDb references to your catalog first');
  const matches=[];
  await readDataset(filename,'tconst\taverageRating\tnumVotes',([imdbId,rawRating,rawVotes])=>{
   const rating=Number(rawRating),votes=Number(rawVotes);
   if(!known.has(imdbId)||!rawVotes||!Number.isFinite(rating)||rating<1||rating>10||!Number.isSafeInteger(votes)||votes<0)return;
   for(const id of known.get(imdbId))matches.push({id,imdbId,rating,votes});
   known.delete(imdbId);
   return known.size>0;
  });
  signal?.throwIfAborted();
  let imported=0;
  db.exec('BEGIN');
  try{
   for(const {id,imdbId,rating,votes} of matches){
    const data=getMetadata(id);
    if(data.imdbId!==imdbId)continue;
    putMetadata.run(id,JSON.stringify({...data,rating,votes,ratingSource:imdbSource}));
    imported++;
   }
   db.exec('COMMIT');
  }catch(error){db.exec('ROLLBACK');throw error;}
  return imported;
 }
 let refreshPending;
 const shutdown=new AbortController();
 function refreshRatings(){
  if(refreshPending)return refreshPending;
  if(!hasImdbReferences.get())throw Error('Add IMDb references to your catalog first');
  const revision=readSetting.get('imdb-matched-revision')?.value??0;
  refreshPending=(async()=>{
   const temporary=await fs.mkdtemp(path.join(tmpdir(),'orbit-imdb-'));
   try{
    const filename=path.join(temporary,'title.ratings.tsv.gz');
    const signal=AbortSignal.any([AbortSignal.timeout(120000),shutdown.signal]);
    const response=await download('https://datasets.imdbws.com/title.ratings.tsv.gz',{signal,redirect:'error',credentials:'omit'});
    if(!response.ok||!response.body)throw Error('IMDb ratings could not be downloaded');
    let total=0;
    await pipeline(Readable.fromWeb(response.body),async function* limit(chunks){
     for await(const chunk of chunks){total+=chunk.length;if(total>64*1024*1024)throw Error('IMDb ratings download exceeds 64 MB');yield chunk;}
    },createWriteStream(filename,{mode:0o600}),{signal});
    signal.throwIfAborted();
    const imported=await importRatings(filename,signal);
    writeSetting.run('imdb-last-refresh',now());
    writeSetting.run('imdb-refreshed-revision',revision);
    return imported;
   }finally{await fs.rm(temporary,{recursive:true,force:true});}
  })().finally(()=>{refreshPending=undefined;});
  return refreshPending;
 }
 async function refreshRatingsIfStale(){
  if(!hasImdbReferences.get())return null;
  const lastRefresh=readSetting.get('imdb-last-refresh')?.value;
  const revision=readSetting.get('imdb-matched-revision')?.value??0;
  const refreshedRevision=readSetting.get('imdb-refreshed-revision')?.value;
  if(lastRefresh!==undefined&&refreshedRevision===revision&&now()>=lastRefresh&&now()-lastRefresh<imdbRefreshInterval)return null;
  return refreshRatings();
 }
 function close(){shutdown.abort();db.close();}
 return {list,saveProgress,clearProgress,importMetadata,importBasics,setImdbId,importRatings,refreshRatings,refreshRatingsIfStale,clear:()=>db.exec('DELETE FROM catalog_metadata'),close};
}
module.exports={openCatalog};
