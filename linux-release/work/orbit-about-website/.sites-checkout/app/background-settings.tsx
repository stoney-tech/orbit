'use client';

import {useEffect,useState} from 'react';
import {appearanceChangeEvent,appearanceKey,backgrounds,defaultAppearance,maximumBackgroundSpeed,
 minimumBackgroundSpeed,readAppearance,validateAppearance,type Appearance} from './appearance';
import {GlassDropdown,GlassInput} from './glass/components';
import './background-settings.css';

type BackgroundOptions=Pick<Appearance,'background'|'glow'|'audioReactive'|'backgroundSpeed'|'backgroundQuality'>;

export default function BackgroundAnimationSettings({audioReactivity=false}:{audioReactivity?:boolean}) {
 const [value,setValue] = useState(defaultAppearance);
 const [status,setStatus] = useState('');
 useEffect(() => {
  const sync = () => setValue(readAppearance());
  const storage = ({key}:StorageEvent) => {if (key === null || key === appearanceKey) sync();};
  window.addEventListener(appearanceChangeEvent,sync);
  window.addEventListener('storage',storage);
  sync();
  return () => {
   window.removeEventListener(appearanceChangeEvent,sync);
   window.removeEventListener('storage',storage);
  };
 },[]);
 function update(patch:Partial<BackgroundOptions>) {
  const next = validateAppearance({...readAppearance(),...patch});
  try {
   localStorage.setItem(appearanceKey,JSON.stringify(next));
   setValue(next);
   window.dispatchEvent(new Event(appearanceChangeEvent));
   setStatus('Saved on this device.');
  } catch {setStatus('This browser could not save the background.');}
 }
 const off = value.background==='none';
 return <fieldset className="orbit-background-settings">
  <legend>Background</legend>
  <label>Background animation
   <GlassDropdown aria-label="Background animation" value={value.background}
    onChange={event=>update({background:event.target.value as Appearance['background']})}>
    {backgrounds.map(style=><option key={style} value={style}>{style==='none' ? 'Off' : style.charAt(0).toUpperCase()+style.slice(1)}</option>)}
   </GlassDropdown>
  </label>
  <label>Background intensity <output>{value.glow}%</output>
   <GlassInput type="range" aria-label="Background intensity" min="0" max="100" value={value.glow}
    disabled={off} onChange={event=>update({glow:Number(event.target.value)})}/>
  </label>
  <label>Background movement speed <output>{Math.round(value.backgroundSpeed*100)}%</output>
   <GlassInput type="range" aria-label="Background movement speed" min={minimumBackgroundSpeed} max={maximumBackgroundSpeed}
    step=".05" value={value.backgroundSpeed} disabled={off} onChange={event=>update({backgroundSpeed:Number(event.target.value)})}/>
  </label>
  <label>Background rendering quality
   <GlassDropdown aria-label="Background rendering quality" value={value.backgroundQuality} disabled={off}
    onChange={event=>update({backgroundQuality:event.target.value as Appearance['backgroundQuality']})}>
    <option value="efficient">Efficient</option><option value="enhanced">Enhanced</option>
   </GlassDropdown>
  </label>
  {audioReactivity && <label className="theme-toggle"><input type="checkbox" checked={value.audioReactive}
   disabled={off} onChange={event=>update({audioReactive:event.target.checked})}/>Background reacts to music</label>}
  {status && <p role="status">{status}</p>}
 </fieldset>;
}
