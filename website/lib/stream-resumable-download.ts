import {downloadToDirectory,readDownloadChunk,type DownloadProgress,type LocalSaveResult} from './stream-download';
import type {DownloadCheckpoint} from './stream-download-store';
import type {DownloadStage} from './stream-download-stage';

const maxStagingBytes = 16 * 1024 ** 3;
const chunkSize = 512 * 1024;
type ResolveMedia = (signal:AbortSignal,offset?:number)=>Promise<Response>;

function length(response:Response) {
 const value = response.headers.get('Content-Length');
 return value && /^[1-9]\d{0,14}$/.test(value) ? Number(value) : 0;
}

function mediaType(response:Response) {
 const encoding = response.headers.get('Content-Encoding');
 const type = response.headers.get('Content-Type') ?? '';
 return (!encoding || encoding.toLowerCase() === 'identity') && /^(?:video\/|application\/octet-stream(?:;|$))/i.test(type) ? type : undefined;
}

function validator(response:Response) {
 const tag = response.headers.get('ETag');
 return tag && /^"[^"\x00-\x1f\x7f]{1,200}"$/.test(tag) ? tag : undefined;
}

export function compatibleResume(response:Response, checkpoint:DownloadCheckpoint,offset:number) {
 if (response.status !== 206 || !mediaType(response) || validator(response) !== checkpoint.tag ||
     length(response) !== checkpoint.size-offset) return false;
 const range = response.headers.get('Content-Range');
 return range === `bytes ${offset}-${checkpoint.size-1}/${checkpoint.size}`;
}

function stagedResponse(stage:DownloadStage,checkpoint:DownloadCheckpoint,signal:AbortSignal) {
 let offset = 0;
 const stream = new ReadableStream<Uint8Array>({
  async pull(controller) {
   signal.throwIfAborted();
   const count = Math.min(chunkSize,checkpoint.size-offset);
   if (count === 0) {controller.close();return;}
   const bytes = await stage.read(offset,count);
   offset += bytes.byteLength;
   controller.enqueue(new Uint8Array(bytes));
  },
 });
 return new Response(stream,{headers:{'Content-Type':checkpoint.type,'Content-Length':String(checkpoint.size)}});
}

async function storeResponse(response:Response,stage:DownloadStage,checkpoint:DownloadCheckpoint,offset:number,
 signal:AbortSignal,onProgress:(progress:DownloadProgress)=>void) {
 if (!response.body) throw Error('The media request did not return a file.');
 const reader = response.body.getReader();
 const abort = () => {void reader.cancel(signal.reason).catch(() => {});};
 signal.addEventListener('abort',abort,{once:true});
 const startedAt = performance.now();
 const start = offset;
 let buffered = 0;
 const buffer = new Uint8Array(chunkSize);
 async function flush() {
  if (buffered === 0) return;
  const bytes = buffer.subarray(0,buffered);
  await stage.append(offset,bytes);
  offset += bytes.byteLength;
  buffered = 0;
  const duration = Math.max(1,performance.now()-startedAt);
  onProgress({bytes:offset,total:checkpoint.size,bytesPerSecond:(offset-start)*1000/duration});
 }
 try {
  onProgress({bytes:offset,total:checkpoint.size,bytesPerSecond:0});
  for (;;) {
   signal.throwIfAborted();
   const chunk = await readDownloadChunk(reader);
   if (chunk.done) break;
   if (offset + buffered + chunk.value.length > checkpoint.size) throw Error('The video exceeded its reported size.');
   for (let at=0;at<chunk.value.length;) {
    const count = Math.min(buffer.length-buffered,chunk.value.length-at);
    buffer.set(chunk.value.subarray(at,at+count),buffered);
    buffered += count;
    at += count;
    if (buffered === buffer.length) await flush();
   }
  }
  await flush();
  signal.throwIfAborted();
  if (offset !== checkpoint.size) throw Error('The video download ended before all bytes were received.');
 } catch (error) {
  if (signal.aborted) await flush().catch(() => {});
  throw error;
 } finally {
  signal.removeEventListener('abort',abort);
  await reader.cancel().catch(() => {});
  reader.releaseLock();
 }
}

export async function resumableDownload(
 directory:FileSystemDirectoryHandle,filename:string,resolve:ResolveMedia,openStage:()=>Promise<DownloadStage>,
 signal:AbortSignal,onProgress:(progress:DownloadProgress)=>void,stagingLimit=maxStagingBytes,
):Promise<LocalSaveResult> {
 signal.throwIfAborted();
 try {
  await directory.getFileHandle(filename);
  return 'exists';
 } catch (error) {
  if (!(error instanceof DOMException) || error.name !== 'NotFoundError') throw error;
 }

 const maximumSize = Math.min(stagingLimit,maxStagingBytes);
 const stage = maximumSize > 0 ? await openStage().catch(() => undefined) : undefined;
 if (!stage) return downloadToDirectory(directory,filename,resolve,signal,onProgress);
 let response:Response|undefined;
 try {
  let {checkpoint,size:offset} = stage;
  if (!checkpoint || !Number.isSafeInteger(offset) || offset < 0 || offset > checkpoint.size || checkpoint.size > maximumSize) offset=0;
  if (checkpoint && offset > 0 && offset < checkpoint.size) {
   response = await resolve(signal,offset).catch(() => undefined);
   signal.throwIfAborted();
   if (!response || !compatibleResume(response,checkpoint,offset)) {
    offset = 0;
    if (response?.status !== 200) {
     await response?.body?.cancel().catch(() => {});
     response = undefined;
    }
   }
  }
  if (!checkpoint || offset === 0) {
   response ??= await resolve(signal);
   const size = length(response);
   const tag = validator(response);
   const type = mediaType(response);
   if (response.status !== 200 || !size || size > maximumSize || !tag || !type) {
    await stage.remove().catch(() => {});
    const full = response;
    return await downloadToDirectory(directory,filename,() => Promise.resolve(full),signal,onProgress);
   }
   checkpoint = {tag,size,type};
   try {await stage.reset(checkpoint);}
   catch {
    const full = response;
    return await downloadToDirectory(directory,filename,() => Promise.resolve(full),signal,onProgress);
   }
  }
  if (response) await storeResponse(response,stage,checkpoint,offset,signal,onProgress);
  const saved = await downloadToDirectory(directory,filename,() => Promise.resolve(stagedResponse(stage,checkpoint,signal)),signal,
   progress => onProgress({...progress,bytes:checkpoint.size}));
  // The output is already committed. Staging cleanup cannot undo that result.
  await stage.remove().catch(() => {});
  return saved;
 } finally {
  await stage.close().catch(() => {});
 }
}
