import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {registerHooks} from 'node:module';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';

test('verified aliases preserve watchlist and progress across provider replacement and isolate accounts', async () => {
 const database = new DatabaseSync(':memory:');
 database.exec("PRAGMA foreign_keys=ON; CREATE TABLE orbit_users(id text PRIMARY KEY); INSERT INTO orbit_users VALUES('one'),('two');");
 for (const migration of ['0013_stream_items','0015_stream_catalog_link','0016_stream_catalog_unique','0017_stream_history','0018_stream_watchlist','0019_stream_identity_aliases']) {
  database.exec(readFileSync(new URL('../drizzle/' + migration + '.sql',import.meta.url),'utf8'));
 }
 let lookups = 0;
 const canonical = {id:51,title:'Canonical movie',type:'movie',imdbId:'tt1234567',poster:null,rating:null,genres:[]};
 const oldKey = 'manual:old:movie:original';
 const newKey = 'manual:new:movie:replacement';
 const oldWatchlist = {key:oldKey,title:'Original provider title',type:'movie'};
 database.prepare('INSERT INTO orbit_stream_watchlist(user_id,item_key,metadata,created_at) VALUES(?,?,?,?)')
  .run('one',oldKey,JSON.stringify(oldWatchlist),500);
 database.prepare('INSERT INTO orbit_stream_items(id,user_id,title,url,position,duration,updated_at,catalog_key) VALUES (?,?,?,?,?,?,?,?)')
  .run('old-stream','one',oldWatchlist.title,'https://media.example.net/fixture.mp4',24,100,500,oldKey);

 globalThis.orbitIdentityFixture = {database,find(request) {
  lookups++;
  const id = new URL(request.url).searchParams.get('imdb');
  if (id === 'tt7654321') return Response.json({items:[{...canonical,imdbId:id},{...canonical,id:53,imdbId:id}]});
  return Response.json({items:id === canonical.imdbId ? [canonical] : []});
 }};
 const moduleURL = source => 'data:text/javascript,' + encodeURIComponent(source);
 const resolver = registerHooks({resolve(specifier,context,next) {
  if (specifier === 'cloudflare:workers') return {url:moduleURL(`export const env={DB:{prepare(sql) {
   const statement=globalThis.orbitIdentityFixture.database.prepare(sql);
   return {bind(...args) {return {run:async()=>statement.run(...args),first:async()=>statement.get(...args),all:async()=>({results:statement.all(...args)})}}};
  }}};`),shortCircuit:true};
  if (specifier === '../../../../lib/accounts') return {url:moduleURL(`export const boundedJson=r=>r.json();
   export const session=async r=>r.headers.has('x-fixture-user')?{id:r.headers.get('x-fixture-user')}:null;
   export const sameOrigin=r=>r.headers.get('origin')===new URL(r.url).origin;`),shortCircuit:true};
  if (specifier === '../catalog/route') return {url:moduleURL('export const GET=r=>globalThis.orbitIdentityFixture.find(r);'),shortCircuit:true};
  if (/\/(?:stream-identity-aliases|stream-media-identity|stream-watchlist|stream-catalog)$/.test(specifier)) return next(specifier+'.ts',context);
  return next(specifier,context);
 }});

 try {
  const route = await import('../app/api/stream/identity/route.ts');
  const {equivalentIdentityKeys,presentAliasedWatchlist} = await import('../lib/stream-identity-aliases.ts');
  const call = (method,user,body,origin='https://orbit.example.net') => route[method](new Request('https://orbit.example.net/api/stream/identity',{
   method,headers:{origin,...(user ? {'x-fixture-user':user} : {})},body:body ? JSON.stringify(body) : undefined,
  }));
  const link = (aliasKey,imdbId=canonical.imdbId) => call('POST','one',{aliasKey,imdbId});
  assert.equal((await call('GET','')).status,401);
  assert.equal((await call('POST','one',{aliasKey:oldKey,imdbId:canonical.imdbId},'https://outside.example.net')).status,403);
  assert.equal((await link('tmdb:movie:51')).status,400);
  assert.equal((await link('manual:old:tv:wrong-type')).status,422);
  assert.equal((await link('manual:old:movie:ambiguous','tt7654321')).status,422);
  assert.equal((await link(oldKey)).status,201);
  assert.equal((await link(newKey)).status,201);
  const before = lookups;
  assert.equal((await link(newKey)).status,200);
  assert.equal((await link(newKey,'tt7654321')).status,409);
  assert.equal(lookups,before);
  const {aliases} = await call('GET','one').then(response => response.json());
  assert.deepEqual((await call('GET','two').then(response => response.json())).aliases,[]);
  const linked = equivalentIdentityKeys(newKey,aliases);
  assert.deepEqual(linked,['tmdb:movie:51',newKey,oldKey]);
  assert.deepEqual(equivalentIdentityKeys('manual:unverified:movie:same-title',aliases),['manual:unverified:movie:same-title']);
  const originalProgress = database.prepare('SELECT position,catalog_key FROM orbit_stream_items WHERE id=?').get('old-stream');
  assert.equal(originalProgress.position,24);
  assert.ok(linked.includes(originalProgress.catalog_key));
  const snapshot = database.prepare('SELECT item_key FROM orbit_stream_watchlist').get();
  assert.equal(snapshot.item_key,oldKey);
  assert.deepEqual(presentAliasedWatchlist([oldWatchlist,aliases[0].title],aliases).map(item => item.key),['tmdb:movie:51']);
 } finally {
  resolver.deregister();
  delete globalThis.orbitIdentityFixture;
  database.close();
 }
});
