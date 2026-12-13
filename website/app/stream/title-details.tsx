'use client';

import {useEffect, useId, useRef, useState, type ReactNode, type RefObject} from 'react';
import {Check, ChevronDown, Clapperboard, Film, LayoutGrid, List, Play, Search, Star, Tv} from 'lucide-react';
import {imagePath, type StreamTitle} from '../../lib/stream-catalog';
import type {StreamPlaybackLookup} from '../../lib/stream-playback-lookup';
import CastDetails,{type CastMember} from './cast-details';
import './title-details.css';

type Season = {number:number; name:string; count:number};
type Detail = {description:string; backdrop:string|null; logo?:string; runtime?:number; cast?:CastMember[]; seasons:Season[]};
type Episode = {number:number; name:string; description:string; still:string|null; runtime:number|null; date:string|null; rating?:number};
type Progress = {position:number; duration:number; updatedAt?:number};
type Metadata<T> = {url:string; data?:T; error?:string};
type Props = {
 item:StreamTitle;
 onSource:(title:string,key:string,lookup?:StreamPlaybackLookup)=>void;
 playbackPending:boolean;
 playOnOpen?:boolean;
 getSource?:(key:string)=>Progress|undefined;
 onOpenTitle?:(title:StreamTitle)=>void;
 premiereDate?:string;
 actions?:ReactNode;
 genreNames?:string[];
 preferredSeason?:number;
 rememberSeason?:(number:number)=>void;
};

const image = (path:string, size:'w500'|'w780'|'w1280' = 'w780') => 'https://image.tmdb.org/t/p/' + size + path;
const dateFormatter = new Intl.DateTimeFormat(undefined,{dateStyle:'medium',timeZone:'UTC'});
const dateLabel = (date:string) => dateFormatter.format(new Date(date));
const isReleaseDate = (date:string|null|undefined):date is string => !!date && /^\d{4}-\d{2}-\d{2}$/.test(date) &&
 Number.isFinite(Date.parse(date)) && new Date(date).toISOString().slice(0,10) === date;
function localReleaseDay() {
 const today = new Date();
 return [today.getFullYear(),today.getMonth()+1,today.getDate()].map(value => String(value).padStart(2,'0')).join('-');
}
const isRated = (value:number|undefined|null):value is number => typeof value === 'number' && value > 0 && value <= 10;

function useMetadata<T>(url:string|null) {
 const [result,setResult] = useState<Metadata<T>>();
 useEffect(() => {
  if (!url) return;
  const controller = new AbortController();
  fetch(url,{signal:controller.signal})
   .then(async response => {
    if (!response.ok) throw Error();
    const data = await response.json() as T;
    if (!controller.signal.aborted) setResult({url,data});
   }).catch(() => {
    if (!controller.signal.aborted) setResult({url,error:'Could not load this information.'});
   });
  return () => controller.abort();
 },[url]);
 return result?.url === url ? result : undefined;
}

function episodeSourceKey(item:StreamTitle, season:number, episode:number) {
 return `tmdb:tv:${item.id}:${season}:${episode}`;
}

function playEpisode(onSource:Props['onSource'], item:StreamTitle, season:number, episode:Episode) {
 const {number,name} = episode;
 onSource(`${item.title} · S${season} E${number} · ${name?.trim() || `Episode ${number}`}`,
  episodeSourceKey(item,season,number),{title:item.title,year:item.year,season,episode:number,
   originalTitle:item.originalTitle !== item.title ? item.originalTitle : undefined});
}

const inProgress = (source:Progress|undefined) => Boolean(source && source.position > 0 &&
 (!source.duration || source.position < source.duration));
const finished = (source:Progress|undefined) => Boolean(source && source.duration > 0 && source.position >= source.duration);

type EpisodeBrowserProps = Pick<Props,'item'|'onSource'|'getSource'|'playbackPending'> & {
 seasons:Season[];
 season:Season;
 onSeason:(number:number)=>void;
 episodes:Episode[];
 details?:Metadata<{episodes:Episode[]}>;
 seriesUpcoming:boolean;
 heading:RefObject<HTMLHeadingElement|null>;
 id:string;
};

function EpisodeBrowser({item,seasons,season,onSeason,episodes,details,onSource,getSource,playbackPending,seriesUpcoming,heading,id}:EpisodeBrowserProps) {
 const [showAll,setShowAll] = useState(false);
 const [query,setQuery] = useState('');
 const [sort,setSort] = useState('number');
 const [view,setView] = useState<'list'|'cards'>('list');
 const showMore = useRef<HTMLButtonElement>(null);
 useEffect(() => {
  try { if (localStorage.getItem('orbit.stream.episode-view') === 'cards') setView('cards'); }
  catch { /* Viewing remains usable without browser storage. */ }
 },[]);
 const localDate = localReleaseDay();
 const normalizedQuery = query.trim().toLocaleLowerCase();
 const filtered = episodes.filter(episode => !normalizedQuery || [episode.name ?? '', `episode ${episode.number}`].some(value => value.toLocaleLowerCase().includes(normalizedQuery)));
 filtered.sort((a,b) => {
  if (sort === 'latest') return b.number - a.number;
  if (sort === 'rating') return (b.rating ?? 0) - (a.rating ?? 0) || a.number - b.number;
  if (sort === 'date') return (a.date || '9999').localeCompare(b.date || '9999') || a.number - b.number;
  return a.number - b.number;
 });
 const hasRatings = episodes.some(episode => isRated(episode.rating));
 const hasDates = episodes.some(episode => isReleaseDate(episode.date));
 const setPresentation = (next:'list'|'cards') => {
  setView(next);
  try { localStorage.setItem('orbit.stream.episode-view',next); }
  catch { /* Viewing remains usable without browser storage. */ }
 };
 return <section className="orbit-episodes" id={id} aria-labelledby={id + '-heading'}>
  <header className="orbit-episode-heading">
   <div>
    <h3 id={id + '-heading'} ref={heading} tabIndex={-1}>Episodes</h3>
   </div>
  </header>
  <div className="orbit-episode-tools">
   <label className="orbit-episode-select orbit-season-select">
    <span className="orbit-details-visually-hidden">Season</span>
    <select value={season.number} onChange={event => {onSeason(Number(event.target.value));setShowAll(false);setSort('number');}}>
     {seasons.map(option => <option key={option.number} value={option.number}>{option.name || `Season ${option.number}`}</option>)}
    </select>
    <ChevronDown aria-hidden="true" size={17}/>
   </label>
   {season.count > 0 && <p className="orbit-episode-count">{season.count} {season.count === 1 ? 'episode' : 'episodes'}</p>}
   {!!episodes.length && <>
    <label className="orbit-episode-search">
     <Search aria-hidden="true" size={17}/>
     <span className="orbit-details-visually-hidden">Search episodes</span>
     <input type="search" placeholder="Search episodes" value={query} onChange={event => {setQuery(event.target.value);setShowAll(false);}}/>
    </label>
    <label className="orbit-episode-select">
     <span className="orbit-details-visually-hidden">Sort episodes</span>
     <select value={sort} onChange={event => setSort(event.target.value)}>
      <option value="number">Episode order</option><option value="latest">Reverse order</option>
      {hasDates && <option value="date">Release date</option>}
      {hasRatings && <option value="rating">Highest rated</option>}
     </select>
     <ChevronDown aria-hidden="true" size={15}/>
    </label>
    <div className="orbit-episode-views" role="group" aria-label="Episode view">
     <button type="button" aria-label="List view" title="List view" aria-pressed={view === 'list'} onClick={() => setPresentation('list')}><List aria-hidden="true" size={19}/></button>
     <button type="button" aria-label="Card view" title="Card view" aria-pressed={view === 'cards'} onClick={() => setPresentation('cards')}><LayoutGrid aria-hidden="true" size={17}/></button>
    </div>
   </>}
  </div>
  {!details && <p role="status">Loading episodes…</p>}
  {details?.error && <p role="status">{details.error}</p>}
  {details?.data && filtered.length === 0 && <p role="status">{episodes.length ? 'No episodes match your search.' : 'No episodes available.'}</p>}
  <div className="orbit-episode-items" data-view={view}>
   {filtered.slice(0,showAll ? undefined : 8).map(episode => {
    const sourceKey = episodeSourceKey(item,season.number,episode.number);
    const source = getSource?.(sourceKey);
    const hasDuration = !!source && Number.isFinite(source.duration) && source.duration > 0;
    const watched = hasDuration && source.position >= source.duration;
    const progress = hasDuration && Number.isFinite(source.position) && source.position > 0 ? Math.min(1,source.position/source.duration) : 0;
    const still = imagePath(episode.still);
    const title = episode.name?.trim() || `Episode ${episode.number}`;
    const release = isReleaseDate(episode.date) ? episode.date : undefined;
    const upcoming = !!release && release > localDate;
    return <details key={sourceKey} className="orbit-episode-item" data-resuming={!watched && progress > 0 || undefined}>
     <summary>
      <span className="orbit-episode-art">
       <Film size={24} aria-hidden="true"/>
       {still && <img loading="lazy" alt="" src={image(still,'w500')} onError={event => {event.currentTarget.hidden = true;}}/>}
       {isRated(episode.rating) && <span className="orbit-episode-rating"><Star aria-hidden="true" size={12} fill="currentColor"/><span className="orbit-details-visually-hidden">Rating </span>{episode.rating.toFixed(1)}</span>}
      </span>
      <span className="orbit-episode-copy">
       <strong>{title}</strong>
       <span>Episode {episode.number}{episode.runtime && episode.runtime > 0 ? ` · ${episode.runtime} min` : ''}</span>
       {upcoming && <span className="orbit-episode-status">Coming {dateLabel(release)}</span>}
       {watched && <span className="orbit-episode-status"><Check aria-hidden="true" size={14}/> Watched</span>}
       {!watched && progress > 0 && <progress max={1} value={progress} aria-label="Episode playback progress"/>}
       {episode.description && <span className="orbit-episode-preview" aria-hidden="true">{episode.description}</span>}
      </span>
      <ChevronDown className="orbit-episode-chevron" size={19} aria-hidden="true"/>
     </summary>
     <div className="orbit-episode-description">
      {episode.description && <p>{episode.description}</p>}
      {release && !upcoming && <p>Released {dateLabel(release)}</p>}
      {(upcoming || seriesUpcoming) && <p>Playback opens after release when a source is available.</p>}
      {!upcoming && !seriesUpcoming && <button type="button" aria-disabled={playbackPending} onClick={() => playEpisode(onSource,item,season.number,episode)}>
       <Play aria-hidden="true" size={15}/>
       {inProgress(source) ? 'Resume episode' : 'Play episode'}
      </button>}
     </div>
    </details>;
   })}
  </div>
  {filtered.length > 8 && <button type="button" ref={showMore} className="orbit-episodes-more" onClick={() => {
   setShowAll(!showAll);
   if (showAll) requestAnimationFrame(() => showMore.current?.scrollIntoView({block:'nearest'}));
  }}>{showAll ? 'Show fewer episodes' : `Show all ${filtered.length} episodes`}</button>}
 </section>;
}

export default function TitleDetails(props:Props) {
 const {item,onSource,getSource,premiereDate,actions,genreNames,playbackPending,preferredSeason,rememberSeason} = props;
 const localDate = localReleaseDay();
 const futurePremiere = item.type === 'tv' && isReleaseDate(premiereDate) && premiereDate > localDate ? premiereDate : undefined;
 const detail = useMetadata<Detail>(`/api/stream/catalog?type=${item.type}&id=${item.id}`);
 const [showOverview,setShowOverview] = useState(false);
 const [failedArtwork,setFailedArtwork] = useState<string[]>([]);
 const episodesHeading = useRef<HTMLHeadingElement>(null);
 const episodesId = useId();
 const [seasonNumber,setSeasonNumber] = useState<number>();
 const seasons = [...new Map((detail?.data?.seasons ?? []).map(season => [season.number,season])).values()].sort((a,b) => a.number - b.number);
 const season = seasons.find(option => option.number === (seasonNumber ?? preferredSeason)) ??
  seasons.find(option => option.number > 0 && option.count > 0) ?? seasons[0];
 const episodeDetails = useMetadata<{episodes:Episode[]}>(item.type === 'tv' && season ?
  `/api/stream/catalog?type=tv&id=${item.id}&season=${season.number}` : null);
 const episodes = [...new Map((episodeDetails?.data?.episodes ?? []).filter(episode => episode.number > 0)
  .map(episode => [episode.number,episode])).values()];
 const released = !futurePremiere && season ? episodes
  .filter(episode => isReleaseDate(episode.date) && episode.date <= localDate)
  .map(episode => ({episode,source:getSource?.(episodeSourceKey(item,season.number,episode.number))}))
  .sort((a,b) => a.episode.number - b.episode.number) : [];
 const resumeEpisode = released.filter(({source}) => inProgress(source))
  .sort((a,b) => (b.source?.updatedAt ?? 0) - (a.source?.updatedAt ?? 0))[0];
 const primaryEpisode = resumeEpisode ?? released.find(({source}) => !finished(source)) ?? released[0];
 const [playedOnOpen,setPlayedOnOpen] = useState(false);
 useEffect(() => {
  if (!props.playOnOpen || playedOnOpen || playbackPending || !season || !primaryEpisode) return;
  setPlayedOnOpen(true);
  playEpisode(onSource,item,season.number,primaryEpisode.episode);
 },[props.playOnOpen,playedOnOpen,playbackPending,season,primaryEpisode,onSource,item]);
 const movieKey = `tmdb:movie:${item.id}`;
 const movie = getSource?.(movieKey);
 const resume = item.type === 'movie' && inProgress(movie) ? movie : resumeEpisode?.source;
 const remaining = resume?.duration && resume.duration > resume.position ? Math.ceil((resume.duration - resume.position)/60) : 0;
 const backdrop = imagePath(detail?.data?.backdrop ?? item.backdrop);
 const poster = imagePath(item.poster);
 const portrait = [backdrop && image(backdrop,'w780'),poster && image(poster,'w780')].find(url => url && !failedArtwork.includes(url));
 const landscape = [backdrop && image(backdrop,'w1280'),poster && image(poster,'w780')].find(url => url && !failedArtwork.includes(url));
 const artwork = landscape || portrait;
 const logo = imagePath(detail?.data?.logo);
 const [failedLogo,setFailedLogo] = useState<string>();
 const description = detail?.data?.description || item.description;
 const runtime = detail?.data?.runtime;
 const seasonCount = seasons.filter(season => season.number > 0).length;
 const facts = [item.type === 'tv' ? 'Series' : 'Movie',item.year,
  runtime && runtime > 0 && `${runtime} min`,seasonCount > 0 && `${seasonCount} ${seasonCount === 1 ? 'season' : 'seasons'}`].filter(Boolean);
 const mediaIcon = item.type === 'tv' ? <Tv aria-hidden="true"/> : <Clapperboard aria-hidden="true"/>;
 return <div className="orbit-title-details">
  <div className="orbit-title-hero" data-artwork={Boolean(artwork)}>
   {artwork ? <picture className="orbit-title-art">
    {portrait && <source media="(max-width: 650px)" srcSet={portrait}/>}
    <img alt="" src={artwork} decoding="async" onError={event => {
     const url = event.currentTarget.currentSrc;
     if (url) setFailedArtwork(previous => previous.includes(url) ? previous : [...previous,url]);
    }}/>
   </picture> : <span className="orbit-title-placeholder">{mediaIcon}</span>}
   <div className="orbit-title-summary">
    <h2 tabIndex={-1}>{logo && logo !== failedLogo ? <img className="orbit-title-logo" src={image(logo,'w500')} alt={item.title} onError={() => setFailedLogo(logo)}/> : <span className="orbit-title-text" title={item.title}>{item.title}</span>}</h2>
    <ul className="orbit-title-facts">
     {isRated(item.rating) && <li className="orbit-title-rating"><Star aria-hidden="true" size={14} fill="currentColor"/> TMDB {item.rating.toFixed(1)}</li>}
     {facts.map(fact => <li key={String(fact)}>{fact}</li>)}
    </ul>
    {!!genreNames?.length && <p className="orbit-title-genres">{genreNames.join(' · ')}</p>}
    {futurePremiere && <p className="orbit-title-premiere">Series premieres <time dateTime={futurePremiere}>{dateLabel(futurePremiere)}</time></p>}
    {description && <div className="orbit-overview">
     <p className="orbit-description">{showOverview || description.length <= 210 ? description : description.slice(0,210).replace(/\s+\S*$/u,'')+'…'}</p>
     {description.length > 210 && <button type="button" className="orbit-overview-toggle" aria-expanded={showOverview} onClick={() => setShowOverview(!showOverview)}>{showOverview ? 'Show less' : 'Read more'}</button>}
    </div>}
    {!detail && <p className="orbit-title-status" role="status">Loading title information…</p>}
    {detail?.error && <p className="orbit-title-status" role="status">{detail.error}</p>}
    <div className="orbit-title-actions">
     {item.type === 'movie' && <button type="button" className="stream-primary" aria-disabled={playbackPending}
      onClick={() => onSource(item.title,movieKey,{title:item.title,year:item.year,
       originalTitle:item.originalTitle !== item.title ? item.originalTitle : undefined})}>
      <Play size={18} aria-hidden="true" fill="currentColor"/>{inProgress(movie) ? 'Resume' : 'Play'}
     </button>}
     {item.type === 'tv' && season && primaryEpisode && <button type="button" className="stream-primary" aria-disabled={playbackPending}
      onClick={() => playEpisode(onSource,item,season.number,primaryEpisode.episode)}>
      <Play size={18} aria-hidden="true" fill="currentColor"/>{resumeEpisode ? 'Resume' : 'Play'}
     </button>}
     {resume && resume.duration > 0 && <div className="orbit-title-progress">
      {remaining > 0 && <span>{remaining} min left</span>}
      <progress aria-label="Playback progress" value={Math.min(resume.position,resume.duration)} max={resume.duration}/>
     </div>}
     {(actions || (item.type === 'tv' && season)) && <div className="orbit-title-secondary">
      {item.type === 'tv' && season && <button type="button" aria-controls={episodesId} onClick={() => {
       episodesHeading.current?.focus({preventScroll:true});
       episodesHeading.current?.scrollIntoView({block:'start'});
      }}><List size={19} aria-hidden="true"/>Browse episodes</button>}
      {actions}
     </div>}
    </div>
   </div>
  </div>
  <div className="orbit-title-sections">
   {item.type === 'tv' && (season ? <EpisodeBrowser {...props} seasons={seasons} season={season} onSeason={number => {
    setSeasonNumber(number);
    rememberSeason?.(number);
   }}
    episodes={episodes} details={episodeDetails} seriesUpcoming={Boolean(futurePremiere)} heading={episodesHeading} id={episodesId}/> :
    detail?.data && <p>No seasons available.</p>)}
   {!!detail?.data?.cast?.length && <CastDetails cast={detail.data.cast} current={item} onOpenTitle={props.onOpenTitle}/>}
  </div>
 </div>;
}
