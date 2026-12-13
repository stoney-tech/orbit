const assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {test}=require('node:test');
const {setTimeout:sleep}=require('node:timers/promises');
const torrentPlayer=require('../torrent-player.cjs');
const torboxDownloads=require('../torbox-downloads.cjs');

const media={id:'orbit-fixture',title:'Orbit private fixture',year:2026,season:2,episode:3,imdbId:'tt1234567'};

async function until(description,inspect){
 const deadline=Date.now()+5000;
 while(Date.now()<deadline){
  const result=await inspect();
  if(result)return result;
  await sleep(10);
 }
 assert.fail(description);
}

function alive(pid){
 try{process.kill(pid,0);return true;}catch(error){
  if(error.code==='ESRCH')return false;
  throw error;
 }
}

async function fixture(t,body){
 const folder=await fs.mkdtemp(path.join(os.tmpdir(),'orbit-provider-lifecycle-'));
 const script=path.join(folder,'resolver.py');
 const invocations=path.join(folder,'invocations');
 await fs.writeFile(script,`
import json, os, pathlib, signal, sys
request = json.loads(sys.stdin.readline())
assert request["torboxToken"] == "fixture-token"
with pathlib.Path(__file__).with_name("invocations").open("a") as trace:
    print(os.getpid(), file=trace)
${body}
`);
 const processes=async()=>{
  const rows=await fs.readFile(invocations,'utf8').catch(error=>{
   if(error.code==='ENOENT')return '';
   throw error;
  });
  return rows.trim().split('\n').filter(Boolean).map(Number);
 };
 const events=[];
 const app=Object.assign(new EventEmitter(),{getPath:()=>folder});
 const win={isDestroyed:()=>false,webContents:{send:(name,event)=>events.push([name,event])}};
 t.after(async()=>{
  app.emit('before-quit');
  for(const pid of await processes()){
   const command=await fs.readFile('/proc/'+pid+'/cmdline','utf8').catch(()=>null);
   if(command?.split('\0').includes(script))process.kill(pid,'SIGKILL');
  }
  await fs.rm(folder,{recursive:true,force:true});
 });
 return {app,win,events,processes,scriptPath:script,torbox:{get:async()=>'fixture-token'}};
}

test('quit invalidates pending Play and warm credential reads before they can start a worker',async t=>{
 const context=await fixture(t,'raise AssertionError("Resolver started while closing")');
 const credential=Promise.withResolvers();
 const player=torrentPlayer({...context,torbox:{get:()=>credential.promise},mpv:{
  play(){assert.fail('Shutdown must not hand off to mpv');}
 }});
 assert.equal(player.warm(media),true);
 const pending=player.play(media);
 context.app.emit('before-quit');
 credential.resolve('fixture-token');
 await assert.rejects(pending,/Playback cancelled/);
 await assert.rejects(player.play(media),/Playback cancelled/);
 assert.equal(player.warm(media),false);
 assert.equal(player.prepare({season:media.season,episode:media.episode+1}),false);
 assert.deepEqual(await context.processes(),[]);
});

test('quit reaps a running provider before a pending native-player handoff completes',async t=>{
 const context=await fixture(t,`
signal.signal(signal.SIGTERM, signal.SIG_IGN)
print(json.dumps({"release": "urn:btih:" + "a" * 40}), flush=True)
print(json.dumps({"provider": "torbox", "url": "https://orbit-fixture.invalid/control.mp4"}), flush=True)
signal.pause()
`);
 const nativeStarted=Promise.withResolvers(),nativeResult=Promise.withResolvers();
 const commands=[];
 const player=torrentPlayer({...context,mpv:{
  play(){nativeStarted.resolve();return nativeResult.promise;},
  command(...action){commands.push(action);}
 }});
 const opening=player.play(media);
 await nativeStarted.promise;
 const [pid]=await context.processes();
 assert.ok(alive(pid));
 context.app.emit('before-quit');
 nativeResult.resolve({id:'fixture-player'});
 await assert.rejects(opening,/Playback cancelled/);
 await until('Python resolver remained after quit',()=>!alive(pid));
 assert.deepEqual(commands,[['fixture-player','stop']]);
});

test('a malformed download record is terminal and cannot crash the process or publish late success',async t=>{
 const context=await fixture(t,`
print('null', flush=True)
print(json.dumps({"stage":"torbox-complete"}), flush=True)
signal.pause()
`);
 const downloads=torboxDownloads(context);
 assert.equal(await downloads.start(media),true);
 const error=await until('No malformed reply outcome',()=>downloads.list().find(event=>event.stage==='error'));
 assert.match(error.message,/invalid download update/);
 const [pid]=await context.processes();
 await until('Malformed worker was left running',()=>!alive(pid));
 assert.deepEqual(context.events.map(([,event])=>event.stage),['searching','error']);
});

test('concurrent queue commands reserve the same episode before the first credential read finishes',async t=>{
 const context=await fixture(t,`
print(json.dumps({"stage":"search","source":"TorBox"}), flush=True)
print(json.dumps({"stage":"torbox-queued"}), flush=True)
print(json.dumps({"stage":"torbox-download","percent":65,"state":"downloading"}), flush=True)
print(json.dumps({"stage":"torbox-complete"}), flush=True)
`);
 const credential=Promise.withResolvers();
 const downloads=torboxDownloads({...context,torbox:{get:()=>credential.promise}});
 const first=downloads.start(media);
 await assert.rejects(downloads.start(media),/already being downloaded/);
 credential.resolve('fixture-token');
 assert.equal(await first,true);
 await until('No completed job',()=>downloads.list().find(event=>event.stage==='complete'));
 assert.deepEqual(context.events.map(([,event])=>event.stage),['searching','queued','downloading','complete']);
 const pids=await context.processes();
 assert.equal(pids.length,1);
 await until('Completed worker was left running',()=>!alive(pids[0]));
});

test('quit prevents a pending download credential read from starting a queue worker',async t=>{
 const context=await fixture(t,'raise AssertionError("Download started while closing")');
 const credential=Promise.withResolvers();
 const downloads=torboxDownloads({...context,customSource:{get:()=>credential.promise}});
 const pending=downloads.start(media);
 context.app.emit('before-quit');
 credential.resolve(null);
 await assert.rejects(pending,/Orbit is closing/);
 await assert.rejects(downloads.start(media),/Orbit is closing/);
 assert.deepEqual(downloads.list(),[]);
 assert.deepEqual(await context.processes(),[]);
});

test('silent download workers expire and a later quit reaps a worker that ignored TERM',async t=>{
 const context=await fixture(t,`
signal.signal(signal.SIGTERM, signal.SIG_IGN)
print(json.dumps({"stage":"torbox-queued"}), flush=True)
signal.pause()
`);
 const downloads=torboxDownloads({...context,silenceMs:250});
 assert.equal(await downloads.start(media),true);
 const error=await until('No timeout outcome',()=>downloads.list().find(event=>event.stage==='error'));
 assert.match(error.message,/Lost download progress/);
 const [pid]=await context.processes();
 assert.ok(alive(pid));
 context.app.emit('before-quit');
 await until('Unresponsive download worker was left running',()=>!alive(pid));
 assert.deepEqual(context.events.map(([,event])=>event.stage),['searching','queued','error']);
});
