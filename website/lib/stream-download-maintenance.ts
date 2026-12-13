import {downloadLock,removeDownloadStage,statDownloadStage} from './stream-download-stage';
import {deleteDownloadCheckpoint,readDownloadCheckpoints,readDownloadJob} from './stream-download-store';
import {normalizeDownloadRetention,planDownloadEviction,type DownloadRetention,type RetainedPart} from './stream-download-retention';

export type DownloadCacheStatus = {bytes:number;parts:number;busy:number;removed:number};

const settingsKey = (owner:string) => 'orbit-download-retention:' + owner;

export function readDownloadRetention(owner:string) {
 try {return normalizeDownloadRetention(JSON.parse(localStorage.getItem(settingsKey(owner)) ?? 'null'));}
 catch {return normalizeDownloadRetention();}
}

export function saveDownloadRetention(owner:string,policy:DownloadRetention) {
 localStorage.setItem(settingsKey(owner),JSON.stringify(policy));
}

export async function maintainDownloadCache(owner:string,policy:DownloadRetention,clear=false):Promise<DownloadCacheStatus> {
 return navigator.locks.request('orbit-download-maintenance:' + owner,async () => {
  const retained = new Map<string,RetainedPart>();
  const busy = new Set<string>();
  let removed = 0;
  for (const {key} of await readDownloadCheckpoints(owner)) {
   await navigator.locks.request(downloadLock(owner,key),{ifAvailable:true},async lock => {
    if (!lock) {busy.add(key);return;}
    const part = await statDownloadStage(owner,key);
    if (!part) {await deleteDownloadCheckpoint(owner,key);return;}
    const job = await readDownloadJob(owner,key);
    if (part.size === 0 || !job || ['cancelled','saved','exists'].includes(job.state)) {
     await removeDownloadStage(owner,key);
     if (part.size > 0) removed++;
     return;
    }
    retained.set(key,{...part,key});
   });
  }
  for (const candidate of planDownloadEviction([...retained.values()],policy,Date.now(),clear)) {
   await navigator.locks.request(downloadLock(owner,candidate.key),{ifAvailable:true},async lock => {
    if (!lock) {busy.add(candidate.key);retained.delete(candidate.key);return;}
    const current = await statDownloadStage(owner,candidate.key);
    if (!current) {retained.delete(candidate.key);return;}
    if (current.size !== candidate.size || current.lastModified !== candidate.lastModified) {
     retained.set(candidate.key,{...current,key:candidate.key});
     return;
    }
    await removeDownloadStage(owner,candidate.key);
    retained.delete(candidate.key);
    removed++;
   });
  }
  return {parts:retained.size,bytes:[...retained.values()].reduce((bytes,part) => bytes+part.size,0),busy:busy.size,removed};
 });
}
