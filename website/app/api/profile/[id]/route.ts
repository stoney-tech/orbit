import {env} from 'cloudflare:workers';
import {sameOrigin,session} from '../../../../lib/accounts';
export const dynamic='force-dynamic';
export async function GET(_request:Request,{params}:{params:Promise<{id:string}>}){const {id}=await params;if(!/^[a-f0-9-]{36}$/.test(id))return new Response(null,{status:404});const photo=await env.BUCKET?.get('profiles/'+id);if(!photo)return new Response(null,{status:404});return new Response(photo.body,{headers:{'Content-Type':'image/jpeg','Cache-Control':'public, max-age=300','X-Content-Type-Options':'nosniff'}});}
export async function PUT(request:Request,{params}:{params:Promise<{id:string}>}){
 if(!sameOrigin(request))return new Response(null,{status:403});const user=await session(request),{id}=await params;if(!user||user.id!==id)return new Response(null,{status:401});
 const size=Number(request.headers.get('Content-Length'));if(!Number.isSafeInteger(size)||size<4||size>512*1024)return new Response('Choose an image smaller than 512 KB',{status:400});
 const bytes=new Uint8Array(await request.arrayBuffer());if(bytes.length!==size||bytes[0]!==255||bytes[1]!==216||bytes[2]!==255)return new Response('Use a JPEG image',{status:400});
 await env.BUCKET!.put('profiles/'+id,bytes,{httpMetadata:{contentType:'image/jpeg'}});const avatar='/api/profile/'+id+'?v='+Date.now();await env.DB!.prepare('UPDATE orbit_users SET avatar=? WHERE id=?').bind(avatar,id).run();return Response.json({avatar});
}
