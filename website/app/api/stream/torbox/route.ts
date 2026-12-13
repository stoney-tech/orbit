import {env} from 'cloudflare:workers';
import {boundedJson,sameOrigin,session} from '../../../../lib/accounts';
import {importOwnerStreamKeys,isStreamOwner} from '../../../../lib/stream-owner-keys';
import {checkTorBoxSave,findOwnedTorrentSources,findTorBoxLibraryVideos,findTorBoxPlayback,findTorBoxVideos,getTorBoxVideoPlayback,getTorBoxVideoUrl,listTorBoxVideos,openTorBoxToken,TorBoxComputerPlayback,TorBoxError,submitTorBoxSave,torBoxMaximumOffset} from '../../../../lib/stream-torbox';
import {torBoxId,torBoxKind,torBoxReference} from '../../../../lib/stream-torbox-ref';
import {playbackLookup,type StreamPlaybackLookup} from '../../../../lib/stream-playback-lookup';
import {openOrionOffer} from '../../../../lib/stream-orion';

export const dynamic = 'force-dynamic';

const reply = (body:unknown,status=200) => Response.json(body,{
 status,headers:{'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer'},
});

async function withTorBox(request:Request,operation:(key:string,userId:string,secret:string)=>Promise<unknown>) {
 const user = await session(request);
 if (!user) return reply({error:'Sign in to Orbit first.'},401);
 try {
  await importOwnerStreamKeys(user.id);
  const stored = await env.DB!.prepare(
   "SELECT sealed_key FROM orbit_stream_providers WHERE user_id=? AND provider='torbox'"
  ).bind(user.id).first<{sealed_key:string}>();
  if (!stored?.sealed_key) return reply({error:'Add your TorBox key in Settings first.'},409);
  const secret = env.STREAM_CREDENTIAL_SECRET;
  if (!secret || !/^[a-f0-9]{64}$/i.test(secret)) {
   return reply({error:'TorBox key storage is unavailable.'},503);
  }
  const key = await openTorBoxToken(stored.sealed_key,user.id+':torbox',secret);
  return reply(await operation(key,user.id,secret));
 } catch (error) {
  if (error instanceof TorBoxComputerPlayback) return reply({error:error.message,computerPlayback:true,video:error.video},error.status);
  if (error instanceof TorBoxError) return reply({error:error.message},error.status);
  return reply({error:'TorBox could not complete the request. Check your key and try again.'},502);
 }
}

export async function GET(request:Request) {
 const query = new URL(request.url).searchParams;
 const raw = query.get('offset') ?? '0';
 const term = query.get('q')?.trim();
 const kind = query.get('kind') ?? (term === undefined ? 'torrent' : 'all');
 const cursor = query.get('cursor') ?? undefined;
 const offset = Number(raw);
 if (!/^(0|[1-9][0-9]{0,4})$/.test(raw) || offset > torBoxMaximumOffset) {
  return reply({error:'Invalid TorBox page.'},400);
 }
 if (kind === 'all') {
  if (!term || term.length < 2 || term.length > 160 || /[\u0000-\u001f\u007f]/.test(term) || offset !== 0) {
   return reply({error:'Enter a valid file or folder name.'},400);
  }
  return withTorBox(request,key => findTorBoxLibraryVideos(key,term,request.signal,cursor));
 }
 if (!torBoxKind(kind) || cursor !== undefined) return reply({error:'Invalid TorBox library.'},400);
 if (term !== undefined) {
  if (term.length < 2 || term.length > 160 || /[\u0000-\u001f\u007f]/.test(term)) return reply({error:'Enter a valid file or folder name.'},400);
  return withTorBox(request,key => findTorBoxVideos(key,term,kind,request.signal,offset));
 }
 return withTorBox(request,key => listTorBoxVideos(key,offset,kind));
}

async function savedPlayback(key:string,kind:'torrent'|'webdl',id:number,lookup:StreamPlaybackLookup,signal:AbortSignal) {
 const result = await checkTorBoxSave(key,kind,id,signal,lookup);
 if (result.status !== 'ready') return {saveStatus:result.status};
 if (result.videos.length !== 1) return {saveStatus:'choose-file'};
 const [video] = result.videos;
 return {saveStatus:'ready',video,...await getTorBoxVideoPlayback(key,video.torrentId,video.fileId,signal,false,video.kind)};
}

export async function POST(request:Request) {
 if (!sameOrigin(request)) return reply({error:'Invalid request origin.'},403);
 const body = await boundedJson(request,4096).catch(() => null);
 if (body && typeof body === 'object' && 'action' in body && body.action === 'find') {
  const lookup = playbackLookup('lookup' in body ? body.lookup : undefined);
  if (!lookup) return reply({error:'Invalid playback title or episode.'},400);
  return withTorBox(request,key => findTorBoxPlayback(key,lookup,request.signal));
 }
 if (body && typeof body === 'object' && 'action' in body && body.action === 'save-orion') {
  const offer = 'offer' in body && typeof body.offer === 'string' ? body.offer : '';
  const automatic = 'automatic' in body && body.automatic === true;
  if (!offer || (!automatic && (!('authorized' in body) || body.authorized !== true))) {
   return reply({error:'Choose a source to save to TorBox.'},400);
  }
  return withTorBox(request,async (key,userId,secret) => {
   if (automatic && !await isStreamOwner(userId)) throw new TorBoxError('Select Save to TorBox to continue.',403);
   const candidate = await openOrionOffer(offer,userId,secret);
   if (!candidate) throw new TorBoxError('This source offer expired. Search again to refresh it.',400);
   if (automatic && !candidate.autoSaveEligible) throw new TorBoxError('Choose a source and select Save to TorBox.',409);
   const saved = await submitTorBoxSave(key,candidate.source,request.signal);
   return {saveStatus:saved.status,...(saved.status === 'submitted' ? {job:{id:saved.id,kind:saved.kind}} : {})};
  });
 }
 if (body && typeof body === 'object' && 'action' in body && body.action === 'check-orion-save') {
  if ('offer' in body && typeof body.offer === 'string' && !('job' in body)) {
   const offer = body.offer;
   return withTorBox(request,async (key,userId,secret) => {
    const candidate = await openOrionOffer(offer,userId,secret);
    if (!candidate) throw new TorBoxError('This source offer expired. Search again to refresh it.',400);
    const saved = await findOwnedTorrentSources(key,[candidate.source],request.signal);
    const id = saved.get(candidate.source.link);
    return id === undefined ? {saveStatus:'pending'} : savedPlayback(key,'torrent',id,candidate.lookup,request.signal);
   });
  }
  const lookup = playbackLookup('lookup' in body ? body.lookup : undefined);
  const job = 'job' in body ? body.job : undefined;
  if (!job || typeof job !== 'object' || !('id' in job) || !torBoxId(job.id) || !('kind' in job) ||
      (job.kind !== 'torrent' && job.kind !== 'webdl') || !lookup) return reply({error:'Invalid TorBox download.'},400);
  const {id,kind} = job;
  return withTorBox(request,key => savedPlayback(key,kind,id,lookup,request.signal));
 }
 const reference = torBoxReference(body);
 if (!reference) return reply({error:'Invalid TorBox video.'},400);
 if (body && typeof body === 'object' && 'action' in body && body.action === 'play') {
  const transcode = 'transcode' in body && body.transcode === true;
  return withTorBox(request,key => getTorBoxVideoPlayback(key,reference.torrentId,reference.fileId,request.signal,transcode,reference.kind));
 }
 return withTorBox(request,async key => ({
  url:await getTorBoxVideoUrl(key,reference.torrentId,reference.fileId,request.signal,reference.kind),
 }));
}
