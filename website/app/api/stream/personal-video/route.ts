import {env} from 'cloudflare:workers';
import {boundedJson,rateLimit,sameOrigin,session} from '../../../../lib/accounts';
import {lookupPersonalVideo} from '../../../../lib/stream-personal-video';
import {playbackLookup} from '../../../../lib/stream-playback-lookup';

export const dynamic = 'force-dynamic';

const reply = (data:unknown,status=200) => Response.json(data,{
 status,headers:{'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer'},
});

export async function POST(request:Request) {
 if (!sameOrigin(request)) return reply({error:'Invalid request origin.'},403);
 const user = await session(request);
 if (!user) return reply({error:'Sign in to Orbit first.'},401);
 const body = await boundedJson(request,4096).catch(() => null);
 const lookup = body && typeof body === 'object' && 'lookup' in body ? playbackLookup(body.lookup) : undefined;
 if (!lookup) return reply({error:'Choose a valid movie or episode.'},400);
 if (!env.DB) return reply({error:'Personal storage is unavailable.'},503);
 if (!await rateLimit(request,'stream-personal-video-'+user.id,45,60_000)) {
  return reply({error:'Wait a moment before checking personal storage again.'},429);
 }
 try {
  return reply(await lookupPersonalVideo(env.DB,user.id,lookup));
 } catch {
  return reply({error:'Could not check personal storage.'},503);
 }
}
