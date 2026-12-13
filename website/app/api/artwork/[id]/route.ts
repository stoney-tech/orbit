import {ownTrack} from '../../../../lib/accounts';
import {env} from 'cloudflare:workers';
import {getTrackArtwork, isLegacyTrack} from '../../../../lib/legacy-library';
import {findTrack} from '../../../../lib/library';
import {requireMediaAccount} from '../../../../lib/library-access';
export const dynamic='force-dynamic';
export async function GET(_request:Request,{params}:{params:Promise<{id:string}>}){
 const {id}=await params;if(!isLegacyTrack(id)&&!/^u-[a-f0-9-]{36}$/.test(id))return new Response(null,{status:404});
 if(!await findTrack(id,false,_request))return new Response(null,{status:404});
 const object=await getTrackArtwork(id);if(!object)return new Response(null,{status:404,headers:{'Cache-Control':'no-store'}});
 return new Response(object.body,{headers:{'Content-Type':object.httpMetadata?.contentType||'image/jpeg','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});
}
export async function PUT(request:Request,{params}:{params:Promise<{id:string}>}){
 const denied=await requireMediaAccount(request);if(denied)return denied;
 const {id}=await params;if(!/^u-[a-f0-9-]{36}$/.test(id)||!env.BUCKET||!await ownTrack(request,id)||!await findTrack(id,true,request))return new Response(null,{status:404});
 const size=Number(request.headers.get('Content-Length'));if(!Number.isSafeInteger(size)||size<4||size>2*1024*1024)return new Response('Artwork must be smaller than 2 MB',{status:400});
 const bytes=new Uint8Array(await request.arrayBuffer());if(bytes.length!==size||bytes[0]!==255||bytes[1]!==216||bytes[2]!==255)return new Response('Use JPEG artwork',{status:400});
 await env.BUCKET.put('artwork/'+id,bytes,{httpMetadata:{contentType:'image/jpeg'}});
 await env.DB?.prepare('UPDATE uploaded_tracks SET artwork=? WHERE id=?').bind('/api/artwork/'+id,id).run();
 return new Response(null,{status:204});
}
