import {ownTrack} from '../../../../../lib/accounts';
import {env} from 'cloudflare:workers';
import {findTrack} from '../../../../../lib/library';
import {requireMediaAccount} from '../../../../../lib/library-access';
export const dynamic='force-dynamic';
export async function POST(_request:Request,{params}:{params:Promise<{id:string}>}){
 const denied=await requireMediaAccount(_request);if(denied)return denied;
 const {id}=await params;
 if(!id.startsWith('u-')||!env.DB||!env.BUCKET)return Response.json({error:'Upload not found.'},{status:404});
 if(!await ownTrack(_request,id))return new Response(null,{status:404});
 const track=await findTrack(id,true,_request);if(!track)return Response.json({error:'Upload not found.'},{status:404});
 const chunk=8*1024*1024;
 const count=Math.ceil(track.size/chunk);
 for(let part=0;part<count;part++){
  const object=await env.BUCKET.head(`music/${id}/${part}`);
  if(object?.size!==Math.min(chunk,track.size-part*chunk))return Response.json({error:'Some audio is missing. Select the file again to resume the upload.'},{status:409});
 }
 await env.DB.prepare("UPDATE uploaded_tracks SET status='ready' WHERE id=?").bind(id).run();
 return Response.json({track});
}
