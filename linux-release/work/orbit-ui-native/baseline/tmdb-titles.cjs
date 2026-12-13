const fs=require('node:fs/promises');
const {DatabaseSync}=require('node:sqlite');
const path=require('node:path');

const expiry=14*86400000;
const idPattern=/^tt\d{7,12}$/;
const endpoint='https://api.themoviedb.org/3';

function openTMDB({folder,safeStorage,download=globalThis.fetch}){
 const credential=path.join(folder,'tmdb-token.enc');
 const apiKeyFile=path.join(folder,'tmdb-api-key');
 const apiKey=/^[a-f0-9]{32}$/i;
 const db=new DatabaseSync(path.join(folder,'tmdb-titles.sqlite'));
 db.exec('CREATE TABLE IF NOT EXISTS titles(id TEXT PRIMARY KEY,title TEXT,fetched INTEGER NOT NULL)');
 if(!db.prepare('PRAGMA table_info(titles)').all().some(column=>column.name==='poster'))db.exec('ALTER TABLE titles ADD COLUMN poster TEXT; UPDATE titles SET fetched=0');
 if(!db.prepare('PRAGMA table_info(titles)').all().some(column=>column.name==='metadata'))db.exec('ALTER TABLE titles ADD COLUMN metadata TEXT; UPDATE titles SET fetched=0');
 const read=db.prepare('SELECT title,poster,fetched,metadata FROM titles WHERE id=?');
 const write=db.prepare('INSERT OR REPLACE INTO titles (id,title,fetched,poster,metadata) VALUES (?,?,?,?,?)');
 const pending=new Map();
 const shutdown=new AbortController();
 let token='';
 let busy=false;
 let generation=0;
 const canEncrypt=()=>safeStorage.isEncryptionAvailable()&&safeStorage.getSelectedStorageBackend?.()!=='basic_text';
 const ready=(async()=>{
  if(canEncrypt()){
   try{token=safeStorage.decryptString(await fs.readFile(credential));}catch{}
  }
  if(token)return;
  try{
   const stat=await fs.lstat(apiKeyFile);
   if(!stat.isFile()||(stat.mode&0o077)!==0)return;
   const value=(await fs.readFile(apiKeyFile,'utf8')).trim();
   if(!apiKey.test(value))return;
   token=value;
   if(canEncrypt()){await store(value);await fs.rm(apiKeyFile);}
  }catch{/* The API key stays in its private file if the keyring is unavailable. */}
 })();
 async function store(value){
  const temporary=credential+'.new';
  await fs.writeFile(temporary,safeStorage.encryptString(value),{mode:0o600});
  await fs.rename(temporary,credential);
 }
 async function request(url,value){
  const target=new URL(url);
  const headers={Accept:'application/json'};
  if(apiKey.test(value))target.searchParams.set('api_key',value);
  else headers.Authorization='Bearer '+value;
  const response=await download(target,{headers,
   signal:AbortSignal.any([shutdown.signal,AbortSignal.timeout(10000)]),redirect:'error',credentials:'omit'});
  if(response.status===401||response.status===403)throw Error('TMDB rejected the read access token');
  if(response.status===429)throw Error('TMDB is rate limiting requests. Try again later.');
  if(!response.ok)throw Error('TMDB is temporarily unavailable.');
  return response.json();
 }
 async function connect(value){
  await ready;
  if(typeof value!=='string'||!/^[A-Za-z0-9._~-]{30,4096}$/.test(value))throw Error('Enter your TMDB API read access token.');
  if(!canEncrypt())throw Error('Unlock your desktop keyring before connecting TMDB.');
  await request(endpoint+'/configuration',value);
  await store(value);
  await fs.rm(apiKeyFile,{force:true});
  token=value;generation++;
 }
 async function disconnect(){
  await ready;
  await Promise.all([fs.rm(credential,{force:true}),fs.rm(apiKeyFile,{force:true})]);
  token='';generation++;
 }
 async function lookup(id,type){
  await ready;
  if(!token||!idPattern.test(id)||!['movie','tv'].includes(type))return false;
  if(Date.now()-(read.get(id)?.fetched??0)<expiry)return false;
  if(pending.has(id))return pending.get(id);
  const value=token,revision=generation;
  const task=(async()=>{
   const result=await request(endpoint+'/find/'+id+'?external_source=imdb_id&language=en-US',value);
   if(revision!==generation||shutdown.signal.aborted)return false;
   const entries=type==='tv'?result.tv_results:result.movie_results;
   const match=Array.isArray(entries)&&entries.length===1?entries[0]:null;
   const title=type==='tv'?match?.name:match?.title;
   const poster=typeof match?.poster_path==='string'&&/^\/[A-Za-z0-9_-]{1,100}\.(?:jpg|png|webp)$/.test(match.poster_path)
    ?'https://image.tmdb.org/t/p/w500'+match.poster_path:null;
   const date=type==='tv'?match?.first_air_date:match?.release_date;
   const metadata={
    description:typeof match?.overview==='string'?match.overview.trim().slice(0,3000):undefined,
    releaseDate:typeof date==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(date)?date:undefined,
    popularity:Number.isFinite(match?.popularity)&&match.popularity>=0?match.popularity:undefined
   };
   write.run(id,typeof title==='string'&&title.trim()?title.trim().slice(0,250):null,Date.now(),poster,JSON.stringify(metadata));
   return true;
  })().finally(()=>pending.delete(id));
  pending.set(id,task);
  return task;
 }
 async function refresh(items){
  await ready;
  if(!token||busy)return false;
  let changed=false;
  busy=true;
  try{
   const unique=new Map(items.filter(item=>idPattern.test(item.id)&&['movie','tv'].includes(item.type)).map(item=>[item.id,item.type]));
   for(const [id,type] of [...unique].slice(0,16))changed=await lookup(id,type)||changed;
   return changed;
  }finally{busy=false;}
 }
 return {title:id=>read.get(id)?.title??undefined,poster:id=>read.get(id)?.poster??undefined,lookup,
  metadata:id=>JSON.parse(read.get(id)?.metadata??'{}'),
  async connected(){await ready;return !!token;},
  connect,disconnect,refresh,close(){shutdown.abort();db.close();}};
}
module.exports={openTMDB};
