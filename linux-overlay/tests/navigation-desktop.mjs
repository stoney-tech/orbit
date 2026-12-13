import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {once} from 'node:events';
import {existsSync,linkSync,mkdirSync,readFileSync,statSync,writeFileSync,unlinkSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import path from 'node:path';
import {createRequire} from 'node:module';
import {setTimeout as delay} from 'node:timers/promises';

const stage = path.resolve(process.argv[2]);
const output = path.resolve(process.argv[3]);
const profile = path.join(stage,'preview-profile');
const track = path.join(output,'navigation-fixture.mp3');
const option = (name,fallback) => {
 const value = process.argv.find(arg=>arg.startsWith(name+'='));
 return value ? Number(value.slice(name.length+1)) : fallback;
};
const pairs = option('--pairs',50);
const soakMinutes = option('--soak-minutes',60);
const timelineProfile = process.argv.includes('--timeline-profile');
assert.ok(pairs>=10&&pairs<=100&&pairs%10===0);
assert.ok(soakMinutes>=1&&soakMinutes<=120);
mkdirSync(output,{recursive:true});
mkdirSync(profile,{recursive:true});
if (process.argv.includes('--seed')) {
 const db = new DatabaseSync(path.join(profile,'recommendations.sqlite'));
 try {
  db.exec('CREATE TABLE IF NOT EXISTS discovery(id TEXT PRIMARY KEY,data TEXT NOT NULL); CREATE TABLE IF NOT EXISTS discovery_config(key TEXT PRIMARY KEY,value INTEGER NOT NULL)');
  db.exec('BEGIN');
  const insert = db.prepare('INSERT OR REPLACE INTO discovery VALUES(?,?)');
  for (let index=0;index<600;index++){
   const id='qa-catalogue-'+index;
   insert.run(id,JSON.stringify({id,title:'Navigation Title '+(index+1),year:2025,type:index%2?'tv':'movie',genres:['Adventure'],description:'Controlled navigation fixture.'}));
  }
  db.prepare("INSERT OR REPLACE INTO discovery_config VALUES('updated',?)").run(Date.now());
  db.exec('COMMIT');
 } finally { db.close(); }
 const duration=process.argv.includes('--soak')?soakMinutes*60+80:240;
 execFileSync('ffmpeg',['-y','-hide_banner','-loglevel','error','-f','lavfi','-i',
  'sine=frequency=196:sample_rate=44100:duration='+duration,
  '-ac','2','-c:a','libmp3lame','-metadata','title=Navigation Signal','-metadata','artist=Orbit QA',track]);
 if(process.argv.includes('--stability')){
  const {Library}=createRequire(import.meta.url)('../../baseline/library-db.cjs');
  const folder=path.join(profile,'personal-library');
  const files=path.join(output,'library-fixtures');
  mkdirSync(folder,{recursive:true});
  mkdirSync(files,{recursive:true});
  const library=new Library(path.join(folder,'library.sqlite'));
  try{
   const db=library.db;
   db.prepare('INSERT OR IGNORE INTO sources VALUES(?,?,?)').run('qa-songs',files,'files');
   const add=db.prepare(`INSERT INTO media(id,source_id,path,kind,title,size,mtime,added) VALUES(?,?,?,?,?,?,?,1)
    ON CONFLICT(id) DO UPDATE SET size=excluded.size,mtime=excluded.mtime,missing=0`);
   db.exec('BEGIN');
   for(let index=1;index<=1200;index++){
    const title='Stability Song '+String(index).padStart(4,'0');
    const file=path.join(files,title+'.mp3');
    if(!existsSync(file))linkSync(track,file);
    const stat=statSync(file);
    const id='qa-song-'+index;
    add.run(id,'qa-songs',file,'music',title,stat.size,stat.mtimeMs);
    library.enrich(id,{title,artist:'Orbit QA artist',album:'Orbit QA album',duration});
   }
   db.exec('COMMIT');
  }finally{library.db.close()}
 }
 process.exit(0);
}
async function until(label,probe){
 const end=Date.now()+18000;
 while(Date.now()<end){
  const result=await probe().catch(()=>null);
  if(result)return result;
  await delay(80);
 }
 throw Error('Timed out waiting for '+label);
}
const endpoint=await until('debug port',async()=>{
 const port=path.join(profile,'DevToolsActivePort');
 if(!existsSync(port))return null;
 const origin='http://127.0.0.1:'+readFileSync(port,'utf8').split('\n')[0];
 const targets=await (await fetch(origin+'/json/list')).json();
 return targets.find(t=>t.url.endsWith('/desktop-ui/index.html'));
});
const socket=new WebSocket(endpoint.webSocketDebuggerUrl);
await once(socket,'open');
let counter=0,frameCapture;
const pending=new Map(),errors=[],requests=new Map();
socket.addEventListener('message',event=>{
 const message=JSON.parse(event.data);
 if(message.method==='Runtime.exceptionThrown')errors.push(message.params.exceptionDetails.exception?.description??message.params.exceptionDetails.text);
 if(message.method==='Page.screencastFrame')frameCapture?.(message.params);
 if(message.method==='Network.requestWillBeSent'){
  const scheme=message.params.request.url.split(':')[0];
  if(scheme!=='data')requests.set(scheme,(requests.get(scheme)||0)+1);
 }
 const item=pending.get(message.id);
 if(!item)return;
 clearTimeout(item.timeout);
 pending.delete(message.id);
 if(message.error)item.reject(Error(message.error.message));
 else item.resolve(message.result);
});
function cdp(method,params={}){
 return new Promise((resolve,reject)=>{
  const id=++counter;
  const timeout=setTimeout(()=>{pending.delete(id);reject(Error('CDP timed out: '+method))},30000);
  pending.set(id,{resolve,reject,timeout});
  socket.send(JSON.stringify({id,method,params}));
 });
}
async function page(expression){
 const result=await cdp('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});
 if(result.exceptionDetails)throw Error(result.exceptionDetails.exception?.description??result.exceptionDetails.text);
 return result.result.value;
}
const button=label=>`[...document.querySelectorAll('button')].find(button=>button.getClientRects().length&&
 (button.textContent.trim()===${JSON.stringify(label)}||button.getAttribute('aria-label')===${JSON.stringify(label)}))`;
async function click(label){await until(label,()=>page(`(()=>{const button=${button(label)};if(!button)return false;button.click();return true})()`))}
const selector='.orbit-desktop-shell';
const screen=name=>until(name,()=>page(`document.querySelector('${selector}')?.dataset.orbitScreen===${JSON.stringify(name)}`));
const audio="document.querySelector('.music-desktop audio')";

function procs(){
 const rows=execFileSync('ps',['-eo','pid,ppid,args'],{encoding:'utf8'}).split('\n')
  .map(line=>line.trim().match(/^(\d+)\s+(\d+)\s+(.*)$/)).filter(Boolean);
 const main=rows.find(([,pid,parent,args])=>args.includes('--profile-dir='+profile)&&args.includes('orbit-media-linux')&&!args.includes('--type='));
 if(!main)return {time:Date.now(),processes:0,mainTicks:0,rendererTicks:0,rssMiB:0,pssMiB:null};
 const ids=new Set([main[1]]);
 for(let size=-1;size!==ids.size;){
  size=ids.size;
  for(const [,pid,parent] of rows)if(ids.has(parent))ids.add(pid);
 }
 let mainTicks=0,rendererTicks=0,rss=0,pss=0;
 for(const [,pid,,cmd] of rows){
  if(!ids.has(pid))continue;
  try{
   const stat=readFileSync('/proc/'+pid+'/stat','utf8');
   const fields=stat.slice(stat.lastIndexOf(') ')+2).split(' ');
   const ticks=Number(fields[11])+Number(fields[12]);
   if(pid===main[1])mainTicks=ticks;
   if(cmd.includes('--type=renderer'))rendererTicks+=ticks;
   rss+=Number(fields[21])*4096;
   pss+=Number(/^Pss:\s+(\d+)/m.exec(readFileSync('/proc/'+pid+'/smaps_rollup','utf8'))?.[1]||0);
  }catch{}
 }
 return {time:Date.now(),mainPid:Number(main[1]),processes:ids.size,mainTicks,rendererTicks,
  rssMiB:Math.round(rss/1048576),pssMiB:pss?Math.round(pss/1024):null};
}
const summary=values=>{
 const sorted=values.toSorted((a,b)=>a-b);
 return {count:sorted.length,p50:sorted[sorted.length>>1],p95:sorted[Math.floor((sorted.length-1)*.95)],p99:sorted[Math.floor((sorted.length-1)*.99)]};
};
async function shot(name){
 const result=await cdp('Page.captureScreenshot',{format:'png'});
 writeFileSync(path.join(output,name+'.png'),Buffer.from(result.data,'base64'));
}

function orbitX11Window(){
 const pid=procs().mainPid;
 assert.ok(pid);
 const windows=execFileSync('xwininfo',['-root','-tree'],{encoding:'utf8'});
 for(const line of windows.split('\n')){
  const id=line.match(/^\s*(0x[0-9a-f]+)\s+"Orbit/)?.[1];
  if(!id)continue;
  if(execFileSync('xprop',['-id',id,'_NET_WM_PID'],{encoding:'utf8'}).trim().endsWith('= '+pid))return id;
 }
 throw Error('The isolated Orbit X11 window was not found.');
}

function setX11Minimized(id,hidden){
 execFileSync('python3',['-c',`
import ctypes as c
import sys
x = c.CDLL('libX11.so.6')
x.XOpenDisplay.restype = c.c_void_p
d = c.c_void_p(x.XOpenDisplay(None))
assert d.value
window = c.c_ulong(int(sys.argv[1], 16))
if sys.argv[2] == 'true':
    assert x.XIconifyWindow(d, window, x.XDefaultScreen(d))
else:
    x.XMapRaised(d, window)
x.XSync(d, 0)
x.XCloseDisplay(d)
`,id,String(hidden)]);
}

try {
 await cdp('Page.enable');
 await cdp('Page.bringToFront');
 await cdp('Runtime.enable');
 await cdp('Network.enable');
 if(process.argv.includes('--offline-stress')){
  await cdp('Network.setBlockedURLs',{urls:['http://*','https://*']});
  console.log('Renderer HTTP and HTTPS requests blocked for this test profile.');
 }
 await cdp('Performance.enable');
 await until('persistent shell',()=>page(`Boolean(document.querySelector('${selector}'))`));
 const coldShellMs=Date.now()-Number(process.env.ORBIT_QA_STARTED_MS||Date.now());
 if(await page("Boolean(document.querySelector('.orbit-shell-welcome[open]'))"))await click('Skip setup');
 await screen('music');
 if(process.argv.includes('--stability')){
  const fixture=await page(`orbitDesktop.library('list',{limit:1})`);
  assert.equal(fixture.total,1200);
  const rows='.music-desktop .orbit-library-track';
  const started=await page(`(()=>{const button=${button('Library')};const now=performance.now();button.click();return now})()`);
  const firstPaint=await page(`new Promise(resolve=>requestAnimationFrame(()=>resolve(performance.now())))`);
  const before=process.argv.includes('--baseline');
  const readVisible=()=>page(`[...document.querySelectorAll('${rows}')].map(row=>row.querySelector('strong')?.textContent)`);
  await until('first library rows',async()=>Boolean((await readVisible()).length));
  const mounted=(await readVisible()).length;
  const addMusic=await page(`Boolean(${button('Add music')})`);
  await shot('library');
  if(before){
   assert.equal(mounted,1200);
  }else{
   assert.ok(mounted<45);
   assert.equal(addMusic,false);
   const top=await page(`(()=>{
    const list=document.querySelector('.orbit-library-tracks');
    const rect=list.getBoundingClientRect();
    let scroll=list.parentElement;
    while(scroll&&!['auto','scroll'].includes(getComputedStyle(scroll).overflowY))scroll=scroll.parentElement;
    if(scroll)scroll.scrollTop+=700*56+rect.top-scroll.getBoundingClientRect().top;
    else window.scrollTo(0,700*56+rect.top+window.scrollY);
    return scroll?.scrollTop??window.scrollY;
   })()`);
   assert.ok(top>38000);
   await until('lower library window',async()=>{
    const titles=await readVisible();
    return titles.length<45&&titles.includes('Stability Song 0701');
   });
   await shot('library-scrolled');
   await click('Stream');
   await screen('stream');
   await until('inactive music list to release',()=>page("!document.querySelector('.orbit-library-tracks')"));
   await click('Music');
   await screen('music');
   await until('previous song range after switching sections',async()=>(await readVisible()).includes('Stability Song 0701'));
  }
  const coordinates=label=>page(`(()=>{const button=${button(label)};return button?.getBoundingClientRect().toJSON()})()`);
  const libraryButton=await coordinates('Visualize');
  await click(before?'Home':'Albums');
  const workspaceButton=await coordinates('Visualize');
  if(!before){
   assert.deepEqual(workspaceButton,libraryButton);
   assert.equal(await page("Boolean(document.querySelector('.orbit-blueprint-home'))"),false);
   assert.ok(await page(`(()=>{
    const control=${button('Visualize')};
    const box=control.getBoundingClientRect();
    return control.contains(document.elementFromPoint(box.x+box.width/2,box.y+box.height/2));
   })()`),'Music header must not cover the visualizer control');
  }
  await click('Visualize');
  await until('simplified stage',()=>page("Boolean(document.querySelector('.orbit-visualizer-immersive:popover-open'))"));
  await shot('visualizer');
  if(!before){
   const cycle=await coordinates('Cycle visualizer');
   assert.deepEqual(cycle,workspaceButton);
   const style=()=>page(`${button('Cycle visualizer')}?.title.split(' · ')[0]`);
   assert.equal(await style(),'Xbox');
   for(const expected of ['Oscilloscope','Falling Lines','Xbox']){
    await click('Cycle visualizer');
    await until(expected,async()=>await style()===expected);
   }
   await click('Back to music');
   assert.ok(await coordinates('Visualize'));
  }
  assert.deepEqual(errors,[]);
  const results={coldShellMs,libraryMs:firstPaint-started,mounted,addMusic,libraryButton:libraryButton??null,
   workspaceButton:workspaceButton??null,scrolledThrough:before?null:701};
  writeFileSync(path.join(output,'music-stability.json'),JSON.stringify(results,null,2));
  console.log('PASS large library and visualizer',JSON.stringify(results));
  process.exitCode=0;
 }else{
 await page(`orbitDesktop.library('import-dropped',{paths:[${JSON.stringify(track)}]})`);
 await page("window.dispatchEvent(new Event('orbit-library-change'))");
 await until('fixture loaded',()=>page(`Boolean(${button('Shuffle play')})`));
 await click('Shuffle play');
 await until('audio starts',()=>page(`${audio}?.currentTime>.18&&!${audio}.paused`));
 await page(`(()=>{
  const audio=${audio};
  const probe=window.navProbe={audio,backdrop:document.querySelector('.orbit-shell-backdrop-orbit'),events:[],interruptions:0};
  for(const event of ['pause','play','emptied','waiting'])audio.addEventListener(event,()=>probe.events.push({event,time:performance.now()}));
  localStorage.setItem('orbit-global-rgb-v1',JSON.stringify({mode:'cycle',color:'#77dfb5',brightness:85,speed:1}));
  window.dispatchEvent(new Event('orbit-rgb-change'));
 })()`);
 await click('Stream');
 await screen('stream');
 await until('cached catalogue visible',()=>page("document.querySelector('.orbit-stream-shell .center-poster')?.textContent.includes('Navigation Title')"));
 await shot('stream');
 await click('Music');
 await screen('music');
 await shot('music');
 if(timelineProfile){
  const slider="document.querySelector('.player-bar input[aria-label=\"Song position\"]')";
  await until('the playback slider reflects media time',()=>page(`Number(${slider}?.value)>.2`));
  await cdp('Profiler.enable');
  await cdp('Profiler.startPreciseCoverage',{callCount:true,detailed:false});
  const samples=[];
  for(const block of [false,true,false]){
   await page(`(()=>{
    if(window.timelineBlock)document.removeEventListener('timeupdate',window.timelineBlock,true);
    window.timelineBlock=event=>{if(event.target===window.navProbe.audio)event.stopImmediatePropagation()};
    if(${block})document.addEventListener('timeupdate',window.timelineBlock,true);
   })()`);
   await delay(650);
   await cdp('Profiler.takePreciseCoverage');
   const initial=procs();
   const startMetrics=Object.fromEntries((await cdp('Performance.getMetrics')).metrics.map(({name,value})=>[name,value]));
   const points=await page(`new Promise(resolve=>{
    const started=performance.now(),points=[];
    let previous=started;
    function frame(now){
     points.push(now-previous);previous=now;
     if(now-started<8500)requestAnimationFrame(frame);else resolve(points);
    }
    requestAnimationFrame(frame);
   })`);
   const record=await cdp('Profiler.takePreciseCoverage');
   const components=record.result.filter(script=>script.url.includes('/desktop-ui/assets/index-')).flatMap(script=>script.functions);
   const musicRenders=components.filter(fn=>fn.functionName==='zt').reduce((sum,fn)=>sum+fn.ranges[0].count,0);
   const final=procs();
   const endMetrics=Object.fromEntries((await cdp('Performance.getMetrics')).metrics.map(({name,value})=>[name,value]));
   const sample={blockedTimeEvents:block,musicRenders,frames:summary(points),cpuTicks:final.rendererTicks-initial.rendererTicks,
    elapsedMs:final.time-initial.time,styleMs:1000*(endMetrics.RecalcStyleDuration-startMetrics.RecalcStyleDuration)};
   samples.push(sample);
   console.log('Playback timeline sample',JSON.stringify(sample));
  }
  await cdp('Profiler.stopPreciseCoverage');
  await cdp('Profiler.disable');
  assert.ok(await page(`Math.abs(Number(${slider}.value)-${audio}.currentTime)<.75`));
  if(process.argv.includes('--require-local-timeline'))assert.ok(samples[0].musicRenders<=1&&samples[2].musicRenders<=1);
  const target=await page(`(()=>{
   const control=${slider};
   const bounds=control.getBoundingClientRect();
   const x=bounds.left+bounds.width*.52,y=bounds.top+bounds.height*.5;
   return {x,y,expected:Number(control.max)*.52,disabled:control.disabled,hit:document.elementFromPoint(x,y)===control};
  })()`);
  assert.ok(target.hit&&!target.disabled,JSON.stringify(target));
  const {x,y,expected}=target;
  await cdp('Input.dispatchMouseEvent',{type:'mousePressed',x,y,button:'left',buttons:1,clickCount:1});
  await cdp('Input.dispatchMouseEvent',{type:'mouseReleased',x,y,button:'left',buttons:0,clickCount:1});
  await until('the progress slider seeks the same playing audio',()=>page(`window.navProbe.audio===${audio}&&
   !${audio}.paused&&Math.abs(${audio}.currentTime-${expected})<5&&
   Math.abs(Number(${slider}.value)-${audio}.currentTime)<1`));
  await page(`${audio}.pause()`);
  await until('the pointer seek settles before keyboard input',()=>page(`${audio}.paused&&!${audio}.seeking&&
   Math.abs(Number(${slider}.value)-${audio}.currentTime)<1`));
  await page(`${slider}.focus()`);
  assert.ok(await page(`document.activeElement===${slider}`));
  await page(`(()=>{
   window.timelineKeyEvents=[];
   for(const type of ['keydown','input','change'])document.addEventListener(type,event=>{
    if(event.target===${slider})window.timelineKeyEvents.push({type,key:event.key,value:event.target.value});
   },true);
  })()`);
  for(const [key,windowsVirtualKeyCode,nativeVirtualKeyCode,position] of [
   ['Home',36,110,0],['ArrowRight',39,114,.1],
  ]){
   const event={key,code:key,windowsVirtualKeyCode,nativeVirtualKeyCode};
   await cdp('Input.dispatchKeyEvent',{...event,type:'rawKeyDown'});
   await cdp('Input.dispatchKeyEvent',{...event,type:'keyUp'});
   await until(key+' seeks the same paused audio',()=>page(`window.navProbe.audio===${audio}&&
    ${audio}.paused&&!${audio}.seeking&&Math.abs(${audio}.currentTime-${position})<.04&&
    Math.abs(Number(${slider}.value)-${position})<.04`)).catch(async error=>{
     console.error('Keyboard seek state',await page(`({key:${JSON.stringify(key)},time:${audio}.currentTime,
      slider:Number(${slider}.value),focused:document.activeElement===${slider},
      paused:${audio}.paused,seeking:${audio}.seeking,ready:${audio}.readyState,events:window.timelineKeyEvents})`));
     throw error;
    });
  }
  assert.deepEqual(errors,[]);
  writeFileSync(path.join(output,'timeline-profile.json'),JSON.stringify(samples,null,2));
  console.log('PASS shared audio and independent playback timeline');
 }else if(process.argv.includes('--lifecycle')){
  const window=orbitX11Window();
  const restores=[];
  const first=await page(`${audio}.currentTime`);
  const pss=[procs().pssMiB];
  for(let index=0;index<25;index++){
   setX11Minimized(window,true);
   await until('visibility suspension',()=>page("document.hidden"));
   const accent=await page("document.documentElement.style.getPropertyValue('--orbit-live-accent')");
   await delay(160);
   assert.equal(await page("document.documentElement.style.getPropertyValue('--orbit-live-accent')"),accent);
   const start=performance.now();
   setX11Minimized(window,false);
   await until('same renderer and audio return',()=>page(`!document.hidden&&window.navProbe.audio===${audio}&&!window.navProbe.audio.paused&&
    window.navProbe.backdrop===document.querySelector('.orbit-shell-backdrop-orbit')`));
   restores.push(performance.now()-start);
   if((index+1)%5===0)pss.push(procs().pssMiB);
  }
  const last=await page(`${audio}.currentTime`);
  assert.ok(last>first);
  const audioEvents=await page("window.navProbe.events");
  assert.deepEqual(audioEvents,[]);
  const report={restorationMs:summary(restores),pssMiB:pss,audioAdvanced:last-first};
  writeFileSync(path.join(output,'lifecycle.json'),JSON.stringify(report,null,2));
  console.log('PASS 25 minimize and restoration cycles',JSON.stringify(report));
 }else if(process.argv.includes('--soak')){
  const elapsedTargetMs=soakMinutes*60000;
  const started=performance.now();
  const initialPosition=await page(`${audio}.currentTime`);
  const samples=[];
  await page("Object.defineProperty(navigator,'getGamepads',{configurable:true,value:()=>[]})");
  await page(`(()=>{
   const player=window.navProbe.audio;
   const bufferEvents=window.navProbe.bufferEvents=[];
   for(const type of ['waiting','playing','stalled','error'])player.addEventListener(type,()=>{
    const position=player.currentTime;
    const buffered=Array.from({length:player.buffered.length},(_,index)=>
      [player.buffered.start(index),player.buffered.end(index)]);
    bufferEvents.push({type,time:Math.round(performance.timeOrigin+performance.now()),
     position,buffered,readyState:player.readyState,networkState:player.networkState,
     seeking:player.seeking,error:player.error?.code??null});
   });
  })()`);
  let nextAt=started;
  while(performance.now()-started<elapsedTargetMs){
   await cdp('Page.bringToFront');
   await click('Stream');
   await screen('stream');
   await until('cached posters during sustained playback',()=>page("!!document.querySelector('.orbit-stream-shell:not([hidden]) .center-poster')"));
   await click('Music');
   await screen('music');
   if(samples.length%4===0){
    await click('Visualize');
    await click('Cycle visualizer');
    if(samples.length%16===0) {
     await click('Fullscreen visualizer');
     await until('sustained fullscreen',()=>page("orbitDesktop.entertainment('fullscreen-state')"));
     await click('Exit fullscreen visualizer');
     await until('restored sustained window',()=>page("orbitDesktop.entertainment('fullscreen-state').then(value=>!value)"));
    }
    await click('Back to music');
   }
   if(samples.length%12===0) {
    await page(`localStorage.setItem('orbit-global-rgb-v1',JSON.stringify({
     mode:'cycle',color:${JSON.stringify(samples.length%24?'#aab7ff':'#77dfb5')},brightness:85,speed:1
    }));window.dispatchEvent(new Event('orbit-rgb-change'))`);
   }
   const playback=await page(`({
    same:window.navProbe.audio===${audio},position:${audio}.currentTime,playing:!${audio}.paused,
    phase:window.navProbe.backdrop===document.querySelector('.orbit-shell-backdrop-orbit'),
    backdropLimited:!!document.querySelector('.orbit-shell-backdrop')?.style.getPropertyValue('--orbit-backdrop-accent'),
    events:window.navProbe.events.filter(entry=>['emptied','pause'].includes(entry.event)),
    bufferEvents:window.navProbe.bufferEvents
   })`);
   assert.ok(playback.same&&playback.playing&&playback.phase);
   assert.deepEqual(playback.events,[]);
   assert.deepEqual(errors,[]);
   const elapsedMs=Math.round(performance.now()-started);
   const sample={elapsedMs,seconds:playback.position,backdropLimited:playback.backdropLimited,...procs()};
   if(playback.bufferEvents.length)writeFileSync(path.join(output,'buffer-events.json'),JSON.stringify(playback.bufferEvents,null,2));
   samples.push(sample);
   writeFileSync(path.join(output,'soak-samples.json'),JSON.stringify(samples,null,2));
   console.log('Playback sample',JSON.stringify(sample));
   nextAt+=60000;
   const waitUntil=Math.min(nextAt,started+elapsedTargetMs);
   while(performance.now()<waitUntil)await delay(Math.min(10000,waitUntil-performance.now()));
  }
  const end=await page(`({seconds:${audio}.currentTime,playing:!${audio}.paused,events:window.navProbe.events,
   bufferEvents:window.navProbe.bufferEvents})`);
  const wallSeconds=(performance.now()-started)/1000;
  writeFileSync(path.join(output,'soak-result.json'),JSON.stringify({wallSeconds,initialPosition,end,pairs:samples.length},null,2));
  assert.ok(end.playing && end.seconds-initialPosition>wallSeconds-10);
  assert.deepEqual(end.events,[]);
  console.log('PASS sustained local playback',JSON.stringify({wallSeconds,initialPosition,end,pairs:samples.length}));
 }else{
 const memory=[],gauges=[];
 const sources=new Map(requests);
 const metrics=async()=>Object.fromEntries((await cdp('Performance.getMetrics')).metrics.map(({name,value})=>[name,value]));
 const startMetrics=await metrics();
 const initial=procs();
 const phases=pairs/10;
 for(let phase=0;phase<phases;phase++){
  if(phase===Math.floor(phases/2))await page(`${audio}.pause()`);
  if(phase===Math.max(2,Math.floor(phases*3/4)))await page(`${audio}.play()`);
  const result=await page(`(async()=>{
   const inputTimes=[],stream=[],music=[],heartbeat=[];
   const probe=window.navProbe;
   const playing=!probe.audio.paused;
   let running=true,previous=0,frame=0;
   function sample(now){if(previous)heartbeat.push(now-previous);previous=now;if(running)frame=requestAnimationFrame(sample)}
   frame=requestAnimationFrame(sample);
   function switchTo(next,buttonName){
    const shell=document.querySelector('${selector}');
    const area=shell.querySelector(next==='stream'?'.music-desktop':'.orbit-stream-shell');
    const control=Array.from(area.querySelectorAll('[aria-label="Orbit sections"] button')).find(button=>button.textContent.trim()===buttonName);
    if(!control)throw Error('Missing navigation button '+buttonName);
    const start=performance.now();
    control.click();
    inputTimes.push(performance.now()-start);
    return new Promise((resolve,reject)=>{
     function committed(){
      const useful=next==='stream'?'.orbit-stream-shell:not([hidden]) .center-poster':
       '.music-desktop:not([hidden]) ${process.argv.includes('--baseline')?'.orbit-blueprint-home h1':'.orbit-library-header h1'}';
      if(shell.dataset.orbitScreen===next&&document.querySelector(useful)?.getClientRects().length){
       requestAnimationFrame(()=>resolve(performance.now()-start));
      }else if(performance.now()-start<6000)requestAnimationFrame(committed);
      else reject(Error('No useful frame for '+next));
     }
     requestAnimationFrame(committed);
    });
   }
   for(let pair=0;pair<10;pair++){
    stream.push(await switchTo('stream','Stream'));
    music.push(await switchTo('music','Music'));
    if (probe.audio!==${audio} || probe.audio.paused===playing ||
        probe.backdrop!==document.querySelector('.orbit-shell-backdrop-orbit'))probe.interruptions++;
   }
   running=false;
   cancelAnimationFrame(frame);
   return {stream,music,inputTimes,heartbeat};
  })()`);
  gauges.push(result);
  memory.push(procs());
 }
 const final=procs();
 const endMetrics=await metrics();
 const work=Object.fromEntries(['LayoutCount','RecalcStyleCount','LayoutDuration','ScriptDuration','TaskDuration','Nodes','JSHeapUsedSize']
  .map(name=>[name,Math.round((endMetrics[name]-startMetrics[name])*1000)/1000]));
 const run=await page(`({events:window.navProbe.events,interruptions:window.navProbe.interruptions,
  position:window.navProbe.audio.currentTime,canvases:document.querySelectorAll('canvas').length,
  backdrop:document.querySelectorAll('.orbit-shell-backdrop').length,
  ambientTime:document.querySelector('.orbit-shell-backdrop-orbit').getAnimations()[0]?.currentTime,
  orbRenderer:document.querySelector('.orbit-blueprint-orb canvas')?.dataset.orbRenderer ?? 'unreported'})`);
 for(const name of ['stream','music','inputTimes','heartbeat']){
  const values=gauges.flatMap(value=>value[name]);
  console.log(name,summary(values),name==='heartbeat'?{above16ms:values.filter(v=>v>16.7).length}:'');
 }
 console.log('Playback/background',JSON.stringify(run),'processes',JSON.stringify({initial,final,memory}));
 console.log('Renderer URL requests during stress',Object.fromEntries([...requests].map(([scheme,count])=>[scheme,count-(sources.get(scheme)||0)])));
 console.log('Renderer performance deltas',JSON.stringify(work));
 console.log('Launch to shell upper bound ms',coldShellMs);
 const settingsReturns=[];
 for(const name of ['music','stream']){
  if(name==='stream'){await click('Stream');await screen('stream')}
  const before=Date.now();
  await click('Settings');await screen('settings');
  const inMs=Date.now()-before,closing=Date.now();
  await click('Back to '+(name==='music'?'Music':'Stream'));await screen(name);
  settingsReturns.push({name,inMs,backMs:Date.now()-closing});
 }
 await click('Music');await screen('music');
 await click('Library');
 await until('music library',()=>page(`Boolean(document.querySelector('[aria-label="Search your library"]'))`));
 await page(`(()=>{
  const input=document.querySelector('[aria-label="Search your library"]');
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'Navigation Signal');
  input.dispatchEvent(new Event('input',{bubbles:true}));
 })()`);
 await click('Stream');await screen('stream');
 await click('Movies');
 await until('Movies selected',()=>page(`document.querySelector('.orbit-stream-shell [aria-label="Movies"]')?.getAttribute('aria-current')==='page'`));
 await click('Music');await screen('music');
 const libraryRestored=await page(`document.querySelector('.music-desktop [aria-label="Search your library"]')?.value==='Navigation Signal'`);
 await click('Stream');await screen('stream');
 const filmsRestored=await page(`document.querySelector('.orbit-stream-shell [aria-label="Movies"]')?.getAttribute('aria-current')==='page'`);
 console.log('Settings and state',JSON.stringify({settingsReturns,libraryRestored,filmsRestored}));
 let release;
 if(process.argv.includes('--enforce')){
  await click(process.argv.includes('--baseline')?'Home':'Catalogue');
  await until('catalogue rails',()=>page("Boolean(document.querySelector('.orbit-stream-shell .center-row .center-strip'))"));
  const offset=await page("(()=>{const strip=document.querySelector('.orbit-stream-shell .center-row .center-strip');strip.scrollLeft=280;return strip.scrollLeft})()");
  assert.ok(offset>0);
  await click('Music');await screen('music');
  await until('inactive catalogue release',()=>page("!document.querySelector('.orbit-stream-shell .center-catalog')"));
  await click('Stream');await screen('stream');
  await until('catalogue rail scroll restoration',()=>page(`document.querySelector('.orbit-stream-shell .center-row .center-strip')?.scrollLeft===${offset}`));
  release={inactiveCatalogueReleased:true,scrollOffset:offset};
  console.log('Inactive UI and rail position',JSON.stringify(release));
 }
 if(process.argv.includes('--enforce')){
  assert.equal(run.interruptions,0);
  assert.equal(run.backdrop,1);
  assert.equal(libraryRestored,true);
  assert.equal(filmsRestored,true);
 }
 if(process.argv.includes('--record')&&!process.argv.includes('--no-record')){
  const filenames=[];
  frameCapture=({data,sessionId})=>{
   void cdp('Page.screencastFrameAck',{sessionId}).catch(()=>{});
   const file=path.join(output,'capture-'+filenames.length+'.jpg');
   filenames.push(file);
   writeFileSync(file,Buffer.from(data,'base64'));
  };
  await cdp('Page.startScreencast',{format:'jpeg',quality:78,maxWidth:960,maxHeight:720});
  const start=Date.now();
  for(let pair=0;pair<4;pair++){
   await click('Music');await screen('music');await delay(460);
   await click('Stream');await screen('stream');await delay(460);
  }
  await cdp('Page.stopScreencast');frameCapture=undefined;
  const rate=Math.max(1,filenames.length/((Date.now()-start)/1000));
  if(filenames.length>=8)execFileSync('ffmpeg',['-y','-hide_banner','-loglevel','error','-framerate',String(rate),'-i',
   path.join(output,'capture-%d.jpg'),'-vf','pad=ceil(iw/2)*2:ceil(ih/2)*2','-c:v','libx264','-threads','2',
   '-pix_fmt','yuv420p','-movflags','+faststart',path.join(output,'navigation.mp4')]);
  filenames.forEach(name=>unlinkSync(name));
 }
 assert.deepEqual(errors,[]);
 writeFileSync(path.join(output,'navigation.json'),JSON.stringify({coldShellMs,gauges,run,initial,final,memory,settingsReturns,libraryRestored,filmsRestored},null,2));
 console.log(`PASS ${pairs} bidirectional pairs, settings routes, and media-session and background probes.`);
 }
 }
} catch(error) {
 if(errors.length)console.error('Renderer exceptions',errors);
 if(process.argv.includes('--soak')){
  const state=await page(`(()=>({
   screen:document.querySelector('.orbit-desktop-shell')?.dataset.orbitScreen,
   hidden:document.hidden,focused:document.hasFocus(),
   visualizer:!!document.querySelector('.orbit-visualizer-overlay'),
   openDialogs:document.querySelectorAll('dialog[open]').length,
   visibleSections:[...document.querySelectorAll('[aria-label="Orbit sections"] button')]
    .filter(el=>el.getClientRects().length).map(el=>el.textContent.trim()),
   playing:!${audio}?.paused,position:${audio}?.currentTime
  }))()`).catch(()=>null);
  console.error('Sustained playback state at failure',JSON.stringify(state));
  await shot('failure').catch(()=>{});
 }
 throw error;
} finally { socket.close(); }
