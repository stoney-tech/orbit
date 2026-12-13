'use client';

import {useCallback,useEffect,useRef,useState} from 'react';
import {CloudDownload,LoaderCircle} from 'lucide-react';
import {torBoxReference} from '../../lib/stream-torbox-ref';
import type {StreamPlaybackLookup} from '../../lib/stream-playback-lookup';
import {computerPreparingMessage,type ReadyTorBoxPlayback} from './computer-playback';

export type OrionOffer = {id:string;label:string;quality?:string;autoSaveEligible?:true};
type SaveJob = {kind:'torrent'|'webdl';id:number};
type PendingSave = {job:SaveJob}|{offer:string};
type SaveResult = {job?:SaveJob;saveStatus?:string;video?:unknown;url?:string;format?:'hls';error?:string;computerPlayback?:boolean};

async function sendTorBoxAction(body:object,signal:AbortSignal) {
 const response = await fetch('/api/stream/torbox',{
  method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal,
 });
 const result = await response.json() as SaveResult;
 if (!response.ok && !(response.status === 403 && result.computerPlayback === true)) throw Error(result.error || 'TorBox could not complete this request.');
 return result;
}

function waitForTorBox(signal:AbortSignal) {
 return new Promise<void>(resolve => {
  if (signal.aborted) {resolve();return;}
  const timer = setTimeout(done,4000);
  function done() {
   clearTimeout(timer);
   signal.removeEventListener('abort',done);
   resolve();
  }
  signal.addEventListener('abort',done,{once:true});
 });
}

export default function OrionSaveActions({offers,lookup,onReady,onBusyChange,sourceLabel='Orion source',autoSave=false}:{
 offers:OrionOffer[];
 sourceLabel?:string;
 autoSave?:boolean;
 onBusyChange?:(busy:boolean)=>void;
 lookup:StreamPlaybackLookup;
 onReady:(result:ReadyTorBoxPlayback,signal:AbortSignal)=>Promise<boolean>;
}) {
 const [selected,setSelected] = useState(0);
 const [busy,setBusy] = useState(false);
 const [pending,setPending] = useState<PendingSave|null>();
 const [message,setMessage] = useState('');
 const [triedAutomatic,setTriedAutomatic] = useState(false);
 const request = useRef<AbortController|null>(null);
 const automaticOffer = useRef<string|undefined>(undefined);
 const firstOffer = offers.find(offer => offer.autoSaveEligible === true)?.id;
 const saveAutomatically = autoSave && Boolean(firstOffer);
 useEffect(() => () => request.current?.abort(),[]);
 useEffect(() => {
  if (!busy || !onBusyChange) return;
  onBusyChange(true);
  return () => onBusyChange(false);
 },[busy,onBusyChange]);

 const run = useCallback(async (automatic=false) => {
  const offer = automatic ? firstOffer : offers[selected]?.id;
  if (request.current || (!pending && !offer)) return;
  const controller = new AbortController();
  request.current = controller;
  const signal = AbortSignal.any([controller.signal,AbortSignal.timeout(245_000)]);
  setBusy(true);
  setMessage(pending ? 'Checking TorBox…' : 'Saving to TorBox…');
  try {
   let submission = pending;
   if (!submission) {
    const result = await sendTorBoxAction({
     action:'save-orion',offer,...(automatic ? {automatic:true} : {authorized:true}),
    },signal);
    signal.throwIfAborted();
    if (!result.job && !['submitted','queued','already-queued'].includes(result.saveStatus ?? '')) {
     throw Error('TorBox did not confirm the save. Check your library before trying again.');
    }
    submission = result.job ? {job:result.job} : {offer:offer!};
    setPending(submission);
   }
   const deadline = Date.now()+120_000;
   do {
    signal.throwIfAborted();
    const result = await sendTorBoxAction({action:'check-orion-save',...submission,lookup},signal);
    signal.throwIfAborted();
    if (result.saveStatus === 'ready' || result.computerPlayback === true) {
     const reference = torBoxReference(result.video);
     const stream = result.url ? {url:result.url,format:result.format} : undefined;
     setMessage(result.computerPlayback === true ? computerPreparingMessage : 'Opening your video…');
     const started = reference && (stream || result.computerPlayback === true) && await onReady({reference,stream},signal);
     if (!signal.aborted && !started) setMessage('Saved to TorBox. The player could not open the video. Try Play again.');
     return;
    }
    if (result.saveStatus === 'choose-file') {
     setMessage('Saved to TorBox. Open TorBox videos to choose the correct file.');
     setPending(null);
     return;
    }
    setMessage('TorBox is preparing your video…');
    await waitForTorBox(signal);
   } while (!signal.aborted && Date.now() < deadline);
   if (!signal.aborted) setMessage('TorBox is still preparing this video. Check again in a moment.');
  } catch (error) {
   if (!controller.signal.aborted) setMessage(signal.aborted ? 'TorBox took too long to respond. Check your library or queue.' :
    error instanceof SyntaxError ? 'TorBox did not return a usable response.' : (error as Error).message);
  } finally {
   if (request.current === controller) {
    request.current = null;
    if (!controller.signal.aborted) setBusy(false);
   }
  }
 },[firstOffer,lookup,offers,onReady,pending,selected]);

 useEffect(() => {
  if (!saveAutomatically || !firstOffer || automaticOffer.current === firstOffer || pending) return;
  const timer = setTimeout(() => {
   automaticOffer.current = firstOffer;
   setTriedAutomatic(true);
   void run(true);
  },0);
  return () => clearTimeout(timer);
 },[saveAutomatically,firstOffer,pending,run]);

 function stopWaiting() {
  request.current?.abort();
  request.current = null;
  setBusy(false);
  setMessage('Stopped waiting. Check TorBox for the download status.');
 }

 return <div className="stream-orion-save">
  {pending === undefined && !busy && (!saveAutomatically || triedAutomatic) && <form onSubmit={event => {event.preventDefault();void run();}}>
   <label>{sourceLabel}
    <select aria-label={sourceLabel} value={selected}
     onChange={event => {setSelected(Number(event.target.value));setMessage('');}}>
     {offers.map((offer,index) => <option key={offer.id} value={index}>{offer.label}{offer.quality ? ' · '+offer.quality : ''}</option>)}
    </select>
   </label>
   <button type="submit"><CloudDownload size={18} aria-hidden="true"/>Save to TorBox</button>
  </form>}
  {message && <p role="status">{busy && <LoaderCircle size={16} aria-hidden="true"/>}{message}</p>}
  {busy ? <button type="button" onClick={stopWaiting}>Stop waiting</button> :
   pending && <button type="button" onClick={() => void run()}>Check TorBox again</button>}
 </div>;
}
