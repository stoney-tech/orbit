'use client';

import {useEffect,useState} from 'react';
import {applyInterfaceMode,interfaceChangeEvent,interfaceKey,readInterfaceMode,type InterfaceMode} from '../interface-preferences';
import {readStartup,setStartupMode,startupDestinations,type StartupMode} from '../startup-preferences';
import BrowserSessionLink from './browser-session-link';

export default function InterfaceSettings({offerSetup=true}:{offerSetup?:boolean}) {
 const [mode,setMode] = useState<InterfaceMode>('desktop');
 const [startup,setStartup] = useState<StartupMode>('last');
 const [message,setMessage] = useState('');
 useEffect(() => {setMode(readInterfaceMode());setStartup(readStartup().mode);},[]);
 function change(next:InterfaceMode) {
  setMode(next);
  applyInterfaceMode(next);
  try {
   localStorage.setItem(interfaceKey,next);
   window.dispatchEvent(new Event(interfaceChangeEvent));
   setMessage('Saved on this device.');
  } catch {
   setMessage('The interface mode is active for this page. This browser could not save it.');
  }
 }
 function changeStartup(next:StartupMode) {
  setStartup(next);
  setMessage(setStartupMode(next) ? 'Saved on this device.' : 'This browser could not save the startup screen. The change applies to this tab.');
 }
 return <section className="launch-setting">
  <h2>Interface mode</h2>
  <label>Layout
   <select value={mode} onChange={event => change(event.target.value === 'tv' ? 'tv' : 'desktop')}>
    <option value="desktop">Standard</option>
    <option value="tv">TV mode</option>
   </select>
  </label>
  <p>TV mode increases text and control sizes for viewing at a distance. Fullscreen is optional.</p>
  <label>Startup screen
   <select value={startup} onChange={event => changeStartup(event.target.value as StartupMode)}>
    <option value="last">Last visited section</option>
    {Object.entries(startupDestinations).map(([destination,option]) => <option key={destination} value={destination}>{option.label}</option>)}
   </select>
  </label>
  {offerSetup && <BrowserSessionLink href="/stream/setup" className="orbit-settings-primary">Run Setup Again</BrowserSessionLink>}
  {message && <p role="status">{message}</p>}
 </section>;
}
