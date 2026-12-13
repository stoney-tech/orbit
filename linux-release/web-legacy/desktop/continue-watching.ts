import type {CatalogItem} from './catalog-model';
import {nextKnownEpisode,type EpisodeNumber} from './episode-autoplay';

export type ContinueItem=CatalogItem&{nextUp?:boolean};
export type ContinueProgress={position:number;duration:number;updated:number;completed?:boolean};
export function mediaIdentity(item:CatalogItem):string{
 const reference=item.imdbId??item.source?.titleId??item.id.replace(/:\d+:\d+$/,'');
 return `${item.type}:${reference.toLowerCase()}`;
}
export function selectContinueWatching(items:ContinueItem[],episodes:Record<string,EpisodeNumber[]>,dismissed:Record<string,number>={}):ContinueItem[]{
 const latest=new Map<string,ContinueItem>();
 for(const item of items){
  const progress=item.progress as ContinueProgress|undefined;
  if(!progress||!Number.isFinite(progress.position)||!Number.isFinite(progress.duration)||progress.duration<=0||progress.position<5)continue;
  const key=mediaIdentity(item),old=latest.get(key),oldTime=old?.progress?.updated??-1;
  if(progress.updated>oldTime||progress.updated===oldTime&&item.id.localeCompare(old?.id??'')<0)latest.set(key,item);
 }
 const selected:ContinueItem[]=[];
 for(const [key,item] of latest){
  const progress=item.progress as ContinueProgress;
  if((dismissed[key]??0)>=progress.updated)continue;
  // Newer records explicitly track normal EOF. An interrupted episode must
  // remain resumable even when it was stopped near the end. Older records
  // without that flag are treated as complete only at the end.
  const complete=progress.completed===true||(progress.completed===undefined&&progress.position>=progress.duration-1);
  if(!complete){selected.push(item);continue;}
  if(item.type!=='tv'||item.season===undefined||!item.episode)continue;
  const next=nextKnownEpisode(episodes[key]??[],{season:item.season,episode:item.episode});
  if(next)selected.push({...item,season:next.season,episode:next.episode,nextUp:true,progress:{position:0,duration:0,updated:progress.updated}});
 }
 return selected.sort((a,b)=>(b.progress?.updated??0)-(a.progress?.updated??0)||mediaIdentity(a).localeCompare(mediaIdentity(b)));
}
export function uniqueMedia(items:CatalogItem[]):CatalogItem[]{
 const seen=new Set<string>();return items.filter(item=>{const key=mediaIdentity(item);if(seen.has(key))return false;seen.add(key);return true;});
}
