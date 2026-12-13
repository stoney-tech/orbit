import {env} from 'cloudflare:workers';
import originalTracks from '../data/tracks.json';
export type User={id:string;username:string;avatar:string|null};
export const COOKIE='__Host-orbit-session';
export const hex=(b:ArrayBuffer|Uint8Array)=>Array.from(new Uint8Array(b instanceof Uint8Array?b.buffer:b),x=>x.toString(16).padStart(2,'0')).join('');
export const digest=async(s:string)=>hex(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s)));
export function sameOrigin(request:Request){return request.headers.get('Origin')===new URL(request.url).origin;}
export async function boundedJson(request:Request,limit=8192):Promise<unknown>{const reader=request.body?.getReader();if(!reader)throw Error('Missing body');let size=0;const parts:Uint8Array[]=[];try{for(;;){const next=await reader.read();if(next.done)break;size+=next.value.length;if(size>limit)throw Error('Request too large');parts.push(next.value);}}finally{await reader.cancel().catch(()=>{});}const bytes=new Uint8Array(size);let at=0;for(const part of parts){bytes.set(part,at);at+=part.length;}return JSON.parse(new TextDecoder().decode(bytes));}
export async function session(request:Request):Promise<User|null>{
 const token=request.headers.get('Cookie')?.split(';').map(s=>s.trim()).find(s=>s.startsWith(COOKIE+'='))?.slice(COOKIE.length+1);
 if(!token||!/^[a-f0-9]{64}$/.test(token)||!env.DB)return null;
 return env.DB.prepare('SELECT u.id,u.username,u.avatar FROM orbit_users u JOIN orbit_sessions s ON u.id=s.user_id LEFT JOIN orbit_user_access a ON a.user_id=u.id WHERE COALESCE(a.blocked,0)=0 AND s.token_hash=? AND s.expires_at>?').bind(await digest(token),Date.now()).first<User>();
}
export async function passwordHash(password:string,salt:string){const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(password),'PBKDF2',false,['deriveBits']);return hex(await crypto.subtle.deriveBits({name:'PBKDF2',salt:new TextEncoder().encode(salt),iterations:100000,hash:'SHA-256'},key,256));}
export function equal(a:string,b:string){if(a.length!==b.length)return false;let d=0;for(let i=0;i<a.length;i++)d|=a.charCodeAt(i)^b.charCodeAt(i);return d===0;}
export async function ownTrack(request:Request,id:string){const user=await session(request);if(!user)return false;if(originalTracks.some(t=>t.id===id))return !!await env.DB!.prepare("SELECT id FROM orbit_owner_claim WHERE id='owner' AND user_id=?").bind(user.id).first();return !!await env.DB!.prepare('SELECT id FROM uploaded_tracks WHERE id=? AND owner_id=?').bind(id,user.id).first();}
export async function rateLimit(request:Request,scope:string,limit:number,windowMs:number){
 const key=scope+':'+await digest(request.headers.get('CF-Connecting-IP')||'local');const now=Date.now();
 await env.DB!.prepare('INSERT INTO admin_unlock_attempts (key,attempts,expires_at) VALUES (?,1,?) ON CONFLICT(key) DO UPDATE SET attempts=CASE WHEN expires_at<=? THEN 1 ELSE attempts+1 END,expires_at=CASE WHEN expires_at<=? THEN excluded.expires_at ELSE expires_at END').bind(key,now+windowMs,now,now).run();
 const row=await env.DB!.prepare('SELECT attempts FROM admin_unlock_attempts WHERE key=?').bind(key).first<{attempts:number}>();return (row?.attempts||0)<=limit;
}
