'use client';
import {createAudioGraph} from '../desktop/audio-engine';


import {useEffect,useMemo,useRef,useState} from 'react';
import {Disc3,Music2,Search,Heart,Shuffle,Play,Pause,SkipBack,SkipForward,Repeat,Repeat1,Library,Users,Plus,X,ListMusic,Volume2,MoreVertical,Download,Headphones,ArrowUpRight,Waves,ChevronRight,Upload,Trash2,Share2,ArrowLeft} from 'lucide-react';

import ArtworkTheme from './glass/artwork-theme';import {readTheme} from './glass/theme';
import Visualizer,{validVisualMode,visualModes,type VisualMode} from './visualizer';
import Art,{artFor} from './art';
import {groupAlbums} from './album-groups';
import {useMediaSession} from './media-session';
import OrbitLogo from './orbit-logo';
import LauncherBackground from './launcher-background';
import {defaultAppearance,type Appearance} from './appearance';
import ProviderSearch from './provider-search';
import ActionMenu from './action-menu';
import {useDownloadQueue} from './download-queue';
import Uploader from './uploader';
import {PlaybackOrder} from './playback-order';
import CommunityBrowser from './community-browser';
import Account,{type AccountUser} from './account';
import {readLocal,rememberedLocal,rememberLocal} from './local-media';

type Track={provider?:string;id:string;title:string;artist:string;album:string;duration:number;size:number;mime:string;artwork?:string;albumArtist?:string;source?:string;sourceAvatar?:string|null;owner_id?:string;visibility?:string;localUrl?:string;localName?:string;removed?:boolean;trackNumber?:number;discNumber?:number};
type Playlist={id:string;name:string;tracks:string[];shared?:boolean;automatic?:boolean};
const time=(s:number)=>!Number.isFinite(s)?'0:00':`${Math.floor(s/60)}:${String(Math.floor(s%60)).padStart(2,'0')}`;

export default function Player({tracks:initialTracks,canUpload=false,onSettings,onOrbitHome,appearance=defaultAppearance}:{tracks:Track[];canUpload?:boolean;onSettings?:()=>void;onOrbitHome?:()=>void;appearance?:Appearance}) {
 const isDesktop=typeof window!=='undefined'&&!!window.orbitDesktop;
 const isLinuxDesktop=isDesktop&&navigator.platform.startsWith('Linux');
 const [user,setUser]=useState<AccountUser|null>(null);
 const localInput=useRef<HTMLInputElement>(null);
 const localUrls=useRef<string[]>([]);
 const [community,setCommunity]=useState<{id:string;name:string;username:string;avatar:string|null;tracks:string[];user_id?:string;kind?:string;plays?:number;userPlays?:number}[]>([]);
 const [communityOpen,setCommunityOpen]=useState(false);
 async function loadCommunity(){setCommunityOpen(true);try{const r=await fetch('/api/community');if(!r.ok)throw Error();setCommunity(await r.json());}catch{setMessage('Community playlists could not load. Try again.');}}
 async function sharePlaylist(p:Playlist){if(!user){setMessage('Sign in to share a playlist.');return;}setPlaylists(previous=>previous.map(item=>item.id===p.id?{...item,shared:true}:item));setMessage('Playlist shared with Community. Only public songs are visible.');}
 const [tracks,setTracks]=useState(initialTracks);
 const libraryRequest=useRef(0);
 const [searchOpen,setSearchOpen]=useState(false),[downloadsOpen,setDownloadsOpen]=useState(false);
 const {jobs:downloads,enqueue}=useDownloadQueue(user?.id,refreshLibrary);
 const downloadJobs=Object.values(downloads);
 const pendingDownloads=downloadJobs.filter(job=>job.state==='queued'||job.state==='working').length;
 const [album,setAlbum]=useState('');const [selecting,setSelecting]=useState(false),[batch,setBatch]=useState<string[]>([]),[rename,setRename]=useState<{id:string;name:string}|null>(null);const sheetTouch=useRef(0);
 async function refreshLibrary(){const revision=++libraryRequest.current;try{const response=await fetch('/api/library',{cache:'no-store'});if(response.ok&&revision===libraryRequest.current){const rows=(await response.json() as Track[]).filter(t=>!t.mime.startsWith('video/'));setTracks(previous=>[...previous.filter(t=>t.id.startsWith('local-')),...rows]);if(window.orbitDesktop)setPlaylists(previous=>previous.map(p=>p.automatic?{...p,tracks:rows.map(t=>t.id)}:p));}}catch{}}
 useEffect(()=>{const refresh=()=>void refreshLibrary();window.addEventListener('orbit-library-change',refresh);return()=>window.removeEventListener('orbit-library-change',refresh);},[]);
 async function deleteOwnMusic(track:Track){if(isDesktop){if(!confirm('Remove '+track.title+' from Orbit? The original file will stay on disk.'))return;await window.orbitDesktop!.library('remove-track',{id:track.id});await refreshLibrary();return;}if(!user||track.owner_id!==user.id||!confirm(`Delete “${track.title}” from your library? Public copies will also disappear for other listeners.`))return;try{const response=await fetch('/api/admin/files',{method:'DELETE',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:track.id})});if(!response.ok)throw Error();await refreshLibrary();setMessage('File deleted.');}catch{setMessage('Could not delete this file. Try again.');}}
 const audio=useRef<HTMLAudioElement>(null); const playVersion=useRef(0);
 useEffect(()=>{setTracks(previous=>[...rememberedLocal('audio').filter(t=>!t.removed),...previous]);void refreshLibrary();const changed=(event:Event)=>{const next=(event as CustomEvent<AccountUser|null>).detail;setUser(next);if(audio.current){audio.current.pause();audio.current.removeAttribute('src');audio.current.load();}setCurrent(null);setQueue([]);void refreshLibrary();};window.addEventListener('orbit-account-change',changed);return()=>{window.removeEventListener('orbit-account-change',changed);for(const url of localUrls.current)URL.revokeObjectURL(url);};},[]);
 async function openLocal(files:File[]){if(window.orbitDesktop){await window.orbitDesktop.importDropped(files);await refreshLibrary();return;}const added:Track[]=[];for(const file of files){if(file.type.startsWith('audio/')||/\.(mp3|m4a|aac|flac|wav|ogg|opus|mp4)$/i.test(file.name)){const track=await readLocal(file,'audio');localUrls.current.push(track.localUrl!);added.push(track);}}setTracks(previous=>[...added,...previous.filter(t=>!added.some(a=>a.id===t.id))]);if(added[0])play(added[0],added.map(t=>t.id));}
 function removeLocal(track:Track){if(current?.id===track.id){audio.current?.pause();setCurrent(null);}if(track.localUrl)URL.revokeObjectURL(track.localUrl);rememberLocal(track,true);setTracks(previous=>previous.filter(t=>t.id!==track.id));setMessage('Removed from Orbit. Your original file is untouched; its added-file record is retained.');}

 const liveTheme=useRef(readTheme());useEffect(()=>{const update=(e:Event)=>{liveTheme.current=(e as CustomEvent).detail;};window.addEventListener('orbit-liquid-preview',update);return()=>window.removeEventListener('orbit-liquid-preview',update);},[]);
 const audioContext=useRef<AudioContext|null>(null);
 const analyser=useRef<AnalyserNode|null>(null);
 const nativeAudio=useRef<ReturnType<typeof createAudioGraph>|null>(null);
 useEffect(()=>()=>nativeAudio.current?.dispose(),[]);
 const [visualize,setVisualize]=useState(false);
 const [visualMode,setVisualMode]=useState<VisualMode>('xbox');
 useEffect(()=>{const update=()=>{try{setVisualMode(validVisualMode(localStorage.getItem('orbit-visualizer')));}catch{}};update();window.addEventListener('orbit-visualizer-change',update);return()=>window.removeEventListener('orbit-visualizer-change',update);},[]);
 function chooseVisual(value:VisualMode){setVisualMode(value);try{localStorage.setItem('orbit-visualizer',value);}catch{}window.dispatchEvent(new Event('orbit-visualizer-change'));}
 function backToMusic(){setVisualize(false);setExpanded(false);}
 useEffect(()=>{const back=()=>{if(isDesktop&&document.querySelector('.music-desktop[hidden]'))return;setExpanded(false);setVisualize(false);setDrawer(false);setSearchOpen(false);setUploadOpen(false);setShowQueue(false);setPlaylistOpen(false);setRename(null);};window.addEventListener('orbit-home',back);window.addEventListener('orbit-back',back);return()=>{window.removeEventListener('orbit-home',back);window.removeEventListener('orbit-back',back);};},[isDesktop]);

 const [recentIds,setRecentIds]=useState<string[]>(()=>{try{return JSON.parse(localStorage.getItem('orbit-recent-tracks')||'[]');}catch{return [];}});const [view,setView]=useState('all');
 const [query,setQuery]=useState('');
 const [artist,setArtist]=useState('');
 const [favorites,setFavorites]=useState<string[]>([]);
 const [drawer,setDrawer]=useState(false),[playlistOpen,setPlaylistOpen]=useState(false),[playlistMenu,setPlaylistMenu]=useState<string|null>(null),[communityAdd,setCommunityAdd]=useState<string[]>([]);
 const [playlists,setPlaylists]=useState<Playlist[]>([]);
 const [ready,setReady]=useState(false);
 const [current,setCurrent]=useState<Track|null>(null);
 const [queue,setQueue]=useState<string[]>([]);
 const [playing,setPlaying]=useState(false);
 const [loading,setLoading]=useState(false);
 const [position,setPosition]=useState(0);
 const [duration,setDuration]=useState(0);
 const [shuffle,setShuffle]=useState(false);const shuffleRef=useRef(false);shuffleRef.current=shuffle;
 function toggleShuffle(){const enabled=!shuffleRef.current;shuffleRef.current=enabled;setShuffle(enabled);const ids=(queue.length?queue:filtered.map(t=>t.id)).filter(id=>indexed.has(id));playbackOrder.current.configure(ids,current?.id||'',enabled);refreshOrder(v=>v+1);if(enabled&&!current&&audio.current){const track=indexed.get(playbackOrder.current.order[0]);if(track)play(track,ids);}}

 const [repeat,setRepeat]=useState(0);
 const [volume,setVolume]=useState(1);
 const [expanded,setExpanded]=useState(false);
 const [showQueue,setShowQueue]=useState(false);
 const [uploadOpen,setUploadOpen]=useState(false);
 const playbackOrder=useRef(new PlaybackOrder());
 const [,refreshOrder]=useState(0);
 const [createOpen,setCreateOpen]=useState(false);
 const [playlistName,setPlaylistName]=useState('');
 const actionAnchor=useRef<HTMLButtonElement|null>(null);
 const [menuTrack,setMenuTrack]=useState<Track|null>(null);
 const [shareNew,setShareNew]=useState(true);
 const [addTrack,setAddTrack]=useState<Track|null>(null);
 const [message,setMessage]=useState('');
 const [error,setError]=useState('');
 const [sort,setSort]=useState('title');const [provider,setProvider]=useState('all');useEffect(()=>{try{setSort(isLinuxDesktop?'title':localStorage.getItem('orbit-library-sort')||'title');setProvider(isLinuxDesktop?'all':localStorage.getItem('orbit-library-provider')||'all');}catch{}},[]);useEffect(()=>{try{localStorage.setItem('orbit-library-sort',sort);localStorage.setItem('orbit-library-provider',provider);}catch{}},[sort,provider]);const availableProviders=[...new Set(tracks.map(t=>t.provider||'orbit-local'))];
 const [last,setLast]=useState<Track|null>(null);
 const visibleTracks=useMemo(()=>{if(!user)return tracks.filter(t=>provider==='all'||(t.provider||'orbit-local')===provider);const saved=new Set([...favorites,...playlists.flatMap(p=>p.tracks)]);return tracks.filter(t=>(provider==='all'||(t.provider||'orbit-local')===provider)&&(t.localName||t.owner_id===user.id||saved.has(t.id)));},[tracks,user?.id,favorites,playlists,provider]);
 const indexed=useMemo(()=>new Map(tracks.map(t=>[t.id,t])),[tracks]);
 useEffect(()=>{if(current&&!indexed.has(current.id)){audio.current?.pause();setCurrent(null);}else if(current&&indexed.get(current.id)!==current){setCurrent(indexed.get(current.id)!);}},[indexed,current?.id]);
 const artists=useMemo(()=>Array.from(new Set(visibleTracks.map(t=>t.artist))).sort((a,b)=>a.localeCompare(b)),[visibleTracks]);
 const albums=useMemo(()=>groupAlbums(visibleTracks),[visibleTracks]);
 const selectedAlbum=albums.find(item=>item.id===album);
 const albumIds=useMemo(()=>new Set(selectedAlbum?.tracks.map(track=>track.id)||[]),[selectedAlbum]);
 const selectedPlaylist=playlists.find(p=>view===p.id);
 const playlistPositions=useMemo(()=>new Map(selectedPlaylist?.tracks.map((id,i)=>[id,i])||[]),[selectedPlaylist]);
 const filtered=useMemo(()=>visibleTracks.filter(t=>{
  if(view==='favorites'&&!favorites.includes(t.id))return false;if(view==='recent'&&!recentIds.includes(t.id))return false;
  if(selectedPlaylist&&!selectedPlaylist.tracks.includes(t.id))return false;
  if(artist&&t.artist!==artist)return false;
  if(album&&!albumIds.has(t.id))return false;
  return `${t.title} ${t.artist} ${t.album}`.toLowerCase().includes(query.toLowerCase());
 }).sort((a,b)=>view==='recent'?recentIds.indexOf(a.id)-recentIds.indexOf(b.id):selectedPlaylist&&sort==='playlist'?(playlistPositions.get(a.id)||0)-(playlistPositions.get(b.id)||0):album?((a.discNumber||1)-(b.discNumber||1)||(a.trackNumber||999)-(b.trackNumber||999)||a.title.localeCompare(b.title)):sort==='album'?a.artist.localeCompare(b.artist)||a.album.localeCompare(b.album)||(a.discNumber||1)-(b.discNumber||1)||(a.trackNumber||999)-(b.trackNumber||999)||a.title.localeCompare(b.title):sort==='artist'?a.artist.localeCompare(b.artist)||a.title.localeCompare(b.title):a.title.localeCompare(b.title)),[visibleTracks,view,favorites,recentIds,selectedPlaylist,artist,album,albumIds,query,sort,playlistPositions]);
 const artistResults=artists.filter(a=>a.toLowerCase().includes(query.toLowerCase()));
 const hours=Math.round(visibleTracks.reduce((s,t)=>s+t.duration,0)/3600);


 useEffect(()=>{if(!isDesktop)return;return window.orbitDesktop!.onMiniCommand((action,value)=>{if(action==='volume')setVolume(Math.max(0,Math.min(1,value)));else if(action==='play')togglePlay();else if(action==='next')next(1);else if(action==='previous')next(-1);else if(action==='seek')seek(value);});});
 useEffect(()=>{if(!isDesktop)return;const publish=()=>{let level=0;if(analyser.current&&playing){const bins=new Uint8Array(analyser.current.frequencyBinCount);analyser.current.getByteFrequencyData(bins);level=bins.reduce((a,b)=>a+b,0)/Math.max(1,bins.length)/255;}window.orbitDesktop!.miniState({theme:liveTheme.current,position:audio.current?.currentTime||0,duration:audio.current?.duration||current?.duration||0,id:current?.id,title:current?.title||'Nothing playing',artist:current?.artist||'',paused:!playing,volume,level});};publish();const timer=setInterval(publish,250);return()=>clearInterval(timer);},[isDesktop,current,playing,volume]);
 useEffect(()=>{const playlists=()=>setPlaylistOpen(true),pause=()=>pauseAudio();window.addEventListener('orbit-playlists',playlists);window.addEventListener('orbit-video-playing',pause);return()=>{window.removeEventListener('orbit-playlists',playlists);window.removeEventListener('orbit-video-playing',pause);};},[]);
 const loadedAccount=useRef('');
 useEffect(()=>{
  let cancelled=false;setReady(false);const key=user?.id||'guest';loadedAccount.current='';
  async function restore(){let saved:{favorites:string[];playlists:Playlist[]}={favorites:[],playlists:[]};try{saved={favorites:JSON.parse(localStorage.getItem('pocket-favorites'+(user?':'+user.id:''))||'[]'),playlists:JSON.parse(localStorage.getItem('pocket-playlists'+(user?':'+user.id:''))||'[]')};if(user){const response=await fetch('/api/my-music',{cache:'no-store'});if(!response.ok)throw Error();const remote=await response.json() as typeof saved|null;if(remote)saved=remote;}}catch{if(user){if(!cancelled)setMessage('Your saved playlists could not sync. Reconnect before making changes.');return;}}if(cancelled)return;setFavorites(saved.favorites);setPlaylists(saved.playlists.filter(p=>p.automatic||p.tracks.length));loadedAccount.current=key;setReady(true);}
  void restore();return()=>{cancelled=true;};
 },[user?.id]);
 useEffect(()=>{try{const recent=JSON.parse(localStorage.getItem('pocket-last')||'null');if(recent?.id)setLast(indexed.get(recent.id)||null);}catch{}},[indexed]);
 useEffect(()=>{if(!ready||loadedAccount.current!==(user?.id||'guest'))return;const timer=setTimeout(()=>{try{localStorage.setItem('pocket-favorites'+(user?':'+user.id:''),JSON.stringify(favorites));localStorage.setItem('pocket-playlists'+(user?':'+user.id:''),JSON.stringify(playlists));}catch{}if(user)void fetch('/api/my-music',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({userId:user.id,favorites,playlists})}).then(r=>{if(!r.ok)setMessage('Your playlist changes could not sync.');}).catch(()=>setMessage('Your playlist changes could not sync.'));},500);return()=>clearTimeout(timer);},[favorites,playlists,ready,user?.id]);
 useEffect(()=>{if(!message)return;const id=setTimeout(()=>setMessage(''),3000);return()=>clearTimeout(id);},[message]);
 useEffect(()=>{if(audio.current)audio.current.volume=volume;},[volume]);

 useEffect(()=>{
  if('audioSession' in navigator){try{(navigator as unknown as {audioSession:{type:string}}).audioSession.type='playback';}catch{}}
  if('serviceWorker' in navigator)navigator.serviceWorker.register('/sw.js').catch(()=>{});
  const visibility=()=>{if(!document.hidden&&!audio.current?.paused)audioContext.current?.resume().catch(()=>{});};
  document.addEventListener('visibilitychange',visibility);
  return()=>document.removeEventListener('visibilitychange',visibility);
 },[]);
 const listenCollection=useRef<string|undefined>(undefined),listenProgress=useRef({id:'',last:0,wall:Date.now(),seconds:0,sent:false});
 function playbackTime(){const a=audio.current;if(!a)return;setPosition(a.currentTime);const progress=listenProgress.current,delta=a.currentTime-progress.last,elapsed=Math.max(0,(Date.now()-progress.wall)/1000);progress.last=a.currentTime;progress.wall=Date.now();if(!current||current.localName||current.visibility==='private'||progress.id!==current.id||a.paused)return;if(delta>0)progress.seconds+=Math.min(delta,elapsed*(a.playbackRate||1)+.05);const minimum=current.duration>0?Math.max(1,Math.min(30,current.duration/2)):30;if(!progress.sent&&progress.seconds>=minimum){progress.sent=true;void fetch('/api/listens',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({trackId:current.id,playlistId:listenCollection.current,seconds:progress.seconds})}).catch(()=>{});}}
 function toggleFavorite(id:string){setFavorites(f=>f.includes(id)?f.filter(v=>v!==id):[...f,id]);}
 function navigate(next:string){window.scrollTo(0,0);setMenuTrack(null);setPlaylistMenu(null);setDrawer(true);setPlaylistOpen(false);setView(next);if(playlists.some(p=>p.id===next))setSort('playlist');else if(sort==='playlist')setSort('title');setArtist('');setAlbum('');setQuery('');}
 function startAudio(){
  const element=audio.current;
  if(!element)return;
  if(isDesktop&&!audioContext.current){try{const graph=createAudioGraph(element);nativeAudio.current=graph;audioContext.current=graph.context;analyser.current=graph.analyser;}catch{setMessage('Audio processing could not initialize. Original playback remains available.');}}
  const version=++playVersion.current;
  audioContext.current?.resume().catch(()=>{});
  setError('');
  if(element.error)element.load();
  void element.play().catch(error=>{
   if(version!==playVersion.current||error?.name==='AbortError')return;
   setLoading(false);setPlaying(false);
   setError('Playback could not start. Check your connection and try again.');
  });
 }
 function pauseAudio(){
  ++playVersion.current;
  audio.current?.pause();
  setPlaying(false);setLoading(false);
 }
 function play(track:Track,ids?:string[],playlistId?:string){
  if(!audio.current)return;
  audioContext.current?.resume().catch(()=>{});
  if(ids){setQueue(ids);listenCollection.current=playlistId;}
  playbackOrder.current.shuffle=shuffleRef.current;playbackOrder.current.select(track.id,ids);
  listenProgress.current={id:track.id,last:0,wall:Date.now(),seconds:0,sent:false};
  setRecentIds(previous=>{const next=[track.id,...previous.filter(id=>id!==track.id)].slice(0,200);try{localStorage.setItem('orbit-recent-tracks',JSON.stringify(next));}catch{}return next;});setCurrent(track);setLast(track);setPosition(0);setDuration(track.duration);setError('');setLoading(true);
  localStorage.setItem('pocket-last',JSON.stringify({id:track.id}));
  if(track.id.startsWith('local-')&&!track.localUrl){setLoading(false);setMessage('Select this local file again. Orbit remembers it, but your browser needs file access after reopening.');localInput.current?.click();return;}
  audio.current.src=track.localUrl||`/api/audio/${track.id}`;
  startAudio();
 }
 function togglePlay(){
  const a=audio.current;if(!a)return;
  if(!current){const first=filtered[0]||visibleTracks[0];if(first)play(first,filtered.length?filtered.map(t=>t.id):visibleTracks.map(t=>t.id));return;}
  if(a.paused)startAudio();else pauseAudio();
 }
 function next(direction=1,ended=false,forceTrack=false){
  const ids=(queue.length?queue:visibleTracks.map(t=>t.id)).filter(id=>indexed.has(id));if(!ids.length)return;
  const index=ids.indexOf(current?.id||'');
  if(ended&&repeat===2){if(audio.current){audio.current.currentTime=0;startAudio();}return;}
  if(direction<0&&!forceTrack&&(audio.current?.currentTime||0)>3){seek(0);return;}
  if(!playbackOrder.current.matches(ids))playbackOrder.current.configure(ids,current?.id||'',shuffleRef.current);
  const id=playbackOrder.current.move(direction,ended,repeat===1);if(!id){setPlaying(false);return;}const track=indexed.get(id);if(track)play(track);
 }
 function seek(value:number){if(audio.current){audio.current.currentTime=value;setPosition(value);}}
 function playCollection(mix=false){if(!filtered.length)return;shuffleRef.current=mix;setShuffle(mix);const t=filtered[mix?Math.floor(Math.random()*filtered.length):0];play(t,filtered.map(v=>v.id));}

 useMediaSession({owner:'music',element:audio,track:current?{...current,artwork:artFor(current)}:null,next:()=>next(1),previous:()=>next(-1,false,true),onPlay:startAudio,onPause:pauseAudio,resume:()=>{audioContext.current?.resume().catch(()=>{});}});

 function enqueueNext(requested:string[]){
  const additions=[...new Set(requested)].filter(id=>id!==current?.id&&indexed.has(id));
  if(!additions.length)return;
  const first=current||indexed.get(additions[0])!;
  const base=current?(queue.length?queue:visibleTracks.map(t=>t.id)).filter(id=>indexed.has(id)):additions;
  if(!current)play(first,base);
  const model=playbackOrder.current;
  if(!model.matches(base))model.configure(base,first.id,shuffleRef.current);
  setQueue(model.enqueueNext(additions,first.id));refreshOrder(v=>v+1);
  setMessage('Queued next');
 }
 async function deletePlaylist(p:Playlist){
  if(!confirm('Delete '+p.name+'? Its songs will stay in the library.'))return;
  if(user){
   try{const response=await fetch('/api/community?id='+encodeURIComponent(user.id+':'+p.id),{method:'DELETE'});if(!response.ok)throw Error();}
   catch{setMessage('Could not delete the playlist. Try again.');return;}
  }
  setPlaylists(items=>items.filter(item=>item.id!==p.id));
  if(view===p.id)setDrawer(false);
  setPlaylistMenu(null);
 }
 function createPlaylist(){const name=playlistName.trim();if(!name||!addTrack)return;const playlist={id:`pl-${Date.now()}`,name,tracks:batch.length?batch:[addTrack.id],shared:shareNew};setPlaylists(p=>[...p,playlist]);setCreateOpen(false);setPlaylistName('');setAddTrack(null);setMessage(`Created ${name}`);navigate(playlist.id);}
 function addToPlaylist(playlist:Playlist){if(!addTrack)return;setPlaylists(p=>p.map(v=>v.id===playlist.id?{...v,tracks:Array.from(new Set([...v.tracks,...(batch.length?batch:[addTrack.id])]))}:v));setMessage(`Added to ${playlist.name}`);setAddTrack(null);}
 function openVisualizer(){
  if(!audioContext.current&&audio.current){
   try {
    const Context=window.AudioContext||(window as unknown as {webkitAudioContext:typeof AudioContext}).webkitAudioContext;
    const context=new Context();
    const node=context.createAnalyser();node.fftSize=1024;node.smoothingTimeConstant=.85;
    context.createMediaElementSource(audio.current).connect(node);node.connect(context.destination);
    audioContext.current=context;analyser.current=node;
   }catch{setMessage('Visualizer is using ambient motion on this browser.');}
  }
  audioContext.current?.resume().catch(()=>{});
  if(visualize)chooseVisual(visualModes[(visualModes.indexOf(visualMode)+1)%visualModes.length]);setVisualize(true);setExpanded(true);
 }
 const title=artist||selectedPlaylist?.name||(view==='favorites'?'Favorites':view==='artists'?'Artists':view==='albums'?'Albums':'Music');
 const queueTracks=(shuffle?playbackOrder.current.order:(queue.length?queue:visibleTracks.map(t=>t.id))).map(id=>indexed.get(id)!).filter(Boolean);
 const nowIndex=queueTracks.findIndex(t=>t.id===current?.id);
 const upcoming=queueTracks.slice(Math.max(0,nowIndex+1));
 const canSeek=!!current&&duration>0;
 const repeatIcon=repeat===2?<Repeat1 size={20}/>:<Repeat size={20}/>;
 const transport=<><button className={`icon-button ${shuffle?'active':''}`} aria-label={shuffle?'Turn shuffle off':'Turn shuffle on'} aria-pressed={shuffle} onClick={toggleShuffle}><Shuffle size={20}/></button><button className="icon-button skip" aria-label="Previous song" onClick={()=>next(-1)} disabled={!current}><SkipBack size={24} fill="currentColor"/></button><button className="play-main" aria-label={playing?'Pause':'Play'} onClick={togglePlay}>{playing?<Pause size={24} fill="currentColor"/>:<Play size={24} fill="currentColor"/>}</button><button className="icon-button skip" aria-label="Next song" onClick={()=>next(1)} disabled={!current}><SkipForward size={24} fill="currentColor"/></button><button className={`icon-button ${repeat?'active':''}`} aria-label={`Repeat: ${repeat===0?'off':repeat===1?'all songs':'one song'}`} onClick={()=>setRepeat(v=>(v+1)%3)}>{repeatIcon}</button></>;
 const scrubber=<div className="scrubber"><span>{time(position)}</span><input aria-label="Song position" type="range" min="0" max={duration||1} step="0.1" value={Math.min(position,duration||1)} disabled={!canSeek} onChange={e=>seek(Number(e.target.value))}/><span>{time(duration)}</span></div>;

 function playlistActions(p:Playlist){if(p.automatic)return <small>Automatic</small>;return <span className="orbit-popover-anchor"><button className="icon-button" aria-label={'Options for '+p.name} aria-expanded={playlistMenu===p.id} onClick={event=>{actionAnchor.current=event.currentTarget;setMenuTrack(null);setPlaylistMenu(playlistMenu===p.id?null:p.id);}}><MoreVertical size={20}/></button>{playlistMenu===p.id&&<ActionMenu anchor={actionAnchor.current} onClose={()=>setPlaylistMenu(null)}><button onClick={()=>{enqueueNext(p.tracks);setPlaylistMenu(null);}}>Play next</button>{!isDesktop&&<button onClick={()=>{void sharePlaylist(p);setPlaylistMenu(null);}}>Share</button>}<button onClick={()=>{setRename({id:p.id,name:p.name});setPlaylistMenu(null);}}>Rename playlist</button><button onClick={()=>void deletePlaylist(p)}>Delete playlist</button></ActionMenu>}</span>;}
 function songActions(track:Track){return <ActionMenu anchor={actionAnchor.current} onClose={()=>setMenuTrack(null)}>{selectedPlaylist&&!selectedPlaylist.automatic&&<><button onClick={()=>{setRename({id:selectedPlaylist.id,name:selectedPlaylist.name});setMenuTrack(null);}}>Rename playlist</button>{[-1,1].map(direction=><button key={direction} onClick={()=>{setPlaylists(items=>items.map(p=>{if(p.id!==selectedPlaylist.id)return p;const ids=[...p.tracks],i=ids.indexOf(track.id),j=i+direction;if(j<0||j>=ids.length)return p;[ids[i],ids[j]]=[ids[j],ids[i]];return{...p,tracks:ids};}));setSort('playlist');setMenuTrack(null);}}>{direction<0?'Move up in playlist':'Move down in playlist'}</button>)}</>}{isDesktop&&<button onClick={()=>{window.dispatchEvent(new CustomEvent('orbit-edit-metadata',{detail:track.id}));setMenuTrack(null);}}>Edit metadata & artwork</button>}<button onClick={()=>{enqueueNext([track.id]);setMenuTrack(null);}}>Play next</button><button onClick={()=>{setBatch([]);setAddTrack(track);setMenuTrack(null);}}>Add to playlist</button>{selectedPlaylist&&!selectedPlaylist.automatic&&selectedPlaylist.tracks.length>1&&<button onClick={()=>{setPlaylists(items=>items.map(p=>p.id===selectedPlaylist.id?{...p,tracks:p.tracks.filter(id=>id!==track.id)}:p));setMenuTrack(null);}}>Remove from playlist</button>}{track.localName?<button onClick={()=>{removeLocal(track);setMenuTrack(null);}}>Remove local file</button>:user&&track.owner_id===user.id&&<button onClick={()=>{void deleteOwnMusic(track);setMenuTrack(null);}}>{isDesktop?'Remove from library':'Delete your file'}</button>}</ActionMenu>;}
 return <div className="app-shell">{rename&&<div className="overlay"><section className="dialog" role="dialog" aria-modal="true" aria-label="Rename playlist"><h2>Rename playlist</h2><form onSubmit={e=>{e.preventDefault();if(!rename.name.trim())return;setPlaylists(items=>items.map(p=>p.id===rename.id?{...p,name:rename.name.trim()}:p));setRename(null);}}><input aria-label="Playlist name" maxLength={100} value={rename.name} onChange={e=>setRename({...rename,name:e.target.value})}/><button className="button primary" type="submit" disabled={!rename.name.trim()}>Save name</button><button className="button secondary" type="button" onClick={()=>setRename(null)}>Cancel</button></form></section></div>}<ArtworkTheme url={artFor(current)}/>
  <input ref={localInput} hidden type="file" multiple accept="audio/*,.mp3,.m4a,.flac,.wav,.ogg,.aac,.opus" onChange={e=>{void openLocal(Array.from(e.target.files||[]));e.target.value='';}}/><audio ref={audio} crossOrigin="anonymous" preload="metadata" playsInline onPlay={()=>{if(audio.current&&!audio.current.paused)setPlaying(true);}} onPause={()=>{if(audio.current?.paused){setPlaying(false);setLoading(false);}}} onWaiting={()=>{if(!audio.current?.paused)setLoading(true);}} onPlaying={()=>{setLoading(false);if(audio.current&&!audio.current.paused)setPlaying(true);}} onLoadedMetadata={()=>{setDuration(audio.current?.duration||current?.duration||0);setLoading(false);}} onSeeking={()=>{if(audio.current){listenProgress.current.last=audio.current.currentTime;listenProgress.current.wall=Date.now();}}} onTimeUpdate={playbackTime} onEnded={()=>next(1,true)} onError={()=>{setLoading(false);setPlaying(false);setError('This song could not load. Check your connection and tap play to retry.');}}/>
  <aside className="sidebar">
   <a href="/" className="brand" onClick={e=>{e.preventDefault();setDrawer(false);setExpanded(false);}}><OrbitLogo compact color={appearance.color} motion={appearance.motion}/><span>ORBIT<small>MOBILE</small></span></a>
   <p className="sidebar-label">YOUR WORLD</p>
   <nav aria-label="Library">{isDesktop?<><button className="nav" onClick={onSettings}>Connections & Settings</button><button className="nav" onClick={()=>setUploadOpen(true)}>Add Music</button></>:<><a className="nav" href="/settings/connections">Connections</a><a className="nav" href="/offline-player.html">On this device</a></>}<button className={view==='all'?'nav active':'nav'} onClick={()=>navigate('all')}><Library size={19}/>Music library<span>{visibleTracks.length}</span></button><button className={view==='favorites'?'nav active':'nav'} onClick={()=>navigate('favorites')}><Heart size={19}/>Favorites<span>{favorites.length}</span></button><button className={view==='recent'?'nav active':'nav'} onClick={()=>navigate('recent')}><ListMusic size={19}/>Recently played</button><button className={view==='artists'?'nav active':'nav'} onClick={()=>navigate('artists')}><Users size={19}/>Artists</button><button className={view==='albums'?'nav active':'nav'} onClick={()=>navigate('albums')}><Disc3 size={19}/>Albums</button></nav>
   <div className="playlist-label"><p className="sidebar-label">YOUR PLAYLISTS</p><button className="icon-button" aria-label="New playlist" onClick={()=>setPlaylistOpen(true)}><Plus size={17}/></button></div>
   {playlists.map(p=><button key={p.id} className={view===p.id?'nav active':'nav'} onClick={()=>navigate(p.id)}><ListMusic size={18}/><span className="playlist-name">{p.name}</span></button>)}
   {!playlists.length&&<button className="new-playlist" onClick={()=>setPlaylistOpen(true)}><Plus size={16}/>Playlist</button>}
   <div className="sidebar-bottom"><Headphones size={21}/><div><strong>Your world. In motion.</strong><span>Your personal library</span></div></div>
  </aside>

  {communityOpen&&<CommunityBrowser tracks={tracks} published={community} playlists={playlists} userId={user?.id} favorites={favorites} currentId={current?.id} playing={playing} onClose={()=>setCommunityOpen(false)} onPlay={(id,ids,playlistId)=>{const track=indexed.get(id);if(track)play(track,ids,playlistId);}} onTogglePlay={togglePlay} onFavorite={toggleFavorite} onPickSong={id=>setCommunityAdd([id])} onImport={p=>{setCommunityAdd(p.tracks);}} onPublish={p=>void sharePlaylist(p)} onUnpublish={async id=>{try{const r=await fetch('/api/community?id='+encodeURIComponent(id),{method:'DELETE'});if(!r.ok)throw Error();setCommunity(previous=>previous.filter(c=>c.id!==id));if(id.includes(':auto-'))setPlaylists(previous=>previous.map(p=>user?.id+':auto-'+p.id===id?{...p,shared:false}:p));}catch{setMessage('Could not unpublish this playlist.');}}}/>}

  <main className={drawer?"music-drawer":"music-dashboard"}>   <header className="topbar"><button className="orbit-back" aria-label={onOrbitHome?"Orbit Home":"Music dashboard"} onClick={()=>{window.scrollTo(0,0);setDrawer(false);setPlaylistOpen(false);onOrbitHome?.();}}>{isDesktop?<><ArrowLeft aria-hidden/><span>Back</span></>:<><OrbitLogo compact color={appearance.color} motion={appearance.motion}/><span>ORBIT</span></>}</button><div className="topbar-right">{!isLinuxDesktop&&downloadJobs.length>0&&<button className="icon-button download-queue-button" aria-label={pendingDownloads?'Downloads, '+pendingDownloads+' pending':'Downloads'} onClick={()=>setDownloadsOpen(true)}><Download size={19}/>{pendingDownloads>0&&<small>{pendingDownloads}</small>}</button>}<button className="icon-button" aria-label="Search music" onClick={()=>setSearchOpen(true)}><Search size={19}/></button><span hidden={isLinuxDesktop}><Account onChange={setUser} onSettings={onSettings} onUpload={()=>setUploadOpen(true)}/></span></div></header>
   {!drawer&&<section className="orbit-dashboard" aria-label="Orbit music dashboard">
    <div className="orb-column"><button className={playing?'orbit-hub desktop-orb-hub is-playing':'orbit-hub desktop-orb-hub'} aria-label={playing?'Pause music':'Play music'} onClick={togglePlay}><OrbitLogo color={appearance.color} motion={isDesktop?true:appearance.motion} rotationSpeed={1.5}/></button></div><div className="orbit-menu"><div className="orbit-choices"><button className={view==='all'?'chosen':''} onClick={()=>{navigate('all');}}><ChevronRight size={18}/><span>Library</span><small>{visibleTracks.length}</small></button><button className={view==='favorites'?'chosen':''} onClick={()=>navigate('favorites')}><ChevronRight size={18}/><span>Favorites</span><small>{favorites.length}</small></button><button className={view==='albums'?'chosen':''} onClick={()=>navigate('albums')}><Disc3 size={18}/><span>Albums</span><small>{albums.length}</small></button><button className={`choice-artists ${view==='artists'?'chosen':''}`} onClick={()=>navigate('artists')}><ChevronRight size={16}/><span>Artists</span><small>{artists.length}</small></button><button onClick={()=>setPlaylistOpen(true)}><ListMusic size={18}/><span>Playlist</span></button>{!isDesktop&&<button onClick={()=>void loadCommunity()}><Users size={18}/><span>Community playlists</span></button>}</div></div>
   </section>}
   {drawer&&<section id="music-library" className="library-section"><div className="library-heading"><div><span className="eyebrow">YOUR COLLECTION</span><h2>{view==='albums'&&!album?'Albums':view==='artists'&&!artist?'Find your people':view==='favorites'?'Your favorites':view==='recent'?'Recently played':selectedPlaylist?.name||artist||'All tracks'}{view!=='all'&&<small>{view==='albums'&&!album?albums.length:view==='artists'&&!artist?artistResults.length:filtered.length}</small>}{selectedPlaylist&&playlistActions(selectedPlaylist)}</h2><div className="collection-meta"><b>{visibleTracks.length}</b> tracks<span>·</span><b>{artists.length}</b> artists<span>·</span>{hours} hours{!isLinuxDesktop&&<div className="collection-sort"><select aria-label="Music provider" value={provider} onChange={e=>setProvider(e.target.value)}><option value="all">All Sources</option>{availableProviders.map(value=><option key={value} value={value}>{({'orbit-local':'Orbit Local','apple-music':'Apple Music',youtube:'YouTube'} as Record<string,string>)[value]||value}</option>)}</select>{(view!=='artists'||artist)&&view!=='albums'&&<div className="provider-sort"><button className="button secondary" onClick={()=>{setSelecting(v=>!v);setBatch([]);}}>{selecting?'Done selecting':'Select songs'}</button>{batch.length>0&&<button className="button secondary" onClick={()=>setAddTrack(indexed.get(batch[0])!)}>Add {batch.length} to playlist</button>}<select aria-label="Sort tracks" value={sort} onChange={e=>setSort(e.target.value)}>{selectedPlaylist&&<option value="playlist">Playlist order</option>}<option value="title">Title A–Z</option><option value="artist">Artist A–Z</option><option value="album">Album order</option></select></div>}</div>}</div></div></div>
   {album&&<button className="filter-chip" onClick={()=>setAlbum('')}>{albums.find(a=>a.id===album)?.album}<X size={14}/></button>}
   {artist&&<button className="filter-chip" onClick={()=>setArtist('')}>{artist}<X size={14}/></button>}
   {view==='albums'&&!album?<div className="artist-grid album-grid">{albums.filter(a=>`${a.artist} ${a.album}`.toLowerCase().includes(query.toLowerCase())).map(a=><button className="artist-card" key={a.id} onClick={()=>{setAlbum(a.id);setQuery('');}}><Art seed={a.artist+a.album} track={a.cover}/><strong>{a.album}</strong><span>{a.artist}</span><span>{a.tracks.length} {a.tracks.length===1?'song':'songs'}<ArrowUpRight size={14}/></span></button>)}</div>:view==='artists'&&!artist?<div className="artist-grid">{artistResults.map(a=><button className="artist-card" key={a} onClick={()=>{setArtist(a);setQuery('');}}><Art seed={a} track={tracks.find(t=>t.artist===a)}/><strong>{a}</strong><span>{visibleTracks.filter(t=>t.artist===a).length} songs <ArrowUpRight size={14}/></span></button>)}</div>:<>
    <div className="table-header"><span>{isLinuxDesktop?'TITLE / ARTIST / ALBUM':'TITLE / SOURCE'}</span><span>{isLinuxDesktop?'QUALITY / LENGTH':'AUDIO QUALITY'}</span><span/></div>
    <div className="track-list">{filtered.map((track,i)=><div className={`track ${current?.id===track.id?'selected':''}`} key={track.id}>
     <button className="track-info" onClick={()=>current?.id===track.id?togglePlay():play(track,filtered.map(t=>t.id))}><Art seed={track.artist+track.album} track={track}/><span><strong>{track.title}</strong><small>{isLinuxDesktop?[track.artist,track.album].filter(Boolean).join(' · '):`${track.source|| (track.localName?'This device':'Stoney')} · ${track.artist}`}</small><small className="mobile-quality">{track.mime.replace('audio/','').replace('mpeg','MP3').toUpperCase()} · {track.duration>0?'~'+Math.round(track.size*8/track.duration/1000)+' kbps':'Original'}</small></span></button><span className="track-album quality">{track.mime.replace('audio/','').replace('mpeg','MP3').toUpperCase()} · {track.duration>0?'~'+Math.round(track.size*8/track.duration/1000)+' kbps':'Original'}{isLinuxDesktop&&<> · {track.duration>0?time(track.duration):'--:--'}</>}</span><div className="track-actions">{selecting&&<label className="song-selection"><input aria-label={`Select ${track.title}`} type="checkbox" checked={batch.includes(track.id)} onChange={e=>setBatch(ids=>e.target.checked?[...ids,track.id]:ids.filter(id=>id!==track.id))}/></label>}<button className="icon-button" aria-label={`More options for ${track.title}`} aria-expanded={menuTrack?.id===track.id} onClick={event=>{actionAnchor.current=event.currentTarget;setPlaylistMenu(null);setMenuTrack(menuTrack?.id===track.id?null:track);}}><MoreVertical size={20}/></button>{menuTrack?.id===track.id&&songActions(track)}</div>
    </div>)}</div>
    {!filtered.length&&<div className="empty-state"><Music2 size={32}/><h3>{query?'Nothing on this frequency.':view==='favorites'?'Save the songs that stay with you.':'Your mixtape starts here.'}</h3>{query&&<p>Try another song, artist, or album.</p>}{view!=='all'&&<button className="button secondary" onClick={()=>navigate('all')}>Explore your library</button>}</div>}
   </>}
   </section>}
  </main>

  {current&&<section className="player-bar" aria-label="Music player"><div className="mini-track"><button className="now-art" aria-label="Open now playing" onClick={()=>setExpanded(true)}><Art seed={current?current.artist+current.album:'pocket'} track={current}/></button><button className="mini-title" onClick={()=>setExpanded(true)}><strong>{current?.title||'Your soundtrack starts here.'}</strong><span>{loading?'Loading your song…':current?.artist||'Choose a song to start listening'}</span><div className="mobile-progress" style={{width:`${duration?position/duration*100:0}%`}}/></button>{current&&<button className={`icon-button desktop-only ${favorites.includes(current.id)?'active':''}`} aria-label="Favorite current song" onClick={()=>toggleFavorite(current.id)}><Heart size={18} fill={favorites.includes(current.id)?'currentColor':'none'}/></button>}</div><div className="desktop-transport"><div className="transport">{transport}</div>{scrubber}</div><div className="player-extras">{isDesktop&&<button className="icon-button" aria-label="Open floating mini player" onClick={()=>void window.orbitDesktop!.openMini()}><ArrowUpRight size={20}/></button>}<button className="icon-button" aria-label="Open queue" onClick={()=>setShowQueue(true)}><ListMusic size={20}/></button><Volume2 size={18}/><input aria-label="Volume" type="range" min="0" max="1" step="0.01" value={volume} onChange={e=>setVolume(Number(e.target.value))}/></div><div className="mobile-controls"><button className="icon-button" aria-label={playing?'Pause':'Play'} onClick={togglePlay}>{playing?<Pause size={25} fill="currentColor"/>:<Play size={25} fill="currentColor"/>}</button><button className="icon-button" aria-label="Next song" onClick={()=>next(1)} disabled={!current}><SkipForward size={22} fill="currentColor"/></button></div></section>}

  
  {searchOpen&&<ProviderSearch user={user} library={visibleTracks} onPlayLibrary={(id,ids)=>{const track=indexed.get(id);if(track){play(track,ids);setSearchOpen(false);}}} downloads={downloads} enqueue={enqueue} onClose={()=>setSearchOpen(false)}/>}

  {downloadsOpen&&user&&<div className="overlay" onClick={()=>setDownloadsOpen(false)}><section className="dialog provider-dialog" role="dialog" aria-modal="true" aria-label="Downloads" onClick={e=>e.stopPropagation()}><div className="dialog-heading"><h2>Downloads</h2><button className="icon-button" aria-label="Close downloads" onClick={()=>setDownloadsOpen(false)}><X/></button></div>{downloadJobs.map(job=><div className="provider-result" key={job.id}><div className="download-result-info"><strong>{job.title}</strong><small role="status">{job.message}</small></div>{job.state==='error'&&<button className="button secondary" onClick={()=>enqueue(job)}>Retry</button>}{job.state==='ready'&&<a className="button secondary" href={'/api/audio/'+job.trackId+'?download=1'} download>Save audio</a>}</div>)}</section></div>}
  {expanded&&<div className={visualize&&visualMode!=='artwork'?"now-playing visualizing":"now-playing"}>{!visualize&&<LauncherBackground appearance={appearance}/>} {visualize&&visualMode!=='artwork'&&<Visualizer artist={current?.artist} color={Math.max(...[1,3,5].map(index=>parseInt(appearance.color.slice(index,index+2),16)))<40?'#aaaaaa':appearance.color} analyser={analyser.current} playing={playing} mode={visualMode}/>}<div className="now-header"><button className="music-back orbit-back" aria-label="Back to music" onClick={backToMusic}>{isDesktop?<><ArrowLeft aria-hidden/><span>Back</span></>:<><OrbitLogo compact color={appearance.color} motion={appearance.motion}/><span>ORBIT</span></>}</button><span>NOW PLAYING</span>{typeof document!=='undefined'&&document.fullscreenEnabled&&<button className="icon-button" aria-label="Fullscreen player" onClick={e=>{const panel=e.currentTarget.closest('.now-playing');if(document.fullscreenElement)void document.exitFullscreen();else if(panel)void panel.requestFullscreen();}}>⛶</button>}<button className={visualize?"icon-button active":"icon-button"} aria-label={visualize?`Visualizer: ${visualMode}. Change style`:'Visualizer off. Turn on'} onClick={openVisualizer}><Waves size={23}/></button><button className="icon-button" aria-label="Open queue" onClick={()=>setShowQueue(true)}><ListMusic size={23}/></button></div><div className="now-content"><div className="now-artwork"><Art seed={current?current.artist+current.album:'orbit'} track={current} large spinning={playing}/></div><div className="now-info"><div><h2>{current?.title||'Your soundtrack awaits'}</h2><p>{current?.artist||'Your whole collection is waiting.'}</p></div>{current&&<button className={`icon-button ${favorites.includes(current.id)?'active':''}`} aria-label="Favorite current song" onClick={()=>toggleFavorite(current.id)}><Heart size={25} fill={favorites.includes(current.id)?'currentColor':'none'}/></button>}</div>{scrubber}<div className="transport large-transport">{transport}</div><p className="now-caption" aria-live="polite">{loading?'Loading…':current?.album||''}</p><div className="now-extra-controls"><label><Volume2 size={18}/><input aria-label="Player volume" type="range" min="0" max="1" step=".01" value={volume} onChange={e=>setVolume(Number(e.target.value))}/></label>{current&&<button onClick={()=>{setBatch([]);setAddTrack(current);}}>Add to playlist</button>}{isDesktop&&<button onClick={()=>window.orbitDesktop!.openMini()}>Mini player</button>}</div></div></div>}
  {error&&<div className="error-toast" role="alert">{error}<button className="icon-button" aria-label="Dismiss error" onClick={()=>setError('')}><X size={18}/></button></div>}
  {message&&<div className="toast" role="status">{message}</div>}
  {showQueue&&<div className="overlay queue-overlay" onClick={()=>setShowQueue(false)}><section className="dialog queue-dialog" role="dialog" aria-modal="true" aria-label="Play queue" onClick={e=>e.stopPropagation()}><div className="queue-toolbar" onTouchStart={e=>sheetTouch.current=e.touches[0].clientY} onTouchEnd={e=>{if(e.changedTouches[0].clientY-sheetTouch.current>100)setShowQueue(false);}}><button className="icon-button" aria-label="Close queue" onClick={()=>setShowQueue(false)}><X/></button></div><div className="queue-list">{upcoming.map(t=><button key={t.id} onClick={()=>{play(t);setShowQueue(false);}}><Art seed={t.artist+t.album} track={t}/><span><strong>{t.title}</strong><small>{t.artist}</small></span><span>{time(t.duration)}</span></button>)}</div></section></div>}
  {uploadOpen&&(user?<Uploader onClose={()=>setUploadOpen(false)} onComplete={refreshLibrary}/>:<div className="overlay upload-overlay"><section className="dialog upload-dialog" role="dialog" aria-modal="true" aria-label="Upload music"><div className="dialog-heading"><h2>Upload music</h2><button className="icon-button" aria-label="Close uploads" onClick={()=>setUploadOpen(false)}><X/></button></div><p className="muted">Sign in to upload your own music.</p><Account onChange={setUser} onSettings={onSettings} onUpload={()=>setUploadOpen(true)}/></section></div>)}
  {playlistOpen&&<div className="overlay" onClick={()=>{setPlaylistOpen(false);setPlaylistMenu(null);}}><section className="dialog" role="dialog" aria-label="Playlists" onClick={e=>e.stopPropagation()}><div className="dialog-heading"><h2>Playlist</h2><button className="icon-button" aria-label="Close playlists" onClick={()=>setPlaylistOpen(false)}><X/></button></div><div className="playlist-glass-grid">{playlists.filter(p=>provider==='all'||p.tracks.some(id=>visibleTracks.some(t=>t.id===id))).map(p=>{const rows=p.tracks.map(id=>indexed.get(id)).filter((t):t is Track=>!!t&&(provider==='all'||(t.provider||'orbit-local')===provider));return <article className="playlist-glass-card" key={p.id}><button className="playlist-cover" onClick={()=>navigate(p.id)}><Art seed={p.name} track={rows[0]}/><strong>{p.name}</strong></button><p>{rows.length} songs · {time(rows.reduce((n,t)=>n+t.duration,0))}</p><small>{[...new Set(rows.map(t=>t.provider||'Orbit Local'))].join(' · ')}</small><div className="theme-actions"><button disabled={!rows.length} onClick={()=>{play(rows[0],rows.map(t=>t.id),p.id);setPlaylistOpen(false);}}>Play</button><button disabled={!rows.length} onClick={()=>{shuffleRef.current=true;setShuffle(true);const ids=rows.map(t=>t.id);playbackOrder.current.configure(ids,'',true);play(indexed.get(playbackOrder.current.order[0])!,ids,p.id);setPlaylistOpen(false);}}>Shuffle</button>{playlistActions(p)}</div></article>;})}</div><button className="button secondary" onClick={()=>{setPlaylistOpen(false);navigate('all');setMessage('Choose a song and use its menu to start a playlist.');}}>Create playlist from a song</button></section></div>}
  {!!communityAdd.length&&<div className="overlay community-add-overlay" onClick={()=>setCommunityAdd([])}><section className="dialog compact-add" aria-label="Add shared songs" role="dialog" onClick={e=>e.stopPropagation()}><button className="button secondary" onClick={()=>{setFavorites(items=>[...new Set([...items,...communityAdd])]);setCommunityAdd([]);setMessage('Saved to Favorites');}}>Add to your music</button>{playlists.map(p=><button key={p.id} className="button secondary" onClick={()=>{setPlaylists(items=>items.map(item=>item.id===p.id?{...item,tracks:[...new Set([...item.tracks,...communityAdd])]}:item));setCommunityAdd([]);setMessage('Added to '+p.name);}}>Add to playlist · {p.name}</button>)}</section></div>}
  {(createOpen||addTrack)&&<div className="overlay" onClick={()=>{setCreateOpen(false);setAddTrack(null);}}><section className="dialog" role="dialog" aria-modal="true" aria-label={createOpen?'Create playlist':'Add to playlist'} onClick={e=>e.stopPropagation()}><div className="dialog-heading"><h2>{createOpen?'Make a mixtape':'Add to a playlist'}</h2><button className="icon-button" aria-label="Close playlist dialog" onClick={()=>{setCreateOpen(false);setAddTrack(null);}}><X/></button></div>{createOpen?<form onSubmit={e=>{e.preventDefault();createPlaylist();}}><p className="muted">Give your collection a name.</p><label className="form-label">Playlist name<input autoFocus maxLength={60} value={playlistName} placeholder="Late-night drives" onChange={e=>setPlaylistName(e.target.value)}/></label>{!isDesktop&&<label className="playlist-share-toggle"><input type="checkbox" checked={shareNew} onChange={e=>setShareNew(e.target.checked)}/>Show this playlist in Community (public songs only)</label>}<button className="button primary" disabled={!playlistName.trim()} type="submit">Create playlist</button></form>:<><p className="muted">{addTrack?.title}</p><div className="playlist-picker">{playlists.filter(p=>!p.automatic).map(p=><button key={p.id} onClick={()=>addToPlaylist(p)}><ListMusic size={20}/><span>{p.name}</span><Plus size={18}/></button>)}</div><button className="button secondary" onClick={()=>setCreateOpen(true)}><Plus size={17}/>Create playlist</button></>}</section></div>}
 </div>;
}


