import assert from 'node:assert/strict';
import test from 'node:test';
import {gibibyte,normalizeDownloadRetention,planDownloadEviction} from '../lib/stream-download-retention.ts';

const day = 86_400_000;
const now = 50*day;
const part = (key,size,lastModified) => ({key,size,lastModified});

test('expires interrupted files and then reclaims least recently written copies to meet the budget',() => {
 const copies = [part('recent',gibibyte/2,now),part('old',gibibyte/2,now-2*day),
  part('expired',gibibyte,now-7*day),part('middle',gibibyte/2,now-day)];
 assert.deepEqual(planDownloadEviction(copies,{limitGiB:1,days:7},now).map(entry => entry.key),['expired','old']);
 assert.equal(copies.length,4);
});

test('validates policy settings and supports explicit cleanup or disabling retained partials',() => {
 const copies = [part('first',1,now),part('second',2,now)];
 assert.deepEqual(normalizeDownloadRetention({limitGiB:0,days:30}),{limitGiB:0,days:30});
 assert.deepEqual(normalizeDownloadRetention({limitGiB:Infinity,days:-1}),{limitGiB:16,days:7});
 assert.deepEqual(planDownloadEviction(copies,{limitGiB:16,days:7},now,true),copies);
 assert.deepEqual(planDownloadEviction(copies,{limitGiB:0,days:7},now),copies);
});
