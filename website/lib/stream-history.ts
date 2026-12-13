export type StreamHistoryItem = {
 id: string;
 catalogKey?: string | null;
 position: number;
 duration: number;
 updatedAt: number;
 dismissed?: number;
};

export function streamHistoryGroup(item: StreamHistoryItem, aliases?: ReadonlyMap<string,string>): string {
 const episode = parseStreamEpisode(item.catalogKey);
 return episode ? `tmdb:tv:${episode.series}` : item.catalogKey ? aliases?.get(item.catalogKey) ?? item.catalogKey : item.id;
}

export function parseStreamEpisode(key?: string | null) {
 const match = key?.match(/^tmdb:tv:([0-9]+):([0-9]+):([0-9]+)$/);
 return match ? {series: match[1], season: Number(match[2]), number: Number(match[3])} : undefined;
}

export function streamItemCompleted(item: StreamHistoryItem) {
 return item.duration > 0 && item.position > 0 && item.position >= item.duration;
}

function latestActivities<T extends StreamHistoryItem>(items: readonly T[], aliases?:ReadonlyMap<string,string>) {
 const groups = new Map<string,T>();
 for (const item of [...items].sort((a,b) => b.updatedAt-a.updatedAt || a.id.localeCompare(b.id))) {
  const group = streamHistoryGroup(item,aliases);
  if (item.position > 0 && !groups.has(group)) groups.set(group,item);
 }
 return groups.values();
}

function followingSeason(episode: NonNullable<ReturnType<typeof parseStreamEpisode>>) {
 if (episode.season < 1 || episode.season >= 999 || episode.number < 1 || !/^[1-9][0-9]{0,9}$/.test(episode.series)) return;
 return `tmdb:tv:${episode.series}:${episode.season + 1}:1`;
}

export function nextSavedEpisode<T extends StreamHistoryItem>(
 current: T, items: readonly T[], verifiedBoundaries: ReadonlySet<string>, unwatchedOnly = false,
) {
 const episode = parseStreamEpisode(current.catalogKey);
 if (!episode) return;
 const sameSeason = `tmdb:tv:${episode.series}:${episode.season}:${episode.number + 1}`;
 const next = items.find(item => item.catalogKey === sameSeason);
 if (next) return !unwatchedOnly || !streamItemCompleted(next) ? next : undefined;
 if (!current.catalogKey || !verifiedBoundaries.has(current.catalogKey)) return;
 const successor = followingSeason(episode);
 if (!successor) return;
 return items.find(item => item.catalogKey === successor && (!unwatchedOnly || !streamItemCompleted(item)));
}

export function seasonBoundaryCandidates<T extends StreamHistoryItem>(items: readonly T[], active?: T) {
 const candidates = new Set<string>();
 const completed = [...latestActivities(items)].filter(item => !item.dismissed && streamItemCompleted(item));
 const index = new Set(items.map(item => item.catalogKey));
 for (const current of active ? [active,...completed] : completed) {
  const episode = parseStreamEpisode(current.catalogKey);
  if (!episode || !current.catalogKey || index.has(`tmdb:tv:${episode.series}:${episode.season}:${episode.number + 1}`)) continue;
  const successor = followingSeason(episode);
  if (successor && index.has(successor)) candidates.add(current.catalogKey);
  if (candidates.size >= 6) break;
 }
 return [...candidates];
}

export function verifySeasonBoundary(
 key: string, seasons: readonly {number:number;count:number}[], currentEpisodes: readonly {number:number}[],
 nextEpisodes: readonly {number:number;date?:string | null}[], today: string,
) {
 const current = parseStreamEpisode(key);
 if (!current || !followingSeason(current)) return false;
 const ending = seasons.filter(season => season?.number === current.season);
 const starting = seasons.filter(season => season?.number === current.season + 1);
 if (ending.length !== 1 || ending[0].count !== current.number || starting.length !== 1 ||
     !Number.isSafeInteger(starting[0].count) || starting[0].count < 1) return false;
 const numbers = new Set(currentEpisodes.map(episode => episode?.number));
 if (numbers.size !== current.number || [...numbers].some(number => !Number.isSafeInteger(number) || number < 1 || number > current.number)) return false;
 const firstEpisodes = nextEpisodes.filter(episode => episode?.number === 1);
 if (firstEpisodes.length !== 1) return false;
 const release = firstEpisodes[0].date;
 if (!release || !/^\d{4}-\d{2}-\d{2}$/.test(release) || release > today) return false;
 const timestamp = Date.parse(release);
 return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0,10) === release;
}

export function continueWatching<T extends StreamHistoryItem>(items: readonly T[], verifiedBoundaries: ReadonlySet<string> = new Set(), aliases?:ReadonlyMap<string,string>) {
 const cards: {item:T; latest:T; nextEpisode:boolean}[] = [];
 for (const latest of latestActivities(items,aliases)) {
  if (latest.dismissed) continue;
  if (!streamItemCompleted(latest)) {
   cards.push({item:latest,latest,nextEpisode:false});
   continue;
  }
  const next = nextSavedEpisode(latest,items,verifiedBoundaries,true);
  if (next) cards.push({item:next,latest,nextEpisode:true});
 }
 return cards;
}
