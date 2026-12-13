import {sameOrigin,session} from '../../../../../../lib/accounts';
import {peerIdentity} from '../../../../../../lib/peer-device';
import {
 putDesktopVideo,readDesktopVideo,replyDesktopVideo,replyDesktopVideoError,videoJobId,videoSequence,
} from '../../../../../../lib/desktop-video';

export const dynamic = 'force-dynamic';
type RouteContext = {params:Promise<{id:string;asset:string}>};

export async function PUT(request:Request,{params}:RouteContext) {
 if (!sameOrigin(request)) return replyDesktopVideo({error:'Invalid request origin.'},403);
 try {
  const {user,deviceId} = await peerIdentity(request);
  if (!user || !deviceId) return replyDesktopVideo({error:'Approve this computer in Orbit first.'},401);
  const {id,asset} = await params;
  const sequence = videoSequence(asset);
  if (!videoJobId(id) || sequence === null) return replyDesktopVideo({error:'Invalid desktop video segment.'},400);
  return replyDesktopVideo(await putDesktopVideo(user.id,deviceId,id,sequence,request));
 } catch (error) {
  return replyDesktopVideoError(error);
 }
}

export async function GET(request:Request,{params}:RouteContext) {
 try {
  const user = await session(request);
  if (!user || request.headers.has('Authorization')) return replyDesktopVideo({error:'Sign in to Orbit first.'},401);
  const {id,asset} = await params;
  if (!videoJobId(id)) return replyDesktopVideo({error:'Invalid video conversion.'},400);
  return await readDesktopVideo(user.id,id,asset,request);
 } catch (error) {
  return replyDesktopVideoError(error);
 }
}

export const HEAD=GET;
