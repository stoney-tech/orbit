import {deleteDownloadCheckpoint,readDownloadCheckpoint,writeDownloadCheckpoint,type DownloadCheckpoint} from './stream-download-store';

export type DownloadStage = {
 size:number;
 checkpoint:DownloadCheckpoint|undefined;
 reset:(value:DownloadCheckpoint)=>Promise<void>;
 append:(offset:number,bytes:Uint8Array)=>Promise<void>;
 read:(offset:number,count:number)=>Promise<ArrayBuffer>;
 remove:()=>Promise<void>;
 close:()=>Promise<void>;
};

type StagingOp = 'open'|'reset'|'write'|'read'|'remove'|'close';

const directoryName = 'orbit-download-parts-v1';
const isMissing = (error:unknown) => error instanceof DOMException && error.name === 'NotFoundError';
export const downloadLock = (owner:string,key:string) => 'orbit-download:' + owner + ':' + key;

async function stageFilename(owner:string,key:string) {
 const data = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify([owner,key])));
 return [...new Uint8Array(data)].map(byte => byte.toString(16).padStart(2,'0')).join('');
}

export async function openDownloadStage(owner:string,key:string):Promise<DownloadStage> {
 const name = await stageFilename(owner,key);
 const worker = new Worker('/orbit-download-stage.js');
 let rejectPending:((error:unknown)=>void)|undefined;
 let serial = 0;

 function request<T>(op:StagingOp, values:object = {},transfer:Transferable[] = []) {
  return new Promise<T>((resolve,reject) => {
   const id = ++serial;
   const timeout = setTimeout(() => {
    worker.terminate();
    reject(Error('Browser download staging did not respond.'));
   },30_000);
   rejectPending = error => {clearTimeout(timeout);reject(error);};
   worker.onmessage = event => {
    if (event.data.id !== id) return;
    clearTimeout(timeout);
    rejectPending = undefined;
    if (event.data.error) reject(Error(event.data.error));
    else resolve(event.data.value);
   };
   worker.postMessage({op,id,...values},transfer);
  });
 }
 worker.onerror = () => {rejectPending?.(Error('Persistent download staging is unavailable.'));};

 try {
  const [size,checkpoint] = await Promise.all([
   request<number>('open',{name}),readDownloadCheckpoint(owner,key),
  ]);
  return {
   size,checkpoint,
   async reset(value) {
    // Clear the old bytes before committing a new validator for this file.
    await request('reset');
    await writeDownloadCheckpoint(owner,key,value);
   },
   async append(offset,bytes) {
    const payload = bytes.slice().buffer;
    await request('write',{offset,payload},[payload]);
   },
   read(offset,count) {
    return request<ArrayBuffer>('read',{offset,count});
   },
   async remove() {
    await request('remove');
    await deleteDownloadCheckpoint(owner,key);
   },
   async close() {
    try {await request('close');}
    finally {worker.terminate();}
   },
  };
 } catch (error) {
  worker.terminate();
  throw error;
 }
}

async function withStageFile<T>(owner:string,key:string,operation:(directory:FileSystemDirectoryHandle,name:string)=>Promise<T>) {
 try {
  const root = await navigator.storage.getDirectory();
  const directory = await root.getDirectoryHandle(directoryName);
  return await operation(directory,await stageFilename(owner,key));
 } catch (error) {
  if (!isMissing(error)) throw error;
 }
}

export async function statDownloadStage(owner:string,key:string) {
 return withStageFile(owner,key,async (directory,name) => {
  const {size,lastModified} = await (await directory.getFileHandle(name)).getFile();
  return {size,lastModified};
 });
}

export async function removeDownloadStage(owner:string,key:string) {
 if (!await readDownloadCheckpoint(owner,key)) return;
 await withStageFile(owner,key,(directory,name) => directory.removeEntry(name));
 await deleteDownloadCheckpoint(owner,key);
}
