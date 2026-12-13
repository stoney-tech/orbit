'use client';
import {useLayoutEffect,useRef,useState,type ReactNode} from 'react';
import {createPortal} from 'react-dom';

export default function ActionMenu({anchor,onClose,children}:{anchor:HTMLElement|null;onClose:()=>void;children:ReactNode}){
 const menu=useRef<HTMLDivElement>(null);
 const close=useRef(onClose);close.current=onClose;
 const [position,setPosition]=useState({left:0,top:0,ready:false});
 useLayoutEffect(()=>{
  const element=menu.current;
  if(!anchor||!element)return;
  const viewport=window.visualViewport;
  const place=()=>{
   const rect=anchor.getBoundingClientRect(),bounds=element.getBoundingClientRect();

   const leftEdge=viewport?.offsetLeft||0,topEdge=viewport?.offsetTop||0;
   const width=viewport?.width||innerWidth,height=viewport?.height||innerHeight;
   const below=rect.bottom+6;
   const top=below+bounds.height>topEdge+height-12?Math.max(topEdge+12,rect.top-bounds.height-6):below;
   setPosition({left:Math.max(leftEdge+12,Math.min(rect.right-bounds.width,leftEdge+width-bounds.width-12)),top,ready:true});
  };
  const outside=(event:PointerEvent)=>{if(event.target instanceof Node&&!element.contains(event.target)&&!anchor.contains(event.target))close.current();};
  const key=(event:KeyboardEvent)=>{if(event.key==='Escape'){close.current();anchor.focus();}};
  const scroll=(event:Event)=>{if(!(event.target instanceof Node)||!element.contains(event.target))close.current();};
  place();
  document.addEventListener('pointerdown',outside,true);
  document.addEventListener('keydown',key);
  window.addEventListener('resize',place);
  window.addEventListener('scroll',scroll,true);
  viewport?.addEventListener('resize',place);
  return ()=>{
   document.removeEventListener('pointerdown',outside,true);
   document.removeEventListener('keydown',key);
   window.removeEventListener('resize',place);
   window.removeEventListener('scroll',scroll,true);
   viewport?.removeEventListener('resize',place);
  };
 },[anchor]);
 return createPortal(<div ref={menu} className="orbit-popover anchored-action-menu" style={{left:position.left,top:position.top,visibility:position.ready?'visible':'hidden'}}>{children}</div>,document.querySelector('.orbit-theme')||document.body);
}
