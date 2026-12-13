import {env} from 'cloudflare:workers';
import {COOKIE,boundedJson,digest,equal,hex,passwordHash,rateLimit,sameOrigin,session} from '../../../lib/accounts';
export const dynamic='force-dynamic';
const headers={'Cache-Control':'no-store'};
export async function GET(request:Request){const user=await session(request);const owner=user&&!!await env.DB!.prepare("SELECT id FROM orbit_owner_claim WHERE id='owner' AND user_id=?").bind(user.id).first();return Response.json({user:user?{...user,canDownload:!!owner}:null},{headers});}
export async function POST(request:Request){
 if(!sameOrigin(request))return new Response(null,{status:403});
 if(!env.DB)return Response.json({error:'Accounts are temporarily unavailable.'},{status:503,headers});
 let data;try{data=await boundedJson(request) as {action:string;username:string;password:string;invite?:string;newPassword?:string};if(!data||typeof data!=='object')throw Error();}catch{return Response.json({error:'Invalid account request.'},{status:400,headers});}
 const token=request.headers.get('Cookie')?.split(';').map(s=>s.trim()).find(s=>s.startsWith(COOKIE+'='))?.slice(COOKIE.length+1);
 if(data.action==='logout'){if(token)await env.DB.prepare('DELETE FROM orbit_sessions WHERE token_hash=?').bind(await digest(token)).run();return Response.json({user:null},{headers:{...headers,'Set-Cookie':`${COOKIE}=; Secure; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`}});}
 if(data.action==='password'||data.action==='delete'){
  const user=await session(request);
  if(!user)return Response.json({error:'Sign in again.'},{status:401,headers});
  if(!await rateLimit(request,'account-manage-'+user.id,10,900000))return Response.json({error:'Too many attempts. Try again later.'},{status:429,headers});
  const credentials=await env.DB.prepare('SELECT salt,password_hash FROM orbit_users WHERE id=?').bind(user.id).first<{salt:string;password_hash:string}>();
  if(!credentials||typeof data.password!=='string'||data.password.length>128||!equal(await passwordHash(data.password,credentials.salt),credentials.password_hash))return Response.json({error:'Current password is incorrect.'},{status:401,headers});
  const revoke=env.DB.prepare('DELETE FROM orbit_sessions WHERE user_id=?').bind(user.id);
  if(data.action==='password'){
   if(typeof data.newPassword!=='string'||data.newPassword.length<12||data.newPassword.length>128)return Response.json({error:'Use 12–128 characters for the new password.'},{status:400,headers});
   const salt=hex(crypto.getRandomValues(new Uint8Array(16)));
   await env.DB.batch([env.DB.prepare('UPDATE orbit_users SET salt=?,password_hash=? WHERE id=?').bind(salt,await passwordHash(data.newPassword,salt),user.id),revoke,env.DB.prepare('DELETE FROM orbit_password_resets WHERE user_id=?').bind(user.id)]);
  }else{
   if(!env.BUCKET)return Response.json({error:'File storage is temporarily unavailable.'},{status:503,headers});
   const bucket=env.BUCKET;
   const uploads=await env.DB.prepare('SELECT id,size FROM uploaded_tracks WHERE owner_id=?').bind(user.id).all<{id:string;size:number}>();
   await env.DB.batch([revoke,...['orbit_password_resets','youtube_downloads','community_playlists','orbit_user_music','orbit_user_themes','orbit_user_access'].map(table=>env.DB!.prepare('DELETE FROM '+table+' WHERE user_id=?').bind(user.id)),env.DB.prepare('DELETE FROM uploaded_tracks WHERE owner_id=?').bind(user.id),env.DB.prepare('UPDATE orbit_owner_claim SET user_id=NULL,expires_at=0 WHERE user_id=?').bind(user.id),env.DB.prepare('DELETE FROM orbit_users WHERE id=?').bind(user.id)]);
   const keys=uploads.results.flatMap(({id,size})=>['artwork/'+id,...Array.from({length:Math.ceil(size/(8*1024*1024))},(_,part)=>'music/'+id+'/'+part)]);
   if(user.avatar)keys.push('profiles/'+user.id);
   for(let i=0;i<keys.length;i+=1000)await bucket.delete(keys.slice(i,i+1000)).catch(error=>console.error('Account file cleanup failed',error));
  }
  return Response.json({user:null},{headers:{...headers,'Set-Cookie':`${COOKIE}=; Secure; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`}});
 }
 if(!['register','login'].includes(data.action))return new Response(null,{status:400});
 if(!await rateLimit(request,'account-'+data.action,data.action==='register'?5:15,15*60*1000))return Response.json({error:'Too many attempts. Try again in 15 minutes.'},{status:429,headers});
 const username=typeof data.username==='string'?data.username.trim():'';const password=typeof data.password==='string'?data.password:'';
 if(!/^[a-zA-Z0-9_]{3,24}$/.test(username)||password.length<12||password.length>128)return Response.json({error:'Use a username of 3–24 letters, numbers or underscores, and a password of 12–128 characters.'},{status:400,headers});
 let row=await env.DB.prepare('SELECT * FROM orbit_users WHERE username=? COLLATE NOCASE').bind(username).first<{id:string;username:string;salt:string;password_hash:string;avatar:string|null}>();
 if(data.action==='register'){
  if(row)return Response.json({error:'That username is unavailable.'},{status:409,headers});
  const reserved=await env.DB.prepare('SELECT token_hash,expires_at,user_id FROM orbit_owner_claim WHERE username=? COLLATE NOCASE').bind(username).first<{token_hash:string;expires_at:number;user_id:string|null}>();
  if(reserved&&(reserved.user_id||reserved.expires_at<Date.now()||typeof data.invite!=='string'||!equal(await digest(data.invite),reserved.token_hash)))return Response.json({error:'This username is reserved. Use your private account setup link.'},{status:403,headers});
  const id=crypto.randomUUID(),salt=hex(crypto.getRandomValues(new Uint8Array(16))),hash=await passwordHash(password,salt);
  const insert=env.DB.prepare('INSERT OR IGNORE INTO orbit_users (id,username,salt,password_hash,created_at) SELECT ?,?,?,?,? WHERE NOT EXISTS (SELECT id FROM orbit_owner_claim WHERE username=? COLLATE NOCASE AND (user_id IS NOT NULL OR expires_at<=?))').bind(id,username,salt,hash,Date.now(),username,Date.now());
  const inserted=reserved?(await env.DB.batch([insert,env.DB.prepare("UPDATE orbit_owner_claim SET user_id=? WHERE id='owner' AND user_id IS NULL AND EXISTS (SELECT id FROM orbit_users WHERE id=?)").bind(id,id),env.DB.prepare("UPDATE uploaded_tracks SET owner_id=? WHERE owner_id IS NULL AND EXISTS (SELECT id FROM orbit_owner_claim WHERE user_id=?)").bind(id,id)]))[0]:await insert.run();
  if(!inserted.meta.changes)return Response.json({error:'That username is unavailable.'},{status:409,headers});
  row={id,username,salt,password_hash:hash,avatar:null};
 }else{
  const hash=await passwordHash(password,row?.salt||'orbit-unknown-account');
  if(!row||!equal(hash,row.password_hash)||!!await env.DB.prepare('SELECT user_id FROM orbit_user_access WHERE user_id=? AND blocked=1').bind(row.id).first())return Response.json({error:'Username or password is incorrect.'},{status:401,headers});
 }
 const next=hex(crypto.getRandomValues(new Uint8Array(32)));
 await env.DB.batch([env.DB.prepare('DELETE FROM orbit_sessions WHERE expires_at<=?').bind(Date.now()),env.DB.prepare('INSERT INTO orbit_sessions (token_hash,user_id,expires_at) VALUES (?,?,?)').bind(await digest(next),row.id,Date.now()+30*86400000)]);
 const canDownload=!!await env.DB!.prepare("SELECT id FROM orbit_owner_claim WHERE id='owner' AND user_id=?").bind(row.id).first();
 return Response.json({user:{id:row.id,username:row.username,avatar:row.avatar,canDownload}},{headers:{...headers,'Set-Cookie':`${COOKIE}=${next}; Secure; HttpOnly; SameSite=Lax; Path=/; Max-Age=2592000`}});
}
