import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {registerHooks} from 'node:module';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';

const accountSource = `
 export {boundedJson} from ${JSON.stringify(new URL('../lib/http-json.ts',import.meta.url).href)};
 export const session=async request => request.headers.has('x-orbit-fixture-user')
  ? {id:request.headers.get('x-orbit-fixture-user')} : null;
 export const sameOrigin=request => request.headers.get('origin')===new URL(request.url).origin;
`;
const toDataUrl = source => 'data:text/javascript,'+encodeURIComponent(source);

test('TorBox routes resolve only completed files owned by the authenticated profile and persist only references',async context => {
 const db = new DatabaseSync(':memory:');
 context.after(() => db.close());
 db.exec(`PRAGMA foreign_keys=ON;
 CREATE TABLE orbit_users(id text PRIMARY KEY);
 INSERT INTO orbit_users VALUES ('one'),('two'),('three');
 CREATE TABLE orbit_owner_claim(id text PRIMARY KEY,user_id text);
 CREATE TABLE orbit_stream_providers(id text PRIMARY KEY,user_id text,provider text,sealed_key text);
 `);
 for (const name of ['0013_stream_items','0015_stream_catalog_link','0016_stream_catalog_unique','0017_stream_history']) {
  db.exec(readFileSync(new URL(`../drizzle/${name}.sql`,import.meta.url),'utf8'));
 }
 const secret = 'af'.repeat(32);
 globalThis.orbitTorBoxFixture = {
  STREAM_CREDENTIAL_SECRET:secret,
  DB:{prepare(sql) {
   const statement = db.prepare(sql);
   return {bind(...parameters) {return {
    first:async () => statement.get(...parameters),
    run:async () => ({meta:statement.run(...parameters)}),
    all:async () => ({results:statement.all(...parameters)}),
   };}};
  }},
 };
 const hook = registerHooks({resolve(specifier,lookup,next) {
  if (specifier === 'cloudflare:workers') {
   return {url:toDataUrl('export const env=globalThis.orbitTorBoxFixture;'),shortCircuit:true};
  }
  if (specifier.endsWith('/accounts')) return {url:toDataUrl(accountSource),shortCircuit:true};
  if (specifier.startsWith('.') && /\/(http-json|stream-personal-video|stream-torbox|stream-torbox-ref|stream-owner-keys|stream-playback-lookup|stream-orion|stream-tmdb)$/.test(specifier)) {
   return next(specifier+'.ts',lookup);
  }
  return next(specifier,lookup);
 }});
 context.after(() => {hook.deregister();delete globalThis.orbitTorBoxFixture;});
 const {sealTorBoxToken,openTorBoxToken} = await import('../lib/stream-torbox.ts');
 const insertKey = db.prepare("INSERT INTO orbit_stream_providers VALUES (?,?,'torbox',?)");
 const firstKey = 'orbit-first-fixture-key';
 const secondKey = 'orbit-second-fixture-key';
 const firstSeal = await sealTorBoxToken(firstKey,'one:torbox',secret);
 const secondSeal = await sealTorBoxToken(secondKey,'two:torbox',secret);
 assert.notEqual(firstSeal,firstKey);
 await assert.rejects(openTorBoxToken(firstSeal,'two:torbox',secret),/could not be unlocked/i);
 insertKey.run('one:torbox','one',firstSeal);
 insertKey.run('two:torbox','two',secondSeal);
 const route = await import('../app/api/stream/torbox/route.ts');
 const saved = await import('../app/api/stream/route.ts');
 const owned = {id:33,download_finished:true,download_present:true,files:[
  {id:0,name:'Folder/Authorized episode.mp4'},
  {id:0,name:'Duplicate.mp4'},
  {id:1,name:'Metadata.txt'},
  {id:2,name:'Bad.mp4',infected:true},
  {id:6,name:'Fresh.Series.2023.S02E03.1080p.webm'},
  {id:7,name:'Fresh Series (2023)/Season 2/Episode 4.mkv'},
 ]};
 const pending = {...owned,id:34,download_finished:false};
 const absent = {...owned,id:35,download_present:false};
 const other = {...owned,id:98};
 const webDownload = {...owned,name:'The Canyon Signal: Between the Pines',files:[
  {id:0,name:'Canyon.Signal.Between.the.Pines.WEB-DL.2024.mp4'},
 ]};
 const usenetDownload = {...owned,id:90,files:[{id:9,name:'Canyon Fire.2019.mkv'}]};
 const olderTorrent = {...owned,id:73,files:[{id:8,name:'Early Orbit Lantern.2021.mp4'}]};
 const requests = [];
 let paginatedLibrary = false;
 let deepLibrary = false;
 let unavailableUsenet = false;
 const streamLink = 'https://nexus-087.enam.tb-cdn.io/stream/video?signature=ephemeral';
 let nextLink = 'https://nexus-087.enam.tb-cdn.io/dld/file.mp4?signature=ephemeral';
 let planRestriction = false;
 let useRedirect = false;
 let respond;
 context.mock.method(globalThis,'fetch',async (input,options) => {
  const url = new URL(input);
  assert.equal(url.origin,'https://api.torbox.app');
  assert.equal(options.redirect,'manual');
  const [,section,endpoint] = /\/v1\/api\/([^/]+)\/([^/]+)$/.exec(url.pathname);
  requests.push(url.pathname);
  if (respond) return respond;
  if (endpoint === 'requestdl') {
   assert.equal(url.searchParams.get('token'),firstKey);
   if (section === 'webdl') assert.equal(url.searchParams.get('web_id'),'33');
   else assert.ok(['33','73'].includes(url.searchParams.get('torrent_id')));
   assert.ok(['0','6','8'].includes(url.searchParams.get('file_id')));
   assert.equal(options.headers.Authorization,undefined);
   return useRedirect ? new Response(null,{status:307,headers:{Location:nextLink}}) : Response.json({success:true,data:nextLink});
  }
  if (endpoint === 'createstream') {
   assert.equal(options.headers.Authorization,'Bearer '+firstKey);
   const usenet = url.searchParams.get('type') === 'usenet';
   assert.equal(url.searchParams.get('id'),usenet ? '90' : '33');
   assert.ok((usenet ? ['9'] : ['0','7']).includes(url.searchParams.get('file_id')));
   assert.equal(url.searchParams.get('scrobbling_enabled'),'false');
   if (planRestriction) return Response.json({success:false,error:'PLAN_RESTRICTED_FEATURE'},{status:403});
   return Response.json({success:true,data:{hls_url:streamLink,user_token:firstKey}});
  }
  const account = options.headers.Authorization;
  assert.ok(account === 'Bearer '+firstKey || account === 'Bearer '+secondKey);
  if (section === 'usenet' && unavailableUsenet) return Response.json({error:'Not presently available'},{status:503});
  const available = section === 'webdl' ? (account === 'Bearer '+firstKey ? [webDownload] : []) :
   section === 'usenet' ? (account === 'Bearer '+firstKey ? [usenetDownload] : []) :
   account === 'Bearer '+firstKey ? [owned,pending,absent] : [other];
  const target = url.searchParams.get('id');
  if (paginatedLibrary && !target && section === 'torrents') {
   const offset = url.searchParams.get('offset');
   return Response.json({success:true,data:offset === '0' ? Array(Number(url.searchParams.get('limit'))).fill(pending) : available});
  }
  if (deepLibrary && !target && section === 'torrents') {
   const offset = Number(url.searchParams.get('offset'));
   return Response.json({success:true,data:offset < 450 ? Array(Number(url.searchParams.get('limit'))).fill(pending) : [olderTorrent]});
  }
  return Response.json({success:true,data:target ? available.find(item => String(item.id) === target) ?? null : available});
 });
 const call = (method,user,body,pathname='/api/stream/torbox',origin='https://orbit.test') => {
  const target = pathname.startsWith('/api/stream/torbox') ? route : saved;
  return target[method](new Request('https://orbit.test'+pathname,{
   method,headers:{origin,...(user ? {'x-orbit-fixture-user':user} : {})},
   body:body === undefined ? undefined : JSON.stringify(body),
  }));
 };

 assert.equal((await call('GET',null)).status,401);
 assert.equal((await call('GET','three')).status,409);
 assert.equal((await call('GET','one',undefined,'/api/stream/torbox?offset=100001')).status,400);
 assert.equal((await call('POST','one',{torrentId:33,fileId:0},undefined,'https://other.test')).status,403);
 assert.equal(requests.length,0);
 const list = await call('GET','one');
 assert.equal(list.headers.get('cache-control'),'private, no-store');
 assert.deepEqual(await list.json(),{videos:[{torrentId:33,fileId:0,title:'Authorized episode.mp4'},
  {torrentId:33,fileId:6,title:'Fresh.Series.2023.S02E03.1080p.webm'},{torrentId:33,fileId:7,title:'Episode 4.mkv'}],nextOffset:null});
 for (const [user,torrentId,fileId] of [['two',33,0],['one',34,0],['one',35,0],['one',33,2]]) {
  assert.equal((await call('POST',user,{torrentId,fileId})).status,404);
 }
 assert.ok(!requests.some(path => path.endsWith('/requestdl')));
 assert.deepEqual(await (await call('POST','one',{torrentId:33,fileId:0})).json(),{url:nextLink});
 const shortLivedLink = nextLink;
 nextLink = 'https://nexus-087.enam.tb-cdn.io/dld/file.mp4?token='+firstKey;
 for (const body of [{action:'play',torrentId:33,fileId:0},{torrentId:33,fileId:0}]) {
  const response = await call('POST','one',body);
  assert.equal(response.status,403);
  const payload = await response.json();
  assert.equal(payload.computerPlayback,true);
  assert.deepEqual(payload.video,{torrentId:33,fileId:0,title:'Authorized episode.mp4'});
  assert.equal(payload.url,undefined);
  assert.ok(!JSON.stringify(payload).includes(firstKey));
 }
 nextLink = shortLivedLink;
 useRedirect = true;
 assert.deepEqual(await (await call('POST','one',{torrentId:33,fileId:0})).json(),{url:nextLink});
 nextLink = 'https://nexus-087.enam.tb-cdn.io/path?key=' + firstKey;
 assert.equal((await call('POST','one',{torrentId:33,fileId:0})).status,502);
 useRedirect = false;
 nextLink = 'https://tb-cdn.io.evil.test/video.mp4';
 assert.equal((await call('POST','one',{torrentId:33,fileId:0})).status,502);
 nextLink = 'https://cdn.torbox.app/video.mp4?key='+firstKey.replace(/-/g,'%2D');
 const unsafe = await call('POST','one',{torrentId:33,fileId:0});
 assert.equal(unsafe.status,502);
 assert.ok(!(await unsafe.text()).includes(firstKey));
 respond = new Response('a'.repeat(2 * 1024 * 1024+1));
 assert.equal((await call('GET','one')).status,502);
 respond = new Response(null,{status:429});
 assert.equal((await call('GET','one')).status,429);
 respond = undefined;

 nextLink = 'https://cdn.torbox.app/path/authorized.webm?signature=title-lookup';
 const find = (user,lookup) => call('POST',user,{action:'find',lookup});
 paginatedLibrary = true;
 assert.deepEqual(await (await find('one',{title:'Fresh Series',year:2023,season:2,episode:3})).json(),{
  video:{torrentId:33,fileId:6,title:'Fresh.Series.2023.S02E03.1080p.webm'},url:nextLink,
 });
 // A title-only lookup (no year to confirm the series) is held for review rather than auto-played.
 assert.deepEqual(await (await find('one',{title:'Fresh Series',season:2,episode:3})).json(),{video:null,reason:'review'});
 paginatedLibrary = false;
 const streamRequestCount = requests.length;
 assert.deepEqual(await (await find('one',{title:'Fresh Series',year:2023,season:2,episode:4})).json(),{
  video:{torrentId:33,fileId:7,title:'Episode 4.mkv'},url:streamLink,format:'hls',
 });
 const streamCalls = requests.slice(streamRequestCount);
 assert.ok(streamCalls.includes('/v1/api/torrents/mylist') && streamCalls.includes('/v1/api/stream/createstream'));
 assert.deepEqual(await (await call('POST','one',{action:'play',torrentId:33,fileId:7})).json(),{url:streamLink,format:'hls'});
 assert.deepEqual(await (await call('POST','one',{action:'play',torrentId:33,fileId:0,transcode:true})).json(),{url:streamLink,format:'hls'});
 assert.equal((await call('POST','two',{action:'play',torrentId:33,fileId:7})).status,404);
 planRestriction = true;
 const restricted = await call('POST','one',{action:'play',torrentId:33,fileId:7});
 assert.equal(restricted.status,403);
 assert.deepEqual(await restricted.json(),{
  error:'This TorBox video needs conversion on your computer.',computerPlayback:true,
  video:{torrentId:33,fileId:7,title:'Episode 4.mkv'},
 });
 const computerMatch = await find('one',{title:'Fresh Series',year:2023,season:2,episode:4});
 assert.equal(computerMatch.status,403);
 assert.deepEqual(await computerMatch.json(),{
  error:'This TorBox video needs conversion on your computer.',computerPlayback:true,
  video:{torrentId:33,fileId:7,title:'Episode 4.mkv'},
 });
 planRestriction = false;
 assert.deepEqual(await (await find('one',{title:'Fresh Series',season:2,episode:2})).json(),{video:null});
 assert.equal((await find('one',{title:'Fresh Series',episode:2})).status,400);
 assert.equal((await find(null,{title:'Fresh Series',season:2,episode:3})).status,401);
 assert.deepEqual(await (await find('one',{title:'The Canyon Signal: Between the Pines',year:2024})).json(),{
  video:{torrentId:33,fileId:0,title:'Canyon.Signal.Between.the.Pines.WEB-DL.2024.mp4',kind:'webdl'},url:nextLink,
 });
 assert.deepEqual(await (await find('one',{title:'Canyon Fire',year:2019})).json(),{
  video:{torrentId:90,fileId:9,title:'Canyon Fire.2019.mkv',kind:'usenet'},url:streamLink,format:'hls',
 });
 deepLibrary = true;
 assert.deepEqual(await (await find('one',{title:'Early Orbit Lantern',year:2021})).json(),{
  video:{torrentId:73,fileId:8,title:'Early Orbit Lantern.2021.mp4'},url:nextLink,
 });
 deepLibrary = false;
 unavailableUsenet = true;
 const partialSearch = await (await find('one',{title:'The Canyon Signal: Between the Pines',year:2024})).json();
 assert.equal(partialSearch.video.kind,'webdl');
 assert.deepEqual(await (await find('one',{title:'Absent fixture',year:2024})).json(),{video:null,reason:'incomplete'});
 unavailableUsenet = false;
 const fileSearch = await call('GET','one',undefined,'/api/stream/torbox?kind=webdl&q=between+pines');
 assert.deepEqual((await fileSearch.json()).videos,[{torrentId:33,fileId:0,title:'Canyon.Signal.Between.the.Pines.WEB-DL.2024.mp4',kind:'webdl'}]);
 const allFileSearch = await call('GET','one',undefined,'/api/stream/torbox?q=C%C3%A1nyon.');
 assert.deepEqual(await allFileSearch.json(),{videos:[
  {torrentId:90,fileId:9,title:'Canyon Fire.2019.mkv',kind:'usenet'},
  {torrentId:33,fileId:0,title:'Canyon.Signal.Between.the.Pines.WEB-DL.2024.mp4',kind:'webdl'},
 ],nextCursor:null});
 unavailableUsenet = true;
 const firstSearchPage = await call('GET','one',undefined,'/api/stream/torbox?kind=all&q=canyon');
 assert.deepEqual(await firstSearchPage.json(),{
  videos:[{torrentId:33,fileId:0,title:'Canyon.Signal.Between.the.Pines.WEB-DL.2024.mp4',kind:'webdl'}],
  nextCursor:'-,0,-',partial:true,
 });
 unavailableUsenet = false;
 const remainingSearchPage = await call('GET','one',undefined,'/api/stream/torbox?kind=all&q=canyon&cursor=-%2C0%2C-');
 assert.deepEqual(await remainingSearchPage.json(),{
  videos:[{torrentId:90,fileId:9,title:'Canyon Fire.2019.mkv',kind:'usenet'}],nextCursor:null,
 });
 assert.deepEqual(await (await call('GET','two',undefined,'/api/stream/torbox?kind=all&q=canyon')).json(),{
  videos:[],nextCursor:null,
 });
 assert.equal((await call('GET','one',undefined,'/api/stream/torbox?kind=all&q=canyon&cursor=-%2C10001%2C-')).status,400);
 assert.equal((await call('GET','one',undefined,'/api/stream/torbox?kind=all&q=...')).status,400);
 assert.equal((await call('GET','one',undefined,'/api/stream/torbox?kind=unknown')).status,400);
 assert.equal((await call('POST','two',{action:'play',torrentId:33,fileId:0,kind:'webdl'})).status,404);
 assert.deepEqual(await (await call('POST','one',{action:'play',torrentId:33,fileId:0,kind:'webdl'})).json(),{url:nextLink});

 const body = {title:'Authorized episode',torbox:{torrentId:33,fileId:0}};
 const add = (user,fields) => call('POST',user,fields,'/api/stream').then(response => response.json());
 const {item} = await add('one',body);
 assert.equal(item.url,'torbox:33:0');
 const {item:trackedWeb} = await add('one',{...body,torbox:{...body.torbox,kind:'webdl'}});
 assert.equal(trackedWeb.url,'torbox:webdl:33:0');
 assert.notEqual(trackedWeb.id,item.id);
 assert.equal((await add('one',body)).item.id,item.id);
 assert.notEqual((await add('two',body)).item.id,item.id);
 const direct = {title:'Existing series episode',catalogKey:'tmdb:tv:22:1:1',url:'https://media.test/video.mp4'};
 const {item:previous} = await add('one',direct);
 const {item:collision} = await add('one',{...body,catalogKey:direct.catalogKey});
 assert.equal(collision.id,previous.id);
 assert.equal(collision.url,direct.url);
 const linked = await add('one',{...body,catalogKey:'tmdb:tv:22:1:2'});
 assert.equal(linked.item.catalogKey,'tmdb:tv:22:1:2');
 assert.ok(!JSON.stringify(await (await call('GET','one',undefined,'/api/stream')).json()).includes('signature'));
});

test('Linux-style title matching distinguishes movies, editions, episodes and samples',async () => {
 const {torBoxPlaybackMatch:match} = await import('../lib/stream-playback-lookup.ts');
 const movie = {title:'The Thing',year:1982};
 assert.equal(match('[Group] The.Thing.1982.1080p.mp4','',movie),3);
 assert.equal(match('The.Thing.2011.1080p.mp4','',movie),0);
 assert.equal(match('The Thing 1982 trailer.mp4','',movie),0);
 assert.equal(match('The Thing 1982 sample 1080p.mp4','',movie),0);
 assert.equal(match('The Thing II.1982.mp4','',movie),0);
 const sequel = {title:'The Hunger Games: Sunrise on the Reaping',year:2026};
 assert.equal(match('[Group] [4K] Hunger.Games.Sunrise.On.The.Reaping.WEB-DL.2026.2160p.MKV','',sequel),3);
 assert.equal(match('Hunger Games Sunrise on the Reaping BluRay HEVC.mkv','',sequel),1);
 assert.equal(match('Sunrise.On.The.Reaping.2026.720p.mp4','',sequel),2);
 assert.equal(match('Sunrise.On.The.Reaping.2024.720p.mp4','',sequel),0);
 assert.equal(match('Hunger.Games.Mockingjay.2014.mp4','',sequel),0);
 assert.equal(match('Le.Fabuleux.Destin.D.Amelie.Poulain.2001.1080p.mp4','',{
  title:'Amélie',originalTitle:"Le Fabuleux Destin d'Amélie Poulain",year:2001,
 }),3);
 assert.equal(match('2001.A.Space.Odyssey.1968.mp4','',{title:'2001: A Space Odyssey',year:1968}),3);
 const episode = {title:'Fresh Series',year:2023,season:2,episode:3};
 assert.equal(match('Fresh.Series.2023.S02E03.1080p.webm','',episode),3);
 // Title-only episode names no longer count as exact: they need a year, provider ID or agreeing folder year.
 assert.equal(match('Fresh.Series.2x03.webm','',episode),1);
 assert.equal(match('S02E03.webm','Fresh.Series.S02',episode),1);
 assert.equal(match('S02E03.webm','Fresh.Series.2023.S02',episode),2);
 assert.equal(match('S02E03.webm','Other.Series.S02',episode),0);
 assert.equal(match('Fresh.Series.S02E03E04.webm','',episode),0);
 assert.equal(match('Fresh.Series.S02E03.S02E04.webm','',episode),0);
 assert.equal(match('Fresh.Series.S02.E03.2023.1080p.mkv','',episode),3);
 assert.equal(match('Fresh Series (2023)/Season 2/03.mkv','',episode),2);
 assert.equal(match('Fresh Series (2020)/Season 2/03.mkv','',episode),0);
 assert.equal(match('Amelie (2001).mkv','',{title:'Amélie',year:2001}),3);
 assert.equal(match('movie.mkv','The Thing 1982',movie,true),2);
 assert.equal(match('preview.mkv','The Thing 1982',movie,true),0);
 assert.equal(match('Fresh.Series.S02E04.webm','',episode),0);
 assert.equal(match('Fresh.Series.2020.S02E03.webm','',episode),0);
});
