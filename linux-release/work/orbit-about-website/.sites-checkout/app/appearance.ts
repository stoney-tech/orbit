import {validPalette,validPrismWorld,validPhosphorTrace,type DimensionPalette,type PrismWorld,type PhosphorTrace} from './visualizer-preferences';
export const backgrounds=['orbit','snow','waves','stars','aurora','grid','hexagons','ribbons','nebula','prism','none','plasma','terrain','falling-lines','liquid-glass','neon-rift','obsidian','dimension-prism','phosphor'] as const;
export const minimumBackgroundSpeed=.25;
export const maximumBackgroundSpeed=2;
export type BackgroundQuality='efficient'|'enhanced'|'auto'|'low'|'balanced'|'high';
export type Appearance={background:typeof backgrounds[number];color:string;glow:number;motion:boolean;audioReactive:boolean;
 backgroundSpeed:number;backgroundQuality:BackgroundQuality;audioSensitivity:number;glassStrength:number;jellyAmount:number;effectsEnabled:boolean;backgroundPalette:DimensionPalette;backgroundWorld:PrismWorld;backgroundTrace:PhosphorTrace};
export const appearanceKey='orbit-appearance-v1';
export const appearanceChangeEvent='orbit-appearance-change';
export const appearancePreviewEvent='orbit-appearance-preview';
let draft:Appearance|undefined;
export const defaultAppearance:Appearance={background:'orbit',color:'#92b0ff',glow:65,motion:true,audioReactive:false,
 backgroundSpeed:1,backgroundQuality:'enhanced',audioSensitivity:1,glassStrength:50,jellyAmount:35,effectsEnabled:true,backgroundPalette:'default',backgroundWorld:'journey',backgroundTrace:'xy'};
const qualities:BackgroundQuality[]=['efficient','enhanced','auto','low','balanced','high'];
const bounded=(value:unknown,minimum:number,maximum:number,fallback:number)=>typeof value==='number'&&Number.isFinite(value)?Math.max(minimum,Math.min(maximum,value)):fallback;
export function validateAppearance(input:unknown):Appearance{
 const value=(input&&typeof input==='object'?input:{}) as Partial<Appearance>&{background?:string};
 const background=(input as {background?:unknown}|null)?.background==='plasma-terrain'?'neon-rift':value.background;
 return {
  background:backgrounds.includes(background as Appearance['background']) ? background! : defaultAppearance.background,
  color:typeof value.color==='string'&&/^#[a-f0-9]{6}$/i.test(value.color) ? value.color : defaultAppearance.color,
  glow:typeof value.glow==='number'&&Number.isFinite(value.glow) ? Math.max(0,Math.min(100,value.glow)) : defaultAppearance.glow,
  motion:typeof value.motion==='boolean' ? value.motion : defaultAppearance.motion,
  audioReactive:value.audioReactive===true,
  backgroundSpeed:typeof value.backgroundSpeed==='number' && Number.isFinite(value.backgroundSpeed)
   ? Math.max(minimumBackgroundSpeed,Math.min(maximumBackgroundSpeed,value.backgroundSpeed)) : defaultAppearance.backgroundSpeed,
  backgroundQuality:qualities.includes(value.backgroundQuality as BackgroundQuality)?value.backgroundQuality!:defaultAppearance.backgroundQuality,
  audioSensitivity:bounded(value.audioSensitivity,.2,3,defaultAppearance.audioSensitivity),
  glassStrength:bounded(value.glassStrength,0,100,defaultAppearance.glassStrength),
  jellyAmount:bounded(value.jellyAmount,0,100,defaultAppearance.jellyAmount),
  effectsEnabled:value.effectsEnabled!==false,
  backgroundPalette:validPalette(value.backgroundPalette),backgroundWorld:validPrismWorld(value.backgroundWorld),backgroundTrace:validPhosphorTrace(value.backgroundTrace),
 };
}
export function readAppearance():Appearance {
 try {return validateAppearance(JSON.parse(localStorage.getItem(appearanceKey) || 'null'));}
 catch {return defaultAppearance;}
}
export function readDisplayedAppearance(){return draft??readAppearance();}
export function previewAppearance(next?:Appearance){draft=next;window.dispatchEvent(new Event(appearancePreviewEvent));}
export function rgb(hex:string){return [1,3,5].map(index=>parseInt(hex.slice(index,index+2),16)).join(',');}
