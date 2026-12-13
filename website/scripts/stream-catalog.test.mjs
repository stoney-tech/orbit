import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {registerHooks} from 'node:module';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import {imagePath,normalizeTitles,relatedTitles,titleBackdrop,titleKey,titleRelevance} from '../lib/stream-catalog.ts';

test('title details prefer a valid language-neutral backdrop to avoid repeating artwork text', () => {
 assert.equal(titleBackdrop([{iso_639_1:'en',file_path:'/title.jpg'},
  {iso_639_1:null,file_path:'https://untrusted.test/image.jpg'},
  {iso_639_1:null,file_path:'/clean.jpg'}],'/default.jpg'),'/clean.jpg');
 assert.equal(titleBackdrop([{iso_639_1:'en',file_path:'/title.jpg'}],'/default.jpg'),'/default.jpg');
 assert.equal(titleBackdrop(undefined,'/unsafe/path.jpg'),null);
});

const shared = {id:22,poster_path:'/image.jpg',genre_ids:[18],vote_average:8};
const movie = {...shared,title:'Night Garden',original_title:'夜の庭',release_date:'2025-02-18'};
const series = {...shared,name:'Night Garden',first_air_date:'2024-02-18'};

test('metadata normalization deduplicates only within compatible identities', () => {
 const [film] = normalizeTitles([movie,{...movie,title:'Conflicting duplicate'},{...movie,id:0},
  {...movie,id:99,adult:true},{...movie,id:100,title:''}], 'movie');
 const [show] = normalizeTitles([series], 'tv');
 assert.equal(film.title,'Night Garden');
 assert.equal(film.year,2025);
 assert.equal(show.year,2024);
 assert.notEqual(titleKey(film),titleKey(show));
 assert.equal(normalizeTitles([movie,movie], 'movie').length,1);
 assert.equal(imagePath('/path/../../secret.jpg'),null);
 assert.equal(imagePath('/javascript.html'),null);
 assert.throws(() => normalizeTitles({},'movie'));
});

test('local search tolerates common transpositions and recommendations omit seeds', () => {
 assert.equal(titleRelevance('Á Night Garden','a night garden'),3);
 assert.equal(titleRelevance('Night Garden','nigth gardne'),1);
 assert.equal(titleRelevance('Night Garden','unrelated'),0);
 const [film,second] = normalizeTitles([movie,{...movie,id:24,title:'River Garden'}],'movie');
 const [show] = normalizeTitles([series],'tv');
 assert.deepEqual(relatedTitles([film,second,show],[film]).map(titleKey),['movie:24','tv:22']);
});

test('watchlist uses additive account-scoped rows and survives a provider disconnect', async () => {
 const db = new DatabaseSync(':memory:');
 db.exec("PRAGMA foreign_keys=ON; CREATE TABLE orbit_users(id text PRIMARY KEY); INSERT INTO orbit_users VALUES('one'),('two');");
 db.exec(readFileSync(new URL('../drizzle/0018_stream_watchlist.sql',import.meta.url),'utf8'));
 globalThis.orbitCatalogFixtureDB = {
  prepare(sql) {
   const statement = db.prepare(sql);
   return {bind(...args){return {
    run:async () => ({meta:statement.run(...args)}),
    all:async () => ({results:statement.all(...args)}),
    first:async () => statement.get(...args),
   };}};
  },
 };
 const moduleURL = source => 'data:text/javascript,' + encodeURIComponent(source);
 const hook = registerHooks({resolve(specifier,context,next) {
  if (specifier === 'cloudflare:workers') return {url:moduleURL('export const env={DB:globalThis.orbitCatalogFixtureDB};'),shortCircuit:true};
  if (specifier.endsWith('/accounts')) return {url:moduleURL(`
   export const session=async r=>r.headers.has('x-test-user')?{id:r.headers.get('x-test-user')}:null;
   export const sameOrigin=r=>r.headers.get('origin')===new URL(r.url).origin;
   export const boundedJson=r=>r.json();
  `),shortCircuit:true};
  if (specifier.endsWith('/stream-watchlist') || specifier.endsWith('/stream-catalog')) return next(specifier+'.ts',context);
  return next(specifier,context);
 }});
 try {
  const route = await import('../app/api/stream/watchlist/route.ts');
  const call = (method,user,body,origin='https://orbit.test') => route[method](new Request('https://orbit.test/api/stream/watchlist',{
   method,headers:{origin,...(user ? {'x-test-user':user} : {})},body:body === undefined ? undefined : JSON.stringify(body),
  }));
  const title = {key:'manual:custom:movie:catalog-1',type:'movie',title:'Saved Title',poster:'https://irrelevant.test/p.png',
   token:'excluded',tmdbId:972};
  const get = async user => (await (await call('GET',user)).json()).items;
  assert.equal((await call('GET',null)).status,401);
  assert.equal((await call('PUT','one',title,'https://external.test')).status,403);
  assert.equal((await call('PUT','one',{...title,type:'tv'})).status,400);
  assert.equal((await call('PUT','one',title)).status,204);
  assert.equal((await call('PUT','one',title)).status,204);
  assert.deepEqual(await get('one'),[{key:title.key,type:title.type,title:title.title}]);
  assert.deepEqual(await get('two'),[]);
  assert.equal((await call('DELETE','two',{key:title.key})).status,204);
  assert.equal((await get('one')).length,1);
  assert.equal((await call('DELETE','one',{key:title.key})).status,204);
  assert.deepEqual(await get('one'),[]);
 } finally {
  hook.deregister();delete globalThis.orbitCatalogFixtureDB;db.close();
 }
});

test('normalizes regional services without importing logos or arbitrary links', async () => {
 const {normalizeAvailability} = await import('../lib/stream-catalog.ts');
 const offers = normalizeAvailability({
  US:{link:'https://www.themoviedb.org/movie/42/watch?locale=US',
   flatrate:[{provider_name:'Fixture One',logo_path:'/logo.png'},{provider_name:'Fixture One'}]},
  CA:{link:'https://unrelated.example/movie/42/watch',rent:[{provider_name:'Rent Fixture'}]},
  ZZ:{link:'https://www.themoviedb.org/movie/42/watch'},bad:{rent:[{provider_name:'Ignored'}]},
 });
 assert.deepEqual(offers,[
  {region:'CA',link:undefined,offers:[{type:'Rent',providers:['Rent Fixture']}]},
  {region:'US',link:'https://www.themoviedb.org/movie/42/watch?locale=US',offers:[{type:'Subscription',providers:['Fixture One']}]},
 ]);
});
