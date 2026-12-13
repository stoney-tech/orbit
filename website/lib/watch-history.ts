import {parseStreamEpisode,streamItemCompleted,type StreamHistoryItem} from './stream-history';

export type WatchHistoryItem = StreamHistoryItem & {title:string};
export type WatchHistoryFilter = 'all' | 'in-progress' | 'completed';

export function watchHistory(items:readonly WatchHistoryItem[], filter:WatchHistoryFilter = 'all') {
 return items.filter(item => Number.isFinite(item.position) && item.position > 0)
  .sort((a,b) => (Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0) || a.id.localeCompare(b.id))
  .flatMap(item => {
   const completed = Number.isFinite(item.duration) && streamItemCompleted(item);
   if ((filter === 'completed' && !completed) || (filter === 'in-progress' && completed)) return [];
   return [{
    id:item.id,
    title:item.title.trim() || 'Untitled video',
    position:item.position,
    duration:Number.isFinite(item.duration) && item.duration > 0 ? item.duration : undefined,
    episode:parseStreamEpisode(item.catalogKey),
    completed,
    updatedAt:item.updatedAt,
   }];
  });
}
