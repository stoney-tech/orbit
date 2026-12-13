import {env} from 'cloudflare:workers';
import {boundedJson, sameOrigin, session} from '../../../../lib/accounts';
import {sealTorBoxToken} from '../../../../lib/stream-torbox';
import {importOwnerStreamKeys,isStreamOwner} from '../../../../lib/stream-owner-keys';

const providers = ['orionoid', 'torbox', 'imdb', 'tmdb'];
const reply = (body: unknown, status = 200) =>
 Response.json(body, {status, headers: {'Cache-Control': 'private, no-store'}});

export async function GET(request: Request) {
 const user = await session(request);
 if (!user) return reply({error: 'Sign in to Orbit first.'}, 401);
 await importOwnerStreamKeys(user.id);
 const {results} = await env.DB!.prepare(
  "SELECT provider FROM orbit_stream_providers WHERE user_id=? AND sealed_key<>''"
 ).bind(user.id).all<{provider: string}>();
 const configured = results.map(row => row.provider);
 return reply({configured,autoSaveSources:configured.includes('torbox') && await isStreamOwner(user.id)});
}

async function update(request: Request) {
 if (!sameOrigin(request)) return reply({error: 'Invalid request origin.'}, 403);
 const user = await session(request);
 if (!user) return reply({error: 'Sign in to Orbit first.'}, 401);
 const body = await boundedJson(request).catch(() => null);
 if (!body || typeof body !== 'object' || !('provider' in body) ||
     typeof body.provider !== 'string' || !providers.includes(body.provider)) {
  return reply({error: 'Choose a supported provider.'}, 400);
 }
 const provider = body.provider;
 const id = user.id + ':' + provider;
 if (request.method === 'DELETE') {
  await env.DB!.prepare("INSERT INTO orbit_stream_providers (id,user_id,provider,sealed_key) VALUES (?,?,?,'') ON CONFLICT(id) DO UPDATE SET sealed_key=''").bind(id, user.id, provider).run();
  return reply({saved: false});
 }
 const entered = 'key' in body && typeof body.key === 'string' ? body.key.trim() : '';
 const key = provider === 'tmdb' ? entered.replace(/^Bearer\s+/i,'') : entered;
 if (provider === 'tmdb' && !/^[a-f0-9]{32}$/i.test(key) && !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(key)) {
  return reply({error:'Enter the TMDB v3 API key or API Read Access Token from your TMDB account.'},400);
 }
 if (!/^[A-Za-z0-9_.-]{16,256}$/.test(key)) return reply({error: 'Enter a valid provider key.'}, 400);
 const secret = env.STREAM_CREDENTIAL_SECRET;
 if (!secret || !/^[a-f0-9]{64}$/i.test(secret)) return reply({error: 'Provider key storage is not configured.'}, 503);
 const sealed = await sealTorBoxToken(key, id, secret);
 await env.DB!.prepare(
  'INSERT INTO orbit_stream_providers (id,user_id,provider,sealed_key) VALUES (?,?,?,?) ON CONFLICT(id) DO UPDATE SET sealed_key=excluded.sealed_key'
 ).bind(id, user.id, provider, sealed).run();
 return reply({saved: true});
}

export const POST = update;
export const DELETE = update;
