import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {registerHooks} from 'node:module';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';

const source = code => ({url:'data:text/javascript,'+encodeURIComponent(code),shortCircuit:true});
const origin = 'https://orbit.test';
const device = 'ed7a5baf-076e-4352-be3d-0c444e671594';
const otherDevice = 'dee4c765-67a4-4f80-9917-ba797ae4c146';
const unassignedDevice = 'adb7a0fc-3e7c-4c12-b91f-becb1217331e';
const media = 'https://nexus-087.enam.tb-cdn.io/dld/orbit-fixture.mkv?signature=expires';
const reference = {kind:'usenet',torrentId:31,fileId:5};
const start = {action:'start',reference};

test('the paired computer relays eligible TorBox video as an owner-only HLS session',async context => {
 const sql = new DatabaseSync(':memory:');
 context.after(() => sql.close());
 sql.exec(`
  CREATE TABLE orbit_users (id TEXT PRIMARY KEY);
  INSERT INTO orbit_users VALUES ('alice'),('bob');
  CREATE TABLE orbit_user_access (user_id TEXT PRIMARY KEY,blocked INTEGER);
  CREATE TABLE orbit_owner_claim (id TEXT PRIMARY KEY,user_id TEXT);
  CREATE TABLE orbit_stream_providers (provider TEXT,user_id TEXT,sealed_key TEXT);
 `);
 for (const migration of ['0020_desktop_video_jobs','0021_desktop_video_local_lookup','0022_paired_torbox_search','0023_desktop_video_skip_segments','0024_desktop_video_source_offers']) {
  sql.exec(readFileSync(new URL('../drizzle/'+migration+'.sql',import.meta.url),'utf8'));
 }
 const objects = new Map();
 const prep = statement => ({
  bind(...args) {
   const query = sql.prepare(statement);
   return {
    first:async () => query.get(...args) ?? null,
    all:async () => ({results:query.all(...args)}),
    run:async () => ({meta:query.run(...args)}),
   };
  },
  run:async () => ({meta:sql.prepare(statement).run()}),
 });
 const master = '72'.repeat(32);
 globalThis.orbitDesktopVideoFixture = {
  DB:{prepare:prep},STREAM_CREDENTIAL_SECRET:master,
  BUCKET:{
   async list({prefix,limit}) {
    const matches = [...objects.keys()].filter(key => key.startsWith(prefix));
    return {objects:matches.slice(0,limit).map(key => ({key})),truncated:matches.length>limit};
   },
   async delete(keys) {for (const key of [keys].flat()) objects.delete(key);},
   async put(key,value,options) {
    assert.equal(options.onlyIf.etagDoesNotMatch,'*');
    if (objects.has(key)) return null;
    objects.set(key,{value:value.slice(),size:value.length,customMetadata:options.customMetadata});
    return this.head(key);
   },
   async head(key) {
    const data = objects.get(key);
    return data ? {size:data.size,customMetadata:data.customMetadata} : null;
   },
   async get(key,options) {
    const data = objects.get(key);
    if (!data) return null;
    const bounds = options?.range;
    const bytes = bounds ? data.value.slice(bounds.offset,bounds.offset+bounds.length) : data.value;
    return {...await this.head(key),body:new Response(bytes).body};
   },
  },
 };
 const accountModule = `
  export {boundedJson} from ${JSON.stringify(new URL('../lib/http-json.ts',import.meta.url).href)};
  export const session=async request=>request.headers.has('x-orbit-user') ? {id:request.headers.get('x-orbit-user')} : null;
  export const digest=async value=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value))),byte=>byte.toString(16).padStart(2,'0')).join('');
  export const rateLimit=async()=>true;
  export const sameOrigin=request=>request.headers.get('origin')===new URL(request.url).origin;
 `;
 const hook = registerHooks({resolve(specifier,metadata,next) {
  if (specifier === 'cloudflare:workers') return source('export const env=globalThis.orbitDesktopVideoFixture;');
  if (specifier.endsWith('/accounts')) return source(accountModule);
  if (specifier.startsWith('.') && /\/(desktop-video|http-json|peer-device|stream-orion|stream-owner-keys|stream-playback-lookup|stream-skip-segments|stream-tmdb|stream-torbox|stream-torbox-ref)$/.test(specifier)) {
   return next(specifier+'.ts',metadata);
  }
  return next(specifier,metadata);
 }});
 context.after(() => {hook.deregister();delete globalThis.orbitDesktopVideoFixture;});
 const library = await import('../app/api/connect/video/route.ts');
 const assets = await import('../app/api/connect/video/[id]/[asset]/route.ts');
 const {deviceTable} = await import('../lib/peer-device.ts');
 const {openOrionOffer} = await import('../lib/stream-orion.ts');
 const {sealTorBoxToken} = await import('../lib/stream-torbox.ts');
 await deviceTable();
 const now = Date.now();
 const key = 'fixture-torbox-key-alice';
 const deviceBearers = [device,otherDevice,unassignedDevice].map((_,index) => String(index+1).repeat(64));
 for (const [index,id] of [device,otherDevice,unassignedDevice].entries()) {
  const tokenHash = Buffer.from(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(deviceBearers[index]))).toString('hex');
  sql.prepare('INSERT INTO orbit_peer_devices VALUES (?,?,NULL,?,?)').run(id,tokenHash,index === 1 ? 'bob' : 'alice',now+86_400_000);
 }
 sql.prepare('INSERT INTO orbit_stream_providers VALUES (?,?,?)')
  .run('torbox','alice',await sealTorBoxToken(key,'alice:torbox',master));

 let sourceRequests = 0;
 context.mock.method(globalThis,'fetch',async (input,options) => {
  const url = new URL(input);
  assert.equal(url.origin,'https://api.torbox.app');
  assert.equal(options.redirect,'manual');
  sourceRequests++;
  if (url.pathname === '/v1/api/usenet/mylist') {
   assert.equal(options.headers.Authorization,'Bearer '+key);
   const target = url.searchParams.get('id');
   return Response.json({success:true,data:target !== '31' ? null : {
    id:31,download_finished:true,download_present:true,files:[{id:5,name:'Orbit fixture.mkv'}],
   }});
  }
  assert.equal(url.pathname,'/v1/api/usenet/requestdl');
  assert.equal(url.searchParams.get('token'),key);
  assert.equal(url.searchParams.get('file_id'),'5');
  return Response.json({success:true,data:media});
 });

 function request(method,pathname,body,credentials,additional={}) {
  return new Request(origin+pathname,{
   method,body:body instanceof Uint8Array ? body : body === undefined ? undefined : JSON.stringify(body),
   headers:{origin,...(typeof credentials === 'number' ? {Authorization:'Bearer '+deviceBearers[credentials]} :
    credentials ? {'x-orbit-user':credentials} : {}),...additional},
  });
 }
 function send(body,credentials='alice',additional) {
  return library.POST(request('POST','/api/connect/video',body,credentials,additional));
 }
 function get(path='',credentials='alice') {
  return library.GET(request('GET','/api/connect/video'+path,undefined,credentials));
 }
 function asset(method,id,name,credentials,bytes,headers={}) {
  const context = {params:Promise.resolve({id,asset:name})};
  return assets[method](request(method,'/api/connect/video/'+id+'/'+name,bytes,credentials,headers),context);
 }
 const validSegment = new Uint8Array(188*3);
 for (let position=0;position<validSegment.length;position+=188) validSegment[position]=0x47;
 const uploadHeaders = {'Content-Type':'video/mp2t','Content-Length':String(validSegment.length),'X-Orbit-Segment-Duration':'2.04'};

 assert.equal((await get('',null)).status,401);
 assert.equal((await send({action:'claim'},'alice')).status,401);
 assert.equal((await send({action:'claim'},0,{origin:'https://another.test'})).status,403);
 assert.deepEqual(await (await get()).json(),{available:false,localTorBox:false});
 assert.equal((await send(start)).status,409);
 const noWorker = await send({action:'start-local',reference});
 assert.equal(noWorker.status,409);
 assert.equal((await noWorker.json()).code,'computer-offline');
 assert.deepEqual(await (await send({action:'claim'},0)).json(),{job:null});
 assert.deepEqual(await (await get()).json(),{available:true,localTorBox:false});
 const missingKey = await send({action:'start-local',reference});
 assert.equal(missingKey.status,409);
 assert.equal((await missingKey.json()).code,'computer-key-required');
 assert.equal((await get('',0)).status,401);
 assert.equal((await send({action:'start',reference:{url:'https://invalid.test/movie.mkv'}})).status,400);
 assert.equal((await send({action:'start',reference:{...reference,fileId:99}})).status,404);
 const started = await send(start);
 assert.equal(started.status,201);
 const {id,status,source:leak} = await started.json();
 assert.equal(status,'queued');
 assert.equal(leak,undefined);
 assert.deepEqual(await (await send(start)).json(),{id,status:'queued'});
 assert.equal((await get('?id='+id,'bob')).status,404);
 assert.equal((await asset('GET',id,'index.m3u8','alice')).status,404);
 assert.deepEqual(await (await send({action:'claim'},1)).json(),{job:null});
 assert.deepEqual(await (await send({action:'claim'},2)).json(),{job:null});
 const claims = await Promise.all([send({action:'claim'},0),send({action:'claim'},0)]);
 const claimResults = await Promise.all(claims.map(reply => reply.json()));
 assert.deepEqual(claimResults.filter(value=>value.job).map(value=>value.job),[{id,reference,source:media}]);
 assert.equal(sourceRequests,5);
 assert.equal((await send({action:'prepare',id,duration:4.08,skipSegments:[{kind:'intro',start:0,end:1}]},2)).status,404);
 assert.equal((await send({action:'prepare',id,duration:14_401},0)).status,400);
 assert.equal((await send({action:'prepare',id,duration:4.08},0)).status,200);
 const processing = await (await get('?id='+id)).json();
 assert.deepEqual(processing,{id,status:'processing',duration:4.08});
 assert.equal((await send({action:'finish',id},0)).status,409);
 assert.equal((await asset('PUT',id,'0.ts',1,validSegment,uploadHeaders)).status,404);
 assert.equal((await asset('PUT',id,'1.ts',0,validSegment,uploadHeaders)).status,409);
 assert.equal((await asset('PUT',id,'0.ts',0,validSegment,{'Content-Type':'application/json',...uploadHeaders,'X-Orbit-Segment-Duration':'400'})).status,400);
 assert.equal((await asset('PUT',id,'0.ts',0,validSegment,{...uploadHeaders,'Content-Length':String(8*1024*1024+1)})).status,413);
 assert.equal((await asset('PUT',id,'0.ts',0,new Uint8Array(validSegment.length),uploadHeaders)).status,400);
 const uploads = await Promise.all([asset('PUT',id,'0.ts',0,validSegment,uploadHeaders),asset('PUT',id,'0.ts',0,validSegment,uploadHeaders)]);
 assert.ok(uploads.every(response=>response.status === 200));
 assert.equal(objects.size,1);
 const playlistPath = '/api/connect/video/'+id+'/index.m3u8';
 const ready = await (await get('?id='+id)).json();
 assert.deepEqual(ready,{id,status:'ready',duration:4.08,preparedDuration:2.04,playlist:playlistPath});
 assert.equal((await asset('GET',id,'index.m3u8','bob')).status,404);
 assert.equal((await asset('GET',id,'0.ts','bob')).status,404);
 assert.equal((await asset('GET',id,'index.m3u8',0)).status,401);
 const playlist = await asset('GET',id,'index.m3u8','alice');
 assert.equal(playlist.headers.get('Content-Type'),'application/vnd.apple.mpegurl');
 assert.equal(playlist.headers.get('Cache-Control'),'private, no-store');
 const event = await playlist.text();
 assert.match(event,/#EXT-X-PLAYLIST-TYPE:EVENT/);
 assert.match(event,/#EXT-X-START:TIME-OFFSET=0\.000,PRECISE=YES/);
 assert.match(event,/#EXTINF:2\.040,/);
 assert.ok(event.includes('/api/connect/video/'+id+'/0.ts'));
 assert.doesNotMatch(event,/EXT-X-ENDLIST|expires|signature/);
 const segment = await asset('GET',id,'0.ts','alice');
 assert.equal(segment.headers.get('Content-Type'),'video/mp2t');
 assert.deepEqual(new Uint8Array(await segment.arrayBuffer()),validSegment);
 assert.equal((await asset('HEAD',id,'0.ts','alice')).headers.get('Content-Length'),String(validSegment.length));
 const partial = await asset('GET',id,'0.ts','alice',undefined,{Range:'bytes=0-30'});
 assert.equal(partial.status,206);
 assert.equal(partial.headers.get('Content-Range'),'bytes 0-30/'+validSegment.length);
 assert.deepEqual(new Uint8Array(await partial.arrayBuffer()),validSegment.slice(0,31));
 assert.equal((await asset('GET',id,'0.ts','alice',undefined,{Range:'bytes=1000-'})).status,416);
 assert.equal((await asset('PUT',id,'1.ts',0,validSegment,{...uploadHeaders,'X-Orbit-Segment-Duration':'10.01'})).status,400);
 assert.equal((await asset('PUT',id,'1.ts',0,validSegment,uploadHeaders)).status,200);
 assert.deepEqual(await (await send({action:'finish',id},0)).json(),{status:'complete'});
 const finished = await asset('GET',id,'index.m3u8','alice');
 assert.match(await finished.text(),/#EXT-X-ENDLIST/);
 assert.equal((await send({action:'cancel',id},'bob')).status,404);
 assert.deepEqual(await (await send({action:'cancel',id})).json(),{status:'cancelled'});
 assert.equal((await asset('GET',id,'0.ts','alice')).status,404);
 assert.equal(objects.size,0);
 sql.prepare('UPDATE orbit_peer_devices SET expires=0 WHERE id=?').run(unassignedDevice);
 const secondStart = await (await send(start)).json();
 const secondId = secondStart.id;
 assert.equal(secondStart.status,'queued');
 assert.equal((await (await send({action:'claim'},0)).json()).job.id,secondId);
 assert.equal((await send({action:'prepare',id:secondId,duration:1,skipSegments:[{kind:'intro',start:0,end:.5}]},0)).status,200);
 const longSegment = {...uploadHeaders,'X-Orbit-Segment-Duration':'10'};
 assert.equal((await asset('PUT',secondId,'0.ts',0,validSegment,longSegment)).status,200);
 assert.equal((await asset('PUT',secondId,'1.ts',0,validSegment,longSegment)).status,413);
 const stalledAt = Date.now()+121_000;
 const clock = context.mock.method(Date,'now',() => stalledAt);
 const stalled = await (await get('?id='+secondId)).json();
 assert.equal(stalled.status,'failed');
 assert.equal(stalled.skipSegments,undefined);
 assert.equal((await asset('GET',secondId,'0.ts','alice')).status,404);
 assert.equal(objects.size,1);
 assert.deepEqual(await (await send({action:'claim'},0)).json(),{job:null});
 assert.equal(objects.size,0);
 clock.mock.restore();
 sql.prepare('UPDATE orbit_video_jobs SET expires_at=? WHERE id=?').run(Date.now()-1,secondId);
 assert.equal((await get('?id='+secondId)).status,404);

 const hostedRequests = sourceRequests;
 const lookup = {title:'Fixture Series',year:2024,season:1,episode:2};
 const localStart = {action:'start-local',lookup};
 const ageWorker = () => sql.prepare('UPDATE orbit_video_workers SET seen=? WHERE device_id=?').run(Date.now()-46_000,device);
 assert.equal((await send(localStart,0)).status,401);
 assert.equal((await send({...localStart,reference})).status,400);
 assert.equal((await send({action:'start-local',lookup:{title:'Fixture',episode:2}})).status,400);
 assert.equal((await send({action:'start-local',reference:{url:media}})).status,400);
 assert.deepEqual(await (await send({action:'claim',localTorBox:true},0)).json(),{job:null});
 assert.deepEqual(await (await get()).json(),{available:true,localTorBox:true});

 // Local playback uses the desktop credential even if the browser's account has no saved TorBox key.
 sql.exec("DELETE FROM orbit_stream_providers WHERE user_id='alice'");
 sql.prepare('UPDATE orbit_video_workers SET seen=? WHERE device_id=?').run(Date.now()-22_000,device);
 const queued = await send(localStart);
 assert.equal(queued.status,201);
 const {id:localId} = await queued.json();
 assert.deepEqual(await (await send(localStart)).json(),{id:localId,status:'queued'});
 assert.equal((await (await send({action:'start-local',reference})).json()).code,'computer-busy');
 assert.deepEqual(await (await send({action:'claim',localTorBox:true},1)).json(),{job:null});
 assert.equal((await get('?id='+localId,'bob')).status,404);
 assert.deepEqual(await (await get('?id='+localId)).json(),{id:localId,status:'queued'});
 ageWorker();
 assert.deepEqual(await (await get()).json(),{available:false,localTorBox:false});
 assert.deepEqual(await (await get('?id='+localId)).json(),{id:localId,status:'queued',waitingForComputer:true});
 // A different approved computer cannot take over the request or hide the assigned computer's outage.
 const setSpareExpiry = sql.prepare('UPDATE orbit_peer_devices SET expires=? WHERE id=?');
 setSpareExpiry.run(Date.now()+60_000,unassignedDevice);
 assert.deepEqual(await (await send({action:'claim',localTorBox:true},2)).json(),{job:null});
 assert.deepEqual(await (await get('?id='+localId)).json(),{id:localId,status:'queued',waitingForComputer:true});
 setSpareExpiry.run(0,unassignedDevice);
 assert.deepEqual(await (await send({action:'claim'},0)).json(),{job:null});
 assert.deepEqual(await (await send({action:'claim',localTorBox:true},0)).json(),{job:{id:localId,lookup}});
 assert.deepEqual(await (await get('?id='+localId)).json(),{id:localId,status:'processing'});
 assert.equal((await send({action:'prepare',id:localId,duration:4.08},0)).status,400);
 assert.equal((await send({action:'prepare',id:localId,duration:4.08,reference},1)).status,404);

 ageWorker();
 assert.deepEqual(await (await get()).json(),{available:false,localTorBox:false});
 const prepareLocal = {action:'prepare',id:localId,duration:4.08,reference};
 const invalidMarkers = [
  [{kind:'intro',start:0,end:2},{kind:'recap',start:1,end:3}],
  [{kind:'intro',start:0,end:5}],
  [{kind:'chapter',start:0,end:1}],
  Array.from({length:25},(_,i) => ({kind:'intro',start:i*.1,end:i*.1+.025})),
 ];
 for (const skipSegments of invalidMarkers) {
  assert.equal((await send({...prepareLocal,skipSegments},0)).status,200);
  assert.equal((await (await get('?id='+localId)).json()).skipSegments,undefined);
 }
 const skipSegments = [{kind:'recap',start:0,end:.5},{kind:'intro',start:.5,end:1.5},{kind:'credits',start:3,end:4.08}];
 assert.equal((await send({...prepareLocal,skipSegments:[skipSegments[2],
  {...skipSegments[0],title:'should-not-leak',path:'/private/file.mkv'},skipSegments[1]]},0)).status,200);
 assert.equal((await get('?id='+localId,'bob')).status,404);
 assert.equal((await send(prepareLocal,0)).status,200);
 assert.equal((await send({...prepareLocal,skipSegments:[{kind:'intro',start:2,end:3}]},0)).status,200);
 assert.deepEqual(await (await get()).json(),{available:true,localTorBox:true});
 assert.deepEqual(await (await get('?id='+localId)).json(),{id:localId,status:'processing',duration:4.08,reference,skipSegments});
 assert.equal((await send({action:'prepare',id:localId,duration:4.08,reference:{...reference,fileId:9}},0)).status,409);
 ageWorker();
 assert.equal((await asset('PUT',localId,'0.ts',0,validSegment,uploadHeaders)).status,200);
 assert.deepEqual(await (await get()).json(),{available:true,localTorBox:true});
 assert.deepEqual(await (await get('?id='+localId)).json(),{
  id:localId,status:'ready',duration:4.08,reference,skipSegments,preparedDuration:2.04,playlist:'/api/connect/video/'+localId+'/index.m3u8',
 });
 assert.equal((await asset('GET',localId,'index.m3u8','alice')).status,200);
 assert.equal((await asset('PUT',localId,'1.ts',0,validSegment,uploadHeaders)).status,200);
 assert.deepEqual(await (await send({action:'finish',id:localId},0)).json(),{status:'complete'});
 assert.deepEqual((await (await get('?id='+localId)).json()).skipSegments,skipSegments);
 assert.equal((await send({action:'cancel',id:localId})).status,200);
 assert.equal((await (await get('?id='+localId)).json()).skipSegments,undefined);
 assert.equal(objects.size,0);

 for (const [reason,code] of [['not-found','library-no-match'],['ambiguous','library-ambiguous'],['credentials','computer-key-required']]) {
  const {id:referenceId} = await (await send({action:'start-local',reference,source:media})).json();
  assert.deepEqual(await (await send({action:'claim',localTorBox:true},0)).json(),{job:{id:referenceId,reference}});
  assert.equal((await send({action:'fail',id:referenceId,reason},0)).status,200);
  const failure = await (await get('?id='+referenceId)).json();
  assert.equal(failure.status,'failed');
  assert.equal(failure.code,code);
 }

 const validMatch = {hash:'ab'.repeat(20),name:'Fixture.Series.2024.S01E02.1080p.mkv'};
 const optedIn = {...localStart,catalogKey:'tmdb:tv:708:1:2'};
 assert.equal((await send({...optedIn,catalogKey:'tmdb:tv:708:1:3'})).status,400);
 assert.equal((await send({...optedIn,catalogKey:'tmdb:tv:0708:1:2'})).status,400);
 assert.equal((await send({...optedIn,action:'start',reference,lookup:undefined})).status,400);
 const {id:legacyId} = await (await send(localStart)).json();
 assert.deepEqual(await (await send({action:'claim',localTorBox:true},0)).json(),{job:{id:legacyId,lookup}});
 assert.equal((await send({action:'fail',id:legacyId,reason:'not-found',candidates:[validMatch]},0)).status,200);
 assert.equal((await (await get('?id='+legacyId)).json()).offers,undefined);

 const offersStart = await send(optedIn);
 assert.equal(offersStart.status,201);
 const {id:offersId} = await offersStart.json();
 assert.deepEqual(await (await send(optedIn)).json(),{id:offersId,status:'queued'});
 assert.deepEqual(await (await send({action:'claim',localTorBox:true},0)).json(),
  {job:{id:offersId,lookup,searchConfiguredSources:true}});
 const offerFailure = {action:'fail',id:offersId,reason:'not-found',candidates:[
  validMatch,{hash:'cd'.repeat(20),name:'Fixture.Series.S01E03.1080p.mkv'},
  {hash:'ef'.repeat(20),name:'Fixture.Series.S01E02.Sample.1080p.mkv'},
 ]};
 setSpareExpiry.run(Date.now()+60_000,unassignedDevice);
 assert.equal((await send(offerFailure,2)).status,404);
 setSpareExpiry.run(0,unassignedDevice);
 assert.equal((await send(offerFailure,1)).status,404);
 assert.equal((await send(offerFailure,0)).status,200);
 assert.equal((await send(offerFailure,0)).status,409);
 assert.equal((await get('?id='+offersId,'bob')).status,404);
 const publicOffers = await (await get('?id='+offersId)).json();
 assert.equal(publicOffers.status,'failed');
 assert.equal(publicOffers.code,'library-no-match');
 assert.equal(publicOffers.offers.length,1);
 assert.equal(publicOffers.offers[0].label,validMatch.name);
 assert.equal(publicOffers.offers[0].autoSaveEligible,true);
 const {id:offer} = publicOffers.offers[0];
 assert.match(offer,/^of1\./);
 assert.doesNotMatch(JSON.stringify(publicOffers),new RegExp('magnet:|'+validMatch.hash));
 assert.doesNotMatch(sql.prepare('SELECT source_offers FROM orbit_video_jobs WHERE id=?').get(offersId).source_offers,
  new RegExp('magnet:|'+validMatch.hash));
 assert.deepEqual(await openOrionOffer(offer,'alice',master),{
  source:{kind:'torrent',link:'magnet:?xt=urn:btih:'+validMatch.hash},lookup,catalogKey:optedIn.catalogKey,autoSaveEligible:true,
 });
 assert.equal(await openOrionOffer(offer,'bob',master),null);
 const expired = Date.now()+10*60_000+10;
 const expiry = context.mock.method(Date,'now',() => expired);
 assert.equal((await (await get('?id='+offersId)).json()).offers,undefined);
 assert.equal(await openOrionOffer(offer,'alice',master),null);
 expiry.mock.restore();

 const {id:cancelledId} = await (await send(optedIn)).json();
 await send({action:'claim',localTorBox:true},0);
 assert.equal((await send({action:'cancel',id:cancelledId})).status,200);
 assert.equal((await send({...offerFailure,id:cancelledId},0)).status,409);
 assert.equal((await (await get('?id='+cancelledId)).json()).offers,undefined);
 assert.equal(sourceRequests,hostedRequests);
});
