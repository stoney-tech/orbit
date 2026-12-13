import {env} from 'cloudflare:workers';
import {session, type User} from './accounts';
import {isLegacyTrack, legacyLibrary, type LegacyTrack} from './legacy-library';

export type Track={id:string;title:string;artist:string;album:string;duration:number;size:number;mime:string;artwork?:string;albumArtist?:string;owner_id?:string;visibility?:string;source?:string;sourceAvatar?:string|null;trackNumber?:number;discNumber?:number};
const uploadId = /^u-[a-f0-9-]{36}$/;

export function uploadVisibility(value: string) {
  // Legacy 'public' was assigned automatically to all audio imports.
  return value === 'shared' ? 'public' : 'private';
}

async function siteOwner(id: string) {
  return env.DB!.prepare("SELECT u.id,u.username,u.avatar FROM orbit_owner_claim c JOIN orbit_users u ON c.user_id=u.id WHERE c.id='owner' AND c.user_id=?").bind(id).first<User>();
}

function privateTrack(entry: LegacyTrack, owner: User): Track {
  const {cover, ...track} = entry;
  return {...track, owner_id: owner.id, source: owner.username, sourceAvatar: owner.avatar,
    artwork: cover ? `/api/artwork/${track.id}` : undefined, visibility:'private'};
}

export async function findTrack(id:string,includePending=false,request?:Request,authorizedUser?:{id:string}):Promise<Track|null>{
  if (!env.DB || (!isLegacyTrack(id) && !uploadId.test(id))) return null;
  const user = authorizedUser ?? (request ? await session(request) : null);
  if (isLegacyTrack(id)) {
    const owner = user && await siteOwner(user.id);
    if (!owner || await env.DB.prepare('SELECT id FROM library_deletions WHERE id=?').bind(id).first()) return null;
    const entry = (await legacyLibrary())?.tracks.get(id);
    return entry ? privateTrack(entry, owner) : null;
  }
  const shared = includePending ? '' : " OR visibility='shared'";
  const ready = includePending ? '' : " AND status='ready'";
  const track = await env.DB.prepare(`SELECT id,title,artist,album,duration,size,mime,artwork,album_artist AS albumArtist,track_number AS trackNumber,disc_number AS discNumber,owner_id,visibility FROM uploaded_tracks WHERE id=? AND (owner_id=?${shared})${ready} AND NOT EXISTS(SELECT 1 FROM library_deletions WHERE library_deletions.id=uploaded_tracks.id)`).bind(id,user?.id||'').first<Track>();
  return track ? {...track,visibility:uploadVisibility(track.visibility ?? '')} : null;
}

export async function getLibrary(request?:Request,authorizedUser?:{id:string}):Promise<Track[]> {
  if (!env.DB) return [];
  const user = authorizedUser ?? (request ? await session(request) : null);
  const result = await env.DB.prepare("SELECT t.id,t.title,t.artist,t.album,t.duration,t.size,t.mime,t.artwork,t.album_artist AS albumArtist,t.track_number AS trackNumber,t.disc_number AS discNumber,t.owner_id,t.visibility,u.username AS source,u.avatar AS sourceAvatar FROM uploaded_tracks t LEFT JOIN orbit_users u ON u.id=t.owner_id WHERE t.status='ready' AND (t.visibility='shared' OR t.owner_id=?) AND NOT EXISTS(SELECT 1 FROM library_deletions d WHERE d.id=t.id) ORDER BY t.created_at DESC").bind(user?.id||'').all<Track>();
  const uploads = result.results.map(track=>({...track,visibility:uploadVisibility(track.visibility ?? '')}));
  const owner = user && await siteOwner(user.id);
  if (!owner) return uploads;
  const catalogue = await legacyLibrary();
  if (!catalogue) return uploads;
  const deleted = await env.DB.prepare('SELECT id FROM library_deletions').all<{id:string}>();
  const ids = new Set(deleted.results.map(row=>row.id));
  return [...Array.from(catalogue.tracks.values()).filter(track=>!ids.has(track.id)).map(track=>privateTrack(track,owner)),...uploads];
}
