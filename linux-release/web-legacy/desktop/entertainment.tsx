import {useEffect,useRef,useState} from 'react';
import {ArrowLeft,Bookmark,Clapperboard,Film,Grid2X2,Heart,Home,Music2,Search,Settings,Tv,X} from 'lucide-react';
import OrbitLogo from '../app/orbit-logo';
import CatalogStrip from './catalog-strip';
import {watchedEnough,completedEpisode,nextKnownEpisode,latestEpisode} from './episode-autoplay';
import {mediaIdentity,selectContinueWatching,uniqueMedia,type ContinueItem} from './continue-watching';
import {native} from './bridge';
import {readStreamFeeds,readStreamSitePages,type StreamSite} from './user-sites';
import {newTitles,recommend,unfinished,type CatalogItem,type StreamSource} from './catalog-model';

export type CenterPage='Home'|'Stream'|'Music'|'Movies'|'TV Shows'|'Settings'|'Sources';
const sections=['Music','Stream','Settings'] as const;
const icons={Music:Music2,Stream:Film,Settings};
const cfg=(name:string,fallback='')=>localStorage.getItem('orbit-center-'+name)??fallback;

export function CatalogHomeButton({onHome,color,motion,label='Orbit Home',inline=false}:{onHome:()=>void;color?:string;motion?:boolean;label?:string;inline?:boolean}){
 return <button type="button" className={'orbit-home-button'+(inline?' orbit-back-button':'')} aria-label={label} title={label} onClick={onHome}><ArrowLeft aria-hidden/><span>Back</span></button>;
}

export function CenterHome({go,color,motion}:{go:(page:CenterPage)=>void;color:string;motion:boolean}){
 return <section className="center-home" aria-label="Orbit launcher">
  <div className="center-launcher-orb"><OrbitLogo color={color} motion={true} rotationSpeed={1.5}/></div>
  <nav className="center-launcher-tiles" aria-label="Orbit sections">
   {sections.map(section=>{
    const Icon=icons[section];
    return <button data-center-section key={section} onClick={()=>go(section)}><Icon size={27}/><strong>{section}</strong></button>;
   })}
  </nav>
 </section>;
}

function Poster({item,onArtwork}:{item:CatalogItem;onArtwork?:(image:HTMLImageElement)=>void}){
 const surface=useRef<HTMLSpanElement>(null);
 const [resolved,setResolved]=useState<{id:string;url:string}|null>(null);
 const source=(resolved?.id===item.id?resolved.url:undefined)??item.poster;
 const [failed,setFailed]=useState<string>();
 useEffect(()=>{
  const element=surface.current;
  if((source&&failed!==source)||!element)return;
  let active=true,visible=false,timer:number|undefined,attempt=0;
  async function resolve(){
   if(!active||!visible)return;
   try{
    const url=await native().entertainment('resolve-poster',{id:item.id});
    if(!active)return;
    if(url&&url!==failed){setResolved({id:item.id,url});return;}
   }catch{/* Retry temporary lookup failures while the card remains visible. */}
   if(active&&visible&&++attempt<3)timer=window.setTimeout(resolve,attempt*5000);
  }
  const observer=new IntersectionObserver(entries=>{
   visible=entries.some(entry=>entry.isIntersecting);
   if(visible){attempt=0;void resolve();}
   else window.clearTimeout(timer);
  });
  observer.observe(element);
  return()=>{active=false;window.clearTimeout(timer);observer.disconnect();};
 },[item.id,source,failed]);
 const refreshed=useRef('');
 function loaded(image:HTMLImageElement){
  onArtwork?.(image);
  const key=item.id+':'+source;
  if(item.external&&refreshed.current!==key){
   refreshed.current=key;
   void native().entertainment('refresh-poster',{id:item.id}).catch(()=>{});
  }
 }
 const name=item.series??item.title;
 if(source&&failed!==source)return <img loading="lazy" crossOrigin="anonymous" src={source} alt="" onLoad={event=>loaded(event.currentTarget)} onError={()=>setFailed(source)}/>;
 let hue=0;
 for(const letter of name)hue=(hue*31+letter.charCodeAt(0))%360;
 const Icon=item.type==='tv'?Tv:Clapperboard;
 return <span ref={surface} className="catalog-poster-fallback" style={{'--poster-hue':hue} as React.CSSProperties} aria-hidden="true">
  <Icon size={26}/>
 </span>;
}

function artworkColor(image:HTMLImageElement){
 try{
  const canvas=document.createElement('canvas');
  canvas.width=32;canvas.height=32;
  const context=canvas.getContext('2d',{willReadFrequently:true});
  if(!context)return null;
  context.drawImage(image,0,0,32,32);
  const pixels=context.getImageData(0,0,32,32).data;
  const bins=new Map<string,{r:number;g:number;b:number;weight:number}>();
  for(let index=0;index<pixels.length;index+=4){
   const [r,g,b,alpha]=pixels.slice(index,index+4);
   const maximum=Math.max(r,g,b),minimum=Math.min(r,g,b);
   if(alpha<128||maximum<36||minimum>225)continue;
   const saturation=(maximum-minimum)/maximum;
   const weight=.25+saturation;
   const key=[r,g,b].map(value=>Math.floor(value/32)).join(':');
   const bin=bins.get(key)??{r:0,g:0,b:0,weight:0};
   bin.r+=r*weight;bin.g+=g*weight;bin.b+=b*weight;bin.weight+=weight;
   bins.set(key,bin);
  }
  const best=[...bins.values()].sort((a,b)=>b.weight-a.weight)[0];
  if(!best)return null;
  const rgb=[best.r,best.g,best.b].map(value=>value/best.weight);
  const highest=Math.max(...rgb),lowest=Math.min(...rgb);
  const scale=highest<155?155/Math.max(highest,1):1;
  return '#'+rgb.map(value=>Math.round(Math.min(255,((value-lowest)*1.15+lowest)*scale)).toString(16).padStart(2,'0')).join('');
 }catch{return null;}
}

function PosterInfo({item}:{item:CatalogItem}){
 const details=[
  typeof item.rating==='number'&&item.rating>0?'★ '+item.rating.toFixed(1):null,
  item.year,
  item.type==='tv'&&item.season!==undefined?'S'+item.season+' · E'+item.episode:item.type==='tv'?'Series':'Movie'
 ].filter(Boolean);
 return <><strong title={item.series??item.title}>{item.series??item.title}</strong><small>{item.nextUp?'Up next · ':''}{details.join(' · ')}</small>{item.progress&&item.progress.duration>0&&<progress className="catalog-card-progress" aria-label="Playback progress" value={Math.min(item.progress.position,item.progress.duration)} max={item.progress.duration}/>}</>;
}

type EpisodeDetails={season:number;episode:number;title:string;description:string;image?:string};
type SeriesDetails={poster?:string;description?:string;episodes:EpisodeDetails[];attribution?:string;attributionUrl?:string};
const seasonEpisode=(season:number,episode:number)=>season+':'+episode;
const normalizedTitle=(name:string)=>name.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();

function SeasonsMenu({entries,active,onSelect,onClose,picked,onPick,progress,next}:{entries:EpisodeDetails[];active:string;onSelect:(entry:EpisodeDetails)=>void;onClose:()=>void;picked:number|null;onPick:(season:number)=>void;progress:Record<string,AutoProgress>;next:string}){
 const panel=useRef<HTMLElement>(null);
 const initial=Number(active.split(':')[0]);
 useEffect(()=>{if(document.body.dataset.controller)panel.current?.querySelector('select')?.focus();},[]);
 const seasons=[...new Set(entries.map(entry=>entry.season))].sort((a,b)=>a-b);
 const season=picked!==null&&seasons.includes(picked)?picked:seasons.includes(initial)?initial:seasons[0];
 const episodes=entries.filter(entry=>entry.season===season).sort((a,b)=>a.episode-b.episode);
 return <section ref={panel} id="catalog-seasons" className="catalog-seasons-panel" aria-label="Seasons and episodes">
  <header className="episode-list-header"><h2>Episodes</h2>{!!seasons.length&&<select aria-label="Season" value={season} onChange={event=>onPick(Number(event.target.value))}>
   {seasons.map(number=><option key={number} value={number}>{number===0?'Specials':'Season '+number}</option>)}
  </select>}<button type="button" onClick={onClose} aria-label="Close episodes"><X aria-hidden/> Close</button></header>
  {!seasons.length&&<p>Episode information is unavailable.</p>}
  <ol className="episode-list">
   {episodes.map(entry=>{
    const key=seasonEpisode(entry.season,entry.episode),watch=progress[key];
    return <li key={key}><button type="button" className="episode-card" aria-current={active===key?'true':undefined} onClick={()=>onSelect(entry)}>
     <span className="episode-number" aria-hidden="true">{entry.episode}</span>
     <span className="episode-still"><Tv aria-hidden size={28}/>{entry.image&&<img src={entry.image} alt="" loading="lazy" referrerPolicy="no-referrer" onError={event=>{event.currentTarget.hidden=true;}}/>}</span>
     <span className="episode-copy"><strong>{entry.title}</strong>{key===next?<small>Up next</small>:watch?.completed?<small>Watched</small>:null}{watch&&watch.duration>0&&!watch.completed&&<progress aria-label={'Episode '+entry.episode+' progress'} value={Math.min(watch.position,watch.duration)} max={watch.duration}/>}{entry.description&&<span className="episode-summary">{entry.description}</span>}</span>
    </button></li>;
   })}
  </ol>
 </section>;
}

type FeedMatch={site:string;kind:'video'|'hls';url:string};
type FeedLookup={match:FeedMatch|null;next:number};
type AutoStream={
 feeds:string[]; sites:Record<string,StreamSite>; query:string; item:CatalogItem; imdbId:string; season:number; episode:number; next:number;
 checking:boolean; attempted:Set<string>; address?:string; started:boolean; resume:number; markedWatched:boolean; 
 intentToPlay:boolean; pendingResume:number; controls?:{volume:number;muted:boolean;rate:number};
};
const imdbIdPattern=/^tt\d{7,12}$/i;

type AutoProgress={id:string;season:number;episode:number;position:number;duration:number;updated:number;completed?:boolean};
const progressKey='orbit-autostream-progress';
const autoKey=(id:string,season:number,episode:number)=>id+':'+seasonEpisode(season,episode);
function automaticProgress():Record<string,AutoProgress>{
 try{return JSON.parse(localStorage.getItem(progressKey)??'{}')??{};}catch{return {};}
}
const resumeAutomatic=(id:string,season:number,episode:number)=>{
 const entry=automaticProgress()[autoKey(id,season,episode)];
 return entry&&!entry.completed&&entry.position>=5&&entry.position<entry.duration-1?entry.position:0;
};

type CatalogTab='Home'|'Movies'|'TV Shows'|'Categories';
const catalogTabs:CatalogTab[]=['Home','Movies','TV Shows','Categories'];
const tabIcons={Home,Movies:Film,'TV Shows':Tv,Categories:Grid2X2};

export function Catalog({initialTab='Home',onHome,setPlaying}:{initialTab?:CatalogTab;onHome:()=>void;setPlaying:(active:boolean)=>void}){
 const [localItems,setItems]=useState<CatalogItem[]>([]),[discovery,setDiscovery]=useState<CatalogItem[]>([]);
 const [savedItems,setSavedItems]=useState<CatalogItem[]>([]),[sources,setSources]=useState<StreamSource[]>([]);
 const [seriesDetails,setSeriesDetails]=useState<SeriesDetails|null>(null), [seasonsOpen,setSeasonsOpen]=useState(false);
 const [pickedSeason,setPickedSeason]=useState<number|null>(null);
 const [category,setCategory]=useState<string|null>(null);
 const [continueEpisodes,setContinueEpisodes]=useState<Record<string,EpisodeDetails[]>>({});
 const [dismissed,setDismissed]=useState<Record<string,number>>(()=>{try{return JSON.parse(localStorage.getItem('orbit-continue-dismissed')||'{}');}catch{return {};}});
 const [pendingNext,setPendingNext]=useState<EpisodeDetails|null>(null);
 const autoEpisodeCount=useRef(0);
 const episodeEnded=useRef<(current:{id:string;season:number;episode:number})=>void>(()=>{});
 const prepareNextEpisode=useRef<(current:{id:string;season:number;episode:number})=>void>(()=>{});
 const preparedFrom=useRef('');
 const [railCollapsed,setRailCollapsed]=useState(false);
 const [tab,setTab]=useState<CatalogTab>(initialTab),[searchOpen,setSearchOpen]=useState(false),[query,setQuery]=useState(''),[status,setStatus]=useState('');
 const searchButton=useRef<HTMLButtonElement>(null);
 const [artAccent,setArtAccent]=useState<{id:string;color:string}|null>(null);
 const [continueEntry,setContinueEntry]=useState<CatalogItem|null>(null);
 const [selected,setSelected]=useState<CatalogItem|null>(null),[playing,setVideo]=useState<CatalogItem|null>(null),[personal]=useState(cfg('personal','yes')==='yes');
 const video=useRef<HTMLVideoElement>(null),player=useRef<HTMLElement>(null),lastWrite=useRef(0),restoreFocus=useRef<HTMLElement|null>(null);
 const focusMemory=useRef<{id:string;row:string;scroll:number;y:number}|null>(null);
 const [subtitles,setSubtitles]=useState('');const [trackInfo,setTrackInfo]=useState<{audio:{index:number;label:string}[];subtitles:{index:number;label:string}[]}>({audio:[],subtitles:[]});
 const [stream,setStream]=useState(''),[streamKind,setStreamKind]=useState<'local'|'video'|'hls'>('local');
 const autoStream=useRef<AutoStream|null>(null);
 const [finding,setFinding]=useState(false);
 const [detailSeason,setDetailSeason]=useState('1'),[detailEpisode,setDetailEpisode]=useState('1');
 useEffect(()=>()=>{autoStream.current=null;},[]);

 const [imdbReference,setImdbReference]=useState('');
 const resumeTime=useRef(0),activeVideo=useRef('');
 async function refresh(){
  try{
   const [local,online,saved,streams]=await Promise.all([
    native().entertainment('catalog'),native().entertainment('discover'),
    native().entertainment('watch-later'),native().entertainment('stream-list')
   ]);
   setItems(local);setDiscovery(online);setSavedItems(saved);setSources(streams);
   setSelected(current=>current?.external?online.find((item:CatalogItem)=>item.id===current.id)??current:current);
  }catch(error){setStatus((error as Error).message);}
 }
 const linked=new Map(localItems.filter(item=>item.imdbId).map(item=>[item.imdbId,item]));
 const discoveryById=new Map(discovery.map(item=>[item.id,item]));
 const sourcesByTitle=new Map<string,StreamSource[]>();
 for(const source of sources){
  const group=sourcesByTitle.get(source.titleId)??[];
  group.push(source);sourcesByTitle.set(source.titleId,group);
 }
 const sourcesFor=(item:CatalogItem)=>sourcesByTitle.get(item.imdbId??item.id)??[];
 const discovered=discovery.map(item=>{
  const local=item.imdbId?linked.get(item.imdbId):undefined;
  return local?{...item,...local,poster:local.poster??item.poster,external:false}:item;
 });
 const discoveredIds=new Set(discovered.map(item=>item.id));
 const items=[...localItems.filter(item=>!discoveredIds.has(item.id)),...discovered];
 const savedEntry=(item:CatalogItem)=>savedItems.find(saved=>saved.id===item.id||item.imdbId&&saved.imdbId===item.imdbId);
 useEffect(()=>{void refresh();const refreshCatalog=()=>void refresh();window.addEventListener('orbit-library-change',refreshCatalog);return()=>window.removeEventListener('orbit-library-change',refreshCatalog);},[]);
 useEffect(()=>{if(!subtitles)return;return()=>URL.revokeObjectURL(subtitles);},[subtitles]);
 useEffect(()=>{
  setSeriesDetails(null);
  if(!selected||selected.type!=='tv')return;
  const reference=selected.imdbId??selected.id;
  if(!discoveryById.has(reference))return;
  let alive=true;
  void native().entertainment('tv-details',{id:reference}).then(details=>{
   if(!alive||!details)return;
   setSeriesDetails(details);
   if(details.poster){
    setDiscovery(previous=>previous.map(item=>item.id===reference?{...item,poster:details.poster}:item));
   }
  }).catch(()=>{});
  return()=>{alive=false;};
 },[selected?.id,selected?.imdbId]);
 useEffect(()=>{
  if(streamKind!=='hls'||!stream||!video.current)return;
  const element=video.current;
  let cancelled=false;
  let destroy=()=>{};
  void import('hls.js').then(({default:Hls})=>{
   if(cancelled)return;
   if(!Hls.isSupported()){failPlayback(stream,'HLS is unavailable in this playback engine.');return;}
   const hls=new Hls({xhrSetup:(_xhr,url)=>{if(new URL(url).protocol!=='https:')throw Error('HLS requests must use HTTPS');}});
   destroy=()=>hls.destroy();
   hls.on(Hls.Events.ERROR,(_event,data)=>{if(data.fatal)failPlayback(stream,'This HLS stream could not play. Check that the feed allows browser playback.');});
   hls.on(Hls.Events.MANIFEST_PARSED,()=>{if(autoStream.current?.intentToPlay!==false)void element.play().catch(()=>{});});
   hls.loadSource(stream);
   hls.attachMedia(element);
  }).catch(()=>{if(!cancelled)failPlayback(stream,'The HLS player could not load.');});
  return()=>{cancelled=true;destroy();};
 },[streamKind,stream]);
 function record(force=false){
  const element=video.current;if(!playing||!element||!Number.isFinite(element.duration)||(!force&&Date.now()-lastWrite.current<5000))return;
  const automatic=autoStream.current;
  if(automatic){
   if(!automatic.started||automatic.pendingResume)return;
   lastWrite.current=Date.now();
   const {imdbId:id,season,episode}=automatic;
   const recent=automaticProgress();
   recent[autoKey(id,season,episode)]={id,season,episode,position:element.currentTime,duration:element.duration,updated:lastWrite.current,...(episode?{completed:false}:{})};
   try{localStorage.setItem(progressKey,JSON.stringify(Object.fromEntries(Object.entries(recent).sort((a,b)=>b[1].updated-a[1].updated).slice(0,200))));}catch{}
   if(!automatic.markedWatched&&element.currentTime>=30&&element.currentTime>=element.duration*.8){
    automatic.markedWatched=true;
    void native().entertainment('mark-watched',{id:automatic.imdbId,watched:true}).catch(()=>{});
   }
   return;
  }
  lastWrite.current=Date.now();
  const id=playing.source?.id??playing.id;
  void native().entertainment(playing.source?'stream-progress':'progress',{id,position:element.currentTime,duration:element.duration}).catch(()=>{});
 }
 async function stop(returnToCatalog=false){
  record(true);autoStream.current=null;setFinding(false);activeVideo.current='';setVideo(null);setPlaying(false);setStatus('');
  if(document.fullscreenElement)await document.exitFullscreen().catch(()=>{});
  if(returnToCatalog)backToCatalog();
  void refresh();requestAnimationFrame(()=>restoreFocus.current?.focus());
 }
 useEffect(()=>native().onVpnLost(()=>setStatus('VPN disconnected. Streaming stopped.')),[]);
 const mpvSession=useRef<{id:string;automatic?:AutoStream;provider?:{matches:{url:string;site:string}[];index:number;item:CatalogItem};torrent?:{id:string;season:number;episode:number}}|null>(null);
 useEffect(()=>native().onMpvEvent(event=>{
  const current=mpvSession.current;
  if(!current||event.id!==current.id)return;
  const automatic=current.automatic;
  const provider=current.provider;
  if(event.type==='progress'&&automatic){
   automatic.started=true;automatic.resume=event.position;
   const recent=automaticProgress();
   recent[autoKey(automatic.imdbId,automatic.season,automatic.episode)]={id:automatic.imdbId,season:automatic.season,episode:automatic.episode,position:event.position,duration:event.duration,updated:Date.now(),...(automatic.episode?{completed:false}:{})};
   try{localStorage.setItem(progressKey,JSON.stringify(Object.fromEntries(Object.entries(recent).sort((a,b)=>b[1].updated-a[1].updated).slice(0,200))));}catch{}
   if(!automatic.markedWatched&&event.position>=30&&event.position>=event.duration*.8){
    automatic.markedWatched=true;void native().entertainment('mark-watched',{id:automatic.imdbId,watched:true}).catch(()=>{});
   }
  }
  if(event.type==='progress'&&provider?.item.imdbId){
   const id=provider.item.imdbId,recent=automaticProgress();
   recent[autoKey(id,0,0)]={id,season:0,episode:0,position:event.position,duration:event.duration,updated:Date.now()};
   try{localStorage.setItem(progressKey,JSON.stringify(Object.fromEntries(Object.entries(recent).sort((a,b)=>b[1].updated-a[1].updated).slice(0,200))));}catch{}
  }
  if(event.type==='progress'&&current.torrent){
   const {id,season,episode}=current.torrent,recent=automaticProgress();
   recent[autoKey(id,season,episode)]={id,season,episode,position:event.position,duration:event.duration,updated:Date.now(),...(episode?{completed:false}:{})};
   try{localStorage.setItem(progressKey,JSON.stringify(Object.fromEntries(Object.entries(recent).sort((a,b)=>b[1].updated-a[1].updated).slice(0,200))));}catch{}
   if(episode&&watchedEnough(recent[autoKey(id,season,episode)]))prepareNextEpisode.current(current.torrent);
  }
  if(event.type==='retry')setStatus(event.message);
  if(event.type==='error')setStatus(event.message);
  if(event.type==='exit'){
   mpvSession.current=null;setPlaying(false);
   if(event.reason==='vpn'){setStatus('VPN disconnected. Streaming stopped.');void refresh();return;}
   if(provider&&!event.started){void tryNorbits(provider.matches,provider.index+1,provider.item);return;}
   if(automatic&&!event.started&&autoStream.current===automatic){void nextAutomatic(automatic);return;}
   autoStream.current=null;
   if(event.reason==='eof'&&event.started&&current.torrent?.episode){
    const {id,season,episode}=current.torrent,recent=automaticProgress(),key=autoKey(id,season,episode);
    const completed=completedEpisode(recent[key],Date.now());
    if(completed){recent[key]=completed;try{localStorage.setItem(progressKey,JSON.stringify(recent));}catch{}episodeEnded.current(current.torrent);}
    else setStatus('Playback ended early. You can resume this episode.');
    void refresh();return;
   }
   if(!event.started)setStatus('mpv could not open this source.');
   else setStatus('');
   void refresh();
  }
 }),[]);
 async function start(item:CatalogItem){
  autoStream.current=null;setFinding(false);setStatus('');
  if(item.source?.kind==='provider'){
   try{await native().entertainment('stream-open',{id:item.source.id});}catch(error){setStatus((error as Error).message);}
   return;
  }
  if(item.external&&!item.source)return;
  try{
   setPlaying(true);
   const result=await native().entertainment(item.source?'mpv-source':'mpv-local',{id:item.source?.id??item.id});
   const episode=selected?.type==='tv'&&item.episode?{id:selected.imdbId??selected.id,season:item.season??0,episode:item.episode}:undefined;
   mpvSession.current={id:result.id,torrent:episode};
   setStatus('Playing in mpv.');
  }catch(error){setPlaying(false);setStatus((error as Error).message);}
 }

 async function nextAutomatic(session:AutoStream){
  if(autoStream.current!==session||session.checking)return;
  session.checking=true;
  setFinding(true);
  setStatus(session.attempted.size?'Trying the next site…':'Checking saved sites in order…');
  try{
   while(autoStream.current===session&&session.next<session.feeds.length){
    const result=await native().entertainment('mpv-auto',{
     feeds:session.feeds,sites:session.sites,query:session.query,id:session.imdbId,
     season:session.season,episode:session.episode,start:session.next,position:session.resume
    });
    if(autoStream.current!==session)return;
    session.next=result.next;
    if(!result.match)break;
    if(!result.playback?.id)continue;
    session.attempted.add(result.match.url);
    mpvSession.current={id:result.playback.id,automatic:session};
    setPlaying(true);
    setStatus('Playing in mpv.');
    return;
   }
   if(autoStream.current===session){
    autoStream.current=null;setVideo(null);setPlaying(false);
    if(document.fullscreenElement)void document.exitFullscreen().catch(()=>{});
    void searchAndOpen(session.item,{season:session.season,episode:session.episode});
   }
  }catch(error){
   if(autoStream.current===session){
    autoStream.current=null;setVideo(null);setPlaying(false);
    if(document.fullscreenElement)void document.exitFullscreen().catch(()=>{});
    void searchAndOpen(session.item,{season:session.season,episode:session.episode});
   }
  }finally{
   session.checking=false;
   if(!autoStream.current||autoStream.current===session)setFinding(false);
  }
 }
 useEffect(()=>{
  function action(event:Event){
   const element=video.current;
   if(!element)return;
   const command=(event as CustomEvent<string>).detail;
   if(command==='toggle')toggleVideo();
   if(command==='seek-back'||command==='seek-forward'){
    if(Number.isFinite(element.duration))element.currentTime=Math.max(0,Math.min(element.duration,element.currentTime+(command==='seek-back'?-15:30)));
   }
   if(command==='volume-down'||command==='volume-up'){
    element.volume=Math.max(0,Math.min(1,element.volume+(command==='volume-down'?-.08:.08)));
    const slider=player.current?.querySelector<HTMLInputElement>('input[type=range]');
    if(slider)slider.value=String(element.volume);
   }
  }
  window.addEventListener('orbit-video-command',action);
  return()=>window.removeEventListener('orbit-video-command',action);
 },[]);
 function failPlayback(address:string,message:string){
  const session=autoStream.current;
  if(!session){setStatus(message);return;}
  if(session.address!==address||session.checking)return;
  const element=video.current;
  if(element){
   if(session.started&&!session.pendingResume)session.resume=Number.isFinite(element.duration)&&Number.isFinite(element.currentTime)?element.currentTime:0;
   session.controls={volume:element.volume,muted:element.muted,rate:element.playbackRate};
  }
  session.address=undefined;
  void nextAutomatic(session);
 }
 function restoreAutomaticPosition(element:HTMLVideoElement,address:string){
  const session=autoStream.current;
  if(!session||session.address!==address||!session.pendingResume||!element.seekable.length)return;
  const wanted=session.pendingResume;
  for(let index=0;index<element.seekable.length;index++){
   if(wanted>=element.seekable.start(index)&&wanted<element.seekable.end(index)){
    element.currentTime=wanted;
    session.pendingResume=0;
    return;
   }
  }
  if(element.duration===Infinity){session.pendingResume=0;return;}
  if(Number.isFinite(element.duration)&&element.duration>0&&wanted>=element.duration){
   const last=element.seekable.length-1;
   element.currentTime=Math.max(element.seekable.start(last),Math.min(element.seekable.end(last)-.5,element.duration-.5));
   session.pendingResume=0;
  }
 }
 function loadedVideo(element:HTMLVideoElement,address:string){
  const session=autoStream.current;
  if(session?.address===address){
   if(session.controls){
    element.volume=session.controls.volume;
    element.muted=session.controls.muted;
    element.playbackRate=session.controls.rate;
   }
   restoreAutomaticPosition(element,address);
   if(session.intentToPlay)void element.play().catch(()=>{});
   else element.pause();
  }else if(resumeTime.current>0&&resumeTime.current<element.duration-5)element.currentTime=resumeTime.current;
 }
 function toggleVideo(){
  const element=video.current;
  if(!element)return;
  const session=autoStream.current;
  if(session){
   session.intentToPlay=!session.intentToPlay;
   if(session.intentToPlay)void element.play().catch(()=>{});
   else element.pause();
  }else if(element.paused)void element.play().catch(()=>{});
  else element.pause();
 }
 useEffect(()=>{
  const session=autoStream.current;
  if(!session||session.address!==stream)return;
  let position=video.current?.currentTime??0;
  let progressedAt=performance.now();
  const timer=window.setInterval(()=>{
   if(autoStream.current!==session||session.address!==stream||session.checking)return;
   const element=video.current;
   if(!element)return;
   const time=performance.now();
   if(!session.intentToPlay||element.ended||document.hidden){
    position=element.currentTime;progressedAt=time;return;
   }
   if(Math.abs(element.currentTime-position)>.08&&!element.seeking&&!session.pendingResume){
    position=element.currentTime;progressedAt=time;
    if(session.started&&Number.isFinite(element.duration))session.resume=position;
    return;
   }
   const stalledFor=time-progressedAt;
   const limit=!session.started||element.seeking||session.pendingResume?18000:12000;
   if(stalledFor>=limit){failPlayback(stream,'The stream stopped buffering.');return;}
   if(stalledFor>=3000&&session.started)setStatus('Buffering…');
  },1000);
  return()=>window.clearInterval(timer);
 },[stream]);
 function findAndPlay(item:CatalogItem|null,exact?:{season:number;episode:number}){
  const id=(item?.imdbId??query.trim()).toLowerCase();
  if(!imdbIdPattern.test(id)){setStatus('Enter the exact title or its IMDb ID.');return;}
  const isTV=item?.type==='tv'||(!item&&tab==='TV Shows');
  const season=isTV?(exact?.season??1):0,episode=isTV?(exact?.episode??1):0;
  if(isTV&&(!Number.isInteger(season)||season<0||season>500||!Number.isInteger(episode)||episode<1||episode>5000)){
   setStatus('Enter a valid season and episode.');return;
  }
  void searchAndOpen(item??undefined,{season,episode});
 }
 const previousTitle=useRef<CatalogItem|null>(null);
 const norbitsRequest=useRef(0);
 const [siteFinding,setSiteFinding]=useState(false);
 const [downloadOffer,setDownloadOffer]=useState<{id:string;season:number;episode:number}|null>(null);
 const [torboxDownloads,setTorboxDownloads]=useState<any[]>([]);
 useEffect(()=>{
  const stop=native().onTorboxDownload(event=>setTorboxDownloads(current=>[...current.filter(item=>!(item.id===event.id&&item.season===event.season&&item.episode===event.episode)),event]));
  void native().entertainment('torbox-download-status').then(setTorboxDownloads).catch(()=>{});
  return stop;
 },[]);
 async function downloadToTorbox(offer:{id:string;season:number;episode:number}){
  try{await native().entertainment('torbox-download',offer);setDownloadOffer(null);setStatus('TorBox is downloading this release to its server.');}
  catch(error){setStatus((error as Error).message.replace(/^Error invoking remote method '[^']+': Error:\s*/,''));}
 }

 useEffect(()=>native().onTorrentStatus(event=>{
  if(!siteFinding)return;
  const text:Record<string,string>={'torbox-check':'Checking TorBox for cached releases…','torbox-unavailable':'No cached TorBox release found.',search:event.source==='TorBox'?'Searching TorBox…':event.source==='Orion'?'Searching Orion…':'Searching Torznab…','search-unavailable':`${event.source||'Search source'} unavailable. Trying the next source…`,'search-warm':'Finishing release search…','search-complete':event.cached?'Using recent search results…':'Checking matching releases…',probing:'Checking releases…',connecting:'Connecting to peers…','metadata-cache':'Using cached torrent information…',metadata:'Buffering the video…',selected:'A release is ready. Starting playback…','stream-ready':'Preparing the video…','starting-player':'Opening the player…',retry:'Trying another release…'};
  if(text[event.stage])setStatus(text[event.stage]);
 }),[siteFinding]);
 useEffect(()=>()=>{norbitsRequest.current++;},[]);
 async function searchAndOpen(item?:CatalogItem,exact?:{season:number;episode:number}){
  if(!item||siteFinding)return;
  const request=++norbitsRequest.current;
  const season=item.type==='tv'?(exact?.season??1):0,episode=item.type==='tv'?(exact?.episode??1):0;
  preparedFrom.current='';setDownloadOffer(null);setSiteFinding(true);setStatus('Finding matching releases…');
  try{
   const id=item.imdbId??item.id;
   const upcoming=item.type==='tv'&&localStorage.getItem('orbit-series-autoplay')!=='false'?nextKnownEpisode(seriesDetails?.episodes??[],{season,episode}):undefined;
   const result=await native().entertainment('torrent-play',{id:item.id,season,episode,position:resumeAutomatic(id,season,episode),nextEpisode:upcoming?`S${upcoming.season} E${upcoming.episode}`:undefined});
   if(request!==norbitsRequest.current){await native().entertainment('mpv-command',{id:result.id,command:'stop'});return;}
   mpvSession.current={id:result.id,torrent:{id,season,episode}};
   setPlaying(true);setStatus('Playing in mpv.');
  }catch(error){if(request===norbitsRequest.current){const message=(error as Error).message.replace(/^Error invoking remote method '[^']+': Error:\s*/,'');setStatus(message);if(message==='No matching cached TorBox release was found for this title or episode.')setDownloadOffer({id:item.id,season,episode});}}
  finally{if(request===norbitsRequest.current)setSiteFinding(false);}
 }
 async function tryNorbits(matches:{url:string;site:string}[],index:number,item:CatalogItem){
  for(let next=index;next<matches.length;next++){
   setStatus('Trying '+matches[next].site+' in mpv…');
   try{
    const result=await native().entertainment('mpv-provider',{url:matches[next].url,position:item.imdbId?resumeAutomatic(item.imdbId,0,0):0});
    mpvSession.current={id:result.id,provider:{matches,index:next,item}};
    setPlaying(true);
    return;
   }catch{/* Try the next matched provider. */}
  }
  setStatus('mpv could not play the matching Norbits pages.');
 }
 function cancelSiteSearch(){
  norbitsRequest.current++;setSiteFinding(false);setStatus('');void native().entertainment('torrent-cancel').catch(()=>{});
 }
 function closeSearch(){
  cancelSiteSearch();
  autoStream.current=null;setFinding(false);setStatus('');setSearchOpen(false);setQuery('');
  requestAnimationFrame(()=>searchButton.current?.focus());
 }
 function backToCatalog(){
  if(selected)previousTitle.current=selected;
  setSeasonsOpen(false);
  cancelSiteSearch();
  autoStream.current=null;setFinding(false);setStatus('');setSelected(null);
  requestAnimationFrame(()=>{const memory=focusMemory.current;
   if(!memory)return;
   const candidates=[...document.querySelectorAll<HTMLButtonElement>('.center-poster[data-media-id]')];
   const target=candidates.find(button=>button.dataset.mediaId===memory.id&&(button.closest('.center-row')?.querySelector('h2')?.textContent??'')===memory.row)??candidates.find(button=>button.dataset.mediaId===memory.id);
   if(target){const strip=target.closest<HTMLElement>('.center-strip');if(strip)strip.scrollLeft=memory.scroll;window.scrollTo(0,memory.y);target.focus({preventScroll:true});restoreFocus.current=target;}
  });
 }
 useEffect(()=>{
  function back(){
   if(document.querySelector('dialog[open]'))return;
   if(playing){void stop(true);return;}
   if(pendingNext){setPendingNext(null);autoEpisodeCount.current=0;return;}
   if(seasonsOpen){setSeasonsOpen(false);document.querySelector<HTMLButtonElement>('[aria-controls="catalog-seasons"]')?.focus();return;}
   if(selected){backToCatalog();return;}
   if(searchOpen){closeSearch();return;}
   onHome();
  }
  function forward(){
   const item=previousTitle.current;
   if(!playing&&!selected&&item&&restoreFocus.current)openDetails(item,restoreFocus.current);
  }
  const stopListening=native().onPlaybackReturn(backToCatalog);
  window.addEventListener('orbit-back',back);window.addEventListener('orbit-forward',forward);
  return()=>{stopListening();window.removeEventListener('orbit-back',back);window.removeEventListener('orbit-forward',forward);};
 },[playing,selected,seasonsOpen,searchOpen,pendingNext,onHome]);
 const movies=items.filter(item=>item.type==='movie'),shows=items.filter(item=>item.type==='tv');
 const titleRecommendations=(values:CatalogItem[])=>{
  const ids=new Set(values.map(item=>item.id));
  const recentIds=new Set(Object.values(automaticProgress()).filter(entry=>entry.position>=30).map(entry=>entry.id));
  const watched=items.map(item=>recentIds.has(item.imdbId??item.id)?{...item,progress:{position:31,duration:31,updated:0}}:item);
  return recommend(watched,personal).filter(item=>ids.has(item.id)&&item.genres?.length&&(item.progress?.position??0)<30);
 };
 const chart=(values:CatalogItem[])=>values.filter(item=>item.usRank).sort((a,b)=>a.usRank!-b.usRank!);
 const tvSeries=(values:CatalogItem[])=>values.filter((entry,index)=>!entry.series||values.findIndex(item=>item.series===entry.series)===index);
 function episodeList(item:CatalogItem){
  const title=item.series??item.title;
  const sameName=discovery.filter(entry=>entry.type==='tv'&&normalizedTitle(entry.title)===normalizedTitle(title));
  const local=localItems.filter(entry=>entry.type==='tv'&&entry.series&&normalizedTitle(entry.series)===normalizedTitle(title)
   &&(!item.external||sameName.length===1));
  const known=new Map(seriesDetails?.episodes.map(entry=>[seasonEpisode(entry.season,entry.episode),entry])??[]);
  const episodes=new Map<string,CatalogItem>();
  for(const entry of local){
   if(entry.season===undefined||entry.episode===undefined)continue;
   const key=seasonEpisode(entry.season,entry.episode),info=known.get(key);
   episodes.set(key,{...entry,title:info?.title||entry.title,description:entry.description||info?.description});
  }
  for(const source of sourcesFor(item)){
   if(!source.episode)continue;
   const key=seasonEpisode(source.season,source.episode),info=known.get(key);
   if(!episodes.has(key))episodes.set(key,{...item,id:source.id,series:title,title:info?.title||'Episode '+source.episode,description:info?.description,season:source.season,episode:source.episode,external:true,source});
  }
  return [...episodes.values()].sort((a,b)=>(a.season??0)-(b.season??0)||(a.episode??0)-(b.episode??0));
 }
 const nextEpisode=(item:CatalogItem)=>{
  if(!selected||!item.series)return;
  const list=episodeList(selected),index=list.findIndex(entry=>entry.id===item.id);
  return index>=0?list[index+1]:undefined;
 };
 function openDetails(item:CatalogItem,element:HTMLElement,history?:CatalogItem){
  const strip=element.closest<HTMLElement>('.center-strip');
  focusMemory.current={id:element.dataset.mediaId??item.id,row:element.closest('.center-row')?.querySelector('h2')?.textContent??'',scroll:strip?.scrollLeft??0,y:window.scrollY};
  setContinueEntry(history??null);restoreFocus.current=element;setSeasonsOpen(false);setPickedSeason(null);
  const id=item.imdbId??item.id;
  const historyEpisode=history?.episode?history:latestEpisode(Object.values(automaticProgress()).filter(entry=>entry.id===id));
  if(item.external&&item.imdbId){const season=item.type==='tv'?(historyEpisode?.season??item.season??1):0,episode=item.type==='tv'?(historyEpisode?.episode??item.episode??1):0;void native().entertainment('torrent-warm',{id:item.id,season,episode}).catch(()=>{});}
  setDetailSeason(String(historyEpisode?.season??item.season??1));setDetailEpisode(String(historyEpisode?.episode??item.episode??1));
  autoEpisodeCount.current=0;setPendingNext(null);preparedFrom.current='';
  setSelected(item);setImdbReference(item.imdbId??'');setStatus('');
  requestAnimationFrame(()=>document.querySelector<HTMLButtonElement>('.center-details .catalog-play-actions button')?.focus());
 }
 const row=(title:string,values:CatalogItem[],resume=false)=>values.length>0&&<CatalogStrip key={title} title={title}>
  {uniqueMedia(values).slice(0,searchOpen?100:36).map(item=><button key={item.id} data-media-id={item.id} className="center-poster" onClick={event=>{if(resume){const reference=item.source?.titleId??item.imdbId??item.id.replace(/:\d+:\d+$/,'');const canonical=items.find(entry=>entry.id===reference||entry.imdbId===reference)??discoveryById.get(reference)??item;openDetails({...canonical,season:item.season,episode:item.episode},event.currentTarget,item);}else openDetails(item,event.currentTarget);}}>
    <span className="catalog-poster-image"><Poster item={item}/></span>
    <PosterInfo item={item}/>
   </button>)}
 </CatalogStrip>;

 async function saveImdbReference(item:CatalogItem){
  try{
   await native().entertainment('imdb-reference',{id:item.id,imdbId:imdbReference.trim()});
   const next:CatalogItem[]=await native().entertainment('catalog');
   setItems(next);setSelected(next.find(entry=>entry.id===item.id)??null);setStatus('IMDb reference saved locally.');
  }catch(error){setStatus((error as Error).message);}
 }
 const detailEntries=selected?.type==='tv'?episodeList(selected):[];
 const episodeChoices=new Map<string,EpisodeDetails>();
 for(const entry of seriesDetails?.episodes??[])episodeChoices.set(seasonEpisode(entry.season,entry.episode),entry);
 for(const item of detailEntries){
  if(item.season===undefined||item.episode===undefined)continue;
  const key=seasonEpisode(item.season,item.episode);
  if(!episodeChoices.has(key))episodeChoices.set(key,{season:item.season,episode:item.episode,title:item.title,description:item.description??'',image:item.poster});
 }
 const activeEpisode=seasonEpisode(Number(detailSeason),Number(detailEpisode));
 const chosenEpisode=episodeChoices.get(activeEpisode);
 const choice=detailEntries.find(item=>item.season===Number(detailSeason)&&item.episode===Number(detailEpisode));
 const source=selected?sourcesFor(selected).find(item=>item.episode===0):undefined;
 const toPlay=selected?.type==='tv'
  ?choice??(selected.season===Number(detailSeason)&&selected.episode===Number(detailEpisode)&&!selected.external?selected:null)
  :selected&&(!selected.external?selected:source?{...selected,source}:null);
 const lookupSeason=selected?.type==='tv'?Number(detailSeason):0;
 const lookupEpisode=selected?.type==='tv'?Number(detailEpisode):0;
 const validEpisode=selected?.type!=='tv'||(detailSeason.trim()!==''&&detailEpisode.trim()!==''&&Number.isInteger(lookupSeason)&&lookupSeason>=0&&lookupSeason<=500&&Number.isInteger(lookupEpisode)&&lookupEpisode>=1&&lookupEpisode<=5000);
 const currentCompleted=selected?.type==='tv'&&automaticProgress()[autoKey(selected.imdbId??selected.id,lookupSeason,lookupEpisode)]?.completed===true;
 const queuedEpisode=currentCompleted?nextKnownEpisode([...episodeChoices.values()],{season:lookupSeason,episode:lookupEpisode}):undefined;
 function launchEpisode(entry:EpisodeDetails){
  if(!selected)return;
  setDetailSeason(String(entry.season));setDetailEpisode(String(entry.episode));
  if(selected.external){findAndPlay(selected,entry);return;}
  const item=detailEntries.find(candidate=>candidate.season===entry.season&&candidate.episode===entry.episode);
  if(item){void start(item);return;}
  if(selected.imdbId)findAndPlay(selected,entry);
  else void searchAndOpen(selected,entry);
 }
 function playSelected(entry?:EpisodeDetails){
  if(!selected)return;
  autoEpisodeCount.current=0;setPendingNext(null);
  if(entry){launchEpisode(entry);return;}
  if(selected.type==='tv'){
   const current={season:lookupSeason,episode:lookupEpisode};
   const id=selected.imdbId??selected.id;
   const saved=automaticProgress()[autoKey(id,current.season,current.episode)]??toPlay?.progress;
   if(saved&&'completed' in saved&&saved.completed){
    const next=nextKnownEpisode([...episodeChoices.values()],current);
    if(!next){setStatus('The next episode is not available in the episode list yet.');return;}
    launchEpisode(next);return;
   }
   launchEpisode({ ...current,title:chosenEpisode?.title??`Episode ${current.episode}`,description:chosenEpisode?.description??'' });return;
  }
  if(selected.external){findAndPlay(selected,{season:0,episode:0});return;}
  if(toPlay)void start(toPlay);else if(selected.imdbId)findAndPlay(selected,{season:0,episode:0});
 }
 prepareNextEpisode.current=current=>{
  if(!selected||selected.type!=='tv'||(selected.imdbId??selected.id)!==current.id)return;
  const next=nextKnownEpisode([...episodeChoices.values()],current);
  if(!next)return;
  const key=autoKey(current.id,current.season,current.episode);
  if(preparedFrom.current===key)return;
  preparedFrom.current=key;
  void native().entertainment('torrent-prepare',{season:next.season,episode:next.episode}).catch(()=>{});
 };
 episodeEnded.current=current=>{
  if(localStorage.getItem('orbit-series-autoplay')==='false')return;
  if(!selected||selected.type!=='tv'||(selected.imdbId??selected.id)!==current.id)return;
  const saved=automaticProgress()[autoKey(current.id,current.season,current.episode)];
  if(!watchedEnough(saved))return;
  const next=nextKnownEpisode([...episodeChoices.values()],current);
  if(!next){setStatus('No next episode is available yet.');return;}
  if(autoEpisodeCount.current>=3){setPendingNext(next);return;}
  autoEpisodeCount.current++;launchEpisode(next);
 };

 const titles=tab==='Movies'?movies:tab==='TV Shows'?shows:items;
 const group=(values:CatalogItem[])=>tab==='Movies'?values:tvSeries(values);
 const playbackItems=[...localItems,...sources.filter(source=>source.kind!=='provider').flatMap(source=>{
  const item=items.find(entry=>entry.id===source.titleId||entry.imdbId===source.titleId);
  return item?[{...item,id:source.id,progress:source,source,season:source.episode?source.season:undefined,episode:source.episode||undefined}]:[];
 })];
 for(const history of Object.values(automaticProgress())){
  const item=discoveryById.get(history.id);
  if(!item)continue;
  playbackItems.push({...item,id:autoKey(history.id,history.season,history.episode),season:history.episode?history.season:undefined,episode:history.episode||undefined,progress:history});
 }
 const continuing=selectContinueWatching(playbackItems as ContinueItem[],continueEpisodes,dismissed)
  .filter(item=>tab==='Home'||item.type===(tab==='Movies'?'movie':'tv'));
 const completedSeries=playbackItems.filter(item=>item.type==='tv'&&item.imdbId&&item.season!==undefined&&item.episode&&item.progress&&(item.progress.position>=item.progress.duration-10||(item.progress as AutoProgress).completed));
 const completedKey=[...new Set(completedSeries.map(item=>item.imdbId!))].sort().join('|');
 useEffect(()=>{
  let active=true;
  for(const id of completedKey.split('|').filter(Boolean).slice(0,30))void native().entertainment('tv-details',{id}).then(details=>{
   if(active&&Array.isArray(details?.episodes))setContinueEpisodes(previous=>({...previous,['tv:'+id.toLowerCase()]:details.episodes}));
  }).catch(()=>{});
  return()=>{active=false;};
 },[completedKey]);
 const fresh=group(newTitles(titles));
 const tmdbIds=[...new Set([...fresh.slice(0,8),...chart(titles).slice(0,4),...group(titleRecommendations(titles)).slice(0,4)]
  .filter(item=>item.external&&item.imdbId).map(item=>item.imdbId!))];
 const tmdbKey=tmdbIds.join('|');
 useEffect(()=>{
  if(tmdbIds.length)void native().entertainment('tmdb-titles',{ids:tmdbIds}).catch(()=>{});
 },[tmdbKey]);
 useEffect(()=>{
  if(selected?.external&&selected.imdbId)void native().entertainment('tmdb-titles',{ids:[selected.imdbId]}).catch(()=>{});
 },[selected?.imdbId,selected?.external]);

 if(playing)return <section ref={player} className="center-video" aria-label="Video player">
  <video key={playing.id+stream} ref={video} onClick={toggleVideo} autoPlay={autoStream.current?.intentToPlay!==false} crossOrigin={streamKind==='local'?'anonymous':undefined} src={streamKind==='hls'?undefined:stream} onLoadedMetadata={event=>loadedVideo(event.currentTarget,stream)} onProgress={event=>restoreAutomaticPosition(event.currentTarget,stream)} onCanPlay={event=>restoreAutomaticPosition(event.currentTarget,stream)} onPlaying={()=>{const session=autoStream.current;if(session&&session.address===stream){session.started=true;setStatus('');}}} onTimeUpdate={event=>{restoreAutomaticPosition(event.currentTarget,stream);const session=autoStream.current;if(session?.started&&session.address===stream&&!video.current?.seeking)setStatus(current=>current==='Buffering…'?'':current);record();}} onPause={()=>record(true)} onEnded={()=>{record(true);const next=nextEpisode(playing);if(localStorage.getItem('orbit-series-autoplay')!=='false'&&next&&next.source?.kind!=='provider')void start(next);}} onError={()=>failPlayback(stream,'This video could not play. Check that its source is accessible and its codecs are supported.')}>
   {subtitles&&<track kind="subtitles" src={subtitles} label="Subtitles" default/>}
  </video>
  <div className="center-transport"><strong>{playing.title}</strong>
   <button autoFocus onClick={toggleVideo}>Play / Pause</button>
   <button onClick={()=>{if(video.current)video.current.currentTime=Math.max(0,video.current.currentTime-15);}}>−15s</button>
   <button onClick={()=>{if(video.current)video.current.currentTime=Math.min(video.current.duration,video.current.currentTime+30);}}>+30s</button>
   <label>Volume <input type="range" min="0" max="1" step=".05" defaultValue="1" onChange={event=>{if(video.current)video.current.volume=Number(event.target.value);}}/></label>
   <button onClick={()=>void player.current?.requestFullscreen().catch(()=>setStatus('Fullscreen is unavailable.'))}>Fullscreen</button>
   <select aria-label="Subtitles" defaultValue="" onChange={async event=>{try{const value=event.target.value;if(value==='none'){setSubtitles('');return;}const result=await native().library(value==='external'?'subtitle':'video-subtitle',{id:playing.id,index:Number(value)});if(result?.text)setSubtitles(URL.createObjectURL(new Blob([result.text],{type:'text/vtt'})));}catch(error){setStatus((error as Error).message);}}}>
    <option value="" disabled>Subtitles</option><option value="none">Off</option><option value="external">Open subtitle file</option>{trackInfo.subtitles.map(track=><option key={track.index} value={track.index}>{track.label}</option>)}
   </select>
   {trackInfo.audio.length>1&&<select aria-label="Audio track" defaultValue="" onChange={async event=>{const index=Number(event.target.value);try{const result=await native().library('video-audio',{id:playing.id,index});resumeTime.current=video.current?.currentTime??0;setStream(result);}catch(error){setStatus((error as Error).message);}}}><option value="" disabled>Audio track</option>{trackInfo.audio.map(track=><option key={track.index} value={track.index}>{track.label}</option>)}</select>}
   {nextEpisode(playing)&&<button onClick={()=>{record(true);void start(nextEpisode(playing)!);}}>Next episode</button>}
   <CatalogHomeButton inline label="Back to catalog" onHome={()=>void stop(true)}/><p role="status">{status}</p>
  </div></section>;
 if(selected){
  const saved=savedEntry(selected);
  const isSaved=!!saved;
  const poster=selected.poster??seriesDetails?.poster;
  const accent=artAccent?.id===selected.id?artAccent.color:undefined;
  return <section className="center-content center-details" style={accent?({'--accent':accent,'--artwork-accent':accent} as React.CSSProperties):undefined}>
   {pendingNext&&<div className="overlay"><section className="dialog episode-autoplay-prompt" role="dialog" aria-modal="true" aria-labelledby="episode-autoplay-title" onKeyDown={event=>{if(event.key!=='Tab')return;const buttons=[...event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];if(!buttons.length)return;const first=buttons[0],last=buttons[buttons.length-1];if(event.shiftKey&&document.activeElement===first){event.preventDefault();last.focus();}else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first.focus();}}}><h2 id="episode-autoplay-title">Are you still watching?</h2><p>Next: Season {pendingNext.season}, Episode {pendingNext.episode} · {pendingNext.title}</p><button autoFocus onClick={()=>{const next=pendingNext;setPendingNext(null);autoEpisodeCount.current=0;launchEpisode(next);}}>Continue watching</button><button onClick={()=>{setPendingNext(null);autoEpisodeCount.current=0;backToCatalog();}}>Exit</button></section></div>}
   <button className="catalog-detail-back" aria-label="Back to catalog" onClick={backToCatalog}><ArrowLeft aria-hidden/> Back</button>
   <div className="center-detail-hero">
    <div className="catalog-detail-actions">
     <div className="catalog-play-actions">
      {(toPlay||selected.external)&&<button disabled={!validEpisode||finding||siteFinding} onClick={()=>playSelected()}>
       {finding||siteFinding?'Finding a source…':queuedEpisode?'Play next episode':(toPlay&&(unfinished(toPlay)||toPlay.source&&unfinished({...toPlay,progress:toPlay.source})))||
        (selected.imdbId&&resumeAutomatic(selected.imdbId,lookupSeason,lookupEpisode)>0)?'Resume':'Play'}
      </button>}
      {selected.type==='tv'&&<p className="catalog-episode-target">{queuedEpisode?`Up next · Season ${queuedEpisode.season} · Episode ${queuedEpisode.episode}`:`Season ${lookupSeason} · Episode ${lookupEpisode}${currentCompleted?' complete':''}`}</p>}
      {siteFinding&&<button onClick={cancelSiteSearch}>Cancel search</button>}
      {downloadOffer&&downloadOffer.id===selected.id&&downloadOffer.season===lookupSeason&&downloadOffer.episode===lookupEpisode&&<button onClick={()=>void downloadToTorbox(downloadOffer)}>Download to TorBox</button>}

      {!toPlay&&selected.type==='tv'&&source?.kind==='provider'&&<button onClick={()=>void start({...selected,source})}>Open series page</button>}
      {selected.type==='tv'&&<button aria-expanded={seasonsOpen} aria-controls="catalog-seasons" onClick={()=>setSeasonsOpen(open=>!open)}>Seasons</button>}
     </div>
     <div className="center-tabs catalog-title-actions">
      <button aria-pressed={isSaved} onClick={async()=>{
       try{await native().entertainment('save-for-later',{id:saved?.id??selected.id,saved:!isSaved});setSavedItems(await native().entertainment('watch-later'));}
       catch(error){setStatus((error as Error).message);}
      }}><Bookmark aria-hidden size={17} fill={isSaved?'currentColor':'none'}/> Watch Later</button>
      {continueEntry&&<button onClick={()=>{const key=mediaIdentity(continueEntry);const value=continueEntry.progress?.updated??Date.now();const next={...dismissed,[key]:value};try{localStorage.setItem('orbit-continue-dismissed',JSON.stringify(next));setDismissed(next);setContinueEntry(null);setStatus('Removed from Continue Watching.');}catch{setStatus('Could not save this change.');}}}>Remove from Continue Watching</button>}
      {!selected.external&&<button aria-pressed={selected.favorite} onClick={async()=>{try{await native().library('favorite',{id:selected.id,value:!selected.favorite});setSelected({...selected,favorite:!selected.favorite});await refresh();}catch(error){setStatus((error as Error).message);}}}><Heart aria-hidden size={17}/> Favorite</button>}
     </div>
    </div>
    <div className="catalog-detail-copy" inert={seasonsOpen}>
     <h1>{selected.series??selected.title}</h1>
     <p>{[selected.year,selected.runtime&&selected.runtime+' min',...(selected.genres??[])].filter(Boolean).join(' · ')}</p>
     {selected.usRank&&<p>Netflix U.S. Top 10 · #{selected.usRank} · Week of {selected.chartWeek}</p>}
     {(selected.titleSource||selected.posterSource)&&<small>{[selected.titleSource&&'Title: '+selected.titleSource,selected.posterSource&&'Poster: '+selected.posterSource].filter(Boolean).join(' · ')}</small>}
     {selected.rating&&<p>IMDb {selected.rating.toFixed(1)} · {(selected.votes??0).toLocaleString()} votes</p>}
     {(selected.description||seriesDetails?.description)&&<p>{selected.description??seriesDetails?.description}</p>}
     {selected.cast?.length&&<p>Cast · {selected.cast.join(', ')}</p>}
     {selected.director&&<p>Director · {selected.director}</p>}
     {!toPlay&&selected.type==='tv'&&!episodeChoices.size&&<div className="center-tabs catalog-site-search">
      <label>Season <input type="number" min="0" max="500" value={detailSeason} onChange={event=>setDetailSeason(event.target.value)}/></label>
      <label>Episode <input type="number" min="1" max="5000" value={detailEpisode} onChange={event=>setDetailEpisode(event.target.value)}/></label>
     </div>}
     {!selected.external&&<form onSubmit={event=>{event.preventDefault();void saveImdbReference(selected);}}>
      <label>Private IMDb title ID <input value={imdbReference} onChange={event=>setImdbReference(event.target.value)} placeholder="tt1234567" pattern="tt[0-9]{7,12}"/></label>
      <button>Save IMDb reference</button>
     </form>}
    </div>
    <div className="center-detail-poster" inert={seasonsOpen}><Poster item={{...selected,poster}} onArtwork={image=>{
     const color=artworkColor(image);
     if(color)setArtAccent(previous=>previous?.id===selected.id&&previous.color===color?previous:{id:selected.id,color});
    }}/></div>
   {seasonsOpen&&<SeasonsMenu entries={[...episodeChoices.values()]} active={activeEpisode} picked={pickedSeason} onPick={setPickedSeason} next={queuedEpisode?seasonEpisode(queuedEpisode.season,queuedEpisode.episode):activeEpisode} progress={Object.fromEntries(Object.values(automaticProgress()).filter(entry=>entry.id===(selected.imdbId??selected.id)&&entry.episode>0).map(entry=>[seasonEpisode(entry.season,entry.episode),entry]))} onClose={()=>setSeasonsOpen(false)} onSelect={entry=>{
    setDetailSeason(String(entry.season));setDetailEpisode(String(entry.episode));setSeasonsOpen(false);playSelected(entry);
   }}/>}
   </div><p role="status">{status}</p>
   {torboxDownloads.filter(task=>task.id===selected.id&&task.season===lookupSeason&&task.episode===lookupEpisode).map(task=><div key={task.id+':'+task.season+':'+task.episode} role="status" className="catalog-torbox-progress">{task.stage==='searching'?'Finding a release for TorBox…':task.stage==='queued'?'Queued on TorBox…':task.stage==='downloading'?`Downloading on TorBox · ${task.percent??0}%`:task.stage==='complete'?'Download ready in your TorBox account. You can try Play again.':task.message||'TorBox download unavailable.'}{task.stage==='downloading'&&<progress aria-label="TorBox server download progress" value={task.percent??0} max={100}/>}</div>)}
   {!seasonsOpen&&row('Similar titles',recommend(items.filter(item=>item.genres?.some(genre=>selected.genres?.includes(genre))),false,selected))}
  </section>;
 }
 const queryText=normalizedTitle(query);
 const matching=queryText?tvSeries(items.filter(item=>
  [item.title,item.originalTitle,item.series,item.director,item.imdbId,...(item.cast??[]),...(item.genres??[])].some(value=>value&&normalizedTitle(value).includes(queryText))
 ).sort((left,right)=>{
  const score=(item:CatalogItem)=>{const name=normalizedTitle(item.series??item.title);return name===queryText?2:name.startsWith(queryText)?1:0;};
  return score(right)-score(left);
 })):[];

 const genres=[...new Set(titles.flatMap(item=>item.genres??[]))].sort();
 return <section className="center-content center-catalog">
  <header className={'catalog-header'+(railCollapsed?' rail-collapsed':'')} onMouseLeave={()=>setRailCollapsed(false)} onFocus={event=>{if(!event.currentTarget.contains(event.relatedTarget as Node|null))setRailCollapsed(false);}}>
   <div className="catalog-search-control">
    <button ref={searchButton} className="catalog-search-button" aria-label={searchOpen?'Close catalog search':'Open catalog search'} aria-expanded={searchOpen} aria-controls="catalog-search-panel" onClick={()=>{if(searchOpen)closeSearch();else {setSearchOpen(true);setRailCollapsed(true);}}}>
     {searchOpen?<X aria-hidden size={20}/>:<Search aria-hidden size={20}/>}
     <span>Search</span>
    </button>

   </div>
   <nav className="center-tabs" aria-label="Browse by content type">
    {catalogTabs.map(value=>{const Icon=tabIcons[value];return <button data-center-section key={value} aria-label={value==='TV Shows'?'Series':value} aria-current={tab===value?'page':undefined} onClick={()=>{if(searchOpen)closeSearch();setCategory(null);setTab(value);setRailCollapsed(true);(document.activeElement as HTMLElement)?.blur();}}><Icon aria-hidden/><span>{value==='TV Shows'?'Series':value}</span></button>;})}
   </nav>
  </header>
  {!!status&&<p role="status">{status}</p>}
  {searchOpen?<section id="catalog-search-panel" className="catalog-search-screen" role="search" aria-label="Search movies and series">
   <div className="catalog-search-entry"><button className="catalog-search-back" onClick={closeSearch}><ArrowLeft aria-hidden/> Back</button><h1>Search</h1>
    <input type="search" aria-label="Search movies and TV shows" value={query} onChange={event=>setQuery(event.target.value)} placeholder="Titles, people, genres" onKeyDown={event=>{if(event.key==='Escape'){event.stopPropagation();closeSearch();}}}/>
    <div className="catalog-search-keyboard" aria-label="On-screen keyboard">{[...'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'].map(key=><button type="button" key={key} onClick={()=>setQuery(value=>value+key)}>{key}</button>)}
     <button type="button" className="catalog-key-space" onClick={()=>setQuery(value=>value+' ')}>Space</button><button type="button" onClick={()=>setQuery(value=>value.slice(0,-1))}>⌫</button><button type="button" onClick={()=>setQuery('')}>Clear</button>
    </div>
   </div>
   <section aria-label="Search results" className="catalog-search-results"><h2>{queryText?'Results':'Movies and series'}</h2>
   {queryText?(matching.length?<div className="catalog-search-grid">{matching.slice(0,100).map(item=><button key={item.id} data-media-id={item.id} className="center-poster" onClick={event=>openDetails(item,event.currentTarget)}><span className="catalog-poster-image"><Poster item={item}/></span><PosterInfo item={item}/></button>)}</div>:<p role="status">No matching titles.</p>):<p>Enter a title, person or genre to search.</p>}
   </section>
  </section>:tab==='Categories'?<section className="catalog-categories" aria-label="Categories">
   {category?<><button className="catalog-categories-back" onClick={()=>setCategory(null)}><ArrowLeft aria-hidden/> All categories</button><h1>{category}</h1><div className="catalog-search-grid">{tvSeries(items.filter(item=>item.genres?.includes(category))).map(item=><button key={item.id} data-media-id={item.id} className="center-poster" onClick={event=>openDetails(item,event.currentTarget)}><span className="catalog-poster-image"><Poster item={item}/></span><PosterInfo item={item}/></button>)}</div></>:<><h1>Categories</h1><div className="catalog-categories-grid">{genres.map(genre=>{const item=items.find(entry=>entry.genres?.includes(genre)&&entry.poster)??items.find(entry=>entry.genres?.includes(genre));return <button key={genre} onClick={()=>setCategory(genre)}>{item&&<span className="category-art"><Poster item={item}/></span>}<strong>{genre}</strong></button>;})}</div></>}
  </section>:<>
   {!titles.length&&<p role="status">No {tab==='Home'?'titles':tab==='Movies'?'movies':'series'} in the catalog yet.</p>}
   {row('Continue Watching',continuing,true)}
   {row('What’s New',fresh)}
   {row('Watch Later',group(titles.filter(item=>savedEntry(item))))}
   {row(personal?'Recommended for You':'Recommended',group(titleRecommendations(titles)))}
   {row('Netflix U.S. Top 10',chart(titles))}
   {genres.map(genre=>row(genre,group(titles.filter(item=>item.genres?.includes(genre)))))}
   {!!discovery.length&&<small>Ratings: IMDb Non-Commercial Datasets. U.S. chart: Netflix Top 10. Metadata credits are in Settings → Providers.</small>}
  </>}
 </section>;
}
