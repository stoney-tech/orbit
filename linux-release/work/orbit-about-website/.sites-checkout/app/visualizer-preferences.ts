import {fallingDefaultSpeed,fallingDefaultSmoothing,fallingDefaultGlow,fallingDefaultThickness} from './falling-lines-core';

export const visualModeKey='orbit-visualizer';
export const visualizerChangeEvent='orbit-visualizer-change';
export const lineSpeedKey='orbit-visualizer-line-speed';
export const defaultLineSpeed=fallingDefaultSpeed;
const settingsKey='orbit-visualizer-options-v1';

export const visualModes=['xbox','oscilloscope','lines','neon-rift','obsidian','prism','phosphor'] as const;
export type VisualMode=typeof visualModes[number];
export const visualModeLabels:Record<VisualMode,string>={xbox:'Xbox',oscilloscope:'Oscilloscope',lines:'Falling Lines','neon-rift':'Neon Rift',obsidian:'Obsidian',prism:'Prism',phosphor:'Phosphor'};
export const scopeStyles=['classic','strands'] as const;
export type ScopeStyle=typeof scopeStyles[number];
export const scopeStyleLabels:Record<ScopeStyle,string>={classic:'Classic',strands:'Strands'};
export const dimensionPalettes=['default','theme','spectrum','warm'] as const;
export type DimensionPalette=typeof dimensionPalettes[number];
export const paletteLabels:Record<DimensionPalette,string>={default:'Family colors',theme:'Theme accent',spectrum:'Cyan and violet',warm:'Warm iridescence'};
export const prismWorlds=['tunnel','cathedral','mandala','portals','liquid','journey'] as const;
export type PrismWorld=typeof prismWorlds[number];
export const prismWorldLabels:Record<PrismWorld,string>={tunnel:'Infinite Tunnel',cathedral:'Crystal Cathedral',mandala:'Mandala Vortex',portals:'Endless Portals',liquid:'Liquid Infinity',journey:'Continuous Journey'};
export const phosphorTraces=['xy','waveform','derived'] as const;
export type PhosphorTrace=typeof phosphorTraces[number];
export const phosphorTraceLabels:Record<PhosphorTrace,string>={xy:'Stereo X–Y',waveform:'Waveform (left/mono)',derived:'Phase delay (derived)'};
export function isDimensionMode(mode:string){return mode==='neon-rift'||mode==='obsidian'||mode==='prism'||mode==='phosphor';}
export const validPalette=(value:unknown):DimensionPalette=>dimensionPalettes.includes(value as DimensionPalette)?value as DimensionPalette:'default';
export const validPrismWorld=(value:unknown):PrismWorld=>prismWorlds.includes(value as PrismWorld)?value as PrismWorld:'journey';
export const validPhosphorTrace=(value:unknown):PhosphorTrace=>phosphorTraces.includes(value as PhosphorTrace)?value as PhosphorTrace:'xy';
export type VisualizerOptions={
 speed:number;sensitivity:number;smoothing:number;thickness:number;brightness:number;glow:number;quality:'auto'|'low'|'balanced'|'high';scopeStyle:ScopeStyle;palette:DimensionPalette;world:PrismWorld;trace:PhosphorTrace;
};
type StorageReader=Pick<Storage,'getItem'>;
type StorageWriter=Pick<Storage,'getItem'|'setItem'>;
const commonDefaults={sensitivity:1,smoothing:.46,thickness:1.4,brightness:1,glow:.5,quality:'balanced',scopeStyle:'classic',palette:'default',world:'journey',trace:'xy'} as const;
export const visualizerDefaults:Record<VisualMode,VisualizerOptions>={
 xbox:{...commonDefaults,speed:1},
 'neon-rift':{...commonDefaults,speed:1,quality:'auto'},
 obsidian:{...commonDefaults,speed:1,quality:'auto'},
 prism:{...commonDefaults,speed:1,quality:'auto'},
 phosphor:{...commonDefaults,speed:1,quality:'auto',glow:.42,thickness:1.2},
 oscilloscope:{...commonDefaults,speed:1,thickness:1.6},
 lines:{...commonDefaults,speed:defaultLineSpeed,smoothing:fallingDefaultSmoothing,glow:fallingDefaultGlow,thickness:fallingDefaultThickness},
};
export const visualizerRanges={
 speed:[.25,2,.05],sensitivity:[.2,3,.05],smoothing:[0,1,.05],
 thickness:[.75,3,.05],brightness:[.35,1.4,.05],glow:[0,1,.05],
} as const;
type NumericSetting=keyof typeof visualizerRanges;

export function validVisualMode(value:unknown):VisualMode {
 if(typeof value!=='string')return 'xbox';
 switch(value.trim().toLowerCase()){
  case 'plasma-terrain':case 'plasma terrain':case 'neon-rift':case 'neon rift':return 'neon-rift';
  case 'obsidian':return 'obsidian';
  case 'prism':return 'prism';
  case 'phosphor':return 'phosphor';
  case 'nebula':case 'scope':case 'oscilloscope':return 'oscilloscope';
  case 'lines':case 'falling lines':case 'flowing lines':return 'lines';
  default:return 'xbox';
 }
}

export function readVisualMode(storage?:StorageWriter):VisualMode {
 try{
  const store=storage??localStorage;
  const saved=store.getItem(visualModeKey);
  const mode=validVisualMode(saved);
  if(saved!==null&&saved!==mode){
   try{store.setItem(visualModeKey,mode);}catch{ /* The normalized choice still works without writable storage. */ }
  }
  return mode;
 }catch{return 'xbox';}
}

function validNumber(value:unknown,key:NumericSetting,fallback:number){
 const [minimum,maximum]=visualizerRanges[key];
 return typeof value==='number'&&Number.isFinite(value)&&value>=minimum&&value<=maximum?value:fallback;
}

function storedNumber(value:string|null,key:NumericSetting,fallback:number){
 return value?.trim()?validNumber(Number(value),key,fallback):fallback;
}

function storedOptions(storage:StorageReader):Partial<Record<VisualMode|'plasma-terrain',Partial<VisualizerOptions>>> {
 try{
  const value:unknown=JSON.parse(storage.getItem(settingsKey)??'null');
  return value&&typeof value==='object'&&!Array.isArray(value)?value:{};
 }catch{return {};}
}

export function readVisualizerOptions(mode:VisualMode,storage?:StorageReader):VisualizerOptions {
 const defaults=visualizerDefaults[mode];
 try{
  const store=storage??localStorage;
  const records=storedOptions(store);
  const saved=mode==='neon-rift'?records[mode]??records['plasma-terrain']:records[mode];
  const legacySpeed=mode==='lines'?storedNumber(store.getItem(lineSpeedKey),'speed',defaults.speed):defaults.speed;
  const legacySensitivity=storedNumber(store.getItem('orbit-visualizer-sensitivity')??store.getItem('orbit-sensitivity'),'sensitivity',defaults.sensitivity);
  return {
   speed:validNumber(saved?.speed,'speed',legacySpeed),
   sensitivity:validNumber(saved?.sensitivity,'sensitivity',legacySensitivity),
   smoothing:validNumber(saved?.smoothing,'smoothing',defaults.smoothing),
   thickness:validNumber(saved?.thickness,'thickness',defaults.thickness),
   brightness:validNumber(saved?.brightness,'brightness',defaults.brightness),
   glow:validNumber(saved?.glow,'glow',defaults.glow),
   scopeStyle:mode==='oscilloscope'&&saved?.scopeStyle==='strands'?'strands':'classic',
   quality:saved?.quality==='high'||saved?.quality==='balanced'||(isDimensionMode(mode)&&(saved?.quality==='low'||saved?.quality==='auto'))?saved.quality:defaults.quality,
   palette:validPalette(saved?.palette),world:validPrismWorld(saved?.world),trace:validPhosphorTrace(saved?.trace),
  };
 }catch{return {...defaults};}
}

export function writeVisualMode(mode:VisualMode,storage:StorageWriter=localStorage) {
 storage.setItem(visualModeKey,mode);
}

export function writeVisualizerOptions(mode:VisualMode,options:VisualizerOptions,storage:StorageWriter=localStorage) {
 storage.setItem(settingsKey,JSON.stringify({...storedOptions(storage),[mode]:options}));
}
