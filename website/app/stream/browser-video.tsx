'use client';

import {useCallback,useEffect,useRef,useState, type CSSProperties, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode} from 'react';
import {ArrowLeft, Captions, ChevronUp, LoaderCircle, Maximize, Minimize, Pause, PictureInPicture2, Play, SkipForward, SlidersHorizontal, RotateCcw, RotateCw, Volume2, VolumeX} from 'lucide-react';
import type {TextTrackInfo} from 'dashjs';
import type {LevelDetails} from 'hls.js';
import {
 dashTrackControls,hlsTrackControls,nativeAudioTracks,nativeTrackControls,playbackPreferenceKey,
 playbackSpeeds,preferredTrack,readPlaybackPreferences,trackPreference,
 type PlaybackPreferences,type TrackControl,type TrackKind,
} from './browser-video-tracks';
import {dashQualityControl,hlsQualityControl,type QualityControl,type QualityState} from './browser-video-quality';
import {applyCaptionDelay,captionAppearanceKey,captionAppearanceStyle,defaultCaptionAppearance,readCaptionAppearance} from './player-caption-style';
import PlayerPlaybackPanel,{type PlaybackPanel,type TrackMenu} from './player-playback-panel';
import PlayerEpisodes from './player-episodes';
import {computerPreparingMessage,computerSeekReadyAt,computerSetupMessage,isComputerVideo,stopComputerVideo,type TorBoxPlayback} from './computer-playback';
import {normalizeSkipSegments,type SkipSegment} from '../../lib/stream-skip-segments';
import {useMediaSession} from '../media-session';
import {isPictureInPicture,useVideoPresentation} from './video-presentation';
import './browser-video.css';

type VideoSource = TorBoxPlayback;
type Item = VideoSource & {id:string;title:string;position:number;expectedDuration?:number;anonymous?:boolean;sourceLabel?:string;notice?:string};
export type BrowserEpisode = {id:string;title:string;position:number;duration:number;season?:number;episode?:number};
export type EpisodeLookup = {title:string;year?:number;season:number;episode:number;episodeTitle:string};
export type EpisodeLookupFeedback = {message:string;pending:boolean;action?:ReactNode};
type Playback = {position:number;duration:number;buffered:number;prepared:number;paused:boolean;muted:boolean};
type TimeRange = Pick<TimeRanges,'length'|'start'|'end'>;
type SeekRequest = {target:number;resume:boolean};
const seekStep = 10;
const skipLabels = {intro:'Skip intro',recap:'Skip recap',credits:'Skip credits'};
const trackKinds:TrackKind[] = ['audio','subtitles'];


const initialPlayback:Playback = {position:0,duration:0,buffered:0,prepared:0,paused:true,muted:false};
const timeoutMs = 20_000;
const computerForwardBuffer = 3 * 60;
const computerBackBuffer = 30;

function clock(seconds:number) {
 const total = Math.max(0, Math.floor(seconds));
 const minutes = Math.floor(total / 60) % 60;
 const hours = Math.floor(total / 3600);
 return hours ? `${hours}:${String(minutes).padStart(2,'0')}:${String(total % 60).padStart(2,'0')}`
  : `${minutes}:${String(total % 60).padStart(2,'0')}`;
}

function playerHeading(title:string,episode?:BrowserEpisode) {
 if (episode?.season === undefined || episode.episode === undefined) return {title};
 const label = `S${episode.season} E${episode.episode}`;
 const separator = ` · ${label} · `;
 const split = title.lastIndexOf(separator);
 if (split > 0) {
  const episodeTitle = title.slice(split+separator.length);
  return {title:title.slice(0,split),subtitle:`${label} · ${episodeTitle}`,episodeTitle};
 }
 const suffix = ` ${label}`;
 return {title:title.endsWith(suffix) ? title.slice(0,-suffix.length).trim() || title : title,subtitle:label};
}

function bufferedTo(ranges:TimeRange, position:number) {
 for (let index=0;index<ranges.length;index++) {
  if (ranges.start(index) <= position && ranges.end(index) >= position) return ranges.end(index);
 }
 return 0;
}

function chapterKind(title:string):SkipSegment['kind']|undefined {
 const name = title.trim().toLowerCase().replace(/[.?!:]+$/,'');
 if (/^(?:intro|opening|opening credits|opening theme|title sequence)$/.test(name)) return 'intro';
 if (/^(?:recap|episode recap|previously on(?: .{1,120})?)$/.test(name)) return 'recap';
 if (/^(?:credits|end credits|ending credits|closing credits)$/.test(name)) return 'credits';
}

function chapterTracks(player:HTMLVideoElement) {
 const segments:SkipSegment[] = [];
 for (const track of Array.from(player.textTracks)) {
  if (track.kind !== 'chapters') continue;
  for (const cue of Array.from(track.cues ?? []).slice(0,120)) {
   const kind = 'text' in cue && typeof cue.text === 'string' ? chapterKind(cue.text) : undefined;
   if (kind) segments.push({kind,start:cue.startTime,end:cue.endTime});
  }
 }
 return normalizeSkipSegments(segments,player.duration);
}

function availableThrough(player:HTMLVideoElement,duration:number,edge:number|undefined,nativeHls=false) {
 const rangeEnd = (range:TimeRange) => range.length ? range.end(range.length-1) : 0;
 const end = nativeHls ? rangeEnd(player.seekable) : Math.max(edge ?? 0,rangeEnd(player.seekable),rangeEnd(player.buffered));
 if (!Number.isFinite(end)) return 0;
 if (!Number.isFinite(duration)) return end;
 return end > 0 && duration-end < .25 ? duration : Math.min(duration,end);
}

export default function BrowserVideo({item,onProgress,onClose,episodes,nextEpisode,onSelectEpisode,seriesId,onLookupEpisode,onRecoverSource}:{
 item:Item;
 onProgress:(id:string,position:number,duration:number)=>void;
 onClose:()=>void;
 episodes?:BrowserEpisode[];
 nextEpisode?:BrowserEpisode;
 onSelectEpisode?:(id:string)=>void;
 seriesId?:string;
 onLookupEpisode?:(entry:EpisodeLookup,signal:AbortSignal,onWaiting:(message:string)=>void)=>Promise<string|Omit<EpisodeLookupFeedback,'pending'>|undefined>;
 onRecoverSource?:(source:VideoSource,signal:AbortSignal,onComputerPreparing:()=>void)=>Promise<VideoSource>;
}) {
 const stage = useRef<HTMLElement>(null);
 const video = useRef<HTMLVideoElement>(null);
 const initialPosition = useRef(item.position);
 const lastSaved = useRef(0);
 const progress = useRef(onProgress);
 const timeout = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
 const activity = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
 const tap = useRef<{time:number;side:string} | undefined>(undefined);
 const [playback,setPlayback] = useState(initialPlayback);
 const [attempt,setAttempt] = useState(0);
 const preparedEdge = useRef<number|undefined>(undefined);
 const nativeComputerHls = useRef(false);
 const seekPending = useRef<SeekRequest|undefined>(undefined);
 const [seekRequest,setSeekRequest] = useState<SeekRequest>();
 const dragPointer = useRef<number|undefined>(undefined);
 const [scrubPosition,setScrubPosition] = useState<number>();
 const [nativeSegments,setNativeSegments] = useState<SkipSegment[]>([]);
 const [recoveredSource,setRecoveredSource] = useState<VideoSource>();
 const sourceUrl = recoveredSource?.url ?? item.url;
 const sourceFormat = recoveredSource ? recoveredSource.format : item.format;
 const sourceDuration = recoveredSource ? recoveredSource.duration : item.expectedDuration;
 const sourceSegments = recoveredSource ? recoveredSource.skipSegments : item.skipSegments;
 const sourcePrepared = recoveredSource ? recoveredSource.preparedDuration : item.preparedDuration;
 const computerSource = isComputerVideo(sourceUrl);
 const resumePending = useRef(false);
 const deferredComputerStop = useRef<{url:string;timer:ReturnType<typeof setTimeout>}|undefined>(undefined);
 const currentSource = useRef<VideoSource>({url:sourceUrl,format:sourceFormat,duration:sourceDuration});
 const recover = useRef(onRecoverSource);
 const recoveryRequest = useRef<AbortController|null>(null);
 const recoveredOnce = useRef(false);
 const [status,setStatus] = useState('Loading video…');
 const [error,setError] = useState('');
 const presentation = useVideoPresentation(stage,video);
 const [hidden,setHidden] = useState<'idle'|'manual'>();
 const [initialPreferences] = useState<PlaybackPreferences>(() => {
  try {return readPlaybackPreferences(localStorage);} catch {return {speed:1};}
 });
 const preferences = useRef({...initialPreferences});
 const trackControls = useRef<Partial<Record<TrackKind,TrackControl>>>({});
 const refreshTracks = useRef<()=>void>(() => {});
 const [trackMenu,setTrackMenu] = useState<TrackMenu>({});
 const [speed,setSpeed] = useState(initialPreferences.speed);
 const [panel,setPanel] = useState<PlaybackPanel>();
 const settingsButton = useRef<HTMLButtonElement>(null);
 const tracksButton = useRef<HTMLButtonElement>(null);
 const panelOrigin = useRef<HTMLButtonElement|null>(null);
 const settingsHeading = useRef<HTMLHeadingElement>(null);
 const captions = (trackMenu.subtitles?.current ?? -1) >= 0;
 const [appearance,setAppearance] = useState(() => {
  try {return readCaptionAppearance(localStorage);} catch {return defaultCaptionAppearance;}
 });
 const savedAppearance = useRef(appearance);
 const [delayAvailable,setDelayAvailable] = useState(false);
 const lastCaptionCue = useRef<TextTrackCue|undefined>(undefined);
 const [quality,setQuality] = useState<QualityState>({options:[],selected:'auto'});
 const qualityControls = useRef<QualityControl|undefined>(undefined);
 const refreshQuality = useRef<()=>void>(() => {});

 const [autoplay,setAutoplay] = useState(() => {
  try {return localStorage.getItem('orbit-stream-autoplay') === 'true';} catch {return false;}
 });
 const [countdown,setCountdown] = useState<number>();
 const nextAction = useRef(onSelectEpisode);
 const nextId = nextEpisode?.id;
 const [episodeDrawer,setEpisodeDrawer] = useState(false);
 const panelOpen = Boolean(panel || episodeDrawer);
 const episodeButton = useRef<HTMLButtonElement>(null);
 const lookupRequest = useRef<AbortController|null>(null);
 const [episodeLookup,setEpisodeLookup] = useState<EpisodeLookupFeedback>();
 const currentEpisode = episodes?.find(entry => entry.id === item.id);
 const heading = playerHeading(item.title,currentEpisode);
 const controlsRequired = playback.paused || !!status || !!error || panelOpen || !!seekRequest || scrubPosition !== undefined;
 useMediaSession({owner:'stream-video',element:video,
  track:{id:item.id,title:heading.title,artist:heading.subtitle || 'Orbit Media',artwork:'/orbit-brand-512.png'},
  onSeek:seek});
 useEffect(() => () => lookupRequest.current?.abort(),[]);
 useEffect(() => () => recoveryRequest.current?.abort(),[]);
 useEffect(() => {
  currentSource.current = {url:sourceUrl,format:sourceFormat,duration:sourceDuration};
  recover.current = onRecoverSource;
 },[sourceUrl,sourceFormat,sourceDuration,onRecoverSource]);

 useEffect(() => {
  if (!computerSource) return;
  if (deferredComputerStop.current?.url === sourceUrl) clearTimeout(deferredComputerStop.current.timer);
  const stop = () => stopComputerVideo(sourceUrl);
  const onPageHide = () => {if (!video.current || !isPictureInPicture(video.current)) void stop();};
  window.addEventListener('pagehide',onPageHide);
  return () => {
   window.removeEventListener('pagehide',onPageHide);
   deferredComputerStop.current = {url:sourceUrl,timer:setTimeout(stop,0)};
  };
 },[computerSource,sourceUrl]);

 useEffect(() => {
  const player = video.current;
  if (player) applyCaptionDelay(player.textTracks,appearance.delay);
  lastCaptionCue.current = undefined;
 },[appearance.delay]);

 useEffect(() => {
  progress.current = onProgress;
  nextAction.current = onSelectEpisode;
 },[onProgress,onSelectEpisode]);

 useEffect(() => {
  if (countdown === undefined || !nextId) return;
  const timer = setTimeout(() => {
   if (countdown > 1) setCountdown(countdown-1);
   else {setCountdown(undefined);nextAction.current?.(nextId);}
  },1000);
  return () => clearTimeout(timer);
 },[countdown,nextId]);

 function toggleAutoplay() {
  const enabled = !autoplay;
  setAutoplay(enabled);
  if (!enabled) setCountdown(undefined);
  try {localStorage.setItem('orbit-stream-autoplay',String(enabled));} catch {}
 }

 function closeSettings() {
  setAppearance(savedAppearance.current);
  setPanel(undefined);
  requestAnimationFrame(() => panelOrigin.current?.focus());
 }

 function switchPanel(next:PlaybackPanel) {
  if (panel === 'appearance' && next !== 'appearance') setAppearance(savedAppearance.current);
  setPanel(next);
 }

 function saveAppearance() {
  try {localStorage.setItem(captionAppearanceKey,JSON.stringify(appearance));}
  catch {setStatus('This browser could not save subtitle settings.');}
  savedAppearance.current = appearance;
  setPanel('tracks');
 }

 function changeQuality(value:string) {
  const control = qualityControls.current;
  if (!control || (value !== 'auto' && !control.options.some(option => option.value === value))) return;
  control.select(value);
  refreshQuality.current();
 }

 function persistPreferences() {
  try {localStorage.setItem(playbackPreferenceKey,JSON.stringify(preferences.current));} catch {}
 }

 function changeSpeed(value:number) {
  if (!playbackSpeeds.includes(value)) return;
  preferences.current.speed = value;
  const player = video.current;
  if (player) {
   player.defaultPlaybackRate = value;
   player.playbackRate = value;
  }
  setSpeed(value);
  persistPreferences();
 }

 function changeTrack(kind:TrackKind,value:number) {
  const control = trackControls.current[kind];
  const track = control?.options.find(option => option.value === value);
  if (!control || (!track && !(kind === 'subtitles' && value === -1))) return;
  if (kind === 'subtitles') {
   preferences.current.captionsEnabled = value >= 0;
   if (track) preferences.current.subtitles = trackPreference(track);
  } else if (track) {
   preferences.current.audio = trackPreference(track);
  }
  persistPreferences();
  control.select(value);
  refreshTracks.current();
 }

 function closeEpisodes() {
  lookupRequest.current?.abort();
  lookupRequest.current = null;
  setEpisodeLookup(undefined);
  setEpisodeDrawer(false);
  requestAnimationFrame(() => episodeButton.current?.focus());
 }

 useEffect(() => {
  if (panel) settingsHeading.current?.focus();
 },[panel]);

 const save = useCallback((player:HTMLVideoElement, position = player.currentTime) => {
  const source = currentSource.current;
  const duration = isComputerVideo(source.url) ? source.duration ?? 0 : player.duration;
  if (resumePending.current || !player.played.length || !Number.isFinite(duration) || duration <= 0 ||
      !Number.isFinite(position)) return;
  lastSaved.current = Date.now();
  progress.current(item.id,Math.max(0,Math.min(position,duration)),duration);
 },[item.id]);

 const update = useCallback((player:HTMLVideoElement) => {
  const duration = sourceDuration ?? (Number.isFinite(player.duration) ? player.duration : 0);
  setPlayback({
   position:player.currentTime || 0,duration,
   buffered:bufferedTo(player.buffered,player.currentTime),
   prepared:computerSource ? availableThrough(player,duration,preparedEdge.current,nativeComputerHls.current) : duration,
   paused:player.paused,muted:player.muted,
  });
 },[computerSource,sourceDuration]);

 function clearSeek(player?:HTMLVideoElement) {
  const request = seekPending.current;
  seekPending.current = undefined;
  setSeekRequest(undefined);
  if (request?.resume && player) void player.play().catch(() => setStatus('Press Play to resume the video.'));
 }

 useEffect(() => {
  if (!seekRequest || playback.prepared < computerSeekReadyAt(seekRequest.target,playback.duration,seekRequest.resume)) return;
  const player = video.current;
  if (!player || seekPending.current !== seekRequest) return;
  player.currentTime = seekRequest.target;
  clearSeek(player);
  update(player);
 },[playback.prepared,seekRequest,update]);

 function wake() {
  setHidden(undefined);
  clearTimeout(activity.current);
  const player = video.current;
  if (player && !player.paused) activity.current = setTimeout(() => setHidden('idle'),3000);
 }

 const showError = useCallback((message:string) => {
  clearTimeout(timeout.current);
  timeout.current = undefined;
  video.current?.pause();
  clearSeek();
  setError(message);
  setStatus('');
  setHidden(undefined);
 },[]);

 const restartSource = useCallback(() => {
  initialPosition.current = video.current?.currentTime || initialPosition.current;
  preparedEdge.current = undefined;
  clearSeek();
  setError('');
  setPlayback(initialPlayback);
  setAttempt(value => value + 1);
 },[]);

 const recoverPlayback = useCallback(async (message:string) => {
  const resolver = recover.current;
  if (!resolver || recoveryRequest.current) return;
  recoveredOnce.current = true;
  const controller = new AbortController();
  recoveryRequest.current = controller;
  clearTimeout(timeout.current);
  timeout.current = undefined;
  video.current?.pause();
  setError('');
  setHidden(undefined);
  setStatus('Trying another playback format…');
  try {
   const signal = AbortSignal.any([controller.signal,AbortSignal.timeout(70_000)]);
   const source = await resolver(currentSource.current,signal,() => setStatus(computerPreparingMessage));
   if (signal.aborted) {
    stopComputerVideo(source.url);
    signal.throwIfAborted();
   }
   setRecoveredSource(source);
   restartSource();
  } catch (error) {
   if (!controller.signal.aborted) showError(error instanceof Error ? error.message : message);
  } finally {
   if (recoveryRequest.current === controller) recoveryRequest.current = null;
  }
 },[restartSource,showError]);

 const fail = useCallback((message:string,canRecover=false) => {
  if (recoveryRequest.current) return;
  if (canRecover && recover.current && !recoveredOnce.current) void recoverPlayback(message);
  else showError(message);
 },[recoverPlayback,showError]);

 const wait = useCallback((message:string) => {
  if (recoveryRequest.current || resumePending.current || seekPending.current) return;
  setStatus(message);
  setHidden(undefined);
  if (timeout.current === undefined) {
   timeout.current = setTimeout(() => fail('The video took too long to respond. You can try again.',true),timeoutMs);
  }
 },[fail]);

 function usable() {
  if (recoveryRequest.current || resumePending.current) return;
  clearTimeout(timeout.current);
  timeout.current = undefined;
  setStatus('');
 }

 useEffect(() => {
  const player = video.current;
  if (!player) return;
  let live = true;
  preparedEdge.current = sourcePrepared;
  nativeComputerHls.current = false;
  let destroy: (()=>void) | undefined;
  let hasPosition = false;
  let engineTracks:(() => ReturnType<typeof nativeTrackControls>) | undefined;
  let engineQuality:(() => QualityControl) | undefined;
  let dashSelection = 'auto';
  let syncing = false;
  const readTracks = () => {
   const base = nativeTrackControls(player);
   const engine = engineTracks?.();
   return {audio:engine?.audio ?? base.audio,subtitles:engine?.subtitles ?? base.subtitles};
  };
  const syncTracks = () => {
   if (!live || syncing) return;
   syncing = true;
   try {
    const controls = readTracks();
    for (const kind of trackKinds) {
     const control = controls[kind];
     if (!control) continue;
     const prefs = preferences.current;
     const preferred = preferredTrack(control.options,prefs[kind]);
     const desired = kind === 'audio' ? preferred?.value :
      prefs.captionsEnabled === false ? -1 :
      prefs.captionsEnabled === true ? preferred?.value ?? (control.current >= 0 ? control.current : control.options[0].value) :
      undefined;
     if (desired !== undefined && desired !== control.current) control.select(desired);
    }
    trackControls.current = readTracks();
    const next:TrackMenu = {};
    for (const kind of trackKinds) {
     const control = trackControls.current[kind];
     if (control) next[kind] = {options:control.options,current:control.current};
    }
    setTrackMenu(previous => JSON.stringify(previous) === JSON.stringify(next) ? previous : next);
    setDelayAvailable(typeof VTTCue !== 'undefined' && Array.from(player.textTracks)
     .some(track => track.kind === 'captions' || track.kind === 'subtitles'));
   } finally {syncing = false;}
  };
  refreshTracks.current = syncTracks;
  const syncQuality = () => {
   if (!live) return;
   const control = engineQuality?.();
   qualityControls.current = control;
   const next = {options:control?.options ?? [],selected:control?.selected ?? 'auto',
    currentHeight:control?.currentHeight || player.videoHeight || undefined};
   setQuality(previous => JSON.stringify(previous) === JSON.stringify(next) ? previous : next);
  };
  refreshQuality.current = syncQuality;
  syncQuality();
  queueMicrotask(syncTracks);
  trackControls.current = {};
  player.defaultPlaybackRate = preferences.current.speed;
  player.playbackRate = preferences.current.speed;
  const ready = () => {
   if (!hasPosition) {
    const position = initialPosition.current;
    const duration = sourceDuration ?? player.duration;
    if (computerSource && position > 0 && position < duration &&
        availableThrough(player,duration,preparedEdge.current,nativeComputerHls.current) < computerSeekReadyAt(position,duration,true)) {
     resumePending.current = true;
     clearTimeout(timeout.current);
     timeout.current = undefined;
     player.pause();
     setStatus('Preparing your resume position on your computer…');
     return;
    }
    if (position > 0 && (computerSource || Number.isFinite(player.duration)) &&
        position < (sourceDuration ?? player.duration)) player.currentTime = position;
    hasPosition = true;
    if (resumePending.current) {
     resumePending.current = false;
     setStatus('');
     void player.play().catch(() => {if (live) setStatus('Press Play to resume the video.');});
    }
   }
   syncTracks();
   syncQuality();
  };
  const saveOnPageHide = () => { if (hasPosition) save(player); };

  const chapterListeners = new Set<TextTrack>();
  const syncChapters = () => {
   if (!live) return;
   for (const track of Array.from(player.textTracks)) {
    if (track.kind !== 'chapters' || chapterListeners.has(track)) continue;
    chapterListeners.add(track);
    track.addEventListener('cuechange',syncChapters);
    if (track.mode === 'disabled') track.mode = 'hidden';
   }
   setNativeSegments(chapterTracks(player));
  };
  setNativeSegments([]);
  player.addEventListener('loadedmetadata',ready);
  player.addEventListener('loadedmetadata',syncChapters);
  player.textTracks.addEventListener('addtrack',syncChapters);
  player.textTracks.addEventListener('removetrack',syncChapters);
  if (computerSource) player.addEventListener('durationchange',ready);
  player.addEventListener('resize',syncQuality);
  player.textTracks.addEventListener('addtrack',syncTracks);
  player.textTracks.addEventListener('removetrack',syncTracks);
  player.textTracks.addEventListener('change',syncTracks);
  const audioTracks = nativeAudioTracks(player);
  for (const event of ['addtrack','removetrack','change']) audioTracks?.addEventListener(event,syncTracks);
  window.addEventListener('pagehide',saveOnPageHide);

  wait('Loading video…');
  const sourcePath = new URL(sourceUrl,location.href).pathname.toLowerCase();
  const isHls = sourceFormat === 'hls' || sourcePath.endsWith('.m3u8');
  const nativeHls = Boolean(player.canPlayType('application/vnd.apple.mpegurl'));
  if (sourcePath.endsWith('.mpd')) {
   void import('dashjs').then(({MediaPlayer}) => {
    if (!live) return;
    if (!window.MediaSource && !('ManagedMediaSource' in window)) {
     fail('This browser cannot play MPEG-DASH video.');
     return;
    }

    const dash = MediaPlayer().create();
    let stopped = false;
    const stop = (message:string) => {
     if (!live || stopped) return;
     stopped = true;
     fail(message);
     // Let the current DASH callback finish before releasing the player.
     queueMicrotask(() => destroy?.());
    };
    const rejectProtection = () => stop('This MPEG-DASH stream requires content protection. Orbit supports unencrypted streams.');
    player.addEventListener('encrypted',rejectProtection);
    destroy = () => {
     destroy = undefined;
     player.removeEventListener('encrypted',rejectProtection);
     engineTracks = undefined;
     engineQuality = undefined;
     dash.destroy();
    };
    dash.initialize(player,undefined,true);
    dash.updateSettings({streaming:{protection:{ignoreEmeEncryptedEvent:true}}});
    dash.registerLicenseRequestFilter(() => {
     rejectProtection();
     // Resolving the filter would authorize a request. Teardown discards this pending operation.
     return new Promise<void>(() => {});
    });
    dash.addResponseInterceptor(async response => {
     const requestType = (response.request.customData as {request?:{type?:string}}|undefined)?.request?.type;
     if (requestType === 'MPD' && typeof response.data === 'string') {
      const manifest = new DOMParser().parseFromString(response.data,'application/xml');
      if (manifest.getElementsByTagNameNS('*','ContentProtection').length) {
       rejectProtection();
       response.data = '';
      }
     }
     return response;
    });
    let textTracks:TextTrackInfo[] = [];
    dash.on(MediaPlayer.events.STREAM_INITIALIZED,() => {
     engineTracks = () => dashTrackControls(dash,textTracks);
     engineQuality = () => {
      const control = dashQualityControl(dash,dashSelection);
      if (dashSelection !== control.selected) {
       dashSelection = control.selected;
       control.select(dashSelection);
      }
      return {...control,select:value => {dashSelection = value;control.select(value);}};
     };
     syncTracks();
     syncQuality();
    });
    dash.on(MediaPlayer.events.QUALITY_CHANGE_RENDERED,syncQuality);
    dash.on(MediaPlayer.events.TEXT_TRACKS_ADDED,event => {
     textTracks = event.tracks;
     syncTracks();
    });
    dash.on(MediaPlayer.events.TRACK_CHANGE_RENDERED,syncTracks);
    dash.on(MediaPlayer.events.ERROR,() => stop('The MPEG-DASH stream could not load. Check that the link permits browser playback.'));
    dash.attachSource(sourceUrl);
   }).catch(() => {
    if (live) {
     destroy?.();
     fail('The MPEG-DASH player could not start.');
    }
   });
  } else if (!isHls || (!computerSource && nativeHls)) {
   player.src = sourceUrl;
  } else {
   void import('hls.js').then(({default:Hls}) => {
    if (!live) return;
    if (!Hls.isSupported()) {
     if (nativeHls) {
      nativeComputerHls.current = computerSource;
      player.src = sourceUrl;
     } else fail('This browser cannot play HLS video.');
     return;
    }
    const hls = new Hls(computerSource ? {
     startPosition:0,
     maxBufferLength:computerForwardBuffer,
     maxMaxBufferLength:computerForwardBuffer,
     backBufferLength:computerBackBuffer,
    } : {});
    if (computerSource) {
     const reportPrepared = (details:LevelDetails|undefined) => {
      if (!details || !Number.isFinite(details.edge)) return;
      const end = details.live ? details.edge : sourceDuration ?? details.edge;
      preparedEdge.current = Math.max(preparedEdge.current ?? 0,end);
      if (player.readyState) {ready();update(player);}
     };
     hls.on(Hls.Events.MANIFEST_LOADED,(_,data) => reportPrepared(data.levels[0]?.details));
     hls.on(Hls.Events.LEVEL_LOADED,(_,data) => reportPrepared(data.details));
     hls.on(Hls.Events.LEVEL_UPDATED,(_,data) => reportPrepared(data.details));
     hls.on(Hls.Events.BUFFER_APPENDED,() => {if (live) update(player);});
    }
    engineTracks = () => hlsTrackControls(hls);
    engineQuality = () => hlsQualityControl(hls);
    destroy = () => {
     engineTracks = undefined;
     engineQuality = undefined;
     hls.destroy();
     destroy = undefined;
    };
    hls.on(Hls.Events.MANIFEST_PARSED,syncQuality);
    hls.on(Hls.Events.LEVELS_UPDATED,syncQuality);
    hls.on(Hls.Events.LEVEL_SWITCHED,syncQuality);
    hls.on(Hls.Events.AUDIO_TRACKS_UPDATED,syncTracks);
    hls.on(Hls.Events.AUDIO_TRACK_SWITCHED,syncTracks);
    hls.on(Hls.Events.SUBTITLE_TRACKS_UPDATED,syncTracks);
    hls.on(Hls.Events.SUBTITLE_TRACK_SWITCH,syncTracks);
    hls.on(Hls.Events.ERROR,(_,data) => {
     if (!data.fatal || !live) return;
     destroy?.();
     fail('The HLS stream could not load. Check that the link permits browser playback.',true);
    });
    hls.loadSource(sourceUrl);
    hls.attachMedia(player);
   }).catch(() => {if (live) fail('The HLS player could not start.');});
  }

  return () => {
   live = false;
   clearTimeout(timeout.current);
   timeout.current = undefined;
   clearTimeout(activity.current);
   window.removeEventListener('pagehide',saveOnPageHide);
   player.removeEventListener('loadedmetadata',ready);
   player.removeEventListener('loadedmetadata',syncChapters);
   player.textTracks.removeEventListener('addtrack',syncChapters);
   player.textTracks.removeEventListener('removetrack',syncChapters);
   for (const track of chapterListeners) track.removeEventListener('cuechange',syncChapters);
   player.removeEventListener('durationchange',ready);
   player.removeEventListener('resize',syncQuality);
   player.textTracks.removeEventListener('addtrack',syncTracks);
   player.textTracks.removeEventListener('removetrack',syncTracks);
   player.textTracks.removeEventListener('change',syncTracks);
   for (const event of ['addtrack','removetrack','change']) audioTracks?.removeEventListener(event,syncTracks);
   refreshTracks.current = () => {};
   refreshQuality.current = () => {};
   qualityControls.current = undefined;
   trackControls.current = {};
   if (hasPosition && player.currentTime > 0 && !player.ended) save(player);
   resumePending.current = false;
   destroy?.();
   player.removeAttribute('src');
   player.load();
  };
 },[sourceUrl,sourceFormat,sourceDuration,sourcePrepared,computerSource,attempt,fail,save,wait,update]);

 function seek(value:number) {
  const player = video.current;
  const duration = playback.duration;
  if (!player || resumePending.current || !Number.isFinite(value) || duration <= 0 || error) return;
  const target = Math.max(0,Math.min(value,duration));
  wake();
  const resume = seekPending.current?.resume ?? !player.paused;
  if (computerSource &&
      computerSeekReadyAt(target,duration,resume) > availableThrough(player,duration,preparedEdge.current,nativeComputerHls.current)) {
   const request = {target,resume};
   usable();
   seekPending.current = request;
   setSeekRequest(request);
   player.pause();
   return;
  }
  player.currentTime = target;
  clearSeek(player);
  update(player);
 }

 function jump(seconds:number) {
  if (video.current) seek((seekPending.current?.target ?? video.current.currentTime) + seconds);
 }

 function releaseSeek(event:PointerEvent<HTMLInputElement>,commit:boolean) {
  if (dragPointer.current !== event.pointerId) return;
  dragPointer.current = undefined;
  setScrubPosition(undefined);
  if (commit) seek(Number(event.currentTarget.value));
 }

 function togglePlayback() {
  const player = video.current;
  if (!player || error || panelOpen || seekPending.current) return;
  if (player.paused) {
   void player.play().catch(() => setStatus('Press Play to start the video.'));
  } else {
   player.pause();
  }
 }

 function mute() {
  if (video.current) video.current.muted = !video.current.muted;
 }

 function toggleCaptions() {
  const control = trackControls.current.subtitles;
  if (!control?.options.length) return;
  const preferred = preferredTrack(control.options,preferences.current.subtitles);
  changeTrack('subtitles',control.current >= 0 ? -1 : (preferred ?? control.options[0]).value);
 }

 async function toggleFullscreen() {
  if (!await presentation.toggleFullscreen()) setStatus('Full screen is unavailable in this browser window.');
 }

 async function togglePictureInPicture() {
  if (!await presentation.togglePictureInPicture()) setStatus('Picture in Picture is unavailable for this video right now.');
 }

 function handleKey(event:KeyboardEvent<HTMLElement>) {
  if (event.altKey || event.ctrlKey || event.metaKey) return;
  const key = event.key.toLowerCase();
  wake();
  const control = (event.target as HTMLElement).closest('button,input,select');
  if (key === 'tab' && panelOpen) {
   const dialog = stage.current?.querySelector('[role="dialog"][aria-modal="true"]');
   const controls = Array.from(dialog?.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),select:not(:disabled),a[href]') ?? [])
    .filter(element => element.getClientRects().length > 0);
   const index = controls.indexOf(document.activeElement as HTMLElement);
   if (controls.length > 0 && (index < 0 || (event.shiftKey ? index === 0 : index === controls.length-1))) {
    event.preventDefault();
    controls[event.shiftKey ? controls.length-1 : 0].focus();
   }
   return;
  }
  if (key === 'escape' && presentation.fullscreen && !panelOpen) return;
  if (key === 'e' && !panel && episodes?.length && onSelectEpisode &&
      !(event.target as HTMLElement).closest('input,select,textarea,[contenteditable="true"]')) {
   event.preventDefault();
   if (episodeDrawer) closeEpisodes(); else setEpisodeDrawer(true);
   return;
  }
  if (key !== 'escape' && (control || panelOpen)) return;
  if (key === 'f' && !presentation.fullscreenSupported && !presentation.fullscreen) return;
  if (![' ','arrowleft','arrowright','arrowup','arrowdown','f','m','c','escape'].includes(key)) return;
  event.preventDefault();
  wake();
  switch (key) {
   case ' ': togglePlayback(); break;
   case 'arrowleft': jump(-seekStep); break;
   case 'arrowright': jump(seekStep); break;
   case 'arrowup':
   case 'arrowdown':
    if (video.current) video.current.volume = Math.max(0,Math.min(1,video.current.volume + (key === 'arrowup' ? .1 : -.1)));
    break;
   case 'f': void toggleFullscreen(); break;
   case 'm': mute(); break;
   case 'c': toggleCaptions(); break;
   case 'escape': if (panel) closeSettings(); else if (episodeDrawer) closeEpisodes(); else onClose(); break;
  }
 }

 function tapVideo(event:MouseEvent<HTMLVideoElement>) {
  if (panelOpen) return;
  const bounds = event.currentTarget.getBoundingClientRect();
  const fraction = (event.clientX - bounds.left) / bounds.width;
  const side = fraction < .4 ? 'left' : fraction > .6 ? 'right' : 'center';
  const now = performance.now();
  if (side !== 'center' && tap.current?.side === side && now - tap.current.time < 350) {
   tap.current = undefined;
   wake();
   jump(side === 'left' ? -seekStep : seekStep);
   return;
  }
  tap.current = side === 'center' ? undefined : {side,time:now};
  const element = stage.current;
  const idleButFocused = hidden === 'idle' && element?.querySelector(':focus-visible');
  if (controlsRequired || (hidden && !idleButFocused)) {
   wake();
   return;
  }
  if (element?.contains(document.activeElement) && document.activeElement !== element) {
   element.focus({preventScroll:true});
  }
  clearTimeout(activity.current);
  setHidden('manual');
 }

 function selectEpisode(entry:BrowserEpisode) {
  if (video.current) save(video.current);
  closeEpisodes();
  if (entry.id !== item.id) onSelectEpisode?.(entry.id);
 }

 async function lookupEpisode(entry:EpisodeLookup) {
  if (lookupRequest.current || !onLookupEpisode) return;
  if (video.current) save(video.current);
  const controller = new AbortController();
  lookupRequest.current = controller;
  setEpisodeLookup({message:`Searching for S${entry.season} E${entry.episode}…`,pending:true});
  try {
   const result = await onLookupEpisode(entry,controller.signal,message => {
    if (!controller.signal.aborted) setEpisodeLookup({message,pending:true});
   });
   if (controller.signal.aborted) return;
   if (result) setEpisodeLookup({...(typeof result === 'string' ? {message:result} : result),pending:false});
   else closeEpisodes();
  } catch {
   if (!controller.signal.aborted) setEpisodeLookup({message:'This episode could not open. Try again in a moment.',pending:false});
  } finally {
   if (lookupRequest.current === controller) lookupRequest.current = null;
  }
 }

 const sliderTime = scrubPosition ?? seekRequest?.target ?? playback.position;
 const canSeek = playback.duration > 0 && !error;
 const activeSkip = !seekRequest && canSeek && !panelOpen && !resumePending.current
  ? (sourceSegments?.length ? sourceSegments : nativeSegments).find(segment => playback.position >= segment.start && playback.position < segment.end)
  : undefined;
 const showControls = !hidden || controlsRequired;
 return <section ref={stage} className="orbit-browser-video" data-controls={showControls ? 'visible' : 'hidden'}
  data-controls-dismissed={!showControls && hidden === 'manual' ? '' : undefined}
  style={captionAppearanceStyle(appearance)}
  tabIndex={0} aria-label={`Video player: ${item.title}`} onKeyDown={handleKey}
  onPointerMove={event => {if (event.pointerType !== 'touch') wake();}} onFocus={wake}>
  <video ref={video} autoPlay playsInline crossOrigin={item.anonymous ? 'anonymous' : undefined} preload="metadata" aria-label={item.title}
   onClick={tapVideo} inert={panelOpen}
   onLoadedMetadata={event => update(event.currentTarget)}
   onTimeUpdate={event => {
    const player = event.currentTarget;
    update(player);
    if (appearance.delay) {
     const active = Array.from(player.textTracks).find(track => (track.kind === 'captions' || track.kind === 'subtitles') && track.mode === 'showing');
     const last = active?.cues?.[active.cues.length-1];
     if (last && lastCaptionCue.current !== last) {
      applyCaptionDelay(player.textTracks,appearance.delay);
      lastCaptionCue.current = last;
     }
    }
    if (Date.now()-lastSaved.current >= 10_000 && player.currentTime > 0) save(player);
   }}
   onDurationChange={event => update(event.currentTarget)}
   onProgress={event => update(event.currentTarget)}
   onVolumeChange={event => update(event.currentTarget)}
   onPlay={event => {
    if (resumePending.current) {event.currentTarget.pause();return;}
    window.dispatchEvent(new Event('orbit-video-playing'));
    setCountdown(undefined);update(event.currentTarget);wake();
   }}
   onPlaying={usable}
   onCanPlay={usable}
   onSeeking={() => wait('Seeking…')}
   onSeeked={event => {usable();update(event.currentTarget);save(event.currentTarget);}}
   onWaiting={() => wait('Buffering…')}
   onPause={event => {update(event.currentTarget);save(event.currentTarget);wake();}}
   onEnded={event => {
    update(event.currentTarget);
    const finished = !computerSource || (sourceDuration !== undefined && event.currentTarget.currentTime >= sourceDuration-2);
    save(event.currentTarget,finished ? sourceDuration ?? event.currentTarget.duration : event.currentTarget.currentTime);
    if (finished && autoplay && nextId && onSelectEpisode) setCountdown(10);
   }}
   onError={() => fail('This video could not load. Check the link and browser format support.',true)}
  />
  <header className="orbit-video-top" inert={panelOpen}>
   <button type="button" aria-label="Close video" onClick={onClose}><ArrowLeft size={23}/></button>
   <div className="orbit-video-heading">
    <strong>{heading.title}</strong>
    {heading.subtitle && <span>{heading.subtitle}</span>}
   </div>
   <div className="orbit-video-actions">
    <button type="button" aria-label="Playback settings" ref={settingsButton} aria-expanded={panel === 'playback'} onClick={() => {
     panelOrigin.current = settingsButton.current;setPanel('playback');
    }}><SlidersHorizontal size={21}/></button>
    <button type="button" aria-label="Audio and subtitles" ref={tracksButton} data-captions={captions} aria-expanded={panel === 'tracks' || panel === 'appearance'} onClick={() => {
     panelOrigin.current = tracksButton.current;setPanel('tracks');
    }}><Captions size={22}/></button>
    {(presentation.pipSupported || presentation.pictureInPicture) &&
     <button type="button" aria-label={presentation.pictureInPicture ? 'Exit Picture in Picture' : 'Picture in Picture'}
      onClick={() => void togglePictureInPicture()}><PictureInPicture2 size={21}/></button>}
    {nextEpisode && onSelectEpisode && <button type="button" aria-label="Next episode" onClick={() => selectEpisode(nextEpisode)}><SkipForward size={21}/></button>}
   </div>
  </header>
  <div className="orbit-video-transport" inert={panelOpen}>
   <button type="button" aria-label={`Rewind ${seekStep} seconds`} disabled={!canSeek} onClick={() => jump(-seekStep)}><RotateCcw size={28}/><small aria-hidden="true">{seekStep}</small></button>
   <button type="button" className="orbit-video-play" aria-label={playback.paused ? 'Play' : 'Pause'} disabled={!!error || !!seekRequest} onClick={togglePlayback}>{playback.paused ? <Play size={30} fill="currentColor"/> : <Pause size={30} fill="currentColor"/>}</button>
   <button type="button" aria-label={`Forward ${seekStep} seconds`} disabled={!canSeek} onClick={() => jump(seekStep)}><RotateCw size={28}/><small aria-hidden="true">{seekStep}</small></button>
  </div>
  {status && <p className="orbit-video-message" role="status">
   {status.endsWith('…') && <LoaderCircle className="orbit-video-loading" size={18} aria-hidden="true"/>}{status}
  </p>}
  {error && <div className="orbit-video-message" role="alert" inert={panelOpen}>
   <p>{error}</p>
   {error === computerSetupMessage && <a className="button secondary" href="/settings/connections">Connect your computer</a>}
   <button type="button" onClick={() => {
    if (recover.current) void recoverPlayback(error);
    else restartSource();
   }}>Retry</button>
  </div>}
  {item.notice && <p className="orbit-video-saved-notice" role="status">{item.notice}</p>}
  {activeSkip && <button type="button" className="orbit-video-skip" onClick={() => seek(activeSkip.end)}>
   {skipLabels[activeSkip.kind]}
  </button>}
  <footer className="orbit-video-bottom" inert={panelOpen}>
   {seekRequest && <div className="orbit-video-seek-wait">
    <p role="status">Waiting for your computer to prepare {clock(seekRequest.target)}… <small>Available through {clock(playback.prepared)}.</small></p>
    <button type="button" onClick={() => clearSeek(video.current ?? undefined)}>Cancel seek</button>
   </div>}
   {computerSource && playback.duration > 0 && <p className="orbit-video-buffer-status">
    <span>Buffered ahead {clock(Math.min(playback.duration,playback.buffered)-playback.position)}</span>
    {!seekRequest && playback.prepared > 0 && <span>Prepared through {clock(playback.prepared)}</span>}
   </p>}
   <div className="orbit-video-seek" style={{
    '--orbit-played':(playback.duration > 0 ? Math.min(100,100*playback.position/playback.duration) : 0) + '%',
    '--orbit-buffered':(playback.duration > 0 ? Math.min(100,100*Math.max(playback.position,playback.buffered)/playback.duration) : 0) + '%',
    '--orbit-prepared':(playback.duration > 0 ? Math.min(100,100*Math.max(playback.position,playback.buffered,playback.prepared)/playback.duration) : 0) + '%',
   } as CSSProperties}>
    <div className="orbit-video-track" aria-hidden="true"/>
    <input type="range" min={0} max={playback.duration || 1} step=".1" value={Math.min(sliderTime,playback.duration)} disabled={!canSeek}
     aria-label="Seek video" aria-valuetext={playback.duration ? `${clock(sliderTime)} of ${clock(playback.duration)}` : 'Duration unavailable'}
     onPointerDown={event => {
      if (event.button !== 0) return;
      dragPointer.current = event.pointerId;
      event.currentTarget.setPointerCapture(event.pointerId);
      setScrubPosition(Number(event.currentTarget.value));
     }}
     onPointerUp={event => releaseSeek(event,true)} onPointerCancel={event => releaseSeek(event,false)}
     onLostPointerCapture={event => releaseSeek(event,false)}
     onChange={event => {
      const value = Number(event.currentTarget.value);
      if (dragPointer.current === undefined) seek(value);
      else {setScrubPosition(value);wake();}
     }}/>
    {scrubPosition !== undefined && <span className="orbit-video-seek-preview" aria-hidden="true">{clock(scrubPosition)}</span>}
   </div>
   <div className="orbit-video-footer-row">
    <span className="orbit-video-time">{clock(playback.position)} <span aria-hidden="true">/</span> {clock(playback.duration)}</span>
    {!!episodes?.length && onSelectEpisode && <button type="button" className="orbit-video-episode-toggle" ref={episodeButton} aria-expanded={episodeDrawer} onClick={() => setEpisodeDrawer(true)}>Episodes <ChevronUp size={16} aria-hidden="true"/></button>}
    <div className="orbit-video-actions">
     {playback.duration > 0 && <span className="orbit-video-remaining">−{clock(playback.duration-playback.position)}</span>}
     <button type="button" aria-label={playback.muted ? 'Unmute' : 'Mute'} onClick={mute}>{playback.muted ? <VolumeX size={21}/> : <Volume2 size={21}/>}</button>
     {(presentation.fullscreenSupported || presentation.fullscreen) && <button type="button"
      aria-label={presentation.fullscreen ? 'Exit full screen' : 'Full screen'} onClick={() => void toggleFullscreen()}>
      {presentation.fullscreen ? <Minimize size={22}/> : <Maximize size={22}/>}</button>}
    </div>
   </div>
  </footer>
  {countdown !== undefined && nextEpisode && <div className="orbit-video-autoplay" inert={panelOpen}>
   <p role="status">Next episode in {countdown} seconds</p>
   <button type="button" onClick={() => {setCountdown(undefined);selectEpisode(nextEpisode);}}>Play next</button>
   <button type="button" onClick={() => setCountdown(undefined)}>Cancel</button>
  </div>}
  {panelOpen && <div className="orbit-video-scrim" aria-hidden="true" onClick={panel ? closeSettings : closeEpisodes}/>}
  {panel && <PlayerPlaybackPanel panel={panel} heading={settingsHeading} trackMenu={trackMenu} speed={speed} changeSpeed={changeSpeed}
   quality={quality} changeQuality={changeQuality} sourceLabel={computerSource ? 'Your computer' : recoveredSource && item.sourceLabel === 'Saved TorBox file' ?
    'TorBox' : item.sourceLabel ?? (sourceUrl.startsWith('blob:') ? 'Local file' : 'Direct stream')}
   changeTrack={changeTrack} appearance={appearance} changeAppearance={setAppearance} saveAppearance={saveAppearance} delayAvailable={delayAvailable}
   goTo={switchPanel} close={closeSettings}/>}
  {episodeDrawer && <PlayerEpisodes seriesTitle={heading.title} seriesId={seriesId} currentId={item.id}
   episodeEntries={episodes ?? []} currentPlayback={playback} autoplay={autoplay} onToggleAutoplay={toggleAutoplay}
   onClose={closeEpisodes} onSelect={selectEpisode} onLookup={onLookupEpisode ? lookupEpisode : undefined}
   lookupFeedback={episodeLookup}/>}
 </section>;
}
