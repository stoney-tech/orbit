export const backgrounds=['orbit','snow','waves','stars','aurora','grid','hexagons','ribbons','nebula','prism','none'] as const;
export const minimumBackgroundSpeed=.25;
export const maximumBackgroundSpeed=2;
export type BackgroundQuality='efficient'|'enhanced';
export type Appearance={background:typeof backgrounds[number];color:string;glow:number;motion:boolean;audioReactive:boolean;
 backgroundSpeed:number;backgroundQuality:BackgroundQuality};
export const appearanceKey='orbit-appearance-v1';
export const appearanceChangeEvent='orbit-appearance-change';
export const defaultAppearance:Appearance={background:'orbit',color:'#65e7c5',glow:65,motion:true,audioReactive:false,
 backgroundSpeed:1,backgroundQuality:'enhanced'};
export function validateAppearance(input:unknown):Appearance{
 const value=(input&&typeof input==='object'?input:{}) as Partial<Appearance>;
 return {
  background:backgrounds.includes(value.background as Appearance['background']) ? value.background! : defaultAppearance.background,
  color:typeof value.color==='string'&&/^#[a-f0-9]{6}$/i.test(value.color) ? value.color : defaultAppearance.color,
  glow:typeof value.glow==='number'&&Number.isFinite(value.glow) ? Math.max(0,Math.min(100,value.glow)) : defaultAppearance.glow,
  motion:typeof value.motion==='boolean' ? value.motion : defaultAppearance.motion,
  audioReactive:value.audioReactive===true,
  backgroundSpeed:typeof value.backgroundSpeed==='number' && Number.isFinite(value.backgroundSpeed)
   ? Math.max(minimumBackgroundSpeed,Math.min(maximumBackgroundSpeed,value.backgroundSpeed)) : defaultAppearance.backgroundSpeed,
  backgroundQuality:value.backgroundQuality==='efficient' ? 'efficient' : defaultAppearance.backgroundQuality,
 };
}
export function readAppearance():Appearance {
 try {return validateAppearance(JSON.parse(localStorage.getItem(appearanceKey) || 'null'));}
 catch {return defaultAppearance;}
}
export function rgb(hex:string){return [1,3,5].map(index=>parseInt(hex.slice(index,index+2),16)).join(',');}
