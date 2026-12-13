import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import test from 'node:test';

const lookup = registerHooks({resolve: (specifier,context,next) =>
 next(specifier === './browser-provider-response' ? specifier + '.ts' : specifier,context)});
const {createBrowserCatalogueSync} = await import('../lib/browser-catalogue-sync.ts');
const {BrowserProviderResponseError,providerRetryAt} = await import('../lib/browser-provider-response.ts');
lookup.deregister();

const provider = (id, overrides={}) => ({id,name:id,origin:'https://' + id + '.example.org',
 pageParameter:'page',queryParameter:'q',refreshMinutes:5,...overrides});
const item = (key,title=key) => ({key,title});

function harness(profiles,query='') {
 let time = 0;
 let timer;
 let state;
 const requests = [];
 const cooldowns = new Map();
 const service = createBrowserCatalogueSync({
  profiles,query,cooldowns,publish:next => {state=next;},now:()=>time,
  schedule:(task,delay)=>{timer={task,due:time+delay};},clearSchedule:()=>{timer=undefined;},
  transport:(profile,options)=>new Promise((resolve,reject)=>requests.push({profile,options,
   resolve:items=>resolve({items}),reject})),
 });
 return {service,requests,cooldowns,get state(){return state;},advance(ms) {
  const target = time+ms;
  while (timer?.due <= target) {
   const scheduled = timer;
   timer = undefined;
   time = scheduled.due;
   scheduled.task();
  }
  time = target;
 }};
}

const flush = ()=>new Promise(resolve=>setImmediate(resolve));

test('loads pages only on request, preserves priority and stops at a repeated page', async () => {
 const h = harness([provider('alpha'),provider('beta',{pageParameter:undefined})]);
 h.service.setVisible(true);
 assert.deepEqual(h.requests.map(request=>request.options.page),[1,undefined]);
 h.requests[1].resolve([item('beta-1')]);
 await flush();
 assert.deepEqual(h.state.items,[item('beta-1')]);
 h.requests[0].resolve([item('alpha-1')]);
 await flush();
 assert.deepEqual(h.state.items,[item('alpha-1'),item('beta-1')]);
 assert.equal(h.state.more,true);

 h.service.loadMore();
 assert.equal(h.requests[2].options.page,2);
 h.requests[2].resolve([item('alpha-1'),item('alpha-2')]);
 await flush();
 assert.deepEqual(h.state.items,[item('alpha-1'),item('alpha-2'),item('beta-1')]);
 h.service.loadMore();
 h.requests[3].resolve([item('alpha-2')]);
 await flush();
 assert.equal(h.state.more,false);
 h.service.dispose();
});

test('scheduled browse refresh uses a visible tab, keeps loaded titles, and cancels stale requests', async () => {
 const h = harness([provider('alpha'),provider('never',{refreshMinutes:0})]);
 h.service.setVisible(true);
 h.requests[0].resolve([item('old')]);
 h.requests[1].resolve([item('static')]);
 await flush();
 h.advance(4*60_000);
 h.service.setVisible(false);
 h.advance(2*60_000);
 assert.equal(h.requests.length,2);
 h.service.setVisible(true);
 assert.equal(h.requests.length,3);
 assert.deepEqual(h.state.items,[item('old'),item('static')]);
 h.service.setVisible(false);
 assert.equal(h.requests[2].options.signal.aborted,true);
 h.requests[2].resolve([item('cancelled')]);
 await flush();
 assert.deepEqual(h.state.items,[item('old'),item('static')]);
 h.service.setVisible(true);
 h.requests[3].resolve([item('new')]);
 await flush();
 assert.deepEqual(h.state.items,[item('new'),item('static')]);
 h.service.dispose();
});

test('backs off on rate limits and applies the cooldown to all configured profiles at that origin', async () => {
 const h = harness([provider('alpha'),provider('bridge',{origin:'https://alpha.example.org'}),provider('beta')],'needle');
 h.service.setVisible(true);
 h.advance(319);
 assert.equal(h.requests.length,0);
 h.advance(1);
 assert.equal(h.requests[0].options.query,'needle');
 h.requests[0].reject(new BrowserProviderResponseError('Rate limited.',429,60_320));
 h.requests[1].resolve([item('bridge-first')]);
 h.requests[2].resolve([item('beta-first')]);
 await flush();
 assert.match(h.state.errors[0],/alpha/);
 h.service.loadMore();
 assert.equal(h.requests.length,4);
 assert.equal(h.requests[3].profile.id,'beta');
 h.requests[3].resolve([]);
 await flush();
 h.advance(59_999);
 assert.equal(h.requests.length,4);
 h.advance(1);
 assert.equal(h.requests[4].profile.id,'alpha');
 h.requests[4].resolve([item('alpha-first')]);
 await flush();
 assert.equal(h.state.errors.length,0);
 h.advance(30*60_000);
 assert.equal(h.requests.length,5,'search results never refresh automatically');
 h.service.dispose();
});

test('Retry-After accepts decimal seconds and HTTP dates', () => {
 const now = Date.parse('2025-01-01T00:00:00Z');
 assert.equal(providerRetryAt('120',now),now+120_000);
 assert.equal(providerRetryAt('Wed, 01 Jan 2025 00:00:30 GMT',now),now+30_000);
 assert.equal(providerRetryAt(null,now),now+60_000);
 assert.equal(providerRetryAt('0',now),now+15_000);
});
