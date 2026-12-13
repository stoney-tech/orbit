export type EpisodeNumber={season:number;episode:number};
export type EpisodeProgress=EpisodeNumber&{position:number;duration:number;updated:number};
export const watchedEnough=(progress?:{position:number;duration:number}|null)=>!!progress&&Number.isFinite(progress.position)&&Number.isFinite(progress.duration)&&progress.duration>0&&progress.position>=progress.duration*.8;
export function completedEpisode<T extends {position:number;duration:number;updated:number;completed?:boolean}>(progress:T|undefined,now:number):T|undefined{
 if(!watchedEnough(progress))return undefined;
 return {...progress!,completed:true,updated:now};
}
export function nextKnownEpisode<T extends EpisodeNumber>(entries:T[],current:EpisodeNumber):T|undefined{
 return entries.filter(entry=>entry.episode>0&&(entry.season>current.season||(entry.season===current.season&&entry.episode>current.episode)))
  .sort((a,b)=>a.season-b.season||a.episode-b.episode)[0];
}
export function latestEpisode<T extends EpisodeProgress>(entries:T[]):T|undefined{
 return entries.filter(entry=>entry.episode>0&&entry.season>=0).sort((a,b)=>b.updated-a.updated)[0];
}
