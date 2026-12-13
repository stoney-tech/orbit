import {getTrackArtwork} from '../../../../lib/legacy-library';
import {getLibrary,findTrack} from '../../../../lib/library';
import {peerIdentity} from '../../../../lib/peer-device';
import {streamTrack} from '../../../../lib/audio-stream';
export const dynamic='force-dynamic';
export async function GET(request:Request){const {user}=await peerIdentity(request);if(!user)return Response.json({error:'Authorize this PC in Orbit first.'},{status:401,headers:{'Cache-Control':'no-store'}});const id=new URL(request.url).searchParams.get('track');if(id){if(!/^[a-zA-Z0-9-]{1,80}$/.test(id))return new Response(null,{status:400});const track=await findTrack(id,false,request,user);if(!track||track.owner_id!==user.id)return new Response(null,{status:404});if(new URL(request.url).searchParams.get('artwork')==='1'){const image=await getTrackArtwork(id);if(!image)return new Response(null,{status:404});return new Response(image.body,{headers:{'Content-Type':image.httpMetadata?.contentType||'image/jpeg','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});}return streamTrack(request,id,track);}const tracks=(await getLibrary(request,user)).filter(t=>t.owner_id===user.id&&t.mime.startsWith('audio/'));return Response.json({tracks},{headers:{'Cache-Control':'no-store'}});}
export const HEAD=GET;
