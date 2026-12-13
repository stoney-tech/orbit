'use client';

import {useCallback,useEffect,useMemo,useRef,useState,type ReactNode} from 'react';
import {ArrowLeft,Check,ChevronDown,Download,Film,Link2,LoaderCircle,Play,Search,X} from 'lucide-react';
import {formatTorBoxReference,torBoxKinds,type TorBoxKind,type TorBoxVideo} from '../../lib/stream-torbox-ref';
import {ComputerTorBoxSearchError,searchComputerTorBox} from './computer-torbox-search';
import BrowserSessionLink from '../settings/browser-session-link';
import {describeTorBoxFile} from '../../lib/stream-playback-lookup';
import {useTorBoxFileArtwork} from './use-torbox-file-artwork';
import './torbox-videos.css';

type Props = {
 title?:string;
 busy:boolean;
 playback?:{key:string;pending:boolean;message:string};
 onSelect:(video:TorBoxVideo)=>void;
 onClose:()=>void;
 onUseDirect:()=>void;
 onDownload?:(video:TorBoxVideo)=>void;
 downloadState?:(video:TorBoxVideo)=>string|undefined;
 downloads?:ReactNode;
};

const categoryLabels:Record<TorBoxKind,string> = {torrent:'Torrents',usenet:'Usenet',webdl:'Web downloads'};
type SearchFallback = 'offline'|'error';
type LibraryPage = {kind:TorBoxKind;offset:number}|{term:string;cursor?:string;fallback?:SearchFallback};
type LibraryResponse = {videos?:TorBoxVideo[];nextOffset?:number|null;nextCursor?:string|null;partial?:boolean;error?:string};

export default function TorBoxVideos({title,busy,playback,onSelect,onClose,onUseDirect,onDownload,downloadState,downloads}:Props) {
 const [videos,setVideos] = useState<TorBoxVideo[]>([]);
 const [kind,setKind] = useState<TorBoxKind>('torrent');
 const [page,setPage] = useState<LibraryPage>({kind:'torrent',offset:0});
 const [nextPage,setNextPage] = useState<LibraryPage|null>(null);
 const [revision,setRevision] = useState(0);
 const [loading,setLoading] = useState(true);
 const [searchFallback,setSearchFallback] = useState<SearchFallback>();
 const [partial,setPartial] = useState(false);
 const [error,setError] = useState('');
 const [needsKey,setNeedsKey] = useState(false);
 const [query,setQuery] = useState('');
 const [limit,setLimit] = useState(24);
 const panel = useRef<HTMLDialogElement>(null);
 const list = useRef<HTMLUListElement>(null);
 const heading = useRef<HTMLHeadingElement>(null);
 const filter = useRef<HTMLInputElement>(null);
 const term = query.trim().length >= 2 ? query.trim() : '';
 const search = 'term' in page ? page.term : '';
 const waiting = search !== term;
 const files = useMemo(() => videos.slice(0,limit).map(video => ({
  video,key:formatTorBoxReference(video),filename:video.title,description:describeTorBoxFile(video.title),
 })),[videos,limit]);
 const artworkFor = useTorBoxFileArtwork(list,files,waiting);
 const resetResults = useCallback(() => {
  setVideos([]);
  setNextPage(null);
  setLimit(24);
  setError('');
  setPartial(false);
  setSearchFallback(undefined);
 },[]);

 useEffect(() => {
  const dialog = panel.current;
  if (!dialog) return;
  dialog.showModal();
  heading.current?.focus({preventScroll:true});
  return () => dialog.close();
 },[]);
 useEffect(() => {
  if (!waiting) return;
  const timer = window.setTimeout(() => {
   resetResults();
   setPage(term ? {term} : {kind,offset:0});
  },term ? 350 : 0);
  return () => window.clearTimeout(timer);
 },[kind,resetResults,term,waiting]);

 useEffect(() => {
  if (waiting) return;
  const controller = new AbortController();
  const {signal} = controller;
  setLoading(true);
  setError('');
  setNeedsKey(false);
  const searchPage = 'term' in page ? page : undefined;
  let fallback = searchPage?.fallback;
  setSearchFallback(fallback);

  async function loadPage() {
   let result:LibraryResponse|undefined;
   let continuation = 'term' in page ? Boolean(page.cursor) : page.offset > 0;
   if (searchPage && !fallback) {
    try {
     result = await searchComputerTorBox(searchPage.term,searchPage.cursor,signal);
    } catch (problem) {
     signal.throwIfAborted();
     if (problem instanceof ComputerTorBoxSearchError && [400,401,403,429].includes(problem.status ?? 0)) throw problem;
     fallback = problem instanceof ComputerTorBoxSearchError && problem.code === 'computer-offline' ? 'offline' : 'error';
     setSearchFallback(fallback);
     // The website and desktop may have different TorBox libraries.
     continuation = false;
    }
   }
   if (!result) {
    const params = 'term' in page ? new URLSearchParams({kind:'all',q:page.term}) :
     new URLSearchParams({kind:page.kind,offset:String(page.offset)});
    if (searchPage?.cursor && continuation) params.set('cursor',searchPage.cursor);
    const response = await fetch('/api/stream/torbox?' + params,{signal});
    const payload = await response.json().catch(() => null) as LibraryResponse|null;
    signal.throwIfAborted();
    if (!response.ok || !Array.isArray(payload?.videos)) {
     setNeedsKey(response.status === 409);
     throw Error(payload?.error || 'Your TorBox library could not load.');
    }
    result = payload;
   }
   signal.throwIfAborted();
   setPartial(result.partial === true);
   setNextPage('term' in page ?
    typeof result.nextCursor === 'string' ? {term:page.term,cursor:result.nextCursor,fallback} : null :
    typeof result.nextOffset === 'number' ? {kind:page.kind,offset:result.nextOffset} : null);
   const found = result.videos ?? [];
   if (!continuation) setLimit(24);
   setVideos(previous => [...new Map([...(continuation ? previous : []),...found]
    .map(video => [formatTorBoxReference(video),video])).values()]);
  }

  void loadPage().catch(problem => {
   if (!signal.aborted) setError(problem instanceof Error ? problem.message : 'Your TorBox library could not load.');
  }).finally(() => {
   if (!signal.aborted) setLoading(false);
  });
  return () => controller.abort();
 },[page,revision,waiting]);

 function browse(value:TorBoxKind) {
  if (kind === value && !query && !search) return;
  setKind(value);
  setQuery('');
  resetResults();
  setPage({kind:value,offset:0});
 }

 function closePicker(action:()=>void) {
  panel.current?.close();
  action();
 }

 return <dialog ref={panel} id="orbit-torbox-picker" className="orbit-torbox orbit-torbox-panel" aria-labelledby="torbox-videos-heading"
  onCancel={event => {event.preventDefault();closePicker(onClose);}}>
  <header className="orbit-torbox-heading">
   <button className="orbit-torbox-close" type="button" onClick={() => closePicker(onClose)}
    aria-label="Close TorBox videos"><ArrowLeft size={21} aria-hidden="true"/></button>
   <div>
    <h2 id="torbox-videos-heading" ref={heading} tabIndex={-1}>{title ? 'Choose a TorBox file' : 'TorBox videos'}</h2>
    {title && <p>{title}</p>}
   </div>
  </header>
  <div className="orbit-torbox-content">
  <div className="orbit-torbox-sections" role="group" aria-label="TorBox library section">
   {torBoxKinds.map(value => <button type="button" key={value} aria-pressed={!term && kind === value} disabled={busy || playback?.pending}
    onClick={() => browse(value)}>{categoryLabels[value]}</button>)}
  </div>
  <div className="orbit-torbox-tools">
   <form className="orbit-torbox-search-form" role="search" aria-label="Search TorBox API"
    onSubmit={event => {
     event.preventDefault();
     if (!term) return;
     if (waiting) resetResults();
     setPage({term});
    }}>
    <div className="orbit-torbox-search">
     <Search size={18} aria-hidden="true"/>
     <input ref={filter} type="search" aria-label="Search TorBox API" placeholder="Search TorBox videos" maxLength={160}
      enterKeyHint="search" autoCapitalize="none" value={query} onChange={event => setQuery(event.target.value)}/>
     {query && <button type="button" aria-label="Clear file search" onClick={() => {
      setQuery('');
      if (search) {resetResults();setPage({kind,offset:0});}
      filter.current?.focus();
     }}><X size={18} aria-hidden="true"/></button>}
     <button type="submit" aria-label="Search files" disabled={!term || (!waiting && loading)}><Search size={17} aria-hidden="true"/></button>
    </div>
   </form>
   <button type="button" className="orbit-torbox-direct" onClick={() => closePicker(onUseDirect)}><Link2 size={17} aria-hidden="true"/>Use a direct link</button>
  </div>
  {(waiting || loading) && <p className="orbit-torbox-feedback" role="status">{term ?
   !waiting && searchFallback ? 'Searching the TorBox API…' : 'Searching TorBox on your computer…' : 'Loading TorBox videos…'}</p>}
  {!waiting && !loading && search && !error && <p className="orbit-torbox-feedback" role="status">
   {searchFallback === 'offline' ? 'Your computer is unavailable. Showing TorBox API results.' : searchFallback === 'error' ?
    'Your computer could not finish the search. Showing TorBox API results.' : 'Results from your paired computer.'}
  </p>}
  {!waiting && error && <div className="orbit-torbox-feedback" role="status">
   <p>{error}</p>
   {needsKey && <BrowserSessionLink href="/settings" onClick={() => closePicker(onClose)}>Open Settings</BrowserSessionLink>}
   {(search || !needsKey) && <button type="button" onClick={() => setRevision(value => value+1)}>Try again</button>}
  </div>}
  {!waiting && !loading && !error && partial && <p className="orbit-torbox-feedback" role="status">
   Some TorBox results could not load. Select Search more files to continue.
  </p>}
  {!waiting && !loading && !error && !partial && !videos.length && <p className="orbit-torbox-feedback" role="status">
   {nextPage ? (search ? 'No matches in the files checked so far.' : 'This page has no playable videos.') :
    search ? 'No completed videos matched this file search.' : 'No completed playable videos found in this section.'}
  </p>}
  {!waiting && !!files.length && <ul className="orbit-torbox-rows" ref={list}>{files.map(({video,key,description}) => {
   const state = downloadState?.(video);
   const artwork = artworkFor(description);
   const label = artwork?.title ?? description.title;
   const episode = description.episode === undefined ? undefined : `S${String(description.season).padStart(2,'0')} E${String(description.episode).padStart(2,'0')}`;
   const facts = [episode,description.kind === 'movie' ? description.year : undefined,description.format].filter(Boolean).join(' · ');
   const opening = playback?.key === key && playback.pending;
   const playbackError = playback?.key === key && !playback.pending ? playback.message || 'This video could not open. Try again.' : undefined;
   return <li className="orbit-torbox-row" key={key} data-tor-box-file={key}>
    <span className="orbit-torbox-file-art"><Film aria-hidden="true" size={21}/>
     {artwork?.poster && <img key={artwork.poster} src={artwork.poster} alt="" loading="lazy"
      onError={event => {event.currentTarget.hidden=true;}}/>}
    </span>
    <div className="orbit-torbox-file-copy">
     <strong>{label}</strong>
     {facts && <small className="orbit-torbox-file-facts">{facts}</small>}
     {search && <small className="orbit-torbox-result-kind">{categoryLabels[video.kind ?? 'torrent']}</small>}
     {(state === 'saved' || state === 'exists') && <small className="orbit-torbox-state" data-state="saved"><Check size={13} aria-hidden="true"/>Saved in folder</small>}
     {opening && <small className="orbit-torbox-state" role="status"><LoaderCircle size={15} className="orbit-video-loading" aria-hidden="true"/> Opening video…</small>}
     {playbackError && <small className="orbit-torbox-state" role="status">{playbackError}</small>}
     <details className="orbit-torbox-file-details"><summary>File details</summary><p>{video.title}</p></details>
    </div>
    <div className="orbit-torbox-file-actions">
     <button className="orbit-torbox-primary" type="button" disabled={busy || playback?.pending} aria-label={(title ? 'Use ' : 'Play ') + (artwork ? label + (episode ? ' ' + episode : '') : video.title)} onClick={() => onSelect(video)}><Play size={17} aria-hidden="true"/><span>{title ? 'Use this file' : 'Play'}</span></button>
     {onDownload && /\.(?:mp4|m4v|mov|webm)$/i.test(video.title) && !state && <button type="button"
      aria-label={'Save ' + video.title + ' to folder'} onClick={() => onDownload(video)}><Download size={17} aria-hidden="true"/><span>Save to folder</span></button>}
    </div>
   </li>;
  })}</ul>}
  <div className="orbit-torbox-more">
   {!waiting && videos.length > limit && <button type="button" onClick={() => setLimit(value => value+24)}>Show more loaded videos</button>}
   {!waiting && !loading && !error && nextPage && <button type="button" onClick={() => setPage(nextPage)}><ChevronDown size={16} aria-hidden="true"/>{search ? 'Search more files' : 'Load next TorBox page'}</button>}
  </div>
  {downloads && <div className="orbit-torbox-download-area">{downloads}</div>}
  </div>
 </dialog>;
}
