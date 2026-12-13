import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {test} from 'node:test';

const toDataUrl = source => 'data:text/javascript,'+encodeURIComponent(source);
const hook = registerHooks({resolve(specifier,context,next) {
 if (specifier === 'cloudflare:workers') return {url:toDataUrl('export const env=globalThis.orbitPersonFixture;'),shortCircuit:true};
 if (specifier.endsWith('/accounts')) return {url:toDataUrl(`
  export {boundedJson} from ${JSON.stringify(new URL('../lib/http-json.ts',import.meta.url).href)};
  export const session=async request => {
   const id=request.headers.get('x-orbit-fixture-user');return id ? {id} : null;
  }; `),shortCircuit:true};
 if (specifier.startsWith('.') && /\/(http-json|stream-torbox|stream-torbox-ref|stream-owner-keys|stream-person|stream-catalog|stream-tmdb|stream-playback-lookup)$/.test(specifier)) {
  return next(specifier+'.ts',context);
 }
 return next(specifier,context);
}});
globalThis.orbitPersonFixture = {};
const {normalizeStreamPerson,streamPersonId} = await import('../lib/stream-person.ts');

const payload = {id:47,name:' Orbit Actor ',biography:' Profile information ',profile_path:'/photo.jpg',
 known_for_department:'Acting',combined_credits:{cast:[
  {media_type:'movie',id:19,title:'Another Movie',popularity:1},
  {media_type:'tv',id:19,name:'Same Number Series',first_air_date:'2000-11-08'},
  {media_type:'movie',id:19,title:'Preferred Duplicate Label',popularity:5},
  {media_type:'movie',id:20,title:'Adult',adult:true},
  {media_type:'person',id:17,name:'Unrelated record'},
 ]}};

test('normalizes optional person data and distinct movie/TV credit identities',() => {
 const person = normalizeStreamPerson(payload,47);
 assert.deepEqual([person.name,person.biography,person.photo,person.department],['Orbit Actor','Profile information','/photo.jpg','Acting']);
 assert.deepEqual(person.credits.map(title => [title.type,title.id,title.title]),[
  ['movie',19,'Preferred Duplicate Label'],['tv',19,'Same Number Series'],
 ]);
 assert.equal(normalizeStreamPerson(payload,2),undefined);
 assert.equal(normalizeStreamPerson({...payload,adult:true},47),undefined);
 assert.equal(normalizeStreamPerson({...payload,profile_path:'https://example.com/pic.jpg'},47).photo,null);
 assert.equal(streamPersonId('47'),47);
 for (const value of ['0','47/movies','0047','9999999999',-1,null]) assert.equal(streamPersonId(value),undefined);
});

test('person route uses only the signed-in account key and fixed documented endpoint',async context => {
 const secret = 'ab'.repeat(32);
 globalThis.orbitPersonFixture.STREAM_CREDENTIAL_SECRET = secret;
 const {sealTorBoxToken} = await import('../lib/stream-torbox.ts');
 const sampleKey = 'person-fixture-credential';
 const stored = await sealTorBoxToken(sampleKey,'one:tmdb',secret);
 const accountKey = await sealTorBoxToken('0f'.repeat(16),'two:tmdb',secret);
 globalThis.orbitPersonFixture.DB = {prepare(sql) {
  return {bind(user) {return {first:async () => {
   assert.match(sql,/user_id=\?/);
   if (sql.includes("orbit_owner_claim")) return null;
   return user === 'one' ? {sealed_key:stored} : user === 'two' ? {sealed_key:accountKey} : null;
  }};}};
 }};
 const route = await import('../app/api/stream/person/route.ts');
 const requests = [];
 let response = () => Response.json(payload);
 context.mock.method(globalThis,'fetch',async (input,options) => {
  const url = new URL(input);
  assert.equal(url.origin,'https://api.themoviedb.org');
  assert.equal(url.pathname,'/3/person/47');
  assert.equal(url.searchParams.get('append_to_response'),'combined_credits');
  assert.equal(options.redirect,'manual');
  requests.push({key:url.searchParams.get('api_key'),auth:options.headers.get('Authorization')});
  return response();
 });
 const call = (user,query='47') => route.GET(new Request('https://orbit.test/api/stream/person?id='+encodeURIComponent(query),{
  headers:user ? {'x-orbit-fixture-user':user} : undefined,
 }));
 assert.equal((await call()).status,401);
 assert.equal((await call('one','https://unapproved.test')).status,400);
 assert.equal((await call('unknown')).status,409);
 assert.deepEqual(requests,[]);
 const person = await call('one');
 assert.equal(person.status,200);
 assert.equal(person.headers.get('cache-control'),'private, no-store');
 assert.doesNotMatch(await person.text(),new RegExp(sampleKey));
 assert.equal((await call('two')).status,200);
 assert.deepEqual(requests,[{key:null,auth:'Bearer '+sampleKey},{key:'0f'.repeat(16),auth:null}]);
 response = () => new Response(null,{status:429});
 assert.equal((await call('one')).status,429);
 response = () => new Response('a'.repeat(1024*1024+1));
 assert.equal((await call('one')).status,502);
});

test.after(() => {hook.deregister();delete globalThis.orbitPersonFixture;});
