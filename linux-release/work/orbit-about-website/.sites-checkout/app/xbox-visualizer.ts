import {toHsl} from './glass/theme';
import {createMusicVisual,type MusicSignal} from './music-visuals';
import {visualizerDefaults,type VisualizerOptions} from './visualizer-preferences';
import {xboxAdvance,xboxAttack,xboxBass,xboxBeat,xboxLevel,xboxRelease,xboxWaveByte,xboxWaveSize} from './xbox-math';

export {xboxBalancedScale,xboxDelta,xboxHighScale} from './xbox-math';
export type XboxFrame={
 time:number;bass:number;level:number;beat:number;vocals:number;waveLevel:number;hue:number;dt:number;
 mode:number;seed:number;brightness:number;wave:Uint8Array;
};

export function createXboxMotion(time=0) {
 const frame:XboxFrame={
  time,bass:0,level:0,beat:0,vocals:0,waveLevel:0,hue:0,dt:0,mode:0,seed:7,
  brightness:1,wave:new Uint8Array(xboxWaveSize).fill(128),
 };
 let hueColor:string|undefined;
 return (signal:MusicSignal,dt:number,accent:string,sensitivity:number,speed:number,brightness:number)=>{
  if(hueColor!==accent){
   hueColor=accent;
   frame.hue=toHsl(accent)[0]/360;
  }
  if(dt){
   const attack=xboxAttack(dt),release=xboxRelease(dt);
   const targetBass=xboxBass(signal.bass,sensitivity);
   const targetLevel=xboxLevel(signal.mids,signal.treble,signal.intensity,sensitivity);
   frame.bass+=(targetBass-frame.bass)*(targetBass>frame.bass?attack:release);
   frame.level+=(targetLevel-frame.level)*(targetLevel>frame.level?attack:release);
   frame.beat=xboxBeat(frame.bass);
   frame.vocals=frame.level;
   frame.waveLevel+=(xboxBass(signal.intensity,sensitivity)-frame.waveLevel)*attack;
   frame.time+=xboxAdvance(dt,frame.level,speed);
   for(let index=0;index<frame.wave.length;index++){
    const sample=signal.wave[Math.floor(index*signal.wave.length/frame.wave.length)];
    frame.wave[index]=xboxWaveByte(sample,sensitivity);
   }
  }
  frame.dt=dt;
  frame.brightness=brightness;
  return frame;
 };
}

// The site's original Canvas fallback is also used when Linux cannot create WebGL.
export function createXboxFallback() {
 const paint=createMusicVisual();
 const current={...visualizerDefaults.xbox};
 return (context:CanvasRenderingContext2D,width:number,height:number,signal:MusicSignal,dt:number,
  accent:string,options:Omit<VisualizerOptions,'quality'>)=>{
   Object.assign(current,options);
   paint(context,'xbox',width,height,signal,dt,accent,current);
  };
}
