import {env} from 'cloudflare:workers';
import {session,digest} from '../../../lib/accounts';
import {uploadVisibility} from '../../../lib/library';
import {requireMediaAccount} from '../../../lib/library-access';
export const dynamic='force-dynamic';
const allowed=new Set(['audio/mpeg','audio/mp4','audio/flac','audio/wav','audio/ogg','audio/aac','video/mp4','video/webm','video/quicktime','video/ogg']);
const clean=(value:unknown,fallback:string)=>typeof value==='string'?value.trim().replace(/[\u0000-\u001f]/g,'').slice(0,300)||fallback:fallback;
export async function POST(request:Request){
 const denied=await requireMediaAccount(request);if(denied)return denied;
 if(!env.DB||!env.BUCKET)return Response.json({error:'Upload storage is unavailable. Try again shortly.'},{status:503});
 let data;try{data=await request.json() as Record<string,unknown>;}catch{return Response.json({error:'Invalid song details.'},{status:400});}
 const {size,mime,fingerprint}=data;
 if(!Number.isSafeInteger(size)||Number(size)<=0||Number(size)>256*1024*1024||typeof mime!=='string'||!allowed.has(mime)||typeof fingerprint!=='string'||!/^[a-f0-9]{64}$/.test(fingerprint))return Response.json({error:'Choose a supported audio or video file smaller than 256 MB.'},{status:400});
 const user=(await session(request))!;
 const ownedFingerprint=await digest(user.id+':'+fingerprint);
 const prior=await env.DB.prepare('SELECT id,status,visibility FROM uploaded_tracks WHERE fingerprint=? AND owner_id=?').bind(ownedFingerprint,user.id).first<{id:string;status:string;visibility:string}>();
 if(prior)return Response.json({id:prior.id,complete:prior.status==='ready',visibility:uploadVisibility(prior.visibility)});
 const visibility='private';
 const id='u-'+crypto.randomUUID();
 const number=(value:unknown)=>typeof value==='number'&&Number.isSafeInteger(value)&&value>0&&value<=9999?value:null;
 await env.DB.prepare("INSERT INTO uploaded_tracks (id,fingerprint,title,artist,album,duration,size,mime,status,created_at,owner_id,visibility,album_artist,track_number,disc_number) SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,?,? WHERE (SELECT COALESCE(SUM(size),0) FROM uploaded_tracks WHERE owner_id=?) + ? <= 10737418240 AND (SELECT COUNT(*) FROM uploaded_tracks WHERE owner_id=?) < 5000 ON CONFLICT(fingerprint) DO NOTHING").bind(id,ownedFingerprint,clean(data.title,'Untitled'),clean(data.artist,'Unknown Artist'),clean(data.album,'Unknown Album'),typeof data.duration==='number'&&Number.isFinite(data.duration)&&data.duration>=0?data.duration:0,size,mime,'pending',Date.now(),user.id,visibility,clean(data.albumArtist,'' )||null,number(data.trackNumber),number(data.discNumber),user.id,size,user.id).run();
 const existing=await env.DB.prepare('SELECT id,status FROM uploaded_tracks WHERE fingerprint=?').bind(ownedFingerprint).first<{id:string;status:string}>();
 if(!existing)return Response.json({error:'Your personal upload allowance is full (10 GB or 5,000 files). Remove some uploads before adding more.'},{status:413});
 return Response.json({id:existing.id,complete:existing.status==='ready'});
}
