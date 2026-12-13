import {useEffect,useState,type CSSProperties} from 'react';
import {createPortal} from 'react-dom';
import {appearanceChangeEvent,readAppearance} from '../app/appearance';
import Music from '../app/music-runtime';
import OrbitAppBackgroundRuntime from '../app/orbit-app-background-runtime';
import '../app/orbit-app-background.css';
import MetadataEditor from './metadata-editor';
import NativeSettings from './settings';
import Videos from './videos';

const destinations = ['Music','Videos','Playlists','Sources','Media Server','Settings'] as const;
type Destination = typeof destinations[number];
type Page = Exclude<Destination,'Playlists'>;

export default function DesktopShell() {
 const [editId,setEditId] = useState('');
 const [page,setPage] = useState<Page>('Music');
 const [appearance,setAppearance] = useState(readAppearance);
 useEffect(() => {
  const edit = (event:Event) => setEditId((event as CustomEvent<string>).detail);
  const update = () => setAppearance(readAppearance());
  const home = () => setPage('Music');
  const back = () => {if (!document.querySelector('.native-videos video')) home();};
  document.body.classList.add('orbit-hosted-shell');
  window.addEventListener('orbit-edit-metadata',edit);
  window.addEventListener(appearanceChangeEvent,update);
  window.addEventListener('orbit-home',home);
  window.addEventListener('orbit-back',back);
  return () => {
   document.body.classList.remove('orbit-hosted-shell');
   window.removeEventListener('orbit-edit-metadata',edit);
   window.removeEventListener(appearanceChangeEvent,update);
   window.removeEventListener('orbit-home',home);
   window.removeEventListener('orbit-back',back);
  };
 },[]);
 function navigate(destination:Destination) {
  if (destination==='Playlists') {
   setPage('Music');
   window.dispatchEvent(new Event('orbit-playlists'));
  } else setPage(destination);
 }
 const workspace = page==='Music' ? 'music' : page==='Videos' ? 'stream' : 'settings';
 return <div className="orbit-theme native-root" style={{'--accent':appearance.color} as CSSProperties}>
  {createPortal(<OrbitAppBackgroundRuntime workspace={workspace}/>,document.body)}
  {editId&&<MetadataEditor id={editId} onClose={()=>setEditId('')}/>}
  <nav className="native-navigation" aria-label="Orbit navigation">
   {destinations.map(label=><button key={label} type="button" aria-current={page===label?'page':undefined}
    onClick={()=>navigate(label)}>{label}</button>)}
  </nav>
  <div hidden={page!=='Music'} inert={page!=='Music'}>
   <Music tracks={[]} local visible={page==='Music'}
    onStream={()=>navigate('Videos')} onSettings={()=>navigate('Settings')}/>
  </div>
  {page==='Videos'&&<Videos/>}
  {(page==='Sources'||page==='Media Server'||page==='Settings')&&<div className="orbit-theme native-page native-preferences" data-section={page}>
   <h1>{page}</h1>
   <NativeSettings page={page==='Sources'?'sources':page==='Media Server'?'server':'settings'}/>
  </div>}
 </div>;
}
