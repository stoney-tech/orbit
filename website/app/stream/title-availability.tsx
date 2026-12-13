'use client';

import {useEffect,useState} from 'react';
import type {RegionalAvailability,StreamTitle} from '../../lib/stream-catalog';

export default function TitleAvailability({item}:{item:StreamTitle}) {
 const [opened,setOpened] = useState(false);
 const [regions,setRegions] = useState<RegionalAvailability[]>();
 const [region,setRegion] = useState('');
 const [error,setError] = useState(false);
 useEffect(() => {
  if (!opened || regions || error) return;
  const controller = new AbortController();
  const params = new URLSearchParams({feed:'availability',type:item.type,id:String(item.id)});
  void fetch('/api/stream/catalog?' + params,{signal:controller.signal}).then(async response => {
   if (!response.ok) throw Error();
   const value = await response.json() as {regions:RegionalAvailability[]};
   if (controller.signal.aborted) return;
   setRegions(value.regions);
   try {
    const current = new Intl.Locale(navigator.language).region;
    if (current && value.regions.some(entry => entry.region === current)) setRegion(current);
   } catch {}
  }).catch(() => {if (!controller.signal.aborted) setError(true);});
  return () => controller.abort();
 },[opened,regions,error,item.id,item.type]);

 const selected = regions?.find(entry => entry.region === region);
 return <details className="stream-media-section" onToggle={event => setOpened(event.currentTarget.open)}>
  <summary>Where to watch</summary>
  {opened && !regions && !error && <p role="status">Loading regional availability…</p>}
  {error && <p role="status">Regional availability could not load. <button onClick={() => setError(false)}>Retry</button></p>}
  {regions?.length === 0 && <p>No regional availability information for this title.</p>}
  {!!regions?.length && <>
   <label>Region <select value={region} onChange={event => setRegion(event.target.value)}>
    <option value="">Choose a region</option>
    {regions.map(entry => <option key={entry.region} value={entry.region}>{new Intl.DisplayNames(undefined,{type:'region'}).of(entry.region) ?? entry.region}</option>)}
   </select></label>
   {selected && <>
    <dl>{selected.offers.map(offer => <div key={offer.type}><dt>{offer.type}</dt><dd>{offer.providers.join(', ')}</dd></div>)}</dl>
    {selected.link && <a href={selected.link}>See options on TMDB</a>}
   </>}
   <p><small>Availability data provided by JustWatch.</small></p>
  </>}
 </details>;
}
