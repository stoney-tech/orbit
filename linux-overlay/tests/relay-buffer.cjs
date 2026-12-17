const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: sleep } = require('node:timers/promises');
const { performance } = require('node:perf_hooks');

const { createVideoWorker } = require(path.resolve(process.argv[2]));
const root = path.dirname(path.resolve(process.argv[2]));
const preview = process.argv[3] === '--baseline';
const duration = 192;
const cutoff = preview ? 16 : 180;
const job = {
  id: 'a49e5551-ca14-48df-9a02-fc495b09a79a',
  reference: { torrentId: 1, fileId: 2 },
  source: 'https://fixture.tb-cdn.io/dld/sample.mp4',
};

async function until(check, timeout) {
  const start = performance.now();
  while (performance.now() - start < timeout) {
    if (await check()) return;
    await sleep(100);
  }
  throw Error('Timed out waiting for the relay fixture');
}

async function main(folder) {
  const fixture = path.join(folder, 'fixture.mp4');
  execFileSync('/usr/bin/ffmpeg', [
    '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=160x90:rate=12',
    '-t', String(duration), '-an', '-c:v', 'libx264', '-preset', 'ultrafast', '-movflags', '+faststart', fixture,
  ]);
  const content = await fs.readFile(fixture);
  const started = performance.now();
  let claimed = false;
  let prepared = 0;
  let firstSegment;
  let lastSequence = -1;
  let finished = false;
  let failed;
  const transport = {
    async control(request) {
      if (request.action === 'claim' && !claimed) {
        claimed = true;
        return { job };
      }
      if (request.action === 'finish') finished = true;
      if (request.action === 'fail') failed = request.reason;
      return {};
    },
    async segment({sequence, duration: seconds, bytes}) {
      assert.equal(sequence, ++lastSequence);
      assert.equal(bytes[0], 0x47);
      prepared += seconds;
      firstSegment ??= performance.now() - started;
    },
  };
  const fresh = job.source + '.fresh';
  let lookups = 0, signs = 0, local = !preview;
  async function fetchImpl(target, options) {
    const url = new URL(target);
    if (url.pathname.endsWith('/myitem')) {
      lookups++;
      return Response.json({success:true,data:{id:1,download_finished:true,download_present:true,
        files:[{id:2,name:'sample.mp4'}]}});
    }
    if (url.pathname.endsWith('/requestdl')) {
      signs++;
      return Response.json({success:true,data:fresh});
    }
    assert.ok(url.href === (local ? fresh : job.source), 'unexpected relay source');
    const range = options.headers.Range;
    const start = range ? Number(/^bytes=(\d+)/.exec(range)?.[1]) : 0;
    assert.ok(Number.isSafeInteger(start));
    const headers = {'accept-ranges':'bytes','content-length':String(content.length-start)};
    if (range) headers['content-range'] = `bytes ${start}-${content.length-1}/${content.length}`;
    return new Response(options.method === 'HEAD' ? null : content.subarray(start), {
      status:range ? 206 : 200, headers,
    });
  }
  const spawnWorker = transport => createVideoWorker({
    transport, getToken:async()=> local ? 'fixture-key-for-local-tests' : '',
    ffmpeg:'/usr/bin/ffmpeg', ffprobe:'/usr/bin/ffprobe', fetchImpl, tempRoot:folder,
  });
  const relay = spawnWorker(transport);
  relay.start();
  try {
    await until(() => failed || prepared >= cutoff, preview ? 25_000 : 70_000);
    assert.equal(failed, undefined);
    const elapsed = (performance.now() - started) / 1000;
    console.log(`${preview ? 'Old' : 'Updated'} relay: first segment ${(firstSegment/1000).toFixed(1)}s, ${Math.round(prepared)}s uploaded in ${elapsed.toFixed(1)}s`);
    if (!preview) {
      assert.equal(lookups, 1);
      assert.equal(signs, 1);
      assert.ok(elapsed < 70);
      assert.ok(firstSegment < 5000);
      await until(() => failed || finished, 15_000);
      assert.equal(failed, undefined);
      assert.ok(Math.abs(prepared - duration) < 1);
    }
  } finally {
    await relay.stop();
  }
  if (preview) return;

  claimed = false;
  local = false; // Exercise the website-only path under slow upload.
  let blocked = false;
  let releaseUpload;
  let uploadCount = 0;
  let resumed = false;
  const slowRelay = spawnWorker({
    control: transport.control,
    async segment(_request, signal) {
      if (++uploadCount === 1) {
        await new Promise((resolve, reject) => {
          blocked = true;
          releaseUpload = resolve;
          signal.addEventListener('abort', () => reject(signal.reason), { once:true });
        });
      }
      if (uploadCount > 12) resumed = true;
    },
  });
  finished = false;
  slowRelay.start();
  try {
    async function pending() {
      const subfolder=(await fs.readdir(folder)).find(name=>name.startsWith('orbit-video-'));
      if (!subfolder) return 0;
      return (await fs.readdir(path.join(folder,subfolder))).filter(name=>name.endsWith('.ts')).length;
    }
    await until(async()=>blocked && await pending() >= 10, 15_000);
    await sleep(2500);
    assert.ok(await pending() <= 12, 'slow transport must pause the encoder');
    releaseUpload();
    await until(()=>failed || resumed, 10_000);
    assert.equal(failed, undefined);
    console.log('Slow upload bounded the pending queue; encoding resumed after it drained');
  } finally {
    await slowRelay.stop();
  }
  assert.deepEqual(await fs.readdir(folder), ['fixture.mp4']);
  assert.ok(await fs.stat(path.join(root,'connector-video-match.cjs')));
}

(async()=>{
  const folder=await fs.mkdtemp(path.join(os.tmpdir(),'orbit-relay-test-'));
  try { await main(folder); }
  finally { await fs.rm(folder,{recursive:true,force:true}); }
})().catch(error=>{console.error(error);process.exitCode=1;});
