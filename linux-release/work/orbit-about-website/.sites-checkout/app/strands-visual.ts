import type {MusicSignal} from './music-visuals';
import type {VisualizerOptions} from './visualizer-preferences';
import {scopeAgcFall,scopeAgcGain,scopeAgcRise,scopeAttack,scopeRelease} from './oscilloscope-core';
import {
 strandAmplitude,strandBandAmplitude,strandBandCycles,strandBandEdges,strandBandJag,strandBandNormal,strandBandRates,
 strandBaseline,strandBeatAttack,strandBeatFloor,strandBeatHold,strandBeatLowHz,strandBeatMinGap,strandBeatRatio,
 strandBeatRearm,strandBeatRelease,strandBandFreedom,strandBodyCycles,strandBurstParticles,strandCount,strandDetail,strandFollow,
 strandIdleAmplitude,strandMaxParticles,strandParticleDrag,strandParticleLifeMax,strandParticleLifeMin,strandPhaseRate,
 strandPoints,strandPulseAttack,strandPulseLevel,strandPulseRelease,strandPulseStep,strandPulseZoom,strandReducedSpread,strandOpen,strandRestSpread,
 strandSpread,strandTrickleParticles,strandTwistBeatRate,
 strandTwistCycles,strandTwistRate,
} from './strands-core';

const TAU=Math.PI*2;
/** Warm white -> teal -> violet across the width (the owner's concept frame). */
const stops:readonly (readonly [number,number,number,number])[]=[
 [0,255,236,218],[.36,242,198,164],[.56,62,228,196],[.74,92,196,236],[1,170,104,255],
];
const colorBuckets=8,alphaLevels=[1,.7,.42,.2] as const,styleCount=colorBuckets*alphaLevels.length;

function mixStop(t:number,channel:1|2|3){
 for(let i=1;i<stops.length;i++){
  if(t<=stops[i][0]){
   const a=stops[i-1],b=stops[i],k=(t-a[0])/(b[0]-a[0]);
   return Math.round(a[channel]+(b[channel]-a[channel])*k);
  }
 }
 return stops[stops.length-1][channel];
}

/** Read by the demo and benchmarks only. Updated in place, never reallocated. */
export const strandsStats={particles:0,peakParticles:0,beats:0,beat:0,spread:0,pulse:0,zoom:1,bands:new Float32Array(strandCount)};

type Surface=HTMLCanvasElement|OffscreenCanvas;
function makeSurface(width:number,height:number):Surface|null{
 if(typeof OffscreenCanvas==='function')return new OffscreenCanvas(width,height);
 if(typeof document!=='undefined'){const c=document.createElement('canvas');c.width=width;c.height=height;return c;}
 return null;
}

/** Deterministic noise so the baked aurora does not change on resize. */
function seeded(seed:number){
 let s=seed>>>0;
 return ()=>{s=(s+0x6D2B79F5)>>>0;let t=s;t=Math.imul(t^(t>>>15),t|1);t^=t+Math.imul(t^(t>>>7),t|61);return ((t^(t>>>14))>>>0)/4294967296;};
}

/** The dark aurora backdrop is baked once per size, then drawn with a slow drift. */
function bakeAurora(width:number,height:number):Surface|null{
 const scale=Math.min(1,960/Math.max(1,width));
 const w=Math.max(2,Math.round(width*scale)),h=Math.max(2,Math.round(height*scale));
 const raw=makeSurface(w,h),out=makeSurface(w,h);
 if(!raw||!out)return null;
 const c=raw.getContext('2d') as CanvasRenderingContext2D|null,o=out.getContext('2d') as CanvasRenderingContext2D|null;
 if(!c||!o)return null;
 const random=seeded(0x0B17);
 c.fillStyle='#04060a';c.fillRect(0,0,w,h);
 c.globalCompositeOperation='lighter';
 // Curtains: teal upper-left, violet upper-right, a faint teal ribbon lower-right.
 const curtains:[number,number,number,number,number,number,string][]=[
  [.08,.62,.02,.30,.30,90,'60,220,180'],[.55,.98,.0,.24,.34,80,'150,90,255'],[.62,.95,.70,.95,.18,46,'50,200,170'],
 ];
 for(const [x0,x1,y0,y1,alpha,count,rgb] of curtains){
  for(let k=0;k<count;k++){
   const t=random(),x=(x0+(x1-x0)*t)*w;
   const top=(y0+(y1-y0)*(.5+.5*Math.sin(t*9+random())))*h-h*.04;
   const length=h*(.10+random()*.16),width2=Math.max(1,w*(.002+random()*.006));
   const g=c.createLinearGradient(0,top,0,top+length);
   const a=alpha*(.25+random()*.75);
   g.addColorStop(0,'rgba('+rgb+',0)');g.addColorStop(.55,'rgba('+rgb+','+a.toFixed(3)+')');g.addColorStop(1,'rgba('+rgb+',0)');
   c.fillStyle=g;c.fillRect(x,top,width2,length);
  }
 }
 o.fillStyle='#04060a';o.fillRect(0,0,w,h);
 o.filter='blur('+Math.max(2,Math.round(w*.006))+'px)';
 o.drawImage(raw,0,0);
 o.filter='none';
 // A soft horizon behind the strands and sparse dust.
 const band=o.createLinearGradient(0,h*.3,0,h*.7);
 band.addColorStop(0,'rgba(40,60,80,0)');band.addColorStop(.5,'rgba(40,60,80,.10)');band.addColorStop(1,'rgba(40,60,80,0)');
 o.fillStyle=band;o.fillRect(0,0,w,h);
 const vignette=o.createRadialGradient(w*.5,h*.5,h*.2,w*.5,h*.5,w*.75);
 vignette.addColorStop(0,'rgba(0,0,0,0)');vignette.addColorStop(1,'rgba(0,0,0,.55)');
 o.fillStyle=vignette;o.fillRect(0,0,w,h);
 o.globalCompositeOperation='lighter';
 const dust=Math.round(w*h/2600);
 for(let k=0;k<dust;k++){
  const x=random()*w,y=random()*h,a=.05+random()*.28;
  o.fillStyle='rgba(220,230,255,'+a.toFixed(3)+')';
  o.fillRect(x,y,random()<.9?1:1.6,random()<.9?1:1.6);
 }
 return out;
}

export function createStrandsVisual(){
 const n=strandPoints,count=strandCount,cap=strandMaxParticles;
 const raw=new Float32Array(count),level=new Float32Array(count),peak=new Float32Array(count).fill(.25);
 const terms=new Float32Array(count),bandAmp=new Float32Array(count),bandJag=new Float32Array(count);
 const detail=new Float32Array(n),body=new Float32Array(n),taper=new Float32Array(n),ys=new Float32Array(count*n);
 for(let j=0;j<n;j++)taper[j]=Math.pow(Math.sin(Math.PI*(.04+.92*j/(n-1))),.7);
 const px=new Float32Array(cap),py=new Float32Array(cap),vx=new Float32Array(cap),vy=new Float32Array(cap);
 const age=new Float32Array(cap),life=new Float32Array(cap),hue=new Uint8Array(cap),slot=new Uint8Array(cap);
 const order=new Uint16Array(cap),counts=new Int32Array(styleCount),starts=new Int32Array(styleCount);
 const styles:string[]=new Array(styleCount).fill('');
 let pulse=0,pulseFrom=0,pulseLevel=0,pulseAge=1e9;
 let alive=0,phase=0,twist=0,beat=0,beatTarget=0,fast=0,slow=0,since=1,armed=true,overall=0,envelope=0,burst=0,clock=0;
 let backdrop:Surface|null=null,backdropW=0,backdropH=0;
 let gradient:CanvasGradient|null=null,gradientContext:CanvasRenderingContext2D|null=null,gradientW=0;
 let stylesBrightness=-1;

 function analyse(signal:MusicSignal,dt:number,options:VisualizerOptions){
  const attack=scopeAttack(dt,options.smoothing),release=scopeRelease(dt,options.smoothing);
  const spectrum=signal.spectrum;
  if(spectrum&&spectrum.length>8){
   const hz=signal.sampleRate/(spectrum.length*2);
   // Contiguous, non-overlapping bins. At 1024-point FFTs the sub-bass band is a single bin (~47 Hz).
   let hi=Math.max(1,Math.round(strandBandEdges[0]/hz));
   for(let b=0;b<count;b++){
    const lo=Math.min(spectrum.length-1,hi);
    hi=Math.max(lo+1,Math.min(spectrum.length,Math.round(strandBandEdges[b+1]/hz)));
    let sum=0;for(let k=lo;k<hi;k++)sum+=spectrum[k];
    raw[b]=sum/(255*(hi-lo));
   }
  }else{
   // Without a spectrum, spread the three shared bands across six strands.
   raw[0]=signal.bass;raw[1]=signal.bass;raw[2]=signal.mids*.9+signal.bass*.1;raw[3]=signal.mids;
   raw[4]=signal.mids*.4+signal.treble*.6;raw[5]=signal.treble;
  }
  for(let b=0;b<count;b++){
   const r=raw[b];
   peak[b]+=(r-peak[b])*(r>peak[b]?scopeAgcRise(dt):strandFollow(dt,3));
   const target=Math.min(1,strandBandNormal(r,peak[b])*r/Math.max(.001,r+.04)*options.sensitivity);
   level[b]+=(target-level[b])*(target>level[b]?attack:release);
   strandsStats.bands[b]=level[b];
  }
  // Real waveform: trigger on a rising crossing, automatic gain like the Classic scope, light smoothing for rounded detail.
  const wave=signal.wave,windowSize=Math.min(wave.length,Math.max(2,Math.round(signal.sampleRate*.016)));
  const available=Math.max(0,wave.length-windowSize);let start=available>>1;
  for(let k=1,limit=Math.min(available,Math.ceil(windowSize*.65));k<=limit;k++)if(wave[k-1]<128&&wave[k]>=128){start=k;break;}
  let windowPeak=0;
  for(let k=0;k<windowSize;k++){const v=Math.abs(wave[start+k]-128)/128;if(v>windowPeak)windowPeak=v;}
  envelope+=(windowPeak-envelope)*(windowPeak>envelope?scopeAgcRise(dt):scopeAgcFall(dt));
  const gain=scopeAgcGain(envelope);
  for(let j=0;j<n;j++){
   const at=start+Math.round(j/(n-1)*(windowSize-1));
   const v=((wave[at]-128)*.5+(wave[Math.max(0,at-1)]-128)*.25+(wave[Math.min(wave.length-1,at+1)]-128)*.25)/128;
   const target=Math.max(-1,Math.min(1,v*gain*options.sensitivity));
   detail[j]+=(target-detail[j])*(Math.abs(target)>Math.abs(detail[j])?attack:release);
  }
  const targetOverall=Math.min(1,signal.intensity*gain*1.8*options.sensitivity);
  overall+=(targetOverall-overall)*(targetOverall>overall?attack:release);
  // Bass-hit detection on a one-pole low-pass of the real waveform: unsmoothed, so the attack is not delayed.
  const a=1-Math.exp(-TAU*strandBeatLowHz/signal.sampleRate);
  let lp=(wave[0]-128)/128,sum=0,used=0;
  for(let k=1;k<wave.length;k++){lp+=a*((wave[k]-128)/128-lp);if(k>=64){sum+=lp*lp;used++;}}
  const low=used?Math.sqrt(sum/used)*options.sensitivity:0;
  fast+=(low-fast)*strandFollow(dt,.012);
  slow+=(low-slow)*strandFollow(dt,.5);
  since+=dt;
  if(fast<slow*strandBeatRearm)armed=true;
  if(armed&&since>strandBeatMinGap&&fast>slow*strandBeatRatio+strandBeatFloor){
   const strength=Math.min(1,(fast-slow)/(slow+.06));
   beatTarget=Math.max(beatTarget,.35+.65*strength);
   since=0;armed=false;strandsStats.beats++;
   burst+=strandBurstParticles*(.35+.65*strength);
   const hit=strandPulseLevel(fast,strength);
   if(hit>=pulse||pulseAge>=strandPulseAttack){pulseFrom=pulse;pulseLevel=Math.max(hit,pulse);pulseAge=0;}
  }
  beat+=(beatTarget-beat)*(beatTarget>beat?strandFollow(dt,strandBeatAttack):strandFollow(dt,strandBeatRelease));
  beatTarget*=Math.exp(-dt/strandBeatHold);
  strandsStats.beat=beat;
  // Thump pulse: rises to the hit's level in ~40 ms, then eases back over ~200 ms. Never runs without a detected hit.
  pulseAge+=dt;
  pulse=strandPulseStep(pulse,pulseFrom,pulseLevel,pulseAge-dt,dt);
  if(pulse<.001&&pulseAge>=strandPulseAttack)pulse=0;
  strandsStats.pulse=pulse;
 }

 function emit(width:number,height:number,scale:number){
  while(burst>=1&&alive<cap){
   burst--;
   const fling=beat>.3?1:.25;
   const strand=Math.floor(Math.random()*count);
   let j=Math.floor((.06+.88*Math.random())*n);
   if(Math.random()>taper[j])j=Math.floor((.25+.5*Math.random())*n);
   const x=j/(n-1)*width,y=ys[strand*n+j];
   const centre=height*strandBaseline,direction=y<centre?-1:1;
   const i=alive++;
   px[i]=x;py[i]=y;
   vx[i]=(Math.random()-.4)*55*scale*fling;
   vy[i]=direction*(6+Math.random()*(fling*110))*scale*(.6+beat*.8);
   age[i]=0;life[i]=strandParticleLifeMin+Math.random()*(strandParticleLifeMax-strandParticleLifeMin);
   hue[i]=Math.min(colorBuckets-1,Math.floor(j/n*colorBuckets));
  }
  if(burst>cap)burst=cap;
 }

 return function paint(
  context:CanvasRenderingContext2D,width:number,height:number,signal:MusicSignal,elapsed:number,
  options:VisualizerOptions,reducedMotion=false,idle=false,
 ){
  // A motion change invalidates the scene with zero elapsed time. Clear effects
  // before the dt guard so a frozen frame cannot retain a burst or zoom.
  if(reducedMotion||idle){
   alive=0;
   burst=0;
   pulse=pulseFrom=pulseLevel=0;
   pulseAge=1e9;
   strandsStats.pulse=0;
  }
  const dt=reducedMotion||idle?0:Math.max(0,Math.min(elapsed,.1));
  const scale=height/1080;
  if(dt){
   analyse(signal,dt,options);
   const motion=options.speed;
   clock+=dt*motion;
   phase+=dt*motion*strandPhaseRate*(.75+overall*.5);
   twist+=dt*motion*(strandTwistRate+beat*strandTwistBeatRate);
   burst+=dt*strandTrickleParticles*overall;
  }

  // Shared geometry for this frame.
  const baseline=height*strandBaseline,amplitude=height*strandAmplitude;
  const open=strandOpen(beat);
  const restShare=strandRestSpread+(1-strandRestSpread)*open;
  const spreadPx=height*strandSpread*restShare*(reducedMotion?strandReducedSpread:1);
  strandsStats.spread=restShare;
  const lowLevel=level[0]*.55+level[1]*.45;
  const bodyAmp=strandIdleAmplitude+.55*overall+.45*lowLevel;
  for(let j=0;j<n;j++){
   const x=j/(n-1);
   body[j]=bodyAmp*(Math.sin(TAU*strandBodyCycles*x-phase)*.72+Math.sin(TAU*strandBodyCycles*.5*x+phase*.5+1.1)*.28);
  }
  // Each strand's own band term; between hits the strands are held close to their shared mean so they read as one line,
  // and on a hit they are released to move independently (still on the shared phase).
  const freedom=(strandBandFreedom+(1-strandBandFreedom)*open)*(reducedMotion?strandReducedSpread:1);
  for(let s=0;s<count;s++){bandAmp[s]=strandBandAmplitude[s]*level[s];bandJag[s]=strandBandJag[s]*strandDetail*(.35+level[s]);}
  for(let j=0;j<n;j++){
   const x=j/(n-1);
   let mean=0;
   for(let s=0;s<count;s++){
    const term=bandAmp[s]*Math.sin(TAU*strandBandCycles[s]*x-phase*strandBandRates[s]+s*1.3)+detail[j]*bandJag[s];
    terms[s]=term;mean+=term;
   }
   mean/=count;
   for(let s=0;s<count;s++){
    const sum=body[j]+mean+(terms[s]-mean)*freedom;
    const braid=Math.cos(TAU*strandTwistCycles*x-twist+TAU*s/count);
    ys[s*n+j]=baseline-taper[j]*(amplitude*Math.tanh(sum)+spreadPx*braid);
   }
  }
  if(!reducedMotion&&!idle)emit(width,height,scale);

  // Particles: drift outward, slow down and fade.
  if(dt){
   const drag=Math.exp(-dt*strandParticleDrag);
   for(let i=0;i<alive;){
    age[i]+=dt;
    if(age[i]>=life[i]){
     const last=--alive;
     px[i]=px[last];py[i]=py[last];vx[i]=vx[last];vy[i]=vy[last];age[i]=age[last];life[i]=life[last];hue[i]=hue[last];
     continue;
    }
    vx[i]*=drag;vy[i]*=drag;px[i]+=vx[i]*dt;py[i]+=vy[i]*dt;i++;
   }
  }
  strandsStats.particles=alive;
  if(alive>strandsStats.peakParticles)strandsStats.peakParticles=alive;

  // Cached resources: backdrop, gradient and particle styles change only with size or brightness.
  const cssW=Math.round(width),cssH=Math.round(height);
  if(!backdrop||backdropW!==cssW||backdropH!==cssH){backdrop=bakeAurora(cssW,cssH);backdropW=cssW;backdropH=cssH;}
  if(!gradient||gradientContext!==context||gradientW!==cssW){
   gradient=context.createLinearGradient(0,0,width,0);
   // Strands fade toward both edges, as in the concept.
   for(const stop of stops){
    const edge=stop[0]===0||stop[0]===1;
    gradient.addColorStop(stop[0],'rgba('+stop[1]+','+stop[2]+','+stop[3]+','+(edge?.15:1)+')');
   }
   gradient.addColorStop(.08,'rgb(252,228,206)');gradient.addColorStop(.93,'rgb(160,110,252)');
   gradientContext=context;gradientW=cssW;
  }
  if(stylesBrightness!==options.brightness){
   stylesBrightness=options.brightness;
   for(let c=0;c<colorBuckets;c++){
    const t=(c+.5)/colorBuckets,r=mixStop(t,1),g=mixStop(t,2),b=mixStop(t,3);
    for(let a=0;a<alphaLevels.length;a++)
     styles[c*alphaLevels.length+a]='rgba('+r+','+g+','+b+','+Math.min(1,alphaLevels[a]*options.brightness).toFixed(3)+')';
   }
  }

  context.save();
  context.globalCompositeOperation='source-over';
  context.globalAlpha=1;
  context.shadowBlur=0;
  // Bass-hit thump: scale the whole scene around the centre. The background is overscanned by 4.5% a side (drift uses
  // up to 1.2%), which covers the largest zoom without a gap, and lines and particles run past the edges anyway.
  const zoom=reducedMotion?1:strandPulseZoom(pulse);
  strandsStats.zoom=zoom;
  if(zoom!==1){
   context.translate(width*.5,height*.5);
   context.scale(zoom,zoom);
   context.translate(-width*.5,-height*.5);
  }
  if(backdrop){
   const drift=Math.sin(clock*.05)*width*.012;
   context.drawImage(backdrop,-width*.045+drift,0,width*1.09,height);
  }else{context.fillStyle='#04060a';context.fillRect(-width*.05,-height*.05,width*1.1,height*1.1);}

  context.globalCompositeOperation='lighter';
  context.lineJoin='round';
  context.lineCap='round';
  context.strokeStyle=gradient;
  const thickness=options.thickness*Math.max(.6,scale);
  const glowAlpha=Math.min(.35,(.06+options.glow*.14)*options.brightness);
  const coreAlpha=Math.min(1,(.6+beat*.08)*options.brightness);
  for(let pass=0;pass<2;pass++){
   context.lineWidth=pass?thickness*.62:thickness*(2.6+options.glow*3);
   for(let s=0;s<count;s++){
    context.globalAlpha=pass?coreAlpha*(s&1?.82:1):glowAlpha;
    context.beginPath();
    const row=s*n;
    for(let j=0;j<n;j++){
     const x=j/(n-1)*width;
     if(j)context.lineTo(x,ys[row+j]);else context.moveTo(x,ys[row]);
    }
    context.stroke();
   }
  }

  if(alive){
   counts.fill(0);
   for(let i=0;i<alive;i++){
    const fade=1-age[i]/life[i],a=fade*fade;
    const level2=a>.55?0:a>.3?1:a>.12?2:3;
    const style=hue[i]*alphaLevels.length+level2;
    slot[i]=style;counts[style]++;
   }
   let at=0;
   for(let k=0;k<styleCount;k++){starts[k]=at;at+=counts[k];}
   for(let i=0;i<alive;i++)order[starts[slot[i]]++]=i;
   context.globalAlpha=1;
   const size=Math.max(1,2.1*scale);
   let from=0;
   for(let k=0;k<styleCount;k++){
    const to=from+counts[k];
    if(to>from){
     context.fillStyle=styles[k];
     for(let o=from;o<to;o++){const i=order[o];context.fillRect(px[i],py[i],size,size);}
    }
    from=to;
   }
  }
  context.restore();
  return alive>0;
 };
}
