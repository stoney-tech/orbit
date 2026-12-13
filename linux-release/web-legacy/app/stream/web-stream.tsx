'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowLeft, Film, Play, Plus, Trash2 } from 'lucide-react';
import Account from '../account';

type StreamItem = {
  id: string;
  title: string;
  url: string;
  position: number;
  duration: number;
  updatedAt: number;
};

async function streamRequest(method: string, body?: object, signal?: AbortSignal) {
  return fetch('/api/stream', {
    method, signal,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
    keepalive: method === 'PATCH',
  });
}

function clock(seconds: number) {
  return `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;
}

function BrowserVideo({ item, onProgress }: {
  item: StreamItem;
  onProgress: (id: string, position: number, duration: number) => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const lastSaved = useRef(0);
  const initialPosition = useRef(item.position);
  const [error, setError] = useState('');
  const save = useRef(onProgress);
  save.current = onProgress;

  function savePosition() {
    const player = video.current;
    if (!player || !Number.isFinite(player.duration) || player.duration <= 0) return;
    const position = player.ended ? 0 : player.currentTime;
    lastSaved.current = Date.now();
    save.current(item.id, position, player.duration);
  }

  useEffect(() => {
    const player = video.current;
    if (!player) return;
    let live = true;
    let destroy: (() => void) | undefined;
    const playlist = new URL(item.url).pathname.toLowerCase().endsWith('.m3u8');
    if (!playlist || player.canPlayType('application/vnd.apple.mpegurl')) {
      player.src = item.url;
    } else {
      void import('hls.js').then(({ default: Hls }) => {
        if (!live) return;
        if (!Hls.isSupported()) {
          setError('This browser cannot play HLS video.');
          return;
        }
        const hls = new Hls();
        destroy = () => hls.destroy();
        hls.on(Hls.Events.ERROR, (_, data) => {
          if (data.fatal) setError('This stream could not load. Check that the link works and allows browser access.');
        });
        hls.loadSource(item.url);
        hls.attachMedia(player);
      }).catch(() => {
        if (live) setError('The HLS player could not start.');
      });
    }
    return () => {
      live = false;
      if (Number.isFinite(player.duration) && player.duration > 0 && player.currentTime > 0) {
        save.current(item.id, player.ended ? 0 : player.currentTime, player.duration);
      }
      destroy?.();
      player.removeAttribute('src');
      player.load();
    };
  }, [item.id, item.url]);

  return <>
    <video
      ref={video}
      controls
      autoPlay
      playsInline
      preload="metadata"
      aria-label={item.title}
      onLoadedMetadata={event => {
        const player = event.currentTarget;
        if (Number.isFinite(player.duration) && initialPosition.current < player.duration - 3) {
          player.currentTime = initialPosition.current;
        }
      }}
      onTimeUpdate={() => { if (Date.now() - lastSaved.current >= 10_000) savePosition(); }}
      onPause={savePosition}
      onEnded={savePosition}
      onError={() => setError('This video could not load. Check the link and browser format support.')}
    />
    {error && <p role="alert">{error}</p>}
  </>;
}

export default function WebStream() {
  const [user, setUser] = useState<{ id: string } | null>(null);
  const [items, setItems] = useState<StreamItem[]>([]);
  const [active, setActive] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [url, setUrl] = useState('');
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const playerPanel = useRef<HTMLElement>(null);
  const [progressError, setProgressError] = useState(false);
  const selected = items.find(item => item.id === active);
  const accountId = useRef<string | null>(null);

  function changeAccount(next: { id: string } | null) {
    if (accountId.current === (next?.id ?? null)) return;
    accountId.current = next?.id ?? null;
    setUser(next);
    setLoading(Boolean(next));
    setItems([]);
    setActive(null);
    setTitle('');
    setUrl('');
    setStatus('');
    setProgressError(false);
  }

  useEffect(() => {
    if (!user) return;
    const controller = new AbortController();
    void streamRequest('GET', undefined, controller.signal).then(async response => {
      if (!response.ok) throw Error('Your Stream library could not load.');
      const result = await response.json() as { items: StreamItem[] };
      if (!controller.signal.aborted) setItems(result.items);
    }).catch((error: Error) => {
      if (!controller.signal.aborted) setStatus(error.message);
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [user]);

  useEffect(() => {
    if (active) playerPanel.current?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  async function add(event: FormEvent) {
    event.preventDefault();
    if (!user) return;
    const owner = user.id;
    setBusy(true);
    setStatus('');
    try {
      const response = await streamRequest('POST', { title, url });
      const data = await response.json() as { error?: string; item?: StreamItem };
      if (!response.ok || !data.item) throw Error(data.error || 'The stream could not be saved.');
      if (accountId.current !== owner) return;
      const item: StreamItem = data.item;
      setItems(previous => [item, ...previous.filter(existing => existing.id !== item.id)]);
      setTitle('');
      setUrl('');
      setStatus('Added to your Stream library.');
    } catch (error) {
      if (accountId.current === owner) setStatus((error as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function remove(item: StreamItem) {
    if (!user) return;
    const owner = user.id;
    setBusy(true);
    setStatus('');
    try {
      const response = await streamRequest('DELETE', { id: item.id });
      if (!response.ok) throw Error('The stream could not be removed.');
      if (accountId.current !== owner) return;
      setItems(previous => previous.filter(entry => entry.id !== item.id));
      setActive(previous => previous === item.id ? null : previous);
      setStatus('Removed from your Stream library.');
    } catch (error) {
      if (accountId.current === owner) setStatus((error as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function remember(id: string, position: number, duration: number) {
    if (!user || accountId.current !== user.id) return;
    setItems(previous => previous.map(item => item.id === id ? { ...item, position, duration } : item));
    void streamRequest('PATCH', { id, position, duration }).then(response => {
      if (accountId.current === user.id) setProgressError(!response.ok);
    }).catch(() => {
      if (accountId.current === user.id) setProgressError(true);
    });
  }

  return <main className="web-stream">
    <header className="web-stream-header">
      <a href="/" className="web-stream-back"><ArrowLeft size={18} /> Music</a>
      <Account onChange={changeAccount} />
    </header>
    <h1>Stream</h1>
    {user ? <>
      {selected && <section ref={playerPanel} className="glass-panel web-stream-player" aria-label="Video player">
        <h2>{selected.title}</h2>
        <BrowserVideo key={selected.id} item={selected} onProgress={remember} />
        {progressError && <p role="status">Playback position could not be saved.</p>}
      </section>}
      <section className="glass-panel web-stream-library" aria-labelledby="web-stream-library">
        <h2 id="web-stream-library">Your videos</h2>
        {loading && <p role="status">Loading your videos…</p>}
        {!loading && !items.length && <p>Add a video link to start your library.</p>}
        {!!items.length && <ul>
          {items.map(item => <li key={item.id}>
            <Film aria-hidden="true" />
            <span className="web-stream-item-title">
              <strong>{item.title}</strong>
              {item.position > 0 && <small>Resume at {clock(item.position)}</small>}
            </span>
            <button type="button" aria-label={`Play ${item.title}`} aria-pressed={item.id === active} onClick={() => { setActive(item.id); setProgressError(false); }}><Play size={17} /> Play</button>
            <button type="button" aria-label={`Remove ${item.title}`} disabled={busy} onClick={() => void remove(item)}><Trash2 size={17} /></button>
          </li>)}
        </ul>}
      </section>
      <form className="glass-panel web-stream-form" onSubmit={add}>
        <h2>Add a video</h2>
        <label>Title<input value={title} onChange={event => setTitle(event.target.value)} maxLength={200} required /></label>
        <label>Direct video or HLS link<input type="url" inputMode="url" value={url} onChange={event => setUrl(event.target.value)} placeholder="https://…" maxLength={4096} required /></label>
        <button disabled={busy || loading}><Plus size={19} /> Add to library</button>
      </form>
      <p className="web-stream-status" role="status">{status}</p>
    </> : <p>Sign in to save videos and resume playback across devices.</p>}
  </main>;
}
