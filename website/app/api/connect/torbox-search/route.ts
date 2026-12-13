import {boundedJson,rateLimit,sameOrigin,session} from '../../../../lib/accounts';
import {peerIdentity} from '../../../../lib/peer-device';
import {replyDesktopVideo as reply,videoJobId} from '../../../../lib/desktop-video';
import {
 cancelDesktopTorBoxSearch,claimDesktopTorBoxSearch,DesktopTorBoxSearchError,desktopTorBoxSearchActive,desktopTorBoxSearchStatus,
 finishDesktopTorBoxSearch,searchQuery,startDesktopTorBoxSearch,validSearchCursor,
} from '../../../../lib/desktop-torbox-search';

export const dynamic = 'force-dynamic';

function failure(error:unknown) {
 return error instanceof DesktopTorBoxSearchError
  ? reply({error:error.message,...(error.code ? {code:error.code} : {})},error.status)
  : reply({error:'Paired computer search could not complete this request.'},502);
}

export async function GET(request:Request) {
 try {
  const user = await session(request);
  if (!user || request.headers.has('Authorization')) return reply({error:'Sign in to Orbit first.'},401);
  const id = new URL(request.url).searchParams.get('id');
  if (!videoJobId(id)) return reply({error:'Invalid paired computer search.'},400);
  return reply(await desktopTorBoxSearchStatus(user.id,id));
 } catch (error) {
  return failure(error);
 }
}

export async function POST(request:Request) {
 if (!sameOrigin(request)) return reply({error:'Invalid request origin.'},403);
 const parsed = await boundedJson(request,48 * 1024).catch(() => null);
 if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return reply({error:'Invalid paired computer search.'},400);
 const body = parsed as Record<string,unknown>;
 const {action,id} = body;
 try {
  if (action === 'start' || action === 'cancel') {
   const user = await session(request);
   if (!user || request.headers.has('Authorization')) return reply({error:'Sign in to Orbit first.'},401);
   if (action === 'cancel') {
    if (!videoJobId(id)) return reply({error:'Invalid paired computer search.'},400);
    return reply(await cancelDesktopTorBoxSearch(user.id,id));
   }
   const query = searchQuery(body.query);
   const cursor = body.cursor;
   const deviceId = typeof cursor === 'string' ? cursor.slice(0,36) : null;
   const offset = typeof cursor === 'string' && cursor[36] === ':' ? cursor.slice(37) : null;
   const continuation = videoJobId(deviceId) && validSearchCursor(offset) ? {deviceId,cursor:offset} : undefined;
   if (!query || (cursor !== undefined && !continuation)) return reply({error:'Enter a valid file or folder name.'},400);
   if (!await rateLimit(request,'desktop-torbox-search-'+user.id,45,60_000)) {
    return reply({error:'Wait a moment before searching from your computer again.'},429);
   }
   return reply(await startDesktopTorBoxSearch(user.id,query,continuation),201);
  }
  const {user,deviceId} = await peerIdentity(request);
  if (!user || !deviceId) return reply({error:'Approve this computer in Orbit first.'},401);
  if (action === 'claim') return reply(await claimDesktopTorBoxSearch(user.id,deviceId,body.localTorBox === true));
  if (!videoJobId(id)) return reply({error:'Invalid paired computer search.'},400);
  if (action === 'active') return reply(await desktopTorBoxSearchActive(user.id,deviceId,id));
  if (action !== 'complete' && action !== 'fail') return reply({error:'Invalid paired computer search.'},400);
  return reply(await finishDesktopTorBoxSearch(user.id,deviceId,id,body));
 } catch (error) {
  return failure(error);
 }
}
