'use client';

import {useEffect,useRef,useState} from 'react';
import {ChevronDown,Clapperboard,Play,X} from 'lucide-react';
import {imagePath} from '../../lib/stream-catalog';
import type {BrowserEpisode,EpisodeLookup,EpisodeLookupFeedback} from './browser-video';
import './player-episodes.css';

type Season = {number:number;name:string};
type Episode = {number:number;name:string;description?:string;still?:string|null;runtime?:number|null;date?:string|null};
type Progress = {position:number;duration:number};
type Props = {
 seriesTitle:string;
 seriesId?:string;
 currentId:string;
 episodeEntries:BrowserEpisode[];
 currentPlayback:Progress;
 autoplay:boolean;
 onToggleAutoplay:()=>void;
 onClose:()=>void;
 onSelect:(entry:BrowserEpisode)=>void;
 onLookup?:(entry:EpisodeLookup)=>void;
 lookupFeedback?:EpisodeLookupFeedback;
};

function useEpisodeCatalogue<T>(url?:string) {
 const [result,setResult] = useState<{url:string;data?:T;failed?:boolean}>();
 useEffect(() => {
  if (!url) return;
  const controller = new AbortController();
  void fetch(url,{signal:controller.signal}).then(async response => {
   if (!response.ok) throw new Error('Episode metadata is unavailable.');
   const data = await response.json() as T;
   if (!controller.signal.aborted) setResult({url,data});
  }).catch(() => {
   if (!controller.signal.aborted) setResult({url,failed:true});
  });
  return () => controller.abort();
 },[url]);
 return result?.url === url ? result : undefined;
}

function releaseDate(value?:string|null) {
 if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return;
 const date = new Date(value);
 return Number.isFinite(date.getTime()) && date.toISOString().slice(0,10) === value ? date : undefined;
}

function titleFromEntry(entry:BrowserEpisode) {
 const separator = ` · S${entry.season} E${entry.episode} · `;
 const index = entry.title.lastIndexOf(separator);
 return index > 0 ? entry.title.slice(index+separator.length) : entry.title;
}

export default function PlayerEpisodes({
 seriesTitle,seriesId,currentId,episodeEntries,currentPlayback,autoplay,onToggleAutoplay,onClose,onSelect,onLookup,lookupFeedback,
}:Props) {
 const heading = useRef<HTMLHeadingElement>(null);
 const list = useRef<HTMLUListElement>(null);
 const current = episodeEntries.find(entry => entry.id === currentId);
 const [selectedSeason,setSelectedSeason] = useState(current?.season);
 const [expanded,setExpanded] = useState<string>();
 const [failedArtwork,setFailedArtwork] = useState<ReadonlySet<string>>(() => new Set());
 const endpoint = seriesId && /^[1-9]\d{0,9}$/.test(seriesId) ? `/api/stream/catalog?type=tv&id=${seriesId}` : undefined;
 const series = useEpisodeCatalogue<{seasons?:Season[];year?:number}>(endpoint);
 const seasons = new Map(episodeEntries.flatMap(entry =>
  entry.season === undefined ? [] : [[entry.season,entry.season === 0 ? 'Specials' : `Season ${entry.season}`] as const]));
 for (const season of series?.data?.seasons ?? []) {
  seasons.set(season.number,season.number === 0 ? 'Specials' : season.name || `Season ${season.number}`);
 }
 const seasonNumbers = [...seasons.keys()].sort((a,b) => a-b);
 const season = selectedSeason ?? current?.season ?? seasonNumbers.find(number => number > 0) ?? seasonNumbers[0];
 const seasonUrl = endpoint && season !== undefined ? `${endpoint}&season=${season}` : undefined;
 const seasonDetails = useEpisodeCatalogue<{episodes?:Episode[]}>(seasonUrl);
 const metadata = new Map((seasonDetails?.data?.episodes ?? []).map(episode => [episode.number,episode]));
 const saved = episodeEntries.filter(entry => entry.season === season || entry.season === undefined);
 const byNumber = new Map(saved.flatMap(entry => entry.episode === undefined ? [] : [[entry.episode,entry] as const]));
 const numbers = [...new Set([...metadata.keys(),...byNumber.keys()])].sort((a,b) => a-b);
 const rows = [
  ...numbers.map(number => ({key:`episode-${number}`,entry:byNumber.get(number),info:metadata.get(number),number})),
  ...saved.filter(entry => entry.episode === undefined).map(entry => ({key:entry.id,entry,info:undefined,number:undefined})),
 ];
 const readingSeason = !!seasonUrl && !seasonDetails;
 const today = new Date();
 const localDate = [today.getFullYear(),today.getMonth()+1,today.getDate()]
  .map(value => String(value).padStart(2,'0')).join('-');

 useEffect(() => {heading.current?.focus();},[]);

 function changeSeason(number:number) {
  if (number === season) return;
  setExpanded(undefined);
  setSelectedSeason(number);
  if (list.current) list.current.scrollTop = 0;
 }

 return <section className="orbit-video-episodes" role="dialog" aria-modal="true" aria-labelledby="orbit-video-episodes-title">
  <div className="orbit-video-episode-head">
   <header>
    <div>
     <h3 id="orbit-video-episodes-title" ref={heading} tabIndex={-1}>Episodes</h3>
     {seriesTitle && <p>{seriesTitle}</p>}
    </div>
    <button type="button" aria-label="Close episode browser" onClick={onClose}><X size={22} aria-hidden="true"/></button>
   </header>
   <label className="orbit-autoplay-option">
    <span>Auto next</span>
    <input type="checkbox" role="switch" aria-label="Autoplay next episode" checked={autoplay} onChange={onToggleAutoplay}/>
   </label>
   {!!seasonNumbers.length && <div className="orbit-video-season-chips" role="group" aria-label="Seasons">
    {seasonNumbers.map(number => <button type="button" key={number} aria-pressed={season === number} onClick={() => changeSeason(number)}>
     {seasons.get(number)}
    </button>)}
   </div>}
  </div>
  {lookupFeedback?.message && <p className="orbit-video-episode-message" role="status">{lookupFeedback.message}</p>}
  {lookupFeedback?.action}
  {!rows.length && <p className="orbit-video-episode-message" role="status">
   {readingSeason ? 'Loading episodes…' : seasonDetails?.failed ? 'Episode information is unavailable.' : 'No episodes are available in this season.'}
  </p>}
  <ul className="orbit-video-episode-rows" ref={list} aria-label="Episodes">
   {rows.map(({key,entry,info,number}) => {
    const currentEpisode = entry?.id === currentId;
    const progress = currentEpisode ? currentPlayback : entry;
    const watched = !currentEpisode && !!entry && entry.duration > 0 && entry.position >= entry.duration;
    const date = releaseDate(info?.date);
    const upcoming = !!date && !!info?.date && info.date > localDate;
    const canLookUp = !!onLookup && !!date && !upcoming && season !== undefined && number !== undefined;
    const canPlay = !!entry || canLookUp;
    const title = info?.name || (entry ? titleFromEntry(entry) : `Episode ${number}`);
    const still = imagePath(info?.still);
    const showArtwork = !!still && !failedArtwork.has(still);
    const runtime = info?.runtime ? `${info.runtime}m` : entry && entry.duration >= 60 ? `${Math.floor(entry.duration/60)}m` : '';
    const episodeLabel = number === undefined ? '' : season !== undefined && info ? `S${season} E${number}` : `Episode ${number}`;
    const state = currentEpisode ? 'Now playing' : watched ? 'Watched' : upcoming ? 'Coming soon' : !canPlay ? 'Unavailable' : '';
    const open = expanded === key;
    return <li key={key} data-episode-current={currentEpisode}>
     <div className="orbit-video-episode-row">
      <button type="button" className="orbit-video-episode-play" aria-label={entry?.title}
       aria-current={currentEpisode ? 'true' : undefined} disabled={!canPlay || (!entry && lookupFeedback?.pending)} onClick={() => {
        if (entry) onSelect(entry);
        else if (canLookUp && season !== undefined && number !== undefined) {
         onLookup?.({title:seriesTitle,year:series?.data?.year,season,episode:number,episodeTitle:title});
        }
       }}>
       <span className="orbit-video-episode-art" aria-hidden="true">
        {showArtwork ? <img alt="" src={`https://image.tmdb.org/t/p/w500${still}`} loading="lazy" decoding="async"
         onError={() => setFailedArtwork(previous => new Set([...previous,still]))}/> : <Clapperboard size={25}/>}
       </span>
       <span className="orbit-video-episode-info">
        <strong>{title}</strong>
        <small>{[episodeLabel,runtime,state].filter(Boolean).join(' · ')}</small>
        {progress && progress.duration > 0 && progress.position > 0 && !watched &&
         <progress aria-label={`Progress for ${title}`} max={progress.duration} value={Math.min(progress.position,progress.duration)}/>}
       </span>
       {!info?.description && canPlay && !currentEpisode && <Play className="orbit-video-episode-play-icon" size={16} aria-hidden="true"/>}
      </button>
      {info?.description && <button className="orbit-video-episode-expand" type="button" aria-expanded={open}
       aria-label={`${open ? 'Hide' : 'Show'} details for ${title}`} onClick={() => setExpanded(open ? undefined : key)}>
       <ChevronDown size={17} aria-hidden="true"/>
      </button>}
     </div>
     {open && <p className="orbit-video-episode-overview">{info?.description}</p>}
    </li>;
   })}
  </ul>
 </section>;
}
