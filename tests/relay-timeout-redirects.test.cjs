const {test,after} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const {randomUUID} = require('node:crypto');
const {setTimeout:sleep} = require('node:timers/promises');

const native=path.resolve(__dirname,'../linux-release/work/orbit-ui-native');
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'orbit-input-'));
after(()=>fs.rmSync(tmp,{recursive:true,force:true}));
const source='https://fixture.tb-cdn.io/dld/media.mp4';
const key=randomUUID();
const ref={kind:'torrent',torrentId:42,fileId:2};
const redirect=(status,location)=>new Response(null,{status,headers:location?{location}:{}});
const signal=new AbortController().signal;

for (const [name,dir] of Object.entries({
  overlay:path.resolve(__dirname,'../linux-overlay'),
  source:path.join(native,'source'),
  baseline:path.join(native,'baseline'),
})) {
  const folder=path.join(tmp,name);
  fs.mkdirSync(folder);
  for (const file of ['connector-video.cjs','connector-video-match.cjs','connector-source-offers.cjs','source-quality.cjs','vpn-guard.cjs']) {
    const src=fs.existsSync(path.join(dir,file))?path.join(dir,file):path.join(native,'baseline',file);
    if (fs.existsSync(src)) fs.copyFileSync(src,path.join(folder,file));
  }
  const {resolveOwnedFile,openInput,createVideoWorker}=require(path.join(folder,'connector-video.cjs'));
  test(name+' library transport errors omit the request target',async()=>{
    await assert.rejects(resolveOwnedFile(ref,key,async()=>{
      throw Error('GET /search?apikey='+key);
    },signal),error=>error.problem==='network' && !error.message.includes(key));
  });
  const sign=reply=>resolveOwnedFile(ref,key,async (url,options)=>{
    if (url.pathname.endsWith('/myitem')) return Response.json({success:true,
      data:{id:42,download_finished:true,files:[{id:2,name:'Movie.mp4'}]}});
    assert.equal(options.redirect,'manual');
    return reply(url);
  },signal);
  async function input(t,upstream,bodyTimeoutMs=150) {
    const proxy=await openInput(source,upstream,signal,{bodyTimeoutMs,token:key});
    t.after(()=>proxy.close());
    return proxy;
  }

  for (const status of [302,303,307,308]) test(name+' signs HTTP '+status,async()=>{
    assert.equal(await sign(()=>redirect(status,source)),source);
  });

  test(name+' rejects missing, malformed and untrusted signing locations',async()=>{
    for (const location of [null,'https://[','http://fixture.tb-cdn.io/file','https://untrusted.invalid/file']) {
      await assert.rejects(sign(()=>redirect(302,location)),{reason:'invalid-redirect-location'});
    }
  });

  test(name+' redacts signing exceptions, rejected locations and malformed JSON',async()=>{
    for (const reply of [
      url=>{throw Error('transport failed '+url.href);},
      url=>redirect(308,'https://untrusted.invalid/'+encodeURIComponent(url.href)),
      url=>new Response(url.href),
    ]) {
      await assert.rejects(sign(reply),error=>{
        const text=[error.message,error.stack,JSON.stringify(error)].join(' ');
        assert.ok(!text.includes(key) && !/https?:|token=|requestdl/i.test(text),'unsafe signing error');
        return true;
      });
    }
  });

  test(name+' follows five CDN redirects and preserves ranges without authorization headers',async t=>{
    let calls=0;
    const requests=[];
    const proxy=await input(t,async (_,options)=>{
      requests.push(options);
      if (++calls<=5) return redirect([302,303,307,308,302][calls-1],'/dld/hop'+calls);
      return new Response('data',{status:206,headers:{'Content-Range':'bytes 100-103/1000'}});
    });
    const response=await fetch(proxy.url,{headers:{Range:'bytes=100-103'}});
    assert.equal(response.status,206);
    assert.equal(await response.text(),'data');
    assert.equal(calls,6);
    for (const request of requests) {
      assert.equal(request.redirect,'manual');
      assert.equal(request.headers.Range,'bytes=100-103');
      assert.equal(request.headers.Authorization,undefined);
    }
  });

  for (const [label,location,limit,reason] of [
    ['loop',n=>n===1?'/dld/other':source,2,'redirect-limit'],
    ['sixth hop',n=>'/dld/hop'+n,6,'redirect-limit'],
    ['missing location',()=>null,1,'invalid-redirect-location'],
    ['foreign host',()=>'https://untrusted.invalid/file',1,'invalid-redirect-location'],
    ['credential replay',()=>'/dld/'+key,1,'invalid-redirect-location'],
  ]) test(name+' rejects CDN '+label,async t=>{
    let calls=0;
    const proxy=await input(t,async()=>redirect(302,location(++calls)));
    const response=await fetch(proxy.url);
    assert.equal(response.status,502);
    assert.equal(response.headers.get('location'),null);
    assert.equal(await response.text(),'');
    assert.equal(response.headers.get('x-orbit-error'),reason);
    assert.equal(proxy.failure,reason);
    assert.equal(calls,limit);
  });

  test(name+' mid-body stall aborts the request and releases the worker',{timeout:5000},async t=>{
    const result=Promise.withResolvers();
    const job={id:randomUUID(),reference:ref,source};
    let upstream,calls=0,cancelled=false;
    const worker=createVideoWorker({
      ffprobe:'/usr/bin/ffprobe',getToken:async()=>'',bodyTimeoutMs:100,
      fetchImpl:async (_,options)=>{
        calls++;
        upstream=options.signal;
        return new Response(new ReadableStream({
          start(controller){controller.enqueue(new Uint8Array(16));},
          cancel(){cancelled=true;},
        }),{status:206,headers:{'Content-Range':'bytes 0-999/1000'}});
      },
      transport:{async control(request){
        if (request.action==='claim') return {job};
        result.resolve(request);
      }},
    });
    t.after(()=>worker.stop());
    worker.start();
    const deadline=setTimeout(()=>result.reject(new Error('Worker did not report the stall')),2000);
    t.after(()=>clearTimeout(deadline));
    const outcome=await result.promise;
    assert.equal(outcome.action,'fail');
    assert.equal(outcome.reason,'upstream-stalled');
    assert.ok(upstream.aborted && cancelled);
    assert.equal(calls,1);
  });

  test(name+' steady body outlives inactivity interval',async t=>{
    let count=0;
    const proxy=await input(t,async()=>new Response(new ReadableStream({
      async pull(controller) {
        await sleep(40);
        controller.enqueue(new Uint8Array([++count]));
        if (count===8) controller.close();
      },
    })));
    const response=await fetch(proxy.url);
    assert.deepEqual([...new Uint8Array(await response.arrayBuffer())],[1,2,3,4,5,6,7,8]);
    assert.equal(proxy.failure,undefined);
  });

  test(name+' downstream pause longer than timeout resumes without a stall',{timeout:10000},async t=>{
    const chunk=new Uint8Array(64*1024);
    let sent=0;
    const proxy=await input(t,async()=>new Response(new ReadableStream({
      pull(controller) {
        controller.enqueue(chunk);
        if (++sent===256) controller.close();
      },
    })));
    const response=await new Promise((resolve,reject)=>http.get(proxy.url,resolve).on('error',reject));
    response.pause();
    await sleep(150);
    const pausedAt=sent;
    await sleep(350);
    assert.ok(pausedAt<256 && sent===pausedAt,'producer should be backpressured');
    assert.equal(proxy.failure,undefined);
    let received=0;
    for await (const bytes of response) received+=bytes.length;
    assert.equal(received,256*chunk.length);
    assert.equal(proxy.failure,undefined);
  });

  if (name==='baseline') continue; // Historical comparison fixture, not a shipped worker.
  for (const [label,change,expected] of [
    ['download flagged before claim',item=>{item.is_infected=true;},['lookup']],
    ['file flagged before claim',item=>{item.files[0].infected=true;},['lookup']],
    ['malformed download flag',item=>{item.is_infected=0;},['lookup']],
    ['malformed file flag',item=>{item.files[0].infected='false';},['lookup']],
    ['wrong download',item=>{item.id++;},['lookup']],
    ['wrong file',item=>{item.files[0].id++;},['lookup']],
    ['lookup outage',null,['lookup']],
    ['signing outage',null,['lookup','sign']],
    ['fresh link',null,['lookup','sign','fresh']],
    ['no local credentials',null,['supplied']],
  ]) test(name+' supplied source: '+label,{timeout:8000},async t=>{
    const item={id:ref.torrentId,download_finished:true,download_present:true,is_infected:false,
      files:[{id:ref.fileId,name:'Movie.mp4',infected:false}]};
    const job={id:randomUUID(),reference:ref,source};
    const fresh=source+'.new';
    const calls=[];
    const result=Promise.withResolvers();
    const worker=createVideoWorker({
      getToken:async()=>label==='no local credentials'?'':key,
      ffprobe:'/usr/bin/ffprobe',
      transport:{async control(request){
        if (request.action==='claim') {
          change?.(item);
          return {job};
        }
        result.resolve(request);
      }},
      async fetchImpl(target){
        const url=new URL(target);
        const params=url.searchParams;
        if (url.pathname==='/v1/api/torrents/myitem') {
          calls.push(params.get('id')==='42' && params.get('bypass_cache')==='true' &&
            params.get('files')==='true'?'lookup':'wrong lookup');
          return label==='lookup outage'?new Response(null,{status:503}):Response.json({success:true,data:item});
        }
        if (url.pathname==='/v1/api/torrents/requestdl') {
          calls.push(params.get('torrent_id')==='42' && params.get('file_id')==='2'?'sign':'wrong signing ID');
          return label==='signing outage'?new Response(null,{status:503}):Response.json({success:true,data:fresh});
        }
        // Stop at the CDN boundary. relay-buffer.cjs exercises successful encoding.
        calls.push(url.href===fresh?'fresh':url.href===source?'supplied':'unexpected');
        return new Response(null,{status:503});
      },
    });
    t.after(()=>worker.stop());
    worker.start();
    const outcome=await result.promise;
    assert.deepEqual(calls,expected);
    assert.equal(outcome.action,'fail');
    assert.equal(outcome.reason,'source');
  });
}
