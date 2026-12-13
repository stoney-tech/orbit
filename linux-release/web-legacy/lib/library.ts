import {env} from 'cloudflare:workers';
import originalTracks from '../data/tracks.json';
import {session} from './accounts';
import metadata from '../data/library-metadata.json';
import artwork from '../data/artwork.json';
export type Track={id:string;title:string;artist:string;album:string;duration:number;size:number;mime:string;artwork?:string;albumArtist?:string;owner_id?:string;visibility?:string;source?:string;sourceAvatar?:string|null;trackNumber?:number;discNumber?:number};
function enrich(track:Track):Track{return {...track,...(metadata as Record<string,Partial<Track>>)[track.id],artwork:(metadata as Record<string,Partial<Track>>)[track.id]?.artwork||track.artwork||(artwork as Record<string,string>)[track.id]};}
const originalById=new Map(originalTracks.map(t=>[t.id,t]));
export async function findTrack(id:string,includePending=false,request?:Request,authorizedUser?:{id:string}):Promise<Track|null>{
 if(env.DB&&await env.DB.prepare('SELECT id FROM library_deletions WHERE id=?').bind(id).first())return null;
 const original=originalById.get(id);if(original){const owner=env.DB?await env.DB.prepare("SELECT user_id FROM orbit_owner_claim WHERE id='owner'").first<{user_id:string|null}>():null;return enrich({...original,source:'Stoney',owner_id:owner?.user_id||undefined,visibility:'public'});}
 if(!env.DB||!/^u-[a-f0-9-]{36}$/.test(id))return null;
 const user=authorizedUser||(request?await session(request):null);
 const track=await env.DB.prepare(`SELECT id,title,artist,album,duration,size,mime,artwork,album_artist AS albumArtist,track_number AS trackNumber,disc_number AS discNumber,owner_id,visibility FROM uploaded_tracks WHERE id=? AND (visibility='public' OR owner_id=?)${includePending?'':" AND status='ready'"}`).bind(id,user?.id||'').first<Track>();return track?enrich(track):null;
}
export async function getLibrary(request?:Request,authorizedUser?:{id:string}):Promise<Track[]>{
 if(!env.DB)return originalTracks.map(enrich);
 const user=authorizedUser||(request?await session(request):null);
 const result=await env.DB.prepare("SELECT t.id,t.title,t.artist,t.album,t.duration,t.size,t.mime,t.artwork,t.album_artist AS albumArtist,t.track_number AS trackNumber,t.disc_number AS discNumber,t.owner_id,t.visibility,u.username AS source,u.avatar AS sourceAvatar FROM uploaded_tracks t LEFT JOIN orbit_users u ON u.id=t.owner_id WHERE status='ready' AND (visibility='public' OR owner_id=?) ORDER BY t.created_at DESC").bind(user?.id||'').all<Track>();
 const owner=await env.DB.prepare("SELECT c.user_id,u.avatar FROM orbit_owner_claim c LEFT JOIN orbit_users u ON c.user_id=u.id WHERE c.id='owner'").first<{user_id:string|null;avatar:string|null}>();
 const deleted=await env.DB.prepare('SELECT id FROM library_deletions').all<{id:string}>();const ids=new Set(deleted.results.map(row=>row.id));return [...originalTracks.map(t=>({...t,source:'Stoney',owner_id:owner?.user_id||undefined,sourceAvatar:owner?.avatar||null,visibility:'public'})),...result.results.map(t=>({...t,source:t.source||'Stoney'}))].filter(track=>!ids.has(track.id)).map(enrich);
}
