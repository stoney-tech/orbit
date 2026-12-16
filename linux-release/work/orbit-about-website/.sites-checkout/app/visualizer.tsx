'use client';

import {useEffect,useRef,useState} from 'react';
import {artistVisual} from './glass/artist-themes';
import {accentChangeEvent,liveOrbitAccent} from './glass/live-accent';
import {readTheme,type LiquidTheme} from './glass/theme';
import {musicAnalysis,musicVisualSource} from './music-analysis';
import {createMusicVisual,silentMusicSignal} from './music-visuals';
import {readVisualizerOptions,visualizerChangeEvent,type VisualMode} from './visualizer-preferences';
import {createXboxMotion,xboxBalancedScale,xboxDelta,xboxHighScale,type XboxFrame} from './xbox-visualizer';
import {idleFor,VisualizerIdle} from './visualizer-idle';
import './visualizer.css';

export {validVisualMode,visualModes,type VisualMode} from './visualizer-preferences';
type XboxRenderer=((state:XboxFrame)=>void)&{dispose?:()=>void};
type XboxWindow=Window&{createXboxScene?:(gl:WebGLRenderingContext)=>XboxRenderer};
type Props={analyser?:AnalyserNode|null;playing?:boolean;mode:VisualMode;artist?:string;color?:string;preview?:boolean;reducedMotion?:boolean};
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

function VisualizerCanvas({analyser,playing,mode,artist='',color,preview=false,reducedMotion=false}:Props) {
 const canvas=useRef<HTMLCanvasElement>(null);
 const live=useRef({analyser,playing,color,reducedMotion});
 live.current={analyser,playing,color,reducedMotion};
 const theme=useRef(readTheme());
 const artworkTint=useRef<string|undefined>(undefined);
 const artistRule=useRef(artistVisual(artist));
 const [artistBackground,setArtistBackground]=useState(()=>artistRule.current?.background||'');
 const [fallback,setFallback]=useState(false);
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
  window.addEventListener('orbit-liquid-preview',update);
  window.addEventListener('orbit-artwork-palette',artwork);
  window.addEventListener(accentChangeEvent,accent);
  return ()=>{
   window.removeEventListener('orbit-liquid-preview',update);
   window.removeEventListener('orbit-artwork-palette',artwork);
   window.removeEventListener(accentChangeEvent,accent);
  };
 },[]);
 useEffect(()=>redraw.current(),[color,playing,analyser,reducedMotion]);

 useEffect(()=>{
  const node=canvas.current;
  if(!node)return;
  const surface=node;
  const reduced=matchMedia('(prefers-reduced-motion: reduce)');
  const paint=createMusicVisual();
  const xbox=mode==='xbox'?createXboxMotion():null;
  let options=readVisualizerOptions(mode);
  const drawOptions={...options};
  const noSourceGate=new VisualizerIdle();
  let stopped=false,visible=true,frame=0,last=0,idleTimer=0,parked=false;
  let render:XboxRenderer|undefined;
  let gl:WebGLRenderingContext|null=null,ctx:CanvasRenderingContext2D|null=null;

  function request(){
   if(!stopped&&visible&&!document.hidden&&!frame&&!idleTimer&&(ctx||render))frame=requestAnimationFrame(draw);
  }
  function later(delay:number){
   idleTimer=window.setTimeout(()=>{idleTimer=0;request();},delay);
  }
  function poll(){
   idleTimer=0;
   if(stopped||!visible||document.hidden)return;
   const source=live.current.analyser===undefined?musicVisualSource():live.current;
   const gate=source.analyser?idleFor(source.analyser):noSourceGate;
   if(source.playing&&source.analyser&&!gate.update(performance.now(),gate.energy(source.analyser))){
    invalidate();
   }else if(live.current.analyser===undefined||source.playing){
    idleTimer=window.setTimeout(poll,idlePollMs);
   }
  }
  /** Any external change wakes the loop. A parked loop restarts its clock so motion resumes without a jump. */
  function invalidate(){
   if(idleTimer){clearTimeout(idleTimer);idleTimer=0;}
   if(parked){parked=false;last=0;}
   request();
  }
  function updatePreferences(){options=readVisualizerOptions(mode);Object.assign(drawOptions,options);invalidate();}
  function draw(now:number){
   frame=0;
   if(stopped||!visible||document.hidden)return;
   const animating=theme.current.motion&&!reduced.matches&&!live.current.reducedMotion;
   const cssWidth=surface.clientWidth,cssHeight=surface.clientHeight;
   if(!cssWidth||!cssHeight){last=0;return;}

   const dt=animating?xboxDelta((now-(last||now-16))/1000):0;
   last=animating?now:0;
   const balancedXbox=mode==='xbox'&&options.quality==='balanced';
   const dpr=(balancedXbox?xboxBalancedScale:xboxHighScale)(devicePixelRatio||1,cssWidth*cssHeight);
   const width=Math.max(1,Math.round(cssWidth*dpr)),height=Math.max(1,Math.round(cssHeight*dpr));
   if(surface.width!==width||surface.height!==height){
    surface.width=width;
    surface.height=height;
    gl?.viewport(0,0,width,height);
   }

   const passed=live.current;
   const active=passed.analyser===undefined?musicVisualSource():passed;
   const signal=animating&&active.analyser&&active.playing?musicAnalysis(active.analyser,now):silentMusicSignal;
   const gate=active.analyser?idleFor(active.analyser):noSourceGate;
   const rms=animating&&active.playing&&active.analyser&&signal.intensity<.012
    ?gate.energy(active.analyser):signal.intensity;
   const idle=animating&&gate.update(now,rms);
   const rule=artistRule.current;
   const visualTint=rule?.theme.palette[0]||(theme.current.dynamicVisualizer&&artworkTint.current)
    ||theme.current.colors.visualizer||passed.color||'#92b0ff';
   const accent=liveOrbitAccent(visualTint);
   const speed=rule?.speed??options.speed;

   if(render&&xbox){
    render(xbox(signal,dt,accent,options.sensitivity,speed,options.brightness));
   }else if(ctx){
    ctx.setTransform(width/cssWidth,0,0,height/cssHeight,0,0);
    drawOptions.speed=speed;
    paint(ctx,mode,cssWidth,cssHeight,signal,dt,accent,drawOptions,idle,!animating);
   }
   if(!animating)return;
   if(!idle)request();
   else if(mode==='xbox')later(idleAmbientMs);
   else{
    parked=true;
    if(passed.analyser===undefined||active.playing)idleTimer=window.setTimeout(poll,idlePollMs);
   }
  }

  const viewport=typeof IntersectionObserver==='function'?new IntersectionObserver(entries=>{
   visible=entries[0]?.isIntersecting??false;
   last=0;
   if(visible)invalidate();
   else{cancelAnimationFrame(frame);frame=0;clearTimeout(idleTimer);idleTimer=0;}
  }):undefined;
  const resize=new ResizeObserver(invalidate);
  const visibility=()=>{
   last=0;
   if(document.hidden){cancelAnimationFrame(frame);frame=0;clearTimeout(idleTimer);idleTimer=0;}
   else invalidate();
  };
  const contextLost=(event:Event)=>{event.preventDefault();if(!stopped)setFallback(true);};
  redraw.current=invalidate;
  viewport?.observe(surface);
  resize.observe(surface);
  document.addEventListener('visibilitychange',visibility);
  reduced.addEventListener('change',invalidate);
  surface.addEventListener('webglcontextlost',contextLost);
  window.addEventListener(visualizerChangeEvent,updatePreferences);

  async function start(){
   if(mode==='xbox'&&!fallback){
    try{
     await loadXboxRenderer();
     if(stopped)return;
     gl=surface.getContext('webgl',{alpha:false,antialias:true,depth:false,powerPreference:'default'});
     const create=(window as XboxWindow).createXboxScene;
     if(!gl||!create)throw Error('WebGL unavailable');
     render=create(gl);
    }catch{if(!stopped)setFallback(true);return;}
   }else ctx=surface.getContext('2d');
   invalidate();
  }
  void start();
  return ()=>{
   stopped=true;
   redraw.current=()=>{};
   cancelAnimationFrame(frame);
   clearTimeout(idleTimer);
   viewport?.disconnect();
   resize.disconnect();
   document.removeEventListener('visibilitychange',visibility);
   reduced.removeEventListener('change',invalidate);
   surface.removeEventListener('webglcontextlost',contextLost);
   window.removeEventListener(visualizerChangeEvent,updatePreferences);
   render?.dispose?.();
   gl?.getExtension('WEBGL_lose_context')?.loseContext();
  };
 },[mode,fallback]);

 return <>
  <canvas key={fallback?'2d':'primary'} ref={canvas} className="orbit-visualizer" aria-hidden="true"
   data-visualizer={mode} data-visualizer-preview={preview?'true':undefined}/>
  {!preview&&artistBackground&&<div className="artist-visual-background" aria-hidden="true"
   style={{backgroundImage:`url("${artistBackground}")`}}/>}
 </>;
}
