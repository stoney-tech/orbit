const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const app=path.resolve(__dirname,'../../linux-release/work/orbit-about-website/.sites-checkout/app');
const ts=require(path.join(app,'../node_modules/typescript'));
const loaded=new Map();
function load(name){
 const file=path.resolve(app,name+'.ts');
 if(loaded.has(file))return loaded.get(file);
 const module={exports:{}};loaded.set(file,module.exports);
 const {outputText}=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}});
 new Function('module','exports','require',outputText)(module,module.exports,id=>{
  if(id.endsWith('.css'))return {};
  if(id.startsWith('.'))return load(path.relative(app,path.resolve(path.dirname(file),id)));
  return require(id);
 });
 return module.exports;
}
const {ReactiveAnalysis,isCurrentReactive}=load('reactive-analysis');
const {TerrainHistory,TerrainMesh,TerrainAutoQuality,terrainTiers}=load('plasma-terrain');
const bins=512,fftSize=bins*2;
function measuredSine(frequency,rate=48000,amplitude=.23){
 const signal=Float64Array.from({length:fftSize},(_,n)=>amplitude*Math.sin(2*Math.PI*frequency*n/rate)*
  (.42-.5*Math.cos(2*Math.PI*n/fftSize)+.08*Math.cos(4*Math.PI*n/fftSize)));
 return Float32Array.from({length:bins},(_,bin)=>{
  let re=0,im=0;
  for(let n=0;n<fftSize;n++){
   const phase=2*Math.PI*bin*n/fftSize;
   re+=signal[n]*Math.cos(phase);im-=signal[n]*Math.sin(phase);
  }
  return 20*Math.log10(Math.max(1e-14,Math.hypot(re,im)/fftSize));
 });
}
function settled(features,data,epoch=0,rate=48000,start=0){
 let sample;
 for(let i=0;i<45;i++)sample=features.measure(data,rate,epoch,start+i/60,1000+(start+i/60)*1000,.16,.23,true);
 return sample;
}
test('six bands follow measured equal-level PCM tones and keep the compact spectrum bounded',()=>{
 for(const [band,hz] of [45,100,250,800,2400,8000].entries()){
  const features=new ReactiveAnalysis(fftSize),data=measuredSine(hz);
  const sample=settled(features,data);
  const dominant=Array.from(sample.bands).indexOf(Math.max(...sample.bands));
  assert.equal(dominant,band,hz+' Hz');
  assert.ok(sample.bands[band]>.4);
  assert.ok([...sample.spectrum,...sample.bands].every(value=>Number.isFinite(value)&&value>=0&&value<=1));
 }
 const coarse=new ReactiveAnalysis(fftSize);
 assert.equal(settled(coarse,measuredSine(45,96000),0,96000).bands[0],0,'a band finer than the FFT bin is empty');
});
test('silence, pause, stale time and discontinuities cannot manufacture a peak or flux event',()=>{
 const measurement=new ReactiveAnalysis(fftSize),data=measuredSine(100);
 const sample=settled(measurement,data);
 assert.equal(isCurrentReactive(sample,sample.captured+351),false);
 const next=measurement.measure(new Float32Array(bins).fill(-Infinity),48000,7,50,3000,0,0,true);
 assert.equal(next.onset,0);assert.equal(next.flux,0);assert.ok(next.bands.every(value=>value===0));
 for(let i=1;i<90;i++)measurement.measure(data,48000,7,50+i/60,3000+i*16.7,0,0,false);
 assert.ok(next.bands.every(value=>value<.001));
 assert.equal(isCurrentReactive(next,next.captured),false);
});
test('terrain uses fixed media history and preserves full width with a finite resting lattice',()=>{
 const history=new TerrainHistory(),mesh=new TerrainMesh(terrainTiers.balanced.columns,terrainTiers.balanced.rows);
 const features=new ReactiveAnalysis(fftSize),tone=measuredSine(45);
 const quiet=new Float32Array(bins).fill(-Infinity);
 let movement=0;
 for(let i=0;i<160;i++){
  const t=i/60,data=i>10&&i<80?tone:quiet;
  history.update(features.measure(data,48000,0,t,t*1000,data===tone ? .16 : 0,.23,true),t*1000,1/60,1,true);
 }
 mesh.update(history,1);
 for(let row=0;row<mesh.rows;row++){
  const left=row*mesh.columns*6,right=(row*mesh.columns+mesh.columns-1)*6;
  assert.ok(mesh.vertices[left]<=0&&mesh.vertices[right]>=1,'edge coverage row '+row);
  assert.ok(mesh.vertices[left+2]>=0&&mesh.vertices[left+2]<=1);
  const d=mesh.vertices[left+2],scale=1/(.44+d*(1.8+5.76*d));
  for(let c=0;c<mesh.columns;c++)movement=Math.max(movement,.46+.54*scale-mesh.vertices[left+c*6+1]);
 }
 assert.ok(movement>.005,'measured bass survives in the propagated rows');
 assert.equal(mesh.indices.length,(mesh.rows-1)*(mesh.columns-1)*6);
 assert.ok(mesh.vertices.every(Number.isFinite));
 history.clear();mesh.update(history,1);
 assert.ok(mesh.vertices.filter((value,i)=>i%6===5).every(value=>value===0),'quiet grid has no fabricated energy');
});
test('Neon flight fills the foreground and keeps depth and world rows continuous at every recycle',()=>{
 const history=new TerrainHistory();
 const input={available:true,playing:true,epoch:0,position:0,captured:0,rms:.2,bands:new Float32Array(6).fill(1),spectrum:new Float32Array(48).fill(1)};
 for(let k=0;k<270;k++){
  input.position=k/60;input.captured=k*1000/60;
  history.update(input,input.captured,1/60,1,true);
 }
 for(const rows of [32,44,56,88]){
  const cols=rows*2,mesh=new TerrainMesh(cols,rows),v=mesh.vertices,steps=rows-1;
  for(let tick=0;tick<4*steps;tick++){
   history.phase=tick/(2*steps);mesh.update(history,2);
   for(let c=0;c<cols;c++){
    assert.ok(v[c*6+1]>1,'nearest strip covers bottom at maximum lift');
    if(c)assert.ok(v[c*6]>v[(c-1)*6]);
   }
   for(let r=0;r<rows;r++){
    const i=r*cols*6,d=v[i+2],w=.44+d*(1.8+5.76*d);
    assert.ok(v[i]<0&&v[i+(cols-1)*6]>1,'no side gaps');
    assert.ok(d>=0&&d<=1&&w>0&&Math.abs(d*1.8-.9)<1);
   }
  }
  history.phase=1.999999;mesh.update(history,2);
  const before=v.slice();
  history.phase=0;mesh.update(history,2);
  for(let row=2;row<steps;row++)for(let c=0;c<cols;c++){
   const i=(row*cols+c)*6;
   for(const k of [0,1,2,5])assert.ok(Math.abs(before[i+k]-v[i-6*cols+k])<.0001,'world position and highlights survive wrap');
  }
 }
});
test('near wires approach faster than distant wires, with no flight on stalled, silent or reduced-motion input',()=>{
 for(const hz of [20,30,60]){
  const h=new TerrainHistory(),m=new TerrainMesh(64,32);
  const s={available:true,playing:true,epoch:0,rms:.1,bands:new Float32Array(6),spectrum:new Float32Array(48)};
  let n=0;
  const render=(time,speed=1,moving=true)=>{
   s.position=time;s.captured=++n*1000/hz;
   h.update(s,s.captured,1/hz,speed,moving);m.update(h,1);
  };
  render(0);
  const idx=row=>(row*64+32)*6+1,near=m.vertices[idx(9)],far=m.vertices[idx(21)];
  for(let i=1;i<=hz/10;i++)render(i/hz);
  assert.ok(m.vertices[idx(21)]>far);
  assert.ok(m.vertices[idx(9)]-near>m.vertices[idx(21)]-far);
  const phase=h.phase;
  assert.ok(Math.abs(phase-.1/(2*87*.045))<1e-7);
  render(.1);render(.2,0);s.rms=0;render(.3);s.rms=.1;render(8);render(8.1,1,false);
  assert.equal(h.phase,phase);
 }
});
test('terrain quality can step down only after sustained overload and recover only after sustained headroom',()=>{
 const policy=new TerrainAutoQuality();
 for(let time=30;time<=2100;time+=30)policy.sample(time,30,15);
 assert.equal(policy.tier,'balanced');
 for(let time=2130;time<=4500;time+=30)policy.sample(time,30,15);
 assert.equal(policy.tier,'low');
 for(let time=4516;time<18000;time+=16)policy.sample(time,16,4);
 assert.equal(policy.tier,'low');
 for(let time=18016;time<23500;time+=16)policy.sample(time,16,4);
 assert.equal(policy.tier,'balanced');
});
test('appearance drafts and new scene choices preserve existing values and can be cancelled',()=>{
 const values=new Map([['orbit-appearance-v1',JSON.stringify({background:'nebula',backgroundQuality:'efficient',glow:38,motion:false})]]);
 globalThis.localStorage={getItem:key=>values.get(key)??null};globalThis.window=new EventTarget();
 const prefs=load('appearance');const before=prefs.readAppearance();
 assert.equal(before.background,'nebula');assert.equal(before.backgroundQuality,'efficient');assert.equal(before.glow,38);
 const draft=prefs.validateAppearance({...before,background:'neon-rift',glassStrength:70,jellyAmount:25});
 prefs.previewAppearance(draft);assert.deepEqual(prefs.readDisplayedAppearance(),draft);
 assert.equal(prefs.readAppearance().background,'nebula');prefs.previewAppearance();assert.deepEqual(prefs.readDisplayedAppearance(),before);
 assert.equal(prefs.validateAppearance({background:'unknown'}).background,'orbit');
 delete globalThis.localStorage;delete globalThis.window;
});
test('elastic optical rim displacement is bounded and settles without moving a layout',()=>{
 const {glassElasticOffset}=load('glass/optics');
 assert.equal(glassElasticOffset(0,100),3);assert.ok(glassElasticOffset(.12,3)<0);
 assert.equal(glassElasticOffset(.3,3),0);
 assert.ok(Array.from({length:301},(_,i)=>glassElasticOffset(i/1000,3)).every(n=>Math.abs(n)<=3));
});
test('one display callback schedules queued surfaces and respects cancellation',()=>{
 let seq=0;const raf=new Map();
 globalThis.requestAnimationFrame=callback=>{const id=++seq;raf.set(id,callback);return id;};
 globalThis.cancelAnimationFrame=id=>raf.delete(id);
 const scheduler=load('visualizer-scheduler');const calls=[];
 scheduler.requestVisualFrame(now=>calls.push(now));
 const removed=scheduler.requestVisualFrame(()=>calls.push('removed'));scheduler.cancelVisualFrame(removed);
 assert.equal(raf.size,1);
 const [[id,callback]]=raf;raf.delete(id);callback(12);assert.deepEqual(calls,[12]);assert.equal(raf.size,0);
 delete globalThis.requestAnimationFrame;delete globalThis.cancelAnimationFrame;
});

test('opposite-phase channels stay awake before downmix and the current spectrum is read only once per frame',()=>{
 const meters=[];const connections=[];let byteReads=0,floatReads=0;
 const context={sampleRate:48000,currentTime:0,createChannelSplitter:()=>({connect(){},disconnect(){}}),createAnalyser:()=>{
  const index=meters.length;
  const meter={fftSize:1024,getFloatTimeDomainData:pcm=>{
   for(let i=0;i<pcm.length;i++)pcm[i]=.25*Math.sin(2*Math.PI*100*i/48000)*(index===0?1:-1);
  }};meters.push(meter);return meter;
 }};
 const analyser={context,fftSize,frequencyBinCount:bins,getByteTimeDomainData:data=>data.fill(128),
  getByteFrequencyData:data=>{byteReads++;data.fill(0);},getFloatFrequencyData:data=>{floatReads++;data.fill(-Infinity);},
  getFloatTimeDomainData:data=>data.fill(0)};
 const {registerPlaybackAnalysis,musicChannelPower,musicAnalysis}=load('music-analysis');
 const media={currentTime:1,currentSrc:'fixture',seeking:false,readyState:4},source={connect:node=>connections.push(node),disconnect(){}};
 registerPlaybackAnalysis(analyser,source,media);
 assert.equal(connections.length,1);assert.equal(meters.length,2);
 assert.ok(musicChannelPower(analyser,1000)>.15);
 const a=musicAnalysis(analyser,1000,true),b=musicAnalysis(analyser,1000,true);
 assert.equal(a,b);assert.equal(byteReads,1);assert.equal(floatReads,1);assert.equal(a.intensity,0);assert.ok(a.reactive.rms>.15);
 assert.ok(a.reactive.bands.every(value=>value===0),'anti-phase stereo has real power, but no fabricated mono spectrum');
 const epoch=a.reactive.epoch;
 // A capture gap or changed source cannot publish old transient state as a live onset.
 media.currentTime=2;media.currentSrc='other fixture';musicAnalysis(analyser,2000,true);
 assert.ok(a.reactive.epoch>epoch);assert.equal(a.reactive.onset,0);
});

test('a mono decoded layout differs from an authentic stereo pair with a silent right channel',async()=>{
 const originalWorklet=globalThis.AudioWorkletNode,originalDocument=globalThis.document;
 const nodes=[],connected=[],disconnected=[],topologyConnected=[],topologyDisconnected=[];globalThis.document={baseURI:'file:///fixture/desktop-ui/index.html'};
 globalThis.AudioWorkletNode=class {constructor(context,name,options){assert.equal(name,'orbit-channel-topology');assert.equal(options.numberOfOutputs,0);this.port={close(){}};nodes.push(this);}};
 try{
  const context={sampleRate:48000,currentTime:0,audioWorklet:{addModule:async url=>assert.match(url,/orbit-channel-topology\.js$/)},createChannelSplitter:()=>({connect(){},disconnect(){}}),createAnalyser:()=>({fftSize:1024,getFloatTimeDomainData:()=>{}})};
  const analyser={context,fftSize:1024},media={currentTime:1,currentSrc:'mono',paused:false,seeking:false,readyState:4},source={connect:n=>connected.push(n),disconnect:n=>disconnected.push(n)};
  const topologySource={connect:n=>topologyConnected.push(n),disconnect:n=>topologyDisconnected.push(n)};
  const {registerPlaybackAnalysis,playbackStereo,stereoRouteStatus}=load('music-analysis');registerPlaybackAnalysis(analyser,source,media,topologySource);assert.equal(connected.length,1);assert.equal(topologyConnected.length,0);
  assert.equal(playbackStereo(analyser,1000,true).stereo,false);await new Promise(resolve=>setImmediate(resolve));
  assert.equal(nodes.length,1);assert.equal(topologyConnected[0],nodes[0]);assert.equal(connected.length,1);nodes[0].port.onmessage({data:1});assert.equal(stereoRouteStatus(analyser),'mono');
  assert.equal(playbackStereo(analyser,1020,true).stereo,false);assert.equal(disconnected.length,0);assert.equal(topologyDisconnected.length,1);
  media.currentSrc='stereo-right-silence';assert.equal(playbackStereo(analyser,1100,true).stereo,false);await new Promise(resolve=>setImmediate(resolve));
  assert.equal(nodes.length,2);nodes[1].port.onmessage({data:2});assert.equal(stereoRouteStatus(analyser),'paired');
  const pair=playbackStereo(analyser,1110,true);assert.ok(pair.stereo);assert.ok(pair.right.every(v=>v===0));assert.equal(disconnected.length,0);assert.equal(topologyDisconnected.length,2);
 }finally{if(originalWorklet===undefined)delete globalThis.AudioWorkletNode;else globalThis.AudioWorkletNode=originalWorklet;if(originalDocument===undefined)delete globalThis.document;else globalThis.document=originalDocument;}
});

test('Canvas Neon keeps the optical passes on one bounded, signal-driven ribbon',()=>{
 const render=load('plasma-terrain').createNeonRibbonCanvas();
 let gradients=0,saved=0,points=[],draws=[];
 const ctx={save(){saved++;},restore(){saved--;},
  createLinearGradient(){gradients++;return {addColorStop(){}};},
  beginPath(){points=[];},moveTo(x,y){points.push([x,y]);},lineTo(x,y){points.push([x,y]);},
  fill(){},closePath(){},stroke(){draws.push({points,alpha:this.globalAlpha,width:this.lineWidth});}};
 const frame={time:2,bass:0,level:0,waveLevel:0};
 function renderFrame(quality,gain=1){
  draws=[];render(ctx,1280,720,frame,'#28cdda',gain,'default',quality);
  assert.equal(saved,0);return draws;
 }
 const quiet=renderFrame('low');
 assert.deepEqual(quiet,renderFrame('low'),'same measured frame must paint identically');
 assert.equal(gradients,1);
 assert.equal(quiet.length,12);
 assert.equal(quiet[0].points.length,81);
 assert.equal(quiet[0].points,quiet[1].points);
 assert.equal(quiet[1].points,quiet[2].points);
 assert.ok(quiet[0].width>quiet[1].width&&quiet[1].width>quiet[2].width);
 frame.level=.75;frame.bass=.85;frame.waveLevel=.65;
 const active=renderFrame('low');
 assert.notDeepEqual(active[0].points,quiet[0].points);
 assert.ok(active[2].alpha>quiet[2].alpha&&active[3].alpha>quiet[3].alpha);
 assert.equal(renderFrame('high')[0].points.length,113);
 assert.equal(renderFrame('balanced')[0].points.length,97);
 assert.equal(renderFrame('low',0).length,0);
 assert.equal(gradients,1);
});
