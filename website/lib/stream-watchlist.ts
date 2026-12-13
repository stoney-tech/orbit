import {imagePath,type StreamKind,type StreamTitle} from './stream-catalog';
import type {ProviderMedia} from './manual-media-provider';

export type WatchlistTitle = {
 key:string; type:StreamKind; title:string; year?:number; description?:string;
 tmdbId?:number; poster?:string; backdrop?:string;
};

export function watchlistKey(key:unknown): key is string {
 return typeof key === 'string' && /^(?:tmdb:(?:movie|tv):[1-9][0-9]{0,9}|manual:[a-z][a-z0-9-]{0,39}:(?:movie|tv):[A-Za-z0-9._:-]{1,120})$/.test(key);
}

export function parseWatchlistTitle(value:unknown):WatchlistTitle | undefined {
 if (!value || typeof value !== 'object') return;
 const input = value as Record<string,unknown>;
 const {key,title,type} = input;
 if (!watchlistKey(key) || typeof title !== 'string' || !title.trim() || title.length > 240 ||
     (type !== 'movie' && type !== 'tv') || key.split(':')[key.startsWith('tmdb:') ? 1 : 2] !== type) return;
 return {key,title:title.trim(),type,
  tmdbId:key.startsWith('tmdb:') ? Number(key.split(':')[2]) : undefined,
  poster:key.startsWith('tmdb:') ? imagePath(input.poster) ?? undefined : undefined,
  backdrop:key.startsWith('tmdb:') ? imagePath(input.backdrop) ?? undefined : undefined,
  description:typeof input.description === 'string' ? input.description.slice(0,2700) : undefined,
  year:typeof input.year === 'number' && Number.isInteger(input.year) && input.year >= 1000 && input.year <= 9999 ? input.year : undefined,
 };
}

export function watchlistFromTitle(value:StreamTitle | ProviderMedia):WatchlistTitle {
 if ('externalId' in value) return {
  key:'manual:' + value.key,type:value.type,title:value.title,description:value.description,
  year:value.releaseDate ? Number(value.releaseDate.slice(0,4)) : undefined,
 };
 return {key:'tmdb:' + value.type + ':' + value.id,type:value.type,title:value.title,tmdbId:value.id,
  poster:value.poster ?? undefined,backdrop:value.backdrop ?? undefined,description:value.description,year:value.year};
}
