const {test, after} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {randomUUID} = require('node:crypto');
const {getTorBoxVideoUrl, listTorBoxVideos} = require('../linux-release/web-legacy/lib/stream-torbox.ts');

const fixture = randomUUID();
const item = {id:42, download_finished:true, files:[{id:2,name:'Fixture Show 2026 S01E02.mp4'}]};
const lookup = {title:'Fixture Show',season:1,episode:2,year:2026,imdbId:'tt0123456'};
const signal = new AbortController().signal;
const link = 'https://fixture.torbox.app/movie.mp4';
const ok = data => Response.json({success:true, data});
const missing = () => Response.json({success:true, data:null}, {status:404});
const native = path.resolve(__dirname,'../linux-release/work/orbit-ui-native');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(),'orbit-myitem-'));
after(() => fs.rmSync(tmp,{recursive:true,force:true}));

// The overlay and release source inherit the matching module from the baseline.
for (const [name,dir] of Object.entries({
  baseline:path.join(native,'baseline'), source:path.join(native,'source'),
  overlay:path.resolve(__dirname,'../linux-overlay'),
})) {
  const folder = path.join(tmp,name);
  fs.mkdirSync(folder);
  for (const file of ['connector-video.cjs','connector-video-match.cjs','vpn-guard.cjs','connector-source-offers.cjs','source-quality.cjs']) {
    const source = fs.existsSync(path.join(dir,file)) ? path.join(dir,file) : path.join(native,'baseline',file);
    if (fs.existsSync(source)) fs.copyFileSync(source,path.join(folder,file));
  }
  const relay = require(path.join(folder,'connector-video.cjs'));
  const ref = {kind:'torrent',torrentId:42,fileId:2};

  test(name+' validates an owned object before signing',async () => {
    for (const [kind,group] of Object.entries({torrent:'torrents',usenet:'usenet',webdl:'webdl'})) {
      let count = 0;
      const fetch = async url => {
        if (++count === 2) {
          assert.equal(url.pathname,'/v1/api/'+group+'/requestdl');
          return ok(link);
        }
        assert.equal(url.pathname,'/v1/api/'+group+'/myitem');
        assert.deepEqual(Object.fromEntries(url.searchParams),{id:'42',files:'true',bypass_cache:'true'});
        return ok(item);
      };
      assert.equal(await relay.resolveOwnedFile({...ref,kind},fixture,fetch,signal),link);
      assert.equal(count,2);
    }
  });

  if (name !== 'baseline') {
    for (const field of ['is_infected','infected']) {
      for (const [label,value,blocked] of [
        ['absent',undefined,false],['null',null,false],['false',false,false],['true',true,true],
        ['string','false',true],['empty string','',true],['zero',0,true],['one',1,true],
        ['object',{},true],['array',[],true],
      ]) test(name+' 064 '+field+' '+label,async t => {
        const row = structuredClone(item);
        if (value !== undefined) (field === 'infected' ? row.files[0] : row)[field] = value;
        const logs = [];
        for (const method of ['log','info','warn','error','debug'])
          t.mock.method(console,method,(...args)=>logs.push(args));
        let signs = 0;
        const fetch = async url => {
          if (url.pathname.endsWith('/requestdl')) { signs++; return ok(link); }
          if (url.pathname.endsWith('/myitem')) return ok(row);
          return ok(url.pathname.includes('/torrents/') ? [row] : []);
        };
        const direct = () => relay.resolveOwnedFile(ref,fixture,fetch,signal);
        const quality = () => relay.readQualityFiles(42,lookup,fixture,fetch,signal);
        const title = () => relay.resolveOwnedTitle(lookup,fixture,fetch,signal,{quality:true});
        if (blocked) {
          for (const request of [direct,quality,title])
            await assert.rejects(request(),{reason:'source',problem:'unavailable'});
          assert.equal(signs,0);
        } else {
          assert.equal(await direct(),link);
          assert.equal(signs,1);
          for (const request of [quality,title]) {
            const rows = await request();
            assert.deepEqual(rows[0].reference,ref);
            assert.doesNotMatch(JSON.stringify(rows),/clean|virus.free|malware.free|safe to play/i);
          }
        }
        assert.doesNotMatch(JSON.stringify(logs),/clean|virus.free|malware.free|safe to play/i);
      });
    }

    test(name+' 064 malformed file flag does not block an allowed sibling',async () => {
      const row = {...item,files:[{...item.files[0],id:3,infected:0},item.files[0]]};
      const rows = await relay.readQualityFiles(42,lookup,fixture,async()=>ok(row),signal);
      assert.deepEqual(rows.map(file=>file.reference),[ref]);
    });

    test(name+' 064 conflicting duplicate file IDs fail closed in either order',async () => {
      const bad = {id:2,infected:'false'};
      for (const files of [[bad,item.files[0]],[item.files[0],bad]]) {
        const fetch = async url => {
          assert.ok(url.pathname.endsWith('/myitem'));
          return ok({...item,files});
        };
        await assert.rejects(relay.resolveOwnedFile(ref,fixture,fetch,signal),{problem:'unavailable'});
        await assert.rejects(relay.readQualityFiles(42,lookup,fixture,fetch,signal),{problem:'unavailable'});
      }
    });

    const infected = {...item,is_infected:true};
    const {createQualitySession} = require(path.join(folder,'source-quality.cjs'));
    for (const [kind,group] of Object.entries({torrent:'torrents',usenet:'usenet',webdl:'webdl'})) {
      test(name+' rechecks a saved '+kind+' quality pick before each signature',async () => {
        const clean = {...item,is_infected:false};
        let current = clean;
        let signs = 0;
        const checks = [];
        const fetch = async url => {
          if (url.pathname.endsWith('/requestdl')) { signs++; return ok(link); }
          if (url.pathname.endsWith('/mylist')) return ok(url.pathname.includes('/'+group+'/') ? [clean] : []);
          assert.equal(url.pathname,'/v1/api/'+group+'/myitem');
          checks.push(Object.fromEntries(url.searchParams));
          return current ? ok(current) : missing();
        };
        const session = createQualitySession({
          lookup,signal,maximum:0,stage:()=>{},discover:async()=>[],
          owned:()=>relay.resolveOwnedTitle(lookup,fixture,fetch,signal,{quality:true}),
          sign:reference=>relay.signOwnedFile(reference,fixture,fetch,signal),
        });
        const saved = await session.next();
        assert.equal(saved.id,kind+':42:2');
        assert.equal(signs,1);
        for (const stale of [infected,null,{...clean,files:[]}]) {
          current = stale;
          const failure = await session.choose(saved.id).then(()=>null,error=>error);
          assert.equal(signs,1,'stale selection reached signing');
          assert.equal(failure?.problem,'unavailable');
        }
        current = clean;
        assert.equal((await session.choose(saved.id)).id,saved.id);
        assert.equal(signs,2);
        assert.deepEqual(checks,Array(5).fill({id:'42',files:'true',bypass_cache:'true'}));
      });
    }

    for (const route of ['reference','title','quality']) {
      test(name+' blocks infected downloads with clean files before signing by '+route,async () => {
        let signs = 0;
        const fetch = async url => {
          if (url.pathname.endsWith('/requestdl')) { signs++; return ok(link); }
          if (url.pathname.endsWith('/myitem')) return ok(infected);
          return ok(url.pathname.includes('/torrents/') ? [infected] : []);
        };
        const request = route === 'reference' ? relay.resolveOwnedFile(ref,fixture,fetch,signal)
          : route === 'quality' ? relay.readQualityFiles(42,lookup,fixture,fetch,signal)
          : relay.resolveOwnedTitle(lookup,fixture,fetch,signal);
        const failure = await request.then(() => null,error => error);
        assert.equal(signs,0);
        assert.equal(failure?.problem,'unavailable');
        assert.equal(failure.reason,'source');
      });
    }

    test(name+' an unrelated infected download does not mask a real miss or clean match',async () => {
      const unrelated = {...infected,id:17,files:[{id:2,name:'Other 2026 S01E02.mp4'}]};
      const resolve = rows => relay.resolveOwnedTitle(lookup,fixture,async url =>
        url.pathname.endsWith('/requestdl') ? ok(link) : ok(url.pathname.includes('/torrents/') ? rows : []),signal);
      await assert.rejects(resolve([unrelated]),{reason:'not-found'});
      assert.deepEqual((await resolve([unrelated,item])).reference,ref);
    });
  }

  test(name+' missing or malformed items never sign or report a search miss',async () => {
    for (const respond of [missing,()=>ok([item]),()=>ok({...item,id:7})]) {
      let calls = 0;
      await assert.rejects(relay.resolveOwnedFile(ref,fixture,async () => {
        calls++;
        return respond();
      },signal),{reason:'source'});
      assert.equal(calls,1);
    }
  });

  test(name+' keeps credentials, provider and network failures separate',async () => {
    const resolve = fetch => relay.resolveOwnedFile(ref,fixture,fetch,signal);
    await assert.rejects(relay.resolveOwnedFile(ref,'',missing,signal),{problem:'configuration'});
    await assert.rejects(resolve(missing),{problem:'unavailable'});
    await assert.rejects(resolve(async () => new Response(null,{status:401})),{problem:'credentials'});
    await assert.rejects(resolve(async () => new Response(null,{status:503})),{problem:'provider'});
    const offline = new Error('offline');
    await assert.rejects(resolve(async () => { throw offline; }),error => error === offline);
  });

  test(name+' paginates all libraries on mylist',async () => {
    const pages = [];
    await relay.searchOwnedVideos('fixture',undefined,fixture,async url => {
      pages.push([url.pathname,Object.fromEntries(url.searchParams)]);
      return ok([]);
    },signal);
    assert.equal(pages.length,3);
    for (const [route,query] of pages) {
      assert.match(route,/\/(torrents|usenet|webdl)\/mylist$/);
      assert.deepEqual(query,{offset:'0',limit:'50',files:'true',bypass_cache:'true'});
    }
  });

  if (name !== 'baseline') test(name+' quality lookup handles ready and pending items',async () => {
    const files = respond => relay.readQualityFiles(42,lookup,fixture,async url => {
      assert.equal(url.pathname,'/v1/api/torrents/myitem');
      return respond();
    },signal);
    assert.deepEqual((await files(()=>ok(item)))[0].reference,ref);
    assert.deepEqual(await files(missing),[]);
  });
}

test('web verifies one object and leaves pagination alone',async t => {
  const routes = [];
  t.mock.method(globalThis,'fetch',async url => {
    routes.push(url.pathname);
    if (url.pathname.endsWith('/requestdl')) return ok(link);
    if (url.pathname.endsWith('/myitem')) {
      assert.deepEqual(Object.fromEntries(url.searchParams),{id:'42',files:'true'});
      return ok(item);
    }
    assert.deepEqual(Object.fromEntries(url.searchParams),{offset:'50',limit:'50',files:'true'});
    return ok([item]);
  });
  assert.equal((await listTorBoxVideos(fixture,50)).videos.length,1);
  assert.equal(await getTorBoxVideoUrl(fixture,42,2),link);
  assert.deepEqual(routes,['mylist','myitem','requestdl'].map(route=>'/v1/api/torrents/'+route));
});

test('web distinguishes missing, malformed, credentials, configuration, outage and network',async t => {
  const {mock} = t.mock.method(globalThis,'fetch',missing);
  const read = () => getTorBoxVideoUrl(fixture,42,2);
  await assert.rejects(read(),/unavailable in your TorBox library/);
  await assert.rejects(getTorBoxVideoUrl('',42,2),/Connect TorBox/);
  for (const [respond,message] of [
    [()=>ok([item]),/invalid item/], [()=>ok({...item,id:7}),/invalid item/],
    [()=>new Response(null,{status:401}),/credentials/],
    [()=>new Response(null,{status:503}),/TorBox is unavailable/],
    [()=>{throw new Error('offline');},/reach TorBox/],
  ]) {
    mock.mockImplementation(respond);
    await assert.rejects(read(),message);
  }
});
