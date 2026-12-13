import {type VisualizerOptions,type VisualMode,visualizerDefaults} from './visualizer-preferences';
import {
 fallingPoints,fallingRows,fallingFrameSeconds,fallingWindow,fallingTriggerRange,fallingRising,fallingSampleOffset,
 fallingAttack,fallingRelease,fallingAdvance,fallingSpacing,fallingInset,fallingTop,fallingAmplitude,
 fallingAmbientY,fallingAmbientRadius,fallingAmbientAlpha,fallingGlow,fallingOpacity,
} from './falling-lines-core';

export type MusicSignal={
 wave:Uint8Array;sampleRate:number;bass:number;mids:number;treble:number;intensity:number;
};

export const silentMusicSignal:MusicSignal={
 wave:new Uint8Array(1024).fill(128),sampleRate:44100,bass:0,mids:0,treble:0,intensity:0,
};

const points=fallingPoints;
const clamp=(value:number,limit=1)=>Math.max(-limit,Math.min(limit,value));

/** Align to a real rising transition so successive clips do not drift sideways. */
function waveformStart(samples:Uint8Array,window:number){
 const available=Math.max(0,samples.length-window);
 const search=fallingTriggerRange(available,window);
 for(let index=1;index<=search;index++){
  if(fallingRising(samples[index-1],samples[index],128))return index;
 }
 return available>>1;
}

export function createMusicVisual(){
 const wave=new Float32Array(points);
 const history=Array.from({length:fallingRows},()=>new Float32Array(points));
 const paths:Array<Path2D|undefined>=Array(fallingRows);
 let bass=0,phase=0,rowPosition=0,front=0;
 let lastWidth=0,lastHeight=0,lastColor='',glow:CanvasGradient|undefined;

 return function paint(
  context:CanvasRenderingContext2D,mode:VisualMode,width:number,height:number,signal:MusicSignal,elapsed:number,
  color:string,options:VisualizerOptions=visualizerDefaults[mode],
 ){
  const dt=fallingFrameSeconds(elapsed);
  const size=Math.min(width,height);
  if(dt){
   const playbackWindow=fallingWindow(signal.sampleRate,signal.wave.length);
   const start=waveformStart(signal.wave,playbackWindow);
   const attack=fallingAttack(dt,options.smoothing);
   const release=fallingRelease(dt,options.smoothing);
   for(let point=0;point<points;point++){
    const sample=signal.wave[start+fallingSampleOffset(point,playbackWindow)]??128;
    const target=clamp((sample-128)/128*options.sensitivity);
    wave[point]+=(target-wave[point])*(Math.abs(target)>Math.abs(wave[point])?attack:release);
   }
   const targetBass=Math.max(0,clamp(signal.bass*options.sensitivity));
   bass+=(targetBass-bass)*(targetBass>bass?attack:release);
   if(mode==='lines'){
    rowPosition+=fallingAdvance(dt,options.speed);
    while(rowPosition>=1){
     rowPosition--;
     front=(front-1+fallingRows)%fallingRows;
     history[front].set(wave);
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
  if(!glow||resized||color!==lastColor){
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
   const inset=width*.075,span=width-inset*2,baseline=height*.49;
   context.lineWidth=.7;
   context.strokeStyle='#c2cbd9';
   context.globalAlpha=.12;
   context.beginPath();
   for(let column=0;column<=12;column++){
    const x=inset+span*column/12;
    context.moveTo(x,height*.21);
    context.lineTo(x,height*.76);
   }
   for(let row=0;row<=8;row++){
    const y=height*(.21+.55*row/8);
    context.moveTo(inset,y);
    context.lineTo(inset+span,y);
   }
   context.stroke();
   context.strokeStyle=color;
   context.lineWidth=options.thickness;
   context.globalAlpha=Math.min(1,options.brightness*(.74+bass*.25));
   context.shadowColor=color;
   context.shadowBlur=options.glow*(2+bass*5);
   context.beginPath();
   for(let point=0;point<points;point++){
    const x=inset+span*point/(points-1);
    const y=baseline-wave[point]*size*.22;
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
