import {reactiveFollow} from './reactive-graphics-core';
import {isCurrentReactive,type ReactiveSnapshot} from './reactive-analysis';
import {prismWorlds,type PrismWorld,type DimensionPalette} from './visualizer-preferences';

export type DimensionFrame={
 time:number;travel:number;mode:number;from:number;to:number;blend:number;bass:number;mid:number;treble:number;
 rms:number;onset:number;intensity:number;seed:number;quality:number;palette:number;exposure:number;accent:Float32Array;
};
export const dimensionPaletteIds:Record<DimensionPalette,number>={default:0,theme:1,spectrum:2,warm:3};
const transitionSeconds=3.8,manualSeconds=.84,turnaroundSeconds=.32;
const wrap=(value:number)=>((value%3072)+3072)%3072;
const clamp=(value:number)=>Number.isFinite(value)?Math.min(1,Math.max(0,value)):0;
export function dimensionSeed(artist?:string,album?:string){
 if(!artist&&!album)return .5;
 let value=2166136261;
 const key=`${artist??''}|${album??''}`.slice(0,512);
 for(let index=0;index<key.length;index++)value=Math.imul(value^key.charCodeAt(index),16777619);
 return (value>>>0)/4294967295;
}
export function paletteAccent(palette:DimensionPalette,theme:string,phosphor=false){
 if(palette==='theme')return theme;
 if(palette==='warm')return '#fbb543';
 if(palette==='spectrum')return '#09d8ff';
 return phosphor?'#3fffa2':'#12d8ff';
}
function readAccent(color:string,result:Float32Array){
 for(let channel=0;channel<3;channel++)result[channel]=clamp(parseInt(color.slice(1+channel*2,3+channel*2),16)/255);
}

/** The camera and travel clock belong to the playback session, independent of its presentation surface. */
export class DimensionMotion {
 readonly frame:DimensionFrame={time:0,travel:0,mode:0,from:0,to:0,blend:1,bass:0,mid:0,treble:0,rms:0,onset:0,
  intensity:1,seed:.5,quality:1,palette:0,exposure:1,accent:new Float32Array([.2,.8,.9])};
 private elapsed=0;
 private progress=1;
 private duration=transitionSeconds;
 private epoch=-1;
 private initialized=false;
 private configured:PrismWorld|undefined;
 private pending:number|undefined;
 private energy=0;
 private lastAccent='';
 private lastUpdate=-Infinity;
 constructor(time=0){this.frame.time=wrap(time);this.frame.travel=wrap(time*.26);}
 private settle(world:number){
  this.frame.from=this.frame.to=world;this.frame.blend=1;this.progress=1;this.pending=undefined;
 }
 private begin(world:number,duration=transitionSeconds){
  if(world===this.frame.to)return;
  this.frame.from=this.frame.to;this.frame.to=world;this.frame.blend=0;
  this.progress=0;this.duration=duration;this.elapsed=0;
 }
 private advanceTransition(dt:number){
  const frame=this.frame;
  if(this.pending!==undefined){
   // Retire only the weaker image. Keep the exact same two projections until
   // one reaches zero, then use the vacated slot for the latest request.
   const returnToStart=this.pending===frame.from||(this.pending!==frame.to&&this.progress<.5);
   const step=dt/turnaroundSeconds;
   this.progress=clamp(this.progress+(returnToStart?-step:step));
   if(this.progress===0||this.progress===1){
    const next=this.pending;
    this.settle(this.progress===0?frame.from:frame.to);
    this.begin(next,manualSeconds);
    return;
   }
  }else this.progress=Math.min(1,this.progress+dt/this.duration);
  frame.blend=this.progress*this.progress*(3-2*this.progress);
  if(this.progress===1)this.settle(frame.to);
 }
 update(mode:'obsidian'|'prism',world:PrismWorld,signal:ReactiveSnapshot,now:number,dt:number,moving:boolean,speed:number,
  sensitivity:number,intensity:number,seed:number,palette:DimensionPalette,accent:string,quality:number,exposure:number,entering=false){
  const frame=this.frame;
  frame.mode=mode==='prism'?1:0;frame.intensity=Math.max(0,Math.min(1.4,intensity));frame.quality=quality;
  frame.palette=dimensionPaletteIds[palette];frame.exposure=Math.max(0,Math.min(1,exposure));
  if(accent!==this.lastAccent){readAccent(accent,frame.accent);this.lastAccent=accent;}
  const target=world==='journey'?0:Math.max(0,prismWorlds.indexOf(world));
  if(!this.initialized){frame.from=frame.to=target;this.configured=world;frame.seed=clamp(seed);this.initialized=true;}
  if(entering&&world!=='journey')this.settle(target);
  if(world!==this.configured){
   this.configured=world;this.elapsed=0;this.pending=undefined;
   if(world!=='journey'){
    if(this.progress<1&&target!==frame.to)this.pending=target;
    else this.begin(target,manualSeconds);
   }
  }
  // A reduced-motion preference cancels a travelling transition and keeps a stable selected frame.
  if(!moving){
   this.settle(world==='journey'?frame.to:target);
   frame.bass=frame.mid=frame.treble=frame.rms=frame.onset=0;this.energy=0;return frame;
  }
  if(now===this.lastUpdate)return frame;
  this.lastUpdate=now;
  dt=Math.max(0,Math.min(.5,Number.isFinite(dt)?dt:0));
  const live=isCurrentReactive(signal,now),bands=signal.bands;
  if(!live||signal.epoch!==this.epoch){
   frame.bass=frame.mid=frame.treble=frame.rms=frame.onset=0;this.energy=0;
   this.epoch=live?signal.epoch:-1;
  }
  const bass=live?clamp((.65*bands[0]+.60*bands[1])*sensitivity):0;
  const mid=live?clamp((.28*bands[2]+.5*bands[3]+.45*bands[4])*sensitivity):0;
  const treble=live?clamp(bands[5]*sensitivity):0;
  const rms=live?clamp(signal.rms*2.2*sensitivity):0;
  const onset=live?clamp(signal.onset*sensitivity):0;
  const response=(previous:number,value:number)=>reactiveFollow(previous,value,dt,value>previous ? .10 : .32);
  frame.bass=response(frame.bass,bass);frame.mid=response(frame.mid,mid);frame.treble=response(frame.treble,treble);
  frame.rms=response(frame.rms,rms);frame.onset=response(frame.onset,onset);
  frame.seed=reactiveFollow(frame.seed,clamp(seed),dt,1.2);
  this.energy=reactiveFollow(this.energy,Math.max(frame.rms,(frame.bass+frame.mid)*.5),dt,1.6);
  frame.time=wrap(frame.time+dt*Math.max(.25,Math.min(2,speed)));
  // A smoothed energy term slightly affects velocity. No kick can reset the origin.
  frame.travel=wrap(frame.travel+dt*(.16+.11*Math.max(.25,Math.min(2,speed)))*(1+.23*this.energy));
  this.elapsed+=dt;
  if(this.progress<1)this.advanceTransition(dt);
  else if(mode==='prism'&&world==='journey'&&(this.elapsed>=25||(this.elapsed>=16&&this.energy>.46&&frame.onset>.10))){
   this.begin((frame.to+1)%5);
  }
  return frame;
 }
}
const sessionMotions=new WeakMap<AnalyserNode,Map<string,DimensionMotion>>();
// Inline and fullscreen share a continuous camera. An underlay can have a
// different environment, quality and motion preference in the same RAF.
export function playbackDimensionMotion(analyser:AnalyserNode,mode:string,time:number,background=false){
 const key=background?'background-'+mode:mode;
 let modes=sessionMotions.get(analyser);if(!modes){modes=new Map();sessionMotions.set(analyser,modes);}
 let motion=modes.get(key);if(!motion){motion=new DimensionMotion(time);modes.set(key,motion);}
 return motion;
}
