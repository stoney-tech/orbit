import test from 'node:test';
import assert from 'node:assert/strict';
import {authorizeBrowserProvider} from '../lib/browser-provider-oauth.ts';

const config = {
 origin:'https://issuer.catalogue-provider.com', verificationOrigin:'https://login.catalogue-provider.com',
 devicePath:'/oauth/device', tokenPath:'/oauth/token', clientId:'orbit-public-client', scope:'catalog.read',
};
const approvals = {issuer:config.origin,verification:config.verificationOrigin};
const code = {
 device_code:'sensitive-device-value',user_code:'ABCD-1234',verification_uri:config.verificationOrigin+'/activate',
 verification_uri_complete:config.verificationOrigin+'/activate?sensitive=sensitive-device-value',expires_in:300,
};
const json = (body,status=200,headers={}) => new Response(JSON.stringify(body),{
 status,headers:{'Content-Type':'application/json',...headers},
});

function fixture(responses,abortWhenSleeping) {
 let stamp = Date.UTC(2026,10,27);
 const requests = [];
 const waits = [];
 return {requests,waits,clock:{
  now:() => stamp,
  sleep:async (time,signal) => {
   waits.push(time);
   abortWhenSleeping?.();
   signal.throwIfAborted();
   stamp += time;
  },
  fetch:async (url,options) => {
   requests.push({url,options});
   const response = responses.shift();
   if (!response) throw Error('Fixture response missing.');
   return response;
  },
 }};
}

test('device OAuth negotiates one approved issuer, honors polling delays and drops supplied refresh tokens',async () => {
 const {clock,requests,waits} = fixture([
  json(code),
  json({error:'authorization_pending',error_description:'sensitive example'},400),
  json({error:'slow_down'},400),
  json({},429,{'Retry-After':'23'}),
  json({access_token:'active-Test-Token',token_type:'bEaReR',expires_in:60,refresh_token:'must-not-be-retained'}),
 ]);
 const prompts = [];
 const token = await authorizeBrowserProvider(config,approvals,new AbortController().signal,item => prompts.push(item),clock);
 assert.deepEqual(prompts.map(({url,code}) => ({url,code})),[{url:config.verificationOrigin+'/activate',code:'ABCD-1234'}]);
 assert.deepEqual(token,{token:'active-Test-Token',expiresAt:clock.now()+60_000});
 assert.deepEqual(waits,[5000,5000,10000,23000]);
 assert.equal(requests[0].url,config.origin+config.devicePath);
 assert.deepEqual(Object.fromEntries(requests[0].options.body),{client_id:'orbit-public-client',scope:'catalog.read'});
 assert.ok(requests.slice(1).every(request => request.url === config.origin+config.tokenPath));
 assert.deepEqual(Object.fromEntries(requests[1].options.body),{
  grant_type:'urn:ietf:params:oauth:grant-type:device_code',device_code:'sensitive-device-value',client_id:'orbit-public-client',
 });
 for (const {url,options} of requests) {
  assert.ok(!url.includes('sensitive-device-value'));
  assert.equal(options.method,'POST');
  assert.equal(options.mode,'cors');
  assert.equal(options.credentials,'omit');
  assert.equal(options.redirect,'error');
  assert.equal(options.referrerPolicy,'no-referrer');
  assert.equal(new Headers(options.headers).has('Authorization'),false);
 }
});

test('origin approval and endpoint validation precede requests',async () => {
 const {clock,requests} = fixture([]);
 const signal = new AbortController().signal;
 for (const unsafe of [
  {origin:'http://issuer.catalogue-provider.com'},
  {origin:'https://127.0.0.1'},
  {devicePath:'//other.provider.com/device'},
  {devicePath:'/oauth/../device'},
  {tokenPath:'/oauth/token?secret=bad'},
  {verificationOrigin:'https://example.com:8443'},
 ]) {
  await assert.rejects(authorizeBrowserProvider({...config,...unsafe},approvals,signal,() => {},clock));
 }
 await assert.rejects(authorizeBrowserProvider(config,{...approvals,verification:'https://other.provider.com'},signal,() => {},clock));
 assert.equal(requests.length,0);
});

test('unexpected verification URLs and oversized responses never reach token polling',async () => {
 for (const response of [
  json({...code,verification_uri:'https://other.provider.com/activate'}),
  json({...code,verification_uri:'https://person@login.catalogue-provider.com/activate'}),
  json({...code,verification_uri:config.verificationOrigin+'/activate#token=leak'}),
  json({...code,error_description:'x'.repeat(20_000)}),
 ]) {
  const {clock,requests} = fixture([response]);
  await assert.rejects(authorizeBrowserProvider(config,approvals,new AbortController().signal,() => {
   assert.fail('The invalid verification value should not reach the UI.');
  },clock));
  assert.equal(requests.length,1);
 }
});

test('terminal and cancelled grants stop polling without exposing upstream descriptions',async () => {
 const {clock,requests} = fixture([json(code),json({error:'access_denied',error_description:'private upstream error'},400)]);
 await assert.rejects(authorizeBrowserProvider(config,approvals,new AbortController().signal,() => {},clock),/declined/);
 assert.equal(requests.length,2);

 const abort = new AbortController();
 const cancelled = fixture([json(code)],() => abort.abort());
 await assert.rejects(authorizeBrowserProvider(config,approvals,abort.signal,() => {},cancelled.clock),{name:'AbortError'});
 assert.equal(cancelled.requests.length,1);

 const expired = fixture([json({...code,expires_in:3})]);
 await assert.rejects(authorizeBrowserProvider(config,approvals,new AbortController().signal,() => {},expired.clock),/expired/);
 assert.deepEqual(expired.waits,[3000]);
 assert.equal(expired.requests.length,1);
});
