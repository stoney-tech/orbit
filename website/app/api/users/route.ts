import {env} from 'cloudflare:workers';
import {boundedJson,sameOrigin,digest,hex,rateLimit} from '../../../lib/accounts';
import {owner,deleteAccount} from '../../../lib/user-management';
export const dynamic='force-dynamic';
const headers={'Cache-Control':'no-store'};
export async function GET(request:Request){
 if(!await owner(request))return new Response(null,{status:403,headers});
 const rows=await env.DB!.prepare("SELECT u.id,u.username,u.avatar,u.created_at,COALESCE(a.blocked,0) AS blocked,EXISTS(SELECT 1 FROM orbit_owner_claim o WHERE o.user_id=u.id) AS owner FROM orbit_users u LEFT JOIN orbit_user_access a ON a.user_id=u.id ORDER BY u.username COLLATE NOCASE").all();
 return Response.json({users:rows.results},{headers});
}
export async function POST(request:Request){
 if(!sameOrigin(request)||!await owner(request))return new Response(null,{status:403,headers});
 let data;
 try{data=await boundedJson(request,1024) as {id:string;action:string};}catch{return new Response(null,{status:400,headers});}
 if(!data||typeof data.id!=='string'||!['block','allow','delete','reset'].includes(data.action))return new Response(null,{status:400,headers});
 const target=await env.DB!.prepare('SELECT id FROM orbit_users WHERE id=?').bind(data.id).first();
 if(!target)return new Response(null,{status:404,headers});
 if(await env.DB!.prepare('SELECT id FROM orbit_owner_claim WHERE user_id=?').bind(data.id).first())return Response.json({error:'The owner account cannot be changed here.'},{status:409,headers});
 try{
  if(data.action==='reset'){
   if(!await rateLimit(request,'owner-reset-links',30,3600000))return Response.json({error:'Too many reset links. Try again later.'},{status:429,headers});
   if(await env.DB!.prepare('SELECT user_id FROM orbit_user_access WHERE user_id=? AND blocked=1').bind(data.id).first())return Response.json({error:'Allow access before creating a reset link.'},{status:409,headers});
   const token=hex(crypto.getRandomValues(new Uint8Array(32))),expiresAt=Date.now()+30*60000;
   await env.DB!.prepare('INSERT INTO orbit_password_resets (user_id,token_hash,expires_at) VALUES (?,?,?) ON CONFLICT(user_id) DO UPDATE SET token_hash=excluded.token_hash,expires_at=excluded.expires_at').bind(data.id,await digest(token),expiresAt).run();
   return Response.json({url:new URL('/app#reset='+token,request.url).href,expiresAt},{headers});
  }
  if(data.action==='delete')await deleteAccount(data.id);
  else await env.DB!.batch([
   env.DB!.prepare('INSERT INTO orbit_user_access (user_id,blocked) VALUES (?,?) ON CONFLICT(user_id) DO UPDATE SET blocked=excluded.blocked').bind(data.id,data.action==='block'?1:0),
   env.DB!.prepare('DELETE FROM orbit_sessions WHERE user_id=?').bind(data.id),
   env.DB!.prepare('DELETE FROM orbit_password_resets WHERE user_id=?').bind(data.id)
  ]);
  return new Response(null,{status:204,headers});
 }catch{return Response.json({error:'Could not finish this account change. Refresh and try again.'},{status:503,headers});}
}
