import {env} from 'cloudflare:workers';
import {boundedJson,sameOrigin,session} from '../../../../lib/accounts';
import {parseWatchlistTitle,watchlistKey} from '../../../../lib/stream-watchlist';

const headers = {'Cache-Control':'private, no-store'};
const empty = (status:number) => new Response(null,{headers,status});

export async function GET(request:Request) {
 const user = await session(request);
 if (!user) return empty(401);
 const {results} = await env.DB!.prepare(
  'SELECT metadata FROM orbit_stream_watchlist WHERE user_id=? ORDER BY created_at DESC,item_key LIMIT 500'
 ).bind(user.id).all<{metadata:string}>();
 const items = results.flatMap(row => {
  try {
   const item = parseWatchlistTitle(JSON.parse(row.metadata));
   return item ? [item] : [];
  } catch {return [];}
 });
 return Response.json({items},{headers});
}

async function change(request:Request,remove:boolean) {
 if (!sameOrigin(request)) return empty(403);
 const user = await session(request);
 if (!user) return empty(401);
 const body = await boundedJson(request).catch(() => undefined);
 if (remove) {
  const key = body && typeof body === 'object' && 'key' in body ? body.key : undefined;
  if (!watchlistKey(key)) return empty(400);
  await env.DB!.prepare('DELETE FROM orbit_stream_watchlist WHERE user_id=? AND item_key=?').bind(user.id,key).run();
  return empty(204);
 }
 const item = parseWatchlistTitle(body);
 if (!item) return empty(400);
 const result = await env.DB!.prepare(
  `INSERT INTO orbit_stream_watchlist (user_id,item_key,metadata,created_at)
   SELECT ?,?,?,? WHERE (SELECT count(*) FROM orbit_stream_watchlist WHERE user_id=?) < 500
   ON CONFLICT(user_id,item_key) DO NOTHING`
 ).bind(user.id,item.key,JSON.stringify(item),Date.now(),user.id).run();
 if (result.meta.changes) return empty(204);
 const existing = await env.DB!.prepare('SELECT 1 FROM orbit_stream_watchlist WHERE user_id=? AND item_key=?')
  .bind(user.id,item.key).first();
 return empty(existing ? 204 : 409);
}

export const PUT = (request:Request) => change(request,false);
export const DELETE = (request:Request) => change(request,true);
