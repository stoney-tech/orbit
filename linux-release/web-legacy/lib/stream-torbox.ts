// Server-only provider operations. Never pass API tokens to the browser.
const apiBase = 'https://api.torbox.app/v1/api/torrents/';
const encoder = new TextEncoder();
const decoder = new TextDecoder();

async function encryptionKey(hex: string) {
  if (!/^[a-f\d]{64}$/i.test(hex)) throw new Error('Stream credential encryption is unavailable.');
  const bytes = Uint8Array.from(hex.match(/../g)!, byte => parseInt(byte, 16));
  return crypto.subtle.importKey('raw', bytes, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

export async function sealTorBoxToken(token: string, userId: string, masterKey: string) {
  if (!/^[A-Za-z0-9_-]{16,256}$/.test(token)) throw new Error('Enter a valid TorBox API key.');
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await encryptionKey(masterKey);
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: encoder.encode('orbit:torbox:v1:' + userId) },
    key, encoder.encode(token),
  );
  const payload = new Uint8Array(12 + ciphertext.byteLength);
  payload.set(iv);
  payload.set(new Uint8Array(ciphertext), 12);
  return 'v1.' + btoa(String.fromCharCode(...payload));
}

export async function openTorBoxToken(sealed: string, userId: string, masterKey: string) {
  try {
    if (!/^v1\.[A-Za-z0-9+/=]{60,400}$/.test(sealed)) throw new Error();
    const payload = Uint8Array.from(atob(sealed.slice(3)), char => char.charCodeAt(0));
    const key = await encryptionKey(masterKey);
    const plaintext = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: payload.slice(0, 12), additionalData: encoder.encode('orbit:torbox:v1:' + userId) },
      key, payload.slice(12),
    );
    return decoder.decode(plaintext);
  } catch {
    throw new Error('TorBox credentials could not be unlocked.');
  }
}

async function torBoxRequest(token: string, endpoint: 'mylist' | 'myitem' | 'requestdl', query: URLSearchParams) {
  const url = new URL(endpoint, apiBase);
  url.search = query.toString();
  const single = endpoint === 'myitem';
  if (single && !token) throw new Error('Connect TorBox before playing.');
  const failed = 'TorBox did not complete the request. Check your connection and API key.';
  let response: Response;
  try {
    response = await fetch(url, {
      headers: { Authorization: 'Bearer ' + token, Accept: 'application/json' },
      redirect: 'error',
      signal: AbortSignal.timeout(7000),
    });
  } catch {
    // Never expose the provider URL or error body.
    throw new Error(single ? 'Could not reach TorBox. Check your connection.' : failed);
  }
  if (!single && !response.ok) throw new Error(failed);
  const body: { success?: boolean; error?: string; data?: unknown } | null = await response.json().catch(() => null);
  if (!single) {
    if (body?.success !== true) throw new Error(failed);
    return body.data;
  }
  if (response.status === 401 || body?.error === 'BAD_TOKEN' || body?.error === 'NO_AUTH') {
    throw new Error('TorBox rejected the API credentials.');
  }
  if (response.status === 404 && body?.data === null) return null;
  if (!response.ok || body?.success !== true) throw new Error('TorBox is unavailable.');
  if (!body.data || typeof body.data !== 'object' || !('id' in body.data) ||
      Array.isArray(body.data) || body.data.id !== Number(query.get('id'))) {
    throw new Error('TorBox returned an invalid item.');
  }
  return body.data;
}

export type TorBoxVideo = { torrentId: number; fileId: number; title: string };

const validId = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

function videosFrom(item: unknown): TorBoxVideo[] {
  if (!item || typeof item !== 'object') return [];
  const torrent = item as { id?: unknown; download_finished?: unknown; files?: unknown };
  if (!validId(torrent.id) || torrent.download_finished !== true || !Array.isArray(torrent.files)) return [];
  const torrentId = torrent.id;
  return torrent.files.flatMap((file: unknown) => {
    if (!file || typeof file !== 'object') return [];
    const { id, name, short_name } = file as Record<string, unknown>;
    const title = typeof short_name === 'string' ? short_name : name;
    if (!validId(id) || typeof title !== 'string' || !/\.(mp4|m4v|mov|webm)$/i.test(title)) return [];
    return [{ torrentId, fileId: id, title: title.split(/[\\/]/).at(-1)!.slice(0, 240) }];
  });
}

export async function listTorBoxVideos(token: string, offset = 0) {
  if (!validId(offset)) throw new Error('Invalid TorBox page.');
  const results = await torBoxRequest(token, 'mylist', new URLSearchParams({ offset: String(offset), limit: '50', files: 'true' }));
  if (!Array.isArray(results)) throw new Error('TorBox returned an invalid library response.');
  return {
    videos: results.flatMap(videosFrom),
    nextOffset: results.length === 50 ? offset + 50 : null,
  };
}

export async function getTorBoxVideoUrl(token: string, torrentId: number, fileId: number) {
  if (!validId(torrentId) || !validId(fileId)) throw new Error('Invalid TorBox video.');
  const item = await torBoxRequest(token, 'myitem', new URLSearchParams({ id: String(torrentId), files: 'true' }));
  if (!videosFrom(item).some(video => video.torrentId === torrentId && video.fileId === fileId)) {
    throw new Error('This video is unavailable in your TorBox library.');
  }
  const result = await torBoxRequest(token, 'requestdl', new URLSearchParams({
    token, torrent_id: String(torrentId), file_id: String(fileId),
  }));
  if (typeof result !== 'string') throw new Error('TorBox returned an invalid video link.');
  const url = URL.parse(result);
  if (!url || url.protocol !== 'https:' || url.username || url.password ||
      (url.hostname !== 'torbox.app' && !url.hostname.endsWith('.torbox.app')) ||
      url.hostname === 'api.torbox.app' || url.href.includes(token) ||
      decodeURIComponent(url.href).includes(token)) {
    throw new Error('TorBox returned an invalid video link.');
  }
  return url.href;
}
