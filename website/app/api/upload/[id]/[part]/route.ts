import {ownTrack} from '../../../../../lib/accounts';
import {env} from 'cloudflare:workers';
import {findTrack} from '../../../../../lib/library';
import {requireMediaAccount} from '../../../../../lib/library-access';

export const dynamic = 'force-dynamic';
const CHUNK=8*1024*1024;
// Listening is public; writes require a signed admin-code session.
async function resolve(request:Request,params: Promise<{id:string;part:string}>) {
  const {id,part}=await params;
  if(!await ownTrack(request,id))return null;
  const track=await findTrack(id,true,request);
  if (!track || !/^\d+$/.test(part)) return null;
  const index=Number(part);
  if (!Number.isSafeInteger(index) || index>=Math.ceil(track.size/CHUNK)) return null;
  return {key:`music/${id}/${index}`,bytes:Math.min(CHUNK,track.size-index*CHUNK)};
}
export async function PUT(request:Request,{params}:{params:Promise<{id:string;part:string}>}) {
  const denied=await requireMediaAccount(request);if(denied)return denied;
  const target=await resolve(request,params);
  if (!target || !request.body) return new Response('Invalid track',{status:400});
  if (!env.BUCKET) return new Response('Storage unavailable',{status:503});
  if (Number(request.headers.get('Content-Length'))!==target.bytes) return new Response('Invalid chunk length',{status:400});
  await env.BUCKET.put(target.key,request.body,{httpMetadata:{contentType:'application/octet-stream'}});
  return new Response(null,{status:204});
}
export async function HEAD(_request:Request,{params}:{params:Promise<{id:string;part:string}>}) {
  const denied=await requireMediaAccount(_request);if(denied)return denied;
  const target=await resolve(_request,params);
  if (!target || !env.BUCKET) return new Response(null,{status:404});
  const object=await env.BUCKET.head(target.key);
  return new Response(null,{status:object?.size===target.bytes?200:404,headers:object?{'Content-Length':String(object.size)}:{}});
}
