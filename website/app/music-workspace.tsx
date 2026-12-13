'use client';

import type {ReactNode} from 'react';
import {ChevronRight, Disc3, Download, Heart, House, LibraryBig, ListMusic, Music2, Plus, Search, Settings, Shuffle, Users, Waves} from 'lucide-react';
import Art from './art';

type Recording = {id:string; title:string; artist:string; album:string; artwork?:string};
type Album = {id:string; album:string; artist:string; cover:Recording};
type PlaylistCard = {id:string; name:string; count:number; cover?:Recording};
const collections = [
 {id:'all', label:'Library', icon:LibraryBig},
 {id:'favorites', label:'Favorites', icon:Heart},
 {id:'albums', label:'Albums', icon:Disc3},
 {id:'artists', label:'Artists', icon:Users},
 {id:'playlists', label:'Playlists', icon:ListMusic},
];

function ModeSwitch({onHome,onStream}:{onHome:()=>void;onStream?:()=>void}) {
 return <nav className="music-mode-switch" aria-label="Orbit sections">
  <button type="button" aria-current="page" onClick={onHome}>Music</button>
  <a href="/stream" onClick={event=>{
   if(!onStream||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey||event.button!==0)return;
   event.preventDefault();onStream();
  }}>Stream</a>
 </nav>;
}

export function MusicSidebar({brand,atHome,view,onHome,onStream,onCollection,onDownloads,onSettings}:{
 brand:ReactNode; atHome:boolean; view:string; onHome:()=>void; onCollection:(id:string)=>void;
 onDownloads:()=>void; onSettings?:()=>void;onStream?:()=>void;
}) {
 return <aside className="music-sidebar">
  <button type="button" className="music-identity" aria-label="Music home" onClick={onHome}>{brand}<span>Orbit</span></button>
  <ModeSwitch onHome={onHome} onStream={onStream}/>
  <nav className="music-sidebar-sections" aria-label="Music sections">
   <button type="button" aria-current={atHome?'page':undefined} onClick={onHome}><House size={20}/>Home</button>
   {collections.map(({id,label,icon:Icon}) => <button type="button" key={id}
    aria-current={!atHome && (id===view || id==='all' && !collections.some(item => item.id===view))?'page':undefined}
    onClick={()=>onCollection(id)}><Icon size={20}/>{label}</button>)}
  </nav>
  <div className="music-sidebar-utilities">
   <button type="button" onClick={onDownloads}><Download size={19}/>Downloads</button>
   <button type="button" onClick={onSettings}><Settings size={19}/>Settings</button>
  </div>
 </aside>;
}

export function MusicTopbar({brand,profile,onHome,onStream,onSearch}:{
 brand:ReactNode; profile:ReactNode; onHome:()=>void; onSearch:()=>void; onStream?:()=>void;
}) {
 return <header className="music-topbar">
  <button type="button" className="music-identity" aria-label="Music home" onClick={onHome}>{brand}<span>Orbit</span></button>
  <ModeSwitch onHome={onHome} onStream={onStream}/>
  <button type="button" className="music-global-search" onClick={onSearch}><Search size={20}/>Search your music</button>
  <div className="music-topbar-actions">
   {profile}
  </div>
 </header>;
}

export function MusicMobileNav({atHome,searchOpen,onHome,onSearch,onLibrary}:{
 atHome:boolean; searchOpen:boolean; onHome:()=>void; onSearch:()=>void; onLibrary:()=>void;
}) {
 return <nav className="music-mobile-nav" aria-label="Music destinations">
  <button type="button" aria-current={atHome&&!searchOpen?'page':undefined} onClick={onHome}><House size={21}/>Home</button>
  <button type="button" aria-current={searchOpen?'page':undefined} onClick={onSearch}><Search size={21}/>Search</button>
  <button type="button" aria-current={!atHome&&!searchOpen?'page':undefined} onClick={onLibrary}><LibraryBig size={21}/>Library</button>
 </nav>;
}

export function MusicHome({orb,recent,albums,playlists,hasTracks,onCollection,onAlbum,onPlay,onShuffle,onVisualize,onAdd}:{
 orb:ReactNode; recent:Recording[]; albums:Album[]; playlists:PlaylistCard[]; hasTracks:boolean;
 onCollection:(id:string)=>void; onAlbum:(id:string)=>void; onPlay:(id:string)=>void;
 onShuffle:()=>void; onVisualize:()=>void; onAdd:()=>void;
}) {
 return <div className="music-home">
  <section className="music-home-hero" aria-labelledby="orbit-music-heading">
   <div className="music-hero-orb"><div className="music-hero-orbits" aria-hidden="true"/>{orb}</div>
   <div className="music-hero-copy">
    <p className="music-hero-kicker">Your collection</p>
    <h1 id="orbit-music-heading">Music<span className="music-hero-desktop-title">, in your orbit.</span></h1>
    <div className="music-hero-actions">
     {hasTracks?<button type="button" className="music-accent-action" onClick={onShuffle}><Shuffle size={20}/>Shuffle play</button>:
      <button type="button" className="music-accent-action" onClick={onAdd}><Plus size={20}/>Add music</button>}
     <button type="button" className="music-quiet-action" onClick={onVisualize}><Waves size={20}/>Visualize</button>
    </div>
   </div>
  </section>
  <nav className="music-shortcuts" aria-label="Music library shortcuts">
   {collections.filter(({id}) => id!=='artists').map(({id,label,icon:Icon}) =>
    <button type="button" key={id} onClick={()=>onCollection(id)}><Icon size={24}/>{label}</button>
   )}
  </nav>
  {recent.length>0?<section className="music-home-section" aria-labelledby="orbit-recent-title">
   <div className="music-section-heading">
    <h2 id="orbit-recent-title">Recently played</h2>
    <button type="button" onClick={()=>onCollection('recent')}>See all <ChevronRight size={17}/></button>
   </div>
   <div className="music-cover-row">
    {recent.slice(0,8).map(track => <button type="button" key={track.id} className="music-cover-card"
     aria-label={'Play '+track.title} onClick={()=>onPlay(track.id)}>
     <Art seed={track.artist+track.album} track={track}/><strong>{track.title}</strong><span>{track.artist}</span>
    </button>)}
   </div>
  </section>:albums.length>0?<section className="music-home-section" aria-labelledby="orbit-albums-title">
   <div className="music-section-heading">
    <h2 id="orbit-albums-title">Albums</h2>
    <button type="button" onClick={()=>onCollection('albums')}>See all <ChevronRight size={17}/></button>
   </div>
   <div className="music-cover-row">
    {albums.slice(0,8).map(album => <button type="button" key={album.id} className="music-cover-card" data-music-focus={'album:'+album.id} onClick={()=>onAlbum(album.id)}>
     <Art seed={album.artist+album.album} track={album.cover}/><strong>{album.album || 'Unknown album'}</strong>
     <span>{album.artist}</span>
    </button>)}
   </div>
  </section>:<div className="music-home-empty"><Music2 size={22}/><p>Add audio files to start your library.</p></div>}
  {playlists.length>0&&<section className="music-home-section" aria-labelledby="orbit-home-playlists">
   <div className="music-section-heading"><h2 id="orbit-home-playlists">Your playlists</h2></div>
   <div className="music-playlist-summary">
    {playlists.slice(0,6).map(playlist => <button type="button" key={playlist.id} onClick={()=>onCollection(playlist.id)}>
     <Art seed={playlist.name} track={playlist.cover}/><span><strong>{playlist.name}</strong>
      <small>Playlist · {playlist.count} {playlist.count===1?'track':'tracks'}</small></span>
    </button>)}
   </div>
  </section>}
 </div>;
}
