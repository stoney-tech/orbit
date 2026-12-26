import {readTheme, validateTheme, type LiquidTheme} from './theme';
import './optical-material.css';
import {readDisplayedAppearance,appearanceChangeEvent,appearancePreviewEvent} from '../appearance';
import {requestVisualFrame,cancelVisualFrame} from '../visualizer-scheduler';

const ns = 'http://www.w3.org/2000/svg';
const shapes = [
 {id:'bar', width:240, height:56, radius:24, bevel:17, horizontal:.36, strength:.070},
 {id:'panel', width:180, height:150, radius:25, bevel:19, horizontal:.82, strength:.080},
 {id:'sidebar', width:78, height:204, radius:20, bevel:14, horizontal:1, strength:.055},
] as const;

type Shape = typeof shapes[number];

function element(name:string, attributes:Record<string,string> = {}) {
 const node = document.createElementNS(ns, name);
 for (const [key,value] of Object.entries(attributes)) node.setAttribute(key, value);
 return node;
}

// Encodes the inward displacement of a curved rim in red and green. The map
// contains shape data only. The browser supplies the composited backdrop.
function displacementMap({width,height,radius,bevel,horizontal}:Shape) {
 const canvas = document.createElement('canvas');
 canvas.width = width;
 canvas.height = height;
 const ctx = canvas.getContext('2d');
 if (!ctx) return null;
 const map = ctx.createImageData(width, height);
 for (let j=0; j<height; j++) for (let i=0; i<width; i++) {
  const x = i + .5 - width / 2;
  const y = j + .5 - height / 2;
  const qx = Math.abs(x) - width / 2 + radius;
  const qy = Math.abs(y) - height / 2 + radius;
  const dx = Math.max(qx,0), dy = Math.max(qy,0);
  const length = Math.hypot(dx,dy);
  const distance = length + Math.min(Math.max(qx,qy),0) - radius;
  const depth = Math.min(1, Math.max(0, -distance / bevel));
  const rim = (1 - depth * depth * (3 - 2 * depth)) ** 2;
  const nx = Math.sign(x) * (length > 0 ? dx / length : Number(qx > qy));
  const ny = Math.sign(y) * (length > 0 ? dy / length : Number(qy >= qx));
  const index = (j * width + i) * 4;
  map.data[index] = 128 - nx * rim * horizontal * 124;
  map.data[index+1] = 128 - ny * rim * 124;
  map.data[index+3] = 255;
 }
 ctx.putImageData(map,0,0);
 return canvas.toDataURL('image/png');
}

export function glassElasticOffset(seconds:number,peak:number){
 return seconds>=.30||seconds<0?0:Math.max(0,Math.min(3,peak))*Math.exp(-seconds*15)*Math.cos(seconds*20);
}

export function mountGlassOptics() {
 const root = document.documentElement;
 if (!document.querySelector('.orbit-theme')) return () => {};
 const reduce = matchMedia('(prefers-reduced-transparency: reduce)');
 const reduceMotion=matchMedia('(prefers-reduced-motion: reduce)');
 const hasBackdrop = CSS.supports('backdrop-filter', 'blur(2px)') || CSS.supports('-webkit-backdrop-filter', 'blur(2px)');
 // Use URL displacement only on the Chromium compositor path covered by pixel tests.
 const memory = (navigator as Navigator & {deviceMemory?:number}).deviceMemory;
 const hasDisplacement = /\b(?:Chrome|Chromium|HeadlessChrome)\//.test(navigator.userAgent) &&
  CSS.supports('backdrop-filter','url(#orbit-lens-bar)') && (memory === undefined || memory >= 2);
 const definitions = element('svg',{width:'0',height:'0','aria-hidden':'true'});
 definitions.style.position = 'absolute';
 const defs = element('defs');
 definitions.appendChild(defs);
 const lenses = hasDisplacement ? shapes.flatMap(shape => {
  const href = displacementMap(shape);
  if (!href) return [];
  const filter = element('filter',{id:'orbit-lens-'+shape.id,'color-interpolation-filters':'sRGB',
    filterUnits:'objectBoundingBox', primitiveUnits:'objectBoundingBox',x:'-.18',y:'-.24',width:'1.36',height:'1.48'});
  const image = element('feImage',{href,x:'0',y:'0',width:'1',height:'1',preserveAspectRatio:'none',result:'normals'});
  const bend = element('feDisplacementMap',{in:'SourceGraphic',in2:'normals',
    xChannelSelector:'R',yChannelSelector:'G',result:'refracted',scale:String(shape.strength)});
  const diffusion = element('feGaussianBlur',{in:'refracted',stdDeviation:'.007 .019',edgeMode:'duplicate'});
  for (const stage of [image,bend,diffusion]) filter.appendChild(stage);
  defs.appendChild(filter);
  const elastic=filter.cloneNode(true) as SVGFilterElement;
  elastic.id='orbit-lens-'+shape.id+'-elastic';defs.appendChild(elastic);
  const elasticBend=elastic.querySelector('feDisplacementMap')!;
  const elasticDiffusion=elastic.querySelector('feGaussianBlur')!;
  return [{shape,bend,diffusion,elasticBend,elasticDiffusion}];
 }) : [];
 if (lenses.length) document.body.insertBefore(definitions,document.body.firstChild);

 const chrome='.player-bar,.music-mobile-nav,.native-navigation,.music-topbar,.catalog-header,.settings-tabs,.music-sidebar,.stream-sidebar,.orbit-music-sidebar,.orbit-settings-sidebar,.music-global-search,.music-library-search,.orbit-library-search,.orbit-blueprint-search > button,.catalog-search-entry,.action-menu,.orbit-popover-panel,.dialog,.glass-optics-preview,.orbit-viz-transport';
 let springFrame=0,active:HTMLElement|null=null,start=0,peak=0,activeWidth=1;
 let activeLens:typeof lenses[number]|undefined;
 let appearance=readDisplayedAppearance();
 function clearSpring(){
  cancelVisualFrame(springFrame);springFrame=0;
  if(active){active.style.removeProperty('--optic-filter');active.style.removeProperty('--orbit-jelly-rim');active.style.removeProperty('--orbit-jelly-light');}
  active=null;activeLens=undefined;
 }
 const usable=()=>appearance.effectsEnabled&&appearance.jellyAmount>0&&theme.motion&&!reduceMotion.matches&&!reduce.matches&&!theme.reducedTransparency&&!document.hidden;
 const scaleFor=(shape:Shape)=>shape.strength*theme.refraction/50*appearance.glassStrength/50;
 function tick(now:number){
  springFrame=0;
  if(!active?.isConnected||!usable()){clearSpring();return;}
  const elapsed=(now-start)/1000;
  if(elapsed>=.30){clearSpring();return;}
  // A short underdamped response with a restrained rebound. Only the optical rim
  // and its displacement field change; the text and hit target never transform.
  const value=glassElasticOffset(elapsed,peak);
  active.style.setProperty('--orbit-jelly-rim',`${value.toFixed(2)}px`);
  active.style.setProperty('--orbit-jelly-light',String(Math.min(1,Math.abs(value)/3)));
  if(activeLens)activeLens.elasticBend.setAttribute('scale',String(Math.max(0,scaleFor(activeLens.shape)+value*2/activeWidth)));
  springFrame=requestVisualFrame(tick);
 }
 function interact(event:Event){
  if(!usable()||!(event.target instanceof Element))return;
  const panel=event.target.closest<HTMLElement>(chrome);
  if(!panel||panel.closest('[inert]'))return;
  clearSpring();active=panel;activeWidth=Math.max(1,panel.getBoundingClientRect().width);
  peak=3*appearance.jellyAmount/100;start=performance.now();
  const id=panel.matches('.music-sidebar,.stream-sidebar,.orbit-music-sidebar,.orbit-settings-sidebar')?'sidebar':
   panel.matches('.action-menu,.orbit-popover-panel,.dialog,.glass-optics-preview')?'panel':'bar';
  activeLens=lenses.find(item=>item.shape.id===id);
  if(activeLens&&root.dataset.orbitGlass==='optical')panel.style.setProperty('--optic-filter',`url(#orbit-lens-${id}-elastic)`);
  springFrame=requestVisualFrame(tick);
 }
 const update = (theme:LiquidTheme) => {
  appearance=readDisplayedAppearance();
  root.dataset.orbitGlass = reduce.matches || theme.reducedTransparency ? 'solid' :
   lenses.length === shapes.length&&appearance.effectsEnabled ? 'optical' : hasBackdrop ? 'frosted' : 'solid';
  root.style.setProperty('--orbit-glass-strength',String(appearance.glassStrength/100));
  for (const {shape,bend,diffusion,elasticBend,elasticDiffusion} of lenses) {
   const scale=String(scaleFor(shape));bend.setAttribute('scale',scale);elasticBend.setAttribute('scale',scale);
   const blur=theme.blur / 30;
   const amount=`${.007*blur} ${.017*blur}`;
   diffusion.setAttribute('stdDeviation',amount);elasticDiffusion.setAttribute('stdDeviation',amount);
  }
  if(!usable())clearSpring();
 };
 let theme = readTheme();
 const onTheme = (event:Event) => {
  theme = validateTheme((event as CustomEvent<LiquidTheme>).detail);
  update(theme);
 };
 const onPreference = () => update(theme);
 onPreference();
 window.addEventListener('orbit-liquid-preview',onTheme);
 window.addEventListener(appearanceChangeEvent,onPreference);window.addEventListener(appearancePreviewEvent,onPreference);
 document.addEventListener('focusin',interact);document.addEventListener('pointerdown',interact,{passive:true});
 document.addEventListener('visibilitychange',onPreference);reduce.addEventListener('change',onPreference);reduceMotion.addEventListener('change',onPreference);
 return () => {
  window.removeEventListener('orbit-liquid-preview',onTheme);window.removeEventListener(appearanceChangeEvent,onPreference);
  window.removeEventListener(appearancePreviewEvent,onPreference);document.removeEventListener('focusin',interact);
  document.removeEventListener('pointerdown',interact);document.removeEventListener('visibilitychange',onPreference);
  reduce.removeEventListener('change',onPreference);reduceMotion.removeEventListener('change',onPreference);clearSpring();
  root.style.removeProperty('--orbit-glass-strength');
  definitions.remove();
  delete root.dataset.orbitGlass;
 };
}
