import {boundedJson,sameOrigin,session} from '../../../../lib/accounts';
import {countOrionMatches,findOrionOffers,OrionError,orionManualTarget} from '../../../../lib/stream-orion';

export const dynamic = 'force-dynamic';

const reply = (body:unknown,status=200) => Response.json(body,{
 status,headers:{'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer'},
});

export async function POST(request:Request) {
 if (!sameOrigin(request)) return reply({error:'Invalid request origin.'},403);
 const user = await session(request);
 if (!user) return reply({error:'Sign in to Orbit first.'},401);
 const body = await boundedJson(request,4096).catch(() => null);
 try {
  if (body && typeof body === 'object' && 'action' in body && body.action === 'find') {
   const {catalogKey,lookup} = body as Record<string,unknown>;
   return reply(await findOrionOffers(user.id,catalogKey,lookup,request.signal));
  }
  const target = orionManualTarget(body);
  if (!target) return reply({error:'Enter an IMDb title ID and, for a show, a season and episode number.'},400);
  return reply({matches:await countOrionMatches(user.id,target,request.signal)});
 } catch (error) {
  if (error instanceof OrionError) return reply({error:error.message},error.status);
  return reply({error:'Orion could not complete the search right now. Try again later.'},502);
 }
}
