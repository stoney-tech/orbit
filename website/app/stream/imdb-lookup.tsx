'use client';

import {useEffect,useRef,useState,type FormEvent,type ReactNode,type RefObject} from 'react';
import BrowserSessionLink from '../settings/browser-session-link';
import {normalizeStreamImdbId} from '../../lib/stream-media-identity';
import type {StreamTitle} from '../../lib/stream-catalog';
import './imdb-lookup.css';

type Result = {
 input:string;
 message?:string;
 items?:StreamTitle[];
 settings?:boolean;
 pending?:boolean;
};

function imdbIdFromInput(input:string) {
 let value = input.trim();
 if (/^https?:\/\//i.test(value)) {
  try {
   const url = new URL(value);
   if (!['imdb.com','www.imdb.com','m.imdb.com'].includes(url.hostname) || url.username || url.password) return;
   value = /^\/title\/(tt\d{7,12})(?:\/|$)/i.exec(url.pathname)?.[1] ?? '';
  } catch {return;}
 }
 const id = normalizeStreamImdbId(value);
 return id && id.length <= 14 ? id : undefined;
}

export default function ImdbLookup({signedIn,query,onQuery,inputRef,onClose,renderResults}:{
 signedIn:boolean;
 query:string;
 onQuery:(value:string)=>void;
 inputRef:RefObject<HTMLInputElement|null>;
 onClose:()=>void;
 renderResults:(items:StreamTitle[])=>ReactNode;
}) {
 const [result,setResult] = useState<Result>();
 const pending = useRef<{input:string;controller:AbortController}|null>(null);
 const current = result?.input === query ? result : undefined;

 useEffect(() => () => {
  if (pending.current?.input === query) pending.current.controller.abort();
 },[query]);

 async function lookup(event:FormEvent<HTMLFormElement>) {
  event.preventDefault();
  if (!signedIn) return;
  const id = imdbIdFromInput(query);
  if (!id) {
   setResult({input:query,message:'Enter an IMDb title ID such as tt0133093 or paste its IMDb title link.'});
   inputRef.current?.focus();
   return;
  }
  pending.current?.controller.abort();
  const controller = new AbortController();
  pending.current = {input:query,controller};
  setResult({input:query,pending:true,message:'Looking up the title…'});
  try {
   const response = await fetch('/api/stream/catalog?' + new URLSearchParams({imdb:id}),{
    cache:'no-store',signal:AbortSignal.any([controller.signal,AbortSignal.timeout(12_000)]),
   });
   const data = await response.json().catch(() => null) as {items?:StreamTitle[];error?:string;settings?:boolean}|null;
   if (controller.signal.aborted) return;
   if (!response.ok) {
    if (response.status === 401) {
     setResult({input:query,message:'Sign in to Orbit and connect TMDB in Settings to look up IMDb titles.',settings:true});
    } else if (response.status === 409 || response.status === 422 || data?.settings === true) {
     setResult({input:query,message:data?.error || 'Check your TMDB connection in Settings to look up IMDb titles.',settings:true});
    } else {
     setResult({input:query,message:data?.error || 'The title lookup could not complete. Try again.'});
    }
    return;
   }
   if (!Array.isArray(data?.items)) {
    setResult({input:query,message:'TMDB did not return a usable result. Try again.'});
    return;
   }
   setResult({input:query,items:data.items,message:data.items.length ? undefined : 'TMDB found no movie or series for that IMDb title ID.'});
  } catch {
   if (!controller.signal.aborted) setResult({input:query,message:'The title lookup could not reach Orbit. Try again.'});
  } finally {
   if (pending.current?.controller === controller) pending.current = null;
  }
 }

 return <section className="stream-imdb-panel" aria-label="IMDb title lookup" onKeyDown={event => {
  if (event.key === 'Escape') {event.preventDefault();onClose();}
 }}>
  <p>Find a movie or series using its IMDb title ID. Orbit gets the result from your TMDB connection.</p>
  {signedIn ? <form className="stream-imdb-form" onSubmit={event => void lookup(event)}>
   <label>IMDb title ID or link
    <input ref={inputRef} data-stream-search-input type="text" placeholder="tt0133093" value={query}
     onChange={event => {pending.current?.controller.abort();setResult(undefined);onQuery(event.target.value);}}
     autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={160}/>
   </label>
   <div className="stream-imdb-actions">
    <button type="submit" className="stream-primary" disabled={!query.trim() || current?.pending}>Find title</button>
    {query && <button type="button" onClick={() => {
     pending.current?.controller.abort();
     setResult(undefined);
     onQuery('');
     inputRef.current?.focus();
    }}>Clear IMDb ID</button>}
   </div>
  </form> : <>
   <p>Sign in to Orbit and connect TMDB in Settings to look up IMDb titles.</p>
   <BrowserSessionLink className="button secondary" href="/settings#stream-provider-keys">Open provider settings</BrowserSessionLink>
  </>}
  {current?.message && <p role="status">{current.message}</p>}
  {current?.settings && <BrowserSessionLink className="button secondary" href="/settings#stream-provider-keys">Open provider settings</BrowserSessionLink>}
  {!!current?.items?.length && <>
   {renderResults(current.items)}
   <small className="stream-attribution">This product uses the TMDB API but is not endorsed or certified by TMDB. <a href="https://www.themoviedb.org/">The Movie Database</a></small>
  </>}
 </section>;
}
