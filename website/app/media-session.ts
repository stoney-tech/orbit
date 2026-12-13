'use client';
import {useEffect,useRef,type RefObject} from 'react';
type Details={id:string;title:string;artist?:string;album?:string;artwork?:string};
type Options={
 owner:string;element:RefObject<HTMLMediaElement|null>;track:Details|null;next?:()=>void;previous?:()=>void;
 resume?:()=>void;onPlay?:()=>void;onPause?:()=>void;onSeek?:(position:number)=>void;
};
let activeOwner='';
export function useMediaSession(options:Options){
 const live=useRef(options);live.current=options;
 const refresh=useRef<()=>void>(()=>{});
 useEffect(()=>{
  const element=options.element.current;if(!element)return;
  function position(){if(!('mediaSession'in navigator)||activeOwner!==live.current.owner)return;const duration=element!.duration;if(Number.isFinite(duration)&&duration>0)try{navigator.mediaSession.setPositionState({duration,playbackRate:element!.playbackRate||1,position:Math.max(0,Math.min(duration,element!.currentTime))});}catch{}}
  function state(){if('mediaSession'in navigator&&activeOwner===live.current.owner)try{navigator.mediaSession.playbackState=element!.paused||element!.ended||element!.error?'paused':'playing';position();}catch{}}
  function claim(){
   const current=live.current;if(!('mediaSession'in navigator)||!current.track)return;
   if(activeOwner!==current.owner){activeOwner=current.owner;window.dispatchEvent(new CustomEvent('orbit-media-focus',{detail:current.owner}));}
   const source=current.track.artwork||'/orbit-brand-512.png';
   try{navigator.mediaSession.metadata=new MediaMetadata({title:current.track.title,artist:current.track.artist||'',album:current.track.album||'',artwork:[{src:new URL(source,location.origin).href,sizes:source.endsWith('.png')?'512x512':'600x600',type:source.endsWith('.png')?'image/png':'image/jpeg'}]});}catch{}
   const actions:Partial<Record<MediaSessionAction,MediaSessionActionHandler|null>>={
    play:()=>{
     if(live.current.onPlay) live.current.onPlay();
     else {
      live.current.resume?.();
      if(element!.error) element!.load();
      void element!.play().catch(()=>{});
     }
    },
    pause:()=>{if(live.current.onPause)live.current.onPause();else element!.pause();},
    previoustrack:current.previous?()=>live.current.previous?.():null,
    nexttrack:current.next?()=>live.current.next?.():null,
    seekto:({seekTime})=>{
     if (seekTime === undefined || !Number.isFinite(seekTime)) return;
     const seek = live.current.onSeek;
     if (seek) seek(seekTime);
     else if (Number.isFinite(element!.duration)) {
      element!.currentTime=Math.max(0,Math.min(element!.duration,seekTime));
      position();
     }
    },
    seekbackward:current.onSeek ? ({seekOffset=10})=>live.current.onSeek?.(element!.currentTime-seekOffset) : null,
    seekforward:current.onSeek ? ({seekOffset=10})=>live.current.onSeek?.(element!.currentTime+seekOffset) : null,
    stop:()=>{if(live.current.onPause)live.current.onPause();else element!.pause();},
   };
   for(const [action,handler]of Object.entries(actions))try{navigator.mediaSession.setActionHandler(action as MediaSessionAction,handler as MediaSessionActionHandler|null);}catch{}
   state();
  }
  function playing(){if(element!.paused)return;live.current.resume?.();claim();}
  function restore(){if(!document.hidden&&(!element!.paused||activeOwner===live.current.owner))claim();}
  function focus(event:Event){const owner=(event as CustomEvent).detail;if(typeof owner!=='string')return;activeOwner=owner;if(owner!==live.current.owner){element!.pause();}}
  function metadata(){if(activeOwner===live.current.owner)claim();}
  element.addEventListener('play',playing);element.addEventListener('playing',playing);element.addEventListener('pause',state);element.addEventListener('ended',state);element.addEventListener('error',state);element.addEventListener('timeupdate',position);element.addEventListener('ratechange',position);element.addEventListener('loadedmetadata',metadata);
  document.addEventListener('visibilitychange',restore);window.addEventListener('pageshow',restore);window.addEventListener('orbit-media-focus',focus);
  function release(){
   if(activeOwner!==live.current.owner||!('mediaSession'in navigator))return;
   activeOwner='';
   for(const action of ['play','pause','previoustrack','nexttrack','seekto','seekbackward','seekforward','stop'])try{navigator.mediaSession.setActionHandler(action as MediaSessionAction,null);}catch{}
   navigator.mediaSession.metadata=null;navigator.mediaSession.playbackState='none';
  }
  refresh.current=()=>{
   if(!live.current.track){release();return;}
   if(!element!.paused||activeOwner===live.current.owner)claim();
  };
  refresh.current();
  return()=>{
   element.removeEventListener('play',playing);element.removeEventListener('playing',playing);element.removeEventListener('pause',state);element.removeEventListener('ended',state);element.removeEventListener('error',state);element.removeEventListener('timeupdate',position);element.removeEventListener('ratechange',position);element.removeEventListener('loadedmetadata',metadata);
   document.removeEventListener('visibilitychange',restore);window.removeEventListener('pageshow',restore);window.removeEventListener('orbit-media-focus',focus);
   refresh.current=()=>{};
   release();
  };
 },[options.element,options.owner]);
 useEffect(()=>{refresh.current();},[options.track?.id,options.track?.title,options.track?.artwork]);

}
