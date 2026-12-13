import {env} from 'cloudflare:workers';
import {session,rateLimit} from '../../../../lib/accounts';
import {appleConfigured,appleDeveloperToken} from '../../../../lib/apple-token';
export const dynamic='force-dynamic';
export async function GET(request:Request){
 const headers={'Cache-Control':'no-store'};
 const user=await session(request);if(!user)return Response.json({error:'Sign into Orbit first.'},{status:401,headers});
 const settings=env as unknown as Parameters<typeof appleDeveloperToken>[0];
 if(!appleConfigured(settings))return Response.json({configured:false,error:'Apple Music needs developer credentials. Local music is still available.'},{status:503,headers});
 if(!await rateLimit(request,'apple-token-'+user.id,20,60000))return new Response(null,{status:429,headers});
 try{return Response.json({configured:true,...await appleDeveloperToken(settings,new URL(request.url).origin)},{headers});}
 catch{return Response.json({error:'Apple Music configuration could not be loaded.'},{status:503,headers});}
}
