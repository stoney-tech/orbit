const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const root=path.resolve(__dirname,'../..');
const app=path.join(root,'linux-release/work/orbit-about-website/.sites-checkout/app');
const ts=require(path.join(app,'../node_modules/typescript'));
const modules=new Map();
function load(name){
 const file=path.resolve(app,name+'.ts');if(modules.has(file))return modules.get(file);
 const exports={};modules.set(file,exports);
 const {outputText}=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}});
 new Function('exports','require',outputText)(exports,id=>{
  if(id.endsWith('.glsl'))return {default:fs.readFileSync(path.resolve(path.dirname(file),id),'utf8')};
  if(id.startsWith('.'))return load(path.relative(app,path.resolve(path.dirname(file),id)));
  return require(id);
 });return exports;
}
const {DimensionMotion,dimensionSeed,playbackDimensionMotion}=load('dimension-motion');
const {PhosphorTrail}=load('phosphor');
const prefs=load('visualizer-preferences');
function frame(time,bass=.3,mid=.22,treble=.14,onset=0){
 return {bands:Float32Array.of(bass*.8,bass,mid,mid,mid,treble),spectrum:new Float32Array(48),epoch:1,position:time,captured:time*1000,
  sampleRate:48000,available:true,playing:true,rms:.15,peak:.24,flux:onset*.2,onset};
}
function advance(motion,time,dt,world='journey',signal=frame(time)){
 return motion.update('prism',world,signal,time*1000,dt,true,1,1,1,.41,'default','#14d7ff',1,1);
}
test('Dimension presets migrate H96 selection, preserve old per-mode tuning and keep legacy backgrounds',()=>{
 const values=new Map([['orbit-visualizer','plasma-terrain'],['orbit-visualizer-options-v1',JSON.stringify({'plasma-terrain':{speed:1.25,sensitivity:1.6,quality:'low'},oscilloscope:{scopeStyle:'strands'}})]]);
 const store={getItem:key=>values.get(key)??null,setItem:(key,value)=>values.set(key,value)};
 assert.equal(prefs.readVisualMode(store),'neon-rift');assert.equal(values.get('orbit-visualizer'),'neon-rift');
 assert.equal(prefs.readVisualizerOptions('neon-rift',store).speed,1.25);assert.equal(prefs.readVisualizerOptions('neon-rift',store).sensitivity,1.6);
 assert.equal(prefs.readVisualizerOptions('oscilloscope',store).scopeStyle,'strands');
 const chosen={...prefs.visualizerDefaults.prism,world:'liquid',palette:'warm'};
 prefs.writeVisualizerOptions('prism',chosen,store);assert.deepEqual(prefs.readVisualizerOptions('prism',store),chosen);
 const {validateAppearance}=load('appearance');assert.equal(validateAppearance({background:'plasma-terrain'}).background,'neon-rift');
 assert.equal(validateAppearance({background:'prism'}).background,'prism');
 assert.equal(validateAppearance({background:'dimension-prism',backgroundWorld:'cathedral'}).backgroundWorld,'cathedral');
});
test('continuous journey progresses through five worlds with bounded periodic camera and a rate-limited transition',()=>{
 const motion=new DimensionMotion(3069),seen=new Set(),starts=[];let previousTo=0,previousTravel=motion.frame.travel;
 for(let i=0;i<30*60*30;i++){
  const time=i/30,signal=frame(time,.65,.4,.3,.7),f=advance(motion,time,1/30,'journey',signal);
  assert.ok(f.time>=0&&f.time<3072&&f.travel>=0&&f.travel<3072&&f.blend>=0&&f.blend<=1);
  if(f.to!==previousTo){starts.push(time);previousTo=f.to;}seen.add(f.to);
  let delta=(f.travel-previousTravel+3072)%3072;assert.ok(delta<.07,'camera never teleports');previousTravel=f.travel;
 }
 assert.deepEqual([...seen].sort(),[0,1,2,3,4]);assert.ok(starts.length>40);
 assert.ok(starts.every((time,index)=>index===0||time-starts[index-1]>=15.95));
});
test('manual worlds preserve travel and start with correct saved world; reduced motion stops camera',()=>{
 const motion=new DimensionMotion(),first=advance(motion,0,1/60,'cathedral');assert.equal(first.to,1);assert.equal(first.blend,1);
 const position=first.travel;const changed=advance(motion,.1,.1,'portals');assert.equal(changed.from,1);assert.equal(changed.to,3);assert.ok(changed.travel>position);
 for(let i=1;i<=250;i++)advance(motion,.1+i/60,1/60,'portals');assert.equal(motion.frame.blend,1);assert.equal(motion.frame.from,3);
 const before=motion.frame.travel;motion.update('prism','mandala',frame(5),5000,.1,false,1,1,1,.5,'default','#12d8ff',1,1);
 assert.equal(motion.frame.travel,before);assert.equal(motion.frame.to,2);assert.equal(motion.frame.bass,0);assert.equal(motion.frame.blend,1);
 assert.equal(dimensionSeed('Orbit Test','Signal'),dimensionSeed('Orbit Test','Signal'));assert.notEqual(dimensionSeed('Orbit Test','Signal'),dimensionSeed('Orbit Test','Other'));
});
test('a queued manual world completes even when the visual blend rounds to one first',()=>{
 const motion=new DimensionMotion();
 advance(motion,0,1/60,'cathedral');
 advance(motion,.4,.4,'portals');
 // Manual handoffs now complete in 840 ms, independently of the longer Journey.
 const nearEnd=advance(motion,.839999,.439999,'portals');
 assert.equal(nearEnd.blend.toFixed(3),'1.000');assert.equal(nearEnd.from,1);
 advance(motion,.85,.010001,'liquid');
 assert.equal(motion.frame.from,3);assert.equal(motion.frame.to,4);assert.ok(motion.frame.blend<1);
 for(let i=1;i<=55;i++)advance(motion,.85+i/60,1/60,'liquid');
 assert.equal(motion.frame.from,4);assert.equal(motion.frame.to,4);assert.equal(motion.frame.blend,1);
 advance(motion,1.8,.1,'portals');advance(motion,1.9,.1,'mandala');
 const distance=motion.frame.travel;
 motion.update('prism','tunnel',frame(2),2000,.1,false,1,1,1,.5,'default','#12d8ff',1,1);
 assert.equal(motion.frame.from,0);assert.equal(motion.frame.to,0);assert.equal(motion.frame.blend,1);assert.equal(motion.frame.travel,distance);
 advance(motion,2.1,.1,'tunnel');assert.equal(motion.frame.to,0);
});
test('latest rapid manual request wins before reduced motion, on return and after a reversal',()=>{
 for(const progress of [.15,.4,.6,.9]){
  const motion=new DimensionMotion();
  advance(motion,0,.01,'cathedral');
  advance(motion,.42,.42*progress,'portals');advance(motion,.84,.42*progress,'portals');
  advance(motion,.85,.01,'liquid');
  const frozen=motion.frame.travel;
  motion.update('prism','liquid',frame(.86),860,.01,false,1,1,1,.41,'default','#14d7ff',1,1);
  assert.deepEqual([motion.frame.from,motion.frame.to,motion.frame.blend,motion.frame.travel],[4,4,1,frozen]);
  advance(motion,.87,.01,'liquid');assert.equal(motion.frame.to,4);
  advance(motion,1,.13,'cathedral');advance(motion,1.17,.17,'portals');advance(motion,1.19,.02,'mandala');
  for(let i=1;i<=66;i++)advance(motion,1.19+i/60,1/60,'mandala');
  assert.deepEqual([motion.frame.from,motion.frame.to,motion.frame.blend],[2,2,1]);
  motion.update('prism','tunnel',frame(4),4000,.016,true,1,1,1,.41,'default','#14d7ff',1,1,true);
  assert.deepEqual([motion.frame.from,motion.frame.to,motion.frame.blend],[0,0,1]);
 }
});
test('background cannot overwrite fullscreen state and a second draw in one RAF never advances the clock twice',()=>{
 const analyser={},stage=playbackDimensionMotion(analyser,'prism',2),back=playbackDimensionMotion(analyser,'prism',2,true);
 assert.notEqual(stage,back);assert.equal(stage,playbackDimensionMotion(analyser,'prism',20));
 advance(stage,2,.05,'liquid');const travel=stage.frame.travel;
 advance(back,2,.05,'mandala');advance(stage,2,.05,'liquid');
 assert.equal(stage.frame.to,4);assert.equal(back.frame.to,2);assert.equal(stage.frame.travel,travel);
 assert.ok(stage.frame.bass>0);
 const discontinuous={...frame(2.1,0,0,0),rms:0,epoch:3};
 advance(stage,2.1,.1,'liquid',discontinuous);
 assert.deepEqual([stage.frame.bass,stage.frame.mid,stage.frame.treble,stage.frame.rms,stage.frame.onset],[0,0,0,0,0]);
 advance(stage,2.2,.1,'liquid');advance(stage,2.3,.1,'liquid',{...frame(2.3),playing:false});
 assert.equal(stage.frame.rms,0);
});
function traceSample(phase=1,stereo=true,quiet=false){
 const left=Float32Array.from({length:1024},(_,i)=>quiet?0:.2*Math.sin(i*.05));
 const right=Float32Array.from(left,x=>x*phase);
 return {left,right:stereo?right:undefined,stereo,captured:1000,position:1,epoch:1,rms:quiet?0:.14,peak:.2,sampleRate:48000};
}
function lastPoints(trail,now){let result;trail.each(now,(positions,start,count)=>{result=Array.from(positions.subarray(start,start+count*2));});return result;}
test('Phosphor X–Y is the real paired sample path for same phase, anti-phase and silent right',()=>{
 for(const phase of [1,-1,0]){
  const trail=new PhosphorTrail(),sample=traceSample(phase);trail.update(sample,'xy','high',1000,1,true);
  const pts=lastPoints(trail,1000);assert.ok(pts.length>200);
  for(let i=0;i<pts.length;i+=2)assert.ok(Math.abs(pts[i+1]-pts[i]*phase)<1e-5);
  assert.ok(pts.every(Number.isFinite));assert.ok(pts.every(v=>Math.abs(v)<=.86));
 }
});
test('Phosphor mono and missing/silent PCM cannot fabricate a stereo trace; waveform is honestly available',()=>{
 const trail=new PhosphorTrail(),mono=traceSample(0,false);
 trail.update(mono,'xy','balanced',1000,1,true);assert.equal(lastPoints(trail,1000),undefined);
 trail.update(mono,'waveform','balanced',1000,1,true);const values=lastPoints(trail,1000);assert.ok(values.length>10&&values[0]<-.9&&values.at(-2)>.9);
 trail.update({...mono,epoch:2,rms:0},'waveform','balanced',1050,1,true);assert.equal(lastPoints(trail,1050),undefined);
 trail.update(traceSample(1,true,true),'xy','balanced',1000,1,true);assert.equal(lastPoints(trail,1000),undefined);
 const actual=traceSample(1);trail.update(actual,'derived','balanced',1000,1,true);assert.ok(lastPoints(trail,1000).some((v,i,a)=>i%2===0&&Math.abs(v-a[i+1])>.01));
 assert.equal(lastPoints(trail,1700),undefined,'bounded persistence decays without invented motion');
});
test('Phosphor preserves quadrature, 3:2, and a one-sample paired impulse at every quality',()=>{
 for(const quality of ['low','balanced','high']){
  for(const [fx,fy,phase] of [[1,1,Math.PI/2],[3,2,0]]){
   const trail=new PhosphorTrail(),s=traceSample();
   const period=2*Math.PI/s.left.length;
   for(let i=0;i<s.left.length;i++){s.left[i]=Math.sin(fx*i*period)*.2;s.right[i]=Math.sin(fy*i*period+phase)*.2;}
   trail.update(s,'xy',quality,1000,1,true);const xy=lastPoints(trail,1000);
   const max=Math.max(...xy);assert.ok(max>.2);
   for(let i=0;i<xy.length;i+=2){
    const x=xy[i]/max,y=xy[i+1]/max;
    if(fx===1)assert.ok(Math.abs(x*x+y*y-1)<.002);
    else assert.ok(Math.abs((1-2*x*x)**2+(3*y-4*y*y*y)**2-1)<.004);
   }
  }
  const trail=new PhosphorTrail(),s=traceSample();
  s.left.fill(0);s.right.fill(0);s.left[515]=.2;s.right[515]=-.1;
  trail.update(s,'xy',quality,1000,1,true);const xy=lastPoints(trail,1000);
  const peak=Math.max(...xy);assert.ok(peak>.2);
  assert.ok(Math.abs(xy[xy.indexOf(peak)+1]/peak+.5)<1e-6);
 }
});
test('Phosphor decay depends on capture time, same-position data expires, and the live trace is never frame-throttled',()=>{
 const result=[];
 for(const fps of [15,24,30,60,120]){
  const trail=new PhosphorTrail(),sample=traceSample();
  const at=time=>{let alpha=0;trail.each(time,(_points,_start,_count,value)=>alpha=value);return alpha;};
  trail.update(sample,'xy','low',1000,1,true);
  for(let i=1;i<=fps/5;i++){
   const now=1000+i*1000/fps;trail.update({...sample,captured:now},'xy','low',now,1,true);
   at(now);
  }
  result.push(at(1200));assert.equal(at(1350),0);
  trail.update({...sample,captured:1400,position:1.4},'xy','low',1400,1,true);
  trail.update({...sample,captured:1408,position:1.408,right:sample.right.map(x=>-x)},'xy','low',1408,1,true);
  const fresh=lastPoints(trail,1408);assert.ok(fresh[10]*fresh[11]<0);
  assert.equal(at(1408),1);
  trail.update(undefined,'xy','low',1410,1,false);assert.equal(at(1410),0);
 }
 assert.ok(result.every(v=>v===result[0]&&Math.abs(v-Math.exp(-.188/.075))<1e-6));
});
test('shared Dimension shader mirror and required runtime uniforms remain exact',()=>{
 const a=fs.readFileSync(path.join(root,'shared-app-inputs/public/visuals/dimension-scenes.glsl'));
 const b=fs.readFileSync(path.join(app,'../public/visuals/dimension-scenes.glsl'));assert.deepEqual(a,b);
 for(const name of ['uTime','uTravel','uMode','uFrom','uTo','uBlend','uBass','uMid','uTreble','uRms','uOnset','uExposure','uPalette'])assert.match(a.toString(),new RegExp(`\\b${name}\\b`));
});

test('Dimension program selects cached steady and transition variants without changing endpoints',()=>{
 const {dimensionVariant}=load('dimension-renderer');
 assert.equal(dimensionVariant({mode:0,from:3,to:4,blend:.2}),'obsidian');
 assert.equal(dimensionVariant({mode:1,from:2,to:2,blend:0}),'world-2');
 assert.equal(dimensionVariant({mode:1,from:2,to:4,blend:1}),'world-4');
 assert.equal(dimensionVariant({mode:1,from:2,to:4,blend:.999}),'transition-2-4');
 assert.equal(dimensionVariant({mode:1,from:4,to:2,blend:.5}),'transition-4-2');
});
