const sourceKinds=new Set(['video','hls','provider']);
const imdbPattern=/^tt\d{7,12}$/;
function httpsAddress(value){
 if(typeof value!=='string'||value.length>8192)throw Error('Invalid HTTPS address');
 const url=new URL(value);
 if(url.protocol!=='https:'||url.username||url.password)throw Error('Use an HTTPS address without embedded credentials');
 return url;
}
async function readFeed(value,download){
 const url=httpsAddress(value);
 const response=await download(url,{credentials:'omit',redirect:'error',signal:AbortSignal.timeout(10000)});
 if(!response.ok||!response.body)throw Error('Feed returned HTTP '+response.status);
 const chunks=[];
 let size=0;
 for await(const chunk of response.body){
  size+=chunk.length;
  if(size>2*1024*1024)throw Error('Feed exceeds 2 MB');
  chunks.push(Buffer.from(chunk));
 }
 const data=JSON.parse(Buffer.concat(chunks).toString('utf8'));
 const items=Array.isArray(data)?data:data?.items;
 if(!Array.isArray(items)||items.length>10000)throw Error('Expected a JSON feed with an items array');
 return {site:url.hostname,items};
}
async function searchFeeds({feeds,id},download=globalThis.fetch){
 if(!imdbPattern.test(id)||!Array.isArray(feeds)||feeds.length>12)throw Error('Enter an IMDb ID and up to 12 HTTPS feeds');
 const results=[],errors=[];
 await Promise.all([...new Set(feeds)].map(async feed=>{
  let site='Feed';
  try{
   site=httpsAddress(feed).hostname;
   const {items}=await readFeed(feed,download);
   for(const entry of items){
    if(!entry||entry.imdbId!==id||!sourceKinds.has(entry.kind))continue;
    const season=entry.season??0,episode=entry.episode??0;
    if(!Number.isSafeInteger(season)||season<0||season>500||!Number.isSafeInteger(episode)||episode<0||episode>5000)continue;
    let url;
    try{url=httpsAddress(entry.url).href;}catch{continue;}
    results.push({site,kind:entry.kind,url,season,episode});
   }
  }catch(error){errors.push(site+': '+(error?.name==='TimeoutError'?'Feed timed out':'Feed could not be read'));}
 }));
 const seen=new Set();
 return {matches:results.filter(entry=>{
  const key=JSON.stringify([entry.kind,entry.url,entry.season,entry.episode]);
  if(seen.has(key))return false;
  seen.add(key);return true;
 }).slice(0,100),errors};
}
module.exports={searchFeeds};
