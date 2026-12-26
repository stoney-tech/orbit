'use client';

import {useEffect,useState} from 'react';
import Visualizer from './visualizer';
import {
 readVisualMode,readVisualizerOptions,scopeStyleLabels,scopeStyles,validVisualMode,dimensionPalettes,paletteLabels,prismWorlds,prismWorldLabels,phosphorTraces,phosphorTraceLabels,validPalette,validPrismWorld,validPhosphorTrace,isDimensionMode,visualizerChangeEvent,visualizerDefaults,visualizerRanges,
 visualModes,visualModeLabels,writeVisualMode,writeVisualizerOptions,type VisualMode,type VisualizerOptions,
} from './visualizer-preferences';

type Dial=keyof typeof visualizerRanges;
const names:Record<Dial,string>={
 speed:'Movement speed',sensitivity:'Sensitivity',smoothing:'Smoothing',thickness:'Line thickness',brightness:'Brightness',glow:'Glow',
};
const controls:Record<VisualMode,readonly Dial[]>={
 xbox:['speed','sensitivity','brightness'],
 'neon-rift':['speed','sensitivity','brightness'],
 obsidian:['speed','sensitivity','brightness'],
 prism:['speed','sensitivity','brightness'],
 phosphor:['sensitivity','brightness','glow','thickness'],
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
    {isDimensionMode(mode)&&<label>Palette
     <select aria-label="Visualizer palette" value={options.palette} onChange={event=>update({...options,palette:validPalette(event.target.value)})}>
      {dimensionPalettes.map(palette=><option value={palette} key={palette}>{paletteLabels[palette]}</option>)}
     </select>
    </label>}
    {mode==='prism'&&<label>Prism environment
     <select aria-label="Prism environment" value={options.world} onChange={event=>update({...options,world:validPrismWorld(event.target.value)})}>
      {prismWorlds.map(world=><option value={world} key={world}>{prismWorldLabels[world]}</option>)}
     </select>
    </label>}
    {mode==='phosphor'&&<label>Trace
     <select aria-label="Phosphor trace" value={options.trace} onChange={event=>update({...options,trace:validPhosphorTrace(event.target.value)})}>
      {phosphorTraces.map(trace=><option value={trace} key={trace}>{phosphorTraceLabels[trace]}</option>)}
     </select>
     <small>Uses the player's actual samples. A mono or silent channel remains a line; the phase-delay view is derived.</small>
    </label>}
    {controls[mode].map(key=>{
     const [min,max,step]=visualizerRanges[key];const label=key==='speed'&&mode==='prism'?'Travel speed':names[key];
     return <label className="orbit-visualizer-dial" key={key}>
      <span>{label} <output>{showValue(key,options[key])}</output></span>
      <input type="range" aria-label={label} min={min} max={max} step={step} value={options[key]}
       onChange={event=>update({...options,[key]:Number(event.target.value)})}/>
     </label>;
    })}
    {(mode==='xbox'||isDimensionMode(mode))&&<label>Render quality
     <select aria-label="Visualizer render quality" value={options.quality}
      onChange={event=>update({...options,quality:event.target.value as VisualizerOptions['quality']})}>
      {isDimensionMode(mode)&&<><option value="auto">Auto</option><option value="low">Low</option></>}
      <option value="balanced">Balanced</option><option value="high">High</option>
     </select>
    </label>}
    <button type="button" className="button secondary" onClick={()=>update(visualizerDefaults[mode],true)}>Restore Defaults</button>
    {status&&<p role="status">{status}</p>}
   </div>
   <figure className="orbit-visualizer-preview" aria-label="Live visualizer preview">
    <Visualizer mode={mode} analyser={analyser} playing={playing} color={color} reducedMotion={reducedMotion} preview/>
    <figcaption>{visualModeLabels[mode]}{mode==='prism'?' · '+prismWorldLabels[options.world]:''}{mode==='phosphor'?' · '+phosphorTraceLabels[options.trace]:''}{mode==='oscilloscope'&&options.scopeStyle==='strands'?' · '+scopeStyleLabels.strands:''}</figcaption>
   </figure>
  </div>
 </section>;
}
