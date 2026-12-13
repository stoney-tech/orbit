import {useEffect,useRef,useState} from 'react';
import Launcher from '../app/launcher';
import LauncherBackground from '../app/launcher-background';
import {appearanceKey,defaultAppearance,validateAppearance} from '../app/appearance';
import {readTheme} from '../app/glass/theme';
import MetadataEditor from './metadata-editor';
import NativeSettings from './settings';
import Videos from './videos';
import {Catalog,CatalogHomeButton,CenterHome,type CenterPage} from './entertainment';
import {native} from './bridge';
import './entertainment.css';

const linux=navigator.platform.startsWith('Linux');
type Page=CenterPage|'Videos'|'Media Server';
const catalogPage=(page:Page)=>page==='Stream'||page==='Movies'||page==='TV Shows'||page==='Videos';
const centerNav=['Home','Music','Movies','TV Shows','Settings','Sources'];

export default function DesktopShell(){
 const [editId,setEditId]=useState('');
 const [enabled,setEnabled]=useState(()=>linux&&localStorage.getItem('orbit-center-enabled')!=='false');
 const [page,setPage]=useState<Page>(enabled?'Home':'Music');
 const lastSection=useRef<Page|null>(null);
 const [startInMusic,setStartInMusic]=useState(!enabled);
 const [settingsTab,setSettingsTab]=useState('appearance');
 const [playing,setPlaying]=useState(false);
 const [fullscreen,setFullscreen]=useState(false);
 useEffect(()=>{if(!linux)return;let alive=true;void native().entertainment('fullscreen-state').then(value=>{if(alive)setFullscreen(value===true);}).catch(()=>{});const stop=native().onWindowFullscreen(value=>setFullscreen(value));return()=>{alive=false;stop();};},[]);
 const [appearance,setAppearance]=useState(()=>{
  try{const saved=validateAppearance(JSON.parse(localStorage.getItem(appearanceKey)||'null'));const theme=readTheme();return {...saved,color:theme.colors.primary,motion:theme.motion};}catch{return defaultAppearance;}
 });
 useEffect(()=>{
  const edit=(event:Event)=>setEditId((event as CustomEvent<string>).detail);
  const theme=()=>{try{setAppearance(validateAppearance(JSON.parse(localStorage.getItem(appearanceKey)||'null')));}catch{}};
  const preview=(event:Event)=>{const value=(event as CustomEvent).detail;setAppearance(previous=>({...previous,color:value.colors.primary,motion:value.motion}));};
  window.addEventListener('orbit-edit-metadata',edit);window.addEventListener('orbit-appearance-change',theme);window.addEventListener('orbit-liquid-preview',preview);
  return()=>{window.removeEventListener('orbit-edit-metadata',edit);window.removeEventListener('orbit-appearance-change',theme);window.removeEventListener('orbit-liquid-preview',preview);};
 },[]);
 function go(destination:Page){
  if(playing)return;
  if(destination==='Home'&&page!=='Home')lastSection.current=page;
  setPage(destination);
  if(centerNav.includes(destination)&&destination!=='Home')localStorage.setItem('orbit-center-recent',destination);
  window.scrollTo(0,0);
 }
 useEffect(()=>{
  function navigate(event:Event){
   const destination=(event as CustomEvent<Page>).detail;
   if(linux&&(destination==='Sources'||destination==='Media Server')){
    setSettingsTab(destination==='Sources'?'library':'connections');go('Settings');return;
   }
   if(['Videos','Sources','Media Server'].includes(destination))go(destination);
  }
  function home(){if(!playing)go(enabled?'Home':'Music');}
  function back(){
   if(playing||document.querySelector('dialog[open]'))return;
   if(document.querySelector('.center-details'))return;
   if(page==='Music'&&document.querySelector('.music-desktop:not([hidden]) :is(.music-drawer,.now-playing)'))return;
   if(page!=='Home'&&!catalogPage(page)&&(page!=='Music'||enabled))home();
  }
  function forward(){if(page==='Home'&&lastSection.current)go(lastSection.current);}
  window.addEventListener('orbit-forward',forward);
  window.addEventListener('orbit-desktop-navigate',navigate);window.addEventListener('orbit-home',home);window.addEventListener('orbit-back',back);
  return()=>{window.removeEventListener('orbit-forward',forward);window.removeEventListener('orbit-desktop-navigate',navigate);window.removeEventListener('orbit-home',home);window.removeEventListener('orbit-back',back);};
 },[page,playing,enabled]);
 return <div className="orbit-theme native-root" data-fullscreen={fullscreen?'true':undefined} style={{'--accent':appearance.color} as React.CSSProperties}>
  {page!=='Music'&&<LauncherBackground appearance={appearance}/>}
  {editId&&<MetadataEditor id={editId} onClose={()=>setEditId('')}/>}
  {enabled&&!playing&&page!=='Home'&&page!=='Music'&&<CatalogHomeButton onHome={()=>go('Home')} color={appearance.color} motion={appearance.motion}/>}
  {!enabled&&page!=='Music'&&<button className="native-back orbit-back" onClick={()=>go('Music')}>Back to Music</button>}
  <div className="music-desktop" hidden={page!=='Music'} inert={page!=='Music'}><Launcher tracks={[]} canUpload={false} onOrbitHome={enabled?()=>go('Home'):undefined} nativeSettings={<>{linux&&<button onClick={()=>{localStorage.setItem('orbit-center-enabled','true');setEnabled(true);setStartInMusic(false);go('Home');}}>Open Media Center</button>}<NativeSettings/></>}/></div>
  {page==='Home'&&<CenterHome go={go} color={appearance.color} motion={appearance.motion}/>}
  {catalogPage(page)&&(linux?<Catalog key={page} initialTab={page==='TV Shows'?'TV Shows':page==='Movies'?'Movies':'Home'} onHome={()=>go(enabled?'Home':'Music')} setPlaying={setPlaying}/>:<Videos/>)}
  {page==='Sources'&&(<div className="native-page native-preferences"><h1>Sources</h1><NativeSettings page="sources"/></div>)}
  {page==='Media Server'&&<div className="native-page native-preferences"><h1>Media Server</h1><NativeSettings page="server"/></div>}
  {page==='Settings'&&<div className="center-content center-settings"><h1>Settings</h1><div className="center-tabs">
   <button onClick={()=>void native().entertainment('fullscreen',{toggle:true})}>Toggle fullscreen</button>
   <label><input type="checkbox" checked={startInMusic} onChange={event=>{
    setStartInMusic(event.target.checked);localStorage.setItem('orbit-center-enabled',String(!event.target.checked));
   }}/> Start in Music</label>
  </div><NativeSettings initialTab={settingsTab}/></div>}
 </div>;
}
