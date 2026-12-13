import {useEffect,useId,useRef,useState,type ReactNode} from 'react';
import {ChevronLeft,ChevronRight} from 'lucide-react';

export default function CatalogStrip({title,children}:{title:string;children:ReactNode}){
 const id=useId();
 const strip=useRef<HTMLDivElement>(null);
 const artworkRow=useRef<HTMLDivElement>(null);
 const [edges,setEdges]=useState({left:false,right:false});
 function measure(){
  const node=strip.current;
  if(!node)return;
  const row=artworkRow.current;
  const poster=node.querySelector<HTMLElement>('.catalog-poster-image');
  if(row&&poster){const image=poster.getBoundingClientRect(),container=row.getBoundingClientRect();row.style.setProperty('--catalog-arrow-top',`${image.top-container.top+image.height/2}px`);}
  const left=node.scrollLeft>2;
  const right=node.scrollWidth-node.clientWidth-node.scrollLeft>2;
  setEdges(previous=>previous.left===left&&previous.right===right?previous:{left,right});
 }
 useEffect(()=>{
  const node=strip.current;
  if(!node)return;
  const observer=new ResizeObserver(measure);
  observer.observe(node);
  const poster=node.querySelector<HTMLElement>('.catalog-poster-image');
  if(poster)observer.observe(poster);
  const frame=requestAnimationFrame(measure);
  return()=>{observer.disconnect();cancelAnimationFrame(frame);};
 },[children]);
 function scroll(direction:number){
  const node=strip.current;
  if(!node)return;
  node.scrollBy({left:direction*node.clientWidth*.84,behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});
 }
 return <section className="center-row" aria-labelledby={id}>
  <div className="catalog-row-heading">
   <h2 id={id}>{title}</h2>
  </div>
  <div className="catalog-row-artwork" ref={artworkRow}>
  {edges.left&&<button className="catalog-side-arrow catalog-side-arrow-left" aria-label={`Scroll ${title} left`} onClick={()=>scroll(-1)}><ChevronLeft aria-hidden/></button>}
  {edges.right&&<button className="catalog-side-arrow catalog-side-arrow-right" aria-label={`Scroll ${title} right`} onClick={()=>scroll(1)}><ChevronRight aria-hidden/></button>}
  <div ref={strip} className="center-strip" onScroll={measure} onKeyDown={event=>{
   if(!['ArrowLeft','ArrowRight'].includes(event.key))return;
   const cards=Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('.center-poster'));
   const index=cards.indexOf(document.activeElement as HTMLButtonElement);
   const next=cards[index+(event.key==='ArrowLeft'?-1:1)];
   if(index<0||!next)return;
   event.preventDefault();next.focus({preventScroll:true});next.scrollIntoView({block:'nearest',inline:'nearest'});
  }}>{children}</div>
  </div>
 </section>;
}
