import {env} from 'cloudflare:workers';
import {boundedJson} from './http-json';
import {playbackLookup,torBoxPlaybackEdition,torBoxPlaybackMatch,type StreamPlaybackLookup} from './stream-playback-lookup';
import {tmdbRequest} from './stream-tmdb';
import {checkTorBoxSave,findOwnedTorrentSources,getTorBoxVideoPlayback,openTorBoxToken,torBoxSaveSource,TorBoxComputerPlayback,TorBoxError,type TorBoxSaveSource} from './stream-torbox';
import {importOwnerStreamKeys} from './stream-owner-keys';

type OrionTarget = {imdbId:string;season?:number;episode?:number}|{tmdbId:string};
type CatalogueTarget = {type:'movie'|'tv';id:string;season?:number;episode?:number};
type Offer = {source:TorBoxSaveSource;lookup:StreamPlaybackLookup;catalogKey:string;autoSaveEligible?:true};

export type OrionOffer = {id:string;label:string;quality?:string;autoSaveEligible?:true};

const imdbPattern = /^tt[0-9]{7,12}$/;
const moviePattern = /^tmdb:movie:([1-9][0-9]{0,9})$/;
const episodePattern = /^tmdb:tv:([1-9][0-9]{0,9}):(0|[1-9][0-9]{0,2}):([1-9][0-9]{0,3})$/;
const offerLifetime = 10 * 60_000;
const qualityLabels:Record<string,string> = {
 hd8k:'8K',hd6k:'6K',hd4k:'4K',hd2k:'2K',hd1080:'1080p',hd720:'720p',sd:'SD',
};
const nonFeatureRelease = /(?:^|[ ._-])(?:cam(?:720|1080)?|scr(?:720|1080)?|dvdscr|bdscr|ts|hdts|hdcam|telecine|telesync|workprint)(?=[ ._-]|$)/i;
const encoder = new TextEncoder();
const decoder = new TextDecoder();

export class OrionError extends Error {
 readonly status:number;
 constructor(message:string,status:number) {
  super(message);
  this.status = status;
 }
}

function object(value:unknown):Record<string,unknown> {
 return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string,unknown> : {};
}

function integer(value:unknown,low:number,high:number):value is number {
 return typeof value === 'number' && Number.isSafeInteger(value) && value >= low && value <= high;
}

export function orionManualTarget(value:unknown):OrionTarget|null {
 const {imdbId,season,episode} = object(value);
 if (typeof imdbId !== 'string' || !imdbPattern.test(imdbId)) return null;
 if (season === undefined && episode === undefined) return {imdbId};
 if (!integer(season,0,1000) || !integer(episode,1,10_000)) return null;
 return {imdbId,season,episode};
}

function catalogueTarget(key:unknown,lookup:StreamPlaybackLookup):CatalogueTarget|null {
 if (typeof key !== 'string') return null;
 if (lookup.episode === undefined) {
  const movie = moviePattern.exec(key);
  return movie ? {type:'movie',id:movie[1]} : null;
 }
 const episode = episodePattern.exec(key);
 return episode && Number(episode[2]) === lookup.season && Number(episode[3]) === lookup.episode
  ? {type:'tv',id:episode[1],season:lookup.season,episode:lookup.episode} : null;
}

export function isPlaybackCatalogueKey(key:unknown,lookup:StreamPlaybackLookup):key is string {
 return catalogueTarget(key,lookup) !== null;
}

async function orionConnection(userId:string) {
 await importOwnerStreamKeys(userId);
 const stored = await env.DB!.prepare(
  "SELECT provider,sealed_key FROM orbit_stream_providers WHERE user_id=? AND provider IN ('orionoid','tmdb','torbox') AND sealed_key<>''"
 ).bind(userId).all<{provider:string;sealed_key:string}>();
 const keys = new Map(stored.results.map(row => [row.provider,row.sealed_key]));
 const sealedOrion = keys.get('orionoid');
 if (!sealedOrion) throw new OrionError('Add your Orion key in Settings first.',409);
 const {ORION_APP_KEY:appKey,STREAM_CREDENTIAL_SECRET:secret} = env;
 if (!appKey || !secret || !/^[a-f0-9]{64}$/i.test(secret)) {
  throw new OrionError('Orion is unavailable on the website right now.',503);
 }
 const userKey = await openTorBoxToken(sealedOrion,userId+':orionoid',secret).catch(() => null);
 if (!userKey) throw new OrionError('Orbit could not unlock the saved Orion key. Save it again in Settings.',409);
 return {appKey,userKey,secret,sealedTmdb:keys.get('tmdb'),sealedTorBox:keys.get('torbox')};
}

async function retrieveStreams(target:OrionTarget,connection:{appKey:string;userKey:string},limit:number,signal:AbortSignal,forOffers=false) {
 const series = 'imdbId' in target && target.episode !== undefined;
 const params = new URLSearchParams({
  mode:'stream',action:'retrieve',keyapp:connection.appKey,keyuser:connection.userKey,
  type:series ? 'show' : 'movie',limitcount:String(limit),
 });
 if ('imdbId' in target) params.set('idimdb',target.imdbId.slice(2));
 else params.set('idtmdb',target.tmdbId);
 if (series) {
  params.set('numberseason',String(target.season));
  params.set('numberepisode',String(target.episode));
 }
 if (forOffers) {
  params.set('streamtype','torrent');
  if (series) params.set('filepack','false');
 }
 const response = await fetch('https://api.orionoid.com',{
  method:'POST',headers:{Accept:'application/json'},body:params,redirect:'manual',
  signal:AbortSignal.any([signal,AbortSignal.timeout(8_000)]),
 });
 if (!response.ok) {
  await response.body?.cancel().catch(() => {});
  if (response.status === 429) throw new OrionError('Orion is rate limiting searches. Try again shortly.',429);
  throw new OrionError('Orion could not complete the search right now. Try again later.',502);
 }
 const payload = object(await boundedJson(response,512 * 1024));
 const result = object(payload.result);
 if (result.status !== 'success') {
  if (result.type === 'streammissing') return [];
  if (result.type === 'subscriptionstreams') throw new OrionError('Orion has reached the account’s stream lookup limit. Try again when more lookups are available.',429);
  if (result.type === 'appkey') throw new OrionError('Orion rejected the website’s application key.',503);
  if (result.type === 'userkey') throw new OrionError('Orion rejected your account key. Update it in Settings.',409);
  throw new OrionError('Orion could not complete the search right now. Try again later.',502);
 }
 const data = object(payload.data);
 if (data.type !== undefined && data.type !== (series ? 'show' : 'movie')) return [];
 const reportedIds = object(object(series ? data.show : data.movie).id);
 const reportedId = 'imdbId' in target ? reportedIds.imdb : reportedIds.tmdb;
 const requestedId = 'imdbId' in target ? target.imdbId.slice(2) : target.tmdbId;
 if (reportedId != null && ((typeof reportedId !== 'string' && typeof reportedId !== 'number') ||
     String(reportedId).replace(/^tt/i,'') !== requestedId)) return [];
 return Array.isArray(data.streams) ? data.streams.slice(0,limit) : [];
}

export async function countOrionMatches(userId:string,target:OrionTarget,signal:AbortSignal) {
 const connection = await orionConnection(userId);
 const streams = await retrieveStreams(target,connection,10,signal);
 return streams.length;
}

async function externalImdbId(target:CatalogueTarget,userId:string,secret:string,sealedTmdb:string|undefined,signal:AbortSignal) {
 if (!sealedTmdb) return null;
 try {
  const key = await openTorBoxToken(sealedTmdb,userId+':tmdb',secret);
  const {url,options} = tmdbRequest(key,target.type+'/'+target.id+'/external_ids',signal);
  const response = await fetch(url,options);
  if (!response.ok) {
   await response.body?.cancel().catch(() => {});
   return null;
  }
  const {id,imdb_id:imdbId} = object(await boundedJson(response,16 * 1024));
  return String(id) === target.id && typeof imdbId === 'string' && imdbPattern.test(imdbId) ? imdbId : null;
 } catch {
  return null;
 }
}

function orionCandidates(streams:unknown[],lookup:StreamPlaybackLookup,providerIdVerified=false) {
 const candidates = new Map<string,{source:TorBoxSaveSource;label:string;quality?:string;cached:boolean;confidence:number}>();
 for (const entry of streams) {
  const {stream,file,links,access,meta,video} = object(entry);
  if (object(stream).type !== 'torrent') continue;
  const {name,filename,hash,pack} = object(file);
  if (pack === true) continue;
  const label = typeof name === 'string' ? name.trim() : typeof filename === 'string' ? filename.trim() : '';
  const edition = object(meta).edition;
  if (!label || label.length > 240 || /[\p{C}]/u.test(label) || /:\/\/|magnet:\?/i.test(label) ||
      nonFeatureRelease.test(label) || edition === 'commentary' || edition === 'making') continue;
  const videoQuality = object(video).quality;
  if (typeof videoQuality === 'string' && /^(?:cam|scr)/.test(videoQuality)) continue;
  const confidence = torBoxPlaybackMatch(label,'',lookup,false,providerIdVerified);
  if (!confidence) continue;
  const declaredHash = typeof hash === 'string' && /^(?:[0-9a-f]{40}|[a-z2-7]{32})$/i.test(hash)
   ? torBoxSaveSource('magnet:?xt=urn:btih:'+hash) : null;
  const listedMagnet = Array.isArray(links)
   ? links.slice(0,10).map(torBoxSaveSource).find(source => source?.kind === 'torrent') : null;
  if (declaredHash && listedMagnet && declaredHash.link !== listedMagnet.link) continue;
  const source = listedMagnet ?? declaredHash;
  if (!source || source.kind !== 'torrent' || candidates.has(source.link)) continue;
  const quality = typeof videoQuality === 'string' && Object.hasOwn(qualityLabels,videoQuality) ? qualityLabels[videoQuality] : undefined;
  candidates.set(source.link,{source,label,quality,cached:object(access).torbox === true,confidence});
 }
 return [...candidates.values()].sort((left,right) =>
  Number(right.cached)-Number(left.cached) || right.confidence-left.confidence).slice(0,3);
}

async function releaseOffer(candidate:{source:TorBoxSaveSource;label:string;quality?:string;confidence:number},
 userId:string,catalogKey:string,lookup:StreamPlaybackLookup,secret:string):Promise<OrionOffer> {
 const {source,label,quality,confidence} = candidate;
 const automatic = confidence === 3 && (lookup.episode !== undefined || lookup.year !== undefined) &&
  torBoxPlaybackEdition(label,'',lookup) === '' ? {autoSaveEligible:true as const} : {};
 return {id:await sealOffer({source,lookup,catalogKey,...automatic},userId,secret),label,
  ...(quality ? {quality} : {}),...automatic};
}

export async function sealConfiguredSourceOffers(userId:string,catalogKey:string,lookup:StreamPlaybackLookup,input:unknown) {
 const secret = env.STREAM_CREDENTIAL_SECRET;
 if (!secret || !/^[0-9a-f]{64}$/i.test(secret) || !isPlaybackCatalogueKey(catalogKey,lookup) ||
     (lookup.episode === undefined && lookup.year === undefined) || !Array.isArray(input) || input.length > 3) return null;
 const streams = input.flatMap(entry => {
  const {hash,name} = object(entry);
  if (typeof hash !== 'string' || !/^[0-9a-f]{40}$/.test(hash) || typeof name !== 'string') return [];
  const label = name.normalize('NFKC').trim();
  if (!label || label.length > 240 || /[\\/\p{C}]|%[0-9a-f]{2}|[0-9a-f]{40}/iu.test(label) ||
      /\b(?:complete|season[ ._-]+pack|box[ ._-]*set|multi[ ._-]*episode)\b/i.test(label) ||
      /\.(?:zip|rar|7z|nfo|srt|txt|torrent)$/i.test(label)) return [];
  return [{stream:{type:'torrent'},file:{name:label,hash}}];
 });
 // Configured sources are not scoped by provider ID: title-only episode releases are offered for review only (never auto-saved).
 const candidates = orionCandidates(streams,lookup).filter(candidate => candidate.confidence === 3 ||
  (lookup.episode !== undefined && candidate.confidence === 1));
 if (!candidates.length) return null;
 const expiresAt = Date.now()+offerLifetime;
 const offers = await Promise.all(candidates.map(candidate => releaseOffer(candidate,userId,catalogKey,lookup,secret)));
 return {expiresAt,offers};
}

export async function findOrionOffers(userId:string,catalogKey:unknown,input:unknown,signal:AbortSignal) {
 const lookup = playbackLookup(input);
 const target = lookup && catalogueTarget(catalogKey,lookup);
 if (typeof catalogKey !== 'string' || !target || !lookup) throw new OrionError('Choose a movie or specific episode to look up on Orion.',400);
 const connection = await orionConnection(userId);
 const imdbId = await externalImdbId(target,userId,connection.secret,connection.sealedTmdb,signal);
 if (!imdbId && target.type === 'tv') throw new OrionError('This series has no verified IMDb ID for Orion search.',422);
 const identity:OrionTarget = imdbId ? {imdbId,season:target.season,episode:target.episode} : {tmdbId:target.id};
 const streams = await retrieveStreams(identity,connection,20,signal,true);
 // Orion results were requested by IMDb ID (or TMDB ID), so the provider ID already agrees.
 const candidates = orionCandidates(streams,lookup,true);
 if (candidates.length && connection.sealedTorBox) {
  const key = await openTorBoxToken(connection.sealedTorBox,userId+':torbox',connection.secret).catch(() => null);
  if (key) {
   const owned = await findOwnedTorrentSources(key,candidates.map(candidate => candidate.source),signal);
   if (owned.size) {
    for (const id of owned.values()) {
     const verified = await checkTorBoxSave(key,'torrent',id,signal,lookup,true);
     if (verified.status !== 'ready' || verified.videos.length !== 1) continue;
     const [video] = verified.videos;
     try {
      return {offers:[],video,...await getTorBoxVideoPlayback(key,id,video.fileId,signal,false,video.kind)};
     } catch (error) {
      if (error instanceof TorBoxComputerPlayback) return {offers:[],video,computerPlayback:true};
      if (error instanceof TorBoxError) return {offers:[],message:error.message};
      throw error;
     }
    }
    return {offers:[],message:'A matching download is already in your TorBox account. Open TorBox videos to check the file.'};
   }
  }
 }
 const offers = await Promise.all(candidates.map(candidate => releaseOffer(candidate,userId,catalogKey,lookup,connection.secret)));
 return {offers};
}

async function offerKey(secret:string) {
 if (!/^[0-9a-f]{64}$/i.test(secret)) throw Error('Invalid offer key.');
 return crypto.subtle.importKey('raw',Uint8Array.from(secret.match(/../g)!,byte => parseInt(byte,16)),'AES-GCM',false,['encrypt','decrypt']);
}

function offerScope(userId:string) {
 return encoder.encode('orbit:orion:offer:v1:'+userId);
}

async function sealOffer(offer:Offer,userId:string,secret:string) {
 const iv = crypto.getRandomValues(new Uint8Array(12));
 const plaintext = encoder.encode(JSON.stringify({...offer,expires:Date.now()+offerLifetime}));
 const cipher = await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:offerScope(userId)},await offerKey(secret),plaintext);
 const bytes = new Uint8Array(12+cipher.byteLength);
 bytes.set(iv);
 bytes.set(new Uint8Array(cipher),12);
 return 'of1.'+btoa(String.fromCharCode(...bytes)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
}

export async function openOrionOffer(id:string,userId:string,secret:string):Promise<Offer|null> {
 if (!/^of1\.[A-Za-z0-9_-]{72,3300}$/.test(id)) return null;
 try {
  const bytes = Uint8Array.from(atob(id.slice(4).replace(/-/g,'+').replace(/_/g,'/')),char => char.charCodeAt(0));
  const plaintext = await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes.slice(0,12),additionalData:offerScope(userId)},
   await offerKey(secret),bytes.slice(12));
  const {source,catalogKey,lookup,expires,autoSaveEligible} = object(JSON.parse(decoder.decode(plaintext)));
  const now = Date.now();
  if (typeof catalogKey !== 'string' || !integer(expires,now,now+offerLifetime)) return null;
  const parsedLookup = playbackLookup(lookup);
  const parsedSource = torBoxSaveSource(object(source).link);
  if (!parsedLookup || !catalogueTarget(catalogKey,parsedLookup) || parsedSource?.kind !== 'torrent') return null;
  return {source:parsedSource,lookup:parsedLookup,catalogKey,...(autoSaveEligible === true ? {autoSaveEligible:true} : {})};
 } catch {
  return null;
 }
}
