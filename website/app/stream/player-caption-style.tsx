'use client';

import {useId,type CSSProperties} from 'react';
import {ChevronLeft} from 'lucide-react';
import {captionDelayLimit,captionDelayStep,normalizeCaptionDelay} from './player-caption-delay';
import './player-caption-style.css';

export {applyCaptionDelay} from './player-caption-delay';

export type CaptionAppearance = {size:number;color:string;opacity:number;delay:number};

export const captionAppearanceKey = 'orbit-stream-caption-appearance';
export const defaultCaptionAppearance:CaptionAppearance = {size:23,color:'#ffffff',opacity:75,delay:0};
const minimumSize = 16;
const maximumSize = 48;

export function readCaptionAppearance(storage:Storage):CaptionAppearance {
 try {
  const value = JSON.parse(storage.getItem(captionAppearanceKey) ?? 'null') as Partial<CaptionAppearance>|null;
  return {
   size:settingNumber(value?.size,minimumSize,maximumSize,defaultCaptionAppearance.size),
   color:typeof value?.color === 'string' && /^#[0-9a-f]{6}$/i.test(value.color) ? value.color.toLowerCase() : defaultCaptionAppearance.color,
   opacity:settingNumber(value?.opacity,0,100,defaultCaptionAppearance.opacity),
   delay:normalizeCaptionDelay(value?.delay),
  };
 } catch {
  return {...defaultCaptionAppearance};
 }
}

function settingNumber(value:unknown,min:number,max:number,fallback:number) {
 return typeof value === 'number' && Number.isFinite(value) ? Math.min(max,Math.max(min,Math.round(value))) : fallback;
}

export function captionAppearanceStyle(appearance:CaptionAppearance):CSSProperties {
 return {
  '--orbit-caption-size':`${appearance.size}px`,
  '--orbit-caption-color':appearance.color,
  '--orbit-caption-background':`rgba(0, 0, 0, ${appearance.opacity / 100})`,
 } as CSSProperties;
}

export default function PlayerCaptionStyle({appearance,onChange,onSave,onBack,delayAvailable=true}:{
 appearance:CaptionAppearance;
 onChange:(appearance:CaptionAppearance)=>void;
 onSave:()=>void;
 onBack:()=>void;
 delayAvailable?:boolean;
}) {
 const delayLabel = useId();
 const delayValue = appearance.delay < 0 ? `−${-appearance.delay} s` : appearance.delay > 0 ? `+${appearance.delay} s` : '0 s';

 return <div className="orbit-caption-style" style={captionAppearanceStyle(appearance)}>
  <button type="button" className="orbit-caption-back" onClick={onBack}>
   <ChevronLeft size={17} aria-hidden="true"/>Back to tracks
  </button>
  <p className="orbit-caption-preview"><span>Subtitle preview</span></p>
  <label className="orbit-caption-range">
   <span>Font size <output>{appearance.size} px</output></span>
   <input type="range" aria-label="Subtitle font size" min={minimumSize} max={maximumSize} value={appearance.size}
    onChange={event => onChange({...appearance,size:event.currentTarget.valueAsNumber})}/>
  </label>
  <label className="orbit-caption-range">
   <span>Background opacity <output>{appearance.opacity}%</output></span>
   <input type="range" aria-label="Subtitle background opacity" min={0} max={100} value={appearance.opacity}
    onChange={event => onChange({...appearance,opacity:event.currentTarget.valueAsNumber})}/>
  </label>
  <label className="orbit-caption-color">
   <span>Text color</span>
   <input type="color" aria-label="Subtitle text color" value={appearance.color}
    onChange={event => onChange({...appearance,color:event.currentTarget.value})}/>
   <span aria-hidden="true">{appearance.color.toUpperCase()}</span>
  </label>
  {delayAvailable && <div className="orbit-caption-delay" role="group" aria-labelledby={delayLabel}>
   <span id={delayLabel}>Subtitle delay</span>
   <div className="orbit-caption-delay-controls">
    <button type="button" aria-label="Show subtitles 0.5 seconds earlier" disabled={appearance.delay <= -captionDelayLimit}
     onClick={() => onChange({...appearance,delay:normalizeCaptionDelay(appearance.delay - captionDelayStep)})}>−0.5 s</button>
    <output aria-live="polite">{delayValue}</output>
    <button type="button" aria-label="Show subtitles 0.5 seconds later" disabled={appearance.delay >= captionDelayLimit}
     onClick={() => onChange({...appearance,delay:normalizeCaptionDelay(appearance.delay + captionDelayStep)})}>+0.5 s</button>
   </div>
  </div>}
  <div className="orbit-caption-actions">
   <button type="button" onClick={() => onChange({...defaultCaptionAppearance})}>Reset</button>
   <button type="button" className="orbit-caption-save" onClick={onSave}>Save to device</button>
  </div>
 </div>;
}
