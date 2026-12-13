'use client';

import {useEffect,useState} from 'react';
import {readRGB,rgbChangeEvent,rgbDefaults,saveRGB,type RGBSettings} from './live-accent';

export default function GlobalRGBSettings() {
 const [value,setValue]=useState(rgbDefaults);
 const [saveError,setSaveError]=useState(false);
 useEffect(()=>{
  const sync=()=>setValue(readRGB());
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
 return <fieldset className="orbit-rgb-settings">
  <legend>Global RGB</legend>
  <label>RGB mode
   <select value={value.mode} onChange={event=>change({mode:event.target.value as RGBSettings['mode']})}>
    <option value="off">Follow theme</option><option value="static">Static</option><option value="cycle">Cycle</option>
   </select>
  </label>
  {value.mode!=='off'&&<>
   <label>RGB color <input type="color" value={value.color} onChange={event=>change({color:event.target.value})}/></label>
   <label>RGB brightness <output>{value.brightness}%</output>
    <input type="range" min="0" max="100" step="1" value={value.brightness} onChange={event=>change({brightness:Number(event.target.value)})}/>
   </label>
  </>}
  {value.mode==='cycle'&&<label>RGB cycling speed <output>{Math.round(value.speed*100)}%</output>
   <input type="range" min=".25" max="2" step=".05" value={value.speed} onChange={event=>change({speed:Number(event.target.value)})}/>
  </label>}
  {saveError&&<p role="status">Could not save the RGB settings on this device.</p>}
 </fieldset>;
}
