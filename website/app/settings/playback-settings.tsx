'use client';

import {useEffect,useState} from 'react';

const autoplayKey = 'orbit-stream-autoplay';

export default function PlaybackSettings() {
 const [autoplay,setAutoplay] = useState(false);
 const [message,setMessage] = useState('');
 useEffect(() => {
  try {setAutoplay(localStorage.getItem(autoplayKey) === 'true');}
  catch {setMessage('Playback preferences are unavailable in this browser.');}
 },[]);
 function change(enabled:boolean) {
  try {
   localStorage.setItem(autoplayKey,String(enabled));
   setAutoplay(enabled);
   setMessage('Saved on this device.');
  } catch {setMessage('This browser could not save the playback preference.');}
 }
 return <section className="launch-setting">
  <h2>Playback</h2>
  <label><input type="checkbox" checked={autoplay}
   onChange={event => change(event.target.checked)}/> Automatically play the next eligible episode</label>
  {message && <p role="status">{message}</p>}
 </section>;
}
