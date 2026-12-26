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

// One ordered search supplies this session. It retains the account files while the
// existing external providers discover candidates, and verifies only contenders.
function createQualitySession({lookup,maximum,owned,discover,associate,files,sign,reopen,match,stage,signal,pickFile}){
 const all=new Map(), attempts=new Map(), rejected=new Set(), tried=new Set();
 let mismatched=false, selectedFile, choosing=false;
 let initialized=false, discoveryError, incomplete=false, unconfigured=false, cacheMiss=false, failedFile=false;
 const permitted=candidate=>!maximum||height(candidate.quality)>0&&height(candidate.quality)<=maximum;
 // Only a title checked by the file matcher can enter the yearless pool.
 const eligible=item=>item.confidence>=2||item.confidence===1&&!!item.filename;
 function remember(items){
  for(const item of items){
   if(!eligible(item))continue;
   const {kind,torrentId,fileId}=item.reference;
   const key=`${kind}:${torrentId}:${fileId}`;
   all.set(key,{...item,id:key,resolutionEvidence:item.quality?'file-name':'unknown',
    label:`TorBox · ${item.quality??'Resolution unknown'}`});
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
   if(error.reason==='credentials'||error.problem==='configuration')throw error;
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
  const filesById=await files(id);
  const confirmed=filesById.filter(eligible);
  if(filesById.length&&!confirmed.length)throw Object.assign(Error('No matching releases were found.'),{reason:'not-found'});
  signal.throwIfAborted();
  const confidence=confirmed.reduce((best,file)=>Math.max(best,file.confidence),0);
  const exact=confirmed.filter(file=>file.confidence===confidence);
  remember(exact);
  return exact;
 }
 function options(){
  return [...all.values()].filter(item=>!rejected.has(item.id)).sort(rank).slice(0,20)
   .map(item=>({id:item.id,label:item.label,resolutionEvidence:item.resolutionEvidence,ready:!!item.reference}));
 }
 async function select(files){
  const [best]=files;
  const previouslyTried=[...all.values()].some(item=>item.reference&&item.confidence===1&&tried.has(item.id));
  const selected=best.confidence===1
   ?!previouslyTried&&require('./connector-video-match.cjs').yearlessChoice(files,lookup,!incomplete&&!discoveryError)
   :best;
  if(selected&&!files.some(item=>item.edition!==best.edition))return selected;
  stage({stage:'choose-file',count:files.length});
  const index=await pickFile?.(files.map(file=>file.filename||file.label));
  signal.throwIfAborted();
  if(!Number.isInteger(index)||!files[index])throw Object.assign(Error('Choose a file.'),{reason:'choose-file'});
  return files[index];
 }
 function remaining(){
  return [...all.values()].filter(item=>!rejected.has(item.id)&&!tried.has(item.id)&&permitted(item));
 }
 function selected(candidate,url){
  signal.throwIfAborted();
  selectedFile=candidate;
  tried.add(candidate.id);
  stage({stage:'selected',source:candidate.source??'TorBox',resolution:candidate.quality,
   resolutionEvidence:candidate.resolutionEvidence,ready:true,delivery:'unmeasured'});
  stage({stage:'stream-ready'});
  return {url,id:candidate.id,label:candidate.label,sources:options()};
 }
 const unavailable=error=>error.reason==='not-found'||error.reason==='source'&&error.problem==='unavailable';
 // Once a file was selected, retries can never re-enter discovery, association or a chooser.
 async function continueReady(){
  signal.throwIfAborted();
  const pin=selectedFile;
  if(!choosing&&reopen&&lookup.episode&&Number.isInteger(lookup.season)&&(lookup.year||lookup.imdbId)&&
     pin.confidence>=2&&typeof pin.edition==='string'&&pin.fileKey){
   for(const candidate of remaining().filter(item=>item.reference&&item.fileKey&&height(item.quality)>0&&
      item.confidence===pin.confidence&&item.edition===pin.edition).sort(rank)){
    if(tried.size>=fileLimit){stage({stage:'verification-limit'});break;}
    signal.throwIfAborted();
    tried.add(candidate.id);
    try{return selected(candidate,await reopen(candidate));}
    catch(error){
     signal.throwIfAborted();
     if(!unavailable(error))throw error;
     rejected.add(candidate.id);
     stage({stage:'candidate-unavailable'});
    }
   }
  }
  throw Error('No more playable releases were found.');
 }
 async function next(){
  if(selectedFile)return continueReady();
  await init();
  while(tried.size<fileLimit){
   signal.throwIfAborted();
   // A weaker file must never take over after the best link fails.
   const best=[...all.values()].reduce((level,item)=>item.reference?Math.max(level,item.confidence):level,0);
   const pool=remaining().filter(item=>item.reference?item.confidence===best:(attempts.get(item.source)??0)<referenceLimit);
   const ready=pool.filter(item=>item.reference).sort(rank);
   const pending=pool.filter(item=>!item.reference).sort(rank)[0];
   const candidate=pending&&(!ready.length||best===1||rank(pending,ready[0])<0)?pending:
    ready.length?await select(ready):null;
   if(!candidate)break;
   try{
    if(!candidate.reference){
     if(!(await expand(candidate)).length){failedFile=true;stage({stage:'candidate-unavailable'});}
     continue;
    }
    tried.add(candidate.id);
    selectedFile=candidate;
    const url=await sign(candidate.reference);
    signal.throwIfAborted();
    if(remaining().some(item=>height(item.quality)>height(candidate.quality)))stage({stage:'verification-limit'});
    return selected(candidate,url);
   }catch(error){
    signal.throwIfAborted();
    if(candidate.reference){
     if(!unavailable(error))throw error;
     rejected.add(candidate.id);
     stage({stage:'candidate-unavailable'});
     return continueReady();
    }
    if(error.reason==='credentials'||error.problem==='configuration')throw error;
    if(error.reason==='not-found')mismatched=true;
    else failedFile=true;
    rejected.add(candidate.id);
    stage({stage:'candidate-unavailable'});
   }
  }
  if(remaining().length){incomplete=true;stage({stage:'verification-limit'});}
  if(discoveryError)throw discoveryError;
  if(unconfigured&&!all.size)throw Object.assign(Error('No external source is configured.'),{problem:'configuration'});
  if(failedFile)throw Error('No matching cached TorBox release was found for this title or episode.');
  if(incomplete)throw Error('Couldn’t complete the search.');
  if(all.size&&maximum&&![...all.values()].some(permitted))
   throw Error('No matching file has a verified resolution within your selected maximum.');
  if(cacheMiss&&!mismatched)throw Error('No matching cached TorBox release was found for this title or episode.');
  throw Object.assign(Error('No matching releases were found.'),{reason:'not-found'});
 }
 async function choose(id){
  if(choosing)return null;
  choosing=true;
  try{return await manual(id);}finally{choosing=false;}
 }
 async function manual(id){
  signal.throwIfAborted();
  const candidate=[...all.values()].find(item=>item.id===id&&!rejected.has(item.id));
  if(!candidate)return null;
  let selected=candidate;
  if(!candidate.reference){
   const verified=await expand(candidate);
   selected=verified.length?await select(verified.sort(rank)):null;
   if(!selected)throw Error('No matching file was verified for this source.');
   const {kind,torrentId,fileId}=selected.reference;
   selected=all.get(`${kind}:${torrentId}:${fileId}`);
  }
  const url=await sign(selected.reference);
  signal.throwIfAborted();
  selectedFile=selected;
  tried.add(selected.id);
  return {url,id:selected.id,label:selected.label,sources:options()};
 }
 return {next,choose};
}

module.exports={resolutionTag,height,createQualitySession};
