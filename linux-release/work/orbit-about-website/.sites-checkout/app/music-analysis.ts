import {idleFor} from './visualizer-idle';
import {xboxBassEnd,xboxMidsEnd} from './xbox-math';

type Analysis = {
 wave:Uint8Array<ArrayBuffer>;spectrum:Uint8Array<ArrayBuffer>;sampleRate:number;
 bass:number;mids:number;treble:number;intensity:number;
};
type Sample = Analysis & {sampled:number};
const cache = new WeakMap<AnalyserNode,Sample>();
const idleSource={analyser:null,playing:false};
let provider:undefined|(()=>{analyser:AnalyserNode|null;playing:boolean});

export function musicVisualSource() {return provider?.()??idleSource;}

/** Share one snapshot between the renderer, room light and mini player. */
export function musicAnalysis(analyser:AnalyserNode, now=performance.now()):Analysis {
 let sample = cache.get(analyser);
 if (!sample || sample.wave.length !== analyser.fftSize) {
  sample = {
   wave:new Uint8Array(analyser.fftSize), spectrum:new Uint8Array(analyser.frequencyBinCount),
   sampleRate:analyser.context.sampleRate, bass:0,mids:0,treble:0,intensity:0,sampled:-Infinity,
  };
  cache.set(analyser,sample);
 }
 if (Math.abs(now-sample.sampled)<4) return sample;
 sample.sampled=now;
 analyser.getByteTimeDomainData(sample.wave);
 analyser.getByteFrequencyData(sample.spectrum);
 const hertzPerBin=sample.sampleRate/sample.wave.length;
 const upperBass=xboxBassEnd(sample.spectrum.length,hertzPerBin);
 const upperMids=xboxMidsEnd(sample.spectrum.length,hertzPerBin,upperBass);
 let bass=0,mids=0,treble=0,rms=0;
 for (let i=1;i<sample.spectrum.length;i++) {
  const level=sample.spectrum[i];
  if(i<upperBass) bass+=level;
  else if(i<upperMids) mids+=level;
  else treble+=level;
 }
 for(const point of sample.wave) rms+=((point-128)/128)**2;
 sample.bass=bass/(255*(upperBass-1));
 sample.mids=mids/(255*(upperMids-upperBass));
 sample.treble=treble/(255*(sample.spectrum.length-upperMids));
 sample.intensity=Math.sqrt(rms/sample.wave.length);
 return sample;
}

/** A low-rate subscriber for ambient light. The audio graph remains owned by the player. */
export function observeMusicLight(getAnalyser:()=>AnalyserNode|null,playing:()=>boolean) {
 const root=document.documentElement;
 const motion=matchMedia('(prefers-reduced-motion: reduce)');
 const source={analyser:getAnalyser(),playing:playing()};
 const current=()=>{
  source.analyser=getAnalyser();
  source.playing=playing();
  return source;
 };
 provider=current;
 let timer=0,energy=0,painted=-1;
 const update=()=>{
  const analyser=getAnalyser();
  const enabled=root.dataset.orbitBackgroundReactive==='true' && root.dataset.motion!=='false' &&
   !motion.matches && !document.hidden && !document.querySelector('.orbit-browser-video,.embedded-mpv-player');
  let desired=0;
  if(enabled && playing() && analyser){
   const gate=idleFor(analyser);
   const now=performance.now();
   if(!gate.update(now,gate.energy(analyser)))desired=Math.min(1,musicAnalysis(analyser,now).bass*1.45);
  }
  energy=enabled ? energy+(desired-energy)*(desired>energy ? .48 : .25) : 0;
  const next=Math.round(energy*100)/100;
  if(next!==painted){painted=next;root.style.setProperty('--orbit-audio-energy',String(next));}
 };
 const visibility=()=>{
  window.clearInterval(timer);
  timer=!document.hidden&&root.dataset.orbitBackgroundReactive==='true'&&root.dataset.motion!=='false'&&!motion.matches
   ? window.setInterval(update,90) : 0;
  update();
 };
 const settings=new MutationObserver(visibility);
 settings.observe(root,{attributes:true,attributeFilter:['data-orbit-background-reactive','data-motion']});
 motion.addEventListener('change',visibility);
 document.addEventListener('visibilitychange',visibility);
 visibility();
 return ()=>{
  if(provider===current) provider=undefined;
  settings.disconnect();
  window.clearInterval(timer);
  motion.removeEventListener('change',visibility);
  document.removeEventListener('visibilitychange',visibility);
  root.style.removeProperty('--orbit-audio-energy');
 };
}
