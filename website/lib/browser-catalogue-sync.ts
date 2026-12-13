import type {ManualMediaProvider, ProviderMedia} from './manual-media-provider';
import {BrowserProviderResponseError} from './browser-provider-response';

export type BrowserCatalogue = {items:ProviderMedia[];loading:boolean;errors:string[];more:boolean};
type Transport = (profile:ManualMediaProvider, options:{query?:string;page?:number;signal:AbortSignal})=>Promise<{items:ProviderMedia[]}>;
type Timer = (task:()=>void,delay:number)=>void;
type Feed = {
 profile:ManualMediaProvider;
 items:ProviderMedia[];
 page:number;
 more:boolean;
 requestedPage?:number;
 due:number;
 active?:AbortController;
 error?:string;
};

const maxPages = 10;
const maxItems = 500;
const noRefresh = Infinity;
const maxTimerDelay = 2_147_483_647;

function mergedPage(previous:ProviderMedia[], incoming:ProviderMedia[]) {
 const byKey = new Map(previous.map(item => [item.key,item]));
 for (const item of incoming) if (!byKey.has(item.key)) byKey.set(item.key,item);
 return [...byKey.values()].slice(0,maxItems);
}

export function createBrowserCatalogueSync({
 profiles, query, transport, publish, cooldowns, now, schedule, clearSchedule,
}:{
 profiles:readonly ManualMediaProvider[];
 query:string;
 transport:Transport;
 publish:(next:BrowserCatalogue)=>void;
 cooldowns:Map<string,number>;
 now:()=>number;
 schedule:Timer;
 clearSchedule:()=>void;
}) {
 const initialDelay = query ? 320 : 0;
 const feeds:Feed[] = profiles.filter(profile => query ? profile.queryParameter : profile.catalog !== false)
  .map(profile => ({profile,items:[],page:0,more:false,requestedPage:1,due:now()+initialDelay}));
 let visible = false;
 let disposed = false;

 function nextRefresh(feed:Feed) {
  const minutes = feed.profile.refreshMinutes ?? 15;
  return minutes > 0 && !query && feed.page <= 1 ? now()+minutes*60_000 : noRefresh;
 }

 function readyAt(feed:Feed) {
  return Math.max(feed.due,cooldowns.get(feed.profile.origin) ?? 0);
 }

 function display() {
  const time = now();
  publish({
   items:feeds.flatMap(feed => feed.items),
   errors:feeds.flatMap(feed => {
    const error = feed.error ?? ((cooldowns.get(feed.profile.origin) ?? 0) > time ?
     'Waiting for the provider rate limit to reset.' : undefined);
    return error ? [feed.profile.name + ': ' + error] : [];
   }),
   loading:visible && feeds.some(feed => (!feed.page && !feed.error && feed.requestedPage === 1 &&
    (cooldowns.get(feed.profile.origin) ?? 0) <= time) || (feed.active && feed.requestedPage !== 1)),
   more:visible && feeds.some(feed => feed.more && !feed.active && !feed.requestedPage && (cooldowns.get(feed.profile.origin) ?? 0) <= time),
  });
 }

 async function fetchPage(feed:Feed,page:number) {
  const controller = new AbortController();
  feed.active = controller;
  feed.requestedPage = page;
  try {
   const result = await transport(feed.profile,{
    query:query || undefined, page:feed.profile.pageParameter ? page : undefined,signal:controller.signal,
   });
   if (controller.signal.aborted || disposed) return;
   const oldCount = page > 1 ? feed.items.length : 0;
   feed.items = mergedPage(page > 1 ? feed.items : [],result.items);
   feed.page = page;
   feed.more = Boolean(feed.profile.pageParameter && page < maxPages && feed.items.length < maxItems && feed.items.length > oldCount);
   feed.error = undefined;
   feed.requestedPage = undefined;
   feed.due = nextRefresh(feed);
  } catch (error) {
   if (controller.signal.aborted || disposed) return;
   feed.error = error instanceof Error ? error.message : 'Provider unavailable.';
   feed.requestedPage = undefined;
   feed.due = nextRefresh(feed);
   if (error instanceof BrowserProviderResponseError) {
    if (error.status === 401 || error.status === 403) {
     feed.due = noRefresh;
     feed.more = false;
    }
    if (error.retryAt) {
     const until = Math.max(cooldowns.get(feed.profile.origin) ?? 0,error.retryAt);
     cooldowns.set(feed.profile.origin,until);
     if (feed.page === 0 || page > 1) {
      feed.requestedPage = page;
      feed.due = until;
     }
    }
   }
  } finally {
   if (feed.active === controller) {
    feed.active = undefined;
    tick();
   }
  }
 }

 function tick() {
  clearSchedule();
  if (disposed) return;
  if (visible) {
   const time = now();
   for (const feed of feeds) {
    if (!feed.active && readyAt(feed) <= time && (feed.requestedPage || Number.isFinite(feed.due))) {
     void fetchPage(feed,feed.requestedPage ?? 1);
    }
   }
   const next = Math.min(...feeds.flatMap(feed => {
    if (feed.active) return [];
    const wakes = Number.isFinite(feed.due) ? [readyAt(feed)] : [];
    const retryAt = cooldowns.get(feed.profile.origin) ?? 0;
    if (retryAt > time) wakes.push(retryAt);
    return wakes;
   }));
   if (Number.isFinite(next)) schedule(tick,Math.min(maxTimerDelay,Math.max(1,next-time)));
  }
  display();
 }

 function setVisible(next:boolean) {
  if (disposed) return;
  visible = next;
  if (!visible) for (const feed of feeds) {
   feed.active?.abort();
   feed.active = undefined;
  }
  tick();
 }

 function loadMore() {
  if (!visible || disposed) return;
  const time = now();
  for (const feed of feeds) if (feed.more && !feed.active && !feed.requestedPage && (cooldowns.get(feed.profile.origin) ?? 0) <= time) {
   feed.requestedPage = feed.page+1;
   feed.due = time;
  }
  tick();
 }

 return {setVisible,loadMore,dispose() {
  disposed = true;
  clearSchedule();
  for (const feed of feeds) feed.active?.abort();
 }};
}
