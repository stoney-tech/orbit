import {normalizeSkipSegments,type SkipSegment} from '../../lib/stream-skip-segments';
import {torBoxReference,type TorBoxReference} from '../../lib/stream-torbox-ref';
import type {StreamPlaybackLookup} from '../../lib/stream-playback-lookup';

const jobsPath = '/api/connect/video';
const readyTimeoutMs = 90_000;
const startupPollingWindowMs = 8_000;
const startupBufferSeconds = 8;
const seekBufferSeconds = 4;
const idPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const playlistPattern = /^\/api\/connect\/video\/([0-9a-f-]{36})\/index\.m3u8$/i;

export const computerSetupMessage = 'Open Orbit on a paired computer and enable video conversion.';
export const computerPreparingMessage = 'Preparing this video on your computer…';
export const connectingComputerMessage = 'Connecting to computer…';
export const torBoxSearchMessage = 'Searching TorBox…';
export const computerReconnectMessage = 'Waiting for your computer to reconnect…';
export const computerKeyMessage = 'Connect your TorBox account in Orbit on your computer, then start the PC video relay again.';

export type TorBoxPlayback = {url:string;format?:'hls';duration?:number;preparedDuration?:number;skipSegments?:SkipSegment[]};
export type ReadyTorBoxPlayback = {reference:TorBoxReference;stream?:TorBoxPlayback};
type ComputerSelector = {reference:TorBoxReference}|{lookup:StreamPlaybackLookup;catalogKey?:string};
type Waiting = (message:string) => void;
type Fallback = 'computer-offline'|'computer-key-required'|'library-no-match';
export type ComputerSourceOffer = {id:string;label:string;quality?:string;autoSaveEligible?:true};

function isFallback(code:unknown):code is Fallback {
 return code === 'computer-offline' || code === 'computer-key-required' || code === 'library-no-match';
}

type JobReply = {
 id?:string;
 status?:'queued'|'processing'|'ready'|'complete'|'failed'|'cancelled';
 duration?:number;
 preparedDuration?:number;
 playlist?:string;
 message?:string;
 error?:string;
 code?:string;
 reference?:unknown;
 waitingForComputer?:boolean;
 offers?:unknown;
 skipSegments?:unknown;
};

export class ComputerPlaybackError extends Error {
 constructor(message:string,readonly code?:string,readonly status?:number,
  readonly offers:ComputerSourceOffer[] = []) {super(message);}
}

export function isComputerVideo(url:string) {
 return playlistPattern.test(url);
}

function cancel(id:string,signal?:AbortSignal) {
 return fetch(jobsPath,{
  method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'cancel',id}),keepalive:true,signal,
 }).then(response=>response.ok,()=>false);
}

export function stopComputerVideo(url:string,signal?:AbortSignal) {
 const id = playlistPattern.exec(url)?.[1];
 return id && idPattern.test(id) ? cancel(id,signal) : Promise.resolve(false);
}

export function computerSeekReadyAt(position:number,duration:number,resume:boolean) {
 return Math.min(duration,position+(resume ? seekBufferSeconds : 0));
}

async function jobReply(response:Response) {
 const body = await response.json().catch(() => null) as JobReply|null;
 if (!response.ok || !body) {
  throw new ComputerPlaybackError(body?.error || 'Orbit could not reach your computer for video playback.',body?.code,response.ok ? 502 : response.status);
 }
 return body;
}

function nextCheck(signal:AbortSignal,delay=1000) {
 return new Promise<void>((resolve,reject) => {
  if (signal.aborted) {reject(signal.reason);return;}
  const timer = setTimeout(() => {signal.removeEventListener('abort',stop);resolve();},delay);
  function stop() {clearTimeout(timer);reject(signal.reason);}
  signal.addEventListener('abort',stop,{once:true});
 });
}

async function checkJob(id:string,signal:AbortSignal) {
 try {
  const response = await fetch(jobsPath+'?id='+encodeURIComponent(id),{
   signal:AbortSignal.any([signal,AbortSignal.timeout(8000)]),cache:'no-store',
  });
  return await jobReply(response);
 } catch (error) {
  signal.throwIfAborted();
  if (error instanceof ComputerPlaybackError &&
      error.status !== 408 && error.status !== 429 && (error.status ?? 0) < 500) throw error;
  // Keep the accepted job while recovering from a temporary connection or server error.
  return undefined;
 }
}

async function prepareComputerVideo(action:'start'|'start-local',selector:ComputerSelector,requestSignal?:AbortSignal,onWaiting?:Waiting) {
 const timeout = AbortSignal.timeout(readyTimeoutMs);
 const signal = requestSignal ? AbortSignal.any([requestSignal,timeout]) : timeout;
 let pendingId:string|undefined;
 let disconnected = false;
 try {
  onWaiting?.(connectingComputerMessage);
  const response = await fetch(jobsPath,{
   method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,...selector}),signal,
  });
  const start = await jobReply(response);
  if (!start.id || !idPattern.test(start.id)) throw new ComputerPlaybackError('Orbit could not start a video job on your computer.');
  pendingId = start.id;
  const fastPollingUntil = performance.now() + startupPollingWindowMs;
  let firstReply = start.status === 'ready' || start.status === 'complete' ? start : undefined;
  while (!signal.aborted) {
   const job = firstReply ?? await checkJob(pendingId,signal);
   firstReply = undefined;
   if (!job) {
    await nextCheck(signal);
    continue;
   }
   if (job.status === 'failed' || job.status === 'cancelled') {
    if (job.status === 'cancelled' || job.code) pendingId = undefined;
    const offers = Array.isArray(job.offers) ? job.offers.slice(0,3).filter((entry):entry is ComputerSourceOffer =>
     entry && typeof entry.label === 'string' && entry.label.length <= 240 && typeof entry.id === 'string' &&
     /^of1\.[A-Za-z0-9_-]{72,3300}$/.test(entry.id)) : [];
    throw new ComputerPlaybackError(job.message || 'Your computer could not finish preparing this video.',job.code,undefined,offers);
   }
   const playlist = jobsPath+'/'+pendingId+'/index.m3u8';
   const hasStartupBuffer = typeof job.preparedDuration !== 'number' || !Number.isFinite(job.preparedDuration) ||
    job.preparedDuration >= Math.min(job.duration || startupBufferSeconds,startupBufferSeconds);
   if ((job.status === 'complete' || (job.status === 'ready' && hasStartupBuffer)) && job.playlist === playlist) {
    signal.throwIfAborted();
    const reference = 'reference' in selector ? selector.reference : torBoxReference(job.reference);
    if (!reference) throw new ComputerPlaybackError('Your computer did not confirm which TorBox file it opened.');
    const duration = job.duration && Number.isFinite(job.duration) && job.duration > 0 ? job.duration : undefined;
    const skipSegments = duration ? normalizeSkipSegments(job.skipSegments,duration) : [];
    const preparedDuration = duration && job.preparedDuration && Number.isFinite(job.preparedDuration) && job.preparedDuration > 0
     ? Math.min(duration,job.preparedDuration) : undefined;
    const stream:TorBoxPlayback = {url:playlist,format:'hls',duration,preparedDuration,...(skipSegments.length ? {skipSegments} : {})};
    pendingId = undefined;
    return {reference,stream};
   }
   disconnected = job.waitingForComputer === true;
   const stage = job.status === 'queued' ? connectingComputerMessage :
    'lookup' in selector && !job.duration ? torBoxSearchMessage : computerPreparingMessage;
   onWaiting?.(disconnected ? computerReconnectMessage : stage);
   await nextCheck(signal,!disconnected && performance.now() < fastPollingUntil ? 500 : 1000);
  }
  signal.throwIfAborted();
  throw new ComputerPlaybackError('Your computer took too long to prepare this video.');
 } catch (error) {
  if (timeout.aborted && !requestSignal?.aborted) {
   if (disconnected) throw new ComputerPlaybackError('Your computer did not reconnect. Open Orbit on the PC and try again.','computer-disconnected');
   throw new ComputerPlaybackError('Your computer took too long to prepare this video.');
  }
  throw error;
 } finally {
  if (pendingId) void cancel(pendingId);
 }
}

export async function openComputerVideo(reference:TorBoxReference,signal?:AbortSignal) {
 return (await prepareComputerVideo('start',{reference},signal)).stream;
}

export async function openLocalComputerPlayback(selector:ComputerSelector,requestSignal?:AbortSignal,onWaiting?:Waiting,
 onFallback?:(code:Fallback)=>void) {
 try {
  return await prepareComputerVideo('start-local',selector,requestSignal,onWaiting);
 } catch (error) {
  if (error instanceof ComputerPlaybackError && !error.offers.length && isFallback(error.code)) {
   onFallback?.(error.code);
   return;
  }
  throw error;
 }
}
