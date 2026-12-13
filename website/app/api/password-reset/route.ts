import {env} from 'cloudflare:workers';
import {boundedJson,digest,hex,passwordHash,rateLimit,sameOrigin} from '../../../lib/accounts';
export const dynamic='force-dynamic';
const headers={'Cache-Control':'no-store'};
export async function POST(request:Request){
 if(!sameOrigin(request)||!env.DB)return new Response(null,{status:403,headers});
 if(!await rateLimit(request,'password-reset',10,900000))return Response.json({error:'Too many attempts. Try again later.'},{status:429,headers});
 let data;
 try{data=await boundedJson(request,2048) as {token:string;password:string};}catch{return new Response(null,{status:400,headers});}
 if(!data||typeof data.token!=='string'||!/^[a-f0-9]{64}$/.test(data.token)||typeof data.password!=='string'||data.password.length<12||data.password.length>128)return Response.json({error:'Use a valid reset link and a password of 12–128 characters.'},{status:400,headers});
 const hash=await digest(data.token),now=Date.now();
 const reset=await env.DB.prepare('SELECT r.user_id FROM orbit_password_resets r LEFT JOIN orbit_user_access a ON a.user_id=r.user_id WHERE r.token_hash=? AND r.expires_at>? AND COALESCE(a.blocked,0)=0').bind(hash,now).first<{user_id:string}>();
 if(!reset)return Response.json({error:'This link has expired or has already been used. Ask the owner for a new link.'},{status:400,headers});
 const salt=hex(crypto.getRandomValues(new Uint8Array(16))),password=await passwordHash(data.password,salt),checkedAt=Date.now();
 const result=await env.DB.batch([
  env.DB.prepare('UPDATE orbit_users SET salt=?,password_hash=? WHERE id=(SELECT r.user_id FROM orbit_password_resets r LEFT JOIN orbit_user_access a ON a.user_id=r.user_id WHERE r.token_hash=? AND r.expires_at>? AND COALESCE(a.blocked,0)=0)').bind(salt,password,hash,checkedAt),
  env.DB.prepare('DELETE FROM orbit_sessions WHERE user_id=(SELECT user_id FROM orbit_password_resets WHERE token_hash=? AND expires_at>?)').bind(hash,checkedAt),
  env.DB.prepare('DELETE FROM orbit_password_resets WHERE token_hash=?').bind(hash)
 ]);
 if(!result[0].meta.changes)return Response.json({error:'This link is no longer valid. Ask the owner for a new link.'},{status:409,headers});
 return Response.json({reset:true},{headers});
}
