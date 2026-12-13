import {useEffect,useState} from 'react';
import {controllerDefaults,controllerMapKey,readControllerMap,type ControllerAction} from './controller-map';

const names:Record<ControllerAction,string>={
 select:'Select',back:'Back',visualizer:'Play / pause video or change visualizer',previous:'Previous section or seek back',
 next:'Next section or seek forward',menu:'Main menu',home:'Home',search:'Search keyboard'
};
const buttons:Record<number,string>={
 0:'Cross / A',1:'Circle / B',2:'Square / X',3:'Triangle / Y',4:'L1 / LB',5:'R1 / RB',6:'L2 / LT',7:'R2 / RT',
 8:'Share / View',9:'Options / Menu',10:'L3 / Left stick',11:'R3 / Right stick',16:'PS / Xbox'
};

export default function ControllerSettings(){
 const [mapping,setMapping]=useState(readControllerMap);
 const [status,setStatus]=useState('');
 const [devices,setDevices]=useState<string[]>([]);
 useEffect(()=>{
  const update=()=>setDevices([...navigator.getGamepads?.()??[]].filter(pad=>pad?.connected).map(pad=>pad!.id));
  update();
  const timer=window.setInterval(update,1000);
  window.addEventListener('gamepadconnected',update);window.addEventListener('gamepaddisconnected',update);
  return()=>{window.clearInterval(timer);window.removeEventListener('gamepadconnected',update);window.removeEventListener('gamepaddisconnected',update);};
 },[]);
 function save(){
  if(new Set(Object.values(mapping)).size!==Object.keys(controllerDefaults).length){setStatus('Choose a different button for each action.');return;}
  localStorage.setItem(controllerMapKey,JSON.stringify(mapping));setStatus('Controller mapping saved.');
 }
 return <section className="launch-setting">
  <h2>Controller</h2>
  <p>{devices.length?devices.join(' · '):'No controller detected. Press a button on your connected controller.'}</p>
  <p>Use the D-pad or left stick to move focus. The right stick scrolls in Orbit and moves the pointer on web players. Triggers scroll the catalog or adjust volume during video playback.</p>
  <div className="controller-mapping-grid">{Object.entries(names).map(([key,label])=><label key={key}>{label}
   <select aria-label={label+' controller button'} value={mapping[key as ControllerAction]} onChange={event=>setMapping(previous=>({...previous,[key]:Number(event.target.value)}))}>
    {Object.entries(buttons).map(([value,name])=><option key={value} value={value}>{name}</option>)}
   </select>
  </label>)}</div>
  <button className="button secondary" onClick={save}>Save mapping</button>
  <button className="button secondary" onClick={()=>{setMapping(controllerDefaults);localStorage.removeItem(controllerMapKey);setStatus('Default mapping restored.');}}>Reset mapping</button>
  <p role="status">{status}</p>
 </section>;
}
