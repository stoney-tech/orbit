const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const appDirectory=path.resolve(__dirname,'../../linux-release/work/orbit-about-website/.sites-checkout/app');
const ts=require(path.join(appDirectory,'../node_modules/typescript'));
function localModule(name,dependencies={},env={}){
 const filename=path.join(appDirectory,name+'.ts');
 const module={exports:{}};
 const compiled=ts.transpileModule(fs.readFileSync(filename,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText;
 new Function('module','exports','require',...Object.keys(env),compiled)(module,module.exports,id=>{
  if(Object.hasOwn(dependencies,id))return dependencies[id];
  if(/^\.\/[\w-]+$/.test(id)&&fs.existsSync(path.join(appDirectory,id.slice(2)+'.ts')))return localModule(id.slice(2),dependencies);
  throw Error('Unexpected test module '+id);
 },...Object.values(env));
 return module.exports;
}

const preferences=localModule('visualizer-preferences');
const {createMusicVisual,silentMusicSignal}=localModule('music-visuals',{'./visualizer-preferences':preferences});
const {readVisualMode,readVisualizerOptions,validVisualMode,visualModes,visualizerDefaults,writeVisualizerOptions}=preferences;
const width=760,height=570;
const tone=(frequency=440,amplitude=110)=>({
 ...silentMusicSignal,
 wave:Uint8Array.from({length:1024},(_,index)=>128+Math.sin(index/silentMusicSignal.sampleRate*frequency*Math.PI*2)*amplitude),
 bass:.8,mids:.22,treble:.1,intensity:.4,
});

// A recorded path, enough for renderers that cache Path2D geometry between frames.
globalThis.Path2D??=class {
 constructor(){this.points=[];}
 moveTo(x,y){this.lineTo(x,y);}
 lineTo(x,y){assert.ok(Number.isFinite(x)&&Number.isFinite(y),'finite coordinates on every point');this.points.push([x,y]);}
};

function capture(paint,mode,signal,dt,overrides={},accent='#68e7c9',idle=false){
 const strokes=[];
 let active=[],offsetX=0,offsetY=0;
 const context={
  save(){},restore(){offsetX=0;offsetY=0;},fillRect(){},closePath(){},createRadialGradient(){return {addColorStop(){}};},
  translate(x,y){offsetX+=x;offsetY+=y;},
  beginPath(){active=[];},
  moveTo(x,y){this.lineTo(x,y);},
  lineTo(x,y){
   assert.ok(Number.isFinite(x)&&Number.isFinite(y),'finite coordinates on every point');
   active.push([x+offsetX,y+offsetY]);
  },
  stroke(path){
   const points=path?path.points.map(([x,y])=>[x+offsetX,y+offsetY]):active;
   strokes.push({points,alpha:this.globalAlpha,thickness:this.lineWidth,color:this.strokeStyle,glow:this.shadowBlur});
  },
 };
 paint(context,mode,width,height,signal,dt,accent,{...visualizerDefaults[mode],...overrides},idle);
 return strokes;
}

test('only the requested styles remain and removed preferences are written as Xbox',()=>{
 assert.deepEqual(visualModes,['xbox','oscilloscope','lines']);
 for(const mode of ['Waveform','waterfall','spectrum','terrain','artwork','future-mode']){
  const data=new Map([['orbit-visualizer',mode]]);
  const storage={getItem:key=>data.get(key)??null,setItem:(key,value)=>data.set(key,value)};
  assert.equal(readVisualMode(storage),'xbox');
  assert.equal(data.get('orbit-visualizer'),'xbox');
 }
 assert.equal(validVisualMode('Oscilloscope'),'oscilloscope');
 assert.equal(validVisualMode('Falling Lines'),'lines');
 assert.equal(validVisualMode('Flowing lines'),'lines');
});

test('line movement and sensitivity survive legacy settings, while new per-style controls persist independently',()=>{
 const values=new Map([['orbit-visualizer-line-speed','1.25'],['orbit-visualizer-sensitivity','1.35']]);
 const storage={getItem:key=>values.get(key)??null,setItem:(key,value)=>values.set(key,value)};
 assert.equal(readVisualizerOptions('lines',storage).speed,1.25);
 assert.equal(readVisualizerOptions('oscilloscope',storage).sensitivity,1.35);
 assert.equal(readVisualizerOptions('xbox',storage).speed,1);
 writeVisualizerOptions('oscilloscope',{...visualizerDefaults.oscilloscope,glow:.85},storage);
 assert.equal(readVisualizerOptions('oscilloscope',storage).glow,.85);
 assert.equal(readVisualizerOptions('lines',storage).glow,visualizerDefaults.lines.glow);
 writeVisualizerOptions('lines',visualizerDefaults.lines,storage);
 assert.equal(readVisualizerOptions('lines',storage).speed,.75);
 assert.equal(readVisualizerOptions('oscilloscope',storage).glow,.85);
 assert.equal(readVisualizerOptions('lines').speed,.75);
});

test('quiet oscilloscope is flat and only real input supplies waveform geometry',()=>{
 const paint=createMusicVisual();
 const quiet=capture(paint,'oscilloscope',silentMusicSignal,.04).at(-1);
 assert.equal(new Set(quiet.points.map(([,y])=>y)).size,1);
 const live=capture(paint,'oscilloscope',tone(),.04).at(-1);
 assert.ok(new Set(live.points.map(([,y])=>y)).size>100);
 const louder=capture(paint,'oscilloscope',tone(),.04,{sensitivity:1.6,thickness:2.15,glow:.8},'#dcb2fc').at(-1);
 assert.equal(louder.thickness,2.15);
 assert.equal(louder.color,'#dcb2fc');
 assert.ok(louder.glow>live.glow);
 const frozen=capture(paint,'oscilloscope',tone(900),0,{sensitivity:2}).at(-1);
 assert.deepEqual(frozen.points,louder.points);
});

test('oscilloscope normalises quiet input without attenuating loud input, and silence stays flat',()=>{
 const span=stroke=>{const ys=stroke.points.map(([,y])=>y);return Math.max(...ys)-Math.min(...ys);};
 const settle=(signal,frames=60)=>{const paint=createMusicVisual();let last;for(let frame=0;frame<frames;frame++)last=capture(paint,'oscilloscope',signal,1/60).at(-1);return last;};
 const quiet=span(settle(tone(220,12))),loud=span(settle(tone(220,110)));
 const quietRaw=12/128*Math.min(width,height)*.22*2;
 assert.ok(quiet>quietRaw*2.5,'quiet input is lifted by automatic gain');
 assert.ok(quiet<=quietRaw*3.05,'automatic gain is bounded');
 const loudRaw=110/128*Math.min(width,height)*.22*2;
 assert.ok(Math.abs(loud-loudRaw)<loudRaw*.06,'loud input keeps its level');
 assert.equal(new Set(settle(silentMusicSignal).points.map(([,y])=>y)).size,1);
});

test('falling lines move down by elapsed time at the default three-quarter speed and remain separated',()=>{
 const defaultPaint=createMusicVisual(),fasterPaint=createMusicVisual();
 const top=strokes=>strokes.at(-1).points[0][1];
 const initial=top(capture(defaultPaint,'lines',silentMusicSignal,0));
 const moved=top(capture(defaultPaint,'lines',silentMusicSignal,.04))-initial;
 const faster=top(capture(fasterPaint,'lines',silentMusicSignal,.04,{speed:1}))-initial;
 assert.ok(moved>0);
 assert.ok(Math.abs(moved/faster-.75)<1e-6);
 let live;
 for(let frame=0;frame<40;frame++)live=capture(defaultPaint,'lines',tone(frame%2===0?180:860,125),.045,{sensitivity:2});
 for(let row=1;row<live.length;row++){
  for(let point=0;point<live[row].points.length;point++){
   assert.ok(live[row-1].points[point][1]>live[row].points[point][1],'adjacent lines remain separated');
  }
 }
 const frozen=capture(defaultPaint,'lines',tone(750),0,{sensitivity:2});
 assert.deepEqual(frozen,live);
});

test('Xbox Canvas fallback remains a distinct warped tunnel and responds to playback',()=>{
 const quiet=capture(createMusicVisual(),'xbox',silentMusicSignal,.04);
 const live=capture(createMusicVisual(),'xbox',tone(),.04);
 assert.equal(quiet.length,11);
 assert.notDeepEqual(live,quiet);
 assert.notDeepEqual(live,capture(createMusicVisual(),'lines',tone(),.04));
});

test('orb phase survives a view remount and excludes reduced-motion and hidden intervals',()=>{
 const {createOrbitMotionClock}=localModule('orbit-motion');
 const clock=createOrbitMotionClock();

 assert.equal(clock.seconds(600),0);
 clock.setRunning(true,1000);
 assert.equal(clock.seconds(1600),.6);
 clock.setRunning(true,1800);
 assert.equal(clock.seconds(2100),1.1);

 clock.setRunning(false,2500);
 clock.setRunning(false,7800);
 assert.equal(clock.seconds(8000),1.5);
 clock.setRunning(true,8000);
 assert.equal(clock.seconds(8250),1.75);
});

test('idle clears all slow Falling Lines rows and their cached paths',()=>{
 for(const speed of [.25,.5]){
  const paint=createMusicVisual(),input=tone();
  let rows;
  for(let i=0;i<85;i++)rows=capture(paint,'lines',input,.1,{speed});
  const flat=row=>row.points.every(([,y])=>y===row.points[0][1]);
  assert.ok(rows.every(row=>!flat(row)));
  for(let i=0;i<30;i++)rows=capture(paint,'lines',silentMusicSignal,.1,{speed});
  assert.ok(rows.some(row=>!flat(row)));
  rows=capture(paint,'lines',silentMusicSignal,0,{speed},'#68e7c9',true);
  assert.equal(rows.length,11);
  assert.ok(rows.every(flat));
  assert.ok(capture(paint,'lines',silentMusicSignal,.1,{speed}).every(flat));
 }
});

test('Classic caches its gradient per context, dimensions and accent',()=>{
 const paint=createMusicVisual();
 let count=0;
 const ctx={save(){},restore(){},fillRect(){},beginPath(){},moveTo(){},lineTo(){},stroke(){},
  createRadialGradient(){count++;return {addColorStop(){}};}};
 const draw=(c,w,color)=>paint(c,'oscilloscope',w,height,silentMusicSignal,.016,color);
 for(let i=0;i<10;i++)draw(ctx,width,'red');
 assert.equal(count,1);
 draw(ctx,width+1,'red');draw(ctx,width+1,'blue');draw({...ctx},width+1,'blue');
 assert.equal(count,4);
});

test('near silence needs a sustained interval and a higher wake level',()=>{
 const {VisualizerIdle}=localModule('visualizer-idle');
 const gate=new VisualizerIdle();
 assert.equal(gate.update(0,.0005),false);
 assert.equal(gate.update(2999,.0005),false);
 assert.equal(gate.update(3000,.0005),true);
 assert.equal(gate.update(3100,.002),true);
 assert.equal(gate.update(3200,.003),false);
 assert.equal(gate.update(6400,.002),false);
 assert.equal(gate.update(6500,0),false);
 assert.equal(gate.update(9400,.4),false);
 assert.equal(gate.update(9600,0),false);
});

// Drive the component's real scheduling code without depending on an installed GPU or browser.
function scheduler({playing=true,reducedMotion=false,scopeStyle='classic'}={}){
 const src=fs.readFileSync(path.join(appDirectory,'visualizer.tsx'),'utf8')+'\nexport {VisualizerCanvas};';
 const js=ts.transpileModule(src,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;
 let now=0,frame,timer,draws=0,energy=.0005,refs=0,reads=0;
 const effects=[],events={addEventListener(){},removeEventListener(){}};
 const win={...events,setTimeout(fn,ms){timer={fn,due:now+ms};return 1;}};
 const surface={...events,clientWidth:width,clientHeight:height,getContext:()=>({setTransform(){}})};
 const analyser={fftSize:1024,getFloatTimeDomainData(pcm){pcm.fill(energy);}};
 const api={...localModule('visualizer-idle'),useEffect:f=>effects.push(f),useRef:v=>({current:refs++?v:surface}),
  useState:v=>[v,()=>{}],jsx(){},jsxs(){},readTheme:()=>({motion:true,colors:{}}),artistVisual:()=>null,
  readVisualizerOptions:()=>({scopeStyle}),xboxDelta:x=>x,xboxHighScale:()=>1,liveOrbitAccent:x=>x,
  createMusicVisual:()=>()=>{draws++;},silentMusicSignal,musicAnalysis(){reads++;return silentMusicSignal;}};
 const exports={};
 new Function('exports','require','window','document','matchMedia','ResizeObserver','requestAnimationFrame',
  'devicePixelRatio','performance','clearTimeout',js)(exports,()=>api,win,events,()=>events,class{observe(){}},
  fn=>{frame=fn;return 1;},1,{now:()=>now},()=>{timer=undefined;});
 exports.VisualizerCanvas({mode:'oscilloscope',analyser,playing,reducedMotion});
 effects.forEach(f=>f());
 return {run(frames){
  const initial=draws;
  for(let i=0;i<frames;i++){
   now+=1000/60;
   if(timer&&timer.due<=now){const fn=timer.fn;timer=undefined;fn();}
   const next=frame;frame=undefined;next?.(now);
  }
  return draws-initial;
 },wake(){energy=.04;},reads:()=>reads};
}

test('Canvas parks on pause and silence, then wakes from PCM without idle FFT draws',()=>{
 for(const playing of [true,false]){
  const loop=scheduler({playing});
  assert.ok(loop.run(300)>100);
  const reads=loop.reads();
  assert.equal(loop.run(60),0);
  assert.equal(loop.reads(),reads);
  loop.wake();
  assert.equal(loop.run(12)>0,playing);
 }
});

test('reduced motion draws once and stops scheduling Classic',()=>{
 assert.equal(scheduler({reducedMotion:true}).run(360),1);
});

if(preferences.scopeStyles?.includes('strands')){
 test('Strands shares Classic scheduling for pause, quiet playback, wake and reduced motion',()=>{
  const scopeStyle='strands';
  assert.equal(scheduler({scopeStyle,reducedMotion:true}).run(360),1);
  for(const playing of [true,false]){
   const loop=scheduler({scopeStyle,playing});
   loop.run(300);
   assert.equal(loop.run(60),0);
   loop.wake();
   assert.equal(loop.run(12)>0,playing);
  }
 });
}

test('reactive background parks spectrum reads on silent playback and wakes from PCM',()=>{
 const idle=localModule('visualizer-idle');
 let now=0,tick,reads=0,level=0,painted;
 const events={addEventListener(){},removeEventListener(){}};
 const root={dataset:{orbitBackgroundReactive:'true'},style:{
  setProperty(_,value){painted=Number(value);},removeProperty(){},
 }};
 const env={
  document:{...events,documentElement:root,querySelector:()=>null,hidden:false},
  window:{setInterval(fn,ms){assert.equal(ms,90);tick=fn;return 1;},clearInterval(){tick=undefined;}},
  MutationObserver:class{observe(){}disconnect(){}},matchMedia:()=>events,performance:{now:()=>now},
 };
 const node={fftSize:1024,frequencyBinCount:512,context:{sampleRate:48000},
  getFloatTimeDomainData(pcm){pcm.fill(level);},
  getByteTimeDomainData(wave){wave.fill(128);},
  getByteFrequencyData(bins){reads++;bins.fill(level?200:0);},
 };
 const api=localModule('music-analysis',{'./visualizer-idle':idle},env);
 const stop=api.observeMusicLight(()=>node,()=>true);
 function advance(count){for(let i=0;i<count;i++){now+=90;tick();}}
 advance(40);
 assert.ok(reads>0,'active analysis during settling');
 const settled=reads;
 advance(10);
 assert.equal(reads-settled,0,'spectrum reads in 900 ms of parked silence');
 level=.002;
 advance(1);
 assert.equal(reads,settled,'hysteresis keeps light parked');
 level=.004;
 advance(1);
 assert.equal(reads,settled+1);
 assert.ok(painted>0);
 // Simulate the canvas reaching idle before the next background tick.
 level=0;
 const canvasGate=idle.idleFor(node);
 assert.equal(canvasGate.update(now,0),false);
 now+=3000;
 assert.equal(canvasGate.update(now,0),true);
 advance(1);
 assert.equal(reads,settled+1,'the background honors the canvas gate immediately');
 assert.notEqual(idle.idleFor({...node}),canvasGate);
 stop();
 assert.equal(tick,undefined);
});
