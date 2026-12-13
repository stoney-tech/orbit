import type {TorBoxVideo} from '../../lib/stream-torbox-ref';

const searchPath = '/api/connect/torbox-search';
const idPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;

type SearchResult = {videos:TorBoxVideo[];nextCursor?:string|null;partial?:boolean};
type SearchReply = Partial<SearchResult> & {id?:string;status?:string;code?:string;message?:string;error?:string};

export class ComputerTorBoxSearchError extends Error {
 constructor(message:string,readonly code?:string,readonly status?:number) {super(message);}
}

function control(body:object,signal?:AbortSignal) {
 return fetch(searchPath,{
  method:'POST',
  headers:{'Content-Type':'application/json'},
  body:JSON.stringify(body),
  ...(signal ? {signal} : {keepalive:true}),
 });
}

async function readReply(response:Response) {
 const body = await response.json().catch(() => null) as SearchReply|null;
 if (!response.ok || !body) {
  throw new ComputerTorBoxSearchError(body?.error || body?.message || 'Orbit could not reach your computer to search TorBox.',body?.code,response.status);
 }
 return body;
}

function nextCheck(signal:AbortSignal) {
 signal.throwIfAborted();
 return new Promise<void>((resolve,reject) => {
  const timer = setTimeout(() => {signal.removeEventListener('abort',stop);resolve();},800);
  function stop() {clearTimeout(timer);reject(signal.reason);}
  signal.addEventListener('abort',stop,{once:true});
 });
}

export async function searchComputerTorBox(query:string,cursor:string|undefined,requestSignal:AbortSignal):Promise<SearchResult> {
 const signal = AbortSignal.any([requestSignal,AbortSignal.timeout(24_000)]);
 let pendingId:string|undefined;
 try {
  let job = await readReply(await control({action:'start',query,cursor},signal));
  if (!job.id || !idPattern.test(job.id)) throw new ComputerTorBoxSearchError('Orbit could not start a TorBox search on your computer.');
  pendingId = job.id;
  while (true) {
   signal.throwIfAborted();
   if (job.id !== pendingId) throw new ComputerTorBoxSearchError('Orbit could not verify your computer’s search results.');
   if (job.status === 'complete') {
    pendingId = undefined;
    if (!Array.isArray(job.videos)) throw new ComputerTorBoxSearchError('Your computer returned unexpected TorBox search results.');
    return {videos:job.videos,nextCursor:job.nextCursor,partial:job.partial};
   }
   if (job.status === 'failed' || job.status === 'cancelled') {
    pendingId = undefined;
    throw new ComputerTorBoxSearchError(job.message || 'Your computer could not finish searching TorBox.',job.code);
   }
   await nextCheck(signal);
   job = await readReply(await fetch(searchPath+'?id='+encodeURIComponent(pendingId),{cache:'no-store',signal}));
  }
 } finally {
  if (pendingId) void control({action:'cancel',id:pendingId}).catch(() => undefined);
 }
}
