// Keep jobs owner-scoped and deliver desktop-transcoded media through private same-origin HLS.
import {env} from 'cloudflare:workers';
import {deviceTable} from './peer-device';
import {importOwnerStreamKeys} from './stream-owner-keys';
import {getTorBoxVideoUrl,openTorBoxToken,TorBoxError} from './stream-torbox';
import {formatTorBoxReference,parseTorBoxReference,torBoxReference,type TorBoxReference} from './stream-torbox-ref';
import {playbackLookup,type StreamPlaybackLookup} from './stream-playback-lookup';
import {normalizeSkipSegments,type SkipSegment} from './stream-skip-segments';
import {isPlaybackCatalogueKey,sealConfiguredSourceOffers,type OrionOffer} from './stream-orion';

type State = 'queued'|'processing'|'ready'|'complete'|'failed'|'cancelled';
type SourceMode = 'website'|'local';
type LocalSelection = {reference:TorBoxReference}|{lookup:StreamPlaybackLookup;catalogKey?:string};
type FailureCode = 'computer-offline'|'computer-key-required'|'computer-busy'|'library-no-match'|'library-ambiguous';
type Job = {
 id:string;owner:string;device_id:string;reference:string;status:State;
 source_mode:SourceMode;lookup:string|null;failure_code:FailureCode|null;source_offers:string|null;
 updated_at:number;expires_at:number;duration:number|null;
 segment_count:number;segment_seconds:number;segment_durations:string;skip_segments:string|null;bytes:number;failure:string|null;
};

export const desktopVideoHeaders = {
 'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff',
};
const contentType = 'video/mp2t';
const workerKeepalive = 45_000;
const liveJobTimeout = 120_000;
const jobLifetime = 6 * 60 * 60_000;
const maxDuration = 4 * 60 * 60;
const durationPadding = 12;
const maxSegmentDuration = 10;
const maxSegmentBytes = 8 * 1024 * 1024;
const maxSegmentCount = 8_192;
const maxJobBytes = 2 * 1024 * 1024 * 1024;
const maxUserBytes = 3 * 1024 * 1024 * 1024;
const prefix = 'orbit-desktop-video/v1/';
const failed = {
 source:'The paired computer could not read this file from TorBox.',
 conversion:'The paired computer could not convert this video.',
 limits:'The video reached the desktop conversion size or duration limit.',
 connection:'The paired computer stopped responding. Open Orbit on your computer and try again.',
 notFound:'Your computer did not find a matching video in your TorBox library.',
 ambiguous:'Your computer found more than one matching video. Choose the file in TorBox.',
 review:'Your computer found a possible match, but its year or show could not be confirmed. Choose the file in TorBox.',
 credentials:'Connect your TorBox account in Orbit on your computer, then start the PC video relay again.',
};
const offline = 'Open Orbit on a paired computer and enable video conversion.';
const busy = 'Your computer is already preparing another video.';

export class DesktopVideoError extends Error {
 readonly status:number;
 readonly code?:FailureCode;
 constructor(message:string,status:number,code?:FailureCode) {
  super(message);
  this.status = status;
  this.code = code;
 }
}

export function videoJobId(value:unknown):value is string {
 return typeof value === 'string' && value.length === 36 && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(value);
}

export function videoSequence(asset:string) {
 const match = /^(0|[1-9][0-9]{0,3})\.ts$/.exec(asset);
 return match && Number(match[1]) < maxSegmentCount ? Number(match[1]) : null;
}

const db = () => {
 if (!env.DB || !env.BUCKET) throw new DesktopVideoError('Desktop video conversion is unavailable.',503);
 return env.DB;
};
const bucket = () => env.BUCKET!;
const keyFor = (id:string,sequence:number) => prefix+id+'/'+sequence+'.ts';

function active(job:Job) {
 return job.status === 'queued' || job.status === 'processing' || job.status === 'ready';
}

function stale(job:Job) {
 return active(job) && job.updated_at < Date.now()-liveJobTimeout;
}

function localLookup(serialized:string) {
 const stored = JSON.parse(serialized) as {catalogKey?:unknown}|null;
 const lookup = playbackLookup(stored);
 if (lookup) return {lookup,catalogKey:isPlaybackCatalogueKey(stored?.catalogKey,lookup) ? stored.catalogKey : undefined};
}

function publicSourceOffers(job:Job) {
 if (job.status !== 'failed' || job.failure_code !== 'library-no-match' || !job.source_offers) return;
 try {
  const {expiresAt,offers} = JSON.parse(job.source_offers) as {expiresAt:number;offers:OrionOffer[]};
  if (expiresAt > Date.now() && Array.isArray(offers) && offers.length) return offers;
 } catch { /* Malformed optional offers must not block the status response. */ }
}

function publicJob(job:Job) {
 const timedOut = stale(job);
 const status = timedOut ? 'failed' : job.status;
 const reference = job.source_mode === 'local' ? parseTorBoxReference(job.reference) : null;
 const offers = publicSourceOffers(job);
 let skipSegments:SkipSegment[] = [];
 if (job.duration !== null && job.skip_segments && ['processing','ready','complete'].includes(status)) {
  try {skipSegments = normalizeSkipSegments(JSON.parse(job.skip_segments),job.duration);}
  catch { /* Optional chapter data must not block playback. */ }
 }
 return {
  id:job.id,status,...(job.duration !== null ? {duration:job.duration} : {}),
  ...(reference ? {reference} : {}),
  ...(skipSegments.length ? {skipSegments} : {}),
  ...(job.segment_seconds > 0 && (status === 'ready' || status === 'complete')
   ? {preparedDuration:status === 'complete' ? job.duration : job.segment_seconds} : {}),
  ...(status === 'ready' || status === 'complete' ? {playlist:'/api/connect/video/'+job.id+'/index.m3u8'} : {}),
  ...(status === 'failed' ? {
   message:timedOut ? failed.connection : job.failure ?? failed.conversion,
   ...(!timedOut && job.failure_code ? {code:job.failure_code} : {}),
   ...(offers ? {offers} : {}),
  } : {}),
 };
}

async function findJob(id:string,owner:string) {
 const row = await db().prepare('SELECT * FROM orbit_video_jobs WHERE id=? AND owner=? AND expires_at>?')
  .bind(id,owner,Date.now()).first<Job>();
 if (!row) throw new DesktopVideoError('Video conversion not found.',404);
 return row;
}

async function workerFor(owner:string,localOnly=false) {
 const localDb = db();
 await deviceTable();
 const now = Date.now();
 return localDb.prepare(`SELECT w.device_id AS id,w.local_torbox FROM orbit_video_workers w
  JOIN orbit_peer_devices d ON d.id=w.device_id AND d.owner=w.owner
  WHERE w.owner=? AND d.expires>? AND w.seen>? AND (?=0 OR w.local_torbox=1)
  ORDER BY w.local_torbox DESC,w.seen DESC LIMIT 1`)
  .bind(owner,now,now-workerKeepalive,Number(localOnly)).first<{id:string;local_torbox:number}>();
}

export async function desktopVideoAvailable(owner:string) {
 const worker = await workerFor(owner);
 return {available:Boolean(worker),localTorBox:worker?.local_torbox === 1};
}

async function touchWorker(owner:string,device:string,now:number) {
 await db().prepare('UPDATE orbit_video_workers SET seen=? WHERE owner=? AND device_id=? AND seen<=?')
  .bind(now,owner,device,now-10_000).run();
}

export async function desktopVideoStatus(owner:string,id:string) {
 const job = await findJob(id,owner);
 const result = publicJob(job);
 if (result.status !== 'queued') return result;
 const now = Date.now();
 const worker = await db().prepare(`SELECT w.device_id FROM orbit_video_workers w
  JOIN orbit_peer_devices d ON d.id=w.device_id AND d.owner=w.owner
  WHERE w.device_id=? AND w.owner=? AND d.expires>? AND w.seen>?
   AND (?='website' OR w.local_torbox=1)`)
  .bind(job.device_id,owner,now,now-workerKeepalive,job.source_mode).first();
 return worker ? result : {...result,waitingForComputer:true};
}

async function sourceFor(owner:string,reference:TorBoxReference,signal:AbortSignal) {
 await importOwnerStreamKeys(owner);
 const row = await db().prepare("SELECT sealed_key FROM orbit_stream_providers WHERE user_id=? AND provider='torbox'")
  .bind(owner).first<{sealed_key:string}>();
 if (!row?.sealed_key) throw new DesktopVideoError('Connect your TorBox account in Settings first.',409);
 const secret = env.STREAM_CREDENTIAL_SECRET;
 if (!secret) throw new DesktopVideoError('The saved TorBox account key is unavailable.',503);
 try {
  const key = await openTorBoxToken(row.sealed_key,owner+':torbox',secret);
  return await getTorBoxVideoUrl(key,reference.torrentId,reference.fileId,signal,reference.kind);
 } catch (error) {
  if (error instanceof TorBoxError) throw new DesktopVideoError(error.message,error.status);
  throw new DesktopVideoError('Orbit could not open the original TorBox file for this computer.',502);
 }
}

export function startDesktopVideo(owner:string,reference:TorBoxReference,signal:AbortSignal) {
 return startVideo(owner,{reference},'website',signal);
}

export function startDesktopVideoLocally(owner:string,selection:LocalSelection,signal:AbortSignal) {
 return startVideo(owner,selection,'local',signal);
}

function matchingJob(job:Job,mode:SourceMode,reference:string,lookup:string|null) {
 return job.source_mode === mode && job.lookup === lookup && (lookup !== null || job.reference === reference);
}

async function startVideo(owner:string,selection:LocalSelection,mode:SourceMode,signal:AbortSignal) {
 await sweepExpired().catch(() => {});
 const local = mode === 'local';
 const worker = await workerFor(owner,local);
 if (!worker) {
  if (local && await workerFor(owner)) throw new DesktopVideoError(failed.credentials,409,'computer-key-required');
  throw new DesktopVideoError(offline,409,'computer-offline');
 }
 const reference = 'reference' in selection ? selection.reference : undefined;
 const formatted = reference ? formatTorBoxReference(reference) : '';
 const lookup = 'lookup' in selection ? JSON.stringify({...selection.lookup,catalogKey:selection.catalogKey}) : null;
 const current = await activeJob(owner);
 if (current) {
  if (matchingJob(current,mode,formatted,lookup)) return publicJob(current);
  throw new DesktopVideoError(busy,409,'computer-busy');
 }
 // Legacy jobs use web authorization. Local jobs are resolved by the approved desktop.
 if (!local && reference) await sourceFor(owner,reference,signal);
 signal.throwIfAborted();
 const now = Date.now();
 const row = await db().prepare(`INSERT INTO orbit_video_jobs
  (id,owner,device_id,reference,source_mode,lookup,status,created_at,updated_at,expires_at)
  SELECT ?,?,?,?,?,?,'queued',?,?,?
  WHERE NOT EXISTS (SELECT 1 FROM orbit_video_jobs WHERE owner=? AND expires_at>? AND updated_at>=?
   AND status IN ('queued','processing','ready'))
  RETURNING *`).bind(crypto.randomUUID(),owner,worker.id,formatted,mode,lookup,now,now,now+jobLifetime,
   owner,now,now-liveJobTimeout).first<Job>();
 if (row) return publicJob(row);
 const pending = await activeJob(owner);
 if (pending && matchingJob(pending,mode,formatted,lookup)) return publicJob(pending);
 throw new DesktopVideoError(busy,409,'computer-busy');
}

function activeJob(owner:string) {
 const now = Date.now();
 return db().prepare(`SELECT * FROM orbit_video_jobs WHERE owner=? AND expires_at>? AND updated_at>=?
  AND status IN ('queued','processing','ready') ORDER BY created_at LIMIT 1`)
  .bind(owner,now,now-liveJobTimeout).first<Job>();
}

export async function claimDesktopVideo(owner:string,device:string,signal:AbortSignal,localTorBox=false) {
 const now = Date.now();
 const local = Number(localTorBox);
 await db().prepare(`INSERT INTO orbit_video_workers (device_id,owner,seen,local_torbox) VALUES (?,?,?,?)
  ON CONFLICT(device_id) DO UPDATE SET owner=excluded.owner,seen=excluded.seen,local_torbox=excluded.local_torbox
  WHERE orbit_video_workers.seen<=? OR orbit_video_workers.owner<>excluded.owner
   OR orbit_video_workers.local_torbox<>excluded.local_torbox`)
  .bind(device,owner,now,local,now-10_000).run();
 await sweepExpired().catch(() => {});
 const job = await db().prepare(`UPDATE orbit_video_jobs SET status='processing',updated_at=?
  WHERE id=(SELECT id FROM orbit_video_jobs WHERE owner=? AND device_id=? AND status='queued'
   AND expires_at>? AND updated_at>=? AND (source_mode='website' OR ?=1) ORDER BY created_at LIMIT 1)
  AND status='queued' AND NOT EXISTS (
   SELECT 1 FROM orbit_video_jobs WHERE owner=? AND device_id=? AND expires_at>? AND updated_at>=?
    AND status IN ('processing','ready')
  ) RETURNING *`).bind(now,owner,device,now,now-liveJobTimeout,local,owner,device,now,now-liveJobTimeout).first<Job>();
 if (!job) return {job:null};
 const reference = parseTorBoxReference(job.reference);
 try {
  if (job.source_mode === 'local') {
   if (job.lookup !== null) {
    const title = localLookup(job.lookup);
    if (title) return {job:{id:job.id,lookup:title.lookup,...(title.catalogKey ? {searchConfiguredSources:true} : {})}};
   } else if (reference) {
    return {job:{id:job.id,reference}};
   }
   throw new DesktopVideoError(failed.source,400);
  }
  if (!reference) throw new DesktopVideoError(failed.source,400);
  return {job:{id:job.id,reference,source:await sourceFor(owner,reference,signal)}};
 } catch {
  await completeDesktopVideo(owner,device,job.id,'source');
  return {job:null};
 }
}

async function assignedJob(owner:string,device:string,id:string) {
 const job = await findJob(id,owner);
 if (job.device_id !== device) throw new DesktopVideoError('Video conversion not found.',404);
 if (stale(job) || (job.status !== 'processing' && job.status !== 'ready')) {
  throw new DesktopVideoError('This video conversion is no longer active.',409);
 }
 return job;
}

export async function prepareDesktopVideo(owner:string,device:string,id:string,duration:unknown,reference?:unknown,markers?:unknown) {
 if (typeof duration !== 'number' || !Number.isFinite(duration) || duration<=0 || duration>maxDuration) {
  throw new DesktopVideoError('TorBox video duration is unavailable or exceeds the four-hour limit.',400);
 }
 const job = await assignedJob(owner,device,id);
 const selected = torBoxReference(reference);
 if ((reference !== undefined && !selected) || (job.reference === '' && !selected)) {
  throw new DesktopVideoError('Choose a file from the desktop TorBox library.',400);
 }
 const preparedReference = selected ? formatTorBoxReference(selected) : job.reference;
 const skipSegments = normalizeSkipSegments(markers,duration);
 const now = Date.now();
 const change = await db().prepare(`UPDATE orbit_video_jobs SET duration=?,reference=?,skip_segments=COALESCE(skip_segments,?),updated_at=?
  WHERE id=? AND owner=? AND device_id=? AND expires_at>? AND status='processing' AND
   (duration IS NULL OR duration=?) AND (reference='' OR reference=?) AND updated_at>=?`)
  .bind(duration,preparedReference,skipSegments.length ? JSON.stringify(skipSegments) : null,now,id,owner,device,now,duration,preparedReference,now-liveJobTimeout).run();
 if (!change.meta.changes) throw new DesktopVideoError('This video conversion is no longer active.',409);
 await touchWorker(owner,device,now).catch(() => {});
 return {status:'processing'};
}

export async function completeDesktopVideo(owner:string,device:string,id:string,reason?:unknown,candidates?:unknown) {
 const job = await assignedJob(owner,device,id);
 let code:FailureCode|null = null;
 let error:string|null = null;
 switch (reason) {
 case undefined: break;
 case 'source': error = failed.source;break;
 case 'limits': error = failed.limits;break;
 case 'not-found': error = failed.notFound;code = 'library-no-match';break;
 case 'ambiguous': error = failed.ambiguous;code = 'library-ambiguous';break;
 case 'review': error = failed.review;code = 'library-ambiguous';break;
 case 'credentials': error = failed.credentials;code = 'computer-key-required';break;
 default: error = failed.conversion;
 }
 if (!error && (!job.segment_count || job.duration === null ||
     job.segment_seconds<job.duration-Math.max(durationPadding,job.duration*0.02))) {
  throw new DesktopVideoError('The computer has not sent the complete video.',409);
 }
 let sourceOffers:string|null = null;
 if (code === 'library-no-match' && job.source_mode === 'local' && job.lookup && !job.reference && job.duration === null && candidates !== undefined) {
  const title = localLookup(job.lookup);
  if (title?.catalogKey) {
   const sealed = await sealConfiguredSourceOffers(owner,title.catalogKey,title.lookup,candidates).catch(() => null);
   if (sealed) sourceOffers = JSON.stringify(sealed);
  }
 }
 const status = error ? 'failed' : 'complete';
 const now = Date.now();
 const change = await db().prepare(`UPDATE orbit_video_jobs SET status=?,failure=?,failure_code=?,source_offers=?,updated_at=?
  WHERE id=? AND owner=? AND device_id=? AND status IN ('processing','ready') AND expires_at>? AND updated_at>=?`)
  .bind(status,error,code,sourceOffers,now,id,owner,device,now,now-liveJobTimeout).run();
 if (!change.meta.changes) throw new DesktopVideoError('This video conversion is no longer active.',409);
 await touchWorker(owner,device,now).catch(() => {});
 if (error) await cleanup(job.id).catch(() => {});
 return {status};
}

export async function cancelDesktopVideo(owner:string,id:string) {
 const job = await findJob(id,owner);
 if (job.status !== 'failed' && job.status !== 'cancelled') {
  await db().prepare("UPDATE orbit_video_jobs SET status='cancelled', updated_at=? WHERE id=? AND owner=? AND status<>'failed'")
   .bind(Date.now(),id,owner).run();
 }
 await cleanup(id).catch(() => {});
 return {status:job.status === 'failed' ? 'failed' : 'cancelled'};
}

async function cleanup(id:string) {
 const objects = await bucket().list({prefix:prefix+id+'/',limit:128});
 if (objects.objects.length) await bucket().delete(objects.objects.map(object => object.key));
 if (!objects.truncated) await db().prepare('UPDATE orbit_video_jobs SET cleaned=1 WHERE id=?').bind(id).run();
}

async function sweepExpired() {
 const now = Date.now();
 await db().prepare(`DELETE FROM orbit_video_jobs WHERE id IN (
  SELECT id FROM orbit_video_jobs WHERE cleaned=1 AND expires_at<=? LIMIT 16
 )`).bind(now).run();
 const row = await db().prepare(`SELECT id,expires_at,status FROM orbit_video_jobs WHERE cleaned=0 AND (
  expires_at<=? OR status IN ('failed','cancelled') OR (updated_at<? AND status IN ('queued','processing','ready'))
 ) ORDER BY expires_at LIMIT 1`).bind(now,now-liveJobTimeout).first<{id:string;expires_at:number;status:State}>();
 if (!row || !videoJobId(row.id)) return;
 if (row.expires_at>now && row.status !== 'failed' && row.status !== 'cancelled') {
  const change = await db().prepare(`UPDATE orbit_video_jobs SET status='failed',failure=? WHERE id=?
   AND updated_at<? AND status IN ('queued','processing','ready')`)
   .bind(failed.connection,row.id,now-liveJobTimeout).run();
  if (!change.meta.changes) return;
 }
 await cleanup(row.id);
}

async function readSegment(request:Request) {
 const declared = request.headers.get('Content-Length');
 const length = Number(declared);
 if (!declared || !Number.isSafeInteger(length) || length<188 || length>maxSegmentBytes) {
  throw new DesktopVideoError('Invalid desktop video segment size.',413);
 }
 const reader = request.body?.getReader();
 if (!reader) throw new DesktopVideoError('Video segment missing.',400);
 const output = new Uint8Array(length);
 let position = 0;
 try {
  for (;;) {
   const part = await reader.read();
   if (part.done) break;
   if (position+part.value.byteLength>length) throw new DesktopVideoError('Invalid desktop video segment size.',413);
   output.set(part.value,position);
   position+=part.value.byteLength;
  }
 } finally {await reader.cancel().catch(() => {});}
 if (position !== length || length%188 !== 0) throw new DesktopVideoError('Invalid MPEG-TS video segment.',400);
 for (let index=0;index<length;index+=188) {
  if (output[index] !== 0x47) throw new DesktopVideoError('Invalid MPEG-TS video segment.',400);
 }
 return output;
}

export async function putDesktopVideo(owner:string,device:string,id:string,sequence:number,request:Request) {
 const job = await assignedJob(owner,device,id);
 if (sequence<job.segment_count) return {status:job.status};
 if (sequence !== job.segment_count || job.duration === null) {
  throw new DesktopVideoError('Prepare the video and send segments in order.',409);
 }
 const duration = Number(request.headers.get('X-Orbit-Segment-Duration'));
 if (request.headers.get('Content-Type') !== contentType || !Number.isFinite(duration) || duration<=0 || duration>maxSegmentDuration) {
  throw new DesktopVideoError('Invalid MPEG-TS video segment.',400);
 }
 if (job.segment_seconds+duration>job.duration+durationPadding) {
  throw new DesktopVideoError('The video reached the desktop conversion duration limit.',413);
 }
 await touchWorker(owner,device,Date.now()).catch(() => {});
 const bytes = await readSegment(request);
 if (job.bytes+bytes.byteLength>maxJobBytes) {
  throw new DesktopVideoError('The video reached the desktop conversion size limit.',413);
 }
 const key = keyFor(id,sequence);
 const object = await bucket().put(key,bytes,{
  onlyIf:{etagDoesNotMatch:'*'},httpMetadata:{contentType},customMetadata:{duration:String(duration)},
 }) ?? await bucket().head(key);
 if (!object || object.size !== bytes.byteLength || Number(object.customMetadata?.duration) !== duration) {
  throw new DesktopVideoError('The first copy of this video segment could not be verified.',409);
 }
 const now = Date.now();
 // Preserve segment order when a network retry and its original request arrive together.
 const change = await db().prepare(`UPDATE orbit_video_jobs SET status='ready',updated_at=?,bytes=bytes+?,
  segment_count=segment_count+1,segment_seconds=segment_seconds+?,
  segment_durations=json_insert(segment_durations,'$[#]',?)
  WHERE id=? AND owner=? AND device_id=? AND expires_at>? AND updated_at>=? AND segment_count=?
   AND status IN ('processing','ready') AND bytes+?<=?
   AND (SELECT COALESCE(SUM(bytes),0) FROM orbit_video_jobs WHERE owner=? AND cleaned=0)+?<=?`)
  .bind(now,bytes.byteLength,duration,duration,id,owner,device,now,now-liveJobTimeout,sequence,
   bytes.byteLength,maxJobBytes,owner,bytes.byteLength,maxUserBytes).run();
 if (!change.meta.changes) {
  const latest = await assignedJob(owner,device,id).catch(() => null);
  if (latest && latest.segment_count>sequence) return {status:latest.status};
  await bucket().delete(key).catch(() => {});
  if (latest) throw new DesktopVideoError('The temporary video storage limit was reached.',413);
  throw new DesktopVideoError('This video conversion is no longer active.',409);
 }
 return {status:'ready'};
}

export async function readDesktopVideo(owner:string,id:string,asset:string,request:Request) {
 const head = request.method === 'HEAD';
 const job = await findJob(id,owner);
 if (stale(job) || (job.status !== 'ready' && job.status !== 'complete')) {
  throw new DesktopVideoError('Desktop video is not available.',404);
 }
 if (asset === 'index.m3u8') {
  const durations = JSON.parse(job.segment_durations) as number[];
  if (!Array.isArray(durations) || !durations.length || durations.length !== job.segment_count) {
   throw new DesktopVideoError('Desktop video is not ready yet.',404);
  }
  const lines = ['#EXTM3U','#EXT-X-VERSION:4','#EXT-X-PLAYLIST-TYPE:EVENT',
   '#EXT-X-TARGETDURATION:'+maxSegmentDuration,'#EXT-X-MEDIA-SEQUENCE:0',
   '#EXT-X-START:TIME-OFFSET=0.000,PRECISE=YES','#EXT-X-INDEPENDENT-SEGMENTS'];
  for (let index=0;index<durations.length;index++) {
   lines.push('#EXTINF:'+durations[index].toFixed(3)+',','/api/connect/video/'+id+'/'+index+'.ts');
  }
  if (job.status === 'complete') lines.push('#EXT-X-ENDLIST');
  return new Response(head ? null : lines.join('\n')+'\n',{headers:{
   ...desktopVideoHeaders,'Content-Type':'application/vnd.apple.mpegurl',
  }});
 }
 const sequence = videoSequence(asset);
 if (sequence === null || sequence>=job.segment_count) throw new DesktopVideoError('Video segment not found.',404);
 const key = keyFor(id,sequence);
 const headers = {...desktopVideoHeaders,'Content-Type':contentType,'Accept-Ranges':'bytes'};
 const range = request.headers.get('Range');
 if (range) return readSegmentRange(key,range,head,headers);
 const data = head ? await bucket().head(key) : await bucket().get(key);
 if (!data) throw new DesktopVideoError('Video segment not found.',404);
 return new Response('body' in data ? data.body as ReadableStream : null,{
  headers:{...headers,'Content-Length':String(data.size)},
 });
}

async function readSegmentRange(key:string,range:string,head:boolean,headers:Record<string,string>) {
 const metadata = await bucket().head(key);
 if (!metadata) throw new DesktopVideoError('Video segment not found.',404);
 const size = metadata.size;
 const match = /^bytes=(\d{0,10})-(\d{0,10})$/.exec(range);
 const start = match?.[1] ? Number(match[1]) : Math.max(0,size-Number(match?.[2]));
 const end = match?.[1] && match[2] ? Math.min(size-1,Number(match[2])) : size-1;
 if (!match || start>end || (!match[1] && !match[2])) {
  return new Response(null,{status:416,headers:{...headers,'Content-Range':`bytes */${size}`}});
 }
 const length = end-start+1;
 const segment = head ? null : await bucket().get(key,{range:{offset:start,length}});
 if (!head && !segment) throw new DesktopVideoError('Video segment not found.',404);
 return new Response(segment?.body ?? null,{
  status:206,headers:{...headers,'Content-Length':String(length),'Content-Range':`bytes ${start}-${end}/${size}`},
 });
}

export function replyDesktopVideo(result:unknown,status=200) {
 return Response.json(result,{status,headers:desktopVideoHeaders});
}

export function replyDesktopVideoError(error:unknown) {
 return error instanceof DesktopVideoError
  ? replyDesktopVideo({error:error.message,...(error.code ? {code:error.code} : {})},error.status)
  : replyDesktopVideo({error:'Desktop video could not complete this request.'},502);
}
