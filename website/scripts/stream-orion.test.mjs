import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {test} from 'node:test';

const mockModule = code => ({url:'data:text/javascript,'+encodeURIComponent(code),shortCircuit:true});
const title = {title:'Fixture Feature',year:2024};
const episodeLookup = {title:'Fixture Series',year:2024,season:2,episode:4};

test('Orion searches verified movies and episodes and issues private, expiring TorBox offers',async context => {
 const keys = new Map();
 const secret = '42'.repeat(32);
 const appKey = 'fixture-orion-app-key';
 const orionKey = 'fixture-orion-user-key';
 const tmdbKey = 'ab'.repeat(16);
 const torBoxKey = 'fixture-torbox-account-one';
 const otherTorBoxKey = 'fixture-torbox-account-two';
 const directVideo = 'https://nexus-087.enam.tb-cdn.io/video/file.webm?signature=fixture';
 globalThis.orbitOrionFixture = {
  ORION_APP_KEY:appKey,STREAM_CREDENTIAL_SECRET:secret,
  DB:{prepare(sql) {return {bind(userId) {return {
   first:async () => sql.includes("FROM orbit_owner_claim") ? (userId === 'one' ? {id:'owner'} : null) :
    sql.includes("provider='torbox'") ? keys.get(userId)?.find(row => row.provider === 'torbox') ?? null : null,
   all:async () => {
    assert.match(sql,/user_id=\?/);
    return {results:keys.get(userId) ?? []};
   },
  };}};}},
 };
 const hooks = registerHooks({resolve(specifier,resolution,next) {
  if (specifier === 'cloudflare:workers') return mockModule('export const env=globalThis.orbitOrionFixture;');
  if (specifier.endsWith('/accounts')) return mockModule(
   'export {boundedJson} from '+JSON.stringify(new URL('../lib/http-json.ts',import.meta.url).href)+';'+
   "export const session = async request => request.headers.get('x-orbit-fixture-user') ? {id:request.headers.get('x-orbit-fixture-user')} : null;"+
   "export const sameOrigin = request => request.headers.get('origin') === new URL(request.url).origin;"
  );
  if (specifier.startsWith('.') && /\/(http-json|stream-orion|stream-owner-keys|stream-tmdb|stream-torbox|stream-torbox-ref|stream-playback-lookup)$/.test(specifier)) {
   return next(specifier+'.ts',resolution);
  }
  return next(specifier,resolution);
 }});
 context.after(() => {hooks.deregister();delete globalThis.orbitOrionFixture;});
 const {sealTorBoxToken} = await import('../lib/stream-torbox.ts');
 const {openOrionOffer} = await import('../lib/stream-orion.ts');
 const route = await import('../app/api/stream/orion/route.ts');
 const providersRoute = await import('../app/api/stream/providers/route.ts');
 const torBoxRoute = await import('../app/api/stream/torbox/route.ts');
 keys.set('one',[
  {provider:'orionoid',sealed_key:await sealTorBoxToken(orionKey,'one:orionoid',secret)},
  {provider:'tmdb',sealed_key:await sealTorBoxToken(tmdbKey,'one:tmdb',secret)},
  {provider:'torbox',sealed_key:await sealTorBoxToken(torBoxKey,'one:torbox',secret)},
 ]);
 keys.set('two',[{provider:'torbox',sealed_key:await sealTorBoxToken(otherTorBoxKey,'two:torbox',secret)}]);
 const makeRelease = (name,byte,attributes={}) => {
  const hash = byte.repeat(40);
  return {
   stream:{type:'torrent'},access:{torbox:false},file:{name,hash},
   links:['magnet:?xt=urn:btih:'+hash+'&tr=https://tracker.invalid/private-token'],
   video:{quality:'hd1080'},...attributes,
  };
 };
 const checked = [];
 const torBoxRequests = [];
 let downloadAdded = false;
 let downloadReady = false;
 let filename = 'Fixture.Feature.2024.720p.webm';
 let failTmdb = false;
 let mode = 'normal';
 context.mock.method(globalThis,'fetch',async (input,options) => {
  const url = new URL(input);
  assert.equal(options.redirect,'manual');
  assert.ok(options.signal instanceof AbortSignal);
  if (url.origin === 'https://api.themoviedb.org') {
   checked.push(url.pathname);
   assert.equal(url.searchParams.get('api_key'),tmdbKey);
   assert.match(url.pathname,/^\/3\/(movie\/101|tv\/102)\/external_ids$/);
   if (failTmdb) return Response.json({}, {status:503});
   const show = url.pathname.includes('/tv/');
   return Response.json({id:show ? 102 : 101,imdb_id:show ? 'tt12345678' : 'tt0123456'});
  }
  if (url.origin === 'https://api.torbox.app') {
   torBoxRequests.push(url.pathname);
   if (url.pathname.endsWith('/requestdl')) {
    assert.equal(url.searchParams.get('token'),torBoxKey);
    assert.equal(url.searchParams.get('torrent_id'),'411');
    assert.equal(url.searchParams.get('file_id'),'0');
    return Response.json({success:true,data:directVideo});
   }
   assert.equal(options.headers.Authorization,'Bearer '+torBoxKey);
   if (url.pathname.endsWith('/mylist')) {
    const item = {
     id:411,hash:'d'.repeat(40),download_finished:downloadReady,download_present:downloadReady,
     files:downloadReady ? [{id:0,name:filename}] : [],
    };
    if (url.searchParams.has('id')) return Response.json({success:true,data:downloadAdded ? item : null});
    return Response.json({success:true,data:downloadAdded ? [item] : []});
   }
   assert.equal(url.pathname,'/v1/api/torrents/createtorrent');
   assert.equal(options.method,'POST');
   assert.equal(options.body.get('magnet'),'magnet:?xt=urn:btih:'+'d'.repeat(40));
   assert.equal(options.body.get('seed'),'3');
   assert.equal(downloadAdded,false,'An owned job should not be submitted twice');
   downloadAdded = true;
   return Response.json({success:true,data:{torrent_id:411}});
  }
  assert.equal(url.href,'https://api.orionoid.com/');
  assert.equal(options.method,'POST');
  assert.equal(options.body.get('mode'),'stream');
  assert.equal(options.body.get('action'),'retrieve');
  assert.equal(options.body.get('keyapp'),appKey);
  assert.equal(options.body.get('keyuser'),orionKey);
  assert.equal(options.body.has('debridresolve'),false);
  assert.equal(options.body.has('debridlookup'),false);
  const facts = Object.fromEntries([...options.body].filter(([key]) => !key.startsWith('key')));
  checked.push(facts);
  if (mode === 'oversized') return new Response(JSON.stringify({malformed:'x'.repeat(600 * 1024)}));
  if (mode === 'limited') return Response.json({}, {status:429});
  if (mode === 'quota') return Response.json({result:{status:'error',type:'subscriptionstreams',message:'Provider detail'}});
  if (mode === 'appkey') return Response.json({result:{status:'error',type:'appkey',message:'Provider detail'}});
  const torrentOptions = options.body.get('streamtype');
  const show = options.body.get('type') === 'show';
  const streams = mode === 'weak' ? [makeRelease('Fixture.Feature.mp4','6')] : show ? [
   makeRelease('Fixture.Series.S02E03.1080p.mkv','a'),
   makeRelease('Fixture.Series.S02E04.1080p.mkv','b'),
   makeRelease('Fixture.Series.S02E04.720p.mp4','c',{file:{name:'Fixture.Series.S02E04.720p.mp4',hash:'c'.repeat(40),pack:true}}),
  ] : [
   makeRelease('Fixture.Feature.2023.1080p.mkv','a'),
   makeRelease('Fixture.Feature.2024.1080p.mkv','b'),
   makeRelease('Fixture.Feature.2024.1080p.mkv','b'),
   makeRelease('Fixture.Feature.2024.480p.mkv','c',{stream:{type:'hoster'}}),
   makeRelease('Fixture.Feature.2024.720p.mp4','d',{links:[],access:{torbox:true},video:{quality:'hd720'}}),
   makeRelease('Fixture.Feature.2024.1080p.trailer.mp4','e'),
   makeRelease('Fixture.Feature.2024.1080p.mkv','f',{links:['magnet:?xt=urn:btih:'+'a'.repeat(40)]}),
   makeRelease('Fixture.Feature.2024.1080p https://example.invalid/token','1'),
   makeRelease('Fixture.Feature.2024.1080p.mkv','2',{video:{quality:'scr1080'}}),
   makeRelease('Fixture.Feature.2024.1080p.mkv','3'),
   makeRelease('Fixture.Feature.2024.4K.mkv','4'),
  ];
  assert.equal(torrentOptions,options.body.get('limitcount') === '10' ? null : 'torrent');
  const type = show ? 'show' : 'movie';
  const reported = failTmdb ? {tmdb:'101'} : {imdb:show ? '12345678' : '0123456'};
  return Response.json({result:{status:'success'},data:{type,[type]:{id:reported},streams}});
 });
 const call = (body,user='one',origin='https://orbit.test') => route.POST(new Request('https://orbit.test/api/stream/orion',{
  method:'POST',body:JSON.stringify(body),headers:{origin,...(user ? {'x-orbit-fixture-user':user} : {})},
 }));
 const find = (catalogKey,lookup) => ({action:'find',catalogKey,lookup});
 const submit = (body,user='one') => torBoxRoute.POST(new Request('https://orbit.test/api/stream/torbox',{
  method:'POST',body:JSON.stringify(body),headers:{origin:'https://orbit.test','x-orbit-fixture-user':user},
 }));
 const configured = id => providersRoute.GET(new Request('https://orbit.test/api/stream/providers',{
  headers:{'x-orbit-fixture-user':id},
 }));
 assert.equal((await (await configured('one')).json()).autoSaveSources,true);
 assert.equal((await (await configured('two')).json()).autoSaveSources,false);
 assert.equal((await call(find('tmdb:movie:101',title),null)).status,401);
 assert.equal((await call(find('tmdb:movie:101',title),'one','https://other.test')).status,403);
 assert.equal((await call(find('tmdb:movie:101',title),'two')).status,409);
 assert.equal((await call(find('tmdb:tv:102:2:3',episodeLookup))).status,400);
 assert.deepEqual(checked,[]);
 const result = await call(find('tmdb:movie:101',title));
 assert.equal(result.status,200);
 assert.equal(result.headers.get('cache-control'),'private, no-store');
 const rawResult = await result.text();
 assert.ok(!/magnet|tracker\.|private-token|fixture-orion/.test(rawResult));
 const {offers} = JSON.parse(rawResult);
 assert.deepEqual(torBoxRequests,['/v1/api/torrents/mylist'],'Orion lookup must only read the TorBox library');
 assert.deepEqual(offers.map(({label,quality}) => [label,quality]),[
  ['Fixture.Feature.2024.720p.mp4','720p'],
  ['Fixture.Feature.2024.1080p.mkv','1080p'],
  ['Fixture.Feature.2024.1080p.mkv','1080p'],
 ]);
 assert.equal(checked[0],'/3/movie/101/external_ids');
 assert.equal(checked[1].idimdb,'0123456');
 const opened = await openOrionOffer(offers[0].id,'one',secret);
 assert.equal(opened.catalogKey,'tmdb:movie:101');
 assert.equal(opened.lookup.title,title.title);
 assert.equal(opened.autoSaveEligible,true);
 assert.equal(offers[0].autoSaveEligible,true);
 assert.deepEqual(opened.source,{kind:'torrent',link:'magnet:?xt=urn:btih:'+'d'.repeat(40)});
 assert.equal(await openOrionOffer(offers[0].id,'two',secret),null);
 const wrongToken = offers[0].id.replace(/^of1\.(.)/,(_,character) => 'of1.'+(character === 'a' ? 'b' : 'a'));
 assert.equal(await openOrionOffer(wrongToken,'one',secret),null);
 const expiresTime = Date.now()+11*60_000;
 const clock = context.mock.method(Date,'now',() => expiresTime);
 assert.equal(await openOrionOffer(offers[0].id,'one',secret),null);
 clock.mock.restore();
 const save = {action:'save-orion',offer:offers[0].id,authorized:true};
 assert.equal((await submit({...save,authorized:false})).status,400);
 assert.equal((await submit(save,'two')).status,400);
 assert.equal((await submit({action:'save-orion',offer:wrongToken,authorized:true})).status,400);
 assert.deepEqual(torBoxRequests,['/v1/api/torrents/mylist']);
 const autoSave = {action:'save-orion',offer:offers[0].id,automatic:true};
 assert.equal((await submit(autoSave,'two')).status,403);
 assert.equal((await submit({...autoSave,offer:wrongToken})).status,400);
 const saved = await submit(autoSave);
 assert.equal(saved.status,200);
 const job = {id:411,kind:'torrent'};
 assert.deepEqual(await saved.json(),{saveStatus:'submitted',job});
 assert.deepEqual(await (await submit(save)).json(),{saveStatus:'submitted',job});
 assert.equal(torBoxRequests.filter(path => path.endsWith('/createtorrent')).length,1);
 const check = {action:'check-orion-save',job,lookup:title};
 assert.deepEqual(await (await submit(check)).json(),{saveStatus:'pending'});
 const checkOffer = {action:'check-orion-save',offer:offers[0].id};
 assert.equal((await submit(checkOffer,'two')).status,400);
 assert.deepEqual(await (await submit(checkOffer)).json(),{saveStatus:'pending'});
 downloadReady = true;
 assert.equal((await (await submit(checkOffer)).json()).saveStatus,'ready');
 assert.deepEqual(await (await submit(check)).json(),{
  saveStatus:'ready',video:{torrentId:411,fileId:0,title:'Fixture.Feature.2024.720p.webm'},url:directVideo,
 });
 filename = 'A renamed local recording.webm';
 const beforeOwnedLookup = torBoxRequests.length;
 const owned = await call(find('tmdb:movie:101',title));
 assert.equal(owned.status,200);
 assert.deepEqual(await owned.json(),{
  offers:[],video:{torrentId:411,fileId:0,title:filename},url:directVideo,
 });
 assert.deepEqual(torBoxRequests.slice(beforeOwnedLookup),[
  '/v1/api/torrents/mylist','/v1/api/torrents/mylist','/v1/api/torrents/mylist','/v1/api/torrents/requestdl',
 ],'A verified hash should play the owned file without submitting a download');

 const tv = await call(find('tmdb:tv:102:2:4',episodeLookup));
 assert.equal(tv.status,200);
 assert.deepEqual((await tv.json()).offers.map(offer => offer.label),['Fixture.Series.S02E04.1080p.mkv']);
 assert.equal(checked.at(-2),'/3/tv/102/external_ids');
 assert.equal(checked.at(-1).idimdb,'12345678');
 assert.equal(checked.at(-1).numberseason,'2');
 assert.equal(checked.at(-1).numberepisode,'4');
 assert.equal(checked.at(-1).filepack,'false');
 assert.deepEqual(await (await call({imdbId:'tt0123456'})).json(),{matches:10});

 failTmdb = true;
 assert.equal((await call(find('tmdb:tv:102:2:4',episodeLookup))).status,422);
 assert.equal((await call(find('tmdb:movie:101',title))).status,200);
 assert.equal(checked.at(-1).idtmdb,'101');
 mode = 'weak';
 const weaker = (await (await call(find('tmdb:movie:101',title))).json()).offers[0];
 assert.equal(weaker.autoSaveEligible,undefined);
 assert.equal((await submit({...autoSave,offer:weaker.id})).status,409);
 mode = 'limited';
 assert.equal((await call(find('tmdb:movie:101',title))).status,429);
 mode = 'quota';
 const quota = await call(find('tmdb:movie:101',title));
 assert.equal(quota.status,429);
 assert.match((await quota.json()).error,/stream lookup limit/);
 mode = 'appkey';
 const badApp = await call(find('tmdb:movie:101',title));
 assert.equal(badApp.status,503);
 assert.match((await badApp.json()).error,/application key/);
 mode = 'oversized';
 assert.equal((await call(find('tmdb:movie:101',title))).status,502);
});
