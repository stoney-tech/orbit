import test from 'node:test';
import {registerHooks} from 'node:module';
import assert from 'node:assert/strict';
import {downloadFilename,downloadToDirectory} from '../lib/stream-download.ts';

function folder() {
 const entries = new Map();
 return {entries,async getFileHandle(name,options) {
  if (!entries.has(name) && !options?.create) throw new DOMException('Missing','NotFoundError');
  if (!entries.has(name)) {
   let bytes = Buffer.from([]);
   const handle = {
    async isSameEntry(other) {return other === handle;},
    async getFile() {return new Blob([bytes]);},
    async createWritable() {const chunks=[];return {
     async write(chunk) {chunks.push(Buffer.from(chunk));},
     async close() {bytes=Buffer.concat(chunks);},
     async abort() {chunks.length=0;},
    };},
   };
   entries.set(name,handle);
  }
  return entries.get(name);
 }, async removeEntry(name) {entries.delete(name);}};
}
const media = (bytes,declared=bytes.length) => new Response(Uint8Array.from(bytes),{
 headers:{'Content-Type':'video/webm','Content-Length':String(declared)},
});

test('downloads only valid filenames, streams into the selected folder and avoids duplicate requests',async () => {
 const directory = folder();
 const file = downloadFilename('../bad/name\u0000.webm',4,3);
 assert.match(file,/TorBox 4-3\.webm$/);
 assert.doesNotMatch(file,/[/\\\x00]/);
 assert.throws(() => downloadFilename('unknown.zip',4,3));
 const observations = [];
 const signal = new AbortController().signal;
 assert.equal(await downloadToDirectory(directory,file,async () => media([1,2,3]),signal,entry => observations.push(entry)), 'saved');
 assert.equal(observations.at(-1).bytes,3);
 const copy = await directory.entries.get(file).getFile();
 assert.deepEqual([...new Uint8Array(await copy.arrayBuffer())],[1,2,3]);
 assert.equal(await downloadToDirectory(directory,file,() => {throw Error('Should not request another link');},signal,() => {}),'exists');
});

test('length mismatch, incompatible content and cancellation cannot leave a cached file',async () => {
 const directory = folder();
 const signal = new AbortController().signal;
 await assert.rejects(downloadToDirectory(directory,'short.webm',async () => media([1,2],3),signal,() => {}),/incomplete/);
 await assert.rejects(downloadToDirectory(directory,'large.webm',async () => media([1,2,3],2),signal,() => {}),/exceeded/);
 await assert.rejects(downloadToDirectory(directory,'html.webm',async () => new Response('<html>'),signal,() => {}),/verifiable size/);
 const controller = new AbortController();
 await assert.rejects(downloadToDirectory(directory,'cancel.webm',async () => media([1,2,3]),controller.signal,
  progress => {if (!progress.bytes) controller.abort();}), {name:'AbortError'});
 assert.equal(directory.entries.size,0);
});

const hook = registerHooks({resolve(specifier,context,next) {
 if (specifier === './stream-download' && context.parentURL?.endsWith('/stream-resumable-download.ts')) {
  return next('./stream-download.ts',context);
 }
 return next(specifier,context);
}});
const {resumableDownload,compatibleResume} = await import('../lib/stream-resumable-download.ts');
hook.deregister();

function privateStage() {
 let bytes = Buffer.alloc(0);
 let checkpoint;
 let closed=0;
 return {
  get closed() {return closed;},
  get bytes() {return bytes;},
  async open() {return {
   size:bytes.length,checkpoint,
   async reset(value) {bytes=Buffer.alloc(0);checkpoint=value;},
   async append(offset,chunk) {assert.equal(offset,bytes.length);bytes=Buffer.concat([bytes,Buffer.from(chunk)]);},
   async read(offset,count) {return Uint8Array.from(bytes.subarray(offset,offset+count)).buffer;},
   async close() {closed++;},
   async remove() {bytes=Buffer.alloc(0);checkpoint=undefined;},
  };},
 };
}

function responseOf(body,{size=body.length,tag='"fixture-v1"',start,total}={}) {
 const headers = {'Content-Type':'video/webm','Content-Length':String(size)};
 if (tag) headers.ETag=tag;
 if (start !== undefined) headers['Content-Range']=`bytes ${start}-${total-1}/${total}`;
 return new Response(body,{headers,status:start === undefined ? 200 : 206});
}

test('preserves a private checkpoint on pause and resumes using verified range data',async () => {
 const directory = folder();
 const stage = privateStage();
 const content = Uint8Array.from({length:512*1024+5},(_,index) => index % 127);
 const paused = new AbortController();
 await assert.rejects(resumableDownload(directory,'resume.webm',async (_signal,offset) => {
  assert.equal(offset,undefined);
  const body = new ReadableStream({start(stream) {stream.enqueue(content.subarray(0,512*1024));}});
  return responseOf(body,{size:content.length});
 },stage.open,paused.signal,progress => {
  if (progress.bytes > 0) paused.abort();
 }),{name:'AbortError'});
 assert.equal(stage.bytes.length,512*1024);
 assert.equal(directory.entries.size,0);
 const calls=[];
 await resumableDownload(directory,'resume.webm',async (_signal,offset) => {
  calls.push(offset);
  return responseOf(content.subarray(offset),{start:offset,total:content.length,size:content.length-offset});
 },stage.open,new AbortController().signal,()=>{});
 assert.deepEqual(calls,[512*1024]);
 const saved = await directory.entries.get('resume.webm').getFile();
 assert.deepEqual(new Uint8Array(await saved.arrayBuffer()),content);
 assert.equal(stage.bytes.length,0);
 assert.equal(stage.closed,2);
});

test('restarts a changed file from zero and never combines editions',async () => {
 const directory = folder();
 const stage = privateStage();
 const sample = Uint8Array.of(5,6,7,8);
 const stored = await stage.open();
 await stored.reset({size:4,tag:'"old"',type:'video/webm'});
 await stored.append(0,Uint8Array.of(1,2));
 const calls=[];
 await resumableDownload(directory,'replacement.webm',async (_signal,offset) => {
  calls.push(offset);
  return offset ? responseOf(sample.subarray(2),{start:2,total:4,tag:'"changed"'}) :
   responseOf(sample,{tag:'"changed"'});
 },stage.open,new AbortController().signal,()=>{});
 assert.deepEqual(calls,[2,undefined]);
 const saved = await directory.entries.get('replacement.webm').getFile();
 assert.deepEqual(new Uint8Array(await saved.arrayBuffer()),sample);
 assert.equal(compatibleResume(responseOf(sample.subarray(2),{start:2,total:4,tag:'W/"weak"'}),{tag:'"old"',size:4,type:'video/webm'},2),false);
});

test('a source without a strong validator stays usable through a full transfer',async () => {
 const directory = folder();
 const stage = privateStage();
 const content = Uint8Array.of(1,2,3);
 await resumableDownload(directory,'full.webm',async () => responseOf(content,{tag:null}),stage.open,
  new AbortController().signal,()=>{});
 assert.equal((await directory.entries.get('full.webm').getFile()).size,3);
 assert.equal(stage.bytes.length,0);
});

test('disabling partial retention never creates a staged copy even for a resumable source',async () => {
 const directory = folder();
 const content = Uint8Array.of(1,2,3);
 let opens = 0;
 await resumableDownload(directory,'full.webm',async () => responseOf(content),async () => {opens++;throw Error();},
  new AbortController().signal,()=>{},0);
 assert.equal(opens,0);
 assert.equal((await directory.entries.get('full.webm').getFile()).size,content.length);
});
