const desktopPositionEvents = ['timeupdate','seeking','seeked','loadedmetadata','emptied'];

function useDesktopMusicPosition(element) {
 const subscribe = v.useCallback(update=>{
  const player = element.current;
  if(!player)return ()=>{};
  for(const event of desktopPositionEvents)player.addEventListener(event,update);
  return ()=>{
   for(const event of desktopPositionEvents)player.removeEventListener(event,update);
  };
 },[element]);
 const position = v.useCallback(()=>element.current?.currentTime ?? 0,[element]);
 return v.useSyncExternalStore(subscribe,position);
}

function DesktopMusicScrubber({element,duration,disabled,onSeek,formatTime}) {
 const position = useDesktopMusicPosition(element);
 return F.jsxs('div',{className:'scrubber',children:[
  F.jsx('span',{children:formatTime(position)}),
  F.jsx('input',{type:'range','aria-label':'Song position',min:0,max:duration||1,step:.1,
   value:Math.min(position,duration||1),disabled,onInput:event=>onSeek(event.currentTarget.valueAsNumber),
   style:{'--orbit-music-fill':(duration?Math.min(100,position/duration*100):0)+'%'}}),
  F.jsx('span',{children:formatTime(duration)}),
 ]});
}

function DesktopMobileMusicProgress({element,duration}) {
 const position = useDesktopMusicPosition(element);
 return F.jsx('div',{className:'mobile-progress',style:{width:(duration?position/duration*100:0)+'%'}});
}

function DesktopBlueprintOrb(props) {
 if(props.compact) return F.jsx('img',{
  className:'orbit-blueprint-orb compact '+(props.className||''),src:'../icon.png',
  width:96,height:96,alt:'','aria-hidden':true,'data-orbit-logo':true,
 });
 return F.jsx(DesktopAmbientOrb,props);
}

function DesktopAmbientOrb({color, motion, analyserRef, playing, className=''}) {
 const {useEffect,useRef,useState}=v;
 const [mainThread,setMainThread]=useState(false);
 const canvas=useRef(null);
 const image=useRef(null);
 const preferences=useRef({});
 const requestDraw=useRef(()=>{});
 preferences.current={color,motion,playing};
 useEffect(()=>{
  const surface=canvas.current;
  let worker,working=false,context;
  if(!mainThread&&surface?.transferControlToOffscreen){
   try {
    worker=new Worker(new URL('visuals/orbit-orb-worker.js',document.baseURI));
    const offscreen=surface.transferControlToOffscreen();
    worker.postMessage({surface:offscreen},[offscreen]);
   } catch {
    worker?.terminate();
    setMainThread(true);
    return;
   }
  } else context=surface?.getContext('2d');
  if(!worker&&!context){if(image.current)image.current.hidden=false;if(surface)surface.hidden=true;return;}
  const reduced=matchMedia('(prefers-reduced-motion: reduce)');
  let size=surface.getBoundingClientRect();
  let theme=M(), visible=true, contextLost=false, frame=0, previous=0, elapsed, energy=0;
  let pendingPaint=false;
  let lastCallback=0,slowFrames=0,fastFrames=0,adaptiveDelay=0;
  function loaded(){
   if(!surface.dataset.orbRenderer)surface.dataset.orbRenderer='worker';
   working=false;
   if(pendingPaint){pendingPaint=false;schedule();}
  }
  function failed(){setMainThread(true);}
  if(context)surface.dataset.orbRenderer='main';
  worker?.addEventListener('message',loaded);
  worker?.addEventListener('error',failed);
  function schedule(){
   if(!frame&&visible&&!document.hidden&&!contextLost)frame=requestAnimationFrame(paint);
  }
  const invalidate=schedule;
  function paint(now){
   frame=0;
   if(!visible||document.hidden||contextLost)return;
   const settings=preferences.current;
   const moving=settings.motion!==false&&theme.motion&&theme.orbQuality!=='static'&&!reduced.matches;
   if(moving&&lastCallback){
    const interval=now-lastCallback;
    slowFrames=interval>22?slowFrames+1:Math.max(0,slowFrames-1);
    fastFrames=interval<18?fastFrames+1:0;
    if(slowFrames>=24)adaptiveDelay=31;
    if(fastFrames>=180)adaptiveDelay=0;
   }
   lastCallback=moving?now:0;
   if(moving&&previous&&now-previous<adaptiveDelay){schedule();return;}
   const {width,height}=size;
   if(!width||!height){previous=0;return;}
   if(working){pendingPaint=true;return;}
   const dt=previous?Math.min(.1,(now-previous)/1000):0;
   if(moving||elapsed===undefined)elapsed=OrbitVisual.orbitMotionTime();
   previous=moving?now:0;
   const dpr=Math.min(devicePixelRatio||1,2.5);
   const pixelWidth=Math.max(1,Math.round(width*dpr)),pixelHeight=Math.max(1,Math.round(height*dpr));
   const activeAccent=document.documentElement.style.getPropertyValue('--liquid-primary').trim();
   const shade=OrbitVisual.liveOrbitAccent(/^#[a-f0-9]{6}$/i.test(activeAccent)
    ?activeAccent:theme.colors.primary||settings.color);
   const analyser=moving&&theme.orbReactive&&settings.playing?analyserRef?.current:null;
   if(analyser){
    const target=OrbitVisual.musicAnalysis(analyser,now).bass;
    energy+=(target-energy)*Math.min(1,dt*9);
   }else energy*=Math.max(0,1-dt*7);
   const colorWithEnergy=moving&&energy>.01&&/^#[a-f0-9]{6}$/i.test(shade)
    ?'#'+[1,3,5].map(index=>Math.min(255,Math.round(parseInt(shade.slice(index,index+2),16)*(1+.24*energy))).toString(16).padStart(2,'0')).join('')
    :shade;
   if(worker){
    working=true;
    worker.postMessage({width,height,pixelWidth,pixelHeight,color:colorWithEnergy,time:elapsed});
   }else{
    if(surface.width!==pixelWidth||surface.height!==pixelHeight){surface.width=pixelWidth;surface.height=pixelHeight;}
    context.setTransform(pixelWidth/width,0,0,pixelHeight/height,0,0);
    renderDesktopOrbitOrb(context,width,height,colorWithEnergy,elapsed);
   }
   if(moving)schedule();
  }
  function visibility(){
   cancelAnimationFrame(frame);frame=0;previous=0;lastCallback=0;slowFrames=0;fastFrames=0;invalidate();
  }
  function changed(event){
   theme=event.type==='orbit-liquid-preview'?event.detail:M();
   invalidate();
  }
  function lost(event){
   event.preventDefault();contextLost=true;
   if(image.current)image.current.hidden=false;
   surface.hidden=true;
   visibility();
  }
  function restored(){
   contextLost=false;surface.hidden=false;
   if(image.current)image.current.hidden=true;
   visibility();
  }
  const measure=()=>{size=surface.getBoundingClientRect();invalidate()};
  const resize=new ResizeObserver(measure);
  const intersection=new IntersectionObserver(([entry])=>{visible=entry.isIntersecting;visibility();});
  resize.observe(surface);
  intersection.observe(surface);
  const themeEvents=['orbit-liquid-preview','orbit-appearance-change','orbit-artwork-palette',OrbitVisual.accentChangeEvent];
  for(const name of themeEvents)window.addEventListener(name,changed);
  document.addEventListener('visibilitychange',visibility);
  window.addEventListener('resize',measure);
  reduced.addEventListener('change',visibility);
  surface.addEventListener('contextlost',lost);
  surface.addEventListener('contextrestored',restored);
  requestDraw.current=invalidate;
  invalidate();
  return ()=>{
   requestDraw.current=()=>{};
   cancelAnimationFrame(frame);resize.disconnect();intersection.disconnect();
   for(const name of themeEvents)window.removeEventListener(name,changed);
   document.removeEventListener('visibilitychange',visibility);
   window.removeEventListener('resize',measure);
   reduced.removeEventListener('change',visibility);
   surface.removeEventListener('contextlost',lost);
   surface.removeEventListener('contextrestored',restored);
   worker?.terminate();
  };
 },[analyserRef,mainThread]);
 useEffect(()=>requestDraw.current(),[color,motion,playing]);
 return F.jsxs('span',{className:'orbit-blueprint-orb '+className,'aria-hidden':true,children:[
  F.jsx('canvas',{ref:canvas},mainThread?'main':'worker'),
  F.jsx('img',{ref:image,hidden:true,className:'blueprint-orb-fallback',src:'../icon.png',alt:''}),
 ]});
}

function DesktopMusicSidebar({appearance,home,view,playlist,onBrowse,onPlaylists,onSettings,onDownloads}) {
 const h=F.jsx,hs=F.jsxs;
 const picks=[
  ['Library',de,()=>onBrowse('all'),!home&&!playlist&&['all','recent'].includes(view)],
  ['Favorites',se,()=>onBrowse('favorites'),!home&&view==='favorites'],
  ['Albums',re,()=>onBrowse('albums'),!home&&view==='albums'],
  ['Artists',Se,()=>onBrowse('artists'),!home&&view==='artists'],
  ['Playlists',ue,onPlaylists,playlist],
 ];
 function nav([label,Icon,action,active]) {
  return hs('button',{type:'button',className:'nav'+(active?' active':''),'aria-current':active?'page':undefined,onClick:action,
   children:[h(Icon,{size:20,'aria-hidden':true}),h('span',{children:label})]},label);
 }
 return hs('aside',{className:'sidebar orbit-music-sidebar',children:[
  hs('button',{type:'button',className:'brand','aria-label':'Open Music library',onClick:()=>onBrowse('all'),children:[
   h(DesktopBlueprintOrb,{compact:true,color:appearance.color,motion:appearance.motion}),
   h('span',{children:'ORBIT'}),
  ]}),
  hs('div',{className:'orbit-blueprint-links','aria-label':'Orbit sections',children:[
   h('button',{type:'button','aria-current':true,onClick:()=>onBrowse('all'),children:'Music'}),
   h('button',{type:'button',onClick:()=>window.dispatchEvent(new CustomEvent('orbit-desktop-navigate',{detail:'Stream'})),children:'Stream'}),
  ]}),
  h('nav',{'aria-label':'Music library',children:picks.map(nav)}),
  hs('div',{className:'orbit-music-sidebar-footer',children:[
   onDownloads&&nav(['Downloads',ie,onDownloads,false]),
   nav(['Settings',ge,onSettings,false]),
  ]}),
 ]});
}

function DesktopMusicSearch({onClick}) {
 return F.jsx('div',{className:'orbit-blueprint-search',children:F.jsxs('button',{
  type:'button','aria-label':'Search music',onClick,children:[F.jsx(he,{size:20,'aria-hidden':true}),'Search your music'],
 })});
}

function DesktopBlueprintMusicHome({appearance,analyserRef,playing,tracks,recent,albums,playlists,trackIndex,onRecentPlay,onShuffle,onBrowse,onAlbum,onPlaylist}) {
 const h=F.jsx,hs=F.jsxs;
 const available=tracks.some(track=>!track.missing);
 const recentIds=recent.map(track=>track.id);
 const collections=playlists.filter(playlist=>!playlist.automatic || playlist.tracks.length);
 const hasRecent=recent.length>0;
 const rowTitle=hasRecent?'Recently played':'Albums';
 function musicCard(label,artist,track,action,key) {
  return hs('button',{type:'button','aria-label':artist?label+' by '+artist:label,onClick:action,
   children:[h(dt,{seed:label+artist,track}),h('strong',{children:label}),h('small',{children:artist})]},key);
 }
 return hs('section',{className:'orbit-blueprint-home','aria-label':'Music home',children:[
  hs('div',{className:'orbit-blueprint-hero',children:[
   hs('div',{className:'orbit-blueprint-hero-copy',children:[
    h('p',{className:'orbit-music-eyebrow',children:'Your collection'}),
    h('h1',{children:'Music, in your orbit.'}),
    hs('div',{className:'orbit-blueprint-actions',children:available?[
     hs('button',{type:'button',onClick:onShuffle,children:[h(j,{size:21,'aria-hidden':true}),'Shuffle play']}),
    ]:[
     h('button',{type:'button',onClick:()=>onBrowse('all'),children:'Open library'}),
    ]}),
    !available&&h('p',{className:'orbit-blueprint-empty',children:'Add audio files in Library settings.'}),
   ]}),
   h(DesktopBlueprintOrb,{color:appearance.color,motion:appearance.motion,analyserRef,playing})
  ]}),
  (hasRecent||albums.length>0)&&hs('section',{className:'orbit-blueprint-section','aria-label':rowTitle,children:[
   hs('div',{className:'orbit-blueprint-heading',children:[
    h('h2',{children:rowTitle}),
    hs('button',{type:'button',onClick:()=>onBrowse(hasRecent?'recent':'albums'),children:['See all',h(E,{size:17,'aria-hidden':true})]})
   ]}),
   h('div',{className:'orbit-blueprint-media',children:hasRecent
    ?recent.slice(0,4).map(track=>musicCard(track.title,track.artist,track,()=>onRecentPlay(track,recentIds),track.id))
    :albums.slice(0,4).map(album=>musicCard(album.album,album.artist,album.cover,()=>onAlbum(album.id),album.id))}),
  ]}),
  collections.length>0&&hs('section',{className:'orbit-blueprint-section','aria-label':'Your playlists',children:[
   hs('div',{className:'orbit-blueprint-heading',children:[
    h('h2',{children:'Your playlists'}),
    collections.length>3&&hs('button',{type:'button',onClick:onPlaylist,children:['See all',h(E,{size:17,'aria-hidden':true})]})
   ]}),
   h('div',{className:'orbit-blueprint-playlists',children:collections.slice(0,3).map(playlist=>{
    const track=playlist.tracks.map(id=>trackIndex.get(id)).find(Boolean);
    const count=playlist.tracks.length;
    return hs('button',{type:'button',onClick:()=>onBrowse(playlist.id),children:[
     h(dt,{seed:playlist.name,track}),
     hs('span',{className:'orbit-blueprint-playlist-copy',children:[
      h('strong',{children:playlist.name}),
      h('small',{children:'Playlist · '+count+(count===1?' track':' tracks')}),
     ]}),
    ]},playlist.id);
   })}),
  ]})
 ]});
}

function DesktopLibraryHeading({view,artist,album,playlist,query,sort,onSearch,onSort,onBrowse,onPlaylists}) {
 const h=F.jsx,hs=F.jsxs;
 const trackView=!['albums','artists'].includes(view)||Boolean(artist||album);
 const title=playlist?.name||album||artist||'Your library';
 const tabs=[
  ['Tracks',()=>onBrowse('all'),!playlist&&trackView&&view!=='albums'&&view!=='artists'],
  ['Albums',()=>onBrowse('albums'),view==='albums'],
  ['Artists',()=>onBrowse('artists'),view==='artists'],
  ['Playlists',onPlaylists,Boolean(playlist)],
 ];
 return hs('header',{className:'orbit-library-header',children:[
  hs('div',{className:'orbit-library-heading',children:[
   h('h1',{children:title}),
  ]}),
  hs('label',{className:'orbit-library-search',children:[
   h(he,{size:20,'aria-hidden':true}),
   h('input',{type:'search','aria-label':'Search your library',placeholder:'Search your library',value:query,onChange:e=>onSearch(e.target.value)}),
  ]}),
  h('nav',{'aria-label':'Library views',className:'orbit-library-tabs',children:tabs.map(([label,action,active])=>
   h('button',{type:'button','aria-current':active?'page':undefined,onClick:action,children:label},label))}),
  trackView&&hs('div',{className:'orbit-library-filter',children:[
   !playlist&&!artist&&!album&&h('div',{'aria-label':'Track filters',children:[
    ['all','All music'],['favorites','Favorites'],['recent','Recently played'],
   ].map(([value,label])=>h('button',{type:'button','aria-pressed':view===value,onClick:()=>onBrowse(value),children:label},value))}),
   view!=='recent'&&h('select',{'aria-label':'Sort tracks',value:sort,onChange:e=>onSort(e.target.value),children:[
    ...(playlist?[h('option',{value:'playlist',children:'Playlist order'},'playlist')]:[]),
    h('option',{value:'title',children:'Title A–Z'},'title'),
    h('option',{value:'artist',children:'Artist A–Z'},'artist'),
    h('option',{value:'album',children:'Album order'},'album'),
   ]}),
  ]}),
 ]});
}

const desktopTrackHeight=56;
const desktopTrackBuffer=8;

function desktopScrollParent(content) {
 for(let parent=content?.parentElement;parent&&parent!==document.body;parent=parent.parentElement){
  if(['auto','scroll'].includes(getComputedStyle(parent).overflowY))return parent;
 }
 return null;
}

function desktopMusicScrollParent(music) {
 return desktopScrollParent(music?.querySelector('.orbit-library-tracks,.orbit-blueprint-home'));
}

function DesktopTrackWindow({tracks,children,virtual}) {
 const list=v.useRef(null);
 const [range,setRange]=v.useState([0,24]);
 v.useLayoutEffect(()=>{
  if(!virtual)return;
  const node=list.current;
  let frame=0;
  function measure(){
   frame=0;
   const rect=node.getBoundingClientRect();
   if(!rect.width)return;
   let top=0,bottom=window.innerHeight;
   const viewport=desktopScrollParent(node)?.getBoundingClientRect();
   if(viewport){
    top=Math.max(top,viewport.top);
    bottom=Math.min(bottom,viewport.bottom);
   }
   const first=Math.min(Math.max(0,tracks.length-1),
    Math.max(0,Math.floor((top-rect.top)/desktopTrackHeight)-desktopTrackBuffer));
   const last=Math.min(tracks.length,Math.max(first+16,Math.ceil((bottom-rect.top)/desktopTrackHeight)+desktopTrackBuffer));
   setRange(current=>current[0]===first&&current[1]===last?current:[first,last]);
  }
  const schedule=()=>{if(!frame)frame=requestAnimationFrame(measure)};
  window.addEventListener('scroll',schedule,{capture:true,passive:true});
  window.addEventListener('resize',schedule);
  const resize=new ResizeObserver(schedule);
  resize.observe(node);
  measure();
  return ()=>{
   cancelAnimationFrame(frame);
   resize.disconnect();
   window.removeEventListener('scroll',schedule,true);
   window.removeEventListener('resize',schedule);
  };
 },[tracks.length,virtual]);
 if(!virtual)return F.jsx('div',{className:'track-list orbit-library-tracks',children:tracks.map(children)});
 const first=Math.min(range[0],Math.max(0,tracks.length-1));
 const last=Math.min(tracks.length,Math.max(first+1,range[1]));
 const gap=(count,key)=>count>0&&F.jsx('div',{'aria-hidden':true,style:{height:count*desktopTrackHeight}},key);
 return F.jsxs('div',{ref:list,className:'track-list orbit-library-tracks',style:{'--track-row-height':desktopTrackHeight+'px'},children:[
  gap(first,'before'),
  ...tracks.slice(first,last).map((track,index)=>children(track,index+first)),
  gap(tracks.length-last,'after'),
 ]});
}

function DesktopQueueSummary({track,playing,upcoming}) {
 return F.jsxs(F.Fragment,{children:[
  track&&F.jsxs('div',{className:'orbit-queue-current',children:[
   F.jsx('h3',{children:'Now playing'}),
   F.jsxs('div',{children:[
    F.jsx(dt,{seed:track.title+track.artist,track}),
    F.jsxs('span',{children:[F.jsx('strong',{children:track.title}),F.jsx('small',{children:track.artist})]}),
    playing&&F.jsx(we,{size:20,'aria-label':'Playing'}),
   ]}),
  ]}),
  upcoming>0 ? F.jsx('h3',{className:'orbit-queue-up-next',children:'Up next'}) : F.jsx('p',{className:'orbit-queue-up-next',children:'No upcoming songs.'}),
 ]});
}
