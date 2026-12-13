export const pluginApiVersion = 1;
export const capabilities = ['authenticate','test','browse','search','metadata','resolve','report-progress',
  'subtitles','download','live-tv','program-guide','remote-play'] as const;
export type Capability = typeof capabilities[number];
export const permissions = ['local-library','configured-server','plugin-credentials','playback-progress',
  'stream-origins','remote-control'] as const;
export type Permission = typeof permissions[number];
export const platforms = ['android','linux','windows','ios','ipados','tvos','web'] as const;
export type Platform = typeof platforms[number];
export const categories = ['library','media-server','media-provider','metadata','subtitles','live-tv',
  'synchronization','download'] as const;
export const mediaKinds = ['movie','series','season','episode','song','album','artist','playlist','channel','recording','folder'] as const;
export type MediaKind = typeof mediaKinds[number];
export type PluginState = 'installed'|'disabled'|'initializing'|'ready'|'active'|'suspended'|'error'|'incompatible';
export type ConfigField = {key:string;label:string;kind:'text'|'url'|'secret';required:boolean};
export type Manifest = {
  id:string; name:string; description:string; version:string; author:string; website:string;
  license:string; minimumOrbitVersion:string; apiVersion:number; platforms:Platform[];
  category:typeof categories[number]; icon:string; capabilities:Capability[]; permissions:Permission[];
  dependencies:string[]; configuration:ConfigField[];
  updates:{channel:'application'|'repository'}; integrity:{kind:'bundled'|'signed'};
};
export type ExternalIds = Partial<Record<'imdb'|'tmdb'|'tvdb'|'musicbrainz', string>>;
export interface MediaRecord {
  key:string; title:string; kind:MediaKind; year?:number; description?:string; runtimeMs?:number;
  ids?:ExternalIds; parentKey?:string; edition?:string; season?:number; episode?:number;
  positionMs?:number; playable?:boolean; library?:string; artist?:string; poster?:string; backdrop?:string;
  programs?:ProgramSlot[];
}
export interface ProgramSlot { title:string; start:number; end:number; description?:string; }
export interface BrowseRequest { connection?:string; library?:string; text?:string; offset?:number; limit?:number; }
export interface MediaPage { items:MediaRecord[]; next?:number; }
export type PlaybackMethod = 'DirectPlay'|'DirectStream'|'Transcode';
export interface PlaybackSource {
  method:PlaybackMethod; label:string; url:URL; fetch?:typeof fetch;
  resumeMs?:number; session?:string; sourceId?:string; durationMs?:number;
}
export interface ProviderAdapter {
  test?(connection:string, signal:AbortSignal):Promise<void>;
  browse?(query:BrowseRequest, signal:AbortSignal):Promise<MediaPage>;
  search?(query:BrowseRequest, signal:AbortSignal):Promise<MediaPage>;
  metadata?(connection:string, key:string, signal:AbortSignal):Promise<MediaRecord>;
  resolve?(connection:string,key:string,options:{method?:PlaybackMethod;positionMs?:number},signal:AbortSignal):Promise<PlaybackSource>;
  remotePlay?(connection:string,key:string,signal:AbortSignal):Promise<void>;
  progress?(connection:string,key:string,source:PlaybackSource,event:'start'|'progress'|'stop',positionMs:number,
    paused:boolean,signal:AbortSignal):Promise<void>;
  shutdown?():void;
}
export type PluginErrorCode = 'invalid'|'incompatible'|'disabled'|'permission'|'offline'|'authentication'|
  'unavailable'|'response'|'timeout'|'cancelled'|'unsupported'|'rate-limit';
export class PluginError extends Error {
  constructor(readonly code:PluginErrorCode,message:string) { super(message); this.name='PluginError'; }
}

const idPattern=/^[a-z][a-z0-9]*(?:[.-][a-z0-9]+){1,5}$/;
const versionPattern=/^(?:0|[1-9]\d{0,5})\.(?:0|[1-9]\d{0,5})\.(?:0|[1-9]\d{0,5})$/;
const cleanText=(value:unknown,max:number):value is string => typeof value==='string'&&
  value.trim().length>0&&value.length<=max&&!/[\u0000-\u001f\u007f]/.test(value);
const isObject=(value:unknown):value is Record<string,unknown> => Boolean(value&&typeof value==='object'&&!Array.isArray(value));

export function compareVersions(a:string,b:string) {
  const parts=(version:string)=>version.split('-',1)[0].split('.').map(Number);
  const left=parts(a),right=parts(b);
  return left[0]-right[0]||left[1]-right[1]||left[2]-right[2]||0;
}

export function readManifest(input:unknown):Manifest {
  const invalid=()=>new PluginError('invalid','This plugin has an invalid manifest.');
  const list=(values:unknown,allowed:readonly string[],max=allowed.length) => Array.isArray(values)&&values.length<=max&&
    new Set(values).size===values.length&&values.every(value=>allowed.includes(value));
  if(!isObject(input)||!cleanText(input.id,90)||!idPattern.test(input.id)||
    !cleanText(input.name,100)||!cleanText(input.description,500)||!cleanText(input.author,100)||
    !cleanText(input.version,30)||!versionPattern.test(input.version)||!cleanText(input.minimumOrbitVersion,30)||
    !versionPattern.test(input.minimumOrbitVersion)||!cleanText(input.license,120)||
    !cleanText(input.icon,40)||!/^[a-z-]+$/.test(input.icon)||!Number.isSafeInteger(input.apiVersion)||
    !list(input.platforms,platforms)||!(input.platforms as unknown[]).length||
    !categories.includes(input.category as Manifest['category'])||!list(input.capabilities,capabilities)||
    !list(input.permissions,permissions)||!Array.isArray(input.dependencies)||input.dependencies.length>10||
    new Set(input.dependencies).size!==input.dependencies.length||
    input.dependencies.some(dep=>typeof dep!=='string'||dep===input.id||!idPattern.test(dep))) throw invalid();
  const website=cleanText(input.website,300)?URL.parse(input.website):null;
  if(website?.protocol!=='https:'||website.username||website.password)throw invalid();
  if(!Array.isArray(input.configuration)||input.configuration.length>15||
    input.configuration.some(field=>!isObject(field)||!cleanText(field.key,40)||!/^[a-z][a-zA-Z0-9]*$/.test(field.key)||
    !cleanText(field.label,80)||!['text','url','secret'].includes(String(field.kind))||typeof field.required!=='boolean')||
    new Set(input.configuration.map(field=>field.key)).size!==input.configuration.length)throw invalid();
  if(!isObject(input.updates)||!isObject(input.integrity)||
    !((input.updates.channel==='application'&&input.integrity.kind==='bundled')||
    (input.updates.channel==='repository'&&input.integrity.kind==='signed')))throw invalid();
  if(input.configuration.some(field=>field.kind==='secret')&&!(input.permissions as string[]).includes('plugin-credentials'))
    throw invalid();
  return input as unknown as Manifest;
}

export function compatibility(m:Manifest,platform:Platform,orbitVersion:string) {
  if(m.apiVersion!==pluginApiVersion) return 'This plugin needs a different Orbit plugin API version.';
  if(!m.platforms.includes(platform)) return 'This plugin does not support this platform.';
  if(compareVersions(orbitVersion,m.minimumOrbitVersion)<0) return 'This plugin needs a newer version of Orbit.';
}

export function cleanMedia(row:unknown):MediaRecord|undefined {
  if(!isObject(row)||!cleanText(row.key,250)||!cleanText(row.title,512)||
    !mediaKinds.includes(row.kind as MediaKind)) return;
  const result:MediaRecord={key:row.key,title:row.title,kind:row.kind as MediaKind};
  if(isObject(row.ids)){
    const ids:ExternalIds={};
    if(typeof row.ids.imdb==='string'&&/^tt\d{7,12}$/i.test(row.ids.imdb))ids.imdb=row.ids.imdb.toLowerCase();
    for(const key of ['tmdb','tvdb'] as const){
      if(typeof row.ids[key]==='string'&&/^[1-9]\d{0,12}$/.test(row.ids[key]))ids[key]=row.ids[key];
    }
    if(typeof row.ids.musicbrainz==='string'&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(row.ids.musicbrainz))
      ids.musicbrainz=row.ids.musicbrainz.toLowerCase();
    if(Object.keys(ids).length)result.ids=ids;
  }
  for(const key of ['description','artist','parentKey','edition','library'] as const)
    if(typeof row[key]==='string'&&row[key].trim())result[key]=row[key].trim().slice(0,key==='description'?6000:250);
  for(const key of ['year','runtimeMs','positionMs','season','episode'] as const)
    if(typeof row[key]==='number'&&Number.isSafeInteger(row[key])&&row[key]>=0)result[key]=row[key];
  if(typeof row.playable==='boolean')result.playable=row.playable;
  for(const key of ['poster','backdrop'] as const)
    if(typeof row[key]==='string'&&/^orbit-local:\/\/plugin-image\/[a-zA-Z0-9_/-]{5,300}$/.test(row[key]))result[key]=row[key];
  if(Array.isArray(row.programs))result.programs=row.programs.slice(0,2).flatMap(candidate=>{
    if(!isObject(candidate)||!cleanText(candidate.title,160)||typeof candidate.start!=='number'||
      typeof candidate.end!=='number'||!Number.isSafeInteger(candidate.start)||!Number.isSafeInteger(candidate.end)||
      candidate.end<=candidate.start)return [];
    return [{title:candidate.title,start:candidate.start,end:candidate.end,
      description:typeof candidate.description==='string'?candidate.description.slice(0,500):undefined}];
  });
  return result;
}

export function mediaIdentity(record:MediaRecord,origin:string) {
  // Provider IDs identify catalogue items. A file or a named edition keeps its own identity.
  const matchable=['movie','series','episode','album','artist','song'].includes(record.kind);
  const preferred=record.ids?.imdb?['imdb',record.ids.imdb]:record.ids?.tmdb?['tmdb',record.ids.tmdb]:
    record.ids?.tvdb?['tvdb',record.ids.tvdb]:record.ids?.musicbrainz?['musicbrainz',record.ids.musicbrainz]:null;
  if(!matchable||!preferred||record.edition) return JSON.stringify([origin,record.key]);
  return JSON.stringify([record.kind,...preferred]);
}
