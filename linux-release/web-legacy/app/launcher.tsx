'use client';
import {ArrowLeft} from 'lucide-react';
import ThemeRuntime from './glass/runtime';import ThemeEditor from './glass/editor';

import {useState,useEffect} from 'react';
import Player from './player';
import FileSettings from './file-settings';
import UserSettings from './user-settings';
import PasswordReset from './password-reset';
import Account from './account';
import OrbitLogo from './orbit-logo';
import LauncherBackground from './launcher-background';
import {appearanceKey,defaultAppearance,validateAppearance,backgrounds,type Appearance} from './appearance';
type Track={id:string;title:string;artist:string;album:string;duration:number;size:number;mime:string;artwork?:string};
export default function Launcher({tracks,canUpload,nativeSettings,onOrbitHome}:{tracks:Track[];canUpload:boolean;nativeSettings?:React.ReactNode;onOrbitHome?:()=>void}){
 const [appearance,setAppearance]=useState<Appearance>(defaultAppearance),[ready,setReady]=useState(false),[saveStatus,setSaveStatus]=useState(''),[settings,setSettings]=useState(false),[section,setSection]=useState('appearance');
 useEffect(()=>{try{setAppearance(validateAppearance(JSON.parse(localStorage.getItem(appearanceKey)||'null')));}catch{}setReady(true);},[]);
 useEffect(()=>{if(!ready)return;try{localStorage.setItem(appearanceKey,JSON.stringify(appearance));setSaveStatus('Saved on this device');window.dispatchEvent(new Event('orbit-appearance-change'));}catch{setSaveStatus('Your browser could not save these settings.');}},[appearance,ready]);
 useEffect(()=>{const back=()=>setSettings(false);window.addEventListener('orbit-back',back);window.addEventListener('orbit-home',back);return()=>{window.removeEventListener('orbit-back',back);window.removeEventListener('orbit-home',back);};},[]);
 useEffect(()=>{const sync=()=>{try{const next=validateAppearance(JSON.parse(localStorage.getItem(appearanceKey)||'null'));setAppearance(previous=>JSON.stringify(previous)===JSON.stringify(next)?previous:next);}catch{}};window.addEventListener('orbit-appearance-change',sync);return()=>window.removeEventListener('orbit-appearance-change',sync);},[]);
 useEffect(()=>{const preview=(e:Event)=>{const theme=(e as CustomEvent).detail;setAppearance(previous=>({...previous,color:theme.colors.primary,motion:theme.motion}));};window.addEventListener('orbit-liquid-preview',preview);return()=>window.removeEventListener('orbit-liquid-preview',preview);},[]);
 const change=(value:Partial<Appearance>)=>setAppearance(previous=>({...previous,...value}));
 return <div className="orbit-theme" data-theme-ready={ready} data-black={Math.max(...[1,3,5].map(index=>parseInt(appearance.color.slice(index,index+2),16)))<40} style={{'--accent':appearance.color,'--launch-accent':appearance.color,'--launch-glow':appearance.glow/100} as React.CSSProperties}>
 {nativeSettings&&<ThemeRuntime/>}{!nativeSettings&&<PasswordReset/>}<LauncherBackground appearance={appearance}/>
 <div hidden={settings}><Player tracks={tracks.filter(t=>!t.mime.startsWith('video/'))} canUpload={canUpload} appearance={appearance} onSettings={()=>setSettings(true)} onOrbitHome={onOrbitHome}/></div>
 {settings&&<div className="launch-shell"><header><button className="orbit-back" onClick={()=>setSettings(false)}>{nativeSettings?<><ArrowLeft aria-hidden/> Back</>:<><OrbitLogo compact color={appearance.color} motion={appearance.motion}/>ORBIT</>}</button></header>
 <section className="launch-panel"><h1>Settings</h1>{nativeSettings||<><nav className="settings-tabs" aria-label="Settings sections">{['appearance','library','connections','account'].map(value=><button key={value} aria-pressed={section===value} onClick={()=>setSection(value)}>{value.charAt(0).toUpperCase()+value.slice(1)}</button>)}</nav>{section==='appearance'&&<ThemeEditor/>}{section==='library'&&<FileSettings/>}{section==='connections'&&<section className="launch-setting"><h2>Connections</h2><p>Manage automatic, direct IP and peer-to-peer connections and trusted devices.</p><a className="button secondary" href="/settings/connections">Open connection manager</a></section>}{section==='account'&&<><div className="launch-setting"><h2>Your account</h2><Account manage/></div><UserSettings/></>}</>}</section></div>}
 </div>;
}
