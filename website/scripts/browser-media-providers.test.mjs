import {registerHooks} from 'node:module';
import test from 'node:test';
import assert from 'node:assert/strict';

const hooks = registerHooks({
 resolve(specifier, context, nextResolve) {
  return nextResolve(['./manual-media-provider','./media-provider-xml','./browser-provider-response'].includes(specifier) ? specifier + '.ts' : specifier,context);
 },
});
const providers = await import('../lib/browser-media-providers.ts');
hooks.deregister();

test('browser bearer connection uses exact approved origin and keeps credentials only in memory', async t => {
 const values = new Map();
 t.mock.method(globalThis,'fetch',async request => {
  assert.equal(request.url,'https://catalog.example.org/titles?q=hello');
  assert.equal(request.headers.get('Authorization'),'Bearer token-123');
  assert.equal(request.credentials,'omit');
  assert.equal(request.redirect,'error');
  return Response.json([{id:'1',title:'Title'}]);
 });
 Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{
  getItem:key => values.get(key),
  setItem:(key,value) => values.set(key,value),
 }});
 const browser = new EventTarget();
 browser.location = {origin:'https://orbitmedia.app'};
 globalThis.window = browser;
 t.after(() => {delete globalThis.window;delete globalThis.localStorage;});
 const mapping = {version:1,id:'test-api',name:'Test',origin:'https://catalog.example.org',
  path:'/titles',resultsPath:'',queryParameter:'q',auth:'bearer',mediaType:'movie',fields:{id:'id',title:'title'}};
 const saved = {...mapping,id:'saved-api',auth:'none'};
 providers.storeBrowserMediaProvider(saved,saved.origin);
 const previousStorage = [...values.entries()];
 assert.throws(() => providers.storeBrowserMediaProvider(mapping,'https://other.example.org','token-123'),/exact provider/);
 providers.storeBrowserMediaProvider(mapping,mapping.origin,'token-123');
 const profile = providers.readBrowserMediaProviders().find(entry => entry.id === mapping.id);
 assert.deepEqual([...values.entries()],previousStorage);
 assert.equal(JSON.stringify(profile).includes('token-123'),false);
 const result = await providers.fetchEnabledBrowserMediaProvider(profile,{query:'hello'});
 assert.equal(result.items[0].title,'Title');
 providers.setBrowserMediaProviderEnabled(profile,false);
 await assert.rejects(providers.fetchEnabledBrowserMediaProvider(profile,{query:'hello'}),/session has ended/);
 const paused = providers.readBrowserMediaProviders().find(entry => entry.id === mapping.id);
 assert.equal(paused.enabled,false);
 providers.setBrowserMediaProviderEnabled(paused,true);
 const resumed = providers.readBrowserMediaProviders().find(entry => entry.id === mapping.id);
 assert.equal(resumed.enabled,true);
 assert.equal((await providers.fetchEnabledBrowserMediaProvider(resumed,{query:'hello'})).items[0].title,'Title');
 providers.removeBrowserMediaProvider(mapping.id);
 assert.deepEqual(providers.readBrowserMediaProviders().map(entry => entry.id),[saved.id]);
 assert.deepEqual([...values.entries()],previousStorage);
});


test('OAuth expiry discards a provider token without calling the catalogue again', async t => {
 const browser = new EventTarget();
 browser.location = {origin:'https://orbitmedia.app'};
 Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{getItem:() => null}});
 globalThis.window = browser;
 const id = 'expiring-fixture';
 const profile = {version:1,id,name:'Device',origin:'https://catalog.example.org',path:'/titles',
  resultsPath:'',auth:'bearer',mediaType:'movie',fields:{id:'id',title:'title'}};
 const start = Date.now();
 const clock = t.mock.method(Date,'now',() => start);
 const request = t.mock.method(globalThis,'fetch',async () => assert.fail('Expired credentials must not reach fetch.'));
 t.after(() => {
  if (providers.readBrowserMediaProviders().some(value => value.id === id)) providers.removeBrowserMediaProvider(id);
  delete globalThis.window;
  delete globalThis.localStorage;
 });
 providers.storeBrowserMediaProvider(profile,profile.origin,'fixture-expired-token',start+60_000);
 const enabled = providers.readBrowserMediaProviders().find(value => value.id === id);
 assert.ok(enabled);
 clock.mock.mockImplementation(() => start+60_001);
 await assert.rejects(providers.fetchEnabledBrowserMediaProvider(enabled,{}),/expired/);
 assert.equal(providers.readBrowserMediaProviders().some(value => value.id === id),false);
 assert.equal(request.mock.calls.length,0);
});

test('provider health records safe observations and shares rate-limit timing with the approved origin only',async t => {
 const values = new Map();
 Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{getItem:key=>values.get(key),setItem:(key,value)=>values.set(key,value)}});
 globalThis.window = Object.assign(new EventTarget(),{location:{origin:'https://orbitmedia.app'}});
 const origin = 'https://health.example.org';
 const mapping = {version:1,id:'health-main',name:'Health test',origin,path:'/api',resultsPath:'',auth:'none',
  mediaType:'movie',queryParameter:'q',fields:{id:'id',title:'title'}};
 const alternate = {...mapping,id:'health-alternate',path:'/other'};
 const unrelated = {...mapping,id:'health-unrelated',origin:'https://other.example.org'};
 for (const profile of [mapping,alternate,unrelated]) providers.storeBrowserMediaProvider(profile,profile.origin);
 const [first,next,other] = providers.readBrowserMediaProviders();
 const stored = [...values.entries()];
 const start = Date.now();
 const clock = t.mock.method(Date,'now',() => start);
 t.after(() => {
  providers.browserProviderCooldowns.delete(origin);
  for (const profile of [first,next,other]) providers.removeBrowserMediaProvider(profile.id);
  delete globalThis.window;
  delete globalThis.localStorage;
 });
 let resolveOld;
 const transport = t.mock.method(globalThis,'fetch',request => {
  const url = new URL(request.url);
  if (url.searchParams.get('q') === 'older request') return new Promise(resolve => {resolveOld = resolve;});
  if (url.searchParams.get('q') === 'private fixture query') {
   return Promise.resolve(new Response('provider-private response',{status:429,headers:{'Retry-After':'90'}}));
  }
  return Promise.resolve(Response.json([]));
 });
 const old = providers.fetchEnabledBrowserMediaProvider(first,{query:'older request'});
 await assert.rejects(providers.fetchEnabledBrowserMediaProvider(first,{query:'private fixture query'}),/rate limit/);
 const report = providers.readBrowserProviderHealth(first);
 assert.equal(report.outcome,'failed');
 assert.equal(report.httpStatus,429);
 assert.equal(report.checkedAt,start);
 assert.ok(Number.isInteger(report.latencyMs) && report.latencyMs >= 0);
 assert.deepEqual(Object.keys(report).sort(),['checkedAt','httpStatus','latencyMs','outcome']);
 assert.equal(providers.browserProviderRetryAt(next.origin),start+90_000);
 await assert.rejects(providers.fetchBrowserMediaProvider(next,next.origin,{connectionTest:true}),/Wait for the provider/);
 assert.equal(transport.mock.calls.length,2);
 await providers.fetchEnabledBrowserMediaProvider(other,{});
 assert.equal(providers.readBrowserProviderHealth(other).outcome,'empty');
 resolveOld(Response.json([{id:'1',title:'An older response'}]));
 await old;
 assert.deepEqual(providers.readBrowserProviderHealth(first),report);
 assert.deepEqual([...values.entries()],stored,'diagnostics must stay out of browser storage');

 clock.mock.mockImplementation(() => start+90_001);
 const expired = providers.browserProviderRetryAt(origin);
 assert.equal(expired,undefined);
 await providers.fetchEnabledBrowserMediaProvider(next,{});
 assert.equal(providers.readBrowserProviderHealth(next).outcome,'empty');
 const changed = {...first,origin:'https://replacement.example.org'};
 assert.equal(providers.readBrowserProviderHealth(changed),undefined);
 providers.storeBrowserMediaProvider(changed,changed.origin);
 assert.equal(providers.readBrowserProviderHealth(first),undefined);
});

test('aborted requests and preview tokens for a replacement connection leave saved provider health intact',async t => {
 Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{getItem:() => null}});
 globalThis.window = Object.assign(new EventTarget(),{location:{origin:'https://orbitmedia.app'}});
 const mapping = {version:1,id:'observed-bearer',name:'Bearer health',origin:'https://other.example.org',
  path:'/catalog',resultsPath:'',auth:'bearer',mediaType:'movie',fields:{id:'id',title:'title'}};
 t.after(() => {
  if (providers.readBrowserMediaProviders().some(profile => profile.id === mapping.id)) providers.removeBrowserMediaProvider(mapping.id);
  delete globalThis.window;
  delete globalThis.localStorage;
 });
 const original = 'old-fixture-credential';
 const replacement = 'new-fixture-credential';
 providers.storeBrowserMediaProvider(mapping,mapping.origin,original);
 const [saved] = providers.readBrowserMediaProviders();
 const abort = new AbortController();
 t.mock.method(globalThis,'fetch',async request => {
  if (request.headers.get('Authorization') === 'Bearer ' + replacement) return new Response(null,{status:401});
  const items = abort.signal.aborted ? [] : [{id:'1',title:'Bearer fixture'}];
  return Response.json(items);
 });
 await providers.fetchEnabledBrowserMediaProvider(saved,{});
 const initial = providers.readBrowserProviderHealth(saved);
 assert.equal(initial.outcome,'connected');
 await assert.rejects(providers.fetchBrowserMediaProvider(saved,saved.origin,{connectionTest:true,bearerToken:replacement}),/refused/);
 assert.deepEqual(providers.readBrowserProviderHealth(saved),initial);
 const cancelled = providers.fetchEnabledBrowserMediaProvider(saved,{signal:abort.signal});
 abort.abort();
 await cancelled;
 assert.deepEqual(providers.readBrowserProviderHealth(saved),initial);
 providers.removeBrowserMediaProvider(mapping.id);
 assert.equal(providers.readBrowserProviderHealth(saved),undefined);
});
