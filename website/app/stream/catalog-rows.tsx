'use client';

import BrowserSessionLink from '../settings/browser-session-link';
import {interfaceChangeEvent,readInterfaceMode} from '../interface-preferences';
import {useEffect, useRef, useState, type KeyboardEvent, type ReactNode} from 'react';
import {ArrowLeft, Bookmark, Clapperboard, Download, Grid2X2, House, Info, Pause, Play, Search, Settings, Tv, X} from 'lucide-react';
import {relatedTitles, titleKey, titleRelevance, type RankedSpotlight, type StreamKind, type StreamTitle as Title, type UpcomingSeries} from '../../lib/stream-catalog';
import TitleDetails from './title-details';
import TitleAvailability from './title-availability';
import ImdbLookup from './imdb-lookup';
import {useBrowserMediaCatalog} from './use-browser-media-catalog';
import {defaultHomeLayout,observeHomeLayout,selectHomeRowItems,storedHomeLayout} from '../../lib/stream-home-rows';
import {normalizeStreamImdbId} from '../../lib/stream-media-identity';
import {equivalentIdentityKeys,presentAliasedWatchlist,type IdentityAlias} from '../../lib/stream-identity-aliases';
import {rankForYou} from '../../lib/stream-recommendations';
import type {ProviderMedia} from '../../lib/manual-media-provider';
import type {StreamPlaybackLookup} from '../../lib/stream-playback-lookup';
import {watchlistFromTitle,type WatchlistTitle} from '../../lib/stream-watchlist';
import {recordStartupDestination,startupDestinations,startupRouteDestination} from '../startup-preferences';

type Section = 'all' | StreamKind;
type SearchMode = 'titles' | 'imdb';
type Genre = {id:number;name:string;type:StreamKind};
type Catalog = {movies:Title[]; shows:Title[]; error?:string; partial?:boolean; notConfigured?:boolean};
type SearchResponse = {items:Title[]; more?:boolean; partial?:boolean; error?:string};
type LocalVideo = {id:string;title:string;catalogKey?:string|null;onPlay:()=>void};
const tabs = [['movie','Movies',Clapperboard],['tv','TV Shows',Tv]] as const;
const emptySearch:SearchResponse = {items:[]};
const image = (path:string, size:string) => 'https://image.tmdb.org/t/p/' + size + path;
const premiereDateLabel = new Intl.DateTimeFormat(undefined,{month:'short',day:'numeric',timeZone:'UTC'});

export default function CatalogRows({signedIn,searching,setSearching,onSource,sourceFeedback,onClearSourceFeedback,playbackPending,hasSource,continueWatching,historyOverlay,watchLaterOpen:watchlistOpen,setWatchLaterOpen:setWatchlistOpen,libraryTools,setupAction,localVideos,watchedKeys,completedKeys=[],getSource,onDirectPlay,onAliasesChange,openDownloads,resumeSeason}:{
 signedIn:boolean; searching:boolean; setSearching:(searching:boolean)=>void; onAliasesChange?:(aliases:IdentityAlias[])=>void;
 onSource:(title:string,key:string,lookup?:StreamPlaybackLookup)=>Promise<boolean>; hasSource:(key:string)=>boolean;
 sourceFeedback:(closeDetails?:()=>void)=>ReactNode; onClearSourceFeedback:()=>void; playbackPending:boolean;
 continueWatching:(artwork:(key:string)=>string|undefined)=>ReactNode;
 historyOverlay:(artwork:(key:string)=>string|undefined)=>ReactNode;
 watchLaterOpen:boolean; setWatchLaterOpen:(open:boolean)=>void;
 libraryTools:ReactNode; setupAction?:ReactNode;
 openDownloads?:()=>void; resumeSeason?:(seriesId:number)=>number|undefined;
 localVideos:LocalVideo[]; watchedKeys:string[]; completedKeys?:string[]; getSource:(key:string)=>{position:number;duration:number;updatedAt?:number}|undefined; onDirectPlay:(title:string,url:string)=>void;
}) {
 const [homeLayout,setHomeLayout] = useState(defaultHomeLayout);
 const [selected,setSelected] = useState<Title>();
 const [identity,setIdentity] = useState<{candidate:string;status:string}>();
 const [aliases,setAliases] = useState<IdentityAlias[]>([]);
 useEffect(() => {onAliasesChange?.(aliases);},[aliases,onAliasesChange]);
 const identityRequest = useRef<AbortController | null>(null);
 const [manualSelection,setManualSelection] = useState<ProviderMedia>();
 const [watchlist,setWatchlist] = useState<WatchlistTitle[]>([]);
 const [listError,setListError] = useState('');
 const [listReady,setListReady] = useState(false);
 const [listBusy,setListBusy] = useState(false);
 const [section,setSection] = useState<Section>('all');
 useEffect(() => {
  const destination = startupRouteDestination(window.location.pathname,window.location.search);
  if (destination === 'movie' || destination === 'tv') setSection(destination);
 },[]);
 const [compactNav,setCompactNav] = useState(false);
 const [tvLayout,setTvLayout] = useState(false);
 const [keyboardNumbers,setKeyboardNumbers] = useState(false);
 const tvKeyboard = useRef<HTMLElement>(null);
 const [genreBrowse,setGenreBrowse] = useState(false);
 const [watchlistQuery,setWatchlistQuery] = useState('');
 const [watchlistSection,setWatchlistSection] = useState<Section>('all');
 const [query,setQuery] = useState('');
 const [imdbQuery,setImdbQuery] = useState('');
 const [searchMode,setSearchMode] = useState<SearchMode>('titles');
 const [search,setSearch] = useState<{key:string;result:SearchResponse}>();
 const [page,setPage] = useState(1);
 const [catalog,setCatalog] = useState<Catalog>();
 const [catalogueRevision,reloadCatalogue] = useState(0);
 const [trending,setTrending] = useState<Title[]>([]);
 const [upcoming,setUpcoming] = useState<UpcomingSeries[]>([]);
 const [spotlight,setSpotlight] = useState<{url:string;data:RankedSpotlight}>();
 const [slide,setSlide] = useState(0);
 const [playSelectedSeries,setPlaySelectedSeries] = useState(false);
 const [paused,setPaused] = useState(false);
 const [interacting,setInteracting] = useState(false);
 const [reducedMotion,setReducedMotion] = useState(false);
 const [year,setYear] = useState('');
 const [genre,setGenre] = useState('');
 const [country,setCountry] = useState('');
 const [genres,setGenres] = useState<Genre[]>([]);
 const [sort,setSort] = useState('default');
 const dialog = useRef<HTMLDialogElement>(null);
 const searchInput = useRef<HTMLInputElement>(null);
 const imdbInput = useRef<HTMLInputElement>(null);
 const virtualKeyboard = useRef<HTMLDialogElement>(null);
 const searchButton = useRef<HTMLButtonElement>(null);
 const returnToSearchButton = useRef(false);
 const searchOriginWasWatchlist = useRef(false);
 const searchScroll = useRef(0);
 const viewedSeasons = useRef(new Map<number,number>());
 const rankingSection = useRef<HTMLElement>(null);
 const startX = useRef(0);
 const text = query.trim();
 const showImdbLookup = searching && searchMode === 'imdb';
 const searchingTitles = searching && !showImdbLookup && text.length >= 2;
 const tvSearch = tvLayout && searching && !showImdbLookup;
 const manual = useBrowserMediaCatalog(searchingTitles ? text : '');
 const activeSection = searching ? 'all' : section;
 const manualTitles = manual.items.filter(item => activeSection === 'all' || activeSection === item.type);
 const searchKey = text;
 const currentSearch = search?.key === searchKey ? search.result : undefined;
 const movies = catalog?.movies ?? [];
 const shows = catalog?.shows ?? [];
 const all = [...new Map([...trending,...movies,...shows].map(item => [titleKey(item),item])).values()];
 const candidates = section === 'all' ? all : all.filter(item => item.type === section);
 const featured = candidates.filter(item => item.backdrop || item.poster).slice(0,5);
 const featuredItem = featured[slide % featured.length];
 const featuredKey = featuredItem && `tmdb:${featuredItem.type}:${featuredItem.id}`;
 const rankedFeature = trending.length >= 10 ? trending[0] : undefined;
 const showRankedFeature = signedIn && section === 'all' && !genreBrowse && !searching && !watchlistOpen && homeLayout.automatic;
 const spotlightUrl = showRankedFeature && rankedFeature ?
  '/api/stream/catalog?feed=spotlight&type=' + rankedFeature.type + '&id=' + rankedFeature.id : undefined;
 const rankedExtra = spotlight?.url === spotlightUrl ? spotlight?.data : undefined;
 const filteredTitles = candidates.filter(item => (!year || item.year === Number(year)) &&
  (!genre || item.genres.includes(Number(genre))) && (!country || item.countries?.includes(country)));
 const genreTiles = genres.flatMap(entry => {
  const item = all.find(item => entry.type === item.type && item.genres.includes(entry.id) && (item.backdrop || item.poster));
  return item ? [{entry,item}] : [];
 }).filter(({entry},index,entries) => entries.findIndex(tile => tile.entry.name === entry.name) === index).slice(0,10);
 const genreOptions = genres.filter(entry => section === entry.type && candidates.some(item => item.genres.includes(entry.id)));
 const countryOptions = [...new Set(candidates.flatMap(item => item.countries ?? []))].sort();
 const displayed = sort === 'rating' ? [...filteredTitles].sort((a,b) => (b.rating ?? -1)-(a.rating ?? -1)) :
  sort === 'title' ? [...filteredTitles].sort((a,b) => a.title.localeCompare(b.title)) : filteredTitles;
 const localMatches = searchingTitles ? localVideos.filter(item => titleRelevance(item.title,text) > 0) : [];
 const searchTitles = new Map<string,Title>();
 for (const item of [...(currentSearch?.items ?? []),...all.filter(item =>
  titleRelevance(item.title,text) > 0 || Boolean(item.originalTitle && titleRelevance(item.originalTitle,text) > 0))]) {
  if (!searchTitles.has(titleKey(item))) searchTitles.set(titleKey(item),item);
 }
 const searchCandidates = [...searchTitles.values()];
 const watched = new Set(watchedKeys);
 const seeds = all.filter(item => watched.has(titleKey(item)));
 const rankedRecommendations = rankForYou(all,{
  watchedKeys,savedKeys:watchlist.filter(item => item.tmdbId).map(item => item.type + ':' + item.tmdbId),
  completedKeys,preferredGenres:homeLayout.preferredGenres ?? [],hideCompleted:homeLayout.hideCompleted !== false,
 },6);
 const recommendations = rankedRecommendations.items;
 const because = seeds.slice(-3).reverse().flatMap(seed => {
  const matches = relatedTitles(all.filter(item => !watched.has(titleKey(item)) &&
   !recommendations.slice(0,6).some(title => titleKey(title) === titleKey(item))),[seed],6);
  return matches.length ? [{seed,matches}] : [];
 });
 const rated = [...all].filter(item => item.rating !== null).sort((a,b) => (b.rating ?? 0)-(a.rating ?? 0)).slice(0,10);
 const customItems = [
  ...all.map(item => ({...item,key:'tmdb:' + titleKey(item),provider:'tmdb',item})),
  ...manualTitles.map(item => ({...item,key:'manual:' + item.key,provider:'manual:' + item.providerId,
   year:item.releaseDate ? Number(item.releaseDate.slice(0,4)) : undefined,item})),
 ];
 useEffect(() => {
  const update = () => setHomeLayout(storedHomeLayout());
  update();
  return observeHomeLayout(update);
 },[]);

 useEffect(() => {
  const media = window.matchMedia('(max-width:899px)');
  const update = () => setCompactNav(media.matches);
  update();
  media.addEventListener('change',update);
  return () => media.removeEventListener('change',update);
 },[]);

 useEffect(() => {
  const media = window.matchMedia('(prefers-reduced-motion: reduce)');
  const update = () => setReducedMotion(media.matches || document.documentElement.dataset.motion === 'false');
  update();
  media.addEventListener('change',update);
  window.addEventListener('orbit-liquid-preview',update);
  return () => {
   media.removeEventListener('change',update);
   window.removeEventListener('orbit-liquid-preview',update);
  };
 },[]);

 function open(item:Title, playSeries=false) {
  onClearSourceFeedback();
  identityRequest.current?.abort();
  setManualSelection(undefined);
  setSelected(item);
  setPlaySelectedSeries(playSeries);
  if (!dialog.current?.open) dialog.current?.showModal();
  dialog.current?.scrollTo(0,0);
 }

 function openManual(item:ProviderMedia) {
  onClearSourceFeedback();
  identityRequest.current?.abort();
  setIdentity(undefined);
  setSelected(undefined);
  setManualSelection(item);
  if (!dialog.current?.open) dialog.current?.showModal();
  dialog.current?.scrollTo(0,0);
 }


 function titleFromWatchlist(item:WatchlistTitle):Title {
  return {...item,id:item.tmdbId!,poster:item.poster ?? null,rating:null,genres:[]};
 }

 const manualKey = manualSelection ? 'manual:' + manualSelection.key : '';
 const manualAlias = aliases.find(alias => alias.aliasKey === manualKey);
 const manualImdbId = normalizeStreamImdbId(manualSelection?.imdbId);
 const conflictingAlias = Boolean(manualAlias && manualImdbId && manualAlias.imdbId !== manualImdbId);
 const verifiedTitle = manualAlias && !conflictingAlias ? manualAlias.title : undefined;
 const manualYear = manualSelection?.releaseDate?.slice(0,4);
 const displayedWatchlist = presentAliasedWatchlist(watchlist,aliases);
 const matchingWatchlist = displayedWatchlist.filter(item => (watchlistSection === 'all' || item.type === watchlistSection) &&
  (!watchlistQuery.trim() || titleRelevance(item.title,watchlistQuery) > 0));
 const linkedKeys = (key:string) => equivalentIdentityKeys(key,aliases);
 function savedSourceKey(key:string) {
  return linkedKeys(key).flatMap(candidate => hasSource(candidate) ?
   [{candidate,updated:getSource(candidate)?.updatedAt ?? 0}] : [])
   .sort((a,b) => b.updated-a.updated)[0]?.candidate;
 }
 const hasLinkedSource = (key:string) => Boolean(savedSourceKey(key));
 const featuredCanPlay = signedIn && !!featuredItem;
 const getLinkedSource = (key:string) => {
  const source = savedSourceKey(key);
  return source ? getSource(source) : undefined;
 };
 function openSource(title:string,key:string,lookup?:StreamPlaybackLookup) {
  return onSource(title,savedSourceKey(key) ?? linkedKeys(key)[0],lookup);
 }

 async function playFromDetails(title:string,key:string,lookup?:StreamPlaybackLookup) {
  if (!playbackPending && await openSource(title,key,lookup)) dialog.current?.close();
 }

 function artworkForKey(key:string) {
  const item = all.find(title => 'tmdb:' + titleKey(title) === key);
  const path = item?.backdrop ?? item?.poster;
  return path ? image(path,'w780') : undefined;
 }

 function openSaved(item:WatchlistTitle) {
  if (item.tmdbId) {
   open(titleFromWatchlist(item));
   return;
  }
  const key = item.key.slice('manual:'.length);
  const [providerId,,...external] = key.split(':');
  openManual({...item,key,providerId,externalId:external.join(':'),releaseDate:item.year ? String(item.year) : undefined});
 }

 async function changeWatchlist(item:WatchlistTitle) {
  if (listBusy || !listReady) return;
  const keys = linkedKeys(item.key);
  const removed = watchlist.filter(saved => keys.includes(saved.key));
  setListBusy(true);
  setListError('');
  const update = (method:string,data:object) => fetch('/api/stream/watchlist',{
   method,headers:{'Content-Type':'application/json'},body:JSON.stringify(data),
  });
  try {
   if (removed.length) {
    const results = await Promise.allSettled(removed.map(saved => update('DELETE',{key:saved.key})));
    const deleted = new Set(removed.filter((_,index) => results[index]?.status === 'fulfilled' && results[index].value.ok).map(saved => saved.key));
    setWatchlist(previous => previous.filter(saved => !deleted.has(saved.key)));
    if (deleted.size !== removed.length) throw Error();
   } else {
    const response = await update('PUT',item);
    if (!response.ok) throw Error();
    setWatchlist(previous => [item,...previous]);
   }
  } catch {
   setListError('Could not update your watchlist. Try again.');
  } finally {
   setListBusy(false);
  }
 }

 async function verifyTitle(candidate:ProviderMedia) {
  if (!candidate.imdbId) return;
  identityRequest.current?.abort();
  const controller = new AbortController();
  identityRequest.current = controller;
  setIdentity({candidate:candidate.key,status:'Checking IMDb identity…'});
  try {
   const response = await fetch('/api/stream/identity',{
    method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({aliasKey:'manual:' + candidate.key,imdbId:candidate.imdbId}),
    signal:controller.signal,
   });
   const data = await response.json().catch(() => ({})) as {alias?:IdentityAlias;error?:string};
   if (controller.signal.aborted) return;
   if (!response.ok || !data.alias) throw Error(data.error || 'Could not verify this identity. Try again.');
   const alias = data.alias;
   setAliases(previous => [alias,...previous.filter(entry => entry.aliasKey !== alias.aliasKey)]);
   setIdentity({candidate:candidate.key,status:'IMDb identity verified and saved to your account.'});
  } catch (error) {
   if (!controller.signal.aborted) setIdentity({candidate:candidate.key,status:error instanceof Error ? error.message : 'Could not verify this identity. Try again.'});
  }
 }

 function rememberStreamView(destination:'stream'|'movie'|'tv'|'watchlist') {
  const url = new URL(window.location.href);
  const view = new URL(startupDestinations[destination].href,url).searchParams.get('view');
  if (view) url.searchParams.set('view',view);
  else url.searchParams.delete('view');
  url.searchParams.delete('lookup');
  if (url.href !== window.location.href) window.history.replaceState(window.history.state,'',url);
  recordStartupDestination(destination);
 }

 function selectSection(value:Section) {
  rememberStreamView(value === 'all' ? 'stream' : value);
  setWatchlistOpen(false);
  setSearching(false);
  setGenreBrowse(false);
  setSection(value);
  setPage(1);
  if (section !== value) {
   setSlide(0);
   setYear('');
   setGenre('');
   setCountry('');
   setSort('default');
  }
  window.scrollTo({top:0,behavior:'instant'});
 }

 function openWatchlist() {
  rememberStreamView('watchlist');
  setWatchlistOpen(true);
  setSearching(false);
  window.scrollTo({top:0,behavior:'instant'});
 }

 function openGenreBrowser() {
  selectSection('all');
  setGenreBrowse(true);
 }

 function beginSearch(mode:SearchMode = 'titles') {
  if (!searching) {
   searchScroll.current = window.scrollY;
   searchOriginWasWatchlist.current = watchlistOpen;
   window.scrollTo({top:0,behavior:'instant'});
  }
  setWatchlistOpen(false);
  setSearchMode(mode);
  setSearching(true);
 }

 function toggleSearch() {
  if (searching) {
   setSearching(false);
   setWatchlistOpen(searchOriginWasWatchlist.current);
   returnToSearchButton.current = true;
  } else beginSearch();
 }

 useEffect(() => {
  if (searching) (showImdbLookup ? imdbInput : searchInput).current?.focus();
  else if (returnToSearchButton.current) {
   returnToSearchButton.current = false;
   window.scrollTo({top:searchScroll.current,behavior:'instant'});
   searchButton.current?.focus({preventScroll:true});
  }
 },[searching,showImdbLookup]);

 useEffect(() => {
  if (new URLSearchParams(window.location.search).get('lookup') === 'imdb') {
   setWatchlistOpen(false);
   setSearchMode('imdb');
   setSearching(true);
  }
 },[]);

 useEffect(() => {
  const wide = window.matchMedia('(min-width:900px)');
  const update = () => setTvLayout(wide.matches && readInterfaceMode() === 'tv');
  update();
  wide.addEventListener('change',update);
  window.addEventListener(interfaceChangeEvent,update);
  return () => {
   wide.removeEventListener('change',update);
   window.removeEventListener(interfaceChangeEvent,update);
  };
 },[]);

 function editKeyboardInput(edit:(value:string)=>string) {
  if (showImdbLookup) setImdbQuery(edit);
  else {setQuery(edit);setPage(1);}
 }

 useEffect(() => {
  const openSearch = () => {beginSearch();searchInput.current?.focus();};
  const openKeyboard = () => {
   if (tvSearch && tvKeyboard.current) {tvKeyboard.current.querySelector<HTMLButtonElement>('button')?.focus();return;}
   const keyboard = virtualKeyboard.current;
   if (keyboard && !keyboard.open) keyboard.showModal();
  };
  const back = () => {if (searching) toggleSearch();};
  window.addEventListener('orbit-stream-search',openSearch);
  window.addEventListener('orbit-stream-keyboard',openKeyboard);
  window.addEventListener('orbit-stream-back',back);
  return () => {
   window.removeEventListener('orbit-stream-search',openSearch);
   window.removeEventListener('orbit-stream-keyboard',openKeyboard);
   window.removeEventListener('orbit-stream-back',back);
  };
 },[searching,section,watchlistOpen,genreBrowse,tvSearch]);

 useEffect(() => {
  if (!signedIn) return;
  const controller = new AbortController();
  void fetch('/api/stream/identity',{signal:controller.signal}).then(async response => {
   if (!response.ok) return;
   const data = await response.json() as {aliases:IdentityAlias[]};
   if (!controller.signal.aborted) setAliases(previous => [...new Map([
    ...data.aliases.map(alias => [alias.aliasKey,alias] as const),
    ...previous.map(alias => [alias.aliasKey,alias] as const),
   ]).values()]);
  }).catch(() => {});
  void fetch('/api/stream/watchlist',{signal:controller.signal}).then(async response => {
   if (!response.ok) throw Error();
   const body = await response.json() as {items:WatchlistTitle[]};
   if (!controller.signal.aborted) {setWatchlist(body.items);setListReady(true);}
  }).catch(() => {
   if (!controller.signal.aborted) setListError('Could not load your watchlist.');
  });
  return () => {controller.abort();identityRequest.current?.abort();};
 },[signedIn]);

 useEffect(() => {
  if (!signedIn) return;
  const controller = new AbortController();
  fetch('/api/stream/catalog',{signal:controller.signal}).then(response => response.json())
   .then(data => {if (!controller.signal.aborted) setCatalog(data as Catalog);})
   .catch(() => {if (!controller.signal.aborted) setCatalog({movies:[],shows:[],error:'Could not load the configured catalogue.'});});
  return () => controller.abort();
 },[signedIn,catalogueRevision]);

 useEffect(() => {
  if (!signedIn || !catalog || catalog.error) return;
  const controller = new AbortController();
  void fetch('/api/stream/catalog?feed=trending',{signal:controller.signal}).then(async response => {
   if (!response.ok) return;
   const body = await response.json() as {items?:Title[]};
   if (!controller.signal.aborted) setTrending(body.items ?? []);
  }).catch(() => {});
  void fetch('/api/stream/catalog?feed=genres',{signal:controller.signal}).then(async response => {
   if (!response.ok) return;
   const body = await response.json() as {genres?:Genre[]};
   if (!controller.signal.aborted) setGenres(body.genres ?? []);
  }).catch(() => {});
  void fetch('/api/stream/catalog?feed=upcoming',{signal:controller.signal}).then(async response => {
   if (!response.ok) return;
   const body = await response.json() as {items?:UpcomingSeries[]};
   if (!controller.signal.aborted && Array.isArray(body.items)) setUpcoming(body.items);
  }).catch(() => {});
  return () => controller.abort();
 },[signedIn,catalog]);

 useEffect(() => {
  if (!spotlightUrl || !rankingSection.current || spotlight?.url === spotlightUrl) return;
  const controller = new AbortController();
  const load = async () => {
   try {
    const response = await fetch(spotlightUrl,{signal:controller.signal});
    if (!response.ok) return;
    const data = await response.json() as RankedSpotlight;
    if (!controller.signal.aborted && data) setSpotlight({url:spotlightUrl,data});
   } catch { /* The source already supplied the title and summary. */ }
  };
  const observer = new IntersectionObserver(entries => {
   if (!entries.some(entry => entry.isIntersecting)) return;
   observer.disconnect();
   void load();
  },{rootMargin:'200px'});
  observer.observe(rankingSection.current);
  return () => {observer.disconnect();controller.abort();};
 },[spotlightUrl,spotlight?.url]);

 useEffect(() => {
  if (!signedIn || !searchingTitles) return;
  const controller = new AbortController();
  const timer = window.setTimeout(async () => {
   try {
    const params = new URLSearchParams({q:text,kind:'all',page:String(page)});
    const response = await fetch('/api/stream/catalog?' + params,{signal:controller.signal});
    const body = await response.json() as Partial<SearchResponse>;
    if (controller.signal.aborted) return;
    setSearch(previous => {
     const earlier = page > 1 && previous?.key === searchKey ? previous.result.items : [];
     return {key:searchKey,result:{...body,items:[...earlier,...(body.items ?? [])]}};
    });
   } catch {
    if (!controller.signal.aborted) setSearch(previous => ({key:searchKey,result:{
     items:previous?.key === searchKey ? previous.result.items : [],error:'The catalogue search could not load.',
    }}));
   }
  },page === 1 ? 275 : 0);
  return () => {window.clearTimeout(timer);controller.abort();};
 },[signedIn,searchingTitles,text,searchKey,page]);

 useEffect(() => {
  if (paused || reducedMotion || interacting || searching || watchlistOpen || genreBrowse || section !== 'all' || featured.length < 2) return;
  const timer = window.setInterval(() => {if (!document.hidden) setSlide(index => (index + 1) % featured.length);},8000);
  return () => window.clearInterval(timer);
 },[paused,reducedMotion,interacting,searching,watchlistOpen,genreBrowse,section,featured.length]);

 function carouselKeys(event:KeyboardEvent) {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight' || featured.length < 2) return;
  event.preventDefault();
  setSlide(index => (index + featured.length + (event.key === 'ArrowLeft' ? -1 : 1)) % featured.length);
 }

 function row(label:string, titles:(Title|ProviderMedia)[], grid=false, landscape=false, rankStart?:number) {
  if (!titles.length) return null;
  const List = rankStart === undefined ? 'ul' : 'ol';
  const cards = <List start={rankStart} className={
   grid ? 'stream-poster-grid' : landscape ? 'stream-catalog-row stream-landscape-row' : 'stream-catalog-row'
  }>{titles.map((item,index) => {
   const manual = 'externalId' in item;
   const cataloguePath = !manual && (landscape ? item.backdrop ?? item.poster : item.poster);
   const art = manual ? item.poster : cataloguePath ? image(cataloguePath,landscape ? 'w780' : 'w342') : undefined;
   const year = manual ? item.releaseDate?.slice(0,4) : item.year;
   const meta = [manual || item.rating === null ? '' : '★ ' + item.rating.toFixed(1),year,item.type === 'tv' ? 'Series' : 'Movie'];
   return <li key={manual ? 'manual:' + item.key : titleKey(item)}><button className="stream-poster" onClick={() => {
    if (manual) openManual(item); else open(item);
   }}>
    <span className="stream-poster-art">
     {art && <img key={art} alt="" loading="lazy" src={art} onError={event => {event.currentTarget.hidden = true;}}/>}
     {item.type === 'tv' ? <Tv aria-hidden="true"/> : <Clapperboard aria-hidden="true"/>}
     {rankStart !== undefined && <span className="stream-rank-badge" aria-label={'Rank ' + (rankStart+index)}>#{rankStart+index}</span>}
    </span>
    <strong>{item.title}</strong>
    {'premiereDate' in item && typeof item.premiereDate === 'string' ?
     <small>Premieres <time dateTime={item.premiereDate}>{premiereDateLabel.format(new Date(item.premiereDate))}</time></small> :
     <small>{meta.filter(Boolean).join(' · ')}</small>}
   </button></li>;
  })}</List>;
  return label ? <section className="stream-media-section"><h2>{label}</h2>{cards}</section> : cards;
 }

 const watchlistTitle = selected ?? manualSelection;
 let watchlistControl:ReactNode;
 if (listReady && watchlistTitle && !conflictingAlias) {
  const item = verifiedTitle ?? watchlistFromTitle(watchlistTitle);
  const keys = linkedKeys(item.key);
  const saved = watchlist.some(entry => keys.includes(entry.key));
  watchlistControl = <button type="button" aria-pressed={saved} disabled={listBusy} onClick={() => {void changeWatchlist(item);}}>
   <Bookmark size={17} fill={saved ? 'currentColor' : 'none'} aria-hidden="true"/>{saved ? 'Remove from watchlist' : 'Add to watchlist'}
  </button>;
 }
 const catalogueControls = <nav className="stream-catalogue-tabs" aria-label="Catalogue sections">
  {tabs.map(([value,label]) => <button key={value} type="button" aria-current={section === value && !genreBrowse ? 'page' : undefined}
   onClick={() => selectSection(value)}>{label}</button>)}
  {!!genreTiles.length && <button type="button" aria-current={genreBrowse ? 'page' : undefined} onClick={openGenreBrowser}>Genres</button>}
 </nav>;
 const browseGenres = <section className="stream-media-section">
  <h2>{genreBrowse ? 'Genres' : 'Browse genres'}</h2>
  <ul className={genreBrowse ? 'stream-genre-grid' : 'stream-catalog-row stream-genre-row'}>{genreTiles.map(({entry,item}) => <li key={entry.type + ':' + entry.id}>
   <button className="stream-genre-card" onClick={() => {
    selectSection(entry.type);
    setGenre(String(entry.id));
   }} style={{backgroundImage:`linear-gradient(0deg,#000d,transparent),url("${image(item.backdrop ?? item.poster!,'w342')}")`}}>
    {entry.name}
   </button>
  </li>)}</ul>
 </section>;

 const inlineKeys = tvSearch && <section className="stream-tv-keyboard" ref={tvKeyboard} aria-label="Controller keyboard">
  <h2>Keyboard</h2>
  <div className="stream-tv-key-grid">
   {[...(keyboardNumbers ? '1234567890' : 'ABCDEFGHIJKLMNOPQRSTUVWXYZ')].map(character =>
    <button type="button" key={character} onClick={() => editKeyboardInput(value => (value + character).slice(0,100))}>{character}</button>)}
   <button type="button" onClick={() => setKeyboardNumbers(!keyboardNumbers)}>{keyboardNumbers ? 'ABC' : '123'}</button>
   <button type="button" onClick={() => editKeyboardInput(value => value.slice(0,-1))}>Delete</button>
  </div>
  <div className="stream-tv-key-actions">
   <button type="button" onClick={() => editKeyboardInput(value => (value + ' ').slice(0,100))}>Space</button>
   <button type="button" onClick={() => editKeyboardInput(() => '')}>Clear</button>
   <button type="button" className="stream-primary" onClick={() => {
    document.querySelector<HTMLElement>('.stream-search-results .stream-poster')?.focus();
   }}>Search</button>
  </div>
 </section>;

 return <section className="web-stream-catalog" data-tv-search={tvSearch || undefined}>
  <nav className="stream-dock" aria-label="Browse Stream">
   <button type="button" aria-label="Home" aria-current={!searching && !watchlistOpen ?
    section === 'all' && !genreBrowse ? 'page' : compactNav ? 'location' : undefined : undefined}
    onClick={() => selectSection('all')}><House aria-hidden="true"/><span>Home</span></button>
   {tabs.map(([value,label,Icon]) => <button key={value} className="stream-desktop-nav" type="button"
    aria-current={section === value && !searching && !watchlistOpen ? 'page' : undefined}
    onClick={() => selectSection(value)}><Icon aria-hidden="true"/><span>{label}</span></button>)}
   {!!genreTiles.length && <button type="button" className="stream-desktop-nav" aria-current={genreBrowse && !searching && !watchlistOpen ? 'page' : undefined}
    onClick={openGenreBrowser}><Grid2X2 aria-hidden="true"/><span>Genres</span></button>}
   <button ref={searchButton} className="stream-dock-search" aria-label="Search titles" aria-current={searching ? 'page' : undefined}
    aria-expanded={searching} aria-controls="stream-title-search" onClick={toggleSearch}><Search aria-hidden="true"/><span className="stream-search-short-label">Search</span><span className="stream-search-long-label">Search movies and shows</span></button>
   <button type="button" aria-label="Watchlist" aria-current={watchlistOpen ? 'page' : undefined} onClick={openWatchlist}><Bookmark aria-hidden="true"/><span>Watchlist</span></button>
   <div className="stream-desktop-nav stream-dock-tools">
    {openDownloads && <button type="button" onClick={() => {openWatchlist();openDownloads();}}><Download aria-hidden="true"/><span>Downloads</span></button>}
    <BrowserSessionLink href="/settings" aria-label="Settings"><Settings aria-hidden="true"/><span>Settings</span></BrowserSessionLink>
   </div>
  </nav>
  {tvSearch && <h2 className="stream-tv-search-title">Find something to watch</h2>}
  {searching && <div className="stream-search" id="stream-title-search" role="search" onKeyDown={event => {
   if (event.key === 'Escape') {event.preventDefault();toggleSearch();}
  }}>
   <button className="stream-search-close" aria-label="Close search" onClick={toggleSearch}><ArrowLeft size={20} aria-hidden="true"/></button>
   {showImdbLookup ? <h2 className="stream-search-heading">IMDb title lookup</h2> : <div className="stream-search-field">
    <Search size={20} aria-hidden="true"/>
    <input ref={searchInput} data-stream-search-input type="search" aria-label="Search movies, series, and your videos" placeholder="Search movies and shows" maxLength={100} value={query} onChange={event => {setQuery(event.target.value);setPage(1);}}/>
    {query && <button aria-label="Clear search" onClick={() => {setQuery('');setPage(1);searchInput.current?.focus();}}><X size={18} aria-hidden="true"/></button>}
   </div>}
  </div>}
  <dialog ref={virtualKeyboard} className="stream-virtual-keyboard" aria-label="Controller keyboard">
   <p aria-live="polite">{showImdbLookup ? imdbQuery || 'IMDb title ID' : query || 'Search titles'}</p>
   <div>
    {[...'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'].map(character => <button key={character} onClick={() => {
     editKeyboardInput(value => (value + character).slice(0,100));
    }}>{character}</button>)}
    {!showImdbLookup && <button onClick={() => editKeyboardInput(value => (value + ' ').slice(0,100))}>Space</button>}
    <button onClick={() => editKeyboardInput(value => value.slice(0,-1))}>Delete</button>
    <button onClick={() => virtualKeyboard.current?.close()}>Done</button>
   </div>
  </dialog>
  {tvSearch && !searchingTitles && inlineKeys}
  {watchlistOpen ? <section className="stream-media-section stream-watch-later" aria-labelledby="stream-watch-later-heading">
   <h2 className="stream-view-title" id="stream-watch-later-heading">Watchlist</h2>
   {listError && <p role="status">{listError}</p>}
   {signedIn && !listReady && !listError && <p role="status">Loading your watchlist…</p>}
   {(!signedIn || (listReady && !displayedWatchlist.length)) && <div className="stream-catalog-empty">
    <Bookmark className="stream-empty-icon" aria-hidden="true"/>
    <p>{signedIn ? 'Your saved movies and series will appear here.' : 'Sign in to see your saved movies and series.'}</p>
    <button type="button" onClick={() => selectSection('all')}>Browse titles</button>
   </div>}
   {!!displayedWatchlist.length && <>
    <label className="stream-watchlist-search"><Search size={18} aria-hidden="true"/>
     <input type="search" aria-label="Find saved titles" placeholder="Find saved titles" value={watchlistQuery}
      onChange={event => setWatchlistQuery(event.target.value)}/>
    </label>
    <div className="stream-view-filters" role="group" aria-label="Watchlist media type">
     {([['all','All'],...tabs.map(([value,label]) => [value,label])] as [Section,string][]).map(([value,label]) =>
      <button key={value} type="button" aria-pressed={watchlistSection === value} onClick={() => setWatchlistSection(value)}>{label}</button>)}
    </div>
   </>}
   {!!displayedWatchlist.length && !matchingWatchlist.length && <div className="stream-catalog-empty">
    <p role="status">No saved titles match these filters.</p>
    <button type="button" onClick={() => {setWatchlistQuery('');setWatchlistSection('all');}}>Clear filters</button>
   </div>}
   <ul className="stream-poster-grid">{matchingWatchlist.map(item => <li key={item.key}>
    <button className="stream-poster" onClick={() => openSaved(item)}>
     <span className="stream-poster-art">
      {item.poster && <img alt="" loading="lazy" src={image(item.poster,'w342')} onError={event => {event.currentTarget.hidden=true;}}/>}
      <Bookmark aria-hidden="true"/>
     </span>
     <strong>{item.title}</strong><small>{[item.year,item.type === 'tv' ? 'Series' : 'Movie'].filter(Boolean).join(' · ')}</small>
    </button>
   </li>)}</ul>
   <div className="stream-watch-later-tools">
    <h3>Library actions</h3>
    {libraryTools}
   </div>
  </section> : showImdbLookup ? <ImdbLookup signedIn={signedIn} query={imdbQuery} onQuery={setImdbQuery}
   inputRef={imdbInput} onClose={toggleSearch} renderResults={items => row('IMDb matches via TMDB',items,true)}/> : searchingTitles ? <div className="stream-search-layout">
   {inlineKeys}
   <div className="stream-search-pane">
   {signedIn && !currentSearch && <p role="status">Searching catalogues…</p>}
   {currentSearch?.error && !manual.configured && <p role="status">{currentSearch.error}</p>}
   {currentSearch?.partial && <p role="status">Some catalogue results could not load.</p>}
   {!!localMatches.length && <section className="stream-media-section"><h2>Your videos</h2>
    <ul className="stream-local-results">{localMatches.map(item => <li key={item.id}><button onClick={item.onPlay}><Play size={16} aria-hidden="true"/>{item.title}</button></li>)}</ul>
   </section>}
   <div className="stream-search-results">
    {row('Catalogue results',searchCandidates,true,true)}
    {row('More catalogue results',manualTitles,true,true)}
   </div>
   {currentSearch?.more && <button onClick={() => {
    setSearch({key:searchKey,result:{...currentSearch,more:false}});setPage(index => index+1);
   }}>Load more titles</button>}
   {(currentSearch || !signedIn) && !currentSearch?.error && !searchCandidates.length && !localMatches.length && !manualTitles.length && !manual.loading && <p role="status">No matching titles.</p>}
   </div>
  </div> : !searching && genreBrowse ? <>{catalogueControls}{browseGenres}</> : <>
   {!searching && featuredItem && section === 'all' && <section className="stream-feature" aria-label="Featured titles" aria-roledescription="carousel" onKeyDown={carouselKeys}
    onPointerEnter={event => {if (event.pointerType === 'mouse') setInteracting(true);}} onPointerLeave={() => setInteracting(false)}
    onFocus={() => setInteracting(true)} onBlur={event => {if (!event.currentTarget.contains(event.relatedTarget)) setInteracting(false);}}
    onTouchStart={event => {startX.current = event.touches[0].clientX;}} onTouchEnd={event => {
     const movement = event.changedTouches[0].clientX-startX.current;
     if (Math.abs(movement)>45) setSlide(index => (index+featured.length+(movement<0 ? 1 : -1))%featured.length);
    }}>
    <picture className="stream-feature-art" key={'art:' + titleKey(featuredItem)}>
     {featuredItem.poster && featuredItem.backdrop && <source media="(max-width:650px)" srcSet={image(featuredItem.poster,'w780')}/>}
     <img src={image((featuredItem.backdrop ?? featuredItem.poster)!,'w1280')} alt="" fetchPriority="high"
      onError={event => {event.currentTarget.hidden=true;}}/>
    </picture>
    <div className="stream-feature-copy" key={'copy:' + titleKey(featuredItem)}>
     <p className="stream-feature-eyebrow">Featured</p>
     <h2>{featuredItem.title}</h2>
     <ul className="stream-feature-meta" aria-label="Title information">
      {featuredItem.rating !== null && <li className="stream-feature-rating">★ {featuredItem.rating.toFixed(1)}</li>}
      {featuredItem.year && <li>{featuredItem.year}</li>}
      <li>{featuredItem.type === 'tv' ? 'Series' : 'Movie'}</li>
      {rankedFeature && titleKey(rankedFeature) === titleKey(featuredItem) && <li>#1 on TMDB this week</li>}
      {genres.filter(genre => genre.type === featuredItem.type && featuredItem.genres.includes(genre.id)).slice(0,2).map(genre => <li key={genre.id}>{genre.name}</li>)}
     </ul>
     {featuredItem.description && <p className="stream-feature-description">{featuredItem.description}</p>}
     <div className="stream-feature-actions">
      {featuredCanPlay && featuredKey && <button className="stream-primary" onClick={() => {
       open(featuredItem,featuredItem.type === 'tv');
       if (featuredItem.type === 'tv') return;
       void playFromDetails(featuredItem.title,featuredKey,{title:featuredItem.title,year:featuredItem.year,
        originalTitle:featuredItem.originalTitle !== featuredItem.title ? featuredItem.originalTitle : undefined});
      }}><Play size={18} fill="currentColor" aria-hidden="true"/>Play</button>}
      <button className={featuredCanPlay ? 'stream-feature-secondary' : 'stream-primary'} onClick={() => open(featuredItem)}><Info size={17} aria-hidden="true"/>More info</button>
     </div>
    </div>
    {featured.length > 1 && <div className="stream-feature-controls" data-rotating={!paused && !reducedMotion && !interacting}>
     {featured.map((item,index) => <button key={titleKey(item)} aria-label={'Show ' + item.title} aria-current={index === slide % featured.length ? 'true' : undefined} onClick={() => setSlide(index)}>
      <span aria-hidden="true"/>
     </button>)}
     {!reducedMotion && <button className="stream-feature-toggle" aria-label={paused ? 'Resume featured rotation' : 'Pause featured rotation'} onClick={() => setPaused(value => !value)}>{paused ? <Play size={17} aria-hidden="true"/> : <Pause size={17} aria-hidden="true"/>}</button>}
    </div>}
   </section>}
   {!searching && section !== 'all' && <div className="stream-view-heading"><h2 className="stream-view-title">{section === 'movie' ? 'Movies' : 'TV Shows'}</h2></div>}
   {!searching && section === 'all' && continueWatching(artworkForKey)}
   {!searching && section === 'all' && homeLayout.automatic && row('From your catalogue',[...movies,...shows].slice(0,12))}
   {!searching && (section !== 'all' || !featuredItem) && catalogueControls}
   {!searching && section === 'all' && setupAction && <div className="stream-setup-action">{setupAction}</div>}
   {!searching && section === 'movie' && row('Trending movies',trending.filter(title => title.type === 'movie'),false,true)}
   {showRankedFeature && rankedFeature &&
    <section className="stream-media-section stream-weekly-ranking" ref={rankingSection}>
     <h2>Top 10 this week</h2>
     <p className="stream-attribution">Movies and series from TMDB’s weekly trending feed</p>
     <article className="stream-ranked-feature">
      {rankedFeature.backdrop && <img className="stream-ranked-backdrop" alt="" loading="lazy" src={image(rankedFeature.backdrop,'w780')} onError={event => {event.currentTarget.hidden = true;}}/>}
      <span className="stream-poster-art stream-ranked-poster">
       {rankedFeature.poster && <img alt="" loading="lazy" src={image(rankedFeature.poster,'w342')} onError={event => {event.currentTarget.hidden = true;}}/>}
       {rankedFeature.type === 'tv' ? <Tv aria-hidden="true"/> : <Clapperboard aria-hidden="true"/>}
      </span>
      <span className="stream-ranked-copy">
       <span className="stream-rank-badge" aria-label="Rank 1">#1</span>
       <strong>{rankedFeature.title}</strong>
       <small>{[rankedFeature.year,rankedFeature.type === 'tv' ? 'Series' : 'Movie'].filter(Boolean).join(' · ')}</small>
       {!!rankedExtra?.cast?.length && <small className="stream-ranked-cast">{rankedExtra.cast.join(', ')}</small>}
       {rankedFeature.description && <span className="stream-ranked-description">{rankedFeature.description}</span>}
       <span className="stream-ranked-actions">
        <button type="button" onClick={() => open(rankedFeature)}>More info</button>
        {rankedExtra?.trailer && <a href={rankedExtra.trailer} target="_blank" rel="noreferrer">Watch trailer</a>}
       </span>
      </span>
     </article>
     {row('',trending.slice(1,10),false,false,2)}
    </section>}
   {!searching && signedIn && (section === 'tv' || section === 'all' && homeLayout.automatic) && row('Upcoming series premieres',upcoming,false,true)}
   {!searching && section === 'all' && homeLayout.rows.filter(config => config.enabled).map(config =>
    <div key={config.id}>{row(config.title,selectHomeRowItems(customItems,config).map(entry => entry.item),false,config.layout === 'landscape')}</div>)}
   {!searching && section === 'all' && homeLayout.automatic && row(rankedRecommendations.personalized ? 'For you' : 'Discover',recommendations)}
   {!searching && section === 'all' && homeLayout.automatic && because.map(({seed,matches}) =>
    <div key={titleKey(seed)}>{row('Because you watched ' + seed.title,matches)}</div>)}
   {!searching && signedIn && section === 'all' && homeLayout.automatic && row(rankedFeature ? 'More trending this week' : 'Trending this week',rankedFeature ? trending.slice(10) : trending)}
   {!searching && !signedIn && !manual.configured && <section className="stream-catalog-empty">
    <h2>Your movie and TV library</h2>
    <p>Open a video on this device or connect a catalogue to browse titles.</p>
    <button type="button" onClick={openWatchlist}>Open library actions</button>
   </section>}
   {!searching && signedIn && !catalog && <p role="status">Loading recent releases…</p>}
   {!searching && signedIn && catalog?.error && !manual.configured && <section className="stream-catalog-empty">
    <h2>{catalog.notConfigured ? 'Connect a catalogue' : 'Catalogue unavailable'}</h2><p>{catalog.error}</p>
    <div className="stream-catalog-actions">
     <BrowserSessionLink className="button secondary" href="/settings#stream-provider-keys">Open settings</BrowserSessionLink>
     <button type="button" onClick={() => beginSearch('imdb')}>Look up IMDb ID</button>
     {!catalog.notConfigured && <button type="button" onClick={() => {setCatalog(undefined);reloadCatalogue(value => value + 1);}}>Retry catalogue</button>}
    </div>
   </section>}
   {!searching && signedIn && catalog?.error && manual.configured && !catalog.notConfigured &&
    <p role="status">One catalogue is unavailable. Results from other configured catalogues are still available.</p>}
   {!searching && catalog?.partial && <p role="status">Some recent releases could not load.</p>}
   {!searching && section === 'all' && featuredItem && <div className="stream-home-catalogue-tabs">{catalogueControls}</div>}
   {!searching && section === 'all' && homeLayout.automatic && row('Top rated in your catalogue',rated)}
   {!searching && section === 'all' && homeLayout.automatic && !!genreTiles.length && browseGenres}
   {!searching && (section !== 'all' || homeLayout.automatic) && row('From your catalogues',manualTitles,true)}
   {!searching && section !== 'all' && !!candidates.length && <>
    <div className="stream-catalog-filters">
     <label>Year <select value={year} onChange={event => setYear(event.target.value)}><option value="">All years</option>
      {[...new Set(candidates.flatMap(item => item.year ? [item.year] : []))].sort((a,b) => b-a).map(value => <option key={value}>{value}</option>)}
     </select></label>
     {!!genreOptions.length && <label>Genre <select value={genre} onChange={event => setGenre(event.target.value)}>
      <option value="">All genres</option>{genreOptions.map(option => <option key={option.id} value={option.id}>{option.name}</option>)}
     </select></label>}
     {!!countryOptions.length && <label>Country <select value={country} onChange={event => setCountry(event.target.value)}>
      <option value="">All countries</option>{countryOptions.map(code => <option key={code} value={code}>{code}</option>)}
     </select></label>}
     <label>Sort <select value={sort} onChange={event => setSort(event.target.value)}><option value="default">Provider order</option><option value="rating">Rating</option><option value="title">Title</option></select></label>
    </div>
    {row(section === 'movie' ? 'All movies' : 'All series',displayed,true)}
    {!displayed.length && <p role="status">No titles match these filters.</p>}
   </>}
  </>}
  {!watchlistOpen && !showImdbLookup && signedIn && (searching ? searchingTitles && searchCandidates.length > 0 : catalog && !catalog.error) && <p className="stream-attribution"><small>This product uses the TMDB API but is not endorsed or certified by TMDB. <a href="https://www.themoviedb.org/">The Movie Database</a></small></p>}
  {!watchlistOpen && (!searching || searchingTitles) && manual.more && <button type="button" disabled={manual.loading} onClick={manual.loadMore}>Load more from custom catalogues</button>}
  {!watchlistOpen && (!searching || searchingTitles) && manual.loading && <p role="status">Loading configured catalogues…</p>}
  {!watchlistOpen && (!searching || searchingTitles) && manual.errors.map(error => <p role="status" key={error}>{error}</p>)}
  {historyOverlay(artworkForKey)}
  {(!searching || searchingTitles) && !selected && !manualSelection && sourceFeedback()}
  <dialog ref={dialog} className="stream-title-dialog" data-cinematic={Boolean(selected)} data-media-kind={selected?.type} aria-label={selected?.title ?? manualSelection?.title ?? 'Title details'} onClose={event => {
   // A queued close event can arrive after the same dialog has reopened for another title.
   if (event.currentTarget.open) return;
   onClearSourceFeedback();
   identityRequest.current?.abort();
   setSelected(undefined);
   setManualSelection(undefined);
  }}>
   <div className="stream-detail-toolbar">
    <button className="stream-detail-back" onClick={() => dialog.current?.close()} autoFocus aria-label="Back to catalogue"><ArrowLeft size={19} aria-hidden="true"/><span>Back</span></button>
    {!selected && watchlistControl}
   </div>
   {listError && <p role="status">{listError}</p>}
   {manualSelection && <div className="stream-title-hero" data-artwork="false">
    <div>
     <p>{manualSelection.type === 'movie' ? 'Movie' : 'Series'}{manualSelection.releaseDate ? ' · ' + manualSelection.releaseDate.slice(0,4) : ''}</p>
     <h2>{manualSelection.title}</h2>
     {manualSelection.description && <p>{manualSelection.description}</p>}
     {signedIn && (manualSelection.imdbId || verifiedTitle) && <div className="stream-identity">
      {conflictingAlias ? <p role="status">This provider now reports a different IMDb ID. Orbit kept your existing link and viewing progress.</p>
       : verifiedTitle ? <button onClick={() => {setManualSelection(undefined);open(titleFromWatchlist(verifiedTitle));}}>Open verified title</button>
       : <button onClick={() => {void verifyTitle(manualSelection);}}>Verify IMDb identity</button>}
      {identity?.candidate === manualSelection.key && <p role="status">{identity.status}</p>}
     </div>}
     {signedIn && manualSelection.type === 'movie' && !conflictingAlias && hasLinkedSource(manualKey) ?
      <button className="stream-primary" aria-disabled={playbackPending} onClick={() => {
       void playFromDetails(manualSelection.title,manualKey);
      }}>Play</button>
      : manualSelection.playback ?
       <button className="stream-primary" onClick={() => {
        dialog.current?.close();onDirectPlay(manualSelection.title,manualSelection.playback!);
       }}>Play</button>
       : signedIn && manualSelection.type === 'movie' && !conflictingAlias && <button className="stream-primary" aria-disabled={playbackPending} onClick={() => {
        void playFromDetails(manualSelection.title,manualKey,{title:verifiedTitle?.title ?? manualSelection.title,
         year:verifiedTitle?.year ?? (manualYear && /^[1-9][0-9]{3}$/.test(manualYear) ? Number(manualYear) : undefined)});
       }}>Play</button>}
    </div>
   </div>}
   {selected && <>
    <TitleDetails key={'details:' + titleKey(selected)} item={selected} actions={watchlistControl}
     preferredSeason={viewedSeasons.current.get(selected.id) ?? resumeSeason?.(selected.id)}
     rememberSeason={number => viewedSeasons.current.set(selected.id,number)}
     genreNames={genres.filter(genre => genre.type === selected.type && selected.genres.includes(genre.id)).slice(0,4).map(genre => genre.name)}
     premiereDate={'premiereDate' in selected && typeof selected.premiereDate === 'string' ? selected.premiereDate : undefined}
     onOpenTitle={open} getSource={getLinkedSource} onSource={playFromDetails} playbackPending={playbackPending} playOnOpen={playSelectedSeries}/>
    <TitleAvailability key={'availability:' + titleKey(selected)} item={selected}/>
    {row('You may like',relatedTitles(all,[selected]),false,true)}
   </>}
   {(selected || manualSelection) && sourceFeedback(() => dialog.current?.close())}
  </dialog>
 </section>;
}
