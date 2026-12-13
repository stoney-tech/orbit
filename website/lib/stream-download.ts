import type {TorBoxKind} from './stream-torbox-ref';

export type DownloadProgress = {bytes:number;total:number;bytesPerSecond:number};
export type LocalSaveResult = 'saved'|'exists';

export function downloadFilename(title:string,torrentId:number,fileId:number,kind?:TorBoxKind) {
 const extension = /\.(mp4|m4v|mov|webm)$/i.exec(title)?.[1].toLowerCase();
 if (!extension) throw Error('This file type cannot be saved through the browser.');
 const name = title.slice(0,-extension.length-1).replace(/[\u0000-\u001f\u007f/\\:*?"<>|]/g,' ').trim().replace(/^\.+|\.+$/g,'').slice(0,95).trim();
 return `${name || 'Video'} – TorBox ${kind && kind !== 'torrent' ? kind + '-' : ''}${torrentId}-${fileId}.${extension}`;
}

export function readDownloadChunk(reader:ReadableStreamDefaultReader<Uint8Array>) {
 return new Promise<ReadableStreamReadResult<Uint8Array>>((resolve,reject) => {
  const timeout = setTimeout(() => {
   reject(Error('No video data arrived for 30 seconds. You can retry this download.'));
   void reader.cancel().catch(() => {});
  },30_000);
  void reader.read().then(resolve,reject).finally(() => clearTimeout(timeout));
 });
}

export async function downloadToDirectory(
 directory:FileSystemDirectoryHandle,
 filename:string,
 resolve:(signal:AbortSignal)=>Promise<Response>,
 signal:AbortSignal,
 onProgress:(progress:DownloadProgress)=>void,
):Promise<LocalSaveResult> {
 signal.throwIfAborted();
 try {
  await directory.getFileHandle(filename);
  return 'exists';
 } catch (error) {
  if (!(error instanceof DOMException) || error.name !== 'NotFoundError') throw error;
 }
 const response = await resolve(signal);
 const type = response.headers.get('Content-Type') ?? '';
 const total = Number(response.headers.get('Content-Length'));
 if (response.status !== 200 || !response.body || !/^video\/|^application\/octet-stream(?:;|$)/i.test(type) ||
     !Number.isSafeInteger(total) || total <= 0 || response.headers.get('Content-Encoding') && response.headers.get('Content-Encoding') !== 'identity') {
  await response.body?.cancel().catch(() => {});
  throw Error('TorBox did not provide a video file with a verifiable size.');
 }
 let created:FileSystemFileHandle | undefined;
 let writable:FileSystemWritableFileStream | undefined;
 const reader = response.body.getReader();
 const abort = () => {void reader.cancel(signal.reason).catch(() => {});};
 signal.addEventListener('abort',abort,{once:true});
 try {
  signal.throwIfAborted();
  created = await directory.getFileHandle(filename,{create:true});
  if ((await created.getFile()).size > 0) return 'exists';
  writable = await created.createWritable();
  let bytes = 0;
  let last = 0;
  const start = performance.now();
  onProgress({bytes:0,total,bytesPerSecond:0});
  for (;;) {
   signal.throwIfAborted();
   const chunk = await readDownloadChunk(reader);
   if (chunk.done) break;
   bytes += chunk.value.byteLength;
   if (bytes > total) throw Error('The video exceeded its reported size.');
   await writable.write(chunk.value.slice());
   const now = performance.now();
   if (now-last > 200 || bytes === total) {
    onProgress({bytes,total,bytesPerSecond:bytes * 1000 / Math.max(1,now-start)});
    last = now;
   }
  }
  signal.throwIfAborted();
  if (bytes !== total) throw Error('The video download was incomplete.');
  await writable.close();
  return 'saved';
 } catch (error) {
  await writable?.abort().catch(() => {});
  if (created) {
   try {
    // Remove only the empty entry created here. Failure to reclaim it cannot
    // justify deleting a file that another application may have populated.
    const current = await directory.getFileHandle(filename);
    if (await created.isSameEntry(current) && (await current.getFile()).size === 0) await directory.removeEntry(filename);
   } catch {}
  }
  throw error;
 } finally {
  signal.removeEventListener('abort',abort);
  await reader.cancel().catch(() => {});
  reader.releaseLock();
 }
}
