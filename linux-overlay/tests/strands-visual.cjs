const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const appDirectory=path.resolve(__dirname,'../../linux-release/work/orbit-about-website/.sites-checkout/app');
const ts=require(path.join(appDirectory,'../node_modules/typescript'));
const cache=new Map();
function localModule(name){
 if(cache.has(name))return cache.get(name);
 const module={exports:{}};
 cache.set(name,module.exports);
 const compiled=ts.transpileModule(fs.readFileSync(path.join(appDirectory,name+'.ts'),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText;
 new Function('module','exports','require',compiled)(module,module.exports,id=>{
  if(/^\.\/[\w-]+$/.test(id)&&fs.existsSync(path.join(appDirectory,id.slice(2)+'.ts')))return localModule(id.slice(2));
  throw Error('Unexpected test module '+id);
 });
 cache.set(name,module.exports);
 return module.exports;
}
const preferences=localModule('visualizer-preferences');
const {createStrandsVisual,strandsStats}=localModule('strands-visual');
const core=localModule('strands-core');
const {createMusicVisual}=localModule('music-visuals');
const width=1280,height=720,rate=48000;

function recorder(){
 const strokes=[];let active=[];let rects=0;const images=[];const scales=[];
 const context={
  save(){},restore(){},fillRect(){rects++;},drawImage(image,x,y,w,h){images.push({x,y,w,h});},
  translate(){},scale(x,y){assert.equal(x,y,'uniform scale');scales.push(x);},
  createLinearGradient(){return {addColorStop(){}};},createRadialGradient(){return {addColorStop(){}};},
  beginPath(){active=[];},moveTo(x,y){this.lineTo(x,y);},
  lineTo(x,y){assert.ok(Number.isFinite(x)&&Number.isFinite(y),'finite coordinates');active.push([x,y]);},
  stroke(){strokes.push({points:active,width:this.lineWidth,alpha:this.globalAlpha});},
 };
 return {context,strokes,rects:()=>rects,images,scales};
}
function signal({bands=[0,0,0,0,0,0],wave}={}){
 const spectrum=new Uint8Array(512);
 const hz=rate/1024;
 let hi=Math.max(1,Math.round(core.strandBandEdges[0]/hz));
 for(let b=0;b<6;b++){
  const lo=hi;hi=Math.max(lo+1,Math.min(512,Math.round(core.strandBandEdges[b+1]/hz)));
  for(let k=lo;k<hi;k++)spectrum[k]=Math.round(bands[b]*255);
 }
 return {wave:wave??new Uint8Array(1024).fill(128),spectrum,sampleRate:rate,bass:bands[1],mids:bands[3],treble:bands[5],intensity:0};
}
const kick=(amplitude)=>Uint8Array.from({length:1024},(_,i)=>128+Math.round(amplitude*Math.sin(i/rate*55*Math.PI*2)));
const tone=(frequency,amplitude)=>Uint8Array.from({length:1024},(_,i)=>128+Math.round(amplitude*Math.sin(i/rate*frequency*Math.PI*2)));
const options=(extra={})=>({...preferences.visualizerDefaults.oscilloscope,scopeStyle:'strands',...extra});
const strandsOf=strokes=>strokes.slice(-core.strandCount);
const span=points=>{const ys=points.map(([,y])=>y);return Math.max(...ys)-Math.min(...ys);};
const separation=strokes=>{
 const lines=strandsOf(strokes);let total=0;
 for(let j=0;j<lines[0].points.length;j++){const ys=lines.map(l=>l.points[j][1]);total+=Math.max(...ys)-Math.min(...ys);}
 return total/lines[0].points.length;
};

test('Classic stays the default and Strands persists only as an Oscilloscope style',()=>{
 assert.equal(preferences.visualizerDefaults.oscilloscope.scopeStyle,'classic');
 const data=new Map();
 const storage={getItem:key=>data.get(key)??null,setItem:(key,value)=>data.set(key,value)};
 assert.equal(preferences.readVisualizerOptions('oscilloscope',storage).scopeStyle,'classic');
 preferences.writeVisualizerOptions('oscilloscope',options(),storage);
 assert.equal(preferences.readVisualizerOptions('oscilloscope',storage).scopeStyle,'strands');
 preferences.writeVisualizerOptions('lines',{...preferences.visualizerDefaults.lines,scopeStyle:'strands'},storage);
 assert.equal(preferences.readVisualizerOptions('lines',storage).scopeStyle,'classic');
 data.set('orbit-visualizer-options-v1',JSON.stringify({oscilloscope:{scopeStyle:'nebula'}}));
 assert.equal(preferences.readVisualizerOptions('oscilloscope',storage).scopeStyle,'classic');
 assert.deepEqual(preferences.scopeStyles,['classic','strands']);
});

test('the Oscilloscope paints Strands only when selected, with six thin strands plus a glow pass',()=>{
 const paint=createMusicVisual();
 const classic=recorder();paint(classic.context,'oscilloscope',width,height,signal({wave:tone(220,80)}),.02,'#68e7c9',preferences.visualizerDefaults.oscilloscope);
 assert.equal(classic.strokes.length,2,'Classic: grid plus one trace');
 const strands=recorder();paint(strands.context,'oscilloscope',width,height,signal({wave:tone(220,80)}),.02,'#68e7c9',options());
 assert.equal(strands.strokes.length,core.strandCount*2);
 for(const stroke of strands.strokes)assert.equal(stroke.points.length,core.strandPoints);
 const core2=strandsOf(strands.strokes);
 assert.ok(core2.every(s=>s.width<strands.strokes[0].width),'core strokes are thinner than the glow');
});

test('each strand follows its own band on one shared time base',()=>{
 const run=bands=>{
  const paint=createStrandsVisual();let last;
  for(let f=0;f<90;f++){last=recorder();paint(last.context,width,height,signal({bands}),1/60,options());}
  return strandsOf(last.strokes);
 };
 const quiet=run([0,0,0,0,0,0]),treble=run([0,0,0,0,0,.9]),sub=run([.9,0,0,0,0,0]);
 // A strand's own motion is its deviation from the bundle's mean line.
 // Same clock in every run, so subtracting the quiet run leaves only the band response; a strand's own motion is its
 // deviation from the bundle's mean.
 const own=(lines,s)=>{let total=0;for(let j=0;j<lines[0].points.length;j++){
  const d=lines.map((l,k)=>l.points[j][1]-quiet[k].points[j][1]);const mean=d.reduce((a,b)=>a+b,0)/d.length;total+=Math.abs(d[s]-mean);}
  return total/lines[0].points.length;};
 assert.ok(own(treble,5)>own(treble,0)*3,'treble moves the treble strand');
 assert.ok(own(sub,0)>own(sub,5)*3,'sub-bass moves the sub-bass strand');
 // Same elapsed time gives the same phase: strands stay locked whatever the band levels.
 const a=createStrandsVisual(),b=createStrandsVisual();let ra,rb;
 for(let f=0;f<30;f++){ra=recorder();rb=recorder();a(ra.context,width,height,signal(),1/60,options());b(rb.context,width,height,signal(),1/60,options());}
 assert.deepEqual(strandsOf(ra.strokes).map(s=>s.points),strandsOf(rb.strokes).map(s=>s.points));
});

test('silence rests as a near-single, gently rounded line',()=>{
 const paint=createStrandsVisual();let last;
 for(let f=0;f<120;f++){last=recorder();paint(last.context,width,height,signal(),1/60,options());}
 assert.ok(separation(last.strokes)<height*.01,'strands rest together');
 for(const s of strandsOf(last.strokes))assert.ok(span(s.points)<height*.05,'idle amplitude stays small');
 assert.equal(strandsStats.particles,0);
});

test('bass hits spread and twist the strands, shed bounded particles, then ease back together',()=>{
 const paint=createStrandsVisual();
 let rest,hit,peakSep=0,frames=0;const before=strandsStats.beats;
 for(let bar=0;bar<40;bar++){
  for(let f=0;f<30;f++,frames++){
   const loud=f<6;const r=recorder();
   paint(r.context,width,height,signal({bands:loud?[.95,.9,.3,.25,.2,.15]:[.15,.15,.3,.25,.2,.15],wave:loud?kick(110):tone(900,10)}),1/60,options());
   const sep=separation(r.strokes);
   if(f===5)hit=sep;if(f===29)rest=sep;peakSep=Math.max(peakSep,sep);
   assert.ok(strandsStats.particles<=core.strandMaxParticles,'particle pool is bounded');
  }
 }
 assert.ok(strandsStats.beats-before>=35,'each bass hit is detected once ('+(strandsStats.beats-before)+')');
 assert.ok(peakSep>rest*2.5,'strands spread on a hit and ease back ('+peakSep.toFixed(1)+' vs '+rest.toFixed(1)+')');
 assert.ok(strandsStats.peakParticles>100,'hits shed particles');
 // Flooding with hits never exceeds the pool.
 for(let f=0;f<600;f++){const r=recorder();paint(r.context,width,height,signal({bands:[1,1,.5,.5,.5,.5],wave:f%10<3?kick(127):tone(900,4)}),1/60,options({sensitivity:3}));}
 assert.ok(strandsStats.peakParticles<=core.strandMaxParticles);
});

test('reduced motion: no particle bursts and a narrower, stationary braid',()=>{
 const full=createStrandsVisual(),gentle=createStrandsVisual();
 let fullPeak=0,gentlePeak=0,gentleParticles=0;
 for(let f=0;f<300;f++){
  const s=signal({bands:f%30<6?[.95,.9,.3,.2,.2,.1]:[.1,.1,.2,.2,.1,.1],wave:f%30<6?kick(110):tone(900,10)});
  const a=recorder();full(a.context,width,height,s,1/60,options());fullPeak=Math.max(fullPeak,separation(a.strokes));
  const b=recorder();gentle(b.context,width,height,s,1/60,options(),true);gentlePeak=Math.max(gentlePeak,separation(b.strokes));
  gentleParticles=Math.max(gentleParticles,strandsStats.particles);
 }
 assert.equal(gentleParticles,0);
 assert.ok(gentlePeak<fullPeak*.5);
});

test('bass-hit thump: the whole scene scales up around the centre, eases back, and stays still without bass',()=>{
 assert.equal(core.strandPulseScale,.035);
 assert.ok(core.strandPulseAttack>=.03&&core.strandPulseAttack<=.05,'fast attack');
 assert.ok(core.strandPulseRelease>=.15&&core.strandPulseRelease<=.25,'slower release');
 const run=(wave,frames,reduced=false,bands=[.3,.3,.3,.3,.3,.3])=>{
  const paint=createStrandsVisual();const zooms=[],backdrops=[];
  for(let f=0;f<frames;f++){const r=recorder();paint(r.context,width,height,signal({bands,wave:wave(f)}),1/60,options(),reduced);
   zooms.push(strandsStats.zoom);backdrops.push(r);for(const z of r.scales)assert.ok(z>=1,'never zooms out');}
  return {zooms,backdrops};
 };
 // No bass: treble/mid tones only, and silence.
 const noBass=run(f=>tone(2400,60),240).zooms,silent=run(()=>new Uint8Array(1024).fill(128),240).zooms;
 assert.ok(noBass.every(z=>z===1),'no pulse without bass, saw '+Math.max(...noBass));
 assert.ok(silent.every(z=>z===1),'no pulse in silence');
 // Bass hits: zoom rises, peaks near 1 + strandPulseScale, and returns close to 1 between hits.
 const hits=run(f=>f%30<6?kick(120):tone(900,8),300);
 const peak=Math.max(...hits.zooms);
 assert.ok(peak>1+core.strandPulseScale*.6&&peak<=1+core.strandPulseScale+1e-9,'peak zoom is tasteful: '+peak.toFixed(4));
 const lows=[];for(let f=29;f<300;f+=30)lows.push(hits.zooms[f]);
 assert.ok(Math.max(...lows)<1+core.strandPulseScale*.35,'eases back between hits: '+Math.max(...lows).toFixed(4));
 // Attack is quick: within 3 frames (~50 ms) of a detected hit the zoom is near its peak for that hit.
 let onset=-1;for(let f=31;f<60;f++)if(hits.zooms[f]>hits.zooms[f-1]+1e-4){onset=f;break;}
 assert.ok(onset>0,'hit starts a pulse');
 let localPeak=hits.zooms[onset];for(let f=onset;f<onset+12;f++)localPeak=Math.max(localPeak,hits.zooms[f]);
 assert.ok(hits.zooms[onset+2]>=1+(localPeak-1)*.75,'reaches ~peak within ~50 ms');
 // Stronger hits zoom more.
 const soft=Math.max(...run(f=>f%30<6?kick(45):tone(900,6),300).zooms);
 assert.ok(soft<peak,'stronger hits zoom more ('+soft.toFixed(4)+' vs '+peak.toFixed(4)+')');
 // The backdrop is drawn oversized so the zoom never exposes an edge, and it is the same draw as before (no extra buffer).
 for(const r of hits.backdrops)for(const img of r.images){
  assert.ok(img.x<=-width*.03&&img.x+img.w>=width*1.03,'backdrop overscan covers the pulse');
 }
 // Reduced motion: no pulse.
 assert.ok(run(f=>f%30<6?kick(120):tone(900,8),300,true).zooms.every(z=>z===1),'reduced motion has no pulse');
});

test('enabling reduced motion clears active particles, pending emission and pulse on the zero-delta frame',()=>{
 const paint=createStrandsVisual();
 const input=signal({wave:kick(120)});
 input.intensity=.7;
 for(let frame=0;frame<4;frame++)paint(recorder().context,width,height,input,1/60,options());
 assert.ok(strandsStats.particles>0);
 assert.ok(strandsStats.zoom>1);
 const frozen=recorder();
 paint(frozen.context,width,height,input,0,options(),true);
 assert.equal(strandsStats.particles,0);
 assert.equal(strandsStats.pulse,0);
 assert.equal(strandsStats.zoom,1);
 const again=recorder();
 paint(again.context,width,height,input,.1,options(),true);
 assert.deepEqual(again.strokes,frozen.strokes);
 paint(recorder().context,width,height,signal(),0,options());
 assert.equal(strandsStats.particles,0);
 assert.equal(strandsStats.zoom,1);
});

test('returning from Classic starts Strands with a fresh particle pool and no pulse',()=>{
 const paint=createMusicVisual();
 const ctx=recorder().context;
 const quiet=signal();
 const hit={...signal({wave:kick(100),bands:[.8,.7,.6,.5,.4,.3]}),intensity:.4};
 const settings=options();
 const draw=input=>paint(ctx,'oscilloscope',480,270,input,1/60,'#aabbcc',settings);
 draw(quiet);
 const baseline=strandsStats.particles;
 assert.equal(baseline,0);
 for(let i=0;i<7;i++)draw(hit);
 assert.ok(strandsStats.particles>0);
 assert.ok(strandsStats.zoom>1);
 settings.scopeStyle='classic';
 for(let i=0;i<300;i++)draw(quiet);
 settings.scopeStyle='strands';
 draw(quiet);
 assert.equal(strandsStats.particles,baseline,'particles after five seconds in Classic');
 assert.equal(strandsStats.zoom,1);
 assert.equal(strandsStats.pulse,0);
});
