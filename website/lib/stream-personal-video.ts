import {torBoxPlaybackMatch,type StreamPlaybackLookup} from './stream-playback-lookup';

const referencePrefix = 'personal:';
const uploadId = /^u-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;

export type StoredPersonalVideo = {id:string;title:string};

export function parsePersonalVideoId(value:unknown) {
 return typeof value === 'string' && value.length === 38 && uploadId.test(value) ? value : null;
}

export function formatPersonalVideoReference(id:string) {
 return referencePrefix + id;
}

export function parsePersonalVideoReference(value:unknown) {
 return typeof value === 'string' && value.startsWith(referencePrefix)
  ? parsePersonalVideoId(value.slice(referencePrefix.length)) : null;
}

export function ownedPersonalVideo(db:D1Database,owner:string,id:string) {
 return db.prepare(`SELECT id,title FROM uploaded_tracks
  WHERE id=? AND owner_id=? AND status='ready' AND mime LIKE 'video/%'`)
  .bind(id,owner).first<StoredPersonalVideo>();
}

export async function lookupPersonalVideo(db:D1Database,owner:string,lookup:StreamPlaybackLookup):
 Promise<{video:StoredPersonalVideo|null;reason?:'ambiguous'}> {
 // The upload endpoint limits a profile to 5,000 files. Inspect all eligible videos so
 // a second matching upload cannot be hidden by a smaller result limit.
 const {results} = await db.prepare(`SELECT id,title FROM uploaded_tracks
  WHERE owner_id=? AND status='ready' AND mime LIKE 'video/%' LIMIT 5000`).bind(owner).all<StoredPersonalVideo>();
 let video:StoredPersonalVideo|null = null;
 const confidenceNeeded = lookup.year !== undefined || lookup.episode !== undefined ? 3 : 1;
 for (const candidate of results) {
  if (!parsePersonalVideoId(candidate.id) || typeof candidate.title !== 'string' ||
      candidate.title.length > 300 || /[\p{Cc}]|:\/\/|magnet:\?/iu.test(candidate.title)) continue;
  const title = candidate.title.replace(/[\\/]/g,' ');
  if (torBoxPlaybackMatch(title,'',lookup) < confidenceNeeded) continue;
  if (video) return {video:null,reason:'ambiguous'};
  video = {id:candidate.id,title:candidate.title};
 }
 return {video};
}
