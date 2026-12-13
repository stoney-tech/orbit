'use client';

import {useEffect, useState, type FormEvent} from 'react';
import Account, {type AccountUser} from '../account';
import '../connect/connection.css';

type Device = {id: string; label: string; expiresAt: number};
type SavedTitle = {key: string; title: string};

async function request<T>(endpoint: string, body?: Record<string, unknown>): Promise<T> {
  const response = await fetch('/api/account/' + endpoint, {
    cache: 'no-store',
    ...(body ? {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)} : {}),
  });
  const result = await response.json();
  if (!response.ok) throw Error((result as {error?: string})?.error || 'Orbit could not complete the request.');
  return result as T;
}

export default function AccountSync() {
  const [user, setUser] = useState<AccountUser | null>(null);
  const [devices, setDevices] = useState<Device[]>([]);
  const [items, setItems] = useState<SavedTitle[]>([]);
  const [code, setCode] = useState('');
  const [status, setStatus] = useState('');
  const [imdbId, setImdbId] = useState('');
  const [title, setTitle] = useState('');
  const [type, setType] = useState('movie');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setCode((new URLSearchParams(location.hash.slice(1)).get('code') || '').toUpperCase().slice(0, 10));
    if (location.hash) history.replaceState(null, '', location.pathname + location.search);
  }, []);

  useEffect(() => {
    setDevices([]);
    setItems([]);
    if (!user) return;
    let active = true;
    async function load() {
      try {
        const [deviceResult, watchResult] = await Promise.all([
          request<{devices: Device[]}>('devices'), request<{items: SavedTitle[]}>('watch-later'),
        ]);
        if (active) {
          setDevices(deviceResult.devices);
          setItems(watchResult.items);
        }
      } catch (error) {
        if (active) setStatus((error as Error).message);
      }
    }
    void load();
    return () => { active = false; };
  }, [user]);

  async function operate(action: () => Promise<void>, success: string) {
    setBusy(true);
    setStatus('');
    try {
      await action();
      setStatus(success);
    } catch (error) {
      setStatus((error as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function approve(event: FormEvent) {
    event.preventDefault();
    void operate(async () => {
      await request('devices', {action: 'approve', code});
      setCode('');
      setDevices((await request<{devices: Device[]}>('devices')).devices);
    }, 'Device approved. Return to Orbit Desktop.');
  }

  return <main className="orbit-theme connection-page">
    <header><a href="/app">← Orbit</a><Account onChange={setUser}/></header>
    <h1>Account sync</h1>
    {!user ? <p>Sign in to approve a device and view its Watch Later list.</p> : <>
      <section>
        <h2>Approve a desktop</h2>
        <p>Only approve a code shown on a device you want to connect to this account.</p>
        <form onSubmit={approve}>
          <label>Device code <input value={code} maxLength={10} autoComplete="off"
            onChange={event => setCode(event.target.value.toUpperCase())} required/></label>
          <button disabled={busy || !/^[A-Z2-9]{10}$/.test(code)}>Approve</button>
        </form>
      </section>
      <section>
        <h2>Connected devices</h2>
        {devices.length ? <ul>{devices.map(device => <li key={device.id}>
          {device.label} · Expires {new Date(device.expiresAt).toLocaleDateString()}{' '}
          <button disabled={busy} onClick={() => void operate(async () => {
            await request('devices', {action: 'revoke', id: device.id});
            setDevices(current => current.filter(item => item.id !== device.id));
          }, 'Device disconnected.')}>Revoke</button>
        </li>)}</ul> : <p>No connected devices.</p>}
      </section>
      <section>
        <h2>Watch Later</h2>
        <form onSubmit={event => {
          event.preventDefault();
          void operate(async () => {
            await request('watch-later', {key: 'imdb:' + type + ':' + imdbId.trim(), title, saved: true});
            setItems((await request<{items: SavedTitle[]}>('watch-later')).items);
            setTitle('');
            setImdbId('');
          }, 'Added to Watch Later.');
        }}>
          <label>Title <input value={title} maxLength={240} onChange={event => setTitle(event.target.value)} required/></label>
          <label>IMDb ID <input value={imdbId} placeholder="tt1234567" pattern="tt[0-9]{7,12}"
            maxLength={14} onChange={event => setImdbId(event.target.value)} required/></label>
          <label>Type <select value={type} onChange={event => setType(event.target.value)}>
            <option value="movie">Movie</option><option value="tv">Series</option>
          </select></label>
          <button disabled={busy}>Add to Watch Later</button>
        </form>
        {items.length ? <ul>{items.map(item => <li key={item.key}>
          {item.title}{' '}
          <button disabled={busy} aria-label={'Remove ' + item.title} onClick={() => void operate(async () => {
            await request('watch-later', {key: item.key, saved: false});
            setItems(current => current.filter(title => title.key !== item.key));
          }, 'Removed from Watch Later.')}>Remove</button>
        </li>)}</ul> : <p>Titles added here or saved in Orbit Desktop appear in this list.</p>}
      </section>
    </>}
    <p role="status">{status}</p>
  </main>;
}
