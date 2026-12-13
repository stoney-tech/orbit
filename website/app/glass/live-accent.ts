import {fromHsl,toHsl} from './theme';

export const rgbChangeEvent='orbit-rgb-change';
export const accentChangeEvent='orbit-accent-change';
const preferenceKey='orbit-global-rgb-v1';
type RGBMode='off'|'static'|'cycle';
export type RGBSettings = {mode:RGBMode;color:string;brightness:number;speed:number};
export const rgbDefaults:RGBSettings={mode:'off',color:'#65e7c5',brightness:65,speed:1};
let active:string|undefined;
let stopClock:(()=>void)|undefined;

export function liveOrbitAccent(fallback:string) {return active ?? fallback;}

export function readRGB():RGBSettings {
 try {
  const value=JSON.parse(localStorage.getItem(preferenceKey)??'null') as Partial<RGBSettings>|null;
  if(!value) return {...rgbDefaults};
  const bounded=(n:unknown,min:number,max:number,fallback:number)=>typeof n==='number'&&Number.isFinite(n)?Math.min(max,Math.max(min,n)):fallback;
  return {
   mode:value.mode==='static'||value.mode==='cycle'?value.mode:'off',
   color:typeof value.color==='string'&&/^#[a-f\d]{6}$/i.test(value.color)?value.color:rgbDefaults.color,
   brightness:bounded(value.brightness,0,100,rgbDefaults.brightness),
   speed:bounded(value.speed,.25,2,rgbDefaults.speed),
  };
 }catch{return {...rgbDefaults};}
}

export function saveRGB(settings:RGBSettings) {
 localStorage.setItem(preferenceKey,JSON.stringify(settings));
 window.dispatchEvent(new Event(rgbChangeEvent));
}

/** Only the theme runtime owns the clock. Effects read the same resolved accent. */
export function mountOrbitRGB() {
 if(stopClock) return stopClock;
 const root=document.documentElement;
 const reduced=matchMedia('(prefers-reduced-motion: reduce)');
 let settings=readRGB(),frame=0,last=0,elapsed=0,lastPaint=0;
 let [baseHue,saturation,lightness]=toHsl(settings.color);
 function publish() {
  const next=settings.mode==='off'||settings.brightness===0?undefined:fromHsl([
   (baseHue+(settings.mode==='cycle'?elapsed:0))%360,saturation,
   lightness*(.42+.58*settings.brightness/100),
  ]);
  if(next===active) return;
  active=next;
  if(next){
   root.style.setProperty('--orbit-live-accent',next);
   root.dataset.orbitRgb='active';
  }else{
   root.style.removeProperty('--orbit-live-accent');
   delete root.dataset.orbitRgb;
  }
 }
 function canMove() {
  return settings.mode==='cycle' && settings.brightness>0 && !document.hidden &&
   !reduced.matches && root.dataset.motion!=='false';
 }
 function tick(now:number) {
  frame=0;
  if(!canMove()){last=0;return;}
  if(last) elapsed=(elapsed+Math.min(.08,(now-last)/1000)*15*settings.speed)%360;
  last=now;
  if(now-lastPaint>=32){lastPaint=now;publish();}
  frame=requestAnimationFrame(tick);
 }
 function sync() {
  cancelAnimationFrame(frame);
  frame=0;last=0;
  publish();
  window.dispatchEvent(new Event(accentChangeEvent));
  if(canMove()){
   root.dataset.orbitRgbMoving='true';
   frame=requestAnimationFrame(tick);
  }else{
   delete root.dataset.orbitRgbMoving;
  }
 }
 function preferences() {
  const updated=readRGB();
  if(updated.color!==settings.color||settings.mode==='off'||updated.mode==='static') elapsed=0;
  settings=updated;
  [baseHue,saturation,lightness]=toHsl(settings.color);
  sync();
 }
 window.addEventListener(rgbChangeEvent,preferences);
 window.addEventListener('storage',preferences);
 window.addEventListener('orbit-liquid-preview',sync);
 document.addEventListener('visibilitychange',sync);
 reduced.addEventListener('change',sync);
 sync();
 stopClock=()=>{
  cancelAnimationFrame(frame);
  window.removeEventListener(rgbChangeEvent,preferences);
  window.removeEventListener('storage',preferences);
  window.removeEventListener('orbit-liquid-preview',sync);
  document.removeEventListener('visibilitychange',sync);
  reduced.removeEventListener('change',sync);
  root.style.removeProperty('--orbit-live-accent');
  delete root.dataset.orbitRgb;
  delete root.dataset.orbitRgbMoving;
  active=undefined;
  stopClock=undefined;
 };
 return stopClock;
}
