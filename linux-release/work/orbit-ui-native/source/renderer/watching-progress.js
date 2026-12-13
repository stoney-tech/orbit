function withSyncedWatching(entries, records, titles) {
 const byAlias = new Map();
 const aliases = (imdb, tmdb, season, episode) => {
  const suffix = episode ? ':' + season + ':' + episode : '';
  return [imdb && 'imdb:' + imdb + suffix, tmdb && 'tmdb:' + tmdb + suffix].filter(Boolean);
 };
 for (const record of records) {
  const {imdb, tmdb, season, episode} = record.identity;
  for (const alias of aliases(imdb, tmdb, season, episode)) byAlias.set(alias, record);
 }
 const found = new Set();
 const asProgress = record => record.status === 'unwatched' ? null : {
  position: record.status === 'watched' ? record.duration / 1000 : record.position / 1000,
  duration: record.duration / 1000, updated: record.updated, completed: record.status === 'watched',
 };
 const merged = entries.map(item => {
  const record = aliases(item.imdbId, item.tmdbId, item.season, item.episode)
   .map(alias => byAlias.get(alias)).filter(Boolean).sort((a,b) => b.revision - a.revision)[0];
  if (!record) return item;
  found.add(record.key);
  return {...item, progress:asProgress(record), watching:true};
 });
 for (const record of records) {
  if (found.has(record.key) || record.status === 'unwatched') continue;
  const {imdb, tmdb, kind, title, season, episode} = record.identity;
  const id = imdb || 'tmdb-' + kind + '-' + tmdb;
  const existing = titles.get(id);
  merged.push({...existing,id,imdbId:imdb,tmdbId:tmdb,type:kind === 'episode' ? 'tv' : 'movie',
   title:existing?.title || title || 'Saved video',external:true,season,episode,
   progress:asProgress(record),watching:true});
 }
 return merged;
}

function mergeWatchingChanges(snapshot, changes) {
 const next = new Map(snapshot.map(record => [record.key, record]));
 for (const item of changes) {
  if ((next.get(item.key)?.revision ?? 0) > item.revision) continue;
  for (const key of item.supersedes || []) next.delete(key);
  next.set(item.key, item);
 }
 return [...next.values()].sort((a,b) => b.revision - a.revision).slice(0,200);
}

function withSyncedWatchlist(titles, saved, isSaved, section) {
 const cards = titles.filter(isSaved);
 const keys = new Set(cards.map(item => item.imdbId || item.id));
 for (const item of saved) {
  if ((section === 'Movies' && item.type !== 'movie') || (section === 'TV Shows' && item.type !== 'tv')) continue;
  const key = item.imdbId || item.id;
  if (!keys.has(key)) { cards.push(item); keys.add(key); }
 }
 return cards;
}
