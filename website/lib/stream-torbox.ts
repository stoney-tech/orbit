// Server-only provider operations. Never pass API tokens to the browser.
import {boundedJson} from './http-json';
import {formatTorBoxReference,torBoxId,torBoxKinds,type TorBoxKind,type TorBoxVideo} from './stream-torbox-ref';
import {torBoxAutoPlayConfidence,torBoxPlaybackEdition,torBoxPlaybackMatch,type StreamPlaybackLookup} from './stream-playback-lookup';

const apiBase = 'https://api.torbox.app/v1/api/';
export const torBoxPageSize = 25;
export const torBoxMaximumOffset = 10_000;
const encoder = new TextEncoder();
const decoder = new TextDecoder();
const rawVideo = /\.(?:mp4|m4v|mov|webm)$/i;
const transcodableVideo = /\.(?:mkv|avi)$/i;
const supplementalFile = /(?:^|[^\p{L}\p{N}])(?:samples?|trailers?|previews?|featurettes?|extras?|bonus)(?![\p{L}\p{N}])/iu;
const liveCdn = /(?:^|\.)tb-cdn\.(?:io|cx|st|earth|pw|to)$/;
const torBoxLibrary = {
  torrent: {endpoint:'torrents',idParameter:'torrent_id',streamType:'torrent'},
  usenet: {endpoint:'usenet',idParameter:'usenet_id',streamType:'usenet'},
  webdl: {endpoint:'webdl',idParameter:'web_id',streamType:'webdownload'},
} as const;
type TorBoxLibraryEndpoint = typeof torBoxLibrary[TorBoxKind]['endpoint'];
type TorBoxEndpoint = `${TorBoxLibraryEndpoint}/${'mylist'|'requestdl'}`|'stream/createstream';
type TorBoxFile = {video:TorBoxVideo;path:string;direct:boolean};
type PlaybackCandidate = {file:TorBoxFile;confidence:number;edition:string};
export type TorBoxPlayback = {url:string;format?:'hls'};
export type TorBoxSaveSource = {kind:'torrent'|'webdl';link:string};
export type TorBoxSaveSubmission =
  {kind:TorBoxSaveSource['kind'];status:'submitted';id:number} |
  {kind:TorBoxSaveSource['kind'];status:'queued';queuedId:number} |
  {kind:TorBoxSaveSource['kind'];status:'already-queued'};

async function encryptionKey(hex: string) {
  if (!/^[a-f\d]{64}$/i.test(hex)) throw new Error('Stream credential encryption is unavailable.');
  const bytes = Uint8Array.from(hex.match(/../g)!, byte => parseInt(byte, 16));
  return crypto.subtle.importKey('raw', bytes, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

export async function sealTorBoxToken(token: string, userId: string, masterKey: string) {
  if (!/^[A-Za-z0-9_.-]{16,256}$/.test(token)) throw new Error('Enter a valid TorBox API key.');
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await encryptionKey(masterKey);
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: encoder.encode('orbit:torbox:v1:' + userId) },
    key, encoder.encode(token),
  );
  const payload = new Uint8Array(12 + ciphertext.byteLength);
  payload.set(iv);
  payload.set(new Uint8Array(ciphertext), 12);
  return 'v1.' + btoa(String.fromCharCode(...payload));
}

export async function openTorBoxToken(sealed: string, userId: string, masterKey: string) {
  try {
    if (!/^v1\.[A-Za-z0-9+/=]{60,400}$/.test(sealed)) throw new Error();
    const payload = Uint8Array.from(atob(sealed.slice(3)), char => char.charCodeAt(0));
    const key = await encryptionKey(masterKey);
    const plaintext = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: payload.slice(0, 12), additionalData: encoder.encode('orbit:torbox:v1:' + userId) },
      key, payload.slice(12),
    );
    return decoder.decode(plaintext);
  } catch {
    throw new Error('TorBox credentials could not be unlocked.');
  }
}

export class TorBoxError extends Error {
 status:number;
 constructor(message:string,status:number) {
  super(message);
  this.status = status;
 }
}

export class TorBoxComputerPlayback extends TorBoxError {
 readonly video?:TorBoxVideo;
 constructor(video?:TorBoxVideo,message='This TorBox video needs conversion on your computer.') {
  super(message,403);
  this.video = video;
 }
}

class TorBoxUnusableLink extends TorBoxError {
 constructor() {super('TorBox did not return a usable playback link.',502);}
}

class TorBoxLibraryUnavailable extends TorBoxError {
 constructor() {super('Your TorBox plan does not provide access to this library.',403);}
}

async function torBoxRequest(token:string,endpoint:TorBoxEndpoint,query:URLSearchParams,signal?:AbortSignal) {
  const url = new URL(endpoint, apiBase);
  url.search = query.toString();
  const isLibrary = endpoint.endsWith('/mylist');
  const isDownload = endpoint.endsWith('/requestdl');
  try {
    const headers = {Accept:'application/json',...(!isDownload ? {Authorization:'Bearer ' + token} : {})};
    const response = await fetch(url, {
      headers,
      redirect: 'manual',
      signal: signal ? AbortSignal.any([signal,AbortSignal.timeout(7000)]) : AbortSignal.timeout(7000),
    });
    if (isDownload && response.status === 307) {
      // requestDownload validates the Location before it can leave this server.
      await response.body?.cancel().catch(() => {});
      return response.headers.get('Location');
    }
    if (!response.ok) {
      if ((isLibrary && [403,404].includes(response.status)) || ((endpoint === 'stream/createstream' || isDownload) && response.status === 403)) {
        const failure = await boundedJson(response,16 * 1024).catch(() => null) as {success?:boolean;error?:string}|null;
        if (response.status === 404 && failure?.success === true && failure.error === 'ITEM_NOT_FOUND') {
          return query.has('id') ? null : [];
        }
        if (response.status === 403 && ['PLAN_RESTRICTED_FEATURE','UPGRADE_REQUIRED'].includes(failure?.error ?? '')) {
          if (isLibrary) throw new TorBoxLibraryUnavailable();
          if (isDownload) throw new TorBoxError('TorBox does not allow this file to be downloaded on your plan.',403);
          throw new TorBoxComputerPlayback();
        }
      }
      await response.body?.cancel().catch(() => {});
      if (response.status === 429) throw new TorBoxError('TorBox is temporarily rate limited. Try again shortly.',429);
      if (response.status === 401 || response.status === 403) {
        throw new TorBoxError('TorBox rejected your API key. Check it in Settings.',502);
      }
      if ((response.status === 404 || response.status === 410) && (!isLibrary || query.has('id'))) {
        throw new TorBoxError('This video is unavailable in your TorBox library.',404);
      }
      throw Error();
    }
    const sizeLimit = isLibrary ? 2 * 1024 * 1024 : endpoint === 'stream/createstream' ? 512 * 1024 : 16 * 1024;
    const body = await boundedJson(response,sizeLimit) as {success?:boolean;error?:string;data?:unknown};
    if (body.success !== true) {
      if (endpoint === 'stream/createstream' && ['PLAN_RESTRICTED_FEATURE','UPGRADE_REQUIRED'].includes(body.error ?? '')) {
        throw new TorBoxComputerPlayback();
      }
      throw new Error();
    }
    return body.data;
  } catch (error) {
    if (error instanceof TorBoxError) throw error;
    // Never expose a provider URL or error body. The link endpoint authenticates via a query parameter.
    throw new Error('TorBox did not complete the request. Check your connection and API key.');
  }
}

export function torBoxSaveSource(value:unknown):TorBoxSaveSource|null {
  if (typeof value !== 'string' || !value || value.length > 4096 || /[\p{C}\s\\#]/u.test(value)) return null;
  const url = URL.parse(value);
  if (!url) return null;
  if (url.protocol === 'magnet:' && /^magnet:\?/i.test(value)) {
    const targets = url.searchParams.getAll('xt');
    const infoHash = targets.length === 1 && /^urn:btih:([a-f0-9]{40}|[a-z2-7]{32})$/i.exec(targets[0]);
    if (!infoHash) return null;
    // Only the info hash is needed. Do not forward tracker and web-seed addresses.
    return {kind:'torrent',link:'magnet:?xt=urn:btih:'+normalizeInfoHash(infoHash[1])};
  }
  if (url.protocol !== 'https:' || !/^https:\/\//i.test(value) || url.username || url.password || url.port ||
      !publicWebDownloadHost(url.hostname)) return null;
  return {kind:'webdl',link:value};
}

function normalizeInfoHash(value:string) {
  if (value.length === 40) return value.toLowerCase();
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let hash = '';
  let buffer = 0;
  let bits = 0;
  for (const char of value.toUpperCase()) {
    buffer = (buffer << 5) | alphabet.indexOf(char);
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      hash += ((buffer >> bits) & 255).toString(16).padStart(2,'0');
    }
  }
  return hash;
}

function publicWebDownloadHost(host:string) {
  const labels = host.split('.');
  return labels.length >= 2 &&
    labels.every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label)) &&
    !/^\d+$/.test(labels.at(-1) ?? '') &&
    !/\.(?:localhost|local|localdomain|internal|intranet|home|lan|onion|arpa|invalid|test|example)$/i.test(host);
}

// Call only for an authorized save, including an enabled automatic save on Play.
export async function submitTorBoxSave(token:string,source:TorBoxSaveSource,signal?:AbortSignal):Promise<TorBoxSaveSubmission> {
  const verified = torBoxSaveSource(source.link);
  if (verified?.kind !== source.kind || embedsCredential(verified.link,token)) {
    throw new TorBoxError('This source cannot be saved to TorBox.',400);
  }
  const {kind,link} = verified;
  const existingId = await findOwnedSourceId(token,verified,signal);
  if (existingId !== undefined) return {kind,status:'submitted',id:existingId};
  const endpoint = kind === 'torrent' ? 'torrents/createtorrent' : 'webdl/createwebdownload';
  const body = kind === 'torrent' ? new FormData() : new URLSearchParams({link});
  if (kind === 'torrent') {
    body.set('magnet',link);
    body.set('seed','3');
    body.set('allow_zip','false');
  }
  let response:Response;
  let result:{success?:boolean;error?:string;detail?:string;data?:Record<string,unknown>}|null;
  try {
    response = await fetch(new URL(endpoint,apiBase),{
      method:'POST',
      headers:{Authorization:'Bearer '+token,Accept:'application/json'},
      body,
      redirect:'manual',
      signal:signal ? AbortSignal.any([signal,AbortSignal.timeout(12_000)]) : AbortSignal.timeout(12_000),
    });
    result = await boundedJson(response,32 * 1024).catch(() => null) as typeof result;
  } catch {
    throw new TorBoxError('Orbit could not confirm the save. Check your TorBox library before trying again.',502);
  }
  if (response.ok && result?.success === true) {
    const id = result.data?.[kind === 'torrent' ? 'torrent_id' : 'webdownload_id'];
    const queuedId = result.data?.queued_id;
    if (torBoxId(id)) return {kind,status:'submitted',id};
    if (torBoxId(queuedId)) return {kind,status:'queued',queuedId};
    throw new TorBoxError('Orbit could not confirm the save. Check your TorBox library before trying again.',502);
  }
  if (result?.error === 'DIFF_ISSUE' && result.detail === 'Download already queued.') {
    const id = await findOwnedSourceId(token,verified,signal).catch(() => undefined);
    return id === undefined ? {kind,status:'already-queued'} : {kind,status:'submitted',id};
  }
  if (response.status === 429) throw new TorBoxError('TorBox reached a download limit. Try again later.',429);
  if (result?.error === 'PLAN_RESTRICTED_FEATURE') throw new TorBoxError('Your TorBox plan does not support saving this source.',403);
  if (response.status === 401 || result?.error === 'BAD_TOKEN') throw new TorBoxError('TorBox rejected your API key. Check it in Settings.',502);
  if (response.status === 400 || response.status === 403 || response.status === 422) {
    throw new TorBoxError('TorBox declined this source. Choose another authorized source.',422);
  }
  throw new TorBoxError('Orbit could not confirm the save. Check your TorBox library before trying again.',502);
}

function videosFrom(item:unknown,kind:TorBoxKind):TorBoxFile[] {
  if (!item || typeof item !== 'object') return [];
  const torrent = item as {id?:unknown; download_finished?:unknown; download_present?:unknown; airlocked?:unknown; files?:unknown};
  if (!torBoxId(torrent.id) || torrent.download_finished !== true || torrent.download_present === false ||
      torrent.airlocked === true || !Array.isArray(torrent.files)) return [];
  const torrentId = torrent.id;
  const videos = new Map<number,TorBoxFile>();
  for (const file of torrent.files) {
    if (!file || typeof file !== 'object') continue;
    const {id,name,short_name,absolute_path,infected,zipped} = file as Record<string,unknown>;
    if (!torBoxId(id) || videos.has(id) || infected === true || zipped === true) continue;
    const filename = [name,short_name,absolute_path].find(value =>
      typeof value === 'string' && (rawVideo.test(value.trim()) || transcodableVideo.test(value.trim())));
    if (typeof filename !== 'string') continue;
    const displayPath = cleanFilePath(filename);
    const base = displayPath.split(/[\\/]/).at(-1)?.trim() ?? '';
    const absolutePath = typeof absolute_path === 'string' ? cleanFilePath(absolute_path) : '';
    const path = displayPath === base && absolutePath.split(/[\\/]/).at(-1) === base ? absolutePath : displayPath;
    const title = base.length > 200 ? base.slice(0,195) + base.slice(base.lastIndexOf('.')) : base;
    if (title) videos.set(id,{video:{torrentId,fileId:id,title,...(kind === 'torrent' ? {} : {kind})},path,direct:rawVideo.test(base)});
  }
  return [...videos.values()];
}

function cleanFilePath(path:string) {
  return path.replace(/[\x00-\x1f\x7f-\x9f]/g,'').trim().slice(-1000);
}

function collectionName(item:unknown) {
  return item && typeof item === 'object' && 'name' in item && typeof item.name === 'string'
    ? item.name.slice(0,500) : '';
}

type TorBoxLibraryOptions = {bypassCache?:boolean;includeFiles?:boolean};
async function libraryPage(token:string,kind:TorBoxKind,offset:number,limit:number,signal?:AbortSignal,options:TorBoxLibraryOptions={}) {
  const query = new URLSearchParams({offset:String(offset),limit:String(limit),files:options.includeFiles === false ? 'false' : 'true'});
  if (options.bypassCache) query.set('bypass_cache','true');
  const results = await torBoxRequest(token,`${torBoxLibrary[kind].endpoint}/mylist`,query,signal);
  if (!Array.isArray(results)) throw new Error('TorBox returned an invalid library response.');
  return {
    items: results.slice(0,limit) as unknown[],
    nextOffset: results.length >= limit && offset + limit <= torBoxMaximumOffset ? offset + limit : null,
  };
}

async function findOwnedSourceId(token:string,source:TorBoxSaveSource,signal?:AbortSignal) {
  return (await findOwnedSources(token,source.kind,new Set([source.link]),signal)).get(source.link);
}

export async function findOwnedTorrentSources(token:string,sources:readonly TorBoxSaveSource[],signal?:AbortSignal) {
  const links = new Set<string>();
  for (const source of sources.slice(0,20)) {
    const canonical = torBoxSaveSource(source.link);
    if (source.kind === 'torrent' && canonical?.kind === 'torrent') links.add(canonical.link);
  }
  return findOwnedSources(token,'torrent',links,signal);
}

function failedDownload(state:unknown) {
  return typeof state === 'string' && /^(?:error|errored|failed|dead|missing[ _-]*files|cancell?ed)$/i.test(state.trim());
}

async function findOwnedSources(token:string,kind:TorBoxSaveSource['kind'],links:Set<string>,requestSignal?:AbortSignal) {
  const found = new Map<string,number>();
  const timeout = AbortSignal.timeout(8000);
  const signal = requestSignal ? AbortSignal.any([requestSignal,timeout]) : timeout;
  const limit = 250;
  let offset:number|null = 0;
  for (let page = 0; page < 4 && offset !== null && found.size < links.size; page++) {
    const result = await libraryPage(token,kind,offset,limit,signal,{bypassCache:true,includeFiles:false});
    for (const item of result.items) {
      if (!item || typeof item !== 'object') continue;
      const {id,hash,magnet,original_url,download_finished,download_present,download_state} = item as Record<string,unknown>;
      if (!torBoxId(id) || (download_finished === true && download_present === false) || failedDownload(download_state)) continue;
      const torrentLink = typeof hash === 'string' && /^[a-f0-9]{40}$/i.test(hash) ?
        'magnet:?xt=urn:btih:'+hash.toLowerCase() : torBoxSaveSource(magnet)?.link;
      const link = kind === 'torrent' ? torrentLink : original_url;
      if (typeof link === 'string' && links.has(link) && !found.has(link)) found.set(link,id);
    }
    offset = result.nextOffset;
  }
  return found;
}

export async function listTorBoxVideos(token:string,offset=0,kind:TorBoxKind='torrent') {
  validateOffset(offset);
  const {items,nextOffset} = await libraryPage(token,kind,offset,torBoxPageSize);
  return {
    videos: [...new Map(items.flatMap(item => videosFrom(item,kind)).map(({video}) => [formatTorBoxReference(video),video])).values()],
    nextOffset,
  };
}

function validateOffset(offset:number) {
  if (!torBoxId(offset) || offset > torBoxMaximumOffset) throw new Error('Invalid TorBox page.');
}

function searchWords(value:string) {
  return value.normalize('NFKD').replace(/\p{M}/gu,'').toLocaleLowerCase('en').match(/[\p{L}\p{N}]+/gu) ?? [];
}

function validatedSearchWords(term:string) {
  const terms = term.length <= 240 ? searchWords(term) : [];
  if (!terms.length) throw new TorBoxError('Enter a TorBox filename or folder to search.',400);
  return terms;
}

async function scanTorBoxFiles(token:string,terms:string[],kind:TorBoxKind,signal:AbortSignal,offset:number,maxPages:number) {
  const videos = new Map<string,TorBoxVideo>();
  let nextOffset:number|null = offset;
  let partial = false;
  for (let page = 0; page < maxPages && nextOffset !== null && videos.size < torBoxPageSize; page++) {
    const result:Awaited<ReturnType<typeof libraryPage>>|null = await libraryPage(token,kind,nextOffset,torBoxPageSize,signal).catch(error => {
      if (page === 0) throw error;
      return null;
    });
    if (!result) {
      partial = true;
      break;
    }
    for (const item of result.items) {
      const folder = collectionName(item);
      for (const {video,path} of videosFrom(item,kind)) {
        const text = searchWords(`${folder} ${path}`).join(' ');
        if (terms.every(word => text.includes(word))) videos.set(formatTorBoxReference(video),video);
      }
    }
    nextOffset = result.nextOffset;
  }
  return {videos:[...videos.values()],nextOffset,...(partial ? {partial:true} : {})};
}

export async function findTorBoxVideos(token:string,term:string,kind:TorBoxKind,requestSignal:AbortSignal,offset=0) {
  validateOffset(offset);
  const terms = validatedSearchWords(term);
  const signal = AbortSignal.any([requestSignal,AbortSignal.timeout(12_000)]);
  const result = await scanTorBoxFiles(token,terms,kind,signal,offset,8);
  requestSignal.throwIfAborted();
  return result;
}

function torBoxSearchOffsets(cursor:string|undefined) {
  if (cursor === undefined) return torBoxKinds.map(() => 0);
  const values = cursor.split(',');
  if (values.length !== torBoxKinds.length || values.some(value =>
    value !== '-' && (!/^(0|[1-9][0-9]{0,4})$/.test(value) || Number(value) > torBoxMaximumOffset))) {
    throw new TorBoxError('Invalid TorBox search page.',400);
  }
  return values.map(value => value === '-' ? null : Number(value));
}

export async function findTorBoxLibraryVideos(token:string,term:string,requestSignal:AbortSignal,cursor?:string) {
  const terms = validatedSearchWords(term);
  const offsets = torBoxSearchOffsets(cursor);
  const signal = AbortSignal.any([requestSignal,AbortSignal.timeout(12_000)]);
  const results = await Promise.allSettled(torBoxKinds.map((kind,index) => {
    const offset = offsets[index];
    return offset === null ? null : scanTorBoxFiles(token,terms,kind,signal,offset,3);
  }));
  requestSignal.throwIfAborted();
  const videos = new Map<string,TorBoxVideo>();
  let partial = false;
  let completed = false;
  let failure:unknown;
  const next = results.map((result,index) => {
    if (result.status === 'rejected') {
      if (result.reason instanceof TorBoxLibraryUnavailable) return null;
      partial = true;
      failure ??= result.reason;
      return offsets[index];
    }
    if (!result.value) return null;
    completed = true;
    partial ||= result.value.partial === true;
    for (const video of result.value.videos) videos.set(formatTorBoxReference(video),video);
    return result.value.nextOffset;
  });
  if (!completed && failure && cursor === undefined) throw failure;
  const nextCursor = next.every(offset => offset === null) ? null : next.map(offset => offset ?? '-').join(',');
  return {videos:[...videos.values()],nextCursor,...(partial ? {partial:true} : {})};
}

export async function findTorBoxPlayback(token:string,lookup:StreamPlaybackLookup,requestSignal:AbortSignal) {
  const signal = AbortSignal.any([requestSignal,AbortSignal.timeout(12_000)]);
  const candidates = new Map<string,PlaybackCandidate>();
  let successfulPages = 0;
  let exactMatch = false;
  async function scan(kind:TorBoxKind) {
    let found = false;
    async function checkPage(offset:number,limit:number,bypassCache=false) {
      const result = await libraryPage(token,kind,offset,limit,signal,{bypassCache});
      successfulPages++;
      for (const item of result.items) {
        const name = collectionName(item);
        const files = videosFrom(item,kind);
        for (const file of files) {
          const confidence = torBoxPlaybackMatch(file.path,name,lookup,files.length === 1);
          if (!confidence) continue;
          found = true;
          exactMatch ||= confidence === 3;
          candidates.set(formatTorBoxReference(file.video),
            {file,confidence,edition:torBoxPlaybackEdition(file.path,name,lookup)});
        }
      }
      return result.nextOffset;
    }
    const firstPageSize = 50;
    let offset = await checkPage(0,firstPageSize);
    for (let page = 0; page < 10 && offset !== null && !exactMatch; page++) {
      offset = await checkPage(offset,100);
    }
    if (!found && !exactMatch) await checkPage(0,firstPageSize,true);
    return offset === null || exactMatch;
  }
  const sections = await Promise.allSettled(torBoxKinds.map(scan));
  const ranked = [...candidates.values()].sort((first,second) =>
    second.confidence-first.confidence || Number(second.file.direct)-Number(first.file.direct) ||
    torBoxKinds.indexOf(first.file.video.kind ?? 'torrent')-torBoxKinds.indexOf(second.file.video.kind ?? 'torrent'));
  const best = ranked[0];
  if (!best) {
    const failure = sections.find(section => section.status === 'rejected' && !(section.reason instanceof TorBoxLibraryUnavailable));
    if (!successfulPages && failure?.status === 'rejected') throw failure.reason;
    return sections.every(section => section.status === 'fulfilled' ? section.value : section.reason instanceof TorBoxLibraryUnavailable)
      ? {video:null} : {video:null,reason:'incomplete' as const};
  }
  if (ranked.some(candidate => candidate.confidence === best.confidence && candidate.edition !== best.edition)) {
    return {video:null,reason:'ambiguous' as const};
  }
  // A title-only match can be a same-name remake or regional version. Hold it for review
  // instead of playing it, and never fall back from a verified file to an unverified one.
  if (best.confidence < torBoxAutoPlayConfidence) return {video:null,reason:'review' as const};
  const playbackSignal = AbortSignal.any([requestSignal,AbortSignal.timeout(9_000)]);
  let unavailable:TorBoxError|undefined;
  const playable = ranked.filter(candidate => candidate.edition === best.edition &&
    candidate.confidence >= torBoxAutoPlayConfidence).slice(0,4);
  for (const {file} of playable) {
    try {
      return {video:file.video,...await requestPlayback(token,file,playbackSignal)};
    } catch (error) {
      if (!(error instanceof TorBoxUnusableLink) && (!(error instanceof TorBoxError) || ![403,404].includes(error.status))) throw error;
      if (!unavailable || (error instanceof TorBoxComputerPlayback && !(unavailable instanceof TorBoxComputerPlayback))) {
        unavailable = error;
      }
    }
  }
  if (unavailable) throw unavailable;
  return {video:null};
}

async function accountItem(token:string,torrentId:number,kind:TorBoxKind,signal?:AbortSignal,fresh=false) {
  if (!torBoxId(torrentId)) throw new TorBoxError('Invalid TorBox download.',400);
  const query = new URLSearchParams({id:String(torrentId),files:'true'});
  if (fresh) query.set('bypass_cache','true');
  const result = await torBoxRequest(token,`${torBoxLibrary[kind].endpoint}/mylist`,query,signal);
  const items = Array.isArray(result) ? result : [result];
  return items.find(item => item && typeof item === 'object' && item.id === torrentId) as
    ({download_finished?:unknown;download_state?:unknown;airlocked?:unknown}|undefined);
}

export async function checkTorBoxSave(token:string,kind:TorBoxKind,id:number,signal?:AbortSignal,lookup?:StreamPlaybackLookup,allowVerifiedSingleMovie=false) {
  const item = await accountItem(token,id,kind,signal,true).catch(error => {
    if (error instanceof TorBoxError && error.status === 404) return;
    throw error;
  });
  const files = videosFrom(item,kind);
  const pending = item?.download_finished === false && item.airlocked !== true && !failedDownload(item.download_state);
  const status = files.length ? 'ready' : pending ? 'pending' : 'unavailable';
  const name = collectionName(item);
  const videos = lookup ? files.map(({video,path}) => ({video,confidence:torBoxPlaybackMatch(path,name,lookup,files.length === 1)}))
    .filter(({confidence}) => confidence > 0).sort((a,b) => b.confidence - a.confidence).map(({video}) => video) :
    files.map(({video}) => video);
  if (allowVerifiedSingleMovie && lookup && lookup.episode === undefined && videos.length === 0) {
    const features = files.filter(file => !supplementalFile.test(file.path));
    if (features.length === 1) videos.push(features[0].video);
  }
  return {status,videos} as const;
}

async function accountFile(token:string,torrentId:number,fileId:number,kind:TorBoxKind,signal?:AbortSignal) {
  if (!torBoxId(fileId)) throw new TorBoxError('Invalid TorBox video.',400);
  const item = await accountItem(token,torrentId,kind,signal);
  const file = videosFrom(item,kind).find(({video}) => video.torrentId === torrentId && video.fileId === fileId);
  if (!file) {
    throw new TorBoxError('This video is unavailable in your TorBox library.',404);
  }
  return file;
}

async function requestDownload(token:string,video:TorBoxVideo,signal?:AbortSignal) {
  const {torrentId,fileId,kind='torrent'} = video;
  const {endpoint,idParameter} = torBoxLibrary[kind];
  const result = await torBoxRequest(token,`${endpoint}/requestdl`,new URLSearchParams({
    token,[idParameter]:String(torrentId),file_id:String(fileId),redirect:'false',append_name:'true',
  }),signal);
  if (requiresPrivateTorBoxDownload(result,token)) {
    throw new TorBoxComputerPlayback(video,'TorBox returned a private link. Open Orbit on your paired computer to play this file.');
  }
  return safeVideoUrl(result,token);
}

async function requestPlayback(token:string,file:TorBoxFile,signal?:AbortSignal,forceTranscode=false):Promise<TorBoxPlayback> {
  if (file.direct && !forceTranscode) return {url:await requestDownload(token,file.video,signal)};
  const {torrentId,fileId,kind='torrent'} = file.video;
  const result = await torBoxRequest(token,'stream/createstream',new URLSearchParams({
    id:String(torrentId),file_id:String(fileId),type:torBoxLibrary[kind].streamType,scrobbling_enabled:'false',
  }),signal).catch(error => {
    if (error instanceof TorBoxComputerPlayback) throw new TorBoxComputerPlayback(file.video);
    throw error;
  });
  const manifest = result && typeof result === 'object' && 'hls_url' in result ? result.hls_url : undefined;
  return {url:safeVideoUrl(manifest,token),format:'hls'};
}

function safeVideoUrl(value:unknown,token:string) {
  const url = typeof value === 'string' && value.length <= 4096 ? URL.parse(value) : null;
  if (!url || url.protocol !== 'https:' || url.username || url.password || url.port || url.hash ||
      (url.hostname !== 'torbox.app' && !url.hostname.endsWith('.torbox.app') && !liveCdn.test(url.hostname)) ||
      url.hostname === 'api.torbox.app' || embedsCredential(url.href,token)) {
    throw new TorBoxUnusableLink();
  }
  return url.href;
}

function requiresPrivateTorBoxDownload(value:unknown,token:string) {
  const url = typeof value === 'string' && value.length <= 4096 ? URL.parse(value) : null;
  if (!url || url.protocol !== 'https:' || url.username || url.password || url.port || url.hash ||
      !liveCdn.test(url.hostname) || !url.pathname.startsWith('/dld/')) return false;
  const credentials = url.searchParams.getAll('token');
  if (credentials.length !== 1 || credentials[0] !== token) return false;
  url.searchParams.delete('token');
  return !embedsCredential(url.href,token);
}

function embedsCredential(address:string,token:string) {
  let decoded = address;
  for (let depth = 0; depth < 3; depth++) {
    if (decoded.includes(token)) return true;
    // Account tokens are ASCII. Decode escapes independently of file-name encoding.
    const next = decoded.replace(/%([\da-f]{2})/gi,(_,hex:string) => String.fromCharCode(parseInt(hex,16)));
    if (next === decoded) return false;
    decoded = next;
  }
  return decoded.includes(token);
}

export async function getTorBoxVideoUrl(token:string,torrentId:number,fileId:number,signal?:AbortSignal,kind:TorBoxKind='torrent') {
  const file = await accountFile(token,torrentId,fileId,kind,signal);
  return requestDownload(token,file.video,signal);
}

export async function getTorBoxVideoPlayback(token:string,torrentId:number,fileId:number,signal?:AbortSignal,forceTranscode=false,kind:TorBoxKind='torrent') {
  const file = await accountFile(token,torrentId,fileId,kind,signal);
  return requestPlayback(token,file,signal,forceTranscode);
}
