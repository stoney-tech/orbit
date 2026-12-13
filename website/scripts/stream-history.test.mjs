import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {registerHooks} from 'node:module';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import {continueWatching, nextSavedEpisode, seasonBoundaryCandidates, streamHistoryGroup, verifySeasonBoundary} from '../lib/stream-history.ts';

const episode = (season, number, position, updatedAt, dismissed = 0) => ({
 id: `episode-${season}-${number}`, catalogKey: `tmdb:tv:5:${season}:${number}`,
 position, duration: 100, updatedAt, dismissed,
});

test('one series card uses the latest watched episode, without discarding the others', () => {
 const items = [episode(1,1,18,10), episode(1,2,55,20), episode(1,3,0,30)];
 assert.deepEqual(continueWatching(items).map(card => card.item.id), ['episode-1-2']);
 assert.equal(items[0].position,18);
});

test('a completed episode advances only to the immediate saved successor', () => {
 const previous = episode(1,1,18,10);
 const finished = episode(1,2,100,20);
 assert.deepEqual(continueWatching([previous,finished,episode(1,4,0,30),episode(2,1,0,40)]),[]);
 const successor = episode(1,3,0,30);
 const [card] = continueWatching([previous,finished,successor]);
 assert.equal(card.item,successor);
 assert.equal(card.latest,finished);
 assert.equal(card.nextEpisode,true);
});

test('cross-season continuation requires the verified final episode and released saved successor', () => {
 const last = episode(1,2,100,20);
 const next = episode(2,1,0,30);
 const items = [episode(1,1,48,10),last,next];
 const seasons = [{number:1,count:2},{number:2,count:8}];
 const today = '2026-11-27';
 const previous = [{number:1},{number:2}];
 const available = [{number:1,date:'2026-11-27'}];
 assert.deepEqual(seasonBoundaryCandidates(items),[last.catalogKey]);
 assert.deepEqual(continueWatching(items),[]);
 assert.equal(verifySeasonBoundary(last.catalogKey,seasons,previous,available,today),true);
 assert.equal(verifySeasonBoundary(last.catalogKey,seasons,[{number:1},{number:3}],available,today),false);
 assert.equal(verifySeasonBoundary(last.catalogKey,seasons,previous,[{number:1,date:'2026-11-28'}],today),false);
 assert.equal(verifySeasonBoundary(last.catalogKey,seasons,previous,[{number:1,date:'2025-02-30'}],today),false);
 assert.equal(verifySeasonBoundary(last.catalogKey,seasons,previous,[{number:1,date:null}],today),false);
 assert.equal(verifySeasonBoundary(last.catalogKey,[{number:1,count:3},seasons[1]],previous,available,today),false);
 assert.equal(verifySeasonBoundary(last.catalogKey,[seasons[0],{number:3,count:8}],previous,available,today),false);
 assert.equal(verifySeasonBoundary(last.catalogKey,seasons,previous,[...available,...available],today),false);
 const verified = new Set([last.catalogKey]);
 assert.equal(continueWatching(items,verified)[0].item,next);
 assert.deepEqual(continueWatching(items.slice(0,2),verified),[]);
 assert.equal(nextSavedEpisode(last,items,verified),next);
 const sameSeason = episode(1,3,37,15);
 assert.equal(nextSavedEpisode(last,[...items,sameSeason],verified),sameSeason);
 assert.deepEqual(seasonBoundaryCandidates([...items,sameSeason]),[]);
 assert.deepEqual(seasonBoundaryCandidates([last,episode(2,2,0,40)]),[]);
});

test('only the newest eligible activity or the active player requests season metadata', () => {
 const last = episode(1,2,100,20);
 const next = episode(2,1,0,30);
 const mostRecentlyWatched = episode(1,1,25,40);
 const items = [last,next,mostRecentlyWatched];
 assert.deepEqual(seasonBoundaryCandidates(items),[]);
 assert.deepEqual(seasonBoundaryCandidates(items,last),[last.catalogKey]);
 assert.deepEqual(seasonBoundaryCandidates([{...last,dismissed:1},next]),[]);
});

test('dismissal hides a group until newer playback and does not merge separate local titles', () => {
 const first = episode(1,1,28,10,1);
 const newest = episode(1,2,50,20,1);
 assert.equal(streamHistoryGroup(first),streamHistoryGroup(newest));
 assert.deepEqual(continueWatching([first,newest]),[]);
 const replay = {...first, updatedAt:30,dismissed:0};
 const local = {id:'local-video',position:19,duration:100,updatedAt:40};
 const movie = {...local,id:'finished-movie',catalogKey:'tmdb:movie:5',position:100};
 assert.deepEqual(continueWatching([replay,newest,local,movie]).map(card => card.item.id),['local-video','episode-1-1']);
});

test('stream route isolates accounts and rejects stale or dismissed sessions while preserving episode progress', async () => {
 const db = new DatabaseSync(':memory:');
 db.exec("PRAGMA foreign_keys=ON; CREATE TABLE orbit_users(id text PRIMARY KEY); INSERT INTO orbit_users VALUES('one'),('two');");
 db.exec(`CREATE TABLE uploaded_tracks(id TEXT PRIMARY KEY,title TEXT,owner_id TEXT,mime TEXT,status TEXT,visibility TEXT);`);
 for (const name of ['0013_stream_items','0015_stream_catalog_link','0016_stream_catalog_unique','0017_stream_history','0019_stream_identity_aliases']) {
  db.exec(readFileSync(new URL(`../drizzle/${name}.sql`,import.meta.url),'utf8'));
 }
 globalThis.orbitHistoryTestDB = {
  prepare(sql) {
   const statement = db.prepare(sql);
   return {bind(...args) {return {
    first: async () => statement.get(...args),
    all: async () => ({results:statement.all(...args)}),
    run: async () => ({meta:statement.run(...args)}),
   };}};
  },
 };
 const moduleURL = source => 'data:text/javascript,' + encodeURIComponent(source);
 const hook = registerHooks({resolve(specifier, context, next) {
  if (specifier === 'cloudflare:workers') {
   return {url:moduleURL('export const env={DB:globalThis.orbitHistoryTestDB};'),shortCircuit:true};
  }
  if (specifier.endsWith('/lib/accounts')) {
   return {url:moduleURL(`export const boundedJson=r=>r.json();
    export const session=async r=>r.headers.has('x-orbit-fixture-user')?{id:r.headers.get('x-orbit-fixture-user')}:null;
    export const rateLimit=async()=>true;
    export const sameOrigin=r=>r.headers.get('origin')===new URL(r.url).origin;`),shortCircuit:true};
  }
  if (specifier.startsWith('.') && /\/(stream-torbox-ref|stream-personal-video|stream-playback-lookup)$/.test(specifier)) {
   return next(specifier+'.ts',context);
  }
  return next(specifier, context);
 }});

 try {
  const route = await import('../app/api/stream/route.ts');
  function call(method, user, body, origin='https://orbit.test') {
   return route[method](new Request('https://orbit.test/api/stream', {
    method, headers:{origin,...(user ? {'x-orbit-fixture-user':user} : {})},
    body:body ? JSON.stringify(body) : undefined,
   }));
  }
  const add = (user, n) => call('POST',user,{title:`Episode ${n}`,url:'https://media.test/video.mp4',catalogKey:`tmdb:tv:5:1:${n}`}).then(response => response.json());
  const start = (user,id) => call('POST',user,{action:'start',id}).then(response => response.json());
  const save = (user,id,playbackSession,sequence,position) => call('PATCH',user,{id,playbackSession,sequence,position,duration:100});
  const list = user => call('GET',user).then(response => response.json()).then(body => body.items);

  assert.equal((await call('GET','')).status,401);
  assert.equal((await call('PATCH','one',{action:'dismiss'},'https://untrusted.test')).status,403);
  const {item:first} = await add('one',1);
  const {item:second} = await add('one',2);
  const {item:other} = await add('two',1);
  const {playbackSession:firstSession} = await start('one',first.id);
  const {playbackSession:otherSession} = await start('two',other.id);
  assert.equal((await save('one',first.id,firstSession,2,45)).status,204);
  assert.equal((await save('one',first.id,firstSession,1,10)).status,409);
  const {playbackSession:replacement} = await start('one',first.id);
  assert.equal((await save('one',first.id,firstSession,3,75)).status,409);
  assert.equal((await save('two',first.id,replacement,1,60)).status,409);
  assert.equal((await save('two',other.id,otherSession,1,12)).status,204);
  assert.equal((await call('PATCH','one',{action:'dismiss',id:second.id})).status,204);
  assert.equal((await save('one',first.id,replacement,1,60)).status,409);
  assert.equal((await list('one')).find(item => item.id === first.id).position,45);
  assert.ok((await list('one')).every(item => item.dismissed === 1));
  assert.equal((await list('two'))[0].dismissed,0);
  const {playbackSession:replay} = await start('one',first.id);
  assert.equal((await save('one',first.id,replay,1,100)).status,204);
  const rows = await list('one');
  assert.ok(rows.every(item => !Object.hasOwn(item,'playbackSession') && !Object.hasOwn(item,'playback_session')));
  assert.equal(continueWatching(rows)[0].item.id,second.id);
  assert.equal(continueWatching(rows)[0].nextEpisode,true);
  const priorKey = 'manual:former:movie:remote-id';
  const canonicalKey = 'tmdb:movie:692';
  await call('POST','one',{title:'Previous provider',url:'https://media.test/video.mp4',catalogKey:priorKey});
  await call('POST','one',{title:'Canonical entry',url:'https://media.test/other.mp4',catalogKey:canonicalKey});
  const prior = (await list('one')).find(item => item.catalogKey === priorKey);
  const canonical = (await list('one')).find(item => item.catalogKey === canonicalKey);
  db.prepare('INSERT INTO orbit_stream_identity_aliases VALUES (?,?,?,?,?)')
   .run('one',priorKey,canonicalKey,'tt0000692','{}');
  const {playbackSession:priorToken} = await start('one',prior.id);
  const {playbackSession:canonicalToken} = await start('one',canonical.id);
  assert.equal((await save('one',prior.id,priorToken,1,16)).status,204);
  assert.equal((await save('one',canonical.id,canonicalToken,1,25)).status,204);
  assert.equal((await call('PATCH','one',{action:'dismiss',id:prior.id})).status,204);
  const related = (await list('one')).filter(item => item.catalogKey === priorKey || item.catalogKey === canonicalKey);
  assert.equal(related.length,2);
  assert.ok(related.every(item => item.dismissed === 1 && item.position > 0));
  assert.equal((await save('one',canonical.id,canonicalToken,2,40)).status,409);
  const {playbackSession:newToken} = await start('one',prior.id);
  assert.equal((await save('one',prior.id,newToken,1,35)).status,204);
  const unified = continueWatching(await list('one'),new Set(),new Map([[priorKey,canonicalKey]]));
  assert.equal(unified.filter(card => [prior.id,canonical.id].includes(card.item.id)).length,1);
  assert.equal((await call('PATCH','two',{action:'clear-history',id:first.id})).status,404);
  assert.equal((await call('PATCH','one',{action:'clear-history',id:first.id})).status,204);
  assert.equal((await save('one',first.id,replay,2,85)).status,409);
  const cleared = (await list('one')).find(item => item.id === first.id);
  assert.deepEqual([cleared.position,cleared.duration,cleared.dismissed],[0,0,1]);
  assert.equal(cleared.url,'https://media.test/video.mp4');
  assert.equal((await list('two'))[0].position,12);

  const personal = await import('../app/api/stream/personal-video/route.ts');
  const {parsePersonalVideoReference} = await import('../lib/stream-personal-video.ts');
  const upload = (n,title,{owner='one',mime='video/mp4',status='ready',visibility='private'}={}) => {
   const id = 'u-d117fab7-c6dc-4ac5-87ea-' + String(n).padStart(12,'0');
   db.prepare('INSERT INTO uploaded_tracks VALUES (?,?,?,?,?,?)').run(id,title,owner,mime,status,visibility);
   return id;
  };
  const episodeTitle = 'Personal Feature 2024 S01E01 1080p';
  const personalId = upload(1,episodeTitle);
  upload(2,'Personal Feature 2024 S01E02 1080p');
  upload(3,'Personal Feature 2025 S01E01 1080p');
  upload(4,'Personal Feature 2024 S01E01 Sample');
  const otherId = upload(5,episodeTitle,{owner:'two',visibility:'public'});
  const audioId = upload(6,episodeTitle,{mime:'audio/mp4'});
  const pendingId = upload(7,episodeTitle,{status:'pending'});
  upload(8,'Private Premiere 2024 1080p');
  upload(9,'Private Premiere 2023 1080p');
  const lookup = {title:'Personal Feature',year:2024,season:1,episode:1};
  function resolveVideo(user,body={lookup},origin='https://orbit.test') {
   return personal.POST(new Request('https://orbit.test/api/stream/personal-video',{
    method:'POST',headers:{origin,...(user ? {'x-orbit-fixture-user':user} : {})},body:JSON.stringify(body),
   }));
  }
  assert.equal((await resolveVideo('')).status,401);
  assert.equal((await resolveVideo('one',{lookup},'https://untrusted.test')).status,403);
  assert.equal((await resolveVideo('one',{lookup:{title:'Personal Feature',episode:1}})).status,400);
  assert.deepEqual(await (await resolveVideo('one')).json(),{video:{id:personalId,title:episodeTitle}});
  assert.deepEqual(await (await resolveVideo('two')).json(),{video:{id:otherId,title:episodeTitle}});
  assert.deepEqual(await (await resolveVideo('one',{lookup:{title:'Personal Feature',year:2024}})).json(),{video:null});
  assert.equal((await (await resolveVideo('one',{lookup:{title:'Private Premiere',year:2024}})).json()).video.title,'Private Premiere 2024 1080p');
  assert.deepEqual(await (await resolveVideo('one',{lookup:{title:'Private Premiere',year:2025}})).json(),{video:null});
  const alternateId = upload(10,'Personal Feature 2024 S01E01 720p');
  assert.deepEqual(await (await resolveVideo('one')).json(),{video:null,reason:'ambiguous'});

  const linkedKey = 'tmdb:tv:662:1:1';
  const linkInput = {title:'Personal Feature S01E01',catalogKey:linkedKey};
  assert.equal((await call('POST','one',{...linkInput,personalId:'https://untrusted.test/movie.mp4'})).status,400);
  assert.equal((await call('POST','one',{...linkInput,personalId,url:'https://untrusted.test/movie.mp4'})).status,400);
  for (const unavailable of [otherId,audioId,pendingId]) {
   assert.equal((await call('POST','one',{...linkInput,personalId:unavailable})).status,404);
  }
  const {item:attached} = await (await call('POST','one',{...linkInput,personalId})).json();
  assert.equal(parsePersonalVideoReference(attached.url),personalId);
  assert.equal(parsePersonalVideoReference(attached.url+'\n'),null);
  assert.equal(parsePersonalVideoReference(attached.url+'?key=x'),null);
  assert.equal(parsePersonalVideoReference('https://orbit.test/api/media/'+personalId),null);
  const {playbackSession:personalSession} = await start('one',attached.id);
  assert.equal((await save('one',attached.id,personalSession,1,30)).status,204);
  const {item:relinked} = await (await call('POST','one',{...linkInput,personalId:alternateId})).json();
  assert.equal(relinked.id,attached.id);
  assert.equal(relinked.position,30);
  assert.equal(parsePersonalVideoReference(relinked.url),alternateId);
  assert.equal((await save('one',attached.id,personalSession,2,40)).status,409);
  const {item:unlinked} = await (await call('POST','one',{title:'Personal copy',personalId})).json();
  const {item:duplicate} = await (await call('POST','one',{title:'Repeated copy',personalId})).json();
  assert.equal(duplicate.id,unlinked.id);
 } finally {
  hook.deregister();
  delete globalThis.orbitHistoryTestDB;
  db.close();
 }
});

test('verified movie aliases display a single card, leaving the stored viewing records intact', () => {
 const alias = {id:'old-adapter',catalogKey:'manual:former:movie:old',position:14,duration:100,updatedAt:42};
 const canonical = {id:'current-adapter',catalogKey:'tmdb:movie:92',position:46,duration:100,updatedAt:90};
 const aliases = new Map([[alias.catalogKey,canonical.catalogKey]]);
 assert.deepEqual(continueWatching([alias,canonical],new Set(),aliases).map(entry => entry.item.id),[canonical.id]);
 assert.deepEqual(continueWatching([alias,{...canonical,dismissed:1}],new Set(),aliases),[]);
 assert.equal(alias.position,14);
});
