const http = require('node:http');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {randomUUID,createHash} = require('node:crypto');
const {spawn, execFile} = require('node:child_process');
const {once} = require('node:events');
const {setTimeout: sleep} = require('node:timers/promises');
const {promisify} = require('node:util');
const {playbackLookup,torBoxPlaybackEdition,torBoxPlaybackMatch,yearlessChoice} = require('./connector-video-match.cjs');
const {configuredSourceOffers,exactSourceCandidates,SourceSearchError} = require('./connector-source-offers.cjs');
const {resolutionTag,height} = require('./source-quality.cjs');

const run = promisify(execFile);
const api = 'https://api.torbox.app/v1/api/';
const endpoints = {
  torrent: {section:'torrents',id:'torrent_id'},
  usenet: {section:'usenet',id:'usenet_id'},
  webdl: {section:'webdl',id:'web_id'},
};
const idPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const cdn = /(?:^|\.)tb-cdn\.(?:io|cx|st|earth|pw|to)$/;
const videoFile = /\.(?:mkv|mp4|m4v|mov|webm|avi)$/i;
const torBoxKey = /^[A-Za-z0-9._~-]{16,4096}$/;
const collectionUnavailable = new Set(['PLAN_RESTRICTED_FEATURE','UPGRADE_REQUIRED','UNSUPPORTED_TYPE']);
const searchPageSize = 50;
const searchResultLimit = 40;
const searchMaximumRow = 10_000;
const searchMaximumFile = 100_000;
const maxDuration = 4 * 60 * 60;
const maxSegment = 8 * 1024 * 1024;
const maxTotal = 2 * 1024 * 1024 * 1024;
const segmentSeconds = 4;
const readAheadRate = 4;
const uploadHighWater = 10;
const uploadLowWater = 4;
const redirectStatuses = new Set([302,303,307,308]);
const maxRedirects = 5;
const inputOptions = ['-protocol_whitelist','http,tcp','-format_whitelist','mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,avi'];
const movOptions = ['-enable_drefs','0','-use_absolute_path','0'];

class RelayFailure extends Error {
  // Keep the relay protocol reason stable while distinguishing local provider failures.
  constructor(reason,problem=reason) {super('PC video relay '+problem);this.reason=reason;this.problem=problem;}
}

function safeId(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

function normalizeReference(value) {
  if (!value || typeof value !== 'object' || !safeId(value.torrentId) || !safeId(value.fileId)) return null;
  const kind = value.kind ?? 'torrent';
  if (typeof kind !== 'string' || !Object.hasOwn(endpoints,kind)) return null;
  return {kind,torrentId:value.torrentId,fileId:value.fileId};
}

function containsCredential(value,token) {
  if (!token) return false;
  let decoded=value;
  for (let depth=0;depth<4;depth++) {
    if (decoded.includes(token)) return true;
    const next=decoded.replace(/%([0-9a-f]{2})/gi,(_,hex)=>String.fromCharCode(parseInt(hex,16)));
    if (next===decoded) return false;
    decoded=next;
  }
  return decoded.includes(token);
}

function trustedCdn(value,token='') {
  if (typeof value !== 'string' || value.length > 4096) return null;
  const url = URL.parse(value);
  if (!url || url.protocol !== 'https:' || url.username || url.password || url.port || url.hash ||
      url.hostname === 'api.torbox.app' ||
      !(url.hostname.endsWith('.torbox.app') || cdn.test(url.hostname))) return null;
  return containsCredential(url.href,token)?null:url.href;
}

// Only a link returned by the authenticated TorBox download endpoint may carry
// the desktop key. Never carry it forward to a redirected CDN request.
function trustedOwnedDownload(value,token) {
  const source=trustedCdn(value);
  if (!source || !torBoxKey.test(token)) return null;
  if (!containsCredential(source,token)) return source;
  const url=new URL(source);
  if (!cdn.test(url.hostname) || !url.pathname.startsWith('/dld/') || url.pathname.length===5) return null;
  const tokenParameters=[...url.searchParams.keys()].filter(key=>key.toLowerCase()==='token');
  if (tokenParameters.length!==1 || tokenParameters[0]!=='token' || url.searchParams.get('token')!==token) return null;
  url.searchParams.delete('token');
  return containsCredential(url.href,token)?null:source;
}

async function boundedJson(response,limit) {
  if (!response.body) throw new RelayFailure('source');
  const reader=response.body.getReader();
  const chunks=[];
  let size=0;
  try {
    for (;;) {
      const chunk=await reader.read();
      if (chunk.done) break;
      size+=chunk.value.length;
      if (size>limit) throw new RelayFailure('source');
      chunks.push(chunk.value);
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } finally {
    await reader.cancel().catch(()=>{});
  }
}

function requireTorBoxKey(token) {
  if (typeof token !== 'string' || !torBoxKey.test(token)) throw new RelayFailure('credentials');
  return token;
}

// Missing/null means unscanned. Only an explicit false or no flag is allowed.
function blocksVideo(flag) {
  return flag != null && flag !== false;
}

function ownedVideos(item,kind,onInfected) {
  if (!item || !safeId(item.id) || item.download_finished!==true || item.download_present===false ||
      item.airlocked===true || !Array.isArray(item.files)) return [];
  const files=new Map(), blocked=new Map();
  const downloadBlocked=blocksVideo(item.is_infected);
  // Signing uses the ID, so a second row cannot clear a blocked ID.
  const blockedIds=new Set();
  for (const file of item.files) {
    if (file && blocksVideo(file.infected)) blockedIds.add(file.id);
  }
  for (const file of item.files) {
    if (!file || !safeId(file.id) || file.zipped===true) continue;
    const target=downloadBlocked || blockedIds.has(file.id) ? blocked : files;
    if (target.has(file.id)) continue;
    const cleanPath=value=>typeof value==='string'?value.replace(/[\x00-\x1f\x7f-\x9f]/g,'').trim().slice(-1000):'';
    const full=cleanPath(file.absolute_path);
    const name=[cleanPath(file.name),cleanPath(file.short_name),full].find(value=>videoFile.test(value));
    if (!name) continue;
    const filename=full && full.split(/[\\/]/).at(-1)===name?full:name;
    target.set(file.id,{reference:{kind,torrentId:item.id,fileId:file.id},filename,
      bytes:Number.isSafeInteger(file.size)?file.size:undefined,mediaType:file.media_type});
  }
  // Retain blocked metadata only to distinguish an unavailable title from a miss.
  if (blocked.size && onInfected) onInfected([...blocked.values()]);
  return [...files.values()];
}

async function readLibrary(kind,query,token,fetchImpl,signal,page=false,responseMs=8_000) {
  if (!page && !token) throw new RelayFailure('credentials','configuration');
  requireTorBoxKey(token);
  const listUrl=new URL(endpoints[kind].section+(page?'/mylist':'/myitem'),api);
  listUrl.search=new URLSearchParams({...query,files:'true'}).toString();
  const response=await fetchImpl(listUrl,{
    redirect:'manual',signal:AbortSignal.any([signal,AbortSignal.timeout(responseMs)]),
    headers:{Authorization:'Bearer '+token,Accept:'application/json'},
  });
  if (response.status===401) {
    await response.body?.cancel().catch(()=>{});
    throw new RelayFailure('credentials');
  }
  const payload=await boundedJson(response,2*1024*1024).catch(()=>null);
  if (payload?.error==='BAD_TOKEN' || payload?.error==='NO_AUTH') throw new RelayFailure('credentials');
  if (!page && response.status===404 && payload?.data===null) return null;
  if (page && response.status===403 && collectionUnavailable.has(payload?.error)) return [];
  if (page && response.status===404 && payload?.error==='ITEM_NOT_FOUND') return [];
  if (!response.ok || payload?.success!==true) {
    const failure=new RelayFailure('source',page?'source':'provider');
    if (response.status===429 || response.status>=500) {
      failure.retryable=true;
      const retryAfter=response.headers.get('Retry-After');
      if (/^\d{1,9}$/.test(retryAfter??'')) failure.retryAfterMs=Number(retryAfter)*1000;
    }
    throw failure;
  }
  if (!page && (!payload.data || Array.isArray(payload.data) || payload.data.id!==Number(query.id))) {
    throw new RelayFailure('source');
  }
  return payload.data;
}

function searchWords(value) {
  return value.normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
}

function searchPositions(cursor,kinds) {
  if (cursor === undefined) return kinds.map(() => ({row:0,file:0}));
  if (typeof cursor !== 'string' || cursor.length > 40) throw new RelayFailure('source');
  const entries=cursor.split(',');
  if (entries.length !== kinds.length) throw new RelayFailure('source');
  return entries.map(entry => {
    if (entry === '-') return null;
    if (!/^(?:0|[1-9][0-9]{0,4})(?:\.[1-9][0-9]{0,5})?$/.test(entry)) throw new RelayFailure('source');
    const [row,file=0]=entry.split('.').map(Number);
    if (row > searchMaximumRow || file > searchMaximumFile) throw new RelayFailure('source');
    return {row,file};
  });
}

function searchResultName(filename,token) {
  const invisible=/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g;
  let decoded=filename.replace(invisible,'');
  for (;;) {
    // Percent escapes can hide part of a path or the account key inside a provider filename.
    const next=decoded.replace(/%([a-f0-9]{2})/gi,(_,hex) => String.fromCharCode(parseInt(hex,16))).replace(invisible,'');
    if (next === decoded) break;
    decoded=next;
  }
  if (decoded.includes(token)) return '';
  const name=decoded.split(/[\\/]/).at(-1);
  return name?.trim().slice(0,300) ?? '';
}

function searchNextRow(row) {
  return row <= searchMaximumRow ? {row,file:0} : null;
}

async function scanSearchKind(kind,start,terms,token,fetchImpl,signal) {
  const matches=[];
  const found=new Set();
  let next=start,available=false;
  for (let page=0;page<3 && next;page++) {
    const {row,file}=next;
    const limit=Math.min(searchPageSize,searchMaximumRow-row+1);
    let items;
    try {
      items=await readLibrary(kind,{offset:String(row),limit:String(limit),bypass_cache:'true'},token,fetchImpl,signal,true);
      if (!Array.isArray(items)) throw new RelayFailure('source');
    } catch (error) {
      return {matches,next,available,partial:true,reason:error?.reason};
    }
    available=true;
    for (const [index,item] of items.slice(0,limit).entries()) {
      const collection=typeof item?.name === 'string' ? item.name.slice(0,500) : '';
      const files=ownedVideos(item,kind);
      const end=Math.min(files.length,searchMaximumFile+1);
      for (let position=index===0 ? file : 0;position<end;position++) {
        const {reference,filename}=files[position];
        const name=searchResultName(filename,token);
        if (!name) continue;
        const text=searchWords(collection+' '+filename+' '+name).join(' ');
        if (!terms.every(word => text.includes(word))) continue;
        const key=reference.torrentId+':'+reference.fileId;
        if (found.has(key)) continue;
        found.add(key);
        const after=position+1 < end ? {row:row+index,file:position+1} : searchNextRow(row+index+1);
        matches.push({video:{...reference,name},after});
        if (matches.length > searchResultLimit) return {matches,next:after,available,partial:false};
      }
    }
    next=items.length < limit ? null : searchNextRow(row+limit);
  }
  return {matches,next,available,partial:false};
}

async function searchOwnedVideos(query,cursor,token,fetchImpl,requestSignal) {
  requireTorBoxKey(token);
  const term=typeof query === 'string' ? query.trim() : '';
  if (term.length < 2 || term.length > 160 || /[\x00-\x1f\x7f]/.test(term)) throw new RelayFailure('source');
  const words=searchWords(term);
  if (!words.length) throw new RelayFailure('source');
  const kinds=Object.keys(endpoints);
  const starts=searchPositions(cursor,kinds);
  const signal=AbortSignal.any([requestSignal,AbortSignal.timeout(14_000)]);
  const sections=await Promise.all(kinds.map((kind,index) => scanSearchKind(kind,starts[index],words,token,fetchImpl,signal)));
  requestSignal.throwIfAborted();
  const partial=sections.some(section => section.partial);
  if (partial && !sections.some(section => section.available)) {
    throw new RelayFailure(sections.some(section => section.reason === 'credentials') ? 'credentials' : 'source');
  }

  const consumed=sections.map(() => 0);
  const videos=[];
  // Interleave the libraries so a large pack cannot monopolize a search page.
  while (videos.length < searchResultLimit && sections.some((section,index) => consumed[index] < section.matches.length)) {
    for (const [index,section] of sections.entries()) {
      if (videos.length === searchResultLimit) break;
      const match=section.matches[consumed[index]];
      if (!match) continue;
      consumed[index]++;
      videos.push(match.video);
    }
  }
  const next=sections.map(({matches,next},index) => {
    if (consumed[index] === matches.length) return next;
    return consumed[index] === 0 ? starts[index] : matches[consumed[index]-1].after;
  });
  const nextCursor=next.some(Boolean) ? next.map(position =>
    position ? String(position.row)+(position.file ? '.'+position.file : '') : '-').join(',') : null;
  return {videos,nextCursor,partial};
}

async function signOwnedFile(reference,token,fetchImpl,signal) {
  const {kind,torrentId,fileId}=reference;
  const {section,id}=endpoints[kind];
  const options={redirect:'manual',signal:AbortSignal.any([signal,AbortSignal.timeout(8_000)])};
  const downloadUrl=new URL(section+'/requestdl',api);
  downloadUrl.search=new URLSearchParams({token,[id]:String(torrentId),file_id:String(fileId),redirect:'false',append_name:'true'}).toString();
  let download;
  try {
    download=await fetchImpl(downloadUrl,{...options,headers:{Accept:'application/json'}});
  } catch {
    // A transport exception can include the complete signing URL.
    throw new RelayFailure('source','network');
  }
  let value;
  if (redirectStatuses.has(download.status)) {
    const target=redirectLocation(download,downloadUrl);
    const source=trustedOwnedDownload(target,token);
    if (!source) throw new RelayFailure('invalid-redirect-location');
    return source;
  } else if (download.ok) {
    const result=await boundedJson(download,16*1024).catch(()=>null);
    if (result?.success===true) value=result.data;
    else if (result?.error==='BAD_TOKEN' || result?.error==='NO_AUTH') throw new RelayFailure('credentials');
  } else {
    await download.body?.cancel().catch(()=>{});
    if (download.status===401) throw new RelayFailure('credentials');
    if (download.status===404 || download.status===410) throw new RelayFailure('source','unavailable');
  }
  const source=trustedOwnedDownload(value,token);
  if (!source) throw new RelayFailure('source');
  return source;
}

async function resolveOwnedFile(reference,token,fetchImpl,signal,retry) {
  const {kind,torrentId,fileId}=reference;
  const item=await readLibrary(kind,{id:String(torrentId),bypass_cache:'true'},token,fetchImpl,signal);
  if (retry) {
    // Reuse this fresh account read. A changed or duplicate child may not inherit a signed link.
    const lookup=playbackLookup(retry.lookup);
    const expected=retry.candidate;
    if (!lookup?.episode || !expected.fileKey || !Array.isArray(item?.files) ||
        item.files.filter(file=>file?.id===fileId).length!==1) throw new RelayFailure('source','unavailable');
    const child=titleFiles(item,kind,lookup,true,token,()=>{}).find(file=>file.reference.fileId===fileId);
    if (!child || child.fileKey!==expected.fileKey || child.confidence!==expected.confidence ||
        child.edition!==expected.edition || child.quality!==expected.quality)
      throw new RelayFailure('source','unavailable');
    await retry.authorize();
    signal.throwIfAborted();
  } else if (!ownedVideos(item,kind).some(file=>file.reference.fileId===fileId)) throw new RelayFailure('source','unavailable');
  return signOwnedFile(reference,token,fetchImpl,signal);
}

function titleFiles(item,kind,lookup,includeQuality,token,onBlocked) {
  const collection=typeof item?.name==='string'?item.name.slice(0,500):'';
  function score({filename,mediaType},count) {
    if (['movie','tv'].includes(mediaType) && mediaType!==(lookup.episode===undefined?'movie':'tv')) return 0;
    return torBoxPlaybackMatch(filename,collection,lookup,count===1);
  }
  const files=ownedVideos(item,kind,blocked=>{
    if (blocked.some(file=>score(file,blocked.length))) onBlocked();
  });
  return files.flatMap(file=>{
    const {reference,filename,bytes,mediaType}=file;
    const confidence=score(file,files.length);
    if(!confidence)return [];
    const edition=torBoxPlaybackEdition(filename,collection,lookup);
    return [{reference,confidence,edition,bytes,mediaType,...(includeQuality?{
      quality:resolutionTag(filename),filename:searchResultName(filename,token),
      fileKey:createHash('sha256').update(JSON.stringify([filename,bytes,mediaType])).digest('hex'),
    }:{})}];
  });
}

async function readQualityFiles(torrentId,value,token,fetchImpl,signal) {
  const lookup=playbackLookup(value);
  if(!lookup||!safeId(torrentId))throw new RelayFailure('source');
  const item=await readLibrary('torrent',{id:String(torrentId),bypass_cache:'true'},token,fetchImpl,signal);
  let blockedMatch=false;
  const matches=titleFiles(item,'torrent',lookup,true,token,()=>{blockedMatch=true;});
  if(!matches.length&&blockedMatch)throw new RelayFailure('source','unavailable');
  if(!matches.length&&ownedVideos(item,'torrent').length)throw new RelayFailure('not-found');
  return matches;
}

async function resolveOwnedTitle(value,token,fetchImpl,requestSignal,{scanMs=14_000,responseMs=8_000,retry=false,quality=false}={}) {
  const lookup=playbackLookup(value);
  if (!lookup) throw new RelayFailure('source');
  requireTorBoxKey(token);
  const signal=AbortSignal.any([requestSignal,AbortSignal.timeout(scanMs)]);
  const deadline=Date.now()+scanMs;
  const candidates=new Map();
  const limit=50;
  let exactMatch=false, blockedMatch=false;

  async function requestPage(kind,page) {
    const query={offset:String(page*limit),limit:String(limit),bypass_cache:'true'};
    try {
      return await readLibrary(kind,query,token,fetchImpl,signal,true,responseMs);
    } catch (error) {
      const delay=Math.max(100,error.retryAfterMs??450);
      if (!retry || (!error.retryable && error.name!=='TimeoutError') || signal.aborted ||
          Date.now()+delay>=deadline) throw error;
      await sleep(delay,undefined,{signal});
      return readLibrary(kind,query,token,fetchImpl,signal,true,responseMs);
    }
  }

  async function scan(kind) {
    for (let page=0;page<12;page++) {
      if (page>0 && exactMatch && !quality) return true;
      const items=await requestPage(kind,page);
      if (!Array.isArray(items)) throw new RelayFailure('source');
      for (const item of items.slice(0,limit)) {
        for (const candidate of titleFiles(item,kind,lookup,quality,token,()=>{blockedMatch=true;})) {
          const {reference,confidence}=candidate;
          exactMatch ||= confidence===3;
          const key=[kind,reference.torrentId,reference.fileId].join(':');
          candidates.set(key,candidate);
        }
      }
      if (items.length<limit) return true;
    }
    return false;
  }

  const sections=await Promise.allSettled(Object.keys(endpoints).map(scan));
  requestSignal.throwIfAborted();
  const ranked=[...candidates.values()].sort((a,b)=>b.confidence-a.confidence ||
    a.reference.kind.localeCompare(b.reference.kind) || a.reference.torrentId-b.reference.torrentId ||
    a.reference.fileId-b.reference.fileId);
  if (!ranked.length) {
    if (sections.some(result=>result.status==='rejected' && result.reason?.reason==='credentials')) {
      throw new RelayFailure('credentials');
    }
    if (blockedMatch) throw new RelayFailure('source','unavailable');
    throw new RelayFailure(sections.every(result=>result.status==='fulfilled' && result.value===true)?'not-found':'source');
  }
  let best=ranked[0];
  if(quality){
    const sameTitle=ranked.filter(candidate=>candidate.confidence===best.confidence);

    // Keep the file array and retain partial scan knowledge for the quality coordinator.
    if(!sections.every(result=>result.status==='fulfilled' && result.value===true))
      Object.defineProperty(sameTitle,'incomplete',{value:true});
    return sameTitle.sort((a,b)=>height(b.quality)-height(a.quality));
  }
  if (best.confidence===1) {
    best=yearlessChoice(ranked,lookup,sections.every(result=>result.status==='fulfilled' && result.value===true));
    if(!best)throw new RelayFailure('ambiguous','choose-file');
  }
  if (ranked.some(candidate=>candidate.confidence===best.confidence && candidate.edition!==best.edition)) {
    throw new RelayFailure('ambiguous');
  }
  for (const candidate of best.confidence===1?[best]:ranked.filter(candidate=>candidate.confidence===best.confidence && candidate.edition===best.edition).slice(0,4)) {
    try {
      return {reference:candidate.reference,source:await signOwnedFile(candidate.reference,token,fetchImpl,requestSignal)};
    } catch (error) {
      requestSignal.throwIfAborted();
      if (error instanceof RelayFailure && ['credentials','invalid-redirect-location','redirect-limit'].includes(error.reason)) throw error;
    }
  }
  throw new RelayFailure('source');
}

// Pin the size across probe, conversion and seeks for this one CDN resource.
function inputRange(response,range,knownSize) {
  const mismatch=()=>{throw new RelayFailure('upstream-range-mismatch');};
  if (response.status===416) throw new RelayFailure('range-unsatisfiable');
  const [from,to]=range ? range.slice(6).split('-') : ['0',''];
  const length=response.headers.get('content-length');
  if (response.status===200) {
    if (Number(from)!==0) mismatch();
    if (length===null) return {size:knownSize};
    if (!/^\d+$/.test(length) || !Number.isSafeInteger(Number(length)) ||
        (knownSize!==undefined && Number(length)!==knownSize)) mismatch();
    return {size:Number(length)};
  }
  if (response.status!==206) throw new RelayFailure('source');
  const match=/^bytes (\d+)-(\d+)\/(\d+|\*)$/i.exec(response.headers.get('content-range')??'');
  if (!range || !match) mismatch();
  const start=Number(match[1]),end=Number(match[2]);
  const size=match[3]==='*'?undefined:Number(match[3]);
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start!==Number(from) ||
      end<start || (to && end>Number(to)) || (knownSize!==undefined && size!==knownSize) ||
      (size!==undefined && (!Number.isSafeInteger(size) || end>=size)) ||
      (length!==null && (!/^\d+$/.test(length) || Number(length)!==end-start+1))) mismatch();
  return {size,bytes:end-start+1};
}

function redirectLocation(response,base) {
  // Don't wait for a redirect body to drain, or surface URL parser errors.
  response.body?.cancel().catch(()=>{});
  const raw=response.headers.get('location');
  const next=raw && raw.trim() && !/[\x00-\x20\x7f]/.test(raw) && URL.parse(raw,base);
  if (!next) throw new RelayFailure('invalid-redirect-location');
  if (next.href===String(base)) throw new RelayFailure('redirect-limit');
  return next.href;
}

async function fetchInput(source,fetchImpl,options,token,budget) {
  // Other media providers share openInput. Preserve their no-redirect policy.
  if (!trustedCdn(source)) return fetchImpl(source,{...options,redirect:'error'});
  const seen=new Set();
  let target=source;
  for (let hop=0;hop<=budget;hop++) {
    options.signal.throwIfAborted();
    seen.add(target);
    const response=await fetchImpl(target,{...options,redirect:'manual'});
    if (!redirectStatuses.has(response.status)) return response;
    const next=redirectLocation(response,target);
    if (!trustedCdn(next,token) || containsCredential(target,token)) {
      throw new RelayFailure('invalid-redirect-location');
    }
    if (seen.has(next)) break;
    target=next;
  }
  throw new RelayFailure('redirect-limit');
}

async function sendInput(body,res,remaining,signal,timeoutMs,stall) {
  const reader=body.getReader();
  const cancel=()=>reader.cancel().catch(()=>{});
  signal.addEventListener('abort',cancel,{once:true});
  try {
    signal.throwIfAborted();
    for (;;) {
      // Measure only outstanding reads. Downstream drain can take arbitrarily long.
      const timer=setTimeout(stall,timeoutMs);
      let chunk;
      try {
        do {chunk=await reader.read();} while (!chunk.done && !chunk.value.byteLength);
      } finally {clearTimeout(timer);}
      signal.throwIfAborted();
      if (chunk.done) break;
      if (remaining!==undefined) {
        remaining-=chunk.value.byteLength;
        if (remaining<0) throw new RelayFailure('upstream-range-mismatch');
      }
      if (!res.write(chunk.value)) await once(res,'drain',{signal});
    }
    if (remaining) throw new RelayFailure('upstream-range-mismatch');
    res.end();
  } finally {
    signal.removeEventListener('abort',cancel);
    cancel();
    reader.releaseLock();
  }
}

async function openInput(source,fetchImpl,signal,{bodyTimeoutMs=15_000,onStall,token='',redirectBudget=maxRedirects}={}) {
  const filePath='/'+randomUUID();
  const upstreamAbort=new AbortController();
  const clients=new Set();
  let knownSize,failure;
  const server=http.createServer(async(req,res)=>{
    const range=req.headers.range;
    if (req.headers.host!=='127.0.0.1:'+server.address()?.port || req.headers.origin || req.url!==filePath ||
        !['GET','HEAD'].includes(req.method) || (range && !/^bytes=\d{1,16}-\d{0,16}$/.test(range)) || clients.size>=3) {
      res.writeHead(404,{'Cache-Control':'no-store'}).end();
      return;
    }
    const client=new AbortController();
    clients.add(client);
    const closed=()=>client.abort();
    res.once('close',closed);
    const read=AbortSignal.any([signal,upstreamAbort.signal,client.signal]);
    const headerTimer=setTimeout(closed,12_000);
    try {
      // A failed input is terminal, even if FFmpeg reopens the loopback URL.
      if (failure) throw new RelayFailure(failure);
      const response=await fetchInput(source,fetchImpl,{
        method:req.method,
        headers:{'Accept-Encoding':'identity',...(range?{Range:range}:{})},
        credentials:'omit',
        signal:read,
      },token,redirectBudget);
      clearTimeout(headerTimer);
      let window;
      try {
        window=inputRange(response,range,knownSize);
        const encoding=response.headers.get('content-encoding');
        if (encoding && encoding!=='identity') throw new RelayFailure('source');
        knownSize=window.size;
      } catch (error) {
        client.abort();
        await response.body?.cancel().catch(()=>{});
        throw error;
      }
      for (const name of ['accept-ranges','content-range','content-length']) {
        const value=response.headers.get(name);
        if (value) res.setHeader(name,value);
      }
      res.writeHead(response.status,{'Content-Type':'application/octet-stream','Cache-Control':'no-store'});
      if (response.body && req.method==='GET') {
        await sendInput(response.body,res,window.bytes,read,bodyTimeoutMs,()=>{
          failure??='upstream-stalled';
          client.abort();
          onStall?.();
        });
      } else res.end();
    } catch (error) {
      const headers={'Cache-Control':'no-store'};
      const unsatisfiable=error.reason==='range-unsatisfiable';
      if (unsatisfiable || ['upstream-range-mismatch','upstream-stalled','invalid-redirect-location','redirect-limit'].includes(error.reason)) {
        failure??=error.reason;
        headers['X-Orbit-Error']=failure;
        client.abort();
      }
      if (!res.headersSent && !res.destroyed) res.writeHead(unsatisfiable?416:502,headers).end();
      else res.destroy();
    } finally {
      clearTimeout(headerTimer);
      res.removeListener('close',closed);
      clients.delete(client);
    }
  });
  server.maxConnections=4;
  server.headersTimeout=5_000;
  await new Promise((resolve,reject)=>{
    server.once('error',reject);
    server.listen(0,'127.0.0.1',resolve);
  });
  const stop=()=>{
    upstreamAbort.abort();
    server.closeAllConnections();
    server.close();
  };
  signal.addEventListener('abort',stop,{once:true});
  if (signal.aborted) stop();
  return {get failure(){return failure;},url:'http://127.0.0.1:'+server.address()?.port+filePath,close(){
    signal.removeEventListener('abort',stop);
    stop();
  }};
}

function chapterSkipKind(title) {
  if (typeof title!=='string' || title.length>160) return undefined;
  const label=title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
  if (/^(?:intro(?:duction)?|opening(?: (?:credits|titles?|theme(?: song)?|sequence))?|main titles?|titles? sequence)$/.test(label)) return 'intro';
  if (/^(?:(?:(?:previous )?episode |series |season )?recap|previously(?: on(?: .+)?)?)$/.test(label)) return 'recap';
  if (/^(?:credits|(?:end|ending|closing|final) (?:credits|titles?))$/.test(label)) return 'credits';
}

function chapterTime(value) {
  if (typeof value==='number') return value;
  return typeof value==='string' && /^\d+(?:\.\d+)?$/.test(value) ? Number(value) : NaN;
}

function chapterSkipSegments(chapters,duration) {
  if (!Array.isArray(chapters) || !Number.isFinite(duration) || duration<=0) return [];
  const segments=new Map();
  for (const chapter of chapters) {
    const kind=chapterSkipKind(chapter?.tags?.title ?? chapter?.tags?.TITLE);
    if (!kind) continue;
    const start=chapterTime(chapter.start_time),end=chapterTime(chapter.end_time);
    if (!Number.isFinite(start) || !Number.isFinite(end) || start<0 || end<=start || end>duration) continue;
    segments.set(kind+':'+start+':'+end,{kind,start,end});
  }
  return [...segments.values()].sort((a,b)=>a.start-b.start || a.end-b.end).slice(0,24);
}

async function probeMedia(executable,url,signal) {
  try {
    const probeSignal=AbortSignal.any([signal,AbortSignal.timeout(20_000)]);
    const formatEntries='format=duration,format_name';
    const inspect=async (entries,maxBuffer)=>{
      const {stdout}=await run(executable,['-v','error',...inputOptions,...movOptions,'-show_entries',entries,
        '-of','json',url],{maxBuffer,signal:probeSignal});
      return JSON.parse(stdout);
    };
    let info;
    try {
      info=await inspect(formatEntries+':chapter=start_time,end_time:chapter_tags=title',64*1024);
    } catch (error) {
      // Oversized optional chapter tags must not prevent an otherwise playable file from opening.
      if (error?.code!=='ERR_CHILD_PROCESS_STDIO_MAXBUFFER') throw error;
      info=await inspect(formatEntries,8192);
    }
    const {format,chapters}=info;
    const duration=Number(format?.duration);
    const demuxer=format?.format_name?.split(',')[0];
    if (Number.isFinite(duration) && duration>maxDuration) throw new RelayFailure('limits');
    if (!Number.isFinite(duration) || duration<=0 || !['mov','matroska','avi'].includes(demuxer)) throw new RelayFailure('source');
    return {duration,demuxer,skipSegments:chapterSkipSegments(chapters,duration)};
  } catch (error) {
    if (error instanceof RelayFailure) throw error;
    throw new RelayFailure('source');
  }
}

function playlistSegments(text) {
  const segments=[];
  let duration;
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith('#EXTINF:')) duration=Number(line.slice(8).split(',')[0]);
    else if (line && !line.startsWith('#')) {
      const name='segment-'+String(segments.length).padStart(6,'0')+'.ts';
      if (line!==name || !Number.isFinite(duration) || duration<=0 || duration>10) throw new RelayFailure('conversion');
      segments.push({name,duration});
      duration=undefined;
    }
  }
  return segments;
}

async function encodeAndPublish({ffmpeg,url,folder,duration,demuxer,signal,publish}) {
  const playlist=path.join(folder,'output.m3u8');
  const maxRate=Math.min(1_800,Math.floor(maxTotal*0.85*8/duration/1000)-160);
  const cancel=new AbortController();
  const uploadSignal=AbortSignal.any([signal,cancel.signal]);
  const child=spawn(ffmpeg,[
    '-nostdin','-hide_banner','-v','error','-readrate',String(readAheadRate),...inputOptions,'-f',demuxer,
    ...(demuxer==='mov'?movOptions:[]),'-i',url,
    '-map','0:v:0','-map','0:a:0?','-sn','-dn','-map_metadata','-1','-map_chapters','-1','-t',String(duration),
    '-vf',"scale='min(1280,iw)':'min(720,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2",
    '-c:v','libx264','-preset','veryfast','-pix_fmt','yuv420p','-threads','2','-crf','23',
    '-maxrate',maxRate+'k','-bufsize',2*maxRate+'k','-force_key_frames','expr:gte(t,n_forced*'+segmentSeconds+')',
    '-c:a','aac','-ac','2','-b:a','128k','-f','hls','-hls_time',String(segmentSeconds),'-hls_playlist_type','event',
    '-hls_flags','independent_segments+temp_file','-hls_segment_filename',path.join(folder,'segment-%06d.ts'),playlist,
  ],{cwd:folder,stdio:'ignore',signal});
  let exited=false,completed=false;
  const close=new Promise(resolve=>{
    child.once('error',()=>{exited=true;});
    child.once('close',code=>{completed=code===0;exited=true;resolve();});
  });
  let sequence=0,total=0,paused=false,upload;
  async function publishSegment(segment,number) {
    const file=path.join(folder,segment.name);
    const {size}=await fs.stat(file);
    total+=size;
    if (size<1 || size>maxSegment || total>maxTotal) throw new RelayFailure('limits');
    const bytes=await fs.readFile(file);
    await publish(number,segment.duration,bytes,uploadSignal);
    await fs.unlink(file);
  }
  try {
    while (!signal.aborted) {
      const wasExited=exited;
      const text=await fs.readFile(playlist,'utf8').catch(error=>{
        if (error.code==='ENOENT') return '';
        throw error;
      });
      if (text.length>1024*1024) throw new RelayFailure('limits');
      const segments=playlistSegments(text);
      const pending=segments.length-sequence;
      if (pending>uploadHighWater*3) throw new RelayFailure('limits');
      // A slow upload must apply backpressure without holding up the encoder
      // when bandwidth is available. Keep exactly one ordered upload in flight.
      if (!exited && !paused && pending>=uploadHighWater) {
        paused=child.kill('SIGSTOP');
      } else if (!exited && paused && pending<=uploadLowWater) {
        child.kill('SIGCONT');
        paused=false;
      }
      if (!upload && pending) {
        upload=publishSegment(segments[sequence],sequence).then(()=>({}),error=>({error}));
      }
      if (wasExited && !upload) {
        if (!completed || !sequence) throw new RelayFailure('conversion');
        break;
      }
      const tick=sleep(180);
      const result=upload?await Promise.race([upload,tick]):await tick;
      if (result) {
        upload=undefined;
        if (result.error) throw result.error;
        sequence++;
      }
    }
    signal.throwIfAborted();
  } finally {
    cancel.abort();
    if (!exited && paused) child.kill('SIGCONT');
    if (!exited) child.kill('SIGTERM');
    const fallback=setTimeout(()=>child.kill('SIGKILL'),3_000);
    try {await Promise.all([close,upload]);} finally {clearTimeout(fallback);}
  }
}

function createVideoWorker({transport,getToken,ffmpeg,ffprobe,fetchImpl=fetch,bodyTimeoutMs,tempRoot=os.tmpdir(),findConfiguredOffers=configuredSourceOffers}) {
  const lifetime=new AbortController();
  let loop,searchLoop,pendingCredentials,token='',checkCredentialsAt=0;
  async function localCredentials() {
    if (pendingCredentials) return pendingCredentials;
    if (Date.now()<checkCredentialsAt) return token;
    pendingCredentials=Promise.resolve().then(getToken).catch(() => '').then(saved => {
      token=typeof saved === 'string' && torBoxKey.test(saved) ? saved : '';
      // Reading the desktop keyring can launch an OS helper.
      checkCredentialsAt=Date.now()+15_000;
      return token;
    }).finally(() => {pendingCredentials=undefined;});
    return pendingCredentials;
  }

  async function perform(job,claimToken) {
    if (!idPattern.test(job?.id ?? '')) return;
    let reference=normalizeReference(job.reference);
    const deadline=AbortSignal.timeout((maxDuration+90)*1000);
    const stalled=new AbortController();
    const signal=AbortSignal.any([lifetime.signal,deadline,stalled.signal]);
    let input,folder,stage='source';
    try {
      let source;
      if (typeof job.source==='string') {
        if (!reference || job.lookup!==undefined) throw new RelayFailure('source');
        // ORB-QA-074: without local credentials we still rely on the website
        // to revalidate supplied links. Its claim-time contract remains open.
        source=claimToken
          ? await resolveOwnedFile(reference,claimToken,fetchImpl,signal)
          : trustedCdn(job.source,claimToken);
      } else if (reference) {
        if (job.lookup!==undefined) throw new RelayFailure('source');
        source=await resolveOwnedFile(reference,claimToken,fetchImpl,signal);
      } else {
        if (job.reference!==undefined || !job.lookup) throw new RelayFailure('source');
        ({reference,source}=await resolveOwnedTitle(job.lookup,claimToken,fetchImpl,signal));
      }
      if (!source) throw new RelayFailure('source');
      // Reserve one hop for the signing response when resolving an owned file.
      input=await openInput(source,fetchImpl,signal,{bodyTimeoutMs,onStall:()=>stalled.abort(),
        token:claimToken,redirectBudget:maxRedirects-(typeof job.source==='string'&&!claimToken?0:1)});
      const {duration,demuxer,skipSegments}=await probeMedia(ffprobe,input.url,signal);
      if (input.failure) throw new RelayFailure(input.failure);
      stage='conversion';
      await transport.control({action:'prepare',id:job.id,duration,reference,...(skipSegments.length?{skipSegments}:{})},signal);
      folder=await fs.mkdtemp(path.join(tempRoot,'orbit-video-'));
      await encodeAndPublish({ffmpeg,url:input.url,folder,duration,demuxer,signal,
        publish:(sequence,duration,bytes,uploadSignal)=>transport.segment({id:job.id,sequence,duration,bytes},uploadSignal)});
      if (input.failure) throw new RelayFailure(input.failure);
      await transport.control({action:'finish',id:job.id},signal);
    } catch (error) {
      if (!lifetime.signal.aborted) {
        let reason=deadline.aborted?'limits':input?.failure??(error instanceof RelayFailure?error.reason:stage);
        let candidates=[];
        if (reason==='not-found' && job.searchConfiguredSources===true && job.reference===undefined && job.source===undefined) {
          const lookup=playbackLookup(job.lookup);
          if (lookup) {
            try {
              const found=await findConfiguredOffers(lookup,signal);
              candidates=exactSourceCandidates(found,lookup).filter(candidate=>!containsCredential(candidate.name,claimToken));
            } catch (failure) {
              reason=failure instanceof SourceSearchError?failure.reason:'source';
            }
          }
        }
        await transport.control({action:'fail',id:job.id,reason,...(candidates.length?{candidates}:{})},lifetime.signal).catch(()=>{});
      }
    } finally {
      input?.close();
      if (folder) await fs.rm(folder,{recursive:true,force:true}).catch(()=>{});
    }
  }
  async function poll() {
    while (!lifetime.signal.aborted) {
      try {
        const claimToken=await localCredentials();
        const response=await transport.control({action:'claim',localTorBox:!!claimToken},lifetime.signal);
        if (response?.job) await perform(response.job,claimToken);
      } catch {
        // Temporary website or device authorization changes are rechecked on the next poll.
      }
      await sleep(3_500,undefined,{signal:lifetime.signal}).catch(()=>{});
    }
  }
  async function watchSearch(id,cancel,signal) {
    while (!signal.aborted) {
      await sleep(2_000,undefined,{signal}).catch(() => {});
      if (signal.aborted) return;
      try {
        const status=await transport.search({action:'active',id},signal);
        if (status?.active === false) cancel.abort();
      } catch {
        // A transient connection loss leaves the search active until its deadline.
      }
    }
  }
  async function search(job,claimToken) {
    if (!idPattern.test(job?.id ?? '')) return;
    const cancel=new AbortController();
    const signal=AbortSignal.any([lifetime.signal,cancel.signal]);
    const watcher=watchSearch(job.id,cancel,signal);
    try {
      const result=await searchOwnedVideos(job.query,job.cursor,claimToken,fetchImpl,signal);
      await transport.search({action:'complete',id:job.id,...result},signal);
    } catch (error) {
      if (signal.aborted) return;
      const reason=error?.reason === 'credentials' ? 'credentials' : 'source';
      await transport.search({action:'fail',id:job.id,reason},signal).catch(() => {});
    } finally {
      cancel.abort();
      await watcher;
    }
  }
  async function pollSearch() {
    let delay=3_500;
    while (!lifetime.signal.aborted) {
      try {
        const claimToken=await localCredentials();
        const response=await transport.search({action:'claim',localTorBox:!!claimToken},lifetime.signal);
        delay=3_500;
        if (response?.job) {
          await search(response.job,claimToken);
          continue;
        }
      } catch {
        delay=Math.min(20_000,delay*2);
      }
      await sleep(delay,undefined,{signal:lifetime.signal}).catch(() => {});
    }
  }
  return {
    start(){
      loop??=poll();
      if (typeof transport.search === 'function') searchLoop??=pollSearch();
    },
    async stop(){lifetime.abort();await Promise.all([loop,searchLoop]);},
  };
}

module.exports={createVideoWorker,normalizeReference,trustedCdn,resolveOwnedFile,resolveOwnedTitle,searchOwnedVideos,chapterSkipSegments,playlistSegments,openInput,
  // Quality sessions can reuse a saved reference. Keep the unchecked signer private.
  readQualityFiles,signOwnedFile:resolveOwnedFile,torBoxPlaybackMatch};
