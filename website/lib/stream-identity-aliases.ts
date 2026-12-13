import {normalizeStreamImdbId} from './stream-media-identity';
import {parseWatchlistTitle,watchlistKey,type WatchlistTitle} from './stream-watchlist';

export type IdentityAlias = {aliasKey:string; imdbId:string; title:WatchlistTitle};

export function parseIdentityAlias(value:unknown):IdentityAlias|undefined {
 if (!value || typeof value !== 'object') return;
 const {aliasKey,imdbId:claim,title:metadata} = value as Record<string,unknown>;
 const imdbId = normalizeStreamImdbId(claim);
 const title = parseWatchlistTitle(metadata);
 if (!watchlistKey(aliasKey) || !aliasKey.startsWith('manual:') || !imdbId ||
     !title?.tmdbId || aliasKey.split(':')[2] !== title.type) return;
 return {aliasKey,imdbId,title};
}

/** Alias keys remain reversible. Existing source and history rows keep their original keys. */
export function equivalentIdentityKeys(key:string,aliases:readonly IdentityAlias[]) {
 const canonical = aliases.find(entry => entry.aliasKey === key)?.title.key ?? key;
 return [...new Set([canonical,key,...aliases.flatMap(entry => entry.title.key === canonical ? [entry.aliasKey] : [])])];
}

export function presentAliasedWatchlist(items:readonly WatchlistTitle[],aliases:readonly IdentityAlias[]) {
 const presented = new Map<string,WatchlistTitle>();
 const canonical = new Map(aliases.map(entry => [entry.aliasKey,entry.title]));
 for (const item of items) {
  const title = canonical.get(item.key) ?? item;
  if (!presented.has(title.key)) presented.set(title.key,title);
 }
 return [...presented.values()];
}
