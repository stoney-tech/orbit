'use strict';
const assert=require('node:assert/strict');
const {test}=require('node:test');
const {EventEmitter}=require('node:events');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {setImmediate:turn}=require('node:timers/promises');
const root=process.env.ORBIT_DESKTOP_TEST_SOURCE||path.resolve(__dirname,'..');
const quality=require(path.join(root,'source-quality.cjs'));
const resolver=require(path.join(root,'connector-video.cjs'));
const title={title:'Fixture Show',year:2026,season:2,episode:7,position:31.125};
const token='fixture-private-only';
const row=(id,tag='1080p',cut='')=>({id,name:'Fixture Show 2026',download_finished:true,download_present:true,
 files:[{id:7,name:'Fixture Show 2026 S02E07.'+tag+cut+'.mkv',size:7000000+id}]});
const error={reason:'error',started:false,code:1};
async function settle(){for(let n=0;n<8;n++)await turn();}
function harness(t,rows=[row(1),row(2,'720p')]){
 const app=new EventEmitter(),opens=[],signals=[],reads=[],links=[],prompts=[],writes=[],queries=[],events=[];
 const state={rows,token,maximum:1080,read:x=>x,status:()=>200,pending:true};
 const api=async (url,opts)=>{
  assert.equal(url.protocol,'https:');
  assert.equal(url.hostname,'api.torbox.app');
  if(url.pathname.endsWith('/requestdl')){
   assert.equal(url.searchParams.get('token'),token);
   const id=Number(url.searchParams.get('torrent_id'));
   assert.equal(url.searchParams.get('file_id'),'7');links.push(id);
   const status=state.status(id);
   return Response.json({success:status===200,data:'https://fixture.tb-cdn.io/v/'+id},{status});
  }
  assert.equal(opts.headers.Authorization,'Bearer '+token);
  if(url.pathname.endsWith('/mylist'))return Response.json({success:true,data:url.pathname.includes('/torrents/')?rows:[]});
  assert.ok(url.pathname.endsWith('/myitem'));
  assert.equal(url.searchParams.get('bypass_cache'),'true');
  const id=Number(url.searchParams.get('id'));reads.push(id);
  return Response.json({success:true,data:await state.read(structuredClone(rows.find(r=>r.id===id)))});
 };
 const createQualitySession=opts=>quality.createQualitySession({...opts,
  discover:async()=>{queries.push(true);return state.pending?[{hash:'fixture',name:'Fixture Show 2026 S02E07.1080p',source:'Fixture'}]:[];},
  associate:async hash=>{writes.push(hash);throw Error('unexpected new association');}
 });
 const mod={exports:{}};
 vm.runInNewContext(fs.readFileSync(path.join(root,'torrent-player.cjs'),'utf8'),{module:mod,__dirname:root,
  require:id=>id==='./source-quality.cjs'?{...quality,createQualitySession}:
   id==='node:child_process'?{spawn:()=>assert.fail('unexpected worker')}:require(id),
  setInterval,clearInterval,setImmediate,setTimeout,clearTimeout,AbortController,AbortSignal,URL},{filename:'torrent-player.cjs'});
 const player=mod.exports({app,torbox:{get:async()=>state.token},quality:{
   maximum:()=>state.maximum,match:resolver.torBoxPlaybackMatch,
   owned:(lookup,key,signal)=>resolver.resolveOwnedTitle(lookup,key,api,signal,{quality:true}),
   sign:(ref,key,signal,retry)=>resolver.signOwnedFile(ref,key,api,signal,retry),
  },pickFile:async labels=>{prompts.push(labels.length);return 0;},
  win:{isDestroyed:()=>false,webContents:{send:(_name,event)=>events.push(event)}},watchInterval:60000,
  mpv:{play:async options=>{opens.push(options);return {id:options.sourceInfo.id};},
   command:(id,action)=>{signals.push([id,action]);return true;}}});
 t.after(()=>app.emit('before-quit'));
 return {player,state,opens,reads,links,prompts,writes,queries,events,start:()=>player.play(title)};
}

test('startup error advances once to a ranked ready episode without expanding a better listing',async t=>{
 const h=harness(t);await h.start();
 const first=h.opens[0];
 first.onEvent({type:'pause',paused:true});
 first.onEvent({type:'progress',position:0,duration:600});
 first.onExit(error);first.onExit(error);await settle();
 assert.deepEqual(h.queries,[true]);assert.deepEqual(h.writes,[]);assert.deepEqual(h.prompts,[]);
 assert.deepEqual(h.links,[1,2]);assert.deepEqual(h.reads,[1,2]);
 assert.equal(h.opens[1].startPaused,true);assert.equal(h.opens[1].position,31.125);
 assert.equal(h.opens[1].playbackRelease,'torrent:2:7');
 assert.equal(await first.resolveSource('torrent:1:7'),null);
 h.opens[1].onExit(error);await settle();assert.equal(h.opens.length,2);assert.deepEqual(h.writes,[]);
});
test('source link expiry retries ready files only, global failures abort',async t=>{
 for(const status of [404,410,401,403,429,503]){
  const h=harness(t);h.state.status=id=>id===1?status:200;
  if(status===404||status===410){await h.start();assert.deepEqual(h.links,[1,2]);}
  else{await assert.rejects(h.start());assert.deepEqual(h.links,[1]);assert.equal(h.opens.length,0);}
  assert.deepEqual(h.writes,[]);assert.deepEqual(h.prompts,[]);
 }
});
test('fresh exact child, path, edition, size and permission checks precede signing',async t=>{
 for(const change of [
  item=>{item.files[0].name='Fixture Show 2026 S02E08.720p.mkv';},
  item=>{item.files[0].name='Fixture Show 2025 S02E07.720p.mkv';},
  item=>{item.files[0].name='Other Show 2026 S02E07.720p.mkv';},
  item=>{item.files[0].name='Fixture Show 2026 S02E07.720p.Extended.mkv';},
  item=>{item.files[0].name='Fixture Show 2026 S02E07.2160p.mkv';},
  item=>{item.files[0].size++;},
  item=>{item.files[0].id=8;},
  item=>{item.files.push({...item.files[0],name:'Other Show S01E02.mkv'});},
  item=>{item.files[0].infected=true;},
  item=>{item.airlocked=true;},
  item=>{item.download_present=false;},
  item=>{item.download_finished=false;},
 ]){
  const h=harness(t,[row(1),row(2,'720p'),row(3,'SD')]);
  h.state.read=item=>{if(item.id===2)change(item);return item;};
  await h.start();h.opens[0].onExit(error);await settle();
  assert.deepEqual(h.reads,[1,2,3]);assert.deepEqual(h.links,[1,3]);assert.deepEqual(h.writes,[]);assert.deepEqual(h.prompts,[]);
 }
});
test('account switch, lowered limit and cancellation block delayed handoff',async t=>{
 for(const stop of ['cancel','account','quality']){
  const h=harness(t);await h.start();
  h.state.read=item=>{
   if(stop==='cancel')h.player.cancel();
   if(stop==='account')h.state.token='different-synthetic-account';
   if(stop==='quality')h.state.maximum=576;
   return item;
  };
  h.opens[0].onExit(error);await settle();
  assert.deepEqual(h.links,[1]);assert.equal(h.opens.length,1);assert.deepEqual(h.writes,[]);
 }
});
test('manual source changes the edition pin, with no reprompt or return to earlier sources',async t=>{
 const h=harness(t,[row(1),row(2,'720p','.Extended'),row(3,'SD','.Extended'),row(4,'SD')]);
 await h.start();assert.deepEqual(h.prompts,[4]);
 const chosen=await h.opens[0].resolveSource('torrent:2:7');assert.equal(chosen.id,'torrent:2:7');
 h.opens[0].onExit(error);await settle();
 assert.deepEqual(h.links,[1,2,3]);assert.deepEqual(h.prompts,[4]);assert.deepEqual(h.writes,[]);
 assert.equal(h.opens[1].position,0);
});
test('unverified listing, incompatible cut, buffering, first frame, EOF and quit cannot start a retry',async t=>{
 for(const kind of ['no-ready','edition','buffering','first-frame','eof','quit','process']){
  const h=harness(t,kind==='no-ready'?[row(1)]:kind==='edition'?[row(1),row(2,'720p','.Extended')]:undefined);
  await h.start();const a=h.opens[0],before=h.prompts.length;
  if(kind==='first-frame'||kind==='buffering')a.onEvent({type:kind,buffering:true});
  if(kind!=='buffering')a.onExit(kind==='quit'||kind==='eof'?{reason:kind,started:true,code:0}:kind==='process'?{code:1,started:false}:error);
  await settle();assert.deepEqual(h.links,[1]);assert.equal(h.opens.length,1);assert.equal(h.prompts.length,before);assert.deepEqual(h.writes,[]);
 }
});

test('a late link cannot survive a disconnect, lowered cap or cancellation during signing',async t=>{
 for(const stop of ['account','quality','cancel']){
  const h=harness(t);await h.start();
  h.state.status=id=>{
   assert.equal(id,2);
   if(stop==='account')h.state.token='';
   if(stop==='quality')h.state.maximum=576;
   if(stop==='cancel')h.player.cancel();
   return 200;
  };
  h.opens[0].onExit(error);await settle();
  assert.deepEqual(h.links,[1,2]);assert.equal(h.opens.length,1);assert.deepEqual(h.writes,[]);
 }
});
