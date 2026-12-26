'use client';

import {useEffect,useState} from 'react';
import {appearanceChangeEvent,appearanceKey,backgrounds,defaultAppearance,maximumBackgroundSpeed,
 minimumBackgroundSpeed,readAppearance,validateAppearance,previewAppearance,type Appearance} from './appearance';
import {GlassDropdown,GlassInput} from './glass/components';
import './background-settings.css';
import {dimensionPalettes,paletteLabels,prismWorlds,prismWorldLabels,phosphorTraces,phosphorTraceLabels,validPalette,validPrismWorld,validPhosphorTrace} from './visualizer-preferences';

type BackgroundOptions=Pick<Appearance,'background'|'glow'|'audioReactive'|'backgroundSpeed'|'backgroundQuality'|'audioSensitivity'|'glassStrength'|'jellyAmount'|'effectsEnabled'|'backgroundPalette'|'backgroundWorld'|'backgroundTrace'>;

export default function BackgroundAnimationSettings({audioReactivity=false}:{audioReactivity?:boolean}) {
 const [value,setValue] = useState(defaultAppearance);
 const [status,setStatus] = useState('');
 const [changed,setChanged]=useState(false);
 useEffect(() => {
  const sync = () => {setValue(readAppearance());setChanged(false);};
  const storage = ({key}:StorageEvent) => {if (key === null || key === appearanceKey) sync();};
  window.addEventListener(appearanceChangeEvent,sync);
  window.addEventListener('storage',storage);
  sync();
  return () => {
   window.removeEventListener(appearanceChangeEvent,sync);
   window.removeEventListener('storage',storage);
   previewAppearance();
  };
 },[]);
 function update(patch:Partial<BackgroundOptions>) {
  const next=validateAppearance({...value,...patch});setValue(next);setChanged(true);previewAppearance(next);setStatus('Previewing changes.');
 }
 function apply(){
  try{localStorage.setItem(appearanceKey,JSON.stringify(value));previewAppearance();
   window.dispatchEvent(new Event(appearanceChangeEvent));setChanged(false);setStatus('Saved on this device.');
  }catch{setStatus('This browser could not save the background.');}
 }
 function cancel(){setValue(readAppearance());previewAppearance();setChanged(false);setStatus('Changes discarded.');}
 function reset(){
  const {background,glow,audioReactive,backgroundSpeed,backgroundQuality,audioSensitivity,glassStrength,jellyAmount,effectsEnabled,backgroundPalette,backgroundWorld,backgroundTrace}=defaultAppearance;
  update({background,glow,audioReactive,backgroundSpeed,backgroundQuality,audioSensitivity,glassStrength,jellyAmount,effectsEnabled,backgroundPalette,backgroundWorld,backgroundTrace});
 }
 const off=value.background==='none'||!value.effectsEnabled;
 const labels:Partial<Record<Appearance['background'],string>>={none:'Off','falling-lines':'Falling Lines','liquid-glass':'Liquid Glass','neon-rift':'Neon Rift',terrain:'Neon Rift terrain',prism:'Prism rays (legacy)','dimension-prism':'Prism',obsidian:'Obsidian',phosphor:'Phosphor'};
 return <fieldset className="orbit-background-settings">
  <legend>Background</legend>
  <label>Background animation
   <GlassDropdown aria-label="Background animation" value={value.background}
    onChange={event=>update({background:event.target.value as Appearance['background']})}>
    {backgrounds.map(style=><option key={style} value={style}>{labels[style]??(style.charAt(0).toUpperCase()+style.slice(1))}</option>)}
   </GlassDropdown>
  </label>
  {['neon-rift','terrain','obsidian','dimension-prism','phosphor'].includes(value.background)&&<label>Background palette
   <GlassDropdown aria-label="Background palette" disabled={off} value={value.backgroundPalette} onChange={event=>update({backgroundPalette:validPalette(event.target.value)})}>
    {dimensionPalettes.map(preset=><option value={preset} key={preset}>{paletteLabels[preset]}</option>)}
   </GlassDropdown>
  </label>}
  {value.background==='dimension-prism'&&<label>Prism environment
   <GlassDropdown aria-label="Background Prism environment" disabled={off} value={value.backgroundWorld} onChange={event=>update({backgroundWorld:validPrismWorld(event.target.value)})}>
    {prismWorlds.map(world=><option value={world} key={world}>{prismWorldLabels[world]}</option>)}
   </GlassDropdown>
  </label>}
  {value.background==='phosphor'&&<label>Phosphor trace
   <GlassDropdown aria-label="Background Phosphor trace" disabled={off} value={value.backgroundTrace} onChange={event=>update({backgroundTrace:validPhosphorTrace(event.target.value)})}>
    {phosphorTraces.map(trace=><option value={trace} key={trace}>{phosphorTraceLabels[trace]}</option>)}
   </GlassDropdown>
  </label>}
  <label>Background intensity <output>{value.glow}%</output>
   <GlassInput type="range" aria-label="Background intensity" min="0" max="100" value={value.glow}
    disabled={off} onChange={event=>update({glow:Number(event.target.value)})}/>
  </label>
  <label>Background movement speed <output>{Math.round(value.backgroundSpeed*100)}%</output>
   <GlassInput type="range" aria-label="Background movement speed" min={minimumBackgroundSpeed} max={maximumBackgroundSpeed}
    step=".05" value={value.backgroundSpeed} disabled={off} onChange={event=>update({backgroundSpeed:Number(event.target.value)})}/>
  </label>
  <label>Background rendering quality
   <GlassDropdown aria-label="Background rendering quality" value={value.backgroundQuality==='efficient'?'low':value.backgroundQuality==='enhanced'?'high':value.backgroundQuality} disabled={off}
    onChange={event=>update({backgroundQuality:event.target.value as Appearance['backgroundQuality']})}>
    <option value="auto">Auto</option><option value="low">Low</option><option value="balanced">Balanced</option><option value="high">High</option>
   </GlassDropdown>
  </label>
  {audioReactivity && <label className="theme-toggle"><input type="checkbox" checked={value.audioReactive}
   disabled={off} onChange={event=>update({audioReactive:event.target.checked})}/>Background reacts to music</label>}
  {audioReactivity&&<label>Audio sensitivity <output>{value.audioSensitivity.toFixed(2)}×</output>
   <GlassInput type="range" aria-label="Background audio sensitivity" min=".2" max="3" step=".05" value={value.audioSensitivity}
    disabled={off||!value.audioReactive} onChange={event=>update({audioSensitivity:Number(event.target.value)})}/>
  </label>}
  <label>Glass strength <output>{value.glassStrength}%</output>
   <GlassInput type="range" aria-label="Glass strength" min="0" max="100" value={value.glassStrength}
    onChange={event=>update({glassStrength:Number(event.target.value)})}/>
  </label>
  <label>Glass elasticity <output>{value.jellyAmount}%</output>
   <GlassInput type="range" aria-label="Glass elasticity" min="0" max="100" value={value.jellyAmount}
    disabled={!value.effectsEnabled} onChange={event=>update({jellyAmount:Number(event.target.value)})}/>
  </label>
  <label className="theme-toggle"><input type="checkbox" checked={value.effectsEnabled}
   onChange={event=>update({effectsEnabled:event.target.checked})}/>Reactive effects enabled</label>
  <div className="orbit-background-actions">
   <button type="button" className="button primary" disabled={!changed} onClick={apply}>Apply</button>
   <button type="button" className="button secondary" disabled={!changed} onClick={cancel}>Cancel</button>
   <button type="button" className="button secondary" onClick={reset}>Reset</button>
  </div>
  {status && <p role="status">{status}</p>}
 </fieldset>;
}
