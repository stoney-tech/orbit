import {
 reactiveSubBassHz,reactiveBassHz,reactiveLowMidHz,reactiveMidHz,reactiveUpperMidHz,reactiveTrebleHz,reactiveTopHz,
 reactiveSubBassAttack,reactiveBassAttack,reactiveLowMidAttack,reactiveMidAttack,reactiveUpperMidAttack,reactiveTrebleAttack,
 reactiveSubBassRelease,reactiveBassRelease,reactiveLowMidRelease,reactiveMidRelease,reactiveUpperMidRelease,reactiveTrebleRelease,
 reactiveSpectrumSize,reactiveReference,reactiveMinGain,reactiveMaxGain,reactiveMaxAge,reactiveFollow,reactiveAmplitude,
} from './reactive-graphics-core';

export type ReactiveSnapshot={
 bands:Float32Array;spectrum:Float32Array;epoch:number;position:number;captured:number;sampleRate:number;
 available:boolean;playing:boolean;rms:number;peak:number;flux:number;onset:number;
};
const edges=[reactiveSubBassHz,reactiveBassHz,reactiveLowMidHz,reactiveMidHz,reactiveUpperMidHz,reactiveTrebleHz,reactiveTopHz];
const attack=[reactiveSubBassAttack,reactiveBassAttack,reactiveLowMidAttack,reactiveMidAttack,reactiveUpperMidAttack,reactiveTrebleAttack];
const release=[reactiveSubBassRelease,reactiveBassRelease,reactiveLowMidRelease,reactiveMidRelease,reactiveUpperMidRelease,reactiveTrebleRelease];
const finite=(value:number)=>Number.isFinite(value)?Math.max(0,Math.min(1,value)):0;
function emptySnapshot():ReactiveSnapshot {
 return {bands:new Float32Array(6),spectrum:new Float32Array(reactiveSpectrumSize),epoch:-1,position:0,captured:0,sampleRate:0,
  available:false,playing:false,rms:0,peak:0,flux:0,onset:0};
}
export const quietReactiveSnapshot=emptySnapshot();
export function isCurrentReactive(snapshot:ReactiveSnapshot,now:number){
 return snapshot.available&&snapshot.playing&&now>=snapshot.captured&&now-snapshot.captured<=reactiveMaxAge*1000;
}

/** Mirrors the portable native band mapping. It consumes magnitudes from Web Audio's existing FFT. */
export class ReactiveAnalysis {
 readonly snapshot=emptySnapshot();
 private readonly bandMap:Int16Array;
 private readonly spectrumMap:Int16Array;
 private readonly hasBin=new Uint8Array(reactiveSpectrumSize);
 private readonly centerBin=new Float32Array(reactiveSpectrumSize);
 private readonly magnitude:Float32Array;
 private readonly rawBands=new Float32Array(6);
 private readonly rawSpectrum=new Float32Array(reactiveSpectrumSize);
 private readonly previous=new Float32Array(reactiveSpectrumSize);
 private reference=reactiveReference;
 constructor(private readonly fftSize:number){
  this.bandMap=new Int16Array(fftSize/2);
  this.spectrumMap=new Int16Array(fftSize/2);
  this.magnitude=new Float32Array(fftSize/2);
 }
 private prepareBins(rate:number){
  const binHz=rate/this.fftSize,low=edges[0],high=edges[edges.length-1];
  this.bandMap.fill(-1);this.spectrumMap.fill(-1);this.hasBin.fill(0);
  for(let i=1;i<this.bandMap.length;i++){
   const hz=i*binHz;
   if(hz<low||hz>=high)continue;
   for(let band=0;band<6;band++)if(hz>=edges[band]&&hz<edges[band+1]){this.bandMap[i]=band;break;}
   const index=Math.min(reactiveSpectrumSize-1,Math.floor(Math.log(hz/low)/Math.log(high/low)*reactiveSpectrumSize));
   this.spectrumMap[i]=index;this.hasBin[index]=1;
  }
  for(let i=0;i<this.centerBin.length;i++)this.centerBin[i]=low*(high/low)**((i+.5)/this.centerBin.length)/binHz;
 }
 measure(db:Float32Array,rate:number,epoch:number,position:number,now:number,rms:number,peak:number,playing:boolean){
  const out=this.snapshot;
  if(rate<=0||db.length!==this.magnitude.length||!Number.isFinite(position)){
   out.available=false;out.bands.fill(0);out.spectrum.fill(0);out.onset=out.flux=0;
   return out;
  }
  const rateChanged=rate!==out.sampleRate;
  if(rateChanged)this.prepareBins(rate);
  const mediaDelta=position-out.position;
  const discontinuity=rateChanged||epoch!==out.epoch||mediaDelta<0||mediaDelta>reactiveMaxAge;
  const dt=discontinuity?1/60:Math.min(.2,Math.max(0,mediaDelta));
  const level=finite(rms),quiet=!playing||level<.001;
  this.rawBands.fill(0);this.rawSpectrum.fill(0);
  let highest=0;
  if(!quiet){
   for(let i=1;i<db.length;i++){
    const value=this.magnitude[i]=finite(10**(db[i]/20));
    const band=this.bandMap[i],bucket=this.spectrumMap[i];
    if(band>=0)this.rawBands[band]=Math.max(this.rawBands[band],value);
    if(bucket>=0){this.rawSpectrum[bucket]=Math.max(this.rawSpectrum[bucket],value);highest=Math.max(highest,value);}
   }
   for(let i=0;i<this.rawSpectrum.length;i++){
    if(this.hasBin[i])continue;
    const centre=this.centerBin[i];
    if(centre<1||centre>this.magnitude.length-1)continue;
    const bin=Math.floor(centre),left=this.magnitude[bin],right=this.magnitude[Math.min(this.magnitude.length-1,bin+1)];
    this.rawSpectrum[i]=left+(right-left)*(centre-bin);
   }
  }
  const targetReference=Math.max(reactiveReference,highest*1.25);
  if(discontinuity){out.bands.fill(0);out.spectrum.fill(0);this.reference=targetReference;out.onset=0;}
  else if(!quiet)this.reference=reactiveFollow(this.reference,targetReference,dt,targetReference>this.reference ? .08 : 2);
  const gain=Math.max(reactiveMinGain,Math.min(reactiveMaxGain,1/this.reference));
  for(let i=0;i<out.bands.length;i++){
   const target=reactiveAmplitude(this.rawBands[i],gain);
   out.bands[i]=reactiveFollow(out.bands[i],target,dt,target>out.bands[i]?attack[i]:release[i]);
  }
  let flux=0;
  for(let i=0;i<out.spectrum.length;i++){
   const raw=this.rawSpectrum[i];
   if(!discontinuity&&!quiet)flux+=Math.max(0,raw-this.previous[i]);
   this.previous[i]=raw;
   const target=reactiveAmplitude(raw,gain);
   out.spectrum[i]=reactiveFollow(out.spectrum[i],target,dt,target>out.spectrum[i] ? .035 : .16);
  }
  const normalizedFlux=Math.min(1,Math.max(0,flux*gain/out.spectrum.length));
  out.onset=discontinuity?0:reactiveFollow(out.onset,Math.min(1,normalizedFlux*5),dt,normalizedFlux*5>out.onset ? .022 : .13);
  out.available=true;out.playing=playing;out.epoch=epoch;out.position=position;out.captured=now;out.sampleRate=rate;
  out.rms=level;out.peak=finite(peak);out.flux=normalizedFlux;
  return out;
 }
}
