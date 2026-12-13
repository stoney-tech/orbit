'use client';

import {useEffect,useRef,useState} from 'react';

import {renderOrbitOrb} from './orbit-orb-scene';
import {orbitMotionTime} from './orbit-motion';
import {accentChangeEvent,liveOrbitAccent} from './glass/live-accent';

export function OrbitMark({compact=true}:{compact?:boolean}) {
 const directory=typeof location!=='undefined'&&location.protocol==='file:'?'./':'/';
 return <img className={compact?'desktop-orb-logo compact':'desktop-orb-logo'}
  src={directory+(compact?'orbit-brand-96.png':'orbit-brand-512.png')} width={compact?96:512} height={compact?96:512}
  alt="" aria-hidden="true" decoding="async" data-orbit-logo/>;
}

export default function OrbitLogo({color,motion=true,compact=false}:{color?:string;motion?:boolean;compact?:boolean}) {
 return compact?<OrbitMark/>:<AnimatedOrbit color={color} motion={motion}/>;
}

function AnimatedOrbit({color,motion}:{color?:string;motion:boolean}) {
 const ref = useRef<HTMLCanvasElement>(null);
 const live = useRef({color,motion});
 const redraw = useRef<()=>void>(()=>{});
 const [fallback,setFallback] = useState(false);
 live.current = {color,motion};
 useEffect(() => {
  const canvas = ref.current;
  const ctx = canvas?.getContext('2d');
  if (!canvas || !ctx) {setFallback(true);return;}
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let frame = 0;
  let visible = true;
  let elapsed: number | undefined;
  let contextLost = false;
  let size = canvas.getBoundingClientRect();
  let themeTint = '#92b0ff';
  const request = () => {
   if (!frame && !document.hidden && visible && !contextLost) frame = requestAnimationFrame(draw);
  };
  const invalidate = request;
  function draw() {
   frame = 0;
   if (document.hidden || !visible || contextLost) return;
   const {color,motion} = live.current;
   const moving=motion && !reduced.matches && document.documentElement.dataset.motion!=='false';
   const {width,height} = size;
   if (!width || !height) return;
   if (moving || elapsed === undefined) elapsed = orbitMotionTime();
   const ratio = Math.min(devicePixelRatio||1,2);
   const pixelWidth = Math.max(1,Math.round(width*ratio)), pixelHeight = Math.max(1,Math.round(height*ratio));
   if (canvas!.width !== pixelWidth || canvas!.height !== pixelHeight) {
    canvas!.width = pixelWidth;canvas!.height = pixelHeight;
   }
   ctx!.setTransform(pixelWidth/width,0,0,pixelHeight/height,0,0);
   renderOrbitOrb(ctx!,width,height,liveOrbitAccent(color??themeTint),elapsed);
   if (!canvas!.dataset.orbPainted) canvas!.dataset.orbPainted = 'true';
   if (moving) request();
  }
  const viewport = new IntersectionObserver(entries => {
   visible = entries[0]?.isIntersecting ?? false;
   if (visible) invalidate();
   else {cancelAnimationFrame(frame);frame = 0;}
  });
  const measure = () => {size = canvas.getBoundingClientRect();invalidate();};
  const resize = new ResizeObserver(measure);
  const visibility = () => {
   if (document.hidden) {cancelAnimationFrame(frame);frame = 0;}
   else invalidate();
  };
  const lost = (event:Event) => {event.preventDefault();contextLost = true;setFallback(true);};
  const restored = () => {contextLost = false;setFallback(false);invalidate();};
  const themeChanged = () => {
   const primary=document.documentElement.style.getPropertyValue('--liquid-primary').trim();
   themeTint=/^#[0-9a-f]{6}$/i.test(primary)?primary:'#92b0ff';
   invalidate();
  };
  redraw.current = invalidate;
  viewport.observe(canvas);
  resize.observe(canvas);
  document.addEventListener('visibilitychange',visibility);
  window.addEventListener('resize',measure);
  window.addEventListener(accentChangeEvent,invalidate);
  window.addEventListener('orbit-liquid-preview',themeChanged);
  reduced.addEventListener('change',invalidate);
  canvas.addEventListener('contextlost',lost);
  canvas.addEventListener('contextrestored',restored);
  themeChanged();
  return () => {
   redraw.current = ()=>{};
   cancelAnimationFrame(frame);
   viewport.disconnect();
   resize.disconnect();
   document.removeEventListener('visibilitychange',visibility);
   window.removeEventListener('resize',measure);
   window.removeEventListener(accentChangeEvent,invalidate);
   window.removeEventListener('orbit-liquid-preview',themeChanged);
   reduced.removeEventListener('change',invalidate);
   canvas.removeEventListener('contextlost',lost);
   canvas.removeEventListener('contextrestored',restored);
  };
 },[]);
 useEffect(() => redraw.current(),[color,motion]);
 return <canvas ref={ref} className="desktop-orb-logo" aria-hidden="true"
  data-shape="icosahedron" data-orb-fallback={fallback || undefined}/>;
}
