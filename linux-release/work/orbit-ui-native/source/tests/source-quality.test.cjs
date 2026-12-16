const assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {test}=require('node:test');

const root=path.resolve(process.env.ORBIT_QUALITY_ASAR_FILES??path.join(__dirname,'..'));
const createPlayer=require(path.join(root,'torrent-player.cjs'));
const {createQualitySession}=require(path.join(root,'source-quality.cjs'));
const {readQualityFiles,resolveOwnedTitle,torBoxPlaybackMatch}=require(path.join(root,'connector-video.cjs'));
const openSettings=require(path.join(root,'mpv-settings.cjs'));
const token='orbit-test-fixture-key';
const subject={title:'Fixture Show',year:2026,imdbId:'tt0123456',season:1,episode:2};
const tag=(id,quality,options={})=>({id,quality,hash:id.toString(16).padStart(40,'0'),
 episode:2,fileEpisode:2,...options});
const filename=(episode,quality)=>['Fixture Show 2026 S01E0'+episode,quality].filter(Boolean).join('.')+'.mkv';
const row=(id,...names)=>({id,name:subject.title,download_finished:true,download_present:true,
 files:names.map((name,index)=>({id:index,name}))});
const inputCases=[
 {label:'account SD, later playable 1080p',releases:[tag(201,'1080p')],expect:201,posts:[201]},
 {label:'account SD, later playable 1080p and 4K',releases:[tag(201,'1080p'),tag(202,'2160p')],expect:202,posts:[202]},
 {label:'4K fails validation, 1080p plays',releases:[tag(201,'1080p'),tag(202,'2160p',{fail:true})],expect:201,posts:[202,201]},
 {label:'known SD remains when the higher file is wrong',releases:[tag(202,'2160p',{fileEpisode:3})],expect:44,posts:[202]},
 {label:'SD-only',releases:[],expect:44,posts:[]},
 {label:'exclude a higher wrong-episode cache entry',releases:[tag(202,'2160p',{episode:3,fileEpisode:3})],expect:44,posts:[]},
 {label:'strict 1080p maximum persists',maximum:1080,releases:[tag(201,'1080p'),tag(202,'2160p')],expect:201,posts:[201]},
 {label:'disabled external source',external:false,releases:[tag(202,'2160p')],expect:44,posts:[]},
 {label:'unknown basename stays unknown under an SD-looking path',accountName:'Season 1.SD/'+filename(2),releases:[],expect:44,posts:[],unknown:true},
 {label:'pack quality comes from the selected episode file',releases:[tag(202,'1080p',{pack:true})],expect:202,posts:[202]},
 {label:'cached Orion 4K with zero seeds beats seeded 1080p',orion:true,
  releases:[tag(201,'1080p',{seeders:200}),tag(202,'2160p',{seeders:0})],expect:202,posts:[202]},
 {label:'cached Orion 4K with unknown seeds beats seeded 1080p',orion:true,
  releases:[tag(201,'1080p',{seeders:200}),tag(202,'2160p')],expect:202,posts:[202]},
];

for(const scenario of inputCases)test(scenario.label,async t=>{
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'orbit-quality-fixture-'));
 const app=new EventEmitter();
 app.getPath=()=>directory;
 t.after(async()=>{app.emit('before-quit');await fs.rm(directory,{recursive:true,force:true});});
 const trace=path.join(directory,'requests.jsonl');
 const log=event=>fs.appendFile(trace,JSON.stringify(event)+'\n');
 const history=async()=> (await fs.readFile(trace,'utf8')).trim().split('\n').map(JSON.parse);
 const script=path.join(directory,'fixture_resolver.py');
 await fs.writeFile(script,`
import json
def event(*values):
    with open(${JSON.stringify(trace)}, 'a') as stream:
        stream.write(json.dumps(values) + '\\n')
class Cache:
    def __init__(self, path):
        pass
class OrionError(Exception):
    pass
def torbox_candidates(request, cache):
    event('account-search')
    return []
def orion_candidates(request, cache):
    if not request.get('orionCredentials',{}).get('token'):
        return []
    event('external')
    return releases('Orion')
def candidates(request, cache):
    if not request.get('indexer'):
        return []
    event('external')
    return releases('Custom source')
def releases(source):
    return [('urn:btih:' + r['hash'], {'title':r['listing'], **({'seeders':r['seeders']} if 'seeders' in r else {})}, source)
            for r in entries]
entries = json.loads(${JSON.stringify(JSON.stringify(scenario.releases.map(release=>({...release,
 listing:release.pack?'Fixture Show S01.2160p':filename(release.episode,release.quality).slice(0,-4),
 listedFile:filename(release.episode,release.quality)}))))})
`);
 await fs.writeFile(path.join(directory,'norbits_torbox.py'),`
import importlib.util, json
from pathlib import Path
spec = importlib.util.spec_from_file_location('fixture_resolver', Path(__file__).with_name('fixture_resolver.py'))
fixture = importlib.util.module_from_spec(spec)
spec.loader.exec_module(fixture)
def api(token, endpoint, *, query=None, body=None, content_type=None):
    if endpoint == 'checkcached':
        assert query == {'format': 'list', 'list_files': 'true'}
        hashes = json.loads(body)['hashes']
        fixture.event('cache', len(hashes))
        return [{'hash': r['hash'], 'files': [{'name': r['listedFile']}, {'name': 'Fixture Show S01E03.2160p.mkv'}]}
                for r in fixture.entries if r['hash'] in hashes]
    assert endpoint == 'createtorrent' and body['add_only_if_cached'] == 'true'
    found = next(r for r in fixture.entries if body['magnet'].endswith(r['hash']))
    fixture.event('associate', found['id'])
    return {'torrent_id': found['id']}
def multipart(values):
    return values, 'fixture'
`);
 openSettings(directory).set({sourceQualityMaximum:scenario.maximum??0});
 const settings=openSettings(directory);
 assert.equal(settings.get().sourceQualityMaximum,scenario.maximum??0);
 async function api(address,options){
  assert.equal(options.headers.Authorization,'Bearer '+token);
  const id=Number(address.searchParams.get('id'));
  if(id){
   await log(['files',id]);
   const release=scenario.releases.find(item=>item.id===id);
   assert.ok(release);
   return Response.json({success:true,data:row(id,filename(release.fileEpisode,release.quality))});
  }
  return Response.json({success:true,data:address.pathname.includes('/torrents/')?
   [row(44,scenario.accountName??filename(2,'SD'))]:[]});
 }
 const events=[];
 let playback;
 const player=createPlayer({app,scriptPath:script,torbox:{get:async()=>token},
  customSource:{get:async()=>scenario.external===false||scenario.orion?null:{url:'https://fixture.invalid/api'}},
  orion:{get:async()=>scenario.orion?{token:'fixture-orion-token'}:{}},
  win:{isDestroyed:()=>false,webContents:{send:(_channel,event)=>events.push(event)}},
  quality:{
   maximum:()=>settings.get().sourceQualityMaximum,
   owned:async(lookup,key,signal)=>{
    await log(['library']);
    return resolveOwnedTitle(lookup,key,api,signal,{quality:true});
   },
   files:(id,lookup,key,signal)=>readQualityFiles(id,lookup,key,api,signal),
   sign:async reference=>{
    await log(['sign',reference.torrentId,reference.fileId]);
    if(scenario.releases.some(entry=>entry.id===reference.torrentId&&entry.fail))throw Error('Fixture file unavailable');
    return 'https://fixture.invalid/video/'+reference.torrentId+'/'+reference.fileId;
   },
   match:torBoxPlaybackMatch,
  },
  mpv:{play:async options=>{playback=options;return {id:'player'};},
   command:()=>{playback.onExit({reason:'quit',started:true,code:0});return true;}},
 });
 const result=await player.play(subject);
 assert.equal(playback.url,'https://fixture.invalid/video/'+scenario.expect+'/0');
 if(scenario.orion)assert.equal(events.filter(event=>event.stage==='orion-query-window').length,1);
 assert.equal(playback.playbackRelease,'torrent:'+scenario.expect+':0');
 assert.equal(events.find(event=>event.stage==='selected').resolution,scenario.unknown?null:
  scenario.releases.find(entry=>entry.id===scenario.expect)?.quality??'SD');
 const before=await history();
 assert.deepEqual(before.slice(0,2),[['library'],['account-search']]);
 assert.equal(before.filter(item=>item[0]==='external').length,scenario.external===false?0:1);
 assert.ok(before.filter(item=>item[0]==='cache').length<=1);
 assert.deepEqual(before.filter(item=>item[0]==='associate').map(item=>item[1]),scenario.posts);
 assert.equal(playback.sources.some(item=>item.id==='torrent:44:0'),true);
 assert.deepEqual(await history(),before,'saved alternatives did not issue any requests');
 if(scenario.expect===202&&!scenario.releases[0].pack){
  const manual=await playback.resolveSource('torrent:44:0');
  assert.equal(manual.url,'https://fixture.invalid/video/44/0');
  assert.equal((await history()).filter(item=>item[0]==='external').length,1);
 }
 console.log(scenario.label,playback.playbackRelease,before);
 assert.equal(player.command(result.id,'stop'),true);
});

test('bounded discovery distinguishes empty, unavailable, unconfigured, and cache misses',async()=>{
 const cases=[
  [{candidates:[]},/No matching releases were found/],
  [{candidates:[],incomplete:true},/Couldn’t complete the search/],
  [{candidates:[],unconfigured:true},/No external source is configured/],
  [{candidates:[],cacheMiss:true},/No matching cached TorBox release/],
 ];
 for(const [result,message] of cases){
  let queries=0;
  const session=createQualitySession({lookup:subject,maximum:0,signal:new AbortController().signal,
   owned:async()=>[],discover:async()=>{queries++;return result;},stage:()=>{}});
  await assert.rejects(session.next(),message);
  assert.equal(await session.choose('not-a-saved-option'),null);
  assert.equal(queries,1);
 }
});

test('an exhausted media link budget emits a verification limit without retrying links',async()=>{
 const tried=[],stages=[];
 const session=createQualitySession({lookup:subject,maximum:0,signal:new AbortController().signal,
  owned:async()=>Array.from({length:9},(_,i)=>({reference:{kind:'torrent',torrentId:i+1,fileId:0},quality:'1080p',confidence:3})),
  discover:async()=>({candidates:[]}),stage:({stage})=>stages.push(stage),
  sign:async reference=>{tried.push(reference.torrentId);throw Error('fixture link expired');}});
 await assert.rejects(session.next(),/No matching cached TorBox release/);
 assert.deepEqual(tried,[1,2,3,4,5,6,7,8]);
 assert.ok(stages.includes('verification-limit'));
});

test('a partial account scan reports its limit and retains a ready SD file',async()=>{
 const signal=new AbortController().signal;
 const mock=async address=>{
  if(address.pathname.includes('/usenet/'))return Response.json({success:false},{status:503});
  const files=address.pathname.includes('/torrents/')?[row(44,filename(2,'SD'))]:[];
  return Response.json({success:true,data:files});
 };
 const owned=await resolveOwnedTitle(subject,token,mock,signal,{quality:true});
 assert.equal(owned.incomplete,true);
 assert.equal(owned.length,1);
 const stages=[];
 const session=createQualitySession({lookup:subject,maximum:0,signal,
  owned:async()=>owned,discover:async()=>({candidates:[]}),stage:event=>stages.push(event),
  sign:async reference=>'https://fixture.invalid/video/'+reference.torrentId+'/'+reference.fileId});
 assert.equal((await session.next()).id,'torrent:44:0');
 assert.ok(stages.some(event=>event.stage==='search-incomplete'&&event.source==='TorBox library'));
});

test('yearless titles need scoped selection and explicit conflicts never qualify',()=>{
 const movie={title:'Dune',year:2021};
 for(const name of ['Dunes.2021','Dune.2.2021','Dune.1984','Dune.2021.Part.2'])
  assert.equal(torBoxPlaybackMatch(name+'.mkv','',movie),0,name);
 assert.equal(torBoxPlaybackMatch('Dune.2021.mkv','',{title:'Dune'}),1);
 assert.equal(torBoxPlaybackMatch('Dune.1080p.mkv','',movie),1);
 assert.equal(torBoxPlaybackMatch('Fixture Show S01E02.mp4','',subject),1);
 assert.equal(torBoxPlaybackMatch('Dune.2021.mkv','',movie),3);
 assert.equal(torBoxPlaybackMatch('Dune.mkv','Dune (2021)',movie),2);
 assert.equal(torBoxPlaybackMatch('Dunes.mkv','Dune (2021)',movie,true),0);
 for(const name of ['Fixture Show 2025 S01E02','Fixture Show 2026 S02E02',
  'Fixture Show 2026 S01E03','Fixture Show 2026','Fixture Shows 2026 S01E02'])
  assert.equal(torBoxPlaybackMatch(name+'.mkv','',subject),0,name);
 assert.equal(torBoxPlaybackMatch('Fixture Show S01E02.mkv','Fixture Show (2026)',subject),2);
 assert.equal(torBoxPlaybackMatch('E02.mkv','Fixture Show (2026) Season 1',subject),2);
});

test('a unique yearless file signs but cannot replace a failed dated match',async()=>{
 for(const verified of [false,true]){
  const signed=[];
  const mock=async url=>{
   if(url.pathname.endsWith('/requestdl')){
    signed.push(url.searchParams.get('torrent_id'));
    return Response.json({success:false},{status:500});
   }
   return Response.json({success:true,data:url.pathname.includes('/torrents/')?
    [row(1,'Fixture Show S01E02.mp4'),...(verified?[row(2,filename(2,'SD'))]:[])]:[]});
  };
  await assert.rejects(resolveOwnedTitle(subject,token,mock,new AbortController().signal),
   {reason:'source'});
  assert.deepEqual(signed,verified?['2']:['1']);
 }
});

test('quality selection rejects weak owned and expanded references and preserves configuration errors',async()=>{
 const weak={reference:{kind:'torrent',torrentId:1,fileId:0},quality:'2160p',confidence:1};
 const base={lookup:subject,maximum:0,signal:new AbortController().signal,stage:()=>{},
  owned:async()=>[weak],discover:async()=>[],sign:async()=>assert.fail('unexpected signing')};
 await assert.rejects(createQualitySession(base).next(),{reason:'not-found'});
 const expanded=createQualitySession({...base,discover:async()=>[{hash:'a',name:'release',source:'fixture'}],
  match:()=>0,associate:async()=>1,files:async()=>[weak]});
 await assert.rejects(expanded.next(),{reason:'not-found'});
 for(const problem of ['configuration','credentials']){
  const failure=Object.assign(Error(problem),{reason:'credentials',problem});
  await assert.rejects(createQualitySession({...base,owned:async()=>{throw failure;}}).next(),{problem});
  await assert.rejects(createQualitySession({...base,owned:async()=>[{...weak,confidence:3}],
   sign:async()=>{throw failure;}}).next(),{problem});
 }
});

test('prepared episodes cannot cross series or remake years without a provider ID',async t=>{
 const app=new EventEmitter();
 t.after(()=>app.emit('before-quit'));
 let playback;
 const player=createPlayer({app,win:{isDestroyed:()=>true},torbox:{get:async()=>token},
  resolveOwned:async lookup=>({source:[lookup.title,lookup.year,lookup.episode].join('-')}),
  mpv:{play:async options=>{playback=options;return {id:'fixture'};}}});
 for(const [title,year,episode] of [['Orbit',2020,1],['Other',2020,2],['Other',2024,3]]){
  await player.play({title,year,season:1,episode});
  assert.equal(playback.url,[title,year,episode].join('-'));
  assert.equal(player.prepare({season:1,episode:episode+1}),true);
  playback.onExit({reason:'eof',started:true,code:0});
 }
});

test('missing configuration and rejected credentials remain actionable on repeat play',async t=>{
 const app=new EventEmitter();
 t.after(()=>app.emit('before-quit'));
 const win={isDestroyed:()=>true};
 const missing=createPlayer({app,win,quality:{maximum:()=>0}});
 const denied=createPlayer({app,win,torbox:{get:async()=>token},
  resolveOwned:async()=>{throw Object.assign(Error('Denied'),{reason:'credentials'});}});
 for(let i=0;i<2;i++){
  await assert.rejects(missing.play(subject),{problem:'configuration'});
  await assert.rejects(denied.play(subject),{reason:'credentials'});
 }
});

test('myitem distinguishes a ready wrong file from a pending item',async()=>{
 const files=data=>readQualityFiles(42,subject,token,async()=>Response.json({success:true,data},{status:data?200:404}),
  new AbortController().signal);
 await assert.rejects(files(row(42,filename(3,'SD'))),{reason:'not-found'});
 assert.deepEqual(await files(null),[]);
});

test('yearless selection prefers matching year to resolution and asks before signing remakes',async()=>{
 const title='Fresh Movie';
 async function select(lookup,names,answer){
  const events=[];
  const session=createQualitySession({lookup,maximum:0,signal:new AbortController().signal,stage:()=>{},
   owned:async()=>resolveOwnedTitle(lookup,token,async url=>Response.json({success:true,
    data:url.pathname.includes('/torrents/')?[row(42,...names)]:[]}),new AbortController().signal,{quality:true}),
   discover:async()=>[],pickFile:async labels=>{events.push(labels);return answer;},
   sign:async ref=>{events.push(ref.fileId);return 'fixture';}});
  if(answer===-1)await assert.rejects(session.next(),{reason:'choose-file'});
  else await session.next();
  return events;
 }
 const plain='Fresh.Movie.mp4', dated='Fresh.Movie.Group.2024.mp4', old='Fresh.Movie.1999.mp4';
 assert.deepEqual(await select({title,year:2024},[plain]),[0]);
 assert.deepEqual(await select({title,year:2024},['Fresh.Movie.2160p.mp4',dated,old]),[1]);
 assert.deepEqual(await select({title},[dated,old],1),[[dated,old],1]);
 assert.deepEqual(await select({title,year:2024,multipleYears:true},[plain],-1),[[plain]]);
 assert.deepEqual(await select(subject,['Fixture Show S01E02.mkv']),[0]);
 assert.deepEqual(await select({...subject,multipleYears:true},['Fixture Show tt0123456 S01E02.mkv']),[0]);
});

test('desktop sends only the chosen index back to the waiting Python resolver',async t=>{
 const app=new EventEmitter();
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'orbit-choice-'));
 t.after(async()=>{app.emit('before-quit');await fs.rm(directory,{recursive:true,force:true});});
 const scriptPath=path.join(directory,'choice.py');
 await fs.writeFile(scriptPath,`
import json,sys,signal
assert json.loads(sys.stdin.readline())['interactive']
print(json.dumps({'stage':'choose-file','files':['Film.1984.mkv','Film.2024.mkv']}),flush=True)
assert json.loads(sys.stdin.readline()) == 1
print(json.dumps({'release':'fixture'}),flush=True)
print(json.dumps({'provider':'torbox','url':'https://fixture.invalid/chosen'}),flush=True)
signal.pause()
`);
 let playback;
 const player=createPlayer({app,scriptPath,win:{isDestroyed:()=>true},
  pickFile:async files=>files.indexOf('Film.2024.mkv'),
  mpv:{play:async options=>{playback=options;return {id:'fixture'};}}});
 await player.play({title:'Film'});
 assert.equal(playback.url,'https://fixture.invalid/chosen');
 playback.onExit({reason:'quit',started:true,code:0});
});

test('the movie size boundary is supporting evidence only after title and year verification',async()=>{
 const lookup={title:'Fresh Movie',year:2026};
 const minimum=100*1024*1024;
 const {yearlessChoice}=require(path.join(root,'connector-video-match.cjs'));
 const small={filename:'Fresh.Movie.mp4',bytes:minimum-1};
 const large={filename:'Fresh.Movie.1080p.mkv',bytes:minimum};
 assert.equal(yearlessChoice([small],lookup,false),undefined);
 assert.equal(yearlessChoice([large],lookup,false),large);
 assert.equal(yearlessChoice([small,large],lookup,true),large);
 assert.equal(yearlessChoice([large],{...lookup,multipleYears:true},true),undefined);
 assert.equal(yearlessChoice([{...small,filename:'Fresh.Movie.2002.mp4'},
  {...large,filename:'Fresh.Movie.2026.mp4'}],{title:lookup.title},true),undefined);
 const item=row(42,'Fresh.Movie.2002.mp4');
 item.name='Fresh Movie (2026)';
 item.files[0].size=minimum;
 const files=target=>readQualityFiles(42,target,token,async()=>Response.json({success:true,data:item}),
  new AbortController().signal);
 await assert.rejects(files(lookup),{reason:'not-found'});
 assert.equal((await files({...lookup,year:2002}))[0].bytes,minimum);
});

test('numeric episode titles survive discovery and ranking without automatic signing', async () => {
 const {exactSourceCandidates}=require(path.join(root,'connector-source-offers.cjs'));
 const lookup={title:'Show',season:1,episode:1,year:1917};
 const name='Show.S01E01.1917.1080p', hash='b'.repeat(40);
 const offers=exactSourceCandidates([{hash,name}],lookup);
 assert.equal(offers[0].requiresChoice,true);
 const seen=[];
 const signal=new AbortController().signal;
 const mock=async url=>{
  if(url.pathname.endsWith('/requestdl'))seen.push('unexpected signing');
  return Response.json({success:true,data:url.pathname.includes('/torrents/')?[row(1,name+'.mkv')]:[]});
 };
 await assert.rejects(resolveOwnedTitle(lookup,token,mock,signal),{reason:'ambiguous'});
 for(const expanded of [false,true]){
  const session=createQualitySession({lookup,maximum:0,signal,stage:()=>{},
   owned:async()=>expanded?[]:resolveOwnedTitle(lookup,token,mock,signal,{quality:true}),
   discover:async()=>expanded?offers:[],associate:async()=>1,match:torBoxPlaybackMatch,
   files:async()=>[{reference:{kind:'torrent',torrentId:1,fileId:0},filename:'Show.S01E01.mkv',confidence:1}],
   pickFile:async()=>{seen.push('picker');return -1;},sign:async()=>seen.push('unexpected signing')});
  await assert.rejects(session.next(),{reason:'choose-file'});
 }
 assert.deepEqual(seen,['picker','picker']);
});
