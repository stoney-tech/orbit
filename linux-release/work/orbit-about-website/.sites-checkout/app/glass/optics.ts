import {readTheme, validateTheme, type LiquidTheme} from './theme';
import './optical-material.css';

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

export function mountGlassOptics() {
 const root = document.documentElement;
 if (!document.querySelector('.orbit-theme')) return () => {};
 const reduce = matchMedia('(prefers-reduced-transparency: reduce)');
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
  return [{shape,bend,diffusion}];
 }) : [];
 if (lenses.length) document.body.insertBefore(definitions,document.body.firstChild);

 const update = (theme:LiquidTheme) => {
  root.dataset.orbitGlass = reduce.matches || theme.reducedTransparency ? 'solid' :
   lenses.length === shapes.length ? 'optical' : hasBackdrop ? 'frosted' : 'solid';
  for (const {shape,bend,diffusion} of lenses) {
   bend.setAttribute('scale', String(shape.strength * theme.refraction / 50));
   const blur = theme.blur / 30;
   diffusion.setAttribute('stdDeviation', `${.007 * blur} ${.017 * blur}`);
  }
 };
 let theme = readTheme();
 const onTheme = (event:Event) => {
  theme = validateTheme((event as CustomEvent<LiquidTheme>).detail);
  update(theme);
 };
 const onPreference = () => update(theme);
 onPreference();
 window.addEventListener('orbit-liquid-preview',onTheme);
 reduce.addEventListener('change',onPreference);
 return () => {
  window.removeEventListener('orbit-liquid-preview',onTheme);
  reduce.removeEventListener('change',onPreference);
  definitions.remove();
  delete root.dataset.orbitGlass;
 };
}
