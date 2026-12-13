'use client';

import {useEffect, useState, type FormEvent} from 'react';
import BrowserSessionLink from './browser-session-link';

const options = [
 ['torbox', 'TorBox'], ['tmdb', 'TMDB'], ['orionoid', 'Orionoid'],
] as const;

export default function ProviderSettings() {
 const [configured, setConfigured] = useState<string[]>([]);
 const [signedIn, setSignedIn] = useState(false);
 const [status, setStatus] = useState('');
 const [busy, setBusy] = useState(false);
 const [testingTmdb,setTestingTmdb] = useState(false);

 useEffect(() => {
  let controller: AbortController | undefined;
  function refresh() {
   controller?.abort();
   controller = new AbortController();
   const {signal} = controller;
   setSignedIn(false);
   setConfigured([]);
   fetch('/api/stream/providers', {cache: 'no-store', signal}).then(async response => {
   if (response.status === 401) return;
   if (!response.ok) throw new Error();
   const data = await response.json() as {configured: string[]};
   if (signal.aborted) return;
   setConfigured(data.configured);
   setSignedIn(true);
   }).catch(() => {
    if (!signal.aborted) setStatus('Could not load provider settings.');
   });
  }
  refresh();
  window.addEventListener('orbit-account-change', refresh);
  return () => {
   controller?.abort();
   window.removeEventListener('orbit-account-change', refresh);
  };
 }, []);

 async function update(event: FormEvent<HTMLFormElement>, provider: string) {
  event.preventDefault();
  const form = event.currentTarget;
  const remove = (event.nativeEvent as SubmitEvent).submitter?.getAttribute('value') === 'remove';
  setBusy(true);
  setStatus('');
  try {
   const response = await fetch('/api/stream/providers', {
    method: remove ? 'DELETE' : 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({provider, key: remove ? undefined : new FormData(form).get('key')}),
   });
   const data = await response.json() as {error?: string};
   if (!response.ok) throw new Error(data.error || 'Could not update provider key.');
   setConfigured(previous => remove ? previous.filter(value => value !== provider) : [...new Set([...previous, provider])]);
   form.reset();
   setStatus(remove ? 'Key removed.' : 'Key saved to your account.');
  } catch (err) {
   setStatus(err instanceof Error ? err.message : 'Could not update provider key.');
  } finally {
   setBusy(false);
  }
 }

 async function testTmdb() {
  setTestingTmdb(true);
  setStatus('Testing your saved TMDB key…');
  try {
   const response = await fetch('/api/stream/catalog?feed=connection',{cache:'no-store',signal:AbortSignal.timeout(12000)});
   const result = await response.json() as {connected?:boolean;error?:string};
   if (response.ok && result.connected) setStatus('TMDB connection passed. Open Stream to load your catalogue.');
   else setStatus(result.error || (response.status === 401 ? 'Sign in to test your TMDB key.' : 'Could not test the TMDB connection.'));
  } catch {
   setStatus('The TMDB connection test did not finish. Try again.');
  } finally {
   setTestingTmdb(false);
  }
 }

 return <section id="stream-provider-keys" className="launch-setting">
  <h2>Streaming and metadata keys</h2>
  <p>Set up TorBox for remote playback. TMDB supplies catalogue titles and artwork. Use your TMDB v3 API key or API Read Access Token.</p>
  {!signedIn && <p>Sign in to Orbit to manage your keys.</p>}
  {signedIn && options.map(([provider, name]) => <form className="web-provider-form" key={provider} onSubmit={event => void update(event, provider)}>
   <label>{name} key <input name="key" type="password" required maxLength={provider === 'tmdb' ? 263 : 256} autoComplete="off" placeholder={configured.includes(provider) ? 'Key saved' : undefined}/></label>
   <button disabled={busy}>Save</button>
   {configured.includes(provider) && <button disabled={busy} value="remove" formNoValidate>Remove {name} key</button>}
   {provider === 'tmdb' && <button type="button" disabled={!configured.includes(provider) || testingTmdb || busy} onClick={() => void testTmdb()}>{testingTmdb ? 'Testing TMDB…' : 'Test TMDB'}</button>}
  </form>)}
  <p role="status">{status}</p>
  <h3>IMDb title lookup</h3>
  <p>Paste an IMDb title link or ID in Stream and Orbit will look it up through your TMDB connection.</p>
  <BrowserSessionLink href="/stream?lookup=imdb">Look up an IMDb title</BrowserSessionLink>
 </section>;
}
