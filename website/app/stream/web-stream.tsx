'use client';

import { lazy, Suspense, useEffect, useRef, useState, type FormEvent } from 'react';
import { Film, FolderOpen, History, LoaderCircle, MoreHorizontal, Music2, Play, Plus, Server, Settings2, Trash2, X } from 'lucide-react';
import type { EpisodeLookup } from './browser-video';
const BrowserVideo = lazy(() => import('./browser-video'));
import {useStreamInput} from './use-stream-input';
import { continueWatching, nextSavedEpisode, parseStreamEpisode, seasonBoundaryCandidates, streamHistoryGroup, streamItemCompleted, verifySeasonBoundary } from '../../lib/stream-history';
import CatalogRows from "./catalog-rows";
const OrionSearch = lazy(() => import('./orion-search'));
import OrionSaveActions,{type OrionOffer} from './orion-save-actions';
import {ComputerPlaybackError,computerKeyMessage,computerPreparingMessage,computerReconnectMessage,computerSetupMessage,isComputerVideo,
  openComputerVideo,openLocalComputerPlayback,stopComputerVideo,torBoxSearchMessage,
  type ReadyTorBoxPlayback,type TorBoxPlayback} from './computer-playback';
const TorBoxVideos = lazy(() => import('./torbox-videos'));
import TorBoxDownloads,{useTorBoxDownloads} from './torbox-downloads';
const WatchHistory = lazy(() => import('./watch-history'));
import type {IdentityAlias} from '../../lib/stream-identity-aliases';
import BrowserSessionLink from '../settings/browser-session-link';
import {streamSetupComplete} from './setup/state';
import {observeBrowserMediaProviders,readBrowserMediaProviders} from '../../lib/browser-media-providers';
import {formatTorBoxReference,parseTorBoxReference,torBoxReference,type TorBoxReference,type TorBoxVideo} from '../../lib/stream-torbox-ref';
import type {StreamPlaybackLookup} from '../../lib/stream-playback-lookup';
import {parsePersonalVideoReference} from '../../lib/stream-personal-video';
import PersonalVideos,{usePersonalVideos,type PersonalVideo} from './personal-videos';
import Account from '../account';
import ActionMenu from '../action-menu';
import OrbitLogo from '../orbit-logo';
import {readLocal,rememberedLocal,type LocalMedia} from '../local-media';

type StreamItem = {
  id: string;
  title: string;
  url: string;
  position: number;
  duration: number;
  updatedAt: number;
  catalogKey?: string | null;
  dismissed?: number;
};
type SourceFailure = {name:string;key:string;lookup?:StreamPlaybackLookup;message:string;needsSettings?:boolean;
 needsComputer?:boolean;choosePersonal?:boolean;offers?:OrionOffer[];offerLabel?:string;};

class PlaybackLookupError extends Error {
  constructor(message:string,readonly status:number) {super(message);}
}

async function streamRequest(method: string, body?: object, signal?: AbortSignal) {
  return fetch('/api/stream', {
    method, signal,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
    keepalive: method === 'PATCH',
  });
}

async function resolveTorBox(reference:TorBoxReference,signal?:AbortSignal,transcode=false,onComputerPreparing?:()=>void) {
  const fromComputer = await openLocalComputerPlayback({reference},signal,onComputerPreparing);
  if (fromComputer) return fromComputer.stream;
  const response = await fetch('/api/stream/torbox',{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...reference,action:'play',transcode}),signal,
  });
  const data = await response.json() as Partial<TorBoxPlayback> & {error?:string;computerPlayback?:boolean};
  if (response.status === 403 && data.computerPlayback === true) {
    onComputerPreparing?.();
    return openComputerVideo(reference,signal);
  }
  if (!response.ok || !data.url) throw new PlaybackLookupError(data.error || 'This TorBox video could not open.',response.status);
  return {url:data.url,format:data.format};
}

async function recoverTorBox(reference:TorBoxReference,source:TorBoxPlayback,signal:AbortSignal,onComputerPreparing:()=>void) {
  if (isComputerVideo(source.url)) {
    onComputerPreparing();
    const stopped = await stopComputerVideo(source.url,AbortSignal.any([signal,AbortSignal.timeout(8000)]));
    signal.throwIfAborted();
    if (!stopped) throw new Error('Orbit could not reset the computer stream. Close the player and try again.');
    const replacement = await openLocalComputerPlayback({reference},signal);
    return replacement?.stream ?? openComputerVideo(reference,signal);
  }
  return resolveTorBox(reference,signal,!source.url.startsWith('blob:'),onComputerPreparing);
}

async function lookupPersonalVideo(lookup:StreamPlaybackLookup,signal:AbortSignal) {
 try {
  const response = await fetch('/api/stream/personal-video',{
   method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({lookup}),
   signal:AbortSignal.any([signal,AbortSignal.timeout(4500)]),
  });
  if (response.ok) return await response.json() as {video?:Pick<PersonalVideo,'id'|'title'>|null;reason?:'ambiguous'};
 } catch {
  signal.throwIfAborted();
 }
 return undefined;
}

async function lookupTorBoxPlayback(lookup:StreamPlaybackLookup,signal:AbortSignal):Promise<ReadyTorBoxPlayback|undefined> {
  const response = await fetch('/api/stream/torbox',{
    method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({action:'find',lookup}),signal,
  });
  const data = await response.json() as Partial<TorBoxPlayback> & {video?:TorBoxVideo|null;error?:string;reason?:string;computerPlayback?:boolean};
  const reference = torBoxReference(data.video);
  if (response.status === 403 && data.computerPlayback === true && reference) return {reference};
  if (!response.ok) throw new PlaybackLookupError(data.error || 'Your TorBox library could not be searched.',response.status);
  if (data.reason === 'ambiguous') throw new PlaybackLookupError('TorBox has more than one matching edition. Choose the file you want.',422);
  if (data.reason === 'incomplete') throw new PlaybackLookupError('Orbit could not finish searching your TorBox library. Retry or browse the files.',503);
  return reference && data.url ? {reference,stream:{url:data.url,format:data.format}} : undefined;
}

const orionoidSearchMessage = 'Searching Orionoid…';

async function lookupOrionOffers(catalogKey:string,lookup:StreamPlaybackLookup,signal:AbortSignal):Promise<{offers:OrionOffer[];playback?:ReadyTorBoxPlayback;error?:string;message?:string;needsSettings?:boolean}> {
  if (!/^tmdb:(?:movie:\d+|tv:\d+:\d+:\d+)$/.test(catalogKey)) return {offers:[]};
  const response = await fetch('/api/stream/orion',{
    method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({action:'find',catalogKey,lookup}),signal,
  });
  const data = await response.json() as
    {offers?:OrionOffer[];error?:string;message?:string;video?:TorBoxVideo;url?:string;format?:'hls';computerPlayback?:boolean};
  const reference = torBoxReference(data.video);
  return {offers:data.offers ?? [],
    ...(response.ok && reference
      ? data.url ? {playback:{reference,stream:{url:data.url,format:data.format}}}
        : data.computerPlayback === true ? {playback:{reference}} : {}
      : {}),
    ...(!response.ok ? {error:data.error || 'Orion could not complete the source lookup.',needsSettings:response.status === 409} : {}),
    ...(data.message ? {message:data.message} : {})};
}

function clock(seconds: number) {
  return `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;
}

export default function WebStream() {
  const [user, setUser] = useState<{ id: string } | null>(null);
  const [accountReady,setAccountReady] = useState(false);
  const [watchLaterOpen,setWatchLaterOpen] = useState(false);
  const [searching,setSearching] = useState(false);
  const [downloadsOpen,setDownloadsOpen] = useState(false);
  const downloadSection = useRef<HTMLElement>(null);
  const downloads = useTorBoxDownloads(user?.id);
  useEffect(() => {
    const view = new URLSearchParams(window.location.search).get('view');
    if (view === 'watchlist' || view === 'downloads') setWatchLaterOpen(true);
    if (view === 'downloads') setDownloadsOpen(true);
  },[]);
  useEffect(() => {
    if (!watchLaterOpen || !downloadsOpen || !downloadSection.current) return;
    downloadSection.current.focus({preventScroll:true});
    downloadSection.current.scrollIntoView({block:'start'});
  },[watchLaterOpen,downloadsOpen]);
  function openStreamDownloads() {
    setSearching(false);
    if (downloadsOpen && watchLaterOpen) {
      downloadSection.current?.focus({preventScroll:true});
      downloadSection.current?.scrollIntoView({block:'start'});
    } else {
      setWatchLaterOpen(true);
      setDownloadsOpen(true);
    }
  }
  const [historyAliases,setHistoryAliases] = useState<IdentityAlias[]>([]);
  const aliasKeys = new Map(historyAliases.map(entry => [entry.aliasKey,entry.title.key]));
  const activityGroup = (item:StreamItem) => streamHistoryGroup(item,aliasKeys);
  const [setupPending,setSetupPending] = useState(false);
  const [customProviderConnected,setCustomProviderConnected] = useState(false);
  const [accountProviders,setAccountProviders] = useState<{userId:string;connected:boolean;autoSaveSources:boolean}>();
  useEffect(() => {
    setSetupPending(!streamSetupComplete(window.localStorage));
    const refresh = () => setCustomProviderConnected(readBrowserMediaProviders().some(provider => provider.enabled !== false));
    refresh();
    return observeBrowserMediaProviders(refresh);
  },[]);
  useEffect(() => {
    const userId = user?.id;
    if (!userId) return;
    let controller:AbortController|undefined;
    const refresh = () => {
      controller?.abort();
      controller = new AbortController();
      const {signal} = controller;
      void fetch('/api/stream/providers',{signal,cache:'no-store'}).then(async response => {
        if (!response.ok) return;
        const {configured,autoSaveSources} = await response.json() as {configured?:unknown;autoSaveSources?:unknown};
        if (!signal.aborted && Array.isArray(configured)) {
          setAccountProviders({userId,connected:configured.some(provider => ['tmdb','torbox','orionoid'].includes(provider)),
            autoSaveSources:autoSaveSources === true});
        }
      }).catch(() => {});
    };
    refresh();
    window.addEventListener('focus',refresh);
    return () => {controller?.abort();window.removeEventListener('focus',refresh);};
  },[user?.id]);
  const showSetup = accountReady && setupPending && !customProviderConnected && (!user ||
    (accountProviders?.userId === user.id && !accountProviders.connected));
  const autoSaveSources = accountProviders?.userId === user?.id && accountProviders?.autoSaveSources === true;
  const personalLibrary = usePersonalVideos(user?.id);
  const [items, setItems] = useState<StreamItem[]>([]);
  const [active, setActive] = useState<({id:string;token:string;sequence:number} & TorBoxPlayback) | null>(null);
  const [localLibrary,setLocalLibrary] = useState<LocalMedia[]>([]);
  const [local, setLocal] = useState<({id:string;title:string;position:number;anonymous?:boolean;torBox?:TorBoxReference;notice?:string} & TorBoxPlayback)>();
  const starting = useRef(false);
  const lastPlaybackProblem = useRef('');
  const fileInput = useRef<HTMLInputElement>(null);
  const videoLibrary = useRef<HTMLDialogElement>(null);
  const libraryTrigger = useRef<HTMLElement | null>(null);
  const shell = useRef<HTMLElement>(null);
  useStreamInput(shell);
  const returnFocus = useRef<HTMLElement | null>(null);
  const [catalogKey,setCatalogKey] = useState<string>();
  const [torBoxOpen,setTorBoxOpen] = useState(false);
  const torBoxTrigger = useRef<HTMLButtonElement>(null);
  const saving = useRef(false);
  const [title, setTitle] = useState('');
  const [url, setUrl] = useState('');
  const [status, setStatus] = useState('');
  const [sourceSearch,setSourceSearch] = useState('');
  const [sourceFailure,setSourceFailure] = useState<SourceFailure>();
  const [sourceSavePending,setSourceSavePending] = useState(false);
  const [filePlayback,setFilePlayback] = useState<{key:string;pending:boolean}>();
  const filePlaybackRequest = useRef<AbortController|null>(null);
  const playbackLookupRequest = useRef<AbortController|null>(null);
  const computerLookupRequest = useRef<AbortController|null>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [progressError, setProgressError] = useState(false);
  const selected = items.find(item => item.id === active?.id);
  const series = parseStreamEpisode(selected?.catalogKey);
  const playerEpisodes = series ? items.flatMap(item => {
    const episode = parseStreamEpisode(item.catalogKey);
    return episode && episode.series === series.series ? [{...item,season:episode.season,episode:episode.number}] : [];
  }).sort((a,b) => a.season-b.season || a.episode-b.episode) : undefined;
  const [verifiedBoundaries,setVerifiedBoundaries] = useState<ReadonlySet<string>>(new Set());
  const boundaryCache = useRef(new Map<string,{verified:boolean;expires:number}>());
  const boundaryKeys = seasonBoundaryCandidates(items,selected).join(',');
  const nextSaved = selected && nextSavedEpisode(selected,items,verifiedBoundaries);
  const nextEpisode = playerEpisodes?.find(item => item.id === nextSaved?.id);
  const accountId = useRef<string | null>(null);
  const pendingProgress = useRef(new Map<string,Promise<void>>());
  const dismissalRevision = useRef(new Map<string,number>());

  function changeAccount(next: { id: string } | null) {
    setAccountReady(true);
    if (accountId.current === (next?.id ?? null)) return;
    accountId.current = next?.id ?? null;
    setSearching(false);
    cancelSourceSearch();
    cancelFilePlayback();
    setSourceFailure(undefined);
    dismissalRevision.current.clear();
    boundaryCache.current.clear();
    setVerifiedBoundaries(new Set());
    setUser(next);
    setAccountProviders(undefined);
    setHistoryAliases([]);
    setLoading(Boolean(next));
    setItems([]);
    setActive(null);
    setLocal(previous => previous?.url.startsWith('blob:') && !previous.torBox ? previous : undefined);
    setCatalogKey(undefined);
    setTorBoxOpen(false);
    setTitle('');
    setUrl('');
    setStatus('');
    setBusy(false);
    setProgressError(false);
  }

  useEffect(() => () => {
    playbackLookupRequest.current?.abort();
    filePlaybackRequest.current?.abort();
  },[]);

  useEffect(() => {
    if (!user) return;
    const controller = new AbortController();
    void streamRequest('GET', undefined, controller.signal).then(async response => {
      if (!response.ok) throw Error('Your Stream library could not load.');
      const result = await response.json() as { items: StreamItem[] };
      if (!controller.signal.aborted) setItems(result.items);
    }).catch((error: Error) => {
      if (!controller.signal.aborted) setStatus(error.message);
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [user]);

  useEffect(() => {
    if (!user || !boundaryKeys) return;
    const controller = new AbortController();
    const {signal} = controller;
    const keys = boundaryKeys.split(',');
    const cache = boundaryCache.current;
    const now = Date.now();
    for (const [key,entry] of cache) if (entry.expires <= now) cache.delete(key);
    const day = new Date();
    const today = [day.getFullYear(),day.getMonth()+1,day.getDate()].map(value => String(value).padStart(2,'0')).join('-');
    const readMetadata = async (path: string) => {
      const response = await fetch(path,{signal:AbortSignal.any([signal,AbortSignal.timeout(6000)])});
      if (!response.ok) throw Error('Episode metadata unavailable');
      return response.json();
    };
    void (async () => {
      // Prioritize the active episode and bound background lookups.
      for (const key of keys) {
        if (signal.aborted) return;
        const current = parseStreamEpisode(key);
        if (!current) continue;
        const path = '/api/stream/catalog?type=tv&id=' + current.series;
        let entry = cache.get(key);
        if (!entry) {
          try {
            const detail = await readMetadata(path) as {seasons?: Parameters<typeof verifySeasonBoundary>[1]};
            const seasons = Array.isArray(detail.seasons) ? detail.seasons : [];
            const ending = seasons.some(season => season?.number === current.season && season.count === current.number);
            const starting = seasons.some(season => season?.number === current.season + 1 && season.count > 0);
            const episodes = async (season:number) => {
              const response = await readMetadata(path + '&season=' + season) as {episodes?: Parameters<typeof verifySeasonBoundary>[3]};
              return Array.isArray(response.episodes) ? response.episodes : [];
            };
            const [currentEpisodes,nextEpisodes] = ending && starting ?
              await Promise.all([episodes(current.season),episodes(current.season + 1)]) : [[],[]];
            const verified = verifySeasonBoundary(key,seasons,currentEpisodes,nextEpisodes,today);
            entry = {verified,expires:now + 5 * 60_000};
          } catch {
            entry = {verified:false,expires:now + 30_000};
          }
          if (signal.aborted) return;
          if (cache.size >= 48) cache.delete(cache.keys().next().value!);
          cache.set(key,entry);
        }
        setVerifiedBoundaries(previous => {
          const next = new Set(previous);
          for (const verifiedKey of next) if (!cache.get(verifiedKey)?.verified) next.delete(verifiedKey);
          if (entry.verified) next.add(key);
          return next;
        });
      }
    })();
    return () => controller.abort();
  },[user,boundaryKeys]);

  useEffect(() => {
    if (!local) return;
    return () => {if (local.url.startsWith('blob:')) URL.revokeObjectURL(local.url);};
  }, [local]);

  const activeUrl = active?.url;
  useEffect(() => {
    if (activeUrl?.startsWith('blob:')) return () => URL.revokeObjectURL(activeUrl);
  },[activeUrl]);

  useEffect(() => {setLocalLibrary(rememberedLocal('video').filter(item => !item.removed));}, []);

  const playerOpen = Boolean(local || (selected && active));
  useEffect(() => {
    if (playerOpen) {
      if (videoLibrary.current?.open) {
        returnFocus.current = libraryTrigger.current;
        videoLibrary.current.close();
      }
      shell.current?.querySelector<HTMLElement>('.orbit-browser-video')?.focus({preventScroll:true});
    } else {
      const previous = returnFocus.current;
      returnFocus.current = null;
      if (previous?.isConnected) previous.focus({preventScroll:true});
    }
  }, [playerOpen,active?.token,local?.url]);

  function playStored(item:Pick<PersonalVideo,'id'|'title'>) {
    returnFocus.current ??= document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setActive(null);
    setLocal({id:item.id,title:item.title,url:new URL('/api/media/' + item.id,location.href).href,position:0});
  }

  async function openLocal(file:File) {
    returnFocus.current ??= document.activeElement instanceof HTMLElement ? document.activeElement : null;
    try {
      const entry = await readLocal(file,'video');
      if (!entry.localUrl) return;
      setLocalLibrary(previous => [entry,...previous.filter(item => item.id !== entry.id)]);
      setActive(null);
      setLocal({id:entry.id,title:entry.title,url:entry.localUrl,position:0});
    } catch {
      setStatus('Could not open this local video.');
    }
  }

  function preparingOnComputer() {
    setStatus(computerPreparingMessage);
    if (playbackLookupRequest.current) setSourceSearch(computerPreparingMessage);
  }

  async function saveSource(body:object,playNow:boolean,torBox?:TorBoxReference,preparedStream?:TorBoxPlayback,signal?:AbortSignal,
    useComputer=false) {
    if (!user || saving.current || signal?.aborted) {
      if (preparedStream) stopComputerVideo(preparedStream.url);
      return false;
    }
    const owner = user.id;
    saving.current = true;
    setBusy(true);
    setStatus('');
    lastPlaybackProblem.current = '';
    let resolved:TorBoxPlayback|undefined;
    let adopted = false;
    try {
      if (torBox) setStatus('Opening your TorBox video…');
      const cached = torBox ? await downloads.localCopy(torBox) : undefined;
      if (accountId.current !== owner || signal?.aborted) return false;
      if (torBox && !cached) {
        if (useComputer) preparingOnComputer();
        resolved = preparedStream ?? (useComputer
          ? (await openLocalComputerPlayback({reference:torBox},signal))?.stream ?? await openComputerVideo(torBox,signal)
          : await resolveTorBox(torBox,signal,false,preparingOnComputer));
      }
      if (accountId.current !== owner || signal?.aborted) return false;
      const response = await streamRequest('POST',body,signal).catch(error => {
        if (!torBox || !playNow) throw error;
        return undefined;
      });
      const data = await response?.json().catch(() => null) as {error?:string;item?:StreamItem}|null|undefined;
      if (accountId.current !== owner || signal?.aborted) return false;
      const item = data?.item;
      if (!response?.ok || !item) {
        if (!torBox || !playNow || (!resolved && !cached) || (response && response.status !== 409 && response.status < 500)) {
          throw Error(data?.error || 'The stream could not be saved.');
        }
        const stream = cached ? {url:URL.createObjectURL(cached)} : resolved!;
        setActive(null);
        setLocal({id:crypto.randomUUID(),title:'title' in body ? String(body.title) : 'TorBox video',position:0,
          torBox,notice:'Playing without saving progress. This video could not be added to your library.',...stream});
        adopted = true;
      } else {
        setItems(previous => [item,...previous.filter(existing => existing.id !== item.id)]);
        if (playNow) {
          const sameSource = torBox && item.url === formatTorBoxReference(torBox);
          const started = await play(item.id,item,sameSource ? resolved : undefined,signal,sameSource ? cached : undefined);
          if (!started) return false;
          adopted = !!sameSource;
        }
      }
      setCatalogKey(undefined);
      setTorBoxOpen(false);
      setTitle('');
      setUrl('');
      setStatus(playNow ? '' : 'Added to your Stream library.');
      return true;
    } catch (error) {
      if (accountId.current === owner && !signal?.aborted) {
        lastPlaybackProblem.current = (error as Error).message;
        setStatus(lastPlaybackProblem.current);
      }
      return false;
    } finally {
      const unusedSource = resolved ?? preparedStream;
      if (!adopted && unusedSource) stopComputerVideo(unusedSource.url);
      saving.current = false;
      if (accountId.current === owner) setBusy(false);
    }
  }

  function cancelSourceSearch() {
    playbackLookupRequest.current?.abort();
    playbackLookupRequest.current = null;
    setSourceSearch('');
  }

  function dismissSourceFeedback() {
    cancelSourceSearch();
    setSourceFailure(undefined);
  }

  async function openTitleSource(name:string,key:string,lookup?:StreamPlaybackLookup) {
    if (playbackLookupRequest.current || sourceSavePending || saving.current || starting.current) return false;
    setSourceFailure(undefined);
    const fail = (message:string,options:Partial<Pick<SourceFailure,'needsSettings'|'needsComputer'|'choosePersonal'|'offers'|'offerLabel'>>={}) =>
      setSourceFailure({name,key,lookup,message,...options});
    const saved = items.find(item => item.catalogKey === key);
    if (!user) {fail('Sign in to play from your connected library.');return false;}
    if (!saved && !lookup) {fail('Choose a file for this title.');return false;}
    const owner = user.id;
    setStatus('');
    setTorBoxOpen(false);
    const controller = new AbortController();
    playbackLookupRequest.current = controller;
    const signal = AbortSignal.any([controller.signal,AbortSignal.timeout(115_000)]);
    let needsComputer = false;
    setSourceSearch(saved ? 'Starting playback…' : 'Checking your personal storage…');
    try {
      if (lookup && (!saved || parseTorBoxReference(saved.url))) {
        const stored = await lookupPersonalVideo(lookup,signal);
        if (signal.aborted || accountId.current !== owner) return false;
        if (stored?.video && parsePersonalVideoReference('personal:'+stored.video.id)) {
          setSourceSearch('Opening the video from personal storage…');
          const started = await saveSource({title:name.slice(0,200),personalId:stored.video.id,catalogKey:key},true,
            undefined,undefined,signal);
          if (signal.aborted || accountId.current !== owner) return false;
          if (!started) {
            setStatus('');
            playStored(stored.video);
          }
          return true;
        }
        if (stored?.reason === 'ambiguous' && !saved) {
          fail('More than one video in personal storage matches this title. Choose the one you want.',{choosePersonal:true});
          return false;
        }
      }
      if (saved) {
        const started = await play(saved.id,saved,undefined,signal);
        if (!started && !controller.signal.aborted && accountId.current === owner) {
          const problem = lastPlaybackProblem.current;
          fail(problem || 'The saved video could not open. Try again or browse TorBox files.',
            {needsComputer:problem === computerSetupMessage || problem === computerKeyMessage});
        }
        return started;
      }
      let torBoxProblem:PlaybackLookupError|undefined;
      const sourceKey = /^tmdb:(?:movie:\d+|tv:\d+:\d+:\d+)$/.test(key) ? key : undefined;
      const computer = new AbortController();
      computerLookupRequest.current = computer;
      const computerSignal = AbortSignal.any([signal,computer.signal]);
      let result:ReadyTorBoxPlayback|undefined;
      try {
        result = await openLocalComputerPlayback({lookup:lookup!,catalogKey:sourceKey},computerSignal,setSourceSearch,code => {
          needsComputer = code !== 'library-no-match';
        });
      } catch (error) {
        if (!computer.signal.aborted || signal.aborted) throw error;
        needsComputer = true;
      } finally {
        if (computerLookupRequest.current === computer) computerLookupRequest.current = null;
      }
      if (signal.aborted || accountId.current !== owner) {
        if (result?.stream) stopComputerVideo(result.stream.url);
        return false;
      }
      if (!result) {
        setSourceSearch(torBoxSearchMessage);
        result = await lookupTorBoxPlayback(lookup!,signal).catch(error => {
          if (!(error instanceof PlaybackLookupError) || ![409,503].includes(error.status)) throw error;
          torBoxProblem = error;
          return undefined;
        });
      }
      if (signal.aborted || accountId.current !== owner) return false;
      if (!result) {
        setSourceSearch(orionoidSearchMessage);
        const {offers,playback,error,message,needsSettings} = await lookupOrionOffers(key,lookup!,signal);
        if (signal.aborted || accountId.current !== owner) return false;
        if (playback) result = playback;
        else if (offers.length) {
          fail('Orion found a matching source you can review and save to TorBox.',{offers});
          return false;
        } else {
          const noMatch = 'No playable match was found in your connected library.';
          fail(message || [needsComputer ? 'The paired computer was unavailable.' : undefined,
            torBoxProblem?.message ?? noMatch,error].filter(Boolean).join(' '),
            {needsComputer,needsSettings:needsSettings || torBoxProblem?.status === 409});
          return false;
        }
      }
      setSourceSearch('Opening your video…');
      const started = await openOrionVideo(name,key,result,signal);
      if (!started && !controller.signal.aborted && accountId.current === owner) {
        const problem = lastPlaybackProblem.current;
        fail(problem || (signal.aborted ? 'The video took too long to open.' : 'The matching video could not open. Try again.'),
          {needsComputer:needsComputer || problem === computerSetupMessage || problem === computerKeyMessage});
      }
      return started;
    } catch (error) {
      if (!controller.signal.aborted && accountId.current === owner) {
        if (error instanceof ComputerPlaybackError && error.offers.length) {
          fail('Your computer found a matching source. Review it and choose Save to TorBox to continue.',
            {offers:error.offers,offerLabel:'Source found by your computer'});
        } else fail(signal.aborted ? 'The video took too long to open.' :
          error instanceof SyntaxError ? 'Your video library could not be searched.' :
          error instanceof Error ? error.message : 'Playback could not start.',
          {needsSettings:error instanceof PlaybackLookupError && error.status === 409,
           needsComputer:needsComputer || error instanceof ComputerPlaybackError && error.code === 'computer-disconnected'});
      }
      return false;
    } finally {
      if (playbackLookupRequest.current === controller) {
        playbackLookupRequest.current = null;
        setSourceSearch('');
      }
    }
  }

  async function openOrionVideo(name:string,key:string,result:ReadyTorBoxPlayback,signal:AbortSignal) {
    return saveSource({title:name.slice(0,200),torbox:result.reference,catalogKey:key},
      true,result.reference,result.stream,signal,!result.stream);
  }

  function browseForTitle(failure:SourceFailure) {
    dismissSourceFeedback();
    setCatalogKey(failure.key);
    setTitle(failure.name);
    setUrl('');
    setStatus('');
    setTorBoxOpen(true);
  }

  function add(event:FormEvent) {
    event.preventDefault();
    void saveSource({title,url,catalogKey},Boolean(catalogKey));
  }

  function openVideoLibrary(target?: 'link' | 'personal') {
    const dialog = videoLibrary.current;
    if (!dialog || dialog.open) return;
    const profileButton = shell.current?.querySelector<HTMLElement>('.account-button') ?? null;
    libraryTrigger.current = target === 'link' ? torBoxTrigger.current ?? profileButton : profileButton;
    dialog.showModal();
    if (target === 'link') dialog.querySelector<HTMLInputElement>('input[type="url"]')?.focus();
    if (target === 'personal') {
      const storage = dialog.querySelector<HTMLElement>('[aria-label="Personal storage"]');
      storage?.scrollIntoView({block:'start'});
      storage?.querySelector<HTMLButtonElement>('button')?.focus({preventScroll:true});
    }
  }

  function openDirectSource() {
    cancelFilePlayback();
    setTorBoxOpen(false);
    openVideoLibrary('link');
  }

  function cancelFilePlayback() {
    filePlaybackRequest.current?.abort();
    filePlaybackRequest.current = null;
    setFilePlayback(undefined);
  }

  async function chooseTorBox(video:TorBoxVideo) {
    if (filePlaybackRequest.current || saving.current || starting.current) return;
    returnFocus.current ??= torBoxTrigger.current ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    const torBox = torBoxReference(video);
    if (!torBox) return;
    const key = formatTorBoxReference(torBox);
    const controller = new AbortController();
    filePlaybackRequest.current = controller;
    const signal = AbortSignal.any([controller.signal,AbortSignal.timeout(70_000)]);
    setFilePlayback({key,pending:true});
    setStatus('Opening your TorBox video…');
    try {
      const saved = items.find(item => item.url === key && (item.catalogKey ?? undefined) === catalogKey);
      const started = saved ? await play(saved.id,saved,undefined,signal) :
        await saveSource({title:(catalogKey ? title : video.title).slice(0,200),torbox:torBox,catalogKey},true,torBox,undefined,signal);
      if (controller.signal.aborted) return;
      if (started) {
        setFilePlayback(undefined);
        setTorBoxOpen(false);
      } else {
        if (signal.aborted) setStatus('TorBox took too long to respond. Try again.');
        setFilePlayback({key,pending:false});
      }
    } finally {
      if (filePlaybackRequest.current === controller) filePlaybackRequest.current = null;
    }
  }

  async function remove(item: StreamItem) {
    if (!user) return;
    const owner = user.id;
    setBusy(true);
    setStatus('');
    try {
      const response = await streamRequest('DELETE', { id: item.id });
      if (!response.ok) throw Error('The stream could not be removed.');
      if (accountId.current !== owner) return;
      setItems(previous => previous.filter(entry => entry.id !== item.id));
      setActive(previous => previous?.id === item.id ? null : previous);
      setStatus('Removed from your Stream library.');
    } catch (error) {
      if (accountId.current === owner) setStatus((error as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function remember(playback:NonNullable<typeof active>, id:string, position:number, duration:number) {
    if (!user || accountId.current !== user.id || playback.id !== id) return;
    const item = items.find(entry => entry.id === id);
    if (!item) return;
    const group = activityGroup(item);
    const revision = dismissalRevision.current.get(group);
    const owner = user.id;
    const sequence = ++playback.sequence;
    const previous = pendingProgress.current.get(id) ?? Promise.resolve();
    const next = previous.then(async () => {
      if (accountId.current !== owner) return;
      try {
        const response = await streamRequest('PATCH', {id,position,duration,playbackSession:playback.token,sequence});
        if (accountId.current !== owner || dismissalRevision.current.get(group) !== revision) return;
        setProgressError(!response.ok);
        if (response.ok) setItems(items => items.map(item => item.id === id ?
          {...item,position,duration,dismissed:0,updatedAt:Date.now()} : item));
      } catch {
        if (accountId.current === owner) setProgressError(true);
      }
    });
    pendingProgress.current.set(id,next);
    void next.then(() => {
      if (pendingProgress.current.get(id) === next) pendingProgress.current.delete(id);
    });
  }

  async function play(id:string,entry = items.find(item => item.id === id),preparedStream?:TorBoxPlayback,signal?:AbortSignal,cachedCopy?:File) {
    if (!user || !entry || starting.current || signal?.aborted) return false;
    if (active?.id === id) return true;
    const owner = user.id;
    starting.current = true;
    returnFocus.current ??= document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setProgressError(false);
    setStatus('');
    lastPlaybackProblem.current = '';
    let temporaryUrl:string|undefined;
    let unclaimedUrl:string|undefined;
    try {
      await pendingProgress.current.get(id);
      if (accountId.current !== owner || signal?.aborted) return false;
      const personalId = parsePersonalVideoReference(entry.url);
      let source:TorBoxPlayback = {url:personalId ? '/api/media/'+personalId : entry.url};
      const torBox = parseTorBoxReference(entry.url);
      if (torBox) {
        setStatus('Opening your TorBox video…');
        const cached = cachedCopy ?? await downloads.localCopy(torBox);
        if (accountId.current !== owner || signal?.aborted) return false;
        if (cached) {
          temporaryUrl = URL.createObjectURL(cached);
          source = {url:temporaryUrl};
        } else source = preparedStream ?? await resolveTorBox(torBox,signal,false,preparingOnComputer);
        unclaimedUrl = preparedStream ? undefined : source.url;
        if (accountId.current !== owner || signal?.aborted) return false;
      }
      const response = await streamRequest('POST',{action:'start',id},signal);
      if (!response.ok) throw Error();
      const {playbackSession:token} = await response.json() as {playbackSession?:string};
      if (!token) throw Error();
      if (accountId.current === owner && !signal?.aborted) {
        setLocal(undefined);
        setStatus('');
        setActive({id,token,sequence:0,...source});
        temporaryUrl = undefined;
        unclaimedUrl = undefined;
        return true;
      }
    } catch (error) {
      if (accountId.current === owner && !signal?.aborted) {
        lastPlaybackProblem.current = (error as Error).message || 'Playback could not start. Try opening the video again.';
        setStatus(lastPlaybackProblem.current);
      }
    } finally {
      if (unclaimedUrl) stopComputerVideo(unclaimedUrl);
      if (temporaryUrl) URL.revokeObjectURL(temporaryUrl);
      starting.current = false;
    }
    return false;
  }

  async function playEpisodeFromDrawer(episode:EpisodeLookup,requestSignal:AbortSignal,onWaiting:(message:string)=>void) {
    if (!series || !user) return 'Your playback source is unavailable.';
    const owner = user.id;
    const signal = AbortSignal.any([requestSignal,AbortSignal.timeout(80_000)]);
    try {
      const lookup = {title:episode.title,year:episode.year,season:episode.season,episode:episode.episode};
      const catalogKey = `tmdb:tv:${series.series}:${episode.season}:${episode.episode}`;
      const title = `${episode.title} · S${episode.season} E${episode.episode} · ${episode.episodeTitle}`.slice(0,200);
      let result:ReadyTorBoxPlayback|undefined = active && isComputerVideo(active.url) ? undefined :
        await openLocalComputerPlayback({lookup},signal,onWaiting);
      if (signal.aborted || accountId.current !== owner) {
        if (result?.stream) stopComputerVideo(result.stream.url);
        return 'The episode search was cancelled.';
      }
      if (!result) {
        onWaiting(torBoxSearchMessage);
        result = await lookupTorBoxPlayback(lookup,signal);
      }
      if (signal.aborted || accountId.current !== owner) return 'The episode search was cancelled.';
      if (!result) {
        onWaiting(orionoidSearchMessage);
        const {offers,playback,error,message} = await lookupOrionOffers(catalogKey,lookup,signal);
        if (signal.aborted || accountId.current !== owner) return 'The episode search was cancelled.';
        if (playback) result = playback;
        else if (offers.length) return {message:'Orion found a source for this episode.',action:<OrionSaveActions
          key={offers[0].id} offers={offers} lookup={lookup} autoSave={autoSaveSources}
          onReady={(ready,saveSignal) => openOrionVideo(title,catalogKey,ready,saveSignal)}/>};
        else return message || 'No matching file was found in your TorBox library.' + (error ? ' ' + error : '');
      }
      onWaiting('Opening your video…');
      const started = await openOrionVideo(title,catalogKey,result,signal);
      return started ? undefined : lastPlaybackProblem.current || 'The matching episode could not open. Try again.';
    } catch (error) {
      return signal.aborted ? 'The TorBox search timed out.' :
        error instanceof SyntaxError ? 'Your TorBox library could not be searched.' : (error as Error).message;
    }
  }

  async function dismiss(item:StreamItem) {
    const owner = accountId.current;
    try {
      const response = await streamRequest('PATCH',{action:'dismiss',id:item.id});
      if (!response.ok) throw Error();
      if (accountId.current !== owner) return;
      const group = activityGroup(item);
      dismissalRevision.current.set(group,(dismissalRevision.current.get(group) ?? 0)+1);
      setItems(previous => previous.map(entry => activityGroup(entry) === group ? {...entry,dismissed:1} : entry));
    } catch {
      if (accountId.current === owner) setStatus('Could not remove this title from Continue Watching.');
    }
  }

  async function clearViewingHistory(id:string) {
    const owner = accountId.current;
    const response = await streamRequest('PATCH',{action:'clear-history',id});
    if (!response.ok) throw Error('Could not remove this viewing entry. Try again.');
    if (accountId.current !== owner) return;
    const item = items.find(entry => entry.id === id);
    if (item) {
      const group = activityGroup(item);
      dismissalRevision.current.set(group,(dismissalRevision.current.get(group) ?? 0)+1);
    }
    setItems(previous => previous.map(item => item.id === id ? {...item,position:0,duration:0,dismissed:1} : item));
  }

  const historyDialog = useRef<HTMLDialogElement>(null);
  const historyTrigger = useRef<HTMLElement>(null);
  function openWatchHistory(trigger:HTMLElement|null) {
    historyTrigger.current = trigger;
    historyDialog.current?.showModal();
  }

  const [resumeMenu,setResumeMenu] = useState<{key:string;anchor:HTMLButtonElement}>();
  const inProgress = continueWatching(items,verifiedBoundaries,aliasKeys);
  const resumeRow = (artwork:(key:string)=>string|undefined) => !inProgress.length ? undefined : <section className="stream-media-section stream-resume">
    <div className="stream-row-heading"><h2>Continue Watching</h2>
     {user && <button type="button" aria-haspopup="dialog" className="stream-row-link" onClick={event => openWatchHistory(event.currentTarget)}>View all <span className="stream-visually-hidden">recent viewing</span></button>}
    </div>
    <ul className="stream-catalog-row">{inProgress.map(({item,latest,nextEpisode}) => {
      const episode = parseStreamEpisode(item.catalogKey);
      const key = episode ? 'tmdb:tv:' + episode.series : aliasKeys.get(item.catalogKey ?? '') ?? item.catalogKey;
      const backdrop = key ? artwork(key) : undefined;
      const remaining = item.duration > item.position ? Math.ceil((item.duration - item.position)/60) : 0;
      const keyForMenu = activityGroup(item);
      const menuOpen = resumeMenu?.key === keyForMenu && resumeMenu.anchor.isConnected;
      return <li key={keyForMenu}>
      <button className="stream-poster" onClick={() => void play(item.id)}>
        <span className="stream-resume-art">
          {backdrop && <img key={backdrop} src={backdrop} alt="" loading="lazy" onError={event => {event.currentTarget.hidden=true;}}/>}
          <span className="stream-resume-play"><Play aria-hidden="true"/></span>
          {item.duration > 0 && <progress aria-label="Playback progress" value={item.position} max={item.duration}/>}
        </span>
        <strong>{item.title}</strong><small>{nextEpisode && item.position === 0 ? 'Next episode' : remaining ? remaining + ' min left' : 'Resume at ' + clock(item.position)}</small>
      </button>
      <button type="button" className="stream-resume-options" aria-label={'Options for ' + item.title}
       aria-expanded={menuOpen} onClick={event => setResumeMenu(menuOpen ? undefined : {key:keyForMenu,anchor:event.currentTarget})}>
       <MoreHorizontal size={20} aria-hidden="true"/>
      </button>
      {menuOpen && <ActionMenu anchor={resumeMenu.anchor} onClose={() => setResumeMenu(undefined)}>
       <button type="button" className="stream-resume-dismiss" onClick={() => {setResumeMenu(undefined);void dismiss(latest);}}>
        <X size={17} aria-hidden="true"/> Remove from Continue Watching
       </button>
      </ActionMenu>}
    </li>;})}</ul>
  </section>;

  const libraryTools = <div className="stream-source-buttons" aria-label="Library actions" role="group">
    <button type="button" onClick={() => fileInput.current?.click()}><FolderOpen size={18} aria-hidden="true"/> Open a video</button>
    {user && <button type="button" ref={torBoxTrigger} aria-haspopup="dialog" aria-expanded={torBoxOpen} aria-controls={torBoxOpen ? "orbit-torbox-picker" : undefined} onClick={() => {
      cancelSourceSearch();
      setSourceFailure(undefined);
      setCatalogKey(undefined);
      setTitle('');
      setUrl('');
      setTorBoxOpen(true);
    }}><Server size={18} aria-hidden="true"/>TorBox videos</button>}
    {user && <button type="button" aria-haspopup="dialog" onClick={event => openWatchHistory(event.currentTarget)}><History size={18} aria-hidden="true"/> Watch history</button>}
  </div>;

  return <main className="web-stream" ref={shell}>
    <div inert={playerOpen} className="web-stream-shell">
    <header className="web-stream-header">
      <div className="web-stream-identity">
        <BrowserSessionLink href="/stream" className="web-stream-back" aria-label="Stream home">
          <OrbitLogo compact/>
          <span>Orbit</span>
        </BrowserSessionLink>
        <nav className="stream-mode-switch" aria-label="Media mode">
          <BrowserSessionLink href="/music"><Music2 size={15} aria-hidden="true"/>Music</BrowserSessionLink>
          <BrowserSessionLink href="/stream" aria-current="page"><Play size={15} aria-hidden="true"/>Stream</BrowserSessionLink>
        </nav>
      </div>
      <div className="web-stream-header-actions">
        <BrowserSessionLink className="stream-header-settings" href="/settings" aria-label="Settings">
          <Settings2 size={18} aria-hidden="true"/>
        </BrowserSessionLink>
        <Account compact onChange={changeAccount} onHistory={() => openWatchHistory(shell.current?.querySelector<HTMLElement>('.account-button') ?? null)} onDownloads={openStreamDownloads} onVideoLibrary={() => openVideoLibrary()}/>
      </div>
    </header>
    <h1 className="stream-visually-hidden">Orbit Stream</h1>
    <input ref={fileInput} type="file" hidden accept="video/*,.mkv,.avi,.mov" onChange={event => {
        const file = event.target.files?.[0];
        event.target.value = '';
        if (!file) return;
        void openLocal(file);
    }}/>
    <CatalogRows key={user?.id ?? "guest"} searching={searching} setSearching={setSearching} signedIn={!!user} onAliasesChange={setHistoryAliases}
      continueWatching={resumeRow} historyOverlay={artwork => user && <Suspense fallback={null}><WatchHistory
       key={user.id} items={items} getArtwork={artwork} onPlay={id => void play(id)} onRemove={clearViewingHistory} dialog={historyDialog} trigger={historyTrigger}/></Suspense>}
      watchLaterOpen={watchLaterOpen} setWatchLaterOpen={setWatchLaterOpen} libraryTools={libraryTools}
      resumeSeason={seriesId => parseStreamEpisode(inProgress.find(entry =>
        parseStreamEpisode(entry.item.catalogKey)?.series === String(seriesId))?.item.catalogKey)?.season}
      openDownloads={openStreamDownloads}
      playbackPending={Boolean(sourceSearch) || sourceSavePending} onClearSourceFeedback={dismissSourceFeedback} sourceFeedback={closeDetails => sourceSearch || sourceFailure ?
       <aside className="stream-source-search-status" data-in-details={Boolean(closeDetails)} data-loading={Boolean(sourceSearch)} aria-label="Playback status">
        <div className="stream-source-message">
         <p role="status">{sourceSearch && <LoaderCircle size={17} aria-hidden="true"/>}
          {sourceSearch || (autoSaveSources && sourceFailure?.offers?.some(offer => offer.autoSaveEligible) ? 'Matching source found.' : sourceFailure?.message)}
         </p>
         {sourceSearch === computerReconnectMessage && <small>Leave this screen open. Playback will start when your computer reconnects and the video is ready.</small>}
        </div>
        {sourceFailure?.offers && sourceFailure.lookup && <OrionSaveActions
          key={sourceFailure.offers[0]?.id} offers={sourceFailure.offers} lookup={sourceFailure.lookup} sourceLabel={sourceFailure.offerLabel}
          autoSave={autoSaveSources}
          onBusyChange={setSourceSavePending}
          onReady={async (result,signal) => {
            const started = await openOrionVideo(sourceFailure.name,sourceFailure.key,result,signal);
            if (started) {closeDetails?.();dismissSourceFeedback();}
            return started;
          }}/>}
        {sourceSearch ? <div className="stream-source-actions">
          {sourceSearch === computerReconnectMessage && <button type="button"
            onClick={() => computerLookupRequest.current?.abort()}>Try web sources</button>}
          <button type="button" onClick={cancelSourceSearch}>Cancel</button>
        </div> : sourceFailure && <div className="stream-source-actions">
          {user && sourceFailure.needsComputer && <BrowserSessionLink className="button secondary"
            href="/settings/connections">Connect your computer</BrowserSessionLink>}
          {sourceFailure.needsSettings ? <BrowserSessionLink className="button secondary" href="/settings#stream-provider-keys">Open Settings</BrowserSessionLink> :
           !sourceSavePending && <button type="button" onClick={() => {
            void openTitleSource(sourceFailure.name,sourceFailure.key,sourceFailure.lookup).then(started => {if (started) closeDetails?.();});
           }}>Try again</button>}
          {sourceFailure.choosePersonal ? <button type="button" onClick={() => {
           closeDetails?.();dismissSourceFeedback();
           openVideoLibrary('personal');
          }}>Browse personal storage</button> : user && !sourceFailure.needsSettings && <button type="button" onClick={() => {
           closeDetails?.();browseForTitle(sourceFailure);
          }}>Browse TorBox files</button>}
          {!closeDetails && <button type="button" aria-label="Dismiss playback status" onClick={dismissSourceFeedback}><X size={18}/></button>}
        </div>}
       </aside> : undefined}
      setupAction={showSetup && <BrowserSessionLink className="button secondary" href="/stream/setup"><Settings2 size={17} aria-hidden="true"/> Set up Orbit</BrowserSessionLink>}
      onDirectPlay={(name,source) => {
      cancelSourceSearch();
      returnFocus.current ??= document.activeElement instanceof HTMLElement ? document.activeElement : null;
      setActive(null);
      setLocal({id:crypto.randomUUID(),title:name,url:source,position:0,anonymous:true});
    }} getSource={key => items.find(item => item.catalogKey === key)}
      localVideos={[
        ...items.map(item => ({...item,onPlay:() => {void play(item.id);}})),
        ...personalLibrary.videos.map(item => ({...item,onPlay:() => playStored(item)})),
        ...localLibrary.map(item => ({id:item.id,title:item.title,onPlay:() => fileInput.current?.click()})),
      ]}
      watchedKeys={[...items].sort((a,b) => b.updatedAt-a.updatedAt).filter(item => item.position > 0).flatMap(item => {
        const match = (item.catalogKey && (aliasKeys.get(item.catalogKey) ?? item.catalogKey))?.match(/^tmdb:(movie|tv):(\d+)/);
        return match ? [match[1] + ':' + match[2]] : [];
      })} completedKeys={items.filter(streamItemCompleted).flatMap(item => {
        const match = (item.catalogKey && (aliasKeys.get(item.catalogKey) ?? item.catalogKey))?.match(/^tmdb:(movie):(\d+)$/);
        return match ? [match[1] + ':' + match[2]] : [];
      })} hasSource={key => items.some(item => item.catalogKey === key)} onSource={openTitleSource}/>
    {!searching && !(torBoxOpen && filePlayback) && <p className="web-stream-status" role="status">{status}</p>}
    {!searching && (status === computerSetupMessage || status === computerKeyMessage) && !sourceFailure && <BrowserSessionLink
      className="button secondary" href="/settings/connections">Connect your computer</BrowserSessionLink>}
    {user ? <>
      {torBoxOpen && <Suspense fallback={null}><TorBoxVideos key={user.id} title={catalogKey ? title : undefined} busy={busy} onSelect={chooseTorBox}
        playback={filePlayback && {...filePlayback,message:status}}
        onClose={() => {cancelFilePlayback();setStatus('');setTorBoxOpen(false);setCatalogKey(undefined);setTitle('');setUrl('');torBoxTrigger.current?.focus();}}
        onUseDirect={openDirectSource} onDownload={downloads.directory ? downloads.enqueue : undefined}
        downloadState={downloads.downloadState} downloads={downloads.supported && <TorBoxDownloads downloads={downloads}/>}/></Suspense>}
      {!searching && progressError && <p role="status">Playback position could not be saved. Another session may have opened this video.</p>}
      <dialog ref={videoLibrary} className="stream-video-library" aria-labelledby="stream-video-library-heading" onClose={() => {
        if (!playerOpen && !videoLibrary.current?.open) libraryTrigger.current?.focus({preventScroll:true});
      }}>
      <header className="stream-video-library-header">
        <h2 id="stream-video-library-heading">Video library</h2>
        <button type="button" aria-label="Close video library" onClick={() => videoLibrary.current?.close()}><X size={20} aria-hidden="true"/></button>
      </header>
      <section className="glass-panel web-stream-library" aria-labelledby="web-stream-library">
        <h2 id="web-stream-library">Your videos</h2>
        {loading && <p role="status">Loading your videos…</p>}
        {!loading && !items.length && <p>Choose a TorBox video or add a direct link to start your library.</p>}
        {!!items.length && <ul>
          {items.map(item => <li key={item.id}>
            <Film aria-hidden="true" />
            <span className="web-stream-item-title">
              <strong>{item.title}</strong>
              {item.position > 0 && !streamItemCompleted(item) && <small>Resume at {clock(item.position)}</small>}
            </span>
            <button type="button" aria-label={`Play ${item.title}`} aria-pressed={item.id === active?.id} onClick={() => void play(item.id)}><Play size={17} /> Play</button>
            <button type="button" aria-label={`Remove ${item.title}`} disabled={busy} onClick={() => void remove(item)}><Trash2 size={17} /></button>
          </li>)}
        </ul>}
      </section>
      <form className="glass-panel web-stream-form" onSubmit={add}>
        <h2>Add a video</h2>
        {catalogKey && <button type="button" onClick={() => {setCatalogKey(undefined);setTitle("");setUrl("");}}>Cancel title selection</button>}
        <label>Title<input readOnly={!!catalogKey} value={title} onChange={event => setTitle(event.target.value)} maxLength={200} required /></label>
        <label>Direct video, HLS, or MPEG-DASH link<input type="url" inputMode="url" value={url} onChange={event => setUrl(event.target.value)} placeholder="https://…" maxLength={4096} required /></label>
        <button disabled={busy || loading}><Plus size={19} /> {catalogKey ? "Save and play" : "Add to library"}</button>
      </form>
      {status && <p className="stream-video-library-status" role="status">{status}</p>}
      <PersonalVideos key={user.id} library={personalLibrary} onPlay={playStored}/>
      <Suspense fallback={null}><OrionSearch key={user.id} /></Suspense>
      </dialog>
    </> : null}
    {!torBoxOpen && watchLaterOpen && (downloadsOpen || downloads.jobs.length > 0) &&
      <section className="stream-downloads-anchor" aria-label="Downloads" ref={downloadSection} tabIndex={-1}>
        {user && downloads.supported ? <TorBoxDownloads downloads={downloads}/> : downloadsOpen && <>
          <h2>Downloads</h2>
          <p>{user ? 'This browser cannot save TorBox videos to a folder.' : 'Connect a TorBox account to manage TorBox downloads. You can open a downloaded video on this device.'}</p>
          <button type="button" onClick={() => fileInput.current?.click()}><FolderOpen size={18} aria-hidden="true"/> Open a video</button>
        </>}
      </section>}
    </div>
    {local && <Suspense fallback={null}><BrowserVideo key={local.id} item={{...local,expectedDuration:local.duration,sourceLabel:local.torBox ? (local.url.startsWith('blob:') ? 'Saved TorBox file' : 'TorBox') :
      local.url.startsWith('blob:') ? 'Local file' : local.url.startsWith(location.origin + '/api/media/') ? 'Personal storage' : 'Direct stream'}}
      onClose={() => setLocal(undefined)} onProgress={() => {}} onRecoverSource={local.torBox ?
       (source,signal,onComputerPreparing) => recoverTorBox(local.torBox!,source,signal,onComputerPreparing) : undefined}/></Suspense>}
    {selected && active && <Suspense fallback={null}><BrowserVideo key={active.token} item={{...selected,url:active.url,format:active.format,expectedDuration:active.duration,skipSegments:active.skipSegments,preparedDuration:active.preparedDuration,
      sourceLabel:parsePersonalVideoReference(selected.url) ? 'Personal storage' :
       parseTorBoxReference(selected.url) ? (active.url.startsWith('blob:') ? 'Saved TorBox file' : 'TorBox') : 'Direct stream'}} onClose={() => setActive(null)}
      episodes={playerEpisodes} nextEpisode={nextEpisode} onSelectEpisode={id => {void play(id);}}
      seriesId={series?.series} onLookupEpisode={series ? playEpisodeFromDrawer : undefined}
      onRecoverSource={parseTorBoxReference(selected.url) ? (source,signal,onComputerPreparing) =>
       recoverTorBox(parseTorBoxReference(selected.url)!,source,signal,onComputerPreparing) : undefined}
      onProgress={(id,position,duration) => remember(active,id,position,duration)}/></Suspense>}
  </main>;
}
