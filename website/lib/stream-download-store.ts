import {downloadFilename,type DownloadProgress} from './stream-download';
import type {TorBoxVideo} from './stream-torbox-ref';

export type DownloadState = 'queued'|'downloading'|'paused'|'saved'|'exists'|'failed'|'cancelled';
export type DownloadFolder = {id:string;directory:FileSystemDirectoryHandle};
export type DownloadJob = {
 video:TorBoxVideo;
 folder:DownloadFolder;
 state:DownloadState;
 progress?:DownloadProgress;
 error?:string;
 verified?:{size:number;lastModified:number};
};
export type DownloadCheckpoint = {tag:string;size:number;type:string};
export type DownloadCopy = {
 owner:string;
 key:string;
 folderId:string;
 folder:DownloadFolder;
 filename:string;
 size:number;
 lastModified:number;
 savedAt:number;
};

type SavedFolder = DownloadFolder & {owner:string};
type SavedJob = DownloadJob & {owner:string;key:string};
type SavedCheckpoint = DownloadCheckpoint & {owner:string;key:string};
type StoreName = 'folders'|'jobs'|'checkpoints'|'copies';

let opening:Promise<IDBDatabase> | undefined;

function openStore() {
 if (!opening) opening = new Promise<IDBDatabase>((resolve,reject) => {
  const request = indexedDB.open('orbit-stream-downloads',2);
  request.onupgradeneeded = event => {
   const db = request.result;
   if (event.oldVersion === 0) {
    db.createObjectStore('folders',{keyPath:'owner'});
    const jobs = db.createObjectStore('jobs',{keyPath:['owner','key']});
    jobs.createIndex('owner','owner');
    db.createObjectStore('checkpoints',{keyPath:['owner','key']});
   }
   const copies = db.createObjectStore('copies',{keyPath:['owner','key','folderId']});
   if (event.oldVersion === 1) {
    const cursor = request.transaction!.objectStore('jobs').openCursor();
    cursor.onsuccess = () => {
     const entry = cursor.result;
     if (!entry) return;
     const job:SavedJob = entry.value;
     const copy = copyFromJob(job.owner,job.key,job);
     if (copy) copies.put(copy);
     entry.continue();
    };
   }
  };
  request.onerror = () => reject(request.error);
  request.onsuccess = () => {
   const db = request.result;
   db.onversionchange = () => {db.close();opening=undefined;};
   resolve(db);
  };
 });
 return opening;
}

async function transaction<T>(name:StoreName, mode:IDBTransactionMode, operation:(store:IDBObjectStore)=>IDBRequest<T>):Promise<T> {
 const db = await openStore();
 return new Promise((resolve,reject) => {
  const tx = db.transaction(name,mode);
  tx.onabort = () => reject(tx.error);
  const request = operation(tx.objectStore(name));
  tx.oncomplete = () => resolve(request.result);
 });
}

export async function readDownloadQueue(owner:string) {
 const [folder,jobs] = await Promise.all([
  transaction<SavedFolder|undefined>('folders','readonly',store => store.get(owner)),
  transaction<SavedJob[]>('jobs','readonly',store => store.index('owner').getAll(owner)),
 ]);
 return {folder,jobs:jobs.map(({owner:_owner,key:_key,...job}):DownloadJob => ({
  ...job,state:job.state === 'queued' || job.state === 'downloading' ? 'paused' : job.state,
 }))};
}

export const writeDownloadFolder = (owner:string,folder:DownloadFolder) =>
 transaction('folders','readwrite',store => store.put({...folder,owner}));

export function copyFromJob(owner:string,key:string,job:DownloadJob):DownloadCopy|undefined {
 if (job.state !== 'saved' || !job.verified || !job.folder?.id) return;
 const {size,lastModified} = job.verified;
 if (!Number.isSafeInteger(size) || size <= 0 || !Number.isFinite(lastModified) || lastModified < 0) return;
 try {
  const filename = downloadFilename(job.video.title,job.video.torrentId,job.video.fileId,job.video.kind);
  return {owner,key,folderId:job.folder.id,folder:job.folder,filename,size,lastModified,savedAt:Date.now()};
 } catch {}
}

export async function writeDownloadJob(owner:string,key:string,job:DownloadJob) {
 const record = {
  video:job.video,folder:job.folder,state:job.state,verified:job.verified,progress:job.state === "paused" ? job.progress : undefined,owner,key,
 };
 const copy = copyFromJob(owner,key,job);
 if (!copy) return transaction('jobs','readwrite',store => store.put(record));
 const db = await openStore();
 return new Promise<void>((resolve,reject) => {
  const tx = db.transaction(['jobs','copies'],'readwrite');
  tx.onabort = () => reject(tx.error);
  tx.oncomplete = () => resolve();
  tx.objectStore('jobs').put(record);
  tx.objectStore('copies').put(copy);
 });
}

export function readDownloadCopies(owner:string,key?:string) {
 const prefix = key === undefined ? [owner] : [owner,key];
 const range = IDBKeyRange.bound(prefix,[...prefix,[]],false,true);
 return transaction<DownloadCopy[]>('copies','readonly',store => store.getAll(range));
}

export const readDownloadCheckpoint = (owner:string,key:string) =>
 transaction<SavedCheckpoint|undefined>('checkpoints','readonly',store => store.get([owner,key]));

export const readDownloadCheckpoints = (owner:string) =>
 transaction<SavedCheckpoint[]>('checkpoints','readonly',store => store.getAll(IDBKeyRange.bound([owner],[owner,[]],false,true)));

export const readDownloadJob = (owner:string,key:string) =>
 transaction<SavedJob|undefined>('jobs','readonly',store => store.get([owner,key]));

export const writeDownloadCheckpoint = (owner:string,key:string,checkpoint:DownloadCheckpoint) =>
 transaction('checkpoints','readwrite',store => store.put({...checkpoint,owner,key}));

export const deleteDownloadCheckpoint = (owner:string,key:string) =>
 transaction('checkpoints','readwrite',store => store.delete([owner,key]));
