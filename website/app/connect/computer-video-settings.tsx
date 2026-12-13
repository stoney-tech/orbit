'use client';

import {useEffect,useState} from 'react';

export default function ComputerVideoSettings() {
 const [check,setCheck] = useState(0);
 const [state,setState] = useState<'checking'|'online'|'key-required'|'offline'|'error'>('checking');

 useEffect(() => {
  const controller = new AbortController();
  setState('checking');
  void fetch('/api/connect/video',{
   cache:'no-store',signal:AbortSignal.any([controller.signal,AbortSignal.timeout(7000)]),
  }).then(async response => {
   if (!response.ok) throw Error();
   const data = await response.json() as {available?:boolean;localTorBox?:boolean};
   if (!controller.signal.aborted) setState(data.available === true ? data.localTorBox === true ? 'online' : 'key-required' : 'offline');
  }).catch(() => {
   if (!controller.signal.aborted) setState('error');
  });
  return () => controller.abort();
 },[check]);

 return <section className="connection-manager launch-setting" aria-label="Video from your computer">
  <h2>Video from your computer</h2>
  <p>On your Linux computer, connect TorBox in Orbit’s settings. Choose Start PC video relay in the Orbit tray menu, approve the computer below when prompted, and keep Orbit running.</p>
  <p role="status">{state === 'checking' ? 'Checking for a paired computer…' : state === 'online' ?
   'Your computer is ready to find and play videos from TorBox.' : state === 'key-required' ?
   'Computer connected. Connect TorBox in the Linux app, then restart the PC video relay.' :
   state === 'offline' ? 'Waiting for the PC video relay. Approve the computer below if Orbit displays a pairing code.' :
   'Orbit could not check your computer. Try again.'}</p>
  <div className="connection-actions">
   <button type="button" disabled={state === 'checking'} onClick={() => setCheck(value => value+1)}>Check computer again</button>
   {state === 'online' && <a className="folder-button" href="/stream">Open Stream</a>}
  </div>
 </section>;
}
