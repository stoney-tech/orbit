const {DatabaseSync}=require('node:sqlite');
const fs=require('node:fs/promises');
const {createReadStream,createWriteStream}=require('node:fs');
const {createGunzip}=require('node:zlib');
const {createInterface}=require('node:readline');
const {Readable}=require('node:stream');
const {pipeline}=require('node:stream/promises');
const path=require('node:path');

const sources={
 basics:'https://datasets.imdbws.com/title.basics.tsv.gz',
 ratings:'https://datasets.imdbws.com/title.ratings.tsv.gz',
 netflix:'https://www.netflix.com/tudum/top10/data/all-weeks-countries.tsv',
};
const day=86400000;
const normalize=value=>value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();

async function lines(filename,gzip,visit){
 const input=createReadStream(filename);
 const stream=gzip?input.pipe(createGunzip()):input;
 if(gzip)input.on('error',error=>stream.destroy(error));
 const rows=createInterface({input:stream,crlfDelay:Infinity});
 let header=true;
 try{
  for await(const line of rows){
   if(header){header=false;continue;}
   visit(line.split('\t'));
  }
 }finally{input.destroy();stream.destroy();}
}
async function netflixChart(file){
 let date='',chart=new Map();
 await lines(file,false,([,region,week,category,rank,title])=>{
  if(region!=='US'||!/^\d{4}-\d\d-\d\d$/.test(week)||!title)return;
  if(week>date){date=week;chart=new Map();}
  if(week!==date)return;
  const type=category==='Films'?'movie':category==='TV'?'tv':null;
  const position=Number(rank);
  if(type&&position>=1&&position<=10){
   const key=type+':'+normalize(title);
   if((chart.get(key)?.rank??11)>position)chart.set(key,{type,title,rank:position,week});
  }
 });
 return chart;
}
async function buildDiscovery({basics,ratings,netflix}){
 const chart=netflix?await netflixChart(netflix):new Map();
 const votesById=new Map();
 await lines(ratings,true,([id,score,count])=>{
  const votes=Number(count),rating=Number(score);
  if(votes>=100&&rating>=1&&rating<=10)votesById.set(id,{rating,votes});
 });
 const result=[],chartMatches=new Map();
 await lines(basics,true,([id,format,title,original,adult,year,_end,runtime,genres])=>{
  const type=format==='movie'?'movie':['tvSeries','tvMiniSeries'].includes(format)?'tv':null;
  if(!type||adult!=='0'||!title||!/^\d{4}$/.test(year))return;
  const rating=votesById.get(id);
  const keys=new Set([title,original].filter(Boolean).map(name=>type+':'+normalize(name)));
  const matching=[...keys].filter(key=>chart.has(key));
  if(!matching.length&&(!rating||rating.votes<2000))return;
  const entry={id,imdbId:id,title,type,year:Number(year),runtime:Number(runtime)||undefined,genres:genres&&genres!=='\\N'?genres.split(','):[],...rating};
  for(const key of matching){
   const matches=chartMatches.get(key)??[];
   matches.push(entry);chartMatches.set(key,matches);
  }
  if(rating?.votes>=2000)result.push(entry);
 });
 const trending=[];
 for(const [key,row] of chart){
  const matches=chartMatches.get(key)??[];
  const entry=matches.length===1?matches[0]:undefined;
  trending.push({...entry,id:entry?.id??'netflix:'+key,title:entry?.title??row.title,type:row.type,usRank:row.rank,chartWeek:row.week});
 }
 const byVotes=(a,b)=>(b.votes??0)-(a.votes??0);
 const keep=new Map();
 for(const type of ['movie','tv']){
  const pool=result.filter(entry=>entry.type===type);
  const recent=pool.filter(entry=>entry.year>=new Date().getFullYear()-3).sort(byVotes).slice(0,350);
  const established=pool.sort(byVotes).slice(0,1050);
  for(const entry of [...recent,...established,...trending.filter(item=>item.type===type)])keep.set(entry.id,entry);
 }
 return [...keep.values()];
}

function openDiscovery(folder,{download=globalThis.fetch,now=Date.now}={}){
 const db=new DatabaseSync(path.join(folder,'recommendations.sqlite'));
 db.exec(`PRAGMA journal_mode=WAL;
 CREATE TABLE IF NOT EXISTS discovery(id TEXT PRIMARY KEY,data TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS discovery_config(key TEXT PRIMARY KEY,value INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS discovery_watched(id TEXT PRIMARY KEY,added INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS watch_later(id TEXT PRIMARY KEY,added INTEGER NOT NULL,data TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS stream_titles(id TEXT PRIMARY KEY,data TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS stream_sources(
  id TEXT PRIMARY KEY,title_id TEXT NOT NULL,title TEXT NOT NULL,kind TEXT NOT NULL,url TEXT NOT NULL,
  season INTEGER NOT NULL,episode INTEGER NOT NULL,position REAL DEFAULT 0,duration REAL DEFAULT 0,updated INTEGER DEFAULT 0
 );`);
 const read=db.prepare('SELECT value FROM discovery_config WHERE key=?');
 const write=db.prepare('INSERT OR REPLACE INTO discovery_config VALUES (?,?)');
 const shutdown=new AbortController();
 let pending;
 function list(){
  const watched=new Set(db.prepare('SELECT id FROM discovery_watched').all().map(row=>row.id));
  return db.prepare('SELECT data FROM discovery UNION ALL SELECT data FROM stream_titles WHERE id NOT IN (SELECT id FROM discovery)').all().map(row=>{const item=JSON.parse(row.data);return {...item,external:true,watched:watched.has(item.id)};});
 }
 function find(id){
  const row=db.prepare('SELECT data FROM discovery WHERE id=?').get(id)??db.prepare('SELECT data FROM stream_titles WHERE id=?').get(id);
  return row?{...JSON.parse(row.data),external:true}:null;
 }
 function watchLater(){
  return db.prepare('SELECT data FROM watch_later ORDER BY added DESC').all().map(row=>JSON.parse(row.data));
 }
 function saveForLater(id,item,saved){
  if(!saved){db.prepare('DELETE FROM watch_later WHERE id=?').run(id);return;}
  if(!item)throw Error('Choose a catalog title');
  db.prepare('INSERT OR REPLACE INTO watch_later VALUES (?,?,?)').run(id,now(),JSON.stringify(item));
 }
 function addStream(title,args){
  if(!title)throw Error('Enter an IMDb ID already in your Orbit discovery catalog');
  if(!['video','hls','provider'].includes(args.kind)||typeof args.url!=='string'||args.url.length>8192)throw Error('Invalid streaming source');
  const url=new URL(args.url);
  if(url.protocol!=='https:'||url.username||url.password)throw Error('Use an HTTPS watch or video address without embedded credentials');
  const season=title.type==='tv'?Number(args.season):0,episode=title.type==='tv'?Number(args.episode):0;
  if(!Number.isSafeInteger(season)||!Number.isSafeInteger(episode)||season<0||season>500||episode<0||episode>5000||((season||episode)&&!episode))throw Error('Enter a valid season and episode');
  if(title.type==='tv'&&!episode&&args.kind!=='provider')throw Error('Enter the episode number for a direct TV stream');
  const id=title.id+':'+season+':'+episode;
  db.exec('BEGIN');
  try{
   db.prepare('INSERT OR REPLACE INTO stream_titles VALUES (?,?)').run(title.id,JSON.stringify(title));
   db.prepare(`INSERT INTO stream_sources(id,title_id,title,kind,url,season,episode) VALUES (?,?,?,?,?,?,?)
    ON CONFLICT(id) DO UPDATE SET title=excluded.title,kind=excluded.kind,url=excluded.url`).run(id,title.id,title.title,args.kind,url.href,season,episode);
   db.exec('COMMIT');
  }catch(error){db.exec('ROLLBACK');throw error;}

 }
 function streamList(){
  return db.prepare('SELECT id,title_id AS titleId,title,kind,season,episode,position,duration,updated FROM stream_sources ORDER BY title,season,episode').all();
 }
 function stream(id){return db.prepare('SELECT kind,url FROM stream_sources WHERE id=?').get(id);}
 function removeStream(id){
  db.exec('BEGIN');
  try{
   db.prepare('DELETE FROM stream_sources WHERE id=?').run(id);
   db.exec('DELETE FROM stream_titles WHERE id NOT IN (SELECT title_id FROM stream_sources)');
   db.exec('COMMIT');
  }catch(error){db.exec('ROLLBACK');throw error;}
 }
 function streamProgress({id,position,duration}){
  if(typeof id!=='string'||!Number.isFinite(position)||!Number.isFinite(duration)||position<0||duration<=0||position>duration)return;
  const row=db.prepare("SELECT title_id FROM stream_sources WHERE id=? AND kind IN ('video','hls')").get(id);
  if(!row)return;
  db.prepare('UPDATE stream_sources SET position=?,duration=?,updated=? WHERE id=?').run(position,duration,now(),id);
  if(position>=30&&position>=duration*.8&&find(row.title_id))markWatched(row.title_id,true);
 }
 function clearStreamProgress(id){if(typeof id!=='string'||id.length>200)throw Error('Invalid source ID');db.prepare('UPDATE stream_sources SET position=0,duration=0,updated=0 WHERE id=?').run(id);}
 function markWatched(id,value){
  if(typeof id!=='string'||!db.prepare('SELECT 1 FROM discovery WHERE id=?').get(id))throw Error('Choose a catalog title');
  if(value)db.prepare('INSERT OR REPLACE INTO discovery_watched VALUES (?,?)').run(id,now());
  else db.prepare('DELETE FROM discovery_watched WHERE id=?').run(id);
 }
 const cache=path.join(folder,'discovery-cache');
 async function getFile(key,retention,limit,force=false){
  const gzip=key!=='netflix';
  const file=path.join(cache,key+(gzip?'.tsv.gz':'.tsv'));
  const stat=await fs.stat(file).catch(()=>null);
  if(!force&&stat&&now()-stat.mtimeMs<retention)return file;
  const temporary=file+'.tmp';
  const signal=AbortSignal.any([shutdown.signal,AbortSignal.timeout(240000)]);
  try{
   const response=await download(sources[key],{signal,credentials:'omit'});
   if(!response.ok||!response.body)throw Error(key+' dataset unavailable');
   let size=0;
   await pipeline(Readable.fromWeb(response.body),async function* bound(chunks){
    for await(const chunk of chunks){size+=chunk.length;if(size>limit)throw Error(key+' dataset is too large');yield chunk;}
   },createWriteStream(temporary,{mode:0o600}),{signal});
   await fs.rename(temporary,file);
   return file;
  }catch(error){
   await fs.rm(temporary,{force:true});
   if(stat&&!shutdown.signal.aborted)return file;
   throw error;
  }
 }
 function refreshIfStale({force=false}={}){
  if(pending)return pending;
  if(!force&&now()-(read.get('updated')?.value??0)<day)return Promise.resolve(false);
  pending=(async()=>{
   await fs.mkdir(cache,{recursive:true,mode:0o700});
   const [basics,ratings,netflix]=await Promise.all([
    getFile('basics',14*day,450*1024*1024),
    getFile('ratings',day,64*1024*1024),
    getFile('netflix',day,128*1024*1024).catch(()=>null),
   ]);
   const items=await buildDiscovery({basics,ratings,netflix});
   shutdown.signal.throwIfAborted();
   if(!items.length)throw Error('The discovery datasets returned no titles');
   const put=db.prepare('INSERT INTO discovery VALUES (?,?)');
   db.exec('BEGIN');
   try{
    db.exec('DELETE FROM discovery');
    for(const item of items)put.run(item.id,JSON.stringify(item));
    write.run('updated',now());
    db.exec('COMMIT');
   }catch(error){db.exec('ROLLBACK');throw error;}
   return true;
  })().finally(()=>{pending=undefined;});
  return pending;
 }
 return {list,find,watchLater,saveForLater,addStream,streamList,stream,removeStream,streamProgress,clearStreamProgress,markWatched,refreshIfStale,close(){shutdown.abort();db.close();}};
}
module.exports={openDiscovery,buildDiscovery};
