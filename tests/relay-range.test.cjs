const {test, after} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const native = path.resolve(__dirname, '../linux-release/work/orbit-ui-native');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'orbit-range-'));
after(() => fs.rmSync(root, {recursive:true, force:true}));

for (const [name, dir] of Object.entries({
  overlay:path.resolve(__dirname, '../linux-overlay'),
  source:path.join(native, 'source'),
  baseline:path.join(native, 'baseline'),
})) {
  const folder = path.join(root, name);
  fs.mkdirSync(folder);
  for (const file of ['connector-video.cjs','connector-video-match.cjs','connector-source-offers.cjs','source-quality.cjs','vpn-guard.cjs']) {
    const src = fs.existsSync(path.join(dir,file)) ? path.join(dir,file) : path.join(native,'baseline',file);
    if (fs.existsSync(src)) fs.copyFileSync(src,path.join(folder,file));
  }
  const {openInput,createVideoWorker} = require(path.join(folder, 'connector-video.cjs'));
  async function fixture(t, upstream) {
    const input = await openInput('fixture', async (_, options) => upstream(options), new AbortController().signal);
    t.after(() => input.close());
    return {input, read:(range,method='GET') => fetch(input.url,{method,headers:range ? {Range:range} : {}})};
  }

  for (const [label,status,header] of [
    ['wrong start',206,'bytes 0-3/1000'],
    ['end beyond request',206,'bytes 100-104/1000'],
    ['end beyond file',206,'bytes 100-103/103'],
    ['reversed interval',206,'bytes 100-99/1000'],
    ['malformed',206,'invalid'],
    ['missing range',206,null],
    ['ignored nonzero offset',200,null],
    ['unsatisfiable',416,'bytes */100'],
  ]) test(name+' rejects '+label,async t => {
    const signals = [];
    const {input,read} = await fixture(t, options => {
      signals.push(options.signal);
      return new Response('oops',{status,headers:header ? {'Content-Range':header} : {}});
    });
    const response = await read('bytes=100-103');
    const reason = status === 416 ? 'range-unsatisfiable' : 'upstream-range-mismatch';
    assert.equal(response.status,status === 416 ? 416 : 502);
    assert.equal(await response.text(),'');
    assert.equal(input.failure,reason);
    assert.equal(response.headers.get('x-orbit-error'),reason);
    const repeat = await read('bytes=100-103');
    assert.equal(repeat.status,response.status);
    assert.equal(await repeat.text(),'');
    assert.equal(signals.length,1);
    assert.ok(signals[0].aborted);
  });

  for (const initial of ['HEAD','GET']) test(name+' pins size from '+initial,async t => {
    const {read,input} = await fixture(t, ({method,headers}) => {
      if (method === 'HEAD') return new Response(null,{headers:{'Content-Length':'1000'}});
      const first = headers.Range === 'bytes=0-3';
      return new Response('data',{status:206,headers:{'Content-Range':first ? 'bytes 0-3/1000' : 'bytes 100-103/999'}});
    });
    const first = await read(initial === 'HEAD' ? null : 'bytes=0-3',initial);
    assert.equal(first.status,initial === 'HEAD' ? 200 : 206);
    await first.arrayBuffer();
    const second = await read('bytes=100-103');
    assert.equal(second.status,502);
    assert.equal(await second.text(),'');
    assert.equal(input.failure,'upstream-range-mismatch');
  });

  test(name+' passes valid bounded and open-ended ranges',async t => {
    const {read,input} = await fixture(t, ({headers}) => {
      const start = headers.Range === 'bytes=100-103' ? 100 : 996;
      return new Response('data',{status:206,headers:{'Content-Range':'bytes '+start+'-'+(start+3)+'/1000','Content-Length':'4'}});
    });
    for (const range of ['bytes=100-103','bytes=996-']) {
      const response = await read(range);
      assert.equal(response.status,206);
      assert.equal(await response.text(),'data');
    }
    assert.equal(input.failure,undefined);
  });

  test(name+' rejects a conflicting content length',async t => {
    const {read} = await fixture(t,()=>new Response('oops!',{status:206,
      headers:{'Content-Range':'bytes 100-103/1000','Content-Length':'5'}}));
    const response = await read('bytes=100-103');
    assert.equal(response.status,502);
    assert.equal(await response.text(),'');
  });

  test(name+' accepts a short interval with an unknown total before size is known',async t => {
    const {read} = await fixture(t,()=>new Response('ok',{status:206,
      headers:{'Content-Range':'bytes 100-101/*'}}));
    const response = await read('bytes=100-103');
    assert.equal(response.status,206);
    assert.equal(await response.text(),'ok');
  });

  for (const status of [206,416]) test(name+' worker preserves '+status+' failure through FFprobe',
    {timeout:10000},async t => {
      const job = {id:require('node:crypto').randomUUID(),reference:{torrentId:1,fileId:2},
        source:'https://fixture.tb-cdn.io/dld/movie.mp4'};
      const failure = Promise.withResolvers();
      let calls = 0;
      const worker = createVideoWorker({
        ffprobe:'/usr/bin/ffprobe', getToken:async()=>'', fetchImpl:async()=>{
          calls++;
          return new Response('oops',{status,headers:{'Content-Range':'bytes 10-13/1000'}});
        },
        transport:{async control(request) {
          if (request.action==='claim') return {job};
          failure.resolve(request);
        }},
      });
      t.after(()=>worker.stop());
      worker.start();
      const result = await failure.promise;
      assert.equal(result.action,'fail');
      assert.equal(result.reason,status===416 ? 'range-unsatisfiable' : 'upstream-range-mismatch');
      assert.equal(calls,1);
    });

  test(name+' accepts full responses at offset zero',async t => {
    const {read} = await fixture(t,()=>new Response('data'));
    const response = await read('bytes=0-');
    assert.equal(response.status,200);
    assert.equal(await response.text(),'data');
  });
}
