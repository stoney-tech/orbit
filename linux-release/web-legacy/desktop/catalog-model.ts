export type StreamSource={
 id:string;titleId:string;title:string;kind:'video'|'hls'|'provider';season:number;episode:number;
 position:number;duration:number;updated:number;
};
export type CatalogItem={
 id:string;title:string;nextUp?:boolean;originalTitle?:string;titleSource?:string;posterSource?:string;source?:StreamSource;external?:boolean;watched?:boolean;usRank?:number;chartWeek?:string;type:'movie'|'tv';favorite:boolean;added?:number;poster?:string;
 description?:string;genres?:string[];year?:number;runtime?:number;director?:string;cast?:string[];
 imdbId?:string;rating?:number;votes?:number;popularity?:number;attribution?:string;ratingSource?:string;releaseDate?:string;
 series?:string;season?:number;episode?:number;progress?:{position:number;duration:number;updated:number};
};
export const unfinished=(item:CatalogItem)=>!!item.progress&&item.progress.position>=5&&item.progress.position<item.progress.duration-10;

export function recommend(items:CatalogItem[],personalize:boolean,reference?:CatalogItem){
 const history=reference?[reference]:personalize?items.filter(item=>item.favorite||item.watched||(item.progress?.position??0)>30):[];
 const count=new Map<string,number>();
 for(const item of history)for(const genre of item.genres??[])count.set(genre,(count.get(genre)??0)+1);
 function score(item:CatalogItem){
  const votes=item.votes??0;
  const quality=((item.rating??6.5)*votes+6.5*2000)/(votes+2000);
  const affinity=(item.genres??[]).reduce((sum,genre)=>sum+Math.log1p(count.get(genre)??0),0);
  const overlap=reference?.cast?.filter(actor=>item.cast?.includes(actor)).length??0;
  const fresh=item.year?Math.max(0,1-Math.abs(new Date().getFullYear()-item.year)/30):0;
  const directorMatch=reference?.director&&reference.director===item.director?0.5:0;
  const streamingBoost=item.usRank?1.2*(11-item.usRank)/10:0;
  return quality+streamingBoost+.2*Math.log1p(votes)+.12*Math.log1p(item.popularity??0)+.5*affinity+.3*overlap+directorMatch+.2*fresh;
 }
 return items.filter(item=>item.id!==reference?.id&&(!personalize||!item.watched)).map(item=>({item,rank:score(item)}))
  .sort((a,b)=>b.rank-a.rank||a.item.title.localeCompare(b.item.title)).map(entry=>entry.item);
}

export function newTitles(items:CatalogItem[],now=new Date()){
 const thisYear=now.getFullYear();
 const recent=now.getTime()-90*86400000;
 function releaseTime(item:CatalogItem){
  const raw=item.releaseDate?Date.parse(item.releaseDate):NaN;
  if(Number.isFinite(raw))return raw<=now.getTime()?raw:0;
  if(item.year&&item.year>=thisYear-1&&item.year<=thisYear)return new Date(item.year,0,1).getTime();
  return 0;
 }
 return items.map(item=>({item,release:releaseTime(item),added:!item.external&&item.added&&item.added>=recent?item.added:0}))
  .filter(entry=>entry.release>=new Date(thisYear-1,0,1).getTime()||entry.added>0)
  .sort((a,b)=>Math.max(b.release,b.added)-Math.max(a.release,a.added)||(b.item.votes??0)-(a.item.votes??0)||a.item.title.localeCompare(b.item.title))
  .map(entry=>entry.item);
}
