const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const ts=require('typescript');

function localModule(name,dependencies={}){
 const filename=path.join(__dirname,'..','app',name+'.ts');
 const module={exports:{}};
 const compiled=ts.transpileModule(fs.readFileSync(filename,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText;
 new Function('module','exports','require',compiled)(module,module.exports,id=>{
  if(Object.hasOwn(dependencies,id))return dependencies[id];
  throw Error('Unexpected test module '+id);
 });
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

function capture(paint,mode,signal,dt,overrides={},accent='#68e7c9'){
 const strokes=[];
 let active=[];
 const context={
  save(){},restore(){},fillRect(){},closePath(){},createRadialGradient(){return {addColorStop(){}};},
  beginPath(){active=[];},
  moveTo(x,y){this.lineTo(x,y);},
  lineTo(x,y){
   assert.ok(Number.isFinite(x)&&Number.isFinite(y),'finite coordinates on every point');
   active.push([x,y]);
  },
  stroke(){strokes.push({points:active,alpha:this.globalAlpha,thickness:this.lineWidth,color:this.strokeStyle,glow:this.shadowBlur});},
 };
 paint(context,mode,width,height,signal,dt,accent,{...visualizerDefaults[mode],...overrides});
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
