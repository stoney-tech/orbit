'use client';
import {createAudioGraph} from '../desktop/audio-engine';


import {useEffect,useMemo,useRef,useState,type CSSProperties} from 'react';
import {Music2,Search,Heart,Shuffle,Play,Pause,SkipBack,SkipForward,Repeat,Repeat1,Plus,X,ListMusic,Volume2,MoreVertical,Download,ArrowUpRight,Waves,ArrowLeft,ArrowUp,ArrowDown,Settings,Maximize2,ChevronDown} from 'lucide-react';

import ArtworkTheme from './glass/artwork-theme';import {readTheme} from './glass/theme';
import Visualizer,{validVisualMode,visualModes,type VisualMode} from './visualizer';
import {readVisualMode,visualModeLabels,writeVisualMode} from './visualizer-preferences';
import {musicAnalysis,observeMusicLight} from './music-analysis';
import {xboxFftSize,xboxFftSmoothing} from './xbox-math';
import Art,{artFor} from './art';
import {groupAlbums} from './album-groups';
import {useMediaSession} from './media-session';
import OrbitLogo from './orbit-logo';
import {defaultAppearance,type Appearance} from './appearance';
import ProviderSearch from './provider-search';
import ActionMenu from './action-menu';
import {useDownloadQueue} from './download-queue';
import Uploader from './uploader';
import {PlaybackOrder} from './playback-order';
import CommunityBrowser from './community-browser';
import Account,{type AccountUser} from './account';
import {readLocal,rememberedLocal,rememberLocal} from './local-media';
import {recordStartupDestination,startupRouteDestination} from './startup-preferences';
import {MusicHome,MusicMobileNav,MusicSidebar,MusicTopbar} from './music-workspace';
import './music-blueprint.css';

type Track={provider?:string;id:string;title:string;artist:string;album:string;duration:number;size:number;mime:string;artwork?:string;albumArtist?:string;source?:string;sourceAvatar?:string|null;owner_id?:string;visibility?:string;localUrl?:string;localName?:string;removed?:boolean;trackNumber?:number;discNumber?:number};
type Playlist={id:string;name:string;tracks:string[];shared?:boolean;automatic?:boolean};
type CollectionLocation={view:string;album:string;artist:string;open:boolean;focus:string};
type MusicBookmark={id:string;position:number};
const bookmarkKey=(profile?:string)=>'orbit-music-position-v1:'+(profile??'guest');
function readMusicBookmark(profile?:string):MusicBookmark|null{
 try{
  const saved=JSON.parse(localStorage.getItem(bookmarkKey(profile))??'null') as Partial<MusicBookmark>|null;
  return typeof saved?.id==='string'&&typeof saved.position==='number'&&Number.isFinite(saved.position)&&saved.position>=0
   ?{id:saved.id,position:saved.position}:null;
 }catch{return null;}
}
function rememberMusicBookmark(profile:string|undefined,id:string,position:number){
 if(!Number.isFinite(position)||position<0)return;
 try{localStorage.setItem(bookmarkKey(profile),JSON.stringify({id,position}));}catch{}
}
function uniqueTracks(entries:Track[]){
 const tracks=new Map<string,Track>();
 for(const entry of entries)if(!tracks.has(entry.id))tracks.set(entry.id,entry);
 return [...tracks.values()];
}
const recentKey=(profile?:string)=>'orbit-recent-tracks'+(profile?':'+profile:'');
function readRecent(profile?:string):string[]{
 try{
  const stored:unknown=JSON.parse(localStorage.getItem(recentKey(profile))??'[]');
  return Array.isArray(stored)?stored.filter((id):id is string=>typeof id==='string').slice(0,200):[];
 }catch{return [];}
}
function filteredRecent(tracks:Track[],ids:string[]){
 const indexed=new Map(tracks.map(track=>[track.id,track]));
 return ids.flatMap(id=>{const track=indexed.get(id);return track?[track]:[];});
}
const time=(s:number)=>!Number.isFinite(s)?'0:00':`${Math.floor(s/60)}:${String(Math.floor(s%60)).padStart(2,'0')}`;

export default function Player({tracks:initialTracks,canUpload=false,onSettings,appearance=defaultAppearance,active=true,onStream}:{tracks:Track[];canUpload?:boolean;onSettings?:()=>void;appearance?:Appearance;active?:boolean;onStream?:()=>void}) {
 const isDesktop=typeof window!=='undefined'&&!!window.orbitDesktop;
 const [user,setUser]=useState<AccountUser|null>(null);
 const profileIdentity=useRef(user?.id);
 profileIdentity.current=user?.id;
 const [accountLoaded,setAccountLoaded]=useState(false);
 const localInput=useRef<HTMLInputElement>(null);
 const localUrls=useRef<string[]>([]);
 const [community,setCommunity]=useState<{id:string;name:string;username:string;avatar:string|null;tracks:string[];user_id?:string;kind?:string;plays?:number;userPlays?:number}[]>([]);
 const [communityOpen,setCommunityOpen]=useState(false);
 const [fileDetails,setFileDetails]=useState<Track|null>(null);
 async function loadCommunity(){setCommunityOpen(true);try{const r=await fetch('/api/community');if(!r.ok)throw Error();setCommunity(await r.json());}catch{setMessage('Community playlists could not load. Try again.');}}
 async function sharePlaylist(p:Playlist){if(!user){setMessage('Sign in to share a playlist.');return;}setPlaylists(previous=>previous.map(item=>item.id===p.id?{...item,shared:true}:item));setMessage('Playlist shared with Community. Only public songs are visible.');}
 const [tracks,setTracks]=useState(()=>uniqueTracks(initialTracks));
 const libraryRequest=useRef(0);
 const [searchOpen,setSearchOpen]=useState(false),[downloadsOpen,setDownloadsOpen]=useState(false);
 const [searchQuery,setSearchQuery]=useState('');
 const collectionScroll=useRef(new Map<string,number>());
 const collectionQueries=useRef(new Map<string,string>());
 const collectionReturn=useRef<CollectionLocation[]>([]);
 const collectionFocus=useRef<HTMLElement|null>(null);
 const {jobs:downloads,enqueue}=useDownloadQueue(user?.id,refreshLibrary);
 const downloadJobs=Object.values(downloads);
 const [album,setAlbum]=useState('');const [selecting,setSelecting]=useState(false),[batch,setBatch]=useState<string[]>([]),[rename,setRename]=useState<{id:string;name:string}|null>(null);const sheetTouch=useRef(0);
 async function refreshLibrary(){const revision=++libraryRequest.current;try{const response=await fetch('/api/library',{cache:'no-store'});if(response.ok&&revision===libraryRequest.current){const rows=uniqueTracks((await response.json() as Track[]).filter(t=>!t.mime.startsWith('video/')));setTracks(previous=>uniqueTracks([...previous.filter(t=>t.id.startsWith('local-')),...rows]));if(window.orbitDesktop)setPlaylists(previous=>previous.map(p=>p.automatic?{...p,tracks:rows.map(t=>t.id)}:p));}}catch{}}
 useEffect(()=>{const refresh=()=>void refreshLibrary();window.addEventListener('orbit-library-change',refresh);return()=>window.removeEventListener('orbit-library-change',refresh);},[]);
 async function deleteOwnMusic(track:Track){if(isDesktop){if(!confirm('Remove '+track.title+' from Orbit? The original file will stay on disk.'))return;await window.orbitDesktop!.library('remove-track',{id:track.id});await refreshLibrary();return;}if(!user||track.owner_id!==user.id||!confirm(`Delete “${track.title}” from your library? Public copies will also disappear for other listeners.`))return;try{const response=await fetch('/api/admin/files',{method:'DELETE',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:track.id})});if(!response.ok)throw Error();await refreshLibrary();setMessage('File deleted.');}catch{setMessage('Could not delete this file. Try again.');}}
 const audio=useRef<HTMLAudioElement>(null); const playVersion=useRef(0);
 const restoreScope=useRef<string|undefined>(undefined);
 const deferredPosition=useRef<MusicBookmark|undefined>(undefined);
 const activeSource=useRef<{id:string;profile?:string}|undefined>(undefined);
 const lastPositionSave=useRef(0);
 useEffect(()=>{
  setTracks(previous=>uniqueTracks([...rememberedLocal('audio').filter(t=>!t.removed),...previous]));
  void refreshLibrary();
  const changed=(event:Event)=>{
   const next=(event as CustomEvent<AccountUser|null>).detail;
   if(profileIdentity.current===next?.id){setUser(next);return;}
   saveMusicPosition();
   activeSource.current=undefined;deferredPosition.current=undefined;
   profileIdentity.current=next?.id;
   setUser(next);
   if(audio.current){audio.current.pause();audio.current.removeAttribute('src');audio.current.load();}
   setCurrent(null);setQueue([]);void refreshLibrary();
  };
  window.addEventListener('orbit-account-change',changed);
  return ()=>{
   window.removeEventListener('orbit-account-change',changed);
   for(const url of localUrls.current)URL.revokeObjectURL(url);
  };
 },[]);
 async function openLocal(files:File[]){
  if(!files.length)return;
  if(window.orbitDesktop){
   try{await window.orbitDesktop.importDropped(files);await refreshLibrary();}
   catch{setMessage('No music could be added. Try choosing the files again.');}
   return;
  }
  const added:Track[]=[];
  let failed=0;
  for(const file of files){
   if(!file.type.startsWith('audio/')&&!/\.(mp3|m4a|aac|flac|wav|ogg|opus)$/i.test(file.name)){failed++;continue;}
   try{
    const track=await readLocal(file,'audio');
    if(track.localUrl)localUrls.current.push(track.localUrl);
    added.push(track);
   }catch{failed++;}
  }
  if(added.length)setTracks(previous=>uniqueTracks([...added,...previous]));
  setMessage(failed?(added.length?`Added ${added.length}. Could not open ${failed}.`:'No supported music files were added.'):
   `Added ${added.length} ${added.length===1?'song':'songs'}.`);
 }
 function removeLocal(track:Track){if(current?.id===track.id){audio.current?.pause();setCurrent(null);}if(track.localUrl)URL.revokeObjectURL(track.localUrl);rememberLocal(track,true);setTracks(previous=>previous.filter(t=>t.id!==track.id));setMessage('Removed from Orbit. Your original file is untouched; its added-file record is retained.');}

 const liveTheme=useRef(readTheme());useEffect(()=>{const update=(e:Event)=>{liveTheme.current=(e as CustomEvent).detail;};window.addEventListener('orbit-liquid-preview',update);return()=>window.removeEventListener('orbit-liquid-preview',update);},[]);
 const audioContext=useRef<AudioContext|null>(null);
 const analyser=useRef<AnalyserNode|null>(null);
 const nativeAudio=useRef<ReturnType<typeof createAudioGraph>|null>(null);
 const triedAnalysis=useRef(false);
 const playingForAnalysis=useRef(false);
 useEffect(()=>{
  const stopLight=observeMusicLight(()=>analyser.current,()=>playingForAnalysis.current);
  return ()=>{
   stopLight();
   if(nativeAudio.current) nativeAudio.current.dispose();
   else void audioContext.current?.close().catch(()=>{});
  };
 },[]);
 const [visualize,setVisualize]=useState(false);
 const [visualMode,setVisualMode]=useState<VisualMode>('xbox');
 useEffect(()=>{const update=()=>setVisualMode(readVisualMode());update();window.addEventListener('orbit-visualizer-change',update);return()=>window.removeEventListener('orbit-visualizer-change',update);},[]);
 function chooseVisual(value:VisualMode){setVisualMode(value);writeVisualMode(value);}
 function backToMusic(){setNowMenu(false);setVisualize(false);setExpanded(false);}
 useEffect(()=>{const back=()=>{setExpanded(false);setNowMenu(false);setVisualize(false);setDrawer(false);setSearchOpen(false);setUploadOpen(false);setShowQueue(false);setDownloadsOpen(false);setFileDetails(null);setRename(null);};window.addEventListener('orbit-home',back);window.addEventListener('orbit-back',back);return()=>window.removeEventListener('orbit-home',back);window.removeEventListener('orbit-back',back);},[]);

 const [recentIds,setRecentIds]=useState<string[]>([]);const [view,setView]=useState('all');
 useEffect(()=>{setRecentIds(readRecent(user?.id));},[user?.id]);
 const [query,setQuery]=useState('');
 const [artist,setArtist]=useState('');
 const [favorites,setFavorites]=useState<string[]>([]);
 const [drawer,setDrawer]=useState(false),[playlistMenu,setPlaylistMenu]=useState<string|null>(null),[communityAdd,setCommunityAdd]=useState<string[]>([]);
 const [playlists,setPlaylists]=useState<Playlist[]>([]);
 const [ready,setReady]=useState(false);
 const [current,setCurrent]=useState<Track|null>(null);
 const [queue,setQueue]=useState<string[]>([]);
 const [playing,setPlaying]=useState(false);
 playingForAnalysis.current=playing;
 const [loading,setLoading]=useState(false);
 const [position,setPosition]=useState(0);
 const [duration,setDuration]=useState(0);
 const [shuffle,setShuffle]=useState(false);const shuffleRef=useRef(false);shuffleRef.current=shuffle;
 function toggleShuffle(){const enabled=!shuffleRef.current;shuffleRef.current=enabled;setShuffle(enabled);const ids=(queue.length?queue:filtered.map(t=>t.id)).filter(id=>indexed.has(id));playbackOrder.current.configure(ids,current?.id||'',enabled);refreshOrder(v=>v+1);if(enabled&&!current&&audio.current){const track=indexed.get(playbackOrder.current.order[0]);if(track)play(track,ids);}}

 const [repeat,setRepeat]=useState(0);
 const [volume,setVolume]=useState(1);
 const [expanded,setExpanded]=useState(false);
 const [nowMenu,setNowMenu]=useState(false);
 useEffect(()=>{
  if(!active)return;
  const destination=startupRouteDestination(location.pathname,location.search);
  if(destination==='library')setDrawer(true);
  if(destination==='playing'&&current)setExpanded(true);
 },[active]);
 useEffect(()=>{
  if(active&&location.pathname==='/music')recordStartupDestination(expanded?'playing':drawer?'library':'music');
 },[active,expanded,drawer]);
 useEffect(()=>{
  if(active) return;
  setExpanded(false);setVisualize(false);setShowQueue(false);setSearchOpen(false);setNowMenu(false);
 },[active]);
 const [showQueue,setShowQueue]=useState(false);
 const [uploadOpen,setUploadOpen]=useState(false);
 const playbackOrder=useRef(new PlaybackOrder());
 const [,refreshOrder]=useState(0);
 const [createOpen,setCreateOpen]=useState(false);
 const [playlistName,setPlaylistName]=useState('');
 const actionAnchor=useRef<HTMLButtonElement|null>(null);
 const [menuTrack,setMenuTrack]=useState<Track|null>(null);
 const [shareNew,setShareNew]=useState(false);
 const [addTrack,setAddTrack]=useState<Track|null>(null);
 const [message,setMessage]=useState('');
 const [error,setError]=useState('');
 const [sort,setSort]=useState('title');const [provider,setProvider]=useState('all');useEffect(()=>{try{setSort(localStorage.getItem('orbit-library-sort')||'title');setProvider(localStorage.getItem('orbit-library-provider')||'all');}catch{}},[]);useEffect(()=>{try{localStorage.setItem('orbit-library-sort',sort);localStorage.setItem('orbit-library-provider',provider);}catch{}},[sort,provider]);const availableProviders=[...new Set(tracks.map(t=>t.provider||'orbit-local'))];
 const visibleTracks=useMemo(()=>{if(!user)return tracks.filter(t=>provider==='all'||(t.provider||'orbit-local')===provider);const saved=new Set([...favorites,...playlists.flatMap(p=>p.tracks)]);return tracks.filter(t=>(provider==='all'||(t.provider||'orbit-local')===provider)&&(t.localName||t.owner_id===user.id||saved.has(t.id)));},[tracks,user?.id,favorites,playlists,provider]);
 const indexed=useMemo(()=>new Map(tracks.map(t=>[t.id,t])),[tracks]);
 useEffect(()=>{
  const scope=bookmarkKey(user?.id);
  if(!accountLoaded||restoreScope.current===scope||current)return;
  const bookmark=readMusicBookmark(user?.id);
  if(!bookmark){restoreScope.current=scope;return;}
  const track=indexed.get(bookmark.id);
  if(!track||track.id.startsWith('local-'))return;
  restoreScope.current=scope;
  setCurrent(track);
  if(active&&startupRouteDestination(location.pathname,location.search)==='playing')setExpanded(true);
  setDuration(track.duration);
  setPosition(track.duration>0&&bookmark.position>=track.duration?0:bookmark.position);
 },[accountLoaded,user?.id,indexed,current]);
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


 useEffect(()=>{if(!isDesktop)return;return window.orbitDesktop!.onMiniCommand((action,value)=>{if(action==='volume')setVolume(Math.max(0,Math.min(1,value)));else if(action==='play')togglePlay();else if(action==='next')next(1);else if(action==='previous')next(-1);else if(action==='seek')seek(value);});});
 useEffect(()=>{if(!isDesktop)return;const publish=()=>{const level=analyser.current&&playing?musicAnalysis(analyser.current).intensity:0;window.orbitDesktop!.miniState({theme:liveTheme.current,position:audio.current?.currentTime||0,duration:audio.current?.duration||current?.duration||0,id:current?.id,title:current?.title||'Nothing playing',artist:current?.artist||'',paused:!playing,volume,level});};publish();const timer=setInterval(publish,250);return()=>clearInterval(timer);},[isDesktop,current,playing,volume]);
 useEffect(()=>{const playlists=()=>navigate('playlists'),pause=()=>pauseAudio();window.addEventListener('orbit-playlists',playlists);window.addEventListener('orbit-video-playing',pause);return()=>{window.removeEventListener('orbit-playlists',playlists);window.removeEventListener('orbit-video-playing',pause);};},[]);
 const loadedAccount=useRef('');
 useEffect(()=>{
  let cancelled=false;setReady(false);const key=user?.id||'guest';loadedAccount.current='';
  async function restore(){let saved:{favorites:string[];playlists:Playlist[]}={favorites:[],playlists:[]};try{saved={favorites:JSON.parse(localStorage.getItem('pocket-favorites'+(user?':'+user.id:''))||'[]'),playlists:JSON.parse(localStorage.getItem('pocket-playlists'+(user?':'+user.id:''))||'[]')};if(user){const response=await fetch('/api/my-music',{cache:'no-store'});if(!response.ok)throw Error();const remote=await response.json() as typeof saved|null;if(remote)saved=remote;}}catch{if(user){if(!cancelled)setMessage('Your saved playlists could not sync. Reconnect before making changes.');return;}}if(cancelled)return;setFavorites(saved.favorites);setPlaylists(saved.playlists);loadedAccount.current=key;setReady(true);}
  void restore();return()=>{cancelled=true;};
 },[user?.id]);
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
 function saveMusicPosition(){
  const player=audio.current;
  const currentSource=activeSource.current;
  if(!player||!currentSource||!player.getAttribute('src')||currentSource.id.startsWith('local-')||deferredPosition.current)return;
  rememberMusicBookmark(currentSource.profile,currentSource.id,player.currentTime);
  lastPositionSave.current=Date.now();
 }
 useEffect(()=>{
  window.addEventListener('pagehide',saveMusicPosition);
  return ()=>window.removeEventListener('pagehide',saveMusicPosition);
 },[]);
 const listenCollection=useRef<string|undefined>(undefined),listenProgress=useRef({id:'',last:0,wall:Date.now(),seconds:0,sent:false});
 function playbackTime(){const a=audio.current;if(!a)return;if(!deferredPosition.current)setPosition(a.currentTime);if(Date.now()-lastPositionSave.current>=10_000)saveMusicPosition();const progress=listenProgress.current,delta=a.currentTime-progress.last,elapsed=Math.max(0,(Date.now()-progress.wall)/1000);progress.last=a.currentTime;progress.wall=Date.now();if(!current||current.localName||current.visibility==='private'||progress.id!==current.id||a.paused)return;if(delta>0)progress.seconds+=Math.min(delta,elapsed*(a.playbackRate||1)+.05);const minimum=current.duration>0?Math.max(1,Math.min(30,current.duration/2)):30;if(!progress.sent&&progress.seconds>=minimum){progress.sent=true;void fetch('/api/listens',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({trackId:current.id,playlistId:listenCollection.current,seconds:progress.seconds})}).catch(()=>{});}}
 function toggleFavorite(id:string){setFavorites(f=>f.includes(id)?f.filter(v=>v!==id):[...f,id]);}
 function collectionKey(section=view,albumId=album,artistName=artist,open=drawer){
  return open?JSON.stringify([section,albumId,artistName]):'home';
 }
 function rememberCollection(){
  const key=collectionKey();
  collectionScroll.current.set(key,window.scrollY);
  collectionQueries.current.set(key,query);
 }
 function changeCollection(next:string,albumId='',artistName='',open=true,focus?:string){
  const key=collectionKey(next,albumId,artistName,open);
  rememberCollection();
  setMenuTrack(null);
  setPlaylistMenu(null);
  setSearchOpen(false);
  setDrawer(open);
  setView(next);
  setArtist(artistName);
  setAlbum(albumId);
  setQuery(collectionQueries.current.get(key)??'');
  requestAnimationFrame(()=>{
   window.scrollTo(0,collectionScroll.current.get(key)??0);
   if(focus)document.querySelector<HTMLElement>(`[data-music-focus="${CSS.escape(focus)}"]`)?.focus({preventScroll:true});
  });
 }
 function navigate(next:string){
  collectionReturn.current=[];
  if(playlists.some(p=>p.id===next) && next!==view) setSort('playlist');
  else if(sort==='playlist' && next!==view) setSort('title');
  changeCollection(next);
 }
 function openHome(){changeCollection(view,album,artist,false);}
 function openMusicSearch(){
  collectionFocus.current=document.activeElement instanceof HTMLElement?document.activeElement:null;
  setSearchOpen(true);
 }
 function closeMusicSearch(){
  setSearchOpen(false);
  requestAnimationFrame(()=>collectionFocus.current?.focus({preventScroll:true}));
 }
 function openAlbum(id:string,focus='album:'+id){
  collectionReturn.current.push({view,album,artist,open:drawer,focus});
  changeCollection('albums',id);
 }
 function openArtist(name:string){
  collectionReturn.current.push({view,album,artist,open:drawer,focus:'artist:'+name});
  changeCollection('artists','',name);
 }
 function backFromCollection(){
  const previous=collectionReturn.current.pop();
  if(previous)changeCollection(previous.view,previous.album,previous.artist,previous.open,previous.focus);
  else if(album||artist) changeCollection(view);
  else if(selectedPlaylist) navigate('playlists');
  else openHome();
 }
 function addMusic(){
  if(window.orbitDesktop){
   void window.orbitDesktop.library('add-files').then(async result=>{
    if(result?.canceled)return;
    await refreshLibrary();
    setMessage('Music library updated.');
   }).catch(()=>setMessage('Could not add music. Choose the files again to retry.'));
  }else localInput.current?.click();
 }
 function shuffleLibrary(){
  if(!visibleTracks.length)return;
  shuffleRef.current=true;
  setShuffle(true);
  const first=visibleTracks[Math.floor(Math.random()*visibleTracks.length)];
  play(first,visibleTracks.map(track=>track.id));
 }
 function startAudio(){
  const element=audio.current;
  if(!element)return;
  ensureAudioAnalysis();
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
 function play(track:Track,ids?:string[],playlistId?:string,startPosition=0){
  if(!audio.current)return;
  audioContext.current?.resume().catch(()=>{});
  if(ids){setQueue(ids);listenCollection.current=playlistId;}
  playbackOrder.current.shuffle=shuffleRef.current;playbackOrder.current.select(track.id,ids);
  listenProgress.current={id:track.id,last:0,wall:Date.now(),seconds:0,sent:false};
  restoreScope.current=bookmarkKey(user?.id);
  setRecentIds(previous=>{const next=[track.id,...previous.filter(id=>id!==track.id)].slice(0,200);try{localStorage.setItem(recentKey(user?.id),JSON.stringify(next));}catch{}return next;});setCurrent(track);setPosition(startPosition);setDuration(track.duration);setError('');setLoading(true);
  if(track.id.startsWith('local-')&&!track.localUrl){setLoading(false);setMessage('Select this local file again. Orbit remembers it, but your browser needs file access after reopening.');localInput.current?.click();return;}
  activeSource.current={id:track.id,profile:user?.id};
  deferredPosition.current=startPosition>0?{id:track.id,position:startPosition}:undefined;
  if(!track.id.startsWith('local-'))rememberMusicBookmark(user?.id,track.id,startPosition);
  audio.current.src=track.localUrl||`/api/audio/${track.id}`;
  startAudio();
 }
 function togglePlay(){
  const a=audio.current;if(!a)return;
  if(!current){const first=filtered[0]||visibleTracks[0];if(first)play(first,filtered.length?filtered.map(t=>t.id):visibleTracks.map(t=>t.id));return;}
  if(!a.getAttribute('src')){play(current,undefined,undefined,position);return;}
  if(a.paused)startAudio();else pauseAudio();
 }
 function loadTrackMetadata(player:HTMLAudioElement){
  const pending=deferredPosition.current;
  deferredPosition.current=undefined;
  if(pending&&pending.id===activeSource.current?.id&&Number.isFinite(player.duration)&&pending.position<player.duration){
   player.currentTime=pending.position;
   setPosition(player.currentTime);
  }
  setDuration(Number.isFinite(player.duration)?player.duration:current?.duration||0);
  setLoading(false);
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
 function playCollection(mix=false){if(!filtered.length)return;shuffleRef.current=mix;setShuffle(mix);const t=filtered[mix?Math.floor(Math.random()*filtered.length):0];play(t,filtered.map(v=>v.id),selectedPlaylist?.id);}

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
  if(view===p.id)navigate('playlists');
  setPlaylistMenu(null);
 }
 function createPlaylist(){const name=playlistName.trim();if(!name)return;const playlist={id:`pl-${Date.now()}`,name,tracks:addTrack?(batch.length?batch:[addTrack.id]):[],shared:shareNew};setPlaylists(p=>[...p,playlist]);setCreateOpen(false);setPlaylistName('');setAddTrack(null);setBatch([]);setMessage(`Created ${name}`);navigate(playlist.id);}
 function addToPlaylist(playlist:Playlist){if(!addTrack)return;setPlaylists(p=>p.map(v=>v.id===playlist.id?{...v,tracks:Array.from(new Set([...v.tracks,...(batch.length?batch:[addTrack.id])]))}:v));setMessage(`Added to ${playlist.name}`);setAddTrack(null);}
 function ensureAudioAnalysis(){
  const element=audio.current;
  if(audioContext.current||!element||triedAnalysis.current) return;
  triedAnalysis.current=true;
  try {
   if(isDesktop){
    const graph=createAudioGraph(element);
    nativeAudio.current=graph;audioContext.current=graph.context;analyser.current=graph.analyser;
   }else{
    const Context=window.AudioContext||(window as unknown as {webkitAudioContext:typeof AudioContext}).webkitAudioContext;
    const context=new Context();
    const node=context.createAnalyser();node.fftSize=xboxFftSize;node.smoothingTimeConstant=xboxFftSmoothing;
    context.createMediaElementSource(element).connect(node);node.connect(context.destination);
    audioContext.current=context;analyser.current=node;
   }
  }catch{
   setMessage('Audio-reactive visuals are unavailable for this session.');
  }
 }
 function openVisualizer(){
  ensureAudioAnalysis();
  audioContext.current?.resume().catch(()=>{});
  setVisualize(true);
  setExpanded(true);
 }
  const recentTracks=filteredRecent(visibleTracks,recentIds);
 const playlistCards=playlists.map(playlist=>{
  const rows=playlist.tracks.flatMap(id=>{const track=indexed.get(id);return track?[track]:[];});
  return {id:playlist.id,name:playlist.name,count:rows.length,cover:rows[0]};
 });
 const libraryTitle=selectedAlbum?.album||artist||selectedPlaylist?.name||
  ({albums:'Albums',artists:'Artists',favorites:'Favorites',recent:'Recently played',playlists:'Playlists'} as Record<string,string>)[view]||'Your library';
 const identity=<OrbitLogo compact color={appearance.color} motion={appearance.motion}/>;
 const collectionType=album||artist||selectedPlaylist;
 const queueTracks=(shuffle?playbackOrder.current.order:(queue.length?queue:visibleTracks.map(t=>t.id))).map(id=>indexed.get(id)!).filter(Boolean);
 const nowIndex=queueTracks.findIndex(t=>t.id===current?.id);
 const upcoming=queueTracks.slice(Math.max(0,nowIndex+1));
 function replaceUpcoming(ids:string[]){
  if(!current)return;
  const model=playbackOrder.current;
  const base=(queue.length?queue:visibleTracks.map(track=>track.id)).filter(id=>indexed.has(id));
  if(!model.matches(base))model.configure(base,current.id,shuffleRef.current);
  setQueue(model.setUpcoming(ids,current.id));
 }
 function moveUpcoming(id:string,offset:number){
  const ids=upcoming.map(track=>track.id);
  const index=ids.indexOf(id), target=index+offset;
  if(index<0||target<0||target>=ids.length)return;
  ids.splice(target,0,ids.splice(index,1)[0]);
  replaceUpcoming(ids);
 }
 const canSeek=!!current&&duration>0&&!!audio.current?.getAttribute('src');
 const supportsFullscreen=typeof document!=='undefined'&&document.fullscreenEnabled;
 const hasPlayerOptions=Boolean(current||isDesktop||supportsFullscreen);
 const repeatIcon=repeat===2?<Repeat1 size={20}/>:<Repeat size={20}/>;
 const transport=<><button className={`icon-button ${shuffle?'active':''}`} aria-label={shuffle?'Turn shuffle off':'Turn shuffle on'} aria-pressed={shuffle} onClick={toggleShuffle}><Shuffle size={20}/></button><button className="icon-button skip" aria-label="Previous song" onClick={()=>next(-1)} disabled={!current}><SkipBack size={24} fill="currentColor"/></button><button className="play-main" aria-label={playing?'Pause':'Play'} onClick={togglePlay}>{playing?<Pause size={24} fill="currentColor"/>:<Play size={24} fill="currentColor"/>}</button><button className="icon-button skip" aria-label="Next song" onClick={()=>next(1)} disabled={!current||!upcoming.length&&(repeat!==1||queueTracks.length<=1)}><SkipForward size={24} fill="currentColor"/></button><button className={`icon-button ${repeat?'active':''}`} aria-label={`Repeat: ${repeat===0?'off':repeat===1?'all songs':'one song'}`} onClick={()=>setRepeat(v=>(v+1)%3)}>{repeatIcon}</button></>;
 const progressPercent=duration>0?Math.max(0,Math.min(100,position/duration*100)):0;
 const positionFill={'--music-range-fill':`${progressPercent}%`} as CSSProperties;
 const volumeFill={'--music-range-fill':`${volume*100}%`} as CSSProperties;
 const scrubber=<div className="scrubber"><span>{time(position)}</span><input aria-label="Song position" type="range" min="0" max={duration||1} step="0.1" style={positionFill} value={Math.min(position,duration||1)} disabled={!canSeek} onChange={e=>seek(Number(e.target.value))}/><span>{time(duration)}</span></div>;

 function playlistActions(p:Playlist){if(p.automatic)return <small>Automatic</small>;return <span className="orbit-popover-anchor"><button className="icon-button" aria-label={'Options for '+p.name} aria-expanded={playlistMenu===p.id} onClick={event=>{actionAnchor.current=event.currentTarget;setMenuTrack(null);setPlaylistMenu(playlistMenu===p.id?null:p.id);}}><MoreVertical size={20}/></button>{playlistMenu===p.id&&<ActionMenu anchor={actionAnchor.current} onClose={()=>setPlaylistMenu(null)}><button onClick={()=>{enqueueNext(p.tracks);setPlaylistMenu(null);}}>Play next</button>{!isDesktop&&<button onClick={()=>{void sharePlaylist(p);setPlaylistMenu(null);}}>Share</button>}<button onClick={()=>{setRename({id:p.id,name:p.name});setPlaylistMenu(null);}}>Rename playlist</button><button onClick={()=>void deletePlaylist(p)}>Delete playlist</button></ActionMenu>}</span>;}
 function songActions(track:Track){return <ActionMenu anchor={actionAnchor.current} onClose={()=>setMenuTrack(null)}>{selectedPlaylist&&!selectedPlaylist.automatic&&<><button onClick={()=>{setRename({id:selectedPlaylist.id,name:selectedPlaylist.name});setMenuTrack(null);}}>Rename playlist</button>{[-1,1].map(direction=><button key={direction} onClick={()=>{setPlaylists(items=>items.map(p=>{if(p.id!==selectedPlaylist.id)return p;const ids=[...p.tracks],i=ids.indexOf(track.id),j=i+direction;if(j<0||j>=ids.length)return p;[ids[i],ids[j]]=[ids[j],ids[i]];return{...p,tracks:ids};}));setSort('playlist');setMenuTrack(null);}}>{direction<0?'Move up in playlist':'Move down in playlist'}</button>)}</>}{isDesktop&&<button onClick={()=>{window.dispatchEvent(new CustomEvent('orbit-edit-metadata',{detail:track.id}));setMenuTrack(null);}}>Edit metadata & artwork</button>}<button onClick={()=>{setFileDetails(track);setMenuTrack(null);}}>View file details</button><button onClick={()=>{enqueueNext([track.id]);setMenuTrack(null);}}>Play next</button><button onClick={()=>{setBatch([]);setAddTrack(track);setMenuTrack(null);}}>Add to playlist</button>{selectedPlaylist&&!selectedPlaylist.automatic&&<button onClick={()=>{setPlaylists(items=>items.map(p=>p.id===selectedPlaylist.id?{...p,tracks:p.tracks.filter(id=>id!==track.id)}:p));setMenuTrack(null);}}>Remove from playlist</button>}{track.localName?<button onClick={()=>{removeLocal(track);setMenuTrack(null);}}>Remove local file</button>:user&&track.owner_id===user.id&&<button onClick={()=>{void deleteOwnMusic(track);setMenuTrack(null);}}>{isDesktop?'Remove from library':'Delete your file'}</button>}</ActionMenu>;}
 return <div className="app-shell orbit-music-shell">{rename&&<div className="overlay"><section className="dialog" role="dialog" aria-modal="true" aria-label="Rename playlist"><h2>Rename playlist</h2><form onSubmit={e=>{e.preventDefault();if(!rename.name.trim())return;setPlaylists(items=>items.map(p=>p.id===rename.id?{...p,name:rename.name.trim()}:p));setRename(null);}}><input aria-label="Playlist name" maxLength={100} value={rename.name} onChange={e=>setRename({...rename,name:e.target.value})}/><button className="button primary" type="submit" disabled={!rename.name.trim()}>Save name</button><button className="button secondary" type="button" onClick={()=>setRename(null)}>Cancel</button></form></section></div>}<ArtworkTheme url={artFor(current)}/>
  <input ref={localInput} hidden type="file" multiple accept="audio/*,.mp3,.m4a,.flac,.wav,.ogg,.aac,.opus" onChange={e=>{void openLocal(Array.from(e.target.files||[]));e.target.value='';}}/><audio ref={audio} crossOrigin="anonymous" preload="metadata" playsInline onPlay={()=>{if(audio.current&&!audio.current.paused)setPlaying(true);}} onPause={()=>{if(audio.current?.paused){saveMusicPosition();setPlaying(false);setLoading(false);}}} onWaiting={()=>{if(!audio.current?.paused)setLoading(true);}} onPlaying={()=>{setLoading(false);if(audio.current&&!audio.current.paused)setPlaying(true);}} onLoadedMetadata={event=>loadTrackMetadata(event.currentTarget)} onSeeking={()=>{if(audio.current){listenProgress.current.last=audio.current.currentTime;listenProgress.current.wall=Date.now();}}} onTimeUpdate={playbackTime} onEnded={()=>next(1,true)} onError={()=>{setLoading(false);setPlaying(false);setError('This song could not load. Check your connection and tap play to retry.');}}/>
  <MusicSidebar brand={identity} atHome={!drawer} view={view} onStream={onStream}
   onHome={openHome} onCollection={navigate} onDownloads={()=>setDownloadsOpen(true)} onSettings={onSettings}/>

  {communityOpen&&<CommunityBrowser tracks={tracks} published={community} playlists={playlists} userId={user?.id} favorites={favorites} currentId={current?.id} playing={playing} onClose={()=>setCommunityOpen(false)} onPlay={(id,ids,playlistId)=>{const track=indexed.get(id);if(track)play(track,ids,playlistId);}} onTogglePlay={togglePlay} onFavorite={toggleFavorite} onPickSong={id=>setCommunityAdd([id])} onImport={p=>{setCommunityAdd(p.tracks);}} onPublish={p=>void sharePlaylist(p)} onUnpublish={async id=>{try{const r=await fetch('/api/community?id='+encodeURIComponent(id),{method:'DELETE'});if(!r.ok)throw Error();setCommunity(previous=>previous.filter(c=>c.id!==id));if(id.includes(':auto-'))setPlaylists(previous=>previous.map(p=>user?.id+':auto-'+p.id===id?{...p,shared:false}:p));}catch{setMessage('Could not unpublish this playlist.');}}}/>}

  <main className="music-workspace">
   <MusicTopbar brand={identity} onStream={onStream}
    profile={<Account compact onDownloads={()=>setDownloadsOpen(true)} onChange={value=>{setUser(value);setAccountLoaded(true);}} onSettings={onSettings} onUpload={()=>setUploadOpen(true)}/>}
    onHome={openHome} onSearch={openMusicSearch}/>
   {!drawer?<MusicHome orb={<OrbitLogo color={appearance.color} motion={appearance.motion}/>}
    recent={recentTracks} albums={albums} playlists={playlistCards} hasTracks={visibleTracks.length>0}
    onCollection={navigate} onAlbum={openAlbum}
    onPlay={id=>{const song=indexed.get(id);if(song)play(song,recentTracks.map(track=>track.id));}}
    onShuffle={shuffleLibrary} onVisualize={openVisualizer} onAdd={addMusic}/>:
    <section id="music-library" className="music-library-surface">
     <header className="music-library-heading">
      <button type="button" className="music-back-action" onClick={backFromCollection}>
       <ArrowLeft size={18}/>{collectionType?'Back':'Music home'}
      </button>
      <div className="music-library-title">
       {selectedAlbum&&<Art seed={selectedAlbum.artist+selectedAlbum.album} track={selectedAlbum.cover}/>}
       <div><h1>{libraryTitle}</h1>{selectedAlbum&&<p>{selectedAlbum.artist}</p>}</div>
       <button type="button" className="music-quiet-action" onClick={addMusic}><Plus size={18}/>Add music</button>
      </div>
      <label className="music-library-search">
       <Search size={18}/><input type="search" value={query} aria-label="Filter this collection"
        placeholder="Search your library" onChange={event=>setQuery(event.target.value)}/>
      </label>
      {!collectionType&&<nav className="music-library-tabs" aria-label="Library categories">
       {[['all','Songs'],['albums','Albums'],['artists','Artists'],['playlists','Playlists'],['favorites','Favorites']].map(([section,label])=>
        <button type="button" key={section} aria-current={view===section?'page':undefined} onClick={()=>navigate(section)}>{label}</button>)}
      </nav>}
     </header>
     <div className="music-library-tools">
      <select aria-label="Music provider" value={provider} onChange={event=>setProvider(event.target.value)}>
       <option value="all">All sources</option>
       {availableProviders.map(value=><option key={value} value={value}>
        {({'orbit-local':'Orbit Local','apple-music':'Apple Music',youtube:'YouTube'} as Record<string,string>)[value]||value}
       </option>)}
      </select>
      {view!=='playlists'&&(view!=='artists'||artist)&&(view!=='albums'||album)&&<>
       {collectionType&&<>
        <button type="button" className="music-accent-action" onClick={()=>playCollection()} disabled={!filtered.length}><Play size={17}/>Play</button>
        <button type="button" className="music-quiet-action" onClick={()=>playCollection(true)} disabled={!filtered.length}><Shuffle size={17}/>Shuffle</button>
       </>}
       {!album&&<select aria-label="Sort tracks" value={sort} onChange={event=>setSort(event.target.value)}>
        {selectedPlaylist&&<option value="playlist">Playlist order</option>}
        <option value="title">Title A–Z</option><option value="artist">Artist A–Z</option><option value="album">Album order</option>
       </select>}
       <button type="button" className="music-quiet-action" onClick={()=>{setSelecting(value=>!value);setBatch([]);}}>
        {selecting?'Done selecting':'Select songs'}
       </button>
       {batch.length>0&&<button type="button" className="music-quiet-action" onClick={()=>setAddTrack(indexed.get(batch[0])??null)}>
        Add {batch.length} to playlist
       </button>}
      </>}
      {view==='playlists'&&!selectedPlaylist&&<button type="button" className="music-accent-action" onClick={()=>setCreateOpen(true)}><Plus size={18}/>New playlist</button>}
      {selectedPlaylist&&playlistActions(selectedPlaylist)}
     </div>
     {view==='albums'&&!album?<div className="music-collection-grid">
      {albums.filter(item=>`${item.artist} ${item.album}`.toLowerCase().includes(query.trim().toLowerCase())).map(item=>
       <button type="button" className="music-cover-card" key={item.id} data-music-focus={'album:'+item.id} onClick={()=>openAlbum(item.id)}>
        <Art seed={item.artist+item.album} track={item.cover}/><strong>{item.album||'Unknown album'}</strong>
        <span>{item.artist}</span>
       </button>)}
      {albums.length===0&&<p className="music-collection-empty">No albums are available in this library.</p>}
     </div>:view==='artists'&&!artist?<div className="music-collection-grid">
      {artistResults.map(name=><button type="button" className="music-cover-card" key={name} data-music-focus={'artist:'+name} onClick={()=>openArtist(name)}>
       <Art seed={name} track={visibleTracks.find(track=>track.artist===name)}/><strong>{name||'Unknown artist'}</strong>
       <span>{visibleTracks.filter(track=>track.artist===name).length} tracks</span>
      </button>)}
      {!artistResults.length&&<p className="music-collection-empty">No artists match this collection.</p>}
     </div>:view==='playlists'&&!selectedPlaylist?<div className="music-playlist-summary">
      {playlistCards.filter(playlist=>playlist.name.toLowerCase().includes(query.trim().toLowerCase())).map(playlist=>
       <button type="button" key={playlist.id} onClick={()=>navigate(playlist.id)}>
        <Art seed={playlist.name} track={playlist.cover}/>
        <span><strong>{playlist.name}</strong><small>{playlist.count} {playlist.count===1?'track':'tracks'}</small></span>
       </button>)}
      {!playlistCards.length&&<p className="music-collection-empty">Create a playlist to save a group of songs.</p>}
     </div>:<>
      {artist&&<div className="music-artist-albums">
       {albums.filter(item=>item.artist===artist||item.tracks.some(track=>track.artist===artist)).map(item=>
        <button type="button" key={item.id} data-music-focus={'artist-album:'+item.id} onClick={()=>openAlbum(item.id,'artist-album:'+item.id)}>
         <Art seed={item.artist+item.album} track={item.cover}/><span>{item.album||'Unknown album'}</span>
        </button>)}
      </div>}
      <div className="music-track-table" aria-label="Songs">
       <div className="music-track-table-head" aria-hidden="true"><span>Title</span><span>Artist</span><span>Album</span><span>Time</span><span/></div>
       {filtered.map(track=><div className="music-track-row" data-current={current?.id===track.id} key={track.id}>
        <button type="button" className="music-track-title" onClick={()=>current?.id===track.id?togglePlay():play(track,filtered.map(item=>item.id),selectedPlaylist?.id)}>
         <Art seed={track.artist+track.album} track={track}/><span><strong>{track.title}</strong><small>{track.artist} {track.album&&'· '+track.album}</small></span>
        </button>
        <span className="music-track-column" title={track.artist}>{track.artist}</span>
        <span className="music-track-column" title={track.album}>{track.album}</span>
        <span className="music-track-time">{track.duration>0?time(track.duration):'—'}</span>
        <div className="music-track-actions">
         {selecting&&<input aria-label={'Select '+track.title} type="checkbox" checked={batch.includes(track.id)}
          onChange={event=>setBatch(ids=>event.target.checked?[...ids,track.id]:ids.filter(id=>id!==track.id))}/>}
         <button type="button" className="icon-button music-heart" aria-label={'Favorite '+track.title} aria-pressed={favorites.includes(track.id)}
          onClick={()=>toggleFavorite(track.id)}><Heart size={19} fill={favorites.includes(track.id)?'currentColor':'none'}/></button>
         <button type="button" className="icon-button" aria-label={'More options for '+track.title} aria-expanded={menuTrack?.id===track.id}
          onClick={event=>{actionAnchor.current=event.currentTarget;setPlaylistMenu(null);setMenuTrack(menuTrack?.id===track.id?null:track);}}><MoreVertical size={20}/></button>
         {menuTrack?.id===track.id&&songActions(track)}
        </div>
       </div>)}
      </div>
      {!filtered.length&&<div className="music-collection-empty"><Music2 size={24}/>
       <p>{query?'No songs match your search.':view==='favorites'?'Save songs with the heart button.':'No songs are available in this collection.'}</p>
       {view==='all'&&!query&&<button type="button" className="music-quiet-action" onClick={addMusic}><Plus size={18}/>Add music</button>}
      </div>}
     </>}
     <footer className="music-library-utilities">
      <button type="button" onClick={()=>setDownloadsOpen(true)}><Download size={18}/>Downloads</button>
      <button type="button" onClick={onSettings}><Settings size={18}/>Settings</button>
      {!isDesktop&&<><a href="/offline-player.html">On this device</a><button type="button" onClick={()=>void loadCommunity()}>Community playlists</button></>}
     </footer>
    </section>}
  </main>

  <div className="music-playback-region">
  {current&&<section className="player-bar" aria-label="Music player"><div className="music-mini-progress" aria-hidden="true"><span style={{width:`${progressPercent}%`}}/></div><div className="mini-track"><button className="now-art" aria-label="Open now playing" onClick={()=>setExpanded(true)}><Art seed={current?current.artist+current.album:'pocket'} track={current}/></button><button className="mini-title" onClick={()=>setExpanded(true)}><strong>{current?.title||'Your soundtrack starts here.'}</strong><span>{loading?'Loading your song…':current?.artist||'Choose a song to start listening'}</span></button>{current&&<button className={`icon-button desktop-only ${favorites.includes(current.id)?'active':''}`} aria-label="Favorite current song" onClick={()=>toggleFavorite(current.id)}><Heart size={18} fill={favorites.includes(current.id)?'currentColor':'none'}/></button>}</div><div className="desktop-transport"><div className="transport">{transport}</div>{scrubber}</div><div className="player-extras">{isDesktop&&<button className="icon-button" aria-label="Open floating mini player" onClick={()=>void window.orbitDesktop!.openMini()}><ArrowUpRight size={20}/></button>}<button className="icon-button" aria-label="Open queue" onClick={()=>setShowQueue(true)}><ListMusic size={20}/></button><Volume2 className="music-volume-icon" size={18}/><input aria-label="Volume" type="range" min="0" max="1" step="0.01" style={volumeFill} value={volume} onChange={e=>setVolume(Number(e.target.value))}/><button className="icon-button" aria-label="Expand player" onClick={()=>setExpanded(true)}><Maximize2 size={18}/></button></div><div className="mobile-controls"><button className="icon-button" aria-label={playing?'Pause':'Play'} onClick={togglePlay}>{playing?<Pause size={25} fill="currentColor"/>:<Play size={25} fill="currentColor"/>}</button><button className="icon-button" aria-label="Next song" onClick={()=>next(1)} disabled={!current||!upcoming.length&&(repeat!==1||queueTracks.length<=1)}><SkipForward size={22} fill="currentColor"/></button></div></section>}

  
  <MusicMobileNav atHome={!drawer} searchOpen={searchOpen} onHome={openHome} onSearch={openMusicSearch}
   onLibrary={()=>changeCollection(view,album,artist,true)}/>
  </div>

  {searchOpen&&<ProviderSearch user={user} library={visibleTracks} query={searchQuery} onQueryChange={setSearchQuery} onPlayLibrary={(id,ids)=>{const track=indexed.get(id);if(track){play(track,ids);closeMusicSearch();}}} downloads={downloads} enqueue={enqueue} onClose={closeMusicSearch}/>}

  {downloadsOpen&&<div className="overlay" onClick={()=>setDownloadsOpen(false)}><section className="dialog provider-dialog" role="dialog" aria-modal="true" aria-label="Downloads" onClick={e=>e.stopPropagation()}><div className="dialog-heading"><h2>Downloads</h2><button className="icon-button" aria-label="Close downloads" onClick={()=>setDownloadsOpen(false)}><X/></button></div>{downloadJobs.length===0&&<p className="muted">No downloads yet.</p>}{downloadJobs.map(job=><div className="provider-result" key={job.id}><div className="download-result-info"><strong>{job.title}</strong><small role="status">{job.message}</small></div>{job.state==='error'&&<button className="button secondary" onClick={()=>enqueue(job)}>Retry</button>}{job.state==='ready'&&<a className="button secondary" href={'/api/audio/'+job.trackId+'?download=1'} download>Save audio</a>}</div>)}</section></div>}
  {expanded&&<div className={visualize?"now-playing visualizing":"now-playing"}>
   {visualize&&<Visualizer artist={current?.artist} color={appearance.color} analyser={analyser.current} playing={playing} mode={visualMode}/>}
   <div className="now-header">
    <button type="button" className="icon-button" aria-label="Back to music" onClick={backToMusic}><ChevronDown size={23}/></button>
    <span>Now playing</span>
    {hasPlayerOptions&&<button type="button" className="icon-button" aria-label="Player options" aria-expanded={nowMenu}
     onClick={event=>{actionAnchor.current=event.currentTarget;setNowMenu(!nowMenu);}}><MoreVertical size={22}/></button>}
    {nowMenu&&<ActionMenu anchor={actionAnchor.current} onClose={()=>setNowMenu(false)}>
     {supportsFullscreen&&<button type="button" onClick={()=>{
      setNowMenu(false);
      const switchDisplay=document.fullscreenElement?document.exitFullscreen():document.documentElement.requestFullscreen();
      void switchDisplay.catch(()=>{});
     }}>Toggle fullscreen</button>}
     {current&&<button type="button" onClick={()=>{setNowMenu(false);setBatch([]);setAddTrack(current);}}>Add to playlist</button>}
     {isDesktop&&<button type="button" onClick={()=>{setNowMenu(false);void window.orbitDesktop!.openMini();}}>Open floating mini player</button>}
    </ActionMenu>}
   </div>
   <div className="now-content">
    {visualize&&<label className="now-visualizer-selection"><span>Visualizer</span>
     <select aria-label="Visualizer style" value={visualMode} onChange={event=>chooseVisual(validVisualMode(event.target.value))}>
      {visualModes.map(mode=><option key={mode} value={mode}>{visualModeLabels[mode]}</option>)}
     </select>
    </label>}
    <div className="now-artwork"><Art seed={current?current.artist+current.album:'orbit'} track={current}/></div>
    <div className="now-info">
     <div><h2>{current?.title||'Your soundtrack awaits'}</h2><p>{current?.artist||'Your whole collection is waiting.'}</p></div>
     {current&&<button type="button" className={`icon-button ${favorites.includes(current.id)?'active':''}`} aria-label="Favorite current song"
      aria-pressed={favorites.includes(current.id)} onClick={()=>toggleFavorite(current.id)}>
      <Heart size={25} fill={favorites.includes(current.id)?'currentColor':'none'}/>
     </button>}
    </div>
    {scrubber}
    <div className="transport large-transport">{transport}</div>
    {loading&&<p className="now-caption" role="status">Loading…</p>}
    <div className="now-extra-controls">
     <label><Volume2 size={18}/><input aria-label="Player volume" type="range" min="0" max="1" step=".01" style={volumeFill} value={volume} onChange={e=>setVolume(Number(e.target.value))}/></label>
    </div>
    <div className="music-player-actions">
     <button type="button" onClick={()=>setShowQueue(true)}><ListMusic size={20}/>Queue</button>
     <button type="button" aria-pressed={visualize} onClick={()=>visualize?setVisualize(false):openVisualizer()}>
      <Waves size={20}/>{visualize?'Hide visualizer':'Visualizer'}
     </button>
    </div>
   </div>
  </div>}
  {fileDetails&&<div className="overlay" onClick={()=>setFileDetails(null)}>
   <section className="dialog music-file-dialog" role="dialog" aria-modal="true" aria-label="Audio file details" onClick={event=>event.stopPropagation()}>
    <div className="dialog-heading"><h2>File details</h2><button type="button" className="icon-button" aria-label="Close file details" onClick={()=>setFileDetails(null)}><X/></button></div>
    <dl><dt>Title</dt><dd>{fileDetails.title}</dd><dt>Artist</dt><dd>{fileDetails.artist}</dd><dt>Album</dt><dd>{fileDetails.album}</dd>
     {fileDetails.localName&&<><dt>Original filename</dt><dd>{fileDetails.localName}</dd></>}
     {fileDetails.mime&&<><dt>Format</dt><dd>{fileDetails.mime}</dd></>}
     {fileDetails.size>0&&<><dt>Size</dt><dd>{new Intl.NumberFormat(undefined,{style:'unit',unit:'megabyte',maximumFractionDigits:2}).format(fileDetails.size/1_000_000)}</dd></>}
     {fileDetails.duration>0&&<><dt>Duration</dt><dd>{time(fileDetails.duration)}</dd></>}
    </dl>
   </section>
  </div>}
  {error&&<div className="error-toast" role="alert">{error}<button className="icon-button" aria-label="Dismiss error" onClick={()=>setError('')}><X size={18}/></button></div>}
  {message&&<div className="toast" role="status">{message}</div>}
  {showQueue&&<div className="overlay queue-overlay" onClick={()=>setShowQueue(false)}>
   <section className="dialog queue-dialog music-queue-dialog" role="dialog" aria-modal="true" aria-label="Play queue"
    onClick={event=>event.stopPropagation()} onKeyDown={event=>{if(event.key==='Escape'){event.stopPropagation();setShowQueue(false);}}}>
    <div className="queue-toolbar" onTouchStart={event=>sheetTouch.current=event.touches[0].clientY}
     onTouchEnd={event=>{if(event.changedTouches[0].clientY-sheetTouch.current>100)setShowQueue(false);}}>
     <h2>Play queue</h2><button type="button" className="icon-button" aria-label="Close queue" onClick={()=>setShowQueue(false)}><X/></button>
    </div>
    {current&&<div className="music-queue-current">
     <Art seed={current.artist+current.album} track={current}/><span><small>Now playing</small><strong>{current.title}</strong></span>
    </div>}
    <div className="music-queue-heading"><h3>Up next</h3>{upcoming.length>0&&
     <button type="button" className="music-quiet-action"
      onClick={()=>{replaceUpcoming([]);setMessage('Queue cleared. The current song will finish.');}}>Clear upcoming</button>
    }</div>
    <ul className="music-queue-list">
     {upcoming.map((track,index)=><li key={track.id} draggable
      onDragStart={event=>event.dataTransfer.setData('application/x-orbit-queue-track',track.id)}
      onDragOver={event=>{if(event.dataTransfer.types.includes('application/x-orbit-queue-track'))event.preventDefault();}}
      onDrop={event=>{
       const source=event.dataTransfer.getData('application/x-orbit-queue-track');
       const from=upcoming.findIndex(item=>item.id===source);
       if(from>=0){event.preventDefault();moveUpcoming(source,index-from);}
      }}>
      <button type="button" className="music-track-title" onClick={()=>{play(track);setShowQueue(false);}}>
       <Art seed={track.artist+track.album} track={track}/><span><strong>{track.title}</strong><small>{track.artist}</small></span>
      </button>
      <div className="music-queue-actions">
       <button type="button" className="icon-button" aria-label={'Move '+track.title+' up'} disabled={index===0} onClick={()=>moveUpcoming(track.id,-1)}><ArrowUp size={17}/></button>
       <button type="button" className="icon-button" aria-label={'Move '+track.title+' down'} disabled={index===upcoming.length-1} onClick={()=>moveUpcoming(track.id,1)}><ArrowDown size={17}/></button>
       <button type="button" className="icon-button" aria-label={'Remove '+track.title+' from queue'} onClick={()=>replaceUpcoming(upcoming.filter(item=>item.id!==track.id).map(item=>item.id))}><X size={17}/></button>
      </div>
     </li>)}
    </ul>
    {!upcoming.length&&<p className="muted">No upcoming songs.</p>}
   </section>
  </div>}
  {uploadOpen&&(user?<Uploader onClose={()=>setUploadOpen(false)} onComplete={refreshLibrary}/>:<div className="overlay upload-overlay"><section className="dialog upload-dialog" role="dialog" aria-modal="true" aria-label="Upload music"><div className="dialog-heading"><h2>Upload music</h2><button className="icon-button" aria-label="Close uploads" onClick={()=>setUploadOpen(false)}><X/></button></div><p className="muted">Sign in to upload your own music.</p><Account onChange={setUser} onSettings={onSettings} onUpload={()=>setUploadOpen(true)}/></section></div>)}
  {!!communityAdd.length&&<div className="overlay community-add-overlay" onClick={()=>setCommunityAdd([])}><section className="dialog compact-add" aria-label="Add shared songs" role="dialog" onClick={e=>e.stopPropagation()}><button className="button secondary" onClick={()=>{setFavorites(items=>[...new Set([...items,...communityAdd])]);setCommunityAdd([]);setMessage('Saved to Favorites');}}>Add to your music</button>{playlists.map(p=><button key={p.id} className="button secondary" onClick={()=>{setPlaylists(items=>items.map(item=>item.id===p.id?{...item,tracks:[...new Set([...item.tracks,...communityAdd])]}:item));setCommunityAdd([]);setMessage('Added to '+p.name);}}>Add to playlist · {p.name}</button>)}</section></div>}
  {(createOpen||addTrack)&&<div className="overlay" onClick={()=>{setCreateOpen(false);setAddTrack(null);}}><section className="dialog" role="dialog" aria-modal="true" aria-label={createOpen?'Create playlist':'Add to playlist'} onClick={e=>e.stopPropagation()}><div className="dialog-heading"><h2>{createOpen?'New playlist':'Add to a playlist'}</h2><button className="icon-button" aria-label="Close playlist dialog" onClick={()=>{setCreateOpen(false);setAddTrack(null);}}><X/></button></div>{createOpen?<form onSubmit={e=>{e.preventDefault();createPlaylist();}}><p className="muted">Give your collection a name.</p><label className="form-label">Playlist name<input autoFocus maxLength={60} value={playlistName} placeholder="Late-night drives" onChange={e=>setPlaylistName(e.target.value)}/></label>{!isDesktop&&<label className="playlist-share-toggle"><input type="checkbox" checked={shareNew} onChange={e=>setShareNew(e.target.checked)}/>Show this playlist in Community (public songs only)</label>}<button className="button primary" disabled={!playlistName.trim()} type="submit">Create playlist</button></form>:<><p className="muted">{addTrack?.title}</p><div className="playlist-picker">{playlists.filter(p=>!p.automatic).map(p=><button key={p.id} onClick={()=>addToPlaylist(p)}><ListMusic size={20}/><span>{p.name}</span><Plus size={18}/></button>)}</div><button className="button secondary" onClick={()=>setCreateOpen(true)}><Plus size={17}/>Create playlist</button></>}</section></div>}
 </div>;
}


