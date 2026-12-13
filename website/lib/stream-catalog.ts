export type StreamKind = 'movie' | 'tv';
export type StreamTitle = {
 id:number; type:StreamKind; title:string; poster:string|null; rating:number|null; genres:number[];
 year?:number; backdrop?:string|null; description?:string; originalTitle?:string; countries?:string[]; popularity?:number;
};

export const titleKey = ({id,type}:StreamTitle) => type + ':' + id;

export function imagePath(value:unknown) {
 return typeof value === 'string' && /^\/[a-z0-9_-]+\.(?:jpe?g|png|webp)$/i.test(value) ? value : null;
}

export function titleBackdrop(backdrops:unknown, fallback:unknown) {
 if (Array.isArray(backdrops)) {
  for (const backdrop of backdrops.slice(0,60)) {
   if (backdrop?.iso_639_1 !== null) continue;
   const path = imagePath(backdrop.file_path);
   if (path) return path;
  }
 }
 return imagePath(fallback);
}

export function normalizeTitles(value:unknown,type:StreamKind) {
 if (!Array.isArray(value)) throw Error('Invalid catalog response');
 const titles = new Map<number,StreamTitle>();
 for (const entry of value.slice(0,40)) {
  if (!entry || typeof entry !== 'object') continue;
  const id = entry.id;
  const rawTitle = type === 'movie' ? entry.title : entry.name;
  if (!Number.isSafeInteger(id) || id < 1 || id > 9_999_999_999 || entry.adult === true ||
      typeof rawTitle !== 'string' || !rawTitle.trim() || titles.has(id)) continue;
  const date = type === 'movie' ? entry.release_date : entry.first_air_date;
  const original = type === 'movie' ? entry.original_title : entry.original_name;
  titles.set(id,{
   id,type,title:rawTitle.trim().slice(0,240), poster:imagePath(entry.poster_path), backdrop:imagePath(entry.backdrop_path),
   originalTitle:typeof original === 'string' ? original.slice(0,240) : undefined,
   description:typeof entry.overview === 'string' ? entry.overview.slice(0,2600) : '',
   year:typeof date === 'string' && /^[1-9]\d{3}-\d{2}-\d{2}$/.test(date) ? Number(date.slice(0,4)) : undefined,
   popularity:typeof entry.popularity === 'number' && Number.isFinite(entry.popularity) ? entry.popularity : undefined,
   rating:typeof entry.vote_average === 'number' && entry.vote_average > 0 && entry.vote_average <= 10 ? entry.vote_average : null,
   genres:Array.isArray(entry.genre_ids) ? entry.genre_ids.filter((value:unknown) => Number.isSafeInteger(value)).slice(0,25) : [],
   countries:Array.isArray(entry.origin_country) ? entry.origin_country.filter((value:unknown) => typeof value === 'string' && /^[A-Z]{2}$/.test(value)).slice(0,20) : undefined,
  });
 }
 return [...titles.values()];
}

export function normalizeWeeklyTrending(value:unknown):StreamTitle[] {
 if (!Array.isArray(value)) throw Error('Invalid trending response');
 const titles = new Map<string,StreamTitle>();
 for (const entry of value.slice(0,40)) {
  if (entry?.media_type !== 'movie' && entry?.media_type !== 'tv') continue;
  const [item] = normalizeTitles([entry],entry.media_type);
  if (item && !titles.has(titleKey(item))) titles.set(titleKey(item),item);
 }
 return [...titles.values()];
}

export type UpcomingSeries = StreamTitle & {premiereDate:string};
export type RankedSpotlight = {cast:string[]; trailer?:string};

export function normalizeRankedSpotlight(body:unknown):RankedSpotlight {
 const payload = body as {credits?:{cast?:unknown};videos?:{results?:unknown}} | null;
 const cast = Array.isArray(payload?.credits?.cast) ? [...new Set(payload.credits.cast.slice(0,12).flatMap(entry => {
  const name = typeof entry?.name === 'string' ? entry.name.trim().slice(0,100) : '';
  return name ? [name] : [];
 }))].slice(0,3) : [];
 const videos = payload?.videos?.results;
 const trailer = Array.isArray(videos) ? videos.slice(0,60).find(entry =>
  entry?.site === 'YouTube' && entry.type === 'Trailer' && entry.official === true &&
  typeof entry.key === 'string' && /^[a-zA-Z0-9_-]{11}$/.test(entry.key)) : undefined;
 return {cast,trailer:trailer ? 'https://www.youtube.com/watch?v=' + trailer.key : undefined};
}

export function upcomingPremiereWindow(now:Date) {
 const date = new Date(now);
 date.setUTCDate(date.getUTCDate() + 1);
 const from = date.toISOString().slice(0,10);
 date.setUTCDate(date.getUTCDate() + 29);
 return {from,through:date.toISOString().slice(0,10)};
}

export function normalizeUpcomingSeries(value:unknown,window:ReturnType<typeof upcomingPremiereWindow>):UpcomingSeries[] {
 if (!Array.isArray(value)) throw Error('Invalid upcoming series response');
 const titles = new Map<string,UpcomingSeries>();
 for (const entry of value.slice(0,40)) {
  const date = entry?.first_air_date;
  if (typeof date !== 'string' || !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(date) ||
      date < window.from || date > window.through) continue;
  const parsed = new Date(date);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0,10) !== date) continue;
  const [item] = normalizeTitles([entry],'tv');
  if (item && !titles.has(titleKey(item))) titles.set(titleKey(item),{...item,premiereDate:date});
 }
 return [...titles.values()].sort((left,right) => left.premiereDate.localeCompare(right.premiereDate));
}

const simplify = (value:string) => value.toLowerCase().normalize('NFD').replace(/\p{M}/gu,'').replace(/[^\p{L}\p{N}]+/gu,' ').trim();

function withinOneEdit(left:string,right:string) {
 if (Math.abs(left.length - right.length) > 1) return false;
 if (left.length > right.length) return withinOneEdit(right,left);
 let edits = 0;
 for (let i=0, j=0; i<left.length; i++,j++) {
  if (left[i] === right[j]) continue;
  if (++edits > 1) return false;
  if (left.length !== right.length) i--;
  else if (left[i] === right[j+1] && left[i+1] === right[j]) {i++;j++;}
 }
 return true;
}

export function titleRelevance(title:string, query:string) {
 const name = simplify(title);
 const needle = simplify(query);
 if (!needle) return 0;
 if (name === needle) return 3;
 if (name.includes(needle)) return 2;
 const words = name.split(' ');
 return needle.split(' ').every(word => words.some(value => value.startsWith(word) ||
  (word.length >= 4 && withinOneEdit(word,value)))) ? 1 : 0;
}

export function relatedTitles(items:StreamTitle[], seeds:StreamTitle[], limit=10) {
 const keys = new Set(seeds.map(titleKey));
 const genres = new Set(seeds.flatMap(item => item.genres));
 const ranked = items.map(item => ({item,score:item.genres.filter(genre => genres.has(genre)).length}));
 return ranked.filter(({item,score}) => score > 0 && !keys.has(titleKey(item)))
  .sort((a,b) => b.score-a.score || (b.item.rating ?? 0)-(a.item.rating ?? 0) || titleKey(a.item).localeCompare(titleKey(b.item)))
  .slice(0,limit).map(({item}) => item);
}

export type RegionalAvailability = {region:string;link?:string;offers:{type:string;providers:string[]}[]};
const offerLabels = [['flatrate','Subscription'],['free','Free'],['ads','Free with ads'],['rent','Rent'],['buy','Buy']] as const;

export function normalizeAvailability(value:unknown):RegionalAvailability[] {
 if (!value || typeof value !== 'object' || Array.isArray(value)) return [];
 return Object.entries(value).flatMap(([region,entry]) => {
  if (!/^[A-Z]{2}$/.test(region) || !entry || typeof entry !== 'object' || Array.isArray(entry)) return [];
  const result = entry as Record<string,unknown>;
  const offers = offerLabels.flatMap(([key,type]) => {
   const providers = result[key];
   if (!Array.isArray(providers)) return [];
   const labels = [...new Set(providers.slice(0,50).flatMap(provider => {
    const name = provider && typeof provider.provider_name === 'string' ? provider.provider_name.trim() : '';
    return name ? [name.slice(0,100)] : [];
   }))];
   return labels.length ? [{type,providers:labels}] : [];
  });
  if (!offers.length) return [];
  const url = typeof result.link === 'string' ? URL.parse(result.link) : null;
  const link = url?.protocol === 'https:' && url.hostname === 'www.themoviedb.org' && !url.port &&
   !url.username && !url.password && /^\/(?:movie|tv)\/[a-z0-9-]+\/watch\/?$/i.test(url.pathname) ? url.href : undefined;
  return [{region,link,offers}];
 }).sort((a,b) => a.region.localeCompare(b.region));
}
