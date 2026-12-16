const {randomUUID}=require('node:crypto');

function resolutionTag(filename){
 const name=String(filename??'').split(/[\\/]/).at(-1).replaceAll('_',' ');
 const found=[...new Set((name.match(/\b(?:sd|480p|576p|720p|1080[pi]|1440p|2160p|4320p|4k|8k)\b/gi)??[])
  .map(v=>({sd:'SD','4k':'2160p','8k':'4320p'})[v.toLowerCase()]??v.toLowerCase()))];
 return found.length===1?found[0]:null;
}
const height=tag=>tag==='SD'?480:/^\d+[pi]$/.test(tag??'')?Number(tag.slice(0,-1)):0;
const rank=(a,b)=>height(b.quality)-height(a.quality)||Number(!!b.reference)-Number(!!a.reference)||b.confidence-a.confidence;
const fileLimit=8,referenceLimit=2;
// Matches torBoxAutoPlayConfidence: a title-only file (no agreeing year, provider ID or folder) never plays automatically.
const autoPlayConfidence=2;
const reviewMessage='Possible matches need review. Choose a source to confirm the title.';

// One ordered search supplies this session. It retains the account files while the
// existing external providers discover candidates, and verifies only contenders.
function createQualitySession({lookup,maximum,owned,discover,associate,files,sign,match,stage,signal}){
 const all=new Map(), attempts=new Map(), rejected=new Set(), tried=new Set();
 let initialized=false, discoveryError, incomplete=false, unconfigured=false, cacheMiss=false, failedFile=false;
 const permitted=candidate=>!maximum||height(candidate.quality)>0&&height(candidate.quality)<=maximum;
 function remember(items){
  for(const item of items){
   const {kind,torrentId,fileId}=item.reference;
   const key=`${kind}:${torrentId}:${fileId}`;
   const review=(item.confidence??0)<autoPlayConfidence;
   all.set(key,{...item,id:key,review,resolutionEvidence:item.quality?'file-name':'unknown',
    label:`TorBox · ${item.quality??'Resolution unknown'}${review?' · Needs review':''}`});
  }
 }
 async function init(){
  if(initialized)return;
  initialized=true;
  stage({stage:'search',source:'TorBox library'});
  try{
   const rows=await owned();
   remember(rows);
   if(rows.incomplete===true){
    incomplete=true;
    stage({stage:'search-incomplete',source:'TorBox library',count:rows.length});
   }else stage({stage:'search-complete',source:'TorBox library',count:rows.length});
  }catch(error){
   signal.throwIfAborted();
   incomplete=error.reason!=='not-found';
   stage({stage:error.reason==='not-found'?'search-complete':'search-unavailable',source:'TorBox library',count:0});
  }
  signal.throwIfAborted();
  try{
   const discovery=await discover();
   const rows=Array.isArray(discovery)?discovery:discovery.candidates;
   incomplete||=discovery.incomplete===true;
   unconfigured=discovery.unconfigured===true;
   cacheMiss=discovery.cacheMiss===true;
   for(const {hash,name,source,cachedFiles} of rows){
    const matching=Array.isArray(cachedFiles)?cachedFiles.filter(file=>match(file,name,lookup,cachedFiles.length===1)):null;
    if(matching?.length===0)continue;
    // Only an individual title/episode can supply a provisional release tag.
    const exactListing=match(name+'.mkv','',lookup)>0;
    const quality=matching?matching.map(resolutionTag).sort((a,b)=>height(b)-height(a))[0]:
     exactListing?resolutionTag(name):null;
    all.set(hash,{id:randomUUID(),hash,source,quality,confidence:1,
     resolutionEvidence:quality?(matching?'cache-file-name':'listing-name'):'unknown',
     label:`${source} · ${quality??'Resolution unknown'} · Verify on selection`});
   }
  }catch(error){signal.throwIfAborted();discoveryError=error;}
 }
 async function expand(candidate){
  attempts.set(candidate.source,(attempts.get(candidate.source)??0)+1);
  rejected.add(candidate.id);
  const id=await associate(candidate.hash);
  const confirmed=await files(id);
  signal.throwIfAborted();
  const confidence=confirmed.reduce((best,file)=>Math.max(best,file.confidence),0);
  const exact=confirmed.filter(file=>file.confidence===confidence);
  if(exact.some(file=>file.edition!==exact[0].edition))return [];
  remember(exact);
  return exact;
 }
 function options(){
  return [...all.values()].filter(item=>!rejected.has(item.id)).sort(rank).slice(0,20)
   .map(item=>({id:item.id,label:item.label,resolutionEvidence:item.resolutionEvidence,ready:!!item.reference}));
 }
 function remaining(){
  return [...all.values()].filter(item=>!rejected.has(item.id)&&!tried.has(item.id)&&!item.review&&permitted(item));
 }
 async function next(){
  await init();
  while(tried.size<fileLimit){
   signal.throwIfAborted();
   const candidate=remaining().filter(item=>item.reference||(attempts.get(item.source)??0)<referenceLimit).sort(rank)[0];
   if(!candidate)break;
   try{
    if(!candidate.reference){
     if(!(await expand(candidate)).length){failedFile=true;stage({stage:'candidate-unavailable'});}
     continue;
    }
    tried.add(candidate.id);
    const url=await sign(candidate.reference);
    signal.throwIfAborted();
    if(remaining().some(item=>height(item.quality)>height(candidate.quality)))stage({stage:'verification-limit'});
    stage({stage:'selected',source:candidate.source??'TorBox',resolution:candidate.quality,
     resolutionEvidence:candidate.resolutionEvidence,ready:true,delivery:'unmeasured'});
    stage({stage:'stream-ready'});
    return {url,id:candidate.id,label:candidate.label,sources:options()};
   }catch{signal.throwIfAborted();failedFile=true;rejected.add(candidate.id);stage({stage:'candidate-unavailable'});}
  }
  if(remaining().length){incomplete=true;stage({stage:'verification-limit'});}
  const review=[...all.values()].filter(item=>item.review&&!rejected.has(item.id));
  if(review.length){
   stage({stage:'search-review',count:review.length});
   throw Object.assign(Error(reviewMessage),{reason:'review',sources:options()});
  }
  if(failedFile)throw Error('No matching cached TorBox release was found for this title or episode.');
  if(discoveryError)throw discoveryError;
  if(incomplete)throw Error('Couldn’t complete the search.');
  if(all.size&&maximum&&![...all.values()].some(permitted))
   throw Error('No matching file has a verified resolution within your selected maximum.');
  if(cacheMiss)throw Error('No matching cached TorBox release was found for this title or episode.');
  if(unconfigured)throw Error('No external source is configured.');
  throw Error('No matching releases were found.');
 }
 async function choose(id){
  signal.throwIfAborted();
  const candidate=[...all.values()].find(item=>item.id===id&&!rejected.has(item.id));
  if(!candidate)return null;
  let selected=candidate;
  if(!candidate.reference){
   const verified=await expand(candidate);
   selected=verified.sort(rank)[0];
   if(!selected)throw Error('No matching file was verified for this source.');
   const {kind,torrentId,fileId}=selected.reference;
   selected=all.get(`${kind}:${torrentId}:${fileId}`);
  }
  const url=await sign(selected.reference);
  signal.throwIfAborted();
  return {url,id:selected.id,label:selected.label,sources:options()};
 }
 return {next,choose};
}

module.exports={resolutionTag,height,createQualitySession,reviewMessage};
