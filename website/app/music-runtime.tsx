'use client';

import {useEffect,useMemo,useState} from 'react';
import type {CSSProperties} from 'react';
import type {Track} from '../lib/library';
import {appearanceChangeEvent,defaultAppearance,readAppearance} from './appearance';
import {readTheme,type LiquidTheme} from './glass/theme';
import PasswordReset from './password-reset';
import Player from './player';

export default function MusicRuntime({tracks,visible,onStream,onSettings,local=false}:{
 tracks:Track[];
 visible:boolean;
 local?:boolean;
 onStream:()=>void;
 onSettings:()=>void;
}) {
 const [appearance,setAppearance]=useState(defaultAppearance);
 const [ready,setReady]=useState(false);
 const music=useMemo(()=>tracks.filter(track=>!track.mime.startsWith('video/')),[tracks]);

 useEffect(()=>{
  const sync=()=>{
   const theme=readTheme();
   setAppearance({...readAppearance(),color:theme.colors.primary,motion:theme.motion});
  };
  const preview=(event:Event)=>{
   const theme=(event as CustomEvent<LiquidTheme>).detail;
   setAppearance(current=>({...current,color:theme.colors.primary,motion:theme.motion}));
  };
  sync();
  setReady(true);
  window.addEventListener(appearanceChangeEvent,sync);
  window.addEventListener('orbit-liquid-preview',preview);
  return ()=>{
   window.removeEventListener(appearanceChangeEvent,sync);
   window.removeEventListener('orbit-liquid-preview',preview);
  };
 },[]);

 const darkAccent=[1,3,5].every(index=>parseInt(appearance.color.slice(index,index+2),16)<40);
 return <div className="orbit-theme" data-theme-ready={ready} data-black={darkAccent}
  style={{'--accent':appearance.color,'--launch-glow':appearance.glow/100} as CSSProperties}>
  {!local&&<PasswordReset/>}
  <Player tracks={music} appearance={appearance} active={visible} onStream={onStream} onSettings={onSettings}/>
 </div>;
}
