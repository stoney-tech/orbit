import {env} from 'cloudflare:workers';
import {deviceTable} from './peer-device';
import {formatTorBoxReference,torBoxKinds,torBoxReference,type TorBoxVideo} from './stream-torbox-ref';

const searchLifetime = 75_000;
const workerKeepalive = 24_000;
const maxSearches = 4;
const maxVideos = 40;

export class DesktopTorBoxSearchError extends Error {
 readonly status:number;
 readonly code?:string;
 constructor(message:string,status:number,code?:string) {
  super(message);
  this.status = status;
  this.code = code;
 }
}

type SearchResult = {videos:TorBoxVideo[];nextCursor:string|null;partial:boolean};
type SearchJob = {
 id:string;device_id:string;query:string;cursor:string|null;status:'queued'|'processing'|'complete'|'failed';
 result:string|null;failure:'credentials'|'source'|null;
};

function database() {
 if (!env.DB) throw new DesktopTorBoxSearchError('Paired computer search is unavailable.',503);
 return env.DB;
}

export function searchQuery(value:unknown) {
 if (typeof value !== 'string') return null;
 const query = value.trim();
 return query.length >= 2 && query.length <= 160 && !/[\p{Cc}]/u.test(query) && /[\p{L}\p{N}]/u.test(query) ? query : null;
}

export function validSearchCursor(value:unknown):value is string {
 if (typeof value !== 'string' || value.length > 40) return false;
 const offsets = value.split(',');
 return offsets.length === torBoxKinds.length && offsets.some(offset => offset !== '-') && offsets.every(offset => {
  if (offset === '-') return true;
  const match = /^(0|[1-9][0-9]{0,4})(?:\.([1-9][0-9]{0,5}))?$/.exec(offset);
  return match && Number(match[1]) <= 10_000 && (!match[2] || Number(match[2]) <= 100_000);
 });
}

function publicSearch(job:SearchJob) {
 const {id,status} = job;
 if (status === 'complete' && job.result) {
  const result = JSON.parse(job.result) as SearchResult;
  return {id,status,...result,nextCursor:result.nextCursor ? job.device_id+':'+result.nextCursor : null};
 }
 if (status === 'failed') {
  const credentials = job.failure === 'credentials';
  return {id,status,code:credentials ? 'computer-key-required' : 'computer-search-failed',
   message:credentials ? 'Connect TorBox in Orbit on your paired computer first.' :
    'Your computer could not search its TorBox library. Try again.'};
 }
 return {id,status};
}

export async function startDesktopTorBoxSearch(owner:string,query:string,continuation?:{deviceId:string;cursor:string}) {
 const db = database();
 await deviceTable();
 const now = Date.now();
 const worker = await db.prepare(`SELECT w.device_id AS id FROM orbit_video_workers w
  JOIN orbit_peer_devices d ON d.id=w.device_id AND d.owner=w.owner
  WHERE w.owner=? AND d.expires>? AND w.torbox_search_seen>? AND (? IS NULL OR w.device_id=?)
  ORDER BY w.torbox_search_seen DESC LIMIT 1`)
  .bind(owner,now,now-workerKeepalive,continuation?.deviceId ?? null,continuation?.deviceId ?? null).first<{id:string}>();
 if (!worker) {
  throw new DesktopTorBoxSearchError('No paired computer is ready to search TorBox.',409,'computer-offline');
 }
 await db.prepare('DELETE FROM orbit_torbox_searches WHERE id IN (SELECT id FROM orbit_torbox_searches WHERE expires_at<=? LIMIT 32)')
  .bind(now).run();
 const job = await db.prepare(`INSERT INTO orbit_torbox_searches (id,owner,device_id,query,cursor,status,created_at,expires_at)
  SELECT ?,?,?,?,?, 'queued',?,? WHERE (SELECT COUNT(*) FROM orbit_torbox_searches
   WHERE owner=? AND expires_at>? AND status IN ('queued','processing'))<?
  RETURNING id,status`)
  .bind(crypto.randomUUID(),owner,worker.id,query,continuation?.cursor ?? null,now,now+searchLifetime,owner,now,maxSearches)
  .first<Pick<SearchJob,'id'|'status'>>();
 if (!job) throw new DesktopTorBoxSearchError('Your computer is already handling several searches. Try again shortly.',429);
 return job;
}

export async function desktopTorBoxSearchStatus(owner:string,id:string) {
 const job = await database().prepare('SELECT id,device_id,status,result,failure FROM orbit_torbox_searches WHERE owner=? AND id=? AND expires_at>?')
  .bind(owner,id,Date.now()).first<SearchJob>();
 if (!job) throw new DesktopTorBoxSearchError('Search expired or was cancelled.',404);
 return publicSearch(job);
}

export async function claimDesktopTorBoxSearch(owner:string,device:string,localTorBox:boolean) {
 const db = database();
 const now = Date.now();
 if (!localTorBox) {
  await db.prepare('UPDATE orbit_video_workers SET torbox_search_seen=0 WHERE owner=? AND device_id=? AND torbox_search_seen<>0')
   .bind(owner,device).run();
  return {job:null};
 }
 await db.prepare(`INSERT INTO orbit_video_workers (device_id,owner,seen,local_torbox,torbox_search_seen)
  VALUES (?,?,0,0,?) ON CONFLICT(device_id) DO UPDATE SET torbox_search_seen=excluded.torbox_search_seen
  WHERE orbit_video_workers.owner=excluded.owner AND orbit_video_workers.torbox_search_seen<=?`)
  .bind(device,owner,now,now-7_000).run();
 const job = await db.prepare(`UPDATE orbit_torbox_searches SET status='processing'
  WHERE id=(SELECT id FROM orbit_torbox_searches WHERE owner=? AND device_id=? AND status='queued'
   AND expires_at>? ORDER BY created_at LIMIT 1) AND status='queued'
  RETURNING id,query,cursor`)
  .bind(owner,device,now).first<Pick<SearchJob,'id'|'query'|'cursor'>>();
 return {job:job ? {id:job.id,query:job.query,...(job.cursor === null ? {} : {cursor:job.cursor})} : null};
}

export async function desktopTorBoxSearchActive(owner:string,device:string,id:string) {
 const active = await database().prepare(`SELECT 1 AS active FROM orbit_torbox_searches
  WHERE owner=? AND device_id=? AND id=? AND status='processing' AND expires_at>?`)
  .bind(owner,device,id,Date.now()).first();
 return {active:Boolean(active)};
}

function searchResult(body:Record<string,unknown>):SearchResult {
 const {videos,nextCursor,partial} = body;
 if (!Array.isArray(videos) || videos.length > maxVideos || (nextCursor !== null && !validSearchCursor(nextCursor)) ||
     typeof partial !== 'boolean') {
  throw new DesktopTorBoxSearchError('Invalid paired computer search results.',400);
 }
 const unique = new Map<string,TorBoxVideo>();
 for (const entry of videos) {
  const reference = torBoxReference(entry);
  const name = entry?.name;
  if (!reference || typeof name !== 'string' || !name.trim() || name.length > 300 || /[\\/\p{Cc}]/u.test(name)) {
   throw new DesktopTorBoxSearchError('Invalid paired computer file result.',400);
  }
  unique.set(formatTorBoxReference(reference),{...reference,title:name.trim()});
 }
 return {videos:[...unique.values()],nextCursor,partial};
}

export async function finishDesktopTorBoxSearch(owner:string,device:string,id:string,body:Record<string,unknown>) {
 const complete = body.action === 'complete';
 const result = complete ? JSON.stringify(searchResult(body)) : null;
 const failure = complete ? null : body.reason === 'credentials' ? 'credentials' : 'source';
 const update = await database().prepare(`UPDATE orbit_torbox_searches SET status=?,result=?,failure=?
  WHERE owner=? AND device_id=? AND id=? AND status='processing' AND expires_at>?`)
  .bind(complete ? 'complete' : 'failed',result,failure,owner,device,id,Date.now()).run();
 if (!update.meta.changes) throw new DesktopTorBoxSearchError('Search expired or was cancelled.',404);
 return {ok:true};
}

export async function cancelDesktopTorBoxSearch(owner:string,id:string) {
 await database().prepare('DELETE FROM orbit_torbox_searches WHERE owner=? AND id=?').bind(owner,id).run();
 return {ok:true};
}
