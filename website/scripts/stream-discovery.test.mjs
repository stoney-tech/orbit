import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {test} from 'node:test';
import {normalizeUpcomingSeries,normalizeWeeklyTrending,normalizeRankedSpotlight,upcomingPremiereWindow} from '../lib/stream-catalog.ts';

const movie = {id:4,media_type:'movie',title:'Night Garden',poster_path:'/poster.jpg',popularity:10};
const series = {id:4,media_type:'tv',name:'River Garden',poster_path:'/series.jpg',popularity:20};
const trailer = {site:'YouTube',type:'Trailer',official:true,key:'Nv123456789'};

test('weekly trending ranks eligible unique titles in provider order', () => {
 const items = normalizeWeeklyTrending([
  {media_type:'person',id:4,name:'Actor'},
  movie,{...movie,title:'Duplicate entry',popularity:999},series,
  {...movie,id:5,adult:true},{...series,id:6,name:''},null,
 ]);
 assert.deepEqual(items.map(item => [item.type,item.id,item.title]),[['movie',4,'Night Garden'],['tv',4,'River Garden']]);
 assert.deepEqual(normalizeWeeklyTrending([]),[]);
 assert.throws(() => normalizeWeeklyTrending({}));
});

test('upcoming premieres respect day bounds, valid air dates and provider identity', () => {
 const window = upcomingPremiereWindow(new Date('2028-01-30T23:58:00Z'));
 assert.deepEqual(window,{from:'2028-01-31',through:'2028-02-29'});
 const items = normalizeUpcomingSeries([
  {...series,id:30,first_air_date:'2028-02-29'},
  {...series,id:31,first_air_date:'2028-01-31'},
  {...series,id:31,first_air_date:'2028-02-15',name:'Duplicate'},
  {...series,id:35,first_air_date:'2028-02-00'},
  {...series,id:36,first_air_date:'2028-03-01'},
  {...series,id:37,first_air_date:'2028-01-30',next_episode_to_air:{air_date:'2028-02-12'}},
  {...series,id:38,first_air_date:null},
  {...series,id:39,first_air_date:'2028-02-20',adult:true},
 ],window);
 assert.deepEqual(items.map(item => [item.id,item.premiereDate]),[[31,'2028-01-31'],[30,'2028-02-29']]);
 assert.deepEqual(normalizeUpcomingSeries([{...series,first_air_date:'2027-02-29'}],
  {from:'2027-02-01',through:'2027-03-01'}),[]);
 assert.throws(() => normalizeUpcomingSeries(undefined,window));
});

test('ranked spotlight exposes a cast preview and only the verified trailer format', () => {
 const payload = {credits:{cast:[{name:' Lead A '},{name:'Lead A'},{name:0},{name:'Lead B'},{name:'Lead C'},{name:'Lead D'}]},
  videos:{results:[{...trailer,site:'Other'},{...trailer,official:false},{...trailer,key:'abc&next=wrong'},trailer]}};
 assert.deepEqual(normalizeRankedSpotlight(payload),{
  cast:['Lead A','Lead B','Lead C'],trailer:'https://www.youtube.com/watch?v=Nv123456789',
 });
 assert.deepEqual(normalizeRankedSpotlight(null),{cast:[],trailer:undefined});
});

test('catalogue feeds request only documented TMDB endpoints and fail independently', async () => {
 const originalFetch = globalThis.fetch;
 const source = value => ({url:'data:text/javascript,' + encodeURIComponent(value),shortCircuit:true});
 const hooks = registerHooks({resolve(specifier,context,next) {
  if (specifier === 'cloudflare:workers') return source(`
   export const env={DB:{prepare:()=>({bind:()=>({first:async()=>({sealed_key:'sealed'})})})},STREAM_CREDENTIAL_SECRET:'secret'};
  `);
  if (specifier.endsWith('/accounts')) return source(`
   export const session=async r=>r.headers.has('x-test-user')?{id:'fixture'}:null;
   export const boundedJson=r=>r.json();
  `);
  if (specifier.endsWith('/stream-torbox')) return source("export const openTorBoxToken=async()=> 'fixture-bearer';");
  if (specifier.endsWith('/stream-owner-keys')) return source('export const importOwnerStreamKeys=async()=>{};');
  if (specifier.endsWith('/stream-catalog') || specifier.endsWith('/stream-tmdb')) return next(specifier + '.ts',context);
  return next(specifier,context);
 }});
 const calls = [];
 const upcoming = upcomingPremiereWindow(new Date());
 let limitUpcoming = false;
 let connectionStatus = 200;
 globalThis.fetch = async (url,options) => {
  calls.push([url,options]);
  if (url.pathname === '/3/configuration') return new Response(JSON.stringify({images:{secure_base_url:'https://image.tmdb.org/t/p/'}}),{status:connectionStatus,headers:{Location:'https://unapproved.test/'}});
  if (url.pathname === '/3/trending/all/week') return Response.json({results:[movie,series]});
  if (url.pathname === '/3/discover/tv') return limitUpcoming ? Response.json({}, {status:429}) :
   Response.json({results:[{...series,first_air_date:upcoming.from}]});
  if (url.pathname === '/3/movie/4') return Response.json({credits:{cast:[{name:'Lead A'}]},videos:{results:[trailer]}});
  return Response.json({}, {status:404});
 };
 try {
  const {GET} = await import('../app/api/stream/catalog/route.ts');
  const request = (query,auth=true) => GET(new Request('https://orbit.test/api/stream/catalog?' + query,{
   headers:auth ? {'x-test-user':'fixture'} : {},
  }));
  assert.equal((await request('feed=upcoming',false)).status,401);
  assert.equal(calls.length,0);
  assert.equal((await (await request('feed=trending')).json()).items.length,2);
  assert.equal((await (await request('feed=upcoming')).json()).items[0].premiereDate,upcoming.from);
  assert.deepEqual(Object.fromEntries(calls[1][0].searchParams),{
   'first_air_date.gte':upcoming.from,'first_air_date.lte':upcoming.through,include_null_first_air_dates:'false',include_adult:'false',
  });
  assert.deepEqual(await (await request('feed=spotlight&type=movie&id=4')).json(),normalizeRankedSpotlight({
   credits:{cast:[{name:'Lead A'}]},videos:{results:[trailer]},
  }));
  assert.equal(calls[2][0].searchParams.get('append_to_response'),'credits,videos');
  assert.ok(calls.every(([url,options]) => url.origin === 'https://api.themoviedb.org' &&
   options.headers.get('Authorization') === 'Bearer fixture-bearer' && options.redirect === 'manual' && options.signal));
  assert.equal((await request('feed=connection',false)).status,401);
  assert.deepEqual(await (await request('feed=connection')).json(),{connected:true});
  connectionStatus=302;
  const previousCalls = calls.length;
  assert.equal((await request('feed=connection')).status,502);
  assert.equal(calls.length,previousCalls+1);
  connectionStatus=401;
  const refused=await request('feed=connection');
  assert.equal(refused.status,422);
  assert.match((await refused.json()).error,/rejected the saved key/);
  limitUpcoming = true;
  assert.equal((await request('feed=upcoming')).status,429);
  assert.equal((await request('feed=trending')).status,200);
 } finally {
  globalThis.fetch = originalFetch;
  hooks.deregister();
 }
});
