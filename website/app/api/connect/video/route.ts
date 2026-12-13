import {boundedJson,rateLimit,sameOrigin,session} from '../../../../lib/accounts';
import {peerIdentity} from '../../../../lib/peer-device';
import {playbackLookup} from '../../../../lib/stream-playback-lookup';
import {isPlaybackCatalogueKey} from '../../../../lib/stream-orion';
import {torBoxReference} from '../../../../lib/stream-torbox-ref';
import {
 cancelDesktopVideo,claimDesktopVideo,completeDesktopVideo,desktopVideoAvailable,desktopVideoStatus,prepareDesktopVideo,
 replyDesktopVideo,replyDesktopVideoError,startDesktopVideo,startDesktopVideoLocally,videoJobId,
} from '../../../../lib/desktop-video';

export const dynamic = 'force-dynamic';

export async function GET(request:Request) {
 try {
  const user = await session(request);
  if (!user || request.headers.has('Authorization')) return replyDesktopVideo({error:'Sign in to Orbit first.'},401);
  const id = new URL(request.url).searchParams.get('id');
  if (id === null) return replyDesktopVideo(await desktopVideoAvailable(user.id));
  if (!videoJobId(id)) return replyDesktopVideo({error:'Invalid video conversion.'},400);
  return replyDesktopVideo(await desktopVideoStatus(user.id,id));
 } catch (error) {
  return replyDesktopVideoError(error);
 }
}

export async function POST(request:Request) {
 if (!sameOrigin(request)) return replyDesktopVideo({error:'Invalid request origin.'},403);
 const body = await boundedJson(request,4 * 1024).catch(() => null);
 if (!body || typeof body !== 'object') return replyDesktopVideo({error:'Invalid desktop video request.'},400);
 const {action,id,reference,lookup,catalogKey,duration,reason,localTorBox,skipSegments,candidates} = body as Record<string,unknown>;
 try {
  if (action === 'start' || action === 'start-local' || action === 'cancel') {
   const user = await session(request);
   if (!user || request.headers.has('Authorization')) return replyDesktopVideo({error:'Sign in to Orbit first.'},401);
   if (action === 'cancel') {
    if (!videoJobId(id)) return replyDesktopVideo({error:'Invalid video conversion.'},400);
    return replyDesktopVideo(await cancelDesktopVideo(user.id,id));
   }
   const file = torBoxReference(reference);
   const title = action === 'start-local' && reference === undefined ? playbackLookup(lookup) : undefined;
   if ((!file && !title) || (lookup !== undefined && reference !== undefined)) {
    return replyDesktopVideo({error:'Choose a title or a file from your TorBox library.'},400);
   }
   if (catalogKey !== undefined && (!title || !isPlaybackCatalogueKey(catalogKey,title))) {
    return replyDesktopVideo({error:'Choose a valid catalogue movie or exact episode.'},400);
   }
   if (!await rateLimit(request,'desktop-video-start-'+user.id,8,60_000)) {
    return replyDesktopVideo({error:'Wait a moment before starting another desktop video.'},429);
   }
   if (action === 'start-local') {
    const selection = title ? {lookup:title,catalogKey:typeof catalogKey === 'string' ? catalogKey : undefined} : {reference:file!};
    return replyDesktopVideo(await startDesktopVideoLocally(user.id,selection,request.signal),201);
   }
   return replyDesktopVideo(await startDesktopVideo(user.id,file!,request.signal),201);
  }
  const {user,deviceId} = await peerIdentity(request);
  if (!user || !deviceId) return replyDesktopVideo({error:'Approve this computer in Orbit first.'},401);
  if (action === 'claim') return replyDesktopVideo(await claimDesktopVideo(user.id,deviceId,request.signal,localTorBox === true));
  if (!videoJobId(id)) return replyDesktopVideo({error:'Invalid video conversion.'},400);
  if (action === 'prepare') return replyDesktopVideo(await prepareDesktopVideo(user.id,deviceId,id,duration,reference,skipSegments));
  if (action === 'finish') return replyDesktopVideo(await completeDesktopVideo(user.id,deviceId,id));
  if (action === 'fail') return replyDesktopVideo(await completeDesktopVideo(user.id,deviceId,id,reason ?? 'conversion',candidates));
  return replyDesktopVideo({error:'Invalid desktop video request.'},400);
 } catch (error) {
  return replyDesktopVideoError(error);
 }
}
