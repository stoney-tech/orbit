import {useEffect,useId,useRef,useState} from 'react';
import {ExternalLink} from 'lucide-react';
import {native} from './bridge';
import {readStreamFeeds,readStreamSitePages} from './user-sites';
import type {CatalogItem} from './catalog-model';

type Link={site:string;kind:'provider'|'video'|'hls';url:string};
export type LinkTitle={item:CatalogItem;season?:number;episode?:number};

export default function CatalogLinks({title,onClose}:{title:LinkTitle;onClose:()=>void}){
 const {item}=title;
 const name=item.series??item.title;
 const heading=useId();
 const dialog=useRef<HTMLDialogElement>(null);
 const [season,setSeason]=useState(String(title.season??item.season??1));
 const [episode,setEpisode]=useState(String(title.episode??item.episode??1));
 const [results,setResults]=useState<Link[]>([]),[status,setStatus]=useState(''),[opening,setOpening]=useState(false);

 useEffect(()=>{
  dialog.current?.showModal();
 },[]);
 useEffect(()=>{
  setResults([]);
  if(!item.imdbId){setStatus('This title needs an IMDb reference to search links.');return;}
  const s=item.type==='tv'?Number(season):0,e=item.type==='tv'?Number(episode):0;
  if(item.type==='tv'&&(!season.trim()||!episode.trim()||!Number.isInteger(s)||s<0||s>500||!Number.isInteger(e)||e<1||e>5000)){
   setStatus('Enter a valid season and episode.');return;
  }
  setStatus('Looking up links…');
  let active=true;
  const timer=window.setTimeout(()=>{
   void native().entertainment('catalog-links',{
    feeds:readStreamFeeds(),sites:readStreamSitePages(),id:item.imdbId,localId:item.id,query:name.slice(0,300),season:s,episode:e
   }).then((links:Link[])=>{
    if(!active)return;
    setResults(links);
    setStatus(links.length?'':'No matching links found for this selection.');
   }).catch(()=>{
    if(active)setStatus('Could not look up links.');
   });
  },250);
  return()=>{active=false;window.clearTimeout(timer);};
 },[item.id,item.imdbId,item.type,name,season,episode]);

 async function open(url:string){
  setOpening(true);
  try{
   await native().entertainment('browser',{url});
   dialog.current?.close();
  }catch(error){setStatus((error as Error).message);setOpening(false);}
 }

 return <dialog ref={dialog} className="catalog-links-dialog" aria-labelledby={heading} onClose={onClose}>
  <header><h2 id={heading}>Links for {name}</h2><button autoFocus onClick={()=>dialog.current?.close()}>Close</button></header>
  {item.type==='tv'&&<div className="center-tabs catalog-site-search">
   <label>Season <input type="number" min="0" max="500" value={season} onChange={event=>{setResults([]);setSeason(event.target.value);}}/></label>
   <label>Episode <input type="number" min="1" max="5000" value={episode} onChange={event=>{setResults([]);setEpisode(event.target.value);}}/></label>
  </div>}
  {!!status&&<p role="status">{status}</p>}
  {!!results.length&&<ol className="catalog-links-results">
   {results.slice(0,12).map((link,index)=>{
    const address=new URL(link.url);
    const kind=link.kind==='provider'?'Provider page':link.kind==='hls'?'HLS playlist':'Direct video';
    return <li key={link.url}><button disabled={opening} onClick={()=>void open(link.url)}>
     <span className="catalog-link-number" aria-hidden="true">{index+1}</span><span className="catalog-link-text"><strong>{link.site} · {kind}</strong><small>{address.hostname}{address.pathname}</small></span><ExternalLink aria-hidden size={18}/>
    </button></li>;
   })}
  </ol>}
 </dialog>;
}
