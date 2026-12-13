'use client';

import {useEffect,useState,type RefObject} from 'react';

type WebKitMode = 'inline'|'fullscreen'|'picture-in-picture';
type PresentationDocument = Document & {
 webkitFullscreenEnabled?:boolean;
 webkitFullscreenElement?:Element|null;
 webkitExitFullscreen?:()=>void|Promise<void>;
};
type PresentationStage = HTMLElement & {webkitRequestFullscreen?:()=>void|Promise<void>};
type PresentationVideo = HTMLVideoElement & {
 webkitSupportsFullscreen?:boolean;
 webkitDisplayingFullscreen?:boolean;
 webkitEnterFullscreen?:()=>void;
 webkitExitFullscreen?:()=>void;
 webkitPresentationMode?:WebKitMode;
 webkitSupportsPresentationMode?:(mode:WebKitMode)=>boolean;
 webkitSetPresentationMode?:(mode:WebKitMode)=>void;
};

function fullscreenMethod(stage:PresentationStage,player:PresentationVideo) {
 const owner:PresentationDocument=stage.ownerDocument;
 if (owner.fullscreenEnabled && typeof stage.requestFullscreen === 'function' && typeof owner.exitFullscreen === 'function') return 'standard';
 if (owner.webkitFullscreenEnabled && typeof stage.webkitRequestFullscreen === 'function' &&
     typeof owner.webkitExitFullscreen === 'function') return 'webkit';
 if (player.readyState >= player.HAVE_METADATA && player.webkitSupportsFullscreen !== false &&
     typeof player.webkitEnterFullscreen === 'function') return 'video';
}

function pipMethod(player:PresentationVideo) {
 if (player.disablePictureInPicture || player.readyState < player.HAVE_METADATA || !player.videoWidth) return;
 const owner=player.ownerDocument;
 if (owner.pictureInPictureEnabled && typeof player.requestPictureInPicture === 'function' &&
     typeof owner.exitPictureInPicture === 'function') return 'standard';
 if (typeof player.webkitSetPresentationMode === 'function' && player.webkitSupportsPresentationMode?.('picture-in-picture')) return 'webkit';
}

export function isPictureInPicture(player:PresentationVideo) {
 return player.ownerDocument.pictureInPictureElement === player || player.webkitPresentationMode === 'picture-in-picture';
}

function nativeFullscreen(player:PresentationVideo) {
 return player.webkitPresentationMode === 'fullscreen' || player.webkitDisplayingFullscreen === true;
}

const initialState={fullscreen:false,fullscreenSupported:false,pictureInPicture:false,pipSupported:false};

export function useVideoPresentation(stageRef:RefObject<HTMLElement|null>,videoRef:RefObject<HTMLVideoElement|null>) {
 const [state,setState]=useState(initialState);

 useEffect(()=>{
  const stage=stageRef.current as PresentationStage|null;
  const player=videoRef.current as PresentationVideo|null;
  if (!stage || !player) return;
  const owner:PresentationDocument=stage.ownerDocument;
  function sync() {
   if (!stage || !player) return;
   setState({
    fullscreen:owner.fullscreenElement === stage || owner.webkitFullscreenElement === stage || nativeFullscreen(player),
    fullscreenSupported:Boolean(fullscreenMethod(stage,player)),
    pictureInPicture:isPictureInPicture(player),
    pipSupported:Boolean(pipMethod(player)),
   });
  }
  const documentEvents=['fullscreenchange','webkitfullscreenchange'];
  const videoEvents=['loadedmetadata','resize','emptied','webkitbeginfullscreen','webkitendfullscreen',
   'webkitpresentationmodechanged','enterpictureinpicture','leavepictureinpicture'];
  sync();
  for (const event of documentEvents) owner.addEventListener(event,sync);
  for (const event of videoEvents) player.addEventListener(event,sync);
  return ()=>{
   for (const event of documentEvents) owner.removeEventListener(event,sync);
   for (const event of videoEvents) player.removeEventListener(event,sync);
  };
 },[stageRef,videoRef]);

 async function toggleFullscreen() {
  const stage=stageRef.current as PresentationStage|null;
  const player=videoRef.current as PresentationVideo|null;
  if (!stage || !player) return false;
  const owner:PresentationDocument=stage.ownerDocument;
  try {
   if (owner.fullscreenElement === stage) await owner.exitFullscreen();
   else if (owner.webkitFullscreenElement === stage) await owner.webkitExitFullscreen?.();
   else if (nativeFullscreen(player)) {
    if (player.webkitExitFullscreen) player.webkitExitFullscreen();
    else if (player.webkitSetPresentationMode) player.webkitSetPresentationMode('inline');
    else return false;
   }
   else {
    const method=fullscreenMethod(stage,player);
    if (method === 'standard') await stage.requestFullscreen();
    else if (method === 'webkit') await stage.webkitRequestFullscreen?.();
    else if (method === 'video') player.webkitEnterFullscreen?.();
    else return false;
   }
   return true;
  } catch {return false;}
 }

 async function togglePictureInPicture() {
  const player=videoRef.current as PresentationVideo|null;
  if (!player) return false;
  const owner=player.ownerDocument;
  try {
   if (owner.pictureInPictureElement === player) await owner.exitPictureInPicture();
   else if (player.webkitPresentationMode === 'picture-in-picture') player.webkitSetPresentationMode?.('inline');
   else {
    const method=pipMethod(player);
    if (method === 'standard') await player.requestPictureInPicture();
    else if (method === 'webkit') player.webkitSetPresentationMode?.('picture-in-picture');
    else return false;
   }
   return true;
  } catch {return false;}
 }

 return {...state,toggleFullscreen,togglePictureInPicture};
}
