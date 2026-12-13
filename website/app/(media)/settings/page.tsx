'use client';

import {ArrowLeft,ArrowRight,Download,HardDrive,Info,Layers,Palette,Play,Settings,UserRound,Waves} from 'lucide-react';
import {useEffect,useState} from 'react';
import BrowserSessionLink from '../../settings/browser-session-link';
import Account from '../../account';
import ThemeEditor from '../../glass/editor';
import OrionSettings from '../../settings/orion-settings';
import ManualProviderSettings from '../../settings/manual-provider-settings';
import StreamHomeSettings from '../../settings/stream-home-settings';
import InterfaceSettings from '../../settings/interface-settings';
import PlaybackSettings from '../../settings/playback-settings';
import VisualizerSettings from '../../visualizer-settings';
import attributions from '../../../lib/universal-media/catalogue/orbit-attributions.json';
import '../../settings/settings.css';

const settingsSections = [
 {id:'general',label:'General',icon:Settings,description:'Choose how Orbit opens and how it fits your display.'},
 {id:'appearance',label:'Appearance & RGB',icon:Palette,description:'Your theme, across Orbit.'},
 {id:'playback',label:'Playback',icon:Play,description:'Choose how your media plays.'},
 {id:'visualizers',label:'Visualizers',icon:Waves,description:'Tune how your music looks.'},
 {id:'storage',label:'Storage & Downloads',icon:Download,description:'Find saved media and manage browser downloads.'},
 {id:'providers',label:'Providers',icon:Layers,description:'Connect the services you choose.'},
 {id:'profile',label:'Profile',icon:UserRound,description:'Manage your Orbit account.'},
 {id:'about',label:'About',icon:Info,description:'Contact and support Orbit.'},
] as const;
type SectionId = typeof settingsSections[number]['id'];

function activeSettingsSection(hash:string):SectionId {
 if (hash==='stream-provider-keys') return 'providers';
 return settingsSections.find(section=>section.id===hash)?.id ?? 'general';
}

export default function SettingsPage() {
 const [section,setSection] = useState<SectionId>('general');
 useEffect(()=>{
  const select = () => setSection(activeSettingsSection(window.location.hash.slice(1)));
  select();
  window.addEventListener('hashchange',select);
  return ()=>window.removeEventListener('hashchange',select);
 },[]);
 useEffect(()=>{
  const target=window.location.hash.slice(1);
  if (target==='stream-provider-keys' && section==='providers') document.getElementById(target)?.scrollIntoView();
 },[section]);
 const current=settingsSections.find(item=>item.id===section) ?? settingsSections[0];
 return <main className="web-orbit-settings" aria-labelledby="orbit-settings-heading">
  <aside className="orbit-settings-sidebar">
   <BrowserSessionLink href="/app" className="orbit-settings-brand" aria-label="Orbit home">
    <img src="/orbit-brand-96.png" width="56" height="56" alt=""/><span>Orbit</span>
   </BrowserSessionLink>
   <nav className="orbit-settings-navigation" aria-label="Settings sections">
    {settingsSections.map(({id,label,icon:Icon})=><a key={id} href={`#${id}`} aria-current={id===section?'page':undefined}
     onClick={()=>setSection(id)}><Icon size={21} aria-hidden="true"/><span>{label}</span></a>)}
   </nav>
   <BrowserSessionLink href="/app" className="orbit-settings-back"><ArrowLeft size={17} aria-hidden="true"/>Return to Orbit</BrowserSessionLink>
  </aside>
  <div className="orbit-settings-content">
   <header className="orbit-settings-header">
    <h1 id="orbit-settings-heading">{current.label}</h1><p>{current.description}</p>
   </header>
   <div id="general" hidden={section!=='general'}><InterfaceSettings/></div>
   <div id="appearance" hidden={section!=='appearance'}><ThemeEditor/></div>
   <div id="playback" hidden={section!=='playback'}><PlaybackSettings/></div>
   <div id="visualizers" hidden={section!=='visualizers'}><VisualizerSettings/></div>
   <div id="providers" hidden={section!=='providers'}>
    <ManualProviderSettings/>
    <OrionSettings/>
    <section className="launch-setting"><h2>Connections</h2><BrowserSessionLink href="/settings/connections">Manage connections and paired computers</BrowserSessionLink></section>
    <StreamHomeSettings/>
   </div>
   <div id="storage" hidden={section!=='storage'}>
    <section className="launch-setting orbit-storage-entry">
     <span className="orbit-settings-surface-icon"><HardDrive size={29} aria-hidden="true"/></span>
     <div><h2>Download storage</h2><p>Choose a folder and manage saved or partial copies in Stream.</p></div>
     <BrowserSessionLink href="/stream?view=downloads" className="orbit-settings-primary">Open Downloads<ArrowRight size={17} aria-hidden="true"/></BrowserSessionLink>
    </section>
   </div>
   <div id="profile" hidden={section!=='profile'}><section className="launch-setting orbit-profile-settings"><h2>Account</h2><Account manage/></section></div>
   <div id="about" hidden={section!=='about'}>
    <section className="launch-setting">
     <h2>Contact for support</h2>
     <p><a href="mailto:support@orbitmedia.app">support@orbitmedia.app</a></p>
     <p><a href="https://buymeacoffee.com/stoney420" target="_blank" rel="noopener noreferrer">Buy Me a Coffee</a></p>
    </section>
    <section className="launch-setting"><h2>Attributions &amp; Licenses</h2>
     <p>Orbit helps you access media you own or are authorized to play. Optional connections follow the settings you choose.</p>
     {attributions.filter(row=>row.platforms.includes('web')).map(row=><p key={row.name}>
      {row.note} <a href={row.url} target="_blank" rel="noopener noreferrer">{row.name} information</a>
     </p>)}
    </section>
   </div>
  </div>
 </main>;
}
