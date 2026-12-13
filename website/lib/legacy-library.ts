import {env} from 'cloudflare:workers';
import type {Track} from './library';

export const legacyLibraryKey = 'private-library/catalogue-v1';
export const legacyLibraryMaxBytes = 20 * 1024 * 1024;
const maxIndexBytes = 384 * 1024;
const legacyId = /^[a-f0-9]{24}$/;

export type LegacyTrack = Pick<Track, 'id' | 'title' | 'artist' | 'album' | 'duration' | 'size' | 'mime' | 'albumArtist' | 'trackNumber' | 'discNumber'> & {cover?: [number, number]};
type Index = {tracks: Map<string, LegacyTrack>; coverStart: number};
let index: Index | undefined;

export function isLegacyTrack(id: string) {
  return legacyId.test(id);
}

export function decodeLegacyIndex(bytes: ArrayBuffer, totalBytes: number): Index {
  if (bytes.byteLength < 4 || totalBytes > legacyLibraryMaxBytes) throw Error('Invalid library archive');
  const length = new DataView(bytes).getUint32(0);
  const coverStart = 4 + length;
  if (length < 2 || length > maxIndexBytes || coverStart > bytes.byteLength) throw Error('Invalid library index');
  const entries: unknown = JSON.parse(new TextDecoder().decode(new Uint8Array(bytes, 4, length)));
  if (!Array.isArray(entries) || entries.length > 5000) throw Error('Invalid library tracks');
  const tracks = new Map<string, LegacyTrack>();
  for (const track of entries) {
    if (!track || typeof track.id !== 'string' || !isLegacyTrack(track.id) || tracks.has(track.id) ||
        typeof track.title !== 'string' || typeof track.artist !== 'string' || typeof track.album !== 'string' ||
        typeof track.mime !== 'string' || !/^audio\/[a-z0-9.+-]+$/i.test(track.mime) ||
        !Number.isSafeInteger(track.size) || track.size <= 0 || !Number.isFinite(track.duration) || track.duration < 0) {
      throw Error('Invalid library track');
    }
    if (track.cover !== undefined) {
      const [offset, size] = Array.isArray(track.cover) ? track.cover : [];
      if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(size) || offset < 0 || size < 4 ||
          size > 2 * 1024 * 1024 || coverStart + offset + size > totalBytes) throw Error('Invalid artwork offsets');
    }
    tracks.set(track.id, track as LegacyTrack);
  }
  return {tracks, coverStart};
}

export async function legacyLibrary() {
  if (index || !env.BUCKET) return index;
  // R2 and D1 operations must remain inside the request that initiated them.
  const object = await env.BUCKET.get(legacyLibraryKey, {range: {offset: 0, length: maxIndexBytes + 4}});
  if (!object) return undefined;
  const bytes = await object.arrayBuffer();
  index ??= decodeLegacyIndex(bytes, object.size);
  return index;
}

export async function getTrackArtwork(id: string) {
  const bucket = env.BUCKET;
  if (!bucket) return null;
  if (!isLegacyTrack(id)) return bucket.get(`artwork/${id}`);
  const catalogue = await legacyLibrary();
  const cover = catalogue?.tracks.get(id)?.cover;
  if (!catalogue || !cover) return null;
  const [offset, length] = cover;
  return bucket.get(legacyLibraryKey, {range: {offset: catalogue.coverStart + offset, length}});
}
