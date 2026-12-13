import {env} from 'cloudflare:workers';
import {boundedJson, sameOrigin, session} from '../../../lib/accounts';
import {formatPersonalVideoReference,ownedPersonalVideo,parsePersonalVideoId} from '../../../lib/stream-personal-video';
import {formatTorBoxReference,torBoxReference} from '../../../lib/stream-torbox-ref';

export const dynamic = 'force-dynamic';

const headers = {'Cache-Control': 'private, no-store'};
const columns = 'id, title, url, position, duration, catalog_key AS catalogKey, dismissed, updated_at AS updatedAt';

function json(data: unknown, status = 200) {
 return Response.json(data, {headers, status});
}

function empty(status: number) {
 return new Response(null, {headers, status});
}

export async function GET(request: Request) {
 const user = await session(request);
 if (!user) return empty(401);
 const {results} = await env.DB!.prepare(
  `SELECT ${columns} FROM orbit_stream_items WHERE user_id=? ORDER BY updated_at DESC, id`
 ).bind(user.id).all();
 return json({items: results});
}

async function mutation(request: Request, action: 'add' | 'progress' | 'delete') {
 if (!sameOrigin(request)) return empty(403);
 const user = await session(request);
 if (!user) return empty(401);
 let body: Record<string, unknown>;
 try {
  const parsed = await boundedJson(request);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return empty(400);
  body = parsed as Record<string, unknown>;
 } catch {
  return empty(400);
 }

 const db = env.DB!;
 const {id} = body;
 const validId = typeof id === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id);
 if (action === 'add' && body.action === 'start') {
  if (!validId) return empty(400);
  const playbackSession = crypto.randomUUID();
  const result = await db.prepare(
   'UPDATE orbit_stream_items SET playback_session=?, playback_sequence=0 WHERE id=? AND user_id=?'
  ).bind(playbackSession,id,user.id).run();
  return result.meta.changes ? json({playbackSession}) : empty(404);
 }

 if (action === 'progress' && body.action === 'dismiss') {
  if (!validId) return empty(400);
  const selection = await db.prepare('SELECT catalog_key FROM orbit_stream_items WHERE id=? AND user_id=?')
   .bind(id,user.id).first<{catalog_key:string|null}>();
  if (!selection) return empty(404);
  const key = selection.catalog_key;
  if (key?.startsWith('tmdb:tv:')) {
   const prefix = key.split(':').slice(0,3).join(':') + ':%';
   await db.prepare("UPDATE orbit_stream_items SET dismissed=1, playback_session=NULL, playback_sequence=0 WHERE user_id=? AND catalog_key LIKE ?")
    .bind(user.id,prefix).run();
  } else if (key?.startsWith('tmdb:movie:') || key?.startsWith('manual:')) {
   await db.prepare(`WITH canonical(key) AS (
    SELECT COALESCE((SELECT canonical_key FROM orbit_stream_identity_aliases WHERE user_id=? AND alias_key=?),?)
   )
   UPDATE orbit_stream_items SET dismissed=1, playback_session=NULL, playback_sequence=0
   WHERE user_id=? AND (id=? OR catalog_key=(SELECT key FROM canonical) OR catalog_key IN (
    SELECT alias_key FROM orbit_stream_identity_aliases WHERE user_id=? AND canonical_key=(SELECT key FROM canonical)
   ))`).bind(user.id,key,key,user.id,id,user.id).run();
  } else {
   await db.prepare('UPDATE orbit_stream_items SET dismissed=1, playback_session=NULL, playback_sequence=0 WHERE id=? AND user_id=?')
    .bind(id,user.id).run();
  }
  return empty(204);
 }

 if (action === 'progress' && body.action === 'clear-history') {
  if (!validId) return empty(400);
  const result = await db.prepare(`UPDATE orbit_stream_items
   SET position=0, duration=0, dismissed=1, playback_session=NULL, playback_sequence=0
   WHERE id=? AND user_id=?`).bind(id,user.id).run();
  return empty(result.meta.changes ? 204 : 404);
 }

 if (action === 'add') {
  const title = typeof body.title === 'string' ? body.title.trim() : '';
  const torBox = torBoxReference(body.torbox);
  const personalId = parsePersonalVideoId(body.personalId);
  if (!title || title.length > 200 ||
      (body.torbox !== undefined && (!torBox || body.url !== undefined || body.personalId !== undefined)) ||
      (body.personalId !== undefined && (!personalId || body.url !== undefined))) {
   return json({error:'Enter a title and choose a valid playback source.'},400);
  }
  let source:string;
  if (torBox) {
   source = formatTorBoxReference(torBox);
  } else if (personalId) {
   if (!await ownedPersonalVideo(db,user.id,personalId)) return json({error:'Personal video not found.'},404);
   source = formatPersonalVideoReference(personalId);
  } else {
   if (typeof body.url !== 'string' || body.url.length > 4096) {
    return json({error:'Enter a title and a valid HTTPS media link.'},400);
   }
   const url = URL.parse(body.url);
   if (!url || url.protocol !== 'https:' || url.username || url.password) {
    return json({error:'Use an HTTPS media link without embedded login details.'},400);
   }
   source = url.href;
  }
  const {catalogKey} = body;
  if (catalogKey != null && (typeof catalogKey !== 'string' || (
    !/^tmdb:(?:movie:[1-9][0-9]{0,9}|tv:[1-9][0-9]{0,9}:(?:0|[1-9][0-9]{0,2}):[1-9][0-9]{0,4})$/.test(catalogKey) &&
    !/^manual:[a-z][a-z0-9-]{0,39}:movie:[A-Za-z0-9._:-]{1,120}$/.test(catalogKey)))) {
   return json({error:'Invalid catalog reference.'}, 400);
  }
  const item = await db.prepare(
   `INSERT INTO orbit_stream_items (id,user_id,title,url,updated_at,catalog_key)
    SELECT ?,?,?,?,?,?
    WHERE (SELECT count(*) FROM orbit_stream_items WHERE user_id=?) < 500
    AND (?=0 OR NOT EXISTS (SELECT 1 FROM orbit_stream_items WHERE user_id=? AND url=? AND catalog_key IS NULL))
    ON CONFLICT(user_id,catalog_key) DO NOTHING
    RETURNING ${columns}`
  ).bind(crypto.randomUUID(),user.id,title,source,Date.now(),catalogKey ?? null,user.id,(torBox || personalId) && !catalogKey ? 1 : 0,user.id,source).first();
  if (item) return json({item}, 201);
  if (catalogKey) {
   if (personalId) {
    const linked = await db.prepare(`UPDATE orbit_stream_items
     SET url=?,playback_session=NULL,playback_sequence=0
     WHERE user_id=? AND catalog_key=? AND url<>? RETURNING ${columns}`)
     .bind(source,user.id,catalogKey,source).first();
    if (linked) return json({item:linked});
   }
   const existing = await db.prepare(`SELECT ${columns} FROM orbit_stream_items WHERE user_id=? AND catalog_key=?`)
    .bind(user.id, catalogKey).first();
   if (existing) return json({item:existing});
  } else if (torBox || personalId) {
   const existing = await db.prepare(`SELECT ${columns} FROM orbit_stream_items WHERE user_id=? AND url=? AND catalog_key IS NULL`)
    .bind(user.id,source).first();
   if (existing) return json({item:existing});
  }
  return json({error: 'Your Stream library is full.'}, 409);
 }

 const {position, duration, playbackSession, sequence} = body;
 if (!validId) return empty(400);
 if (action === 'delete') {
  const result = await db.prepare('DELETE FROM orbit_stream_items WHERE id=? AND user_id=?').bind(id,user.id).run();
  return empty(result.meta.changes ? 204 : 404);
 }
 if (typeof position !== 'number' || !Number.isFinite(position) || position < 0 ||
     typeof duration !== 'number' || !Number.isFinite(duration) || duration < 0) return empty(400);
 // A page opened before this release can save a legacy item until a
 // newer playback session starts or the user dismisses it.
 if (playbackSession === undefined && sequence === undefined) {
  const result = await db.prepare(
   `UPDATE orbit_stream_items SET position=?, duration=?, updated_at=?
    WHERE id=? AND user_id=? AND playback_session IS NULL AND dismissed=0`
  ).bind(duration ? Math.min(position, duration) : position, duration, Date.now(), id, user.id).run();
  return empty(result.meta.changes ? 204 : 409);
 }
 if (typeof playbackSession !== 'string' || typeof sequence !== 'number' ||
     !Number.isSafeInteger(sequence) || sequence < 1) return empty(400);
 const result = await db.prepare(
  `UPDATE orbit_stream_items SET position=?, duration=?, updated_at=?, playback_sequence=?, dismissed=0
   WHERE id=? AND user_id=? AND playback_session=? AND playback_sequence<?`
 ).bind(duration ? Math.min(position, duration) : position, duration, Date.now(), sequence, id, user.id, playbackSession, sequence).run();
 return empty(result.meta.changes ? 204 : 409);
}

export const POST = (request: Request) => mutation(request, 'add');
export const PATCH = (request: Request) => mutation(request, 'progress');
export const DELETE = (request: Request) => mutation(request, 'delete');
