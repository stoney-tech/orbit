import {useEffect,useRef,useState} from 'react';
import {Download,Check,Search as SearchIcon,X,Play,Music2} from 'lucide-react';
import Art from '../../app/art';
import {native} from '../bridge';
type Video={id:string;title:string;artist:string;duration:number;thumbnail:string;url:string};
const duration=(seconds:number)=>seconds>0?`${Math.floor(seconds/60)}:${String(Math.floor(seconds%60)).padStart(2,'0')}`:'';
export default function Search({onClose,library=[],onPlayLibrary}:{onClose:()=>void;library?:any[];onPlayLibrary?:(id:string,ids:string[])=>void;[key:string]:any}){
 const [query,setQuery]=useState(''),[results,setResults]=useState<Video[]>([]),[searching,setSearching]=useState(false),[error,setError]=useState(''),[message,setMessage]=useState(''),[downloading,setDownloading]=useState<string|null>(null),[downloaded,setDownloaded]=useState<Set<string>>(()=>new Set());
 const alive=useRef(true);
 useEffect(()=>{alive.current=true;return()=>{alive.current=false;void native().library('youtube-search-cancel').catch(()=>{});};},[]);
 useEffect(()=>{
  let cancelled=false;const value=query.trim();setResults([]);setError('');
  if(value.length<2){setSearching(false);return;}
  setSearching(true);
  const timer=setTimeout(()=>{void native().library('youtube-search',{query:value}).then(items=>{if(!cancelled)setResults(items);}).catch(e=>{if(!cancelled)setError(String(e.message).replace(/^Error invoking remote method '[^']+': Error:\s*/,''));}).finally(()=>{if(!cancelled)setSearching(false);});},450);
  return()=>{cancelled=true;clearTimeout(timer);void native().library('youtube-search-cancel').catch(()=>{});};
 },[query]);
 const tracks=query.trim()?library.filter(t=>(t.title+' '+t.artist+' '+t.album).toLowerCase().includes(query.trim().toLowerCase())).slice(0,50):[];
 async function download(video:Video){
  if(downloading||downloaded.has(video.id))return;
  setDownloading(video.id);setMessage('Downloading MP3…');
  try{await native().library('youtube-mp3',{url:video.url});if(alive.current){setDownloaded(previous=>new Set([...previous,video.id]));setMessage('Added to your music library.');}}
  catch(e){if(alive.current)setMessage(String((e as Error).message).replace(/^Error invoking remote method '[^']+': Error:\s*/,''));}
  finally{if(alive.current)setDownloading(null);}
 }
 return <div className="overlay"><section className="dialog music-search-dialog" role="dialog" aria-modal="true" aria-labelledby="music-search-title" onKeyDown={e=>{if(e.key==='Escape'){e.stopPropagation();onClose();}}}>
  <header className="music-search-header"><h2 id="music-search-title">Music search</h2><button className="icon-button" aria-label="Close search" onClick={onClose}><X/></button></header>
  <div className="music-search-input"><SearchIcon aria-hidden="true"/><input type="search" autoFocus aria-label="Search music or paste a YouTube link" value={query} onChange={e=>setQuery(e.target.value)} placeholder="Song, artist, album or YouTube link"/>{query&&<button className="icon-button" aria-label="Clear search" onClick={()=>setQuery('')}><X size={20}/></button>}</div>
  <div className="music-search-content">
   {!query.trim()&&<div className="music-search-empty"><Music2 size={38}/><p>Find songs in your library or download music from YouTube.</p></div>}
   {!!tracks.length&&<section aria-label="Library results"><h3>Your library</h3>{tracks.map(t=><div className="music-search-row" key={t.id}><Art seed={t.artist+t.album} track={t}/><div className="music-search-copy"><strong>{t.title}</strong><small>{t.artist} · {t.album}</small></div><button className="icon-button" aria-label={'Play '+t.title} onClick={()=>{onPlayLibrary?.(t.id,tracks.map(t=>t.id));onClose();}}><Play/></button></div>)}</section>}
   {query.trim().length>=2&&<section aria-label="YouTube results" aria-busy={searching}><h3>YouTube</h3>{searching&&<p role="status">Searching YouTube…</p>}{error&&<p role="alert">{error}</p>}{!searching&&!error&&!results.length&&<p>No YouTube results found.</p>}{results.map(video=><div className="music-search-row" key={video.id}><img src={video.thumbnail} alt="" loading="lazy" onError={e=>{e.currentTarget.style.visibility='hidden';}}/><div className="music-search-copy"><strong>{video.title}</strong><small>{video.artist}{video.duration>0&&` · ${duration(video.duration)}`}</small></div><button className="music-search-download" disabled={!!downloading||downloaded.has(video.id)} aria-label={downloaded.has(video.id)?'Downloaded '+video.title:'Download MP3: '+video.title} onClick={()=>void download(video)}>{downloaded.has(video.id)?<Check size={22}/>:<Download size={22}/>}<span>{downloaded.has(video.id)?'Downloaded':downloading===video.id?'Downloading…':'Download'}</span></button></div>)}</section>}
  </div>
  <p className="music-search-status" role="status">{message||'MP3 · best available audio'}</p>
 </section></div>;
}
