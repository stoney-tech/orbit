'use client';

import {useState, type FormEvent} from 'react';
import BrowserSessionLink from '../settings/browser-session-link';

export default function OrionSearch() {
 const [busy, setBusy] = useState(false);
 const [status, setStatus] = useState('');
 async function search(event: FormEvent<HTMLFormElement>) {
  event.preventDefault();
  const fields = new FormData(event.currentTarget);
  const season = fields.get('season');
  const episode = fields.get('episode');
  setBusy(true);
  setStatus('');
  try {
   const response = await fetch('/api/stream/orion', {
    method: 'POST', headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({imdbId: String(fields.get('imdbId')).trim(), ...(season || episode ? {season: Number(season), episode: Number(episode)} : {})}),
   });
   const data = await response.json() as {matches?: number; error?: string};
   if (!response.ok) throw new Error(data.error || 'Orionoid search failed.');
   setStatus(data.matches ? `Orionoid returned ${data.matches} matches. Playback from these matches is still in development.` : 'Orionoid found no matches.');
  } catch (err) {
   setStatus(err instanceof Error ? err.message : 'Orionoid search failed.');
  } finally {
   setBusy(false);
  }
 }
 return <section className="glass-panel web-stream-library">
  <h2>Search Orionoid</h2>
  <form onSubmit={event => void search(event)}>
   <label>IMDb title ID <input name="imdbId" required pattern="tt[0-9]{7,12}" placeholder="tt1234567"/></label>
   <label>Season <input name="season" type="number" min="1" max="1000" placeholder="Optional"/></label>
   <label>Episode <input name="episode" type="number" min="1" max="10000" placeholder="Optional"/></label>
   <button disabled={busy}>{busy ? 'Searching…' : 'Search'}</button>
  </form>
  <p role="status">{status}</p>
  <BrowserSessionLink href="/settings">Provider settings</BrowserSessionLink>
 </section>;
}
