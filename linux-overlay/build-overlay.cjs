const fs=require('node:fs');
const path=require('node:path');
const {execFileSync}=require('node:child_process');
const sourceLookup=require('./renderer/source-lookup.cjs');
const {patchCatalogueSearch}=require('./renderer/catalogue-search-patch.cjs');

const [base,output,typescriptModule,asarModule]=process.argv.slice(2).map(value=>path.resolve(value));
const source=__dirname;
const read=(...segments)=>fs.readFileSync(path.join(...segments),'utf8');
const overlay=path.join(path.dirname(output),'overlay');
const asset='desktop-ui/assets/index-BGeYcVL2.js';
const stylesheet='desktop-ui/assets/index-BnJBFex7.css';
const xboxAsset='desktop-ui/visuals/xbox-scene.js';
const orbWorkerAsset='desktop-ui/visuals/orbit-orb-worker.js';
const topologyAsset='desktop-ui/visuals/orbit-channel-topology.js';
const baseline=path.join(base,'checkpoint','app.asar');
const ts=require(typescriptModule);
const hosted=path.resolve(typescriptModule,'../..');
const visualizerWebsite=path.resolve(source,'../../orbit-about-website/.sites-checkout');
const esbuild=require(path.join(hosted,'node_modules','esbuild'));
let bundle=read(base,'baseline',asset);

function replace(needle,replacement) {
 const first=bundle.indexOf(needle);
 if(first<0||bundle.indexOf(needle,first+needle.length)>=0)throw Error('Missing unique desktop release anchor: '+needle.slice(0,110));
 bundle=bundle.slice(0,first)+replacement+bundle.slice(first+needle.length);
}
function section(from,to,replacement) {
 const start=bundle.indexOf(from);
 const end=bundle.indexOf(to,start+from.length);
 if(start<0||end<0)throw Error('Desktop release section has changed: '+from);
 replace(bundle.slice(start,end),replacement);
}
const sharedFiles=esbuild.buildSync({
 stdin:{
  contents:`
   export {default as Visualizer} from './app/visualizer';
   export {default as VisualizerSettings} from './app/visualizer-settings';
   export {readVisualMode,writeVisualMode,visualModeLabels} from './app/visualizer-preferences';
   export {default as GlobalRGBSettings} from './app/glass/rgb-settings';
   export {default as BackgroundAnimationSettings} from './app/background-settings';
   export {mountOrbitRGB,liveOrbitAccent,accentChangeEvent} from './app/glass/live-accent';
   export {mountGlassOptics} from './app/glass/optics';
   export {readAppearance,readDisplayedAppearance} from './app/appearance';
   export {mountOrbitMotion,orbitMotionTime} from './app/orbit-motion';
   export {musicAnalysis,observeMusicLight,registerPlaybackAnalysis} from './app/music-analysis';
   import './app/glass/live-accent.css';
  `,
  sourcefile:'orbit-visuals.ts',resolveDir:hosted,
 },
 bundle:true,write:false,format:'iife',globalName:'OrbitVisual',jsx:'automatic',target:'es2022',loader:{'.glsl':'text'},
 outdir:overlay,entryNames:'shared-visuals',charset:'utf8',
 alias:{react:path.join(source,'renderer','react-shared.mjs'),'react/jsx-runtime':path.join(source,'renderer','jsx-shared.mjs')},
});
const sharedScript=sharedFiles.outputFiles.find(file=>file.path.endsWith('.js')).text;
const sharedStyles=sharedFiles.outputFiles.find(file=>file.path.endsWith('.css')).text;
const input=read(hosted,'app','orbit-orb-scene.ts').replace('export function renderOrbitOrb','function renderOrbitOrb');
const orb=ts.transpileModule(input,{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText;
const declarations='\n'+sharedScript+'\nconst renderDesktopOrbitOrb=(()=>{\n'+orb+'\nreturn renderOrbitOrb;})();\n'+read(source,'renderer','desktop-home.js')+'\n';
section('function EmbeddedMpvPlayer(){','function Wn(){let[e,t]',declarations+read(source,'renderer','embedded-video.js')+'\n');
section('function Wn(){let[e,t]','var Gn=e=>',
 read(source,'renderer','desktop-startup.js')+'\n\n'+read(source,'renderer','desktop-setup.js')+'\n'+
 read(source,'renderer','desktop-shell.js')+'\n'+read(source,'renderer','opensubtitles-settings.js')+'\n'+read(source,'renderer','music-sync-settings.js')+'\n'+
 read(source,'renderer','watching-progress.js')+'\n'+
 read(source,'renderer','watching-settings.js')+'\n'+
 read(source,'renderer','desktop-plugins.js')+'\n'+read(source,'renderer','desktop-visualizer.js')+'\n');
replace("if(e.external&&e.imdbId){let t=e.type===`tv`?a?.season??e.season??1:0,n=e.type===`tv`?a?.episode??e.episode??1:0;B().entertainment(`torrent-warm`,{id:e.id,season:t,episode:n}).catch(()=>{})}",'');
replace('search:e.source===`TorBox`?', 'search:e.source===`TorBox library`?`Checking your TorBox library…`:e.source===`TorBox`?');
replace('function Wn() {\n','function Wn() {\n v.useEffect(()=>{const backdrop=document.querySelector(".orbit-shell-backdrop");const stopRGB=OrbitVisual.mountOrbitRGB({backdrop,backdropInterval:180}),stopMotion=OrbitVisual.mountOrbitMotion(),stopOptics=OrbitVisual.mountGlassOptics();return()=>{stopOptics();stopMotion();stopRGB()}},[]);\n');
replace('h(DesktopShellBackdrop,{motion:','h(Re,{}),\n   h(DesktopShellBackdrop,{motion:');
section('function Dn({go:e,color:t,motion:n})','function ', '');
section('function gt({color:e=','function _t({appearance:e})','function gt(props){return F.jsx(DesktopBlueprintOrb,props)}');
section('function _t({appearance:e})','function B(){if(!window.orbitDesktop','');
replace('(0,F.jsx)(_t,{appearance:i}),','');
replace('function Ut({tracks:e,canUpload:t,nativeSettings:n,onOrbitHome:r})',
 'function Ut({tracks:e,canUpload:t,nativeSettings:n,onOrbitHome:r,onNativeSettings,musicStartup,onMusicLocationChange,musicActive=true,musicVisible=true})');
replace('onSettings:()=>d(!0),onOrbitHome:r','onSettings:onNativeSettings??(()=>d(!0)),onOrbitHome:r,musicStartup,onMusicLocationChange,musicActive,musicVisible');
replace('function zt({tracks:e,canUpload:t=!1,onSettings:n,onOrbitHome:r,appearance:i=Ge})',
 'function zt({tracks:e,canUpload:t=!1,onSettings:n,onOrbitHome:r,appearance:i=Ge,musicStartup,onMusicLocationChange,musicActive=true,musicVisible=true})');
const audioNode = bundle.match(/\(0,F\.jsx\)\(`audio`,\{ref:N,.*?\}\}\),/s)?.[0];
if(!audioNode||audioNode.length>1200)throw Error('Desktop music audio entry point has changed');
replace(audioNode,'');
replace('return(0,F.jsxs)(`div`,{className:`app-shell`,children:[',
 'const sharedAudio='+audioNode.slice(0,-1)+';'+
 'if(!musicVisible&&!(Yt&&Re))return F.jsxs("div",{className:"app-shell",children:[sharedAudio]});'+
 'return(0,F.jsxs)(`div`,{className:`app-shell`,children:[sharedAudio,'+
 'o&&musicVisible&&!Yt&&F.jsx(DesktopMusicVisualizeButton,{onClick:openMusicVisualization}),');
replace('[Nt,Pt]=(0,v.useState)(0),','');
replace('function Rn(){let e=N.current;if(!e)return;Pt(e.currentTime);',
 'function Rn(){let e=N.current;if(!e)return;');
replace('wn(e),Pt(0),Bt(e.duration)','wn(e),Bt(e.duration)');
replace('function Kn(e){N.current&&(N.current.currentTime=e,Pt(e))}',
 'function Kn(e){if(N.current)N.current.currentTime=e}');
replace('(0,F.jsx)(`div`,{className:`mobile-progress`,style:{width:`${zt?Nt/zt*100:0}%`}})',
 'F.jsx(DesktopMobileMusicProgress,{element:N,duration:zt})');
section('function publish(){\n  const player=miniPlaybackRef.current,track=player.track;',
 ' publish();\n const timer=setInterval(publish,250);',
 `let queueSource,queueTrack,queueIndex,queue=[],lastState;
 function publish(){
  const player=miniPlaybackRef.current,track=player.track;
  const source=player.shuffle?tn.current.order:player.selected.length?player.selected:player.tracks;
  if(source!==queueSource||track?.id!==queueTrack||player.lookup!==queueIndex){
   queueSource=source;queueTrack=track?.id;queueIndex=player.lookup;
   const order=source===player.tracks?source.map(item=>item.id):source;
   const index=order.indexOf(track?.id);
   queue=track?[track]:[];
   for(let offset=index+1;offset<order.length&&queue.length<100;offset++){
    const item=player.lookup.get(order[offset]);
    if(item&&item.id!==track?.id)queue.push(item);
   }
   queue=queue.map(({id,title,artist,duration})=>({id,title,artist,duration}));
  }
  const position=N.current?.currentTime||0;
  const duration=N.current?.duration||track?.duration||0;
  const favorite=!!track&&player.favorites.includes(track.id);
  if(lastState?.track===track&&lastState?.queue===queue&&lastState.position===position&&lastState.duration===duration&&
     lastState.playing===player.playing&&lastState.volume===player.volume&&lastState.shuffle===player.shuffle&&
     lastState.repeat===player.repeat&&lastState.favorite===favorite)return;
  lastState={track,queue,position,duration,playing:player.playing,volume:player.volume,shuffle:player.shuffle,repeat:player.repeat,favorite};
  window.orbitDesktop.miniState({id:track?.id,title:track?.title||'Nothing playing',artist:track?.artist||'',
   album:track?.album||'',year:track?.year||'',position,duration,paused:!player.playing,
   volume:player.volume,shuffle:player.shuffle,repeat:player.repeat,favorite,queue});
 }
`);
section('(0,v.useEffect)(()=>{if(o)try{localStorage.setItem(We,JSON.stringify(i))',
 '(0,v.useEffect)(()=>{let e=()=>d(!1);return window.addEventListener(`orbit-back`,e)',
 '');
replace('function dn({page:e=`settings`,initialTab:t=`appearance`,startupControl})',
 'function dn({page:e=`settings`,initialTab:t=`appearance`,startupControl,hideNavigation=false})');
replace('(0,F.jsxs)(`section`,{hidden:e!==`sources`&&!(e===`settings`&&n===`library`)',
 'e===`settings`&&n===`library`&&(0,F.jsx)(DesktopMusicSync,{}),(0,F.jsxs)(`section`,{hidden:e!==`sources`&&!(e===`settings`&&n===`library`)');
replace('e===`settings`&&(0,F.jsx)(`nav`,{className:`settings-tabs`',
 'e===`settings`&&!hideNavigation&&(0,F.jsx)(`nav`,{className:`settings-tabs`');
replace('e===`settings`&&n===`connections`&&navigator.platform.startsWith(`Linux`)&&(0,F.jsxs)(F.Fragment,{children:[(0,F.jsx)(Jt,{}),(0,F.jsx)(Kt,{})]})',
 'e===`settings`&&n===`providers`&&navigator.platform.startsWith(`Linux`)&&(0,F.jsxs)(F.Fragment,{children:[(0,F.jsx)(Jt,{}),(0,F.jsx)(Kt,{})]})');
replace('children:`Orbit Remote hosting`','children:`Remote hosting`');
replace('children:`General`}),startupControl','children:`Startup and behavior`}),startupControl');
replace('children:`Storage & backups`','children:`Library storage`');
replace('children:`Library storage`}),(0,F.jsx)(`button`',
 'children:`Library storage`}),F.jsxs("div",{className:"orbit-settings-actions",children:[(0,F.jsx)(`button`');
replace('children:`Clear generated cache`}),(0,F.jsx)(`p`',
 'children:`Clear generated cache`})]}),(0,F.jsx)(`p`');
replace('(0,F.jsx)(`button`,{className:`button secondary`,onClick:()=>h(()=>B().library(`add-files`)),children:`Add Music`})',
 'F.jsxs("div",{className:"orbit-settings-actions",children:[(0,F.jsx)(`button`,{className:`button secondary`,onClick:()=>h(()=>B().library(`add-files`)),children:`Add Music`})');
replace('children:`Refresh library`}),i.map','children:`Refresh library`})]}),i.map');
replace('children:`Controller`}),(0,F.jsx)(`p`','children:`Button mapping`}),(0,F.jsx)(`p`');
replace('(0,F.jsx)(`h2`,{children:`Connections`}),(0,F.jsx)(`h3`,{children:`Remote hosting`})',
 '(0,F.jsx)(`h2`,{children:`Remote hosting`})');
replace('Search order: TorBox → Orion → Torznab. Each source is checked for cached playback before trying the next. If nothing is cached, Orbit offers Download to TorBox with progress.',
 'Add a Torznab indexer to search for additional sources.');
replace('Choose Orion as the primary search provider in Settings → Providers. Orion searches use your account’s daily link allowance.',
 'Orion searches use your account’s daily link allowance.');
replace('[tt,nt]=(0,v.useState)(!1),[at,R]',
 '[tt,nt]=(0,v.useState)(true),[at,R]');
replace('function Un(e,t,n){if(N.current){if(Fe.current?.resume().catch(()=>{}),t&&',
 'function Un(e,t,n,autoplay=true){if(N.current){if(autoplay&&Fe.current?.resume().catch(()=>{}),t&&');
replace('seconds:0,sent:!1},Ke(t=>{let n=[e.id',
 'seconds:0,sent:!1},autoplay&&Ke(t=>{let n=[e.id');
replace('Bt(e.duration),_n(``),Mt(!0),localStorage.setItem(`pocket-last`',
 'Bt(e.duration),_n(``),Mt(autoplay),autoplay&&localStorage.setItem(`pocket-last`');
replace('N.current.src=e.localUrl||`/api/audio/\${e.id}`,Vn()',
 'N.current.src=e.localUrl||`/api/audio/\${e.id}`,autoplay&&Vn()');
replace('function Wn(){let e=N.current;if(e){if(!V)',
 `const startupRequested=v.useRef(false);
 v.useEffect(()=>{
  startupRequested.current=false;
  if(musicStartup==="Library") Bn("all");
 },[musicStartup]);
 v.useEffect(()=>{
  if(musicStartup!=="Now Playing"||startupRequested.current||V||!N.current)return;
  let saved;
  try {saved=JSON.parse(localStorage.getItem("pocket-last")||"null")} catch {}
  const track=En.get(saved?.id);
  if(!track||track.missing||track.id.startsWith("local-")&&!track.localUrl)return;
  startupRequested.current=true;
  Un(track,Tn.map(item=>item.id),undefined,false);
  Xt(true);
 },[musicStartup,En]);
 v.useEffect(()=>{
  if(Yt)onMusicLocationChange?.("Now Playing");
  else onMusicLocationChange?.(tt?"Library":"Music");
 },[tt,Yt,Boolean(onMusicLocationChange)]);
 function Wn(){let e=N.current;if(e){if(!V)`);
replace('function Bn({initialTab:e=`Home`,onHome:t,setPlaying:n,onLibrary})',
 'function Bn({initialTab:e=`Home`,onHome:t,setPlaying:n,onLibrary,active=true,visible=active,onModeNavigate,onStreamLocationChange,tabRequest,railOffsets})');
section('async function We(){try{let[e,t,n,r]=await Promise.all([B().entertainment(`catalog`)',
 '(0,v.useEffect)(()=>{if(Oe)return()=>URL.revokeObjectURL(Oe)},[Oe])',
 `const browseState=v.useRef({active,dirty:true,pending:null});
 const [watchingRows,setWatchingRows]=v.useState([]);
 browseState.current.active=active;
 function We(){
  const state=browseState.current;
  state.dirty=true;
  if(!state.active||state.pending)return state.pending;
  state.dirty=false;
  state.pending=B().entertainment("catalogue-snapshot").then(({local,titles,watchlist,sources,watching})=>{
   i(local);o(titles);c(watchlist);u(sources);
   setWatchingRows(watching??[]);
   ve(item=>item?.external?titles.find(candidate=>candidate.id===item.id)??item:item);
  }).catch(error=>A(error.message)).finally(()=>{
   state.pending=null;
   if(state.active&&state.dirty)void We();
  });
  return state.pending;
 }
 v.useEffect(()=>{
  const changed=()=>void We();
  window.addEventListener("orbit-library-change",changed);
  return()=>{browseState.current.active=false;window.removeEventListener("orbit-library-change",changed)};
 },[]);
 v.useEffect(()=>{if(active&&browseState.current.dirty)void We()},[active]);
 v.useEffect(()=>{
  if(!active)return;
  let mounted=true;
  const refresh=()=>B().entertainment("watching-library").then(({records,watchlist})=>{if(mounted){setWatchingRows(records);c(watchlist)}}).catch(()=>{});
  void B().entertainment("watching-device",{action:"active",value:true});
  const unsubscribe=B().onWatchingChange?.(changes=>{if(changes)setWatchingRows(rows=>mergeWatchingChanges(rows,changes));else void refresh()});
  void refresh();
  return()=>{mounted=false;unsubscribe?.();void B().entertainment("watching-device",{action:"active",value:false})};
 },[active]);
 const Ge=v.useMemo(()=>new Map(r.filter(item=>item.imdbId).map(item=>[item.imdbId,item])),[r]);
 const Ke=v.useMemo(()=>new Map(a.map(item=>[item.id,item])),[a]);
 const I=v.useMemo(()=>{
  const sources=new Map();
  for(const source of l){
   const matches=sources.get(source.titleId);
   if(matches)matches.push(source);
   else sources.set(source.titleId,[source]);
  }
  return sources;
 },[l]);
 const qe=item=>I.get(item.imdbId??item.id)??[];
 const L=v.useMemo(()=>{
  const merged=a.map(item=>{
   const local=Ge.get(item.imdbId);
   return local?{...item,...local,poster:local.poster??item.poster,external:false}:item;
  });
  const ids=new Set(merged.map(item=>item.id));
  return [...r.filter(item=>!ids.has(item.id)),...merged];
 },[a,Ge,r]);
 const Xe=item=>s.find(saved=>saved.id===item.id||item.imdbId&&saved.imdbId===item.imdbId);
 `);
replace('let Kt=vn(Gt,b,S).filter(',
 'const syncedCandidates=watchingRows.length?withSyncedWatching(Gt,watchingRows,Ke):Gt;let Kt=vn(syncedCandidates,b,S).filter(');
replace('qt=Gt.filter(e=>e.type===`tv`', 'qt=syncedCandidates.filter(e=>e.type===`tv`');
replace('Et(`Watch Later`,Wt(Ut.filter(e=>Xe(e))))',
 'Et(`Watch Later`,Wt(withSyncedWatchlist(Ut,s,Xe,D)))');
replace('ge&&(0,F.jsx)(`button`,{onClick:()=>{let e=_n(ge),',
 'ge&&(0,F.jsx)(`button`,{onClick:()=>{if(ge.watching)void B().entertainment("clear-continue-progress",{id:ge.imdbId??j.id,localId:!ge.external?ge.id:undefined,sourceId:ge.source?.id,season:ge.season,episode:ge.episode}).catch(error=>A(error.message));let e=_n(ge),');
replace('(0,v.useEffect)(()=>{if(Oe)return()=>URL.revokeObjectURL(Oe)},[Oe]),',
 '(0,v.useEffect)(()=>{if(Oe)return()=>URL.revokeObjectURL(Oe)},[Oe]);');
replace('let V=L.filter(e=>e.type===`movie`),yt=L.filter(e=>e.type===`tv`)',
 'let V=v.useMemo(()=>L.filter(e=>e.type===`movie`),[L]),yt=v.useMemo(()=>L.filter(e=>e.type===`tv`),[L])');
replace('(0,v.useEffect)(()=>{if(f(null),!j||j.type!==`tv`)return;let e=j.imdbId??j.id;if(!Ke.has(e))return;let t=!0;return B().entertainment(`tv-details`,{id:e}).then(n=>{!t||!n||(f(n),n.poster&&o(t=>t.map(t=>t.id===e?{...t,poster:n.poster}:t)))}).catch(()=>{}),()=>{t=!1}},[j?.id,j?.imdbId]),',
 `const tvDetails=v.useRef(new Map());
 const [seriesGuide,setSeriesGuide]=v.useState(null),[guideRetry,retryGuide]=v.useState(0);
 const seriesId=j?.imdbId??j?.id;
 const verifiedGuide=seriesGuide?.id===seriesId&&seriesGuide?.status==="ready"?d:null;
 v.useEffect(()=>{
  if(!active||j?.type!=="tv")return;
  const id=seriesId;
  f(null);
  if(!/^tt[0-9]{7,12}$/.test(id??"")){
   setSeriesGuide({id,status:"unidentified"});
   return;
  }
  setSeriesGuide({id,status:"loading"});
  let loaded=tvDetails.current.get(id);
  if(!loaded){
   loaded=B().entertainment("tv-details",{id});
   tvDetails.current.set(id,loaded);
   loaded.then(details=>{if(!details)tvDetails.current.delete(id)},()=>tvDetails.current.delete(id));
   if(tvDetails.current.size>12)tvDetails.current.delete(tvDetails.current.keys().next().value);
  }
  let current=true;
  loaded.then(details=>{
   if(!current)return;
   setSeriesGuide({id,status:details?"ready":"empty",seasons:details?.seasons});
   if(!details)return;
   f(details);
   if(details.poster)o(titles=>titles.some(title=>title.id===id&&title.poster!==details.poster)
    ?titles.map(title=>title.id===id?{...title,poster:details.poster}:title):titles);
  }).catch(()=>{if(current)setSeriesGuide({id,status:"error"});});
  return()=>{current=false};
 },[active,j?.type,seriesId,guideRetry]);
 `);
replace('H(d?.episodes??[],{season:i,episode:a})','H(verifiedGuide?.episodes??[],{season:i,episode:a})');
replace('new Map(d?.episodes.map(e=>[U(e.season,e.episode),e])??[])',
 'new Map(verifiedGuide?.episodes.map(e=>[U(e.season,e.episode),e])??[])');
replace('for(let e of d?.episodes??[])kt.set','for(let e of verifiedGuide?.episodes??[])kt.set');
replace('n=j.poster??d?.poster','n=j.poster??verifiedGuide?.poster');
replace('(j.description||d?.description)&&(0,F.jsx)(`p`,{children:j.description??d?.description})',
 '(j.description||verifiedGuide?.description)&&(0,F.jsx)(`p`,{children:j.description??verifiedGuide?.description})');
replace('m(!1),g(null);let i=e.imdbId??e.id,',
 'm(e.type===`tv`),g(null);let i=e.imdbId??e.id,');
replace('children:`Seasons`})]}),(0,F.jsxs)(`div`,{className:`center-tabs catalog-title-actions`',
 'children:p?`Hide episodes`:`Show episodes`})]}),(0,F.jsxs)(`div`,{className:`center-tabs catalog-title-actions`');
replace('className:`catalog-detail-copy`,inert:p,', 'className:`catalog-detail-copy`,');
replace('className:`center-detail-poster`,inert:p,', 'className:`center-detail-poster`,');
replace('}})}),p&&(0,F.jsx)(Mn,{entries:[...kt.values()],active:At,picked:h,onPick:g,',
 `}})})]}),p&&(0,F.jsx)(Mn,{entries:[...kt.values()],active:At,picked:h,onPick:g,
  seasons:seriesGuide?.id===seriesId?seriesGuide?.seasons:undefined,
  guideStatus:seriesGuide?.id===seriesId?seriesGuide?.status:"loading",
  onRetry:()=>{tvDetails.current.delete(seriesId);retryGuide(value=>value+1);},
 `);
replace('onSelect:e=>{Le(String(e.season)),ze(String(e.episode)),m(!1),Ht(e)}})]}),(0,F.jsx)(`p`,{role:`status`,children:k})',
 'onSelect:e=>{Le(String(e.season)),ze(String(e.episode)),Ht(e)}}),(0,F.jsx)(`p`,{role:`status`,children:k})');
replace('!p&&Et(`Similar titles`,', 'Et(`Similar titles`,');
replace('function Mn({entries:e,active:t,onSelect:n,onClose:r,picked:i,onPick:a,progress:o,next:s})',
 'function Mn({entries:e,active:t,onSelect:n,onClose:r,picked:i,onPick:a,progress:o,next:s,seasons,guideStatus,onRetry})');
replace('c.current?.querySelector(`select, button`)?.focus({preventScroll:true});',
 'if(document.body.dataset.controller)c.current?.querySelector(`select, button`)?.focus({preventScroll:true});');
replace('let u=[...new Set(e.map(e=>e.season))].sort((e,t)=>e-t),d=',
 'const names=new Map((seasons??[]).map(row=>[row.number,row.name]));let u=[...(seasons?names.keys():new Set(e.map(e=>e.season)))].sort((e,t)=>e-t),d=');
replace('value:e,children:e===0?`Specials`:`Season `+e},e)',
 'value:e,children:names.get(e)||(e===0?`Specials`:`Season `+e)},e)');
replace('className:`episode-copy`,children:[(0,F.jsx)(`strong`,{children:e.title}),',
 'className:`episode-copy`,children:[(0,F.jsx)(`strong`,{children:e.title}),e.runtime&&(0,F.jsx)(`small`,{children:e.runtime+" min"}),');
replace('!u.length&&(0,F.jsx)(`p`,{children:`Episode information is unavailable.`})',
 `guideStatus==="loading"&&(0,F.jsx)("p",{role:"status",children:"Loading seasons…"}),
  guideStatus==="error"&&(0,F.jsxs)("div",{children:[
   (0,F.jsx)("p",{role:"status",children:"Couldn’t load the episode guide."}),
   (0,F.jsx)("button",{type:"button",onClick:onRetry,children:"Retry seasons"})
  ]}),
  guideStatus==="unidentified"&&(0,F.jsx)("p",{children:"A verified IMDb series ID is required for the episode guide."}),
  ["ready","empty"].includes(guideStatus)&&!u.length&&(0,F.jsx)("p",{children:"No seasons listed by the catalogue."}),
  guideStatus==="ready"&&u.length>0&&!f.length&&(0,F.jsx)("p",{children:"No episodes listed for this season."})`);
replace('if((0,v.useEffect)(()=>{Xt.length&&B().entertainment(`tmdb-titles`,{ids:Xt}).catch(()=>{})},[Xt.join(`|`)]),(0,v.useEffect)(()=>{j?.external&&j.imdbId&&B().entertainment(`tmdb-titles`,{ids:[j.imdbId]}).catch(()=>{})},[j?.imdbId,j?.external]),ye)return',
 `const decorated=v.useRef(new Map());
 v.useEffect(()=>{
  if(!active)return;
  const now=Date.now(),ids=(j?.external&&j.imdbId?[j.imdbId]:Xt).filter(id=>(decorated.current.get(id)??0)<=now);
  if(!ids.length)return;
  for(const id of ids)decorated.current.set(id,now+15*60*1000);
  while(decorated.current.size>128)decorated.current.delete(decorated.current.keys().next().value);
  B().entertainment("tmdb-titles",{ids}).catch(()=>{
   for(const id of ids) if(decorated.current.get(id)===now+15*60*1000)decorated.current.set(id,now+60*1000);
  });
 },[active,j?.imdbId,j?.external,Xt.join("|")]);
 const appliedTab=v.useRef(tabRequest);
 v.useLayoutEffect(()=>{
  if(!tabRequest||appliedTab.current===tabRequest)return;
  appliedTab.current=tabRequest;
  if(ce)_t();
  y(null);ve(null);f(null);m(false);O(tabRequest.tab);
 },[tabRequest]);
 v.useLayoutEffect(()=>{
  if(active)return;
  Ee.current=null;
  if(!$e.current){
   st.current++;P.current=null;lt(false);Fe(false);
  }
 },[active]);
 if(!visible&&!ye)return null;
 if(ye)return`);
replace('let Et=(e,t,n=!1)=>t.length>0&&(0,F.jsx)(pn,{title:e,children:yn(t).slice(0,ce?100:36).map',
 'let Et=(e,t,n=!1,immediate=false)=>t.length>0&&F.jsx(DesktopCatalogueRail,{title:e,immediate,savedOffset:railOffsets?.get(e),children:limit=>yn(t).slice(0,limit).map');
replace('Et(`Continue Watching`,Kt,!0),Et(`What’s New`,Yt)',
 'Et(`Continue Watching`,Kt,!0,true),Et(`What’s New`,Yt,false,true)');
replace('(0,v.useEffect)(()=>{let e=!0;for(let t of Jt.split(`|`).filter(Boolean).slice(0,30))B().entertainment(`tv-details`,{id:t}).then(n=>{e&&Array.isArray(n?.episodes)&&x(e=>({...e,[`tv:`+t.toLowerCase()]:n.episodes}))}).catch(()=>{});return()=>{e=!1}},[Jt]);',
 `v.useEffect(()=>{
  if(!active)return;
  let current=true;
  const ids=Jt.split("|").filter(Boolean).slice(0,30);
  async function next(){
   while(current&&ids.length){
    const id=ids.shift();
    let request=tvDetails.current.get(id);
    if(!request){
     request=B().entertainment("tv-details",{id});
     tvDetails.current.set(id,request);
     if(tvDetails.current.size>12)tvDetails.current.delete(tvDetails.current.keys().next().value);
    }
    const details=await request.catch(()=>null);
    if(!details)tvDetails.current.delete(id);
    else if(current&&Array.isArray(details.episodes))x(saved=>saved["tv:"+id.toLowerCase()]===details.episodes
     ?saved:{...saved,["tv:"+id.toLowerCase()]:details.episodes});
   }
  }
  const idle=setTimeout(()=>{void next();void next()},180);
  return()=>{current=false;clearTimeout(idle)};
 },[active,Jt]);`);
replace(':D===`Categories`?(0,F.jsx)(`section`,{className:`catalog-categories`',
 `:D==="Watchlist"?F.jsx(DesktopWatchlist,{titles:s.map(item=>L.find(candidate=>candidate.id===item.id)??item),onSelect:Tt,
   onBrowse:()=>O("Home"),normalizeTitle:jn,renderPoster:item=>F.jsx(On,{item}),renderInfo:item=>F.jsx(An,{item})})
  :D===\`Categories\`?(0,F.jsx)(\`section\`,{className:\`catalog-categories\``);
replace('(0,v.useEffect)(()=>{function e(){if(!document.querySelector(`dialog[open]`)){if(ye)',
 '(0,v.useEffect)(()=>{if(!active)return;function e(){if(!document.querySelector(`dialog[open]`)){if(ye)');
replace('},[ye,j,p,ce,T,t]);let V=v.useMemo','},[ye,j,p,ce,T,t,active]);let V=v.useMemo');
replace('let V=v.useMemo(()=>L.filter(e=>e.type===`movie`),[L])',
 'v.useEffect(()=>{onStreamLocationChange?.(D==="Home"?"Stream":D)},[D,Boolean(onStreamLocationChange)]);let V=v.useMemo(()=>L.filter(e=>e.type===`movie`),[L])');
section('className:`center-content center-catalog`,children:[','!!k&&(0,F.jsx)(`p`,{role:`status`,children:k})',
 `className:"center-content center-catalog",children:[
  F.jsxs("header",{className:"catalog-header",children:[
   onModeNavigate&&F.jsx(DesktopStreamModeSwitch,{onNavigate:onModeNavigate,onHome:()=>{if(ce)_t();y(null);O("Home");}}),
   F.jsx("nav",{className:"center-tabs","aria-label":"Browse by content type",children:desktopStreamTabs.map(label=>{
    const Icon=label==="Watchlist"?w:zn[label];
    const destination=label==="Home"?"Catalogue":label;
    return F.jsxs("button",{type:"button","data-center-section":true,"aria-label":destination,"aria-current":D===label?"page":undefined,
     onClick:()=>{if(ce)_t();y(null);O(label);},children:[F.jsx(Icon,{"aria-hidden":true,size:20}),F.jsx("span",{children:destination})]
    },label);
   })}),
   onModeNavigate&&F.jsx(DesktopStreamSettingsLink,{onNavigate:onModeNavigate}),
  ]}),
  F.jsx("div",{className:"catalog-search-control",children:F.jsxs("button",{
   ref:fe,type:"button",className:"catalog-search-button","aria-label":ce?"Close catalog search":"Open catalog search",
   "aria-expanded":ce,"aria-controls":"catalog-search-panel",onClick:()=>{
    if(ce)_t();else {setShowSearchKeyboard(Boolean(document.body.dataset.controller));le(true);}
   },children:[F.jsx(ce?Te:he,{"aria-hidden":true,size:20}),F.jsx("span",{children:ce?"Close search":"Search movies and shows"})]
  })}),
  F.jsx(DesktopPluginSourcesButton,{}),
 `);
replace('yn(t).slice(0,limit).map(e=>(0,F.jsxs)(`button`,{"data-media-id":e.id,className:`center-poster`',
 'yn(t).slice(0,limit).map(e=>(0,F.jsxs)(`button`,{"data-media-id":e.id,className:n?"center-poster orbit-stream-resume":"center-poster"');
replace('(0,F.jsx)(`h1`,{children:`Search`}),(0,F.jsx)(`input`,{type:`search`,"aria-label":`Search movies and TV shows`',
 '(0,F.jsx)(`h1`,{children:`Find something to watch`}),(0,F.jsx)(`input`,{type:`search`,"aria-label":`Search movies and TV shows`');
// Respect explicit EOF state for automatic progress. Only legacy rows lack a completion flag.
replace('return Boolean(progress&&(progress.completed===true||(\n    Number.isFinite(progress.position)',
 'return Boolean(progress&&(progress.completed===true||(progress.completed===undefined&&\n    Number.isFinite(progress.position)');
section('!tt&&(0,F.jsxs)(`section`,{className:`orbit-dashboard`','tt&&(0,F.jsxs)(`section`,{id:`music-library`','');
section('(0,F.jsxs)(`aside`,{className:`sidebar`','p&&(0,F.jsx)(Ot,',
 `F.jsx(DesktopMusicSidebar,{
  appearance:i,view:I,playlist:!!U||at,
  onBrowse:Bn,onPlaylists:()=>R(true),onSettings:n,
  onDownloads:!o&&oe.length&&s?()=>T(true):undefined,
 }),`);
replace('(0,F.jsxs)(`div`,{className:`topbar-right`,children:[!o&&oe.length',
 '!tt&&F.jsx(DesktopMusicSearch,{onClick:()=>S(true)}),(0,F.jsxs)(`div`,{className:`topbar-right`,children:[!o&&oe.length');
section('(0,F.jsx)(`div`,{className:`library-heading`','ce&&(0,F.jsxs)(`button`,{className:`filter-chip`',
 `F.jsx(DesktopLibraryHeading,{
  view:I,artist:L,album:On.find(album=>album.id===ce)?.album,playlist:U,query:Je,sort:vn,
  onSearch:Ye,onSort:yn,onBrowse:Bn,onPlaylists:()=>R(true),
 }),`);
section('!!Mn.length&&(0,F.jsxs)(`div`,{className:`table-header`','!Mn.length&&(0,F.jsxs)(`div`,{className:`empty-state`',
 `Mn.length>0&&F.jsx("div",{className:"orbit-library-table-head",children:
   ["#","Title","Artist","Album","Time",""].map((column,index)=>F.jsx("span",{children:column},index))
  }),
  Mn.length>0&&F.jsx(DesktopTrackWindow,{tracks:Mn,virtual:o,children:(track,index)=>F.jsxs("div",{
   "data-track-index":index,className:"track orbit-library-track"+(V?.id===track.id?" selected":""),children:[
    F.jsx("span",{className:"orbit-track-number",children:V?.id===track.id&&Dt?F.jsx(we,{"aria-label":"Playing",size:18}):index+1}),
    F.jsxs("button",{type:"button",className:"track-info",onClick:()=>V?.id===track.id?Wn():Un(track,Mn.map(item=>item.id)),
     children:[F.jsx(dt,{seed:track.artist+track.album,track}),F.jsxs("span",{children:[
      F.jsx("strong",{children:track.title}),F.jsx("small",{className:"orbit-track-narrow-meta",children:track.artist}),
     ]})],
    }),
    F.jsx("span",{className:"orbit-track-artist",children:track.artist}),
    F.jsx("span",{className:"orbit-track-album",children:track.album}),
    F.jsx("span",{className:"orbit-track-time",children:track.duration>0?Rt(track.duration):""}),
    F.jsxs("div",{className:"track-actions",children:[
     F.jsx("button",{type:"button",className:"icon-button","aria-label":"Favorite "+track.title,"aria-pressed":$e.includes(track.id),
      onClick:()=>zn(track.id),children:F.jsx(se,{size:18,fill:$e.includes(track.id)?"currentColor":"none"}),
     }),
     F.jsx("button",{type:"button",className:"icon-button","aria-label":"More options for "+track.title,"aria-expanded":ln?.id===track.id,
      onClick:event=>{cn.current=event.currentTarget;ct(null);un(ln?.id===track.id?null:track)},children:F.jsx(ae,{size:20}),
     }),
     ln?.id===track.id&&ar(track),
    ]}),
   ],
  },track.id)}),`);
const trackFilter='Mn=(0,v.useMemo)(()=>Tn.filter(e=>I===`favorites`&&!$e.includes(e.id)||I===`recent`&&!We.includes(e.id)||U&&!U.tracks.includes(e.id)||L&&e.artist!==L||ce&&!An.has(e.id)?!1:`${e.title} ${e.artist} ${e.album}`.toLowerCase().includes(Je.toLowerCase())).sort((e,t)=>I===`recent`?We.indexOf(e.id)-We.indexOf(t.id):';
replace(trackFilter,
 'Mn=(0,v.useMemo)(()=>{const query=Je.toLowerCase(),favorites=I==="favorites"?new Set($e):null,recent=I==="recent"?new Map():null;'+
 'if(recent&&Array.isArray(We))We.forEach((id,index)=>{if(!recent.has(id))recent.set(id,index)});'+
 'return Tn.filter(e=>!(favorites&&!favorites.has(e.id)||recent&&!recent.has(e.id)||U&&!jn.has(e.id)||L&&e.artist!==L||ce&&!An.has(e.id))&&'+
 '(!query||`${e.title} ${e.artist} ${e.album}`.toLowerCase().includes(query))).sort((e,t)=>recent?recent.get(e.id)-recent.get(t.id):');
replace('e.title.localeCompare(t.title)),[Tn,I,$e,We,U,L,ce,An,Je,vn,jn])','e.title.localeCompare(t.title))},[Tn,I,$e,We,U,L,ce,An,Je,vn,jn])');
const scrubber='(0,F.jsxs)(`div`,{className:`scrubber`,children:[(0,F.jsx)(`span`,{children:Rt(Nt)}),'+
 '(0,F.jsx)(`input`,{"aria-label":`Song position`,type:`range`,min:`0`,max:zt||1,step:`0.1`,'+
 'value:Math.min(Nt,zt||1),disabled:!tr,onChange:e=>Kn(Number(e.target.value))}),(0,F.jsx)(`span`,{children:Rt(zt)})]})';
replace(scrubber,'F.jsx(DesktopMusicScrubber,{element:N,duration:zt,disabled:!tr,onSeek:Kn,formatTime:Rt})');
const volumeAnchor='value:qt,onChange:e=>Jt(Number(e.target.value))';
if(bundle.split(volumeAnchor).length!==3)throw Error('Desktop volume controls have changed');
bundle=bundle.replaceAll(volumeAnchor,
 'value:qt,style:{"--orbit-music-fill":(qt*100)+"%"},onChange:e=>Jt(Number(e.target.value))');
replace('(0,F.jsx)(`div`,{className:`queue-toolbar`',
 '(0,F.jsxs)(`div`,{className:`queue-toolbar`');
replace('ke.current>100&&Qt(!1)},children:(0,F.jsx)(`button`',
 'ke.current>100&&Qt(!1)},children:[F.jsx("h2",{children:"Queue"}),(0,F.jsx)(`button`');
replace('children:(0,F.jsx)(Te,{})})}),(0,F.jsx)(`div`,{className:`queue-list`',
 'children:(0,F.jsx)(Te,{})})]}),F.jsx(DesktopQueueSummary,{track:V,playing:Dt,upcoming:er.length}),(0,F.jsx)(`div`,{className:`queue-list`');
replace('document.body.dataset.platform=`linux`,document.documentElement.dataset.orbitLinuxMotion=`full`',
 'document.body.dataset.platform=`linux`,B().entertainment("native-player-settings").then(value=>{document.body.dataset.orbitInterfaceMode=value.interfaceMode}).catch(()=>{})');
section('function nt(e,t){let n=[new Float32Array','function NowPlayingFullscreenButton',
 'function it(e){return OrbitVisual.readVisualMode()}\n');
section('function NowPlayingFullscreenButton','function showDesktopNowPlaying',
 `function NowPlayingFullscreenButton({onError}){
  const [active,setActive]=v.useState(false);
  v.useEffect(()=>{
   const bridge=window.orbitDesktop;
   let live=true;
   bridge.entertainment('fullscreen-state').then(value=>{if(live)setActive(value)}).catch(()=>{});
   const off=bridge.onWindowFullscreen(setActive);
   return()=>{live=false;off()};
  },[]);
  const label=active?'Exit fullscreen player':'Fullscreen player';
  return F.jsx('button',{type:'button',className:'icon-button','aria-label':label,title:label,onClick:()=>{
   window.orbitDesktop.entertainment('fullscreen',{toggle:true}).catch(()=>onError('Fullscreen is unavailable on this display.'));
  },children:F.jsx(DesktopVisualizerIcon,{name:active?'collapse':'expand'})});
 }\n`);
section('function ot(e){return(0,F.jsx)(st','var ct={},lt=',
 'function ot(props){return F.jsx(OrbitVisual.Visualizer,props)}\n');
section('var musicVisualizerLabels={xbox:','function cn(){let[e,t]=(0,v.useState)(Ye)',
 'function sn(){const [settings]=useDesktopVisualizerSettings();return F.jsxs(F.Fragment,{children:[F.jsx(OrbitVisual.VisualizerSettings,{reducedMotion:settings.reducedMotion}),F.jsx(DesktopVisualizerSettings,{})]})}\n');
replace('localStorage.setItem(`orbit-visualizer`,e)}catch{}window.dispatchEvent(new Event(`orbit-visualizer-change`))',
 'OrbitVisual.writeVisualMode(e);window.dispatchEvent(new Event("orbit-visualizer-change"))}catch{}');
replace('let[Re,ze]=(0,v.useState)(!0),[Be,Ve]','let[Re,ze]=(0,v.useState)(!1),[Be,Ve]');
// Retain the existing audible graph; attach time-domain meters to its existing source.
// Observe channel topology at the original media source before the existing compressor upmixes mono.
replace('o=t.createMediaElementSource(e);o.connect(r),o=r;',
 'o=t.createMediaElementSource(e),orbitTopologySource=o;o.connect(r),o=r;');
replace('i.connect(n),n.connect(t.destination);let s=()=>',
 'i.connect(n),n.connect(t.destination);OrbitVisual.registerPlaybackAnalysis(n,i,e,orbitTopologySource);let s=()=>');
replace('e.createMediaElementSource(N.current).connect(t),t.connect(e.destination),Fe.current=e,Ie.current=t',
 '(()=>{const source=e.createMediaElementSource(N.current);source.connect(t);t.connect(e.destination);OrbitVisual.registerPlaybackAnalysis(t,source,N.current)})(),Fe.current=e,Ie.current=t');
replace('Ut.current=Vt;function Wt()',
 'Ut.current=Vt;const visualPlaying=(0,v.useRef)(false);visualPlaying.current=Dt;'+
 '(0,v.useEffect)(()=>OrbitVisual.observeMusicLight(()=>Ie.current,()=>visualPlaying.current,()=>miniPlaybackRef.current?.track),[]);function Wt()');
replace('He(rt[(rt.indexOf(Be)+1)%rt.length]),ze(!0),Xt(!0)','ze(!0),Xt(!0)');
replace('(0,F.jsx)(`button`,{className:Re?`icon-button active`:`icon-button`,"aria-label":Re?`Visualizer: ${musicVisualizerLabels[Be]}. Change style`:`Visualizer off. Turn on`,onClick:Zn',
 'o?F.jsx(DesktopMusicVisualizeButton,{onClick:openMusicVisualization}):(0,F.jsx)(`button`,{className:Re?`icon-button active`:`icon-button`,"aria-label":Re?"Hide visualizer":"Show visualizer","aria-pressed":Re,onClick:()=>Re?ze(false):Zn()');
replace('const miniPlaybackRef=(0,v.useRef)(null);','const miniPlaybackRef=(0,v.useRef)(null);\n'+
 'const beforeVisualizer=(0,v.useRef)(false);'+
 'function openMusicVisualization(){if(!Re)beforeVisualizer.current=Yt;Zn()}'+
 'function closeMusicVisualization(){ze(false);if(!beforeVisualizer.current)Ue()}'+
 'const showVisualizer=Re&&o;const visualPresentation=useDesktopVisualizerPresentation({available:o,open:Yt&&Re,playing:Dt,start:openMusicVisualization,onError:H});'+
 '(0,v.useEffect)(()=>{if(!Yt)ze(false)},[Yt]);');
const desktopPlayerSecondary='V&&(0,F.jsx)(`button`,{onClick:()=>{Ee([]),mn(V)},children:`Add to playlist`}),a&&(0,F.jsx)(`button`,{onClick:()=>window.orbitDesktop.openMini(),children:`Mini player`})';
replace(desktopPlayerSecondary,'(0,F.jsxs)(`details`,{className:`orbit-native-player-more`,children:[(0,F.jsx)(`summary`,{children:`More options`}),(0,F.jsxs)(`div`,{children:['+desktopPlayerSecondary+']})]})');
replace('className:Re?`now-playing visualizing`:`now-playing`,children:[Re&&',
 'className:"now-playing"+(Re?" visualizing":"")+(showVisualizer?" orbit-visualizer-immersive":""),children:[Re&&');
replace('analyser:Ie.current,playing:Dt,mode:Be}),(0,F.jsxs)(`div`,{className:`now-header`',
 `analyser:Ie.current,playing:Dt,mode:Be,album:V?.album,reducedMotion:showVisualizer&&visualPresentation.settings.reducedMotion}),
 showVisualizer&&F.jsx(DesktopVisualizerOverlay,{presentation:visualPresentation,mode:Be,setMode:He,close:closeMusicVisualization,backLabel:beforeVisualizer.current?"Back to Now Playing":"Back to music",player:miniPlaybackRef,
  element:N,duration:zt,artwork:track=>F.jsx(dt,{track,seed:track.artist+track.album}),
  icons:{previous:F.jsx(ve,{size:20}),next:F.jsx(ye,{size:20}),play:F.jsx(A,{size:20}),pause:F.jsx(k,{size:20}),volume:F.jsx(Ce,{size:20})}}),
 !showVisualizer&&(0,F.jsxs)(`+'`div`,{className:`now-header`');
replace('className:`now-content`,children:[',
 'className:`now-content`,hidden:showVisualizer,children:[');
section('(0,F.jsxs)(`label`,{children:[`Background animation`,',
 '(0,F.jsxs)(`label`,{className:`theme-toggle`,children:[(0,F.jsx)(`input`,{type:`checkbox`,checked:e.motion',
 'F.jsx(OrbitVisual.GlobalRGBSettings,{}),F.jsx(OrbitVisual.BackgroundAnimationSettings,{audioReactivity:true}),');
section('(0,F.jsx)(`h2`,{children:`Appearance · Theme Editor`})','F.jsx(OrbitVisual.GlobalRGBSettings,{}),',
 `F.jsx("h2",{children:"Theme"}),F.jsx("div",{className:"orbit-theme-options",role:"group","aria-label":"Theme",
 children:[["light","Light"],["dark","Dark"],["midnight","Midnight"]].map(([value,label])=>F.jsx("button",
 {type:"button","aria-pressed":c===value,onClick:()=>l(value),children:label},value))}),
 F.jsx("h3",{children:"Accent color"}),F.jsxs("div",{className:"orbit-theme-swatches",children:[
  ...[["Emerald","#57efd0"],["Indigo","#92b0ff"],["Amber","#f4b443"],["Rose","#ef728e"]].map(([label,color])=>F.jsxs("button",
   {type:"button","aria-pressed":e.colors.primary.toLowerCase()===color,onClick:()=>l(c,color),children:[
   F.jsx("span",{"aria-hidden":true,style:{background:color}}),label]},label)),
  F.jsxs("label",{className:"orbit-theme-custom",children:["Custom",F.jsx(Ve,{type:"color",
   "aria-label":"Custom accent color",value:e.colors.primary,onChange:event=>l(c,event.target.value)})]})
 ]}),`);
replace('checked:e.motion,onChange:t=>o({...e,motion:t.target.checked})}),`Animations`',
 'checked:!e.motion,onChange:t=>o({...e,motion:!t.target.checked})}),`Reduce motion`');
replace('Zn=()=>document.querySelector(`dialog[open]`)??',
 'Zn=()=>Array.from(document.querySelectorAll(`dialog[open]`)).at(-1)??document.querySelector(".orbit-visualizer-overlay")??');
replace('if(u(i.back)){let e=document.querySelector(`dialog[open]`);',
 'if(u(i.back)){let e=Array.from(document.querySelectorAll(`dialog[open]`)).at(-1);');
replace('u(i.visualizer)&&(g?_(`toggle`):document.querySelector(`.now-header button[aria-label^="Visualizer"]`)?.click())',
 'u(i.visualizer)&&(g?_(`toggle`):!Zn()||Zn().matches(".now-playing")?'+
 '(document.querySelector(".music-desktop:not([hidden]) .orbit-music-visualize")??'+
 'document.querySelector(`.now-header button[aria-label^="Visualizer"]`))?.click():undefined)');
replace('))),m&&(t!==m||h-n>180)&&(er(p?0:f,p),n=h),t=m;let g=',
 `)));const visual=document.querySelector(".orbit-visualizer-overlay");
 const visualCommand=detail=>window.dispatchEvent(new CustomEvent("orbit-visualizer-command",{detail}));
 if(m||c.some(Boolean))visualCommand("activity");
 if(visual){
  if(m&&(t!==m||h-n>180)){requestAnimationFrame(()=>er(p?0:f,p));n=h;}
  if(u(i.select)){
   const focus=document.activeElement;
   if(focus!==visual&&visual.contains(focus)&&!focus.closest("[inert]"))focus.click();
   else visualCommand("play");
  }
  if(u(i.back)||u(i.home))visualCommand("back");
  if(u(i.menu))visualCommand("overlay");
  if(u(i.visualizer))visualCommand("cycle");
  if(u(i.previous))visualCommand("previous");
  if(u(i.next))visualCommand("next");
  if(u(6))visualCommand("volume-down");
  if(u(7))visualCommand("volume-up");
  e=c;t=m;return;
 }
 m&&(t!==m||h-n>180)&&(er(p?0:f,p),n=h),t=m;let g=`);
replace('Your key is stored in the desktop keyring. A VPN is still required for playback.',
 'Your key is stored in the desktop keyring.');
replace('(0,v.useEffect)(()=>B().onVpnLost(()=>A(`VPN disconnected. Streaming stopped.`)),[]);','');
replace('  if(event.reason===`vpn`){\n    A(`VPN disconnected. Streaming stopped.`);\n    We();\n    return;\n  }\n','');

const assets=path.join(overlay,'desktop-ui/assets');
fs.mkdirSync(assets,{recursive:true});
fs.writeFileSync(path.join(overlay,asset),patchCatalogueSearch(sourceLookup.patchSourceLookup(bundle)));
// Let the background pause its existing animation instead of recreating it on a motion setting change.
const baselineStyles=read(base,'baseline',stylesheet)
 .replaceAll('.orbit-theme *{','.orbit-theme *:not(.orbit-shell-backdrop-motion,.orbit-visualizer-overlay *){')
 .replace('html:not([data-orbit-linux-motion=full]) *,html:not([data-orbit-linux-motion=full]) :before,',
  'html:not([data-orbit-linux-motion=full]) *:not(.orbit-shell-backdrop-motion,.orbit-visualizer-overlay *),'+
  'html:not([data-orbit-linux-motion=full]) :not(.orbit-visualizer-overlay):before,');
fs.writeFileSync(path.join(overlay,stylesheet),[
 baselineStyles,read(source,'renderer','blueprint.css'),
 read(source,'renderer','desktop-shell.css'),sharedStyles,read(source,'renderer','music-layout.css'),read(source,'renderer','desktop-setup.css'),
 read(source,'renderer','desktop-visualizer.css'),read(source,'renderer','desktop-plugins.css'),
 read(source,'renderer','series-episodes.css'),sourceLookup.css,read(source,'renderer','catalogue-search.css'),
 '.orbit-music-pairing{display:grid;gap:9px;margin:12px 0}.orbit-music-pairing textarea{width:100%;resize:vertical;color:inherit;background:var(--orbit-settings-field,#1b1c22)}.orbit-music-sync-device{display:flex;align-items:center;justify-content:space-between;gap:10px;margin:6px 0}',
].join('\n'));
fs.mkdirSync(path.dirname(path.join(overlay,xboxAsset)),{recursive:true});
fs.copyFileSync(path.join(visualizerWebsite,'public','visuals','xbox-scene.js'),path.join(overlay,xboxAsset));
fs.copyFileSync(path.join(visualizerWebsite,'public','visuals','orbit-channel-topology.js'),path.join(overlay,topologyAsset));
fs.writeFileSync(path.join(overlay,orbWorkerAsset),orb+'\n'+read(source,'renderer','orbit-orb-worker.js'));
fs.copyFileSync(path.join(hosted,'public','orbit-brand-512.png'),path.join(overlay,'icon.png'));
const native=['personal-main.cjs','mpv-player.cjs','mpv-settings.cjs','mpv-x11-surface.py','library-desktop.cjs','library-scan.cjs',
 'entertainment-browser.cjs','connector-video.cjs','connector-source-offers.cjs','torrent-player.cjs','torbox-downloads.cjs',
 'media-server.cjs','music-sync-server.cjs','music-sync-desktop.cjs','music-sync-youtube.cjs','library-pagination.cjs','universal-plugins.cjs','watching-client.cjs','playback-extras.cjs','playback-markers.cjs',
 'source-quality.cjs','source-quality-discovery.py','audio-policy.cjs'];
for(const file of native)fs.copyFileSync(path.join(source,file),path.join(overlay,file));
// Keep the playback matcher paired with the staged resolver and quality policy.
const matcher='connector-video-match.cjs';
fs.copyFileSync(path.join(base,'baseline',matcher),path.join(overlay,matcher));
native.push(matcher);
const version=process.env.ORBIT_DESKTOP_PACKAGE_VERSION;
if(version){
 if(!/^\d+\.\d+\.\d+(?:-[\dA-Za-z-]+(?:\.[\dA-Za-z-]+)*)?$/.test(version))throw Error('Invalid Orbit desktop package version');
 const manifest=JSON.parse(require(asarModule).extractFile(baseline,'package.json'));
 manifest.version=version;
 fs.writeFileSync(path.join(overlay,'package.json'),JSON.stringify(manifest,null,2)+'\n');
 native.push('package.json');
}
const youtubeDesktop=path.resolve(source,'../../orbit-ytdlp-desktop/app');
fs.copyFileSync(path.join(youtubeDesktop,'youtube-local.cjs'),path.join(overlay,'youtube-local.cjs'));
native.push('youtube-local.cjs');
const playbackCatalogue=read(base,'baseline','catalog-artwork.cjs')
 .replace("const entries=episodes?JSON.parse(episodes.toString()):[];",
 `if(!episodes)throw Error('The episode guide is unavailable.');
    const entries=JSON.parse(episodes.toString());
    const seasonData=await getBytes('https://api.tvmaze.com/shows/'+show.id+'/seasons','api.tvmaze.com',2*1024*1024).catch(()=>null);
    const seasons=seasonData?JSON.parse(seasonData.toString()).filter(row=>Number.isInteger(row.number)&&row.number>=0)
     .map(row=>({number:row.number,name:safeText(row.name)})):undefined;`)
 .replace('value={episodeImages:true,description:safeText(show.summary),',
  'value={episodeImages:true,seasons,description:safeText(show.summary),')
 .replace("'/episodes','api.tvmaze.com',8*1024*1024);", "'/episodes?specials=1','api.tvmaze.com',8*1024*1024);")
 .replace('title:String(row.name??\'\').slice(0,200),description:safeText(row.summary),',
  'title:String(row.name??\'\').slice(0,200),description:safeText(row.summary),runtime:Number.isInteger(row.runtime)&&row.runtime>0?row.runtime:undefined,');
if(!playbackCatalogue.includes('episodeImages:true,seasons'))throw Error('Missing TV guide packaging anchor');
fs.writeFileSync(path.join(overlay,'catalog-artwork.cjs'),playbackCatalogue);
native.push('catalog-artwork.cjs');
const playbackExtras=path.join(hosted,'lib','playback-extras');
fs.mkdirSync(path.join(overlay,'playback-extras'),{recursive:true});
for(const file of fs.readdirSync(playbackExtras).filter(name=>/^orbit_.*\.(?:py|json)$/.test(name))){
 const target='playback-extras/'+file;
 fs.copyFileSync(path.join(playbackExtras,file),path.join(overlay,target));
 native.push(target);
}
esbuild.buildSync({entryPoints:[path.join(hosted,'lib','universal-media','index.ts')],bundle:true,platform:'node',
 format:'cjs',target:'node22',outfile:path.join(overlay,'universal-core.cjs')});
native.push('universal-core.cjs');
const preload=read(base,'baseline','personal-preload.cjs');
const preloadAnchor="contextBridge.exposeInMainWorld('orbitDesktop',{";
if(!preload.includes(preloadAnchor))throw Error('Desktop bridge changed');
fs.writeFileSync(path.join(overlay,'personal-preload.cjs'),preload.replace(preloadAnchor,preloadAnchor+
 "onPluginSearch:fn=>{const listener=(_event,value)=>fn(value);ipcRenderer.on('orbit-plugin-search-batch',listener);return()=>ipcRenderer.removeListener('orbit-plugin-search-batch',listener);},"+
 "onWatchingChange:fn=>{const listener=(_event,value)=>fn(value);ipcRenderer.on('orbit-watching-change',listener);return()=>ipcRenderer.removeListener('orbit-watching-change',listener);},"));
native.push('personal-preload.cjs');
const libraryDb=read(base,'baseline','library-db.cjs');
const listMethod=/^ list\(\{kind='music'.+$/m;
const describeMethod=/^ describe\(id\).+$/m;
const importMethod=/^ async importFiles\([\s\S]*?(?=^ async scan\()/m;
const typedImport=read(youtubeDesktop,'library-db.cjs').match(importMethod)?.[0];
if(!listMethod.test(libraryDb)||!describeMethod.test(libraryDb)||!importMethod.test(libraryDb)||
   !typedImport?.includes("kind='music',verifiedAudioContainer=false"))throw Error('Desktop library schema entry points changed');
fs.writeFileSync(path.join(overlay,'library-db.cjs'),
 "const {listMedia,describeMedia}=require('./library-pagination.cjs');\n"+
 libraryDb.replace(importMethod,()=>typedImport)
  .replace(listMethod,' list(args,options){return listMedia(this.db,args,options);}')
  .replace(describeMethod,' describe(id){return describeMedia(this.db,id);}'));
native.push('library-db.cjs');
execFileSync(process.execPath,[path.join(source,'repack.cjs'),asarModule,baseline,output,...native,asset,stylesheet,xboxAsset,orbWorkerAsset,topologyAsset,'icon.png'],{
 env:{...process.env,ORBIT_PATCH_ROOT:overlay,ORBIT_DESKTOP_UNPACKED_ROOT:path.join(base,'checkpoint','app.asar.unpacked')},stdio:'inherit'
});
const blenderAdapter=path.join(visualizerWebsite,'lib','publisher-discovery','orbit_blender_discovery.py');
fs.copyFileSync(blenderAdapter,path.join(path.dirname(output),'orbit_blender_discovery.py'));
