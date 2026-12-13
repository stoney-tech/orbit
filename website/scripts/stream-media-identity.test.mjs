import assert from 'node:assert/strict';
import test from 'node:test';
import {buildStreamMediaIdentityIndex,normalizeStreamImdbId,resolveStreamMediaIdentity} from '../lib/stream-media-identity.ts';

const original = {key:'tmdb:movie:601',type:'movie',imdbId:'tt0123456',title:'One Title'};
const custom = {key:'custom:movie:source-a:22',type:'movie',imdbId:' TT0123456 ',title:'Alternate Name'};
const resolve = (candidate, records = [original]) => resolveStreamMediaIdentity(candidate,buildStreamMediaIdentityIndex(records));

test('matches normalized IMDb claims confirmed independently by a canonical adapter', () => {
 assert.deepEqual(resolve(custom,[original,original]),{status:'matched',key:original.key});
 assert.equal(normalizeStreamImdbId(' tt100000001 '),'tt100000001');
});

test('retains source keys for missing or unverified IDs even when titles match', () => {
 const unverified = {...custom,title:original.title};
 for (const imdbId of [undefined,'tt0777777','https://imdb.com/title/tt0123456','tt0000000']) {
  assert.deepEqual(resolve({...unverified,imdbId}),{status:'unverified',key:custom.key});
 }
 assert.deepEqual(resolve(custom,[]),{status:'unverified',key:custom.key});
});

test('rejects cross-kind claims and multiple canonical keys for the same external ID', () => {
 assert.deepEqual(resolve({...custom,type:'tv'}),{status:'ambiguous',key:custom.key});
 assert.deepEqual(resolve(custom,[original,{...original,key:'other:movie:81'}]),{status:'ambiguous',key:custom.key});
 assert.deepEqual(resolve(custom,[original,{...original,type:'tv'}]),{status:'ambiguous',key:custom.key});
});

test('invalidates every claim for a canonical key that reports inconsistent IMDb IDs', () => {
 const conflicting = {...original,imdbId:'tt0222222'};
 for (const candidate of [custom,{...custom,imdbId:conflicting.imdbId}]) {
  assert.deepEqual(resolve(candidate,[original,conflicting]),{status:'ambiguous',key:custom.key});
  assert.deepEqual(resolve(candidate,[conflicting,original]),{status:'ambiguous',key:custom.key});
 }
});
