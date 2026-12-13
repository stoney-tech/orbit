export const backgrounds=['orbit','snow','waves','stars','aurora','grid','hexagons','ribbons','nebula','prism'] as const;
export type Appearance={background:typeof backgrounds[number];color:string;glow:number;motion:boolean};
export const appearanceKey='orbit-appearance-v1';
export const defaultAppearance:Appearance={background:'orbit',color:'#92b0ff',glow:65,motion:true};
export function validateAppearance(input:unknown):Appearance{
 const value=(input&&typeof input==='object'?input:{}) as Partial<Appearance>;
 return {background:backgrounds.includes(value.background as Appearance['background'])?value.background!:defaultAppearance.background,color:typeof value.color==='string'&&/^#[a-f0-9]{6}$/i.test(value.color)?value.color:defaultAppearance.color,glow:typeof value.glow==='number'&&Number.isFinite(value.glow)?Math.max(0,Math.min(100,value.glow)):defaultAppearance.glow,motion:typeof value.motion==='boolean'?value.motion:defaultAppearance.motion};
}
export function rgb(hex:string){return [1,3,5].map(index=>parseInt(hex.slice(index,index+2),16)).join(',');}
