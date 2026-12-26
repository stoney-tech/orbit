'use client';

import {useEffect,useRef,useState} from 'react';
import {artistVisual} from './glass/artist-themes';
import {accentChangeEvent,liveOrbitAccent} from './glass/live-accent';
import {readTheme,type LiquidTheme} from './glass/theme';
import {musicAnalysis,musicVisualSource,musicChannelPower,playbackStereo,stereoRouteStatus} from './music-analysis';
import {createMusicVisual,silentMusicSignal} from './music-visuals';
import {readVisualizerOptions,visualizerChangeEvent,isDimensionMode,type VisualMode,type DimensionPalette,type PrismWorld,type PhosphorTrace} from './visualizer-preferences';
import {createXboxMotion,xboxBalancedScale,xboxDelta,xboxHighScale,type XboxFrame} from './xbox-visualizer';
import {VisualizerIdle} from './visualizer-idle';
import {quietReactiveSnapshot} from './reactive-analysis';
import {TerrainHistory,TerrainAutoQuality,playbackTerrainHistory,terrainTiers,createTerrainRenderer,createTerrainCanvas,createNeonRibbonCanvas,type SceneQuality,type TerrainQuality} from './plasma-terrain';
import {requestVisualFrame,cancelVisualFrame} from './visualizer-scheduler';
import {readDisplayedAppearance,appearanceChangeEvent,appearancePreviewEvent} from './appearance';
import {orbitMotionTime} from './orbit-motion';
import {DimensionMotion,playbackDimensionMotion,paletteAccent,dimensionSeed} from './dimension-motion';
import {createDimensionRenderer,drawDimensionCanvas,hasSoftwareDimensionAdapter} from './dimension-renderer';
import {PhosphorTrail,createPhosphorRenderer,drawPhosphorCanvas} from './phosphor';
import './visualizer.css';

export {validVisualMode,visualModes,type VisualMode} from './visualizer-preferences';
type XboxRenderer=((state:XboxFrame,offscreen?:{width:number;height:number})=>WebGLTexture|void)&{dispose?:()=>void};
type XboxWindow=Window&{createXboxScene?:(gl:WebGLRenderingContext)=>XboxRenderer};
type Props={analyser?:AnalyserNode|null;playing?:boolean;mode:VisualMode|'terrain'|'liquid-glass';artist?:string;album?:string;color?:string;
 preview?:boolean;reducedMotion?:boolean;background?:boolean;audioReactive?:boolean;intensity?:number;sensitivity?:number;speed?:number;quality?:SceneQuality;palette?:DimensionPalette;world?:PrismWorld;trace?:PhosphorTrace};
// After playback stops, let the current shape settle, then idle: Canvas styles stop and Xbox keeps its ambient drift at 30 fps.
const idleAmbientMs=1000/30,idlePollMs=125;
let loader:Promise<void>|undefined;

function loadXboxRenderer() {
 if((window as XboxWindow).createXboxScene)return Promise.resolve();
 return loader??=new Promise<void>((resolve,reject)=>{
  const script=document.createElement('script');
  script.src=location.protocol==='file:'?'./visuals/xbox-scene.js':'/visuals/xbox-scene.js';
  script.onload=()=>resolve();
  script.onerror=()=>{loader=undefined;script.remove();reject(new Error('Visualizer could not load'));};
  document.head.appendChild(script);
 });
}

export default function Visualizer(props:Props) {
 return <VisualizerCanvas key={props.mode} {...props}/>;
}

function VisualizerCanvas({analyser,playing,mode,artist='',album='',color,preview=false,reducedMotion=false,background=false,audioReactive=true,intensity,sensitivity,speed:backgroundSpeed,quality,palette,world,trace}:Props) {
 const canvas=useRef<HTMLCanvasElement>(null);
 const live=useRef({analyser,playing,color,reducedMotion,background,audioReactive,intensity,sensitivity,backgroundSpeed,quality,palette,world,trace,seed:dimensionSeed(artist,album)});
 live.current={analyser,playing,color,reducedMotion,background,audioReactive,intensity,sensitivity,backgroundSpeed,quality,palette,world,trace,seed:dimensionSeed(artist,album)};
 const theme=useRef(readTheme());
 const artworkTint=useRef<string|undefined>(undefined);
 const artistRule=useRef(artistVisual(artist));
 const appearance=useRef(readDisplayedAppearance());
 const [artistBackground,setArtistBackground]=useState(()=>artistRule.current?.background||'');
 const [fallback,setFallback]=useState(false);
 const fallbackReason=useRef('');
 const [signalStatus,setSignalStatus]=useState('');
 const status=useRef('');
 const redraw=useRef<()=>void>(()=>{});

 useEffect(()=>{
  const update=()=>{
   const rule=artistVisual(artist);
   artistRule.current=rule;
   setArtistBackground(rule?.background||'');
   redraw.current();
  };
  update();
  window.addEventListener('orbit-artist-theme-change',update);
  return ()=>window.removeEventListener('orbit-artist-theme-change',update);
 },[artist]);
 useEffect(()=>{
  const update=(event:Event)=>{
   theme.current=(event as CustomEvent<LiquidTheme>).detail??readTheme();
   redraw.current();
  };
  const artwork=(event:Event)=>{
   const next=(event as CustomEvent<unknown>).detail;
   artworkTint.current=typeof next==='string'&&/^#[0-9a-f]{6}$/i.test(next)?next:undefined;
   if(theme.current.dynamicVisualizer)redraw.current();
  };
  const accent=()=>redraw.current();
  const effects=()=>{appearance.current=readDisplayedAppearance();redraw.current();};
  window.addEventListener(appearanceChangeEvent,effects);window.addEventListener(appearancePreviewEvent,effects);
  window.addEventListener('orbit-liquid-preview',update);
  window.addEventListener('orbit-artwork-palette',artwork);
  window.addEventListener(accentChangeEvent,accent);
  return ()=>{
   window.removeEventListener(appearanceChangeEvent,effects);window.removeEventListener(appearancePreviewEvent,effects);
   window.removeEventListener('orbit-liquid-preview',update);
   window.removeEventListener('orbit-artwork-palette',artwork);
   window.removeEventListener(accentChangeEvent,accent);
  };
 },[]);
 useEffect(()=>redraw.current(),[color,playing,analyser,reducedMotion,audioReactive,intensity,sensitivity,backgroundSpeed,quality,palette,world,trace,artist,album]);

 useEffect(()=>{
  const node=canvas.current;
  if(!node)return;
  const surface=node;
  const reduced=matchMedia('(prefers-reduced-motion: reduce)');
  const paint=createMusicVisual();
  const terrain=mode==='neon-rift'||mode==='terrain'||mode==='liquid-glass';
  const dimension=mode==='obsidian'||mode==='prism',phosphor=mode==='phosphor';
  const modern=terrain||dimension||phosphor;
  const plasma=mode==='xbox'||mode==='neon-rift'||mode==='liquid-glass';
  const xbox=plasma?createXboxMotion(terrain?orbitMotionTime():0):null;
  const optionsMode=terrain?'neon-rift':mode;
  let options=readVisualizerOptions(optionsMode);
  const drawOptions={...options};
  const localHistory=terrain?new TerrainHistory():undefined;
  const localMotion=dimension?new DimensionMotion(orbitMotionTime()):undefined;
  const trail=phosphor?new PhosphorTrail():undefined;
  const auto=new TerrainAutoQuality();
  const fallbackTerrain=terrain&&mode!=='liquid-glass'?createTerrainCanvas():null;
  const fallbackRibbon=mode==='neon-rift'?createNeonRibbonCanvas():null;
  const gate=new VisualizerIdle();
  let stopped=false,visible=true,frame=0,last=0,idleTimer=0,parked=false;
  let render:XboxRenderer|undefined;
  let renderTerrain:ReturnType<typeof createTerrainRenderer>|undefined;
  let renderDimension:ReturnType<typeof createDimensionRenderer>|undefined;
  let renderPhosphor:ReturnType<typeof createPhosphorRenderer>|undefined;
  let gl:WebGLRenderingContext|null=null,ctx:CanvasRenderingContext2D|null=null;
  let lastQuality='';
  const reactiveSignal={...silentMusicSignal};

  function request(){
   if(!stopped&&visible&&!document.hidden&&!frame&&!idleTimer&&(ctx||render||renderTerrain||renderDimension||renderPhosphor))frame=requestVisualFrame(draw);
  }
  function later(delay:number){idleTimer=window.setTimeout(()=>{idleTimer=0;request();},delay);}
  function poll(){
   idleTimer=0;
   if(stopped||!visible||document.hidden)return;
   const source=live.current.analyser===undefined?musicVisualSource():live.current;
   if(live.current.audioReactive&&source.playing&&source.analyser&&!gate.update(performance.now(),musicChannelPower(source.analyser))){
    invalidate();
   }else if(live.current.analyser===undefined||source.playing)idleTimer=window.setTimeout(poll,idlePollMs);
  }
  /** Any external change wakes the loop. A parked loop restarts its clock so motion resumes without a jump. */
  function invalidate(){
   if(idleTimer){clearTimeout(idleTimer);idleTimer=0;}
   if(parked){parked=false;last=0;auto.reset();}
   request();
  }
  function updatePreferences(){options=readVisualizerOptions(optionsMode);Object.assign(drawOptions,options);auto.reset();invalidate();}
  function draw(now:number){
   frame=0;
   if(stopped||!visible||document.hidden)return;
   const began=performance.now();
   const passed=live.current;
   const animating=(!modern&&!passed.background||appearance.current.effectsEnabled)&&theme.current.motion&&!reduced.matches&&!passed.reducedMotion;
   const cssWidth=surface.clientWidth,cssHeight=surface.clientHeight;
   if(!cssWidth||!cssHeight){last=0;auto.reset();return;}
   const entering=last===0;
   const frameInterval=last?now-last:16.67;
   const dt=animating?xboxDelta(frameInterval/1000):0;
   last=animating?now:0;
   const quality=passed.quality??options.quality;
   const selected:TerrainQuality=quality==='auto'?auto.tier:quality;
   const balancedXbox=mode==='xbox'&&quality!=='high';
   const budget=modern||passed.background?terrainTiers[selected]:undefined;
   const dpr=phosphor&&!passed.background?Math.min((devicePixelRatio||1)*(selected==='low' ? .85 : 1),Math.sqrt(2400000/(cssWidth*cssHeight))):
    budget?Math.min((devicePixelRatio||1)*(mode==='neon-rift'&&selected==='low' ? .67 : budget.scale),Math.sqrt((mode==='neon-rift'&&selected==='low'?1000000:budget.pixels)/(cssWidth*cssHeight))):
    (balancedXbox?xboxBalancedScale:xboxHighScale)(devicePixelRatio||1,cssWidth*cssHeight);
   const width=Math.max(1,Math.round(cssWidth*dpr)),height=Math.max(1,Math.round(cssHeight*dpr));
   if(surface.width!==width||surface.height!==height){surface.width=width;surface.height=height;gl?.viewport(0,0,width,height);}
   if(modern||passed.background){
    const policy=selected+'/'+quality+'/'+(quality==='auto'?auto.reason:'manual');
    if(lastQuality!==policy){surface.dataset.visualizerQuality=selected;surface.dataset.visualizerQualityRequested=quality;
     surface.dataset.visualizerQualityReason=quality==='auto'?auto.reason:'manual';lastQuality=policy;}
   }

   const active=passed.analyser===undefined?musicVisualSource():passed;
   const receiving=animating&&passed.audioReactive&&active.analyser&&active.playing;
   const sample=receiving&&active.analyser?musicAnalysis(active.analyser,now,modern||passed.background):undefined;
   const signal=sample??silentMusicSignal;
   const rms=receiving&&active.analyser&&signal.intensity<.012?musicChannelPower(active.analyser,now):signal.intensity;
   const idle=animating&&gate.update(now,rms);
   const rule=artistRule.current;
   const visualTint=rule?.theme.palette[0]||(theme.current.dynamicVisualizer&&artworkTint.current)
    ||theme.current.colors.visualizer||passed.color||'#92b0ff';
   const themeAccent=liveOrbitAccent(visualTint),paletteChoice=passed.palette??options.palette;
   const accent=isDimensionMode(mode)||mode==='terrain'?paletteAccent(paletteChoice,themeAccent,phosphor):themeAccent;
   const movement=passed.backgroundSpeed??rule?.speed??options.speed;
   const sensitivity=passed.sensitivity??options.sensitivity;
   const brightness=(passed.intensity??1)*options.brightness;
   const history=terrain&&active.analyser&&passed.audioReactive?playbackTerrainHistory(active.analyser):localHistory;
   const features=sample?.reactive??quietReactiveSnapshot;
   if(terrain&&history){
    history.update(features,now,dt,movement,animating);
    if(idle&&rms<=.001)history.clear();
    const bands=features.bands;
    reactiveSignal.wave=signal.wave;reactiveSignal.sampleRate=signal.sampleRate;
    reactiveSignal.bass=Math.min(1,.65*bands[0]+.60*bands[1]);
    reactiveSignal.mids=Math.min(1,.3*bands[2]+.5*bands[3]+.45*bands[4]);
    reactiveSignal.treble=bands[5];reactiveSignal.intensity=features.rms;
    const xboxFrame=xbox?.(reactiveSignal,dt,accent,sensitivity,movement,brightness);
    // The terrain-only program does not consume the plasma state.
    if(renderTerrain)renderTerrain(history,xboxFrame,selected,accent,sensitivity,brightness,paletteChoice);
    else if(ctx){
     ctx.setTransform(width/cssWidth,0,0,height/cssHeight,0,0);
     ctx.fillStyle='#080b11';ctx.fillRect(0,0,cssWidth,cssHeight);
     if(plasma){
      ctx.save();ctx.translate(cssWidth*.14,cssHeight*.02);ctx.beginPath();
      ctx.ellipse(cssWidth*.36,cssHeight*.24,cssWidth*.36,cssHeight*.24,0,0,Math.PI*2);ctx.clip();
      drawOptions.speed=movement;drawOptions.brightness=brightness*(mode==='neon-rift'?1.26:1.08);drawOptions.sensitivity=sensitivity;
      paint(ctx,'xbox',cssWidth*.72,cssHeight*.48,reactiveSignal,dt,accent,drawOptions,idle,!animating);ctx.restore();
     }
     if(xboxFrame)fallbackRibbon?.(ctx,cssWidth,cssHeight,xboxFrame,accent,brightness,paletteChoice,selected);
     fallbackTerrain?.(ctx,cssWidth,cssHeight,history,accent,sensitivity,brightness,paletteChoice,selected);
    }
   }else if(dimension&&localMotion){
    const motion=active.analyser&&!preview?playbackDimensionMotion(active.analyser,mode,orbitMotionTime(),passed.background):localMotion;
    const sceneFrame=motion.update(mode,passed.world??options.world,features,now,animating?Math.min(.5,frameInterval/1000):0,animating,movement,sensitivity,options.brightness,
     'seed' in active?active.seed:passed.seed,paletteChoice,themeAccent,selected==='low'?0:selected==='balanced'?1:2,
     passed.background?Math.min(.38,Math.max(0,(passed.intensity??.65)*.48)):1,entering);
    surface.dataset.dimensionWorld=String(sceneFrame.to);surface.dataset.dimensionBlend=sceneFrame.blend.toFixed(3);
    if(renderDimension){renderDimension(sceneFrame);if(surface.dataset.dimensionProgram!==renderDimension.variant)surface.dataset.dimensionProgram=renderDimension.variant;}
    else if(ctx){ctx.setTransform(width/cssWidth,0,0,height/cssHeight,0,0);drawDimensionCanvas(ctx,cssWidth,cssHeight,sceneFrame);}
   }else if(phosphor&&trail){
    const traceMode=passed.trace??options.trace;
    const pcm=receiving&&active.analyser?playbackStereo(active.analyser,now,traceMode==='xy'):undefined;
    const layout=active.analyser?stereoRouteStatus(active.analyser):'unavailable';
    const unavailable=passed.audioReactive&&active.playing&&(!active.analyser||traceMode==='xy'&&layout!=='paired');
    const message=unavailable?(traceMode==='xy'?(layout==='mono'?'Mono PCM. Choose Waveform for a single-channel source.':'Stereo PCM unavailable. Choose Waveform when player samples are available.'):'Player PCM unavailable.'):'';
    if(message!==status.current){status.current=message;setSignalStatus(message);}
    trail.update(pcm,traceMode,selected,now,sensitivity,animating);
    const second=paletteChoice==='theme'?accent:paletteChoice==='warm'?'#ff9861':'#19dfff';
    if(renderPhosphor)renderPhosphor(trail,now,traceMode,accent,second,brightness,options.glow,options.thickness);
    else if(ctx){ctx.setTransform(width/cssWidth,0,0,height/cssHeight,0,0);drawPhosphorCanvas(ctx,cssWidth,cssHeight,trail,now,traceMode,accent,brightness,options.glow,options.thickness);}
   }else if(render&&xbox)render(xbox(signal,dt,accent,sensitivity,movement,brightness));
   else if(ctx){
    ctx.setTransform(width/cssWidth,0,0,height/cssHeight,0,0);
    drawOptions.speed=movement;drawOptions.brightness=brightness;drawOptions.sensitivity=sensitivity;
    paint(ctx,mode as VisualMode,cssWidth,cssHeight,signal,dt,accent,drawOptions,idle,!animating);
   }
   if(!animating)return;
   if((modern||passed.background)&&quality==='auto'&&!idle)auto.sample(now,frameInterval,performance.now()-began);
   if(!idle)request();
   else if(plasma||dimension)later(idleAmbientMs);
   else{
    parked=true;
    if(passed.analyser===undefined||active.playing)idleTimer=window.setTimeout(poll,idlePollMs);
   }
  }

  const viewport=typeof IntersectionObserver==='function'?new IntersectionObserver(entries=>{
   visible=entries[0]?.isIntersecting??false;
   last=0;auto.reset();
   if(visible)invalidate();
   else{cancelVisualFrame(frame);frame=0;clearTimeout(idleTimer);idleTimer=0;}
  }):undefined;
  const resize=new ResizeObserver(invalidate);
  const visibility=()=>{
   last=0;auto.reset();
   if(document.hidden){cancelVisualFrame(frame);frame=0;clearTimeout(idleTimer);idleTimer=0;}
   else invalidate();
  };
  const contextLost=(event:Event)=>{event.preventDefault();if(!stopped){fallbackReason.current='WebGL context lost';console.info('Orbit visualizer context lost; using the bounded Canvas fallback.');setFallback(true);}};
  redraw.current=invalidate;
  viewport?.observe(surface);
  resize.observe(surface);
  document.addEventListener('visibilitychange',visibility);
  reduced.addEventListener('change',invalidate);
  surface.addEventListener('webglcontextlost',contextLost);
  window.addEventListener(visualizerChangeEvent,updatePreferences);

  async function start(){
   if((plasma||modern)&&!fallback){
    try{
     if(plasma)await loadXboxRenderer();
     if(stopped)return;
     // The modern wire and beam shaders already provide analytic coverage. Keep the legacy Xbox context preference.
     gl=surface.getContext('webgl',{alpha:false,antialias:mode==='xbox',depth:terrain&&mode!=='liquid-glass',powerPreference:'default'});
     const create=(window as XboxWindow).createXboxScene;
     if(!gl||(plasma&&!create))throw Error('WebGL unavailable');
     if(modern&&hasSoftwareDimensionAdapter(gl))throw Error('Software WebGL adapter; using Canvas');
     if(terrain){
      const retained=plasma?create!(gl):null;
      try{renderTerrain=createTerrainRenderer(gl,retained,mode as 'neon-rift'|'terrain'|'liquid-glass');}
      catch(error){retained?.dispose?.();throw error;}
     }else if(dimension){
      renderDimension=createDimensionRenderer(gl,mode as 'obsidian'|'prism');
     }
     else if(phosphor)renderPhosphor=createPhosphorRenderer(gl);
     else render=create!(gl);
     surface.dataset.visualizerEngine='webgl';
    }catch(error){if(!stopped){fallbackReason.current=error instanceof Error?error.message:'WebGL initialization failed';console.info('Orbit visualizer WebGL unavailable; using the bounded Canvas fallback.',fallbackReason.current);setFallback(true);}return;}
   }else{ctx=surface.getContext('2d');surface.dataset.visualizerEngine='canvas';
    if(modern){auto.tier='low';auto.reason='initial software tier';if(fallbackReason.current)surface.dataset.visualizerFallback=fallbackReason.current;}
   }
   invalidate();
  }
  void start();
  return ()=>{
   stopped=true;
   redraw.current=()=>{};
   cancelVisualFrame(frame);
   clearTimeout(idleTimer);
   viewport?.disconnect();
   resize.disconnect();
   document.removeEventListener('visibilitychange',visibility);
   reduced.removeEventListener('change',invalidate);
   surface.removeEventListener('webglcontextlost',contextLost);
   window.removeEventListener(visualizerChangeEvent,updatePreferences);
   renderTerrain?.dispose();renderDimension?.dispose();renderPhosphor?.dispose();
   render?.dispose?.();
   gl?.getExtension('WEBGL_lose_context')?.loseContext();
  };
 },[mode,fallback,preview]);

 return <>
  <canvas key={fallback?'2d':'primary'} ref={canvas} className="orbit-visualizer" aria-hidden="true"
   data-visualizer={mode} data-visualizer-background={background?'true':undefined} data-visualizer-preview={preview?'true':undefined}/>
  {!background&&signalStatus&&<span className="orbit-visualizer-signal-status" role="status">{signalStatus}</span>}
  {!preview&&!isDimensionMode(mode)&&artistBackground&&<div className="artist-visual-background" aria-hidden="true"
   style={{backgroundImage:`url("${artistBackground}")`}}/>}
 </>;
}
