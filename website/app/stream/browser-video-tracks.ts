import type {MediaPlayerClass,TextTrackInfo} from 'dashjs';
import type Hls from 'hls.js';

export type TrackKind = 'audio'|'subtitles';
type TrackDescription = {label:string; language:string};
export type TrackOption = TrackDescription & {value:number};
export type TrackControl = {options:TrackOption[]; current:number; select:(value:number)=>void};
type TrackControls = Record<TrackKind,TrackControl|undefined>;

export const playbackSpeeds = [0.5,0.75,1,1.25,1.5,1.75,2];
export const playbackPreferenceKey = 'orbit-stream-playback';
export type PlaybackPreferences = {
 speed:number;
 audio?:TrackDescription;
 subtitles?:TrackDescription;
 captionsEnabled?:boolean;
};

function canonicalLanguage(value:string) {
 if (!value) return '';
 try {return Intl.getCanonicalLocales(value)[0].toLowerCase();} catch {return value.toLowerCase();}
}

export function trackLabel(option:TrackOption) {
 let language = option.language;
 try {
  if (language) language = new Intl.DisplayNames(undefined,{type:'language'}).of(language) || language;
 } catch {}
 if (!option.label || /^audio_\d+$/.test(option.label)) return language || `Track ${option.value+1}`;
 return language && !option.label.toLowerCase().includes(language.toLowerCase()) ? `${option.label} · ${language}` : option.label;
}

const clean = (value:unknown) => typeof value === 'string' ? value.trim().slice(0,100) : '';

export function readPlaybackPreferences(storage:Storage):PlaybackPreferences {
 try {
  const value = JSON.parse(storage.getItem(playbackPreferenceKey) || '{}') as Partial<PlaybackPreferences>;
  function description(track:unknown) {
   if (!track || typeof track !== 'object') return undefined;
   const {label,language} = track as Partial<TrackDescription>;
   return {label:clean(label),language:clean(language)};
  }
  return {
   speed:typeof value?.speed === 'number' && playbackSpeeds.includes(value.speed) ? value.speed : 1,
   audio:description(value?.audio),
   subtitles:description(value?.subtitles),
   captionsEnabled:typeof value?.captionsEnabled === 'boolean' ? value.captionsEnabled : undefined,
  };
 } catch {
  return {speed:1};
 }
}

export function trackPreference(option:TrackOption):TrackDescription {
 return {label:option.label,language:option.language};
}

export function preferredTrack(options:TrackOption[],target?:TrackDescription) {
 if (!target) return undefined;
 const language = canonicalLanguage(target.language);
 const label = target.label.toLowerCase();
 const exact = options.filter(option => canonicalLanguage(option.language) === language && option.label.toLowerCase() === label);
 if (exact.length === 1 || !language) return exact.length === 1 ? exact[0] : undefined;
 const base = language.split('-')[0];
 const compatible = options.filter(option => canonicalLanguage(option.language).split('-')[0] === base);
 return compatible.length === 1 ? compatible[0] : undefined;
}

function option(index:number,label:unknown,language:unknown):TrackOption {
 return {value:index,label:clean(label),language:clean(language)};
}

type AudioTrackList = EventTarget & ArrayLike<{enabled:boolean; label:string; language:string}>;
export const nativeAudioTracks = (player:HTMLVideoElement) =>
 (player as HTMLVideoElement & {audioTracks?:AudioTrackList}).audioTracks;

export function nativeTrackControls(player:HTMLVideoElement):TrackControls {
 const text = Array.from(player.textTracks).filter(track => track.kind === 'subtitles' || track.kind === 'captions');
 const audio = Array.from(nativeAudioTracks(player) ?? []);
 return {
  audio:audio.length ? {
   options:audio.map((track,index) => option(index,track.label,track.language)),
   current:audio.findIndex(track => track.enabled),
   select:value => audio.forEach((track,index) => {track.enabled = index === value;}),
  } : undefined,
  subtitles:text.length ? {
   options:text.map((track,index) => option(index,track.label,track.language)),
   current:text.findIndex(track => track.mode === 'showing'),
   select:value => text.forEach((track,index) => {track.mode = index === value ? 'showing' : 'disabled';}),
  } : undefined,
 };
}

export function hlsTrackControls(hls:Hls):TrackControls {
 return {
  audio:hls.audioTracks.length ? {
   options:hls.audioTracks.map((track,index) => option(index,track.name,track.lang)),
   current:hls.audioTrack,
   select:value => {hls.audioTrack = value;},
  } : undefined,
  subtitles:hls.subtitleTracks.length ? {
   options:hls.subtitleTracks.map((track,index) => option(index,track.name,track.lang)),
   current:hls.subtitleDisplay ? hls.subtitleTrack : -1,
   select:value => {
    hls.subtitleTrack = value;
    hls.subtitleDisplay = value !== -1;
   },
  } : undefined,
 };
}

export function dashTrackControls(dash:MediaPlayerClass,text:TextTrackInfo[]):TrackControls {
 const audio = dash.getTracksFor('audio');
 const current = audio.length ? dash.getCurrentTrackFor('audio') : null;
 return {
  audio:audio.length ? {
   options:audio.map((track,index) => option(index,track.labels?.[0]?.text,track.lang)),
   current:audio.findIndex(track => track.id === current?.id && track.index === current.index),
   select:value => {if (audio[value]) dash.setCurrentTrack(audio[value],true);},
  } : undefined,
  subtitles:text.length ? {
   options:text.map((track,index) => option(index,track.label || track.labels?.[0]?.text,track.lang)),
   current:dash.isTextEnabled() ? dash.getCurrentTextTrackIndex() : -1,
   select:value => {dash.setTextTrack(value);},
  } : undefined,
 };
}
