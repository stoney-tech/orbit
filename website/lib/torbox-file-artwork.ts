import {imagePath,titleKey,titleRelevance,type StreamTitle} from './stream-catalog';
import {describeTorBoxFile,torBoxPlaybackMatch} from './stream-playback-lookup';

export type TorBoxFileDescription = ReturnType<typeof describeTorBoxFile>;

/** Attach artwork only when the name and other available identifiers agree on one catalogue title. */
export function torBoxArtworkMatch(filename:string,file:TorBoxFileDescription,results:readonly StreamTitle[]) {
 if (!file.kind || !file.title) return;
 const matching = new Map<string,StreamTitle>();
 for (const candidate of results) {
  if (!candidate || candidate.type !== file.kind || !Number.isSafeInteger(candidate.id) ||
      typeof candidate.title !== 'string' || (file.year !== undefined && candidate.year !== file.year)) continue;
  const aliases = [candidate.title,candidate.originalTitle];
  if (!aliases.some(title => typeof title === 'string' && titleRelevance(title,file.title) === 3)) continue;
  if (torBoxPlaybackMatch(filename,'',{title:candidate.title,originalTitle:candidate.originalTitle,
   year:file.year,season:file.season,episode:file.episode}) < (file.kind === 'tv' && file.year === undefined ? 1 : 3)) continue;
  matching.set(titleKey(candidate),candidate);
 }
 if (matching.size !== 1) return;
 const candidate = matching.values().next().value!;
 const poster = imagePath(candidate.poster);
 return {title:candidate.title,poster:poster ? 'https://image.tmdb.org/t/p/w185' + poster : undefined};
}
