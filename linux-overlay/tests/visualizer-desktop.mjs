import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {existsSync,mkdtempSync,mkdirSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {once} from 'node:events';
import path from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';

const [profile,output]=process.argv.slice(2).map(value=>path.resolve(value));
if(!profile||!output)throw Error('Supply an isolated profile and a directory for test evidence.');
mkdirSync(output,{recursive:true});

async function until(message,probe,timeout=16000){
 const end=Date.now()+timeout;
 while(Date.now()<end){
  const value=await probe().catch(()=>false);
  if(value)return value;
  await sleep(120);
 }
 throw Error('Timed out waiting for '+message);
}

const port=await until('Electron debugging port',async()=>{
 const file=path.join(profile,'DevToolsActivePort');
 return existsSync(file)&&readFileSync(file,'utf8').split('\n')[0];
});
const host='http://127.0.0.1:'+port;
const page=await until('desktop renderer',async()=>{
 const pages=await(await fetch(host+'/json/list')).json();
 return pages.find(item=>item.url.endsWith('/desktop-ui/index.html'));
});
const ws=new WebSocket(page.webSocketDebuggerUrl);
await once(ws,'open');
const pending=new Map();
const errors=[];
let sequence=0;
let onScreencastFrame;
function request(method,params={}){
 return new Promise((resolve,reject)=>{
  const id=++sequence;
  const timer=setTimeout(()=>{pending.delete(id);reject(Error('Timed out: '+method));},25000);
  pending.set(id,{resolve,reject,timer});
  ws.send(JSON.stringify({id,method,params}));
 });
}
ws.addEventListener('message',event=>{
 const message=JSON.parse(event.data);
 if(message.method==='Page.screencastFrame')onScreencastFrame?.(message.params);
 if(message.method==='Runtime.exceptionThrown'){
  errors.push(message.params.exceptionDetails.exception?.description??message.params.exceptionDetails.text);
 }
 const call=pending.get(message.id);
 if(!call)return;
 pending.delete(message.id);
 clearTimeout(call.timer);
 if(message.error)call.reject(Error(message.error.message));
 else call.resolve(message.result);
});
async function evaluate(expression) {
 const result=await request('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});
 if(result.exceptionDetails)throw Error(result.exceptionDetails.exception?.description??result.exceptionDetails.text);
 return result.result.value;
}
function byLabel(label,scope='body'){
 return `[...document.querySelectorAll(${JSON.stringify(scope+' button')})].find(el=>
  !el.disabled&&(el.getAttribute('aria-label')===${JSON.stringify(label)}||el.textContent.trim()===${JSON.stringify(label)})&&
  el.checkVisibility()&&!el.closest('[inert]'))`;
}
async function click(label,scope){
 const position=await until(label,()=>evaluate(`(()=>{
  const el=${byLabel(label,scope)};
  if(!el)return null;
  el.scrollIntoView({block:'nearest'});
  const r=el.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;
  return el.contains(document.elementFromPoint(x,y))?[x,y]:null;
 })()`)).catch(async error=>{
  const target=await evaluate(`(()=>{
   const button=[...document.querySelectorAll('button')].find(node=>node.getAttribute('aria-label')===${JSON.stringify(label)});
   if(!button)return null;
   const r=button.getBoundingClientRect();
   const hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);
   return {bounds:r.toJSON(),visible:button.checkVisibility(),inert:!!button.closest('[inert]'),
    hit:hit?.tagName,hitClass:hit?.getAttribute('class'),pointer:getComputedStyle(button).pointerEvents,
    screen:document.querySelector('.orbit-desktop-shell')?.dataset.orbitScreen};
  })()`).catch(()=>null);
  console.error('Click target',label,target);
  await screenshot('interaction-timeout').catch(()=>{});
  throw error;
 });
 const [x,y]=position;
 await request('Input.dispatchMouseEvent',{type:'mouseMoved',x,y});
 await sleep(70);
 await request('Input.dispatchMouseEvent',{type:'mousePressed',x,y,button:'left',buttons:1,clickCount:1});
 await sleep(60);
 await request('Input.dispatchMouseEvent',{type:'mouseReleased',x,y,button:'left',buttons:0,clickCount:1});
}
async function key(value,code='',keyCode=0){
 for(const type of ['keyDown','keyUp'])await request('Input.dispatchKeyEvent',{type,key:value,code,windowsVirtualKeyCode:keyCode});
}
async function move(){
 await request('Input.dispatchMouseEvent',{type:'mouseMoved',x:80+Math.random()*150,y:160});
}
async function screenshot(name){
 const shot=await request('Page.captureScreenshot',{format:'png'});
 writeFileSync(path.join(output,name+'.png'),Buffer.from(shot.data,'base64'));
}
const modes=['xbox','oscilloscope','lines','neon-rift','obsidian','prism','phosphor'];
const visual='.now-playing .orbit-visualizer';
const overlay='.orbit-visualizer-overlay';
const settingsKey='orbit-desktop-fullscreen-visualizer-v1';
const audio="document.querySelector('.music-desktop audio')";
const modeIs=mode=>until(mode,()=>evaluate(`document.querySelector('${visual}')?.dataset.visualizer===${JSON.stringify(mode)}`));
const native=()=>evaluate("orbitDesktop.entertainment('fullscreen-state')");
const toggleData=(attribute,value)=>until(attribute+' '+value,()=>evaluate(`document.querySelector('${overlay}')?.dataset[${JSON.stringify(attribute)}]===${JSON.stringify(String(value))}`));
const changeOptions=overrides=>evaluate(`(()=>{
 const key=${JSON.stringify(settingsKey)};
 localStorage.setItem(key,JSON.stringify({...JSON.parse(localStorage.getItem(key)||'{}'),...${JSON.stringify(overrides)}}));
 window.dispatchEvent(new Event('orbit-desktop-fullscreen-visualizer-change'));
})()`);
const measure=()=>evaluate(`(()=>{
 const canvas=document.querySelector('${visual}'),r=canvas.getBoundingClientRect();
 return {page:[innerWidth,innerHeight],screen:[screen.width,screen.height],dpr:devicePixelRatio,
  canvas:[r.x,r.y,r.width,r.height],buffer:[canvas.width,canvas.height],engine:canvas.dataset.visualizerEngine,
  stage:!!document.querySelector('${overlay}'),nowHeader:document.querySelector('.now-header')?
   getComputedStyle(document.querySelector('.now-header')).display:'none'};
})()`);
function bufferFits(result){
 return Math.abs(result.buffer[0]/result.buffer[1]-result.page[0]/result.page[1])<.015;
}
function fits(result){
 assert.deepEqual(result.canvas,[0,0,...result.page]);
 assert.ok(bufferFits(result),JSON.stringify(result));
}

function cpuSnapshot(){
 const time=Date.now();
 const root=execFileSync('ps',['-eo','pid,ppid,args'],{encoding:'utf8'}).split('\n')
  .map(line=>line.trim().match(/^(\d+)\s+(\d+)\s+(.*)$/)).filter(Boolean);
 const main=root.find(([,pid,parent,args])=>args.includes('--profile-dir='+profile)&&!args.includes('--type=')&&args.includes('orbit-media-linux'));
 const ids=new Set(main?[main[1]]:[]);
 for(let size=-1;size!==ids.size;){
  size=ids.size;
  for(const [,pid,parent] of root)if(ids.has(parent))ids.add(pid);
 }
 let ticks=0,rss=0;
 for(const id of ids){
  try{
   const stat=readFileSync('/proc/'+id+'/stat','utf8');
   const fields=stat.slice(stat.lastIndexOf(') ')+2).split(' ');
   ticks+=Number(fields[11])+Number(fields[12]);
   rss+=Number(fields[21])*4096;
  }catch{}
 }
 return {time,ticks,rssMiB:Math.round(rss/1048576),processes:ids.size};
}

async function frameSample(mode,presentation){
 const before=cpuSnapshot();
 const sampleDuration=process.argv.includes('--hardware-windowed')?7000:3150;
 const stats=await evaluate(`new Promise(resolve=>{
  const intervals=[];
  const started=performance.now();
  let last=0;
  function frame(now){
   if(last)intervals.push(now-last);
   last=now;
   if(now-started<${sampleDuration})requestAnimationFrame(frame);
   else {
    intervals.sort((a,b)=>a-b);
    resolve({samples:intervals.length,fps:Math.round(intervals.length*1000/(now-started)*10)/10,
     medianMs:intervals[Math.floor(intervals.length/2)],p95Ms:intervals[Math.floor(intervals.length*.95)]});
   }
  }
  requestAnimationFrame(frame);
 })`);
 const after=cpuSnapshot(),hz=Number(execFileSync('getconf',['CLK_TCK'],{encoding:'utf8'}));
 const info=await measure();
 const cpu=Math.round((after.ticks-before.ticks)*100000/(hz*(after.time-before.time)));
 return {mode,presentation,...stats,cpuCorePercent:cpu,rssMiB:after.rssMiB,processes:after.processes,engine:info.engine,buffer:info.buffer};
}

async function prepare(){
 await request('Runtime.enable');
 await request('Page.bringToFront');
 await until('app shell',()=>evaluate("Boolean(document.querySelector('.orbit-desktop-shell'))"));
 if(await evaluate("Boolean(document.querySelector('.orbit-shell-welcome[open]'))")) {
  await click('Skip setup');
 }
 if(await evaluate("document.querySelector('.orbit-desktop-shell')?.dataset.orbitScreen!=='music'")){
  await evaluate("window.dispatchEvent(new CustomEvent('orbit-desktop-navigate',{detail:'Music'}))");
 }
 const fixtures=[];
 for(const [title,artist,hertz,color] of [
  ['Aurora Transit','Orbit Test Ensemble',196,'0x227b7b'],
  ['Night Frequency','Orbit Test Quartet',293,'0x51397d'],
 ]){
  const cover=path.join(output,title+'.jpg'),track=path.join(output,title+'.mp3');
  if(process.argv.includes('--hardware-windowed')&&existsSync(cover)&&existsSync(track)){
   fixtures.push(track);
   continue;
  }
  execFileSync('ffmpeg',['-y','-hide_banner','-loglevel','error','-f','lavfi','-i','color='+color+':size=320x320',
   '-frames:v','1','-threads','1',cover]);
  const melody='(.11+.085*sin(PI*1.3*t))*(sin(2*PI*'+hertz+'*t)+.32*sin(2*PI*'+(hertz*3)+'*t)+.20*sin(2*PI*4120*t))';
  const bassDemo=process.argv.includes('--bass-demo');
  const audio=bassDemo?
   '.055*sin(2*PI*'+hertz+'*t)+.48*(1-exp(-mod(t\\,1.5)*120))*exp(-mod(t\\,1.5)*7)*sin(2*PI*63*t)'
   +' + .16*(.5+.5*sin(2*PI*.34*t))^4*(sin(2*PI*560*t)+.53*sin(2*PI*1120*t)+.28*sin(2*PI*1680*t))':melody;
  execFileSync('ffmpeg',['-y','-hide_banner','-loglevel','error','-f','lavfi','-i',
   'aevalsrc='+audio+':s=44100:d='+(bassDemo?40:220),
   '-i',cover,'-map','0:a','-map','1:v','-c:a','libmp3lame','-c:v','copy','-id3v2_version','3',
   '-metadata','title='+title,'-metadata','artist='+artist,'-metadata','album=Orbit Visualizer QA',
   '-metadata:s:v','title=Album cover','-metadata:s:v','comment=Cover (front)',track]);
  fixtures.push(track);
 }
 await evaluate(`orbitDesktop.library('import-dropped',{paths:${JSON.stringify(fixtures)}})`);
 await evaluate("orbitDesktop.library('scan')");
 await evaluate("window.dispatchEvent(new Event('orbit-library-change'))");
 await until('imported audio',()=>evaluate("Boolean(document.querySelector('.orbit-blueprint-home button'))"));
 if(process.argv.includes('--xbox-webgl')){
  await evaluate("localStorage.setItem('orbit-visualizer-options-v1',JSON.stringify({xbox:{quality:'high'}}))");
 }else if(process.argv.includes('--xbox-balanced')){
  await evaluate("localStorage.setItem('orbit-visualizer-options-v1',JSON.stringify({xbox:{quality:'balanced'}}))");
 }
 await click('Shuffle play');
 await until('music is playing',()=>evaluate(`! ${audio}.paused&&${audio}.currentTime>.1`));
 if(process.argv.includes('--inherited-fullscreen')){
  await evaluate("orbitDesktop.entertainment('fullscreen',{enabled:true})");
  await until('fullscreen before opening the visualizer',native);
 }
 if(await evaluate(`Boolean(${byLabel('Visualize')})`))await click('Visualize');
 else if(process.argv.includes('--inherited-fullscreen')){
  await click('Open now playing');
  await click('Show visualizer');
 }else await click('Visualize');
 await until('windowed visualizer',()=>evaluate(`Boolean(document.querySelector('${visual}'))`));
 await selectMode('xbox');
}
async function selectMode(mode){
 let current=await evaluate(`document.querySelector('${visual}').dataset.visualizer`);
 assert.ok(modes.includes(current));
 while(current!==mode){
  await move();
  await click('Cycle visualizer',overlay);
  current=modes[(modes.indexOf(current)+1)%modes.length];
  await modeIs(current);
 }
}
async function checkFullscreen(){
 await until('native fullscreen',native);
 let stableSince=0;
 const result=await until('full display canvas',async()=>{
  const current=await measure();
  const full=current.stage&&bufferFits(current)&&current.page.every((value,index)=>Math.abs(value-current.screen[index])<=2);
  if(!full){stableSince=0;return false;}
  if(!stableSince)stableSince=Date.now();
  return Date.now()-stableSince>=650&&current;
 });
 assert.equal(result.nowHeader,'none');
 fits(result);
 return result;
}
async function checkOverlayMotion(){
 const motion=await evaluate(`(()=>{
  const track=document.querySelector('.orbit-viz-track');
  return [getComputedStyle(track).animationName,getComputedStyle(track.parentElement).transitionDuration];
 })()`);
 assert.deepEqual(motion,['orbit-viz-track-in','0.19s']);
}
async function checkScopeTraces(){
 await until('three rendered scope traces',()=>evaluate(`(()=>{
  const canvas=document.querySelector('${visual}');
  const context=canvas.getContext('2d');
  const {data}=context.getImageData(Math.floor(canvas.width*.36),0,1,canvas.height);
  let separated=0,previous=false;
  for(let row=Math.floor(canvas.height*.25);row<canvas.height*.75;row++){
   const offset=row*4;
   const bright=Math.max(data[offset],data[offset+1],data[offset+2])>80;
   if(bright&&!previous)separated++;
   previous=bright;
  }
  return separated===3;
 })()`));
}
async function record(mode){
 if(!process.argv.includes('--record'))return;
 const frames=mkdtempSync(path.join(output,'frames-'));
 const times=[];
 onScreencastFrame=({data,metadata,sessionId})=>{
  void request('Page.screencastFrameAck',{sessionId}).catch(()=>{});
  writeFileSync(path.join(frames,`${times.length}.jpg`),Buffer.from(data,'base64'));
  times.push(metadata.timestamp);
 };
 try{
  await request('Page.startScreencast',{format:'jpeg',quality:82,maxWidth:960,maxHeight:600});
  const started=Date.now();
  await sleep(process.argv.includes('--bass-demo')?10500:4300);
  while(times.length<=18&&Date.now()-started<25000)await sleep(400);
  await request('Page.stopScreencast');
  assert.ok(times.length>18,`${mode} screencast delivered ${times.length} frames`);
  const fps=(times.length-1)/(times.at(-1)-times[0]);
  execFileSync('ffmpeg',['-y','-hide_banner','-loglevel','error','-threads','2','-framerate',String(fps),
   '-start_number','0','-i',path.join(frames,'%d.jpg'),'-vf','pad=ceil(iw/2)*2:ceil(ih/2)*2',
   '-c:v','libx264','-threads','2','-pix_fmt','yuv420p',
   path.join(output,'fullscreen-'+mode+'.mp4')],{timeout:18000});
 }finally{
  onScreencastFrame=undefined;
  rmSync(frames,{recursive:true,force:true});
 }
}
const controller=async index=>{
 const change=pressed=>evaluate(`(()=>{
  __orbitTestPad.buttons[${index}]={pressed:${pressed},value:${pressed?1:0},touched:${pressed}};
  return __orbitPadReads;
 })()`);
 const waitAfter=reads=>until('controller poll',()=>evaluate(`document.hasFocus()&&__orbitPadReads>=${reads+2}`));
 const started=await change(true);
 try{await waitAfter(started)}
 finally{await waitAfter(await change(false))}
};
const restored=initial=>until('restored window',async()=>{
 const current=await measure();
 return current.stage&&!await native()&&bufferFits(current)&&JSON.stringify(current.page)===JSON.stringify(initial);
});

try{
 const interactionsOnly=process.argv.includes('--interactions-only');
 const xboxAuto=process.argv.includes('--xbox-automatic');
 const xboxEngine=process.argv.includes('--xbox-webgl')||xboxAuto?'webgl':process.argv.includes('--xbox-canvas')?'canvas':null;
 if(interactionsOnly&&await evaluate(`Boolean(document.querySelector('${visual}'))`)){
  await request('Runtime.enable');
  await selectMode('xbox');
 }else await prepare();
 if(process.argv.includes('--inherited-fullscreen')){
  await changeOptions({visibility:'always'});
  await checkFullscreen();
  const visibleExit=await evaluate(`Boolean(${byLabel('Exit fullscreen visualizer',overlay)})`);
  console.log('Visualizer shows fullscreen exit when opened fullscreen:',visibleExit);
  assert.ok(visibleExit,'Visualizer recognizes fullscreen entered by the app');
  await evaluate(`window.__sameAudio=${audio};window.__fullscreenPosition=__sameAudio.currentTime`);
  await screenshot('inherited-fullscreen-visualizer');
  await click('Exit fullscreen visualizer',overlay);
  await until('exit restores the window',async()=>!(await native()));
  await until('restored visualizer extent',async()=>{
   const result=await measure();
   return result.page[0]<result.screen[0]&&bufferFits(result);
  });
  assert.ok(await evaluate(`__sameAudio===${audio}&&${audio}.currentTime>=__fullscreenPosition&&!${audio}.paused`));
  assert.deepEqual(errors,[]);
  console.log('PASS fullscreen inherited by Visualize can be exited without interrupting music');
 }else if(process.argv.includes('--hardware-windowed')){
  const graphics=await evaluate(`(()=>{
   const gl=document.createElement('canvas').getContext('webgl');
   const debug=gl?.getExtension('WEBGL_debug_renderer_info');
   const renderer=debug?gl.getParameter(debug.UNMASKED_RENDERER_WEBGL):null;
   gl?.getExtension('WEBGL_lose_context')?.loseContext();
   return renderer;
  })()`);
  const measurements=[];
  for(const mode of process.argv.includes('--xbox-only')?['xbox']:modes){
   await selectMode(mode);
   await modeIs(mode);
   await sleep(2500);
   measurements.push(await frameSample(mode,'windowed'));
   await screenshot('windowed-'+mode);
  }
  console.log('GPU renderer',graphics);
  console.log(JSON.stringify(measurements,null,2));
  writeFileSync(path.join(output,'hardware-performance.json'),JSON.stringify({graphics,measurements},null,2));
  assert.ok(graphics&&!/swiftshader|llvmpipe|software/i.test(graphics),'hardware WebGL renderer required');
  assert.equal(measurements[0].engine,'webgl');
  console.log('PASS hardware windowed rendering for all selected modes');
 }else if(xboxEngine){
  await changeOptions({visibility:'always'});
  const initial=(await measure()).page;
  await restored(initial);
  await until('Xbox '+xboxEngine+' renderer',async()=> (await measure()).engine===xboxEngine);
  assert.equal((await measure()).engine,xboxEngine);
  await screenshot('windowed-xbox');
  await click('Fullscreen visualizer',overlay);
  await checkFullscreen();
  if(xboxAuto){
   await sleep(6000);
   console.log('Xbox graphics',await evaluate(`(()=>{
    const gl=document.querySelector('${visual}').getContext('webgl');
    const debug=gl?.getExtension('WEBGL_debug_renderer_info');
    return debug?gl.getParameter(debug.UNMASKED_RENDERER_WEBGL):null;
   })()`));
  }
  const measured=await frameSample('xbox','fullscreen');
  assert.equal(measured.engine,xboxEngine);
  await screenshot('fullscreen-xbox');
  await record('xbox');
  await click('Exit fullscreen visualizer',overlay);
  await restored(initial);
  console.log('PASS: Xbox rendered windowed and fullscreen. '+JSON.stringify(measured));
 }else if(process.argv.includes('--baseline')){
  try{await click('Fullscreen player','.now-header');}catch{}
  await sleep(950);
  console.log('Baseline fullscreen',JSON.stringify(await measure()),'native flag',await native());
  await screenshot('fullscreen-baseline');
  await key('Escape','Escape',27);
  writeFileSync(path.join(output,'baseline-metrics.json'),JSON.stringify(await frameSample('xbox','before'),null,2));
 }else{
  await changeOptions({visibility:'always'});
  const measurements=[];
  const initial=(await measure()).page;
  await restored(initial);
  await checkOverlayMotion();
  await request('Emulation.setDeviceMetricsOverride',{width:900,height:650,deviceScaleFactor:1,mobile:false});
  fits(await until('compact windowed visualizer',async()=>{
   const shape=await measure();
   return shape.stage&&shape.page[0]===900&&bufferFits(shape)&&shape;
  }));
  assert.ok(await evaluate(`(()=>{
   const boxes=[...document.querySelectorAll('.orbit-viz-info,.orbit-viz-transport,.orbit-viz-side')].map(node=>node.getBoundingClientRect());
   return boxes.every((box,index)=>box.width>0&&box.right<=innerWidth&&(!index||boxes[index-1].right<=box.left));
  })()`));
  await request('Emulation.clearDeviceMetricsOverride');
  await restored(initial);
  for(const mode of interactionsOnly?[]:modes){
   await selectMode(mode);
   await sleep(450);
   const windowed=await measure();
   fits(windowed);
   assert.equal(windowed.nowHeader,'none');
   await screenshot('windowed-'+mode);
   measurements.push(await frameSample(mode,'windowed'));
   await evaluate(`window.__sameCanvas=document.querySelector('${visual}');window.__sameAudio=${audio};window.__time=__sameAudio.currentTime`);
   await click('Fullscreen visualizer',overlay);
   await checkFullscreen();
   await checkOverlayMotion();
   assert.ok(await evaluate(`__sameCanvas===document.querySelector('${visual}')&&__sameAudio===${audio}&&__sameAudio.currentTime>=__time&&!__sameAudio.paused`));
   assert.equal(await evaluate(`document.querySelectorAll('${visual}').length`),1);
   await sleep(350);
   await screenshot('fullscreen-'+mode);
   measurements.push(await frameSample(mode,'fullscreen'));
   if(mode==='oscilloscope')await checkScopeTraces();
   await record(mode);
   await click('Exit fullscreen visualizer',overlay);
   await restored(initial);
  }
  if(!interactionsOnly)writeFileSync(path.join(output,'performance.json'),JSON.stringify(measurements,null,2));
  if(process.argv.includes('--stress')){
   const before=await request('Memory.getDOMCounters');
   await evaluate(`window.__stressAudio=${audio};window.__stressBackdrop=document.querySelector('.orbit-shell-backdrop-motion');true`);
   const started=performance.now();
   for(let index=0;index<50;index++){
    const mode=await evaluate(`document.querySelector('${visual}').dataset.visualizer`);
    await key('v','KeyV',86);
    await modeIs(modes[(modes.indexOf(mode)+1)%modes.length]);
    const previous=await evaluate("document.querySelector('.orbit-viz-copy strong').textContent");
    await evaluate(`${audio}.currentTime=0`);
    await key(index%2?'p':'n',index%2?'KeyP':'KeyN',index%2?80:78);
    await until('track changed',()=>evaluate(`document.querySelector('.orbit-viz-copy strong').textContent!==${JSON.stringify(previous)}`));
    await key('f','KeyF',70);
    await until('fullscreen hides and pauses the same backdrop',async()=>{
     const shape=await measure();
     return await native()&&bufferFits(shape)&&shape.page.every((value,side)=>Math.abs(value-shape.screen[side])<=2)&&
      await evaluate(`Boolean(${byLabel('Exit fullscreen visualizer',overlay)})&&getComputedStyle(window.__stressBackdrop).animationPlayState==='paused'`);
    });
    await key('Escape','Escape',27);
    try{await restored(initial)}catch(error){
     console.error('Fullscreen stress state',JSON.stringify({index,initial,window:await measure(),fullscreen:await native()}));
     throw error;
    }
    assert.ok(await evaluate(`window.__stressAudio===${audio}&&!window.__stressAudio.paused&&
     window.__stressBackdrop===document.querySelector('.orbit-shell-backdrop-motion')`));
   }
   const report={cycles:50,wallSeconds:(performance.now()-started)/1000,before,after:await request('Memory.getDOMCounters')};
   writeFileSync(path.join(output,'visualizer-stress.json'),JSON.stringify(report,null,2));
   console.log('PASS repeated visualizer, fullscreen and track changes',JSON.stringify(report));
  }
  await key('f','KeyF',70);
  await checkFullscreen();
  await selectMode('xbox');
  await selectMode('oscilloscope');
  await selectMode('lines');
  await key('Escape','Escape',27);
  await restored(initial);
  await key('f','KeyF',70);
  await checkFullscreen();
  const volume=()=>evaluate(`${audio}.volume`);
  await key('ArrowDown','ArrowDown',40);
  await until('volume down',async()=>await volume()<1);
  const unmuted=await volume();
  await key('m','KeyM',77);
  await until('muted',async()=>await volume()===0);
  await key('m','KeyM',77);
  await until('restored volume',async()=>await volume()===unmuted);
  await evaluate(`document.querySelector('${overlay}').focus()`);
  await key(' ','Space',32);
  await until('paused',()=>evaluate(`${audio}.paused`));
  await key(' ','Space',32);
  await until('playing',()=>evaluate(`!${audio}.paused`));
  const beforeSeek=await evaluate(`${audio}.currentTime`);
  await key('ArrowRight','ArrowRight',39);
  await until('seek forward',()=>evaluate(`${audio}.currentTime>${beforeSeek+8}`));
  const title=()=>evaluate("document.querySelector('.orbit-viz-copy strong')?.textContent");
  const first=await title();
  const oldArt=await evaluate("document.querySelector('.orbit-viz-cover img')?.src");
  await key('n','KeyN',78);
  await until('next title',async()=>await title()!==first);
  await until('art and artist changed',()=>evaluate(`(()=>{const copy=document.querySelector('.orbit-viz-copy');
   const names={'Aurora Transit':'Orbit Test Ensemble','Night Frequency':'Orbit Test Quartet'};
   const art=document.querySelector('.orbit-viz-cover img');
   return names[copy.querySelector('strong').textContent]===copy.querySelector('span')?.textContent&&
    art?.naturalWidth>1&&art.src!==${JSON.stringify(oldArt??'')};})()`));
  assert.ok(await evaluate(`${audio}.currentTime<4`));
  await key('p','KeyP',80);
  await until('previous title',async()=>await title()===first);
  for(const next of ['neon-rift','obsidian','prism','phosphor','xbox']){await key('v','KeyV',86);await modeIs(next);}

  for(const visibility of ['controls','immersive','track','always']){
   await changeOptions({visibility,delay:1,trackChange:false});
   await evaluate(`document.querySelector('${overlay}').focus()`);
   await move();
   await toggleData('controls',true);
   await sleep(1500);
   await toggleData('controls',visibility==='always');
   await toggleData('info',visibility!=='immersive');
   if(visibility!=='always')assert.ok(await evaluate("document.querySelector('.orbit-viz-side').inert"));
  }
  await key('h','KeyH',72);
  await toggleData('controls',false);
  await key('h','KeyH',72);
  await toggleData('controls',true);
  await changeOptions({visibility:'immersive',trackChange:true,delay:1});
  await move();
  await sleep(1450);
  const beforeChange=await title();
  await evaluate("window.dispatchEvent(new CustomEvent('orbit-visualizer-command',{detail:'next'}))");
  await until('song change',async()=>await title()!==beforeChange);
  await sleep(1450);
  await toggleData('controls',false);
  await toggleData('info',true);
  await toggleData('info',false);
  await changeOptions({visibility:'always',reducedMotion:true,transport:false});
  await toggleData('controls',true);
  assert.ok(await evaluate("!document.querySelector('.orbit-viz-transport')&&document.querySelector('.orbit-visualizer-overlay').dataset.motion==='off'"));
  assert.equal(await evaluate("getComputedStyle(document.querySelector('.orbit-viz-track')).animationName"),'none');
  await changeOptions({reducedMotion:false,transport:true});
  await evaluate(`localStorage.setItem('orbit-global-rgb-v1',JSON.stringify({mode:'cycle',color:'#36dcab',brightness:85,speed:1}));
   window.dispatchEvent(new Event('orbit-rgb-change'))`);
  const accent=await evaluate("document.documentElement.style.getPropertyValue('--orbit-live-accent')");
  await selectMode('lines');
  await until('RGB clock changes during visualizer switch',()=>evaluate(`document.documentElement.style.getPropertyValue('--orbit-live-accent')!==${JSON.stringify(accent)}`));
  assert.ok(await evaluate(`getComputedStyle(document.querySelector('${overlay}')).getPropertyValue('--viz-accent').trim()===
   document.documentElement.style.getPropertyValue('--orbit-live-accent')`));

  const sizes=[[1280,720,1],[2560,1440,1],[3840,2160,1],[3440,1440,1],[1366,768,2]];
  for(const [width,height,deviceScaleFactor] of sizes){
   await request('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor,mobile:false});
   fits(await until('sized canvas',async()=>{
    const result=await measure();
    return result.page[0]===width&&result.page[1]===height&&bufferFits(result)&&result;
   }));
   const noOverlap=await evaluate(`(()=>{
    const rects=[...document.querySelectorAll('.orbit-viz-info,.orbit-viz-transport,.orbit-viz-side')]
     .map(e=>e.getBoundingClientRect());
    const toggle=document.querySelector('.orbit-viz-switch button').getBoundingClientRect();
    const fits=r=>r.left>=0&&r.top>=0&&r.right<=innerWidth&&r.bottom<=innerHeight;
    return fits(toggle)&&rects.every((r,i)=>fits(r)&&(!i||rects[i-1].right<=r.left)&&
     (r.top>=toggle.bottom||r.right<=toggle.left||r.left>=toggle.right));
   })()`);
   assert.ok(noOverlap,'overlay regions fit at '+width+'x'+height+' @ '+deviceScaleFactor);
  }
  await request('Emulation.clearDeviceMetricsOverride');
  await checkFullscreen();
  await request('Emulation.setFocusEmulationEnabled',{enabled:true});
  await evaluate(`window.__orbitTestPad={index:0,connected:true,axes:[0,0,0,0],buttons:Array.from({length:17},()=>({pressed:false,value:0,touched:false}))};
   window.__orbitPadReads=0;
   Object.defineProperty(navigator,'getGamepads',{configurable:true,value:()=>{__orbitPadReads++;return [__orbitTestPad]}});`);
  for(const next of ['neon-rift','obsidian','prism','phosphor','xbox']){await controller(2);await modeIs(next);}
  await controller(3);
  await toggleData('controls',false);
  await controller(3);
  await toggleData('controls',true);
  await controller(6);
  await until('controller volume',async()=>await volume()<unmuted);
  await controller(1);
  await restored(initial);
  await controller(1);
  await until('controller closes visualizer',()=>evaluate("!document.querySelector('.now-playing:popover-open')"));
  await controller(2);
  await until('controller opens visualizer from Music',()=>evaluate("Boolean(document.querySelector('.orbit-visualizer-overlay'))"));
  await evaluate("delete navigator.getGamepads");
  await request('Emulation.setFocusEmulationEnabled',{enabled:false});
  await move();
  await click('Back to music',overlay);
  await until('Now Playing closed',()=>evaluate("!document.querySelector('.now-playing:popover-open')"));
  await evaluate("window.dispatchEvent(new CustomEvent('orbit-desktop-navigate',{detail:'Settings'}))");
  await click('Visualizers','.settings-tabs');
  await until('fullscreen settings',()=>evaluate("Boolean(document.querySelector('.orbit-fullscreen-visualizer-settings'))"));
  await screenshot('visualizer-settings');
  await request('Page.reload');
  await until('reloaded app shell',()=>evaluate("Boolean(document.querySelector('.orbit-desktop-shell'))"));
  assert.equal(await evaluate(`JSON.parse(localStorage.getItem(${JSON.stringify(settingsKey)})).visibility`),'always');
  assert.equal(await evaluate("localStorage.getItem('orbit-visualizer')"),'xbox');
  console.log('PASS: direct cycling in the shared windowed and fullscreen layout, display coverage, playback continuity, controls, artwork and metadata, auto-hide, simulated controller, theme clock and persisted settings.');
 }
 assert.deepEqual(errors,[]);
}finally{ws.close();}
