import {type VisualizerOptions,type VisualMode,visualizerDefaults} from './visualizer-preferences';
import {
 scopePoints,scopeFrameSeconds,scopeWindow,scopeTriggerRange,scopeSampleOffset,scopeAttack,scopeRelease,
 scopeAgcFall,scopeAgcGain,scopeAgcRise,scopeAmplitude,scopeBaseline,scopeGlow,scopeGridAlpha,scopeGridBottom,scopeGridColumns,
 scopeGridRows,scopeGridTop,scopeGridWidth,scopeInset,scopeTraceAlpha,
} from './oscilloscope-core';
import {
 fallingPoints,fallingRows,fallingFrameSeconds,fallingWindow,fallingTriggerRange,fallingRising,fallingSampleOffset,
 fallingAttack,fallingRelease,fallingAdvance,fallingSpacing,fallingInset,fallingTop,fallingAmplitude,
 fallingAmbientY,fallingAmbientRadius,fallingAmbientAlpha,fallingGlow,fallingOpacity,
} from './falling-lines-core';

import {createStrandsVisual} from './strands-visual';

export type MusicSignal={
 spectrum?:Uint8Array;
 wave:Uint8Array;sampleRate:number;bass:number;mids:number;treble:number;intensity:number;
};

export const silentMusicSignal:MusicSignal={
 wave:new Uint8Array(1024).fill(128),sampleRate:44100,bass:0,mids:0,treble:0,intensity:0,
};


const clamp=(value:number,limit=1)=>Math.max(-limit,Math.min(limit,value));

/** Align to a real rising transition so successive clips do not drift sideways. */
function waveformStart(samples:Uint8Array,window:number,scope:boolean){
 const available=Math.max(0,samples.length-window);
 const search=(scope?scopeTriggerRange:fallingTriggerRange)(available,window);
 for(let index=1;index<=search;index++){
  if(fallingRising(samples[index-1],samples[index],128))return index;
 }
 return available>>1;
}

export function createMusicVisual(){
 const wave=new Float32Array(Math.max(scopePoints,fallingPoints));
 const history=Array.from({length:fallingRows},()=>new Float32Array(fallingPoints));
 const paths:Array<Path2D|undefined>=Array(fallingRows);
 let bass=0,phase=0,rowPosition=0,front=0,envelope=0;
 let strands:ReturnType<typeof createStrandsVisual>|undefined;
 let gradientContext:CanvasRenderingContext2D|undefined;
 let lastWidth=0,lastHeight=0,lastColor='',glow:CanvasGradient|undefined;

 return function paint(
  context:CanvasRenderingContext2D,mode:VisualMode,width:number,height:number,signal:MusicSignal,elapsed:number,
  color:string,options:VisualizerOptions=visualizerDefaults[mode],idle=false,reducedMotion=false,
 ){
  if(mode==='oscilloscope'&&options.scopeStyle==='strands'){
   strands??=createStrandsVisual();
   strands(context,width,height,signal,elapsed,options,reducedMotion,idle);
   return;
  }
  // Release the particle pool, pending bursts and pulse when leaving Strands.
  strands=undefined;
  const scope=mode==='oscilloscope';
  const points=scope?scopePoints:fallingPoints;
  const dt=(scope?scopeFrameSeconds:fallingFrameSeconds)(elapsed);
  if(idle&&mode==='lines'){
   // At 0.25x the oldest of eleven rows survives for 7.48 seconds.
   wave.fill(0);
   for(const row of history)row.fill(0);
   paths.fill(undefined);
   bass=0;
  }
  const size=Math.min(width,height);
  if(dt&&!(idle&&mode==='lines')){
   const playbackWindow=(scope?scopeWindow:fallingWindow)(signal.sampleRate,signal.wave.length);
   const start=waveformStart(signal.wave,playbackWindow,scope);
   const attack=(scope?scopeAttack:fallingAttack)(dt,options.smoothing);
   const release=(scope?scopeRelease:fallingRelease)(dt,options.smoothing);
   let gain=1;
   if(mode==='oscilloscope'){
    // Automatic gain normalisation from the visible window's peak.
    let peak=0;
    for(let index=0;index<playbackWindow;index++)peak=Math.max(peak,Math.abs((signal.wave[start+index]??128)-128)/128);
    envelope+=(peak-envelope)*(peak>envelope?scopeAgcRise(dt):scopeAgcFall(dt));
    gain=scopeAgcGain(envelope);
   }
   for(let point=0;point<points;point++){
    const sample=signal.wave[start+(scope?scopeSampleOffset:fallingSampleOffset)(point,playbackWindow)]??128;
    const target=clamp((sample-128)/128*gain*options.sensitivity);
    wave[point]+=(target-wave[point])*(Math.abs(target)>Math.abs(wave[point])?attack:release);
   }
   const targetBass=Math.max(0,clamp(signal.bass*options.sensitivity));
   bass+=(targetBass-bass)*(targetBass>bass?attack:release);
   if(mode==='lines'){
    rowPosition+=fallingAdvance(dt,options.speed);
    while(rowPosition>=1){
     rowPosition--;
     front=(front-1+fallingRows)%fallingRows;
     for(let i=0;i<fallingPoints;i++)history[front][i]=wave[i];
     paths[front]=undefined;
    }
   }else if(mode==='xbox'){
    phase+=dt*options.speed*(.6+bass*.16);
   }
  }

  context.save();
  context.globalAlpha=1;
  context.shadowBlur=0;
  context.fillStyle='#080b11';
  context.fillRect(0,0,width,height);
  const resized=width!==lastWidth||height!==lastHeight;
  if(!glow||resized||color!==lastColor||gradientContext!==context){
   gradientContext=context;
   glow=context.createRadialGradient(width*.5,height*fallingAmbientY,0,width*.5,height*fallingAmbientY,size*fallingAmbientRadius);
   glow.addColorStop(0,color);
   glow.addColorStop(1,'transparent');
   lastColor=color;
   lastWidth=width;
   lastHeight=height;
   if(resized)paths.fill(undefined);
  }
  context.fillStyle=glow;
  context.globalAlpha=fallingAmbientAlpha(bass,options.brightness);
  context.fillRect(0,0,width,height);
  context.lineJoin='round';
  context.lineCap='round';

  if(mode==='oscilloscope'){
   const inset=width*scopeInset,span=width-inset*2,baseline=height*scopeBaseline;
   context.lineWidth=scopeGridWidth;
   context.strokeStyle='#c2cbd9';
   context.globalAlpha=scopeGridAlpha;
   context.beginPath();
   for(let column=0;column<=scopeGridColumns;column++){
    const x=inset+span*column/scopeGridColumns;
    context.moveTo(x,height*scopeGridTop);
    context.lineTo(x,height*scopeGridBottom);
   }
   for(let row=0;row<=scopeGridRows;row++){
    const y=height*(scopeGridTop+(scopeGridBottom-scopeGridTop)*row/scopeGridRows);
    context.moveTo(inset,y);
    context.lineTo(inset+span,y);
   }
   context.stroke();
   context.strokeStyle=color;
   context.lineWidth=options.thickness;
   context.globalAlpha=scopeTraceAlpha(bass,options.brightness);
   context.shadowColor=color;
   context.shadowBlur=scopeGlow(bass,options.glow);
   context.beginPath();
   for(let point=0;point<points;point++){
    const x=inset+span*point/(points-1);
    const y=baseline-wave[point]*size*scopeAmplitude;
    if(point)context.lineTo(x,y);else context.moveTo(x,y);
   }
   context.stroke();
  }else if(mode==='lines'){
   const inset=width*fallingInset,span=width-inset*2,spacing=height*fallingSpacing;
   context.strokeStyle=color;
   context.shadowColor=color;
   context.shadowBlur=fallingGlow(bass,options.glow);
   context.lineWidth=options.thickness;
   context.translate(0,height*fallingTop+(rowPosition+fallingRows-1)*spacing);
   for(let row=fallingRows-1;row>=0;row--){
    const depth=row+rowPosition;
    const index=(front+row)%fallingRows;
    context.globalAlpha=fallingOpacity(depth,bass,options.brightness);
    let path=paths[index];
    if(!path){
     const samples=history[index];
     path=new Path2D();
     path.moveTo(inset,-samples[0]*spacing*fallingAmplitude);
     for(let point=1;point<points;point++)path.lineTo(inset+span*point/(points-1),-samples[point]*spacing*fallingAmplitude);
     paths[index]=path;
    }
    context.stroke(path);
    context.translate(0,-spacing);
   }
  }else{
   // Retain the warped tunnel silhouette where WebGL cannot initialize.
   context.strokeStyle=color;
   const cx=width*.5+Math.sin(phase*.28)*size*.045,cy=height*.45+Math.cos(phase*.22)*size*.038;
   for(let layer=0;layer<11;layer++){
    const depth=(layer/11+phase*.055)%1;
    const radius=size*(.08+depth*depth*.56);
    context.lineWidth=.6+depth*1.15;
    context.globalAlpha=Math.min(1,options.brightness*(.10+depth*.45+bass*.12)*Math.min(1,(1-depth)*7));
    context.beginPath();
    for(let point=0;point<=100;point++){
     const angle=point/100*Math.PI*2;
     const shape=1+Math.sin(angle*3+phase*.58+depth*4)*(.17+bass*.08)
      +Math.cos(angle*5-phase*.42)*.09+wave[Math.min(points-1,Math.floor(point/100*points))]*.045;
     const turn=angle+phase*.26+depth*.7;
     const x=cx+Math.cos(turn)*radius*shape,y=cy+Math.sin(turn)*radius*shape;
     if(point)context.lineTo(x,y);else context.moveTo(x,y);
    }
    context.closePath();
    context.stroke();
   }
  }

  context.restore();
 };
}
