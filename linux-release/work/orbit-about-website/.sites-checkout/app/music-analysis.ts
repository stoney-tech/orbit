import {xboxBassEnd,xboxMidsEnd} from './xbox-math';
import {ReactiveAnalysis,type ReactiveSnapshot} from './reactive-analysis';
import {dimensionSeed} from './dimension-motion';

type Analysis = {
 wave:Uint8Array<ArrayBuffer>;spectrum:Uint8Array<ArrayBuffer>;sampleRate:number;
 bass:number;mids:number;treble:number;intensity:number;reactive?:ReactiveSnapshot;
};
type Sample = Analysis & {sampled:number;reactiveSampled:number;features:ReactiveAnalysis;db:Float32Array<ArrayBuffer>};
type ChannelMonitor={media:HTMLMediaElement;sourceNode:AudioNode;topologySource:AudioNode;splitter?:ChannelSplitterNode;channels:AnalyserNode[];left:Float32Array<ArrayBuffer>;right:Float32Array<ArrayBuffer>;rms:number;peak:number;epoch:number;aligned:boolean;
 powerTime:number;position:number;source:string;wasSeeking:boolean;wasReady:boolean;lastSeen:number;
 layout?:number;layoutSource:string;layoutNext:number;layoutRequest:number;layoutPending:boolean;layoutNode?:AudioWorkletNode;layoutTimer?:ReturnType<typeof setTimeout>};
const cache = new WeakMap<AnalyserNode,Sample>();
const monitors=new WeakMap<AnalyserNode,ChannelMonitor>();
const fallbackPower=new WeakMap<AnalyserNode,{pcm:Float32Array<ArrayBuffer>;rms:number;peak:number}>();
const topologyModules=new WeakMap<BaseAudioContext,Promise<void>>();
const idleSource={analyser:null,playing:false,seed:.5};
let provider:undefined|(()=>{analyser:AnalyserNode|null;playing:boolean;seed:number});
export function musicVisualSource() {return provider?.()??idleSource;}

/** Add unconnected time-domain observers after the existing audio processing. No audio routing or extra FFT consumer is added. */
export function registerPlaybackAnalysis(analyser:AnalyserNode,source:AudioNode,media:HTMLMediaElement,topologySource:AudioNode=source){
 const previous=monitors.get(analyser);
 if(previous?.sourceNode===source&&previous.topologySource===topologySource&&previous.media===media)return;
 if(previous){previous.layoutRequest++;closeLayoutProbe(previous);}
 if(previous?.splitter){try{previous.sourceNode.disconnect(previous.splitter);previous.splitter.disconnect();}catch{/* Old context may already be closed. */}}
 let splitter:ChannelSplitterNode|undefined;
 const channels:AnalyserNode[]=[];
 try{
  splitter=analyser.context.createChannelSplitter(2);
  for(let index=0;index<2;index++){
   const meter=analyser.context.createAnalyser();meter.fftSize=analyser.fftSize;
   splitter.connect(meter,index);channels.push(meter);
  }
  source.connect(splitter);
 }catch{
  try{splitter?.disconnect();}catch{/* Failed analysis never affects the audible connection. */}
  splitter=undefined;channels.length=0;
 }
 monitors.set(analyser,{media,sourceNode:source,topologySource,splitter,channels,left:new Float32Array(analyser.fftSize),right:new Float32Array(analyser.fftSize),rms:0,peak:0,aligned:false,powerTime:-Infinity,
  position:-1,source:'',epoch:(previous?.epoch??-1)+1,wasSeeking:false,wasReady:false,lastSeen:-Infinity,layoutSource:'',layoutNext:0,layoutRequest:0,layoutPending:false});
}

function channelPower(analyser:AnalyserNode,now:number){
 let meter=monitors.get(analyser);
 if(!meter){
  // Legacy and preview callers can still consume the analyser's measured mono PCM.
  let fallback=fallbackPower.get(analyser);
  if(!fallback||fallback.pcm.length!==analyser.fftSize){fallback={pcm:new Float32Array(analyser.fftSize),rms:0,peak:0};fallbackPower.set(analyser,fallback);}
  analyser.getFloatTimeDomainData(fallback.pcm);
  let sum=0,peak=0;
  for(const raw of fallback.pcm){const value=Number.isFinite(raw)?raw:0;sum+=value*value;peak=Math.max(peak,Math.abs(value));}
  fallback.rms=Math.sqrt(sum/fallback.pcm.length);fallback.peak=peak;return fallback;
 }
 if(Math.abs(now-meter.powerTime)<4)return meter;
 meter.powerTime=now;
 let sum=0,peak=0;
 const count=meter.channels.length||1;
 const before=analyser.context.currentTime;
 (meter.channels[0]??analyser).getFloatTimeDomainData(meter.left);
 if(count===2)meter.channels[1].getFloatTimeDomainData(meter.right);else meter.right.fill(0);
 // A quantum boundary between separate reads cannot establish one aligned stereo pair.
 meter.aligned=count===2&&Math.abs(analyser.context.currentTime-before)<1e-7;
 for(let index=0;index<meter.left.length;index++){
  const l=Number.isFinite(meter.left[index])?meter.left[index]:0,r=Number.isFinite(meter.right[index])?meter.right[index]:0;
  sum+=l*l+r*r;peak=Math.max(peak,Math.abs(l),Math.abs(r));
 }
 meter.rms=Math.sqrt(sum/(count*meter.left.length));meter.peak=peak;
 return meter;
}
export function musicChannelPower(analyser:AnalyserNode,now=performance.now()){
 return channelPower(analyser,now).rms;
}

function closeLayoutProbe(monitor:ChannelMonitor){
 if(monitor.layoutTimer!==undefined)clearTimeout(monitor.layoutTimer);
 monitor.layoutTimer=undefined;monitor.layoutPending=false;
 if(monitor.layoutNode){
  try{monitor.topologySource.disconnect(monitor.layoutNode);monitor.layoutNode.port.close();}catch{/* Context may already be closed. */}
  monitor.layoutNode=undefined;
 }
}
/** A short independent observer measures decoded channel topology. A two-output splitter alone
 * cannot distinguish a mono source from a true stereo file with a silent right channel. */
function refreshChannelLayout(analyser:AnalyserNode,monitor:ChannelMonitor,now:number){
 const source=monitor.media.currentSrc;
 if(source!==monitor.layoutSource){
  monitor.layoutRequest++;closeLayoutProbe(monitor);monitor.layoutSource=source;monitor.layout=undefined;monitor.layoutNext=0;
 }
 if(!source||monitor.media.paused||monitor.media.seeking||monitor.media.readyState<2||monitor.layoutPending||now<monitor.layoutNext||monitor.channels.length!==2)return;
 const context=analyser.context;
 if(!context.audioWorklet||typeof AudioWorkletNode!=='function'){monitor.layoutNext=Infinity;return;}
 const request=++monitor.layoutRequest;
 monitor.layoutPending=true;monitor.layoutNext=now+2000;
 let loaded=topologyModules.get(context);
 if(!loaded){loaded=context.audioWorklet.addModule(new URL('./visuals/orbit-channel-topology.js',document.baseURI).href);topologyModules.set(context,loaded);}
 void loaded.then(()=>{
  if(monitor.layoutRequest!==request||monitor.media.currentSrc!==source)return;
  const node=new AudioWorkletNode(context,'orbit-channel-topology',{numberOfInputs:1,numberOfOutputs:0,channelCountMode:'max',channelInterpretation:'discrete'});
  monitor.layoutNode=node;
  node.port.onmessage=event=>{
   if(monitor.layoutRequest!==request)return;
   if(monitor.media.currentSrc===source&&Number.isInteger(event.data)&&event.data>0){monitor.layout=event.data;}
   closeLayoutProbe(monitor);
  };
  monitor.topologySource.connect(node);
  // The observer has no audible destination and detaches even when the context cannot deliver samples.
  monitor.layoutTimer=setTimeout(()=>{if(monitor.layoutRequest===request)closeLayoutProbe(monitor);},500);
 }).catch(()=>{if(monitor.layoutRequest===request){closeLayoutProbe(monitor);monitor.layoutNext=Infinity;}});
}
export function stereoRouteStatus(analyser:AnalyserNode){
 const monitor=monitors.get(analyser);
 if(!monitor||monitor.media.currentSrc!==monitor.layoutSource||monitor.channels.length!==2)return 'unavailable';
 return monitor.layout===1?'mono':(monitor.layout??0)>=2?'paired':'unavailable';
}
export type PlaybackStereo={left:Float32Array;right:Float32Array|undefined;stereo:boolean;captured:number;position:number;epoch:number;rms:number;peak:number;sampleRate:number};
/** Borrow the measured channel window until the next frame. No new FFT/tap is introduced. */
export function playbackStereo(analyser:AnalyserNode,now:number,requirePair=false):PlaybackStereo|undefined{
 const monitor=monitors.get(analyser);
 const measured=channelPower(analyser,now);
 if(monitor){
  if(monitor.media.paused||monitor.media.seeking||monitor.media.readyState<2)return;
  if(requirePair)refreshChannelLayout(analyser,monitor,now);
  const paired=monitor.aligned&&stereoRouteStatus(analyser)==='paired';
  return {left:monitor.left,right:paired?monitor.right:undefined,stereo:paired,captured:monitor.powerTime,
   position:monitor.media.currentTime,epoch:monitor.epoch,rms:monitor.rms,peak:monitor.peak,sampleRate:analyser.context.sampleRate};
 }
 const fallback=fallbackPower.get(analyser);
 if(fallback)return {left:fallback.pcm,right:undefined,stereo:false,captured:now,position:analyser.context.currentTime,epoch:0,
  rms:measured.rms,peak:measured.peak,sampleRate:analyser.context.sampleRate};
}

function reactiveSample(analyser:AnalyserNode,sample:Sample,now:number,playing:boolean){
 if(Math.abs(sample.sampled-sample.reactiveSampled)<.001)return;
 sample.reactiveSampled=sample.sampled;
 const monitor=monitors.get(analyser),measured=channelPower(analyser,now);
 const position=monitor?.media.currentTime??analyser.context.currentTime;
 const seeking=monitor?.media.seeking??false;
 const ready=playing&&!seeking&&(monitor?monitor.media.readyState>=2:true);
 if(monitor){
  const source=monitor.media.currentSrc;
  const difference=position-monitor.position;
  if(monitor.source!==source||(!monitor.wasSeeking&&seeking)||difference<-.02||difference>.35||
    (ready&&(!monitor.wasReady||now-monitor.lastSeen>350)))monitor.epoch++;
  monitor.position=position;monitor.source=source;monitor.wasSeeking=seeking;monitor.wasReady=ready;monitor.lastSeen=now;
 }
 // This reads the current analyser spectrum as decibels without clipping its top 30 dB.
 // Web Audio supplies both views of the same FFT, preserving the approved byte mapping.
 if(typeof analyser.getFloatFrequencyData==='function')analyser.getFloatFrequencyData(sample.db);
 else for(let i=0;i<sample.db.length;i++)sample.db[i]=-100+sample.spectrum[i]/255*70;
 sample.reactive=sample.features.measure(sample.db,sample.sampleRate,monitor?.epoch??0,position,now,
  ready?measured.rms:0,ready?measured.peak:0,ready);
}

/** One bounded snapshot between renderer, room light and mini player. Legacy byte fields keep their mapping. */
export function musicAnalysis(analyser:AnalyserNode,now=performance.now(),reactive=false,playing=true):Analysis {
 let sample = cache.get(analyser);
 if (!sample || sample.wave.length !== analyser.fftSize) {
  sample = {
   wave:new Uint8Array(analyser.fftSize), spectrum:new Uint8Array(analyser.frequencyBinCount),
   sampleRate:analyser.context.sampleRate, bass:0,mids:0,treble:0,intensity:0,sampled:-Infinity,reactiveSampled:-Infinity,
   features:new ReactiveAnalysis(analyser.fftSize),db:new Float32Array(analyser.frequencyBinCount),
  };
  cache.set(analyser,sample);
 }
 if (Math.abs(now-sample.sampled)<4){if(reactive)reactiveSample(analyser,sample,now,playing);return sample;}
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
 if(reactive)reactiveSample(analyser,sample,now,playing);
 return sample;
}

/** A low-rate subscriber for ambient light. The audio graph remains owned by the player. */
export function observeMusicLight(getAnalyser:()=>AnalyserNode|null,playing:()=>boolean,identity:()=>{artist?:string;album?:string}|undefined=()=>undefined) {
 const root=document.documentElement;
 const motion=matchMedia('(prefers-reduced-motion: reduce)');
 const source={analyser:getAnalyser(),playing:playing(),seed:.5};
 let artist:string|undefined,album:string|undefined;
 const current=()=>{
  const metadata=identity();if(artist!==metadata?.artist||album!==metadata?.album){artist=metadata?.artist;album=metadata?.album;source.seed=dimensionSeed(artist,album);}
  source.analyser=getAnalyser();source.playing=playing();return source;
 };
 provider=current;
 let timer=0,energy=0,painted=-1;
 const bandPaint=[-1,-1,-1];
 const properties=['--orbit-audio-bass','--orbit-audio-mids','--orbit-audio-treble'];
 const update=()=>{
  const analyser=getAnalyser();
  const enabled=root.dataset.orbitBackgroundReactive==='true'&&root.dataset.motion!=='false'&&
   !motion.matches&&!document.hidden&&!document.querySelector('.orbit-browser-video,.embedded-mpv-player,.now-playing.visualizing:popover-open,.orbit-shell-settings[data-section="visualizers"]');
  const now=performance.now();
  const active=enabled&&playing()&&analyser;
  const signal=active&&analyser?(root.dataset.orbitSceneReactive==='true'?cache.get(analyser):
   musicChannelPower(analyser,now)>.001?musicAnalysis(analyser,now,true):undefined):undefined;
  const bands=signal?.reactive&&now-signal.reactive.captured<=350?signal.reactive.bands:undefined;
  const desired=bands?Math.min(1,.6*bands[0]+.7*bands[1]):0;
  energy=enabled?energy+(desired-energy)*(desired>energy ? .48 : .25):0;
  const next=Math.round(energy*100)/100;
  if(next!==painted){painted=next;root.style.setProperty('--orbit-audio-energy',String(next));}
  const values=[desired,bands?Math.max(bands[2],bands[3],bands[4]):0,bands?bands[5]:0];
  for(let i=0;i<values.length;i++){
   const value=Math.round(values[i]*100)/100;
   if(value!==bandPaint[i]){bandPaint[i]=value;root.style.setProperty(properties[i],String(value));}
  }
 };
 const visibility=()=>{
  window.clearInterval(timer);
  timer=!document.hidden&&root.dataset.orbitBackgroundReactive==='true'&&root.dataset.motion!=='false'&&!motion.matches
   ?window.setInterval(update,90):0;
  update();
 };
 const settings=new MutationObserver(visibility);
 settings.observe(root,{attributes:true,attributeFilter:['data-orbit-background-reactive','data-motion']});
 motion.addEventListener('change',visibility);
 document.addEventListener('visibilitychange',visibility);
 visibility();
 return ()=>{
  if(provider===current)provider=undefined;
  settings.disconnect();window.clearInterval(timer);
  motion.removeEventListener('change',visibility);document.removeEventListener('visibilitychange',visibility);
  root.style.removeProperty('--orbit-audio-energy');for(const name of properties)root.style.removeProperty(name);
 };
}
