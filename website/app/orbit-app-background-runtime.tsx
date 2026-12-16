'use client';

import {useEffect,useRef,useState,type CSSProperties} from 'react';
import {appearanceChangeEvent,appearanceKey,readAppearance,type Appearance} from './appearance';

export default function OrbitAppBackgroundRuntime({workspace}:{workspace:string}) {
 const scene = useRef<HTMLDivElement>(null);
 const [appearance,setAppearance] = useState<Appearance>();
 const [documentHidden,setDocumentHidden] = useState(false);
 useEffect(() => {
  const refresh = () => {
   const next = readAppearance();
   document.documentElement.dataset.orbitBackgroundReactive = String(next.audioReactive && next.background !== 'none');
   setAppearance(next);
  };
  const visibility = () => setDocumentHidden(document.hidden);
  const storage = ({key}:StorageEvent) => {if (key === null || key === appearanceKey) refresh();};
  window.addEventListener(appearanceChangeEvent,refresh);
  window.addEventListener('storage',storage);
  document.addEventListener('visibilitychange',visibility);
  refresh();
  visibility();
  return () => {
   window.removeEventListener(appearanceChangeEvent,refresh);
   window.removeEventListener('storage',storage);
   document.removeEventListener('visibilitychange',visibility);
   delete document.documentElement.dataset.orbitBackgroundReactive;
  };
 },[]);
 const speed = appearance?.backgroundSpeed;
 useEffect(() => {
  if (speed === undefined) return;
  const apply = () => {
   const animations = scene.current?.closest('.orbit-app-background')?.getAnimations?.({subtree: true}) ?? [];
   for (const animation of animations) {
    if (typeof animation.updatePlaybackRate === 'function') animation.updatePlaybackRate(speed);
    else animation.playbackRate = speed;
   }
  };
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  reducedMotion.addEventListener('change',apply);
  apply();
  return () => reducedMotion.removeEventListener('change',apply);
 },[speed]);
 const audioReactive = appearance?.audioReactive === true && appearance.background !== 'none';
 return <div className="orbit-app-background" aria-hidden="true" data-background={appearance?.background ?? 'none'}
  data-workspace={workspace} data-reactive={audioReactive} data-document-hidden={documentHidden}
  data-motion-enabled={appearance?.motion !== false}
  data-quality={appearance?.backgroundQuality}
  style={appearance ? {'--orbit-background-strength':appearance.glow/100} as CSSProperties : undefined}>
  <div className="orbit-background-field">
   <div className="orbit-aurora">
    <span className="orbit-aurora-ribbon"/>
    <span className="orbit-aurora-ribbon orbit-aurora-ribbon-secondary"/>
   </div>
   <div ref={scene} className="orbit-background-scene"/>
  </div>
 </div>;
}
