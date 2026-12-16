'use client';

import {useEffect,useRef,useState} from 'react';
import {readRGB,rgbChangeEvent,rgbDefaults,saveRGB,type RGBSettings} from './live-accent';

export default function GlobalRGBSettings() {
 const [value,setValue]=useState(rgbDefaults);
 const [saveError,setSaveError]=useState(false);
 const lastOn=useRef<Exclude<RGBSettings['mode'],'off'>>('cycle');
 useEffect(()=>{
  const sync=()=>{
   const next=readRGB();
   if(next.mode!=='off') lastOn.current=next.mode;
   setValue(next);
  };
  sync();
  window.addEventListener(rgbChangeEvent,sync);
  window.addEventListener('storage',sync);
  return ()=>{
   window.removeEventListener(rgbChangeEvent,sync);
   window.removeEventListener('storage',sync);
  };
 },[]);
 function change(patch:Partial<RGBSettings>) {
  try{saveRGB({...value,...patch});setSaveError(false);}
  catch{setSaveError(true);}
 }
 const lighting=value.mode!=='off';
 return <fieldset className="orbit-rgb-settings">
  <legend>RGB</legend>
  <label className="orbit-rgb-row theme-toggle">RGB lighting
   <input type="checkbox" checked={lighting} onChange={event=>change({mode:event.target.checked?lastOn.current:'off'})}/>
  </label>
  <label className="orbit-rgb-row orbit-rgb-mode">Mode
   <select aria-label="RGB mode" value={value.mode} onChange={event=>change({mode:event.target.value as RGBSettings['mode']})}>
    <option value="off">Follow theme</option><option value="static">Static</option><option value="cycle">Cycle</option>
   </select>
  </label>
  {value.mode==='cycle'&&<label className="orbit-rgb-speed">
   <span>Color speed</span>
   <span>Slow</span>
   <input type="range" min=".25" max="2" step=".05" value={value.speed} aria-label="Color speed" onChange={event=>change({speed:Number(event.target.value)})}/>
   <span>Fast</span>
  </label>}
  {lighting&&<>
   <label className="orbit-rgb-row">RGB color <input type="color" value={value.color} onChange={event=>change({color:event.target.value})}/></label>
   <label className="orbit-rgb-speed">
    <span>RGB brightness <output>{value.brightness}%</output></span>
    <input type="range" min="0" max="100" step="1" value={value.brightness} onChange={event=>change({brightness:Number(event.target.value)})}/>
   </label>
  </>}
  {saveError&&<p role="status">Could not save the RGB settings on this device.</p>}
 </fieldset>;
}
