export type StreamPlaybackLookup = {title:string;originalTitle?:string;year?:number;season?:number;episode?:number};

export function playbackLookup(value:unknown):StreamPlaybackLookup|undefined {
 if (!value || typeof value !== 'object') return;
 const {title,originalTitle,year,season,episode} = value as Record<string,unknown>;
 if (!validTitle(title) || (originalTitle !== undefined && !validTitle(originalTitle))) return;
 if (year !== undefined && !integerInRange(year,1870,2100)) return;
 if ((season !== undefined || episode !== undefined) &&
     (!integerInRange(season,0,999) || !integerInRange(episode,1,9999))) return;
 return {title:title.trim(),...(typeof originalTitle === 'string' ? {originalTitle:originalTitle.trim()} : {}),
  year:year as number|undefined,season:season as number|undefined,episode:episode as number|undefined};
}

function validTitle(value:unknown):value is string {
 return typeof value === 'string' && value.length <= 240 && !!words(value) && !/[\u0000-\u001f\u007f]/.test(value);
}

function integerInRange(value:unknown,min:number,max:number):value is number {
 return typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max;
}

const words = (name:string) => name.normalize('NFKD').replace(/\p{M}/gu,'').toLocaleLowerCase('en').match(/[\p{L}\p{N}]+/gu)?.join(' ') ?? '';
const yearMarker = /^(?:18[7-9]\d|19\d{2}|20\d{2}|2100)$/;
const movieMarker = /(?<!\S)(?:18[7-9]\d|19\d{2}|20\d{2}|2100|4k|2160p|1080p|720p|576p|480p|360p|web[ ]?dl|web[ ]?rip|blu[ ]?ray|b[dr]rip|dvd[ ]?rip|hdtv|remux|hevc|x26[45]|h[ ]?26[45]|av1)(?!\S)/gu;
const episodeMarker = /(?<![\p{L}\p{N}])(?:s(\d{1,3})[ ._-]*e(\d{1,4})|(\d{1,3})x(\d{1,4}))(?![\p{L}\p{N}])/iu;
const seasonMarker = /(?<![\p{L}\p{N}])(?:season[ ._-]*|s)(\d{1,3})(?![\p{L}\p{N}])/iu;
const anotherEpisode = /^(?:[ ._]*-[ ._]*e?|[ ._]+e)\d{1,4}(?!\d|p)/iu;
const standaloneEpisode = /^(?:episode[ ._-]*|e)?(\d{1,4})(?![\p{L}\p{N}])/iu;
const supplementalVideo = /(?:^| )(?:sample|trailer|featurette|extras?)(?: |$)/;
const supplementalFolder = /^(?:samples?|trailers?|featurettes?|extras?|bonus(?: features)?)$/;
const sequelMarker = /\b(?:part|chapter|episode) (?:\d+|[ivxlcdm]+)\b/;
const multiEpisodeMarker = /\bs\d{1,3}(?:\s*e\d{1,4})+\b/;
const editionNames = /\b(?:director s cut|directors cut|extended(?: cut| edition)?|theatrical(?: cut| edition)?|unrated|uncut|special edition|final cut|alternate cut)\b/gu;

function releaseName(filename:string) {
 return filename.replace(/\.(?:mp4|m4v|mov|webm|mkv|avi)$/i,'')
  .replace(/^\s*(?:\[[^\]]{1,60}\]\s*)+/,tags => supplementalVideo.test(words(tags)) ? tags : '');
}

function canonicalTitle(value:string) {
 return value.replace(/^(?:the|a|an) (?=[^ ]+ [^ ]+)/,'');
}

function titleTargets(lookup:StreamPlaybackLookup) {
 return [canonicalTitle(words(lookup.title)),...(lookup.originalTitle ? [canonicalTitle(words(lookup.originalTitle))] : [])];
}

function seriesPrefix(prefix:string,targets:string[],year?:number) {
 if (targets.includes(canonicalTitle(prefix))) return true;
 const tail = prefix.lastIndexOf(' ');
 if (tail < 0) return false;
 const releaseYear = prefix.slice(tail + 1);
 return yearMarker.test(releaseYear) && (!year || Number(releaseYear) === year) &&
  targets.includes(canonicalTitle(prefix.slice(0,tail)));
}

export function torBoxPlaybackEdition(filename:string,collection:string,lookup:StreamPlaybackLookup) {
 const targets = titleTargets(lookup);
 const edition = (name:string) => {
  const normalized = canonicalTitle(words(releaseName(name)));
  if (targets.includes(normalized)) return [];
  const title = targets.find(target => normalized.startsWith(target+' '));
  return [...(title ? normalized.slice(title.length+1) : normalized).matchAll(editionNames)]
   .map(match => match[0].split(' ')[0].replace(/^directors$/,'director'));
 };
 return [...new Set([...(edition(filename)),...edition(collection)])].sort().join(':');
}

function movieMatch(name:string,targets:string[],year?:number) {
 const normalized = words(name);
 if (targets.includes(canonicalTitle(normalized))) return 1;
 for (const match of normalized.matchAll(movieMarker)) {
  const prefix = canonicalTitle(normalized.slice(0,match.index).trim());
  if (!targets.includes(prefix) && !targets.includes(prefix.replace(editionNames,'').trim())) continue;
  const suffix = normalized.slice(match.index);
  if (supplementalVideo.test(suffix) || sequelMarker.test(suffix) || episodeMarker.test(suffix) ||
      seasonMarker.test(suffix) || multiEpisodeMarker.test(suffix)) return 0;
  const releaseYear = suffix.split(' ').find(value => yearMarker.test(value));
  if (!releaseYear) return 1;
  return !year || Number(releaseYear) === year ? 3 : -1;
 }
 return 0;
}

function movieTargets(lookup:StreamPlaybackLookup) {
 const targets = titleTargets(lookup);
 const subtitles = lookup.year ? [lookup.title,lookup.originalTitle].flatMap(title => {
  const suffix = title?.split(/[:：]/).slice(1).join(':');
  const subtitle = suffix ? canonicalTitle(words(suffix)) : '';
  return subtitle.split(' ').length >= 4 ? [subtitle] : [];
 }) : [];
 return (name:string) => {
  const match = movieMatch(name,targets,lookup.year);
  if (match || !subtitles.length) return match;
  const shortMatch = movieMatch(name,subtitles,lookup.year);
  return shortMatch === 3 ? 2 : shortMatch < 0 ? -1 : 0;
 };
}

// The Linux resolver uses the exact title prefix, year and episode markers
// before requesting a TorBox link. Apply those checks to the user's files.
export function torBoxPlaybackMatch(filename:string,collection:string,lookup:StreamPlaybackLookup,onlyVideo=false) {
 const components = filename.split(/[\\/]/);
 const name = releaseName(components.pop() ?? '');
 const folders = [collection,...components].map(releaseName);
 const targets = titleTargets(lookup);
 if (components.some(folder => supplementalFolder.test(words(folder)))) return 0;
 if (lookup.episode !== undefined) {
  const match = episodeMarker.exec(name);
  const short = match ? undefined : standaloneEpisode.exec(name);
  if ((!match && !short) || Number(match?.[2] ?? match?.[4] ?? short?.[1]) !== lookup.episode) return 0;
  if (match && Number(match[1] ?? match[3]) !== lookup.season) return 0;
  const marker = match ?? short!;
  const suffix = name.slice(marker.index + marker[0].length);
  if (episodeMarker.test(suffix) || anotherEpisode.test(suffix) || supplementalVideo.test(words(suffix))) return 0;
  const prefix = words(name.slice(0,marker.index));
  if (match && seriesPrefix(prefix,targets,lookup.year)) return 3;
  if (prefix) return 0;
  const namedSeason = folders.some(folder => {
   const group = seasonMarker.exec(folder) ?? episodeMarker.exec(folder);
   return group && Number(group[1] ?? group[3]) === lookup.season &&
    seriesPrefix(words(folder.slice(0,group.index)),targets,lookup.year);
  });
  const separateFolders = folders.some(folder => seriesPrefix(words(folder),targets,lookup.year)) &&
   folders.some(folder => {
    const group = seasonMarker.exec(folder);
    return group?.index === 0 && Number(group[1]) === lookup.season;
   });
  return namedSeason || separateFolders ? 2 : 0;
 }
 const matchMovie = movieTargets(lookup);
 const confidence = matchMovie(name);
 if (confidence === 3) return 3;
 if (confidence < 0) return 0;
 const folderConfidence = folders.map(matchMovie);
 const verifiedFolder = folderConfidence.some(score => score >= 2);
 if (folderConfidence.includes(-1) && !verifiedFolder) return 0;
 if (confidence) return verifiedFolder ? 2 : confidence;
 if (!onlyVideo || !/^(?:movie|feature|main|video)(?: \d(?:\d)?)?$/.test(words(name))) return 0;
 return verifiedFolder ? 2 : folderConfidence.includes(1) ? 1 : 0;
}

const technicalReleaseTag = /(?:^|[ ._[(])(?:4k|[0-9]{3,4}p|web[ ._-]?dl|web[ ._-]?rip|blu[ ._-]?ray|b[dr]rip|dvd[ ._-]?rip|hdtv|remux|hevc|(?:x|h[. _-]?)26[45]|av1)(?=$|[ ._\-\])])/i;
const filenameYear = /(?:^|[ ._[(])((?:18[7-9]\d|19\d{2}|20\d{2}|2100))(?=$|[ ._\-\])])/g;
const displayFileTitle = (value:string) => value.replace(/[._]/g,' ').replace(/[\s[(\-]+$/u,'').replace(/\s+/g,' ').trim();

export function describeTorBoxFile(filename:string) {
 const base = filename.split(/[\\/]/).at(-1) ?? filename;
 const name = releaseName(base).trim();
 const format = base.match(/\.([a-z0-9]{2,6})$/i)?.[1]?.toUpperCase();
 const marker = episodeMarker.exec(name);
 if (marker) {
  const suffix = name.slice(marker.index + marker[0].length);
  const prefix = displayFileTitle(name.slice(0,marker.index));
  const season = Number(marker[1] ?? marker[3]);
  const episode = Number(marker[2] ?? marker[4]);
  if (prefix && episode > 0 && !episodeMarker.test(suffix) && !anotherEpisode.test(suffix) &&
      !supplementalVideo.test(words(name))) {
   const year = /\((\d{4})\)$/.exec(prefix);
   return {title:year && yearMarker.test(year[1]) ? prefix.slice(0,year.index).trim() : prefix,
    format,kind:'tv' as const,season,episode,year:year && yearMarker.test(year[1]) ? Number(year[1]) : undefined};
  }
  return {title:displayFileTitle(name) || base,format};
 }
 const release = technicalReleaseTag.exec(name);
 const head = name.slice(0,release?.index ?? name.length).trim();
 const years = [...head.matchAll(filenameYear)];
 const year = years.at(-1);
 const afterYear = year ? words(head.slice(year.index + year[0].length)).replace(editionNames,'').trim() : '';
 const bareTitle = year && year.index > 0 && !afterYear ? displayFileTitle(head.slice(0,year.index)) : '';
 const title = bareTitle ? bareTitle.replace(editionNames,'').trim() || bareTitle : displayFileTitle(head) || displayFileTitle(name) || base;
 if (bareTitle && !supplementalVideo.test(words(name)) && !seasonMarker.test(name)) {
  return {title,format,kind:'movie' as const,year:Number(year![1])};
 }
 return {title,format};
}
