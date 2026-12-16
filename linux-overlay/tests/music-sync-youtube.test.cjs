'use strict';

const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const {X509Certificate} = require('node:crypto');
const {once} = require('node:events');
const fs = require('node:fs');
const http = require('node:http');
const https = require('node:https');
const os = require('node:os');
const path = require('node:path');
const {DatabaseSync} = require('node:sqlite');
const {setTimeout: wait} = require('node:timers/promises');
const test = require('node:test');
const {createMediaServer} = require('../media-server.cjs');
const {musicSyncRoutes} = require('../music-sync-server.cjs');
const {musicSyncYoutube, youtubeJobsRoute} = require('../music-sync-youtube.cjs');

const desktopRoot = process.env.ORBIT_YOUTUBE_DESKTOP_SOURCE ||
 path.resolve(__dirname, '../../../orbit-ytdlp-desktop/app');
const {DeviceAuthorization} = require(path.join(desktopRoot,'device-auth.cjs'));
const {Library} = require(path.join(desktopRoot,'library-db.cjs'));
const {YoutubeLocal} = require(path.join(desktopRoot,'youtube-local.cjs'));

function makeClip(root) {
 const file = path.join(root,'fixture.mp4');
 execFileSync('ffmpeg', ['-v','error','-f','lavfi','-i','testsrc2=size=160x90:rate=24',
  '-f','lavfi','-i','sine=frequency=440:sample_rate=44100','-t','2','-c:v','libx264','-threads:v','1','-c:a','aac',file]);
 return fs.readFileSync(file);
}

function request(port, ca, route, {method='GET', token, body, headers={}}={}) {
 return new Promise((resolve,reject)=>{
  const payload = body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body);
  const req = https.request({
   hostname:'127.0.0.1', port, path:route, ca, method, signal:AbortSignal.timeout(5000),
   headers:{
    ...(token ? {Authorization:'Bearer '+token} : {}),
    ...(payload !== undefined ? {'Content-Type':'application/json','Content-Length':Buffer.byteLength(payload)} : {}),
    ...headers,
   },
  },res=>{
   const chunks=[];
   res.on('data',chunk=>chunks.push(chunk));
   res.on('error',reject);
   res.on('end',()=>{
    try{ resolve({status:res.statusCode, body:JSON.parse(Buffer.concat(chunks).toString()), headers:res.headers}); }
    catch(error){reject(error);}
   });
  });
  req.on('error',reject);
  req.end(payload);
 });
}

async function until(label, action, ms=25000) {
 const end = Date.now()+ms;
 while(Date.now()<end) {
  const result = await action();
  if(result) return result;
  await wait(160);
 }
 throw Error('Timed out waiting for '+label);
}

test('paired Music Sync queues only approved YouTube IDs and restores verified downloads', {timeout:65000}, async t=>{
 const profile = fs.mkdtempSync(path.join(os.tmpdir(),'orbit-youtube-contract-'));
 const music = path.join(profile,'Music'), videos = path.join(profile,'Videos');
 const audioFolder = path.join(music,'Orbit Downloads'), videoFolder = path.join(videos,'Orbit Downloads');
 const certFile = path.join(profile,'ca.pem'), keyFile = path.join(profile,'key.pem');
 execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-days','1',
  '-subj','/CN=Orbit local fixture','-addext','subjectAltName=IP:127.0.0.1','-out',certFile,'-keyout',keyFile],{stdio:'ignore'});
 const tls={cert:fs.readFileSync(certFile),key:fs.readFileSync(keyFile),minVersion:'TLSv1.2'};
 assert.ok(new X509Certificate(tls.cert).checkIP('127.0.0.1'));
 const clip = makeClip(profile);
 let mediaReads = 0;
 const source = http.createServer((req,res)=>{
  if(req.url !== '/fixture.mp4') { res.writeHead(404).end(); return; }
  if(req.method !== 'HEAD') mediaReads++;
  res.writeHead(200,{'Content-Type':'video/mp4','Content-Length':clip.length}).end(req.method==='HEAD'?undefined:clip);
 });
 source.listen(0,'127.0.0.1');
 await once(source,'listening');
 let activeService;
 t.after(async ()=>{
  await activeService?.stop();
  await new Promise((resolve,reject)=>source.close(error=>error?reject(error):resolve()));
  fs.rmSync(profile,{recursive:true,force:true});
 });

 let retryAttempts=0;
 class FixtureWorker extends YoutubeLocal {
  download(job,signal) {
   if(job.videoId==='orbitretry1'&&++retryAttempts===1) return Promise.reject(Error('Fixture unavailable'));
   return super.download(job,signal,'http://127.0.0.1:'+source.address().port+'/fixture.mp4');
  }
 }

 async function service({legacy=false}={}) {
  const library = new Library(path.join(profile,'library.sqlite'));
  const database = new DatabaseSync(path.join(profile,'devices.sqlite'));
  const authorization = new DeviceAuthorization(database);
  let worker;
  const jobs = musicSyncYoutube({database,audioFolder,videoFolder,createWorker:()=>
   worker=new FixtureWorker({profile,music,videos,library})});
  const sync = musicSyncRoutes(library,legacy?{}:{youtubeJobs:()=>jobs});
  const host = createMediaServer({host:'127.0.0.1',port:0,tls,authorization,musicSync:sync.route});
  const endpoint = await host.start();
  if(!legacy) jobs.resume();
  let stopped=false;
  return {
   jobs,library,authorization,get worker(){return worker;},
   request:(route,options)=>request(endpoint.port,tls.cert,route,options),
   async pair(name) {
    const {code}=authorization.start();
    const response=await this.request('/api/v1/pair/complete',{method:'POST',body:{code,name}});
    assert.equal(response.status,200);
    return response.body;
   },
   async stop(){
    if(stopped)return;
    stopped=true;
    jobs.shutdown();
    await host.stop();
    await Promise.allSettled([...worker?.active.values()||[]]);
    database.close();
    library.db.close();
   },
  };
 }
 const older = await service({legacy:true});
 activeService=older;
 const fire = await older.pair('Fixture Fire TV');
 assert.equal((await older.request(youtubeJobsRoute,{token:fire.token})).status,404);
 await older.stop();
 activeService=await service();
 const host=activeService;
 const other=await host.pair('Fixture Other TV');
 const route=opts=>host.request(youtubeJobsRoute,opts);
 assert.equal((await route()).status,401);
 assert.equal((await route({token:fire.token})).status,403);
 assert.equal((await host.request('/api/v1/music/tracks',{token:fire.token})).status,200);
 assert.equal(mediaReads,0);
 host.jobs.setGrant(fire.deviceId,true);
 const initial=await route({token:fire.token});
 assert.deepEqual(initial.body,{items:[],destinations:{audio:'Audio · Orbit Downloads',video:'Video · Orbit Downloads'}});
 assert.equal((await route({token:fire.token,headers:{Origin:'https://example.test'}})).status,403);

 const audio={entries:[{id:'orbitaudio1',title:'Orbit test audio'}],kind:'audio',format:'mp3',quality:'128'};
 const video={entries:[{id:'orbitvideo1',title:'Orbit test video'}],kind:'video',format:'mp4',quality:'best'};
 const post=body=>route({method:'POST',token:fire.token,body});
 for (const invalid of [
  {...audio,entries:[{id:'https://example.test/',title:'URL'}]},
  {...audio,entries:[{id:'orbitaudio1\n',title:'Invalid ID'}]},
  {...audio,entries:[{id:'validtest11',title:'Invalid',folder:'/tmp'}]},
  {...audio,cookies:'never accepted'},
  {...audio,quality:'-x'},
 ]) assert.equal((await post(invalid)).status,400);
 assert.equal((await post('x'.repeat(50*1024))).status,413);
 assert.equal(mediaReads,0);

 const first=await post(audio);
 assert.equal(first.status,200);
 assert.equal(first.body.items[0].id,'audio-orbitaudio1');
 assert.ok(['queued','running'].includes(first.body.items[0].state));
 assert.equal(first.headers['content-type'],'application/json');
 assert.equal((await post({ ...audio, entries:[...audio.entries,...audio.entries] })).body.items.length,1);
 const submittedVideo=await post(video);
 assert.equal(submittedVideo.body.items[0].id,'video-orbitvideo1');
 assert.deepEqual(new Set(submittedVideo.body.items.map(item=>item.id)),new Set(['audio-orbitaudio1','video-orbitvideo1']));
 assert.equal((await route({token:other.token})).status,403);
 host.jobs.setGrant(other.deviceId,true);
 assert.deepEqual((await route({token:other.token})).body.items,[]);

 const complete=await until('audio and video completion',async()=>{
  const {items}= (await route({token:fire.token})).body;
  assert.equal(items.length,2);
  for(const item of items) assert.notEqual(item.state,'failed',item.problem);
  return items.every(item=>item.state==='complete')&&items;
 });
 for(const item of complete) {
  assert.ok(item.done>0&&item.done===item.total);
  assert.deepEqual(Object.keys(item).sort(),['done','id','state','title','total']);
 }
 assert.ok(!JSON.stringify(complete).includes(profile));
 // The worker publishes completion before its finally block removes the scratch directory.
 await Promise.all(host.worker.active.values());
 const savedAudio=fs.readdirSync(audioFolder),savedVideo=fs.readdirSync(videoFolder);
 assert.deepEqual(savedAudio,['Orbit test audio [orbitaudio1].mp3']);
 assert.deepEqual(savedVideo,['Orbit test video [orbitvideo1].mp4']);
 for(const [folder,name,type] of [[audioFolder,savedAudio[0],'audio'],[videoFolder,savedVideo[0],'video']]){
  const real=path.join(folder,name);
  const probe=JSON.parse(execFileSync('ffprobe',['-v','error','-show_streams','-show_format','-of','json',real],{encoding:'utf8'}));
  assert.ok(probe.streams.some(stream=>stream.codec_type===type)&&Number(probe.format.duration)>0);
  assert.equal(host.library.db.prepare('SELECT kind FROM media WHERE path=? AND missing=0').get(real).kind,
   type==='audio'?'music':'video');
  t.diagnostic(type+' output '+fs.statSync(real).size+' bytes · '+Number(probe.format.duration).toFixed(3)+' s · typed library item');
 }
 assert.equal((await host.request('/api/v1/music/tracks',{token:fire.token})).body.items.length,1);
 const reads=mediaReads;
 assert.equal((await post(audio)).body.items[0].state,'complete');
 assert.equal(mediaReads,reads);
 host.jobs.setGrant(fire.deviceId,false);
 assert.equal((await post(audio)).status,403);
 assert.equal((await host.request('/api/v1/music/tracks',{token:fire.token})).status,200);
 host.jobs.setGrant(fire.deviceId,true);
 await host.stop();
 activeService=await service();
 const restored=await activeService.request(youtubeJobsRoute,{token:fire.token});
 assert.equal(restored.status,200);
 assert.equal(restored.body.items.length,2);
 assert.ok(restored.body.items.every(item=>item.state==='complete'));
 assert.equal(mediaReads,reads);
 const retryRequest={...audio,entries:[{id:'orbitretry1',title:'Orbit retry fixture'}]};
 const restoredPost=(token,body)=>activeService.request(youtubeJobsRoute,{method:'POST',token,body});
 assert.equal((await restoredPost(fire.token,retryRequest)).status,200);
 const readRetry=async()=> (await activeService.request(youtubeJobsRoute,{token:fire.token})).body.items
  .find(item=>item.id==='audio-orbitretry1');
 const failed=await until('controlled worker failure',async()=>{
  const item=await readRetry();
  return item?.state==='failed'&&item;
 });
 assert.equal(failed.problem,'The computer could not finish this download.');
 assert.equal((await restoredPost(fire.token,retryRequest)).body.items[0].state,'failed');
 assert.equal(retryAttempts,1);
 const retryAction={action:'retry',id:'audio-orbitretry1'};
 assert.equal((await restoredPost(other.token,retryAction)).status,404);
 const retried=await restoredPost(fire.token,retryAction);
 assert.equal(retried.status,200);
 assert.equal(retried.body.items[0].id,'audio-orbitretry1');
 assert.deepEqual(new Set(retried.body.items.map(item=>item.id)),
  new Set(['audio-orbitretry1','audio-orbitaudio1','video-orbitvideo1']));
 await until('explicit retry',async()=> (await readRetry())?.state==='complete');
 assert.equal(retryAttempts,2);
 activeService.authorization.revoke(fire.deviceId);
 assert.equal((await activeService.request(youtubeJobsRoute,{token:fire.token})).status,401);
 t.diagnostic('Verified HTTPS pairing, per-device grants and scoped jobs, ID-only requests, duplicate suppression, real yt-dlp + FFmpeg output, typed import, restart persistence, complete job list after mutations, and explicit owner retry.');
});
