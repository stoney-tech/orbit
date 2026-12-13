'use client';

import {useId,useRef,useState,type RefObject} from 'react';
import {ArrowLeft,Film,Play,RotateCcw,Search,Trash2} from 'lucide-react';
import {titleRelevance} from '../../lib/stream-catalog';
import {watchHistory,type WatchHistoryFilter,type WatchHistoryItem} from '../../lib/watch-history';
import './watch-history.css';

const pageSize = 20;
const filters = [
 ['all','All activity'],['in-progress','In progress'],['completed','Completed'],
] as const;

function clock(seconds:number) {
 const minutes = Math.floor(seconds/60);
 const remainder = String(Math.floor(seconds%60)).padStart(2,'0');
 if (minutes < 60) return `${minutes}:${remainder}`;
 return `${Math.floor(minutes/60)}:${String(minutes%60).padStart(2,'0')}:${remainder}`;
}

export default function WatchHistory({items,onPlay,onRemove,dialog,trigger,getArtwork}:{
 items:readonly WatchHistoryItem[];
 onPlay:(id:string)=>void;
 onRemove:(id:string)=>Promise<void>;
 dialog:RefObject<HTMLDialogElement|null>;
 trigger:RefObject<HTMLElement|null>;
 getArtwork:(key:string)=>string|undefined;
}) {
 const closingToPlay = useRef(false);
 const headingId = useId();
 const [filter,setFilter] = useState<WatchHistoryFilter>('all');
 const [limit,setLimit] = useState(pageSize);
 const [query,setQuery] = useState('');
 const [confirmId,setConfirmId] = useState<string>();
 const [removing,setRemoving] = useState(false);
 const [error,setError] = useState('');
 const entries = watchHistory(items,filter).filter(item => !query.trim() || titleRelevance(item.title,query) > 0);
 const dateFormat = new Intl.DateTimeFormat(undefined,{dateStyle:'medium'});
 const grouped = new Map<string,typeof entries>();
 const entriesById = new Map(items.map(item => [item.id,item]));
 for (const entry of entries.slice(0,limit)) {
  const date = new Date(entry.updatedAt);
  const label = Number.isFinite(date.getTime()) && entry.updatedAt > 0 ? dateFormat.format(date) : 'Earlier';
  const group = grouped.get(label) ?? [];
  group.push(entry);
  grouped.set(label,group);
 }

 async function removeEntry(id:string) {
  setRemoving(true);
  setError('');
  try {
   await onRemove(id);
   setConfirmId(undefined);
  } catch {
   setError('Could not remove this viewing entry. Try again.');
  } finally {setRemoving(false);}
 }

 return <dialog className="orbit-watch-history" aria-labelledby={headingId} ref={dialog}
   onClose={() => {
    if (!closingToPlay.current) trigger.current?.focus({preventScroll:true});
    closingToPlay.current = false;
    setConfirmId(undefined);
    setError('');
   }}
   onClick={event => {if (event.target === event.currentTarget) dialog.current?.close();}}>
   <div className="orbit-watch-history-content">
    <header className="orbit-watch-history-heading">
     <button type="button" autoFocus aria-label="Close watch history" onClick={() => dialog.current?.close()}><ArrowLeft size={21}/></button>
     <div><h2 id={headingId}>Viewing history</h2><p>This profile only</p></div>
    </header>
    <div className="orbit-watch-history-filters">
     <label className="stream-watchlist-search"><Search size={18} aria-hidden="true"/>
      <input type="search" aria-label="Search viewing history" placeholder="Search viewing history" value={query}
       onChange={event => {setQuery(event.target.value);setLimit(pageSize);}}/>
     </label>
     <label className="orbit-watch-history-filter">Show
      <select value={filter} onChange={event => {setFilter(event.target.value as WatchHistoryFilter);setLimit(pageSize);}}>
       {filters.map(([value,label]) => <option key={value} value={value}>{label}</option>)}
      </select>
     </label>
    </div>
    {error && <p role="alert">{error}</p>}
    {!entries.length && <p role="status">{filter === 'all' && !query.trim() ? 'Watched videos and episodes will appear here.' : 'No viewing activity matches these filters.'}</p>}
    {[...grouped].map(([date,activity]) => <section className="orbit-watch-history-group" key={date}>
     <h3>{date}</h3>
     <ul className="orbit-watch-history-list">
     {activity.map(entry => {
      const status = entry.completed ? 'Finished' : clock(entry.position) + ' watched';
      const key = entry.episode ? 'tmdb:tv:' + entry.episode.series : entriesById.get(entry.id)?.catalogKey;
      const artwork = key ? getArtwork(key) : undefined;
      const action = entry.completed ? 'Play again' : 'Resume';
      return <li key={entry.id}>
       <span className="orbit-watch-history-art"><Film size={22} aria-hidden="true"/>
        {artwork && <img key={artwork} src={artwork} alt="" loading="lazy" onError={event => {event.currentTarget.hidden=true;}}/>}
       </span>
       <div className="orbit-watch-history-info">
        <strong>{entry.title}</strong>
        <span>{entry.episode && `Season ${entry.episode.season} · Episode ${entry.episode.number} · `}{status}</span>
        {entry.duration !== undefined && <progress aria-label={`Playback progress for ${entry.title}`}
         value={Math.min(entry.position,entry.duration)} max={entry.duration}/>}
       </div>
       <div className="orbit-watch-history-actions">
        <button type="button" aria-label={`${action} ${entry.title}`}
         onClick={() => {
          closingToPlay.current = true;
          dialog.current?.close();
          trigger.current?.focus({preventScroll:true});
          onPlay(entry.id);
         }}>
         {entry.completed ? <RotateCcw size={16} aria-hidden="true"/> : <Play size={16} aria-hidden="true"/>}
         {action}
        </button>
        <button type="button" aria-label={`Remove ${entry.title} from viewing history`} title="Remove viewing entry"
         disabled={removing} onClick={() => {setConfirmId(entry.id);setError('');}}><Trash2 size={17} aria-hidden="true"/></button>
       </div>
       {confirmId === entry.id && <div className="orbit-watch-history-confirm">
        <p>Remove viewing progress for this video? The video will stay in your library.</p>
        <button type="button" disabled={removing} onClick={() => setConfirmId(undefined)}>Cancel</button>
        <button type="button" disabled={removing} onClick={() => void removeEntry(entry.id)}>Remove viewing entry</button>
       </div>}
      </li>;
     })}
    </ul></section>)}
    {entries.length > limit &&
     <button type="button" onClick={() => setLimit(value => value + pageSize)}>Show more activity</button>}
   </div>
  </dialog>;
}
