import {env} from 'cloudflare:workers';
import {boundedJson,session} from '../../../../lib/accounts';
import {importOwnerStreamKeys} from '../../../../lib/stream-owner-keys';
import {normalizeStreamPerson,streamPersonId} from '../../../../lib/stream-person';
import {openTorBoxToken} from '../../../../lib/stream-torbox';
import {tmdbIssue,tmdbRequest,TmdbResponseError} from '../../../../lib/stream-tmdb';

export const dynamic = 'force-dynamic';
const headers = {'Cache-Control':'private, no-store'};
const reply = (data:unknown,status=200) => Response.json(data,{headers,status});

export async function GET(request:Request) {
 const user = await session(request);
 if (!user) return reply({error:'Sign in to view cast information.'},401);
 const id = streamPersonId(new URL(request.url).searchParams.get('id'));
 if (!id) return reply({error:'Invalid person ID.'},400);
 try {
  await importOwnerStreamKeys(user.id);
  const stored = await env.DB!.prepare("SELECT sealed_key FROM orbit_stream_providers WHERE user_id=? AND provider='tmdb'")
   .bind(user.id).first<{sealed_key:string}>();
  if (!stored?.sealed_key || !env.STREAM_CREDENTIAL_SECRET) return reply({error:'Connect TMDB in Settings to view cast information.'},409);
  const key = await openTorBoxToken(stored.sealed_key,user.id+':tmdb',env.STREAM_CREDENTIAL_SECRET);
  const {url,options} = tmdbRequest(key,'person/' + id,request.signal);
  url.searchParams.set('append_to_response','combined_credits');
  const response = await fetch(url,options);
  if (response.status === 404) return reply({error:'This person is no longer available.'},404);
  if (!response.ok) throw new TmdbResponseError(response.status);
  const person = normalizeStreamPerson(await boundedJson(response,1024 * 1024),id);
  if (!person) return reply({error:'This person is no longer available.'},404);
  return reply({person});
 } catch (error) {
  const issue = tmdbIssue(error);
  return reply({error:issue.error},issue.status);
 }
}
