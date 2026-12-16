'use client';

import {useEffect,useState} from 'react';
import Visualizer from './visualizer';
import {
 readVisualMode,readVisualizerOptions,scopeStyleLabels,scopeStyles,validVisualMode,visualizerChangeEvent,visualizerDefaults,visualizerRanges,
 visualModes,visualModeLabels,writeVisualMode,writeVisualizerOptions,type VisualMode,type VisualizerOptions,
} from './visualizer-preferences';

type Dial=keyof typeof visualizerRanges;
const names:Record<Dial,string>={
 speed:'Movement speed',sensitivity:'Sensitivity',smoothing:'Smoothing',thickness:'Line thickness',brightness:'Brightness',glow:'Glow',
};
const controls:Record<VisualMode,readonly Dial[]>={
 xbox:['speed','sensitivity','brightness'],
 oscilloscope:['sensitivity','smoothing','thickness','brightness','glow'],
 lines:['speed','sensitivity','smoothing','thickness','brightness','glow'],
};
function showValue(key:Dial,value:number) {
 if(key==='speed'||key==='sensitivity')return value.toFixed(2)+'×';
 if(key==='thickness')return value.toFixed(2)+' px';
 return Math.round(value*100)+'%';
}

export default function VisualizerSettings({analyser,playing,color,reducedMotion}:{analyser?:AnalyserNode|null;playing?:boolean;color?:string;reducedMotion?:boolean}={}) {
 const [mode,setMode]=useState<VisualMode>('xbox');
 const [options,setOptions]=useState(visualizerDefaults.xbox);
 const [status,setStatus]=useState('');
 useEffect(()=>{
  const refresh=()=>{
   const next=readVisualMode();
   setMode(next);
   setOptions(readVisualizerOptions(next));
  };
  refresh();
  window.addEventListener(visualizerChangeEvent,refresh);
  return ()=>window.removeEventListener(visualizerChangeEvent,refresh);
 },[]);

 function select(value:VisualMode){
  try{
   writeVisualMode(value);
   setStatus('');
   window.dispatchEvent(new Event(visualizerChangeEvent));
  }catch{setStatus('Orbit could not save this visualizer on your device.');}
 }

 function update(next:VisualizerOptions,restored=false){
  try{
   writeVisualizerOptions(mode,next);
   setStatus(restored?visualModeLabels[mode]+' defaults restored.':'');
   window.dispatchEvent(new Event(visualizerChangeEvent));
  }catch{setStatus('Orbit could not save these settings on your device.');}
 }

 return <section className="launch-setting orbit-visualizer-settings">
  <h2>Visualizer</h2>
  <div className="orbit-visualizer-settings-grid">
   <div className="orbit-visualizer-controls">
    <label>Style
     <select aria-label="Visualizer style" value={mode} onChange={event=>select(validVisualMode(event.target.value))}>
      {visualModes.map(value=><option key={value} value={value}>{visualModeLabels[value]}</option>)}
     </select>
    </label>
    {mode==='oscilloscope'&&<label>Oscilloscope style
     <select aria-label="Oscilloscope style" value={options.scopeStyle}
      onChange={event=>update({...options,scopeStyle:event.target.value==='strands'?'strands':'classic'})}>
      {scopeStyles.map(value=><option key={value} value={value}>{scopeStyleLabels[value]}{value==='strands'?' (preview)':''}</option>)}
     </select>
    </label>}
    {controls[mode].map(key=>{
     const [min,max,step]=visualizerRanges[key];
     return <label className="orbit-visualizer-dial" key={key}>
      <span>{names[key]} <output>{showValue(key,options[key])}</output></span>
      <input type="range" aria-label={names[key]} min={min} max={max} step={step} value={options[key]}
       onChange={event=>update({...options,[key]:Number(event.target.value)})}/>
     </label>;
    })}
    {mode==='xbox'&&<label>Render quality
     <select aria-label="Visualizer render quality" value={options.quality}
      onChange={event=>update({...options,quality:event.target.value==='high'?'high':'balanced'})}>
      <option value="balanced">Balanced</option><option value="high">High</option>
     </select>
    </label>}
    <button type="button" className="button secondary" onClick={()=>update(visualizerDefaults[mode],true)}>Restore Defaults</button>
    {status&&<p role="status">{status}</p>}
   </div>
   <figure className="orbit-visualizer-preview" aria-label="Live visualizer preview">
    <Visualizer mode={mode} analyser={analyser} playing={playing} color={color} reducedMotion={reducedMotion} preview/>
    <figcaption>{visualModeLabels[mode]}{mode==='oscilloscope'&&options.scopeStyle==='strands'?' · '+scopeStyleLabels.strands:''}</figcaption>
   </figure>
  </div>
 </section>;
}
