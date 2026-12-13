export type HomeRow = {
 id:string;
 title:string;
 enabled:boolean;
 provider:string;
 type:'all'|'movie'|'tv';
 year:number|null;
 genreId:number|null;
 sort:'provider'|'title'|'newest'|'rating';
 limit:number;
 layout:'poster'|'landscape';
};

export type HomeLayout = {version:1;automatic:boolean;rows:HomeRow[];preferredGenres?:number[];hideCompleted?:boolean};
type RowItem = {key:string;provider:string;title:string;type:'movie'|'tv';year?:number;genres?:number[];rating?:number|null};

export const defaultHomeLayout:HomeLayout = {version:1,automatic:true,rows:[]};
export const homeLayoutKey = 'orbit-stream-home-layout-v1';
export const homeLayoutEvent = 'orbit-stream-home-layout-change';
const maxRows = 12;

function rowRecord(value:unknown):HomeRow | undefined {
 if (!value || typeof value !== 'object') return;
 const row = value as Record<string,unknown>;
 if (typeof row.id !== 'string' || !/^[a-z0-9-]{1,48}$/.test(row.id)) return;
 const title = typeof row.title === 'string' ? row.title.trim().slice(0,80) : '';
 if (!title) return;
 return {
  id:row.id,title,enabled:row.enabled !== false,
  provider:typeof row.provider === 'string' && /^(?:all|tmdb|manual:[a-z][a-z0-9-]{0,39})$/.test(row.provider) ? row.provider : 'all',
  type:row.type === 'movie' || row.type === 'tv' ? row.type : 'all',
  year:typeof row.year === 'number' && Number.isInteger(row.year) && row.year >= 1000 && row.year <= 9999 ? row.year : null,
  genreId:typeof row.genreId === 'number' && Number.isSafeInteger(row.genreId) && row.genreId > 0 ? row.genreId : null,
  sort:row.sort === 'title' || row.sort === 'newest' || row.sort === 'rating' ? row.sort : 'provider',
  limit:typeof row.limit === 'number' && Number.isInteger(row.limit) ? Math.min(30,Math.max(1,row.limit)) : 12,
  layout:row.layout === 'landscape' ? 'landscape' : 'poster',
 };
}

export function normalizeHomeLayout(value:unknown):HomeLayout {
 if (!value || typeof value !== 'object') return defaultHomeLayout;
 const saved = value as Record<string,unknown>;
 if (saved.version !== 1 || !Array.isArray(saved.rows)) return defaultHomeLayout;
 const byId = new Map<string,HomeRow>();
 for (const entry of saved.rows.slice(0,maxRows)) {
  const row = rowRecord(entry);
  if (row && !byId.has(row.id)) byId.set(row.id,row);
 }
 const genres = Array.isArray(saved.preferredGenres) ?
  [...new Set(saved.preferredGenres.filter(value => typeof value === 'number' && Number.isSafeInteger(value) && value > 0))].slice(0,12) : [];
 return {version:1,automatic:saved.automatic !== false,rows:[...byId.values()],preferredGenres:genres,hideCompleted:saved.hideCompleted !== false};
}

export function selectHomeRowItems<T extends RowItem>(items:readonly T[],row:HomeRow):T[] {
 const matched = new Map<string,T>();
 for (const item of items) {
  if ((row.provider !== 'all' && item.provider !== row.provider) ||
      (row.type !== 'all' && item.type !== row.type) ||
      (row.year !== null && item.year !== row.year) ||
      (row.genreId !== null && (item.provider !== 'tmdb' || !item.genres?.includes(row.genreId)))) continue;
  if (!matched.has(item.key)) matched.set(item.key,item);
 }
 const result = [...matched.values()];
 const byTitle = (a:T,b:T) => a.title.localeCompare(b.title) || a.key.localeCompare(b.key);
 if (row.sort === 'title') result.sort(byTitle);
 if (row.sort === 'newest') result.sort((a,b) => (b.year ?? 0)-(a.year ?? 0) || byTitle(a,b));
 if (row.sort === 'rating') result.sort((a,b) => (b.rating ?? -1)-(a.rating ?? -1) || byTitle(a,b));
 return result.slice(0,row.limit);
}

export function storedHomeLayout() {
 try {return normalizeHomeLayout(JSON.parse(localStorage.getItem(homeLayoutKey) ?? 'null'));}
 catch {return defaultHomeLayout;}
}

export function saveHomeLayout(layout:HomeLayout) {
 const accepted = normalizeHomeLayout(layout);
 localStorage.setItem(homeLayoutKey,JSON.stringify(accepted));
 window.dispatchEvent(new Event(homeLayoutEvent));
 return accepted;
}

export function observeHomeLayout(update:()=>void) {
 const storage = (event:StorageEvent) => {if (!event.key || event.key === homeLayoutKey) update();};
 window.addEventListener('storage',storage);
 window.addEventListener(homeLayoutEvent,update);
 return () => {
  window.removeEventListener('storage',storage);
  window.removeEventListener(homeLayoutEvent,update);
 };
}

export function newHomeRow():HomeRow {
 return {id:crypto.randomUUID(),title:'New row',enabled:true,provider:'all',type:'all',year:null,genreId:null,sort:'provider',limit:12,layout:'poster'};
}
