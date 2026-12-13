import {env} from 'cloudflare:workers';
import {session} from './accounts';

export async function owner(request:Request){
 const user=await session(request);
 if(!user)return null;
 return await env.DB!.prepare("SELECT id FROM orbit_owner_claim WHERE id='owner' AND user_id=?").bind(user.id).first()?user:null;
}

export async function deleteAccount(id:string){
 if(!env.DB||!env.BUCKET)throw Error('Account storage is unavailable.');
 if(await env.DB.prepare("SELECT id FROM orbit_owner_claim WHERE user_id=?").bind(id).first())throw Error('The owner account cannot be deleted here.');
 const uploads=await env.DB.prepare('SELECT id,size FROM uploaded_tracks WHERE owner_id=?').bind(id).all<{id:string;size:number}>();
 await env.DB.batch([
  ...['orbit_password_resets','orbit_sessions','youtube_downloads','community_playlists','orbit_user_music','orbit_user_themes','orbit_user_access'].map(table=>env.DB!.prepare('DELETE FROM '+table+' WHERE user_id=?').bind(id)),
  env.DB.prepare('DELETE FROM uploaded_tracks WHERE owner_id=?').bind(id),
  env.DB.prepare('DELETE FROM orbit_users WHERE id=?').bind(id)
 ]);
 const keys=uploads.results.flatMap(track=>['artwork/'+track.id,...Array.from({length:Math.ceil(track.size/(8*1024*1024))},(_,i)=>'music/'+track.id+'/'+i)]);
 keys.push('profiles/'+id);
 for(let at=0;at<keys.length;at+=1000)await env.BUCKET.delete(keys.slice(at,at+1000));
}
