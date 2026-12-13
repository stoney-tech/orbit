import {env} from 'cloudflare:workers';
import {boundedJson,sameOrigin,session} from '../../../../lib/accounts';
import {parseIdentityAlias,type IdentityAlias} from '../../../../lib/stream-identity-aliases';
import {buildStreamMediaIdentityIndex,normalizeStreamImdbId,resolveStreamMediaIdentity} from '../../../../lib/stream-media-identity';
import {watchlistFromTitle,watchlistKey} from '../../../../lib/stream-watchlist';
import type {StreamTitle} from '../../../../lib/stream-catalog';
import {GET as findTitle} from '../catalog/route';

export const dynamic = 'force-dynamic';

const headers = {'Cache-Control':'private, no-store'};
const reply = (data:unknown,status=200) => Response.json(data,{headers,status});

function parseStoredAlias(row:{aliasKey:string;imdbId:string;metadata:string}):IdentityAlias|undefined {
 try {return parseIdentityAlias({...row,title:JSON.parse(row.metadata)});}
 catch {return undefined;}
}

export async function GET(request:Request) {
 const user = await session(request);
 if (!user) return reply({error:'Sign in to Orbit first.'},401);
 const {results} = await env.DB!.prepare(`SELECT alias_key AS aliasKey,imdb_id AS imdbId,metadata
   FROM orbit_stream_identity_aliases WHERE user_id=? ORDER BY alias_key LIMIT 1000`)
  .bind(user.id).all<{aliasKey:string;imdbId:string;metadata:string}>();
 return reply({aliases:results.flatMap(row => {const alias = parseStoredAlias(row);return alias ? [alias] : [];})});
}

export async function POST(request:Request) {
 if (!sameOrigin(request)) return reply({error:'Invalid request origin.'},403);
 const user = await session(request);
 if (!user) return reply({error:'Sign in to Orbit first.'},401);
 const input = await boundedJson(request,1024).catch(() => undefined);
 if (!input || typeof input !== 'object') return reply({error:'Choose a valid provider title.'},400);
 const {aliasKey, imdbId:claim} = input as Record<string,unknown>;
 const imdbId = normalizeStreamImdbId(claim);
 if (!watchlistKey(aliasKey) || !aliasKey.startsWith('manual:') || !imdbId || imdbId.length > 14) {
  return reply({error:'Choose a valid provider title and IMDb ID.'},400);
 }
 const type = aliasKey.split(':')[2] as StreamTitle['type'];
 const existing = () => env.DB!.prepare(`SELECT alias_key AS aliasKey,imdb_id AS imdbId,metadata
   FROM orbit_stream_identity_aliases WHERE user_id=? AND alias_key=?`)
  .bind(user.id,aliasKey).first<{aliasKey:string;imdbId:string;metadata:string}>();
 const previous = await existing();
 if (previous) {
  const alias = parseStoredAlias(previous);
  return alias?.imdbId === imdbId ? reply({alias}) : reply({error:'This provider title already has a different verified identity.'},409);
 }

 const url = new URL('/api/stream/catalog',request.url);
 url.searchParams.set('imdb',imdbId);
 let items:Array<StreamTitle & {imdbId:string}>;
 try {
  const response = await findTitle(new Request(url,{headers:request.headers,signal:request.signal}));
  if (!response.ok) {
   return reply({error:response.status === 409 ? 'Add a TMDB key to verify IMDb identities.' : 'Could not verify this identity. Try again.'},response.status);
  }
  const result = await boundedJson(response,512 * 1024) as {items?:Array<StreamTitle & {imdbId:string}>};
  if (!Array.isArray(result.items)) throw Error();
  items = result.items;
 } catch {
  return reply({error:'Could not verify this identity. Try again.'},502);
 }
 const evidence = items.map(item => ({...item,key:watchlistFromTitle(item).key}));
 const result = resolveStreamMediaIdentity({key:aliasKey,type,imdbId},buildStreamMediaIdentityIndex(evidence));
 const matched = result.status === 'matched' ? evidence.find(item => item.key === result.key) : undefined;
 if (!matched) {
  return reply({error:result.status === 'ambiguous' ? 'Multiple or conflicting records were returned for this IMDb ID.' : 'No matching catalogue identity was found.'},422);
 }
 const title = watchlistFromTitle(matched);
 await env.DB!.prepare(`INSERT INTO orbit_stream_identity_aliases(user_id,alias_key,canonical_key,imdb_id,metadata)
  SELECT ?,?,?,?,? WHERE (SELECT count(*) FROM orbit_stream_identity_aliases WHERE user_id=?) < 1000
  ON CONFLICT(user_id,alias_key) DO NOTHING`).bind(user.id,aliasKey,title.key,imdbId,JSON.stringify(title),user.id).run();
 const stored = await existing();
 const alias = stored ? parseStoredAlias(stored) : undefined;
 if (!alias) return reply({error:'No more verified provider links can be added to this account.'},409);
 if (alias.imdbId !== imdbId || alias.title.key !== title.key) return reply({error:'This provider title already has a different verified identity.'},409);
 return reply({alias},201);
}
